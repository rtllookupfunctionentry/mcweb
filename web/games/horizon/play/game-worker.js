// The game worker: instantiates the game on a new shared memory, draws to the canvas the
// page transferred, and runs `hzweb_main` under JSPI so winit's loop can suspend for
// frames and input (hzweb-imports.js `winit_wait`).
import { initSync } from "./horizon_web.js";
import * as host from "./hzweb-imports.js";

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === "start") start(m);
  else if (m.type === "input") host.pushInput(m.lines);
  else if (m.type === "state") {
    // The drawing buffer follows the page's canvas size when the game's renderer configures
    // its surface (wgpu sets the canvas's width and height), once a new size has settled
    // (gfx.rs RESIZE_SETTLE): sizing it here at every step of a fullscreen change made the
    // browser allocate a drawing buffer per step on top of the game's own targets.
    host.setState(m.state);
  }
};

let canvas = null;

async function start(m) {
  canvas = m.canvas;
  await host.setupTable(m.table);
  canvas.width = m.state[0];
  canvas.height = m.state[1];
  // The browser took the graphics context away (a driver reset, the GPU out of memory):
  // nothing draws from here on and the game's uploads would pile up, so the page ends it.
  canvas.addEventListener("webglcontextlost", () => self.postMessage({ type: "lost" }));
  globalThis.hzweb = { canvas: () => canvas };
  host.setup({ args: m.args, env: m.env, channel: m.channel, state: Float64Array.from(m.state) });
  let wasm;
  try {
    wasm = initSync({ module: m.module });
  } catch (err) {
    self.postMessage({ type: "panic", text: `The game could not start: ${err}` });
    return;
  }
  host.setup({ memory: wasm.memory });
  self.postMessage({ type: "memory", memory: wasm.memory });
  const main = WebAssembly.promising(wasm.hzweb_main);
  try {
    await main();
    self.postMessage({ type: "exit", code: 0 });
  } catch (err) {
    self.postMessage({ type: "panic", text: String(err && err.stack ? err.stack : err) });
  }
}
