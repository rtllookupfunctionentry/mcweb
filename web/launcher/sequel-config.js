// The Sequel's config rules, shared by the site's server and the Admin > Horizon
// editor (so the editor's checks are the server's own): server/sequel.js imports
// this file for its side effect and reads globalThis.SequelConfig; the launcher
// page loads it as a plain script. No DOM and no imports in here.
//
// The config is the Horizon Server's "The Sequel" (a community world border that
// grows as players give tribute): docs/SEQUEL.md has the schema in words.
(() => {
  const ITEM_RE = /^[a-z0-9_.-]{1,40}:[a-z0-9_./-]{1,80}$/;
  const ID_RE = /^[a-z0-9_]{1,24}$/;
  const ENCHANT_RE = /^(?:[a-z0-9_.-]{1,40}:)?[a-z0-9_]{1,40}$/;
  const PLAYER_RE = /^[A-Za-z0-9_]{3,16}$/;
  const WHO = ["any", "share", "top", "rising", "crew", "mentor"];
  const LIMITS = {
    tiers: 24, quota: 16, rewards: 16, items: 12, enchants: 12, groups: 16, groupItems: 64, rewardOnly: 64,
    buffs: 32, eventTypes: 16, loot: 24, equivalents: 64, gearEffects: 4, exclusive: 32,
  };
  // Reward gear: what kind of gear an item is (the key of rewardGear.effects), and
  // whether that kind works while worn or while held in the main hand.
  const EFFECT_RE = /^[a-z0-9_.-]{1,40}:[a-z0-9_./-]{1,80}$/;
  const GEAR_KINDS = ["head", "chest", "legs", "feet", "elytra", "sword", "axe", "pickaxe", "shovel", "hoe", "bow", "crossbow", "trident", "mace"];
  const GEAR_LABELS = { head: "Helmet", chest: "Chestplate", legs: "Leggings", feet: "Boots", elytra: "Elytra", sword: "Sword", axe: "Axe", pickaxe: "Pickaxe",
    shovel: "Shovel", hoe: "Hoe", bow: "Bow", crossbow: "Crossbow", trident: "Trident", mace: "Mace" };
  const WORN = new Set(["head", "chest", "legs", "feet", "elytra"]);
  /** The kind of gear an item id is ("head", "pickaxe", ...), or null when it isn't gear. */
  function gearKind(id) {
    const s = String(id || "").toLowerCase().trim();
    const p = s.slice(s.indexOf(":") + 1);
    if (p === "turtle_helmet" || p.endsWith("_helmet")) return "head";
    if (p.endsWith("_chestplate")) return "chest";
    if (p.endsWith("_leggings")) return "legs";
    if (p.endsWith("_boots")) return "feet";
    if (p === "elytra") return "elytra";
    if (p.endsWith("_sword")) return "sword";
    if (p.endsWith("_pickaxe")) return "pickaxe";
    if (p.endsWith("_axe")) return "axe";
    if (p.endsWith("_shovel")) return "shovel";
    if (p.endsWith("_hoe")) return "hoe";
    return ["bow", "crossbow", "trident", "mace"].includes(p) ? p : null;
  }
  /** Armor and elytra work while worn; tools and weapons while held in the main hand. */
  const gearWorn = (kind) => WORN.has(kind);
  /**
   * The enchantments of `enchants` ({ sharpness: 5 }) at a reward-only level per
   * `exclusiveLevels` ({ "minecraft:sharpness": 5 }), as [name, level, from] (ids with or without "minecraft:").
   */
  function exclusiveIn(enchants, exclusiveLevels) {
    const plain = (k) => String(k).slice(String(k).indexOf(":") + 1);
    const from = new Map(Object.entries(exclusiveLevels || {}).map(([k, v]) => [plain(k), v]));
    return Object.entries(enchants || {}).filter(([k, v]) => from.has(plain(k)) && Number(v) >= from.get(plain(k))).map(([k, v]) => [plain(k), Number(v), from.get(plain(k))]);
  }

  const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const ordinal = (n) => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : Math.min(n % 10, 4) % 4]}`;

  /**
   * Checks a whole config. Returns { ok, errors: [{ where, message }], config }:
   * `config` is a tidy copy (known settings only, in a fixed order) when ok.
   * `rev` is not checked here: the server numbers each save itself.
   */
  function validateConfig(input) {
    const errors = [];
    const bad = (where, message) => { if (errors.length < 60) errors.push({ where, message }); };
    // The settings of one group. `keys` are the ones checked here; any other is the
    // game server's own (it reads a few optional ones with defaults: border.countdown,
    // events.ground, seedScan, ...) and is carried over untouched by `rest`.
    const known = (v, where) => {
      if (!isObj(v)) { bad(where, "is missing"); return {}; }
      return v;
    };
    const rest = (src, out, keys) => {
      if (isObj(src)) for (const k of Object.keys(src)) if (!keys.includes(k) && src[k] !== undefined) out[k] = JSON.parse(JSON.stringify(src[k]));
      return out;
    };
    const optional = (src, out, key, where, what, min, max, whole = true) => { if (src[key] !== undefined) out[key] = num(src[key], where, what, min, max, whole); };
    const str = (v, where, what, min, max, re, shape) => {
      if (typeof v !== "string") { bad(where, `${what} must be text`); return ""; }
      const s = v.trim();
      if (s.length < min) bad(where, min === 1 ? `${what} can't be empty` : `${what} needs at least ${min} characters`);
      else if (s.length > max) bad(where, `${what} can be at most ${max} characters`);
      else if (re && !re.test(s)) bad(where, `${what} ${shape}`);
      return s;
    };
    const num = (v, where, what, min, max, whole) => {
      if (typeof v !== "number" || !Number.isFinite(v)) { bad(where, `${what} must be a number`); return min; }
      if (whole && !Number.isInteger(v)) bad(where, `${what} must be a whole number`);
      else if (v < min || v > max) bad(where, `${what} must be between ${min.toLocaleString("en-US")} and ${max.toLocaleString("en-US")}`);
      return v;
    };
    const bool = (v, where, what) => {
      if (typeof v !== "boolean") bad(where, `${what} must be on or off`);
      return v === true;
    };
    const list = (v, where, what, min, max) => {
      if (!Array.isArray(v)) { bad(where, `${what} must be a list`); return []; }
      if (v.length < min) bad(where, min === 1 ? `needs at least one of ${what}` : `needs at least ${min} of ${what}`);
      if (v.length > max) bad(where, `can have at most ${max} of ${what}`);
      return v.slice(0, max);
    };
    const itemId = (v, where, what = "The item id") => str(v, where, what, 3, 121, ITEM_RE, "must look like minecraft:diamond (lowercase, with the part before the colon)");
    /** One item stack: { id, count?, enchants?, potion? }. */
    const stack = (v, where) => {
      const s = known(v, where);
      const out = { id: itemId(s.id, where) };
      if (s.potion !== undefined) out.potion = itemId(s.potion, where, "The potion");
      if (s.count !== undefined) out.count = num(s.count, where, "The count", 1, 6400, true);
      if (s.enchants !== undefined) {
        const e = isObj(s.enchants) ? s.enchants : (bad(where, "the enchantments must be a list of name and level"), {});
        const names = Object.keys(e);
        if (names.length > LIMITS.enchants) bad(where, `can have at most ${LIMITS.enchants} enchantments`);
        out.enchants = {};
        for (const name of names.slice(0, LIMITS.enchants)) {
          if (!ENCHANT_RE.test(name)) { bad(where, `the enchantment "${name.slice(0, 40)}" must be a lowercase name like sharpness or feather_falling`); continue; }
          out.enchants[name] = num(e[name], where, `The level of ${name}`, 1, 255, true);
        }
      }
      return rest(s, out, ["id", "count", "enchants", "potion"]);
    };

    const TOP = ["rev", "name", "lore", "owner", "border", "altar", "cap", "quotaMultiplier", "blockEquivalents", "locked", "rewardGear", "tiers", "buffs", "events", "smithsMax", "backups", "forge", "feedback"];
    const c = known(input, "The config");
    const out = { rev: Number.isSafeInteger(c.rev) && c.rev > 0 ? c.rev : 1 };
    out.name = str(c.name, "General", "The name", 1, 40);
    out.lore = str(c.lore ?? "", "General", "The lore line", 0, 200);
    out.owner = str(c.owner, "General", "The owner", 3, 16, PLAYER_RE, "must be a username (3-16 letters, numbers or _)");

    const b = known(c.border, "Border");
    out.border = rest(b, {
      start: num(b.start, "Border", "The starting width", 16, 59_999_968, true),
      nether: num(b.nether, "Border", "The Nether's width", 16, 59_999_968, true),
      expandSeconds: num(b.expandSeconds, "Border", "The expansion time", 0, 3600, true),
      warning: num(b.warning, "Border", "The warning distance", 0, 1000, true),
    }, ["start", "nether", "expandSeconds", "warning"]);
    const a = known(c.altar, "Altar");
    out.altar = rest(a, { range: num(a.range, "Altar", "The tribute range", 1, 64, true) }, ["range"]);
    const cap = known(c.cap, "Tribute cap");
    out.cap = rest(cap, {
      floor: num(cap.floor, "Tribute cap", "The lowest cap", 0.01, 1, false),
      factor: num(cap.factor, "Tribute cap", "The cap factor", 0.1, 20, false),
      activeDays: num(cap.activeDays, "Tribute cap", "The active days", 1, 60, true),
      minActive: num(cap.minActive, "Tribute cap", "The fewest players counted", 1, 100, true),
    }, ["floor", "factor", "activeDays", "minActive", "daily", "line"]);
    // (optional: a share of the tier one player may give a day, and of each item; left out = no limit)
    if (cap.daily !== undefined) out.cap.daily = num(cap.daily, "Tribute cap", "The daily limit", 0.01, 1, false);
    if (cap.line !== undefined) out.cap.line = num(cap.line, "Tribute cap", "The per-item limit", 0.01, 1, false);
    out.quotaMultiplier = num(c.quotaMultiplier, "Tribute", "The quota multiplier", 0.1, 5, false);
    // Optional settings the game server reads with defaults of its own.
    optional(c, out, "smithsMax", "Smiths", "The most Smiths ever", 0, 100);
    for (const [group, label, fields] of [["backups", "Backups", [["keep", "How many backups are kept", 0, 1000]]], ["forge", "Forge", [["range", "The forge range", 1, 64]]],
      ["feedback", "In-game feedback", [["everySeconds", "The wait between feedback", 0, 86_400], ["maxLength", "The longest feedback", 1, 2000]]]]) {
      if (c[group] === undefined) continue;
      const g = known(c[group], label);
      out[group] = {};
      for (const [key, what, min, max] of fields) optional(g, out[group], key, label, what, min, max);
      rest(g, out[group], fields.map((f) => f[0]));
    }

    out.blockEquivalents = {};
    const eq = isObj(c.blockEquivalents) ? c.blockEquivalents : (bad("Blocks that count as items", "is missing"), {});
    if (Object.keys(eq).length > LIMITS.equivalents) bad("Blocks that count as items", `can have at most ${LIMITS.equivalents} rows`);
    for (const [block, pair] of Object.entries(eq).slice(0, LIMITS.equivalents)) {
      const where = `Blocks that count as items, ${block.slice(0, 60)}`;
      if (!ITEM_RE.test(block)) { bad(where, "the block id must look like minecraft:iron_block"); continue; }
      if (!Array.isArray(pair) || pair.length !== 2) { bad(where, "needs the item it counts as and how many"); continue; }
      out.blockEquivalents[block] = [itemId(pair[0], where), num(pair[1], where, "How many it counts as", 1, 64, true)];
    }

    const locked = known(c.locked, "Locked items");
    const groups = isObj(locked.groups) ? locked.groups : (bad("Locked items", "the groups are missing"), {});
    out.locked = { groups: {}, rewardOnly: [] };
    if (Object.keys(groups).length > LIMITS.groups) bad("Locked items", `can have at most ${LIMITS.groups} groups`);
    for (const [id, items] of Object.entries(groups).slice(0, LIMITS.groups)) {
      const where = `Locked group "${id.slice(0, 30)}"`;
      if (!ID_RE.test(id)) { bad(where, "the group's id must be lowercase letters, numbers or _ (at most 24)"); continue; }
      const ids = list(items, where, "items", 1, LIMITS.groupItems).map((it, i) => itemId(it, `${where}, ${ordinal(i + 1)} item`));
      if (new Set(ids).size !== ids.length) bad(where, "lists an item twice");
      out.locked.groups[id] = ids;
    }
    // Reward-only: an item id, or a bare enchantment name (mending).
    out.locked.rewardOnly = list(locked.rewardOnly, "Reward-only list", "entries", 0, LIMITS.rewardOnly).map((v, i) => {
      const where = `Reward-only list, ${ordinal(i + 1)} entry`;
      const s = str(v, where, "The entry", 1, 121);
      if (s && !ITEM_RE.test(s) && !ID_RE.test(s)) bad(where, "must be an item id (minecraft:elytra) or an enchantment's name (mending)");
      return s;
    });
    if (new Set(out.locked.rewardOnly).size !== out.locked.rewardOnly.length) bad("Reward-only list", "lists something twice");
    // Exclusive levels (optional): { "minecraft:sharpness": 5 } = that level and up only come as rewards.
    if (locked.exclusiveLevels !== undefined) {
      const W = "Exclusive enchantment levels";
      const ex = isObj(locked.exclusiveLevels) ? locked.exclusiveLevels : (bad(W, "must be a list of enchantment and level"), {});
      if (Object.keys(ex).length > LIMITS.exclusive) bad(W, `can have at most ${LIMITS.exclusive} rows`);
      out.locked.exclusiveLevels = {};
      const names = new Set();
      for (const [id, level] of Object.entries(ex).slice(0, LIMITS.exclusive)) {
        const where = `${W}, ${id.slice(0, 40) || "a row with no enchantment"}`;
        if (!ENCHANT_RE.test(id)) { bad(where, "the enchantment must be a lowercase name like minecraft:sharpness"); continue; }
        const plain = id.slice(id.indexOf(":") + 1);
        if (names.has(plain)) bad(where, `${plain} is listed twice`);
        names.add(plain);
        out.locked.exclusiveLevels[id] = num(level, where, "The level", 1, 10, true);
      }
    }
    rest(locked, out.locked, ["groups", "rewardOnly", "exclusiveLevels"]);

    // Reward gear (optional): rewards that are armor or tools carry the player's name and give effects.
    if (c.rewardGear !== undefined) {
      const W = "Reward gear";
      const g = known(c.rewardGear, W);
      const gear = { enabled: bool(g.enabled, W, "\"Reward gear is on\""), name: str(g.name, W, "The name", 1, 60), lockName: bool(g.lockName, W, "\"Can't be renamed\""), effects: {} };
      const fx = g.effects === undefined ? {} : isObj(g.effects) ? g.effects : (bad(W, "the effects must be a list for each kind of gear"), {});
      for (const [kind, rows] of Object.entries(fx)) {
        if (!GEAR_KINDS.includes(kind)) { bad(W, `"${kind.slice(0, 24)}" isn't a kind of gear: it can be ${GEAR_KINDS.join(", ")}`); continue; }
        const where = `${W}, ${GEAR_LABELS[kind]}`;
        const ids = new Set();
        gear.effects[kind] = list(rows, where, "effects", 0, LIMITS.gearEffects).map((r, j) => {
          const at = `${where}, ${ordinal(j + 1)} effect`;
          const row = known(r, at);
          const one = { effect: str(row.effect, at, "The effect", 3, 121, EFFECT_RE, "must look like minecraft:night_vision (lowercase, with the part before the colon)"),
            level: num(row.level, at, "The level", 1, 5, true) };
          if (one.effect && ids.has(one.effect)) bad(where, `has ${one.effect} twice`);
          ids.add(one.effect);
          return rest(row, one, ["effect", "level"]);
        });
      }
      out.rewardGear = rest(g, gear, ["enabled", "name", "lockName", "effects"]);
    }

    out.buffs = {};
    const buffs = isObj(c.buffs) ? c.buffs : (bad("Buffs", "are missing"), {});
    if (Object.keys(buffs).length > LIMITS.buffs) bad("Buffs", `can have at most ${LIMITS.buffs}`);
    for (const [id, v] of Object.entries(buffs).slice(0, LIMITS.buffs)) {
      const where = `Buff "${id.slice(0, 30)}"`;
      if (!ID_RE.test(id)) { bad(where, "the buff's id must be lowercase letters, numbers or _ (at most 24)"); continue; }
      const x = known(v, where);
      out.buffs[id] = { name: str(x.name, where, "The name", 1, 40), minutes: num(x.minutes, where, "The minutes", 0, 10_080, true) };
      if (x.radius !== undefined) out.buffs[id].radius = num(x.radius, where, "The radius", 1, 30_000, true);
      // (the server's own extras: the cache buff's loot, the harvest buff's tick speed)
      if (x.loot !== undefined) out.buffs[id].loot = list(x.loot, where, "loot items", 0, LIMITS.loot).map((it, k) => stack(it, `${where}, ${ordinal(k + 1)} loot item`));
      optional(x, out.buffs[id], "tickSpeed", where, "The tick speed", 1, 4096);
      rest(x, out.buffs[id], ["name", "minutes", "radius", "loot", "tickSpeed"]);
    }

    out.tiers = [];
    const seen = new Set();
    let width = out.border.start;
    list(c.tiers, "Tiers", "tiers", 1, LIMITS.tiers).forEach((v, i) => {
      const label = isObj(v) && typeof v.name === "string" && v.name.trim() ? ` "${v.name.trim().slice(0, 40)}"` : "";
      const where = `Tier ${i + 1}${label}`;
      const t = known(v, where);
      const tier = { id: str(t.id, where, "The id", 1, 24, ID_RE, "must be lowercase letters, numbers or _"), name: str(t.name, where, "The name", 1, 40) };
      if (tier.id && seen.has(tier.id)) bad(where, `uses the id "${tier.id}" that another tier already has`);
      seen.add(tier.id);
      tier.border = num(t.border, where, "The border width", 16, 59_999_968, true);
      if (typeof t.border === "number" && t.border <= width) bad(where, i ? `the border (${t.border}) must be wider than the tier before it (${width})` : `the border (${t.border}) must be wider than the starting border (${width})`);
      if (typeof t.border === "number" && Number.isFinite(t.border)) width = Math.max(width, t.border);
      if (t.buff !== undefined && t.buff !== "") {
        tier.buff = str(t.buff, where, "The buff", 1, 24);
        if (!Object.hasOwn(out.buffs, tier.buff)) bad(where, `the buff "${tier.buff}" isn't in the Buffs list`);
      }
      if (t.unlockAll !== undefined) {
        const ids = list(t.unlockAll, where, "unlocked groups", 0, LIMITS.groups).map((g) => str(g, where, "An unlocked group", 1, 24));
        for (const g of ids) if (!Object.hasOwn(out.locked.groups, g)) bad(where, `unlocks the group "${g}", which isn't in Locked items`);
        if (ids.length) tier.unlockAll = [...new Set(ids)];
      }
      if (t.endReady !== undefined && bool(t.endReady, where, "\"The End is ready\"")) tier.endReady = true;
      if (t.smiths !== undefined && t.smiths !== null) {
        const s = known(t.smiths, `${where}, Smiths`);
        const smiths = { count: num(s.count, `${where}, Smiths`, "How many become Smiths", 1, 20, true), group: str(s.group, `${where}, Smiths`, "The group Smiths can forge", 1, 24) };
        if (smiths.group && !Object.hasOwn(out.locked.groups, smiths.group)) bad(`${where}, Smiths`, `the group "${smiths.group}" isn't in Locked items`);
        tier.smiths = rest(s, smiths, ["count", "group"]);
      }
      const items = new Set();
      tier.quota = list(t.quota, `${where}, tribute`, "tribute items", 1, LIMITS.quota).map((q, j) => {
        const at = `${where}, ${ordinal(j + 1)} tribute item`;
        const row = known(q, at);
        const one = { item: itemId(row.item, at), count: num(row.count, at, "The count", 1, 1_000_000, true) };
        if (items.has(one.item)) bad(at, `${one.item} is asked for twice in this tier`);
        items.add(one.item);
        return rest(row, one, ["item", "count"]);
      });
      tier.rewards = list(t.rewards, `${where}, rewards`, "rewards", 0, LIMITS.rewards).map((r, j) => {
        const at = `${where}, ${ordinal(j + 1)} reward`;
        const row = known(r, at);
        const one = { who: WHO.includes(row.who) ? row.who : (bad(at, "who gets it must be everyone (any), a share (share), a rank (top), the Rising Star (rising), the best crew (crew) or mentors (mentor)"), "any") };
        if (one.who === "share") {
          one.min = num(row.min, at, "The smallest share", 0.001, 1, false);
        } else if (one.who === "rising" || one.who === "crew") {
          if (row.min !== undefined) one.min = num(row.min, at, "The smallest share", 0.001, 1, false);
        } else if (row.min !== undefined) bad(at, "only a share, Rising Star or best crew reward has a smallest share");
        if (one.who === "top") {
          one.rank = num(row.rank, at, "The rank", 1, 50, true);
          if (row.andAbove !== undefined && bool(row.andAbove, at, "\"and above\"")) one.andAbove = true;
        } else if (row.rank !== undefined || row.andAbove !== undefined) bad(at, "only a rank reward has a rank");
        one.items = list(row.items, at, "items", 1, LIMITS.items).map((it, k) => stack(it, `${at}, ${ordinal(k + 1)} item`));
        return rest(row, one, ["who", "min", "rank", "andAbove", "items"]);
      });
      out.tiers.push(rest(t, tier, ["id", "name", "border", "buff", "unlockAll", "endReady", "smiths", "quota", "rewards"]));
    });

    const ev = known(c.events, "Events");
    out.events = { enabled: bool(ev.enabled, "Events", "\"Events are on\""), minOnline: num(ev.minOnline, "Events", "The fewest players online", 1, 100, true), types: {} };
    const types = isObj(ev.types) ? ev.types : (bad("Events", "the event types are missing"), {});
    if (Object.keys(types).length > LIMITS.eventTypes) bad("Events", `can have at most ${LIMITS.eventTypes} kinds`);
    for (const [id, v] of Object.entries(types).slice(0, LIMITS.eventTypes)) {
      const where = `Event "${id.slice(0, 30)}"`;
      if (!ID_RE.test(id)) { bad(where, "the event's id must be lowercase letters, numbers or _ (at most 24)"); continue; }
      const x = known(v, where);
      const one = { name: str(x.name, where, "The name", 1, 40), everyHours: num(x.everyHours, where, "How often (hours)", 0.25, 8760, false), minutes: num(x.minutes, where, "How long (minutes)", 1, 1440, true) };
      if (x.holdSeconds !== undefined) one.holdSeconds = num(x.holdSeconds, where, "The hold time", 1, 3600, true);
      if (x.loot !== undefined) one.loot = list(x.loot, where, "loot items", 0, LIMITS.loot).map((it, k) => stack(it, `${where}, ${ordinal(k + 1)} loot item`));
      out.events.types[id] = rest(x, one, ["name", "everyHours", "minutes", "holdSeconds", "loot"]);
    }
    optional(ev, out.events, "minGapMinutes", "Events", "The gap between events", 0, 100_000);
    rest(ev, out.events, ["enabled", "minOnline", "types", "minGapMinutes"]);
    rest(c, out, TOP);
    // (settings this site doesn't check are kept, so the whole thing still has to stay a sensible size)
    if (!errors.length && JSON.stringify(out).length > 96_000) bad("The config", "is too big to save (over 96 KB)");

    return errors.length ? { ok: false, errors } : { ok: true, errors, config: out };
  }

  /** How many of an item a tier asks for once the quota multiplier is in (rounded up, at least 1). */
  const scaled = (count, multiplier) => Math.max(1, Math.ceil(count * (Number(multiplier) || 1) - 1e-9));

  /**
   * What players may see of a config: the name and lore, the tiers with their
   * tribute, rewards and unlocks, the buffs' names, the cap rule and the locked
   * groups (what Smiths forge). The server's own knobs stay out.
   */
  function publicConfig(c) {
    return {
      rev: c.rev, name: c.name, lore: c.lore, owner: c.owner,
      border: { start: c.border.start, nether: c.border.nether, expandSeconds: c.border.expandSeconds },
      altar: { range: c.altar?.range ?? null }, smithsMax: c.smithsMax ?? null,
      cap: { ...c.cap }, quotaMultiplier: c.quotaMultiplier,
      blockEquivalents: c.blockEquivalents,
      locked: { groups: c.locked.groups, rewardOnly: c.locked.rewardOnly, exclusiveLevels: c.locked.exclusiveLevels || {} },
      tiers: c.tiers.map((t) => ({
        id: t.id, name: t.name, border: t.border,
        buff: t.buff && c.buffs[t.buff] ? { id: t.buff, name: c.buffs[t.buff].name, minutes: c.buffs[t.buff].minutes, ...(c.buffs[t.buff].radius ? { radius: c.buffs[t.buff].radius } : {}) } : null,
        unlockAll: t.unlockAll || [], endReady: !!t.endReady, smiths: t.smiths || null,
        quota: t.quota.map((q) => ({ item: q.item, count: scaled(q.count, c.quotaMultiplier) })),
        rewards: t.rewards,
      })),
      buffs: Object.fromEntries(Object.entries(c.buffs).map(([id, v]) => [id, { name: v.name, minutes: v.minutes, ...(v.radius ? { radius: v.radius } : {}), ...(typeof v.kind === "string" ? { kind: v.kind } : {}) }])),
      events: { enabled: c.events.enabled, minOnline: c.events.minOnline, types: Object.fromEntries(Object.entries(c.events.types).map(([id, v]) => [id, {
        name: v.name, everyHours: v.everyHours, minutes: v.minutes, ...(v.holdSeconds ? { holdSeconds: v.holdSeconds } : {}) }])) },
      rewardGear: c.rewardGear ? { enabled: !!c.rewardGear.enabled, name: c.rewardGear.name, lockName: !!c.rewardGear.lockName, effects: c.rewardGear.effects || {} } : null,
    };
  }

  globalThis.SequelConfig = { validateConfig, publicConfig, scaled, gearKind, gearWorn, exclusiveIn, ITEM_RE, ID_RE, ENCHANT_RE, EFFECT_RE, PLAYER_RE, WHO, LIMITS, GEAR_KINDS, GEAR_LABELS };
})();
