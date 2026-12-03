// "The Sequel" in the launcher: the Horizon Server's community world border
// (server/sequel.js, docs/SEQUEL.md). Players give tribute at an altar; a filled
// tier grows the border, pays rewards and (some tiers) names Smiths.
//
//   card()        the card on the Horizon panel in the library
//   page(game)    the full page, #/library/horizon/sequel (#/sequel gets there too);
//                 before the server's first report it is the announcement
//   admin(pane)   Admin > Horizon: the editor for the whole config
//   tags(list)    the Owner / Smith tags by a name
//
// launcher.js hands over its helpers (lx) and calls these; the items are drawn
// by mcui.js (inventory slots and tooltips) and the config's rules are
// sequel-config.js (the same file the server checks a save with).
globalThis.LauncherSequel = (lx) => {
  const { S, core, h, btn, avatar } = lx;
  const M = globalThis.McUI;
  const SC = globalThis.SequelConfig;
  const HREF = "#/library/horizon/sequel";
  const data = () => lx.cached("sequel", () => core.api("sequel", {}, { quiet: true }));
  const onPage = () => location.hash === HREF || location.hash === "#/sequel";

  // The item slots switch to the game's look once the player's own game files
  // are read (mcui.js): other padding, slots that touch, the game's font. Done
  // after the page is drawn, that moved everything under the first panel, so
  // the files are looked for as soon as the card or the page shows, and the
  // page keeps its placeholders until they're read (MC_WAIT_MS at most).
  const MC_WAIT_MS = 2500;
  let mcSince = 0, mcHooked = false;
  function mcSettled() {
    if (!M) return true;
    if (M.state === "idle") M.load();
    if (!mcHooked) { mcHooked = true; M.onLoad(() => { if (onPage()) lx.quietRender(true); }); }
    if (M.state !== "loading") return true;
    if (!mcSince) { mcSince = performance.now(); setTimeout(() => { if (onPage()) lx.quietRender(true); }, MC_WAIT_MS + 30); }
    return performance.now() - mcSince >= MC_WAIT_MS;
  }

  // What the page looked like last time on this device (how many tribute rows,
  // leaderboard rows, ..., and each card's height at that window width), so its
  // placeholders are the same size as what comes.
  const SHAPE_KEY = "sq-shape";
  let shape = (() => { try { const v = JSON.parse(localStorage.getItem(SHAPE_KEY)); return v && typeof v === "object" ? v : null; } catch { return null; } })()
    || { live: true, needs: 5, board: 1, top: 1, now: false, lore: true, log: true };
  const saveShape = (next) => {
    if (JSON.stringify(next) === JSON.stringify(shape)) return;
    shape = next;
    try { localStorage.setItem(SHAPE_KEY, JSON.stringify(next)); } catch {}
  };
  function keepShape(m, d) {
    saveShape({ ...shape, live: m.live, needs: m.cur ? m.need.length : 0, board: Math.min(25, m.contributors.length), top: Math.min(3, m.contributors.length), now: !!nowLine(m),
      lore: !!m.config.lore, log: !!(m.live || d.chronicle.length),
      // (the words of the lines that wrap, so their placeholders wrap the same way)
      t: { name: m.config.name, lore: m.config.lore || "", sub: heroSub(m, d), head: m.cur ? `Tribute for ${m.cur.name}` : "", cap: m.cur ? capText(m) : "" } });
  }
  const heroSub = (m, d) => (!m.live ? "The server hasn't started this season yet. Here's what's coming."
    : m.complete ? `Every tier is done. Last report ${core.ago(d.stateAt)}.`
    : `Tier ${m.at + 1} of ${m.tiers.length}: ${m.cur.name}. Last report ${core.ago(d.stateAt)}.`);
  const capText = (m) => `Nobody can give more than ${pct(m.state.cap || m.config.cap.floor)} of a tier${m.state.active ? ` (${m.state.active} active player${m.state.active === 1 ? "" : "s"})` : ""}, so everyone gets a turn.`;
  // Words from last time as a placeholder: the same font and wrapping as the real line, drawn as shimmering bars.
  const SHAPE_TEXT = { name: "The Sequel", lore: "A new season on the Horizon Server, and a border that grows.", sub: "Tier 1 of 6: the first tier. Last report a few minutes ago.",
    head: "Tribute for the first tier", cap: "Nobody can give more than 30% of a tier (3 active players), so everyone gets a turn." };
  const ghost = (key) => h("span.lx-skel.sq-ghost", { text: shape.t?.[key] || SHAPE_TEXT[key] });
  // (the cards' heights, read once the page is drawn)
  const CARD_SELS = { hero: ".sq-hero", now: ":scope > .sq-now-row", cur: ".sq-current", tiers: ".sq-tiers", log: ".sq-log", board: ".sq-board", smiths: ".sq-smiths", how: ".sq-how" };
  let measureQueued = false;
  function measureSoon() {
    if (measureQueued) return;
    measureQueued = true;
    // (offsetHeight lays the page out if it must; a timer, since frames wait while the tab is hidden)
    setTimeout(() => {
      measureQueued = false;
      const pageEl = document.querySelector(".sq-page:not([data-loading])");
      if (!pageEl || !onPage()) return;
      const hs = {};
      for (const [k, sel] of Object.entries(CARD_SELS)) { const el = pageEl.querySelector(sel); if (el) hs[k] = el.offsetHeight; }
      saveShape({ ...shape, vw: innerWidth, h: hs });
    }, 60);
  }
  /** A card's height last time, when the window is about as wide as it was then. */
  const lastH = (k) => (shape.h?.[k] && Math.abs((shape.vw || 0) - innerWidth) < 40 ? { minHeight: `${shape.h[k]}px` } : null);
  /** A placeholder line or box: `cls` sizes it (sequel.css), `width` overrides its width. */
  const sk = (cls, width) => h("div.lx-skel" + cls, width ? { style: { width } } : null);

  // ---- small helpers ----
  const lc = (s) => String(s || "").toLowerCase();
  const n = (v) => Math.round(Number(v) || 0).toLocaleString();
  const pct = (x) => { const p = (Number(x) || 0) * 100; return p >= 10 || p === 0 || p % 1 === 0 ? `${Math.round(p)}%` : `${p.toFixed(1)}%`; };
  const ordinal = (i) => `${i}${["th", "st", "nd", "rd"][i % 100 > 10 && i % 100 < 14 ? 0 : Math.min(i % 10, 4) % 4]}`;
  const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const mins = (m) => (m >= 1440 ? `${+(m / 1440).toFixed(1)} day${m === 1440 ? "" : "s"}` : m >= 60 ? `${+(m / 60).toFixed(1)} hour${m === 60 ? "" : "s"}` : `${m} min`);
  const groupName = (id) => String(id || "").split("_").map((w) => w && w[0].toUpperCase() + w.slice(1)).join(" ");
  const TAG_TITLE = { owner: "Owner of The Sequel, the Horizon Server's world", smith: "Smith on the Horizon Server: one of the few who can forge netherite gear" };
  /** The Owner / Smith tags (profiles, the leaderboard, anywhere a name shows). */
  const tags = (list) => (list || []).map((t) => h(`span.lx-tag.sq-tag.sq-tag-${t}`, { text: t === "owner" ? "Owner" : "Smith", title: TAG_TITLE[t] }));
  const face = (name, size) => {
    const me = core.data?.me || core.boot.me;
    const known = lc(me.name) === lc(name) ? me : (core.data?.friends || []).find((f) => lc(f.name) === lc(name));
    return avatar(known || { name }, size);
  };

  /** Everything the card and the page read off one answer. */
  function model(d) {
    const { config, state } = d;
    const tiers = config.tiers;
    const live = !!state;
    const at = live ? Math.min(Math.max(0, state.tier), tiers.length) : 0;
    const cur = live && at < tiers.length ? tiers[at] : null;
    const need = !cur ? [] : state.progress.length ? state.progress : cur.quota.map((q) => ({ item: q.item, have: 0, need: q.count }));
    const done = need.length ? need.reduce((sum, p) => sum + (p.need > 0 ? Math.min(1, p.have / p.need) : 1), 0) / need.length : 0;
    const owner = lc(state?.owner || config.owner);
    const smiths = new Set((state?.smiths || []).map(lc));
    const now = lx.serverNow();
    return {
      config, state, tiers, live, at, cur, need, done, now,
      complete: live && at >= tiers.length,
      border: live ? state.border || (at ? tiers[at - 1].border : config.border.start) : config.border.start,
      who: (name) => [lc(name) === owner ? "owner" : null, smiths.has(lc(name)) ? "smith" : null].filter(Boolean),
      buffs: live ? state.buffs.filter((b) => b.until > now) : [],
      event: live && state.event && state.event.until > now ? state.event : null,
      contributors: live ? [...state.contributors].sort((a, b) => b.share - a.share || b.points - a.points) : [],
    };
  }
  const person = (m, name) => [lx.profileLink(name, h("b.sq-name", { text: S.shownEl(name) })), ...tags(m.who(name)), ...S.nametags(name, { max: 6 })];

  // ---- items ----
  const rewardLabel = (r) => (r.who === "any" ? "Everyone who gives tribute" : r.who === "share" ? `Gave ${pct(r.min)} or more`
    : r.who === "rising" ? "Rising Star"
    : r.who === "crew" ? `Best crew (gave ${pct(r.min ?? 0.05)}+ for it)`
    : r.who === "mentor" ? "Mentors (the Rising Star's crew)"
    : r.andAbove && r.rank > 1 ? `Top ${r.rank}` : `${ordinal(r.rank)} place`);
  const viewer = () => (core.data?.me || core.boot?.me)?.name || null;
  /** A reward that is armor or a tool, while reward gear is on: what its tooltip needs (named after the viewer, its effects). */
  const gearOf = (config, it) => {
    const rg = config.rewardGear;
    const kind = rg?.enabled ? SC.gearKind(it.id) : null;
    return kind ? { player: viewer(), name: rg.name, lockName: !!rg.lockName, worn: SC.gearWorn(kind), effects: rg.effects?.[kind] || [] } : null;
  };
  const APPLY_LORE = "Put on with /apply by an anvil (book in off hand)";
  // (a reward book with a reward-only level goes on with /apply: the game's book carries this lore line)
  const applyLore = (config, it) => (/(^|:)enchanted_book$/.test(it.id || "") && SC.exclusiveIn(it.enchants, config.locked.exclusiveLevels).length ? [APPLY_LORE] : null);
  const rewardsPanel = (tier, config) => M.panel("Rewards", tier.rewards.map((r) => M.row(rewardLabel(r), r.items.map((it) => M.slot(it, { lore: `Tribute of ${tier.name}`, after: applyLore(config, it), gear: gearOf(config, it) })))));
  /** The reward-only levels in words: ["Sharpness V", ...] and the normal top levels one below. */
  const exclusiveWords = (config) => Object.entries(config.locked.exclusiveLevels || {}).map(([k, lvl]) => ({ top: M.enchantLine(k, lvl), below: lvl > 1 ? M.enchantLine(k, lvl - 1) : null }));
  /** A locked group in words: its items' names when it's one or two, else the group's name. */
  const groupLabel = (config, g) => { const ids = config.locked.groups[g] || []; return ids.length && ids.length <= 2 ? ids.map((id) => M.itemName({ id })).join(" and ") : groupName(g); };
  // What a tier still needs: everything for a locked tier, nothing for a finished one (the count is what's REMAINING).
  const quotaPanel = (tier, done) => M.panel("Tribute", M.slots(tier.quota.map((q) => {
    const left = done ? 0 : q.count;
    return M.stack(M.slot({ id: q.item }, { notes: [done ? `All ${n(q.count)} given` : `${n(left)} still needed`], dim: done }), n(left));
  })));
  // What a tier brings besides the wider border, as short lines.
  function perks(m, tier) {
    const out = [];
    for (const g of tier.unlockAll || []) out.push(["unlock", `${groupLabel(m.config, g)} can be crafted by everyone`]);
    if (tier.smiths) out.push(["tool", `The top ${tier.smiths.count} who aren't Smiths yet become Smiths (${groupName(tier.smiths.group)} forging)`]);
    if (tier.endReady) out.push(["globe", "Completing it readies the End: a portal frame at the altar, which the owner opens"]);
    if (tier.buff) out.push(["activity", `${tier.buff.name} for everyone${tier.buff.minutes ? ` (${mins(tier.buff.minutes)})` : ""}`]);
    return out.map(([icon, text]) => h("li", null, h("span.sq-perk-ic", null, S.icon(icon, 14)), h("span", { text })));
  }

  // ---- what's on right now: an event, the shared buffs ----
  function nowLine(m) {
    const chips = [];
    if (m.event) chips.push(h("span.sq-now.event", { title: `Until ${clock(m.event.until)}` }, S.icon("activity", 14), h("b", { text: m.event.name || "Event" }), ` at ${n(m.event.x)}, ${n(m.event.z)} · until ${clock(m.event.until)}`));
    for (const b of m.buffs) chips.push(h("span.sq-now", null, S.icon("clock", 14), h("b", { text: m.config.buffs[b.id]?.name || groupName(b.id) }), ` until ${Date.now() + 86_400_000 < b.until ? when(b.until) : clock(b.until)}`));
    return chips.length ? h("div.sq-now-row", { role: "status" }, ...chips) : null;
  }
  const borderLine = (m) => h("div.sq-border", null, h("b", { text: n(m.border) }),
    m.cur ? [h("span.sq-arrow", { "aria-label": "to", text: "→" }), h("b.next", { text: n(m.cur.border) })] : null, h("span.ls-sub", { text: " blocks wide" }));

  // ---- the card on the Horizon panel ----
  function card() {
    const d = data();
    const err = !d && lx.loadError("sequel");
    const box = h("div.lx-card.sq-card");
    box.append(h("div.lx-card-head", null, h("h3", null, S.icon("globe", 18), d?.config.name || "The Sequel"),
      d && !d.state ? h("span.lx-tag.sq-soon", { text: "Coming soon" }) : null, h("span.ls-grow"), h("a.ls-btn.small.grey", { href: HREF }, "View all")));
    const body = lx.filled("sq-card", !d && !err, h("div.sq-card-body"));
    box.append(body);
    // (the game's files are looked for now, so the page's item slots are ready when it opens)
    if (M?.state === "idle") M.load();
    if (err) { body.append(lx.errorState("Couldn't load The Sequel", err, lx.retryLoad("sequel"))); return box; }
    if (!d) {
      // The card's own lines in their real sizes: lore, the border, the tier's bar, the top contributors.
      body.setAttribute("aria-busy", "true");
      if (shape.lore) body.append(h("p.sq-lore", null, ghost("lore")));
      if (shape.live) {
        body.append(h("div.sq-border", null, sk(".sq-sk-num", "150px")),
          h("div.sq-progress", null, h("div.lx-usage-top", null, sk(".sq-sk-ln", "90px"), sk(".sq-sk-ln.sm", "170px")), h("div.lx-bar.big")));
        if (shape.top) body.append(sk(".sq-sk-sect", "150px"), h("div.lx-rows", null, ...Array.from({ length: shape.top }, () => h("div.ls-friend-row.sq-top", null, sk(".lx-skel-avc.sq-sk-av30"), h("div.ls-grow", null, sk(".sq-sk-ln", "40%")), sk(".sq-sk-ln", "36px")))));
        else body.append(sk(".sq-sk-empty"));
      } else body.append(sk(".sq-sk-ln.sm", "100%"), sk(".sq-sk-ln.sm", "70%"), sk(".sq-sk-ln", "160px"));
      return box;
    }
    const m = model(d);
    keepShape(m, d);
    if (m.config.lore) body.append(h("p.sq-lore", { text: m.config.lore }));
    if (!m.live) {
      body.append(h("p.ls-sub.sq-card-note", { text: `A new season on the Horizon Server. The world starts ${n(m.config.border.start)} blocks wide and grows when everyone gives tribute at the altar: ${m.tiers.length} tiers, each with its own rewards.` }),
        h("a.ls-link.sq-more", { href: HREF }, "See the tiers and rewards"));
      return box;
    }
    body.append(borderLine(m));
    if (m.cur) {
      body.append(h("div.sq-progress", null, h("div.lx-usage-top", null, h("b", { text: m.cur.name }), h("span.ls-sub", { text: `Tier ${m.at + 1} of ${m.tiers.length} · ${pct(m.done)} of the tribute` })),
        h("div.lx-bar.big", { role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(m.done * 100), "aria-label": `${m.cur.name} tribute` }, h("span", { style: { width: `${m.done * 100}%` } }))));
    } else {
      body.append(h("p.ls-sub.sq-card-note", { text: "Every tier is done: the border is as wide as it gets." }));
    }
    const line = nowLine(m);
    if (line) body.append(line);
    const top = m.contributors.slice(0, 3);
    if (top.length) {
      body.append(h("div.ls-sect.sq-sect", { text: "Top contributors this tier" }),
        h("div.lx-rows", null, ...top.map((p) => h("div.ls-friend-row.sq-top", null, lx.profileLink(p.name, face(p.name, 30)),
          h("div.ls-grow.ls-ell", null, person(m, p.name)), h("b.sq-share", { text: pct(p.share) })))));
    } else if (m.cur) {
      body.append(lx.emptyState("users", "No tribute yet this tier", "Bring the items to the altar and type /tribute."));
    }
    return box;
  }

  // ---- the detailed information at the bottom of the page, from the live config ----
  const infoOpen = new Set(); // the groups shown open (outlives a repaint)
  // What a buff / an event does, by its id (or a buff's `kind`): built into the game server (buffs.mjs, events.mjs).
  const BUFF_WHAT = { haste: "Haste for everyone online", keepinv: "everyone keeps their items when they die", sight: "Night Vision for everyone online",
    wind: "a pulse of Regeneration and Saturation for everyone online", xp: "Bottles o' Enchanting for everyone online", beacon: "Speed II and Regeneration for everyone",
    harvest: "crops grow faster", cache: "a loot chest appears on the border's new edge" };
  const EVENT_WHAT = { airdrop: "A chest lands somewhere inside the border.", meteor: "A small crater with ore blocks and a chest.", caravan: "A wandering trader with llamas and useful trades.",
    hunt: "A strong, named, glowing mob. Whoever kills it gets the loot.", hold: "A marked zone. The first to stand in it long enough gets the cache." };
  const hours = (x) => (x >= 48 ? `${+(x / 24).toFixed(1)} days` : x >= 1 ? `${+x.toFixed(1)} hour${x === 1 ? "" : "s"}` : `${Math.round(x * 60)} min`);
  const secs = (s) => (s % 60 === 0 ? `${s / 60} min` : s > 60 ? `${+(s / 60).toFixed(1)} min` : `${s} seconds`);
  const cmd = (text) => h("code.sq-cmd", { text });
  const nameOf = (id) => M.itemName({ id: String(id).includes(":") ? id : `minecraft:${id}` });
  const andList = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
  const plural = (k, word) => `${k} ${word}${k === 1 ? "" : "s"}`;
  /** A locked group's items, short: "Helmet, Chestplate, ..." when they all start with the same word. */
  const groupItems = (config, g) => {
    const names = (config.locked.groups[g] || []).map(nameOf);
    const first = names[0]?.split(" ")[0];
    return (names.length > 1 && names.every((x) => x.startsWith(`${first} `)) ? names.map((x) => x.slice(first.length + 1)) : names).join(", ");
  };

  function info(m) {
    const { config, tiers, state } = m;
    const tierOf = (test) => { const i = tiers.findIndex(test); return i < 0 ? null : `${tiers[i].name} (tier ${i + 1})`; };
    const li = (...kids) => h("li", null, ...kids);
    const groups = [];
    const group = (id, icon, name, items) => { const list = items.filter(Boolean); if (list.length) groups.push({ id, icon, name, list }); };
    const smithTiers = tiers.filter((t) => t.smiths);
    const ev = config.events || {};

    // The altar and /tribute
    const cap = config.cap;
    const capAt = (k) => Math.min(1, Math.max(cap.floor, cap.factor / Math.max(k, cap.minActive)));
    const examples = [...new Set([cap.minActive, 6, 12].filter((k) => k >= cap.minActive))].sort((a, b) => a - b);
    const eq = Object.entries(config.blockEquivalents || {});
    const range = config.altar?.range;
    group("altar", "trophy", "The altar and /tribute", [
      li("The altar stands at the center of the world. Stand ", range ? `within ${plural(range, "block")} of it` : "at it", " and type ", cmd("/tribute"), " to give everything you carry that the tier still needs, or ",
        cmd("/tribute <item> [count]"), " for just one thing."),
      li("Only plain items count: not damaged, enchanted or renamed. Items inside shulker boxes, bundles or other containers don't count, so take them out first."),
      eq.length ? li(`Blocks count as their items: ${eq.map(([block, [item, k]]) => `${nameOf(block)} = ${k} × ${nameOf(item)}`).join(", ")}.`) : null,
      li(`Each tier, one player can give at most ${pct(cap.floor)} or ${pct(cap.factor)} ÷ the active players, whichever is more. Active means seen in the last ${plural(cap.activeDays, "day")}, counting at least ${cap.minActive}.`),
      li(`So ${examples.map((k) => `${k} active = ${pct(capAt(k))} each`).join(", ")}.${m.live && state.cap ? ` Right now: ${pct(state.cap)} each (${state.active} active).` : ""}`),
      cap.daily ? li(`You can give at most ${pct(cap.daily)} of a tier a day, so a full share takes more than one day. The day turns at midnight, server time.`) : null,
      cap.line ? li(`One player can give at most ${pct(cap.line)} of each tribute item, so every item has room for others.`) : null,
      config.quotaMultiplier !== 1 ? li(`Every tier's tribute is scaled ×${+Number(config.quotaMultiplier).toFixed(2)} right now (the amounts on this page already include it).`) : null,
      li(cmd("/tribute status"), " shows what's still needed and your share; ", cmd("/tribute top"), " shows who gave the most."),
    ]);

    // Shares and rewards
    const q0 = tiers[0]?.quota.length || 0;
    const shareMins = [...new Set(tiers.flatMap((t) => t.rewards.filter((r) => r.who === "share").map((r) => r.min)))].sort((a, b) => a - b);
    const ranked = tiers.some((t) => t.rewards.some((r) => r.who === "top"));
    group("shares", "users", "Shares and rewards", [
      li(`Your share of a tier is the average, over its tribute items, of how much of each one you gave.${q0 > 1 ? ` Giving all of one item in a ${q0}-item tier is a ${pct(1 / q0)} share.` : ""}`),
      li("When a tier is done, its rewards go out by kind:", h("ul", null,
        h("li", null, h("b", { text: "Everyone who gives tribute" }), ": anyone who gave that tier anything."),
        shareMins.length ? h("li", null, h("b", { text: "Gave X% or more" }), `: your share was at least that much (${andList(shareMins.map(pct))} here).`) : null,
        ranked ? h("li", null, h("b", { text: "1st place, Top N" }), ": your place on that tier's leaderboard (Top N is that place or better). Players who gave their full share tie, and whoever got there first wins.") : null,
        tiers.some((t) => t.rewards.some((r) => r.who === "rising")) ? h("li", null, h("b", { text: "Rising Star" }), ": the best giver outside that tier's top 3 who has never been in a top 3 before.") : null,
        tiers.some((t) => t.rewards.some((r) => r.who === "crew")) ? h("li", null, h("b", { text: "Best crew" }), ": everyone who gave enough of that tier for the crew whose members gave the most to it.") : null,
        tiers.some((t) => t.rewards.some((r) => r.who === "mentor")) ? h("li", null, h("b", { text: "Mentors" }), ": the Rising Star's crewmates who gave for that crew too. Bring new players into your crew and help them climb.") : null)),
      li("Rewards that can't be handed to you right away (you're offline, say) wait in your unclaimed box: type ", cmd("/claim"), " to collect them. You're reminded when you join."),
      li("Rewards are yours to keep: they never run out or get taken back."),
    ]);

    // Reward gear
    const rg = config.rewardGear;
    if (rg?.enabled) {
      const fxText = (kind) => (rg.effects?.[kind] || []).filter((e) => e?.effect).map((e) => M.effectLine(e.effect, e.level)).join(" + ");
      const none = [];
      const side = (worn) => {
        const by = new Map();
        for (const kind of SC.GEAR_KINDS.filter((k) => SC.gearWorn(k) === worn)) {
          const t = fxText(kind);
          if (!t) none.push(SC.GEAR_LABELS[kind]);
          else by.set(t, [...(by.get(t) || []), SC.GEAR_LABELS[kind]]);
        }
        return [...by].map(([t, kinds]) => `${kinds.join(", ")}: ${t}`).join(" · ");
      };
      const worn = side(true), held = side(false);
      group("gear", "shield", "Reward gear", [
        li(`Armor, elytra, tools and weapons you get as rewards carry your name, like "${M.gearName({ id: "minecraft:diamond_chestplate" }, { player: viewer(), name: rg.name })}".`),
        rg.lockName ? li("They can't be renamed: an anvil rename is undone.") : null,
        worn ? li(h("b", { text: "While worn" }), `: ${worn}.`) : null,
        held ? li(h("b", { text: "While held in your main hand" }), `: ${held}.`) : null,
        none.length && (worn || held) ? li(`${andList(none)}: just the name, no effect.`) : null,
        li("Only reward gear does this: crafted gear is ordinary. Hover or tap a reward above to see its effects."),
      ]);
    }

    // Locked and reward-only items
    const ro = config.locked.rewardOnly || [];
    const roItems = ro.filter((x) => x.includes(":"));
    const roEnchants = ro.filter((x) => !x.includes(":")).map(nameOf);
    const ex = exclusiveWords(config);
    group("locked", "lock", "Locked and reward-only items", [
      ...Object.keys(config.locked.groups).map((g) => {
        const many = (config.locked.groups[g] || []).length > 2;
        const opens = tierOf((t) => t.unlockAll?.includes(g));
        const smith = tierOf((t) => t.smiths?.group === g);
        return li(h("b", { text: groupLabel(config, g) }), many ? h("span.ls-sub", { text: ` (${groupItems(config, g)})` }) : null,
          opens && smith ? `: Smiths can forge it once ${smith} is done; everyone can craft it after ${opens}.`
            : opens ? `: nobody can craft it until ${opens} is done, then everyone can.`
              : smith ? ": only Smiths can make it, with /forge. It can't be crafted." : ": can't be crafted this season.");
      }),
      roItems.length ? li(h("b", { text: "Reward-only" }), `: ${roItems.map(nameOf).join(", ")}. ${roItems.length === 1 ? "It doesn't" : "They don't"} turn up in loot or trades${roItems.includes("minecraft:elytra") ? " (even the End ship's elytra is gone)" : ""}: only as tier rewards.`) : null,
      roEnchants.length ? li(h("b", { text: "Reward-only enchantments" }), `: ${roEnchants.join(", ")}. The enchanting table, villagers and loot never offer ${roEnchants.length === 1 ? "it" : "them"}: books come only as tier rewards.`) : null,
      ex.length ? li(h("b", { text: "Reward-only levels" }), `: ${ex.map((e) => e.top).join(", ")} and up only come as rewards. The enchanting table, villagers, loot and anvils stop one level lower${ex.some((e) => e.below) ? ` (${andList(ex.filter((e) => e.below).map((e) => e.below))})` : ""}, and an item that has one without being a reward is lowered to the level below.`) : null,
      ex.length ? li("A reward book with one of those levels goes on with ", cmd("/apply"), ": stand by an anvil with the item in your main hand and the book in your off hand. The server checks the item can take the enchantments and nothing conflicts, then takes the book. An anvil would lower them, so don't use one. Each player can /apply each enchantment once, so a spare book is one to trade.") : null,
    ]);

    // Smiths and /forge
    if (smithTiers.length) {
      const forged = [...new Set(smithTiers.map((t) => t.smiths.group))].map((g) => groupLabel(config, g));
      group("smiths", "tool", "Smiths and /forge", [
        ...smithTiers.map((t) => li(`When ${t.name} is done, its top ${t.smiths.count} contributor${t.smiths.count === 1 ? "" : "s"} who aren't Smiths yet become Smiths.`)),
        li(`There are never more than ${config.smithsMax ?? 5} Smiths.`),
        li(`Smiths can make ${andList(forged)}, which nobody else can. Stand near a smithing table: `, cmd("/forge list"), " shows what you can make, ", cmd("/forge <item>"), " makes it from the materials its recipe takes."),
        li("Everything made with /forge carries a \"Forged by: <name>\" lore line."),
        li("A netherite upgrade changes the diamond piece you hold in place, so its enchantments, damage, trims and lore carry over. Reward gear keeps its owner's name and effects as the netherite item."),
        li("Everyone else gets that gear by trading with a Smith."),
      ]);
    }

    // The border
    const endTier = tierOf((t) => t.endReady);
    group("border", "globe", "The border", [
      li(`The world starts ${n(config.border.start)} blocks wide, centered on where the first player landed (the altar is there too).`),
      li(`Each finished tier makes it wider${config.border.expandSeconds ? `, growing over ${config.border.expandSeconds} seconds` : ""}: ${[config.border.start, ...tiers.map((t) => t.border)].map(n).join(" → ")} blocks.`),
      m.live ? li(`Now ${n(m.border)} blocks${m.cur ? `; next ${n(m.cur.border)} once ${m.cur.name} is done` : ", as wide as it gets"}.`) : null,
      config.border.nether ? li(`The Nether has its own border, ${n(config.border.nether)} blocks wide around the same spot (in Nether coordinates). It doesn't grow.`) : null,
      li(`The End has no border. ${endTier ? `Completing ${endTier} readies it: a portal frame appears at the altar` : "Its portal is at the altar"}, and the owner${config.owner ? ` (${config.owner})` : ""} opens it.`),
    ]);

    // Shared buffs
    group("buffs", "clock", "Shared buffs", tiers.filter((t) => t.buff).map((t) => {
      const b = t.buff;
      const what = BUFF_WHAT[config.buffs[b.id]?.kind || b.id];
      return li(h("b", { text: b.name }), ` after ${t.name}: ${what || "a boost for everyone"}${b.minutes ? ` for ${mins(b.minutes)}` : " (one time)"}${b.radius ? `, within ${n(b.radius)} blocks of the altar` : ""}.`);
    }).concat(tiers.some((t) => t.buff?.minutes) ? [li("A timed buff keeps going through restarts, and players who join late get it too.")] : []));

    // Random events
    const types = Object.entries(ev.types || {});
    if (ev.enabled && types.length) group("events", "alert", "Random events", [
      li(`Events only happen while ${ev.minOnline ?? 1}+ players are online, one at a time. Each is announced in chat with where it is and how long it lasts; `, cmd("/event"), " shows the one that's on."),
      ...types.map(([id, t]) => li(h("b", { text: t.name }), `. ${EVENT_WHAT[id] ? `${EVENT_WHAT[id]} ` : ""}${t.everyHours ? `About every ${hours(t.everyHours)}, ` : ""}lasts ${t.minutes} min${t.holdSeconds ? `; hold it ${secs(t.holdSeconds)} in total` : ""}.`)),
      li("The timing is random (from half to one and a half times the usual gap), so nobody can tell when the next one comes."),
      ev.daily !== false ? li("One a day is guaranteed: if none has started by some random time between noon and 8 PM (server time), the next one starts as soon as anyone is on, even alone.") : null,
    ]);

    // Commands
    group("commands", "hash", "Commands", [
      ["/tribute", "give everything you carry that the altar needs (stand at the altar)"],
      ["/tribute <item> [count]", "give just that, e.g. /tribute iron_ingot 64"],
      ["/tribute status", "what this tier needs, and your share"],
      ["/tribute top", "who gave the most"],
      ["/tribute help", "these commands in the game"],
      ["/claim", "collect rewards waiting for you"],
      smithTiers.length ? ["/forge list", "what you may make at a smithing table"] : null,
      smithTiers.length ? ["/forge <item>", "make it, near a smithing table"] : null,
      ex.length ? ["/apply", "put a reward book on the item in your main hand (book in off hand, by an anvil; each enchantment once)"] : null,
      ["/trade <player>", "a safe trade: you both hold what you give, then both type /trade yes and the server swaps them"],
      ["/crew", "your crew; /crew create <TAG>, /crew invite <player>, /crew join <TAG>, /crew leave, /crew list, /crew help"],
      ev.enabled ? ["/event", "the event that's on, and where"] : null,
      ["/feedback <text>", "tell the owner something (also the Feedback tab here)"],
    ].filter(Boolean).map(([c, what]) => li(cmd(c), ` ${what}`)));

    const all = groups.every((g) => infoOpen.has(g.id));
    return h("div.lx-card.sq-info", null,
      h("div.lx-card-head", null, h("h3", null, S.icon("file", 18), "Detailed information"), h("span.ls-grow"),
        btn("ls-btn.small.grey", all ? "Close all" : "Open all", () => { for (const g of groups) if (all) infoOpen.delete(g.id); else infoOpen.add(g.id); lx.render(); })),
      h("p.ls-sub.sq-info-note", { text: "How everything works, from the server's current settings." }),
      h("div.sq-info-list", null, ...groups.map((g) => h("details.sq-info-group", { open: infoOpen.has(g.id), ontoggle: (e) => { if (e.target.open) infoOpen.add(g.id); else infoOpen.delete(g.id); } },
        h("summary", null, h("span.sq-perk-ic", null, S.icon(g.icon, 14)), h("h4", { text: g.name }), h("span.ls-grow"), h("span.sq-ed-caret", null, S.icon("chevronDown", 16))),
        h("ul.sq-info-ul", null, ...g.list)))));
  }

  // ---- the Chronicle: its own page, #/library/horizon/sequel/chronicle ----
  const CHRON_HREF = `${HREF}/chronicle`;
  const chronData = () => lx.cached("sequel_chronicle", () => core.api("sequel_chronicle", {}, { quiet: true }));
  const LOG_ICONS = { join: "user", session: "clock", record: "crown", death: "alert", pvp: "alert", tribute: "hand", "tier-progress": "hand", first: "trophy", advancement: "trophy",
    stat: "activity", day: "clock", altar: "pin", unlock: "unlock", lock: "lock", buff: "activity", start: "globe" };
  const logIcon = (type) => LOG_ICONS[type] || (/expan|tier|border/.test(type) ? "globe" : /smith|forge/.test(type) ? "tool" : /event|drop|meteor|hunt|caravan|hold/.test(type) ? "activity" : /end/.test(type) ? "unlock" : "file");
  // Entries newer than any shown before (a repaint that brings new events) slide in once
  // (sequel.css .sq-log-new); the first paint with data marks none. They stay marked for a
  // moment, so a repaint right after doesn't cut their slide short.
  let logSeenAt = null, logFlash = null; // logFlash: { since, until }
  const logSince = (list) => {
    const before = logSeenAt;
    let top = logSeenAt ?? 0;
    for (const e of list || []) if (Number(e.at) > top) top = Number(e.at);
    logSeenAt = top;
    if (before != null && top > before) logFlash = { since: before, until: Date.now() + 2500 };
    return logFlash && Date.now() < logFlash.until ? logFlash.since : null;
  };
  const logRow = (e, since = null) => h("div.lx-trow.sq-log-row" + (since != null && Number(e.at) > since ? ".sq-log-new" : ""), null, h("span.lx-trow-ic", null, S.icon(logIcon(lc(e.type)), 16)),
    h("div.ls-grow", null, h("b.sq-log-title", { text: e.title }), e.text ? h("div.ls-sub.sq-log-text", { text: e.text }) : null),
    h("span.lx-trow-seen", { title: new Date(e.at).toLocaleString(), text: core.ago(e.at) }));
  // The filters: [key, label, does an entry's type belong].
  const LOG_KINDS = [
    ["all", "Everything", () => true],
    ["players", "Players", (t) => /^(join|session|record)$/.test(t)],
    ["tribute", "Tributes", (t) => /^(tribute|tier-progress)$/.test(t)],
    ["feats", "Firsts & feats", (t) => /^(first|advancement|stat)$/.test(t)],
    ["deaths", "Deaths & fights", (t) => /^(death|pvp)$/.test(t)],
    ["world", "Border & tiers", (t) => /^(start|tier|border|altar|day|unlock|lock|end)$/.test(t)],
    ["smiths", "Smiths & forge", (t) => /smith|forge/.test(t)],
    ["events", "Events & buffs", (t) => /event|buff|drop|meteor|hunt|caravan|hold/.test(t)],
  ];
  let logKind = "all", logQuery = "", logLimit = 80;
  const dayLabel = (t) => {
    const d = new Date(t), now = new Date();
    if (d.toDateString() === now.toDateString()) return "Today";
    const y = new Date(now);
    y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return "Yesterday";
    return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
  };

  function chronicle(game) {
    const main = h("section.lx-lib-main.lx-frame");
    main.append(h("div.lx-hero.lx-hero-slim", null, lx.artFor(game, "banner")));
    const pane = h("div.lx-ach-page.sq-page.sq-chron-page.lx-frame");
    main.append(pane);
    pane.append(h("a.lx-back", { href: HREF }, S.icon("chevronLeft", 16), "The Sequel"));
    const d = chronData();
    const err = !d && lx.loadError("sequel_chronicle");
    if (err) { pane.append(lx.errorState("Couldn't load the Chronicle", err, lx.retryLoad("sequel_chronicle"))); return main; }
    const all = d?.chronicle || [];
    // (new entries are marked on this page's first list only, not again on each search key)
    let since = d ? logSince(all) : null;
    // Filters and the search change only the list (the search box keeps its focus).
    const list = h("div.sq-chron-list");
    const count = (key) => all.filter((e) => LOG_KINDS.find((k) => k[0] === key)[2](lc(e.type))).length;
    const seg = h("div.ls-seg.sq-seg.sq-chron-seg", { role: "radiogroup", "aria-label": "Show" });
    const paintSeg = () => seg.replaceChildren(...LOG_KINDS.map(([k, label]) => {
      const c = d ? count(k) : 0;
      return k !== "all" && d && !c ? null : btn("ls-seg-btn" + (logKind === k ? ".on" : ""), d ? `${label} ${n(c)}` : label, () => { logKind = k; logLimit = 80; paintSeg(); paint(); }, null, { role: "radio", "aria-checked": String(logKind === k) });
    }).filter(Boolean));
    const search = h("input.ls-input.sq-chron-search", { type: "search", placeholder: "Find a player or a word", value: logQuery, maxLength: 40, spellcheck: false, "aria-label": "Search the Chronicle",
      oninput: (e) => { logQuery = e.target.value; logLimit = 80; paint(); } });
    function paint() {
      if (!d) {
        list.replaceChildren(h("div.lx-card.sq-log", null, h("div.sq-sk-rows", null, ...[52, 70, 44, 64, 58, 40].map((w) => h("div.sq-chron-sk", null, sk(".sq-sk-ic"), h("div.ls-grow", null, sk(".sq-sk-ln", `${w}%`), sk(".sq-sk-ln.sm", `${w + 20}%`)))))));
        return;
      }
      const test = LOG_KINDS.find((k) => k[0] === logKind)?.[2] || (() => true);
      const q = logQuery.trim().toLowerCase();
      const hits = all.filter((e) => test(lc(e.type)) && (!q || `${e.title} ${e.text}`.toLowerCase().includes(q)));
      if (!hits.length) {
        list.replaceChildren(h("div.lx-card", null, all.length ? lx.emptyState("search", "Nothing matches", q ? `No entry mentions "${logQuery.trim()}"${logKind !== "all" ? " here" : ""}.` : "Nothing of this kind has happened yet.")
          : lx.emptyState("file", "Nothing has happened yet", "Arrivals, big tributes, firsts, deaths, Smiths, events and border growth are written down here.")));
        return;
      }
      const shown = hits.slice(0, logLimit);
      const days = [];
      for (const e of shown) {
        const label = dayLabel(e.at);
        if (days.at(-1)?.label !== label) days.push({ label, rows: [] });
        days.at(-1).rows.push(e);
      }
      list.replaceChildren(...days.map((day) => h("div.lx-card.sq-log.sq-chron-day", null, h("div.lx-card-head", null, h("h3", { text: day.label }), lx.countPill(day.rows.length)),
        h("div.sq-log-rows", null, ...day.rows.map((e) => logRow(e, since))))),
        ...(hits.length > shown.length ? [btn("ls-btn.grey.lx-show-more", `Show ${n(Math.min(80, hits.length - shown.length))} more (${n(hits.length - shown.length)} left)`, () => { logLimit += 80; paint(); })] : []));
    }
    paintSeg();
    paint();
    since = null;
    pane.append(h("div.lx-card.sq-chron-head", null,
      h("div.lx-card-head", null, h("h3", null, S.icon("file", 18), "Chronicle"), d ? lx.countPill(all.length) : null),
      h("p.ls-sub", { text: "Everything that has happened in The Sequel, newest first: arrivals, tributes, server firsts, deaths and fights, records, Smiths, events and the border." }),
      h("div.sq-chron-tools", null, search), seg), list);
    return main;
  }

  // ---- the full page ----
  let board = "tier"; // the leaderboard's tab: this tier | all time
  // A tier finished since the page last drew one: it and the new current tier get a one-time
  // highlight (sequel.css .sq-just), kept for a moment so a repaint right after doesn't cut it.
  let tierSeen = null, tierFlash = null; // tierFlash: { from, to, until }
  const flashTier = (i) => !!tierFlash && Date.now() < tierFlash.until && i >= tierFlash.from && i <= tierFlash.to;
  // The page while it loads: every card in its real box (the same classes, so the
  // same padding and gaps), with placeholder lines where the words will be. The
  // counts come from the last visit (shape), so what loads takes their place.
  const SKEL_KEYS = ["sq-hero", "sq-now", "sq-cols", "sq-info"];
  function pageSkel() {
    for (const key of SKEL_KEYS) lx.filled(key, true, null);
    const head = (w, extra) => h("div.lx-card-head", null, sk(".sq-sk-h3", w), extra ? h("span.ls-grow") : null, extra || null);
    const card = (cls, k, ...kids) => h("div.lx-card." + cls, { style: lastH(k) }, ...kids);
    // (the header's lines are last time's words, see-through over shimmering bars: they wrap where the real ones will)
    const hero = h("div.lx-ach-hero.sq-hero", { style: lastH("hero") }, lx.skel(".lx-skel-ring"),
      h("div.ls-grow.lx-ach-hero-id", null, h("div.lx-ach-hero-game", null, sk(".sq-sk-icon"), h("span.lx-skel.sq-ghost", { text: "Horizon Server" })),
        h("h2", null, ghost("name")), shape.lore ? h("p.sq-lore", null, ghost("lore")) : null, h("div.ls-sub", null, ghost("sub"))),
      h("div.lx-ach-tiers", null, ...[0, 1, 2, 3].map(() => lx.skel(".lx-skel-tier"))));
    const left = h("div.sq-main.lx-frame");
    const right = h("div.sq-side.lx-frame");
    if (shape.live) {
      const rows = Array.from({ length: shape.needs || 5 }, (_, i) => h("div.sq-need", null, sk(".sq-sk-slot"),
        h("div.ls-grow", null, h("div.lx-usage-top", null, sk(".sq-sk-ln", `${[30, 26, 20, 34, 22][i % 5]}%`), sk(".sq-sk-ln", "30px")), h("div.lx-bar.big"))));
      left.append(card("sq-current", "cur", h("div.lx-card-head", null, h("h3", null, sk(".sq-sk-icon18"), ghost("head")), h("span.ls-grow"), h("div.sq-border", null, sk(".sq-sk-num", "130px"))),
        h("div.sq-needs", null, ...rows), h("p.ls-sub.sq-cap", null, ghost("cap")), h("ul.sq-perks", null, h("li", null, sk(".sq-sk-ic"), sk(".sq-sk-ln.sm", "200px"))), sk(".sq-sk-panel")));
      right.append(card("sq-board", "board", head("130px"), sk(".sq-sk-seg"),
        h("div.sq-board-rows", null, ...Array.from({ length: Math.max(1, shape.board) }, () => h("div.lx-player", null, sk(".sq-sk-rank"), sk(".lx-skel-avc.sq-sk-av32"),
          h("div.ls-grow", null, h("div.lx-usage-top", null, sk(".sq-sk-ln", "45%"), sk(".sq-sk-ln", "34px")), h("div.lx-bar"), sk(".sq-sk-ln.sm", "28%")))))));
    } else {
      left.append(card("sq-current", "cur", sk(".sq-sk-h3", "160px"), sk(".sq-sk-ln", "100%"), sk(".sq-sk-ln", "96%"), sk(".sq-sk-ln", "70%"), sk(".sq-sk-ln.sm", "60%")));
    }
    left.append(card("sq-tiers", "tiers", head("90px"), h("div.sq-timeline", null, ...[0, 1, 2].map(() => h("div.sq-tier", null,
      h("div.sq-tier-head", null, sk(".sq-sk-tier-n"), h("div.ls-grow", null, sk(".sq-sk-ln", "160px"), sk(".sq-sk-ln.sm", "190px"))), sk(".sq-sk-panel"))))));
    if (shape.log) left.append(card("sq-log", "log", head("110px"), h("div.sq-sk-rows", null, sk(".sq-sk-ln", "50%"), sk(".sq-sk-ln.sm", "70%"))));
    right.append(card("sq-smiths", "smiths", head("90px"), sk(".sq-sk-block")), card("sq-how", "how", sk(".sq-sk-h3", "130px"),
      h("div.sq-sk-steps", null, ...[96, 88, 92, 70, 84].map((w) => sk(".sq-sk-ln.sm", `${w}%`)))));
    return [lx.filled("sq-hero", true, hero), shape.now ? lx.filled("sq-now", true, h("div.sq-now-row", { style: lastH("now") }, sk(".sq-sk-chip"))) : null,
      lx.filled("sq-cols", true, h("div.sq-cols.lx-frame", null, left, right))];
  }

  function page(game) {
    // (lx-frame: a repaint keeps the cards that look the same, launcher.js patchInto)
    const main = h("section.lx-lib-main.lx-frame");
    main.append(h("div.lx-hero.lx-hero-slim", null, lx.artFor(game, "banner")));
    const pane = h("div.lx-ach-page.sq-page.lx-frame");
    main.append(pane);
    pane.append(game.name ? h("a.lx-back", { href: `#/library/${game.id}` }, S.icon("chevronLeft", 16), game.name) : h("span.lx-back.sq-back-skel", null, sk(".sq-sk-ln.sm", "120px")));
    const d = game.name ? data() : null;
    const err = !d && game.name && lx.loadError("sequel");
    if (err) { pane.append(lx.errorState("Couldn't load The Sequel", err, lx.retryLoad("sequel"))); return main; }
    if (!d || !mcSettled()) {
      pane.dataset.loading = "";
      pane.setAttribute("aria-busy", "true");
      pane.append(...pageSkel().filter(Boolean));
      return main;
    }
    const m = model(d);
    keepShape(m, d);
    measureSoon();
    if (m.live) {
      if (tierSeen != null && m.at > tierSeen) tierFlash = { from: tierSeen, to: m.at, until: Date.now() + 2500 };
      tierSeen = m.at;
    }
    const { config, state } = m;

    // The header: how far the current tier is (a ring), the name and lore, four numbers.
    const p100 = m.complete ? 100 : m.done * 100;
    const ring = h("div.lx-ring" + (m.complete ? ".done" : ""), { style: `--p: ${p100.toFixed(2)}`, role: "img", "aria-label": m.live ? `${Math.floor(p100)}% of this tier's tribute given` : "Not started yet" },
      h("i.lx-ring-track"), h("div.lx-ring-text", null, h("b", { text: m.live ? `${Math.floor(p100)}%` : "Soon" }), h("span", { text: m.complete ? "all tiers" : m.live ? "this tier" : "pre-launch" })));
    const tile = (value, label, cls = "", icon = "") => h("div.lx-ach-tier.sq-stat" + cls, null, icon ? h("i.sq-stat-ic", null, S.icon(icon, 15)) : null, h("b", { text: value }), h("span", { text: label }));
    const last = m.tiers[m.tiers.length - 1];
    pane.append(lx.filled("sq-hero", false, lx.rise(h("div.lx-ach-hero.sq-hero", null, ring,
      h("div.ls-grow.lx-ach-hero-id", null,
        h("div.lx-ach-hero-game", null, lx.artFor(game, "icon"), h("span", { text: "Horizon Server" })),
        h("h2", null, config.name, !m.live ? h("span.lx-tag.sq-soon", { text: "Coming soon" }) : m.complete ? h("span.lx-tag.sq-tag-owner", { text: "Complete" }) : null),
        config.lore ? h("p.sq-lore", { text: config.lore }) : null,
        h("div.ls-sub", { text: heroSub(m, d) })),
      h("div.lx-ach-tiers", null,
        tile(n(m.border), m.live ? "Border now" : "Starting border", ".sq-stat-accent", "globe"),
        tile(m.cur ? n(m.cur.border) : n(last.border), m.cur ? "Next border" : "Final border", "", "grow"),
        tile(m.live ? `${Math.min(m.at + (m.complete ? 0 : 1), m.tiers.length)} / ${m.tiers.length}` : String(m.tiers.length), m.live ? "Tier" : "Tiers", "", "activity"),
        tile(m.live ? String(state.smiths.length) : String(m.tiers.reduce((sum, t) => sum + (t.smiths?.count || 0), 0)), m.live ? "Smiths" : "Smith spots", ".sq-stat-gold", "tool"))), 0)));
    const line = nowLine(m);
    if (line) pane.append(lx.filled("sq-now", false, line));

    const left = h("div.sq-main.lx-frame");
    const right = h("div.sq-side.lx-frame");
    pane.append(lx.filled("sq-cols", false, h("div.sq-cols.lx-frame", null, left, right)));

    // The current tier: each item with how much of it is in.
    if (m.cur) {
      const rows = m.need.map((p) => {
        const full = p.have >= p.need;
        const part = p.need > 0 ? Math.min(1, p.have / p.need) : 1;
        const left = Math.max(0, p.need - p.have);
        return h("div.sq-need" + (full ? ".done" : ""), null, M.slot({ id: p.item }, { notes: [full ? `All ${n(p.need)} given` : `${n(left)} still needed (${n(p.have)} of ${n(p.need)} given)`], done: full }),
          h("div.ls-grow", null, h("div.lx-usage-top", null, h("b", { text: M.itemName({ id: p.item }) }), h("span.lx-usage-amt", null, h("b", { text: n(left) }))),
            h("div.lx-bar.big", { role: "progressbar", "aria-valuemin": 0, "aria-valuemax": p.need, "aria-valuenow": Math.min(p.have, p.need), "aria-label": M.itemName({ id: p.item }) }, h("span", { style: { width: `${part * 100}%` } }))));
      });
      left.append(lx.rise(h("div.lx-card.sq-current", null,
        h("div.lx-card-head", null, h("h3", null, S.icon("trophy", 18), `Tribute for ${m.cur.name}`), h("span.ls-grow"), borderLine(m)),
        h("div.sq-needs", null, ...rows),
        h("p.ls-sub.sq-cap", { text: capText(m) }),
        h("ul.sq-perks", null, ...perks(m, m.cur)),
        m.cur.rewards.length ? rewardsPanel(m.cur, config) : null), 1));
    } else if (m.complete) {
      left.append(lx.rise(h("div.lx-card", null, lx.emptyState("trophy", "Every tier is done", `The border is ${n(m.border)} blocks wide, as wide as it gets. Thank you, everyone.`)), 1));
    } else {
      left.append(lx.rise(h("div.lx-card.sq-current", null, h("h3", null, S.icon("megaphone", 18), "What's coming"),
        h("p.sq-pitch", { text: `The Sequel is the next season on the Horizon Server. Everyone shares one world, and it starts small: a border ${n(config.border.start)} blocks wide. To make it bigger, players bring tribute to the altar at the middle of the world. When a tier's tribute is all in, the border grows, everyone gets a boost, and the players who gave get that tier's rewards.` }),
        h("p.ls-sub", { text: `${m.tiers.length} tiers take the border from ${n(config.border.start)} to ${n(last.border)} blocks. Hover or tap any item below to see what it is.` })), 1));
    }

    // Every tier, in order: done, the current one, the ones still locked.
    const history = new Map((state?.history || []).map((x) => [x.tier, x]));
    const timeline = h("div.sq-timeline");
    m.tiers.forEach((tier, i) => {
      const status = !m.live ? "locked" : i < m.at ? "done" : i === m.at ? "current" : "locked";
      const past = history.get(tier.id);
      const head = h("div.sq-tier-head", null, h("span.sq-tier-n", { text: String(i + 1) }),
        h("div.ls-grow", null, h("div.sq-tier-name", null, h("b", { text: tier.name }), h("span.lx-chip" + (status === "done" ? ".live" : status === "current" ? ".soon" : ".off"), { text: status === "done" ? "Done" : status === "current" ? "Now" : m.live ? "Locked" : "Tier " + (i + 1) })),
          h("div.ls-sub", { text: `Border ${n(i ? m.tiers[i - 1].border : config.border.start)} → ${n(tier.border)} blocks${past?.at ? ` · expanded ${lx.shortDate(past.at)}` : ""}` })));
      const body = h("div.sq-tier-body");
      if (past?.top.length) body.append(h("div.sq-tier-top", null, h("span.ls-sub", { text: "Top contributors: " }), ...past.top.slice(0, 3).flatMap((p, k) => [k ? ", " : null, ...person(m, p.name), h("span.ls-sub", { text: ` ${pct(p.share)}` })])));
      if (past?.smiths.length) body.append(h("div.sq-tier-top", null, h("span.ls-sub", { text: "Became Smiths: " }), ...past.smiths.flatMap((name, k) => [k ? ", " : null, lx.profileLink(name, h("b.sq-name", { text: name }))])));
      const list = perks(m, tier);
      if (list.length && status !== "current") body.append(h("ul.sq-perks", null, ...list));
      // (the current tier's tribute and rewards are in the card above)
      if (status !== "current") body.append(h("div.sq-panels", null, quotaPanel(tier, status === "done"), tier.rewards.length ? rewardsPanel(tier, config) : null));
      else body.append(h("p.ls-sub", { text: "In progress: its tribute and rewards are at the top of this page." }));
      timeline.append(h("div.sq-tier." + status + (flashTier(i) ? ".sq-just" : ""), null, head, body));
    });
    left.append(lx.rise(h("div.lx-card.sq-tiers", null, h("div.lx-card-head", null, h("h3", null, S.icon("library", 18), "Tiers"), lx.countPill(m.tiers.length)), timeline), 2));

    // The chronicle: the newest few here; all of it is its own page (chronicle()).
    const log = d.chronicle;
    const since = logSince(log);
    const logCount = d.chronicleCount ?? log.length;
    if (m.live || log.length) {
      left.append(lx.rise(h("div.lx-card.sq-log", null, h("div.lx-card-head", null, h("h3", null, S.icon("file", 18), "Chronicle"), logCount ? lx.countPill(logCount) : null,
        h("span.ls-grow"), logCount ? h("a.ls-btn.small.grey", { href: CHRON_HREF }, "Open the Chronicle") : null),
        log.length ? h("div.sq-log-rows", null, ...log.slice(0, 6).map((e) => logRow(e, since)))
          : lx.emptyState("file", "Nothing has happened yet", "Arrivals, big tributes, firsts, deaths, Smiths, events and border growth are written down here."),
        logCount > 6 ? h("a.ls-btn.grey.lx-show-more", { href: CHRON_HREF }, `See all ${n(logCount)} entries`) : null), 3));
    }

    // The leaderboard: this tier's contributors, or everyone's standing over the finished tiers.
    if (m.live) {
      const total = new Map();
      for (const t of state.history) for (const p of t.top) { const x = total.get(lc(p.name)) || { name: p.name, share: 0, tiers: 0 }; x.share += p.share; x.tiers++; total.set(lc(p.name), x); }
      const allTime = [...total.values()].sort((a, b) => b.share - a.share);
      const rows = board === "tier" ? m.contributors.map((p) => ({ name: p.name, share: p.share, sub: `${n(p.points)} point${Math.round(p.points) === 1 ? "" : "s"}${p.capped ? " · at the cap" : ""}` }))
        : allTime.map((p) => ({ name: p.name, share: p.share / Math.max(1, state.history.length), sub: `Top contributor in ${p.tiers} tier${p.tiers === 1 ? "" : "s"}` }));
      const seg = h("div.ls-seg.sq-seg", { role: "radiogroup", "aria-label": "Leaderboard" }, ...[["tier", "This tier"], ["all", "All time"]].map(([k, label]) =>
        btn("ls-seg-btn" + (board === k ? ".on" : ""), label, () => { board = k; lx.render(); }, null, { role: "radio", "aria-checked": String(board === k) })));
      right.append(lx.rise(h("div.lx-card.sq-board", null, h("div.lx-card-head", null, h("h3", null, S.icon("trophy", 18), "Leaderboard"), rows.length ? lx.countPill(rows.length) : null), seg,
        rows.length ? h("div.sq-board-rows", null, ...rows.slice(0, 25).map((p, i) => h("div.lx-player" + (i < 3 ? ".top" : ""), null, h("span.lx-player-rank", { text: String(i + 1) }), lx.profileLink(p.name, face(p.name, 32)),
          h("div.ls-grow", null, h("div.lx-usage-top", null, h("span.sq-who", null, person(m, p.name)), h("b.lx-player-share", { text: pct(p.share) })),
            h("div.lx-bar", null, h("span", { style: { width: `${Math.max(p.share * 100, 0.5)}%` } })), h("div.ls-sub", { text: p.sub })))))
          : board === "tier" ? lx.emptyState("users", "No tribute yet this tier", "The first to give tops the board.")
            : lx.emptyState("trophy", "No finished tiers yet", "Each finished tier's top contributors are added up here."),
        board === "all" && rows.length ? h("p.ls-sub.sq-board-note", { text: "The average share of each finished tier's tribute, from its top contributors." }) : null), 1));
    }

    // Smiths, and what they forge.
    const smithTiers = m.tiers.filter((t) => t.smiths);
    if (smithTiers.length) {
      const forged = [...new Set(smithTiers.map((t) => t.smiths.group))].flatMap((g) => config.locked.groups[g] || []);
      const names = state?.smiths || [];
      right.append(lx.rise(h("div.lx-card.sq-smiths", null, h("div.lx-card-head", null, h("h3", null, S.icon("tool", 18), "Smiths"), names.length ? lx.countPill(names.length) : null),
        names.length ? h("div.lx-face-grid", null, ...names.map((name) => lx.profileLink(name, h("div.lx-face", null, face(name, 40), h("span.ls-ell", { text: name })))))
          : lx.emptyState("tool", "No Smiths yet", smithTiers.map((t) => `The top ${t.smiths.count} of ${t.name}`).join(", then ") + " become Smiths."),
        h("p.ls-sub.sq-smith-note", { text: "Only Smiths can forge these, near a smithing table (/forge list, /forge <item>). Everyone else has to trade with one." }),
        forged.length ? M.panel("Smiths forge", M.slots(forged.map((id) => M.slot({ id })))) : null), 2));
    }

    // How it works, short.
    const blocks = Object.keys(config.blockEquivalents).length;
    const steps = [
      ["Bring the tier's items to the altar at the middle of the world and type /tribute. Only plain items count: nothing enchanted, damaged or renamed. /tribute status shows what's still needed, /tribute top who has given most."],
      blocks ? ["A block counts as its items: a block of iron is 9 iron ingots."] : null,
      [`One player can give at most ${pct(config.cap.floor)} of a tier (more when few are playing)${config.cap.daily ? `, ${pct(config.cap.daily)} a day` : ""}${config.cap.line ? ` and ${pct(config.cap.line)} of each item` : ""}, so it takes a team.`],
      [`When everything is in, the border grows${config.border.expandSeconds ? ` over ${config.border.expandSeconds} seconds` : ""}, everyone gets the tier's boost, and rewards go out by how much you gave. Offline? They wait for you: /claim.`],
      // (a long list of reward-only levels is cut short here: Detailed information has all of them)
      config.locked.rewardOnly.length || exclusiveWords(config).length ? (() => {
        const ex = exclusiveWords(config).map((e) => `${e.top} and up`);
        const long = ex.length > 4;
        const items = [...config.locked.rewardOnly.map((id) => M.itemName({ id: id.includes(":") ? id : `minecraft:${id}` })), ...(long ? [] : ex)];
        return [`Some things only come as rewards: ${andList(items)}${long ? `${items.length ? ", plus" : ""} the top enchantment levels (${ex.slice(0, 3).join(", ")} and ${ex.length - 3} more, all under Detailed information)` : ""}.${ex.length ? " Reward books with those levels go on with /apply by an anvil." : ""}`];
      })() : null,
      smithTiers.length ? ["Smiths forge the locked gear near a smithing table: /forge list shows what you can make, /forge <item> makes it."] : null,
      config.events.enabled ? ["Now and then an event starts somewhere in the world (it's announced with where and how long): /event shows the one that's on."] : null,
      ["Trade safely with /trade <player>: you both hold what you give, both type /trade yes, and the server swaps them at once."],
      ["Band together in a crew of up to 6 (/crew create <TAG>, a 1 to 5 letter tag shown in chat). What you give counts for your crew too: the crew that gives the most to a tier wins the Best Crew reward, and the Rising Star's crewmates get a Mentor reward. Crews can still fight each other: PvP stays on."],
      ["Got an idea or a problem? Type /feedback <text> in game, or use the Feedback tab here."],
    ].filter(Boolean);
    right.append(lx.rise(h("div.lx-card.sq-how", null, h("h3", null, S.icon("hand", 18), "How it works"), h("ol.sq-steps", null, ...steps.map(([text]) => h("li", { text })))), 3));

    // The whole rulebook, short, under everything.
    pane.append(lx.filled("sq-info", false, lx.rise(info(m), 4)));
    return main;
  }

  // ---- Admin > Horizon: the config's editor ----
  // What's being edited outlives a repaint of the page (boot events repaint it).
  let ed = null; // { info, base, draft, open: Set of the draft's tiers shown open }
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
  const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
  const dirty = () => !!ed && !same({ ...ed.draft, rev: 0 }, { ...ed.base, rev: 0 });
  const ITEM_IDEAS = ["iron_ingot", "gold_ingot", "coal", "copper_ingot", "diamond", "emerald", "redstone", "lapis_lazuli", "quartz", "amethyst_shard", "netherite_scrap", "netherite_ingot", "iron_block", "gold_block", "diamond_block", "emerald_block",
    "netherite_block", "obsidian", "crying_obsidian", "blaze_rod", "ghast_tear", "magma_cream", "nether_wart", "glowstone_dust", "ender_pearl", "ender_eye", "shulker_shell", "dragon_breath", "chorus_fruit", "end_stone_bricks", "nether_star",
    "dragon_egg", "heart_of_the_sea", "nautilus_shell", "prismarine_shard", "golden_apple", "enchanted_golden_apple", "golden_carrot", "cooked_beef", "bread", "experience_bottle", "enchanted_book", "potion", "splash_potion", "totem_of_undying",
    "elytra", "beacon", "shulker_box", "name_tag", "saddle", "trident", "bow", "crossbow", "shield", "arrow", "raw_iron", "raw_gold", "iron_pickaxe", "iron_sword", "iron_axe", "diamond_pickaxe", "diamond_sword", "diamond_axe", "diamond_shovel",
    "diamond_hoe", "diamond_helmet", "diamond_chestplate", "diamond_leggings", "diamond_boots", "netherite_pickaxe", "netherite_sword", "netherite_axe", "netherite_shovel", "netherite_hoe", "netherite_helmet", "netherite_chestplate",
    "netherite_leggings", "netherite_boots", "oak_log", "cobblestone", "wheat", "leather", "string", "gunpowder", "bone", "slime_ball", "honey_bottle", "book", "paper", "sugar_cane", "ancient_debris"];
  const ENCHANT_IDEAS = ["protection", "fire_protection", "blast_protection", "projectile_protection", "feather_falling", "respiration", "aqua_affinity", "depth_strider", "frost_walker", "soul_speed", "swift_sneak", "thorns", "unbreaking", "mending",
    "sharpness", "smite", "bane_of_arthropods", "knockback", "fire_aspect", "looting", "sweeping_edge", "efficiency", "silk_touch", "fortune", "power", "punch", "flame", "infinity", "luck_of_the_sea", "lure", "loyalty", "impaling", "riptide",
    "channeling", "multishot", "piercing", "quick_charge", "density", "breach", "wind_burst"];
  const POTION_IDEAS = ["strength", "swiftness", "regeneration", "healing", "fire_resistance", "night_vision", "invisibility", "leaping", "water_breathing", "slow_falling", "poison", "weakness", "slowness", "harming", "turtle_master",
    "long_strength", "strong_strength", "long_swiftness", "strong_swiftness", "long_regeneration", "strong_regeneration", "strong_healing"];
  const WORDS = { name: "name", lore: "lore line", owner: "owner", border: "Border", start: "starting width", nether: "Nether width", expandSeconds: "expansion seconds", warning: "warning distance", altar: "Altar", range: "tribute range",
    cap: "Tribute cap", floor: "lowest cap", factor: "cap factor", activeDays: "active days", minActive: "fewest players counted", quotaMultiplier: "Quota multiplier", blockEquivalents: "Blocks that count as items", locked: "Locked items",
    groups: "groups", rewardOnly: "reward-only", exclusiveLevels: "exclusive levels", buffs: "Buffs", events: "Events", enabled: "on", minOnline: "fewest online", types: "kinds", everyHours: "every (hours)", minutes: "minutes", holdSeconds: "hold seconds", loot: "loot",
    radius: "radius", buff: "buff", unlockAll: "unlocks for everyone", endReady: "End ready", smiths: "Smiths", count: "count", group: "group", quota: "tribute", rewards: "rewards", items: "items", enchants: "enchantments", potion: "potion",
    who: "who", min: "smallest share", rank: "rank", andAbove: "and above", id: "id", item: "item",
    rewardGear: "Reward gear", lockName: "can't be renamed", effects: "effects", effect: "effect", level: "level", head: "helmet", chest: "chestplate", legs: "leggings", feet: "boots" };
  const EFFECT_IDEAS = ["speed", "haste", "strength", "jump_boost", "regeneration", "resistance", "fire_resistance", "water_breathing", "invisibility", "night_vision", "health_boost",
    "absorption", "saturation", "slow_falling", "conduit_power", "dolphins_grace", "luck", "hero_of_the_village", "glowing", "slowness", "mining_fatigue", "weakness"];

  /** What differs between the saved config and the draft, as short lines for the "what changed" list. */
  function changes(a, b) {
    const out = [];
    const flat = (v, path, into) => {
      if (Array.isArray(v)) {
        if (!v.length) into.set(path, "none");
        v.forEach((x, i) => flat(x, `${path} ${x && typeof x === "object" && (x.item || x.effect) ? String(x.item || x.effect).replace(/^minecraft:/, "") : `#${i + 1}`}`, into));
      } else if (v && typeof v === "object") {
        if (!Object.keys(v).length) into.set(path, "none");
        for (const [k, x] of Object.entries(v)) flat(x, `${path}${path ? " › " : ""}${WORDS[k] || k}`, into);
      } else into.set(path, String(v));
    };
    const diff = (x, y, prefix) => {
      const fa = new Map(), fb = new Map();
      flat(x, prefix, fa);
      flat(y, prefix, fb);
      for (const [path, v] of fb) {
        if (!fa.has(path)) out.push(`${path}: added (${v})`);
        else if (fa.get(path) !== v) out.push(`${path}: ${fa.get(path)} → ${v}`);
      }
      for (const path of fa.keys()) if (!fb.has(path)) out.push(`${path}: removed`);
    };
    const { tiers: ta, ...ra } = a, { tiers: tb, ...rb } = b;
    delete ra.rev;
    delete rb.rev;
    diff(ra, rb, "");
    const ids = (list) => list.map((t) => t.id);
    for (const t of tb) if (!ids(ta).includes(t.id)) out.push(`New tier "${t.name}" (border ${t.border}, ${t.quota.length} tribute item${t.quota.length === 1 ? "" : "s"}, ${t.rewards.length} reward${t.rewards.length === 1 ? "" : "s"})`);
    for (const t of ta) if (!ids(tb).includes(t.id)) out.push(`Tier "${t.name}" removed`);
    const common = (list, other) => ids(list).filter((id) => ids(other).includes(id)).join();
    if (common(ta, tb) !== common(tb, ta)) out.push("The tiers' order changed");
    for (const t of tb) {
      const old = ta.find((x) => x.id === t.id);
      if (old && !same(old, t)) diff(old, t, `Tier "${t.name}"`);
    }
    return out;
  }

  function admin(pane) {
    pane.replaceChildren(lx.paneHead("Horizon", "The Sequel on the Horizon Server: the border's tiers, what each asks for and pays out, locked items, buffs and events. The server picks up a saved config the next time it checks in (about a minute)."));
    const body = h("div.sq-ed", null, h("div.lx-skel.lx-skel-card"), h("div.lx-skel.lx-skel-card"));
    pane.append(body);
    // A fresh draft of `config`; the tiers that were open stay open (by their place in the list).
    const draftOf = (config) => {
      const was = ed ? ed.draft.tiers.map((t) => ed.open.has(t)) : [];
      const draft = clone(config);
      return { draft, open: new Set(draft.tiers.filter((_, i) => was[i])) };
    };
    const take = (info) => { ed = { info, base: info.config, ...draftOf(info.config) }; lx.dropCache("sequel"); };
    const load = async () => {
      try { take(await core.api("sequel_admin_get")); paint(); } catch (e) {
        body.replaceChildren(lx.errorState("Couldn't load the Horizon config", e.message, () => { body.replaceChildren(h("div.lx-skel.lx-skel-card")); load(); }));
      }
    };

    // The bar at the bottom: what's unsaved, what's wrong, and Save.
    const status = h("div.sq-save-text", { role: "status" });
    const problems = h("ul.sq-problems");
    const err = h("div.ls-form-err");
    let checked = { ok: true, errors: [] };
    let timer = 0;
    const review = () => {
      checked = SC.validateConfig(ed.draft);
      const list = dirty() ? changes(ed.base, ed.draft) : [];
      const bad = checked.errors.length;
      status.replaceChildren(h("span.sq-save-dot" + (bad ? ".bad" : list.length ? ".on" : "")),
        h("b", { text: bad ? `${bad} thing${bad === 1 ? "" : "s"} to fix before saving` : list.length ? `${list.length} change${list.length === 1 ? "" : "s"} not saved` : "No changes" }),
        h("span.ls-sub", { text: ` · revision ${ed.base.rev}${ed.info.isDefault ? " (the default config)" : ""}` }));
      problems.replaceChildren(...checked.errors.slice(0, 8).map((e) => h("li", null, h("b", { text: e.where }), `: ${e.message}`)),
        ...(bad > 8 ? [h("li.ls-sub", { text: `and ${bad - 8} more` })] : []));
      problems.hidden = !bad;
      save.disabled = !!bad || !list.length;
      discard.disabled = !list.length;
      return list;
    };
    const touch = () => { clearTimeout(timer); timer = setTimeout(review, 180); };
    const repaint = () => { const y = scrollY; paint(); scrollTo(0, y); };
    const finish = (info, text) => { take(info); repaint(); lx.toast(text); };
    const save = btn("ls-btn", "Save…", () => {
      const list = review();
      if (!checked.ok || !list.length) return;
      const e2 = h("div.ls-form-err");
      S.manage.modal("Save these changes?", h("div.ls-form", null,
        h("p", { text: `This becomes revision ${ed.base.rev + 1}. The Horizon Server picks it up the next time it checks in (about a minute).` }),
        h("div.ls-sect.lx-flush-sect", { text: `What changed (${list.length})` }),
        h("ul.sq-changes", null, ...list.slice(0, 40).map((text) => h("li", { text })), list.length > 40 ? h("li.ls-sub", { text: `and ${list.length - 40} more` }) : null), e2), {
        actions: (close) => {
          const go = btn("ls-btn", "Save", () => lx.busy(go, () => lx.attempt(e2, async () => {
            finish(await core.api("sequel_admin_set", { config: checked.config, base: ed.base.rev }), "Saved. The server picks it up on its next check-in.");
            close();
          })));
          return [btn("ls-btn.grey", "Cancel", close), go];
        },
      });
    });
    const discard = btn("ls-btn.grey", "Discard changes", async () => {
      if (!(await S.manage.confirm("Discard your changes?", "Everything you changed since the last save goes back to how it was saved.", { ok: "Discard", danger: true }))) return;
      Object.assign(ed, draftOf(ed.base));
      repaint();
    });

    // ---- form parts: each one writes straight into the draft ----
    const fld = lx.field;
    const text = (o, k, attrs = {}) => h("input.ls-input", { spellcheck: false, ...attrs, value: o[k] ?? "", oninput: (e) => { o[k] = e.target.value; touch(); } });
    // (get/set: a number shown another way, e.g. a share as a percentage; empty with `gone` removes the setting)
    const number = (get, set, attrs = {}) => h("input.ls-input.sq-num", { type: "number", inputMode: "decimal", ...attrs, value: get() ?? "", oninput: (e) => { const v = e.target.value.trim(); set(v === "" ? null : Number(v)); touch(); } });
    const num = (o, k, attrs = {}, gone = false) => number(() => o[k], (v) => { if (v === null && gone) delete o[k]; else o[k] = v; }, attrs);
    const check = (label, get, set) => h("label.ls-check", null, h("input", { type: "checkbox", checked: !!get(), onchange: (e) => { set(e.target.checked); touch(); } }), h("span", { text: label }));
    const select = (options, value, set, label) => h("select.ls-input", { "aria-label": label, onchange: (e) => { set(e.target.value); touch(); } }, ...options.map(([v, l]) => h("option", { value: v, text: l, selected: v === value })));
    const x = (label, fn) => btn("ls-icon.danger.sq-x", S.icon("x", 16), () => { fn(); repaint(); }, label);
    const add = (label, fn) => btn("ls-btn.small.grey", [S.icon("plus", 14), label], () => { fn(); repaint(); });
    const grid = (...kids) => h("div.sq-grid", null, ...kids);
    const itemId = (o, k, label) => text(o, k, { list: "sq-items", placeholder: "minecraft:diamond", maxLength: 121, "aria-label": label || "Item id" });
    // A typed id with no "minecraft:" in front gets it when the box is left.
    const tidy = (input, o, k) => { input.addEventListener("change", () => { const v = input.value.trim().toLowerCase().replace(/\s+/g, "_"); if (v && !v.includes(":")) { o[k] = input.value = `minecraft:${v}`; touch(); } }); return input; };
    const newId = (label, taken, make) => {
      const input = h("input.ls-input", { placeholder: "new_id", maxLength: 24, spellcheck: false, "aria-label": label });
      const go = () => {
        const id = input.value.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_");
        if (!SC.ID_RE.test(id)) return lx.toast("An id is lowercase letters, numbers or _ (at most 24).", true);
        if (taken(id)) return lx.toast(`"${id}" is already there.`, true);
        make(id);
        repaint();
      };
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
      return h("div.lx-inline-form.sq-new", null, input, btn("ls-btn.small.grey", [S.icon("plus", 14), label], go));
    };

    /** One item stack's row: id, count, potion (for potions), enchantments. */
    const stackRow = (list, i) => {
      const it = list[i];
      const pairs = Object.entries(it.enchants || {});
      const writeEnchants = () => { const e = Object.fromEntries(pairs.filter(([name]) => name.trim()).map(([name, lvl]) => [name.trim(), lvl])); if (Object.keys(e).length) it.enchants = e; else delete it.enchants; touch(); };
      const enchants = h("div.sq-enchants", null, ...pairs.map((pair, k) => h("div.sq-enchant", null,
        h("input.ls-input", { value: pair[0], list: "sq-enchants", placeholder: "sharpness", maxLength: 40, spellcheck: false, "aria-label": "Enchantment", oninput: (e) => { pair[0] = e.target.value.trim().toLowerCase().replace(/\s+/g, "_"); writeEnchants(); } }),
        h("input.ls-input.sq-num.sq-lvl", { type: "number", min: 1, max: 255, value: pair[1], "aria-label": "Level", oninput: (e) => { pair[1] = e.target.value === "" ? null : Number(e.target.value); writeEnchants(); } }),
        x("Remove this enchantment", () => { pairs.splice(k, 1); writeEnchants(); }))),
        btn("ls-link.sq-add-link", "+ enchantment", () => { it.enchants = { ...(it.enchants || {}), "": 1 }; repaint(); }));
      const isPotion = /potion$/.test(it.id || "") || it.potion !== undefined;
      return h("div.sq-stack", null,
        h("div.sq-stack-main", null, tidy(itemId(it, "id"), it, "id"),
          number(() => it.count ?? 1, (v) => { if (v === 1 && !Object.hasOwn(list[i], "count")) return; it.count = v; }, { min: 1, max: 6400, "aria-label": "Count", title: "Count" }),
          x("Remove this item", () => list.splice(i, 1))),
        isPotion ? h("div.sq-stack-extra", null, h("span.ls-sub", { text: "Potion" }), tidy(h("input.ls-input", { value: it.potion ?? "", list: "sq-potions", placeholder: "minecraft:strength", maxLength: 121, spellcheck: false, "aria-label": "Potion",
          oninput: (e) => { if (e.target.value.trim()) it.potion = e.target.value.trim(); else delete it.potion; touch(); } }), it, "potion")) : null,
        enchants);
    };
    const stackList = (list, addLabel = "Add an item") => h("div.sq-stacks", null, ...list.map((_, i) => stackRow(list, i)), h("div", null, add(addLabel, () => list.push({ id: "" }))));

    function tierCard(tier, i) {
      const c = ed.draft;
      const move = (to) => { const [t] = c.tiers.splice(i, 1); c.tiers.splice(to, 0, t); };
      const box = h("details.sq-ed-tier", { open: ed.open.has(tier), ontoggle: (e) => { if (e.target.open) ed.open.add(tier); else ed.open.delete(tier); } });
      box.append(h("summary", null, h("span.sq-tier-n", { text: String(i + 1) }),
        h("span.ls-grow.sq-ed-sum", null, h("b", { text: tier.name || "New tier" }), h("span.ls-sub", { text: `border ${tier.border ?? "?"} · ${tier.quota.length} tribute item${tier.quota.length === 1 ? "" : "s"} · ${tier.rewards.length} reward${tier.rewards.length === 1 ? "" : "s"}${tier.smiths ? ` · ${tier.smiths.count} Smiths` : ""}${tier.endReady ? " · End ready" : ""}` })),
        h("span.sq-ed-acts", { onclick: (e) => e.preventDefault() },
          btn("ls-icon", S.icon("arrowUp", 16), () => { if (i) { move(i - 1); repaint(); } }, "Move this tier up", { disabled: !i }),
          btn("ls-icon", S.icon("arrowDown", 16), () => { if (i < c.tiers.length - 1) { move(i + 1); repaint(); } }, "Move this tier down", { disabled: i === c.tiers.length - 1 })),
        h("span.sq-ed-caret", null, S.icon("chevronDown", 16))));
      const groups = Object.keys(c.locked.groups);
      const buffs = [["", "No buff"], ...Object.entries(c.buffs).map(([id, b]) => [id, b.name || id])];
      const quota = h("div.sq-rows", null, ...tier.quota.map((q, k) => h("div.sq-row", null, tidy(itemId(q, "item"), q, "item"), num(q, "count", { min: 1, max: 1000000, "aria-label": "Count", title: "How many" }),
        x("Remove this tribute item", () => tier.quota.splice(k, 1)))), h("div", null, add("Add a tribute item", () => tier.quota.push({ item: "", count: 64 }))));
      const rewards = h("div.sq-rewards", null, ...tier.rewards.map((r, k) => {
        const setWho = (who) => { r.who = who; delete r.min; delete r.rank; delete r.andAbove; if (who === "share" || who === "crew") r.min = 0.05; if (who === "top") r.rank = 1; repaint(); };
        return h("div.sq-reward", null, h("div.sq-reward-head", null,
          select([["any", "Everyone who gives tribute"], ["share", "Gave at least…"], ["top", "Placed…"], ["rising", "Rising Star (best newcomer)"], ["crew", "Best crew"], ["mentor", "Mentors (Rising Star's crew)"]], r.who, setWho, "Who gets it"),
          r.who === "share" || r.who === "crew" ? h("label.sq-inline", null, number(() => (r.min == null ? null : +(r.min * 100).toFixed(3)), (v) => { r.min = v === null ? null : v / 100; }, { min: 0.1, max: 100, step: 0.5, "aria-label": "Smallest share, percent" }), h("span.ls-sub", { text: "% of the tribute" })) : null,
          r.who === "top" ? [h("label.sq-inline", null, h("span.ls-sub", { text: "rank" }), num(r, "rank", { min: 1, max: 50, "aria-label": "Rank" })),
            check("and everyone above", () => r.andAbove, (on) => { if (on) r.andAbove = true; else delete r.andAbove; })] : null,
          h("span.ls-grow"), x("Remove this reward", () => tier.rewards.splice(k, 1))),
        stackList(r.items));
      }), h("div", null, add("Add a reward", () => tier.rewards.push({ who: "any", items: [{ id: "" }] }))));
      box.append(h("div.sq-ed-body", null,
        grid(fld("Name", text(tier, "name", { maxLength: 40 })),
          fld("Id", text(tier, "id", { maxLength: 24 }), "Lowercase, no spaces. The server tracks a tier by its id: don't change it once the season runs."),
          fld("Border width", num(tier, "border", { min: 16, step: 1 }), "Blocks, after this tier."),
          fld("Buff after it", select(buffs, tier.buff || "", (v) => { if (v) tier.buff = v; else delete tier.buff; }, "Buff"))),
        h("div.sq-checks", null,
          check("The End is ready once this tier is done (the owner still opens it by hand)", () => tier.endReady, (on) => { if (on) tier.endReady = true; else delete tier.endReady; }),
          ...groups.map((g) => check(`Unlocks ${groupName(g)} for everyone`, () => tier.unlockAll?.includes(g), (on) => {
            const set = new Set(tier.unlockAll || []);
            if (on) set.add(g); else set.delete(g);
            if (set.size) tier.unlockAll = [...set]; else delete tier.unlockAll;
          }))),
        grid(fld("New Smiths", number(() => tier.smiths?.count ?? 0, (v) => { if (!v) delete tier.smiths; else tier.smiths = { count: v, group: tier.smiths?.group || groups[0] || "" }; }, { min: 0, max: 20 }), "The top contributors who aren't Smiths yet. 0 for none."),
          tier.smiths ? fld("Smiths can forge", select(groups.map((g) => [g, groupName(g)]), tier.smiths.group, (v) => { tier.smiths.group = v; }, "Group")) : null),
        h("div.ls-sect.sq-ed-sect", { text: "Tribute: what the tier asks for" }), quota,
        h("div.ls-sect.sq-ed-sect", { text: "Rewards" }), rewards,
        h("div.sq-ed-foot", null,
          btn("ls-btn.small.grey", "Duplicate", () => {
            const copy = clone(tier);
            let id = `${tier.id || "tier"}_copy`.slice(0, 24);
            for (let k = 2; c.tiers.some((t) => t.id === id); k++) id = `${(tier.id || "tier").slice(0, 20)}_${k}`;
            Object.assign(copy, { id, name: `${tier.name} (copy)`.slice(0, 40), border: (c.tiers[c.tiers.length - 1].border || 0) + 250 });
            c.tiers.push(copy);
            ed.open.add(copy);
            repaint();
          }),
          btn("ls-btn.small.red", "Delete tier", async () => {
            if (!(await S.manage.confirm(`Delete "${tier.name || "this tier"}"?`, "The tier, its tribute and its rewards are removed from the draft. Nothing changes on the server until you save.", { ok: "Delete", danger: true }))) return;
            c.tiers.splice(i, 1);
            repaint();
          }))));
      // (typing a name updates the summary line without a repaint)
      box.querySelector(".sq-ed-body input").addEventListener("input", (e) => { box.querySelector(".sq-ed-sum b").textContent = e.target.value || "New tier"; });
      return box;
    }

    function liveState() {
      const { state, stateAt, chronicle } = ed.info;
      if (!state) return lx.group("Live state", "What the Horizon Server last reported. Read-only: nothing here can be changed from the site.", lx.emptyState("clock", "The server hasn't reported yet", "The Sequel page shows the announcement until its first report."));
      const tier = ed.base.tiers[state.tier];
      const pos = (p, y) => (p ? `${p.x}${y ? `, ${p.y}` : ""}, ${p.z}` : "not set");
      const facts = [
        ["Last report", `${core.ago(stateAt)} (${new Date(stateAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })})`],
        ["Tier", tier ? `${state.tier + 1} of ${ed.base.tiers.length}: ${tier.name}` : `All ${ed.base.tiers.length} done`],
        ["Border", `${n(state.border)} blocks`], ["Center", pos(state.center)], ["Altar", pos(state.altar, true)],
        ["Progress", state.progress.map((p) => `${M.itemName({ id: p.item })} ${n(Math.max(0, p.need - p.have))}`).join(" · ") || "none"],
        ["Contributors", state.contributors.length ? state.contributors.map((p) => `${p.name} ${pct(p.share)}${p.capped ? " (capped)" : ""}`).join(", ") : "none yet"],
        ["Cap", `${pct(state.cap)} each, ${state.active} active`], ["Owner", state.owner || "not set"], ["Smiths", state.smiths.join(", ") || "none"],
        ["Unlocked", state.unlockedForAll.map(groupName).join(", ") || "nothing yet"], ["The End", state.endOpen ? "Open" : state.endReady ? "Ready to open" : "Locked"],
        ["Buffs", state.buffs.map((b) => `${ed.base.buffs[b.id]?.name || b.id} until ${when(b.until)}`).join(", ") || "none"],
        ["Event", state.event ? `${state.event.name} at ${state.event.x}, ${state.event.z} until ${when(state.event.until)}` : "none"],
        ["Finished tiers", String(state.history.length)], ["Chronicle", `${chronicle} entr${chronicle === 1 ? "y" : "ies"} kept on the site`],
      ];
      return lx.group("Live state", "What the Horizon Server last reported. Read-only: nothing here can be changed from the site.",
        h("dl.lx-facts.sq-facts", null, ...facts.flatMap(([k, v]) => [h("dt", { text: k }), h("dd", { text: v })])),
        h("details.sq-raw", null, h("summary", { text: "The raw report" }), h("pre", { text: JSON.stringify(state, null, 1) })));
    }

    function paint() {
      const c = ed.draft;
      const lists = [h("datalist", { id: "sq-items" }, ...ITEM_IDEAS.map((v) => h("option", { value: `minecraft:${v}` }))),
        h("datalist", { id: "sq-enchants" }, ...ENCHANT_IDEAS.map((v) => h("option", { value: v }))),
        h("datalist", { id: "sq-potions" }, ...POTION_IDEAS.map((v) => h("option", { value: `minecraft:${v}` }))),
        h("datalist", { id: "sq-effects" }, ...EFFECT_IDEAS.map((v) => h("option", { value: `minecraft:${v}` })))];
      // Reward gear: the two switches, the name, and each kind of gear's effects.
      const rg = c.rewardGear;
      const gearKindBox = (kind) => {
        const label = SC.GEAR_LABELS[kind];
        const list = rg.effects?.[kind] || [];
        return h("div.sq-gear-kind", null,
          h("div.sq-gear-head", null, h("b", { text: label }), h("span.ls-sub", { text: SC.gearWorn(kind) ? "while worn" : "while held" })),
          h("div.sq-rows", null, ...list.map((e, k) => h("div.sq-row.sq-fx", null,
            tidy(h("input.ls-input", { value: e.effect ?? "", list: "sq-effects", placeholder: "minecraft:speed", maxLength: 121, spellcheck: false, "aria-label": `${label} effect`,
              oninput: (ev) => { e.effect = ev.target.value.trim(); touch(); } }), e, "effect"),
            h("label.sq-inline", null, h("span.ls-sub", { text: "level" }), num(e, "level", { min: 1, max: 5, "aria-label": `${label} effect level` })),
            x("Remove this effect", () => list.splice(k, 1)))),
            !list.length ? h("span.ls-sub", { text: "No effect: just the name." }) : null,
            list.length < SC.LIMITS.gearEffects ? h("div", null, btn("ls-link.sq-add-link", "+ effect", () => {
              if (!rg.effects) rg.effects = {};
              if (!rg.effects[kind]) rg.effects[kind] = [];
              rg.effects[kind].push({ effect: "", level: 1 });
              repaint();
            })) : null));
      };
      const gearGroup = !rg ? lx.group("Reward gear", "Armor, elytra, tools and weapons handed out as rewards can carry the player's name, refuse renames and give effects.",
        h("div", null, add("Set up reward gear", () => { c.rewardGear = { enabled: true, name: "{player}'s {item}", lockName: true, effects: {} }; })))
        : lx.group("Reward gear", "Every armor piece, elytra, tool and weapon handed out as a reward is named after the player who gets it, and gives its effects while worn (armor, elytra) or held in the main hand (tools, weapons).",
          h("div.sq-checks", null, check("Reward gear is on", () => rg.enabled, (on) => { rg.enabled = on; }),
            check("Can't be renamed (an anvil rename is undone)", () => rg.lockName, (on) => { rg.lockName = on; })),
          grid(fld("Name", text(rg, "name", { maxLength: 60, placeholder: "{player}'s {item}" }), `{player} is who gets it, {item} the item's name: "${c.owner || "Steve"}'s Diamond Chestplate".`)),
          h("div.ls-sect.sq-ed-sect", { text: "Effects, per kind of gear" }),
          h("div.sq-gear", null, ...SC.GEAR_KINDS.map(gearKindBox)),
          h("p.ls-sub.sq-gear-note", { text: `Up to ${SC.LIMITS.gearEffects} effects each, level 1 to 5. Only reward gear does this: crafted gear is ordinary.` }));
      const multLabel = h("b.sq-mult");
      const example = c.tiers[0]?.quota[0];
      const showMult = () => { multLabel.textContent = `×${Number(c.quotaMultiplier || 0).toFixed(2)}${example ? ` · ${M.itemName({ id: example.item })}: ${example.count} → ${SC.scaled(example.count, c.quotaMultiplier)}` : ""}`; };
      showMult();
      const capNote = h("p.ls-sub.sq-cap-note");
      const showCap = () => {
        const at = (players) => Math.min(1, Math.max(c.cap.floor || 0, (c.cap.factor || 0) / Math.max(players, c.cap.minActive || 1)));
        capNote.textContent = `Each player can give at most the larger of the lowest cap and factor ÷ active players, per tier. With 3 active: ${pct(at(3))} each. With 6: ${pct(at(6))}. With 12: ${pct(at(12))}.`;
      };
      showCap();
      const eq = Object.entries(c.blockEquivalents);
      const eqRows = eq.map(([block, pair]) => {
        const row = { block, item: pair[0], count: pair[1] };
        const write = () => { c.blockEquivalents = Object.fromEntries(eqList.map((r) => [r.block, [r.item, r.count]])); touch(); };
        return { row, el: () => h("div.sq-row.sq-eq", null, h("input.ls-input", { value: row.block, list: "sq-items", maxLength: 121, spellcheck: false, "aria-label": "Block id", oninput: (e) => { row.block = e.target.value.trim(); write(); } }),
          h("span.ls-sub", { text: "counts as" }), h("input.ls-input.sq-num", { type: "number", min: 1, max: 64, value: row.count, "aria-label": "How many", oninput: (e) => { row.count = e.target.value === "" ? null : Number(e.target.value); write(); } }),
          h("input.ls-input", { value: row.item, list: "sq-items", maxLength: 121, spellcheck: false, "aria-label": "Item id", oninput: (e) => { row.item = e.target.value.trim(); write(); } }),
          x("Remove this row", () => { delete c.blockEquivalents[row.block]; })) };
      });
      const eqList = eqRows.map((r) => r.row);
      const ro = c.locked.rewardOnly;
      // Exclusive levels: rows of enchantment + "level and up", written back as one object (in the rows' order).
      const exRows = Object.entries(c.locked.exclusiveLevels || {}).map(([id, level]) => ({ id, level }));
      const writeEx = () => { c.locked.exclusiveLevels = Object.fromEntries(exRows.map((r) => [r.id, r.level])); touch(); };
      const exEls = exRows.map((row, k) => {
        const input = h("input.ls-input", { value: row.id, list: "sq-enchants", placeholder: "minecraft:sharpness", maxLength: 81, spellcheck: false, "aria-label": "Enchantment",
          oninput: (e) => { row.id = e.target.value.trim(); writeEx(); } });
        // (a typed name gets "minecraft:" in front when the box is left)
        input.addEventListener("change", () => { const v = input.value.trim().toLowerCase().replace(/\s+/g, "_"); if (v && !v.includes(":")) { row.id = input.value = `minecraft:${v}`; writeEx(); } });
        return h("div.sq-row.sq-ex", null, input,
          h("label.sq-inline", null, h("input.ls-input.sq-num", { type: "number", min: 1, max: 10, value: row.level ?? "", "aria-label": "Level", oninput: (e) => { row.level = e.target.value === "" ? null : Number(e.target.value); writeEx(); } }),
            h("span.ls-sub", { text: "and up" })),
          x("Remove this row", () => { exRows.splice(k, 1); writeEx(); if (!exRows.length) delete c.locked.exclusiveLevels; }));
      });

      const parts = [
        ...lists,
        lx.group("General", "The name and lore line show on the site and in the game. The owner wears the Owner tag.",
          grid(fld("Name", text(c, "name", { maxLength: 40 })), fld("Owner", text(c, "owner", { maxLength: 16 }), "Their MC-Web username.")),
          fld("Lore line", text(c, "lore", { maxLength: 200 }))),
        lx.group("Border", "The Overworld's border starts here and grows a tier at a time. The Nether has its own fixed border; the End has none.",
          grid(fld("Starting width", num(c.border, "start", { min: 16 }), "Blocks."), fld("Nether width", num(c.border, "nether", { min: 16 }), "Blocks."),
            fld("Expansion time", num(c.border, "expandSeconds", { min: 0, max: 3600 }), "Seconds the border takes to grow."), fld("Warning distance", num(c.border, "warning", { min: 0, max: 1000 }), "Blocks from the border."))),
        lx.group("Tribute", "How tribute is given and shared out.",
          h("div.sq-slider", null, h("div.lx-usage-top", null, h("span.ls-field-label", { text: "Quota multiplier" }), multLabel),
            h("input.sq-range", { type: "range", min: 0.25, max: 3, step: 0.05, value: c.quotaMultiplier ?? 1, "aria-label": "Quota multiplier", oninput: (e) => { c.quotaMultiplier = Number(e.target.value); showMult(); touch(); } }),
            h("p.ls-sub", { text: "Scales every tier's tribute at once: turn it down for a quiet week, up when lots of people play." })),
          grid(fld("Lowest cap", number(() => (c.cap.floor == null ? null : +(c.cap.floor * 100).toFixed(2)), (v) => { c.cap.floor = v === null ? null : v / 100; showCap(); }, { min: 1, max: 100 }), "Percent of a tier."),
            fld("Cap factor", number(() => c.cap.factor, (v) => { c.cap.factor = v; showCap(); }, { min: 0.1, max: 20, step: 0.1 })),
            fld("Active days", num(c.cap, "activeDays", { min: 1, max: 60 }), "Seen in the last this many days = active."),
            fld("Fewest players counted", number(() => c.cap.minActive, (v) => { c.cap.minActive = v; showCap(); }, { min: 1, max: 100 })),
            fld("Daily limit", number(() => (c.cap.daily == null ? null : +(c.cap.daily * 100).toFixed(2)), (v) => { if (v === null) delete c.cap.daily; else c.cap.daily = v / 100; touch(); }, { min: 1, max: 100, step: 0.5, placeholder: "none" }), "Percent of a tier one player may give a day. Empty = no limit."),
            fld("Per-item limit", number(() => (c.cap.line == null ? null : +(c.cap.line * 100).toFixed(2)), (v) => { if (v === null) delete c.cap.line; else c.cap.line = v / 100; touch(); }, { min: 1, max: 100, step: 5, placeholder: "none" }), "Percent of each tribute item one player may give. Empty = no limit."),
            fld("Most Smiths ever", num(c, "smithsMax", { min: 0, max: 100, placeholder: "5" }, true), "Leave empty for the server's own (5)."),
            fld("Altar range", num(c.altar, "range", { min: 1, max: 64 }), "Blocks from the altar /tribute works in.")),
          capNote,
          h("div.ls-sect.sq-ed-sect", { text: "Blocks that count as items" }),
          h("div.sq-rows", null, ...eqRows.map((r) => r.el()), h("div", null, add("Add a block", () => { c.blockEquivalents[""] = ["", 9]; })))),
        h("section.sq-ed-tiers", null, h("div.sq-ed-tiers-head", null, h("h3", null, "Tiers", lx.countPill(c.tiers.length)), h("span.ls-grow"),
          btn("ls-btn.small.grey", "Open all", () => { for (const t of c.tiers) ed.open.add(t); repaint(); }),
          btn("ls-btn.small.grey", "Close all", () => { ed.open.clear(); repaint(); })),
          ...c.tiers.map(tierCard),
          h("div", null, add("Add a tier", () => {
            let id = "tier";
            for (let k = c.tiers.length + 1; c.tiers.some((t) => t.id === id) || id === "tier"; k++) id = `tier_${k}`;
            const tier = { id, name: "", border: (c.tiers[c.tiers.length - 1]?.border || c.border.start || 1000) + 250, quota: [{ item: "", count: 64 }], rewards: [] };
            c.tiers.push(tier);
            ed.open.add(tier);
          }))),
        lx.group("Locked items", "Groups of items nobody can craft until a tier unlocks them for everyone, or only Smiths can forge. Reward-only things never drop, trade or enchant: they only come as tier rewards.",
          ...Object.entries(c.locked.groups).map(([id, items]) => h("div.sq-lock", null,
            h("div.sq-lock-head", null, h("b", { text: groupName(id) }), h("code", { text: id }), h("span.ls-grow"), btn("ls-btn.small.grey", "Remove group", () => { delete c.locked.groups[id]; repaint(); })),
            h("div.sq-rows", null, ...items.map((_, k) => h("div.sq-row", null, tidy(h("input.ls-input", { value: items[k], list: "sq-items", maxLength: 121, spellcheck: false, "aria-label": "Item id", oninput: (e) => { items[k] = e.target.value.trim(); touch(); } }), items, k),
              x("Remove this item", () => items.splice(k, 1)))), h("div", null, add("Add an item", () => items.push("")))))),
          newId("Add a group", (id) => Object.hasOwn(c.locked.groups, id), (id) => { c.locked.groups[id] = [""]; }),
          h("div.ls-sect.sq-ed-sect", { text: "Reward-only" }),
          h("div.sq-rows", null, ...ro.map((_, k) => h("div.sq-row", null, h("input.ls-input", { value: ro[k], list: "sq-items", placeholder: "minecraft:elytra, or an enchantment: mending", maxLength: 121, spellcheck: false, "aria-label": "Item id or enchantment", oninput: (e) => { ro[k] = e.target.value.trim(); touch(); } }),
            x("Remove this entry", () => ro.splice(k, 1)))), h("div", null, add("Add an entry", () => ro.push("")))),
          h("div.ls-sect.sq-ed-sect", { text: "Exclusive enchantment levels" }),
          h("p.ls-sub.sq-ex-note", { text: "This level and higher only come as rewards: the normal top level becomes one lower (enchanting table, villagers, loot, anvils), and reward books with these levels go on with /apply." }),
          h("div.sq-rows", null, ...exEls, h("div", null, add("Add an enchantment", () => { exRows.push({ id: "", level: 5 }); writeEx(); })))),
        gearGroup,
        lx.group("Buffs", "The shared boosts a tier can give everyone when it is done. 0 minutes is a one-off (a pulse, a loot cache).",
          h("div.sq-rows", null, ...Object.entries(c.buffs).map(([id, b]) => h("div.sq-row.sq-buff", null, h("code", { text: id }), text(b, "name", { maxLength: 40, "aria-label": "Name", placeholder: "Name" }),
            h("label.sq-inline", null, num(b, "minutes", { min: 0, max: 10080, "aria-label": "Minutes" }), h("span.ls-sub", { text: "min" })),
            h("label.sq-inline", null, num(b, "radius", { min: 1, max: 30000, placeholder: "anywhere", "aria-label": "Radius" }, true), h("span.ls-sub", { text: "blocks from the altar" })),
            x("Remove this buff", () => { delete c.buffs[id]; })))),
          newId("Add a buff", (id) => Object.hasOwn(c.buffs, id), (id) => { c.buffs[id] = { name: groupName(id), minutes: 60 }; }),
          h("p.ls-sub", { text: "What a buff does is built into the server by its id; a new id here only works once the server knows it." })),
        lx.group("Events", "Random events on the server, announced with where and how long.",
          h("div.sq-checks", null, check("Events are on", () => c.events.enabled, (on) => { c.events.enabled = on; })),
          grid(fld("Fewest players online", num(c.events, "minOnline", { min: 1, max: 100 }), "No events with fewer on.")),
          ...Object.entries(c.events.types).map(([id, ev]) => h("div.sq-lock", null,
            h("div.sq-lock-head", null, h("b", { text: ev.name || groupName(id) }), h("code", { text: id }), h("span.ls-grow"), btn("ls-btn.small.grey", "Remove event", () => { delete c.events.types[id]; repaint(); })),
            grid(fld("Name", text(ev, "name", { maxLength: 40 })), fld("About every", num(ev, "everyHours", { min: 0.25, max: 8760, step: 0.25 }), "Hours."), fld("Lasts", num(ev, "minutes", { min: 1, max: 1440 }), "Minutes."),
              fld("Hold time", num(ev, "holdSeconds", { min: 1, max: 3600, placeholder: "none" }, true), "Seconds to hold the point (leave empty for none).")),
            h("div.ls-sect.sq-ed-sect", { text: "Loot" }),
            ev.loot ? stackList(ev.loot, "Add loot") : h("div", null, add("Add loot", () => { ev.loot = [{ id: "" }]; })))),
          newId("Add an event", (id) => Object.hasOwn(c.events.types, id), (id) => { c.events.types[id] = { name: groupName(id), everyHours: 48, minutes: 20 }; }),
          h("p.ls-sub", { text: "How an event plays is built into the server by its id; a new id here only works once the server knows it." })),
        liveState(),
        ed.info.history.length ? lx.group("Earlier versions", "Undo goes back one save at a time (the last 10 are kept).",
          h("div.sq-history", null, ...ed.info.history.map((x, k) => h("div.lx-side-line", null, h("b", { text: `Revision ${x.rev}` }), h("div.ls-sub", { text: `replaced ${when(x.at)}${x.by ? ` by ${x.by}` : ""}${k ? "" : " · Undo brings this one back"}` })))),
          h("div.lx-form-actions", null, btn("ls-btn.grey", "Undo last save", async () => {
            const last = ed.info.history[0];
            if (!(await S.manage.confirm("Undo the last save?", `The config goes back to revision ${last.rev}'s (as a new revision).${dirty() ? " Your unsaved changes here are dropped." : ""}`, { ok: "Undo last save" }))) return;
            lx.attempt(err, async () => finish(await core.api("sequel_admin_undo"), "Went back to the earlier version."));
          }))) : null,
        lx.dangerZone("Reset to the default config", ed.info.isDefault ? "The saved config is the default already." : "Replaces every setting here with the ones The Sequel shipped with. The current config is kept for Undo.",
          btn("ls-btn.red.small", "Reset to default", async () => {
            if (!(await S.manage.confirm("Reset to the default config?", "Every tier, reward, buff and event goes back to the defaults. You can undo it afterwards.", { ok: "Reset", danger: true }))) return;
            lx.attempt(err, async () => finish(await core.api("sequel_admin_reset"), "Back to the default config."));
          }, null, { disabled: ed.info.isDefault })),
        ed.info.chronicle ? lx.dangerZone("Clear the chronicle", `Empties the site's copy of the chronicle (${ed.info.chronicle} entr${ed.info.chronicle === 1 ? "y" : "ies"}). The server only sends new entries, so old ones don't come back.`,
          btn("ls-btn.red.small", "Clear chronicle", async () => {
            if (!(await S.manage.confirm("Clear the chronicle?", "The Sequel page's Chronicle starts empty again. This can't be undone.", { ok: "Clear", danger: true }))) return;
            lx.attempt(err, async () => finish(await core.api("sequel_admin_clear_chronicle"), "Chronicle cleared."));
          })) : null,
        h("div.sq-save", null, h("div.ls-grow", null, status, problems, err), h("div.sq-save-btns", null, discard, save)),
      ];
      body.replaceChildren(...parts.filter(Boolean));
      review();
    }

    lx.setLeaveGuard(() => {
      if (!dirty()) { ed = null; return true; }
      if (!confirm("You have unsaved changes to the Horizon config. Leave without saving?")) return false;
      ed = null;
      return true;
    });
    if (ed) paint(); else load();
  }
  addEventListener("beforeunload", (e) => { if (dirty() && /^#\/admin\/horizon/.test(location.hash)) { e.preventDefault(); e.returnValue = ""; } });

  /** The page's data and the game's files, asked for alongside boot when the launcher opens on this page. */
  const prefetch = () => { data(); if (M?.state === "idle") M.load(); };
  return { card, page, chronicle, admin, tags, HREF, CHRON_HREF, prefetch, prefetchChronicle: () => chronData() };
};
