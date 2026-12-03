// Launcher pieces from the features round: library filters and hidden games,
// the game page's extra lines (resume, players now, similar games), top this
// week, collections, announcements and the bell, profile screenshots, backup
// codes, push settings, invite links and the status page.
// launcher.js calls these (made with its own helpers: ctx).
(() => {
  "use strict";
  globalThis.LauncherFeatures = (ctx) => {
    const { h, S, core, btn, go, render, toast, cached, gameById, artFor, hours, avatar, profileLink, shortDate, paneHead, group, setRow, field, pwField, errorState, emptyState, skelRows, authShell, attempt, busy } = ctx;
    const ic = (name, size) => S.icon(name, size);
    const longDate = (t) => new Date(t).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
    const admin = () => core.boot?.admin === "all" || !!core.boot?.admin?.length;

    const style = document.createElement("style");
    style.textContent = `
.lxf-chips{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 10px}
.lxf-chip{padding:5px 11px;border-radius:calc(10px * var(--sq, 1));border:1px solid #ffffff26;background:transparent;color:inherit;font:inherit;font-size:12.5px;cursor:pointer}
.lxf-chip[aria-pressed="true"]{background:var(--t-accent,#4b7bff);border-color:transparent;color:var(--t-accent-text,#fff)}
.lxf-row{display:flex;gap:14px;overflow-x:auto;padding:10px 8px 22px;margin:0 -8px -12px}
.lxf-mini{flex:0 0 132px;width:132px;min-width:0;max-width:132px}
.lxf-top{margin-bottom:26px}
.lxf-extras{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;margin:8px 0 0;padding:0 8px}
.lxf-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px}
.lxf-shot{margin:0;display:flex;flex-direction:column;gap:4px}
.lxf-shot img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:10px;cursor:zoom-in}
.lxf-shot figcaption{display:flex;gap:6px;align-items:center;font-size:12px;opacity:.8}
.lxf-page{max-width:820px;margin:0 auto;padding:20px 16px 60px;display:flex;flex-direction:column;gap:14px}
.lxf-bar{height:10px;border-radius:calc(10px * var(--sq, 1));background:#ffffff1c;overflow:hidden}
.lxf-bar span{display:block;height:100%;background:var(--t-accent,#4b7bff)}
.lxf-goal{display:flex;gap:10px;align-items:baseline}
.lxf-table{width:100%;border-collapse:collapse;font-size:13.5px}
.lxf-table th,.lxf-table td{text-align:left;padding:6px 8px;border-bottom:1px solid #ffffff14}
.lxf-state{display:inline-block;min-width:44px;font-weight:700}
.lxf-state.up{color:#4cc38a}.lxf-state.slow{color:#e0a526}.lxf-state.down{color:#e5484d}
.lxf-float{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:60;display:flex;flex-direction:column;gap:8px;align-items:center;width:max-content;max-width:min(640px,calc(100vw - 24px));pointer-events:none}
.lxf-float>*{pointer-events:auto;margin:0!important;max-width:100%;box-shadow:0 10px 30px #0008}
.lxf-float .ls-news{background:#161d29;color:#eef2f7;border:1px solid #ffffff1f;border-radius:12px;padding:9px 10px 9px 14px}
.lxf-float .lxf-test{position:static;border-radius:calc(10px * var(--sq, 1));padding:5px 6px 5px 14px}
@media (max-width:700px){.lxf-float{bottom:76px}}
.lxf-note{display:flex;gap:10px;align-items:center;margin:8px 16px 0;padding:8px 12px;border-radius:10px;background:#2f7fd126;border:1px solid #2f7fd155;font-size:14px}
.lxf-test{position:sticky;top:0;z-index:50;display:flex;gap:10px;align-items:center;justify-content:center;padding:6px 10px;background:#c2410c;color:#fff;font-weight:700;font-size:13px}
.lxf-codes{font:600 15px/1.9 ui-monospace,monospace;columns:2;padding:10px 14px;border-radius:10px;background:#0000003d}
`;
    document.head.append(style);

    // ---- F / AE: filter chips and hidden games ----
    const CHIPS = [["online", "Online with friends"], ["coop", "Co-op"], ["short", "Short sessions"]];
    // (not remembered between visits, and only ever applied where its buttons are on screen)
    const chosen = new Set();
    try { localStorage.removeItem("lx-lib-tags"); } catch {}
    let showHidden = false;
    const hiddenSet = () => new Set(String(core.pref("hidden") || "").split(",").filter(Boolean));
    const isHidden = (id) => hiddenSet().has(id);
    /** The games the library lists: not hidden (unless shown). Hidden is the only thing that applies everywhere. */
    const visible = (games) => {
      const hidden = hiddenSet();
      return showHidden ? games : games.filter((g) => !hidden.has(g.id));
    };
    /** Whether a game (or any of a collection's) fits the chips chosen on the Classic home. */
    const fitsChips = (games) => !chosen.size || games.some((g) => [...chosen].every((t) => g.tags?.includes(t)));
    // The same filters for the console library's own tabs (console.js grid).
    const tagFilters = () => CHIPS.filter(([id]) => core.boot.games.some((g) => g.tags?.includes(id))).map(([id, label]) => [id, label, { online: "users", coop: "userPlus", short: "clock" }[id]]);
    const hiddenGames = () => core.boot.games.filter((g) => isHidden(g.id));
    function chips() {
      // (no tags in the library yet: no chips)
      if (!core.boot.games.some((g) => g.tags?.length)) return null;
      return h("div.lxf-chips", { role: "group", "aria-label": "Filter games" }, ...CHIPS.map(([id, label]) => h("button.lxf-chip", {
        type: "button", "aria-pressed": String(chosen.has(id)), "data-focus": "chip-" + id,
        onclick: () => {
          if (chosen.has(id)) chosen.delete(id); else chosen.add(id);
          render();
        },
      }, label)));
    }
    function setHidden(id, hide) {
      const set = hiddenSet();
      if (hide) set.add(id); else set.delete(id);
      core.setPrefs({ hidden: [...set].join(",") }).catch((e) => toast(e.message, true));
      render();
      if (hide) toast(`${gameById(id)?.name || "That game"} is hidden. "Hidden games" at the end of the library brings it back.`);
    }
    function hiddenToggle() {
      const n = hiddenSet().size;
      if (!n) { showHidden = false; return null; }
      return btn("ls-link", showHidden ? "Hide hidden games again" : `Hidden games (${n})`, () => { showHidden = !showHidden; render(); });
    }
    // Right-click, a long press, or a controller's menu button on any game in the library.
    function gameMenu(id, x, y) {
      const game = gameById(id);
      if (!game) return;
      const box = h("div.ls-menu.static", { role: "menu", "aria-label": game.name });
      let pop = null;
      const item = (label, run) => box.append(h("button.ls-menu-item", { type: "button", role: "menuitem", onclick: () => { pop?.remove(); run(); } }, h("span.ls-grow", { text: label })));
      item(isHidden(id) ? "Show in my library" : "Hide from my library", () => setHidden(id, !isHidden(id)));
      if (S.controls?.has(id)) item("Controls", () => S.controls.open(id));
      pop = S.manage.popover({ getBoundingClientRect: () => ({ left: x, right: x, top: y, bottom: y }) }, box);
      setTimeout(() => box.querySelector("button")?.focus({ preventScroll: true }), 0);
    }
    addEventListener("contextmenu", (e) => {
      const a = e.target instanceof Element && e.target.closest('a[href^="#/library/"], [data-game-id]');
      if (!a || !core.boot) return;
      const id = a.dataset.gameId || a.getAttribute("href").split("/")[2];
      if (!gameById(id)) return;
      e.preventDefault();
      const r = a.getBoundingClientRect();
      gameMenu(id, e.clientX || r.left + r.width / 2, e.clientY || r.top + r.height / 2);
    });

    // ---- E, AC, T, D, N: the game page's extra lines ----
    const playersNow = () => cached("now", () => core.api("players_now"));
    let nowAt = 0;
    const resumeText = (s) => (s?.last ? `Last played ${core.ago(s.last)}${s.activity ? ` · last time: ${s.activity}` : ""}` : null);
    function gameLine(game, mine) {
      if (Date.now() - nowAt > 60_000) { nowAt = Date.now(); ctx.dropCache("now"); }
      const now = playersNow();
      const here = (core.data?.friends || []).filter((f) => f.game === game.id && f.status !== "offline").length;
      const count = now?.counts?.[game.id] || 0;
      const line = h("div.lxf-extras");
      // (Last played is already in the play card stats right above)
      if (mine?.activity) line.append(h("span.ls-sub", { text: `Last time: ${mine.activity}` }));
      if (count || here) line.append(h("span.ls-sub", null, h("span.lx-online-dot"), ` ${Math.max(count, here)} playing now${here ? ` (${here} friend${here === 1 ? "" : "s"})` : ""}`));
      if (S.controls?.has(game.id)) line.append(btn("lx-linkbtn", [ic("gamepad", 14), "Controls"], () => S.controls.open(game.id)));
      if (game.id === "minecraft") line.append(btn("lx-linkbtn", [ic("monitor", 14), "Host a server"], () => go("hosting")));
      line.append(btn("lx-linkbtn", isHidden(game.id) ? "Show in my library" : "Hide from my library", () => setHidden(game.id, !isHidden(game.id))));
      if (game.fixing) line.append(h("div.lxf-note", { role: "status", style: { margin: "4px 0 0", flexBasis: "100%" } }, ic("alert", 16),
        h("span", { text: `Being fixed. ${(game.fixNote || "It will be back soon").replace(/[.!?]+$/, "")}.${admin() ? " As an admin you can still play it." : ""}` })));
      if (ctx.installed(game.id)) preload(game.id);
      return line;
    }
    /** The console game page's extra facts (its Controls and Hide are among its own buttons). */
    function consoleFacts(game) {
      if (Date.now() - nowAt > 60_000) { nowAt = Date.now(); ctx.dropCache("now"); }
      const count = Math.max(playersNow()?.counts?.[game.id] || 0, (core.data?.friends || []).filter((f) => f.game === game.id && f.status !== "offline").length);
      if (ctx.installed(game.id)) preload(game.id);
      return count ? h("span.cxg-server.on", null, h("i", { "aria-hidden": "true" }), `${count} playing now`) : null;
    }
    // N: while an installed game's page is open and the browser is idle, read its biggest files from
    // Cache Storage once, so the disk has them warm when PLAY is pressed. Skipped on small machines.
    const warmed = new Set();
    function preload(id) {
      if (warmed.has(id) || !globalThis.caches || (navigator.deviceMemory || 8) <= 4) return;
      warmed.add(id);
      const idle = globalThis.requestIdleCallback || ((fn) => setTimeout(fn, 1500));
      idle(async () => {
        try {
          const name = (await caches.keys()).find((k) => k.startsWith(`${id}-build-`));
          if (!name) return;
          const cache = await caches.open(name);
          const big = (await cache.keys()).filter((r) => /\.(wasm|data|pck|bin|part\d*)$|\/game\.(data|wasm)$/i.test(new URL(r.url).pathname)).slice(0, 4);
          let budget = 400e6;
          for (const req of big) {
            if (location.hash.split("/")[2] !== id || budget <= 0) break; // (moved on: stop reading)
            const reader = (await cache.match(req))?.body?.getReader();
            for (let part = reader && (await reader.read()); part && !part.done && budget > 0; part = await reader.read()) budget -= part.value.byteLength;
            reader?.cancel().catch(() => {});
          }
        } catch {}
      }, { timeout: 4000 });
    }

    // ---- R: similar games; AN: top this week ----
    // (the library's own cover: the same lift, zoom, edge light and shine)
    const mini = (g, sub) => {
      const art = artFor(g, "capsule");
      art.append(h("i.lx-cap-shine", { "aria-hidden": "true" }));
      return h("a.lx-cap.lxf-mini", { href: `#/library/${g.id}`, title: g.name }, h("div.lx-cap-art", null, art),
        h("div.lx-cap-name", { text: g.name }), sub ? h("div.lx-cap-sub.ls-ell", { text: sub }) : null);
    };
    const listable = (g) => g && g.state === "live" && !g.fixing && !isHidden(g.id);
    function similarRow(game, console_) {
      const co = cached("also:" + game.id, () => core.api("also_play", { game: game.id }));
      const score = new Map();
      for (const g of core.boot.games) {
        if (g.id === game.id || !listable(g)) continue;
        const shared = (g.tags || []).filter((t) => t !== "chromebook" && game.tags?.includes(t)).length;
        if (shared) score.set(g.id, shared * 100);
      }
      (co?.games || []).forEach((id, i) => { if (id !== game.id && listable(gameById(id))) score.set(id, (score.get(id) || 0) + 50 - i); });
      // (a game with no tags and no shared players yet still gets a row: other games like its size)
      if (score.size < 3) for (const g of core.boot.games) if (g.id !== game.id && listable(g) && !score.has(g.id) && score.size < 6) score.set(g.id, 1);
      const top = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id]) => gameById(id));
      if (!top.length) return null;
      const row = h("div.lxf-row", null, ...top.map((g) => mini(g)));
      return console_ ? h("section.cxg-section.cxg-panel.pg-similar", null, h("h2", { text: "Similar games" }), row) : h("div.lx-card", null, h("h3", null, ic("library", 18), "Similar games"), row);
    }
    const topList = () => (cached("week", () => core.api("top_week"))?.games || []).map((r) => ({ ...r, g: gameById(r.game) })).filter((r) => listable(r.g)).slice(0, 8);
    function topWeek() {
      const rows = topList();
      if (rows.length < 3) return null;
      return h("div.lxf-top", null, h("div.lx-shelf-head", { style: { marginBottom: "6px" } }, h("h3", { text: "Top this week" })),
        h("div.lxf-row", null, ...rows.map((r) => mini(r.g, `${r.players} player${r.players === 1 ? "" : "s"}`))));
    }

    const pageHead = (title, sub, ...extra) => h("header.pg-head", null, h("div.ls-grow", null, h("h1", { text: title }), sub ? h("p", { text: sub }) : null), ...extra);
    const panel = (title, icon, ...kids) => h("section.pg-card", null, title ? h("h2", null, icon ? ic(icon, 18) : null, title) : null, ...kids);

    // ---- AO: collections ----
    function collectionsView() {
      const data = cached("collections", () => core.api("collections"));
      const page = h("div.pg", null, pageHead("Collections", "Groups of games, for whatever you're in the mood for."));
      if (!data) {
        const why = ctx.loadError("collections");
        page.append(why ? errorState("Couldn't load the collections", why, () => { ctx.dropCache("collections"); render(); }) : skelRows(4));
        return page;
      }
      let shown = 0;
      const week = topList();
      if (week.length >= 3) page.append(panel("Top this week", "activity", h("div.pg-games", null, ...week.map((r) => mini(r.g, `${r.players} player${r.players === 1 ? "" : "s"}`)))));
      for (const c of data.collections) {
        const games = (c.games.length ? c.games.map(gameById) : core.boot.games.filter((g) => g.tags?.includes(c.tag))).filter(listable);
        if (!games.length) continue;
        shown++;
        // (the banner: up to four of its games' own art, side by side)
        const art = games.filter((g) => ctx.heroSrc(g.art)).slice(0, 4);
        page.append(h("section.pg-coll", null,
          h("div.pg-coll-banner", null, h("div.pg-coll-art", { "aria-hidden": "true" }, ...art.map((g) => h("i", { style: { backgroundImage: `url("${ctx.heroSrc(g.art)}")` } }))),
            h("div.pg-coll-title", null, h("h2", { text: c.name }), h("span", { text: `${games.length} game${games.length === 1 ? "" : "s"}` }))),
          h("div.pg-games", null, ...games.map((g) => mini(g)))));
      }
      if (!shown) page.append(emptyState("library", "No collections yet", "Groups of games show up here."));
      return page;
    }

    // ---- L: screenshots on a profile ----
    function profileExtras(name) {
      const key = name.toLowerCase();
      const data = cached("shots:" + key, () => core.api("shots", { name }));
      const out = h("div");
      if (data && (data.shots.length || data.mine)) {
        const card = h("div.lx-card", null, h("h3", null, ic("camera", 18), "Screenshots"));
        if (!data.shots.length) card.append(h("div.ls-sub", { text: "To add one, tick \"Share to profile\" when you send a picture, or use Share to Profile in a sent picture's menu." }));
        card.append(h("div.lxf-grid", null, ...data.shots.map((s) => h("figure.lxf-shot", null,
          h("img", { src: `/api/img/${s.image}`, alt: s.game ? `Screenshot from ${core.gameName(s.game)}` : "Screenshot", loading: "lazy", decoding: "async", onclick: () => S.manage.lightbox(`/api/img/${s.image}`) }),
          h("figcaption", null, h("span.ls-grow.ls-ell", { text: `${s.game && gameById(s.game) ? core.gameName(s.game) : "Picture"} · ${shortDate(s.at)}` }),
            data.mine ? btn("ls-x", ic("trash", 14), async () => {
              if (!(await S.manage.confirm("Remove screenshot", "Take this picture off your profile?", { ok: "Remove", danger: true }))) return;
              try { await core.api("shot_delete", { id: s.id }); ctx.dropCache("shots:" + key); render(); } catch (e) { toast(e.message, true); }
            }, "Remove from profile") : null)))));
        out.append(card);
      }
      return out.childElementCount ? out : null;
    }

    // ---- J: backup codes ----
    function codesGroup() {
      const body = h("div.ls-form.lx-flush", null, h("div.ls-sub", { text: "Checking…" }));
      const paint = (status) => {
        body.replaceChildren(h("div.ls-sub", { text: status.total ? `You have ${status.left} unused code${status.left === 1 ? "" : "s"}, made ${shortDate(status.made)}.` : "You have no backup codes yet." }),
          h("div.lx-form-actions", null, btn("ls-btn.small", status.total ? "Make new codes" : "Make backup codes", async () => {
            if (status.total && !(await S.manage.confirm("Make new codes", "Your old codes stop working.", { ok: "Make new codes" }))) return;
            try {
              const { codes } = await core.api("codes_make");
              const text = `Launcher backup codes for ${core.boot.me.name}\nEach code signs you in once.\n\n${codes.join("\n")}\n`;
              S.manage.modal("Your backup codes", h("div.ls-form", null, h("div.ls-sub", { text: "They are shown only this once. Keep them somewhere safe." }), h("div.lxf-codes", null, ...codes.map((c) => h("div", { text: c })))), {
                actions: (close) => [h("a.ls-btn.grey", { href: URL.createObjectURL(new Blob([text], { type: "text/plain" })), download: "backup-codes.txt", text: "Download .txt" }), btn("ls-btn", "Done", close)],
              });
              paint(await core.api("codes_status"));
            } catch (e) { toast(e.message, true); }
          })));
      };
      core.api("codes_status").then(paint).catch((e) => body.replaceChildren(h("div.ls-sub", { text: e.message })));
      return group("Backup codes", "One-time codes that sign you in if you forget your password.", body);
    }
    function backupSignIn(back) {
      const name = h("input.ls-input", { autocomplete: "username", spellcheck: false, autocapitalize: "off" });
      const code = h("input.ls-input", { autocomplete: "one-time-code", maxLength: 20, spellcheck: false, placeholder: "XXXX-XXXX-XXXX" });
      const err = h("div.ls-form-err", { role: "alert" });
      const submit = btn("ls-btn.lx-big", "Sign in", () => attempt(err, async () => {
        if (!name.value.trim() || !code.value.trim()) throw new Error("Enter your username and a code.");
        await busy(submit, async () => {
          const out = await core.api("codes_login", { name: name.value.trim(), code: code.value });
          await ctx.start(true);
          go("#/settings/account");
          toast(`Signed in. Set a new password now. ${out.left} backup code${out.left === 1 ? "" : "s"} left.`);
        });
      }));
      const form = h("form.ls-form.lx-auth-form", { onsubmit: (e) => e.preventDefault(), onkeydown: (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); submit.click(); } } },
        field("Username", name), field("Backup code", code), err, submit);
      setTimeout(() => name.focus(), 0);
      return authShell("Use a backup code", null, form, h("div.lx-auth-foot", null, btn("ls-link", "Back to sign in", back)), "lock");
    }

    // ---- AJ: push notifications (asked only here, never by itself) ----
    const PUSH_KINDS = [["friend", "Friend requests"], ["invite", "Invites"], ["dm", "Direct messages"], ["mention", "Mentions"], ["night", "Game nights (a friend is looking for players)"]];
    const keyBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    function pushGroup() {
      const body = h("div.ls-form.lx-flush", null, h("div.ls-sub", { text: "Checking…" }));
      const paint = async () => {
        if (!("serviceWorker" in navigator) || !("PushManager" in window)) { body.replaceChildren(h("div.ls-sub", { text: "This browser can't show push notifications." })); return; }
        const { key } = await core.api("push_key");
        if (!key) { body.replaceChildren(h("div.ls-sub", { text: "Push notifications aren't set up on this site." })); return; }
        const reg = await navigator.serviceWorker.getRegistration("/");
        const sub = await reg?.pushManager.getSubscription();
        const off = new Set(String(core.pref("pushOff") || "").split(",").filter(Boolean));
        body.replaceChildren(h("div.lx-form-actions", null, btn(sub ? "ls-btn.small.grey" : "ls-btn.small", sub ? "Turn off on this device" : "Turn on for this device", async () => {
          try {
            if (sub) { await core.api("push_unsubscribe", { endpoint: sub.endpoint }); await sub.unsubscribe(); }
            else {
              if ((await Notification.requestPermission()) !== "granted") { toast("The browser didn't allow notifications.", true); return; }
              const r = await navigator.serviceWorker.register("/push-sw.js", { scope: "/" });
              await navigator.serviceWorker.ready;
              const made = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
              await core.api("push_subscribe", { endpoint: made.endpoint });
              toast("On. You get these only while the site is closed.");
            }
            await paint();
          } catch (e) { toast(e.message || "That didn't work.", true); }
        })),
        ...(sub ? PUSH_KINDS.map(([id, label]) => h("label.ls-check", null, h("input", { type: "checkbox", checked: !off.has(id), onchange: (e) => {
          if (e.target.checked) off.delete(id); else off.add(id);
          core.setPrefs({ pushOff: [...off].join(",") }).catch((x) => toast(x.message, true));
        } }), h("span", { text: label }))) : []));
      };
      paint().catch((e) => body.replaceChildren(h("div.ls-sub", { text: e.message })));
      return group("Push notifications", "Sent to this device when you don't have the site open. No email.", body);
    }

    // ---- V: the invite page ----
    const INVITE_KEY = "lx-invite";
    // "<site>/invite/CODE" opens the launcher; the code is kept through signing in or up.
    {
      const m = /^\/invite\/([A-Za-z0-9]{3,32})\/?$/.exec(location.pathname);
      if (m) {
        try { localStorage.setItem(INVITE_KEY, JSON.stringify({ code: m[1], at: Date.now() })); } catch {}
        history.replaceState(null, "", `/#/invite/${m[1]}`);
      }
    }
    const pendingInvite = () => {
      try { const v = JSON.parse(localStorage.getItem(INVITE_KEY) || "null"); return v && Date.now() - v.at < 86_400_000 ? v.code : null; } catch { return null; }
    };
    const clearInvite = () => { try { localStorage.removeItem(INVITE_KEY); } catch {} };
    /** After signing in: on to the invite that brought them here. */
    function openPendingInvite() {
      const code = pendingInvite();
      if (code && !location.hash.startsWith("#/invite/")) history.replaceState(null, "", `/#/invite/${code}`);
    }
    function inviteView(code) {
      clearInvite();
      const card = h("section.pg-card", null, h("div.pg-muted", { text: "You've been invited to a server" }));
      if (/^[A-Za-z0-9]{3,32}$/.test(code || "")) card.append(S.extras.inviteCard(code));
      else card.append(h("div.pg-muted", { text: "That invite link doesn't look right." }));
      card.append(h("a.pg-link", { href: "#/library", text: "Go to the library" }));
      return h("div.pg.pg-invite", null, card);
    }
    // Signed out: the same card above the sign-in form.
    let invitePeek = null;
    function signedOutInvite() {
      const code = pendingInvite();
      if (!code) return null;
      const slot = h("div.ls-card");
      invitePeek ||= core.api("invite_peek", { code }, { quiet: true });
      invitePeek.then((p) => {
        if (!p.server) { slot.replaceChildren(h("div.ls-grow", null, h("b", { text: "Server invite" }), h("div.ls-sub", { text: p.problem || "This invite can't be used." }))); return; }
        slot.replaceChildren(S.ui.helpers.serverIcon(p.server, 48), h("div.ls-grow", null, h("b.ls-ell", { text: p.server.name }),
          h("div.ls-sub", { text: p.ok ? `${p.server.members} members · ${p.server.online} online · Sign in to join` : p.problem })));
      }).catch((e) => slot.replaceChildren(h("div.ls-sub", { text: e.message })));
      return slot;
    }

    // ---- AH: the status page (works signed out) ----
    let status = null, statusAt = 0;
    const PART_ICONS = ["globe", "users", "headphones", "download"];
    const STATE_WORD = { up: "Working", slow: "Slow", down: "Down" };
    function statusView(standalone) {
      const body = h("div", { style: { display: "contents" } });
      const page = h("div.pg.narrow", null, pageHead("Status", "Whether each part of the site is working right now.",
        standalone ? h("a.ls-btn.small.grey", { href: "/", text: "Open the launcher" }) : null), body);
      const paint = () => {
        const s = status;
        if (s.error) {
          body.replaceChildren(h("section.pg-card.pg-overall.down", null, h("span.pg-orb", null, ic("wifiOff", 26)),
            h("div", null, h("h2", { text: "The site can't be reached" }), h("div.pg-muted", { text: "Check your connection, then try again in a minute." }))));
          return;
        }
        const worst = s.parts.some((p) => p.state === "down") ? "down" : s.parts.some((p) => p.state === "slow") ? "slow" : "up";
        const title = worst === "up" ? "Everything is working" : worst === "slow" ? "Some things are slow or limited" : "Something is down";
        body.replaceChildren(
          h(`section.pg-card.pg-overall.${worst}`, null, h("span.pg-orb", null, ic(worst === "up" ? "check" : "alert", 28)),
            h("div", null, h("h2", { text: title }), h("div.pg-muted", { text: `Checked at ${new Date(s.checked).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` }))),
          h("div.pg-parts", null, ...s.parts.map((p, i) => h("section.pg-card.pg-part", null, h("span.pg-ic", null, ic(PART_ICONS[i] || "activity", 20)),
            h("div.ls-grow", null, h("b", { text: p.name }), h("span.pg-muted", { text: p.note || (p.ms != null ? `Answered in ${p.ms} ms` : "No answer") })),
            h(`span.pg-pill.${p.state}`, { text: STATE_WORD[p.state] })))),
          panel("Recent problems", "clock", ...(s.incidents.length
            ? s.incidents.map((i) => h("div.pg-incident" + (i.ends ? ".fixed" : ""), null, h("b", { text: `${longDate(i.starts)}${i.ends ? " · fixed" : ""}` }), h("div", { text: i.text })))
            : [h("div.pg-quiet.pg-muted", null, ic("check", 16), h("span", { text: "Nothing reported in the last two weeks." }))])));
      };
      if (status) paint(); else body.append(h("div.lx-skel.pg-skel"), h("div.lx-skel.pg-skel"));
      if (!status || Date.now() - statusAt > 30_000) {
        statusAt = Date.now();
        core.api("status", {}, { quiet: true }).then((s) => { status = s; paint(); }).catch(() => { status = { error: true }; paint(); });
      }
      return page;
    }

    // ---- lines under the top bar: the TEST marker, site notices ----
    function topNotes() {
      const out = [];
      if (core.boot.me.test) {
        out.push(h("div.lxf-test", { role: "status" }, "TEST account. Nothing here counts.",
          btn("ls-btn.small.grey", "Switch back to your account", () => core.api("test_switch", { back: true }).then(() => { core.forgetBoot(); location.href = "/#/admin/tests"; location.reload(); }, (e) => toast(e.message, true)))));
      }
      const jackbox = S.streaming?.jackboxBanner?.();
      if (jackbox) out.push(jackbox);
      const news = S.extras?.newsBanner();
      if (news) out.push(news);
      return out;
    }

    function aboutSettings(pane) {
      pane.append(paneHead("About", null),
        group("Status", "Whether the site, online rooms, calls and downloads are working.", h("a.ls-btn.small.grey", { href: "#/status", text: "Status page" })));
    }

    core.on("news", () => { if (core.boot) ctx.softRender(); });
    core.on("ev:announce", () => ctx.softRender());
    core.on("jackbox", () => { if (core.boot) ctx.softRender(); });

    return {
      visible, fitsChips, tagFilters, hiddenGames, topList, consoleFacts, chips, hiddenToggle, isHidden, setHidden, gameMenu, gameLine, resumeText, similarRow, topWeek, collectionsView, profileExtras, codesGroup, backupSignIn, pushGroup,
      inviteView, signedOutInvite, openPendingInvite, statusView, topNotes, aboutSettings,
    };
  };
})();
