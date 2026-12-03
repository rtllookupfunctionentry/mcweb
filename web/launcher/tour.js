// The site tour: shown once to everyone after this update, and to every new account the first
// time it signs in. Two tracks:
//   - "full" (accounts made in the last few days): the whole site, step by step;
//   - "new" (older accounts): what changed and what's easy to miss.
// Seen-ness lives in the account's prefs (tour: "1"), so it shows once per person, not per
// browser; localStorage keeps it from flashing up again before the prefs arrive.
// Each step is a picture on the left (made of the site's own parts, animated) and words on the
// right, with Back / Next, dots, the keyboard (arrows, Esc) and a controller (focus moves, B skips).
// Layout, colour theme and display name can be chosen right inside it; they save to the account.
(() => {
  // ("2": shown again to everyone for the console update: Home first, widgets, trophy grades,
  // profile showcase, on-screen keyboard, console alerts and menu sounds, rounder corners)
  const TOUR_VERSION = "4";
  const LOCAL_KEY = "lx-tour-seen";
  const NEW_ACCOUNT_MS = 3 * 86400e3;
  // (the layout poll answered on this browser: launcher.js checks the same key)
  const POLL_KEY = "lx-layout-poll";

  globalThis.LauncherTour = (d) => {
    const { h, S, core } = d;
    const icon = (n, s = 18) => S.icon(n, s);
    const html = document.documentElement;
    const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    const EASE = "cubic-bezier(.2,.8,.2,1)";
    let open = false, timer = 0;

    const seen = () => {
      if (core.pref("tour") === TOUR_VERSION) return true;
      try { return localStorage.getItem(LOCAL_KEY) === TOUR_VERSION; } catch { return false; }
    };
    const markSeen = () => {
      try { localStorage.setItem(LOCAL_KEY, TOUR_VERSION); } catch {}
      core.setPrefs({ tour: TOUR_VERSION }).catch(() => {});
    };
    const trackFor = () => {
      const made = Number(core.boot?.me?.created) || 0;
      return made && Date.now() - made < NEW_ACCOUNT_MS ? "full" : "new";
    };

    // ---- small pieces for the pictures ----
    const bubble = (name, cls = "") => h("span.tr-bub" + cls, null, icon(name, 20));
    const games = () => (core.boot?.games || []).filter((g) => g.path).slice(0, 6);
    const tile = (g, i) => h("span.tr-tile", { style: `--i: ${i}` }, d.artFor(g, "icon"));
    const firstName = () => (core.boot?.me?.displayName || core.boot?.me?.name || "there");
    const PALETTES = [["deepblue", "Deep Blue"], ["aurora", "Aurora"], ["midnight", "Midnight"], ["sunset", "Sunset"], ["ocean", "Ocean Depths"],
      ["ember", "Ember"], ["forest", "Forest"], ["rose", "Rose Quartz"], ["mono", "Monochrome"], ["accent", "Custom Color"],
      ["starfield", "Starfield"], ["nebula", "Nebula"], ["horizon", "Grid Horizon"], ["bokeh", "Bokeh"], ["timeofday", "Time of Day"]];
    const palPrev = (k) => h("span.lx-theme-prev.lx-pal-prev", { "aria-hidden": "true", "data-theme": k }, h("i.sky"), h("i.glow"), h("i.card"), h("i.chip"));
    const layoutPrev = (k) => h("span.lx-theme-prev.lx-layout-prev.l-" + k, { "aria-hidden": "true" },
      ...(k === "classic" ? [h("i.bar"), h("i.side"), h("i.card"), h("i.card")]
        : k === "row" ? [h("i.bg"), h("i.t"), h("i.t"), h("i.t"), h("i.t"), h("i.t"), h("i.name"), h("i.go")]
          : [h("i.bg"), h("i.big"), h("i.s"), h("i.s"), h("i.s"), h("i.s"), h("i.s"), h("i.s")]));
    const point = (ic, title, text) => h("li.tr-pt", null, h("span.tr-pt-ic", null, icon(ic, 16)), h("div", null, h("b", { text: title }), h("span", { text })));
    const points = (...p) => h("ul.tr-pts", null, ...p);
    const where = (...parts) => h("p.tr-where", null, icon("chevronRight", 14), ...parts);
    const kbd = (t) => h("kbd.tr-kbd", { text: t });

    // ---- the pictures (one per kind of step) ----
    // (Streaming only for people allowed to use it; Storage, Downloads and Backups always)
    // (on Row some apps sit left of Home and the rest right of it: console.js rowHome)
    const ROW_LEFT = ["Game library", "Server Hosting", "Storage", "Downloads"];
    const appList = () => [core.pref("layout") === "classic" ? null : ["library", "Game library"], ["userPlus", "Looking for Group"], ["trophy", "Collections"], ["mcserver", "Server Hosting"], ["drive", "Storage"],
      core.boot?.streaming?.allowed ? ["screenShare", "Streaming"] : null,
      ["download", "Downloads"],
      ["folder", "Backups"]].filter(Boolean);
    const spot = (ic, chip) => () => h("div.tr-art-storage.tr-art-spot", null, h("span.tr-big-ic", null, icon(ic, 42)),
      h("span.tr-kept", null, icon("check", 14), chip));
    const ART = {
      library: spot("library", "Collections"),
      gamepage: spot("gamepad", "Controls"),
      chat: spot("image", "Sent together"),
      together: spot("users", "Join"),
      alerts: spot("bell", "All in one place"),
      backup: spot("lock", "Backup codes"),
      hosting: spot("mcserver", "Your server"),
      welcome: () => h("div.tr-art-welcome", null,
        h("span.tr-orbit", null, ...["gamepad", "chat", "trophy", "screenShare", "download", "image"].map((n, i) => h("span.tr-orb", { style: `--i: ${i}` }, icon(n, 20)))),
        h("span.tr-logo", null, S.logo(72))),
      games: () => h("div.tr-art-games", null, h("div.tr-tiles", null, ...games().map(tile)), h("span.tr-play", null, icon("play", 16), "PLAY")),
      install: () => {
        // (a game the site downloads itself: Minecraft, Horizon and BTD6 still take your own file)
        const g = games().find((x) => !["minecraft", "horizon", "btd6"].includes(x.id)) || games()[0];
        return h("div.tr-art-install", null,
          h("div.tr-dl", null, g ? h("span.tr-tile.big", null, d.artFor(g, "icon")) : bubble("gamepad"),
            h("div.tr-dl-body", null, h("b", { text: g ? g.name : "Your game" }), h("span.tr-dl-bar", null, h("i")), h("span.tr-dl-state", null, h("span.a", { text: "Downloading…" }), h("span.b", null, icon("check", 13), "Ready to play")))),
          null);
      },
      storage: () => h("div.tr-art-storage", null, h("span.tr-big-ic", null, icon("drive", 42)),
        h("div.tr-meter", null, h("i.s1"), h("i.s2"), h("i.s3")), h("span.tr-kept", null, icon("check", 14), "Kept")),
      apps: () => h("div.tr-art-apps" + (core.pref("layout") === "tiles" ? ".tiles" : core.pref("layout") === "row" ? ".row" : ".classic"), null,
        ...(() => {
          const tile = ([ic, t], i) => h("span.tr-app", { style: `--i: ${i}` }, h("span.tr-app-sq", null, icon(ic, 26)), h("small", { text: t }));
          if (core.pref("layout") !== "row") return appList().map(tile);
          const all = appList();
          const left = ROW_LEFT.map((name) => all.find((x) => x[1] === name)).filter(Boolean);
          const home = h("span.tr-app.home", { style: `--i: ${left.length}` }, h("span.tr-app-sq", null, icon("home", 26)), h("small", { text: "Home" }));
          return [...left.map(tile), home, ...all.filter((x) => !ROW_LEFT.includes(x[1])).map((x, i) => tile(x, left.length + 1 + i))];
        })()),
      layout: () => h("div.tr-art-layout", null, ...["classic", "row", "tiles"].map((k, i) => h("span.tr-lay", { style: `--i: ${i}`, "data-k": k }, layoutPrev(k)))),
      theme: () => h("div.tr-art-theme", null, h("span.tr-theme-big", null, palPrev(core.previewPalette || core.pref("palette")))),
      profile: () => {
        const me = core.boot?.me || {};
        return h("div.tr-art-profile", null, h("div.tr-card", null, h("span.tr-av", null, d.avatar(me, 64, "online")),
          h("div", null, h("b.tr-dn", { text: me.displayName || me.name || "You" }), h("span.tr-un", { text: "@" + (me.name || "username") }),
            h("span.tr-status", null, h("i"), "Playing Minecraft"))));
      },
      social: () => h("div.tr-art-social", null,
        h("span.tr-msg.l", { style: "--i: 0" }, "anyone on tonight?"),
        h("span.tr-msg.r", { style: "--i: 1" }, "yeah! hop in a call"),
        h("span.tr-msg.l.gif", { style: "--i: 2" }, icon("image", 16), "GIF"),
        h("span.tr-call", { style: "--i: 3" }, icon("mic", 15), icon("headphones", 15), icon("screenShare", 15), h("span.tr-call-end", null, icon("phoneOff", 15)))),
      streaming: () => h("div.tr-art-stream", null, h("span.tr-dev.pc", null, icon("monitor", 46), h("small", { text: "Windows PC" })),
        h("span.tr-beam", null, h("i"), h("i"), h("i")), h("span.tr-dev.cb", null, icon("phoneDevice", 40), h("small", { text: "Chromebook" }))),
      trophies: () => h("div.tr-art-trophy", null, h("span.tr-cup", null, icon("trophy", 52)),
        h("div.tr-board", null, ...[1, 2, 3].map((n) => h("span.tr-rank", { style: `--i: ${n}` }, h("b", { text: String(n) }), h("i"))))),
      controller: () => h("div.tr-art-pad", null, h("span.tr-pad-ic", null, icon("gamepad", 84)),
        h("div.tr-pad-keys", null, ...["A", "B", "LB", "RB"].map((k, i) => h("span.tr-key", { style: `--i: ${i}`, text: k })))),
      settings: () => h("div.tr-art-settings", null, ...[["user", "My Account"], ["bell", "Notifications"], ["mic", "Voice"], ["gamepad", "In-game"], ["monitor", "Devices"], ["shield", "Privacy"]]
        .map(([ic, t], i) => h("span.tr-set", { style: `--i: ${i}` }, icon(ic, 15), t))),
      help: () => h("div.tr-art-help", null, bubble("play", ".a"), bubble("megaphone", ".b"), bubble("chat", ".c")),
      news: () => h("div.tr-art-news", null, ...["image", "screenShare", "download", "user", "drive", "gamepad"].map((n, i) => h("span.tr-orb", { style: `--i: ${i}` }, icon(n, 22)))),
      // (the console homes: Row's tiles with Home first and its widgets; Tiles' wide cards)
      consoles: () => {
        const gs = games().slice(0, 4);
        return h("div.tr-art-cx", null,
          h("div.tr-cx-row", null, h("span.tr-cx-t.home", { style: "--i: 0" }, icon("home", 26)), ...gs.map((g, i) => h("span.tr-cx-t", { style: `--i: ${i + 1}` }, d.artFor(g, "icon")))),
          h("div.tr-cx-wid", null, ...[["users", "Online Friends"], ["trophy", "Achievements"], ["clock", "Latest"]].map(([ic, t], i) => h("span.tr-cx-w", { style: `--i: ${i}` }, icon(ic, 14), h("b", { text: t }), h("i"), h("i.s")))),
          h("div.tr-cx-wide", null, ...[["library", "Browse"], ["userPlus", "Friends"], ["image", "Customize"]].map(([ic, t], i) => h("span.tr-cx-wc", { style: `--i: ${i}` }, icon(ic, 18), h("small", { text: t })))));
      },
      // (the trophy grades and the profile showcase: a cover, the pinned game, four cups)
      showcase: () => {
        const byId = (id) => id && (core.boot?.games || []).find((x) => x.id === id);
        const g = byId(core.pref("cover")) || games()[0], pin = byId(core.pref("pin")) || games()[1] || g;
        return h("div.tr-art-show", null,
          h("div.tr-show-cover", null, g ? d.artFor(g, "hero") : null, h("span.tr-show-av", null, d.avatar(core.boot?.me || {}, 56, "online"))),
          h("div.tr-show-line", null, h("span.tr-show-pin", null, pin ? d.artFor(pin, "icon") : null, h("i", null, icon("pin", 12))),
            h("div.tr-show-cups", null, ...S.ach.GRADES.map((k, i) => h("span", { style: `--i: ${i}` }, S.ach.cup(k, 26), h("b", { text: String([1, 3, 8, 21][i]) }))))));
      },
      // (the on-screen keyboard with a key lit, a console alert and the menu sounds)
      keyboard: () => h("div.tr-art-osk", null,
        h("span.tr-osk-alert", null, h("span.tr-osk-alert-ic", null, icon("trophy", 16)), h("span", null, h("b", { text: "Achievement unlocked" }), h("small", { text: "First steps" }))),
        h("div.tr-osk-keys", null, ..."qwertyuiopasdfghjkl".split("").map((k, i) => h("span", { style: `--i: ${i}`, text: k })), h("span.wide", { text: "space" }), h("span.done", { text: "Done" })),
        h("span.tr-osk-sound", null, icon("volume", 16), h("i"), h("i"), h("i"))),
      done: () => h("div.tr-art-done", null, h("span.tr-done-ic", null, icon("check", 54)), ...Array.from({ length: 12 }, (_, i) => h("i.tr-spark", { style: `--i: ${i}` }))),
    };

    // ---- the choices made inside the tour ----
    function layoutPicker() {
      const now = core.pref("layout");
      return h("div.tr-choices.three", { role: "radiogroup", "aria-label": "Layout" },
        ...[["classic", "Classic", "Inspired by Steam"], ["row", "Row", "Inspired by PS5"], ["tiles", "Tiles", "Inspired by Xbox"]].map(([k, l, sub]) =>
          h("button.tr-choice" + (now === k ? ".on" : ""), { type: "button", role: "radio", "aria-checked": String(now === k),
            onclick: (e) => {
              const box = e.currentTarget.parentElement;
              box.querySelectorAll(".tr-choice").forEach((b) => { b.classList.toggle("on", b === e.currentTarget); b.setAttribute("aria-checked", String(b === e.currentTarget)); });
              if (core.pref("layout") !== k) d.choose({ layout: k });
            } },
            layoutPrev(k), h("b", { text: l }), h("small", { text: sub }))));
    }
    function themePicker(onPeek) {
      const show = (k) => { core.previewPalette = k; core.showPalette(k || core.pref("palette")); onPeek(k || core.pref("palette")); };
      const grid = h("div.tr-pals", { role: "radiogroup", "aria-label": "Color theme", onpointerleave: () => show(null),
        onfocusout: (e) => { if (!grid.contains(e.relatedTarget)) show(null); } },
        ...PALETTES.map(([k, l]) => h("button.tr-pal" + (core.pref("palette") === k ? ".on" : ""), { type: "button", role: "radio", "aria-checked": String(core.pref("palette") === k), title: l, "aria-label": l,
          onpointerenter: () => show(k), onfocus: () => show(k),
          onclick: (e) => {
            grid.querySelectorAll(".tr-pal").forEach((b) => { b.classList.toggle("on", b === e.currentTarget); b.setAttribute("aria-checked", String(b === e.currentTarget)); });
            core.previewPalette = null;
            core.setPrefs({ palette: k }).then(() => core.showPalette(k)).catch((x) => d.toast(x.message, true));
            name.textContent = l;
          } }, palPrev(k))));
      const name = h("span.tr-pal-name", { text: PALETTES.find(([k]) => k === core.pref("palette"))?.[1] || "" });
      const motion = h("label.tr-toggle", null, h("input", { type: "checkbox", checked: core.pref("bgMotion") !== false,
        onchange: (e) => core.setPrefs({ bgMotion: e.target.checked }).catch((x) => d.toast(x.message, true)) }), h("span.tr-switch"), "Animated backgrounds");
      return h("div.tr-theme-pick", null, grid, h("div.tr-pal-foot", null, h("span", null, "Picked: ", name), motion));
    }
    function nameEditor() {
      const me = core.boot?.me || {};
      const input = h("input.tr-input", { type: "text", maxLength: 32, value: me.displayName || "", placeholder: me.name || "Display name", "aria-label": "Display name" });
      const state = h("span.tr-saved");
      const save = async () => {
        const name = input.value.trim();
        if ((name || null) === (core.boot.me.displayName || null)) { state.textContent = "Saved"; return; }
        btn.disabled = true;
        try {
          const out = await core.run("display_name", { name });
          core.boot.me.displayName = out.displayName;
          if (core.data?.me) core.data.me.displayName = out.displayName;
          state.replaceChildren(icon("check", 14), out.displayName ? "Saved" : "Cleared: your username shows");
          document.querySelectorAll(".tr-dn").forEach((x) => { x.textContent = out.displayName || me.name; });
        } catch (x) { d.toast(x.message, true); } finally { btn.disabled = false; }
      };
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } e.stopPropagation(); });
      input.addEventListener("input", () => { document.querySelectorAll(".tr-dn").forEach((x) => { x.textContent = input.value.trim() || me.name; }); state.textContent = ""; });
      const btn = h("button.ls-btn.small", { type: "button", onclick: save }, "Save");
      return h("div.tr-name", null, h("label.tr-label", { text: "Display name" }), h("div.tr-name-row", null, input, btn), state);
    }
    function showcasePicker() {
      const opts = (none, cur) => [h("option", { value: "", text: none, selected: !cur }), ...[...(core.boot?.games || [])].sort((a, b) => a.name.localeCompare(b.name)).map((g) => h("option", { value: g.id, text: g.name, selected: g.id === cur }))];
      const state = h("span.tr-saved");
      const pick = (key, none, label) => h("label.tr-show-pick", null, h("span.tr-label", { text: label }),
        h("select.tr-input", { "aria-label": label, onchange: (e) => core.setPrefs({ [key]: e.target.value }).then(() => state.replaceChildren(icon("check", 14), "Saved")).catch((x) => d.toast(x.message, true)) }, ...opts(none, core.pref(key))));
      return h("div.tr-show-picks", null, pick("cover", "Most played", "Cover"), pick("pin", "Nothing pinned", "Pinned game"), state);
    }
    function soundsToggle() {
      return h("label.tr-toggle", null, h("input", { type: "checkbox", checked: !!core.pref("uiSounds"),
        onchange: (e) => core.setPrefs({ uiSounds: e.target.checked }).then(() => { if (e.target.checked) globalThis.lxSound?.("select", true); }).catch((x) => d.toast(x.message, true)) }), h("span.tr-switch"), "Console menu sounds");
    }
    function keepButton() {
      const out = h("span.tr-saved");
      const b = h("button.ls-btn.small", { type: "button", onclick: async () => {
        const ok = await navigator.storage?.persist?.().catch(() => false);
        out.replaceChildren(...(ok ? [icon("check", 14), "Kept: this browser won't clear your games"] : ["The browser said not yet. It usually agrees once the site's been used a bit more."]));
        if (ok) b.remove();
      } }, icon("lock", 15), "Keep my games");
      navigator.storage?.persisted?.().then((on) => { if (on) { b.remove(); out.replaceChildren(icon("check", 14), "Already kept on this browser"); } }).catch(() => {});
      return h("div.tr-keep", null, b, out);
    }

    // ---- the steps ----
    function steps(track) {
      const name = firstName();
      const text = (...lines) => lines.map((t) => h("p", { text: t }));
      const S_ = {
        welcome: { art: "welcome", eyebrow: "Welcome", title: `Welcome, ${name}!`,
          body: () => [h("p", { text: "This is your launcher: games that run right in your browser, plus friends, chat, voice calls and more." }),
            h("p", { text: "Here's a quick tour so you don't miss anything. It takes a few minutes, and you can skip it whenever you like." })] },
        welcomeBack: { art: "news", eyebrow: "What's new", title: `Welcome back, ${name}!`,
          body: () => [h("p", { text: "The launcher's had a big update since you were last here. Here's what's new, in a few short pages." }),
            points(point("image", "Layouts and color themes", "Console-style homes with moving backgrounds."),
              point("download", "One-click installs", "Many games download for you."),
              point("user", "Display names", "Show any name you like."),
              point("mcserver", "Minecraft server hosting", "Run your own Java server."),
              core.boot?.streaming?.allowed ? point("screenShare", "Streaming", "Play your PC's games on a Chromebook.") : null)] },
        games: { art: "games", eyebrow: "Your games", title: "Everything in one library",
          body: () => [h("p", { text: "The Games tab holds the whole library. Pick a game to open its page: what it is, your play time, its leaderboard and options. Press PLAY to start." }),
            points(point("search", "Search", "Find any game in your library fast."),
              point("clock", "Play time", "Every game counts your hours."),
              point("trophy", "Leaderboards", "See how you rank against everyone."))] },
        install: { art: "install", eyebrow: track === "full" ? "Installing games" : "New: easier installs", title: track === "full" ? "Install once, play any time" : "Just press INSTALL",
          body: () => track === "full"
            ? [h("p", { text: "Games run inside this browser, so each one is installed here once. Press INSTALL and the site downloads it for you." }),
              h("p", { text: "When a new version is out, the button says UPDATE. Your saves carry over." })]
            // (what's new for players who used to fetch game files themselves)
            : [h("p", { text: "The site now downloads the game files for you. You never have to go to Downloads to get a file to play: just press INSTALL." }),
              h("p", { text: "It's plug and play now. Updates work the same way: press UPDATE and it's done. Your saves carry over." })] },
        storage: { art: "storage", eyebrow: track === "full" ? "Storage" : "New: Storage", title: "Keep an eye on space",
          body: () => [h("p", { text: "Installed games take up space in this browser. The Storage app shows what each one uses and lets you remove games you're done with. Your saves stay." }),
            h("p", { text: "Turn on Keep my games so the browser never clears them when the device runs low on space:" }), keepButton()] },
        layout: { art: "layout", eyebrow: track === "full" ? "Make it yours" : "New: layouts", title: "Pick a layout",
          body: () => [h("p", { text: "Classic is a familiar launcher. Row and Tiles are console-style homes, made for controllers and big screens. Pick one to switch now; the launcher behind this changes as you choose." }), layoutPicker()] },
        theme: { art: "theme", eyebrow: track === "full" ? "Make it yours" : "New: color themes", title: "Pick a color theme",
          body: (peek) => [h("p", { text: "Each theme recolors the whole launcher and gives the console layouts their own animated background. Point at one to preview it; click to keep it. Custom Color lets you pick any color." }), themePicker(peek)] },
        apps: { art: "apps", eyebrow: track === "full" ? "Getting around" : "New: apps", title: "Where your apps are",
          body: () => {
            const names = appList().filter(([ic]) => ic !== "library").map(([, t]) => t);
            const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
            const lay = core.pref("layout");
            const ext = names.filter((n) => n === "Downloads" || n === "Backups");
            return [h("p", { text: `${list} ${names.length > 1 ? "are apps" : "is an app"}${core.pref("layout") === "classic" ? "" : ", along with Game library"}.` }),
              h("p", null, h("b", { text: "Collections" }), " has this week's most played games, and groups like party games and ones to play with friends."),
              lay === "row" ? h("p", null, "On the ", h("b", { text: "Row" }), " home, Game library, Server Hosting, Storage and Downloads sit ", h("b", { text: "left of Home" }), ", and the rest are to its right. Move to one, or point at it, then open it.")
                : lay === "tiles" ? h("p", null, "On the ", h("b", { text: "Tiles" }), " home they're on the ", h("b", { text: "Apps" }), " shelf, under the big picture, next to Jump back in, All games and Friends.")
                : h("p", null, "In ", h("b", { text: "Classic" }), " they're in the library's list on the left, under Home."),
              ext.length ? where(`${ext.join(" and ")} open${ext.length === 1 ? "s" : ""} in a new tab.`) : null].filter(Boolean);
          } },
        profile: { art: "profile", eyebrow: track === "full" ? "Your profile" : "New: display names", title: "Choose how people see you",
          body: () => [h("p", { text: "Your username is for signing in and never changes. Your display name is what everyone sees, and you can change it any time, using any characters." }),
            nameEditor(),
            where("Add a profile picture in ", h("b", { text: "Settings › My Account" }), ", and set a custom status from the menu under your picture.")] },
        social: { art: "social", eyebrow: "Friends", title: "Chat, call and play together",
          body: () => [h("p", { text: "Social has your friends, direct messages and servers. See what your friends are playing right now, and jump in with them." }),
            points(point("chat", "Messages", "Replies, emoji and GIFs in any chat."),
              point("phone", "Voice calls", "Call from any chat, with push-to-talk if you like."),
              point("screenShare", "Screen share", "Show your game to everyone in the call."))] },
        streaming: { art: "streaming", eyebrow: track === "full" ? "Streaming" : "New: Streaming", title: "Play your PC from anywhere",
          body: () => [h("p", { text: "Streaming shows your Windows PC's screen here, so you can play PC games on a Chromebook or any other device." }),
            h("ol.tr-steps", null,
              h("li", null, "On the PC, open ", h("b", { text: "Streaming" }), " and download ", h("b", { text: "Launcher Streaming" }), ", the Windows app. Nothing else to install."),
              h("li", null, "Open it and choose ", h("b", { text: "Go live" }), ". The first time, it takes a minute to get its video encoder."),
              h("li", null, "On the other device, open Streaming and pick your stream.")),
            where("Keep it private, share it with friends, or give someone ", h("b", { text: "Watch" }), " or ", h("b", { text: "Control" }), ".")] },
        trophies: { art: "trophies", eyebrow: "Achievements", title: "Earn it, show it off",
          body: () => [h("p", { text: "Games earn achievements as you play. Your profile shows them off along with your play time and most-played games." }),
            where("Open anyone's profile from their picture to compare.")] },
        controller: { art: "controller", eyebrow: "Controllers", title: "Grab a controller",
          body: () => [h("p", { text: "Connect a controller and the whole launcher follows it, including inside games that support one." }),
            h("div.tr-keys", null,
              h("span", null, kbd("D-pad"), "move"), h("span", null, kbd("A"), "open"), h("span", null, kbd("B"), "back"),
              h("span", null, kbd("LB"), kbd("RB"), "switch pages"), h("span", null, kbd("LT"), kbd("RT"), "switch tabs"),
              h("span", null, kbd("A"), "on a text box: keyboard"))] },
        settings: { art: "settings", eyebrow: "Settings", title: "Worth a look in Settings",
          body: () => [points(
            point("user", "My Account", "Display name, picture, password, backup codes and your profile showcase."),
            point("image", "Appearance", "Layout, color theme and moving backgrounds."),
            point("bell", "Notifications", "Sounds, console menu sounds, desktop alerts and mentions-only."),
            point("mic", "Voice", "Push-to-talk and background-noise gate."),
            point("gamepad", "In-game", "The in-game menu's hotkey and away timer."),
            point("monitor", "Devices", "See where you're signed in, and sign out remotely."))] },
        help: { art: "help", eyebrow: "Help", title: "Help is always close",
          body: () => [points(
            point("play", "Tutorial", "A step-by-step guide to getting games running."),
            point("megaphone", "Feedback", "Report a bug or suggest an idea; replies show up there."),
            point("chevronUp", "Messages at the top", "News from the site. Fold one away with the arrow on its right."))] },
        missed: { art: "help", eyebrow: "Easy to miss", title: "A few things you might have missed",
          body: () => [points(
            point("gamepad", "Controller support", "The whole launcher works with a controller."),
            point("image", "GIFs and voice calls", "In every chat, with screen share in calls."),
            point("trophy", "Achievements and play time", "On your profile, plus leaderboards per game."),
            point("megaphone", "Feedback", "Report bugs and suggest ideas from the Feedback tab."),
            point("play", "Tutorial", "A step-by-step guide to getting games running."))] },
        consoles: { art: "consoles", eyebrow: track === "full" ? "Console layouts" : "New", title: "Row and Tiles were reworked",
          body: () => [h("p", { text: "Row opens on Home, with your friends and achievements under it. Tiles has a second row of shortcuts under your games. Profiles in both now look like the console's." }),
            where("Switch layouts in ", h("b", { text: "Settings › Appearance" }), ".")] },
        showcase: { art: "showcase", eyebrow: track === "full" ? "Achievements" : "New", title: "Achievements and your profile",
          body: () => [h("p", { text: "Achievements are graded by how rare they are and add up to a level. On Tiles they count as points." }),
            h("p", { text: "You can pick your profile's cover art and pin a game to it:" }), showcasePicker()] },
        keyboard: { art: "keyboard", eyebrow: track === "full" ? "Controllers" : "New", title: "Controller extras",
          body: () => [h("p", { text: "With a controller, press A on a text box to type with an on-screen keyboard." }),
            h("p", { text: "Menu sounds are off unless you turn them on:" }), soundsToggle()] },
        library: { art: "library", eyebrow: track === "full" ? "Your library" : "New", title: "Find your next game",
          body: () => [...text("Filter the library by Online with friends, Co-op or Short sessions."),
            h("p", null, "Don't play something? Right-click it and choose ", h("b", { text: "Hide from my library" }), ". You can bring it back from ", h("b", { text: core.pref("layout") === "classic" ? "Hidden games" : "Hidden" }), " in the library.")] },
        gamepage: { art: "gamepage", eyebrow: track === "full" ? "While you play" : "New", title: "Controls and fullscreen",
          body: () => [h("p", null, "A game's ", h("b", { text: "Controls" }), " button lists its keys and controller buttons. Some games let you change keys, which helps with keys a Chromebook doesn't have. The FPS counter is in there too."),
            h("p", null, "Press ", kbd("Alt"), kbd("Enter"), " for fullscreen. The game goes quiet while you have the chat overlay open over it.")] },
        alerts: { art: "alerts", eyebrow: track === "full" ? "Notifications" : "New", title: "Notifications",
          body: () => {
            const more = h("p", { hidden: true, text: "To hear about them when the site is closed, turn on push notifications in Settings \u203a Notifications." });
            // (only mentioned where the site has them set up)
            core.api("push_key").then((r) => { if (r?.key) more.hidden = false; }).catch(() => {});
            return [...text("The bell at the top keeps your friend requests, invites, mentions, game updates and site news in one place."), more];
          } },
        chat: { art: "chat", eyebrow: track === "full" ? "Chat" : "New", title: "More in chat",
          body: () => text("Pictures you pick, paste or drop wait above the message box, so you can send several with your message. Tick Share to profile too to show them on your profile.",
            "You can reply or react to any message. To report or block someone, use their profile or a message's menu.") },
        together: { art: "together", eyebrow: track === "full" ? "Friends" : "New", title: "Playing together",
          body: () => [...text("When a friend is in an online room, point at their name and press Join. If they're in a voice call, you may be offered that too."),
            h("p", null, "Need players? Post the game you want to play under ", h("b", { text: "Looking for Group" }), ", which has its own app."),
            where("To bring people into your server, make an invite link under ", h("b", { text: "Invites" }), " in its settings.")] },
        hosting: { art: "hosting", eyebrow: track === "full" ? "Minecraft" : "New", title: "Host your own Minecraft server",
          body: () => [h("p", { text: "Server Hosting runs a Minecraft Java server on a Windows PC, for your friends, people you pick or everyone. You don't need to own Minecraft to host." }),
            h("p", null, "Download the kit there and double-click ", h("b", { text: "Start Server" }), ". Its name, settings and who can join are all changed here, and servers you can join show up under Multiplayer in the game.")] },
        backup: { art: "backup", eyebrow: track === "full" ? "Your account" : "New: do this one", title: "Make backup codes",
          body: () => [...text("If you ever forget your password, a backup code gets you back in. Each code works once."),
            h("p", null, "Make them in ", h("b", { text: "Settings \u203a My Account" }), " and keep them somewhere safe.")] },
        // (the tour's end, simplified 2026-11-29: the pages after Controls and fullscreen were one
        // feature each; now three pages say it all)
        you: { art: "profile", eyebrow: "Your profile", title: "Choose how people see you",
          body: () => [h("p", { text: "Your display name is what everyone sees. Change it any time; your username for signing in stays the same." }),
            nameEditor(),
            h("p", { text: "Your profile shows your achievements, play time and most-played games." }),
            where("In ", h("b", { text: "Settings › My Account" }), " add a picture and make backup codes, in case you forget your password.")] },
        friends: { art: "social", eyebrow: "Friends", title: "Chat, call and play together",
          body: () => [points(
            point("chat", "Social", "Friends, messages, servers and voice calls, with screen share."),
            point("userPlus", "Looking for Group", "List your room when you need players, or join someone's."),
            point("bell", "Notifications", "The bell keeps requests, invites, mentions and updates."))] },
        extras: { art: "help", eyebrow: "More", title: "More to explore",
          body: () => [points(
            point("gamepad", "Controllers", "The whole launcher works with one. Press A on a text box to type."),
            point("settings", "Settings", "Sounds, voice, devices and the in-game menu."),
            point("megaphone", "Help", "The Tutorial and Feedback tabs, any time."))] },
        done: { art: "done", eyebrow: "All set", title: "You're ready to play",
          body: () => [h("p", { text: "That's the tour. You can take it again any time from Settings › My Account." }),
            h("p", { text: "Have fun!" })], last: true },
      };
      const order = track === "full"
        // (new accounts: the whole site, one thing a page)
        ? ["welcome", "games", "library", "install", "storage", "layout", "theme", "apps", "gamepage", "profile", "showcase", "social", "chat", "together", "alerts",
          "hosting", "streaming", "controller", "backup", "settings", "help", "done"]
        // (returning players: only what's new, kept short)
        : ["welcomeBack", "layout", "theme", "apps", "install", "storage", "library", "gamepage", "you", "hosting", "streaming", "extras", "done"];
      return order.filter((k) => k !== "streaming" || core.boot?.streaming?.allowed).map((k) => ({ key: k, ...S_[k] }));
    }

    // ---- the tour itself ----
    function show(track = trackFor()) {
      if (open) return;
      open = true;
      const list = steps(track);
      let at = 0, busy = false;
      const app = document.getElementById("app");
      const startFocus = document.activeElement;
      const artBox = h("div.tr-art", { "aria-hidden": "true" });
      const bodyBox = h("div.tr-body");
      const dots = h("div.tr-dots" + (list.length > 16 ? ".many" : ""), { role: "tablist", "aria-label": "Tour steps" });
      const count = h("span.tr-count");
      const backBtn = h("button.ls-btn.grey.tr-back-btn", { type: "button", onclick: () => go(at - 1) }, icon("chevronLeft", 16), "Back");
      const nextBtn = h("button.ls-btn.tr-next", { type: "button", onclick: () => (at === list.length - 1 ? finish() : go(at + 1)) });
      const skipBtn = h("button.tr-skip", { type: "button", onclick: () => finish() }, "Skip tour");
      const card = h("div.tr", { role: "dialog", "aria-modal": "true", "aria-labelledby": "tr-title" },
        artBox,
        h("div.tr-main", null, h("div.tr-top", null, count, skipBtn), bodyBox, h("div.tr-foot", null, dots, h("span.tr-grow"), backBtn, nextBtn)));
      const back = h("div.tr-back" + (track === "full" ? ".full" : ""), null, card);

      const peekArt = (k) => { const big = artBox.querySelector(".tr-theme-big"); if (big) big.replaceChildren(palPrev(k)); };
      const paint = (dir) => {
        const s = list[at];
        const art = h("div.tr-art-in", { "data-scene": s.art }, ART[s.art]());
        const body = h("div.tr-body-in", null, h("h2", { id: "tr-title", text: s.title }), ...s.body(peekArt));
        count.replaceChildren(h("b", { text: String(at + 1).padStart(2, "0") }), h("span", { text: ` / ${String(list.length).padStart(2, "0")}` }), h("span.tr-count-name", { text: s.eyebrow }));
        backBtn.hidden = at === 0;
        nextBtn.replaceChildren(...(s.last ? ["Let's go", icon("check", 16)] : at === 0 ? [track === "full" ? "Start the tour" : "Show me", icon("chevronRight", 16)] : ["Next", icon("chevronRight", 16)]));
        skipBtn.hidden = !!s.last;
        dots.replaceChildren(...list.map((x, i) => h("button.tr-dot" + (i === at ? ".on" : i < at ? ".done" : ""), { type: "button", role: "tab", "aria-selected": String(i === at),
          "aria-label": `Step ${i + 1}: ${x.title}`, onclick: () => go(i) })));
        const oldArt = artBox.firstElementChild, oldBody = bodyBox.firstElementChild;
        artBox.append(art); bodyBox.append(body);
        if (calm() || !dir) { oldArt?.remove(); oldBody?.remove(); return; }
        const dx = dir > 0 ? 28 : -28;
        busy = true;
        oldBody?.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateX(${-dx}px)` }], { duration: 180, easing: "ease-in", fill: "forwards" });
        oldArt?.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.94)" }], { duration: 220, easing: "ease-in", fill: "forwards" });
        body.animate([{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: "none" }], { duration: 360, delay: 120, easing: EASE, fill: "backwards" });
        [...body.children].forEach((c, i) => c.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 340, delay: 160 + i * 55, easing: EASE, fill: "backwards" }));
        const a = art.animate([{ opacity: 0, transform: "scale(1.06)" }, { opacity: 1, transform: "none" }], { duration: 460, delay: 80, easing: EASE, fill: "backwards" });
        a.onfinish = a.oncancel = () => { oldArt?.remove(); oldBody?.remove(); busy = false; };
      };
      const go = (i) => {
        if (busy || i < 0 || i >= list.length || i === at) return;
        const dir = i > at ? 1 : -1;
        at = i;
        core.previewPalette = null; core.showPalette(core.pref("palette"));
        paint(dir);
        nextBtn.focus({ preventScroll: true, focusVisible: html.classList.contains("lx-pad") });
      };
      const finish = () => {
        if (!back.isConnected || back.classList.contains("out")) return;
        markSeen();
        core.previewPalette = null; core.showPalette(core.pref("palette"));
        removeEventListener("keydown", onKey, true);
        back.classList.add("out");
        if (app) app.inert = false;
        // (then the layout poll, if it's not been answered)
        const end = () => { back.remove(); open = false; (startFocus?.isConnected ? startFocus : null)?.focus?.({ preventScroll: true }); soon(); };
        if (calm()) end();
        else {
          card.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(14px) scale(0.97)" }], { duration: 240, easing: "ease-in", fill: "forwards" });
          back.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: 60, easing: "ease-in", fill: "forwards" }).onfinish = end;
        }
      };
      const onKey = (e) => {
        if (!back.isConnected) return;
        const typing = e.target?.matches?.("input[type=text], textarea, select");
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(); }
        else if (!typing && e.key === "ArrowRight" && !e.target?.closest?.(".tr-pals, .tr-choices")) { e.preventDefault(); e.stopPropagation(); at === list.length - 1 ? finish() : go(at + 1); }
        else if (!typing && e.key === "ArrowLeft" && !e.target?.closest?.(".tr-pals, .tr-choices")) { e.preventDefault(); e.stopPropagation(); go(at - 1); }
      };
      addEventListener("keydown", onKey, true);
      if (app) app.inert = true;
      document.body.append(back);
      paint(0);
      if (!calm()) {
        back.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 380, easing: "ease-out" });
        card.animate([{ opacity: 0, transform: "translateY(22px) scale(0.96)" }, { opacity: 1, transform: "none" }], { duration: 560, delay: 80, easing: EASE, fill: "backwards" });
      }
      setTimeout(() => nextBtn.focus({ preventScroll: true, focusVisible: html.classList.contains("lx-pad") }), 60);
    }

    // ---- the layout poll: everyone, once, after the tour ----
    // The admins are deciding which layouts to keep, so everyone picks a main layout. It can't be
    // skipped: each of the three has to be tried (the launcher switches to it behind the card),
    // then a 5 second wait, then the pick is saved (prefs.layoutPoll, counted on Admin › Usage).
    // (the local copy is per account, so a shared Chromebook still asks the next person)
    const pollMark = () => String(core.boot?.me?.id ?? core.boot?.me?.name ?? "");
    const polled = () => {
      if (core.pref("layoutPoll")) return true;
      try { return localStorage.getItem(POLL_KEY) === pollMark(); } catch { return false; }
    };
    function poll() {
      if (open) return;
      open = true;
      const app = document.getElementById("app");
      const LAYOUTS = [["classic", "Classic", "Inspired by Steam"], ["row", "Row", "Inspired by PS5"], ["tiles", "Tiles", "Inspired by Xbox"]];
      const tried = new Set();
      let pick = null, wait = 0, tick = 0;
      const status = h("p.tr-poll-status", { "aria-live": "polite" });
      const okBtn = h("button.ls-btn.tr-next.tr-poll-ok", { type: "button", disabled: true, onclick: () => done() });
      const cards = LAYOUTS.map(([k, l, sub]) => h("button.tr-choice.tr-poll-choice", { type: "button", role: "radio", "aria-checked": "false", "data-k": k,
        onclick: () => {
          tried.add(k); pick = k;
          for (const c of cards) { const on = c.dataset.k === k; c.classList.toggle("on", on); c.setAttribute("aria-checked", String(on)); c.classList.toggle("tried", tried.has(c.dataset.k)); }
          if (core.pref("layout") !== k) d.choose({ layout: k });
          if (tried.size === LAYOUTS.length && !wait && !tick) { wait = 5; tick = setInterval(() => { if (--wait <= 0) { clearInterval(tick); wait = 0; } update(); }, 1000); }
          update();
        } },
        layoutPrev(k), h("span.tr-poll-tried", null, icon("check", 12), "Tried"), h("b", { text: l }), h("small", { text: sub })));
      const nameOf = (k) => LAYOUTS.find((x) => x[0] === k)?.[1] || "";
      function update() {
        const all = tried.size === LAYOUTS.length;
        const ready = all && !wait && tick;
        status.textContent = !all ? `Click each layout to try it. ${tried.size} of 3 tried.`
          : !ready ? `All three tried. You can confirm in ${wait} second${wait === 1 ? "" : "s"}.`
            : "Pick the one you want as your main layout, then confirm.";
        okBtn.disabled = !ready || !pick;
        okBtn.replaceChildren(...(!all ? ["Try all three first"] : !ready ? [`Wait ${wait}`] : [`Use ${nameOf(pick)}`, icon("check", 16)]));
      }
      const card = h("div.tr.tr-poll", { role: "dialog", "aria-modal": "true", "aria-labelledby": "tr-poll-title" },
        h("div.tr-main", null,
          h("div.tr-top", null, h("span.tr-count", null, h("span.tr-count-name.tr-poll-eyebrow", { text: "Layout poll" }))),
          h("div.tr-poll-body", null,
            h("h2", { id: "tr-poll-title", text: "Pick your main layout" }),
            h("p", { text: "The launcher has three layouts. Click each one to try it. The launcher switches behind this box so you can see it. Then pick the one you'd use most." }),
            h("p.tr-poll-note", null, icon("activity", 16), h("span", null, h("b", { text: "Your answer is collected. " }),
              "The admins are deciding which layouts to keep, and this data is crucial to that decision. Please pick the one you'd actually use.")),
            h("div.tr-choices.three", { role: "radiogroup", "aria-label": "Main layout" }, ...cards),
            h("p.tr-where", null, icon("chevronRight", 14), "Colors and backgrounds are separate. You can change them any time in ", h("b", { text: "Settings › Appearance" }), ".")),
          h("div.tr-foot", null, status, h("span.tr-grow"), okBtn)));
      const back = h("div.tr-back.tr-poll-back", null, card);
      // (no Esc, no skip: Esc and the controller's B do nothing while it's up)
      const onKey = (e) => { if (back.isConnected && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); } };
      function done() {
        if (!pick || okBtn.disabled) return;
        try { localStorage.setItem(POLL_KEY, pollMark()); } catch {}
        core.setPrefs({ layoutPoll: pick, layout: pick }).catch((x) => d.toast(x.message, true));
        if (core.pref("layout") !== pick) d.choose({ layout: pick });
        removeEventListener("keydown", onKey, true);
        if (app) app.inert = false;
        back.classList.add("out");
        const end = () => { if (!back.isConnected) return; back.remove(); open = false; };
        if (calm()) end();
        else { back.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: "ease-in", fill: "forwards" }).onfinish = end; setTimeout(end, 600); }
      }
      addEventListener("keydown", onKey, true);
      if (app) app.inert = true;
      update();
      document.body.append(back);
      if (!calm()) card.animate([{ opacity: 0, transform: "translateY(22px) scale(0.96)" }, { opacity: 1, transform: "none" }], { duration: 520, easing: EASE, fill: "backwards" });
      setTimeout(() => cards[0].focus({ preventScroll: true, focusVisible: html.classList.contains("lx-pad") }), 60);
    }

    // Shown once things are calm: not over the tutorial, a game loading, a dialog or a menu.
    // The tour first (if it's not been seen), then the layout poll.
    function soon() {
      if (open || timer || (seen() && polled()) || !core.boot?.me) return;
      timer = setTimeout(() => {
        timer = 0;
        const busy = d.route().page === "tutorial" || document.querySelector(".ls-modal-back, .ls-pop, #lx-load, .lx-boot, .tr-back") || document.hidden;
        if (busy || open) return; // (tried again after the next page is drawn)
        if (!seen()) show(); else if (!polled()) poll();
      }, 1400);
    }
    return { soon, show, seen, polled };
  };
})();
