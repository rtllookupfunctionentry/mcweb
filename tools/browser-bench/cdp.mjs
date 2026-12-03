// Minimal Chrome DevTools Protocol driver for local MC-Web smoke/perf runs.
//
// It drives a *separate* Chrome started with its own throwaway profile and a
// loopback-only debugging port (see launch below); it never touches the
// user's normal browser profile. Each invocation connects, performs one
// command, and exits, so a run can be stepped from a terminal.
//
//   node tools/browser-bench/cdp.mjs launch [url]
//   node tools/browser-bench/cdp.mjs eval "<js expression>"
//   node tools/browser-bench/cdp.mjs shot out.png
//   node tools/browser-bench/cdp.mjs click X Y
//   node tools/browser-bench/cdp.mjs key Code [holdMs]
//   node tools/browser-bench/cdp.mjs seq "Space:60,wait:100,Space:60"
//   node tools/browser-bench/cdp.mjs walk SECONDS out-prefix [--trace] [--profile] [--heap]
//   node tools/browser-bench/cdp.mjs close
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const PORT = Number(process.env.MCWEB_CDP_PORT || 9333);
const CHROME = process.env.MCWEB_CHROME
  || [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find((path) => existsSync(path));
// Read when Chrome starts, so one Node process can run several fresh profiles.
const profile = () => process.env.MCWEB_CDP_PROFILE || join(tmpdir(), "mcweb-cdp-profile");
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Windows virtual-key codes for the keys a run needs.
export const KEYS = {
  KeyW: ["w", 87], KeyA: ["a", 65], KeyS: ["s", 83], KeyD: ["d", 68], KeyE: ["e", 69],
  Space: [" ", 32], ShiftLeft: ["Shift", 16], Escape: ["Escape", 27], Enter: ["Enter", 13],
  Tab: ["Tab", 9], F3: ["F3", 114], Slash: ["/", 191],
};

export async function pageTarget() {
  const targets = await fetch(`http://localhost:${PORT}/json`).then((response) => response.json());
  const page = targets.find((target) => target.type === "page" && target.url.startsWith("http://127.0.0.1"));
  if (!page) throw new Error("no MC-Web page target; run launch first");
  return page;
}

export async function connect() {
  // Right after a fresh profile starts, Chrome can swap the first page target.
  let page;
  for (let i = 0; !page; i++) {
    try { page = await pageTarget(); } catch (error) { if (i >= 50) throw error; await sleep(200); }
  }
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { done, fail } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) fail(new Error(`${message.error.message}`));
      else done(message.result);
    } else if (message.method) {
      for (const listener of listeners) listener(message);
    }
  };
  const send = (method, params = {}) => new Promise((done, fail) => {
    const id = nextId++;
    pending.set(id, { done, fail });
    socket.send(JSON.stringify({ id, method, params }));
  });
  return { send, on: (listener) => listeners.add(listener), close: () => socket.close() };
}

/** Closes the whole debug Chrome. Browser.close only works on the browser target, not a page. */
export async function closeBrowser() {
  const { webSocketDebuggerUrl } = await fetch(`http://localhost:${PORT}/json/version`).then((response) => response.json());
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
  socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
  await new Promise((done) => { socket.onclose = done; setTimeout(done, 5000); });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://localhost:${PORT}/json/version`); await sleep(200); } catch { return; }
  }
  throw new Error("the debug Chrome did not close");
}

export async function evaluate(cdp, expression) {
  const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || "eval failed");
  return result.result.value;
}

export async function key(cdp, code, holdMs = 60) {
  const [keyName, vk] = KEYS[code] || [code, 0];
  const base = { code, key: keyName, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...base,
    text: keyName.length === 1 ? keyName : undefined });
  await sleep(holdMs);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

export async function click(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await sleep(50);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
}

async function readStream(cdp, handle) {
  const chunks = [];
  for (;;) {
    const { data, eof, base64Encoded } = await cdp.send("IO.read", { handle, size: 1 << 20 });
    chunks.push(base64Encoded ? Buffer.from(data, "base64") : Buffer.from(data));
    if (eof) break;
  }
  await cdp.send("IO.close", { handle });
  return Buffer.concat(chunks);
}

/**
 * Hold W while turning steadily, so the player keeps entering new terrain.
 * Frame times come from the page's own rAF cadence; the optional trace and
 * CPU profile are written next to `prefix`.
 */
export async function walk(cdp, seconds, prefix, { trace, profile, heap }) {
  if (trace) {
    await cdp.send("Tracing.start", {
      transferMode: "ReturnAsStream",
      traceConfig: {
        recordMode: "recordContinuously",
        includedCategories: [
          // Kept lean: a 60 s run with the full timeline/gpu set exceeds 500 MB.
          "toplevel", "v8", "disabled-by-default-v8.gc", "blink.user_timing", "devtools.timeline",
        ],
      },
    });
  }
  if (profile) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
  }
  if (heap) {
    // Allocation sites of objects that only a major GC reclaimed: the
    // old-generation garbage that drives long mark-compact pauses.
    await cdp.send("HeapProfiler.enable");
    await cdp.send("HeapProfiler.startSampling", { samplingInterval: 65536,
      includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: false });
  }
  await evaluate(cdp, `(() => {
    const t = []; let last = performance.now(); globalThis.__bench = { t, run: true, t0: last,
      heap0: performance.memory?.usedJSHeapSize || 0 };
    const loop = (now) => { t.push([now, now - last]); last = now; if (globalThis.__bench.run) requestAnimationFrame(loop); };
    requestAnimationFrame(loop); return true; })()`);
  const [keyName, vk] = KEYS.KeyW;
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", code: "KeyW", key: keyName,
    windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  const center = await evaluate(cdp, "[innerWidth / 2, innerHeight / 2]");
  let x = center[0];
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    x += 4; // a slow constant turn keeps new sections streaming in
    if (x > center[0] * 1.8) x = center[0] * 0.2;
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: center[1] });
    await sleep(50);
  }
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", code: "KeyW", key: keyName,
    windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  const stats = await evaluate(cdp, `(() => {
    const b = globalThis.__bench; b.run = false;
    const rows = b.t.slice(5); const d = rows.map((r) => r[1]).sort((a, c) => a - c);
    const q = (p) => +d[Math.min(d.length - 1, Math.floor(p * d.length))].toFixed(1);
    const avg = d.reduce((a, c) => a + c, 0) / d.length;
    return { frames: d.length, avgFps: +(1000 / avg).toFixed(1), p50: q(0.5), p95: q(0.95), p99: q(0.99),
      max: +d[d.length - 1].toFixed(0), over33: d.filter((v) => v > 33.4).length,
      over100: d.filter((v) => v > 100).length,
      spikes: rows.filter((r) => r[1] > 50).map((r) => [+((r[0] - b.t0) / 1000).toFixed(2), Math.round(r[1])]),
      heapStartMB: Math.round(b.heap0 / 1048576),
      heapEndMB: Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576),
      pointerLocked: !!document.pointerLockElement };
  })()`);
  if (heap) {
    await cdp.send("HeapProfiler.collectGarbage");
    const { profile: sampled } = await cdp.send("HeapProfiler.stopSampling");
    writeFileSync(`${prefix}.heapprofile`, JSON.stringify(sampled));
  }
  if (profile) {
    const { profile: cpu } = await cdp.send("Profiler.stop");
    writeFileSync(`${prefix}.cpuprofile`, JSON.stringify(cpu));
  }
  if (trace) {
    const complete = new Promise((done) => cdp.on((message) => {
      if (message.method === "Tracing.tracingComplete") done(message.params.stream);
    }));
    await cdp.send("Tracing.end");
    writeFileSync(`${prefix}.trace.json`, await readStream(cdp, await complete));
  }
  return stats;
}

/** Starts the throwaway-profile Chrome and waits for its page target. */
export async function launch(url = "http://127.0.0.1:4199/") {
  if (!CHROME) throw new Error("no Chrome or Edge found; set MCWEB_CHROME");
  const PROFILE = profile();
  mkdirSync(PROFILE, { recursive: true });
  const child = spawn(CHROME, [
    `--remote-debugging-port=${PORT}`, "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check",
    "--window-size=1280,860", "--enable-precise-memory-info",
    // Keep rendering when another window covers this one (Windows marks a
    // covered window hidden, which stops requestAnimationFrame and the game).
    "--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding", "--disable-background-timer-throttling", url,
  ], { detached: true, stdio: "ignore" });
  child.unref();
  for (let i = 0; i < 50; i++) {
    try { await pageTarget(); return `launched ${CHROME} profile=${PROFILE}`; } catch { await sleep(200); }
  }
  throw new Error("Chrome did not expose a page target");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "launch") {
    console.log(await launch(args[0]));
    process.exit(0);
  }
  const cdp = await connect();
  try {
    if (command === "eval") console.log(JSON.stringify(await evaluate(cdp, args[0]), null, 1));
    else if (command === "shot") {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(resolve(args[0]), Buffer.from(data, "base64"));
      console.log(`wrote ${args[0]}`);
    } else if (command === "click") await click(cdp, Number(args[0]), Number(args[1]));
    else if (command === "key") await key(cdp, args[0], Number(args[1] || 60));
    else if (command === "seq") {
      // "Space:60,wait:100,Space:60" -- key holds and pauses with tight timing.
      for (const step of args[0].split(",")) {
        const [name, ms] = step.split(":");
        if (name === "wait") await sleep(Number(ms));
        else await key(cdp, name, Number(ms || 60));
      }
    }
    else if (command === "walk") {
      const stats = await walk(cdp, Number(args[0]), resolve(args[1]),
        { trace: args.includes("--trace"), profile: args.includes("--profile"), heap: args.includes("--heap") });
      console.log(JSON.stringify(stats));
    } else if (command === "close") {
      await closeBrowser();
    } else throw new Error(`unknown command ${command}`);
  } finally {
    cdp.close();
  }
}
