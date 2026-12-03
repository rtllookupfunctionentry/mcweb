"use strict";

// Local launcher bridge. The page hash-verifies the build into Cache Storage;
// this module activates that verified pair and loads only source host modules.
// No generated runtime, audio, or launcher credential is present in this copy.
(() => {
  let started = false;
  const BUILD_CACHE = "mcweb-dev-build-v1";
  const RUNTIME_PREFIX = "/dev/";
  const RUNTIME_URL_PREFIX = "/dev/graal/";
  const RUNTIME_POINTER_URL = `${RUNTIME_URL_PREFIX}current.json`;
  const STREAMING_LOADER_VERSION = "instantiate-streaming-v1";
  const MAX_RUNTIME_BYTES = Object.freeze({
    "minecraft-client.js": 2 * 1024 * 1024,
    "minecraft-client.js.wasm": 220 * 1024 * 1024,
  });
  const HOST_FILES = [
    "persistent-storage.js",
    "resource-packs.js",
    "mc-net.js",
    "skin-fetch.js",
    "audio-host.js",
    "render-command-stream.js",
    "webgl2-host.js",
    "webgpu-texture-lifetime.js",
    "webgpu-frame-pacing.js",
    "input-mapping.js",
    "webgpu-host.js",
  ];

  function profile() {
    const value = globalThis.mcWebDevProfile;
    if (!value || typeof value.id !== "string" || typeof value.name !== "string") {
      throw new Error("choose a player name before Play");
    }
    return { id: value.id, name: value.name };
  }

  function installGate() {
    const player = profile();
    // The gateway reaches one server only: the MC-Web server ("play.mcweb"),
    // the owner's laptop behind /mcweb/socket (server/mcserver.js). That proxy
    // names the signed-in account to the laptop, which makes the account name
    // the player's in-game name there. Nothing else is reachable.
    // Player-hosted servers this account can join (loadHosted) are the only others: the
    // same socket, where the site checks again that this account may (server/hosting.js).
    const hosted = (globalThis.mcWebHostedServers || []).filter((h) => /^s[a-z0-9]{8}\.play\.mcweb$/.test(h?.host)).map((h) => `${h.host}:25565`);
    const gateway = { socketPath: "/mcweb/socket", allowAnyTarget: false, allowedTargets: ["play.mcweb:25565", ...hosted] };
    globalThis.mcWebConfig = {
      version: 1,
      runtime: { image: "minecraft-client", cacheTag: "build" },
      auth: { mode: "offline", status: "offline-local-profile",
        interactive: false, localOnly: true, online: false, serverProxy: false },
      gateway,
    };
    globalThis.mcWebAuthGate = {
      session: () => ({ authenticated: false, cached: false, mode: "offline",
        localOnly: true, online: false, profile: { ...player } }),
      loadConfig: async () => globalThis.mcWebConfig,
      waitForAccess: async () => ({ authenticated: false, cached: false, mode: "offline",
        localOnly: true, online: false, profile: { ...player } }),
    };
    globalThis.mcWebRuntimePrefix = RUNTIME_PREFIX;
    let hidden = false;
    globalThis.mcWebLauncher = {
      get hidden() { return hidden; },
      status(message) {
        const node = document.getElementById("runtime-status");
        if (node && !hidden) node.textContent = String(message);
      },
      stage(message) {
        const node = document.getElementById("runtime-progress-label");
        if (node && !hidden) { node.hidden = false; node.textContent = String(message); }
      },
      note(message) {
        const node = document.getElementById("runtime-progress-label");
        if (node && !hidden) { node.hidden = false; node.textContent = String(message); }
      },
      revealGame() {
        hidden = true;
        document.body.dataset.gameActive = "true";
        document.getElementById("minecraft-canvas")?.removeAttribute("hidden");
        document.getElementById("dev-shell")?.setAttribute("hidden", "");
        document.body.style.overflow = "hidden";
        document.getElementById("minecraft-canvas")?.focus({ preventScroll: true });
      },
    };
    let quitting = false;
    globalThis.mcWebLifecycle = globalThis.mcWebLifecycle || {
      async quitToLauncher() {
        if (quitting) return;
        quitting = true;
        globalThis.mcWebLauncher?.status?.("Returning to launcher…");
        try {
          await globalThis.mcWebStorage?.flush?.();
        } catch (error) {
          // Do not navigate away after a failed durable write. The previous
          // behaviour logged the error and immediately reloaded, hiding the
          // failure and potentially discarding the only in-memory world copy.
          quitting = false;
          console.error("[mcweb] storage flush during quit failed; staying in game", error);
          globalThis.mcWebLauncher?.status?.("Save failed — world data was not confirmed saved. Check the console and try again.");
          globalThis.mcWebSaveGuard?.warn?.("Save failed: your world wasn't confirmed saved, so you're still in it. Free up storage, then try Save and Quit again.");
          return;
        }
        // Back to the launcher. Reloading this page (as before) started the game again: the game
        // page presses PLAY by itself (launcher/loading.js). The game ending (data-game-active
        // going away) is what loading.js watches for, as on every other game page; it then goes
        // to the launcher, with this game picked. Without loading.js, straight to the launcher.
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        delete document.body.dataset.gameActive;
        setTimeout(() => location.replace("/#/library/minecraft"), globalThis.LauncherLoading ? 1500 : 0);
      },
    };
  }

  // The 140 MB Wasm image is stored in 32 MB parts (<url>.part0, .part1, ...)
  // since 2026-11-09: one Cache Storage entry that big fails on some devices
  // with a quota error even when there is room. Installs from before keep one
  // whole entry. Either way this gives one Response (dev.js has the same).
  async function cachedFile(cache, url) {
    const whole = await cache.match(url);
    if (whole) return whole;
    const parts = [];
    for (let n = 0; ; n++) {
      const part = await cache.match(`${url}.part${n}`);
      if (!part) break;
      parts.push(part);
    }
    if (!parts.length) return undefined;
    const size = parts.reduce((sum, part) => sum + Number(part.headers.get("content-length") || 0), 0);
    let at = 0;
    let reader = null;
    const body = new ReadableStream({
      async pull(controller) {
        for (;;) {
          reader ||= at < parts.length ? parts[at].body.getReader() : null;
          if (!reader) { controller.close(); return; }
          const { value, done } = await reader.read();
          if (!done) { controller.enqueue(value); return; }
          reader = null;
          at++;
        }
      },
      cancel() { reader?.cancel().catch(() => {}); },
    });
    const type = String(url).endsWith(".wasm") ? "application/wasm" : "text/javascript; charset=utf-8";
    return new Response(body, { headers: { "Content-Type": type, "Content-Length": String(size) } });
  }

  function validManifest(manifest) {
    if (manifest?.version !== 1 || manifest.loader !== STREAMING_LOADER_VERSION
        || !Array.isArray(manifest.files) || manifest.files.length !== 2) return false;
    const names = new Set(manifest.files.map((entry) => entry?.name));
    return names.size === 2 && names.has("minecraft-client.js") && names.has("minecraft-client.js.wasm")
      && manifest.files.every((entry) => MAX_RUNTIME_BYTES[entry.name]
        && Number.isSafeInteger(entry.bytes) && entry.bytes > 0 && entry.bytes <= MAX_RUNTIME_BYTES[entry.name]
        && /^[0-9a-f]{64}$/i.test(entry.sha256));
  }

  async function readVerifiedRuntime() {
    const cache = await caches.open(BUILD_CACHE);
    const pointerResponse = await cache.match(new URL(RUNTIME_POINTER_URL, location.origin));
    if (!pointerResponse) throw new Error("install the verified local build before Play");
    const pointer = await pointerResponse.json();
    if (!/^v-[0-9a-f-]{20,80}$/i.test(String(pointer?.version || "")) || !validManifest(pointer.manifest)) {
      throw new Error("verified local build pointer is invalid");
    }
    for (const entry of pointer.manifest.files) {
      const cached = await cachedFile(cache, new URL(`${RUNTIME_URL_PREFIX}${entry.name}`, location.origin));
      if (!cached || Number(cached.headers.get("content-length")) !== entry.bytes) {
        throw new Error(`verified local build is missing ${entry.name}`);
      }
    }
    return { cache, version: pointer.version, manifest: pointer.manifest };
  }

  async function removeLegacyRuntimeWorker() {
    if (!("serviceWorker" in navigator) || typeof navigator.serviceWorker.getRegistrations !== "function") return;
    const registrations = await navigator.serviceWorker.getRegistrations().catch(() => []);
    for (const registration of registrations) {
      const script = registration.active?.scriptURL || registration.waiting?.scriptURL
        || registration.installing?.scriptURL || "";
      try {
        if (new URL(script, location.origin).pathname === "/dev/runtime-sw.js") await registration.unregister();
      } catch { /* Ignore unrelated or malformed browser registrations. */ }
    }
  }

  // ---------------------------------------------------------------------------
  // Build 24: compile the Wasm image ONCE per page and share the Module.
  //
  // Before: the generated loader (minecraft-client.js wasmInstantiate) read the
  // blob URL into a 134 MiB ArrayBuffer and called the non-streaming
  // WebAssembly.instantiate(bytes) on the page, and server-worker.js did the
  // same again in every integrated-server Worker (one per world opened). Each
  // context copied, decoded and validated the whole image again, and no
  // compiled code could come from Chrome's Wasm code cache (that cache only
  // serves compileStreaming/instantiateStreaming).
  //
  // Now: Play starts WebAssembly.compileStreaming() straight from the Cache
  // Storage response, so the compile runs on background threads while the
  // host modules load, saved worlds are read and WebGPU starts. The page's
  // loader and the server Worker then instantiate that one Module (the Worker
  // receives it by postMessage: same compiled code, nothing copied). The
  // generated loader is not changed: its wasm_path points at a 23-byte stub
  // and a one-shot WebAssembly.instantiate hook swaps in the Module.
  // ?mcweb_wasm_share=0 restores the old per-context path exactly; any failure
  // here also falls back to it.
  // ---------------------------------------------------------------------------
  // BEGIN mcweb-wasm-share (the same helpers are copied into server-worker.js)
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

  /**
   * One-shot: the next WebAssembly.instantiate() of the stub bytes instantiates
   * the Module from `modulePromise` instead and resolves to {module, instance},
   * the same shape instantiate(bytes) gives the generated loader. Every other
   * call passes straight through. With no Module (compile failed or sharing
   * off), or a Module the engine refuses outright, it fetches `realWasmUrl` and
   * instantiates the bytes: exactly the old path.
   */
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
            // A LinkError or a trap in the start function would fail the same
            // way from bytes, so only a refusal of the Module object itself
            // (TypeError/CompileError) is worth the fallback.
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

  const wasmShare = {
    /** Resolves to the page's compiled WebAssembly.Module, or null (old path). */
    module: Promise.resolve(null),
    stats: { enabled: false, compileMs: null, error: null },
    stubUrl: null,
    /** The installed build the running compile belongs to (pointer version). */
    version: null,
    /**
     * Optional head start (dev.js may call this on Play hover/focus): starts
     * the same compile before the click. Never throws. A build installed after
     * this (new pointer version) is recompiled by activateRuntime().
     */
    async prewarm() {
      if (this.version || started) return;
      try {
        const verified = await readVerifiedRuntime();
        if (this.version || started) return;
        startSharedCompile(verified.cache,
          new URL(`${RUNTIME_URL_PREFIX}minecraft-client.js.wasm`, location.origin), verified.version);
      } catch { /* not installed yet: Play will report it */ }
    },
    /**
     * Called by webgpu-host.js right before the generated loader is attached.
     * Returns the wasm_path the loader should use.
     */
    prepareLoader(realWasmUrl) {
      if (!this.stats.enabled) return realWasmUrl;
      if (!this.stubUrl) {
        this.stubUrl = URL.createObjectURL(new Blob([WASM_SHARE_STUB], { type: "application/wasm" }));
        const stats = this.stats;
        installWasmShareHook(this.module, realWasmUrl, (message) => {
          const detail = `${message} compile=${stats.compileMs ?? "failed"}ms`;
          globalThis.console?.info?.(`[mcweb-wasm] page ${detail}`);
          globalThis.mcWebDevDiagnostics?.mark?.("wasm-instantiated", detail);
        });
      }
      return this.stubUrl;
    },
  };
  globalThis.mcWebWasmShare = wasmShare;

  /** Starts the one streaming compile; never throws and never rejects. */
  function startSharedCompile(cache, wasmUrl, version) {
    if (wasmShare.version === version) return; // already compiling this build
    wasmShare.version = version;
    const params = new URLSearchParams(globalThis.location?.search || "");
    const wasm = globalThis.WebAssembly;
    if (params.get("mcweb_wasm_share") === "0" || typeof wasm?.compileStreaming !== "function"
        || typeof wasm?.Module !== "function") {
      wasmShare.stats = { enabled: false, compileMs: null, error: "off" };
      wasmShare.module = Promise.resolve(null);
      return;
    }
    const stats = { enabled: true, compileMs: null, error: null };
    const started = wasmShareNow();
    let compiling;
    try {
      // The Response comes straight from Cache Storage (Content-Type
      // application/wasm, written by dev.js cacheRuntime), so no 134 MiB
      // ArrayBuffer is ever made on the page. Same bytes the blob URL serves:
      // readVerifiedRuntime() checked this entry's length a moment ago.
      compiling = wasm.compileStreaming(Promise.resolve(cachedFile(cache, wasmUrl)).then((response) => {
        if (!response) throw new Error("the verified Wasm image is missing from Cache Storage");
        return response;
      }));
    } catch (error) {
      compiling = Promise.reject(error);
    }
    wasmShare.stats = stats;
    wasmShare.module = Promise.resolve(compiling).then((module) => {
      stats.compileMs = Math.round(wasmShareNow() - started);
      globalThis.console?.info?.(`[mcweb-wasm] compiled once on the page in ${stats.compileMs} ms (streaming)`);
      return module;
    }, (error) => {
      stats.error = String(error?.message || error);
      globalThis.console?.warn?.("[mcweb-wasm] streaming compile failed; each context compiles from bytes", error);
      return null;
    });
  }

  async function activateRuntime() {
    globalThis.mcWebDevDiagnostics?.mark?.("build-activation-started");
    const verified = await readVerifiedRuntime();
    const wasmUrl = new URL(`${RUNTIME_URL_PREFIX}minecraft-client.js.wasm`, location.origin);
    // First, so the compile overlaps everything else Play does. A prewarm of
    // this same build is reused; one of an older build is replaced.
    try {
      startSharedCompile(verified.cache, wasmUrl, verified.version);
    } catch (error) {
      // Never let the optimisation block Play: no Module means the old path.
      wasmShare.stats = { enabled: false, compileMs: null, error: String(error?.message || error) };
      wasmShare.module = Promise.resolve(null);
    }
    const loader = await cachedFile(verified.cache, new URL(`${RUNTIME_URL_PREFIX}minecraft-client.js`, location.origin));
    const wasm = await cachedFile(verified.cache, wasmUrl);
    if (!loader || !wasm) throw new Error("verified local build artifacts are unavailable");
    globalThis.mcWebDevRuntimeUrls = Object.freeze({
      loader: URL.createObjectURL(await loader.blob()),
      wasm: URL.createObjectURL(await wasm.blob()),
    });
    globalThis.mcWebDevRuntimeManifest = verified.manifest;
    globalThis.mcWebDevDiagnostics?.mark?.("build-cache-activated");
  }

  // Bump a file's entry when it changes, so browsers and the CDN fetch it anew.
  const SCRIPT_VERSIONS = Object.freeze({
    // Build 24: raw world files (storeWorldFiles, hasWorld, metadata-only snapshots).
    // Then: the MC-Web server added to servers.dat.
    // Then: the old MC-Web server entry renamed to point to The Sequel.
    // Then: GUI Scale 2 by default (defaultGuiScale).
    "persistent-storage.js": "20261130-guiscale2",
    "skin-fetch.js": "20261021-skins1",
    // Build 24: native Base64 for friends' packets.
    "mc-net.js": "20261022-b64native1",
    // Build 24: shared Wasm Module, raw world files, friend packet batches.
    "webgpu-host.js": "20261022-rawworld1",
    // Build 24: water and glass on the fast path, lighter per-frame draws.
    "webgl2-host.js": "20261022-water1",
  });

  const scriptUrl = (name) => `/dev/${name}?v=${SCRIPT_VERSIONS[name] || "20261017-imports1"}`;

  // Starts a download early; loadScript() then runs it from that copy.
  function preloadScript(name) {
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "script";
    link.href = scriptUrl(name);
    document.body.append(link);
  }

  function loadScript(name) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = scriptUrl(name);
      // Not async: scripts added together download at once but run in order.
      script.async = false;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`could not load local host module ${name}`));
      document.body.append(script);
    });
  }

  // The player-hosted servers for the Multiplayer list, asked before the game starts.
  // When the site doesn't answer in time, the list is left unknown (nothing is removed).
  async function loadHosted() {
    const api = globalThis.LauncherSocial?.core?.api;
    if (!api) return;
    try {
      const out = await Promise.race([api("hosted_list", {}, { quiet: true }), new Promise((done) => setTimeout(done, 4000))]);
      if (Array.isArray(out?.list)) globalThis.mcWebHostedServers = out.list.map((h) => ({ host: h.host, name: h.name }));
    } catch (error) {
      console.warn("[mcweb] couldn't load hosted servers", error);
    }
  }

  async function start() {
    if (started) return;
    if (!globalThis.mcWebDevRuntimeReady) throw new Error("install and verify the local build before Play");
    started = true;
    try {
      globalThis.mcWebDevDiagnostics?.mark?.("play-requested");
      await loadHosted();
      installGate();
      await activateRuntime();
      document.getElementById("minecraft-canvas")?.removeAttribute("hidden");
      document.getElementById("runtime-status").textContent = "Starting WebGPU and the locally verified Minecraft image…";
      // The host modules download together (one at a time took a round trip
      // each) and still run in list order.
      const last = HOST_FILES.indexOf("webgpu-host.js");
      preloadScript(HOST_FILES[last]);
      await Promise.all(HOST_FILES.slice(0, last).map(loadScript));
      // Saved worlds must be read (and unpacked) before Minecraft lists them.
      // A stuck IndexedDB must not block Play forever, so give up waiting after 20 s.
      await Promise.race([globalThis.mcWebStorage?.ready?.(), new Promise((done) => setTimeout(done, 20_000))]);
      for (const name of HOST_FILES.slice(last)) await loadScript(name);
      globalThis.mcWebDevDiagnostics?.mark?.("host-modules-loaded");
    } catch (error) {
      started = false;
      throw error;
    }
  }

  globalThis.mcWebRuntime = Object.freeze({ start });
  void removeLegacyRuntimeWorker();
})();
