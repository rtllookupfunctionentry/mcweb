// What every game page shares (loaded after the social scripts, deferred):
// fullscreen and Esc, keeping the screen awake, silencing (and pausing) the game
// while the social overlay is open, the FPS counter and "lower settings", the
// Controls button, "Being fixed", failed-start reports, and Getting Over It's
// speedrun timer. A game page only has to set body[data-game-active] while its
// game runs, which they all do.
(() => {
  "use strict";
  if (globalThis.LauncherShell) return;
  const S = globalThis.LauncherSocial;
  if (!S?.core) return;
  const { core, ui } = S;
  const GAME = (location.pathname.match(/^\/games\/([\w-]+)\//) || [])[1] || "";
  const quiet = document.documentElement.classList.contains("gp-bg") || document.documentElement.classList.contains("gp-options");
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (cls, text, onclick) => { const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", onclick); return b; };
  const running = () => document.body.dataset.gameActive === "true";
  const lowEnd = () => /CrOS/.test(navigator.userAgent) || (navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4;

  const style = el("style");
  style.textContent = `
.lxs-fps{position:fixed;left:8px;bottom:8px;z-index:2147483000;padding:3px 7px;border-radius:6px;background:#000a;color:#fff;font:600 12px/1.3 ui-monospace,monospace;pointer-events:none}
.lxs-box{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483100;display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center;max-width:calc(100vw - 24px);padding:12px 14px;border-radius:12px;background:#141b24;color:#eee;border:1px solid #ffffff22;box-shadow:0 8px 30px #000a;font:500 14px system-ui,sans-serif}
.lxs-box button,.lxs-fs{padding:7px 14px;border:0;border-radius:8px;background:#2f7fd1;color:#fff;font:600 13px system-ui,sans-serif;cursor:pointer}
.lxs-box button.grey{background:#ffffff1f}
.lxs-fs{position:fixed;right:12px;bottom:12px;z-index:2147483000;background:#000b}
.lxs-block{position:fixed;inset:0;z-index:2147483640;display:grid;place-items:center;padding:20px;background:#070b11f2;color:#eee;font:500 15px system-ui,sans-serif;text-align:center}
.lxs-block div{max-width:440px;display:flex;flex-direction:column;gap:14px;align-items:center}
.lxs-block a,.lxs-block button{padding:10px 18px;border:0;border-radius:8px;background:#2f7fd1;color:#fff;font:600 14px system-ui,sans-serif;text-decoration:none;cursor:pointer}
.lxs-sr{position:fixed;right:10px;top:10px;z-index:2147483000;min-width:150px;padding:8px 12px;border-radius:10px;background:#000b;color:#fff;font:700 22px/1.2 ui-monospace,monospace;text-align:right;pointer-events:none}
.lxs-sr small{display:block;font:500 11px/1.5 system-ui,sans-serif;opacity:.75}
.lxs-sr button{pointer-events:auto;margin-top:4px;padding:4px 8px;border:0;border-radius:6px;background:#2f7fd1;color:#fff;font:600 11px system-ui,sans-serif;cursor:pointer}
`;
  document.head.append(style);

  /** The frame the game runs in (its biggest visible iframe), or null. */
  const gameFrame = () => {
    let best = null, size = 0;
    for (const f of document.querySelectorAll("iframe")) { const a = f.clientWidth * f.clientHeight; if (a > size) { size = a; best = f; } }
    return best;
  };
  /** The game's frame windows: the frame, and one nested frame deep. */
  const frameWindows = () => {
    const out = [];
    const f = gameFrame();
    try {
      if (f?.contentWindow) {
        out.push(f.contentWindow);
        for (const inner of f.contentDocument?.querySelectorAll("iframe") || []) if (inner.contentWindow) out.push(inner.contentWindow);
      }
    } catch {}
    if (!out.length) out.push(window);
    return out;
  };

  // ---- A: a game that didn't start ----
  let lastFail = 0;
  function failed(message) {
    if (Date.now() - lastFail < 30_000 || !core.boot) return;
    lastFail = Date.now();
    core.api("gamefail", { game: GAME, msg: String(message || "unknown"), low: lowEnd() }, { quiet: true }).catch(() => {});
  }
  const frameError = (message, file, line) => core.reportError?.(message, file, line, GAME);

  // ---- M: fullscreen (one behaviour everywhere; Esc never quits the game) ----
  const inFullscreen = () => !!document.fullscreenElement;
  async function fullscreen() {
    if (!inFullscreen() && document.documentElement.requestFullscreen) {
      // Some browsers never settle the request; play on in a window then.
      await Promise.race([
        document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    }
    // Esc goes to the game (its menu) and frees the mouse; holding Esc leaves fullscreen.
    if (inFullscreen()) navigator.keyboard?.lock?.(["Escape"]).catch(() => {});
  }
  const toggleFullscreen = () => { if (inFullscreen()) { navigator.keyboard?.unlock?.(); document.exitFullscreen().catch(() => {}); } else fullscreen(); };
  // Alt+Enter (every keyboard has it, unlike F11), from the page and from the game frame.
  const shortcut = (e) => {
    if (!running() || !e.altKey || e.code !== "Enter") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    toggleFullscreen();
  };
  addEventListener("keydown", shortcut, true);
  const hooked = new WeakSet();
  function hookFrames() {
    for (const w of frameWindows()) {
      if (w === window) continue;
      try { if (!hooked.has(w.document)) { hooked.add(w.document); w.addEventListener("keydown", shortcut, true); w.addEventListener("keydown", speedKey, true); w.addEventListener("pointermove", speedMove, true); w.LauncherFrame?.setRemaps(S.controls?.remapsFor(GAME)); } } catch {}
    }
  }
  // A Fullscreen button while the game plays in a window (pages with their own bar already have Quit there).
  let fsButton = null;
  function paintFsButton() {
    const want = running() && !inFullscreen() && !!document.documentElement.requestFullscreen && !!gameFrame();
    if (want && !fsButton) { fsButton = button("lxs-fs", "Fullscreen (Alt+Enter)", () => { fullscreen().then(() => gameFrame()?.focus()); }); document.body.append(fsButton); setTimeout(() => { if (fsButton) fsButton.style.opacity = "0.35"; }, 5000); }
    else if (!want && fsButton) { fsButton.remove(); fsButton = null; }
  }
  document.addEventListener("fullscreenchange", paintFsButton);

  // ---- C: silence (and pause) the game under the social overlay ----
  let lockedEl = null, lockedDoc = null, pausedModules = [];
  // (remembered the moment the mouse is let go, since opening the overlay frees it first)
  const watchLock = () => {
    for (const w of frameWindows()) { try { const e = w.document.pointerLockElement; if (e) { lockedEl = e; lockedDoc = w.document; return; } } catch {} }
  };
  setInterval(() => { if (running() && !ui.open) watchLock(); }, 1000);
  const online = () => {
    let p = null;
    try { p = core.game?.presence?.(); } catch {}
    return !!(p?.worldCode || p?.playingWith || /online|lobby|room|hosting|multiplayer|co-?op/i.test(p?.activity || ""));
  };
  core.on("overlay", (open) => {
    if (!running()) return;
    const room = online();
    for (const w of frameWindows()) {
      try {
        w.LauncherFrame?.mute(open);
        // Pausing an online game would drop it, so those are only muted.
        if (open && !room && w.Module?.pauseMainLoop && !w.document.hidden) { w.Module.pauseMainLoop(); pausedModules.push(w.Module); }
      } catch {}
    }
    if (!open) {
      for (const m of pausedModules) { try { m.resumeMainLoop(); } catch {} }
      pausedModules = [];
      // The mouse goes back to the game if the game had it.
      if (lockedEl?.isConnected && lockedDoc && !lockedDoc.pointerLockElement) {
        setTimeout(() => { try { lockedEl.focus?.(); lockedEl.requestPointerLock?.()?.catch?.(() => {}); } catch {} lockedEl = null; }, 50);
      }
    }
  });

  // ---- W: the screen stays awake while a game runs ----
  let wake = null, waking = false;
  async function keepAwake() {
    const want = running() && document.visibilityState === "visible";
    if (want && !wake && !waking && navigator.wakeLock) {
      waking = true;
      try { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => { wake = null; }); } catch {}
      waking = false;
      if (!running()) keepAwake();
    } else if (!want && wake) { const w = wake; wake = null; w.release().catch(() => {}); }
  }
  document.addEventListener("visibilitychange", keepAwake);

  // ---- Z / B: frames a second, and "lower settings" ----
  let fpsEl = null, sampling = null;
  const SAMPLE_AFTER_MS = 20_000, SAMPLE_SECONDS = 60;
  function startFps() {
    stopFps();
    const state = { frames: 0, from: performance.now(), began: performance.now(), seconds: [], asked: false, raf: 0, win: null };
    sampling = state;
    // One counter in the game's own frame: no allocation per frame.
    const tick = () => {
      if (sampling !== state) return;
      state.frames++;
      const now = performance.now();
      if (now - state.from >= 1000) {
        const fps = Math.round((state.frames * 1000) / (now - state.from));
        const visible = document.visibilityState === "visible" && !ui.open;
        state.frames = 0;
        state.from = now;
        if (core.pref("fps")) { if (!fpsEl) { fpsEl = el("div", "lxs-fps"); document.body.append(fpsEl); } fpsEl.textContent = `${fps} FPS`; }
        else { fpsEl?.remove(); fpsEl = null; }
        if (visible && now - state.began > SAMPLE_AFTER_MS && !state.asked) state.seconds.push(fps);
        if (state.seconds.length >= SAMPLE_SECONDS) {
          state.asked = true;
          const sorted = state.seconds.splice(0).sort((a, b) => a - b);
          if (sorted[sorted.length >> 1] < 30) askLower();
        }
      }
      const next = gameFrame()?.contentWindow || window;
      try { state.raf = next.requestAnimationFrame(tick); } catch { state.raf = requestAnimationFrame(tick); }
    };
    requestAnimationFrame(tick);
  }
  function stopFps() { sampling = null; fpsEl?.remove(); fpsEl = null; }
  let lowerBox = null;
  function askLower() {
    let answered = null;
    try { answered = localStorage.getItem(`lx-quality:${GAME}`); } catch { return; }
    if (answered || !S.controls?.LOWERABLE.has(GAME) || lowerBox) return;
    const answer = (v) => { try { localStorage.setItem(`lx-quality:${GAME}`, v); } catch {} lowerBox?.remove(); lowerBox = null; gameFrame()?.focus(); };
    lowerBox = el("div", "lxs-box");
    lowerBox.setAttribute("role", "dialog");
    lowerBox.append(el("span", null, "This game is running slowly. Switch to lower settings?"),
      button("", "Switch", () => { answer("low"); ui.toast("Lower settings start the next time you open this game."); }),
      button("grey", "No", () => answer("keep")));
    document.body.append(lowerBox);
  }

  // ---- X: Getting Over It's speedrun timer (outside the game; the game isn't touched) ----
  const sr = { el: null, start: 0, end: 0, splits: [], timer: 0 };
  const srOn = () => GAME === "gettingoverit" && running() && !!core.pref("speedrun");
  const srText = (ms) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${Math.floor((ms % 1000) / 100)}`;
  function srPaint() {
    if (!srOn()) { sr.el?.remove(); sr.el = null; clearInterval(sr.timer); sr.timer = 0; return; }
    if (!sr.el) { sr.el = el("div", "lxs-sr"); sr.time = el("div"); sr.info = el("small"); sr.post = null; sr.el.append(sr.time, sr.info); document.body.append(sr.el); }
    const ms = sr.start ? (sr.end || performance.now()) - sr.start : 0;
    sr.time.textContent = srText(ms);
    const best = Number(core.pref("srBest") || 0);
    const lines = [best ? `Best ${srText(best)}` : "1 start or stop · 2 split · 3 reset", ...sr.splits.slice(-3).map((s, i) => `Split ${Math.max(0, sr.splits.length - 3) + i + 1}: ${srText(s)}`)];
    sr.info.textContent = lines.join("\n");
    sr.info.style.whiteSpace = "pre-line";
    if (sr.start && !sr.end && !sr.timer) sr.timer = setInterval(srPaint, 100);
  }
  function srStop() {
    if (!sr.start || sr.end) return;
    sr.end = performance.now();
    clearInterval(sr.timer);
    sr.timer = 0;
    const ms = Math.round(sr.end - sr.start);
    const best = Number(core.pref("srBest") || 0);
    if (ms >= 5000 && (!best || ms < best)) core.setPrefs({ srBest: String(ms) }).catch(() => {});
    srPaint();
    if (ms >= 30_000 && sr.el) {
      sr.post = button("", "Post to leaderboard", () => {
        if (!confirm(`Post ${srText(ms)} to the Getting Over It leaderboard? Only post a finished climb.`)) return;
        core.api("times_submit", { game: GAME, ms }).then(() => ui.toast("Posted."), (e) => ui.toast(e.message, true));
        sr.post?.remove();
      });
      sr.el.append(sr.post);
    }
  }
  const srReset = () => { sr.start = sr.end = 0; sr.splits = []; sr.post?.remove(); clearInterval(sr.timer); sr.timer = 0; sr.armed = performance.now(); srPaint(); };
  function speedKey(e) {
    if (!srOn() || e.repeat || e.ctrlKey || e.metaKey) return;
    if (e.code === "Digit1") { if (!sr.start || sr.end) { srReset(); sr.start = performance.now(); } else srStop(); }
    else if (e.code === "Digit2" && sr.start && !sr.end) sr.splits.push(performance.now() - sr.start);
    else if (e.code === "Digit3") srReset();
    else return;
    srPaint();
  }
  // Starts by itself on the first movement with the mouse held by the game (past the menus).
  function speedMove(e) {
    if (!srOn() || sr.start || performance.now() - (sr.armed || 0) < 1500) return;
    if (Math.abs(e.movementX) + Math.abs(e.movementY) < 3 || !e.view?.document.pointerLockElement) return;
    sr.start = performance.now();
    srPaint();
  }
  addEventListener("keydown", speedKey, true);

  // ---- running state ----
  let wasRunning = false, deviceTimer = 0, hookTimer = 0;
  function changed() {
    const now = running();
    if (now === wasRunning) return;
    wasRunning = now;
    keepAwake();
    paintFsButton();
    if (now) {
      startFps();
      sr.armed = performance.now() + 15_000; // (not during the menus right after PLAY)
      // (the frame appears a moment after; its own frames may come later still)
      let tries = 0;
      hookTimer = setInterval(() => { hookFrames(); paintFsButton(); srPaint(); if (++tries > 60) clearInterval(hookTimer); }, 1000);
      deviceTimer = setTimeout(() => core.api("game_device", { game: GAME, low: lowEnd() }, { quiet: true }).catch(() => {}), 60_000);
    } else {
      clearInterval(hookTimer);
      clearTimeout(deviceTimer);
      stopFps();
      lowerBox?.remove(); lowerBox = null;
      srReset();
      pausedModules = [];
      lockedEl = null;
    }
  }
  new MutationObserver(changed).observe(document.body, { attributes: true, attributeFilter: ["data-game-active"] });
  changed();
  core.on("prefs", () => srPaint());

  // ---- T: "Being fixed" (Admin > Game library) ----
  let allowAnyway = false, block = null;
  const fixing = () => core.boot?.games?.find((g) => g.id === GAME && g.fixing);
  function showBlock(game, button_) {
    if (block) return;
    block = el("div", "lxs-block");
    const box = el("div");
    box.append(el("b", null, `${game.name} is being fixed`), el("div", null, game.fixNote || "It will be back soon."));
    const back = el("a", null, "Back to the library");
    back.href = "/#/library";
    box.append(back);
    if (core.boot.admin === "all" || core.boot.admin?.length) {
      box.append(button("", "Play anyway", () => { allowAnyway = true; block.remove(); block = null; button_?.click(); }));
    }
    block.append(box);
    document.body.append(block);
    globalThis.LauncherLoading?.hide?.();
  }
  addEventListener("click", (e) => {
    const play = e.target instanceof Element && e.target.closest(".gp-play");
    const game = play && !allowAnyway && fixing();
    if (!game) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    showBlock(game, play);
  }, true);

  // ---- once signed in ----
  let told = false;
  function booted() {
    if (!core.boot || quiet) return;
    S.controls?.remapsFor(GAME);
    const game = fixing();
    if (game && !allowAnyway && !running()) showBlock(game, document.querySelector(".gp-play"));
  }
  core.on("boot", booted);
  booted();
  // A: this browser has the game's files (said once a visit, when the page's own check finds them).
  setTimeout(function report(tries = 0) {
    const ready = [...document.documentElement.classList].some((c) => /^[a-z]{1,4}-ready$/.test(c));
    if (ready && core.boot && !told) { told = true; core.api("game_installed", { game: GAME }, { quiet: true }).catch(() => {}); }
    else if (!told && tries < 8) setTimeout(() => report(tries + 1), 4000);
  }, 3000);

  // The Controls button in the social overlay's bar, while a game page is open.
  const bar = document.querySelector(".ls-overlay-bar");
  const addControls = () => {
    const b = document.querySelector(".ls-overlay-bar");
    if (!b || b.querySelector(".lxs-controls") || !S.controls) return;
    const c = ui.helpers.btn("ls-btn.small.grey.lxs-controls", "Controls", () => S.controls.open(GAME), "This game's keys and buttons");
    b.querySelector(".ls-x")?.before(c);
  };
  if (bar) addControls(); else core.on("state", () => addControls());

  globalThis.LauncherShell = {
    failed, frameError, fullscreen, toggleFullscreen,
    applyRemaps: () => { for (const w of frameWindows()) { try { w.LauncherFrame?.setRemaps(S.controls?.remapsFor(GAME)); } catch {} } },
  };
})();
