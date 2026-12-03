// The Horizon page: loads the player's own game file (made from their own
// Minecraft 26.3 install with the Horizon tools; install-worker.js unpacks it
// into this browser) and runs the game in a frame (play/, the Horizon runtime).
// The game's engine (horizon_web.js and its wasm) comes from Cache Storage via
// sw.js; its resources are read from this browser's private file system (OPFS)
// under horizon/. The game runs on several threads, so this page and its frame
// must be "cross-origin isolated", which sw.js does (like Terraria's page).
// The page is only served to signed-in accounts allowed to play.
(() => {
  const S = globalThis.LauncherSocial;
  if (!S?.core) return;
  const { core, ui } = S;

  const GAME = "horizon";
  const OWN = "/games/horizon/";
  const PLAY = OWN + "play/";
  const META_CACHE = "horizon-meta";
  const META_URL = OWN + "__install.json";
  // An unpack that hasn't finished (closed tab, crash, out of space): loading
  // the same file again skips what's already in.
  const PARTIAL_URL = OWN + "__partial.json";
  const FILES_PREFIX = "horizon-build-";
  const RELOADED = "horizon:isolation-reload";
  const $ = (id) => document.getElementById(id);
  const GB = (n) => `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;
  const sizeText = (n) => (n >= 1e9 ? GB(n) : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

  let meta = null;
  let unfinished = null; // {id, source, ...}: an unpack to finish
  let busy = false;
  let frame = null;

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
  const ISOLATION_TEXT = "This browser can't run Minecraft: Horizon here: it won't isolate this page (needed for the game's threads). Use Chrome or Edge, and not a private window.";

  // ---- service worker: serves the game frame's engine, and isolates this page ----
  async function serviceWorker() {
    if (!("serviceWorker" in navigator)) {
      throw friendly("This browser can't run Minecraft: Horizon here. Use Chrome or Edge, and not a private window.");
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
    for (const w of [reg?.active, reg?.waiting, reg?.installing]) w?.postMessage("horizon:changed");
  }

  // ---- this browser's private file system (the game's resources, worlds and settings) ----
  const opfs = () => navigator.storage.getDirectory();
  async function readOpfsText(path) {
    try {
      const parts = path.split("/").filter(Boolean);
      const name = parts.pop();
      let dir = await opfs();
      for (const part of parts) dir = await dir.getDirectoryHandle(part);
      return await (await (await dir.getFileHandle(name)).getFile()).text();
    } catch {
      return null;
    }
  }
  // The install's own mark (install-worker.js writes it last): the browser may have cleared OPFS since.
  const installedMark = async () => {
    try { return JSON.parse(await readOpfsText("horizon/resources/.installed")); } catch { return null; }
  };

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
      if (keys.length !== m.files || !(await installedMark())) { unfinished ||= m; return null; }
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
      document.documentElement.classList.toggle("horizon-locked", !meta);
      document.documentElement.classList.toggle("horizon-ready", !!meta);
      document.documentElement.classList.toggle("horizon-leftovers", !meta && !!unfinished);
    }
    $("horizon-play").disabled = !ready || !core.boot;
    $("load-game-file").disabled = busy || !!frame;
    $("delete-local-install").disabled = busy || !!frame;
    if (meta) {
      $("horizon-install-info").textContent = `Installed: ${meta.name || "Minecraft: Horizon"}${meta.version ? ` (Minecraft ${meta.version} resources)` : ""}, ${sizeText(meta.bytes)} in this browser${meta.source ? `, from ${meta.source}` : ""}.`;
      if (!busy) status("Minecraft: Horizon is ready to play.", "accepted");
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
  // quiet: how long the worker may say nothing before this gives up (a worker the
  // browser never starts, usually when it's low on memory, says nothing at all).
  function ask(worker, message, onProgress, quiet = 0) {
    return new Promise((resolve, reject) => {
      let timer = 0;
      const arm = () => {
        if (!quiet) return;
        clearTimeout(timer);
        timer = setTimeout(() => reject(Object.assign(new Error("the unpacker stopped answering"), { stalled: true })), quiet);
      };
      const end = (fn, value) => { clearTimeout(timer); fn(value); };
      worker.onmessage = ({ data }) => {
        arm();
        if (data.type === "ready") worker.started = true;
        else if (data.type === "progress") onProgress?.(data);
        else if (data.type === "error") end(reject, data.quota
          ? friendly(`This browser ran out of storage space (its quota) while unpacking. Free up disk space, then load the same file again: it skips what's already in. ${REMOVE_HINT}`, { quota: true })
          : friendly(`Couldn't load the game: ${data.message}`));
        else end(resolve, data);
      };
      worker.onerror = (e) => end(reject, new Error(e.message || "the unpacker stopped"));
      arm();
      worker.postMessage(message);
    });
  }

  // The header didn't come: the file can't be read, or the unpacker never started. Which one, in words.
  async function whyStuck(file, worker) {
    const read = await Promise.race([
      file.slice(0, 1 << 16).arrayBuffer().then(() => "ok", (e) => e?.name || "failed"),
      new Promise((resolve) => setTimeout(() => resolve("slow"), 10000)),
    ]);
    if (read !== "ok") {
      return friendly(`This browser can't read ${file.name} right now${read === "NotReadableError" ? " (it changed while being read)" : ""}. 1. Wait until it has fully downloaded. 2. Copy it to Downloads on this device (not a Google Drive folder). 3. Restart the browser (on a Chromebook, restart the Chromebook), then load the copy.`);
    }
    return friendly(`The browser didn't start the game's unpacker${worker.started ? " in time" : ""}, which happens when it's low on memory. 1. Close other tabs and windows (or restart the browser: on a Chromebook, restart the Chromebook). 2. Open only this page. 3. Load the game file again.`);
  }

  // The game's engine (Cache Storage) and resources (OPFS horizon/resources).
  // horizon/game (worlds, settings, servers list) stays.
  async function removeFiles(keep = null) {
    for (const name of await caches.keys()) if (name.startsWith(FILES_PREFIX) && name !== keep) await caches.delete(name);
  }
  async function removeResources() {
    let horizon;
    try { horizon = await (await opfs()).getDirectoryHandle("horizon"); } catch { return; }
    // (resources.idx first: without it the game reads nothing from the pack)
    for (const name of ["resources.idx", "links.json", "resources.pack", "resources"]) {
      try { await horizon.removeEntry(name, { recursive: true }); } catch {}
    }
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
      const { header } = await ask(worker, { type: "header", file }, null, 20000).catch(async (error) => {
        throw error?.stalled ? await whyStuck(file, worker) : error;
      });
      // The file is compressed as a whole and says nothing of its unpacked size: the
      // resources are mostly pictures and models that hardly compress, so a bit more.
      const total = Math.round(file.size * 1.25);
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

      const cache = FILES_PREFIX + header.id.replace(/[^\w.-]/g, "_");
      if (!resume) {
        // Another version: out with the old one first (worlds and settings stay).
        await (await caches.open(META_CACHE)).delete(META_URL);
        meta = null;
        await removeFiles();
        await tellServiceWorker();
      }
      unfinished = { id: header.id, cache, source: file.name, size: file.size, name: header.name, version: header.resources };
      await saveMeta(PARTIAL_URL, unfinished);
      const started = performance.now();
      const unpacked = await ask(worker, { type: "install", file, cache, resume }, ({ done, total: of }) => {
        const fraction = of ? done / of : 0;
        const seconds = (performance.now() - started) / 1000;
        const left = fraction > 0.03 ? Math.max(1, Math.round((seconds / fraction) * (1 - fraction))) : null;
        progress(fraction, `Unpacking: ${Math.floor(fraction * 100)}%${left ? `, about ${left < 90 ? `${left} s` : `${Math.round(left / 60)} min`} left` : ""}. Keep this tab open.`);
      }, 180000).catch((error) => {
        throw error?.stalled ? friendly("Unpacking stopped moving for 3 minutes. Reload this page and load the same file again: it skips what's already in. If it stops again, close other tabs (or restart the browser) first.") : error;
      });
      progress(1, "Checking the unpacked files…");
      // build: the game file's build number, for Update Needed (launcher/builds.js).
      const number = header.build;
      const fresh = {
        id: header.id, name: header.name, version: header.resources, build: Number.isSafeInteger(number) && number > 0 ? number : undefined,
        cache, files: unpacked.files, resources: unpacked.resources, bytes: unpacked.bytes, source: file.name, size: file.size, installed: Date.now(),
      };
      if ((await (await caches.open(cache)).keys()).length !== fresh.files || !(await installedMark())) {
        throw friendly(`Your browser cleared this site's storage while unpacking, which happens when the device is low on space. Free up some space, then load the game file again. ${REMOVE_HINT}`, { quota: true });
      }
      await saveMeta(META_URL, fresh);
      await (await caches.open(META_CACHE)).delete(PARTIAL_URL);
      await removeFiles(cache);
      unfinished = null;
      meta = fresh;
      await tellServiceWorker();
      progress(null, "");
      ui.toast("Minecraft: Horizon is ready. Press PLAY.");
    } catch (error) {
      progress(null, "");
      if (!error?.friendly) console.error("[horizon] install failed", error);
      meta = await readMeta();
      busy = false;
      paint();
      status(error?.friendly ? error.message : `Couldn't load the game: ${error?.message || error}`, "locked");
      if (error?.quota && (meta || unfinished)) $("horizon-more").open = true;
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
    if (!confirm("Remove Minecraft: Horizon from this browser? Your worlds and settings stay, and you can load the game file again later.")) return;
    busy = true;
    paint();
    try {
      const metaCache = await caches.open(META_CACHE);
      await metaCache.delete(META_URL);
      await metaCache.delete(PARTIAL_URL);
      await removeFiles();
      await removeResources();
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
  const windowQuit = $("horizon-window-quit");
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
  // events are handed to this page, where ui.js listens. play/page.js hooks the
  // frame as its first step; the frame's load event is a fallback.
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
  const focusGame = () => {
    frame?.focus();
    frame?.contentDocument?.getElementById("game")?.focus();
  };
  const leaveGuard = (e) => { e.preventDefault(); e.returnValue = ""; };

  // Touchpad mode (play/page.js reads it on every key): remembered per browser, shared
  // with the Java build's box.
  const touchpadBox = $("touchpad-mode");
  if (touchpadBox) {
    let saved = null;
    try { saved = localStorage.getItem("mcweb.touchpadMode"); } catch {}
    // A Chromebook with no choice made yet starts with it on. (Same test as launcher/touchpad.js:
    // the user agent, or the client hints when a school extension changed the user agent text.)
    const chromebook = /\bCrOS\b/.test(navigator.userAgent || "") || /chrome ?os/i.test(navigator.userAgentData?.platform || "");
    const auto = saved === null && chromebook;
    touchpadBox.checked = saved === "1" || auto;
    if (auto) try { localStorage.setItem("mcweb.touchpadMode", "1"); } catch {}
    const hint = $("touchpad-hint");
    if (hint && auto) { hint.textContent = "Turned on because this is a Chromebook. Turn it off if you play with a mouse."; hint.hidden = false; }
    touchpadBox.addEventListener("change", () => {
      if (hint) hint.hidden = true;
      try { localStorage.setItem("mcweb.touchpadMode", touchpadBox.checked ? "1" : "0"); } catch {}
    });
  }

  // The game is past its loading screen (presence says Playing only then).
  let running = false;
  let quitTimer = 0;

  // ---- friends' worlds ----
  // A world opened in the game (Esc > Open to LAN) is open to friends: the game frame
  // (play/friends.js) holds a room on the site under a world code, which goes out with
  // this player's presence, so friends see Join. Joining starts the game with the
  // friend's world as its server (`?server=<code>.friends.horizon`).
  const CODE_RE = /^[A-Z0-9]{6}$/;
  const JOIN_KEPT_MS = 180_000;
  let friendsState = null; // the frame's last report: { hosting, code, error, guests, joined, inWorld, joinError }
  let pendingJoin = null; // { name, code, at }: the next PLAY joins this friend's world
  let joinedHost = null; // whose world this game was started to join
  const worldCode = () => (frame && running && friendsState?.code && core.myStatus() !== "invisible" ? friendsState.code : null);
  function onFriends(st) {
    const before = friendsState;
    friendsState = st;
    if (st.code && st.code !== before?.code) ui.toast("Your world is open to friends: they can press Join next to your name.");
    if (st.hosting === "failed" && before?.hosting !== "failed" && st.error) ui.toast(st.error, true);
    if (st.joinError && st.joinError !== before?.joinError) ui.toast(`Couldn't join ${joinedHost ? `${joinedHost}'s world` : "that world"}: ${st.joinError}`, true);
    core.sync();
  }
  function join(name, code, fromLink) {
    if (frame) { ui.toast("You're already in Minecraft: Horizon. Quit the game first, then press Join.", true); return; }
    if (!CODE_RE.test(String(code || ""))) { ui.toast("That world isn't open right now.", true); return; }
    pendingJoin = { name: String(name || ""), code, at: Date.now() };
    if (!meta || busy || !core.boot) { ui.toast(`Load your game file, then press PLAY HORIZON to join ${name}'s world.`, true); return; }
    // From a link there was no click on this page yet: a PLAY button keeps fullscreen working.
    if (fromLink) ui.toast(`Ready to join ${name}'s world.`, false, { label: "PLAY", run: () => play() });
    else play();
  }
  // "#join=<name>&code=<code>" from the launcher's Join button.
  function joinFromHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const name = p.get("join");
    if (!name) return;
    history.replaceState(null, "", location.pathname + location.search);
    const code = p.get("code") || (core.data?.friends || []).find((f) => f.name === name)?.worldCode;
    if (!code) { ui.toast(`${name} isn't hosting a world right now.`, true); return; }
    join(name, code, true);
  }

  // ---- what the player is doing (presence's activity line, as the Java build's) ----
  // The game keeps what it's doing to itself here (its activity hook, which the desktop
  // build's Discord status uses, has nothing behind it in the browser), so this goes by
  // what the page can see:
  // - In a world: the game hid the cursor (it only does in a world, never on its title
  //   screens) in the last 3 minutes; the inventory, chat and pause screens show it.
  // - Which world: a single player world opened (session.lock) or saved (level.dat: when
  //   the game pauses and every 5 minutes) in this game and the last 6.5 minutes, by its
  //   name and the player's dimension from level.dat. In a world that isn't one of those
  //   nor a friend's, the player is on the Horizon Server (the only server reachable here).
  const IN_WORLD_MS = 180_000;
  const SAVED_MS = 390_000;
  let playStart = 0;
  let cursorHiddenAt = 0;
  let localWorld = null; // { folder, at, name, dimension }
  const levels = new Map(); // folder -> { at, name, dimension } from its level.dat
  const DIMENSIONS = { "minecraft:the_nether": "the Nether", "minecraft:the_end": "the End" };
  /** A string tag's value in NBT, by the tag's name (the first one there). */
  function nbtString(bytes, name) {
    const key = [8, 0, name.length, ...new TextEncoder().encode(name)];
    search: for (let i = 0; i + key.length + 2 <= bytes.length; i++) {
      for (let k = 0; k < key.length; k++) if (bytes[i + k] !== key[k]) continue search;
      const at = i + key.length;
      return new TextDecoder().decode(bytes.subarray(at + 2, at + 2 + ((bytes[at] << 8) | bytes[at + 1])));
    }
    return null;
  }
  async function readLevel(folder, file) {
    const known = levels.get(folder);
    if (known?.at === file.lastModified) return known;
    const bytes = new Uint8Array(await new Response(file.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
    const level = { at: file.lastModified, name: (nbtString(bytes, "LevelName") || folder).slice(0, 32), dimension: DIMENSIONS[nbtString(bytes, "Dimension")] || null };
    levels.set(folder, level);
    return level;
  }
  async function checkWorld() {
    let saves;
    try { saves = await (await (await (await opfs()).getDirectoryHandle("horizon")).getDirectoryHandle("game")).getDirectoryHandle("saves"); } catch { localWorld = null; return; }
    const since = Math.max(playStart, Date.now() - SAVED_MS);
    let newest = null;
    for await (const [folder, dir] of saves.entries()) {
      if (dir.kind !== "directory") continue;
      for (const name of ["session.lock", "level.dat"]) {
        let at = 0;
        try { at = (await (await dir.getFileHandle(name)).getFile()).lastModified; } catch { continue; }
        if (at >= since && (!newest || at > newest.at)) newest = { folder, dir, at };
      }
    }
    if (!newest) { localWorld = null; return; }
    let level = levels.get(newest.folder) || null;
    try { level = await readLevel(newest.folder, await (await newest.dir.getFileHandle("level.dat")).getFile()); } catch {}
    localWorld = { folder: newest.folder, at: newest.at, name: (level?.name || newest.folder).slice(0, 32), dimension: level?.dimension || null };
  }
  function cursorHidden() {
    try {
      const doc = frame?.contentDocument;
      return !!doc && (!!doc.pointerLockElement || doc.getElementById("game")?.style.cursor === "none");
    } catch { return false; }
  }
  const inWorld = () => cursorHiddenAt > 0 && Date.now() - cursorHiddenAt < IN_WORLD_MS;
  let checking = false;
  let worldChecked = false; // (checkWorld has run since the player went into a world)
  // The saves are looked at every 15 s in a world (the first time at once): presence sends a
  // new activity 20 s apart at most, and each look opens two files per world on the thread
  // the game's frame shares.
  const WORLD_CHECK_MS = 15_000;
  let worldCheckedAt = 0;
  setInterval(async () => {
    if (!frame || !running || checking) return;
    if (cursorHidden()) cursorHiddenAt = Date.now();
    if (!inWorld()) worldChecked = false;
    if (!inWorld() || document.hidden) return;
    if (worldChecked && Date.now() - worldCheckedAt < WORLD_CHECK_MS) return;
    checking = true;
    try { await checkWorld(); worldChecked = true; worldCheckedAt = Date.now(); } catch {} finally { checking = false; }
  }, 5000);
  function activity() {
    if (!frame || !running) return null;
    if (joinedHost && friendsState?.inWorld) return null; // ("in <host>'s world")
    if (!inWorld()) return "In the menus";
    if (!worldChecked) return null;
    if (!localWorld) return "On the Horizon Server";
    const guests = friendsState?.guests?.length || 0;
    return [`In ${localWorld.name}`, localWorld.dimension, guests ? `with ${guests} ${guests === 1 ? "friend" : "friends"}` : null].filter(Boolean).join(" · ");
  }

  // ---- crashes ----
  // play/page.js beats every 2 s while the game runs (memory, device, graphics). A frame that
  // goes quiet while this page is visible was killed by the browser (on a Chromebook, nearly
  // always out of memory: the game's memory only grows), so it's taken down, the player told
  // what to do, and the site told (boot_report, read with wrangler). Each beat is also kept in
  // localStorage, so a tab that died as a whole is reported on the next visit; a normal stop
  // or closing the tab clears it. A lock held while a game runs tells another tab's live game
  // from a dead one.
  const SESSION_KEY = "mcweb.horizon.session";
  const UP_KEY = "mcweb.horizon.upAt";
  const LOCK = "mcweb-horizon-session";
  const SILENT_MS = 8000;
  const UP_EVERY_MS = 30 * 60_000;
  let health = null; // this game's: { id, started, beat, beatAt, watchFrom, peakMB, settings, upSent, done, release }
  const keep = (key, value) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch {} };
  const kept = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  // The game's key settings, read only while no game runs (the game holds its files open).
  const SETTINGS = {
    "options.txt": ["renderDistance", "simulationDistance", "graphicsPreset", "maxFps", "guiScale", "particles", "mipmapLevels"],
    "horizon-graphics.txt": ["textureBudgetMiB", "resolutionScale", "workers", "lodDistance", "animatedTextures", "upscaling", "batteryMode"],
  };
  async function readSettings() {
    const out = {};
    for (const [file, keys] of Object.entries(SETTINGS)) {
      for (const line of ((await readOpfsText(`horizon/game/${file}`)) || "").split("\n")) {
        const at = line.indexOf(":");
        if (at > 0 && keys.includes(line.slice(0, at))) out[line.slice(0, at)] = line.slice(at + 1).trim().replace(/^"|"$/g, "").slice(0, 24);
      }
    }
    return out;
  }
  const stepOf = (b) => (!b?.wasmMB ? "loading" : b.locked ? "world" : b.inWorld ? "world-menu" : "title");
  const snapshot = (h, extra = {}) => ({
    id: h.id, at: Date.now(), started: h.started, build: meta?.build ?? null, file: meta?.id ?? null,
    fs: inFullscreen(), hidden: document.hidden, peakMB: h.peakMB, settings: h.settings, beat: h.beat, ...extra,
  });
  function bootReport(kind, step, info) {
    core.api("boot_report", { game: GAME, report: { kind, step, ...info } }, { quiet: true, keepalive: true }).catch(() => {});
  }
  function onBeat(h, b) {
    if (health !== h || h.done || !b) return;
    h.beat = b;
    h.beatAt = Date.now();
    h.peakMB = Math.max(h.peakMB, b.wasmMB || 0);
    keep(SESSION_KEY, JSON.stringify(snapshot(h)));
    // In a world: one "up" report (at most one per half hour), as the .NET games send.
    if (b.inWorld && !h.upSent) {
      h.upSent = true;
      if (Date.now() - (Number(kept(UP_KEY)) || 0) > UP_EVERY_MS) {
        keep(UP_KEY, String(Date.now()));
        bootReport("up", "world", snapshot(h, { secondsToWorld: Math.round((Date.now() - h.started) / 1000) }));
      }
    }
  }
  function endHealth() {
    const h = health;
    health = null;
    if (!h) return;
    h.done = true;
    h.release?.();
    keep(SESSION_KEY, null);
  }
  // Closing the tab mid-game isn't a crash (a tab the browser killed never gets pagehide).
  addEventListener("pagehide", () => { if (health) keep(SESSION_KEY, JSON.stringify(snapshot(health, { closed: true }))); });
  let tickAt = Date.now();
  setInterval(() => {
    const now = Date.now();
    const late = now - tickAt > 3000;
    tickAt = now;
    const h = health;
    if (!h || h.done || !frame || !h.beatAt) return;
    // Hidden (the frame's timers are slowed), a late tick (the device slept, or the page was
    // busy: the frame shares this page's thread), or quitting: wait for a fresh beat.
    if (late || document.hidden || quitTimer) { h.watchFrom = now; return; }
    if (now - Math.max(h.beatAt, h.watchFrom) > SILENT_MS) crashed(h, "crash", "heartbeat");
  }, 1000);
  document.addEventListener("visibilitychange", () => { if (health) health.watchFrom = Date.now(); });

  const MEMORY_RE = /memory|alloc|out of|RangeError/i;
  function showCrash(kind, error, before = false) {
    if (!$("horizon-crash")) return;
    const memory = kind !== "fatal" || MEMORY_RE.test(error || "");
    $("horizon-crash-title").textContent = memory
      ? `${before ? "Last time, the game" : "The game"} ran out of memory and stopped.`
      : "The game hit an error and stopped.";
    $("horizon-crash-error").textContent = error ? String(error).slice(0, 300) : "";
    $("horizon-crash-error").hidden = !error;
    $("horizon-crash").hidden = false;
  }
  /** The game died (kind "crash": went quiet; "lost": the graphics went; "fatal": its own error). */
  async function crashed(h, kind, how, error = "") {
    if (h.done) return;
    const info = snapshot(h, { how, silentMs: h.beatAt ? Date.now() - h.beatAt : null, error: String(error || "").slice(0, 2000) });
    const step = stepOf(h.beat);
    if (health === h) endHealth();
    h.done = true;
    stop(true); // (the dead frame and every worker of it go; PLAY starts afresh)
    status("Minecraft: Horizon stopped.", "locked");
    showCrash(kind, error);
    info.settingsAfter = await readSettings().catch(() => null);
    bootReport(kind, step, info);
  }
  /** The last visit's game that never stopped: the tab died with it. */
  async function lastSession() {
    const raw = kept(SESSION_KEY);
    if (!raw || frame) return;
    let last = null;
    try { last = JSON.parse(raw); } catch {}
    // (another tab's game that's still running holds the lock)
    if (last && navigator.locks?.query) {
      const held = await navigator.locks.query().then((q) => q.held.some((l) => l.name === LOCK), () => false);
      if (held) return;
    } else if (last && Date.now() - last.at < 20_000) return;
    if (frame || kept(SESSION_KEY) !== raw) return;
    keep(SESSION_KEY, null);
    if (!last || last.closed || Date.now() - last.at > 7 * 86_400_000) return;
    showCrash("crash", "", true);
    bootReport("crash", stepOf(last.beat), { ...last, how: "tab", reportedAt: Date.now(), settingsAfter: await readSettings().catch(() => null) });
  }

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
    // The account's skin (set on the Minecraft page), shown in game.
    const skin = (await core.api("skin", {}, { quiet: true }).catch(() => null))?.skin || null;
    // (read before the frame: the game holds its files open once it runs)
    const settings = await readSettings().catch(() => null);
    if (frame) return;
    if ($("horizon-crash")) $("horizon-crash").hidden = true;
    endHealth();
    const h = health = { id: Math.random().toString(36).slice(2, 10), started: Date.now(), beat: null, beatAt: 0, watchFrom: 0, peakMB: 0, settings, upSent: false, done: false, release: null };
    navigator.locks?.request(LOCK, () => new Promise((release) => { if (h.done) release(); else h.release = release; })).catch(() => {});
    running = false;
    playStart = Date.now();
    cursorHiddenAt = 0;
    localWorld = null;
    worldChecked = false;
    globalThis.HorizonHost = {
      skin: skin?.png ? { png: skin.png, model: skin.model } : null,
      version: meta.version || "26.3",
      build: meta.build ?? null,
      account: String(core.boot.me.id),
      // The name the game plays under (single player and the Horizon Server).
      name: core.boot.me.gameName || core.boot.me.name, // (gameName: Minecraft's 3-16 rule, for renamed accounts)
      hookKeys,
      started: () => { running = true; focusGame(); core.sync(); },
      // (kind: "fatal" or "lost" from the game; none when the browser can't run it at all)
      failed: (message, kind) => {
        globalThis.LauncherShell?.failed(message);
        if (kind) { crashed(h, kind, "frame", message); return; }
        stop(true);
        status(`Minecraft: Horizon stopped: ${message}`, "locked");
      },
      beat: (b) => onBeat(h, b),
      // The game closed itself (Quit Game on its title screen), after its own call returns.
      quit: () => setTimeout(() => stop(true)),
      // Hosting a world for friends, or in a friend's world (play/friends.js).
      friends: onFriends,
    };
    // Join was pressed on a friend: the game starts in their world.
    const joining = pendingJoin && Date.now() - pendingJoin.at < JOIN_KEPT_MS ? pendingJoin : null;
    pendingJoin = null;
    friendsState = null;
    joinedHost = joining?.name || null;
    document.body.dataset.gameActive = "true";
    document.body.style.overflow = "hidden";
    $("dev-shell").hidden = true;
    $("horizon-stage").hidden = false;
    frame = document.createElement("iframe");
    frame.title = "Minecraft: Horizon";
    frame.allow = "fullscreen; autoplay; gamepad; pointer-lock; keyboard-map; clipboard-read; clipboard-write; cross-origin-isolated";
    frame.src = joining ? `${PLAY}?server=${joining.code.toLowerCase()}.friends.horizon` : PLAY;
    frame.addEventListener("load", () => { hookKeys(frame?.contentWindow); focusGame(); });
    $("horizon-stage").append(frame);
    addEventListener("beforeunload", leaveGuard);
    await fullscreen;
    windowQuit.hidden = inFullscreen();
    focusGame();
    paint();
    core.sync();
  }

  function stop(confirmed = false) {
    if (!frame) return;
    if (!confirmed && !confirm("Quit Minecraft: Horizon? Anything since the game last saved may be lost. In a world, use Esc → Save and Quit to Title first.")) {
      focusGame();
      return;
    }
    // Asked to quit (not the game's own exit or a failure): the game hears a window
    // close, saves the open world and exits, which comes back here as quit(). A game
    // that doesn't answer in 8 seconds is removed as before.
    if (!confirmed && running && !quitTimer) {
      status("Saving and closing…");
      try { frame.contentWindow.dispatchEvent(new Event("pagehide")); } catch {}
      quitTimer = setTimeout(() => { quitTimer = 0; stop(true); }, 8000);
      return;
    }
    clearTimeout(quitTimer);
    quitTimer = 0;
    endHealth();
    running = false;
    friendsState = null;
    joinedHost = null;
    // Removing the frame ends the game and all its threads (workers).
    frame.remove();
    frame = null;
    delete globalThis.HorizonHost;
    removeEventListener("beforeunload", leaveGuard);
    navigator.keyboard?.unlock?.();
    if (inFullscreen()) document.exitFullscreen().catch(() => {});
    fullscreenReturn.hidden = true;
    windowQuit.hidden = true;
    $("horizon-stage").hidden = true;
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
    const canvas = frame?.contentDocument?.getElementById("game");
    if (!canvas) return "Start the game to take a screenshot.";
    // The game draws from a worker (the canvas is handed over to it): read the
    // picture as the page shows it, right after a frame.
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
    // Playing past the loading screen; menus, the world, the Horizon Server (activity above).
    presence: () => ({
      playing: !!frame && running,
      activity: activity(),
      worldCode: worldCode(),
      worldName: worldCode() && localWorld ? localWorld.name : null,
      playingWith: frame && running && joinedHost && friendsState?.inWorld ? joinedHost : null,
    }),
    join: (name, code) => join(name, code, false),
    // (no inviteCode: the chat's invite cards open the Java game's page)
    screenshot,
    // In the game, P (or the chosen key) stays a letter while chat, a sign or a menu text box may be open.
    hotkeyBlocked: () => !!(frame && running && frame.contentWindow?.hzTextMayBeOpen?.()),
    onHide: () => focusGame(),
  };

  // ---- page wiring ----
  const fileInput = $("game-file-input");
  const pick = () => { if (!busy && !frame) { fileInput.value = ""; fileInput.click(); } };
  $("load-game-file").addEventListener("click", pick);
  fileInput.addEventListener("change", () => { if (fileInput.files?.[0]) install(fileInput.files[0]); });
  $("horizon-play").addEventListener("click", play);
  $("horizon-crash-play")?.addEventListener("click", play);
  $("delete-local-install").addEventListener("click", removeInstall);

  // The admin's announcement banner, above the steps.
  function paintBanner() {
    const el = $("site-banner");
    const text = core.boot?.site?.gameBanners?.[GAME] || core.boot?.site?.banner || ""; // (this game's own banner replaces the main one here)
    el.hidden = !text;
    el.querySelector(".lx-banner-text").textContent = text;
    paintEnd();
  }
  // The Horizon Server's End stays locked until an admin opens it for the dragon
  // fight (server/hzserver.js, site.hzEnd); the open notice shows for 3 days.
  // Same text as the launcher's Horizon page (launcher.js endBanner).
  function paintEnd() {
    const el = $("end-banner");
    if (!el) return;
    const end = core.boot?.site?.hzEnd;
    const fresh = end?.open && end.since && (core.boot.now || Date.now()) - end.since < 3 * 86_400_000;
    el.hidden = !end || (end.open && !fresh);
    if (el.hidden) return;
    el.classList.toggle("open", end.open);
    if (S?.icon) el.querySelector(".lx-banner-ic").replaceChildren(S.icon(end.open ? "unlock" : "lock", 16));
    el.querySelector(".lx-banner-text").textContent = end.open
      ? "The End is open on the Horizon Server. Go fight the Ender Dragon!"
      : "The End is locked on the Horizon Server until The Deep Nether tier is complete. Once it unlocks, Fellahead will open it to everyone when lots of people are online at once.";
  }
  function paintHotkey() {
    const key = core.pref?.("hotkey");
    if (key && core.keyLabel) $("horizon-hotkey").textContent = core.keyLabel(key);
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
    if (!crossOriginIsolated) status(ISOLATION_TEXT, "locked");
    joinFromHash();
    lastSession().catch(() => {});
    // Advancements count as site achievements (Minecraft's), as on the Java build's page.
    globalThis.LauncherSocial.ach?.watch("horizon", 120_000);
  }
  addEventListener("hashchange", joinFromHash);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startUp);
  else startUp();
})();
