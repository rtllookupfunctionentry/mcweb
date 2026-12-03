// The The Henry Stickmin Collection page: loads the player's own game file (built on their PC with
// tools/henrystickmin; install-worker.js unpacks it into this browser) and runs the
// game in a frame served by sw.js: the game's own Godot pack on the Godot 3
// web engine. The page is only served to signed-in accounts allowed to play.
(() => {
  const S = globalThis.LauncherSocial;
  if (!S?.core) return;
  const { core, ui } = S;

  const GAME = "henrystickmin";
  const OWN = "/games/henrystickmin/";
  const PLAY = OWN + "play/";
  const META_CACHE = "henrystickmin-meta";
  const META_URL = OWN + "__install.json";
  // An unpack that hasn't finished (closed tab, crash, out of space): loading
  // the same file again skips what's already in.
  const PARTIAL_URL = OWN + "__partial.json";
  const FILES_PREFIX = "henrystickmin-build-";
  const $ = (id) => document.getElementById(id);
  const GB = (n) => `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;
  const sizeText = (n) => (n >= 1e9 ? GB(n) : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

  let meta = null;
  let unfinished = null; // {id, source, ...}: an unpack to finish
  let busy = false;
  let frame = null;
  let prepared = null;

  // ---- status line and progress bar ----
  function status(text, state = "") {
    const el = $("runtime-status");
    el.textContent = text;
    if (state) el.dataset.state = state; else delete el.dataset.state;
  }
  function progress(fraction, label) {
    $("runtime-progress").hidden = fraction === null;
    $("runtime-progress-label").hidden = !label;
    if (fraction !== null) $("runtime-progress-bar").style.width = `${Math.round(Math.min(1, fraction) * 1000) / 10}%`;
    if (label) $("runtime-progress-label").textContent = label;
  }
  const friendly = (message, more = {}) => Object.assign(new Error(message), { friendly: true }, more);
  // Out of space: what's in this browser can go with More's Remove button.
  const REMOVE_HINT = "If that keeps happening, open More at the bottom of this page and press REMOVE FROM THIS BROWSER, then load the game file again.";

  // ---- service worker: serves the game frame ----
  async function serviceWorker() {
    if (!("serviceWorker" in navigator)) {
      throw friendly("This browser can't run The Henry Stickmin Collection here. Use Chrome or Edge, and not a private window.");
    }
    const reg = await navigator.serviceWorker.register(OWN + "sw.js", { scope: OWN, updateViaCache: "none" });
    const worker = reg.installing || reg.waiting || reg.active;
    if (worker && worker.state !== "activated") {
      await new Promise((resolve) => {
        const check = () => { if (worker.state === "activated" || worker.state === "redundant") resolve(); };
        worker.addEventListener("statechange", check);
        check();
      });
    }
    return reg;
  }
  async function tellServiceWorker() {
    const reg = await navigator.serviceWorker?.getRegistration(OWN);
    for (const w of [reg?.active, reg?.waiting, reg?.installing]) w?.postMessage("henrystickmin:changed");
  }

  // ---- what's installed ----
  async function readJson(url) {
    const res = await (await caches.open(META_CACHE)).match(url);
    return res ? res.json() : null;
  }
  async function readMeta() {
    unfinished = null;
    try {
      const m = await readJson(META_URL);
      const part = await readJson(PARTIAL_URL);
      if (part?.id) unfinished = part;
      if (!m?.cache || !(await caches.has(m.cache))) return null;
      // The browser may clear storage when the device runs low on space; a part-cleared install isn't one.
      const keys = await (await caches.open(m.cache)).keys();
      if (keys.length !== m.files) { unfinished ||= m; return null; }
      return m;
    } catch {
      return null;
    }
  }
  async function saveMeta(url, value) {
    await (await caches.open(META_CACHE)).put(url, new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } }));
  }

  // Until readMeta has answered, the page keeps the install state it first painted (the
  // head script's guess) instead of flashing "not loaded yet".
  let checked = false;
  function paint() {
    const ready = !!meta && !busy;
    if (checked) {
      document.documentElement.classList.toggle("henrystickmin-locked", !meta);
      document.documentElement.classList.toggle("henrystickmin-ready", !!meta);
      document.documentElement.classList.toggle("henrystickmin-leftovers", !meta && !!unfinished);
    }
    $("henrystickmin-play").disabled = !ready || !core.boot;
    $("load-game-file").disabled = busy || !!frame;
    $("delete-local-install").disabled = busy || !!frame;
    if (meta) {
      $("henrystickmin-install-info").textContent = `Installed: The Henry Stickmin Collection${meta.version ? ` ${meta.version}` : ""}, ${sizeText(meta.bytes)} in this browser${meta.source ? `, from ${meta.source}` : ""}.`;
      if (!busy) status("The Henry Stickmin Collection is ready to play.", "accepted");
    } else if (!checked) {
      // (still checking)
    } else if (!busy && unfinished) {
      status(`Loading ${unfinished.source || "the game file"} didn't finish. Press LOAD GAME FILE and pick the same file again: it skips what's already in.`, "locked");
    } else if (!busy) {
      status("Game: not loaded yet.");
    }
    const builds = globalThis.McWebBuilds?.paint(GAME);
    if (checked && !busy) Promise.resolve(builds).then(() => globalThis.GamePage?.settle(meta ? "ready" : unfinished ? "leftovers" : "none", !!core.boot));
  }

  // ---- install ----
  function ask(worker, message, onProgress) {
    return new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => {
        if (data.type === "progress") onProgress?.(data);
        else if (data.type === "error") reject(data.quota
          ? friendly(`This browser ran out of storage space (its quota) while unpacking. Free up disk space, then load the same file again: it skips what's already in. ${REMOVE_HINT}`, { quota: true })
          : friendly(`Couldn't load the game: ${data.message}`));
        else resolve(data);
      };
      worker.onerror = (e) => reject(new Error(e.message || "the unpacker stopped"));
      worker.postMessage(message);
    });
  }

  async function removeFiles(keep = null) {
    for (const name of await caches.keys()) if (name.startsWith(FILES_PREFIX) && name !== keep) await caches.delete(name);
  }

  async function install(file) {
    if (busy || frame) return;
    discardPrepared();
    busy = true;
    paint();
    const worker = new Worker(OWN + "install-worker.js", { type: "module" });
    const guard = (e) => { e.preventDefault(); e.returnValue = ""; };
    addEventListener("beforeunload", guard);
    try {
      status(`Reading ${file.name}…`, "reading");
      progress(0, "Reading the game file…");
      const { header } = await ask(worker, { type: "header", file });
      const total = header.entries.reduce((n, e) => n + e.bytes, 0);
      // The same file again (or a copy of it): skip what's already in.
      const resume = [unfinished, meta].some((m) => m?.id === header.id);
      const estimate = await navigator.storage?.estimate?.().catch(() => null);
      const freed = !resume && meta ? meta.bytes : 0;
      const free = estimate ? estimate.quota - estimate.usage + freed : Infinity;
      // Only a note: some browsers (Brave) report far less room than they really give, so this
      // never stops a load. A load that really runs out says so (the worker's quota error).
      if (free < total + 128e6) console.warn("storage estimate says", Math.round(free / 1e6), "MB free; trying anyway");
      await serviceWorker();
      // Without "persistent" storage, a browser short on space clears a site's
      // data all at once. Ask (quietly: no popup).
      await navigator.storage?.persisted?.().catch(() => false)
        || await navigator.storage?.persist?.().catch(() => false);

      const cache = FILES_PREFIX + header.id;
      if (!resume) {
        // Another version: out with the old one first (the saves stay).
        await (await caches.open(META_CACHE)).delete(META_URL);
        meta = null;
        await removeFiles();
        await tellServiceWorker();
      }
      unfinished = { id: header.id, cache, source: file.name, size: file.size, version: header.version };
      await saveMeta(PARTIAL_URL, unfinished);
      const started = performance.now();
      const unpacked = await ask(worker, { type: "install", file, cache, resume }, ({ done }) => {
        const fraction = done / total;
        const seconds = (performance.now() - started) / 1000;
        const left = fraction > 0.03 ? Math.max(1, Math.round((seconds / fraction) * (1 - fraction))) : null;
        progress(fraction, `Unpacking: ${Math.floor(fraction * 100)}%${left ? `, about ${left < 90 ? `${left} s` : `${Math.round(left / 60)} min`} left` : ""}. Keep this tab open.`);
      });
      progress(1, "Checking the unpacked files…");
      // build: the builder's build number, for Update Needed (launcher/builds.js).
      const number = header.build?.number;
      const fresh = {
        id: header.id, version: header.version, build: Number.isSafeInteger(number) && number > 0 ? number : undefined,
        cache, files: unpacked.files, bytes: total, source: file.name, size: file.size, installed: Date.now(),
      };
      if ((await (await caches.open(cache)).keys()).length !== fresh.files) {
        throw friendly(`Your browser cleared this site's storage while unpacking, which happens when the device is low on space. Free up some space, then load the game file again. ${REMOVE_HINT}`, { quota: true });
      }
      await saveMeta(META_URL, fresh);
      await (await caches.open(META_CACHE)).delete(PARTIAL_URL);
      await removeFiles(cache);
      unfinished = null;
      meta = fresh;
      await tellServiceWorker();
      progress(null, "");
      ui.toast("The Henry Stickmin Collection is ready. Press PLAY.");
    } catch (error) {
      progress(null, "");
      if (!error?.friendly) console.error("[henrystickmin] install failed", error);
      meta = await readMeta();
      busy = false;
      paint();
      status(error?.friendly ? error.message : `Couldn't load the game: ${error?.message || error}`, "locked");
      if (error?.quota && (meta || unfinished)) $("henrystickmin-more").open = true;
      return;
    } finally {
      worker.terminate();
      removeEventListener("beforeunload", guard);
    }
    busy = false;
    paint();
  }

  async function removeInstall() {
    if (busy || frame || !(meta || unfinished)) return;
    if (!confirm("Remove The Henry Stickmin Collection from this browser? Your saves stay, and you can load the game file again later.")) return;
    discardPrepared();
    busy = true;
    paint();
    try {
      const metaCache = await caches.open(META_CACHE);
      await metaCache.delete(META_URL);
      await metaCache.delete(PARTIAL_URL);
      await removeFiles();
      await tellServiceWorker();
      meta = null;
      unfinished = null;
    } finally {
      busy = false;
      paint();
    }
  }

  // ---- playing ----
  const fullscreenReturn = $("fullscreen-return");
  const windowQuit = $("henrystickmin-window-quit");
  const inFullscreen = () => !!document.fullscreenElement;
  async function enterFullscreen() {
    if (globalThis.LauncherShell) return globalThis.LauncherShell.fullscreen(); // (the same on every game page)
    if (!inFullscreen() && document.documentElement.requestFullscreen) {
      // Some browsers never settle the request; play on in a window then.
      await Promise.race([
        document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    }
    // Esc reaches the game (its menu); holding Esc still leaves fullscreen.
    if (inFullscreen()) navigator.keyboard?.lock?.(["Escape"]).catch(() => {});
  }

  // The social hotkey works while the game has the keyboard: the frame's key
  // events are handed to this page, where ui.js listens.
  const editable = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""));
  function forwardKey(e) {
    if (e.type === "keydown" && !editable(e.target)) ui.noteKey?.(e);
    if (e.code !== core.pref("hotkey") || editable(e.target)) return;
    const copy = new KeyboardEvent(e.type, {
      key: e.key, code: e.code, repeat: e.repeat, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, shiftKey: e.shiftKey,
      bubbles: true, cancelable: true,
    });
    window.dispatchEvent(copy);
    if (copy.defaultPrevented) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
  const hookedDocs = new WeakSet();
  function hookKeys(win) {
    if (!win?.document || hookedDocs.has(win.document)) return;
    hookedDocs.add(win.document);
    win.addEventListener("keydown", forwardKey, true);
    win.addEventListener("keyup", forwardKey, true);
  }
  const focusGame = () => {
    frame?.focus();
    frame?.contentDocument?.getElementById("canvas")?.focus();
  };
  const leaveGuard = (e) => { e.preventDefault(); e.returnValue = ""; };

  function discardPrepared() {
    if (!prepared) return;
    prepared.remove();
    prepared = null;
    delete globalThis.HenryStickminHost;
    const stage = $("henrystickmin-stage");
    stage.hidden = true;
    stage.inert = false;
    stage.classList.remove("preparing");
  }

  function prepare() {
    if (prepared || frame || busy || !meta || !core.boot?.me?.id) return;
    const stage = $("henrystickmin-stage");
    const next = document.createElement("iframe");
    prepared = next;
    globalThis.HenryStickminHost = {
      version: meta.version || "1",
      build: meta.build,
      account: String(core.boot.me.id),
      hookKeys,
      isPlaying: () => frame === next,
      started: () => focusGame(),
      failed: (message) => { globalThis.LauncherShell?.failed(message);
        if (frame === next) {
          stop(true);
          status(`The Henry Stickmin Collection stopped: ${message}`, "locked");
        } else if (prepared === next) discardPrepared();
      },
      // Quit on the game's title menu (after the game's own call returns).
      quit: () => setTimeout(() => stop(true)),
    };
    stage.classList.add("preparing");
    stage.inert = true;
    stage.hidden = false;
    next.title = "The Henry Stickmin Collection";
    next.allow = "fullscreen; autoplay; gamepad; pointer-lock";
    next.src = `${PLAY}a/${encodeURIComponent(String(core.boot.me.id))}/`;
    next.addEventListener("load", () => { hookKeys(next.contentWindow); focusGame(); });
    stage.append(next);
  }

  async function play() {
    if (!meta || busy || frame || !core.boot?.me?.id) return;
    const fullscreen = enterFullscreen();
    try {
      if (!prepared) await serviceWorker();
    } catch (error) {
      if (inFullscreen()) document.exitFullscreen().catch(() => {});
      status(error.message, "locked");
      return;
    }
    if (frame) return;
    prepare();
    if (!prepared) return;
    playStart = Date.now();
    run = null;
    frame = prepared;
    prepared = null;
    document.body.dataset.gameActive = "true";
    document.body.style.overflow = "hidden";
    $("dev-shell").hidden = true;
    const stage = $("henrystickmin-stage");
    stage.classList.remove("preparing");
    stage.inert = false;
    frame.contentWindow?.activateHenryAudio?.();
    addEventListener("beforeunload", leaveGuard);
    await fullscreen;
    windowQuit.hidden = inFullscreen();
    focusGame();
    paint();
    core.sync();
  }

  function stop(confirmed = false) {
    if (!frame) return;
    if (!confirmed && !confirm("Quit The Henry Stickmin Collection? Unsaved progress in the current game may be lost.")) {
      focusGame();
      return;
    }
    try { frame.contentWindow?.henrystickminEngine?.requestQuit?.(); } catch {}
    frame.remove();
    frame = null;
    delete globalThis.HenryStickminHost;
    removeEventListener("beforeunload", leaveGuard);
    navigator.keyboard?.unlock?.();
    if (inFullscreen()) document.exitFullscreen().catch(() => {});
    fullscreenReturn.hidden = true;
    windowQuit.hidden = true;
    $("henrystickmin-stage").hidden = true;
    $("dev-shell").hidden = false;
    delete document.body.dataset.gameActive;
    document.body.style.overflow = "";
    paint();
    core.sync();
  }

  document.addEventListener("fullscreenchange", () => {
    if (!frame) return;
    if (inFullscreen()) { fullscreenReturn.hidden = true; windowQuit.hidden = true; focusGame(); return; }
    navigator.keyboard?.unlock?.();
    fullscreenReturn.hidden = false;
    $("fullscreen-return-button").focus();
  });
  $("fullscreen-return-button").addEventListener("click", async () => {
    await enterFullscreen();
    if (inFullscreen()) fullscreenReturn.hidden = true;
  });
  $("fullscreen-return-dismiss").addEventListener("click", () => {
    fullscreenReturn.hidden = true;
    windowQuit.hidden = false;
    focusGame();
  });
  $("fullscreen-return-quit").addEventListener("click", () => stop());
  windowQuit.addEventListener("click", () => stop());

  async function screenshot() {
    const canvas = frame?.contentDocument?.getElementById("canvas");
    if (!canvas) return "Start the game to take a screenshot.";
    // WebGL clears its canvas after each frame: read it right after one.
    await new Promise((resolve) => frame.contentWindow.requestAnimationFrame(resolve));
    const test = document.createElement("canvas");
    test.width = 64;
    test.height = Math.max(1, Math.round((64 * canvas.height) / Math.max(1, canvas.width)));
    const ctx = test.getContext("2d", { willReadFrequently: true });
    try { ctx.drawImage(canvas, 0, 0, test.width, test.height); } catch { return "Screenshots don't work in this game here. Take one with your device's screenshot key instead, then send it with ＋."; }
    const px = ctx.getImageData(0, 0, test.width, test.height).data;
    let lit = false;
    for (let i = 0; i < px.length && !lit; i += 4) lit = px[i] + px[i + 1] + px[i + 2] > 24;
    if (!lit) return "The screenshot came out blank. Take one with your device's screenshot key instead, then send it with ＋.";
    return { source: canvas, width: canvas.width, height: canvas.height };
  }

  // ---- what the player is doing (presence's activity line) ----
  // The game keeps the run it's in (for Resume) in run_v3_<profile>.json and saves it
  // as each wave starts and in the shop; the engine copies its files to IndexedDB
  // (Emscripten's IDBFS, a database per account: play/main.js HENRYSTICKMIN_DB) right after.
  // A run saved in this game and the last 10 minutes is the one being played.
  const RUN_FRESH_MS = 600_000;
  let playStart = 0;
  let run = null; // { at, text }
  /** The newest file written since `since` whose path passes `test`, read-only (a database that isn't there isn't made). */
  function newestSave(dbName, since, test) {
    return new Promise((resolve) => {
      let req;
      try { req = indexedDB.open(dbName); } catch { resolve(null); return; }
      req.onupgradeneeded = () => req.transaction.abort();
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        const done = (found) => { db.close(); resolve(found); };
        try {
          const store = db.transaction("FILE_DATA", "readonly").objectStore("FILE_DATA");
          const keys = store.index("timestamp").openKeyCursor(null, "prev");
          keys.onerror = () => done(null);
          keys.onsuccess = () => {
            const c = keys.result;
            if (!c || +c.key < since) return done(null);
            if (!test(String(c.primaryKey))) return c.continue();
            const at = +c.key;
            const get = store.get(c.primaryKey);
            get.onsuccess = () => done({ at, contents: get.result?.contents || null });
            get.onerror = () => done(null);
          };
        } catch { done(null); }
      };
    });
  }
  const titleCase = (id) => String(id).replace(/^character_/, "").split("_").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  const CHARACTER_NAMES = { one_arm: "One Armed" };
  function runText(json) {
    const save = JSON.parse(json);
    if (!save || typeof save !== "object" || save.has_run_state === false) return null;
    const state = save.current_run_state && typeof save.current_run_state === "object" ? save.current_run_state : save;
    const wave = Number(state.current_wave);
    if (!Number.isFinite(wave) || wave < 1) return null;
    const players = Array.isArray(state.players_data) ? state.players_data : [];
    const character = players[0]?.current_character;
    const id = String((typeof character === "object" ? character?.my_id : character) || "").replace(/^character_/, "");
    const total = Number(state.nb_of_waves) || 20;
    const danger = Number(state.current_difficulty);
    return [
      state.is_coop_run || players.length > 1 ? `Co-op · ${players.length} players` : id ? CHARACTER_NAMES[id] || titleCase(id) : null,
      state.is_endless_run || wave > total ? `Endless · Wave ${wave}` : `Wave ${wave} of ${total}`,
      Number.isFinite(danger) ? `Danger ${danger}` : null,
    ].filter(Boolean).join(" · ");
  }
  async function checkRun() {
    if (!frame || !core.boot?.me?.id) return;
    const found = await newestSave(`mcweb-${core.boot.me.id}:/userfs`, playStart, (path) => /\/run_v3_[^/]*\.json$/.test(path));
    if (!found?.contents || (run && found.at <= run.at)) return;
    let text = null;
    try { text = runText(new TextDecoder().decode(found.contents)); } catch {}
    run = { at: found.at, text };
  }
  setInterval(() => { if (frame && !document.hidden) checkRun().catch(() => {}); }, 15_000);

  core.game = {
    id: GAME,
    // Playing while the game runs; the run's character, wave and danger from its save.
    presence: () => ({ playing: !!frame, activity: frame && run?.text && Date.now() - run.at < RUN_FRESH_MS ? run.text : null }),
    screenshot,
    hotkeyBlocked: () => false,
    onHide: () => focusGame(),
  };

  // ---- page wiring ----
  const fileInput = $("game-file-input");
  const pick = () => { if (!busy && !frame) { fileInput.value = ""; fileInput.click(); } };
  $("load-game-file").addEventListener("click", pick);
  fileInput.addEventListener("change", () => { if (fileInput.files?.[0]) install(fileInput.files[0]); });
  $("henrystickmin-play").addEventListener("click", play);
  $("delete-local-install").addEventListener("click", removeInstall);

  // The admin's announcement banner, above the steps.
  function paintBanner() {
    const el = $("site-banner");
    const text = core.boot?.site?.gameBanners?.[GAME] || core.boot?.site?.banner || ""; // (this game's own banner replaces the main one here)
    el.hidden = !text;
    el.querySelector(".lx-banner-text").textContent = text;
  }
  function paintHotkey() {
    const key = core.pref?.("hotkey");
    if (key && core.keyLabel) $("henrystickmin-hotkey").textContent = core.keyLabel(key);
  }
  core.on("boot", () => { paintBanner(); paintHotkey(); paint(); });
  core.on("signedout", () => location.replace("/"));

  async function startUp() {
    ui.mount(null, { mode: "overlay" });
    paint();
    meta = await readMeta();
    checked = true;
    paint();
    let ok = false;
    try { ok = await core.start(); } catch (e) { ui.toast(e.message, true); return; }
    if (!ok) { location.replace("/"); return; }
    paintBanner();
    paintHotkey();
    paint();
    // The game frame needs the service worker; register it early so PLAY starts at once.
    serviceWorker().then(() => {
      if (!document.hidden) prepare();
    }).catch(() => {});
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startUp);
  else startUp();
})();
