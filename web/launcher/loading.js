// The Launcher loading screen: covers a game from the moment PLAY is pressed
// until the game is really showing (its main menu), so the white or black
// screens, engine splashes and "Starting…" lines underneath are never seen.
//
// Loaded early in every game page's <head> (and on the launcher page, where the
// console layouts start a game with LauncherLoading.launch). On a game page it
// needs nothing from the page's own script:
//  - it shows when the page's PLAY button (.gp-play) is pressed, or at once when
//    the address ends in #play (the console's PLAY: the game starts by itself);
//  - it watches body[data-game-active] (every game page sets it while a game runs)
//    and looks at the game's picture: while that is one flat colour (a blank,
//    white or black screen, a logo on black) it stays; once the picture is a real
//    scene for about a second, it fades away;
//  - a game can also say it's ready itself: LauncherLoading.ready() from the page,
//    parent.LauncherLoading.ready() from its frame, or postMessage("launcher:ready").
(() => {
  "use strict";
  if (globalThis.LauncherLoading) return;

  const NAMES = {
    minecraft: "Minecraft", horizon: "Minecraft: Horizon Edition", terraria: "Terraria", stardew: "Stardew Valley", brotato: "Brotato",
    escapists2: "The Escapists 2", peak: "PEAK", gettingoverit: "Getting Over It", amongus: "Among Us", roblox: "Roblox",
    stickfight: "Stick Fight: The Game", btd6: "Bloons TD 6", gardendless: "PvZ2 Gardendless", balatro: "Balatro", landlord: "Luck be a Landlord", badpiggies: "Bad Piggies", guitarhero: "YARG",
    domekeeper: "Dome Keeper", cookieclicker: "Cookie Clicker", henrystickmin: "The Henry Stickmin Collection",
    fnaf1: "Five Nights at Freddy's", fnaf2: "Five Nights at Freddy's 2", fnaf3: "Five Nights at Freddy's 3", fnaf4: "Five Nights at Freddy's 4",
    fnaf4he: "FNaF 4: Halloween Edition", fnafworld: "FNaF World", fnafsl: "Sister Location", fnafucn: "Ultimate Custom Night",
    angrybirds: "Angry Birds", angrybirdsspace: "Angry Birds Space", angrybirdsstarwars: "Angry Birds Star Wars",
    angrybirdsstarwars2: "Angry Birds Star Wars II", angrybirdsgo: "Angry Birds Go!",
  };
  // (the same rules as the launcher's art: launcher.js ART_LOGO / ART_PICS)
  const NO_LOGO = new Set(["stickfight", "horizon"]);
  const NO_PICTURE = new Set(["horizon"]);
  const ART_V = { fnaf1: 2, fnaf2: 2, fnaf3: 2, fnaf4: 2, fnaf4he: 2, fnafworld: 2, fnafsl: 2, fnafucn: 2 };
  const v = (id) => (ART_V[id] ? `?v=${ART_V[id]}` : "");
  // A colour a game's own loading screen is filled with (Minecraft's red loading screen).
  const LOADING_COLOURS = { minecraft: [[239, 50, 61]], horizon: [[239, 50, 61]] };

  const LAUNCH_KEY = "lx-launch"; // { id, at }: the launcher just started this game (console PLAY)
  const here = (location.pathname.match(/^\/games\/([\w-]+)\//) || [])[1] || "";
  const onGamePage = !!here && here in NAMES;

  // ---- what this game page is for ----
  // A game page is only the game now: the launcher does the rest (installs, settings, saves).
  //  - "play" (any normal visit): nothing of the page shows; the loading screen covers it, PLAY
  //    is pressed by itself, and when the game ends it goes back to the launcher;
  //  - "bg" (?bg=1, a hidden frame in the launcher): the page's own installer, driven by the
  //    launcher (launcher/installs.js): no live connection, no dialogs, nothing drawn;
  //  - "options" (?options=1, a panel in the launcher): just this game's settings, saves and
  //    worlds, the page's own controls, drawn to sit inside the launcher.
  // (the colour theme from last time, before the cover or the options panel paints)
  try { const d = document.documentElement, s = localStorage; let p = s.getItem("ls-palette") || ""; if (!/^[a-z]{2,20}$/.test(p)) p = "deepblue"; if (p === "timeofday") { const h = new Date().getHours(); p = (h >= 5 && h < 8) || (h >= 17 && h < 20) ? "sunset" : h >= 8 && h < 17 ? "deepblue" : "starfield"; } d.dataset.theme = p; const a = p === "accent" && JSON.parse(s.getItem("ls-accent-vars") || "null"); if (a) for (const k in a) d.style.setProperty(k, a[k]); if (s.getItem("lx-still") === "1") d.classList.add("lx-still"); } catch {}
  const query = new URLSearchParams(location.search);
  const MODE = !onGamePage ? "" : query.has("bg") ? "bg" : query.has("options") ? "options" : "play";
  if (MODE) document.documentElement.classList.add({ play: "gp-direct", bg: "gp-bg", options: "gp-options" }[MODE]);
  if (MODE === "bg" || MODE === "options") globalThis.LAUNCHER_QUIET = true; // (social/core.js: no live connection)
  if (MODE === "bg") {
    // (an installer's "are you sure?" has already been asked by the launcher; its messages go there)
    const tell = (text) => { try { parent.postMessage({ t: "lx-install-say", id: here, text: String(text) }, location.origin); } catch {} };
    window.confirm = (text) => { tell(text); return true; };
    window.alert = tell;
  }

  // ---- the console layouts' look on a game page (launcher/gamepage-console.css) ----
  // Set before the page paints, from the layout the launcher last used here; then checked
  // against the account's own setting once it has loaded (changed on another device).
  if (MODE === "play") {
    const lookAs = (l) => {
      const root = document.documentElement;
      root.classList.toggle("gp-cx", l === "row" || l === "tiles");
      root.classList.toggle("gp-cx-tiles", l === "tiles");
    };
    try { lookAs(localStorage.getItem("lx-layout") || ""); } catch {}
    // Coming from or going to the launcher: a soft crossfade in the console layouts
    // (gamepage-console.css @view-transition); Classic switches pages as it always has.
    const cxNav = (e) => { const vt = e.viewTransition; if (!vt || document.documentElement.classList.contains("gp-cx")) return; for (const p of [vt.ready, vt.finished, vt.updateCallbackDone]) p?.catch?.(() => {}); vt.skipTransition(); };
    addEventListener("pagereveal", cxNav);
    addEventListener("pageswap", cxNav);

    // The console's own top bar (as launcher/console.js top() draws it) and the game's name
    // beside its buttons, so this page matches the launcher's game page in Row / Tiles.
    // (shown only under html.gp-cx: gamepage-console.css)
    const svg = (d) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const SEARCH = svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>');
    const HOME = svg('<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>');
    const CHAT = svg('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>');
    const el = (tag, cls, attrs = {}, html = "") => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      for (const [k, val] of Object.entries(attrs)) if (val != null) e.setAttribute(k, val);
      if (html) e.innerHTML = html;
      return e;
    };
    const timeText = () => new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    function buildTop() {
      const S = globalThis.LauncherSocial, core = S?.core, boot = core?.boot;
      const tiles = document.documentElement.classList.contains("gp-cx-tiles");
      const icon = (name, fallback) => { try { return S.icon(name, 20).outerHTML; } catch { return fallback || ""; } };
      const round = (href, label, ic, extra = {}) => el("a", "cx-round", { href, "aria-label": label, title: label, ...extra }, ic);
      // (the same buttons, in the same order, as launcher.js navItems(), less Games and Social)
      const rounds = [];
      if (boot) {
        if (boot.streaming?.allowed) rounds.push(round("/#/streaming", "Streaming", icon("screenShare")));
        rounds.push(round("/#/tutorial", "Tutorial", icon("play")));
        rounds.push(round("/#/feedback", "Feedback", icon("megaphone")));
        rounds.push(round("/#/settings", "Settings", icon("settings")));
        if (boot.admin === "all" || boot.admin?.length) rounds.push(round("/#/admin", "Admin", icon("shield")));
        if (boot.site?.downloads) rounds.push(round(boot.site.downloads, "Downloads", icon("download"), { target: "_blank", rel: "noopener noreferrer" }));
        if (boot.site?.backups) rounds.push(round(boot.site.backups, "Backups", icon("globe"), { target: "_blank", rel: "noopener noreferrer" }));
      }
      const meName = boot?.me?.name || "";
      const me = el("a", "cx-me", { href: meName ? `/#/profile/${encodeURIComponent(meName)}` : "/#/library", "aria-label": "Your profile", title: "Your profile" });
      try { if (boot?.me) me.append(S.ui.helpers.avatar(boot.me, 36, core.shownStatus())); } catch {}
      if (!me.firstChild) me.append(el("span", "gpc-me-blank"));
      const clock = el("time", "cx-clock");
      clock.textContent = timeText();
      const bar = el("header", "cx-top gpc-top");
      if (tiles) {
        const name = el("span", "cx-me-name");
        name.textContent = boot?.me?.displayName || meName;
        bar.append(me,
          round("/#/library", "Home", icon("home", HOME)),
          round("/#/library/all", "My games", icon("search", SEARCH)),
          round("/#/social", "Social", icon("chat", CHAT)),
          ...rounds, el("span", "cx-grow"), name, clock);
      } else {
        const nav = el("nav", "cx-tabs");
        const games = el("a", "cx-tab on", { href: `/#/library/${here}`, "aria-current": "page" });
        games.textContent = "Games";
        const social = el("a", "cx-tab", { href: "/#/social" });
        social.textContent = "Social";
        nav.append(games, social);
        bar.append(nav, el("span", "cx-grow"), round("/#/library/all", "Game library", icon("search", SEARCH)), ...rounds, me, clock);
      }
      document.querySelector(".gpc-top")?.remove();
      document.body.prepend(bar);
    }
    // The game's name over its status line, beside PLAY (as on the launcher's game page).
    function buildName() {
      const action = document.querySelector(".gp-action");
      if (!action || action.querySelector(".gpc-info")) return;
      const info = el("div", "gpc-info");
      const name = el("div", "gpc-name");
      name.textContent = NAMES[here];
      info.append(name);
      const status = action.querySelector("#runtime-status");
      if (status) info.append(status);
      const firstBtn = action.querySelector(".gp-play, #load-game-file");
      (firstBtn ? [...action.querySelectorAll(".gp-play, #load-game-file")].pop() : action.firstChild)?.after(info);
    }
    const onReady = (fn) => (document.readyState === "loading" ? addEventListener("DOMContentLoaded", fn, { once: true }) : fn());
    // (the page's own console top bar and name: no longer drawn, the page is never seen)
    void buildName;
    setInterval(() => { for (const c of document.querySelectorAll(".gpc-top .cx-clock")) c.textContent = timeText(); }, 15_000);

    let tries = 0;
    const check = setInterval(() => {
      const core = globalThis.LauncherSocial?.core;
      if (core?.boot) {
        clearInterval(check);
        const l = core.pref("layout") || "classic";
        lookAs(l);
        try { localStorage.setItem("lx-layout", l); } catch {}
        void buildTop;
      } else if (++tries > 40) clearInterval(check);
    }, 250);
  }

  // ---- the look ----
  const CSS = `
#lx-load{position:fixed;inset:0;z-index:2147483600;background:var(--t-cover-bg, #04060b);color:var(--t-cover-text, #fff);overflow:hidden;font:500 14px Inter,"Segoe UI",system-ui,sans-serif;
  -webkit-font-smoothing:antialiased;user-select:none;cursor:progress;contain:strict}
#lx-load *{box-sizing:border-box}
#lx-load .ll-bg{position:absolute;inset:-8%;background:var(--t-cover-art-fallback, #0b1220) center/cover no-repeat;filter:blur(26px) saturate(1.35) brightness(.5);transform:scale(1.12);
  animation:ll-zoom 22s ease-in-out infinite alternate}
#lx-load .ll-bg.sharp{filter:saturate(1.15) brightness(.42);inset:0;transform:scale(1.06)}
#lx-load .ll-shade{position:absolute;inset:0;background:radial-gradient(120% 90% at 50% 45%,var(--t-color-04060b-alpha-0, rgba(4,6,11,0)) 0%,var(--t-color-04060b-alpha-0_55, rgba(4,6,11,.55)) 60%,var(--t-color-04060b-alpha-0_92, rgba(4,6,11,.92)) 100%),
  linear-gradient(0deg,var(--t-color-04060b-alpha-0_95, rgba(4,6,11,.95)) 0%,var(--t-color-04060b-alpha-0, rgba(4,6,11,0)) 40%)}
#lx-load .ll-sweep{position:absolute;inset:-50%;background:linear-gradient(115deg,transparent 42%,var(--t-color-ffffff-alpha-0_07, rgba(255,255,255,.07)) 49%,var(--t-color-8cbeff-alpha-0_12, rgba(140,190,255,.12)) 50%,var(--t-color-ffffff-alpha-0_07, rgba(255,255,255,.07)) 51%,transparent 58%);
  animation:ll-sweep 5.5s cubic-bezier(.45,0,.2,1) infinite;mix-blend-mode:screen}
#lx-load .ll-dust{position:absolute;inset:0;opacity:.55;background-image:
  radial-gradient(1.5px 1.5px at 12% 80%,var(--t-color-ffffff, #fff),transparent),radial-gradient(1px 1px at 27% 30%,var(--t-color-cfe4ff, #cfe4ff),transparent),radial-gradient(2px 2px at 44% 66%,var(--t-color-ffffff, #fff),transparent),
  radial-gradient(1px 1px at 61% 18%,var(--t-color-ffffff, #fff),transparent),radial-gradient(1.5px 1.5px at 76% 72%,var(--t-color-bcd8ff, #bcd8ff),transparent),radial-gradient(1px 1px at 88% 40%,var(--t-color-ffffff, #fff),transparent),
  radial-gradient(1px 1px at 6% 22%,var(--t-color-ffffff, #fff),transparent),radial-gradient(1.5px 1.5px at 53% 92%,var(--t-color-ffffff, #fff),transparent);background-size:100% 100%;
  animation:ll-dust 16s linear infinite}
#lx-load .ll-center{position:absolute;left:50%;top:46%;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:34px;width:min(720px,86vw)}
#lx-load .ll-logo{max-width:min(520px,72vw);max-height:min(220px,28vh);object-fit:contain;filter:drop-shadow(0 10px 40px var(--t-color-000000-alpha-0_65, rgba(0,0,0,.65)));
  opacity:0;animation:ll-rise .9s cubic-bezier(.2,.8,.2,1) .15s forwards,ll-breathe 4s ease-in-out 1.1s infinite}
#lx-load .ll-name{font-size:clamp(30px,5vw,56px);font-weight:800;letter-spacing:-.02em;text-align:center;line-height:1.05;text-shadow:0 6px 30px var(--t-color-000000-alpha-0_6, rgba(0,0,0,.6));
  opacity:0;animation:ll-rise .9s cubic-bezier(.2,.8,.2,1) .15s forwards,ll-breathe 4s ease-in-out 1.1s infinite}
#lx-load .ll-bar{position:relative;width:min(380px,64vw);height:4px;border-radius:calc(10px * var(--sq, 1));background:var(--t-color-ffffff-alpha-0_12, rgba(255,255,255,.12));overflow:hidden;
  opacity:0;animation:ll-fade .6s ease-out .45s forwards; corner-shape: round}
#lx-load .ll-fill{position:absolute;top:0;bottom:0;left:0;width:34%;border-radius:calc(10px * var(--sq, 1));background:linear-gradient(90deg,var(--t-color-ffffff-alpha-0, rgba(255,255,255,0)),var(--t-color-ffffff, #fff) 60%,var(--t-color-9ccaff, #9ccaff));
  box-shadow:0 0 14px var(--t-color-96c8ff-alpha-0_8, rgba(150,200,255,.8));animation:ll-run 1.5s cubic-bezier(.6,0,.3,1) infinite}
#lx-load .ll-bar.known .ll-fill{animation:none;left:0;width:var(--p,0%);background:linear-gradient(90deg,var(--t-color-7fb6ff, #7fb6ff),var(--t-color-ffffff, #fff));transition:width .4s ease-out}
#lx-load .ll-caption{height:18px;margin-top:-20px;font-size:13px;color:var(--t-color-ffffff-alpha-0_62, rgba(255,255,255,.62));text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;
  opacity:0;animation:ll-fade .6s ease-out .6s forwards}
#lx-load .ll-tip{min-height:20px;margin-top:-14px;max-width:min(560px,86vw);text-align:center;font-size:14px;color:var(--t-color-ffffff-alpha-0_62, rgba(255,255,255,.72))}
#lx-load .ll-brand{position:absolute;left:clamp(20px,4vw,56px);bottom:clamp(18px,4vh,44px);display:flex;align-items:center;gap:10px;font-size:12px;font-weight:800;letter-spacing:.24em;opacity:.9}
#lx-load .ll-brand img{width:26px;height:26px;border-radius:calc(7px * var(--sq, 1));box-shadow:0 0 22px var(--t-color-4696ff-alpha-0_55, rgba(70,150,255,.55))}
#lx-load .ll-side{position:absolute;right:clamp(20px,4vw,56px);bottom:clamp(18px,4vh,44px);display:flex;align-items:center;gap:12px;font-size:13px;color:var(--t-color-ffffff-alpha-0_75, rgba(255,255,255,.75))}
#lx-load .ll-ring{width:22px;height:22px;border-radius:50%; corner-shape: round;background:conic-gradient(from 0deg,var(--t-color-ffffff-alpha-0, rgba(255,255,255,0)),var(--t-color-ffffff, #fff));
  -webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 3px),var(--t-color-000000, #000) calc(100% - 3px));mask:radial-gradient(farthest-side,transparent calc(100% - 3px),var(--t-color-000000, #000) calc(100% - 3px));
  animation:ll-spin .9s linear infinite}
#lx-load .ll-skip{position:absolute;left:50%;bottom:clamp(18px,4vh,44px);transform:translateX(-50%);padding:9px 16px;border:0;border-radius:calc(10px * var(--sq, 1));background:var(--t-color-ffffff-alpha-0_12, rgba(255,255,255,.12));color:var(--t-color-ffffff, #fff);
  font:inherit;font-size:13px;cursor:pointer;opacity:0;pointer-events:none;transition:opacity .4s,background .2s;backdrop-filter:blur(10px)}
#lx-load .ll-skip.on{opacity:1;pointer-events:auto}
#lx-load .ll-skip:hover,#lx-load .ll-skip:focus-visible{background:var(--t-color-ffffff-alpha-0_22, rgba(255,255,255,.22));outline:none}
#lx-load.ll-in{animation:ll-fade .35s ease-out}
#lx-load.ll-launch{animation:ll-iris .38s cubic-bezier(.5,0,.2,1) both}
#lx-load.ll-out{animation:ll-out .75s cubic-bezier(.4,0,.2,1) forwards;pointer-events:none}
@keyframes ll-zoom{to{transform:scale(1.22) translate(-1.5%,-1%)}}
@keyframes ll-sweep{0%{transform:translateX(-35%)}60%,100%{transform:translateX(35%)}}
@keyframes ll-dust{from{background-position:0 0}to{background-position:0 -100vh}}
@keyframes ll-rise{from{opacity:0;transform:translateY(16px) scale(.96);filter:blur(10px) drop-shadow(0 10px 40px var(--t-color-000000-alpha-0_65, rgba(0,0,0,.65)))}to{opacity:1;transform:none}}
@keyframes ll-breathe{0%,100%{transform:none}50%{transform:translateY(-4px) scale(1.012)}}
@keyframes ll-fade{from{opacity:0}to{opacity:1}}
@keyframes ll-run{0%{left:-34%}100%{left:100%}}
@keyframes ll-spin{to{transform:rotate(1turn)}}
@keyframes ll-iris{from{clip-path:circle(0 at var(--x,50%) var(--y,50%))}to{clip-path:circle(150vmax at var(--x,50%) var(--y,50%))}}
@keyframes ll-out{0%{opacity:1;transform:none;filter:none}100%{opacity:0;transform:scale(1.06);filter:blur(8px)}}
@media (prefers-reduced-motion:reduce){#lx-load .ll-bg,#lx-load .ll-sweep,#lx-load .ll-dust,#lx-load .ll-logo,#lx-load .ll-name{animation:none;opacity:1}
  #lx-load.ll-launch{animation:ll-fade .2s}#lx-load.ll-out{animation:ll-fade .3s reverse forwards}}
`;
  function style() {
    if (document.getElementById("lx-load-css")) return;
    const s = document.createElement("style");
    s.id = "lx-load-css";
    s.textContent = CSS;
    (document.head || document.documentElement).append(s);
  }
  // ---- tips: short, from each game's own controls and rules; one at a time, every 6 s ----
  const MINE = ["Press F3 to see where you are.", "Shift while placing lets you build on chests and crafting tables.", "Water stops fall damage.", "A bed sets where you come back.", "Torches stop monsters appearing nearby.", "Don't dig straight down."];
  const FREDDY = ["Power drains faster with doors shut and lights on.", "Only check the cameras when you need to.", "Listen: sounds tell you who is close.", "Learn where each one comes from.", "Stay calm. Panic wastes time."];
  const BIRDS = ["Aim at the supports, not the pigs.", "Click again while flying to use a bird's power.", "Glass breaks easily, stone doesn't.", "Leftover birds add to your score.", "A lower, flatter shot often hits harder."];
  const TIPS = {
    minecraft: MINE, horizon: MINE,
    terraria: ["Build a house so townspeople can move in.", "Break pots underground for coins and potions.", "Life Crystals raise your health.", "Torches and campfires make exploring safer.", "A grappling hook saves a lot of falls."],
    stardew: ["Water your crops every morning.", "Check the TV for tomorrow's weather and your luck.", "Talk to villagers to make friends.", "Go to bed before 2 AM.", "Gifts people love count for much more."],
    gettingoverit: ["Move slowly. Small swings are easier to control.", "Push down with the hammer to jump.", "Hook the hammer over ledges and pull.", "A fall is part of the game.", "Take a breath before a hard part."],
    amongus: ["Watch who stands near vents.", "Fake tasks don't move the task bar.", "Say where you were and what you saw.", "Stay in groups if you feel unsafe.", "Report a body when you find one."],
    stickfight: ["Block just before a hit lands.", "Throw your gun when it's empty.", "Jump twice off walls to get back up.", "Grab weapons as they drop.", "Watch the map: the floor often moves."],
    btd6: ["Cover the track where it bends back on itself.", "Camo bloons need towers that can see them.", "Lead bloons need explosions or hot attacks.", "Save for a strong upgrade instead of many weak towers.", "Bananas pay off if you buy them early."],
    brotato: ["Pick weapons of the same class for set bonuses.", "Walk through materials to collect them.", "Standing still gets you surrounded.", "Lock a shop item to keep it for later.", "Some characters change which stats matter."],
    balatro: ["Interest pays $1 for every $5 you hold.", "Order your jokers: multipliers work best at the end.", "Skipping a blind gives a tag.", "A smaller deck draws your good cards more often.", "Read the boss blind before you play."],
    landlord: ["Skip a symbol if it doesn't help.", "Symbols that boost each other beat single big ones.", "Rent goes up each time.", "Removal tokens clear weak symbols.", "Items can turn a small combo into a big one."],
    guitarhero: ["Add songs with the Songs button before you start.", "On a keyboard, D F J K L are the five frets.", "If notes feel early or late, run the calibration.", "Start on an easier difficulty.", "A chart folder needs its audio files too."],
    domekeeper: ["Head back before the next wave.", "Dig a clean path so hauling is quick.", "Upgrade your drill early.", "Carrying more slows you down.", "Listen for the wave warning."],
    cookieclicker: ["Click golden cookies.", "Buy the building with the best cookies per second for its price.", "Upgrades often beat more buildings.", "Cookies keep coming while the game is open.", "Check the achievements for goals."],
    escapists2: ["Follow the routine or guards get suspicious.", "Hide contraband in your desk or toilet.", "Build strength and fitness at the gym.", "Jobs pay money for supplies.", "Favors make inmates like you."],
    peak: ["Rest before your stamina runs out on a climb.", "Share food with your group.", "Injuries shrink your stamina bar.", "Help friends up ledges.", "Save climbing gear for the hard parts."],
    henrystickmin: ["Every wrong choice has its own scene.", "Fails are worth seeing.", "Endings can change the next story.", "Look for the hidden achievements."],
    gardendless: ["Plant sun makers first.", "Keep a wall in front of your shooters.", "Collect sun quickly.", "Save an instant plant for emergencies."],
    angrybirds: BIRDS, angrybirdsspace: BIRDS, angrybirdsstarwars: BIRDS, angrybirdsstarwars2: BIRDS,
    angrybirdsgo: ["Pull far back for a fast start.", "Steer smoothly: sharp turns lose speed.", "Save the special power for a straight.", "Collect coins on the track."],
    badpiggies: ["Put the pig in before you press play.", "A wide base keeps a cart from tipping.", "Tap a fan or rocket to switch it on.", "Collect the star boxes along the way."],
    fnaf1: FREDDY, fnaf2: ["Wind the music box often.", "The mask fools most of them.", "Use the flashlight for the hallway.", "Check the vents.", "Keep a steady routine."], fnaf3: ["Reboot broken systems quickly.", "Use sound to lure him away.", "Phantoms can't kill you, but they cause trouble.", "Check the vents too."],
    fnaf4: ["Hold still and listen at each door.", "If you hear breathing, close the door.", "Check the closet and the bed.", "Headphones help."], fnaf4he: ["Hold still and listen at each door.", "If you hear breathing, close the door.", "Check the closet and the bed."],
    fnafsl: FREDDY, fnafucn: ["Start with a few characters and add more.", "Learn one mechanic at a time.", "Watch your temperature and power.", "Death coins can stop one attacker."], fnafworld: ["Mix your party's abilities.", "Buy chips and bytes for boosts.", "Save at save points."],
  };
  const tipFor = (id) => {
    const list = TIPS[id];
    if (!list) return () => "";
    let i = Math.floor(Math.random() * list.length);
    // (now and then, a line that isn't about the game: a breadcrumb for the secret hunt, server/hunt.js)
    return () => (Math.random() < 0.06 ? "Some codes are older than this site. Up, up, down, down..." : list[i++ % list.length]);
  };
  let tipTimer = 0;
  const make = (tag, cls, attrs) => { const n = document.createElement(tag); if (cls) n.className = cls; if (attrs) Object.assign(n, attrs); return n; };

  let box = null, caption = null, bar = null, skip = null;
  let shownAt = 0, gameId = "", watching = 0, skipTimer = 0, capTimer = 0;

  function build(id, name) {
    style();
    const root = make("div", "", { id: "lx-load" });
    root.setAttribute("role", "status");
    root.setAttribute("aria-label", `Loading ${name}`);
    const bg = make("div", "ll-bg");
    if (!NO_PICTURE.has(id)) {
      // The banner, sharp if it loads quickly, else it fades in blurred.
      const img = new Image();
      img.onload = () => { bg.style.backgroundImage = `url("${img.src}")`; };
      img.src = `/launcher/art/${id}-hero.webp${v(id)}`;
    } else bg.style.background = "radial-gradient(120% 90% at 30% 20%, #2b5d2a, #0b1610 70%)";
    let title;
    if (!NO_LOGO.has(id) && !NO_PICTURE.has(id)) {
      title = make("img", "ll-logo", { alt: name, decoding: "async" });
      title.onerror = () => title.replaceWith(make("div", "ll-name", { textContent: name }));
      title.src = `/launcher/logos/${id}.webp${v(id)}`;
    } else title = make("div", "ll-name", { textContent: name });
    bar = make("div", "ll-bar");
    bar.append(make("div", "ll-fill"));
    caption = make("div", "ll-caption");
    const center = make("div", "ll-center");
    const tip = make("div", "ll-tip");
    const next = tipFor(id);
    tip.textContent = next();
    clearInterval(tipTimer);
    tipTimer = setInterval(() => { if (!tip.isConnected) { clearInterval(tipTimer); return; } tip.textContent = next(); }, 6000);
    center.append(title, bar, caption, tip);
    const brand = make("div", "ll-brand");
    const mark = make("img", "", { alt: "", src: "/mcweb-icon.svg" });
    brand.append(mark, document.createTextNode("LAUNCHER"));
    const side = make("div", "ll-side");
    side.append(make("span", "", { textContent: `Starting ${name}` }), make("div", "ll-ring"));
    skip = make("button", "ll-skip", { type: "button", textContent: "Taking a while? Show the game" });
    skip.addEventListener("click", () => hide("skip"));
    root.append(bg, make("div", "ll-shade"), make("div", "ll-dust"), make("div", "ll-sweep"), center, brand, side, skip);
    return root;
  }

  /**
   * Covers the screen for game `id`.
   * opts.launch: {x, y} where the iris opens from (the launcher's PLAY);
   * opts.carry: the launcher already showed it (seamless: no entrance).
   */
  function show(id = here, opts = {}) {
    if (!id || !(id in NAMES)) return;
    if (box?.isConnected && gameId === id && !box.classList.contains("ll-out")) return;
    box?.remove();
    gameId = id;
    box = build(id, NAMES[id]);
    if (opts.launch) {
      box.classList.add("ll-launch");
      box.style.setProperty("--x", `${opts.launch.x}px`);
      box.style.setProperty("--y", `${opts.launch.y}px`);
    } else if (!opts.carry) box.classList.add("ll-in");
    if (opts.carry) {
      // The logo and bar are already up from the launcher: no second entrance.
      for (const n of box.querySelectorAll(".ll-logo, .ll-name, .ll-bar, .ll-caption")) n.style.animationDelay = "0s, 0s", n.style.opacity = "1";
      for (const n of box.querySelectorAll(".ll-logo, .ll-name")) n.style.animation = "ll-breathe 4s ease-in-out infinite";
    }
    (document.body || document.documentElement).append(box);
    shownAt = performance.now();
    clearTimeout(skipTimer);
    skipTimer = setTimeout(() => skip?.classList.add("on"), 8000);
    clearInterval(capTimer);
    capTimer = setInterval(paintCaption, 250);
    if (onGamePage) startWatch();
  }

  function hide(why) {
    clearTimeout(skipTimer);
    clearInterval(capTimer);
    stopWatch();
    const el = box;
    box = null;
    if (!el?.isConnected) return;
    if (why === "quit" || why === "error") { el.remove(); return; }
    el.classList.remove("ll-in", "ll-launch");
    el.classList.add("ll-out");
    setTimeout(() => el.remove(), 800);
    // The game gets the keyboard straight away.
    const f = target()?.frame;
    try { f?.focus(); f?.contentWindow?.focus(); } catch {}
  }

  // ---- what the page says it's doing, under the bar ----
  const BORING = /ready to play|^game:|^installed|press play|^$/i;
  function paintCaption() {
    if (!box || !caption) return;
    let text = "", pct = null;
    const t = target();
    try {
      const inner = t?.doc?.getElementById("status");
      if (inner?.textContent && !/^error/i.test(inner.textContent)) text = inner.textContent.trim();
    } catch {}
    const label = document.getElementById("runtime-progress-label");
    const prog = document.getElementById("runtime-progress");
    const fill = document.getElementById("runtime-progress-bar");
    if (!text && label && !label.hidden) text = label.textContent.trim();
    if (!text) { const s = document.getElementById("runtime-status"); if (s && s.dataset.state !== "accepted") text = s.textContent.trim(); }
    if (prog && !prog.hidden && fill?.style.width) pct = parseFloat(fill.style.width);
    if (BORING.test(text)) text = "";
    caption.textContent = text.length > 90 ? text.slice(0, 88) + "…" : text;
    bar.classList.toggle("known", pct != null && pct > 0 && pct < 100);
    if (pct != null) bar.style.setProperty("--p", `${pct}%`);
  }

  // ---- is the game showing yet? ----
  /** The game's frame (a visible same-origin iframe), its document, and its biggest canvas. */
  function target() {
    let best = null;
    const frames = [...document.querySelectorAll("iframe")].filter((f) => {
      const r = f.getBoundingClientRect();
      return r.width > 80 && r.height > 80 && !f.closest("[hidden]");
    });
    const docs = [];
    for (const f of frames) {
      try { if (f.contentDocument) docs.push([f, f.contentDocument]); } catch {}
    }
    if (!docs.length) docs.push([null, document]);
    for (const [frame, doc] of docs) {
      for (const c of canvases(doc)) {
        if (box && box.contains(c)) continue;
        const r = c.getBoundingClientRect();
        const area = r.width * r.height;
        if (area < 4000 || c.width < 16 || c.height < 16) continue;
        if (!best || area > best.area) best = { frame, doc, canvas: c, area };
      }
      if (!best) best = { frame, doc, canvas: null, area: 0 };
    }
    return best;
  }
  /** Every canvas in a document, inside open shadow roots and one level of nested frames too. */
  function canvases(doc, depth = 0) {
    const out = [];
    const walk = (root) => {
      for (const c of root.querySelectorAll("canvas")) out.push(c);
      for (const host of root.querySelectorAll("*")) if (host.shadowRoot) walk(host.shadowRoot);
    };
    try { walk(doc); } catch {}
    if (depth < 1) for (const f of doc.querySelectorAll("iframe")) { try { if (f.contentDocument) out.push(...canvases(f.contentDocument, depth + 1)); } catch {} }
    return out;
  }
  // (96 x 54: fine enough to see a menu's small text and buttons on a plain background)
  const PW = 96, PH = 54;
  const probe = document.createElement("canvas");
  probe.width = PW;
  probe.height = PH;
  const pctx = probe.getContext("2d", { willReadFrequently: true });
  // How long a game may stay covered once it's running, at most. A cover that never goes is
  // far worse than a second of an engine's splash: simple menus (Luck be a Landlord's: one
  // dark colour and some text) can look like a loading screen to the checks below.
  // (Minecraft and Henry Stickmin really do sit on a blank or loading screen for a long time)
  const MAX_COVER = { minecraft: 90_000, horizon: 90_000, henrystickmin: 60_000 };
  const MAX_COVER_DEFAULT = 15_000;
  /**
   * "rich" (a real picture), "plain" (mostly one colour, but not black, white or a known
   * loading colour: a simple menu), "flat" (black, white or a loading colour fills it),
   * "sparse" (black or white with a little on it), or "unknown" (can't be read).
   */
  function look(canvas) {
    return new Promise((resolve) => {
      const win = canvas.ownerDocument.defaultView || window;
      // (WebGL may clear its picture after each frame: read it inside one)
      win.requestAnimationFrame(() => {
        try {
          pctx.clearRect(0, 0, PW, PH);
          pctx.drawImage(canvas, 0, 0, PW, PH);
          const px = pctx.getImageData(0, 0, PW, PH).data;
          const counts = new Map();
          let seen = 0, top = 0, topKey = 0;
          for (let i = 0; i < px.length; i += 4) {
            if (px[i + 3] < 16) continue;
            seen++;
            const key = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
            const n = (counts.get(key) || 0) + 1;
            counts.set(key, n);
            if (n > top) { top = n; topKey = key; }
          }
          if (seen < 400) return resolve("unknown");
          const share = top / seen;
          const rgb = [((topKey >> 8) & 15) * 17, ((topKey >> 4) & 15) * 17, (topKey & 15) * 17];
          const loadingColour = (LOADING_COLOURS[gameId] || []).some((c) => c.every((x, k) => Math.abs(x - rgb[k]) < 40));
          if (loadingColour && share > 0.4) return resolve("flat");
          // (how many colours take up a real part of the picture, not just a stray pixel or two)
          let real = 0;
          for (const n of counts.values()) if (n >= 3) real++;
          if ((real >= 8 && share < 0.92) || (real >= 4 && share < 0.75)) return resolve("rich");
          // (the main colour's real average, not its rounded bucket)
          let r = 0, g = 0, b = 0, n = 0;
          for (let i = 0; i < px.length; i += 4) {
            if (px[i + 3] < 16 || (((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4)) !== topKey) continue;
            r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
          }
          const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / Math.max(1, n);
          // A coloured screen (not black, white or a dark grey: Unity's loading background is
          // #231f20) is a simple menu. Black or white with something on it (white text on black)
          // is "sparse": likely a menu, possibly a splash logo. Nothing on it at all: "flat".
          if (lum >= 36 && lum <= 235) return resolve("plain");
          resolve(real >= 2 && share < 0.985 ? "sparse" : "flat");
        } catch { resolve("unknown"); }
      });
      setTimeout(() => resolve("unknown"), 1000); // (a hidden tab draws nothing)
    });
  }

  let activeSince = 0, richSince = 0, plainSince = 0, sparseSince = 0, unknownSince = 0, noCanvasSince = 0, said = false;
  function startWatch() {
    stopWatch();
    activeSince = richSince = plainSince = sparseSince = unknownSince = noCanvasSince = 0;
    said = false;
    const tick = async () => {
      if (!box || box.classList.contains("ll-out")) return;
      const now = performance.now();
      const active = document.body?.dataset.gameActive === "true";
      if (said) return done(now);
      if (!active) {
        activeSince = 0;
        // PLAY didn't start the game (an error on the page): show the page.
        const st = document.getElementById("runtime-status");
        if (st?.dataset.state === "locked" && now - shownAt > 600) return hide("error");
        if (now - shownAt > 240_000) return hide("error");
        return;
      }
      activeSince ||= now;
      if (now - activeSince > (MAX_COVER[gameId] || MAX_COVER_DEFAULT)) return done(now);
      const t = target();
      if (!t?.canvas) {
        noCanvasSince ||= now;
        // A game drawn without a canvas (or not found): once its page has loaded, a moment more.
        const loaded = !t?.doc || t.doc.readyState === "complete";
        if (loaded && now - noCanvasSince > 9000) return done(now);
        return;
      }
      noCanvasSince = 0;
      const seen = await look(t.canvas);
      const after = performance.now();
      if (seen !== "rich") richSince = 0;
      if (seen !== "plain") plainSince = 0;
      if (seen !== "sparse") sparseSince = 0;
      if (seen !== "unknown") unknownSince = 0;
      if (seen === "rich") { richSince ||= after; if (after - richSince > 350) return done(after); }
      else if (seen === "plain") { plainSince ||= after; if (after - plainSince > 1100) return done(after); }
      else if (seen === "sparse") { sparseSince ||= after; if (after - sparseSince > 3500) return done(after); }
      else if (seen === "unknown") { unknownSince ||= after; if (after - unknownSince > 2500) return done(after); }
    };
    watching = setInterval(tick, 180);
  }
  function stopWatch() { clearInterval(watching); watching = 0; }
  function done(now) {
    // (never just a flash: at least a moment on screen)
    const wait = Math.max(0, 400 - (now - shownAt));
    stopWatch();
    setTimeout(() => hide("ready"), wait);
  }

  /** The game says it's on its menu now. */
  function ready() { if (box) { said = true; if (!watching) done(performance.now()); } }
  addEventListener("message", (e) => { if (e.origin === location.origin && e.data === "launcher:ready") ready(); });

  /**
   * From the launcher: cover the screen with this game's loading screen
   * (opening out from `from`, an element or {x, y}), then go to `href`.
   */
  function launch(id, href, from) {
    let at = null;
    if (from?.getBoundingClientRect) { const r = from.getBoundingClientRect(); at = { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
    else if (from && typeof from.x === "number") at = from;
    show(id, { launch: at || { x: innerWidth / 2, y: innerHeight / 2 } });
    try { sessionStorage.setItem(LAUNCH_KEY, JSON.stringify({ id, at: Date.now() })); } catch {}
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // (the game page is fetched while the cover opens, so going there costs no extra wait)
    try { const l = document.createElement("link"); l.rel = "prefetch"; l.href = href; document.head.append(l); } catch {}
    setTimeout(() => location.assign(href), calm ? 60 : 380);
  }

  globalThis.LauncherLoading = Object.freeze({ show, hide, ready, launch, names: NAMES });

  if (!onGamePage) return;

  // ---- the page's own look per mode ----
  const MODE_CSS = `
html.gp-direct,html.gp-direct body{background:var(--t-color-04060b, #04060b)!important}
html.gp-direct main.site,html.gp-direct .gpc-top,html.gp-direct .ls-fab,html.gp-direct .gp-drop{visibility:hidden!important;pointer-events:none!important}
html.gp-direct main.site{position:fixed!important;inset:0!important;overflow:hidden!important}
html.gp-direct body{overflow:hidden!important}
html.gp-bg *{animation:none!important;transition:none!important}
#gp-leave{position:fixed;inset:0;z-index:2147483601;background:var(--t-color-04060b, #04060b);animation:ll-fade .18s ease-out}
#gp-fs{position:fixed;top:14px;left:50%;z-index:2147483000;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:8px 14px 8px 11px;border:1px solid var(--t-color-ffffff-alpha-0_18, rgba(255,255,255,.18));
  border-radius:calc(10px * var(--sq, 1));background:var(--t-color-0a0e16-alpha-0_72, rgba(10,14,22,.72));color:var(--t-color-ffffff, #fff);font:600 13px Inter,"Segoe UI",system-ui,sans-serif;cursor:pointer;backdrop-filter:blur(10px);
  box-shadow:0 8px 30px var(--t-color-000000-alpha-0_45, rgba(0,0,0,.45));opacity:1;transition:opacity .5s,transform .25s}
#gp-fs.dim{opacity:.32}#gp-fs:hover,#gp-fs:focus-visible{opacity:1;outline:none;transform:translateX(-50%) translateY(1px)}
#gp-fs[hidden]{display:none}
`;
  const OPTIONS_CSS = `
html.gp-options,html.gp-options body{background:transparent!important;min-height:0!important;overflow:hidden!important}
html.gp-options body{margin:0!important}
html.gp-options .mc-top,html.gp-options .hero,html.gp-options .gp-side,html.gp-options .step-get,html.gp-options .site-footer,html.gp-options .lx-banner,
html.gp-options .gpc-top,html.gp-options .ls-fab,html.gp-options .ls-overlay,html.gp-options .ls-toasts,html.gp-options .gp-drop,html.gp-options .step-n,html.gp-options #update-needed,html.gp-options .gp-host-note,html.gp-options .step-board,html.gp-options .step-cookie-board{display:none!important}
html.gp-options main.site,html.gp-options .site-shell,html.gp-options .gp-layout,html.gp-options .mc-steps{display:block!important;max-width:none!important;width:auto!important;margin:0!important;padding:0!important;
  background:none!important;border:0!important;box-shadow:none!important;min-height:0!important;animation:none!important;transform:none!important;opacity:1!important}
html.gp-options .site::before,html.gp-options .site::after,html.gp-options body::before,html.gp-options body::after,html.gp-options .gp-layout::before,html.gp-options .gp-layout::after,
html.gp-options .panel::before,html.gp-options .panel::after{display:none!important}
html.gp-options .panel{margin:0 0 10px!important;padding:16px 18px!important;border-radius:calc(12px * var(--sq, 1))!important;background:var(--t-options-surface, #171e29)!important;border:1px solid var(--t-options-border, rgba(255,255,255,.07))!important;
  box-shadow:inset 0 1px 0 var(--t-options-highlight, rgba(255,255,255,.03))!important;animation:none!important;opacity:1!important;transform:none!important;backdrop-filter:none!important}
html.gp-options .panel:last-child{margin-bottom:0!important}
html.gp-options .panel h2{margin:0 0 10px!important;font-size:11.5px!important;font-weight:750!important;letter-spacing:.09em!important;text-transform:uppercase!important;color:var(--t-options-heading, #8394a8)!important;gap:8px!important}
html.gp-options .panel h2 svg{width:14px;height:14px}
html.gp-options .panel,html.gp-options .panel p,html.gp-options .panel li{font-size:14px!important;line-height:1.55!important}
html.gp-options .panel p,html.gp-options .panel li{color:var(--t-options-text, #c3cdd8)}
html.gp-options .panel .fine-print{font-size:13px!important;color:var(--t-options-text-dim, #8d9aab)!important}
html.gp-options .panel > :first-child + p{margin-top:0!important}
html.gp-options .panel ol{margin:4px 0 0!important}
html.gp-options .panel ol > li{margin:0 0 8px!important}
html.gp-options .panel kbd{font-size:11.5px}
html.gp-options .fold-panel{padding:0!important}
html.gp-options .fold-panel > summary{margin:0!important;padding:14px 18px!important;border-radius:calc(12px * var(--sq, 1))!important;font-size:14px!important;font-weight:650!important;color:var(--t-options-text, #c3cdd8)!important;box-shadow:none!important}
html.gp-options .fold-panel > summary:hover{background:var(--t-options-highlight, rgba(255,255,255,.03))!important;color:var(--t-color-ffffff, #fff)!important}
html.gp-options .fold-panel[open] > summary{border-radius:calc(12px * var(--sq, 1)) calc(12px * var(--sq, 1)) 0 0!important;border-bottom:1px solid var(--t-options-divider, rgba(255,255,255,.06))!important;margin-bottom:12px!important}
html.gp-options .fold-panel > :not(summary){margin-left:18px!important;margin-right:18px!important}
html.gp-options .fold-panel[open]{padding-bottom:16px!important}
html.gp-options .mc-button{min-height:0!important;padding:8px 14px!important;border-radius:calc(8px * var(--sq, 1))!important;font-size:13px!important;font-weight:700!important;letter-spacing:.02em!important;
  background:var(--t-options-button, #2a3445)!important;color:var(--t-options-button-text, #e8eef5)!important;border:0!important;box-shadow:inset 0 1px 0 var(--t-options-divider, rgba(255,255,255,.06))!important;text-shadow:none!important;transform:none!important}
html.gp-options .mc-button::after{display:none!important}
html.gp-options .mc-button:hover:not(:disabled){background:var(--t-options-button-hover, #344155)!important}
html.gp-options .mc-button:focus-visible{box-shadow:0 0 0 2px var(--t-accent, #66c0f4)!important}
html.gp-options .mc-button-green{background:var(--t-options-play, #3d7a1c)!important}
html.gp-options .mc-button-green:hover:not(:disabled){background:var(--t-options-play-hover, #46891f)!important}
html.gp-options *{animation-duration:0s!important}
`;
  const addCss = (text, id) => { const s = document.createElement("style"); s.id = id; s.textContent = text; (document.head || document.documentElement).append(s); };
  addCss(MODE_CSS, "gp-mode-css");
  if (MODE === "options") {
    addCss(OPTIONS_CSS, "gp-options-css");
    // The launcher sizes its panel to the page: tell it the height as it changes.
    const tellSize = () => { try { parent.postMessage({ t: "lx-options-size", id: here, h: Math.ceil(document.querySelector(".mc-steps")?.getBoundingClientRect().height || document.body.scrollHeight) }, location.origin); } catch {} };
    // (the pages' notes name their own LOAD GAME FILE button: in the launcher it's the "Load game file" link)
    const words = () => { for (const el of document.querySelectorAll(".mc-steps strong")) if (el.textContent.trim() === "LOAD GAME FILE") el.textContent = "Load game file"; };
    const go = () => { words(); new ResizeObserver(tellSize).observe(document.body); tellSize(); };
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", go); else go();
    // (links on the page open in the launcher's tab, not in the panel)
    addEventListener("click", (e) => { const a = e.target.closest?.("a[href]"); if (a && !a.target && new URL(a.href).origin === location.origin && !a.hash.startsWith("#") ) { e.preventDefault(); top.location.assign(a.href); } }, true);
  }
  if (MODE !== "play") return;

  // ---- play: the game and nothing else ----
  // Back to the launcher: this game's page there in Classic, the console home (this game
  // picked) in Row / Tiles. `note` is said there (why the game couldn't start, or stopped).
  const consoleLayout = () => {
    let l = "";
    try { l = globalThis.LauncherSocial?.core?.pref?.("layout") || ""; } catch {}
    if (!l) { try { l = localStorage.getItem("lx-layout") || ""; } catch {} }
    return l === "row" || l === "tiles";
  };
  let leaving = false;
  function leave(note) {
    if (leaving) return;
    leaving = true;
    if (!document.getElementById("gp-leave")) (document.body || document.documentElement).append(make("div", "", { id: "gp-leave" }));
    try { if (note) sessionStorage.setItem("lx-game-note", JSON.stringify({ id: here, text: note, at: Date.now() })); } catch {}
    if (consoleLayout()) {
      const key = /^fnaf/.test(here) ? "fnaf-collection" : /^angrybirds|^badpiggies$/.test(here) ? "angrybirds-collection" : here === "minecraft" || here === "horizon" ? "minecraft-editions" : here;
      try { localStorage.setItem("lx-console-sel", key); } catch {}
      location.replace("/#/library");
    } else location.replace(`/#/library/${here}`);
  }
  // Old links to a page's install or space tools now go to the launcher's own.
  if (location.hash === "#install" || location.hash === "#free-space") {
    try { sessionStorage.setItem("lx-game-ask", JSON.stringify({ id: here, what: location.hash.slice(1), at: Date.now() })); } catch {}
    leaving = true;
    location.replace(`/#/library/${here}`);
    return;
  }
  let carried = false;
  try {
    const l = JSON.parse(sessionStorage.getItem(LAUNCH_KEY) || "null");
    sessionStorage.removeItem(LAUNCH_KEY);
    carried = !!l && l.id === here && Date.now() - l.at < 15_000;
  } catch {}
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  show(here, { carry: carried });
  const status = () => document.getElementById("runtime-status");
  const saidText = () => (status()?.textContent || "").trim();
  // PLAY is pressed as soon as the page has it ready (the install found, the account in).
  const t0 = performance.now();
  const press = setInterval(() => {
    if (leaving) return clearInterval(press);
    const b = document.querySelector("button.gp-play");
    const ok = b && !b.disabled && !b.hidden && !b.closest("[hidden]");
    if (ok) { clearInterval(press); b.click(); return; }
    // Not installed in this browser, an update needed, signed out…: back to the launcher, which says why.
    const locked = [...document.documentElement.classList].some((c) => /-locked$/.test(c)) && !document.documentElement.classList.contains("gp-checking");
    const t = performance.now() - t0;
    if ((locked && t > 2500) || t > 30_000) {
      clearInterval(press);
      const text = saidText();
      leave(/not loaded|not installed|no game|load the game|choose|pick/i.test(text) || !text ? `${NAMES[here]} isn't installed in this browser yet.` : text);
    }
  }, 120);
  const failed = () => status()?.dataset.state === "locked";
  // The game stopped: quit (back to the launcher), or it failed (the launcher says why).
  const watchBody = () => {
    let was = document.body.dataset.gameActive === "true";
    new MutationObserver(() => {
      const now = document.body.dataset.gameActive === "true";
      if (was && !now) {
        if (box) hide("quit");
        if (!document.getElementById("gp-leave")) document.body.append(make("div", "", { id: "gp-leave" }));
        setTimeout(() => leave(failed() ? saidText() : null), 150);
      }
      if (!was && now) fsSoon();
      was = now;
      fsPaint();
    }).observe(document.body, { attributes: true, attributeFilter: ["data-game-active"] });
  };
  if (document.body) watchBody(); else document.addEventListener("DOMContentLoaded", watchBody);
  addEventListener("pageshow", (e) => { if (e.persisted) { document.getElementById("gp-leave")?.remove(); leaving = false; } });

  // ---- full screen ----
  // A browser only goes full screen from a click on this page, and PLAY was pressed by the
  // script, so the game starts in the window. One click on this button fixes that.
  let fs = null, fsDim = 0;
  function fsPaint() {
    if (!fs) return;
    const active = document.body?.dataset.gameActive === "true";
    fs.hidden = !active || !!document.fullscreenElement || !!box || !document.documentElement.requestFullscreen;
  }
  function fsSoon() {
    if (!fs) {
      fs = make("button", "", { id: "gp-fs", type: "button", hidden: true, title: "Full screen (hold Esc to leave)" });
      fs.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>Full screen';
      fs.addEventListener("click", async () => {
        try { await document.documentElement.requestFullscreen({ navigationUI: "hide" }); navigator.keyboard?.lock?.(["Escape"]).catch(() => {}); } catch {}
        fsPaint();
        const f = target()?.frame;
        try { f?.focus(); f?.contentWindow?.focus(); } catch {}
      });
      document.body.append(fs);
      document.addEventListener("fullscreenchange", fsPaint);
      setInterval(fsPaint, 500);
    }
    clearTimeout(fsDim);
    fs.classList.remove("dim");
    fsDim = setTimeout(() => fs.classList.add("dim"), 6000);
    fsPaint();
  }
})();
