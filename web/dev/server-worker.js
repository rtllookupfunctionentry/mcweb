/**
 * Server Worker: loads the same GraalVM Wasm image in a dedicated Worker
 * and runs it in server mode. Communicates with the main thread via a
 * MessagePort passed in the first message.
 *
 * Protocol:
 *   main -> worker: { type: "init", port: MessagePort, wasmPath: string,
 *                     wasmModule?: WebAssembly.Module }
 *   worker -> main: { type: "status", status: string }
 *   worker -> main: { type: "ready" }
 *   worker -> main: { type: "error", message: string }
 *
 * Build 24: when the page sends `wasmModule` (the Module it compiled once,
 * runtime-bootstrap.js), the Worker instantiates that instead of fetching and
 * compiling wasmPath again. wasmPath stays the fallback.
 */

let vm = null;

// BEGIN mcweb-wasm-share (copied from runtime-bootstrap.js; keep in sync)
// A valid, empty Wasm module with one custom section named "mcweb-shared".
const WASM_SHARE_STUB = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x00, 0x0d, 0x0c,
  0x6d, 0x63, 0x77, 0x65, 0x62, 0x2d, 0x73, 0x68, 0x61, 0x72, 0x65, 0x64,
]);
const wasmShareNow = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());

function isWasmShareStub(source) {
  try {
    // No instanceof: the bytes may come from another realm's fetch.
    if (!source || source.byteLength !== WASM_SHARE_STUB.length) return false;
    const view = ArrayBuffer.isView(source)
      ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
      : new Uint8Array(source);
    if (view.byteLength !== WASM_SHARE_STUB.length) return false;
    for (let i = 0; i < WASM_SHARE_STUB.length; i++) if (view[i] !== WASM_SHARE_STUB[i]) return false;
    return true;
  } catch {
    return false;
  }
}

function installWasmShareHook(modulePromise, realWasmUrl, note) {
  const wasm = globalThis.WebAssembly;
  const original = wasm.instantiate;
  const hook = function instantiate(source, imports, ...rest) {
    if (!isWasmShareStub(source)) return original.call(this, source, imports, ...rest);
    if (wasm.instantiate === hook) wasm.instantiate = original;
    return (async () => {
      const module = await Promise.resolve(modulePromise).catch(() => null);
      if (module) {
        const started = wasmShareNow();
        try {
          const instance = await original.call(wasm, module, imports);
          note(`shared-module instantiate=${Math.round(wasmShareNow() - started)}ms`);
          return { module, instance };
        } catch (error) {
          if (!(error instanceof TypeError) && !(error instanceof wasm.CompileError)) throw error;
          note(`shared-module refused (${error?.message || error}); compiling from bytes`);
        }
      } else {
        note("no shared module; compiling from bytes");
      }
      const response = await fetch(realWasmUrl);
      if (!response.ok) {
        throw new Error(`Failed to load data at '${realWasmUrl}': ${response.status} ${response.statusText}`);
      }
      return original.call(wasm, await response.arrayBuffer(), imports);
    })();
  };
  wasm.instantiate = hook;
}
// END mcweb-wasm-share

// Build 24: the JavaScript half of dev.mcweb.graal.BrowserBytes. Moves bulk
// bytes across the WasmGC boundary as 32 big-endian words per call (no Base64,
// no JSON, no interop Proxy). Numbered sinks (Java -> JS) and sources
// (JS -> Java) match the SINK_* / SOURCE_* constants in BrowserBytes.java.
(() => {
  if (globalThis.mcWebBytes) return;
  let words = new Int32Array(1 << 14);
  let prepared = null;
  const sinks = Object.create(null);
  const sources = Object.create(null);
  globalThis.mcWebBytes = {
    version: 1,
    sinks,
    sources,
    // ---- Java -> JS ----
    begin(sink, tag, wordCount) {
      const need = (wordCount + 31) & ~31;
      if (words.length < need) {
        let size = words.length;
        while (size < need) size *= 2;
        words = new Int32Array(size);
      }
    },
    put32(at, a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15, a16, a17, a18, a19, a20, a21, a22, a23, a24, a25, a26, a27, a28, a29, a30, a31) {
      const o = words;
      o[at] = a0; o[at + 1] = a1; o[at + 2] = a2; o[at + 3] = a3;
      o[at + 4] = a4; o[at + 5] = a5; o[at + 6] = a6; o[at + 7] = a7;
      o[at + 8] = a8; o[at + 9] = a9; o[at + 10] = a10; o[at + 11] = a11;
      o[at + 12] = a12; o[at + 13] = a13; o[at + 14] = a14; o[at + 15] = a15;
      o[at + 16] = a16; o[at + 17] = a17; o[at + 18] = a18; o[at + 19] = a19;
      o[at + 20] = a20; o[at + 21] = a21; o[at + 22] = a22; o[at + 23] = a23;
      o[at + 24] = a24; o[at + 25] = a25; o[at + 26] = a26; o[at + 27] = a27;
      o[at + 28] = a28; o[at + 29] = a29; o[at + 30] = a30; o[at + 31] = a31;
    },
    commit(sink, tag, length) {
      const bytes = new Uint8Array(length);
      const view = new DataView(bytes.buffer);
      const full = length & ~3;
      let w = 0;
      for (let i = 0; i < full; i += 4, w++) view.setInt32(i, words[w]);
      if (full < length) {
        const word = words[w];
        for (let i = full; i < length; i++) bytes[i] = word >>> (24 - ((i - full) << 3));
      }
      const handler = sinks[sink];
      if (handler) handler(bytes, tag);
      else console.warn(`[mcweb-bytes] no sink ${sink} (${length} bytes dropped)`);
    },
    // ---- JS -> Java ----
    prepare(source, arg, setLength) {
      const handler = sources[source];
      let bytes = null;
      try {
        bytes = handler ? handler(arg) : null;
      } catch (error) {
        console.warn(`[mcweb-bytes] source ${source} failed`, error);
      }
      prepared = bytes instanceof Uint8Array ? bytes : null;
      setLength(prepared ? prepared.length : -1);
    },
    fill(put) {
      const src = prepared;
      prepared = null;
      if (!src || src.length === 0) return;
      const padded = new Uint8Array(Math.ceil(src.length / 128) * 128);
      padded.set(src);
      const d = new DataView(padded.buffer);
      for (let o = 0, w = 0; o < padded.length; o += 128, w += 32) {
        put(w, d.getInt32(o), d.getInt32(o + 4), d.getInt32(o + 8), d.getInt32(o + 12), d.getInt32(o + 16), d.getInt32(o + 20), d.getInt32(o + 24), d.getInt32(o + 28), d.getInt32(o + 32), d.getInt32(o + 36), d.getInt32(o + 40), d.getInt32(o + 44), d.getInt32(o + 48), d.getInt32(o + 52), d.getInt32(o + 56), d.getInt32(o + 60), d.getInt32(o + 64), d.getInt32(o + 68), d.getInt32(o + 72), d.getInt32(o + 76), d.getInt32(o + 80), d.getInt32(o + 84), d.getInt32(o + 88), d.getInt32(o + 92), d.getInt32(o + 96), d.getInt32(o + 100), d.getInt32(o + 104), d.getInt32(o + 108), d.getInt32(o + 112), d.getInt32(o + 116), d.getInt32(o + 120), d.getInt32(o + 124));
      }
    },
  };
})();

self.onmessage = async (event) => {
  const msg = event.data;
  if (msg.type !== "init") return;

  const { port, wasmPath, loaderPath, loaderSha256, loaderBytes, wasmModule } = msg;
  port.start();

  const status = (s) => port.postMessage({ type: "status", status: s });
  const fail = (m) => port.postMessage({ type: "error", message: m });

  try {
    status("fetching-loader");
    const loaderUrl = loaderPath || wasmPath.replace(/\.wasm$/, "");
    const resp = await fetch(loaderUrl);
    if (!resp.ok) throw new Error(`loader fetch failed: ${resp.status}`);
    const loaderBytesValue = new Uint8Array(await resp.arrayBuffer());
    if (Number.isInteger(loaderBytes) && loaderBytesValue.byteLength !== loaderBytes) {
      throw new Error(`loader byte length mismatch: expected ${loaderBytes}, got ${loaderBytesValue.byteLength}`);
    }
    if (loaderSha256 !== undefined) {
      if (typeof loaderSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(loaderSha256)
          || !globalThis.crypto?.subtle) {
        throw new Error("loader hash verification is unavailable");
      }
      const digest = await crypto.subtle.digest("SHA-256", loaderBytesValue);
      const actualHash = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
      if (actualHash !== loaderSha256.toLowerCase()) {
        throw new Error(`loader hash mismatch: expected ${loaderSha256}, got ${actualHash}`);
      }
    }
    let loaderSource;
    try {
      loaderSource = new TextDecoder("utf-8", { fatal: true }).decode(loaderBytesValue);
    } catch {
      throw new Error("loader is not valid UTF-8 JavaScript");
    }

    const autoRunMarker = "GraalVM.run(load_cmd_args(),config)";
    const markerIdx = loaderSource.lastIndexOf(autoRunMarker);
    if (markerIdx !== -1) {
      const iifeStart = loaderSource.lastIndexOf("(function()", markerIdx);
      if (iifeStart !== -1) {
        loaderSource = loaderSource.slice(0, iifeStart) + "/* auto-run stripped */";
      }
    }

    status("loading-loader-module");
    // The generated loader is verified above, but it is not safe to execute it
    // through Function/eval: the production /dev CSP deliberately excludes
    // unsafe-eval. A module Blob gives the loader its own scope, so append a
    // single explicit export bridge instead of relying on a global declaration.
    const loaderBlob = new Blob([
      `${loaderSource}\n;globalThis.__mcWebVerifiedGraalVM = GraalVM;\n`,
    ], { type: "text/javascript" });
    const loaderBlobUrl = URL.createObjectURL(loaderBlob);
    let GraalVM;
    try {
      await import(loaderBlobUrl);
      GraalVM = globalThis.__mcWebVerifiedGraalVM;
    } finally {
      URL.revokeObjectURL(loaderBlobUrl);
      delete globalThis.__mcWebVerifiedGraalVM;
    }

    if (!GraalVM || typeof GraalVM.run !== "function") {
      throw new Error("GraalVM.run not found after loader evaluation");
    }

    status("setting-up-transport");
    const { PacketTransport } = await import("./packet-transport.js?v=20260807-batch1");
    let commandHandler = null;
    const queuedCommands = [];
    let stateHandler = null;
    const dispatchCommand = (json) => {
      if (commandHandler) commandHandler(json);
      else queuedCommands.push(json);
    };
    // Why the page asked for the current "save-snapshot": "autosave" from
    // save-guard.js, otherwise "exit". Java answers synchronously inside
    // stateHandler, so sendSnapshot below can tag its answer with it.
    let snapshotReason = null;
    // Build 24 raw world files (see the mcWebBytes sources/sinks below).
    let worldBulk = null;
    const snapshotFiles = [];
    const dispatchState = (state, reason) => {
      if (stateHandler) {
        const saving = String(state) === "save-snapshot";
        if (saving) snapshotReason = reason === "autosave" ? "autosave" : "exit";
        try {
          stateHandler(String(state));
        } finally {
          if (saving) snapshotReason = null;
        }
      }
      // States sent before Java registers its handler are dropped on purpose:
      // they describe a client that is further along than the server lane's
      // own bookkeeping, never the other way around.
    };
    // Friends on a hosted world (lan-peer.js on the page). kind: 0 open,
    // 1 packet, 2 close. Events before Java registers are kept in order.
    let peerHandler = null;
    const queuedPeerEvents = [];
    const dispatchPeer = (kind, id, bytes) => {
      const base64 = bytes ? bytesToBase64(bytes) : "";
      if (peerHandler) peerHandler(kind, id, base64);
      else queuedPeerEvents.push([kind, id, base64]);
    };
    const transport = new PacketTransport(port, (msg) => {
      if (msg?.type === "command") dispatchCommand(msg.json);
      else if (msg?.type === "state") dispatchState(msg.state, msg.reason);
      else if (msg?.type === "peer-open") dispatchPeer(0, msg.id | 0, null);
      else if (msg?.type === "peer-packet") dispatchPeer(1, msg.id | 0, new Uint8Array(msg.bytes));
      else if (msg?.type === "peer-close") dispatchPeer(2, msg.id | 0, null);
      else if (msg?.type === "world-bulk") worldBulk = (msg.files || []).map((buffer) => new Uint8Array(buffer));
    });

    // Friends' outbound packets, queued per friend as [4-byte big-endian
    // length][packet] and posted once per flush instead of once per packet.
    // A joining friend is sent thousands of chunk packets a second; each
    // message was a structured clone plus a main-thread event on the host
    // page, then one data-channel send.
    const PEER_BATCH_LIMIT = 256 * 1024;
    const peerQueues = new Map();
    let peerFlushTimer = null;
    const flushPeer = (id) => {
      const queue = peerQueues.get(id);
      if (!queue) return;
      peerQueues.delete(id);
      let blob = queue.frames[0];
      if (queue.frames.length > 1) {
        blob = new Uint8Array(queue.bytes);
        let offset = 0;
        for (const frame of queue.frames) {
          blob.set(frame, offset);
          offset += frame.length;
        }
      }
      port.postMessage({ type: "peer-batch", id, bytes: blob.buffer }, [blob.buffer]);
    };
    const flushPeers = () => {
      if (peerFlushTimer) {
        clearTimeout(peerFlushTimer);
        peerFlushTimer = null;
      }
      for (const id of [...peerQueues.keys()]) flushPeer(id);
    };

    let bulk = new Int32Array(1 << 14);
    globalThis.mcWebServerTransport = {
      /** Build 15 send: sendBegin, put32 per 32 big-endian words, sendBulk. */
      sendBegin(wordCount) {
        const need = (wordCount + 31) & ~31;
        if (bulk.length < need) {
          let size = bulk.length;
          while (size < need) size *= 2;
          bulk = new Int32Array(size);
        }
      },
      put32(at, a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15, a16, a17, a18, a19, a20, a21, a22, a23, a24, a25, a26, a27, a28, a29, a30, a31) {
        const o = bulk;
        o[at + 0] = a0;
        o[at + 1] = a1;
        o[at + 2] = a2;
        o[at + 3] = a3;
        o[at + 4] = a4;
        o[at + 5] = a5;
        o[at + 6] = a6;
        o[at + 7] = a7;
        o[at + 8] = a8;
        o[at + 9] = a9;
        o[at + 10] = a10;
        o[at + 11] = a11;
        o[at + 12] = a12;
        o[at + 13] = a13;
        o[at + 14] = a14;
        o[at + 15] = a15;
        o[at + 16] = a16;
        o[at + 17] = a17;
        o[at + 18] = a18;
        o[at + 19] = a19;
        o[at + 20] = a20;
        o[at + 21] = a21;
        o[at + 22] = a22;
        o[at + 23] = a23;
        o[at + 24] = a24;
        o[at + 25] = a25;
        o[at + 26] = a26;
        o[at + 27] = a27;
        o[at + 28] = a28;
        o[at + 29] = a29;
        o[at + 30] = a30;
        o[at + 31] = a31;
      },
      sendBulk(length) {
        const words = bulk;
        const bytes = new Uint8Array(length);
        const full = length & ~3;
        let w = 0;
        for (let i = 0; i < full; i += 4, w++) {
          const word = words[w];
          bytes[i] = word >>> 24;
          bytes[i + 1] = word >>> 16;
          bytes[i + 2] = word >>> 8;
          bytes[i + 3] = word;
        }
        if (full < length) {
          const word = words[w];
          for (let i = full; i < length; i++) bytes[i] = word >>> (24 - ((i - full) << 3));
        }
        transport.send(bytes);
      },
      sendBase64(base64) {
        transport.send(base64ToBytes(base64));
      },
      /** Raw-call send: big-endian words from an opaque WasmGC int[]; no string or Proxy. */
      sendWords(words, length, read) {
        const bytes = new Uint8Array(length);
        for (let i = 0, w = 0; i < length; i += 4, w++) {
          const word = read(words, w) | 0;
          bytes[i] = word >>> 24;
          if (i + 1 < length) bytes[i + 1] = word >>> 16;
          if (i + 2 < length) bytes[i + 2] = word >>> 8;
          if (i + 3 < length) bytes[i + 3] = word;
        }
        transport.send(bytes);
      },
      flush() {
        transport.flush();
        flushPeers();
      },
      sendPeerWords(id, words, length, read) {
        const frame = new Uint8Array(4 + length);
        frame[0] = length >>> 24;
        frame[1] = length >>> 16;
        frame[2] = length >>> 8;
        frame[3] = length;
        for (let i = 0, w = 0; i < length; i += 4, w++) {
          const word = read(words, w) | 0;
          frame[4 + i] = word >>> 24;
          if (i + 1 < length) frame[5 + i] = word >>> 16;
          if (i + 2 < length) frame[6 + i] = word >>> 8;
          if (i + 3 < length) frame[7 + i] = word;
        }
        let queue = peerQueues.get(id);
        if (!queue) peerQueues.set(id, queue = { frames: [], bytes: 0 });
        queue.frames.push(frame);
        queue.bytes += frame.length;
        if (queue.bytes >= PEER_BATCH_LIMIT) flushPeer(id);
        else if (!peerFlushTimer) peerFlushTimer = setTimeout(flushPeers, 0);
      },
      closePeer(id) {
        // The friend's last packets (the disconnect reason) go out first.
        flushPeer(id);
        port.postMessage({ type: "peer-close", id });
      },
      onPacket(handler) {
        transport.onPacket((bytes) => handler(bytesToBase64(bytes)));
      },
    };

    // Build 24 world files as raw entries ([u16 BE path length][UTF-8 path][data]).
    // Sources: 3 = the chunk files the page sent before the world command
    // (arg -1 = count as 4 bytes, -2 = release). Sinks: 1 = one file of a save
    // snapshot, 2 = its end (tag = file count, -1 = the save failed).
    globalThis.mcWebBytes.sources[3] = (arg) => {
      if (arg === -2) {
        worldBulk = null;
        return null;
      }
      if (!worldBulk) return null;
      if (arg === -1) {
        const count = new Uint8Array(4);
        new DataView(count.buffer).setUint32(0, worldBulk.length);
        return count;
      }
      return worldBulk[arg] || null;
    };
    globalThis.mcWebBytes.sinks[1] = (bytes) => {
      snapshotFiles.push(bytes);
    };
    globalThis.mcWebBytes.sinks[2] = (bytes, count) => {
      const files = snapshotFiles.splice(0);
      const reason = snapshotReason || "exit";
      if (count < 0 || files.length !== count) {
        // Same answer as a failed JSON snapshot: nothing came back.
        port.postMessage({ type: "world-snapshot", json: "", reason });
        return;
      }
      const buffers = files.map((file) => file.buffer);
      port.postMessage({
        type: "world-snapshot-files",
        levelId: new TextDecoder().decode(bytes),
        files: buffers,
        reason,
      }, buffers);
    };

    globalThis.mcWebServerControl = {
      onCommand(handler) {
        commandHandler = handler;
        while (queuedCommands.length > 0) dispatchCommand(queuedCommands.shift());
      },
      onState(handler) {
        stateHandler = handler;
      },
      onPeer(handler) {
        peerHandler = handler;
        while (queuedPeerEvents.length > 0) handler(...queuedPeerEvents.shift());
      },
      /**
       * Ships the saved world directory back to the page. This is the only
       * path by which anything the server writes reaches the client realm's
       * filesystem, so a world that is not snapshotted cannot be reopened.
       */
      sendSnapshot(json) {
        port.postMessage({ type: "world-snapshot", json: String(json ?? ""), reason: snapshotReason || "exit" });
      },
    };

    globalThis.mcWebServerPump = (() => {
      let callback = null;
      let timer = null;
      let count = 0;
      let lastReportedTick = -1;
      // Per-pump-call durations and the gaps between pump starts. A slow
      // server tick shows as a big duration; a starving event loop shows as
      // a big gap with small durations. Both read as the user-visible
      // "~500 ms delay". Ring of the last 512 samples, drained by the host.
      const durations = new Float64Array(512);
      const gaps = new Float64Array(512);
      let head = 0;
      let lastStart = 0;
      return {
        register(cb) {
          callback = cb;
          if (!timer) {
            /*
             * Schedule the next pump only after the current Java call returns.
             * A repeating timer queues its next task while Java is still in a
             * long (>50 ms) chunk/save slice. That overdue timer can run before
             * MessagePort tasks which arrived during the slice, repeatedly
             * putting player-action packets behind server work. A recursive
             * timeout keeps the same 50 ms start-to-start cadence when Java is
             * under budget, but lets already-queued packet tasks run before the
             * next timer is even enqueued after an overrun.
             */
            // Anchor to an absolute cadence so timer overshoot does not add a
            // millisecond or two on every otherwise-cheap pump. After a long
            // callback, skip whole missed periods but leave at most one
            // immediate catch-up; that timer is created only after Java returns,
            // so MessagePort work which queued during Java gets the intervening
            // event-loop turn.
            let nextDeadline = performance.now() + 50;
            /*
             * Build 19: a timer created from inside a timer callback is clamped
             * to >= 4 ms once nesting passes 5 levels, and this loop always
             * schedules from inside its own callback. Whenever the server is
             * behind (delay 0) every pump therefore idled 4 ms for nothing.
             * A zero delay now wakes through a MessageChannel instead, which
             * has no clamp and still queues behind already-pending messages,
             * so player packets keep their turn. ?mcweb_pump_channel=0 restores
             * plain setTimeout.
             */
            const useChannel = new URLSearchParams(self.location?.search || "").get("mcweb_pump_channel") !== "0"
              && typeof MessageChannel === "function";
            const wake = useChannel ? new MessageChannel() : null;
            let wakePending = false;
            const schedule = (delay) => {
              if (wake && delay <= 0) {
                if (!wakePending) {
                  wakePending = true;
                  timer = -1;
                  wake.port2.postMessage(0);
                }
                return;
              }
              timer = setTimeout(run, delay);
            };
            const run = () => {
              timer = null;
              const start = performance.now();
              try {
                if (callback) {
                  if (lastStart > 0) {
                    gaps[head] = start - lastStart;
                  }
                  lastStart = start;
                  callback.run ? callback.run() : callback();
                  durations[head] = performance.now() - start;
                  head = (head + 1) & 511;
                  count++;
                }
              } finally {
                const end = performance.now();
                nextDeadline += 50;
                const lateness = end - nextDeadline;
                if (lateness >= 50) {
                  nextDeadline += Math.floor(lateness / 50) * 50;
                }
                schedule(Math.max(0, nextDeadline - end));
              }
            };
            if (wake) {
              wake.port1.onmessage = () => {
                wakePending = false;
                if (timer === -1) {
                  run();
                }
              };
            }
            schedule(Math.max(0, nextDeadline - performance.now()));
            // Ship the timing rings to the page for the frame graph
            // (?mcweb_framegraph=1). The host ignores these unless the
            // graph is on; 4 messages/s of small arrays is negligible.
            setInterval(() => {
              const samples = this.drainStats();
              if (samples.length > 0) {
                port.postMessage({ type: "pump-stats", samples });
              }
            }, 250);
          }
        },
        reportTick(n) {
          count = Number(n);
          // `count` is the number of completed Minecraft ticks, not pump
          // callbacks. A bounded catch-up pump may advance it by two or three,
          // so sampling only exact multiples (`count % 20 === 0`) can skip
          // every future update and leave the page's TPS counter frozen. Keep
          // the bridge low-rate, but sample by distance from the last value we
          // actually published. Five ticks bounds a 10 s TPS observation to
          // less than half a tick/second of endpoint quantisation.
          if (Number.isFinite(count)
              && (lastReportedTick < 0
                || count < lastReportedTick
                || count - lastReportedTick >= 5)) {
            lastReportedTick = count;
            port.postMessage({ type: "tick", count });
          }
        },
        drainStats() {
          // Snapshot and reset the rings; called on a 250 ms timer. Cheap:
          // at most 512 iterations. Pairs keep each gap aligned with the
          // duration that follows it, so the host graph lines them up.
          const samples = [];
          for (let i = 0; i < 512; i++) {
            if (durations[i] > 0 || gaps[i] > 0) {
              samples.push([
                durations[i] > 0 ? Math.round(durations[i] * 10) / 10 : 0,
                gaps[i] > 0 ? Math.round(gaps[i] * 10) / 10 : 0,
              ]);
            }
            durations[i] = 0;
            gaps[i] = 0;
          }
          return samples;
        },
      };
    })();

    globalThis.mcWebServerStatus = {
      lastFailure: null,
      reportProgress(stage) {
        port.postMessage({ type: "status", status: stage });
      },
      reportFailure(stage, type, message) {
        port.postMessage({ type: "error", message: `${stage}: ${type}: ${message}` });
      },
    };

    globalThis.mcWebGpu = {
      reportProgress(stage) {
        const value = String(stage);
        port.postMessage({ type: "server-stage", stage: value });
        if (value.startsWith("levelload:")) {
          port.postMessage({
            type: "server-load-progress",
            message: value.slice("levelload:".length),
          });
        }
      },
      reportJavaFailure(stage, type, message) {
        port.postMessage({ type: "error", message: `${stage}: ${type}: ${message}` });
      },
    };

    status("instantiating-wasm");
    const config = new GraalVM.Config();
    config.wasm_path = wasmPath;
    if (typeof WebAssembly.Module === "function" && wasmModule instanceof WebAssembly.Module) {
      // The page's Module: the loader fetches a 23-byte stub instead of the
      // 134 MiB image, and the hook instantiates the shared Module in its place.
      config.wasm_path = URL.createObjectURL(new Blob([WASM_SHARE_STUB], { type: "application/wasm" }));
      installWasmShareHook(wasmModule, wasmPath, (message) => {
        port.postMessage({ type: "server-stage", stage: `wasm:${message}` });
      });
    } else {
      port.postMessage({ type: "server-stage", stage: "wasm:compiling-own-copy" });
    }

    vm = await GraalVM.run(["--server"], config);

    status("server-vm-running");
    port.postMessage({ type: "ready" });
  } catch (err) {
    fail(String(err?.stack || err));
  }
};

function bytesToBase64(bytes) {
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  if (typeof Uint8Array.fromBase64 === "function") {
    return Uint8Array.fromBase64(base64);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
