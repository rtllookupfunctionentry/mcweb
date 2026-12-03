// The `hzweb` import module: what the game's std (web/std) and winit's web_worker
// backend call. Every worker that runs game code imports this file (the wasm-bindgen
// glue is rewritten to point here by web/tools/build.mjs) and calls `setup` before the
// module is instantiated.
//
// Calls block the calling worker with Atomics.wait (I/O, joins), except `winit_wait`,
// which suspends the game worker through JSPI so it can present frames and take input.

import * as fastfs from "./fastfs.js";

const ctx = {
  memory: null,
  args: [],
  env: [],
  channel: null, // Int32Array over this worker's I/O channel (see io-worker.js)
  channelF64: null,
  post: (msg) => self.postMessage(msg),
  // Game worker only:
  input: [], // pending input lines
  inputWaiter: null,
  state: new Float64Array([1, 1, 1, 0, 1, 1]),
  canvas: null,
  stdout: ["", "", ""],
};

const enc = new TextEncoder();
const dec = new TextDecoder();

export function setup(opts) {
  Object.assign(ctx, opts);
  if (opts.channel) {
    ctx.channel = new Int32Array(opts.channel);
    ctx.channelF64 = new Float64Array(opts.channel);
  }
}

/** The game worker's input from the page: lines of web_worker/input.rs's protocol. */
export function pushInput(lines) {
  for (const l of lines) ctx.input.push(l);
  const w = ctx.inputWaiter;
  ctx.inputWaiter = null;
  if (w) w();
}

export function setState(s) {
  ctx.state.set(s);
}

// Views over the whole memory, made again only when it grew (a grown shared memory hands out
// a new buffer; until then `memory.buffer` is the same object). The resources table answers
// ~400,000 calls on a cold start, and each made two or three views of its own.
let viewsOf = null;
let memU8 = null;
let memU64 = null;
let memData = null;
function views() {
  const b = ctx.memory.buffer;
  if (b !== viewsOf) {
    viewsOf = b;
    memU8 = new Uint8Array(b);
    memU64 = new BigUint64Array(b, 0, b.byteLength >>> 3);
    memData = new DataView(b);
  }
}
const u8 = () => (views(), memU8);
const ptr = (p) => p >>> 0;

/** Text out of shared memory (TextDecoder takes no shared views). */
function readText(p, len) {
  return dec.decode(u8().slice(ptr(p), ptr(p) + (len >>> 0)));
}

/** NUL-separated strings into `buf`; the full byte count either way. */
function writeList(list, buf, cap) {
  const bytes = enc.encode(list.map((s) => s + "\0").join(""));
  if (bytes.length <= cap >>> 0) u8().set(bytes, ptr(buf));
  return bytes.length;
}

export function now_ms() {
  return performance.timeOrigin + performance.now();
}

export function wall_ms() {
  return performance.timeOrigin + performance.now();
}

export function thread_spawn(start, stack) {
  ctx.post({ type: "spawn", start: ptr(start), stack: ptr(stack) });
  return 0;
}

export function hardware_concurrency() {
  return navigator.hardwareConcurrency || 4;
}

export function args_get(buf, cap) {
  return writeList(ctx.args, buf, cap);
}

export function env_get(buf, cap) {
  return writeList(ctx.env, buf, cap);
}

export function console_write(fd, p, len) {
  const text = ctx.stdout[fd] + readText(p, len);
  const lines = text.split("\n");
  ctx.stdout[fd] = lines.pop();
  for (const line of lines) (fd === 2 ? console.error : console.log)(line);
}

export function random_fill(p, len) {
  const out = u8();
  let at = ptr(p);
  let left = len >>> 0;
  while (left > 0) {
    const n = Math.min(left, 65536);
    const tmp = new Uint8Array(n);
    crypto.getRandomValues(tmp);
    out.set(tmp, at);
    at += n;
    left -= n;
  }
}

export function exit(code) {
  ctx.post({ type: "exit", code });
}

export function game_panicked(p, len) {
  ctx.post({ type: "panic", text: readText(p, len) });
}

/**
 * Sound (web/crates/horizon-web/src/audio.rs): where the game's ring of samples is, for
 * the page's AudioWorklet (page.js `startAudio`).
 */
export function audio_open(ring, frames, read, write, rate) {
  ctx.post({ type: "audio", ring: ptr(ring), frames: frames >>> 0, read: ptr(read), write: ptr(write), rate: rate >>> 0 });
}

// --- The resources table (fastfs.js): read-only resource files answered on this thread ---

let table = null;
let pack = null; // this worker's read-only access handle on /horizon/resources.pack

/** Before the module runs: the table page.js built, and a handle of this worker's own. */
export async function setupTable(sab) {
  if (!sab) return;
  try {
    const horizon = await (await navigator.storage.getDirectory()).getDirectoryHandle("horizon");
    pack = await (await horizon.getFileHandle("resources.pack")).createSyncAccessHandle({ mode: "read-only" });
    table = fastfs.view(sab);
  } catch (e) {
    // (no read-only handles in this browser: every call goes to the I/O worker)
    console.warn("resources table off:", e?.name || e);
  }
}

const OPEN = 1, CLOSE = 2, PREAD = 3, PWRITE = 4, TRUNCATE = 6, FLUSH = 7, STAT = 8, FSTAT = 14;
const WRITES = 2 | 4 | 8 | 16 | 32; // write, append, truncate, create, create new

function stat(out, cap, kind, size) {
  if (cap >>> 0 < 24) return -6n;
  views();
  const at = ptr(out);
  memData.setUint8(at, kind);
  memData.setBigUint64(at + 8, BigInt(size), true);
  memData.setFloat64(at + 16, fastfs.mtime(table), true);
  return 0n;
}

/** The table's answer, or undefined for the I/O worker's. */
function fromTable(op, args, out, cap) {
  views();
  // (the arguments are a u64 array: 8-aligned, as the BigUint64Array this was before needed)
  const base = ptr(args) >>> 3;
  const a = (i) => memU64[base + i];
  switch (op) {
    case OPEN:
    case STAT: {
      if (op === OPEN && Number(a(2)) & WRITES) return undefined;
      const mem = memU8;
      const at = Number(a(0));
      const len = Number(a(1));
      const e = fastfs.find(table, mem, at, len);
      if (e < 0) return undefined;
      const { size, kind } = fastfs.entry(table, e);
      if (op === STAT) return stat(out, cap, kind, kind === 1 ? size : 0);
      return kind === 1 ? BigInt(fastfs.FD_BASE + e) : undefined;
    }
    case CLOSE:
    case PREAD:
    case FSTAT:
    case PWRITE:
    case TRUNCATE:
    case FLUSH: {
      // Only these take an fd first. The other calls (MKDIR, READDIR, RENAME, ...) take
      // a path's address there, which is past FD_BASE once memory passes 1 GiB.
      const fd = Number(a(0));
      if (fd < fastfs.FD_BASE || fd - fastfs.FD_BASE >= table.head[0]) return undefined;
      const { at, size } = fastfs.entry(table, fd - fastfs.FD_BASE);
      switch (op) {
        case CLOSE:
          return 0n;
        case PREAD: {
          const pos = Math.min(Number(a(3)), size);
          const len = Math.min(Number(a(2)), size - pos);
          if (len <= 0) return 0n;
          return BigInt(pack.read(new Uint8Array(viewsOf, Number(a(1)), len), { at: at + pos }));
        }
        case FSTAT:
          return stat(out, cap, 1, size);
        case PWRITE:
        case TRUNCATE:
        case FLUSH:
          return -2n; // read-only
        default:
          return undefined;
      }
    }
    default:
      return undefined;
  }
}

/** A blocking request to the I/O worker over this worker's channel. */
export function io(op, args, out, cap) {
  if (table) {
    const r = fromTable(op, args, out, cap);
    if (r !== undefined) return r;
  }
  const ch = ctx.channel;
  ch[1] = op;
  ch[2] = ptr(args);
  ch[3] = ptr(out);
  ch[4] = cap >>> 0;
  Atomics.store(ch, 0, 1);
  Atomics.notify(ch, 0);
  while (Atomics.load(ch, 0) === 1) Atomics.wait(ch, 0, 1);
  const r = ctx.channelF64[3];
  Atomics.store(ch, 0, 0);
  return BigInt(r);
}

// --- winit (game worker) ---

export function winit_poll(buf, cap) {
  cap >>>= 0;
  const mem = u8();
  let at = ptr(buf);
  let used = 0;
  while (ctx.input.length) {
    const bytes = enc.encode(ctx.input[0] + "\n");
    if (used + bytes.length > cap) {
      if (used === 0) ctx.input.shift(); // a line longer than the buffer: dropped
      break;
    }
    mem.set(bytes, at);
    at += bytes.length;
    used += bytes.length;
    ctx.input.shift();
  }
  return used;
}

// The game's frame rate limit (its Max Framerate, lower while idle or unfocused), applied
// by `waitFor` on the display's own refreshes; 0 or 260 and up: every refresh.
let frameCap = 0;
let nextFrameAt = 0; // the frame grid's next slot, on performance.now()'s clock
let frameStart = 0; // when the last frame wait ended: the frame's work began
let lastRefresh = 0; // the last animation frame's time
let refreshMs = 1000 / 60; // the display's refresh interval, as the animation frames show it
// A hidden tab gets no animation frames: the game still runs (the world, the connection),
// at this pace.
const HIDDEN_FRAME_MS = 100;

export function frame_cap(fps) {
  frameCap = fps | 0;
}

/**
 * Whether a frame may start at `t` under the limit: slots on a fixed grid, so a limit the
 * display's rate doesn't divide holds on average, and a refresh up to a quarter of a slot
 * early counts (a 60 limit on a 59.94 Hz display draws every refresh).
 */
function frameDue(t) {
  if (frameCap <= 0 || frameCap >= 260) return true;
  const period = 1000 / frameCap;
  if (t < nextFrameAt - period / 4) return false;
  // (a late frame starts the grid again: none is rushed out to catch up)
  nextFrameAt = Math.max(nextFrameAt + period, t + period / 2);
  return true;
}

// A task of this worker's own, sooner than a timer's (nested timers wait 4 ms).
let soonChannel = null;
let soonRun = null;
function soon(run) {
  if (!soonChannel) {
    soonChannel = new MessageChannel();
    soonChannel.port1.onmessage = () => {
      const f = soonRun;
      soonRun = null;
      if (f) f();
    };
  }
  soonRun = run;
  soonChannel.port2.postMessage(0);
}

function waitFor(timeoutMs, frame, wake, seen) {
  return new Promise((resolve) => {
    let done = false;
    let timer = 0;
    const i32 = new Int32Array(ctx.memory.buffer);
    const index = ptr(wake) >>> 2;
    const finish = () => {
      if (done) return;
      done = true;
      ctx.inputWaiter = null;
      if (timer) clearTimeout(timer);
      if (frame) frameStart = performance.now();
      // Settles this call's own waitAsync, so none pile up (only these wait on the word).
      Atomics.notify(i32, index);
      resolve();
    };
    if (frame) {
      // A frame is due. One that kept up is drawn at the display's next refresh and no
      // sooner: drawing when input arrives or on a zero timeout (the game polls) made
      // several frames per refresh, of which the browser shows one, and took the cores the
      // other threads need. Input waits in `ctx.input` for that frame.
      const now = performance.now();
      if (frameStart && now - frameStart > refreshMs && frameDue(now)) {
        // The last frame took longer than a refresh: waiting for the next one would round
        // every frame up to a whole number of refreshes (45 FPS shown as 30). The next
        // starts once the browser has taken this one.
        soon(finish);
      } else {
        const onFrame = (t) => {
          if (done) return;
          const gap = t - lastRefresh;
          lastRefresh = t;
          // (the shortest gap seen lately: a skipped refresh doubles one)
          if (gap > 3 && gap < 50) refreshMs = Math.min(gap, refreshMs * 1.02);
          if (frameDue(t)) finish();
          else requestAnimationFrame(onFrame);
        };
        requestAnimationFrame(onFrame);
        timer = setTimeout(finish, timeoutMs > 0 ? Math.min(timeoutMs, HIDDEN_FRAME_MS) : HIDDEN_FRAME_MS);
      }
    } else {
      if (ctx.input.length) return setTimeout(finish, 0);
      ctx.inputWaiter = finish;
      if (timeoutMs >= 0) timer = setTimeout(finish, timeoutMs);
    }
    const w = Atomics.waitAsync(i32, index, seen | 0);
    if (w.async) w.value.then(finish);
    else setTimeout(finish, 0);
  });
}

export const winit_wait = new WebAssembly.Suspending(waitFor);

export function winit_cmd(op, a, b, text, len) {
  ctx.post({ type: "cmd", op, a, b, text: len ? readText(text, len) : "" });
}

export function winit_state(out) {
  new Float64Array(ctx.memory.buffer, ptr(out), 6).set(ctx.state);
}
