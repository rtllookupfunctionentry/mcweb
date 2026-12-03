// Achievements: each game's own saves on this device say what the player has
// unlocked; the pages report that to the site (ach_report), which keeps the
// list and works out how rare each one is. New ones pop up, except in games
// that show their own (Minecraft's advancement toasts, Terraria's pop-ups).
// Used by the launcher and the game pages; needs core.js and ui.js first.
(() => {
  const S = globalThis.LauncherSocial;
  if (!S?.core || !S.ui) return;
  const { core } = S;
  const { h } = S.ui.helpers;
  const OWN_POPUPS = new Set(["minecraft", "terraria"]);
  const SHOW_MS = 5500;

  // ---- how an achievement looks ----
  /** Rarity tier from the share of players who have it (Steam-like wording). */
  const tier = (pct) => (pct <= 5 ? "ultra" : pct <= 15 ? "rare" : pct <= 40 ? "uncommon" : "common");
  const TIER_LABEL = { ultra: "Ultra rare", rare: "Rare", uncommon: "Uncommon", common: "Common" };
  const pctText = (pct) => `${pct < 1 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%`;
  const TROPHY = '<svg viewBox="0 0 24 24" width="55%" height="55%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>';
  const LOCK = '<svg viewBox="0 0 24 24" width="38%" height="38%" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  // Keep the tab badges as a fallback when Mojang art cannot load. Horizon
  // shares Minecraft's advancement IDs and uses the same art.
  const MC_TAB = {
    // a pickaxe
    story: '<path d="M6.5 4.8C12 3 18.4 5.6 19.6 17.5"/><path d="M13.6 9.4 4 19"/>',
    // a flame
    nether: '<path d="M12 21c-3.9 0-6.5-2.6-6.5-6 0-3.6 3-5.4 3.6-9 2.2 1.3 3.4 3.2 3.4 5.2 1-.6 1.7-1.8 1.9-3 1.9 1.6 3.1 4 3.1 6.4 0 3.6-2.7 6.4-5.5 6.4z"/><path d="M12 21c-1.6 0-2.8-1.2-2.8-2.8 0-1.8 1.6-2.6 2.2-4.2 1.4 1 2.4 2.4 2.4 4 0 1.7-.8 3-1.8 3z"/>',
    // an eye
    end: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3.2"/><path d="M12 10.6v2.8"/>',
    // a compass
    adventure: '<circle cx="12" cy="12" r="8.5"/><path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8z"/>',
    // a sprout
    husbandry: '<path d="M12 21v-9"/><path d="M12 12c0-4 2.6-6.5 7-6.5 0 4.2-2.8 6.5-7 6.5z"/><path d="M12 14.5c0-3-2-5-5.5-5 0 3.2 2.2 5 5.5 5z"/>',
  };
  const mcTab = (id) => { const t = /^minecraft:([a-z]+)\//.exec(id || "")?.[1]; return MC_TAB[t] ? t : "story"; };
  const mcGlyph = (tab) => `<svg viewBox="0 0 24 24" width="54%" height="54%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MC_TAB[tab]}</svg>`;
  // Icons that have loaded once paint at once when a page repaints (no lazy wait, no blank frame).
  const shownIcons = new Set();
  /** The achievement's picture: Steam's icon where the game has one, else a badge in the game's frame style. */
  function icon(a, size, locked) {
    const box = h("div.ach-ic" + (locked ? ".locked" : "") + (a.pct != null ? ".t-" + tier(a.rp ?? a.pct) : ""), { style: { width: size + "px", height: size + "px" } });
    const mc = /^mc:(task|goal|challenge)$/.exec(a.icon || "");
    const badge = () => {
      const tab = mc ? mcTab(a.id) : null;
      const b = h("div.ach-badge.f-" + (mc?.[1] || "task") + (mc ? ".mc.tab-" + tab : ""));
      b.innerHTML = mc ? mcGlyph(tab) : TROPHY;
      return b;
    };
    const advancement = /^minecraft:(story|nether|end|adventure|husbandry)\/([a-z0-9_]+)$/.exec(a.id || "");
    const art = (tab, id) => `/social/minecraft-achievements/${tab}-${id}.webp?v=4`;
    if (advancement && !(locked && a.hidden)) {
      const [, tab, id] = advancement;
      box.classList.add("mc-advancement");
      const img = h("img", { src: art(tab, id), alt: "", loading: "lazy", decoding: "async", draggable: false });
      img.addEventListener("error", () => {
        const fallback = art(tab, "root");
        if (img.getAttribute("src") !== fallback) img.src = fallback;
        else {
          box.classList.remove("mc-advancement");
          img.replaceWith(badge());
        }
      });
      box.append(img);
    // Steam's picture, or a game's own app icon for achievements the site made.
    } else if (!(advancement && locked && a.hidden) && /^(https:\/\/|\/launcher\/logos\/[a-z0-9]+-icon\.webp$)/.test(a.icon || "")) {
      // A Steam icon that won't load (offline, moved) falls back to the badge.
      const seen = shownIcons.has(a.icon);
      const img = h("img", { src: a.icon, alt: "", loading: seen ? "eager" : "lazy", decoding: seen ? "sync" : "async", draggable: false, referrerPolicy: "no-referrer" });
      if (!seen) img.addEventListener("load", () => shownIcons.add(a.icon), { once: true });
      img.addEventListener("error", () => img.replaceWith(badge()), { once: true });
      box.append(img);
    } else box.append(badge());
    if (locked) { const l = h("div.ach-lock"); l.innerHTML = LOCK; box.append(l); }
    return box;
  }

  // ---- pop-ups (bottom right, one at a time) ----
  const queue = [];
  let showing = false;
  function popup(card) {
    queue.push(card);
    if (!showing) next();
  }
  function next() {
    const card = queue.shift();
    if (!card) { showing = false; return; }
    showing = true;
    const box = document.querySelector(".ach-pops") || document.body.appendChild(h("div.ach-pops.ls-theme", { "aria-live": "polite" }));
    box.append(card);
    requestAnimationFrame(() => card.classList.add("in"));
    setTimeout(() => {
      card.classList.remove("in");
      card.classList.add("out");
      setTimeout(() => { card.remove(); next(); }, 380);
    }, SHOW_MS);
  }
  function unlockedCard(game, a) {
    // (the console layouts word it as their console does: Row a trophy with its grade's cup, Tiles the points)
    const cls = document.documentElement.classList;
    const row = cls.contains("lx-cx") && !cls.contains("lx-cx-tiles"), tiles = cls.contains("lx-cx-tiles");
    const pts = { ultra: 80, rare: 40, uncommon: 20, common: 10 }[tier(a.rp ?? a.pct)] || 10;
    return h("div.ach-pop.t-" + tier(a.rp ?? a.pct), { role: "status" }, icon(a, 56),
      h("div.ach-pop-text", null,
        h("div.ach-pop-kicker", null, row ? cup(grade(a.rp ?? a.pct), 14) : null, row ? "Achievement unlocked" : tiles ? `Achievement unlocked · ${pts} points` : "Achievement unlocked"),
        h("div.ach-pop-name", { text: a.name }),
        h("div.ach-pop-sub", { text: `${TIER_LABEL[tier(a.rp ?? a.pct)]} · ${pctText(a.pct)} of players · ${core.gameName(game)}` })));
  }
  function summaryCard(game, out) {
    const row = h("div.ach-pop-row");
    for (const a of out.fresh.slice(0, 5)) row.append(icon(a, 26));
    return h("div.ach-pop", { role: "status" }, icon({ icon: null }, 56),
      h("div.ach-pop-text", null,
        h("div.ach-pop-kicker", { text: core.gameName(game) }),
        h("div.ach-pop-name", { text: `${out.fresh.length} achievements found in your saves` }),
        h("div.ach-pop-sub", { text: `${out.mine} of ${out.total} unlocked` }), row));
  }
  /** Shows what a report unlocked: a pop-up each, or one summary for a first sync. */
  function show(game, out, { force = false } = {}) {
    if (!out?.fresh?.length || core.myStatus?.() === "dnd") return;
    if (!force && OWN_POPUPS.has(game) && !out.first) return;
    if (out.first || out.fresh.length > 3) popup(summaryCard(game, out));
    else for (const a of out.fresh) popup(unlockedCard(game, a));
  }

  // ---- reporting ----
  // What this browser already told the site, per account and game, so a save
  // read every minute only sends what's new.
  const sentKey = (game) => `ach-sent:${core.boot?.me?.id}:${game}`;
  const sentOf = (game) => { try { return new Set(JSON.parse(localStorage.getItem(sentKey(game))) || []); } catch { return new Set(); } };
  const busy = new Map();
  /** Reports unlocked ids; quiet: no pop-ups (the launcher's catch-up). */
  async function report(game, ids, { quiet = false } = {}) {
    if (!core.boot?.me || !ids?.length) return null;
    while (busy.get(game)) await busy.get(game);
    const sent = sentOf(game);
    const todo = [...new Set(ids)].filter((id) => !sent.has(id));
    if (!todo.length) return null;
    const run = (async () => {
      let out = null;
      for (let i = 0; i < todo.length; i += 75) {
        const batch = todo.slice(i, i + 75);
        let result;
        try { result = await core.api("ach_report", { game, ids: batch }); } catch { break; }
        for (const id of result.accepted || batch) sent.add(id);
        if (!out) out = result;
        else out = { ...out, ...result, mine: result.mine ?? out.mine, total: result.total ?? out.total,
          first: out.first || result.first, fresh: [...out.fresh, ...result.fresh] };
      }
      try { localStorage.setItem(sentKey(game), JSON.stringify([...sent])); } catch {}
      if (out && !quiet) show(game, out);
      if (out?.fresh.length) core.emit?.("achievements", { game, out });
      return out;
    })().finally(() => busy.delete(game));
    busy.set(game, run);
    return run;
  }

  // Unity games call this from their frame.
  const pending = new Map();
  globalThis.mcwebAchievement = (game, id) => {
    if (typeof game !== "string" || typeof id !== "string") return;
    if (!pending.has(game)) {
      pending.set(game, new Set());
      setTimeout(() => { const ids = [...pending.get(game)]; pending.delete(game); report(game, ids); }, 1500);
    }
    pending.get(game).add(id);
  };

  // ---- reading the games' saves in this browser ----
  const idb = (name) => new Promise((ok, bad) => {
    const r = indexedDB.open(name); // no version: never upgrades (or creates) the game's database
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
    r.onupgradeneeded = () => { r.transaction.abort(); };
  });
  const req = (r) => new Promise((ok, bad) => { r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });
  async function hasDb(name) {
    try { return !indexedDB.databases || (await indexedDB.databases()).some((d) => d.name === name); } catch { return true; }
  }
  const inflate = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());

  // Minecraft's offline UUID ("OfflinePlayer:<name>", MD5 version 3), as dev/offline-profile.js makes it.
  function md5(bytes) {
    const s = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const k = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
    const padded = new Uint8Array(((bytes.length + 8) >> 6) * 64 + 64);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, (bytes.length * 8) >>> 0, true);
    view.setUint32(padded.length - 4, Math.floor(bytes.length / 0x20000000), true);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (let off = 0; off < padded.length; off += 64) {
      let a = a0, b = b0, c = c0, d = d0;
      for (let i = 0; i < 64; i++) {
        let f, g;
        if (i < 16) { f = (b & c) | (~b & d); g = i; } else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; } else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; } else { f = c ^ (b | ~d); g = (7 * i) % 16; }
        const sum = (a + f + k[i] + view.getUint32(off + g * 4, true)) >>> 0;
        const shift = s[(i >> 4) * 4 + (i % 4)];
        a = d; d = c; c = b;
        b = (b + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0;
      }
      a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
    }
    const out = new Uint8Array(16);
    const ov = new DataView(out.buffer);
    [a0, b0, c0, d0].forEach((w, i) => ov.setUint32(i * 4, w, true));
    return out;
  }
  function offlineUuid(name) {
    const x = md5(new TextEncoder().encode(`OfflinePlayer:${name}`));
    x[6] = (x[6] & 0x0f) | 0x30;
    x[8] = (x[8] & 0x3f) | 0x80;
    const hex = Array.from(x, (v) => v.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  /**
   * Minecraft: finished advancements of this account's player in every world
   * saved in this browser ("mcweb-worlds", one row per file; the game stores
   * them every few minutes and on Save and Quit). Recipe unlocks don't count.
   */
  async function readMinecraft() {
    const name = core.boot?.me?.name;
    if (!name || !(await hasDb("mcweb-worlds"))) return [];
    const db = await idb("mcweb-worlds");
    try {
      if (!db.objectStoreNames.contains("files")) return [];
      const file = `advancements/${offlineUuid(name)}.json`;
      const keys = await req(db.transaction("files", "readonly").objectStore("files").getAllKeys());
      const mine = keys.filter((k) => Array.isArray(k) && (k[1] === file || k[1] === "players/" + file));
      const store = db.transaction("files", "readonly").objectStore("files");
      const rows = await Promise.all(mine.map((k) => req(store.get(k))));
      const done = new Set();
      for (const row of rows) {
        let bytes = row?.data instanceof Uint8Array ? row.data : new Uint8Array(row?.data || []);
        if (row?.enc === "deflate-raw") bytes = await inflate(bytes);
        let json;
        try { json = JSON.parse(new TextDecoder().decode(bytes)); } catch { continue; }
        for (const [id, p] of Object.entries(json)) if (p?.done && !id.startsWith("minecraft:recipes/")) done.add(id);
      }
      return [...done];
    } finally { db.close(); }
  }

  // Terraria keeps achievements.dat in its save folder (OPFS saves/<account>/):
  // AES-CBC with key and IV "RELOGIC-TERRARIA", then BSON.
  function bson(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const td = new TextDecoder();
    const cstr = (at) => { let e = at; while (buf[e] !== 0) e++; return [td.decode(buf.subarray(at, e)), e + 1]; };
    const doc = (at, isArray) => {
      const end = at + dv.getInt32(at, true) - 1;
      at += 4;
      const out = isArray ? [] : {};
      while (at < end) {
        const type = buf[at++];
        let name, v;
        [name, at] = cstr(at);
        if (type === 0x01) { v = dv.getFloat64(at, true); at += 8; }
        else if (type === 0x02) { const n = dv.getInt32(at, true); v = td.decode(buf.subarray(at + 4, at + 3 + n)); at += 4 + n; }
        else if (type === 0x03 || type === 0x04) { const n = dv.getInt32(at, true); v = doc(at, type === 0x04); at += n; }
        else if (type === 0x08) v = buf[at++] !== 0;
        else if (type === 0x09 || type === 0x12) { v = Number(dv.getBigInt64(at, true)); at += 8; }
        else if (type === 0x0a) v = null;
        else if (type === 0x10) { v = dv.getInt32(at, true); at += 4; }
        else throw new Error(`BSON type ${type}`);
        if (isArray) out.push(v); else out[name] = v;
      }
      return out;
    };
    return doc(0, false);
  }
  async function readTerraria() {
    const id = core.boot?.me?.id;
    if (id == null || !navigator.storage?.getDirectory) return [];
    let bytes;
    try {
      let dir = await navigator.storage.getDirectory();
      for (const part of ["saves", String(id).replace(/[^\w-]/g, "")]) dir = await dir.getDirectoryHandle(part);
      bytes = new Uint8Array(await (await (await dir.getFileHandle("achievements.dat")).getFile()).arrayBuffer());
    } catch { return []; }
    const key = new TextEncoder().encode("RELOGIC-TERRARIA");
    const k = await crypto.subtle.importKey("raw", key, "AES-CBC", false, ["decrypt"]);
    const data = bson(new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv: key }, k, bytes)));
    return Object.entries(data).filter(([, a]) => {
      const c = Object.values(a?.Conditions || {});
      return c.length > 0 && c.every((x) => x?.Completed === true);
    }).map(([name]) => name);
  }

  // Stardew Valley's browser build keeps the achievements it would give Steam (Steam's
  // ids) in its data folder (OPFS stardew/data/<account>/StardewValley), one a line.
  async function readStardew() {
    const id = core.boot?.me?.id;
    if (id == null || !navigator.storage?.getDirectory) return [];
    try {
      let dir = await navigator.storage.getDirectory();
      for (const part of ["stardew", "data", String(id).replace(/[^\w-]/g, ""), "StardewValley"]) dir = await dir.getDirectoryHandle(part);
      const text = await (await (await dir.getFileHandle("achievements.txt")).getFile()).text();
      return [...new Set(text.split("\n").map((s) => s.trim()).filter(Boolean))];
    } catch { return []; }
  }

  // Minecraft: Horizon keeps each world as plain files (OPFS horizon/game/saves/<world>/):
  // the same advancement files as the Java build, counted as the same Minecraft achievements.
  // A file is read and parsed again only once it changed: the page reads every world's every
  // 2 minutes while the game runs on the same thread (a big world's file is hundreds of KB).
  const horizonRead = new Map(); // world/path -> { at, size, ids }
  async function readHorizon() {
    const name = core.boot?.me?.name;
    if (!name || !navigator.storage?.getDirectory) return [];
    const file = `${offlineUuid(name)}.json`;
    const done = new Set();
    let saves;
    try {
      saves = await navigator.storage.getDirectory();
      for (const part of ["horizon", "game", "saves"]) saves = await saves.getDirectoryHandle(part);
    } catch { return []; }
    for await (const world of saves.values()) {
      if (world.kind !== "directory") continue;
      for (const path of [["advancements"], ["players", "advancements"]]) {
        try {
          let dir = world;
          for (const part of path) dir = await dir.getDirectoryHandle(part);
          const blob = await (await dir.getFileHandle(file)).getFile();
          const key = `${name}\n${world.name}/${path.join("/")}`;
          let known = horizonRead.get(key);
          if (!known || known.at !== blob.lastModified || known.size !== blob.size) {
            const json = JSON.parse(await blob.text());
            const ids = [];
            for (const [id, p] of Object.entries(json)) if (p?.done && !id.startsWith("minecraft:recipes/")) ids.push(id);
            horizonRead.set(key, (known = { at: blob.lastModified, size: blob.size, ids }));
          }
          for (const id of known.ids) done.add(id);
        } catch {}
      }
    }
    return [...done];
  }

  // FNAF Collection: each game keeps its Clickteam INI save in Emscripten IDBFS
  // ("/mcweb-fnaf-<account>-<game>", store FILE_DATA). Read it directly without
  // touching or rebuilding the games.
  const FNAF_SAVE = { fnaf1: "freddy", fnaf2: "freddy2", fnaf3: "freddy3", fnaf4: "fn4", fnaf4he: "fn4", fnafucn: "cn" };
  function parseIni(text) {
    const out = {};
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("[") || line.startsWith(";")) continue;
      const eq = line.indexOf("=");
      if (eq > 0) out[line.slice(0, eq).trim().toLowerCase()] = Number(line.slice(eq + 1).trim());
    }
    return out;
  }
  async function readFnaf(game) {
    const uid = core.boot?.me?.id;
    const file = FNAF_SAVE[game];
    if (uid == null || !file) return [];
    const dbName = `/mcweb-fnaf-${uid}-${game}`;
    if (!(await hasDb(dbName))) return [];
    const db = await idb(dbName);
    try {
      if (!db.objectStoreNames.contains("FILE_DATA")) return [];
      const row = await req(db.transaction("FILE_DATA", "readonly").objectStore("FILE_DATA").get(`${dbName}/${file}`));
      if (!row?.contents) return [];
      const v = parseIni(new TextDecoder().decode(row.contents));
      const done = [];
      if (game === "fnafucn") {
        const hs = v.hs || 0;
        if (hs >= 2500) done.push("all5");
        if (hs >= 5000) done.push("all10");
        if (hs >= 7500) done.push("all15");
        if (hs >= 10000) done.push("all20");
      } else if (game === "fnaf4" || game === "fnaf4he") {
        const n = v.night || 0;
        const beat5 = (v.beat5 || 0) >= 1 || (v.beat6 || 0) >= 1 || (v.beat7 || 0) >= 1 || (v.beat8 || 0) >= 1;
        for (let i = 1; i <= 4; i++) if (n >= i + 1 || beat5) done.push(`night${i}`);
        if (beat5) done.push("night5");
      } else {
        const lvl = v.level || 0;
        const beat5 = (v.beatgame || 0) >= 1 || (v.beat6 || 0) >= 1 || (v.beat7 || 0) >= 1 || (v.goodend || 0) >= 1;
        for (let i = 1; i <= 4; i++) if (lvl >= i + 1 || beat5) done.push(`night${i}`);
        if (beat5) done.push("night5");
      }
      return done;
    } finally { db.close(); }
  }

  async function savedBytes(name, key, suffix) {
    if (!(await hasDb(name))) return null;
    const db = await idb(name);
    try {
      if (!db.objectStoreNames.contains("FILE_DATA")) return null;
      const store = db.transaction("FILE_DATA", "readonly").objectStore("FILE_DATA");
      if (suffix) key = (await req(store.getAllKeys())).find((item) => String(item).endsWith(suffix));
      return key ? (await req(store.get(key)))?.contents || null : null;
    } finally { db.close(); }
  }

  async function readBalatro() {
    const account = core.boot?.me?.id;
    if (account == null) return [];
    const bytes = await savedBytes(`mcweb-${account}:/home/web_user/love`, null, "/settings.jkr");
    if (!bytes) return [];
    const decoder = new TextDecoder();
    const plain = decoder.decode(bytes);
    const settings = plain.startsWith("return") ? plain : decoder.decode(await inflate(bytes));
    const earned = settings.match(/\["ACHIEVEMENTS_EARNED"\]\s*=\s*\{([^{}]*)\}/)?.[1] || "";
    return [...earned.matchAll(/\["([a-z_0-9]+)"\]\s*=\s*true\s*,/g)].map((match) => match[1]);
  }

  async function readUnityAchievements(game, prefix) {
    const account = core.boot?.me?.id;
    if (account == null) return [];
    const folder = new URL(`/games/${game}/play/a/${encodeURIComponent(account)}`, location.origin);
    const hash = Array.from(md5(new TextEncoder().encode(folder.href)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const bytes = await savedBytes("/idbfs", `/idbfs/${hash}/PlayerPrefs`);
    if (!bytes) return [];
    const decoder = new TextDecoder();
    if (bytes.length < 16 || decoder.decode(bytes.subarray(0, 8)) !== "UnityPrf") return [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const ids = [];
    for (let at = 16; at < bytes.length;) {
      const length = bytes[at++];
      const key = decoder.decode(bytes.subarray(at, at + length));
      at += length;
      const type = bytes[at++];
      if (type === 0xfe || type === 0xfd) {
        if (type === 0xfe && key.startsWith(prefix) && view.getInt32(at, true) === 1) ids.push(key.slice(prefix.length));
        at += 4;
      } else if (type < 0x80) at += type;
      else if (type === 0x80) at += 4 + view.getUint32(at, true);
      else break;
    }
    return ids;
  }

  async function readBrotato() {
    const account = core.boot?.me?.id;
    if (account == null) return [];
    const name = `mcweb-${account}:/userfs`;
    if (!(await hasDb(name))) return [];
    const db = await idb(name);
    try {
      if (!db.objectStoreNames.contains("FILE_DATA")) return [];
      const store = db.transaction("FILE_DATA", "readonly").objectStore("FILE_DATA");
      const records = await req(store.getAllKeys());
      const saves = await Promise.all(records.filter((key) => /\/save_v3_[^/]+\.json$/.test(key)).map((key) => req(store.get(key))));
      const ids = new Set();
      for (const save of saves) {
        try {
          const data = JSON.parse(new TextDecoder().decode(save.contents));
          if (data.is_unlock_all_save || !Array.isArray(data.challenges_completed)) continue;
          for (const id of data.challenges_completed) if (typeof id === "string" && /^chal_\w+$/.test(id)) ids.add(id.toLowerCase());
        } catch {}
      }
      return [...ids];
    } finally { db.close(); }
  }

  const READERS = {
    minecraft: readMinecraft, terraria: readTerraria, stardew: readStardew, horizon: readHorizon,
    balatro: readBalatro, peak: () => readUnityAchievements("peak", "mcweb.ach."),
    stickfight: () => readUnityAchievements("stickfight", "mcweb_ach_"), brotato: readBrotato,
    fnaf1: () => readFnaf("fnaf1"), fnaf2: () => readFnaf("fnaf2"), fnaf3: () => readFnaf("fnaf3"),
    fnaf4: () => readFnaf("fnaf4"), fnaf4he: () => readFnaf("fnaf4he"), fnafucn: () => readFnaf("fnafucn"),
  };
  /** The game an id's achievements are filed under: Horizon's are Minecraft's. */
  const filedUnder = (game) => (game === "horizon" ? "minecraft" : game);
  /** Reads one game's saves and reports what's new. */
  async function sync(game, opts) {
    if (!READERS[game]) return null;
    try { return await report(filedUnder(game), await READERS[game](), opts); } catch (e) { console.warn(`achievements: ${game}:`, e); return null; }
  }
  /** The launcher: catches up on every game's saves in this browser, quietly. */
  async function syncDevice() {
    const games = (core.boot?.games || []).filter((g) => g.path && READERS[g.id]).map((g) => g.id);
    return (await Promise.all(games.map((g) => sync(g, { quiet: true })))).filter(Boolean);
  }
  /** A game page: reads its saves now, every minute and when the tab is hidden. */
  function watch(game, every = 60_000) {
    const run = () => sync(game);
    setTimeout(run, 5000);
    setInterval(run, every);
    addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") run(); });
  }

  // ---- the site's own trophy grades, level and points (the console layouts show them) ----
  // Grades by rarity (the blended "rp", server/stats.js): Gold for rare and ultra rare, Silver for
  // uncommon, Bronze for common. No Platinum (the user, 2026-11-30: the site has none). Level: the
  // PS5's points and curve (Bronze 15, Silver 30, Gold 90; 60 points a level to 99, 90 to 199, then
  // 450, 900, ...). Points (Tiles, like a gamerscore): 10 / 20 / 40 / 80 by rarity.
  const GRADES = ["gold", "silver", "bronze"];
  const GRADE_LABEL = { gold: "Gold", silver: "Silver", bronze: "Bronze" };
  const grade = (pct) => { const t = tier(pct); return t === "ultra" || t === "rare" ? "gold" : t === "uncommon" ? "silver" : "bronze"; };
  const STEP = (lv) => (lv < 100 ? 60 : lv < 200 ? 90 : (Math.floor(lv / 100) - 1) * 450);
  /** From a profile's tier counts (server/stats.js profileFrom): grade counts, level, progress and points. */
  function summary(p) {
    const t = p?.tiers || { ultra: 0, rare: 0, uncommon: 0, common: 0 };
    const counts = { gold: t.ultra + t.rare, silver: t.uncommon, bronze: t.common };
    let left = counts.bronze * 15 + counts.silver * 30 + counts.gold * 90;
    const points = left;
    let level = 1;
    while (level < 999 && left >= STEP(level)) { left -= STEP(level); level++; }
    const total = counts.gold + counts.silver + counts.bronze;
    return { counts, total, points, level, into: left, need: STEP(level), pct: Math.min(100, Math.floor((left / STEP(level)) * 100)),
      score: t.common * 10 + t.uncommon * 20 + t.rare * 40 + t.ultra * 80 };
  }
  /** A trophy cup in a grade's colours. */
  const cup = (g, size = 22) => {
    const box = h("span.ach-cup.g-" + g, { title: GRADE_LABEL[g], style: { width: size + "px", height: size + "px" } });
    box.innerHTML = '<svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true"><path d="M6.5 3h11v5.5a5.5 5.5 0 0 1-11 0V3Z" fill="currentColor"/><path d="M6.5 5H4v1.5A3.6 3.6 0 0 0 7.4 10.1M17.5 5H20v1.5a3.6 3.6 0 0 1-3.4 3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M10.7 13.6h2.6v3.6h-2.6zM8.8 17h6.4v1.7H8.8zM7.6 18.7h8.8l.7 2.3H6.9z" fill="currentColor"/></svg>';
    return box;
  };

  S.ach = { icon, tier, TIER_LABEL, pctText, popup, show, report, sync, syncDevice, watch, offlineUuid, GRADES, GRADE_LABEL, grade, summary, cup };
})();
