// Installs, updates and removals, run from the launcher itself.
//
// Each game's installer lives in its game page's own script (it knows that game's file
// format, its storage, its checks). Rather than send the player there, the launcher opens
// the page in a hidden frame in "bg" mode (launcher/loading.js: nothing drawn, no live
// connection, its "are you sure?" questions answered yes, since the launcher asked them
// already) and drives it the way a player would: presses its INSTALL from the site, or hands
// it the picked file as LOAD GAME FILE would. Progress is read off the page's own bar and
// status line. One install at a time (they unpack big files; a Chromebook can't do two).
//
//   LauncherInstalls.install(game)          the file from the site (hosted games)
//   LauncherInstalls.load(game, file)       a game file the player picked or dropped
//   LauncherInstalls.remove(game)           frees the space it takes in this browser
//   LauncherInstalls.cancel(id)             stops a download or a queued install
//   LauncherInstalls.state(id)              { phase, pct, text } or null
//   LauncherInstalls.on(fn)                 fn(id, state) on every change
(() => {
  "use strict";
  if (globalThis.LauncherInstalls) return;

  const jobs = new Map(); // id -> job
  const queue = [];
  const fns = new Set();
  let running = null;

  const emit = (job) => { for (const fn of fns) { try { fn(job.id, view(job)); } catch {} } };
  const view = (job) => (job ? { phase: job.phase, pct: job.pct, text: job.text, kind: job.kind, error: job.error || null } : null);

  function add(game, kind, file) {
    if (!game?.path || !/^\/games\/[\w-]+\/$/.test(game.path)) return null;
    const old = jobs.get(game.id);
    if (old && old.phase !== "done" && old.phase !== "failed") return old;
    const job = { id: game.id, name: game.name || game.id, path: game.path, kind, file, phase: "queued", pct: null, text: "Waiting for the install before it…", started: 0 };
    jobs.set(game.id, job);
    queue.push(job);
    emit(job);
    next();
    return job;
  }

  function next() {
    if (running) return;
    const job = queue.shift();
    if (!job) return;
    running = job;
    run(job).catch((e) => fail(job, e?.message || String(e))).finally(() => {
      job.frame?.remove();
      job.frame = null;
      clearInterval(job.tick);
      running = null;
      next();
    });
  }

  function frameFor(job) {
    const f = document.createElement("iframe");
    f.className = "lx-install-frame";
    f.setAttribute("aria-hidden", "true");
    f.tabIndex = -1;
    // (off screen, but laid out: some installers measure things)
    f.style.cssText = "position:fixed;left:-10000px;top:0;width:1024px;height:720px;border:0;opacity:0;pointer-events:none";
    f.src = `${job.path}?bg=1`;
    document.body.append(f);
    job.frame = f;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("its page didn't load")), 60_000);
      f.addEventListener("load", () => { clearTimeout(t); resolve(f); }, { once: true });
    });
  }
  const $ = (job, id) => { try { return job.frame?.contentDocument?.getElementById(id) || null; } catch { return null; } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Waits until the page has checked what's installed (its PLAY or LOAD GAME FILE settled). */
  async function settled(job) {
    for (let i = 0; i < 200; i++) {
      const win = job.frame?.contentWindow, root = job.frame?.contentDocument?.documentElement;
      const core = win?.LauncherSocial?.core;
      // (its account check has answered, and its own look at what's installed is done)
      if (root && $(job, "load-game-file") && !root.classList.contains("gp-checking") && (core?.boot || i > 60)) return;
      await wait(150);
    }
  }

  async function run(job) {
    job.phase = "starting";
    job.text = job.kind === "remove" ? "Removing…" : "Getting ready…";
    job.started = Date.now();
    emit(job);
    await frameFor(job);
    await settled(job);
    const doc = job.frame.contentDocument;
    if (job.kind === "remove") {
      const b = $(job, "delete-local-install");
      if (!b) throw new Error("this game has nothing to remove here");
      b.click();
      return watch(job, { removing: true });
    }
    if (job.kind === "load") {
      const input = $(job, "game-file-input");
      if (!input) throw new Error("its page has no game file input");
      const dt = new job.frame.contentWindow.DataTransfer();
      dt.items.add(job.file);
      input.files = dt.files;
      input.dispatchEvent(new job.frame.contentWindow.Event("change", { bubbles: true }));
      return watch(job);
    }
    // From the site: the page's own INSTALL (web/games/space.js) downloads it, then installs it.
    let b = null;
    for (let i = 0; i < 60 && !b; i++) { b = $(job, "install-from-site"); if (!b || b.hidden || b.disabled) { b = null; await wait(150); } }
    if (!b) {
      // (already installed and up to date: nothing to do)
      if (doc.querySelector(".gp-play:not([disabled])") && ($(job, "update-needed")?.hidden ?? true)) return finish(job);
      throw new Error("this game isn't on the site to download: load its game file instead");
    }
    b.click();
    return watch(job);
  }

  /** Follows the page's progress bar and status line until it's done or has stopped. */
  function watch(job, { removing = false } = {}) {
    return new Promise((resolve) => {
      let busySeen = false, quietSince = 0;
      const t0 = Date.now();
      job.tick = setInterval(() => {
        if (job.cancelled) { clearInterval(job.tick); resolve(); return; }
        const bar = $(job, "runtime-progress"), fill = $(job, "runtime-progress-bar"), label = $(job, "runtime-progress-label"), status = $(job, "runtime-status");
        const play = job.frame?.contentDocument?.querySelector(".gp-play");
        const busy = !!bar && !bar.hidden;
        const text = (status?.textContent || "").trim();
        const downloading = /^Downloading/i.test(text);
        if (busy) {
          busySeen = true;
          quietSince = 0;
          const pct = parseFloat(fill?.style.width || "");
          job.phase = downloading ? "download" : "install";
          job.pct = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : null;
          job.text = (label && !label.hidden && label.textContent.trim() && !/^\d+%$/.test(label.textContent.trim()) ? label.textContent.trim() : text) || (downloading ? "Downloading…" : "Installing…");
          emit(job);
          return;
        }
        quietSince ||= Date.now();
        // (between the download and the install, and between an installer's steps, the bar is down for a moment)
        if (Date.now() - quietSince < 1800) return;
        const state = status?.dataset.state || "";
        const ready = state === "accepted" || (!!play && !play.disabled && !play.hidden && !removing);
        const gone = removing && state !== "accepted" && (!play || play.disabled || play.hidden);
        if ((busySeen || Date.now() - t0 > 4000) && (removing ? gone : ready)) { clearInterval(job.tick); finish(job); resolve(); return; }
        if ((busySeen && state === "locked") || (!busySeen && state === "locked" && Date.now() - t0 > 6000) || Date.now() - t0 > (removing ? 60_000 : 15 * 60_000) && !busySeen) {
          clearInterval(job.tick);
          fail(job, text || "it stopped");
          resolve();
        }
      }, 300);
    });
  }

  function finish(job) {
    job.phase = "done";
    job.pct = 100;
    job.text = job.kind === "remove" ? `${job.name} was removed from this browser.` : `${job.name} is ready to play.`;
    job.file = null;
    emit(job);
    // (the launcher re-checks every install: builds.js reads the page's install record)
    try { globalThis.dispatchEvent(new CustomEvent("lx-installs-changed", { detail: { id: job.id, kind: job.kind } })); } catch {}
  }
  function fail(job, why) {
    job.phase = "failed";
    job.error = why;
    job.text = why;
    job.file = null;
    emit(job);
    try { globalThis.dispatchEvent(new CustomEvent("lx-installs-changed", { detail: { id: job.id, kind: job.kind, failed: true } })); } catch {}
  }

  function cancel(id) {
    const job = jobs.get(id);
    if (!job || job.phase === "done" || job.phase === "failed") return;
    const q = queue.indexOf(job);
    if (q >= 0) queue.splice(q, 1);
    job.cancelled = true;
    // (a download from the site stops at once; an unpack in progress stops with its page)
    try { if (/^Downloading/i.test($(job, "runtime-status")?.textContent || "")) $(job, "install-from-site")?.click(); } catch {}
    job.frame?.remove();
    job.frame = null;
    jobs.delete(id);
    emit({ id, phase: null });
    if (running === job) { clearInterval(job.tick); running = null; next(); }
  }

  // A page's message (an installer's alert or question) shows as the job's text.
  addEventListener("message", (e) => {
    if (e.origin !== location.origin || e.data?.t !== "lx-install-say") return;
    const job = jobs.get(e.data.id);
    if (job && job.phase !== "done") { job.note = e.data.text; }
  });
  // Leaving the launcher stops an install: say so first.
  addEventListener("beforeunload", (e) => { if (running && !running.cancelled) { e.preventDefault(); e.returnValue = ""; } });

  globalThis.LauncherInstalls = Object.freeze({
    install: (game) => add(game, "install"),
    load: (game, file) => add(game, "load", file),
    remove: (game) => add(game, "remove"),
    cancel,
    state: (id) => { const j = jobs.get(id); return j ? view(j) : null; },
    busy: () => !!running || queue.length > 0,
    list: () => [...jobs.values()].map((j) => ({ id: j.id, name: j.name, ...view(j) })),
    forget: (id) => { const j = jobs.get(id); if (j && (j.phase === "done" || j.phase === "failed")) { jobs.delete(id); emit({ id, phase: null }); } },
    on: (fn) => { fns.add(fn); return () => fns.delete(fn); },
  });
})();
