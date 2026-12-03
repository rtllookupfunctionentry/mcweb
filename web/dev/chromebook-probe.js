// ?mcweb_nullgpu=1 -- no-graphics feasibility probe for low-end devices.
//
// Runs the whole game (client logic, chunk meshing, the integrated server in
// its Worker) against a WebGPU stand-in that accepts every call and draws
// nothing, so a device whose browser offers no WebGPU adapter can still show
// what the rest of the game costs it: memory, client frame time and server
// tick rate. The screen stays black apart from the readout this file draws.
//
// Nothing here is used unless the flag is present; webgpu-host.js loads this
// file only then. Optional companions: mcweb_seed / mcweb_gamemode (the probe
// URL sets them so every device generates the same world), mcweb_probe_stand
// and mcweb_probe_fly (seconds per phase, default 30 and 60).
(() => {
  "use strict";
  const params = new URLSearchParams(location.search);

  // The WebGPU flag/enum namespaces exist wherever navigator.gpu does, but the
  // probe must also run where it does not.
  const defineEnum = (name, values) => {
    if (typeof globalThis[name] === "undefined") globalThis[name] = Object.freeze(values);
  };
  defineEnum("GPUBufferUsage", {MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16,
    VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512});
  defineEnum("GPUTextureUsage", {COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8,
    RENDER_ATTACHMENT: 16});
  defineEnum("GPUShaderStage", {VERTEX: 1, FRAGMENT: 2, COMPUTE: 4});
  defineEnum("GPUMapMode", {READ: 1, WRITE: 2});
  defineEnum("GPUColorWrite", {RED: 1, GREEN: 2, BLUE: 4, ALPHA: 8, ALL: 15});

  // ---------------------------------------------------------------------------
  // WebGPU stand-in
  // ---------------------------------------------------------------------------

  // What the game would have asked the GPU to hold: live buffer and texture
  // bytes (an estimate for textures: tightly packed, mips included).
  const gpuMemory = {buffers: 0, textures: 0, peak: 0};
  const notePeak = () => {
    gpuMemory.peak = Math.max(gpuMemory.peak, gpuMemory.buffers + gpuMemory.textures);
  };

  // Any method the explicit stubs below do not define is a no-op returning
  // another stub, so a rarely used API cannot stop the run. Properties the
  // host reads as data (sizes, formats, limits) are always defined explicitly.
  const stubHandler = {
    get(target, key) {
      if (key in target || typeof key === "symbol" || key === "then" || key === "toJSON") {
        return target[key];
      }
      const method = () => stub({});
      target[key] = method;
      return method;
    },
  };
  const stub = (base) => new Proxy(base, stubHandler);
  const resolved = (value) => Promise.resolve(value);

  const LIMITS = Object.freeze({
    maxTextureDimension1D: 16384, maxTextureDimension2D: 16384, maxTextureDimension3D: 2048,
    maxTextureArrayLayers: 2048, maxBindGroups: 8, maxBindGroupsPlusVertexBuffers: 24,
    maxBindingsPerBindGroup: 1000, maxDynamicUniformBuffersPerPipelineLayout: 10,
    maxDynamicStorageBuffersPerPipelineLayout: 8, maxSampledTexturesPerShaderStage: 48,
    maxSamplersPerShaderStage: 16, maxStorageBuffersPerShaderStage: 10,
    maxStorageTexturesPerShaderStage: 8, maxUniformBuffersPerShaderStage: 24,
    maxUniformBufferBindingSize: 65536, maxStorageBufferBindingSize: 1 << 30,
    minUniformBufferOffsetAlignment: 256, minStorageBufferOffsetAlignment: 256,
    maxVertexBuffers: 8, maxBufferSize: 2 ** 31, maxVertexAttributes: 16,
    maxVertexBufferArrayStride: 2048, maxInterStageShaderVariables: 16,
    maxColorAttachments: 8, maxColorAttachmentBytesPerSample: 64,
    maxComputeWorkgroupStorageSize: 32768, maxComputeInvocationsPerWorkgroup: 256,
    maxComputeWorkgroupSizeX: 256, maxComputeWorkgroupSizeY: 256, maxComputeWorkgroupSizeZ: 64,
    maxComputeWorkgroupsPerDimension: 65535,
  });

  const bytesPerTexel = (format) => {
    const f = String(format || "");
    if (/32float|32uint|32sint/.test(f)) return /rgba/.test(f) ? 16 : /rg/.test(f) ? 8 : 4;
    if (/16float|16uint|16sint|16unorm/.test(f)) return /rgba/.test(f) ? 8 : /rg/.test(f) ? 4 : 2;
    if (/^(r8|stencil8)/.test(f)) return 1;
    if (/^rg8/.test(f)) return 2;
    return 4;
  };

  const makeBuffer = (descriptor) => {
    const size = Number(descriptor.size) || 0;
    let destroyed = false;
    let mapped = descriptor.mappedAtCreation ? new ArrayBuffer(size) : null;
    gpuMemory.buffers += size;
    notePeak();
    return stub({
      label: descriptor.label || "",
      size,
      usage: descriptor.usage,
      get mapState() { return mapped ? "mapped" : "unmapped"; },
      mapAsync() { mapped = new ArrayBuffer(size); return resolved(undefined); },
      // Readbacks see zeros: nothing was ever rendered.
      getMappedRange(offset = 0, length) {
        if (!mapped) mapped = new ArrayBuffer(size);
        return mapped.slice(offset, length === undefined ? size : offset + length);
      },
      unmap() { mapped = null; },
      destroy() {
        if (!destroyed) { destroyed = true; gpuMemory.buffers -= size; }
      },
    });
  };

  const makeView = (texture) => stub({label: "", texture});

  const makeTexture = (descriptor, counted = true) => {
    const size = descriptor.size || {};
    const width = Number(size.width ?? size[0] ?? 1) || 1;
    const height = Number(size.height ?? size[1] ?? 1) || 1;
    const layers = Number(size.depthOrArrayLayers ?? size[2] ?? 1) || 1;
    const mips = Number(descriptor.mipLevelCount) || 1;
    const bytes = counted
      ? Math.round(width * height * layers * bytesPerTexel(descriptor.format) * (mips > 1 ? 4 / 3 : 1))
      : 0;
    let destroyed = false;
    gpuMemory.textures += bytes;
    notePeak();
    const texture = stub({
      label: descriptor.label || "",
      width, height, depthOrArrayLayers: layers,
      mipLevelCount: mips,
      sampleCount: descriptor.sampleCount || 1,
      dimension: descriptor.dimension || "2d",
      format: descriptor.format,
      usage: descriptor.usage,
      createView: () => makeView(texture),
      destroy() {
        if (!destroyed) { destroyed = true; gpuMemory.textures -= bytes; }
      },
    });
    return texture;
  };

  const makePass = () => stub({
    setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {},
    draw() {}, drawIndexed() {}, drawIndirect() {}, drawIndexedIndirect() {},
    setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {},
    dispatchWorkgroups() {}, dispatchWorkgroupsIndirect() {},
    pushDebugGroup() {}, popDebugGroup() {}, insertDebugMarker() {}, end() {},
  });

  const makePipeline = (descriptor) => stub({
    label: descriptor?.label || "",
    getBindGroupLayout: () => stub({label: ""}),
  });

  const queue = stub({
    label: "",
    submit() {}, writeBuffer() {}, writeTexture() {}, copyExternalImageToTexture() {},
    onSubmittedWorkDone: () => resolved(undefined),
  });

  const device = stub({
    label: "mcweb-null-gpu",
    features: new Set(),
    limits: LIMITS,
    queue,
    lost: new Promise(() => {}),
    addEventListener() {}, removeEventListener() {},
    pushErrorScope() {},
    popErrorScope: () => resolved(null),
    destroy() {},
    createBuffer: makeBuffer,
    createTexture: (descriptor) => makeTexture(descriptor),
    createSampler: (descriptor) => stub({label: descriptor?.label || ""}),
    createShaderModule: (descriptor) => stub({
      label: descriptor?.label || "",
      getCompilationInfo: () => resolved({messages: []}),
    }),
    createBindGroupLayout: (descriptor) => stub({label: descriptor?.label || ""}),
    createPipelineLayout: (descriptor) => stub({label: descriptor?.label || ""}),
    createBindGroup: (descriptor) => stub({label: descriptor?.label || ""}),
    createRenderPipeline: makePipeline,
    createComputePipeline: makePipeline,
    createRenderPipelineAsync: (descriptor) => resolved(makePipeline(descriptor)),
    createComputePipelineAsync: (descriptor) => resolved(makePipeline(descriptor)),
    createQuerySet: (descriptor) => stub({type: descriptor?.type, count: descriptor?.count, destroy() {}}),
    createCommandEncoder: () => stub({
      beginRenderPass: makePass,
      beginComputePass: makePass,
      copyBufferToBuffer() {}, copyBufferToTexture() {}, copyTextureToBuffer() {},
      copyTextureToTexture() {}, clearBuffer() {}, resolveQuerySet() {},
      pushDebugGroup() {}, popDebugGroup() {}, insertDebugMarker() {},
      finish: () => stub({label: ""}),
    }),
  });

  const adapter = stub({
    features: new Set(),
    limits: LIMITS,
    info: {vendor: "mcweb", architecture: "null", device: "no-graphics probe",
      description: "MC-Web no-graphics probe (draws nothing)"},
    isFallbackAdapter: false,
    requestDevice: () => resolved(device),
  });

  const gpu = {
    requestAdapter: () => resolved(adapter),
    getPreferredCanvasFormat: () => "bgra8unorm",
    wgslLanguageFeatures: new Set(),
  };

  // The swap-chain image is not counted: a real canvas allocates it either way.
  const context = (canvas) => stub({
    canvas,
    configure() {}, unconfigure() {},
    getConfiguration: () => null,
    getCurrentTexture: () => makeTexture({
      label: "null-canvas", format: "bgra8unorm",
      size: {width: canvas.width || 1, height: canvas.height || 1},
    }, false),
  });

  // ---------------------------------------------------------------------------
  // Readout and driver
  // ---------------------------------------------------------------------------

  const STAND_S = Math.max(5, Number(params.get("mcweb_probe_stand")) || 30);
  const FLY_S = Math.max(5, Number(params.get("mcweb_probe_fly")) || 60);
  const MB = (bytes) => Math.round(bytes / 1048576);

  let phase = "starting the game";
  let screen = "";
  let worldAt = 0;
  // Per-phase totals for the final summary.
  const phases = {};
  const phaseStats = (name) => (phases[name] ||= {frames: 0, seconds: 0, worst: 0, over100: 0,
    ticks: 0, tickSeconds: 0});
  const measuring = () => worldAt && (phase === "standing still" || phase === "flying forward");

  // Screen changes come from the game's own [MC-INIT] log lines.
  const originalLog = console.log.bind(console);
  console.log = (...args) => {
    const text = args.filter((arg) => typeof arg === "string").join(" ");
    if (text.includes("[MC-INIT] screen:")) {
      const match = text.match(/screen:(\S+)/);
      if (match) screen = match[1];
    }
    originalLog(...args);
  };

  const panel = document.createElement("pre");
  panel.style.cssText = "position:fixed;left:8px;top:8px;z-index:2147483647;margin:0;"
    + "padding:10px 12px;background:rgba(0,0,0,.82);color:#fff;font:14px/1.45 monospace;"
    + "border:2px solid #5b5;border-radius:6px;pointer-events:none;white-space:pre";
  const attachPanel = () => { if (!panel.isConnected && document.body) document.body.append(panel); };

  // Main-thread stalls: the gap between animation frames is how long the page
  // could not respond (a GC pause, a long Java task), capped or not.
  let lastFrame = 0;
  const window5s = [];
  const onFrame = (now) => {
    if (lastFrame) {
      const delta = now - lastFrame;
      window5s.push([now, delta]);
      if (measuring()) {
        const s = phaseStats(phase);
        s.worst = Math.max(s.worst, delta);
        if (delta > 100) s.over100++;
      }
    }
    lastFrame = now;
    while (window5s.length && now - window5s[0][0] > 5000) window5s.shift();
    requestAnimationFrame(onFrame);
  };
  requestAnimationFrame(onFrame);

  // Real game frames: Java calls mcWebGpu.present() once per finished frame,
  // so this holds under a frame cap too (animation frames keep firing at the
  // display rate whether or not the game draws one). Wrapped once the host
  // has published it.
  let presented = 0;
  const countPresents = () => {
    const host = globalThis.mcWebGpu;
    if (!host || typeof host.present !== "function" || host.present.__probeCounted) return;
    const present = host.present;
    const counted = function (...args) { presented++; return present.apply(this, args); };
    counted.__probeCounted = true;
    host.present = counted;
  };

  let heapPeak = 0;
  let lastPresented = 0;
  const presentRate = [];
  let lastTick = null;
  const tickRate = [];
  const sample = () => {
    countPresents();
    const heap = performance.memory?.usedJSHeapSize || 0;
    heapPeak = Math.max(heapPeak, heap);
    const framesThisSecond = presented - lastPresented;
    lastPresented = presented;
    presentRate.push(framesThisSecond);
    if (presentRate.length > 5) presentRate.shift();
    if (measuring()) {
      const s = phaseStats(phase);
      s.frames += framesThisSecond; s.seconds += 1;
    }
    const ticks = globalThis.mcWebServer?.info?.()?.tickCount;
    if (Number.isFinite(ticks)) {
      if (lastTick !== null && ticks >= lastTick) {
        tickRate.push(ticks - lastTick);
        if (tickRate.length > 5) tickRate.shift();
        if (measuring()) {
          const s = phaseStats(phase);
          s.ticks += ticks - lastTick; s.tickSeconds += 1;
        }
      }
      lastTick = ticks;
    }
    const deltas = window5s.map((row) => row[1]);
    const fps = presentRate.reduce((a, b) => a + b, 0) / presentRate.length;
    const worst = deltas.length ? Math.max(...deltas) : 0;
    const tps = tickRate.length ? tickRate.reduce((a, b) => a + b, 0) / tickRate.length : 0;
    const lines = [
      "MC-Web NO-GRAPHICS TEST  (the game runs, nothing is drawn)",
      `phase:          ${phase}${screen ? `   [${screen.split(".").pop()}]` : ""}`,
      `time in world:  ${worldAt ? Math.round((performance.now() - worldAt) / 1000) + " s" : "-"}`,
      `game frames/s:  ${fps.toFixed(1)}   (longest freeze, last 5 s: ${Math.round(worst)} ms)`,
      `server ticks/s: ${lastTick === null ? "-" : tps.toFixed(1)}   (full speed = 20)`,
      `page JS memory: ${heap ? MB(heap) + " MB (peak " + MB(heapPeak) + " MB)" : "n/a in this browser"}`,
      `GPU memory it would need: ~${MB(gpuMemory.buffers + gpuMemory.textures)} MB`
        + ` (peak ${MB(gpuMemory.peak)} MB)`,
      "Also note the tab's memory in Task Manager (Search+Esc).",
    ];
    if (phase === "done") {
      lines.push("", "RESULT");
      for (const [name, s] of Object.entries(phases)) {
        lines.push(`${name.padEnd(15)} ${(s.seconds ? s.frames / s.seconds : 0).toFixed(1)} frames/s,`
          + ` longest freeze ${Math.round(s.worst)} ms, ${s.over100} freezes >100 ms,`
          + ` ${(s.tickSeconds ? s.ticks / s.tickSeconds : 0).toFixed(1)} ticks/s`);
      }
      lines.push(`peak page JS memory ${MB(heapPeak)} MB, peak GPU need ~${MB(gpuMemory.peak)} MB`);
    }
    panel.textContent = lines.join("\n");
    attachPanel();
  };
  setInterval(sample, 1000);

  // Keys go through the same window listeners real presses use.
  const KEYS = {Tab: ["Tab", 9], Enter: ["Enter", 13], Escape: ["Escape", 27], Space: [" ", 32],
    KeyW: ["w", 87]};
  const keyEvent = (type, code) => {
    const [key, keyCode] = KEYS[code];
    dispatchEvent(new KeyboardEvent(type, {code, key, keyCode, which: keyCode, bubbles: true}));
  };
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const tap = async (code, holdMs = 60) => { keyEvent("keydown", code); await sleep(holdMs); keyEvent("keyup", code); };
  const waitFor = async (test, timeoutMs) => {
    const end = performance.now() + timeoutMs;
    while (performance.now() < end) {
      if (test()) return true;
      await sleep(250);
    }
    return false;
  };
  const onScreen = (name) => () => screen.endsWith(name);

  const drive = async () => {
    phase = "waiting for the title screen";
    // A first launch shows Mojang's accessibility onboarding screen before the
    // title screen; Escape continues past it exactly like its Continue button.
    const titleOrOnboarding = () => screen.endsWith("TitleScreen")
      || screen.endsWith("AccessibilityOnboardingScreen");
    if (!await waitFor(titleOrOnboarding, 15 * 60 * 1000)) { phase = "stopped: no title screen"; return; }
    if (screen.endsWith("AccessibilityOnboardingScreen")) {
      await sleep(2000);
      await tap("Escape");
      if (!await waitFor(onScreen("TitleScreen"), 20000)) { phase = "stopped: onboarding screen did not close"; return; }
    }
    await sleep(2000);
    // Keyboard navigation: Tab focuses Singleplayer, Enter opens it.
    phase = "opening Singleplayer";
    await tap("Tab");
    await sleep(300);
    await tap("Enter");
    if (!await waitFor(() => screen.endsWith("CreateWorldScreen") || screen.endsWith("SelectWorldScreen"),
      20000)) { phase = "stopped: Singleplayer did not open"; return; }
    if (screen.endsWith("SelectWorldScreen")) {
      // Saved worlds exist. Focus starts in the search box; Tab visits the
      // world list (one stop however many worlds), Play Selected World, then
      // Create New World. Saved worlds are left alone.
      phase = "opening Create New World";
      await sleep(1500);
      for (let i = 0; i < 3; i++) { await tap("Tab"); await sleep(300); }
      await tap("Enter");
      if (!await waitFor(onScreen("CreateWorldScreen"), 20000)) {
        phase = "stopped: could not reach Create New World from the saved-worlds list";
        return;
      }
    }
    await sleep(1500);
    phase = "creating the world";
    await tap("Enter");
    if (!await waitFor(() => screen === "<none>", 10 * 60 * 1000)) { phase = "stopped: world did not load"; return; }
    worldAt = performance.now();
    phase = "standing still";
    await sleep(STAND_S * 1000);
    // Creative flight: double-tap Space, climb, then hold W.
    phase = "flying forward";
    await tap("Space"); await sleep(120); await tap("Space"); await sleep(200);
    await tap("Space", 2000);
    keyEvent("keydown", "KeyW");
    await sleep(FLY_S * 1000);
    keyEvent("keyup", "KeyW");
    phase = "done";
  };
  drive().catch((error) => { phase = `stopped: ${error?.message || error}`; });

  globalThis.mcWebNullGpu = {gpu, context, gpuMemory, phases};
})();
