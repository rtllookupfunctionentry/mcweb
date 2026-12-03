// World save safety. A world only reaches browser storage when the Worker
// sends a snapshot (normally on Save and Quit), and that takes seconds on a
// Chromebook with nothing on screen. This file:
//  - asks Chrome to keep the site's storage (so low disk can't evict saves),
//  - autosaves the running world every few minutes and when the tab is hidden,
//  - shows "Saving…" / "World saved" / "Save failed" while that happens,
//  - asks before the tab closes or reloads mid-save.
(() => {
  if (globalThis.mcWebSaveGuard) return;
  const AUTOSAVE_MS = 5 * 60_000;
  const HIDDEN_GAP_MS = 60_000;
  const GIVE_UP_MS = 120_000;
  let pending = 0; // time the current save started, 0 when none
  let lastSave = Date.now();
  let lastTicks = -1;
  let running = false; // ticking right now
  let worldOpen = false; // a world is loaded, even if paused

  navigator.storage?.persist?.().catch(() => {});

  const chip = document.createElement("div");
  chip.style.cssText = "position:fixed;left:16px;bottom:16px;z-index:131;padding:8px 14px;border-radius:8px;"
    + "background:#111214;color:#f2f3f5;font:600 13px system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.5);"
    + "pointer-events:none;transition:opacity .3s;opacity:0";
  let hideTimer = null;
  function note(text, ms, bad) {
    chip.textContent = text;
    chip.style.color = bad ? "#fa777c" : "#f2f3f5";
    chip.style.opacity = "1";
    if (!chip.isConnected) document.body.append(chip);
    clearTimeout(hideTimer);
    if (ms) hideTimer = setTimeout(() => { chip.style.opacity = "0"; }, ms);
  }

  function begin(auto) {
    if (!pending) note(auto ? "Autosaving world…" : "Saving world… keep this tab open", 0);
    pending = Date.now();
  }
  function finish(error) {
    pending = 0;
    lastSave = Date.now();
    if (error) note("Save failed: " + error + ". Free up storage and try Save and Quit again.", 15000, true);
    else note("World saved ✓", 2500);
  }

  // The game's own Save and Quit request, and the snapshot arriving. Both are
  // looked up on globalThis at call time, so wrapping them here sees every call.
  const hook = setInterval(() => {
    const server = globalThis.mcWebServer;
    const store = globalThis.mcWebStorage;
    if (server?.sendState && !server.sendState.mcwebGuard) {
      const send = server.sendState;
      server.sendState = function (state) {
        if (state === "save-snapshot") begin(false);
        return send.apply(this, arguments);
      };
      server.sendState.mcwebGuard = true;
    }
    if (store?.storeWorldSnapshot && !store.storeWorldSnapshot.mcwebGuard) {
      const put = store.storeWorldSnapshot;
      store.storeWorldSnapshot = function (json) {
        const ok = put.apply(this, arguments);
        if (!ok) finish("the saved world came back unreadable");
        else store.flush().then(() => finish(), (e) => finish(String(e?.message || e)));
        return ok;
      };
      store.storeWorldSnapshot.mcwebGuard = true;
    }
    // Build 24: snapshots from the Worker arrive as raw file entries.
    if (store?.storeWorldFiles && !store.storeWorldFiles.mcwebGuard) {
      const putFiles = store.storeWorldFiles;
      store.storeWorldFiles = function () {
        const ok = putFiles.apply(this, arguments);
        if (!ok) finish("the saved world came back unreadable");
        else store.flush().then(() => finish(), (e) => finish(String(e?.message || e)));
        return ok;
      };
      store.storeWorldFiles.mcwebGuard = true;
    }
    if (server?.sendState?.mcwebGuard && store?.storeWorldSnapshot?.mcwebGuard
        && (!store.storeWorldFiles || store.storeWorldFiles.mcwebGuard)) clearInterval(hook);
  }, 500);

  function autosave(auto) {
    const server = globalThis.mcWebServer;
    if (!worldOpen || pending || !server?.sendState) return;
    begin(auto);
    // "autosave" marks a page-initiated save (timer, hidden tab, saveNow):
    // the answer goes to browser storage only, never through the Java client,
    // which waits only for its own Save and Quit request.
    server.sendState("save-snapshot", "autosave");
  }

  setInterval(() => {
    const server = globalThis.mcWebServer;
    const ticks = server?.tickCount?.() ?? -1;
    // A singleplayer world is running in this tab's Worker when it is ticking.
    worldOpen = Boolean(globalThis.mcWebFirstFrame && server?.hostingWorld?.() && ticks > 0);
    running = worldOpen && ticks !== lastTicks;
    lastTicks = ticks;
    if (pending && Date.now() - pending > GIVE_UP_MS) {
      // The Worker answers an empty snapshot when no world is open; nothing to report then.
      pending = 0;
      chip.style.opacity = "0";
    }
    if (running && Date.now() - lastSave > AUTOSAVE_MS) autosave(true);
  }, 15_000);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && Date.now() - lastSave > HIDDEN_GAP_MS) autosave(true);
  });
  addEventListener("beforeunload", (e) => {
    if (!pending) return;
    e.preventDefault();
    e.returnValue = "";
  });

  globalThis.mcWebSaveGuard = { saveNow: () => autosave(false), saving: () => !!pending, warn: (text) => note(text, 15000, true) };
})();
