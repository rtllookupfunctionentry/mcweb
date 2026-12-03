// The Terraria page: loads the player's own game file (built on their PC with
// tools/terraria; install-worker.js unpacks it into this browser), runs the
// game in a frame served by sw.js, keeps characters and worlds per account,
// and plugs into the launcher's social layer like Minecraft's page does:
// friends see your world code while you host, and their Join button fills it
// in for them. The page is only served to signed-in accounts allowed to play.
(() => {
  const S = globalThis.LauncherSocial;
  const Zip = globalThis.TerrariaZip;
  if (!S?.core || !Zip) return;
  const { core, ui } = S;

  const OWN = "/games/terraria/";
  const PLAY = OWN + "play/";
  const META_CACHE = "terraria-meta";
  const META_URL = OWN + "__install.json";
  // An unpack that hasn't finished (closed tab, crash, out of space): loading
  // the same file again skips what's already in.
  const PARTIAL_URL = OWN + "__partial.json";
  const FILES_PREFIX = "terraria-framework-";
  const RELOADED = "terraria:isolation-reload";
  const $ = (id) => document.getElementById(id);
  const GB = (n) => `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;
  const sizeText = (n) => (n >= 1e9 ? GB(n) : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

  let meta = null;
  let unfinished = null; // {id, source, ...}: an unpack to finish
  let busy = false;
  let frame = null;
  let hosting = null; // the game frame's Host & Play state (net.js)
  const joinedName = new Map(); // world code -> the friend it was joined from (join())
  let pendingJoin = null; // {name, code} from a friend's Join button
  let saveInfo = null; // {players, worlds, bytes}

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
      throw friendly("This browser can't run Terraria here. Use Chrome or Edge, and not a private window.");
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
    for (const w of [reg?.active, reg?.waiting, reg?.installing]) w?.postMessage("terraria:changed");
  }

  // ---- this browser's private file system (the game's Content and saves) ----
  const opfs = () => navigator.storage.getDirectory();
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
      if (keys.length !== m.framework || await fileSize("Content/Wave Bank.xwb") !== m.wave) { unfinished ||= m; return null; }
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
      document.documentElement.classList.toggle("tr-locked", !meta);
      document.documentElement.classList.toggle("tr-ready", !!meta);
      document.documentElement.classList.toggle("tr-leftovers", !meta && !!unfinished);
    }
    $("tr-play").disabled = !ready || !core.boot;
    $("load-game-file").disabled = busy || !!frame;
    $("delete-local-install").disabled = busy || !!frame;
    if (meta) {
      $("tr-install-info").textContent = `Installed: Terraria ${meta.version || "(unknown version)"}, ${sizeText(meta.bytes)} in this browser${meta.source ? `, from ${meta.source}` : ""}.`;
      if (!busy) status(`Terraria${meta.version ? ` ${meta.version}` : ""} is ready to play.`, "accepted");
    } else if (!checked) {
      // (still checking)
    } else if (!busy && unfinished) {
      status(`Loading ${unfinished.source || "the game file"} didn't finish. Press LOAD GAME FILE and pick the same file again: it skips what's already in.`, "locked");
    } else if (!busy) {
      status("Game: not loaded yet.");
    }
    paintSave();
    const builds = globalThis.McWebBuilds?.paint("terraria");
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
    await (await opfs()).removeEntry("Content", { recursive: true }).catch(() => {});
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
      const wave = header.entries.find((e) => e.area === "content" && e.path === "Wave Bank.xwb");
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
      // Without "persistent" storage, a browser short on space clears a site's
      // data all at once, Minecraft worlds included. Ask, and warn if it says no.
      await navigator.storage?.persisted?.().catch(() => false)
        || await navigator.storage?.persist?.().catch(() => false);

      const cache = FILES_PREFIX + header.id;
      if (!resume) {
        // Another version: out with the old one first (characters and worlds stay).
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
      if (keys.length !== framework || await fileSize("Content/Wave Bank.xwb") !== wave.bytes) {
        throw friendly(`Your browser cleared this site's storage while unpacking, which happens when the device is low on space. Free up a few GB, then load the game file again. ${REMOVE_HINT}`, { quota: true });
      }
      await saveMeta(META_URL, fresh);
      await (await caches.open(META_CACHE)).delete(PARTIAL_URL);
      for (const name of await caches.keys()) if (name.startsWith(FILES_PREFIX) && name !== cache) await caches.delete(name);
      unfinished = null;
      meta = fresh;
      await tellServiceWorker();
      progress(null, "");
      ui.toast(`Terraria${fresh.version ? ` ${fresh.version}` : ""} is ready. Press PLAY.`);
    } catch (error) {
      progress(null, "");
      if (!error?.friendly) console.error("[terraria] install failed", error);
      meta = await readMeta();
      busy = false;
      paint();
      status(error?.friendly ? error.message : `Couldn't load the game: ${error?.message || error}`, "locked");
      if (error?.quota && (meta || unfinished)) $("tr-more").open = true;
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
    if (!confirm("Remove Terraria from this browser? Your characters and worlds stay, and you can load the game file again later.")) return;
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

  // ---- characters and worlds: OPFS saves/<account>/ (the game's save folder) ----
  const accountDir = () => (core.boot?.me?.id != null ? `saves/${String(core.boot.me.id).replace(/[^\w-]/g, "")}` : null);
  const SAVE_FILE = /^(Players\/[^/]+\.plr|Worlds\/[^/]+\.wld|Players\/[^/]+\/[^/]+\.(map|tmap))$/i;

  async function listSaves() {
    const out = [];
    const where = accountDir();
    if (!where) return out;
    let root;
    try { root = await child(await opfs(), where); } catch { return out; }
    const walk = async (dir, prefix) => {
      for await (const [name, handle] of dir.entries()) {
        const path = prefix + name;
        if (handle.kind === "directory") await walk(handle, path + "/");
        else if (SAVE_FILE.test(path)) out.push({ path, handle });
      }
    };
    await walk(root, "");
    return out;
  }

  async function paintSave() {
    const el = $("tr-save-status");
    if (!el || !accountDir()) return;
    $("tr-save-export").disabled = !!frame;
    $("tr-save-import").disabled = !!frame;
    const files = await listSaves().catch(() => []);
    const players = files.filter((f) => /\.plr$/i.test(f.path)).length;
    const worlds = files.filter((f) => /\.wld$/i.test(f.path)).length;
    saveInfo = { players, worlds };
    const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
    el.textContent = players || worlds
      ? `${plural(players, "character")} and ${plural(worlds, "world")} on this device. They belong to ${core.boot.me.name}; other accounts here have their own.`
      : "No characters or worlds yet. Make them in the game, or add them from a PC below.";
    if (frame) el.textContent += " (Back up and restore work when the game isn't running.)";
    $("tr-save-export").disabled = !!frame || !(players || worlds);
  }

  async function exportSave() {
    if (frame) return;
    const files = await listSaves();
    if (!files.length) return;
    const entries = [];
    for (const f of files) {
      const file = await f.handle.getFile();
      entries.push({ path: f.path, bytes: new Uint8Array(await file.arrayBuffer()), date: new Date(file.lastModified) });
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(Zip.write(entries));
    a.download = `terraria-saves-${core.boot.me.name}-${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  // .plr and .wld files go into Players/ and Worlds/; a .zip (a backup, or a
  // zipped PC save folder) brings what it holds under Players/ and Worlds/.
  async function importSave(picked) {
    const where = accountDir();
    if (!where || frame) return;
    const incoming = [];
    try {
      for (const file of picked) {
        if (/\.plr$/i.test(file.name)) incoming.push({ path: `Players/${file.name}`, bytes: new Uint8Array(await file.arrayBuffer()) });
        else if (/\.wld$/i.test(file.name)) incoming.push({ path: `Worlds/${file.name}`, bytes: new Uint8Array(await file.arrayBuffer()) });
        else if (/\.zip$/i.test(file.name)) {
          for (const entry of await Zip.read(file)) {
            const at = entry.path.search(/(^|\/)(Players|Worlds)\//i);
            if (at < 0) continue;
            const path = entry.path.slice(at).replace(/^\//, "").replace(/^players\//i, "Players/").replace(/^worlds\//i, "Worlds/");
            if (SAVE_FILE.test(path)) incoming.push({ path, bytes: entry.bytes });
          }
        }
      }
    } catch (error) {
      ui.toast(`Couldn't read that file: ${error.message}`, true);
      return;
    }
    if (!incoming.length) {
      ui.toast("No Terraria characters (.plr) or worlds (.wld) in what you picked.", true);
      return;
    }
    const have = new Set((await listSaves()).map((f) => f.path.toLowerCase()));
    const replacing = incoming.filter((f) => have.has(f.path.toLowerCase()));
    const names = (list) => list.map((f) => f.path.replace(/^(Players|Worlds)\//, "")).slice(0, 8).join(", ") + (list.length > 8 ? "…" : "");
    if (replacing.length && !confirm(`Replace ${replacing.length === 1 ? "this one" : `these ${replacing.length}`} on this device with the copies you picked?\n\n${names(replacing)}`)) return;
    try {
      const root = await child(await opfs(), where, true);
      for (const f of incoming) {
        const cut = f.path.lastIndexOf("/");
        const dir = await child(root, f.path.slice(0, cut), true);
        const writable = await (await dir.getFileHandle(f.path.slice(cut + 1), { create: true })).createWritable();
        await writable.write(f.bytes);
        await writable.close();
      }
      const players = incoming.filter((f) => /\.plr$/i.test(f.path)).length;
      const worlds = incoming.filter((f) => /\.wld$/i.test(f.path)).length;
      ui.toast(`Added ${[players && `${players} character${players === 1 ? "" : "s"}`, worlds && `${worlds} world${worlds === 1 ? "" : "s"}`].filter(Boolean).join(" and ") || "map files"}.`);
    } catch (error) {
      ui.toast(error?.name === "QuotaExceededError" ? "This browser is out of storage space." : `Couldn't add them: ${error?.message || error}`, true);
    }
    paintSave();
  }

  // ---- playing ----
  const fullscreenReturn = $("fullscreen-return");
  const windowQuit = $("tr-window-quit");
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
  // events are handed to this page, where ui.js listens. play/main.js hooks
  // the frame as its first script, so this runs before the game's own
  // listeners and while the game boots; the frame's load event is a fallback.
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

  function applyJoin() {
    const game = frame?.contentWindow?.terraria?.exports;
    if (!pendingJoin || !game?.Program?.SetJoinCode) return;
    const { name, code } = pendingJoin;
    pendingJoin = null;
    game.Program.SetJoinCode(code).catch(() => {});
    ui.toast(`${name}'s world code (${code}) is filled in: Multiplayer → Join via IP → pick a character → Accept.`);
  }
  function join(name, code) {
    if (!code) { ui.toast(`${name} isn't hosting a world right now.`, true); return; }
    pendingJoin = { name, code };
    joinedName.set(code, name);
    if (frame) applyJoin();
    else ui.toast(`Press PLAY: ${name}'s world code (${code}) will be ready in Multiplayer → Join via IP.`);
  }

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
    globalThis.TerrariaHost = {
      saves: `/libsdl/${accountDir()}`,
      playerName: core.boot.me.name,
      quit: () => stop(true),
      hookKeys,
      // How start-up is going (play/main.js), for the site: start-ups that hang on a player's device.
      report: (info) => core.api("boot_report", { game: "terraria", report: { ...info, build: meta?.build ?? null, file: meta?.id ?? null } }, { quiet: true, keepalive: true }).catch(() => {}),
      started: () => applyJoin(),
      failed: (message) => { globalThis.LauncherShell?.failed(message); stop(true); status(`Terraria stopped: ${message}`, "locked"); },
      hosting: (state) => {
        const seen = (h) => [h?.hosting === "ready" ? h.code : null, h?.joined || null, h?.world || null].join("|");
        const was = seen(hosting);
        hosting = state;
        if (seen(state) !== was) core.sync();
      },
    };
    document.body.dataset.gameActive = "true";
    document.body.style.overflow = "hidden";
    $("dev-shell").hidden = true;
    $("tr-stage").hidden = false;
    frame = document.createElement("iframe");
    frame.title = "Terraria";
    frame.allow = "fullscreen; autoplay; gamepad; clipboard-read; clipboard-write; cross-origin-isolated";
    frame.src = PLAY;
    frame.addEventListener("load", hookFrame);
    $("tr-stage").append(frame);
    addEventListener("beforeunload", leaveGuard);
    await fullscreen;
    windowQuit.hidden = inFullscreen();
    focusGame();
    paint();
    core.sync();
  }

  function stop(confirmed = false) {
    if (!frame) return;
    if (!confirmed && !confirm("Quit Terraria? Anything since your last save is lost. In a world, use Esc → Save & Exit first.")) {
      focusGame();
      return;
    }
    frame.remove();
    frame = null;
    hosting = null;
    delete globalThis.TerrariaHost;
    removeEventListener("beforeunload", leaveGuard);
    navigator.keyboard?.unlock?.();
    if (inFullscreen()) document.exitFullscreen().catch(() => {});
    fullscreenReturn.hidden = true;
    windowQuit.hidden = true;
    $("tr-stage").hidden = true;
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
    try { ctx.drawImage(canvas, 0, 0, test.width, test.height); } catch { return "Screenshots don't work in Terraria here. Take one with your device's screenshot key instead, then send it with ＋."; }
    const px = ctx.getImageData(0, 0, test.width, test.height).data;
    let lit = false;
    for (let i = 0; i < px.length && !lit; i += 4) lit = px[i] + px[i + 1] + px[i + 2] > 24;
    if (!lit) return "The screenshot came out blank. Take one with your device's screenshot key instead, then send it with ＋.";
    return { source: canvas, width: canvas.width, height: canvas.height };
  }

  const worldCode = () => (frame && hosting?.hosting === "ready" ? hosting.code : null);
  // Whose world we're in: the friend whose world code we joined.
  const playingWith = () => {
    const code = frame && hosting?.joined;
    if (!code) return null;
    return (core.data?.friends || []).find((f) => f.worldCode === code)?.name || joinedName.get(code) || null;
  };
  core.game = {
    id: "terraria",
    presence: () => ({
      playing: !!frame,
      activity: frame && hosting?.world && !playingWith() ? `In ${hosting.world}` : null,
      worldCode: worldCode(), playingWith: playingWith(), worldName: frame && hosting?.world ? hosting.world : null,
    }),
    join,
    inviteCode: worldCode,
    screenshot,
    hotkeyBlocked: () => !!frame?.contentWindow?.mcwebTyping?.(),
    onHide: () => focusGame(),
  };

  // "#join=<name>&code=<code>" from the launcher's Join button.
  function joinFromHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const name = p.get("join");
    if (!name) return;
    history.replaceState(null, "", location.pathname + location.search);
    join(name, p.get("code") || (core.data?.friends || []).find((f) => f.name === name)?.worldCode);
  }

  // ---- page wiring ----
  const fileInput = $("game-file-input");
  const pick = () => { if (!busy && !frame) { fileInput.value = ""; fileInput.click(); } };
  $("load-game-file").addEventListener("click", pick);
  fileInput.addEventListener("change", () => { if (fileInput.files?.[0]) install(fileInput.files[0]); });
  $("tr-play").addEventListener("click", play);
  $("delete-local-install").addEventListener("click", removeInstall);
  $("tr-save-export").addEventListener("click", () => exportSave().catch((e) => ui.toast(`Couldn't back up: ${e.message}`, true)));
  const saveInput = $("tr-save-input");
  $("tr-save-import").addEventListener("click", () => { saveInput.value = ""; saveInput.click(); });
  saveInput.addEventListener("change", () => { if (saveInput.files?.length) importSave([...saveInput.files]); });

  // The admin's announcement banner, above the steps.
  function paintBanner() {
    const el = $("site-banner");
    const text = core.boot?.site?.gameBanners?.["terraria"] || core.boot?.site?.banner || ""; // (this game's own banner replaces the main one here)
    el.hidden = !text;
    el.querySelector(".lx-banner-text").textContent = text;
  }
  function paintHotkey() {
    const key = core.pref?.("hotkey");
    if (key && core.keyLabel) $("tr-hotkey").textContent = core.keyLabel(key);
  }
  core.on("boot", () => { paintBanner(); paintHotkey(); paint(); });
  core.on("signedout", () => location.replace("/"));

  async function startUp() {
    // The game needs this page "cross-origin isolated", which only its service
    // worker can do (sw.js adds the headers). On the first visit the page
    // loads before the worker exists: register it, then load once more.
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
    if (!crossOriginIsolated) status("This browser can't run Terraria here: it won't isolate this page (needed for the game's threads). Use Chrome or Edge, and not a private window.", "locked");
    joinFromHash();
    // The game's achievements count as site achievements (it shows its own pop-ups).
    globalThis.LauncherSocial.ach?.watch("terraria");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startUp);
  else startUp();
})();
