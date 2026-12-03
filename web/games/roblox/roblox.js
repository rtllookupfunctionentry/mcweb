// The Roblox page: Roblox's own web player (play.roblox.com, in beta) in a frame, through
// Scramjet (vendor/, pinned: scramjet 2.1.0, scramjet-controller 0.1.0, epoxy-transport 3.0.2,
// all AGPL-3.0, from github.com/MercuryWorkshop). Every request to Roblox is encrypted in this
// browser (epoxy-tls) and carried by the site's tunnel (server/wisp.js), which can't read it:
// players sign in to Roblox itself, and the site never sees their password or cookie.
// The game connection (WebTransport) goes straight to Roblox's game server.
(() => {
  const OWN = "/games/roblox/";
  const RELOADED = "roblox:isolation-reload";
  const $ = (id) => document.getElementById(id);
  const play = $("roblox-play");

  // ?placeId=<n> opens that experience; otherwise Roblox's home page, to pick one.
  const place = new URLSearchParams(location.search).get("placeId");
  const START = place && /^\d{1,20}$/.test(place)
    ? `https://play.roblox.com/games/start?placeId=${place}`
    : "https://www.roblox.com/home";

  function status(text, state = "") {
    const el = $("runtime-status");
    el.textContent = text;
    if (state) el.dataset.state = state; else delete el.dataset.state;
  }
  const fail = (text) => { status(text, "locked"); play.disabled = false; };

  async function worker() {
    const reg = await navigator.serviceWorker.register(OWN + "sw.js", { scope: OWN, updateViaCache: "none" });
    const w = reg.installing || reg.waiting || reg.active;
    if (w && w.state !== "activated") {
      await new Promise((resolve) => {
        const check = () => { if (w.state === "activated" || w.state === "redundant") resolve(); };
        w.addEventListener("statechange", check);
        check();
      });
    }
    return reg;
  }

  async function start() {
    play.disabled = true;
    status("Starting Roblox…");
    if (!("serviceWorker" in navigator)) return fail("This browser can't run Roblox here. Use Chrome or Edge, and not a private window.");
    if (!navigator.gpu || !(await navigator.gpu.requestAdapter().catch(() => null))) {
      return fail("Roblox needs WebGPU, and this browser doesn't offer it. Use an up-to-date Chrome or Edge with hardware acceleration on.");
    }
    let reg;
    try { reg = await worker(); } catch { return fail("Couldn't start the page's worker. Reload and try again."); }
    if (!crossOriginIsolated) {
      // First visit: the worker wasn't serving this page yet. Once more, through it.
      if (sessionStorage.getItem(RELOADED)) return fail("This page couldn't be isolated, so Roblox can't run. Reload and try again.");
      sessionStorage.setItem(RELOADED, "1");
      location.reload();
      return;
    }
    sessionStorage.removeItem(RELOADED);
    try {
      const transport = new EpoxyTransport.default({ wisp: `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/api/wisp` });
      const controller = new $scramjetController.Controller({
        serviceworker: reg.active,
        transport,
        config: {
          prefix: OWN + "~/sj/",
          scramjetPath: OWN + "vendor/scramjet.js",
          injectPath: OWN + "vendor/controller.inject.js",
          wasmPath: OWN + "vendor/scramjet.wasm",
        },
      });
      await controller.wait();
      const el = $("roblox-frame");
      el.addEventListener("load", () => postMessage("launcher:ready", location.origin), { once: true });
      controller.createFrame(el).go(START);
      document.body.dataset.gameActive = "true";
      status("");
    } catch (e) {
      console.error("[roblox]", e);
      fail("Roblox didn't start. Reload and try again.");
    }
  }

  play.addEventListener("click", start);
  // Back from the first-visit reload: carry on by itself.
  if (sessionStorage.getItem(RELOADED)) start();
})();
