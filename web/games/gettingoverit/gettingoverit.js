// The Getting Over It page: loads the player's own game file (built on their
// PC with tools/gettingoverit; install-worker.js unpacks it into this
// browser), runs the game in a frame served by sw.js, and keeps the
// fastest-times board. A finished climb is sent to the board under the
// account's username (players can't pick a name); the board shows on this
// page and over the game at the summit, where the original game had its chat
// room. The page is only served to signed-in accounts allowed to play.
(() => {
  const S = globalThis.LauncherSocial;
  if (!S?.core) return;
  const { core, ui } = S;

  const GAME = "gettingoverit";
  const OWN = "/games/gettingoverit/";
  const PLAY = OWN + "play/";
  const META_CACHE = "gettingoverit-meta";
  const META_URL = OWN + "__install.json";
  // An unpack that hasn't finished (closed tab, crash, out of space): loading
  // the same file again skips what's already in.
  const PARTIAL_URL = OWN + "__partial.json";
  const FILES_PREFIX = "gettingoverit-build-";
  // The scene the game ends a climb in (the summit chat's place in the original).
  const SUMMIT_SCENE = "Reward Loader Offline";
  const $ = (id) => document.getElementById(id);
  const GB = (n) => `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;
  const sizeText = (n) => (n >= 1e9 ? GB(n) : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

  let meta = null;
  let unfinished = null; // {id, source, ...}: an unpack to finish
  let busy = false;
  let frame = null;
  let board = null; // the server's board: {top, me}
  let lastRun = null; // {ms, sent, error}: this session's finished climb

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
      throw friendly("This browser can't run Getting Over It here. Use Chrome or Edge, and not a private window.");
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
    for (const w of [reg?.active, reg?.waiting, reg?.installing]) w?.postMessage("gettingoverit:changed");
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
      document.documentElement.classList.toggle("goi-locked", !meta);
      document.documentElement.classList.toggle("goi-ready", !!meta);
      document.documentElement.classList.toggle("goi-leftovers", !meta && !!unfinished);
    }
    $("goi-play").disabled = !ready || !core.boot;
    $("load-game-file").disabled = busy || !!frame;
    $("delete-local-install").disabled = busy || !!frame;
    if (meta) {
      $("goi-install-info").textContent = `Installed: Getting Over It${meta.version ? ` ${meta.version}` : ""}, ${sizeText(meta.bytes)} in this browser${meta.source ? `, from ${meta.source}` : ""}.`;
      if (!busy) status("Getting Over It is ready to play.", "accepted");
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
        // Another version: out with the old one first (the climb stays).
        await (await caches.open(META_CACHE)).delete(META_URL);
        meta = null;
        await removeFiles();
        await tellServiceWorker();
      }
      unfinished = { id: header.id, cache, source: file.name, size: file.size, version: header.version };
      await saveMeta(PARTIAL_URL, unfinished);
      const started = performance.now();
      await ask(worker, { type: "install", file, cache, resume }, ({ done }) => {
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
        cache, files: header.entries.length, bytes: total, source: file.name, size: file.size, installed: Date.now(),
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
      ui.toast("Getting Over It is ready. Press PLAY.");
    } catch (error) {
      progress(null, "");
      if (!error?.friendly) console.error("[gettingoverit] install failed", error);
      meta = await readMeta();
      busy = false;
      paint();
      status(error?.friendly ? error.message : `Couldn't load the game: ${error?.message || error}`, "locked");
      if (error?.quota && (meta || unfinished)) $("goi-more").open = true;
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
    if (!confirm("Remove Getting Over It from this browser? Your climb stays, and you can load the game file again later.")) return;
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

  // ---- the board ----
  const pad = (n, width = 2) => String(n).padStart(width, "0");
  /** 1:23.45 / 1:02:03.45 */
  function clock(ms) {
    const cs = Math.floor(ms / 10) % 100, s = Math.floor(ms / 1000) % 60, m = Math.floor(ms / 60000) % 60, h = Math.floor(ms / 3600000);
    return h ? `${h}:${pad(m)}:${pad(s)}.${pad(cs)}` : `${m}:${pad(s)}.${pad(cs)}`;
  }
  const canRemove = () => core.boot?.admin === "all" || (Array.isArray(core.boot?.admin) && core.boot.admin.includes("leaderboards"));

  function boardRows({ compact = false } = {}) {
    const { h, avatar, btn } = ui.helpers;
    if (!board?.top?.length) {
      return [h("li.goi-empty", { text: "No one has reached the top yet. Be the first." })];
    }
    const me = core.boot?.me?.name;
    return board.top.slice(0, compact ? 10 : board.top.length).map((row) => h(`li${row.name === me ? ".goi-me" : ""}`, null,
      h("span.goi-rank", { text: `${row.rank}` }),
      avatar({ name: row.name, avatar: row.avatar }, compact ? 24 : 28),
      h("span.goi-name", { text: row.name, title: `${row.runs} climb${row.runs === 1 ? "" : "s"} to the top · best on ${new Date(row.at).toLocaleDateString()}` }),
      h("span.goi-time", { text: clock(row.ms) }),
      !compact && canRemove() ? btn("ls-btn.small.grey.goi-remove", "Remove", () => removeTime(row.name)) : null));
  }

  function myLine() {
    const mine = board?.me;
    if (!mine) return "Reach the top to get on the board. Your time goes on it under your username.";
    return `Your best: ${clock(mine.ms)}, #${mine.rank} on the board (${mine.runs} climb${mine.runs === 1 ? "" : "s"} to the top).`;
  }

  function paintBoard() {
    $("goi-board").replaceChildren(...boardRows());
    $("goi-board-me").textContent = myLine();
    const run = $("goi-summit-run");
    run.replaceChildren();
    if (lastRun) {
      const mine = board?.me;
      const best = mine && lastRun.sent && mine.ms === lastRun.ms;
      run.append("Your climb: ", Object.assign(document.createElement("b"), { textContent: clock(lastRun.ms) }),
        lastRun.error ? ` (not on the board: ${lastRun.error})` : !lastRun.sent ? " (saving…)" : best ? `, your best. #${mine.rank} on the board.` : mine ? `. Your best is ${clock(mine.ms)}, #${mine.rank}.` : ".");
    } else {
      run.textContent = myLine();
    }
    $("goi-summit-board").replaceChildren(...boardRows({ compact: true }));
  }

  async function loadBoard() {
    try {
      board = await core.api("times_board", { game: GAME });
      paintBoard();
    } catch (error) {
      $("goi-board-me").textContent = `The board isn't available right now: ${error.message}`;
    }
  }

  async function removeTime(name) {
    if (!confirm(`Take ${name}'s time off the board? They can get back on by climbing again.`)) return;
    try {
      board = await core.api("admin_times_remove", { game: GAME, name });
      paintBoard();
      ui.toast(`${name}'s time is off the board.`);
    } catch (error) {
      ui.toast(error.message, true);
    }
  }

  // A run reached the top (the game calls this as the end credits start).
  async function finished(seconds) {
    const ms = Math.round(Number(seconds) * 1000);
    if (!Number.isFinite(ms) || ms <= 0) return;
    lastRun = { ms, sent: false, error: null };
    paintBoard();
    try {
      board = await core.api("times_submit", { game: GAME, ms });
      lastRun.sent = true;
      // Finished runs earn the game's achievements (the site's pop-up: the game has none here).
      globalThis.LauncherSocial.ach?.show(GAME, board.ach);
    } catch (error) {
      lastRun.error = error.message;
    }
    paintBoard();
  }

  function showSummit(show) {
    $("goi-summit").hidden = !show;
    if (show) loadBoard();
  }
  $("goi-summit-close").addEventListener("click", () => { showSummit(false); focusGame(); });

  // ---- playing ----
  const fullscreenReturn = $("fullscreen-return");
  const windowQuit = $("goi-window-quit");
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

  async function play() {
    if (!meta || busy || frame || !core.boot?.me?.id) return;
    const fullscreen = enterFullscreen(); // first, while the click still counts
    try {
      await serviceWorker();
    } catch (error) {
      if (inFullscreen()) document.exitFullscreen().catch(() => {});
      status(error.message, "locked");
      return;
    }
    lastRun = null;
    globalThis.GoiHost = {
      version: meta.version || "1",
      hookKeys,
      started: () => focusGame(),
      failed: (message) => { globalThis.LauncherShell?.failed(message); stop(true); status(`Getting Over It stopped: ${message}`, "locked"); },
      finished: (seconds) => { finished(seconds); },
      scene: (name) => showSummit(name === SUMMIT_SCENE),
      // Quit on the game's title menu (after the game's own call returns).
      quit: () => setTimeout(() => stop(true)),
    };
    document.body.dataset.gameActive = "true";
    document.body.style.overflow = "hidden";
    $("dev-shell").hidden = true;
    $("goi-stage").hidden = false;
    frame = document.createElement("iframe");
    frame.title = "Getting Over It";
    frame.allow = "fullscreen; autoplay; gamepad; pointer-lock";
    // A page address of its own for each account: the game keeps its save under it.
    frame.src = `${PLAY}a/${encodeURIComponent(String(core.boot.me.id))}/`;
    frame.addEventListener("load", () => { hookKeys(frame?.contentWindow); focusGame(); });
    $("goi-stage").append(frame);
    addEventListener("beforeunload", leaveGuard);
    await fullscreen;
    windowQuit.hidden = inFullscreen();
    focusGame();
    paint();
    core.sync();
  }

  function stop(confirmed = false) {
    if (!frame) return;
    if (!confirmed && !confirm("Quit Getting Over It? The game saves your climb as you go.")) {
      focusGame();
      return;
    }
    try { frame.contentWindow?.goiInstance?.Quit?.(); } catch {}
    frame.remove();
    frame = null;
    delete globalThis.GoiHost;
    showSummit(false);
    removeEventListener("beforeunload", leaveGuard);
    navigator.keyboard?.unlock?.();
    if (inFullscreen()) document.exitFullscreen().catch(() => {});
    fullscreenReturn.hidden = true;
    windowQuit.hidden = true;
    $("goi-stage").hidden = true;
    $("dev-shell").hidden = false;
    delete document.body.dataset.gameActive;
    document.body.style.overflow = "";
    paint();
    core.sync();
    loadBoard();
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

  core.game = {
    id: GAME,
    presence: () => ({ playing: !!frame }),
    screenshot,
    hotkeyBlocked: () => false,
    onHide: () => focusGame(),
  };

  // ---- page wiring ----
  const fileInput = $("game-file-input");
  const pick = () => { if (!busy && !frame) { fileInput.value = ""; fileInput.click(); } };
  $("load-game-file").addEventListener("click", pick);
  fileInput.addEventListener("change", () => { if (fileInput.files?.[0]) install(fileInput.files[0]); });
  $("goi-play").addEventListener("click", play);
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
    if (key && core.keyLabel) $("goi-hotkey").textContent = core.keyLabel(key);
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
    loadBoard();
    // The game frame needs the service worker; register it early so PLAY starts at once.
    serviceWorker().catch(() => {});
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startUp);
  else startUp();
})();
