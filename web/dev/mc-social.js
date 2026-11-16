// Minecraft's side of the launcher's social layer (see /social/*.js). It
// tells the launcher what world this player hosts or is in, joins a friend's
// world through the peer-to-peer engine in lan-peer.js, and opens the social
// overlay on the hotkey. The page is only served to signed-in accounts, and
// the player name is the account's username.
(() => {
  const S = globalThis.LauncherSocial;
  if (!S?.core || S.mcAdapter) return;
  const { core, ui } = S;

  const lan = () => globalThis.mcWebLan;
  const hostingWorld = () => globalThis.mcWebServer?.hostingWorld?.() === true;
  const inGame = () => !!globalThis.mcWebFirstFrame;
  const inWorld = () => hostingWorld() || lan()?.joinState?.() === "connected" || globalThis.mcWebNet?.state?.() === "open";
  let sentCode = null;
  let joiningName = null;
  let joinedHost = null;

  /** This player's world code while they host and aren't invisible. */
  function worldCode() {
    const l = lan();
    if (!l || core.myStatus() === "invisible" || !hostingWorld()) return null;
    const h = l.hosting();
    if (h.state === "off") l.startHosting().catch(() => {});
    return h.state === "ready" ? h.code : null;
  }

  // A click-to-play prompt once connected, so the browser still allows fullscreen.
  function playPrompt(name) {
    ui.toast(`Connected to ${name}'s world.`, false, {
      label: "PLAY",
      run: () => {
        const play = document.getElementById("dev-play-button");
        if (globalThis.mcWebDevRuntimeReady && play && !play.disabled) play.click();
        else ui.toast("Load your game file first, then press PLAY MINECRAFT.", true);
      },
    });
  }

  function join(name, code) {
    if (inGame()) { ui.toast("You're already in Minecraft. Reload the page, then press Join.", true); return; }
    const l = lan();
    if (!l || !code) { ui.toast("That world isn't open right now.", true); return; }
    joiningName = name;
    // Connect first and start the game after: booting the game while WebRTC
    // negotiates starves the page and made connections time out on Chromebooks.
    l.join(code).catch((e) => { ui.toast(e.message, true); joiningName = null; });
    l.autoJoinWhenReady();
    ui.toast(`Looking for ${name}'s world…`);
  }

  async function screenshot() {
    const canvas = document.getElementById("minecraft-canvas");
    if (!canvas || canvas.hidden || !inGame()) return "Start the game to take a screenshot.";
    await new Promise((r) => requestAnimationFrame(r));
    // WebGL/WebGPU canvases can read back blank; check a small copy first.
    const test = document.createElement("canvas");
    test.width = 64;
    test.height = Math.max(1, Math.round((64 * canvas.height) / Math.max(1, canvas.width)));
    const ctx = test.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, test.width, test.height);
    const px = ctx.getImageData(0, 0, test.width, test.height).data;
    let lit = false;
    for (let i = 0; i < px.length && !lit; i += 4) lit = px[i] + px[i + 1] + px[i + 2] > 24;
    if (!lit) return "The screenshot came out blank on this renderer. Press F2 in game instead, then send it with ＋.";
    return { source: canvas, width: canvas.width, height: canvas.height };
  }

  // Whether a Minecraft text box (chat, a sign, a world name) may have the
  // keyboard, so the social hotkey should type instead. The game doesn't tell
  // the page when a text box has focus, so this goes by what opened the screen:
  // - With the cursor captured (or about to be, on the next click) no screen
  //   is open.
  // - In a world, a screen opened by Escape (the cursor coming free counts:
  //   Minecraft pauses then, and opening social does that), the inventory,
  //   advancements, or by the game itself (death) takes no text. Chat (T, /)
  //   and screens opened with a click (signs, books, anvils, beds) may.
  // - The menus outside a world have text boxes with focus (world search,
  //   world and server names); the Social button is on screen there.
  const NO_TEXT_OPENERS = new Set(["Escape", "KeyE", "KeyL", "game"]);
  let lastInput = { what: null, at: -Infinity };
  let screenOpener = "game";
  const noteInput = (what) => { lastInput = { what, at: performance.now() }; watchCursor(); };
  // Minecraft grabs the cursor (mcWebInput.lockPointerOnNextClick) and frees
  // it when a screen opens; webgpu-host.js reports both through watchCursor.
  let watchingCursor = false;
  function watchCursor() {
    const input = globalThis.mcWebInput;
    if (watchingCursor || !input?.watchCursor) return;
    watchingCursor = true;
    input.watchCursor((grabbed, was) => {
      if (was && !grabbed) screenOpener = performance.now() - lastInput.at < 1000 ? lastInput.what : "game";
    });
  }
  // Capture listeners on window, added before the game's own: they see each
  // press first.
  addEventListener("keydown", (e) => { if (!e.repeat) noteInput(e.code); }, true);
  addEventListener("mousedown", () => noteInput("mouse"), true);
  document.addEventListener("pointerlockchange", () => { if (!document.pointerLockElement) noteInput("Escape"); });
  setInterval(watchCursor, 1000);
  function textMayBeOpen() {
    if (!inGame() || document.pointerLockElement || globalThis.mcWebInput?.lockPointerOnNextClick) return false;
    return !inWorld() || !NO_TEXT_OPENERS.has(screenOpener);
  }

  core.game = {
    id: "minecraft",
    // Playing once the game draws (the title screen counts), not just with the page open.
    presence: () => ({
      playing: inGame(),
      activity: !inGame() ? null
        : globalThis.mcWebNet?.state?.() === "open" ? "On the MC-Web Server"
        : lan()?.joinState?.() === "connected" ? null // "in <host>'s world"
        : hostingWorld() ? (globalThis.mcWebWorldName ? `In ${globalThis.mcWebWorldName}` : "In a world")
        : "In the menus",
      worldCode: (sentCode = worldCode()),
      playingWith: lan()?.joinState?.() === "connected" ? joinedHost : null,
      worldName: hostingWorld() ? globalThis.mcWebWorldName || null : null,
    }),
    join,
    inviteCode: () => worldCode(),
    screenshot,
    hotkeyBlocked: textMayBeOpen,
    onShow: () => { if (document.pointerLockElement) document.exitPointerLock(); },
    onHide: () => document.getElementById("minecraft-canvas")?.focus({ preventScroll: true }),
    onKick: (from) => {
      ui.toast(`${from} removed you from their world.`, true);
      setTimeout(() => location.reload(), 2500);
    },
  };
  S.mcAdapter = core.game;

  // Join progress from the peer-to-peer engine.
  let lastJoinState = null;
  function watchLan() {
    const l = lan();
    if (!l) return;
    l.onChange(() => {
      const st = l.joinState();
      if (joiningName && st !== lastJoinState) {
        if (st === "connecting") ui.toast(`Found ${joiningName}'s world. Connecting…`);
        else if (st === "relaying") ui.toast("A network is blocking the direct connection. Connecting through the relay…");
        else if (st === "connected") { joinedHost = joiningName; core.sync(); if (!inGame()) playPrompt(joiningName); }
        else if (st === "could not connect") { ui.toast(l.joinError() || "Couldn't connect. Try again.", true); joiningName = null; }
        else if (st === "closed") { ui.toast(`Disconnected from ${joiningName}'s world.`, true); joiningName = joinedHost = null; core.sync(); }
      }
      lastJoinState = st;
      const h = l.hosting();
      if (h.state === "ready" && h.code !== sentCode) core.sync();
    });
  }

  // The player name is the account's username, and can't be edited here.
  function lockPlayerName() {
    const input = document.getElementById("player-name");
    const name = core.boot?.me?.gameName || core.boot?.me?.name; // (gameName: Minecraft's 3-16 rule)
    if (!input || !name) return;
    input.readOnly = true;
    if (input.value !== name) {
      input.value = name;
      input.dispatchEvent(new Event("input"));
    }
  }

  // Start hosting as soon as a world opens. (The page's sections unlock when
  // the game file is found: dev.js markRuntimeInstalled.)
  setInterval(() => {
    if (core.boot && hostingWorld() && core.myStatus() !== "invisible" && lan()?.hosting().state === "off") core.sync();
  }, 5000);

  // "#join=<name>&code=<code>" from the launcher's Join button.
  function joinFromHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const name = p.get("join");
    if (!name) return;
    history.replaceState(null, "", location.pathname + location.search);
    const code = p.get("code") || (core.data?.friends || []).find((f) => f.name === name)?.worldCode;
    if (!code) { ui.toast(`${name} isn't hosting a world right now.`, true); return; }
    const tryJoin = () => (lan() ? join(name, code) : setTimeout(tryJoin, 300));
    tryJoin();
  }

  // The admin's announcement banner, above the steps (hidden in game with the rest of the page).
  function paintBanner() {
    const el = document.getElementById("site-banner");
    if (!el) return;
    const text = core.boot?.site?.gameBanners?.["minecraft"] || core.boot?.site?.banner || ""; // (this game's own banner replaces the main one here)
    el.hidden = !text;
    el.querySelector(".lx-banner-text").textContent = text;
    paintEnd();
  }
  // The MC-Web Server's End stays locked until the owner opens it for the
  // dragon fight (server/mcserver.js); the open notice shows for 3 days.
  // Same text as the launcher's Minecraft page (launcher.js endBanner).
  function paintEnd() {
    const el = document.getElementById("end-banner");
    const end = core.boot?.site?.mcEnd;
    const fresh = end?.open && end.since && (core.boot.now || Date.now()) - end.since < 3 * 86_400_000;
    el.hidden = !end || (end.open && !fresh);
    if (el.hidden) return;
    el.classList.toggle("open", end.open);
    el.querySelector(".lx-banner-ic").replaceChildren(S.icon(end.open ? "unlock" : "lock", 16));
    el.querySelector(".lx-banner-text").textContent = end.open
      ? "The End is open on the MC-Web Server. Go fight the Ender Dragon!"
      : "The End is locked on the MC-Web Server. The Ender Dragon fight is a server event: the End opens when as many people as possible are online.";
  }
  // The MC-Web Server line under PLAY: up or not, and how many are on (mc_status;
  // the site pings the laptop at most every 30 s). Checked on sign-in and again
  // when the tab comes back after a minute, never on a timer while playing.
  let serverChecked = 0;
  async function paintServer() {
    const el = document.getElementById("mc-server");
    if (!el || !core.boot || Date.now() - serverChecked < 60_000) return;
    serverChecked = Date.now();
    let s = null;
    try { s = await core.api("mc_status", {}, { quiet: true }); } catch {}
    el.classList.toggle("on", !!s?.online);
    el.querySelector(".gp-server-state").textContent = !s ? "Couldn't check"
      : !s.online ? "Offline" : s.players == null ? "Online" : `${s.players} / ${s.max ?? 20} online`;
  }
  addEventListener("visibilitychange", () => { if (!document.hidden) paintServer(); });
  core.on("boot", lockPlayerName);
  core.on("boot", paintBanner);
  core.on("boot", paintServer);
  if (core.boot) paintBanner();
  core.on("signedout", () => location.replace("/"));

  async function startUp() {
    ui.mount(null, { mode: "overlay" });
    watchLan();
    let ok = false;
    try { ok = await core.start(); } catch (e) { ui.toast(e.message, true); return; }
    if (!ok) { location.replace("/"); return; }
    lockPlayerName();
    joinFromHash();
    // Advancements count as site achievements (the game shows its own toasts).
    globalThis.LauncherSocial.ach?.watch("minecraft", 120_000);
  }
  addEventListener("hashchange", joinFromHash);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startUp);
  else startUp();
})();
