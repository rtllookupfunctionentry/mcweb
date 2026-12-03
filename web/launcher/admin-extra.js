// Admin pages from the features round (server/adminx.js):
// game health, who's online, player lookup, reports, errors, announcements,
// the weekly digest, collections and test accounts. They're built
// from the same pieces as the other admin pages (stat cards, groups, list rows,
// segmented buttons), so every layout styles them. launcher.js puts them in the
// Admin menu (made with its helpers: ctx).
(() => {
  "use strict";
  globalThis.LauncherAdmin = (ctx) => {
    const { h, S, core, btn, toast, paneHead, group, field, errorState, emptyState, skelRows, shortDate, gameById, hours, artFor, avatar, countPill, lookText } = ctx;
    const ic = (name, size = 16) => S.icon(name, size);
    const when = (t) => (t ? new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "-");
    const gname = (id) => gameById(id)?.name || (id === "launcher" || !id ? "Launcher" : id);
    const mins = (ms) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : hours(ms));
    const num = (n) => Number(n || 0).toLocaleString();
    const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

    // ---- shared pieces ----
    const stat = (n, label, icon, tone = "") => h("div.lx-stat" + (tone ? `.${tone}` : ""), null, h("span.lx-stat-ic", null, ic(icon)),
      h("div.lx-stat-n", { text: typeof n === "number" ? num(n) : n }), h("div.ls-sub", { text: label }));
    const stats = (...items) => h("div.lx-stats", null, ...items);
    const chip = (text, tone = "") => h("span.lx-chip" + (tone ? `.${tone}` : ""), { text });
    const acts = (...kids) => h("div.lxa-acts", null, ...kids.filter(Boolean));
    const seg = (options, current, pick) => h("div.ls-seg.lxa-seg", { role: "group" }, ...options.map(([v, label]) =>
      h("button.ls-seg-btn" + (v === current ? ".on" : ""), { type: "button", "aria-pressed": String(v === current), onclick: () => pick(v) }, label)));
    const gameIc = (id) => { const g = gameById(id); return g ? artFor(g, "icon") : h("span.lx-trow-ic", null, ic("globe")); };
    /** A game or a player as a table's first cell: its picture, its name, and a line under it. */
    const lead = (pic, name, sub) => h("div.lxa-lead", null, pic, h("div.ls-grow", null, h("b.lxa-name", { text: name }), sub ? h("span.ls-sub", { text: sub }) : null));
    const gameLead = (id, sub) => lead(gameIc(id), gname(id), sub);
    const personLead = (name, sub, status) => lead(avatar({ name }, 32, status), name, sub);

    /** A list row like the Accounts page's. */
    const row = (pic, title, sub, end, onclick) => h("div.lx-trow" + (onclick ? ".ls-click" : ""), onclick ? { onclick, tabindex: 0, role: "button", onkeydown: (e) => { if (e.key === "Enter") onclick(); } } : null,
      pic, h("div.ls-grow", null, h("span.lx-trow-name", null, title), sub ? h("div.ls-sub", { text: sub }) : null), end ? h("div.lx-trow-acts", null, ...[].concat(end).filter(Boolean)) : null);
    const list = (rows, empty) => h("div.lx-table.lxa-list", null, ...(rows.length ? rows : [h("div.lxa-empty", { text: empty })]));

    /** A table in the site's card, with columns that sort on a click. cols: [{label, value(row), show(row), num, wrap, plain}] */
    function table(cols, rows, opts = {}) {
      let by = opts.sort ?? 0, down = opts.down ?? true;
      const wrap = h("div.lx-table.lxa-table-card");
      const paint = () => {
        const sorted = [...rows].sort((a, b) => {
          const x = cols[by].value(a), y = cols[by].value(b);
          const n = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""));
          return down ? -n : n;
        });
        const cls = (c) => (c.num ? ".num" : "") + (c.wrap ? ".wrap" : "");
        wrap.replaceChildren(h("table.lxa-table", null, h("thead", null, h("tr", null, ...cols.map((c, i) => h("th" + cls(c), { "aria-sort": i === by ? (down ? "descending" : "ascending") : null },
          c.plain ? null : h("button" + (i === by ? ".on" : ""), { type: "button", onclick: () => { if (by === i) down = !down; else { by = i; down = typeof cols[i].value(rows[0]) === "number"; } paint(); } },
            c.label, i === by ? ic(down ? "chevronDown" : "chevronUp", 13) : null))))),
        h("tbody", null, ...sorted.map((r) => h("tr" + (opts.bad?.(r) ? ".bad" : ""), null, ...cols.map((c) => h("td" + cls(c), null, c.show ? c.show(r) : String(c.value(r) ?? ""))))))));
      };
      if (!rows.length) return list([], opts.empty || "Nothing here.");
      paint();
      return wrap;
    }
    const section = (title, count, ...kids) => h("section.lxa-section", null, h("div.lxa-section-head", null, h("h3", { text: title }), count != null ? countPill(count) : null), ...kids);

    /** A pane that loads from one route and paints; paint gets (box, data, reload-with-body). */
    function page(pane, title, sub, route, paint, body = {}) {
      const box = h("div.lxa", null, skelRows(5));
      pane.append(paneHead(title, sub), box);
      const load = async (b = body) => {
        try { const d = await core.api(route, b); if (box.isConnected || !box.dataset.done) { box.dataset.done = "1"; box.replaceChildren(); paint(box, d, load); } }
        catch (e) {
          if (box.dataset.done) toast(e.message, true);
          else box.replaceChildren(errorState(`Couldn't load ${title.toLowerCase()}`, e.message, () => { box.replaceChildren(skelRows(5)); load(b); }));
        }
      };
      load();
      return load;
    }
    const askDays = (name) => S.manage.ask(`Suspend ${name}`, "For how many days? (1 to 365)", { ok: "Suspend", label: "Days", value: "1", danger: true });

    // ---- A ----
    function health(pane) {
      page(pane, "Game health", "Installs and launches are all time. Failed starts and devices are from the last 30 days.", "admin_health", (box, d) => {
        const rows = d.games.filter((g) => g.installs || g.launches || g.fails);
        const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
        const bad = rows.filter((r) => r.fails).length;
        box.append(stats(stat(sum("launches"), "launches", "play"), stat(sum("installs"), "installs", "download"),
          stat(sum("fails"), "failed starts", "alert", sum("fails") ? "over" : "ok"), stat(bad, `game${bad === 1 ? "" : "s"} with failures`, "activity", bad ? "warn" : "ok")));
        box.append(section("Games", rows.length, table([
          { label: "Game", value: (r) => r.name, show: (r) => gameLead(r.id) },
          { label: "Failed", num: true, value: (r) => r.fails, show: (r) => (r.fails ? h("span", { title: `${plural(r.failPlayers, "player")}, ${r.failLow} on low-end devices` }, chip(`${num(r.fails)} · ${plural(r.failPlayers, "player")}`, "bad")) : chip("None", "live")) },
          { label: "Players 7d", num: true, value: (r) => r.p7 },
          { label: "30d", num: true, value: (r) => r.p30 },
          { label: "Launches", num: true, value: (r) => r.launches, show: (r) => num(r.launches) },
          { label: "Installs", num: true, value: (r) => r.installs },
          { label: "Session", num: true, value: (r) => r.avgMs, show: (r) => (r.avgMs ? mins(r.avgMs) : "-") },
          { label: "Low-end / normal", num: true, value: (r) => r.low, show: (r) => `${r.low} / ${r.normal}` },
        ], rows, { sort: 1, empty: "No plays yet." })));
        if (d.reasons.length) {
          box.append(section("Why they failed", d.reasons.length, list(d.reasons.map((r) => row(gameIc(r.game), r.msg, `${gname(r.game)} · last ${when(r.last)}`, chip(plural(r.n, "time"), "bad"))), "")));
        }
      });
    }

    // ---- AG ----
    function online(pane) {
      const load = page(pane, "Who's online", "Updates every 15 seconds while this page is open. Room codes stay hidden.", "admin_online", (box, d) => {
        box.append(stats(stat(d.total, "online", "users"), stat(d.playing, "playing", "gamepad"), stat(d.rooms.length, "open rooms", "globe"), stat(d.calls.length, "voice calls", "headphones")));
        const people = (players) => h("div.lxa-people", null, ...players.map((p) => h("a.lxa-person", { href: `#/admin/lookup/${encodeURIComponent(p.name)}`, title: p.activity || "Look up" }, avatar({ name: p.name }, 28, "online"),
          h("span.ls-grow", null, h("b", { text: p.name }), h("span.ls-sub", { text: p.activity || (p.test ? "Test account" : "Online") })))));
        if (!d.total) box.append(emptyState("users", "Nobody's online", "Players show up here while they have the site open."));
        for (const g of d.games) box.append(group(gname(g.game), plural(g.players.length, "player"), people(g.players)));
        if (d.idle.length) box.append(group("On the site, not in a game", plural(d.idle.length, "person", "people"), people(d.idle)));
        box.append(section("Open rooms", d.rooms.length, list(d.rooms.map((r) => row(gameIc(r.game), `${r.host}'s ${gname(r.game)} room`, r.activity || "", r.players ? chip(plural(r.players, "player"), "soon") : null)), "No open rooms.")));
        box.append(section("Voice calls", d.calls.length, list(d.calls.map((c) => row(h("span.lx-trow-ic", null, ic("headphones")), c.people.join(", "), c.kind, chip(plural(c.people.length, "person", "people"), "live"))), "No calls going on.")));
      });
      const alive = pane.lastElementChild;
      const timer = setInterval(() => { if (!alive.isConnected) { clearInterval(timer); return; } if (!document.hidden) load(); }, 15_000);
    }

    // ---- AF ----
    function lookup(pane, rest) {
      const input = h("input.ls-input", { type: "search", placeholder: "Search by username or display name", "aria-label": "Username", value: rest?.[0] ? decodeURIComponent(rest[0]) : "", spellcheck: false, autocomplete: "off" });
      const out = h("div.lxa");
      const run = async (body) => {
        out.replaceChildren(skelRows(4));
        try {
          const d = await core.api("admin_lookup", body);
          out.replaceChildren();
          if (d.matches) {
            out.append(section("Matches", d.matches.length, list(d.matches.map((m) => row(avatar({ name: m.name }, 32), m.name, `#${m.id}`, ic("chevronRight"), () => run({ id: m.id }))), "Nobody matches.")));
            return;
          }
          player(out, d, () => run({ id: d.user.id }));
        } catch (e) { out.replaceChildren(h("div.ls-form-err", { text: e.message })); }
      };
      const form = h("form.lxa-search", { onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) run({ name: input.value.trim() }); } },
        h("div.lxa-search-box", null, ic("search"), input), h("button.ls-btn", { type: "submit" }, "Look up"));
      pane.append(paneHead("Player lookup", "Looking changes nothing. Every action asks first."), form, out);
      if (input.value) run({ name: input.value });
      else out.append(emptyState("search", "Look someone up", "Their account, devices, play time, reports, blocks and name history in one place."));
    }
    function player(out, d, again) {
      const u = d.user;
      const act = async (title, text, route, body, danger = true) => {
        if (!(await S.manage.confirm(title, text, { ok: title, danger }))) return;
        try { await core.api(route, { id: u.id, ...body }); toast("Done."); again(); } catch (e) { toast(e.message, true); }
      };
      const suspended = u.suspendedUntil;
      out.append(h("div.lx-account-card.lxa-who", null, avatar({ name: u.name, avatar: u.avatar }, 76, u.online ? "online" : "offline"), h("div.ls-grow", null,
        h("div.lx-account-name", null, u.name, ...S.nametags(u.name, { max: 6 })),
        h("div.ls-sub", { text: [u.displayName ? `Shows as ${u.displayName}` : null, `#${u.id}`, `joined ${shortDate(u.created)}`, plural(u.friends, "friend")].filter(Boolean).join(" · ") }),
        h("div.lxa-chips", null, u.online ? chip(u.game ? `Playing ${gname(u.game)}` : "Online", "live") : chip(`Last seen ${when(u.lastSeen)}`, "off"),
          u.admin ? chip(u.admin === "head" ? "Head admin" : "Admin", "soon") : null, suspended ? chip(`Suspended until ${when(suspended)}`, "bad") : null,
          u.banned ? chip("Banned", "bad") : null, u.disabled ? chip("Disabled", "bad") : null, u.test ? chip("Test account", "soon") : null),
        u.reason && (suspended || u.banned) ? h("div.ls-sub", { text: `Reason: ${u.reason}` }) : null,
        u.look && lookText ? h("div.ls-sub", { text: lookText(u.look) }) : null,
        u.admin === "head" ? null : acts(
          suspended ? btn("ls-btn.small.grey", "Unsuspend", () => act("Unsuspend", `Let ${u.name} back in now?`, "admin_suspend", { lift: true }, false))
            : btn("ls-btn.small.red", "Suspend", async () => {
              const days = await askDays(u.name);
              if (days === null) return;
              try { await core.api("admin_suspend", { id: u.id, days: Number(days) }); toast("Suspended."); again(); } catch (e) { toast(e.message, true); }
            }),
          btn("ls-btn.small.grey", "Reset name", async () => {
            const name = await S.manage.ask(`Rename ${u.name}`, "The new username. They are signed out and use it from then on.", { ok: "Rename", label: "New name" });
            if (!name) return;
            try { await core.api("admin_rename", { id: u.id, name }); toast("Renamed."); again(); } catch (e) { toast(e.message, true); }
          }),
          btn("ls-btn.small.grey", "Sign out everywhere", () => act("Sign out everywhere", `Sign ${u.name} out of every browser?`, "admin_revoke", {})),
          h("a.ls-btn.small.grey", { href: `#/admin/accounts/${u.id}`, text: "Account page" })))));
      const total = d.play.reduce((a, p) => a + p.ms, 0);
      out.append(stats(stat(total ? hours(total) : "0", "played", "clock"), stat(d.play.length, "games", "gamepad"),
        stat(d.reportsAbout.length, "reports about them", "alert", d.reportsAbout.length ? "warn" : ""), stat(d.blockedBy, "have blocked them", "ban", d.blockedBy ? "warn" : "")));
      out.append(section("Play time", d.play.length, table([
        { label: "Game", value: (r) => gname(r.game), show: (r) => gameLead(r.game) }, { label: "Time", num: true, value: (r) => r.ms, show: (r) => mins(r.ms) }, { label: "Launches", num: true, value: (r) => r.launches },
        { label: "Last played", num: true, value: (r) => r.last, show: (r) => when(r.last) }, { label: "Device", value: (r) => (r.low === 1 ? "Low-end" : r.low === 0 ? "Normal" : "-") }], d.play, { sort: 1, empty: "No plays yet." })));
      out.append(section("Signed-in devices", d.sessions.length, list(d.sessions.map((s) => row(h("span.lx-trow-ic", null, ic(/Android|iOS/.test(s.agent) ? "phoneDevice" : "monitor")), s.agent, `Signed in ${shortDate(s.created)} · last used ${when(s.lastUsed)}`)), "Not signed in anywhere.")));
      const reports = (items) => list(items.map((r) => row(h("span.lx-trow-ic", null, ic("alert")), `${r.reason}${r.name ? ` · ${r.name}` : ""}`, [r.note, when(r.created)].filter(Boolean).join(" · "), chip(r.status, r.status === "open" ? "soon" : "off"))), "");
      // (sections with something in them show in full; the empty ones share one line at the end)
      const parts = [
        ["Reports about them", d.reportsAbout, () => reports(d.reportsAbout), "nobody has reported them"],
        ["Reports they made", d.reportsBy, () => reports(d.reportsBy), "they haven't reported anyone"],
        ["Blocks", d.blocks, () => list(d.blocks.map((n) => row(avatar({ name: n }, 32), n, "They block this person")), ""), "they don't block anyone"],
        ["Name history", d.names, () => list(d.names.map((n) => row(h("span.lx-trow-ic", null, ic("edit")), `${n.from} to ${n.to}`, shortDate(n.at))), ""), "never renamed"],
        ["Moderation history", d.history, () => list(d.history.map((r) => row(h("span.lx-trow-ic", null, ic("shield")), r.action.replace("admin.", "").replace(/_/g, " "),
          [when(r.at), r.detail?.reason, r.detail?.from ? `${r.detail.from} to ${r.detail.to}` : null].filter(Boolean).join(" · "))), ""), "no admin actions"],
        ["Servers", d.servers, () => list(d.servers.map((n) => row(h("span.lx-trow-ic", { text: n[0].toUpperCase() }), n, "Member")), ""), "in no servers"],
      ];
      for (const [title, items, draw] of parts) if (items.length) out.append(section(title, items.length, draw()));
      const none = parts.filter(([, items]) => !items.length).map(([, , , empty]) => empty);
      if (none.length) out.append(h("p.ls-sub.lxa-none", null, ic("check"), h("span", { text: none.join(" · ").replace(/^./, (c) => c.toUpperCase()) + "." })));
    }

    // ---- I ----
    function reports(pane) {
      let view = "open";
      const load = page(pane, "Reports", "You only see the messages a player attached by reporting one.", "admin_reports", (box, d) => {
        box.append(seg([["open", `Open · ${d.open}`], ["done", "Handled"]], view, (v) => { view = v; load({ view }); }));
        if (!d.reports.length) box.append(emptyState("shield", view === "open" ? "No open reports" : "Nothing handled yet", "Reports players send show up here."));
        for (const r of d.reports) {
          const set = (status) => load({ view, id: r.id, status });
          const body = (m) => (/^::imgs?::/.test(m.body)
            ? h("span", null, ...(m.body.match(/[0-9a-f]{32}/g) || []).map((id) => h("a.lxa-pic", { href: `/api/img/${id}`, target: "_blank", rel: "noopener" }, h("img", { src: `/api/img/${id}`, alt: "Reported picture", loading: "lazy" }))), m.body.includes("\n") ? h("div", { text: m.body.slice(m.body.indexOf("\n") + 1) }) : null)
            : h("span", { text: m.body }));
          box.append(h("section.lx-group.lxa-report", null, h("div.lx-group-body", null,
            h("div.lxa-report-head", null, avatar({ name: r.target }, 40), h("div.ls-grow", null, h("b.lxa-name", { text: r.target }),
              h("div.ls-sub", { text: `Reported by ${r.by} · ${when(r.at)}` })),
              h("div.lxa-chips", null, chip(r.reason, "bad"), r.total > 1 ? chip(`${r.total} reports in all`, "soon") : null, r.suspendedUntil ? chip("Suspended now", "bad") : null, r.banned ? chip("Banned", "bad") : null, r.status !== "open" ? chip(r.status, "off") : null)),
            r.note ? h("p.lxa-note", { text: r.note }) : null,
            r.context ? h("div.lxa-chat", null, ...r.context.map((m) => h("div.lxa-msg" + (m.id === r.msg ? ".hit" : ""), null, avatar({ name: m.from }, 28), h("div.ls-grow", null, h("div", null, h("b", { text: m.from }), h("span.ls-sub", { text: ` ${when(m.at)}` })), body(m))))) : null,
            acts(r.suspendedUntil ? null : btn("ls-btn.small.red", "Suspend", async () => {
              const days = await askDays(r.target);
              if (days === null) return;
              try { await core.api("admin_suspend", { id: r.targetId, days: Number(days), reason: r.reason }); toast("Suspended."); set("actioned"); } catch (e) { toast(e.message, true); }
            }),
            r.status === "open" ? btn("ls-btn.small.grey", "Dismiss", () => set("dismissed")) : btn("ls-btn.small.grey", "Reopen", () => set("open")),
            h("a.ls-btn.small.grey", { href: `#/admin/lookup/${encodeURIComponent(r.target)}`, text: "Look up" })))));
        }
      }, { view });
    }

    // ---- U ----
    function errors(pane) {
      const load = page(pane, "Errors", "Browser errors, grouped by message and place. Never anything a player typed.", "admin_errors", (box, d) => {
        if (!d.errors.length) { box.append(emptyState("check", "No errors reported", "Errors from players' browsers show up here, grouped.")); return; }
        const seen = d.errors.reduce((a, r) => a + r.count, 0);
        box.append(stats(stat(d.errors.length, "different errors", "alert", "warn"), stat(seen, "times seen", "activity"), stat(new Set(d.errors.flatMap((r) => r.games)).size, "places affected", "gamepad")));
        box.append(h("div.lxa-bar", null, h("span.ls-grow"), btn("ls-btn.small.grey", [ic("trash", 14), "Clear all"], async () => { if (await S.manage.confirm("Clear all errors", "Remove every grouped error?", { ok: "Clear", danger: true })) load({ clear: "all" }); })));
        box.append(h("div.lx-table.lxa-list", null, ...[...d.errors].sort((a, b) => b.last - a.last).map((r) => h("div.lx-trow.lxa-error", null,
          h("span.lxa-count", { title: "Times seen", text: r.count > 999 ? "999+" : String(r.count) }),
          h("div.ls-grow", null, h("code.lxa-code", { text: r.message }),
            h("div.ls-sub", { text: [r.file ? `${r.file}:${r.line}` : null, `last ${when(r.last)}`].filter(Boolean).join(" · ") }),
            h("div.lxa-chips", null, ...r.games.map((g) => chip(gname(g))), ...r.devices.map((x) => chip(x, x === "low-end" ? "soon" : "off")))),
          h("button.ls-x", { type: "button", title: "Remove", "aria-label": "Remove this error", onclick: () => load({ clear: r.id }) }, ic("x", 15))))));
      });
    }

    // ---- S / AH ----
    function announce(pane) {
      const load = page(pane, "Announcements", "A notice shows to players as a slim banner until they dismiss it. A status problem shows on the status page.", "admin_announcements", (box, d) => {
        const local = (ms) => { if (!ms) return ""; const t = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000); return t.toISOString().slice(0, 16); };
        let editing = null, kindNow = "notice";
        const kindBox = h("div");
        const paintKind = () => kindBox.replaceChildren(seg([["notice", "Notice (banner)"], ["incident", "Status page problem"]], kindNow, (v) => { kindNow = v; paintKind(); }));
        const body = h("input.ls-input", { maxLength: 300, placeholder: "Calls may drop for a few minutes tonight." });
        const link = h("input.ls-input", { maxLength: 300, placeholder: "Optional: https://... or #/status" });
        const starts = h("input.ls-input", { type: "datetime-local" });
        const ends = h("input.ls-input", { type: "datetime-local" });
        const save = btn("ls-btn", "Post", () => load({ save: { id: editing, kind: kindNow, body: body.value, link: link.value.trim(), starts: starts.value ? new Date(starts.value).getTime() : 0, ends: ends.value ? new Date(ends.value).getTime() : 0 } }));
        const clear = btn("ls-btn.grey", "Clear", () => fill(null));
        const fill = (a) => { editing = a?.id || null; kindNow = a?.kind || "notice"; paintKind(); body.value = a?.body || ""; link.value = a?.link || ""; starts.value = local(a?.starts); ends.value = local(a?.ends); save.textContent = a ? "Save changes" : "Post"; if (a) body.focus(); };
        paintKind();
        box.append(group("New announcement", null, h("div.ls-form.lx-flush", null, kindBox, field("Text", body), field("Link", link),
          h("div.lx-form-pair", null, field("Starts", starts, "Empty: now"), field("Ends", ends, "Empty: never")), h("div.lxa-form-actions", null, clear, save))));
        const now = Date.now();
        const state = (r) => (r.ends && r.ends <= now ? chip("Ended", "off") : r.starts > now ? chip("Scheduled", "soon") : chip("Showing", "live"));
        box.append(section("Posted", d.list.length, list(d.list.map((r) => row(h("span.lx-trow-ic", null, ic(r.kind === "incident" ? "activity" : "megaphone")), r.body,
          `${r.kind === "incident" ? "Status page" : "Banner"} · from ${when(r.starts)}${r.ends ? ` to ${when(r.ends)}` : ""}`,
          [state(r), btn("ls-btn.small.grey", "Edit", () => fill(r)), r.ends && r.ends <= now ? null : btn("ls-btn.small.grey", "End now", () => load({ save: { ...r, ends: Date.now(), starts: Math.min(r.starts, Date.now() - 1000) } })),
            btn("ls-btn.small.red", "Delete", async () => { if (await S.manage.confirm("Delete announcement", "Remove it for everyone?", { ok: "Delete", danger: true })) load({ delete: r.id }); })])), "Nothing posted yet.")));
      });
    }

    // ---- AP ----
    function digest(pane) {
      page(pane, "Weekly digest", "The last 7 days against the 7 before them.", "admin_digest", (box, d) => {
        const ICON = { newPlayers: "userPlus", active: "users", fails: "alert", errors: "activity", reports: "shield" };
        const BAD_UP = new Set(["fails", "errors", "reports"]);
        const show = (id, n) => num(n);
        box.append(h("div.lx-stats.lxa-digest", null, ...d.rows.map((r) => {
          const c = r.now - r.before;
          const good = c === 0 ? null : BAD_UP.has(r.id) ? c < 0 : c > 0;
          return h("div.lx-stat", null, h("span.lx-stat-ic", null, ic(ICON[r.id] || "activity")), h("div.lx-stat-n", { text: show(r.id, r.now) }),
            h("div.ls-sub", { text: r.label }),
            h("div.lxa-delta" + (good === null ? "" : good ? ".good" : ".bad"), null, c ? [ic(c > 0 ? "arrowUp" : "arrowDown", 13), `${show(r.id, Math.abs(c))} on the week before`] : "Same as the week before"));
        })));
        const most = Math.max(1, ...d.games.map((g) => g.ms));
        box.append(section("Most played this week", d.games.length, list(d.games.map((g) => row(gameIc(g.game), gname(g.game), `${mins(g.ms)} · ${plural(g.players, "player")}`,
          h("div.lx-bar.lxa-share", null, h("span", { style: { width: `${(g.ms / most) * 100}%` } })))), "No plays this week.")));
      });
    }

    // ---- AO ----
    function collections(pane) {
      const load = page(pane, "Collections", "Groups on the Collections page: every game with a filter tag, or a list you pick.", "admin_collections", (box, d) => {
        const edit = (c) => {
          const name = h("input.ls-input", { value: c.name || "", maxLength: 40 });
          const tag = h("input.ls-input", { value: c.tag || "", maxLength: 20, placeholder: "online" });
          const sort = h("input.ls-input", { type: "number", value: c.sort || 0 });
          const picked = new Set(c.games || []);
          const games = h("div.lxa-picks", null, ...core.boot.games.map((g) => h("label.lxa-pick", null,
            h("input", { type: "checkbox", checked: picked.has(g.id), onchange: (e) => (e.target.checked ? picked.add(g.id) : picked.delete(g.id)) }), artFor(g, "icon"), h("span.ls-ell", { text: g.name }))));
          S.manage.modal(c.id ? `Edit ${c.name}` : "New collection", h("div.ls-form", null, field("Name", name),
            h("div.lx-form-pair", null, field("Filter tag", tag, "Used when no games are picked."), field("Order", sort)), h("div.ls-sect", { text: "Games" }), games), {
            wide: true,
            actions: (close) => [c.id ? btn("ls-btn.red", "Delete", () => { load({ delete: c.id }); ctx.dropCache("collections"); close(); }) : null, btn("ls-btn.grey", "Cancel", close),
              btn("ls-btn", "Save", () => { load({ save: { id: c.id, name: name.value, tag: tag.value.trim(), sort: Number(sort.value) || 0, games: [...picked] } }); close(); ctx.dropCache("collections"); })].filter(Boolean),
          });
        };
        box.append(h("div.lxa-bar", null, h("span.ls-grow"), btn("ls-btn.small", [ic("plus", 14), "New collection"], () => edit({ sort: d.collections.length }))));
        box.append(list(d.collections.map((c) => {
          const games = c.games.length ? c.games.map(gameById).filter(Boolean) : core.boot.games.filter((g) => g.tags?.includes(c.tag));
          return row(h("span.lx-trow-ic", null, ic("library")), c.name, c.games.length ? `${plural(games.length, "game")}, picked by hand` : `${plural(games.length, "game")} tagged "${c.tag}"`,
            [h("span.lxa-stack", null, ...games.slice(0, 5).map((g) => artFor(g, "icon"))), btn("ls-btn.small.grey", "Edit", () => edit(c))]);
        }), "No collections yet."));
      });
    }

    // ---- AQ ----
    function tests(pane) {
      const box = h("div.lxa", null, skelRows(3));
      pane.append(paneHead("Test accounts", "Up to 3, marked TEST everywhere and left out of stats and leaderboards. They start as your friends."), box);
      const paint = (items) => {
        box.replaceChildren(
          h("div.lxa-bar", null, h("span.ls-sub.ls-grow", { text: `${items.length} of 3 made` }), items.length < 3 ? btn("ls-btn.small", [ic("plus", 14), "Make a test account"], () => core.api("admin_test_make").then((d) => paint(d.tests), (e) => toast(e.message, true))) : null),
          list(items.map((t) => row(avatar(t, 36), h("span", null, t.name, ...S.nametags(t.name)), "Switching signs this browser in as it. A banner at the top switches you back.",
            btn("ls-btn.small", "Switch to it", () => core.api("test_switch", { id: t.id }).then(() => { core.forgetBoot(); location.href = "/#/library"; location.reload(); }, (e) => toast(e.message, true))))), "No test accounts yet."),
          h("p.lxa-hint", { text: "To test two at once, open a private window, switch there, and keep this window on your own account." }));
      };
      core.api("test_state").then((d) => paint(d.tests), (e) => box.replaceChildren(h("div.ls-form-err", { text: e.message })));
    }

    // ---- player-hosted Minecraft servers ----
    function hosted(pane) {
      const load = page(pane, "Hosted servers", "Minecraft servers players run on their own PCs. Taking one down stops it and takes it off every list.", "admin_hosted", (box, d) => {
        if (d.done) { load({}); return; }
        if (!d.servers.length) box.append(emptyState("monitor", "No hosted servers", "Servers players make on the Server Hosting page show up here."));
        else box.append(section("Servers", d.servers.length, list(d.servers.map((v) => row(h("span.lx-trow-ic", null, ic("monitor")), v.name,
          [`${v.owner}`, v.access === "public" ? "Public" : "Private", v.online ? `On, ${v.players.length ? v.players.join(", ") : "nobody playing"}` : v.seen ? `Last on ${when(v.seen)}` : "Never started",
            v.disabled ? `Taken down${v.why ? `: ${v.why}` : ""}` : null, v.description].filter(Boolean).join(" · "),
          btn("ls-btn.small" + (v.disabled ? ".grey" : ".red"), v.disabled ? "Restore" : "Take down", async () => {
            if (!v.disabled && !(await S.manage.confirm(`Take down ${v.name}`, "It stops now and stays off until you restore it.", { ok: "Take down", danger: true }))) return;
            try { await core.api("admin_hosted_takedown", { id: v.id, off: !v.disabled }); load({}); } catch (e) { toast(e.message, true); }
          }))), "")));
      });
    }

    // ---- Balatro mods players can add with one press (server/balatromods.js) ----
    function mods(pane) {
      let editing = 0;
      page(pane, "Balatro mods", "Mods players add with one press under Balatro's Mods. Each zip stays in your Google Drive and the site passes it on.", "admin_balatro_mods", (box, d, load) => {
        const input = (label, props) => h("input.ls-input", { "aria-label": label, ...props });
        const link = input("Google Drive link", { type: "url", maxLength: 500, placeholder: "https://drive.google.com/file/d/..." });
        const title = input("Mod name", { maxLength: 60 });
        const about = input("Short description", { maxLength: 200 });
        const author = input("Made by", { maxLength: 80 });
        const source = input("Source link", { type: "url", maxLength: 300, placeholder: "https://..." });
        const license = input("What lets you share it", { maxLength: 200, placeholder: "MIT license, or: the author said yes on (date)" });
        const allowed = h("input", { type: "checkbox" });
        const old = d.mods.find((m) => m.id === editing);
        if (old) for (const [el, v] of [[link, old.link], [title, old.title], [about, old.about], [author, old.author], [source, old.source], [license, old.license]]) el.value = v;
        const draw = (next) => { box.replaceChildren(); paintAll(next); };
        const save = btn("ls-btn.small", old ? "Check and save" : "Check and add", async () => {
          save.disabled = true;
          save.textContent = "Checking the file...";
          try {
            const next = await core.api("admin_balatro_mod_save", { id: old?.id, link: link.value, title: title.value, about: about.value, author: author.value, source: source.value, license: license.value, allowed: allowed.checked });
            editing = 0;
            toast(old ? "Saved." : "Added. Players can get it now.");
            draw(next);
          } catch (e) {
            toast(e.message, true);
            save.disabled = false;
            save.textContent = old ? "Check and save" : "Check and add";
          }
        });
        const act = async (m, action) => {
          if (action === "delete" && !(await S.manage.confirm(`Delete ${m.title}`, "It leaves the list. Players who added it keep their copy.", { ok: "Delete", danger: true }))) return;
          try {
            const next = await core.api("admin_balatro_mod_act", { id: m.id, action });
            if (action === "delete" && editing === m.id) editing = 0;
            draw(next);
          } catch (e) { toast(e.message, true); }
        };
        // A whole Drive folder at once: the server lists its zips (names etc. from mod-catalog.js), then each is added like a single one.
        const folderLink = input("Google Drive folder link", { type: "url", maxLength: 500, placeholder: "https://drive.google.com/drive/folders/..." });
        const folderOk = h("input", { type: "checkbox" });
        const found = h("div");
        const why = (m) => m.onList ? "Already on the list" : !m.known ? "Not in the mod catalog: add it on its own below" : !m.license ? "No license found: add it on its own once its author says yes" : m.size > 40e6 ? "Over 40 MB, too big to pass through" : "";
        const find = btn("ls-btn.small", "Find mods", async () => {
          find.disabled = true;
          find.textContent = "Looking...";
          try {
            const { mods: inFolder } = await core.api("admin_balatro_mod_folder", { link: folderLink.value });
            const ready = inFolder.filter((m) => !why(m));
            const progress = h("div.ls-sub", { text: inFolder.length ? `${ready.length} of ${inFolder.length} zips can be added.` : "No mod zips found. Check the folder is shared with Anyone with the link." });
            const addAll = ready.length ? btn("ls-btn.small", `Add ${ready.length} mods`, async () => {
              if (!folderOk.checked) { toast("Tick the box to confirm you're allowed to share them.", true); return; }
              addAll.disabled = true;
              const failed = [];
              let next = null;
              for (const [i, m] of ready.entries()) {
                progress.textContent = `Adding ${i + 1} of ${ready.length}: ${m.title}`;
                try { next = await core.api("admin_balatro_mod_save", { link: m.link, title: m.title, about: m.about, author: m.author, source: m.source, license: m.license, allowed: true }); }
                catch (e) { failed.push(`${m.title}: ${e.message}`); }
              }
              toast(failed.length ? `Added ${ready.length - failed.length}. Not added: ${failed.join(" ")}` : `Added ${ready.length}. Players can get them now.`, failed.length > 0);
              if (next) draw(next); else { addAll.disabled = false; progress.textContent = ""; }
            }) : null;
            found.replaceChildren(progress, addAll ? h("div.lx-form-actions", null, addAll) : "",
              list(inFolder.map((m) => row(h("span.lx-trow-ic", null, ic("plus")), m.title || m.file, [m.file, why(m)].filter(Boolean).join(" · "), []))));
          } catch (e) { toast(e.message, true); }
          find.disabled = false;
          find.textContent = "Find mods";
        });
        function paintAll(data) {
          if (data !== d) { d = data; load({}); return; }
          if (!d.keySet) box.append(h("div.lx-group", null, h("b", { text: "The Google Drive key isn't set up yet" }), h("div.ls-sub", { text: "Adding and downloading mods needs it. The steps are in docs/BALATRO-MODS.md." })));
          if (!old) box.append(group("Add a folder of mods", "Share the Drive folder with Anyone with the link, then paste its link. Mods from the site's mod list get their name and details filled in.",
            h("div.ls-form.lx-flush", null, field("Google Drive folder link", folderLink),
              h("label.ls-check", null, folderOk, h("span", { text: "I'm allowed to share these, and they have none of Balatro's own files." })),
              h("div.lx-form-actions", null, find), found)));
          box.append(group(old ? `Change ${old.title}` : "Add a mod", "Share the zip in Drive with Anyone with the link, then paste its link. The site downloads it once to check that it can run.",
            h("div.ls-form.lx-flush", null, field("Google Drive link", link), field("Mod name", title), field("Short description", about), field("Made by", author), field("Source link", source), field("What lets you share it", license),
              h("label.ls-check", null, allowed, h("span", { text: "I'm allowed to share this, and it has none of Balatro's own files." })),
              h("div.lx-form-actions", null, save, old ? btn("ls-btn.small.grey", "Cancel", () => { editing = 0; load({}); }) : null))));
          box.append(section("On the list", d.mods.length, list(d.mods.map((m) => row(h("span.lx-trow-ic", null, ic("plus")), m.title,
            [`by ${m.author}`, m.file, `${m.size < 1e6 ? `${Math.max(1, Math.round(m.size / 1e3))} KB` : `${(m.size / 1e6).toFixed(1)} MB`}`, m.license,
              m.changed ? "Paused: the file in Drive changed" : m.listed ? null : "Hidden"].filter(Boolean).join(" \u00b7 "),
            [m.changed ? btn("ls-btn.small", "Check new file", () => act(m, "approve")) : null,
              btn("ls-btn.small.grey", "Edit", () => { editing = m.id; load({}); }),
              btn("ls-btn.small.grey", m.listed ? "Hide" : "Show", () => act(m, m.listed ? "hide" : "show")),
              btn("ls-btn.small.red", "Delete", () => act(m, "delete"))])), "No mods listed yet.")));
        }
        paintAll(d);
      });
    }

    return {
      pages: { health, online, lookup, reports, errors, announce, digest, collections, hosted, mods, tests },
      shown: (can, head) => ({
        health: can("view_usage") || can("game_registry"), online: can("view_accounts"), lookup: can("view_accounts"), reports: can("suspend"), errors: can("view_usage"),
        announce: can("banner"), digest: can("view_usage"), collections: can("game_registry"), hosted: can("suspend"), mods: can("game_registry"), tests: head,
      }),
    };
  };
})();
