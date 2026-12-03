// Game threads: the same module on the game's shared memory, entered at std's
// `hzweb_thread_start` (web/std/overlay/std/src/sys/thread/hzweb.rs).
//
// A worker runs one thread after another: when a thread ends it says "idle" and page.js
// gives it the next one, with a fresh instance (its own stack and TLS) on the same memory.
// Starting a worker costs a module load, a channel and a pack handle each, and the
// loaders start ~170 short threads; the pool turns those into a message.
import * as glue from "./horizon_web.js";
import * as host from "./hzweb-imports.js";

let base = null; // the first message: module, memory, args, env, channel, table

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type !== "thread" && m.type !== "warm") return;
  if (m.module) {
    base = m;
    await host.setupTable(m.table);
    host.setup({ memory: m.memory, args: m.args, env: m.env, channel: m.channel });
    globalThis.hzweb = { canvas: () => null };
  }
  if (m.type === "warm") return self.postMessage({ type: "idle" });
  glue.__hzReset?.();
  const wasm = glue.initSync({
    module: base.module,
    memory: base.memory,
    thread_stack_size: Math.max(1, Math.ceil(m.stack / 65536)) * 65536,
  });
  try {
    wasm.hzweb_thread_start(m.start);
  } catch (err) {
    self.postMessage({ type: "panic", text: `A game thread stopped: ${err && err.stack ? err.stack : err}` });
    return;
  }
  if (wasm.__wbindgen_thread_destroy) wasm.__wbindgen_thread_destroy();
  // (a game file from before build 4 has no __hzReset: one thread per worker, as then)
  if (glue.__hzReset) self.postMessage({ type: "idle" });
  else self.close();
};
