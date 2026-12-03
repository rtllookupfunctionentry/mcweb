// The Stardew Valley page: loads the player's own game file (built on their PC with
// tools/stardew; install-worker.js unpacks it into this browser), runs the game in a
// frame served by sw.js, keeps farms per account, and plugs into the launcher's
// social layer like the other game pages do. The page is only served to signed-in
// accounts allowed to play.
(() => {
  const S = globalThis.LauncherSocial;
  const Zip = globalThis.TerrariaZip;
  if (!S?.core || !Zip) return;
  const { core, ui } = S;

  const OWN = "/games/stardew/";
  const PLAY = OWN + "play/";
  const META_CACHE = "stardew-meta";
  const META_URL = OWN + "__install.json";
  // An unpack that hasn't finished (closed tab, crash, out of space): loading the
  // same file again skips what's already in.
  const PARTIAL_URL = OWN + "__partial.json";
  const FILES_PREFIX = "stardew-framework-";
  const RELOADED = "stardew:isolation-reload";
  // This game's folder in the browser's private file system (other games have their own).
  const ROOT = "stardew";
  const WAVE = "Content/XACT/Wave Bank.xwb";
  const $ = (id) => document.getElementById(id);
  const GB = (n) => `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;
  const sizeText = (n) => (n >= 1e9 ? GB(n) : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

  let meta = null;
  let unfinished = null; // {id, source, ...}: an unpack to finish
  let busy = false;
  let frame = null;
  let hosting = null; // the game frame's co-op state (play/net.js)
  let pendingJoin = null; // {name, code}: a friend's farm to join once the game starts
  const joinedName = new Map(); // farm code -> the friend's name, for "playing with"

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

  // ---- service worker: serves the game frame, and isolates this page ----
  async function serviceWorker() {
    if (!("serviceWorker" in navigator)) {
      throw friendly("This browser can't run Stardew Valley here. Use Chrome or Edge, and not a private window.");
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
    for (const w of [reg?.active, reg?.waiting, reg?.installing]) w?.postMessage("stardew:changed");
  }

  // ---- this browser's private file system (the game's Content and farms) ----
  const opfs = async (create = false) => (await navigator.storage.getDirectory()).getDirectoryHandle(ROOT, { create });
  async function child(dir, path, create = false) {
    for (const part of path.split("/").filter(Boolean)) dir = await dir.getDirectoryHandle(part, { create });
    return dir;
  }
  async function fileSize(path) {
    try {
      const cut = path.lastIndexOf("/");
      const dir = await child(await opfs(), path.slice(0, cut));
      return (await (await dir.getFileHandle(path.slice(cut + 1))).getFile()).size;
    } catch {
      return -1;
    }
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
      if (keys.length !== m.framework || await fileSize(WAVE) !== m.wave) { unfinished ||= m; return null; }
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
      document.documentElement.classList.toggle("sv-locked", !meta);
      document.documentElement.classList.toggle("sv-ready", !!meta);
      document.documentElement.classList.toggle("sv-leftovers", !meta && !!unfinished);
    }
    $("sv-play").disabled = !ready || !core.boot;
    $("load-game-file").disabled = busy || !!frame;
    $("delete-local-install").disabled = busy || !!frame;
    if (meta) {
      $("sv-install-info").textContent = `Installed: Stardew Valley ${meta.version || "(unknown version)"}, ${sizeText(meta.bytes)} in this browser${meta.source ? `, from ${meta.source}` : ""}.`;
      if (!busy) status(`Stardew Valley${meta.version ? ` ${meta.version}` : ""} is ready to play.`, "accepted");
    } else if (!checked) {
      // (still checking)
    } else if (!busy && unfinished) {
      status(`Loading ${unfinished.source || "the game file"} didn't finish. Press LOAD GAME FILE and pick the same file again: it skips what's already in.`, "locked");
    } else if (!busy) {
      status("Game: not loaded yet.");
    }
    paintSave();
    const builds = globalThis.McWebBuilds?.paint("stardew");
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

  async function removeFiles() {
    for (const name of await caches.keys()) if (name.startsWith(FILES_PREFIX)) await caches.delete(name);
    await (await opfs().catch(() => null))?.removeEntry("Content", { recursive: true }).catch(() => {});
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
      const framework = header.entries.filter((e) => e.area === "framework").length;
      const wave = header.entries.find((e) => e.area === "content" && e.path === "XACT/Wave Bank.xwb");
      if (!framework || !wave) throw friendly("This game file is missing parts of the game. Build it again with the MC-Web tools.");
      // The same file again (or a copy of it): skip what's already in.
      const resume = [unfinished, meta].some((m) => m?.id === header.id);
      const estimate = await navigator.storage?.estimate?.().catch(() => null);
      const freed = !resume && meta ? meta.bytes : 0;
      const free = estimate ? estimate.quota - estimate.usage + freed : Infinity;
      // Only a note: some browsers (Brave) report far less room than they really give, so this
      // never stops a load. A load that really runs out says so (the worker's quota error).
      if (free < total + 256e6) console.warn("storage estimate says", Math.round(free / 1e6), "MB free; trying anyway");
      await serviceWorker();
      // Without "persistent" storage, a browser short on space clears a site's data
      // all at once, other games' saves included. Ask, and warn if it says no.
      await navigator.storage?.persisted?.().catch(() => false)
        || await navigator.storage?.persist?.().catch(() => false);

      const cache = FILES_PREFIX + header.id;
      if (!resume) {
        // Another version: out with the old one first (farms stay).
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
      // build: the builder's build number (header.build.number), for Update Needed (launcher/builds.js).
      const number = header.build?.number;
      const fresh = {
        id: header.id, version: header.version, build: Number.isSafeInteger(number) && number > 0 ? number : undefined,
        cache, framework, wave: wave.bytes, files: header.entries.length, bytes: total,
        source: file.name, size: file.size, installed: Date.now(),
      };
      const keys = await (await caches.open(cache)).keys();
      if (keys.length !== framework || await fileSize(WAVE) !== wave.bytes) {
        throw friendly(`Your browser cleared this site's storage while unpacking, which happens when the device is low on space. Free up a few GB, then load the game file again. ${REMOVE_HINT}`, { quota: true });
      }
      await saveMeta(META_URL, fresh);
      await (await caches.open(META_CACHE)).delete(PARTIAL_URL);
      for (const name of await caches.keys()) if (name.startsWith(FILES_PREFIX) && name !== cache) await caches.delete(name);
      unfinished = null;
      meta = fresh;
      await tellServiceWorker();
      progress(null, "");
      ui.toast(`Stardew Valley${fresh.version ? ` ${fresh.version}` : ""} is ready. Press PLAY.`);
    } catch (error) {
      progress(null, "");
      if (!error?.friendly) console.error("[stardew] install failed", error);
      meta = await readMeta();
      busy = false;
      paint();
      status(error?.friendly ? error.message : `Couldn't load the game: ${error?.message || error}`, "locked");
      if (error?.quota && (meta || unfinished)) $("sv-more").open = true;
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
    if (!confirm("Remove Stardew Valley from this browser? Your farms stay, and you can load the game file again later.")) return;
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

  // ---- farms: OPFS stardew/data/<account>/StardewValley/Saves/<farm>/ ----
  // (the game's own save folder: the game's data folder is stardew/data/<account>)
  const accountDir = () => (core.boot?.me?.id != null ? `data/${String(core.boot.me.id).replace(/[^\w-]/g, "")}` : null);
  const SAVES = "StardewValley/Saves";
  // A farm folder is "<Name>_<id>"; it holds the save of the same name, SaveGameInfo,
  // and the game's backups of both (_old).
  const FARM = /^[^/]+_\d+$/;
  const isFarmFile = (farm, name) => name === farm || name === `${farm}_old` || name === "SaveGameInfo" || name === "SaveGameInfo_old";

  async function listFarms() {
    const out = [];
    const where = accountDir();
    if (!where) return out;
    let saves;
    try { saves = await child(await opfs(), `${where}/${SAVES}`); } catch { return out; }
    for await (const [farm, handle] of saves.entries()) {
      if (handle.kind !== "directory" || !FARM.test(farm)) continue;
      const files = [];
      for await (const [name, file] of handle.entries()) if (file.kind === "file" && isFarmFile(farm, name)) files.push({ path: `Saves/${farm}/${name}`, handle: file });
      if (files.some((f) => f.path.endsWith(`/${farm}`))) out.push({ farm, files });
    }
    return out;
  }

  async function paintSave() {
    const el = $("sv-save-status");
    if (!el || !accountDir()) return;
    $("sv-save-import").disabled = !!frame;
    $("sv-save-folder").disabled = !!frame;
    const farms = await listFarms().catch(() => []);
    const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
    el.textContent = farms.length
      ? `${plural(farms.length, "farm")} on this device. They belong to ${core.boot.me.name}; other accounts here have their own.`
      : "No farms yet. Start one in the game, or add one from a PC below.";
    if (frame) el.textContent += " (Back up and restore work when the game isn't running.)";
    $("sv-save-export").disabled = !!frame || !farms.length;
  }

  async function exportSave() {
    if (frame) return;
    const farms = await listFarms();
    if (!farms.length) return;
    const entries = [];
    for (const f of farms.flatMap((farm) => farm.files)) {
      const file = await f.handle.getFile();
      entries.push({ path: f.path, bytes: new Uint8Array(await file.arrayBuffer()), date: new Date(file.lastModified) });
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(Zip.write(entries));
    a.download = `stardew-farms-${core.boot.me.name}-${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  // Farm folders from a .zip (a backup, or a zipped PC Saves folder) or a picked
  // folder: any "<Name>_<id>/<file>" in them, wherever it sits.
  async function importSave(picked) {
    const where = accountDir();
    if (!where || frame) return;
    const incoming = [];
    const take = (path, bytes) => {
      const parts = path.split("/").filter(Boolean);
      const [farm, name] = parts.slice(-2);
      if (parts.length >= 2 && FARM.test(farm) && isFarmFile(farm, name)) incoming.push({ farm, name, bytes });
    };
    try {
      for (const file of picked) {
        if (/\.zip$/i.test(file.name)) for (const entry of await Zip.read(file)) take(entry.path, entry.bytes);
        else take(file.webkitRelativePath || file.name, new Uint8Array(await file.arrayBuffer()));
      }
    } catch (error) {
      ui.toast(`Couldn't read that: ${error.message}`, true);
      return;
    }
    const farms = [...new Set(incoming.filter((f) => f.name === f.farm).map((f) => f.farm))];
    if (!farms.length) {
      ui.toast("No Stardew Valley farms in what you picked. Pick a farm folder (like Name_123456789) or a .zip of the Saves folder.", true);
      return;
    }
    const have = new Set((await listFarms()).map((f) => f.farm));
    const replacing = farms.filter((farm) => have.has(farm));
    const names = (list) => list.slice(0, 8).join(", ") + (list.length > 8 ? "…" : "");
    if (replacing.length && !confirm(`Replace ${replacing.length === 1 ? "this farm" : `these ${replacing.length} farms`} on this device with the copies you picked?\n\n${names(replacing)}`)) return;
    try {
      const saves = await child(await opfs(true), `${where}/${SAVES}`, true);
      for (const farm of farms) {
        if (have.has(farm)) await saves.removeEntry(farm, { recursive: true });
        const dir = await saves.getDirectoryHandle(farm, { create: true });
        for (const f of incoming.filter((x) => x.farm === farm)) {
          const writable = await (await dir.getFileHandle(f.name, { create: true })).createWritable();
          await writable.write(f.bytes);
          await writable.close();
        }
      }
      ui.toast(`Added ${farms.length === 1 ? `the farm ${farms[0]}` : `${farms.length} farms`}.`);
    } catch (error) {
      ui.toast(error?.name === "QuotaExceededError" ? "This browser is out of storage space." : `Couldn't add them: ${error?.message || error}`, true);
    }
    paintSave();
  }

  // ---- playing ----
  const fullscreenReturn = $("fullscreen-return");
  const windowQuit = $("sv-window-quit");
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

  // The social hotkey works while the game has the keyboard: the frame's key events
  // are handed to this page, where ui.js listens. play/main.js hooks the frame as its
  // first script, so this runs before the game's own listeners and while the game
  // boots; the frame's load event is a fallback.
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
  // Keyed by document: the frame's window object stays the same across loads.
  const hookedDocs = new WeakSet();
  function hookKeys(win) {
    if (!win?.document || hookedDocs.has(win.document)) return;
    hookedDocs.add(win.document);
    win.addEventListener("keydown", forwardKey, true);
    win.addEventListener("keyup", forwardKey, true);
  }
  function hookFrame() {
    if (!frame?.contentWindow) return;
    hookKeys(frame.contentWindow);
    focusGame();
  }
  const focusGame = () => {
    frame?.focus();
    frame?.contentDocument?.getElementById("canvas")?.focus();
  };

  const leaveGuard = (e) => { e.preventDefault(); e.returnValue = ""; };

  async function play() {
    if (!meta || busy || frame || !core.boot?.me?.id) return;
    if (!crossOriginIsolated) {
      // The page loaded before its service worker could isolate it.
      sessionStorage.removeItem(RELOADED);
      location.reload();
      return;
    }
    const fullscreen = enterFullscreen(); // first, while the click still counts
    try {
      await serviceWorker();
    } catch (error) {
      if (inFullscreen()) document.exitFullscreen().catch(() => {});
      status(error.message, "locked");
      return;
    }
    hosting = null;
    svWhere = null;
    day = null;
    titleAt = Date.now();
    globalThis.StardewHost = {
      data: `/libsdl/${ROOT}/${accountDir()}`,
      me: { id: core.boot.me.id, name: core.boot.me.name },
      quit: () => stop(true),
      hookKeys,
      // How start-up is going (play/main.js), for the site: start-ups that hang on a player's device.
      report: (info) => core.api("boot_report", { game: "stardew", report: { ...info, build: meta?.build ?? null, file: meta?.id ?? null } }, { quiet: true, keepalive: true }).catch(() => {}),
      started: () => applyJoin(),
      failed: (message) => { globalThis.LauncherShell?.failed(message); stop(true); status(`Stardew Valley stopped: ${message}`, "locked"); },
      hosting: (state) => {
        const seen = (h) => [h?.hosting === "ready" ? h.code : null, h?.joined || null].join("|");
        const was = seen(hosting);
        hosting = state;
        if (seen(state) !== was) core.sync();
      },
      invite: (code) => invite(code),
      screenshotSaved: (path) => downloadScreenshot(path).catch((e) => ui.toast(`Couldn't download the screenshot: ${e.message}`, true)),
      screenshots: () => downloadScreenshots().catch((e) => ui.toast(`Couldn't download the screenshots: ${e.message}`, true)),
    };
    document.body.dataset.gameActive = "true";
    document.body.style.overflow = "hidden";
    $("dev-shell").hidden = true;
    $("sv-stage").hidden = false;
    frame = document.createElement("iframe");
    frame.title = "Stardew Valley";
    frame.allow = "fullscreen; autoplay; gamepad; clipboard-read; clipboard-write; cross-origin-isolated";
    frame.src = PLAY;
    frame.addEventListener("load", hookFrame);
    $("sv-stage").append(frame);
    addEventListener("beforeunload", leaveGuard);
    await fullscreen;
    windowQuit.hidden = inFullscreen();
    focusGame();
    paint();
    core.sync();
  }

  function stop(confirmed = false) {
    if (!frame) return;
    if (!confirmed && !confirm("Quit Stardew Valley? The game saves when you go to bed at the end of each day: anything since this morning is lost.")) {
      focusGame();
      return;
    }
    frame.remove();
    frame = null;
    hosting = null;
    delete globalThis.StardewHost;
    removeEventListener("beforeunload", leaveGuard);
    navigator.keyboard?.unlock?.();
    if (inFullscreen()) document.exitFullscreen().catch(() => {});
    fullscreenReturn.hidden = true;
    windowQuit.hidden = true;
    $("sv-stage").hidden = true;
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
    await new Promise((resolve) => frame.contentWindow.requestAnimationFrame(resolve));
    // The game draws on another thread; its canvas can read back blank here.
    const test = document.createElement("canvas");
    test.width = 64;
    test.height = Math.max(1, Math.round((64 * canvas.height) / Math.max(1, canvas.width)));
    const ctx = test.getContext("2d", { willReadFrequently: true });
    try { ctx.drawImage(canvas, 0, 0, test.width, test.height); } catch { return "Screenshots don't work in Stardew Valley here. Take one with your device's screenshot key instead, then send it with ＋."; }
    const px = ctx.getImageData(0, 0, test.width, test.height).data;
    let lit = false;
    for (let i = 0; i < px.length && !lit; i += 4) lit = px[i] + px[i + 1] + px[i + 2] > 24;
    if (!lit) return "The screenshot came out blank. Take one with your device's screenshot key instead, then send it with ＋.";
    return { source: canvas, width: canvas.width, height: canvas.height };
  }

  // ---- co-op: our farm's code, and joining a friend's ----
  const farmCode = () => (frame && hosting?.hosting === "ready" ? hosting.code : null);
  // Whose farm we're on: the friend whose farm code we joined.
  const playingWith = () => {
    const code = frame && hosting?.joined;
    if (!code) return null;
    return (core.data?.friends || []).find((f) => f.worldCode === code)?.name || joinedName.get(code) || null;
  };
  function applyJoin() {
    const net = frame?.contentWindow?.stardew?.net;
    if (!pendingJoin || !net) return;
    const { name, code } = pendingJoin;
    pendingJoin = null;
    net.join(code);
    ui.toast(`Joining ${name}'s farm (${code}). On a farm already? Exit to the title screen first: the game joins from there.`);
  }
  function join(name, code) {
    if (!code) { ui.toast(`${name}'s farm isn't open to co-op right now.`, true); return; }
    pendingJoin = { name, code };
    joinedName.set(code, name);
    if (frame) applyJoin();
    else ui.toast(`Press PLAY: Stardew Valley will join ${name}'s farm (${code}).`);
  }
  // "#join=<name>&code=<code>" from the launcher's Join button.
  function joinFromHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const name = p.get("join");
    if (!name) return;
    history.replaceState(null, "", location.pathname + location.search);
    join(name, p.get("code") || (core.data?.friends || []).find((f) => f.name === name)?.worldCode);
  }
  // The game's "Invite friend" button.
  async function invite(code) {
    if (!code) { ui.toast("Your farm doesn't have a code yet: the site's matchmaking hasn't answered. Try again in a moment.", true); return; }
    let copied = false;
    try { await navigator.clipboard.writeText(code); copied = true; } catch { /* the page may not have focus */ }
    ui.toast(`Your farm code is ${code}${copied ? " (copied)" : ""}. Friends join with Co-op → Join → Enter Invite Code, or with Join on your name in Friends.`);
  }

  // ---- map screenshots: OPFS stardew/data/<account>/StardewValley/Screenshots ----
  const fileName = (path) => path.slice(path.lastIndexOf("/") + 1);
  const saveBlob = (blob, name) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  };
  // A screenshot the game just saved: downloaded straight away.
  async function downloadScreenshot(path) {
    const prefix = `/libsdl/${ROOT}/`;
    if (!path.startsWith(prefix) || path.includes("..")) return;
    const rel = path.slice(prefix.length);
    const cut = rel.lastIndexOf("/");
    let file = null;
    // The game has just closed it; give the browser's storage a moment if it isn't free yet.
    for (let attempt = 0; !file; attempt++) {
      try {
        file = await (await (await child(await opfs(), rel.slice(0, cut))).getFileHandle(rel.slice(cut + 1))).getFile();
      } catch (e) {
        if (attempt >= 5) throw e;
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    saveBlob(file, fileName(path));
    ui.toast(`Map screenshot downloaded: ${fileName(path)}`);
  }
  // The game's "open screenshot folder": all of them, as one zip.
  async function downloadScreenshots() {
    const where = accountDir();
    if (!where) return;
    let dir;
    try { dir = await child(await opfs(), `${where}/StardewValley/Screenshots`); } catch { dir = null; }
    const entries = [];
    if (dir) {
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind !== "file" || !/\.png$/i.test(name)) continue;
        const file = await handle.getFile();
        entries.push({ path: name, bytes: new Uint8Array(await file.arrayBuffer()), date: new Date(file.lastModified) });
      }
    }
    if (!entries.length) { ui.toast("No map screenshots yet.", true); return; }
    saveBlob(Zip.write(entries), `stardew-screenshots-${core.boot.me.name}-${new Date().toISOString().slice(0, 10)}.zip`);
  }

  // ---- what the player is doing (presence's activity line) ----
  // Where the player is comes from the game (StardewWeb.DebugState: Game1.gameMode and
  // the current location's name). The day comes from the farm's SaveGameInfo, which the
  // game writes each night: one written since the title screen was last up is the farm
  // being played (before the first night of a session the day isn't known).
  let svWhere = null; // { mode, location }
  let day = null; // { at, farm, date }
  let titleAt = 0; // when the title screen was last seen (the game's start counts)
  let dayChecked = 0;
  const SEASONS = ["Spring", "Summer", "Fall", "Winter"];
  const NEIGHBOURS = /^(AlexHouse|HaleyHouse|SamHouse|JoshHouse|Trailer(_Big)?|ElliottHouse|LeahHouse|ManorHouse|Tent|LewisBasement|SebastianRoom|HarveyRoom|WizardHouseBasement|Sunroom)$/;
  const PLACES = {
    FarmHouse: "At home", Greenhouse: "In the greenhouse", FarmCave: "In the farm cave", Town: "In Pelican Town",
    Beach: "At the beach", Mountain: "In the mountains", Forest: "In Cindersap Forest", BusStop: "At the bus stop",
    Backwoods: "In the backwoods", Railroad: "At the railroad", Desert: "In the Calico Desert", SandyHouse: "At the Oasis",
    Mine: "In the Mines", SkullCave: "In the Skull Cavern", Woods: "In the Secret Woods", Sewer: "In the sewers",
    BugLand: "In the Mutant Bug Lair", WitchSwamp: "In the Witch's Swamp", WitchHut: "In the Witch's Hut",
    WitchWarpCave: "In the Witch's Swamp", WizardHouse: "At the Wizard's Tower", SeedShop: "At Pierre's",
    Saloon: "At the Stardrop Saloon", ScienceHouse: "At the carpenter's shop", AnimalShop: "At Marnie's Ranch",
    Blacksmith: "At the blacksmith", ArchaeologyHouse: "At the museum", CommunityCenter: "In the Community Center",
    JojaMart: "At JojaMart", AbandonedJojaMart: "In the old JojaMart", Hospital: "At the clinic", FishShop: "At Willy's shop",
    AdventureGuild: "At the Adventurer's Guild", MovieTheater: "At the movies", Club: "At the casino",
    Summit: "At the summit", Caldera: "In the Volcano", MasteryCave: "In the Mastery Cave",
    BeachNightMarket: "At the Night Market", Submarine: "At the Night Market", Temp: "At a festival",
  };
  function placeText(name) {
    const n = String(name || "");
    let m;
    if (n === "Farm") return day?.farm ? `On ${day.farm} Farm` : "On the farm";
    if (PLACES[n]) return PLACES[n];
    if ((m = /^UndergroundMine(\d+)$/.exec(n))) {
      const floor = Number(m[1]);
      return floor === 77377 ? "In the Quarry Mine" : floor > 120 ? `In the Skull Cavern · Floor ${floor - 120}` : `In the Mines · Floor ${floor}`;
    }
    if (/^VolcanoDungeon\d+$/.test(n)) return "In the Volcano";
    if (/^Island/.test(n)) return "On Ginger Island";
    if (/^Cellar/.test(n)) return "In the cellar";
    if (/^Cabin/.test(n)) return "At home";
    if (/^(Big |Deluxe )?Barn/.test(n)) return "In the barn";
    if (/^(Big |Deluxe )?Coop/.test(n)) return "In the coop";
    if (/^(Big )?Shed/.test(n)) return "In the shed";
    if (/^SlimeHutch/.test(n)) return "In the slime hutch";
    if (NEIGHBOURS.test(n)) return "Visiting a neighbor";
    return null;
  }
  async function checkDay() {
    let newest = null;
    for (const { farm, files } of await listFarms()) {
      const info = files.find((f) => f.path.endsWith(`/${farm}/SaveGameInfo`));
      if (!info) continue;
      const file = await info.handle.getFile();
      if (file.lastModified >= titleAt && (!newest || file.lastModified > newest.file.lastModified)) newest = { file };
    }
    if (!newest || (day && newest.file.lastModified <= day.at)) return;
    const xml = new DOMParser().parseFromString(await newest.file.text(), "application/xml");
    const value = (tag) => xml.getElementsByTagName(tag)[0]?.textContent?.trim() ?? "";
    const date = Number(value("dayOfMonthForSaveGame"));
    const season = SEASONS[Number(value("seasonForSaveGame"))];
    const year = Number(value("yearForSaveGame"));
    if (!(date > 0 && season && year > 0)) return; // (caught mid-write: next time)
    day = { at: newest.file.lastModified, farm: value("farmName").slice(0, 20) || null, date: `${season} ${date} · Year ${year}` };
  }
  async function checkWhere() {
    const game = frame?.contentWindow?.stardew?.exports?.StardewWeb;
    if (!game?.DebugState) return;
    const s = JSON.parse(await game.DebugState());
    if (!s?.started || !("location" in s)) return; // (game files before the location was there)
    svWhere = { mode: s.gameMode, location: s.location };
    if (s.gameMode === 0) { titleAt = Date.now(); day = null; }
    else if (s.gameMode === 3 && Date.now() - dayChecked > 30_000) { dayChecked = Date.now(); await checkDay(); }
  }
  setInterval(() => { if (frame && !document.hidden) checkWhere().catch(() => {}); }, 10_000);
  function activity() {
    const where = svWhere;
    if (!frame || !where) return null;
    if (where.mode === 0 || (where.location == null && ![6, 7, 8].includes(where.mode))) return "In the menus";
    if (where.mode === 7 || where.mode === 8) return ["Going to bed", day?.date].filter(Boolean).join(" · ");
    // (a farmhand has no save of the farm here: no day)
    return [placeText(where.location), playingWith() ? null : day?.date].filter(Boolean).join(" · ") || null;
  }

  core.game = {
    id: "stardew",
    presence: () => ({
      playing: !!frame, activity: activity(),
      worldCode: farmCode(), playingWith: playingWith(), worldName: null,
    }),
    join,
    inviteCode: farmCode,
    screenshot,
    hotkeyBlocked: () => !!frame?.contentWindow?.mcwebTyping?.(),
    onHide: () => focusGame(),
  };

  // ---- page wiring ----
  const fileInput = $("game-file-input");
  const pick = () => { if (!busy && !frame) { fileInput.value = ""; fileInput.click(); } };
  $("load-game-file").addEventListener("click", pick);
  fileInput.addEventListener("change", () => { if (fileInput.files?.[0]) install(fileInput.files[0]); });
  $("sv-play").addEventListener("click", play);
  $("delete-local-install").addEventListener("click", removeInstall);
  $("sv-save-export").addEventListener("click", () => exportSave().catch((e) => ui.toast(`Couldn't back up: ${e.message}`, true)));
  for (const [button, input] of [["sv-save-import", "sv-save-input"], ["sv-save-folder", "sv-folder-input"]]) {
    $(button).addEventListener("click", () => { $(input).value = ""; $(input).click(); });
    $(input).addEventListener("change", () => { if ($(input).files?.length) importSave([...$(input).files]); });
  }

  // The admin's announcement banner, above the steps.
  function paintBanner() {
    const el = $("site-banner");
    const text = core.boot?.site?.gameBanners?.["stardew"] || core.boot?.site?.banner || ""; // (this game's own banner replaces the main one here)
    el.hidden = !text;
    el.querySelector(".lx-banner-text").textContent = text;
  }
  function paintHotkey() {
    const key = core.pref?.("hotkey");
    if (key && core.keyLabel) $("sv-hotkey").textContent = core.keyLabel(key);
  }
  core.on("boot", () => { paintBanner(); paintHotkey(); paint(); });
  core.on("signedout", () => location.replace("/"));

  async function startUp() {
    // The game needs this page "cross-origin isolated", which only its service worker
    // can do (sw.js adds the headers). On the first visit the page loads before the
    // worker exists: register it, then load once more.
    if (!crossOriginIsolated && "serviceWorker" in navigator) {
      try {
        await serviceWorker();
        if (!sessionStorage.getItem(RELOADED)) {
          sessionStorage.setItem(RELOADED, "1");
          location.reload();
          return;
        }
      } catch {}
    } else {
      sessionStorage.removeItem(RELOADED);
    }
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
    if (!crossOriginIsolated) status("This browser can't run Stardew Valley here: it won't isolate this page (needed for the game's threads). Use Chrome or Edge, and not a private window.", "locked");
    joinFromHash();
    // The game's achievements count as site achievements (it shows its own pop-ups).
    globalThis.LauncherSocial.ach?.watch("stardew");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startUp);
  else startUp();
})();
