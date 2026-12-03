// The page: installs the game file into the browser's private storage, starts the I/O
// worker, the game worker (with the canvas) and one worker per game thread, forwards
// input to the game as web_worker/input.rs lines, and carries out the game's window
// requests (title, cursor, pointer lock, fullscreen).
import * as fastfs from "./fastfs.js";
import * as waypoints from "./waypoints.js";

const $ = (id) => document.getElementById(id);
const canvas = $("game");
const params = new URLSearchParams(location.search);
// On MC-Web: the game page (mcweb web/games/horizon/horizon.js) installed the game file and
// keeps the frame; the page's HorizonHost hears when the game starts, fails or quits.
const host = parent !== self ? parent.HorizonHost || null : null;
host?.hookKeys?.(self);
// Friends' worlds (friends.js): the I/O worker's streams to and from other browsers.
const friends = import("./friends.js").then((m) => m.start({ host, params })).catch(() => null);

const ROOT = "/horizon";
const RESOURCES = `${ROOT}/resources`;
const VERSION_FILE = `${RESOURCES}/.installed`;

function show(id, text) {
  for (const el of document.querySelectorAll(".panel")) el.hidden = el.id !== id;
  if (text !== undefined) $(`${id}-text`).textContent = text;
}

// --- Checks ---

function missing() {
  const out = [];
  if (!self.crossOriginIsolated) out.push("cross-origin isolation (the site's COOP/COEP headers)");
  if (!("Suspending" in WebAssembly)) out.push("WebAssembly JSPI (Chrome 137 or newer)");
  if (!navigator.storage || !navigator.storage.getDirectory) out.push("the private file system");
  if (!("transferControlToOffscreen" in canvas)) out.push("OffscreenCanvas");
  return out;
}

// --- Private storage ---

async function dirAt(path, create = true) {
  let d = await navigator.storage.getDirectory();
  for (const name of path.split("/").filter(Boolean)) d = await d.getDirectoryHandle(name, { create });
  return d;
}

async function readText(path) {
  try {
    const parts = path.split("/").filter(Boolean);
    const name = parts.pop();
    const dir = await dirAt(parts.join("/"), false);
    return await (await (await dir.getFileHandle(name)).getFile()).text();
  } catch {
    return null;
  }
}

/** The folders in a private-storage folder ([] when it isn't there). */
async function folderNames(path) {
  const out = [];
  try {
    for await (const [name, h] of (await dirAt(path, false)).entries()) if (h.kind === "directory") out.push(name);
  } catch {}
  return out;
}

async function writeFile(path, data) {
  const parts = path.split("/").filter(Boolean);
  const name = parts.pop();
  const dir = await dirAt(parts.join("/"));
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(data);
  await w.close();
}

/**
 * A game file (web/tools/pack.mjs): a gzip'd tar of the prepared resources, with
 * `horizon-game.json` first. Unpacked as it streams in: `game/...` into the game folder
 * (content mods), the rest into RESOURCES.
 */
async function install(file) {
  show("installing", "Opening the game file…");
  const stream = file.stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  let buf = new Uint8Array(0);
  let done = 0;
  let info = null;
  const need = async (n) => {
    while (buf.length < n) {
      const { value, done: end } = await reader.read();
      if (end) return false;
      const next = new Uint8Array(buf.length + value.length);
      next.set(buf);
      next.set(value, buf.length);
      buf = next;
    }
    return true;
  };
  const take = (n) => {
    const out = buf.subarray(0, n);
    buf = buf.subarray(n);
    return out;
  };
  const dec = new TextDecoder();
  const field = (h, at, len) => dec.decode(h.subarray(at, at + len)).replace(/\0.*$/s, "");
  const old = await dirAt(ROOT);
  await old.removeEntry("resources", { recursive: true }).catch(() => {});
  let longName = null;
  for (;;) {
    if (!(await need(512))) break;
    const h = take(512).slice();
    if (h.every((b) => b === 0)) break;
    let name = longName ?? (field(h, 345, 155) ? `${field(h, 345, 155)}/` : "") + field(h, 0, 100);
    longName = null;
    const size = parseInt(field(h, 124, 12).trim() || "0", 8);
    const type = String.fromCharCode(h[156] || 48);
    const padded = Math.ceil(size / 512) * 512;
    if (!(await need(padded))) throw new Error("the game file ends early");
    const body = take(padded).slice(0, size);
    if (type === "L") {
      longName = dec.decode(body).replace(/\0.*$/s, "");
      continue;
    }
    name = name.replace(/^\.?\//, "");
    if (name.includes("..")) throw new Error(`bad path in the game file: ${name}`);
    const dest = name.startsWith("game/") ? `${ROOT}/${name}` : `${RESOURCES}/${name}`;
    if (type === "5") {
      await dirAt(dest);
    } else if (type === "0" || type === "\0") {
      if (name === "horizon-game.json") info = JSON.parse(dec.decode(body));
      await writeFile(dest, body);
      done += size;
      if (done % (8 << 20) < size) show("installing", `Installing… ${(done / 1048576).toFixed(0)} MB`);
    }
  }
  if (!info) throw new Error("not a Horizon game file (no horizon-game.json)");
  await writeFile(VERSION_FILE, JSON.stringify(info));
  return info;
}

// --- Input: web_worker/input.rs lines ---

const pct = (s) => encodeURIComponent(s);
const mods = (e) => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0);
let game = null;
let pending = [];
let flushQueued = false;

function send(line) {
  pending.push(line);
  if (!flushQueued) {
    flushQueued = true;
    queueMicrotask(() => {
      flushQueued = false;
      if (game) game.postMessage({ type: "input", lines: pending });
      pending = [];
    });
  }
}

/**
 * The canvas's pixels per CSS pixel. A weak device draws at one per CSS pixel at most: on a
 * dense screen (a Chromebook at 1.25x-2x) the game would fill 1.5-4 times the pixels.
 */
function pixelRatio() {
  const dpr = devicePixelRatio || 1;
  return dpr > 1 && lowEnd() ? 1 : dpr;
}

function state() {
  const dpr = pixelRatio();
  const r = canvas.getBoundingClientRect();
  return [
    Math.max(1, Math.round(r.width * dpr)),
    Math.max(1, Math.round(r.height * dpr)),
    dpr,
    document.hasFocus() ? 1 : 0,
    screen.width,
    screen.height,
  ];
}

function sendState() {
  const s = state();
  if (game) game.postMessage({ type: "state", state: s });
  send(`rs\t${s[0]}\t${s[1]}\t${s[2]}`);
}

// Keys the browser would act on (Tab focus, F-keys, Ctrl+W is impossible) stay with the game.
const KEEP = new Set(["Tab", "F1", "F3", "F5", "F11", "Backspace", "Space", "Slash", "Quote", "ArrowUp", "ArrowDown"]);

// --- Controllers ---
// A worker can't read navigator.getGamepads(), so the page reads the pad in play once per
// display frame and sends its state when it changes: `gp id buttons lx ly rx ry lt rt`
// (winit platform/web_worker.rs). The game reads it as its own controller code reads gilrs
// on desktop. Xbox and DualShock / DualSense pads come in the browser's "standard" layout.
// The pad in play is the one last pressed or moved; `gp` alone means none is connected.
let padLine = "";
let padIndex = -1;
const padStamp = new Map(); // index -> the input last seen, to notice which pad moved
function padState(p) {
  let bits = 0;
  for (let i = 0; i < Math.min(17, p.buttons.length); i++) if (p.buttons[i].pressed) bits |= 1 << i;
  const ax = (i) => {
    const v = p.axes[i] ?? 0;
    return Math.round(v * 1000) / 1000;
  };
  const trig = (i) => Math.round((p.buttons[i]?.value ?? 0) * 1000) / 1000;
  return [bits, ax(0), ax(1), ax(2), ax(3), trig(6), trig(7)];
}
// Read every display frame only while a pad is connected: a frame callback on this page each
// refresh made the browser run the page's frame steps 60 times a second for nothing on the
// (usual) device without one. A pad that connects says so ("gamepadconnected", on its first
// press, as Chrome exposes pads), and a check each second catches one that didn't.
let padFrame = 0;
const padSoon = () => {
  if (!padFrame) padFrame = requestAnimationFrame(pollPads);
};
function pollPads() {
  padFrame = 0;
  let pads;
  try {
    pads = navigator.getGamepads ? navigator.getGamepads() : [];
  } catch {
    return; // a permissions policy can forbid it
  }
  let any = false;
  let live = false;
  let liveState = null;
  for (const p of pads) {
    if (!p || !p.connected) continue;
    any = true;
    const st = padState(p);
    const key = st.join(",");
    const was = padStamp.get(p.index);
    // Touched (a button, or a stick past its rest): this pad takes over, as on desktop.
    const touched = was !== undefined && was !== key && (st[0] !== 0 || st.slice(1, 5).some((v) => Math.abs(v) > 0.5) || st[5] > 0.5 || st[6] > 0.5);
    padStamp.set(p.index, key);
    if (touched || padIndex === -1 || !pads[padIndex]?.connected) padIndex = p.index;
    if (p.index === padIndex) {
      live = true;
      liveState = st;
    }
  }
  for (const i of padStamp.keys()) if (!pads[i]?.connected) padStamp.delete(i);
  let line = "gp";
  if (live) {
    const p = pads[padIndex];
    line = `gp\t${pct(p.id || "Controller")}\t${(liveState || padState(p)).join("\t")}`;
  } else padIndex = -1;
  if (line !== padLine && game) {
    padLine = line;
    send(line);
  }
  if (any) padSoon();
}

function hookInput() {
  pollPads();
  addEventListener("gamepadconnected", padSoon);
  addEventListener("gamepaddisconnected", padSoon);
  setInterval(() => {
    if (!padFrame) pollPads();
  }, 1000);
  const key = (down) => (e) => {
    if (e.code === "Escape" && down) lastEscape = performance.now();
    // Touchpads (as the Java build): in a screen opened from the world (inventory,
    // chests), R right-clicks at the cursor, held R drags. R stays a letter in chat
    // and once something other than E/Q/F has been typed in that screen (signs, anvils).
    // With Touchpad mode on (the checkbox under PLAY), R is the right mouse button in the
    // world too: tap to place or use, hold to eat, draw a bow or block.
    if (touchpadMode() && inWorld && !typing && e.code === "KeyR" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (!e.repeat) send(`${down ? "md" : "mu"}\t2`);
      e.preventDefault();
      return;
    }
    if (down && wantLock) lastInput = { what: e.code, at: performance.now() };
    if (down && !wantLock && /^Key[A-Z]$/.test(e.code) && !/^Key[EQF]$/.test(e.code)) typing = true;
    if (down && wantLock) typing = e.code === "KeyT" || e.code === "Slash";
    // ` is F3 while playing, for keyboards without F keys (as the Java build).
    const f3 = e.code === "Backquote" && wantLock;
    const [code, name] = f3 ? ["F3", "F3"] : [e.code, e.key];
    if (down && wantLock && !document.pointerLockElement) lock();
    send(`${down ? "kd" : "ku"}\t${pct(code)}\t${pct(name)}\t${e.location}\t${e.repeat ? 1 : 0}\t${mods(e)}`);
    if (KEEP.has(e.code) || e.ctrlKey || document.pointerLockElement) e.preventDefault();
  };
  window.addEventListener("keydown", key(true));
  window.addEventListener("keyup", key(false));
  // The browser let go of the cursor (its own Escape, or the tab lost it) while the game
  // still wants it: the game hears Escape, so it pauses as a window losing focus does.
  document.addEventListener("pointerlockchange", () => {
    if (document.pointerLockElement === canvas) lockedAt = performance.now();
    if (document.pointerLockElement || !wantLock) return;
    if (performance.now() - lastEscape < 300) return;
    send("kd\tEscape\tEscape\t0\t0\t0");
    send("ku\tEscape\tEscape\t0\t0\t0");
  });
  // One move per event, not its coalesced parts: while the cursor is locked, Chrome gives
  // the coalesced parts of a fast mouse's (500-1000 Hz) moves wrong movementX/Y, now and
  // then far too big, which flicked the camera; the event's own movement is their sum.
  // A lone jump is dropped too: the first move after a lock, and one far bigger than the
  // moves around it (Chrome's locked-cursor spikes without raw input). A real fast turn
  // builds up over several moves, so it goes through.
  let recent = 0;
  canvas.addEventListener("pointermove", (e) => {
    const dpr = pixelRatio();
    let dx = e.movementX || 0;
    let dy = e.movementY || 0;
    if (document.pointerLockElement === canvas) {
      const size = Math.hypot(dx, dy);
      if (lockedAt && performance.now() - lockedAt < 120) {
        lockedAt = 0;
        recent = 0;
        dx = dy = 0;
      }
      // (800: a fast flick of a high-DPI mouse is a few hundred counts a frame; the spikes are thousands)
      else if (size > 800 && size > 10 * Math.max(recent, 12)) dx = dy = 0;
      else recent = recent * 0.7 + size * 0.3;
    } else recent = 0;
    send(`mm\t${e.offsetX * dpr}\t${e.offsetY * dpr}\t${dx}\t${dy}`);
  });
  // Buttons come from mouse events, not pointer events: a pointer event fires only for the
  // first button held (left held + right = no event), and setPointerCapture throws while
  // the cursor is locked, which lost every click in the world. Each button is sent once
  // down and once up; window catches a release outside the canvas.
  const BUTTON = [0, 1, 2, 3, 4];
  const held = new Set();
  canvas.addEventListener("mousedown", (e) => {
    canvas.focus();
    if (wantLock) lastInput = { what: "mouse", at: performance.now() };
    if (wantLock && !document.pointerLockElement) lock();
    const b = BUTTON[e.button] ?? 0;
    if (!held.has(b)) {
      held.add(b);
      send(`md\t${b}`);
    }
    e.preventDefault();
  });
  window.addEventListener("mouseup", (e) => {
    const b = BUTTON[e.button] ?? 0;
    if (held.delete(b)) send(`mu\t${b}`);
  });
  // Focus lost with a button down (alt-tab mid-click): let go of it, as a native window does.
  window.addEventListener("blur", () => {
    for (const b of held) send(`mu\t${b}`);
    held.clear();
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener(
    "wheel",
    (e) => {
      send(`wh\t${e.deltaX}\t${e.deltaY}\t${e.deltaMode}`);
      e.preventDefault();
    },
    { passive: false },
  );
  canvas.addEventListener("pointerenter", () => send("ce"));
  canvas.addEventListener("pointerleave", () => send("cl"));
  window.addEventListener("focus", () => {
    send("fo\t1");
    sendState();
  });
  window.addEventListener("blur", () => {
    send("fo\t0");
    sendState();
  });
  document.addEventListener("visibilitychange", () => send(`oc\t${document.hidden ? 1 : 0}`));
  window.addEventListener("pagehide", () => send("cr"));
  new ResizeObserver(sendState).observe(canvas);
  matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener?.("change", sendState);
}

// --- The game's window requests (web_worker/window.rs Cmd) ---

let wantLock = false;
/** A screen where R is a letter (chat, signs...): see hookInput's touchpad R. */
let typing = false;
let lastEscape = 0;

/** The game has had the cursor once: screens from here on are opened from a world. */
let inWorld = false;
/**
 * The social hotkey (horizon.js hotkeyBlocked) stays a letter while a screen may take text,
 * as the Java build's mc-social.js: with the cursor free, unless the screen came from Escape,
 * E or L (pause, inventory, advancements) or from the game itself (death), and nothing has
 * been typed in it. Outside a world the menus have text boxes, so it stays a letter there too.
 */
const NO_TEXT_OPENERS = new Set(["Escape", "KeyE", "KeyL", "game"]);
let lastInput = { what: null, at: -Infinity };
let screenOpener = "game";
globalThis.hzTextMayBeOpen = () => !wantLock && (!inWorld || typing || !NO_TEXT_OPENERS.has(screenOpener));
/** Touchpad mode (the checkbox under PLAY on the game's page, remembered per browser). */
function touchpadMode() {
  try {
    return localStorage.getItem("mcweb.touchpadMode") === "1";
  } catch {
    return false;
  }
}

let relockTimer = 0;
/** When the cursor was last locked (the first move after it is dropped: pointermove). */
let lockedAt = 0;
/** Raw mouse input (no OS acceleration, none of Chrome's locked-cursor spikes) where the browser has it. */
function lockRaw() {
  const p = canvas.requestPointerLock({ unadjustedMovement: true });
  if (p && p.catch) p.catch(() => canvas.requestPointerLock()?.catch?.(() => {}));
}
function lock() {
  lockRaw();
  // A lock the browser refused (right after its own Escape) is asked for again shortly,
  // and after that on the next key or click (hookInput), as the Java build's relock.
  clearTimeout(relockTimer);
  relockTimer = setTimeout(() => {
    if (wantLock && !document.pointerLockElement && !document.hidden) lockRaw();
  }, 1300);
}

function command(m) {
  switch (m.op) {
    case 1:
      document.title = m.text || "Horizon";
      break;
    case 2:
      canvas.style.cursor = m.a ? cursorName : "none";
      cursorHidden = !m.a;
      break;
    case 3:
      if (wantLock && m.a !== 2) screenOpener = performance.now() - lastInput.at < 1000 ? lastInput.what : "game";
      wantLock = m.a === 2;
      if (wantLock) typing = false;
      if (wantLock) inWorld = true;
      if (wantLock) lock();
      else if (document.pointerLockElement) document.exitPointerLock();
      break;
    case 4:
      if (m.a) document.documentElement.requestFullscreen?.().catch(() => {});
      else if (document.fullscreenElement) document.exitFullscreen();
      break;
    case 5:
      cursorName = m.text || "default";
      if (!cursorHidden) canvas.style.cursor = cursorName;
      break;
    case 9:
      canvas.focus();
      break;
    case 10:
      show("ended", "The game has closed.");
      break;
  }
}
let cursorName = "default";
let cursorHidden = false;

// --- Start ---

let module = null;
let memory = null;
let ioWorker = null;
let table = null; // the resources table (fastfs.js), shared by every worker
let args = [];
let env = [];
const earlyThreads = [];

/**
 * The resources table (fastfs.js), from the I/O worker: it reads resources.idx (7.7 MB of JSON
 * for build 18's 82,836 files) once for the table and for itself, off this thread, while the
 * game's module compiles. This page parsed it too, on the thread its input runs on.
 * An I/O worker that never answers (one from before the "table" message) leaves it to this
 * page, as before.
 */
function ioTable() {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    let done = false;
    const finish = (sab) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      port1.close();
      resolve(sab);
    };
    const timer = setTimeout(() => fastfs.build().then(finish), 30000);
    port1.onmessage = (e) => finish(e.data?.table ?? null);
    ioWorker.postMessage({ type: "table", port: port2 }, [port2]);
  });
}

function channel() {
  const sab = new SharedArrayBuffer(64);
  ioWorker.postMessage({ type: "channel", channel: sab });
  return sab;
}

// Thread workers between threads (thread-worker.js): a new thread goes to one of these first.
const idleThreads = [];
/** Every thread worker made, to end them all when the game is stopped from here. */
const allThreads = [];

function newThreadWorker(first) {
  const w = new Worker(new URL("./thread-worker.js", import.meta.url), { type: "module", name: "horizon thread" });
  allThreads.push(w);
  w.onmessage = fromWorker;
  w.onerror = (e) => fatal(`A game thread failed: ${e.message}`);
  w.postMessage({ module, memory, args, env, channel: channel(), table, ...first });
}

// Loading starts far more threads at once than the game runs afterwards, and each worker
// left over keeps its own JS heap, instance of the game and file handle for nothing. Every
// half minute, the workers that stayed idle through all of it (the fewest idle at any moment)
// beyond a few kept for the next burst are ended, the longest idle first.
// (a weak device keeps one per core, from two: a 2-core Chromebook kept 4, ~2 workers more
// than its loaders' bursts take, each with its own JS heap)
const IDLE_KEPT = Math.min(Math.max(navigator.hardwareConcurrency || 4, lowEnd() ? 2 : 4), 8);
let fewestIdle = 0;
setInterval(() => {
  for (let extra = Math.min(fewestIdle, idleThreads.length) - IDLE_KEPT; extra > 0; extra--) {
    const w = idleThreads.shift();
    w.terminate();
    allThreads.splice(allThreads.indexOf(w), 1);
  }
  fewestIdle = idleThreads.length;
}, 30000);

function spawnThread(start, stack) {
  if (!memory) return earlyThreads.push([start, stack]);
  const w = idleThreads.pop();
  fewestIdle = Math.min(fewestIdle, idleThreads.length);
  if (w) w.postMessage({ type: "thread", start, stack });
  else newThreadWorker({ type: "thread", start, stack });
}

function fromWorker(e) {
  const m = e.data;
  switch (m.type) {
    case "idle":
      idleThreads.push(e.target);
      break;
    case "spawn":
      spawnThread(m.start, m.stack);
      break;
    case "memory":
      memory = m.memory;
      ioWorker.postMessage({ type: "memory", memory, relay: relayUrl(), table });
      for (const [s, k] of earlyThreads.splice(0)) spawnThread(s, k);
      // Workers ready before the loaders ask (they start a thread per core at once).
      for (let i = earlyThreads.length; i < Math.min(navigator.hardwareConcurrency || 4, 16); i++)
        newThreadWorker({ type: "warm" });
      break;
    case "cmd":
      command(m);
      break;
    case "audio":
      startAudio(m);
      break;
    case "panic":
      fatal(m.text);
      break;
    case "lost":
      // The graphics context is gone: ask the game to save and close as a closed window
      // does, and stop it either way after 10 seconds.
      if (!lost) {
        lost = true;
        send("cr");
        setTimeout(() => fatal(`${LOST} Anything since the last autosave (every 5 minutes) may be lost.`), 10000);
      }
      break;
    case "exit":
      if (lost) {
        fatal(`${LOST} Your world was saved.`);
        break;
      }
      clearInterval(beatTimer);
      stopAudio();
      show("ended", m.code ? `The game stopped (code ${m.code}).` : "The game has closed.");
      host?.quit?.();
      break;
  }
}

// --- Sound: the game's ring of samples (horizon-web audio.rs), played by audio-worklet.js ---

let audio = null;

/** A context the browser started suspended (no click yet) starts on the next key or click. */
function resumeAudio() {
  if (audio && audio.state === "suspended") audio.resume().catch(() => {});
}

async function startAudio(m) {
  if (audio || !memory) return;
  try {
    audio = new AudioContext({ sampleRate: m.rate, latencyHint: "interactive" });
    await audio.audioWorklet.addModule(new URL("./audio-worklet.js", import.meta.url));
    const node = new AudioWorkletNode(audio, "horizon-audio", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    node.port.postMessage({ buffer: memory.buffer, ring: m.ring, frames: m.frames, read: m.read, write: m.write });
    node.connect(audio.destination);
    for (const type of ["keydown", "pointerdown"]) window.addEventListener(type, resumeAudio, true);
    resumeAudio();
  } catch (e) {
    // (the game plays on, unheard)
    console.warn("no sound:", e);
  }
}

function stopAudio() {
  if (audio && audio.state !== "closed") audio.close().catch(() => {});
}

let lost = false;
let failed = false;
const LOST = "The browser lost its graphics (the graphics driver reset or ran out of memory). Press PLAY to start again.";

function fatal(text) {
  if (failed) return;
  failed = true;
  clearInterval(beatTimer);
  // The game goes no further: end its threads, so nothing keeps running behind the message.
  for (const w of [game, ...allThreads]) w?.terminate();
  friends.then((f) => f?.stop());
  stopAudio();
  console.error(text);
  show("crashed", text);
  host?.failed?.(text, lost ? "lost" : "fatal");
}

// --- Health, for the site: a beat every 2 s to the game page (horizon.js), which notices a
// game that died without a word (the browser killed it, usually out of memory) and reports
// it with the last beat. A few numbers each beat; the device and graphics once.
let beatTimer = 0;
let beatInfo = null;
const beatStart = performance.now();
let worldAt = 0;
function glInfo() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return { webgl2: false };
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const out = {
      renderer: String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER)).slice(0, 120),
      vendor: String(gl.getParameter(dbg ? dbg.UNMASKED_VENDOR_WEBGL : gl.VENDOR)).slice(0, 60),
      maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      maxLayers: gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS),
    };
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return out;
  } catch {
    return null;
  }
}
function beat() {
  const now = performance.now();
  if (inWorld && !worldAt) worldAt = now;
  const MB = (n) => Math.round(n / 1048576);
  const pm = performance.memory;
  try {
    host.beat({
      up: Math.round(now - beatStart),
      wasmMB: memory ? MB(memory.buffer.byteLength) : 0,
      js: pm ? { used: MB(pm.usedJSHeapSize), total: MB(pm.totalJSHeapSize), limit: MB(pm.jsHeapSizeLimit) } : null,
      inWorld,
      locked: wantLock,
      worldMs: worldAt ? Math.round(now - worldAt) : 0,
      threads: allThreads.length,
      idle: idleThreads.length,
      lost,
      px: [canvas.clientWidth, canvas.clientHeight, pixelRatio()],
      device: beatInfo,
    });
  } catch {}
}
function startBeats() {
  if (!host?.beat || beatTimer) return;
  beatInfo = {
    ua: navigator.userAgent,
    cros: /\bCrOS\b/.test(navigator.userAgent),
    deviceMemory: navigator.deviceMemory ?? null,
    cores: navigator.hardwareConcurrency ?? null,
    dpr: devicePixelRatio || 1,
    screen: [screen.width, screen.height],
    lowEnd: lowEnd(),
    gl: glInfo(),
  };
  beat();
  beatTimer = setInterval(beat, 2000);
}

/**
 * Where the game's TCP goes: on the MC-Web site, the Horizon server's socket
 * (mcweb server/hzserver.js, which reaches only that server, whatever address the game
 * dialed); `?relay=ws://host/relay` for a local web/relay.
 */
function relayUrl() {
  if (params.get("relay")) return params.get("relay");
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/horizon/socket`;
}

/** servers.dat (uncompressed NBT) holding one entry, as vanilla writes it. */
function serversDat(name, ip) {
  const out = [];
  const str = (s) => {
    const b = new TextEncoder().encode(s);
    out.push(b.length >> 8, b.length & 255, ...b);
  };
  out.push(10);
  str("");
  out.push(9);
  str("servers");
  out.push(10, 0, 0, 0, 1);
  out.push(8);
  str("name");
  str(name);
  out.push(8);
  str("ip");
  str(ip);
  out.push(0, 0);
  return new Uint8Array(out);
}

/**
 * Every player's low-end settings (build 10): options.txt at its cheapest for the things that
 * cost frames, a 4-chunk view (3 on weak devices, as before). Comfort and cheap settings
 * (View Bobbing, FOV Effects, sound, vignette, chunk fade-in) stay at vanilla's defaults.
 * - graphicsPreset "fast": the label; the values below are under Fast's own (it never re-applies).
 * - particles 2 Minimal; entityDistanceScaling 0.5 its lowest; prioritizeChunkUpdates 0 threaded;
 *   textureFiltering 0 none with maxAnisotropyBit 1 (Fast's); weatherRadius 3 its lowest;
 *   menuBackgroundBlurriness 0 (no menu blur pass).
 */
const lowOptions = (weak) => ({
  renderDistance: weak ? "3" : "4",
  simulationDistance: "5",
  graphicsPreset: '"fast"',
  ao: "false",
  renderClouds: '"false"',
  entityShadows: "false",
  biomeBlendRadius: "0",
  particles: "2",
  mipmapLevels: "0",
  entityDistanceScaling: "0.5",
  prioritizeChunkUpdates: "0",
  cutoutLeaves: "false",
  improvedTransparency: "false",
  weatherRadius: "3",
  menuBackgroundBlurriness: "0",
  textureFiltering: "0",
  maxAnisotropyBit: "1",
});
/** GUI Scale 3 for everyone, on every device (first start, and once for installs from before: .gui-3). */
const GUI_OPTIONS = { guiScale: "3" };
/** Horizon's own expensive graphics (horizon-graphics.txt) off for every player (build 10). */
const LOW_GRAPHICS_10 = {
  lodDistance: "0",
  animatedTextures: "false",
  entityCulling: "true",
  hdr: "false",
  taa: "false",
  fxaa: "false",
  upscaling: "native",
  frameGeneration: "off",
};
/**
 * First-start options.txt: the low-end settings above, and the Connected Glass pack
 * (game/resourcepacks/connected-glass, from the game file) on.
 * `version` is the game's data version, so the options fixers leave the file alone.
 */
const firstOptions = (weak) =>
  [
    "version:5023",
    ...Object.entries(lowOptions(weak)).map(([k, v]) => `${k}:${v}`),
    ...Object.entries(GUI_OPTIONS).map(([k, v]) => `${k}:${v}`),
    'resourcePacks:["vanilla","file/connected-glass"]',
    "",
  ].join("\n");
/**
 * Weak devices, as the Java build's `mcWebLowEnd`: 4 cores or fewer, 4 GB or less, every
 * Chromebook; `?lowend=1` / `?lowend=0` overrides.
 */
function lowEnd() {
  const forced = params.get("lowend");
  if (forced !== null) return forced !== "0";
  return (
    (navigator.hardwareConcurrency || 4) <= 4 || (navigator.deviceMemory || 8) <= 4 || /\bCrOS\b/.test(navigator.userAgent)
  );
}
/** The light settings a weak device gets once (the Java build's): options.txt, then horizon-graphics.txt. */
const LOW_OPTIONS = {
  renderDistance: "3",
  ao: "false",
  biomeBlendRadius: "0",
  renderClouds: '"false"',
  particles: "2",
  entityShadows: "false",
  entityDistanceScaling: "0.5",
  mipmapLevels: "0",
  maxFps: "60",
  enableVsync: "false",
};
const LOW_GRAPHICS = { resolutionScale: "75", animatedTextures: "false", entityCulling: "true" };
/**
 * Added later (marker .lowend-7), on their own so a player's changes to the settings above stay:
 * - textureBudgetMiB 8: block textures in 16 px layers (vanilla's size), not 64: one 64 px
 *   texture sizes every layer, and the ~2,900 layers (9 built-in mods) at 32 px would be
 *   11 MiB, over the budget; at 16 px they are 2.8 MiB (3.8 MiB with mips) in two arrays of
 *   up to 2048 layers.
 * - workers: chunk threads leave two cores (the game's and the world's threads), not one:
 *   a browser has no thread priorities to keep them behind the frame.
 */
const lowWorkers7 = () => String(Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
const lowGraphics7 = () => ({
  textureBudgetMiB: "8",
  workers: lowWorkers7(),
});
/**
 * Added later (marker .lowend-11): chunk threads at most 4, and 3 with 4 GB or less. Under
 * .lowend-7 an 8-core ARM Chromebook (4 GB, four of the cores little) ran 6, each meshing and
 * generating with its own buffers in the game's memory, which never shrinks, and on cores the
 * game's own threads need. Set only where `workers` is still .lowend-7's value (or missing),
 * so a player's own choice stays.
 */
const lowWorkers11 = () => String(Math.min(Number(lowWorkers7()), (navigator.deviceMemory || 8) <= 4 ? 3 : 4));
/** `key:value` lines of `text` with `set`'s keys replaced or added. */
function mergeLines(text, set) {
  const lines = (text || "").split("\n").filter((l) => l && !(l.split(":")[0] in set));
  for (const [k, v] of Object.entries(set)) lines.push(`${k}:${v}`);
  return new TextEncoder().encode(lines.join("\n") + "\n");
}
// --- Files from the player's computer ---
// The game's Open ... Folder buttons ask for a file picker (io-worker.js `files.mcweb`), and a resource pack
// .zip (or several) dropped on the page goes into the resource packs folder. The io worker writes them.

const PACKS_DIR = `${ROOT}/game/resourcepacks`;
const zipOnly = (dir) => /\/(resourcepacks|shaderpacks|datapacks|mods)$/.test(dir);

/** The site's page (games/horizon/packs.js): packs added there while the game runs. */
self.HorizonAddPacks = (files) => {
  if (!ioWorker) return false;
  sendFiles(PACKS_DIR, files);
  return true;
};

function sendFiles(dir, files) {
  const list = Array.from(files || []).filter((f) => f && f.size > 0);
  if (!list.length || !ioWorker) return;
  if (dir === PACKS_DIR) return sendPacks(list);
  ioWorker.postMessage({ type: "put-files", dir, files: list });
  note(`Adding ${list.length === 1 ? list[0].name : `${list.length} files`}…`);
}

/**
 * Resource packs: a zip with the pack in a folder inside it is fixed first (packzip.js), and one
 * that isn't a resource pack is refused with the reason, as the game would only leave it out.
 */
async function sendPacks(list) {
  const { prepare } = await import("./packzip.js");
  const ready = [];
  const refused = [];
  for (const file of list) {
    try {
      const r = await prepare(file);
      if (r.problem) refused.push(`${file.name} ${r.problem}`);
      else ready.push(r.file);
    } catch (e) {
      refused.push(`${file.name}: ${e?.message || e}`);
    }
  }
  if (ready.length) {
    ioWorker.postMessage({ type: "put-files", dir: PACKS_DIR, files: ready });
    note(`Adding ${ready.length === 1 ? ready[0].name : `${ready.length} packs`}…`);
  }
  if (refused.length) setTimeout(() => note(`Not added: ${refused.join(". ")}.`), ready.length ? 2500 : 0);
}

/** A short line at the top of the page (no game UI needed). */
let noteBox = null;
let noteTimer = 0;
function note(text, button = null) {
  if (!noteBox) {
    noteBox = document.createElement("div");
    noteBox.style.cssText = "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:10000;background:#1e1e1ef0;color:#fff;"
      + "font:14px system-ui,sans-serif;padding:10px 14px;border:2px solid #fff4;border-radius:8px;display:flex;gap:10px;align-items:center;max-width:90vw";
    document.body.appendChild(noteBox);
  }
  noteBox.replaceChildren(document.createTextNode(text));
  if (button) noteBox.appendChild(button);
  noteBox.style.display = "flex";
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { noteBox.style.display = "none"; }, button ? 20000 : 5000);
}

/** The picker for `dir`: at once when the click that asked for it still counts, else behind a button. */
function pickFiles(dir) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  if (zipOnly(dir)) input.accept = ".zip,application/zip,application/x-zip-compressed";
  input.onchange = () => sendFiles(dir, input.files);
  if (navigator.userActivation?.isActive) {
    input.click();
    return;
  }
  const button = document.createElement("button");
  button.textContent = "Choose files";
  button.style.cssText = "font:inherit;padding:4px 10px;cursor:pointer";
  button.onclick = () => {
    noteBox.style.display = "none";
    input.click();
  };
  note(`Add files to ${dir.split("/").pop()}:`, button);
}

function fromIo(m) {
  if (m?.type === "pick-files") return pickFiles(m.dir);
  if (m?.type === "waypoints-saved") return waypoints.saved(m.k, m.text);
  if (m?.type === "put-files-done") {
    const where = m.dir === PACKS_DIR ? "Added: pick it in Options > Resource Packs." : `Added to ${m.dir.split("/").pop()}.`;
    return note(m.error ? `Couldn't add the files (${m.error}).` : where);
  }
  friends.then((f) => f?.fromIo(m, ioWorker));
}

addEventListener("dragover", (e) => {
  if (ioWorker && e.dataTransfer?.types?.includes("Files")) e.preventDefault();
});
addEventListener("drop", (e) => {
  if (!ioWorker || !e.dataTransfer?.files?.length) return;
  e.preventDefault();
  const zips = Array.from(e.dataTransfer.files).filter((f) => /\.zip$/i.test(f.name));
  if (!zips.length) return note("Drop a resource pack .zip here to add it.");
  sendFiles(PACKS_DIR, zips);
});

/** First-start horizon-extras.txt: the Java build's client mods, as Horizon's own extras. */
const FIRST_EXTRAS = [
  "dynamicLights:true",
  "minimap:true",
  "minimapCaves:true",
  "minimapCoords:true",
  "minimapEntities:true",
  "minimapDeathPoint:true",
  "minimapWaypoints:true",
  "worldMap:true",
  "waypointsInWorld:true",
  "zoom:true",
  "zoomKey:key.keyboard.c",
  "mouseTweaks:true",
  "sort:true",
  "foodInfo:true",
  "hotbarRefill:true",
  "cropHint:true",
  "deathCoords:true",
  "mobParticles:false",
  // Select Resource Packs' Add button (Modrinth search), through the browser (io-worker.js modrinth.mcweb).
  "packBrowser:true",
  "",
].join("\n");

async function play() {
  show("starting", "Loading the game…");
  startBeats();
  for (const d of ["game", "home", "tmp"]) await dirAt(`${ROOT}/${d}`);
  // The Horizon server in the Multiplayer list from the first start (kept after that).
  // The browser's starting settings (as MC-Web's Java build ships them), written only
  // when the game has none yet, so a player's own choices stay.
  const weak = lowEnd();
  if ((await readText(`${ROOT}/game/options.txt`)) === null) {
    await writeFile(`${ROOT}/game/options.txt`, new TextEncoder().encode(firstOptions(weak)));
  }
  if ((await readText(`${ROOT}/game/horizon-extras.txt`)) === null) {
    await writeFile(`${ROOT}/game/horizon-extras.txt`, new TextEncoder().encode(FIRST_EXTRAS));
  }
  // Build 23: the resource pack browser works in the browser now, so it is on for everyone, once.
  if ((await readText(`${ROOT}/game/.packbrowser-23`)) === null) {
    await writeFile(`${ROOT}/game/horizon-extras.txt`, mergeLines(await readText(`${ROOT}/game/horizon-extras.txt`), { packBrowser: "true" }));
    await writeFile(`${ROOT}/game/.packbrowser-23`, new TextEncoder().encode("1"));
  }
  // Weak devices (like the Radeon R3 laptops and Chromebooks): the Java build's light
  // settings, once (a marker), merged into the settings files the player has, so their
  // other choices stay and they can turn things back up in Video Settings.
  if (weak && (await readText(`${ROOT}/game/.lowend-6`)) === null) {
    await writeFile(`${ROOT}/game/options.txt`, mergeLines(await readText(`${ROOT}/game/options.txt`), LOW_OPTIONS));
    await writeFile(`${ROOT}/game/horizon-graphics.txt`, mergeLines(await readText(`${ROOT}/game/horizon-graphics.txt`), LOW_GRAPHICS));
    await writeFile(`${ROOT}/game/.lowend-6`, new TextEncoder().encode("1"));
  }
  if (weak && (await readText(`${ROOT}/game/.lowend-7`)) === null) {
    await writeFile(`${ROOT}/game/horizon-graphics.txt`, mergeLines(await readText(`${ROOT}/game/horizon-graphics.txt`), lowGraphics7()));
    await writeFile(`${ROOT}/game/.lowend-7`, new TextEncoder().encode("1"));
  }
  if (weak && (await readText(`${ROOT}/game/.lowend-11`)) === null) {
    const graphics = await readText(`${ROOT}/game/horizon-graphics.txt`);
    const workers = /^workers:(.*)$/m.exec(graphics || "")?.[1].trim();
    if (workers === undefined || workers === lowWorkers7()) {
      await writeFile(`${ROOT}/game/horizon-graphics.txt`, mergeLines(graphics, { workers: lowWorkers11() }));
    }
    await writeFile(`${ROOT}/game/.lowend-11`, new TextEncoder().encode("1"));
  }
  // No battery frame cap: build 6 turned the game's battery mode on for weak devices on
  // battery (30 FPS in menus, half the workers); it is turned back off once, and weak
  // devices run at their 60 FPS cap plugged in or not.
  if (weak && (await readText(`${ROOT}/game/.battery-off-7`)) === null) {
    const off = { batteryMode: "false" };
    await writeFile(`${ROOT}/game/horizon-graphics.txt`, mergeLines(await readText(`${ROOT}/game/horizon-graphics.txt`), off));
    await writeFile(`${ROOT}/game/.battery-off-7`, new TextEncoder().encode("1"));
  }
  // Build 10: every player (not only weak devices) gets the low-end settings once, merged into
  // the files they have, so installs from before start on them too; after that the player's
  // own Video Settings choices stay. Runs after the weak markers, which set nothing higher.
  if ((await readText(`${ROOT}/game/.lowend-10`)) === null) {
    await writeFile(`${ROOT}/game/options.txt`, mergeLines(await readText(`${ROOT}/game/options.txt`), lowOptions(weak)));
    await writeFile(`${ROOT}/game/horizon-graphics.txt`, mergeLines(await readText(`${ROOT}/game/horizon-graphics.txt`), LOW_GRAPHICS_10));
    await writeFile(`${ROOT}/game/.lowend-10`, new TextEncoder().encode("1"));
  }
  if ((await readText(`${ROOT}/game/.gui-3`)) === null) {
    await writeFile(`${ROOT}/game/options.txt`, mergeLines(await readText(`${ROOT}/game/options.txt`), GUI_OPTIONS));
    await writeFile(`${ROOT}/game/.gui-3`, new TextEncoder().encode("1"));
  }
  // The account's skin from the site (set on the Minecraft page), as the launcher's offline skin.
  let skinEnv = [];
  if (host?.skin?.png) {
    try {
      const png = Uint8Array.from(atob(host.skin.png), (c) => c.charCodeAt(0));
      await writeFile(`${ROOT}/home/account-skin.png`, png);
      skinEnv = [`HORIZON_OFFLINE_SKIN=${ROOT}/home/account-skin.png`, `HORIZON_OFFLINE_SKIN_MODEL=${host.skin.model === "slim" ? "slim" : "classic"}`];
    } catch {}
  }
  // The account's waypoints for servers, from the site (waypoints.js): only on the site.
  if (host) await waypoints.pull({ dir: `${ROOT}/game`, read: readText, write: writeFile, folderNames });
  if ((await readText(`${ROOT}/game/servers.dat`)) === null) {
    await writeFile(`${ROOT}/game/servers.dat`, serversDat("Horizon Server", "play.horizon"));
  }
  const info = JSON.parse((await readText(VERSION_FILE)) || "{}");
  args = ["horizon", "--resources", `${RESOURCES}/${info.resources || "26.3"}`, "--game-dir", `${ROOT}/game`, "--home", `${ROOT}/home`];
  const server = params.get("server");
  if (server) args.push("--server", server);
  const name = params.get("name") || host?.name;
  if (name) args.push("--name", name);
  env = [`HOME=${ROOT}/home`, `PWD=${ROOT}/game`, `TMPDIR=${ROOT}/tmp`, "RUST_BACKTRACE=1", ...skinEnv, ...(lowEnd() ? ["HORIZON_LOW_END=1"] : [])];

  ioWorker = new Worker(new URL("./io-worker.js", import.meta.url), { type: "module", name: "horizon io" });
  ioWorker.onmessage = (e) => fromIo(e.data);
  [module, table] = await Promise.all([
    WebAssembly.compileStreaming(fetch(new URL("./horizon_web_bg.wasm", import.meta.url))),
    ioTable(),
  ]);
  game = new Worker(new URL("./game-worker.js", import.meta.url), { type: "module", name: "horizon game" });
  game.onmessage = fromWorker;
  game.onerror = (e) => fatal(`The game failed: ${e.message}`);
  const offscreen = canvas.transferControlToOffscreen();
  hookInput();
  game.postMessage(
    { type: "start", module, canvas: offscreen, args, env, channel: channel(), state: state(), table },
    [offscreen],
  );
  show(null);
  canvas.focus();
  host?.started?.();
}

async function main() {
  const lack = missing();
  if (lack.length) {
    const text = `This browser is missing: ${lack.join(", ")}.`;
    host?.failed?.(text);
    return show("unsupported", text);
  }
  const installed = await readText(VERSION_FILE);
  if (host) {
    // The game page installs; the frame only plays.
    if (!installed) return fatal("Horizon isn't loaded in this browser. Load your game file on the game page.");
    return play().catch((err) => fatal(String(err)));
  }
  show(installed ? "ready" : "install", installed ? `Installed: ${JSON.parse(installed).name || "Horizon"}` : undefined);
  $("file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const info = await install(file);
      show("ready", `Installed: ${info.name || "Horizon"}`);
    } catch (err) {
      show("install", `That file didn't install: ${err.message}`);
    }
  });
  $("play").addEventListener("click", () => play().catch((err) => fatal(String(err))));
  $("reinstall").addEventListener("click", () => show("install", "Choose a newer game file."));
}

main();
