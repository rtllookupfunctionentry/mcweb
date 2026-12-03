// McUI: Minecraft-style inventory slots and item tooltips for the launcher.
//
//   McUI.slot(item, opts)     a slot (a button): the item's icon, its stack count, an
//                             enchant glint, and a tooltip on hover, focus or tap
//   McUI.stack(slot, caption)  a slot with a line under it (a big count)
//   McUI.panel(title, ...kids) the grey inventory panel slots sit in
//   McUI.row(label, ...slots)  a labelled row of slots inside a panel
//   McUI.text(text, opts)      a line in the game's font
//   McUI.load()                starts reading the game's files (also done by the first slot)
//   McUI.itemName(item), McUI.describe(item, opts), McUI.effectLine(id, level), McUI.gearName(item, gear)
//
// item: { id: "minecraft:iron_pickaxe", count?, enchants?: { efficiency: 3 }, potion?: "minecraft:strength" }
//
// NOTHING of Minecraft's is in this site: no textures, no font. The icons and the
// font are read from the player's OWN game, the Horizon game file they loaded on
// this device (games/horizon/install-worker.js unpacks it into this browser's
// private storage: horizon/resources.pack holds every resource file end to end
// and horizon/resources.idx lists [path, offset, size] for each). From there:
//   <version>/assets/minecraft/textures/item/<name>.png    item icons
//   <version>/assets/minecraft/textures/block/<name>.png   block icons, drawn as a small cube
//   <version>/assets/minecraft/textures/font/ascii.png     the font (16 x 16 glyphs)
// Read once, kept in memory for the session. When the game isn't on this device
// (or a texture is missing), slots and tooltips are drawn in the site's own
// style instead: a tile with the item's initials, the site's font.
(() => {
  const el = (tag, cls, attrs) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
    return node;
  };

  // ---- names, rarity, enchantments ----
  const SMALL_WORDS = new Set(["of", "the", "and", "a", "on", "in", "with", "o"]);
  const title = (path) => String(path || "").split(/[_/]+/).filter(Boolean)
    .map((w, i) => (i && SMALL_WORDS.has(w) ? w : w[0].toUpperCase() + w.slice(1))).join(" ");
  const pathOf = (id) => { const s = String(id || ""); return s.slice(s.indexOf(":") + 1); };
  const nsOf = (id) => { const s = String(id || ""); const i = s.indexOf(":"); return i > 0 ? s.slice(0, i) : "minecraft"; };
  // (where the game's name isn't just the id in words)
  const NAMES = {
    redstone: "Redstone Dust", quartz: "Nether Quartz", dragon_breath: "Dragon's Breath", experience_bottle: "Bottle o' Enchanting",
    tnt: "TNT", lapis_block: "Block of Lapis Lazuli", iron_block: "Block of Iron", gold_block: "Block of Gold", diamond_block: "Block of Diamond",
    emerald_block: "Block of Emerald", coal_block: "Block of Coal", redstone_block: "Block of Redstone", netherite_block: "Block of Netherite",
    quartz_block: "Block of Quartz", cooked_beef: "Steak", cooked_porkchop: "Cooked Porkchop", ender_eye: "Eye of Ender", turtle_helmet: "Turtle Shell",
  };
  const POTION_NAMES = { swiftness: "Swiftness", healing: "Healing", harming: "Harming", leaping: "Leaping", regeneration: "Regeneration", strength: "Strength",
    slowness: "Slowness", poison: "Poison", weakness: "Weakness", fire_resistance: "Fire Resistance", water_breathing: "Water Breathing", night_vision: "Night Vision",
    invisibility: "Invisibility", slow_falling: "Slow Falling", turtle_master: "the Turtle Master", luck: "Luck", water: "Water" };
  const POTION_COLOUR = { strength: "#ffc700", swiftness: "#33ebff", regeneration: "#cd5cab", healing: "#f82423", harming: "#a9656a", fire_resistance: "#ff9900",
    night_vision: "#c2ff66", invisibility: "#f6f6f6", leaping: "#fdff84", poison: "#87a363", slowness: "#8bafe0", water_breathing: "#98dac0", weakness: "#484d48",
    slow_falling: "#f3cfb9", turtle_master: "#8e80a4", luck: "#59c106" };
  const potionKind = (id) => pathOf(id).replace(/^(long|strong)_/, "");
  const isPotion = (path) => path === "potion" || path === "splash_potion" || path === "lingering_potion";
  const RARITY = {
    epic: ["enchanted_golden_apple", "elytra", "dragon_egg", "mace", "dragon_head"],
    rare: ["golden_apple", "nether_star", "beacon", "end_crystal", "conduit", "heavy_core"],
    uncommon: ["experience_bottle", "dragon_breath", "enchanted_book", "totem_of_undying", "heart_of_the_sea", "nautilus_shell", "creeper_head", "zombie_head", "skeleton_skull", "wither_skeleton_skull", "piglin_head"],
  };
  const BASE_RARITY = Object.fromEntries(Object.entries(RARITY).flatMap(([r, ids]) => ids.map((id) => [id, r])));
  const ALWAYS_GLINT = new Set(["enchanted_golden_apple", "enchanted_book", "nether_star", "experience_bottle", "end_crystal"]);
  const ONE_LEVEL = new Set(["mending", "infinity", "aqua_affinity", "silk_touch", "flame", "channeling", "multishot", "binding_curse", "vanishing_curse"]);
  const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
  const enchantName = (key) => {
    const k = pathOf(key);
    return k === "binding_curse" ? "Curse of Binding" : k === "vanishing_curse" ? "Curse of Vanishing" : k === "sweeping_edge" ? "Sweeping Edge" : title(k);
  };
  const enchantLine = (key, level) => {
    const k = pathOf(key);
    return ONE_LEVEL.has(k) && level === 1 ? enchantName(k) : `${enchantName(k)} ${ROMAN[level] || level}`;
  };

  // Status effects (reward gear): "minecraft:haste", 2 -> "Haste II".
  const EFFECT_NAMES = { dolphins_grace: "Dolphin's Grace", unluck: "Bad Luck", instant_health: "Instant Health", instant_damage: "Instant Damage" };
  const effectName = (id) => { const k = pathOf(id); return EFFECT_NAMES[k] || title(k); };
  const effectLine = (id, level) => { const lvl = Math.round(Number(level) || 1); return lvl >= 2 ? `${effectName(id)} ${ROMAN[lvl] || lvl}` : effectName(id); };
  /** A reward gear's name from its template ("{player}'s {item}"): "Your ..." when the player isn't known. */
  function gearName(item, gear) {
    const base = itemName(item);
    const who = gear.player ? String(gear.player) : "";
    let s = String(gear.name || "{player}'s {item}").replace(/\{item\}/g, () => base);
    s = who ? s.replace(/\{player\}/g, () => who) : s.replace(/\{player\}'s/g, "Your").replace(/\{player\}/g, "you");
    s = s.replace(/\s+/g, " ").trim().replace(/^you\b/, "You");
    return s || base;
  }

  function itemName(item) {
    const path = pathOf(item?.id);
    if (isPotion(path) && item.potion) {
      const kind = potionKind(item.potion);
      const what = path === "potion" ? "Potion" : path === "splash_potion" ? "Splash Potion" : "Lingering Potion";
      return kind === "water" ? "Water Bottle" : `${what} of ${POTION_NAMES[kind] || title(kind)}`;
    }
    const ns = nsOf(item?.id);
    if (ns !== "minecraft") { const l = langs.get(`item.${ns}.${path}`) || langs.get(`block.${ns}.${path}`); if (l) return l; }
    return NAMES[path] || title(path) || "Unknown item";
  }
  function rarityOf(item) {
    const path = pathOf(item?.id);
    const base = BASE_RARITY[path] || "common";
    const enchanted = path !== "enchanted_book" && item?.enchants && Object.keys(item.enchants).length > 0;
    return !enchanted ? base : base === "common" || base === "uncommon" ? "rare" : "epic";
  }
  const hasGlint = (item) => ALWAYS_GLINT.has(pathOf(item?.id)) || !!(item?.enchants && Object.keys(item.enchants).length);

  /**
   * The tooltip's lines for an item: [{ text, tone }], tone one of the rarities
   * (the name), "grey" (enchantments, "When worn:"), "curse", "lore" (italic), "note",
   * "effect" (a gear's effects, blue), "dark" ("Can't be renamed"), "blank" (an empty line).
   * opts: { lore: "Tribute of The Iron Age", notes: ["212 of 384 given"], after: [grey lines after the lore],
   *         gear: { player, name: "{player}'s {item}", worn, effects: [{ effect, level }], lockName } }
   * (gear: a reward that is armor or a tool, named after the player, see SequelConfig.gearKind)
   */
  function describe(item, opts = {}) {
    const gear = opts.gear;
    const lines = [{ text: gear ? gearName(item, gear) : itemName(item), tone: rarityOf(item) }];
    for (const [key, level] of Object.entries(item?.enchants || {})) lines.push({ text: enchantLine(key, Number(level) || 1), tone: /_curse$/.test(pathOf(key)) ? "curse" : "grey" });
    for (const note of opts.notes || []) if (note) lines.push({ text: String(note), tone: "note" });
    if (opts.lore) lines.push({ text: String(opts.lore), tone: "lore" });
    for (const note of opts.after || []) if (note) lines.push({ text: String(note), tone: "grey" });
    if (gear) {
      // (as the game shows it: a blank line, "When worn:" / "When held:", the effects in blue, then "Can't be renamed")
      const fx = (gear.effects || []).filter((e) => e && e.effect);
      const more = [];
      if (fx.length) more.push({ text: gear.worn ? "When worn:" : "When held in your main hand:", tone: "grey" }, ...fx.map((e) => ({ text: effectLine(e.effect, e.level), tone: "effect" })));
      if (gear.lockName) more.push({ text: "Can't be renamed", tone: "dark" });
      if (more.length) lines.push({ text: "", tone: "blank" }, ...more);
    }
    return lines;
  }
  const countText = (n) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));

  // ---- the player's own game files ----
  // state: "idle" (not looked yet), "loading", "ready" (icons, and the font unless it couldn't be read), "none" (not on this device)
  let state = "idle";
  let pack = null; // the resources pack (a File)
  const files = new Map(); // "item/diamond" | "block/obsidian" | "font/ascii" -> [offset, size]
  const urls = new Map(); // the same keys -> blob: URL of that PNG
  // Mods' files (the game file's mod-content-prebuilt/assets/<mod>/...), keyed with the mod's name:
  // "ae2:item/silicon_press" (textures), and every namespace's models and item definitions:
  // "model:ae2:block/inscriber", "items:ae2:inscriber" (the vanilla ones too: mod models use them as parents).
  const langs = new Map(); // "item.ae2.inscriber" -> "Inscriber" (the mods' en_us names)
  let font = null; // { atlas: canvas, cell, widths: Uint8Array(128) }
  let loading = null;
  const listeners = new Set();
  const TEXTURE = /(?:^|\/)assets\/minecraft\/textures\/(item|block|font)\/([a-z0-9_]+)\.png$/;
  const MOD_TEXTURE = /(?:^|\/)assets\/([a-z0-9_.-]+)\/textures\/(item|block|entity)\/([a-z0-9_/]+)\.png$/;
  const MODEL_FILE = /(?:^|\/)assets\/([a-z0-9_.-]+)\/(models|items)\/([a-z0-9_/]+)\.json$/;
  const LANG_FILE = /(?:^|\/)assets\/([a-z0-9_.-]+)\/lang\/en_us\.json$/;

  function urlOf(key) {
    let url = urls.get(key);
    if (url === undefined) {
      const at = files.get(key);
      url = at && pack ? URL.createObjectURL(pack.slice(at[0], at[0] + at[1], "image/png")) : null;
      urls.set(key, url);
    }
    return url;
  }
  async function bitmap(key) {
    const at = files.get(key);
    if (!at) throw new Error(`no ${key}`);
    return createImageBitmap(pack.slice(at[0], at[0] + at[1], "image/png"));
  }
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

  async function readFont() {
    const img = await bitmap("font/ascii");
    const cell = img.width / 16;
    if (!Number.isInteger(cell) || cell < 8 || img.height < cell * 8) throw new Error("font sheet has an unexpected size");
    const atlas = canvas(img.width, img.height);
    const ctx = atlas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, img.width, img.height).data;
    // (a sheet with no transparency can't be measured or coloured)
    if (px[3] === 255 && px[(img.width * (cell * 2) + 0) * 4 + 3] === 255) throw new Error("font sheet has no transparency");
    const widths = new Uint8Array(128);
    for (let code = 33; code < 127; code++) {
      const x0 = (code & 15) * cell, y0 = (code >> 4) * cell;
      let last = -1;
      for (let x = cell - 1; x >= 0 && last < 0; x--) {
        for (let y = 0; y < cell; y++) if (px[((y0 + y) * img.width + x0 + x) * 4 + 3] > 0) { last = x; break; }
      }
      widths[code] = last < 0 ? 0 : Math.ceil(((last + 1) * 8) / cell);
    }
    widths[32] = 3; // (a space is 4 wide with the gap after it)
    if (!widths[65] || !widths[101]) throw new Error("font sheet is empty");
    return { atlas, cell, widths };
  }

  function load() {
    if (loading) return loading;
    state = "loading";
    loading = (async () => {
      const horizon = await (await navigator.storage.getDirectory()).getDirectoryHandle("horizon");
      // (the install's mark: without it the pack may be half written)
      await (await horizon.getDirectoryHandle("resources")).getFileHandle(".installed");
      const index = JSON.parse(await (await (await horizon.getFileHandle("resources.idx")).getFile()).text());
      pack = await (await horizon.getFileHandle("resources.pack")).getFile();
      const langFiles = [];
      for (const [path, at, size] of index.files || []) {
        if (at + size > pack.size) continue;
        const mm = MOD_TEXTURE.exec(path);
        if (mm && mm[1] !== "minecraft") { const k = `${mm[1]}:${mm[2]}/${mm[3]}`; if (!files.has(k)) files.set(k, [at, size]); continue; }
        const md = MODEL_FILE.exec(path);
        if (md) { const k = md[2] === "models" ? `model:${md[1]}:${md[3]}` : `items:${md[1]}:${md[3]}`; if (!files.has(k)) files.set(k, [at, size]); continue; }
        const lg = LANG_FILE.exec(path);
        if (lg) { if (lg[1] !== "minecraft") langFiles.push([at, size]); continue; }
        const m = TEXTURE.exec(path);
        if (!m || (m[1] === "font" && m[2] !== "ascii")) continue;
        const key = `${m[1]}/${m[2]}`;
        if (!files.has(key) && at + size <= pack.size) files.set(key, [at, size]);
      }
      if (!files.has("item/diamond") && !files.has("item/iron_ingot")) throw new Error("no item textures in this install");
      try { font = await readFont(); } catch { font = null; }
      for (const [at, size] of langFiles) {
        try { for (const [k, v] of Object.entries(JSON.parse(await pack.slice(at, at + size).text()))) if (/^(item|block)\./.test(k) && typeof v === "string") langs.set(k, v); } catch {}
      }
      state = "ready";
      return true;
    })().catch(() => { state = "none"; pack = null; files.clear(); return false; }).then((ok) => {
      if (ok) upgrade();
      for (const fn of listeners) { try { fn(ok); } catch {} }
      return ok;
    });
    return loading;
  }

  // ---- text in the game's font ----
  const textCache = new Map();
  const shade = (hex) => `#${[1, 3, 5].map((i) => Math.floor(parseInt(hex.slice(i, i + 2), 16) / 4).toString(16).padStart(2, "0")).join("")}`;
  /** `text` drawn in the game's font: { url, w, h } in game pixels, or null when it can't be (no font, a letter it lacks). */
  function drawText(text, colour, shadow, italic) {
    if (!font || !text) return null;
    const key = `${colour}|${shadow ? 1 : 0}${italic ? 1 : 0}|${text}`;
    if (textCache.has(key)) return textCache.get(key);
    let out = null;
    let w = 0;
    let ok = true;
    for (const ch of text) {
      const code = ch.codePointAt(0);
      if (code < 32 || code > 126 || (code !== 32 && !font.widths[code])) { ok = false; break; }
      w += font.widths[code] + 1;
    }
    if (ok && w > 1) {
      w -= 1;
      const u = font.cell / 8;
      const layer = (fill) => {
        const c = canvas(w * u, 8 * u);
        const ctx = c.getContext("2d");
        ctx.imageSmoothingEnabled = false;
        let x = 0;
        for (const ch of text) {
          const code = ch.codePointAt(0);
          const gw = font.widths[code];
          if (code !== 32) ctx.drawImage(font.atlas, (code & 15) * font.cell, (code >> 4) * font.cell, gw * u, font.cell, x * u, 0, gw * u, font.cell);
          x += gw + 1;
        }
        ctx.globalCompositeOperation = "source-in";
        ctx.fillStyle = fill;
        ctx.fillRect(0, 0, c.width, c.height);
        return c;
      };
      const lean = italic ? 2 : 0;
      const W = w + lean + (shadow ? 1 : 0), H = 8 + (shadow ? 1 : 0);
      const c = canvas(W * u, H * u);
      const ctx = c.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      // The text is drawn upright (the shadow's place too), then italic leans it as
      // the game does: a quarter of a pixel per row, on a canvas `k` times finer, so
      // the slope is smooth on screen instead of whole letter rows jumping sideways.
      const upright = italic ? canvas((w + (shadow ? 1 : 0)) * u, H * u) : c;
      const uctx = italic ? upright.getContext("2d") : ctx;
      uctx.imageSmoothingEnabled = false;
      if (shadow) uctx.drawImage(layer(shade(colour)), u, u);
      uctx.drawImage(layer(colour), 0, 0);
      let shown = c;
      if (italic) {
        const k = Math.max(1, Math.round(6 / u));
        shown = canvas(W * u * k, H * u * k);
        const sctx = shown.getContext("2d");
        sctx.imageSmoothingEnabled = false;
        const rows = H * u * k;
        for (let y = 0; y < rows; y++) {
          // (rows of the 8-pixel letter lean from `lean` at the top to 0 at its foot)
          const shift = Math.max(0, Math.round(lean * u * k * (1 - (y + 0.5) / (8 * u * k))));
          sctx.drawImage(upright, 0, Math.floor(y / k), upright.width, 1, shift, y, upright.width * k, 1);
        }
      }
      out = { url: shown.toDataURL("image/png"), w: W, h: H };
    }
    if (textCache.size > 800) textCache.clear();
    textCache.set(key, out);
    return out;
  }
  // The game's colours for tooltip lines, and the site-style ones (CSS classes) when the font isn't there.
  const TONE = { common: "#ffffff", uncommon: "#ffff55", rare: "#55ffff", epic: "#ff55ff", grey: "#aaaaaa", curse: "#ff5555", lore: "#c36bff", note: "#aaaaaa", title: "#404040", count: "#ffffff",
    effect: "#5555ff", dark: "#555555" };
  /** A line of text: an image in the game's font when it can be drawn, else a span in the site's. */
  function line(text, tone, shadow = true) {
    const drawn = state === "ready" ? drawText(text, TONE[tone] || TONE.common, shadow, tone === "lore") : null;
    if (!drawn) return Object.assign(el("span", `mcui-t t-${tone}`), { textContent: text });
    const img = el("img", `mcui-px t-${tone}`, { src: drawn.url, alt: text, draggable: "false" });
    img.style.width = `calc(${drawn.w} * var(--mc-px, 2px))`;
    img.style.height = `calc(${drawn.h} * var(--mc-px, 2px))`;
    return img;
  }

  // ---- icons ----
  const ICON_ALIAS = { enchanted_golden_apple: "golden_apple", crossbow: "crossbow_standby", clock: "clock_00", compass: "compass_16", recovery_compass: "recovery_compass_16" };
  const potionPics = new Map(); // colour -> data: URL, or a Promise of one
  async function tintedPotion(base, colour) {
    const [bottle, liquid] = await Promise.all([bitmap(`item/${base}`), bitmap("item/potion_overlay")]);
    const c = canvas(bottle.width, bottle.width);
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(liquid, 0, 0);
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(liquid, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(bottle, 0, 0);
    return c.toDataURL("image/png");
  }
  // Blocks whose item isn't a plain cube: their model's boxes (block units, 0..16), each
  // with its texture, drawn back to front the way the game's inventory shows them.
  const MODELS = {
    beacon: [
      { from: [2, 0.1, 2], to: [14, 3, 14], tex: "block/obsidian" },
      { from: [3, 3, 3], to: [13, 14, 13], tex: "block/beacon" },
      { from: [0, 0, 0], to: [16, 16, 16], tex: "block/glass" },
    ],
    dragon_egg: [[3, 0, 13, 1], [2, 1, 14, 3], [1, 3, 15, 8], [2, 8, 14, 11], [3, 11, 13, 13], [4, 13, 12, 14], [5, 14, 11, 15], [6, 15, 10, 16]]
      .map(([a, y1, b, y2]) => ({ from: [a, y1, a], to: [b, y2, b], tex: "block/dragon_egg" })),
  };
  const modelPics = new Map(); // block path -> data: URL, or a Promise of one
  /** A texture with every pixel darkened to `k` (the game's side shading), as a canvas. */
  function shaded(img, k) {
    const c = canvas(img.width, img.height);
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < px.data.length; i += 4) { px.data[i] *= k; px.data[i + 1] *= k; px.data[i + 2] *= k; }
    ctx.putImageData(px, 0, 0);
    return c;
  }
  async function modelPicture(boxes) {
    const tex = new Map();
    for (const b of boxes) if (!tex.has(b.tex)) {
      const img = await bitmap(b.tex);
      tex.set(b.tex, { top: img, south: shaded(img, 0.8), east: shaded(img, 0.6) });
    }
    // (64 px: 2 px per block unit across, the top a 2:1 diamond, the sides 32 px tall)
    const c = canvas(64, 64);
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    const P = (x, y, z) => [(x - z) * 2 + 32, (x + z) - y * 2 + 32];
    const face = (img, o, u, v, su, sv, uw, vh) => {
      const k = img.width / 16; // (textures can be larger than 16 px)
      const [ox, oy] = P(...o), [ux, uy] = P(...u), [vx, vy] = P(...v);
      ctx.setTransform((ux - ox) / (uw * k), (uy - oy) / (uw * k), (vx - ox) / (vh * k), (vy - oy) / (vh * k), ox, oy);
      ctx.drawImage(img, su * k, sv * k, uw * k, vh * k, 0, 0, uw * k, vh * k);
    };
    for (const { from: [x1, y1, z1], to: [x2, y2, z2], tex: t } of boxes) {
      const { top, south, east } = tex.get(t);
      face(top, [x1, y2, z1], [x2, y2, z1], [x1, y2, z2], x1, z1, x2 - x1, z2 - z1);
      face(south, [x1, y2, z2], [x2, y2, z2], [x1, y1, z2], x1, 16 - y2, x2 - x1, y2 - y1);
      face(east, [x2, y2, z2], [x2, y2, z1], [x2, y1, z2], 16 - z2, 16 - y2, z2 - z1, y2 - y1);
    }
    return c.toDataURL("image/png");
  }
  /** What to draw for an item: { flat: url, potion? } | { top: url, side: url } | null (no texture: initials). */
  function iconOf(item) {
    if (state !== "ready") return null;
    if (nsOf(item?.id) !== "minecraft") return modIconOf(String(item.id));
    const path = pathOf(item?.id);
    if (!/^[a-z0-9_]+$/.test(path)) return null;
    const boxes = MODELS[path];
    if (boxes && boxes.every((b) => files.has(b.tex))) {
      let pic = modelPics.get(path);
      if (!pic) {
        pic = modelPicture(boxes).then((url) => {
          modelPics.set(path, url);
          for (const img of document.querySelectorAll(`img.mcui-icon[data-model="${path}"]`)) img.src = url;
          return url;
        }, () => null);
        modelPics.set(path, pic);
      }
      // (until it's drawn: a clear pixel, swapped for the picture when it's ready)
      return { flat: typeof pic === "string" ? pic : "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==", model: path };
    }
    if (isPotion(path) && files.has(`item/${path}`)) {
      const colour = POTION_COLOUR[potionKind(item.potion)] || "#385dc6";
      const key = `${path}|${colour}`;
      let pic = potionPics.get(key);
      if (!pic && files.has("item/potion_overlay")) {
        pic = tintedPotion(path, colour).then((url) => {
          potionPics.set(key, url);
          for (const img of document.querySelectorAll(`img.mcui-icon[data-potion="${key}"]`)) img.src = url;
          return url;
        }, () => null);
        potionPics.set(key, pic);
      }
      return { flat: typeof pic === "string" ? pic : urlOf(`item/${path}`), potion: key };
    }
    // (a few items are drawn with another file's picture)
    const pic = files.has(`item/${path}`) ? path : ICON_ALIAS[path];
    if (pic && files.has(`item/${pic}`)) return { flat: urlOf(`item/${pic}`) };
    const side = files.has(`block/${path}`) ? `block/${path}` : files.has(`block/${path}_side`) ? `block/${path}_side` : null;
    if (!side) return null;
    const top = files.has(`block/${path}_top`) ? `block/${path}_top` : side;
    return { top: urlOf(top), side: urlOf(side) };
  }
  // ---- mod items: their own icon, or their model drawn the way the inventory shows it ----
  const CLEAR = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
  // (items whose item model has no picture: drawn from these block models, stacked by y offset)
  // (the first part's gui view is used for all: ae2's compass needle is drawn by code in the game, over the base)
  const COMPOSED = {
    "wayfarer_stones:wayfarer_stone": [["wayfarer_stones:block/wayfarer_stone_lower", 0], ["wayfarer_stones:block/wayfarer_stone_upper", 16]],
    "ae2:meteorite_compass": [["ae2:item/meteorite_compass_base", 0], ["ae2:item/meteorite_compass_pointer", 0]],
  };
  const modPics = new Map(); // item id -> data: URL | Promise | null
  const ref = (r, ns = "minecraft") => { const s = String(r || ""); return s.includes(":") ? s : `${ns}:${s}`; };
  const texKey = (r) => { const [ns, p] = ref(r).split(":"); return ns === "minecraft" ? p : `${ns}:${p}`; };
  async function readJson(key) { const at = files.get(key); return at ? JSON.parse(await pack.slice(at[0], at[0] + at[1]).text()) : null; }
  /** A model with its parents folded in: { textures, elements, gui, generated }. */
  async function resolveModel(name) {
    const out = { textures: {}, elements: null, gui: null, generated: false };
    let at = ref(name);
    for (let depth = 0; at && depth < 12; depth++) {
      if (/^minecraft:(item\/generated|item\/handheld|builtin\/generated)$/.test(at)) { out.generated = true; break; }
      const j = await readJson(`model:${at}`);
      if (!j) break;
      out.textures = { ...(j.textures || {}), ...out.textures };
      if (!out.elements && Array.isArray(j.elements)) out.elements = j.elements;
      if (!out.gui && j.display?.gui) out.gui = j.display.gui;
      at = j.parent ? ref(j.parent) : null;
    }
    return out;
  }
  const texOf = (textures, r) => { let t = r; for (let i = 0; i < 8 && typeof t === "string" && t.startsWith("#"); i++) t = textures[t.slice(1)]; return typeof t === "string" && t ? texKey(t) : null; };
  // per face: corners in texture order (top-left, top-right, bottom-left), default uv, outward normal, light
  const FACES = {
    up: (a, b) => [[a[0], b[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], b[2]], [a[0], a[2], b[0], b[2]], [0, 1, 0], 1],
    down: (a, b) => [[a[0], a[1], b[2]], [b[0], a[1], b[2]], [a[0], a[1], a[2]], [a[0], 16 - b[2], b[0], 16 - a[2]], [0, -1, 0], 0.5],
    north: (a, b) => [[b[0], b[1], a[2]], [a[0], b[1], a[2]], [b[0], a[1], a[2]], [16 - b[0], 16 - b[1], 16 - a[0], 16 - a[1]], [0, 0, -1], 0.8],
    south: (a, b) => [[a[0], b[1], b[2]], [b[0], b[1], b[2]], [a[0], a[1], b[2]], [a[0], 16 - b[1], b[0], 16 - a[1]], [0, 0, 1], 0.8],
    west: (a, b) => [[a[0], b[1], a[2]], [a[0], b[1], b[2]], [a[0], a[1], a[2]], [a[2], 16 - b[1], b[2], 16 - a[1]], [-1, 0, 0], 0.6],
    east: (a, b) => [[b[0], b[1], b[2]], [b[0], b[1], a[2]], [b[0], a[1], b[2]], [16 - b[2], 16 - b[1], 16 - a[2], 16 - a[1]], [1, 0, 0], 0.6],
  };
  const rad = (d) => (Number(d) || 0) * Math.PI / 180;
  const rotAxis = (p, axis, ang, o = [0, 0, 0]) => {
    const c = Math.cos(ang), s = Math.sin(ang), x = p[0] - o[0], y = p[1] - o[1], z = p[2] - o[2];
    const r = axis === "x" ? [x, y * c - z * s, y * s + z * c] : axis === "y" ? [x * c + z * s, y, -x * s + z * c] : [x * c - y * s, x * s + y * c, z];
    return [r[0] + o[0], r[1] + o[1], r[2] + o[2]];
  };
  /** The quads of one model as the inventory sees it (the model's gui display view; y up, +z toward the viewer). */
  function modelQuads(model, dy, quads) {
    const g = model.gui || { rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] };
    const [rx, ry, rz] = (g.rotation || [0, 0, 0]).map(rad), sc = g.scale || [1, 1, 1], tr = g.translation || [0, 0, 0];
    const turn = (q) => rotAxis(rotAxis(rotAxis(q, "z", rz), "y", -ry), "x", rx);
    const view = (p) => { const q = turn([(p[0] - 8) * sc[0], (p[1] + dy - 8) * sc[1], (p[2] - 8) * sc[2]]); return [q[0] + tr[0], q[1] + tr[1], q[2] + tr[2]]; };
    for (const e of model.elements || []) {
      const a = e.from, b = e.to;
      if (!Array.isArray(a) || !Array.isArray(b)) continue;
      const r = e.rotation && Number(e.rotation.angle) ? e.rotation : null;
      const er = r ? (p) => rotAxis(p, r.axis, rad(r.angle), r.origin || [8, 8, 8]) : (p) => p;
      const en = r ? (n) => rotAxis(n, r.axis, rad(r.angle)) : (n) => n;
      for (const [dir, face] of Object.entries(e.faces || {})) {
        const make = FACES[dir];
        const key = make && texOf(model.textures, face?.texture);
        if (!key || !files.has(key)) continue;
        const [tl, trc, bl, uvDefault, normal, light] = make(a, b);
        if (turn(en(normal))[2] <= 1e-6) continue;
        const uv = Array.isArray(face.uv) && face.uv.length === 4 ? face.uv : uvDefault;
        const P = [tl, trc, [trc[0] + bl[0] - tl[0], trc[1] + bl[1] - tl[1], trc[2] + bl[2] - tl[2]], bl].map((p) => view(er(p)));
        const C = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
        const n = ((Math.round((Number(face.rotation) || 0) / 90) % 4) + 4) % 4;
        const at = (i) => C[(i + n) % 4];
        quads.push({ key, light, P, uv: [at(0), at(1), at(3)], rect: uv, depth: (P[0][2] + P[1][2] + P[2][2] + P[3][2]) / 4 });
      }
    }
  }
  async function drawModel(parts) {
    const quads = [];
    for (const { model, dy } of parts) modelQuads(model, dy, quads);
    if (!quads.length) return null;
    // (64 px = 16 units, like a slot; shrunk to fit when the model is bigger)
    let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity;
    for (const q of quads) for (const p of q.P) { lx = Math.min(lx, p[0]); ly = Math.min(ly, p[1]); hx = Math.max(hx, p[0]); hy = Math.max(hy, p[1]); }
    const fit = Math.min(4, 60 / Math.max(hx - lx, hy - ly, 1e-6));
    const mx = (lx + hx) / 2, my = (ly + hy) / 2;
    const S = (p) => [32 + (p[0] - mx) * fit, 32 - (p[1] - my) * fit];
    const c = canvas(64, 64);
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    const tex = new Map();
    quads.sort((x, y) => x.depth - y.depth);
    for (const q of quads) {
      const id = `${q.key}|${q.light}`;
      if (!tex.has(id)) { const img = await bitmap(q.key); tex.set(id, q.light === 1 ? img : shaded(img, q.light)); }
      const img = tex.get(id);
      const k = img.width / 16; // (animated strips: the first frame is the top square)
      const [[u0, v0], [u1, v1], [u3, v3]] = q.uv.map(([u, v]) => [u * k, v * k]);
      const [A, B, , D] = q.P.map(S);
      // the affine map texture px -> canvas px through three corners: (u0,v0)->A, (u1,v1)->B, (u3,v3)->D
      const det = (u1 - u0) * (v3 - v0) - (u3 - u0) * (v1 - v0);
      if (Math.abs(det) < 1e-9) continue;
      const ia = (v3 - v0) / det, ib = -(u3 - u0) / det, ic = -(v1 - v0) / det, id2 = (u1 - u0) / det;
      const m11 = (B[0] - A[0]) * ia + (D[0] - A[0]) * ic, m12 = (B[0] - A[0]) * ib + (D[0] - A[0]) * id2;
      const m21 = (B[1] - A[1]) * ia + (D[1] - A[1]) * ic, m22 = (B[1] - A[1]) * ib + (D[1] - A[1]) * id2;
      ctx.setTransform(m11, m21, m12, m22, A[0] - m11 * u0 - m12 * v0, A[1] - m21 * u0 - m22 * v0);
      const [r0, r1, r2, r3] = q.rect.map((x) => x * k);
      const sx = Math.min(r0, r2), sy = Math.min(r1, r3), sw = Math.abs(r2 - r0), sh = Math.abs(r3 - r1);
      if (sw > 0 && sh > 0) ctx.drawImage(img, sx, sy, sw, sh, sx, sy, sw, sh);
    }
    return c.toDataURL("image/png");
  }
  // A chest drawn by the game's chest renderer (an item def "minecraft:special" of type chest): the
  // chest's boxes with its entity texture's layout (64 px: uv below in texture px, / 4 for model units).
  function chestModel(texture) {
    const t = texture.includes(":") ? texture : `minecraft:${texture}`;
    const [tns, tp] = t.split(":");
    const box = (from, to, faces) => ({ from, to, faces: Object.fromEntries(Object.entries(faces).map(([d, uv]) => [d, { texture: "#c", uv: uv.map((x) => x / 4) }])) });
    return {
      textures: { c: `${tns}:entity/chest/${tp}` }, gui: null, generated: false,
      elements: [
        box([1, 0, 1], [15, 10, 15], { north: [42, 33, 56, 43], south: [14, 33, 28, 43], west: [0, 33, 14, 43], east: [28, 33, 42, 43], up: [28, 19, 42, 33], down: [14, 19, 28, 33] }),
        box([1, 9, 1], [15, 14, 15], { north: [42, 14, 56, 19], south: [14, 14, 28, 19], west: [0, 14, 14, 19], east: [28, 14, 42, 19], up: [28, 0, 42, 14], down: [14, 0, 28, 14] }),
        box([7, 7, 0], [9, 11, 1], { north: [4, 1, 6, 5], west: [0, 1, 1, 5], east: [3, 1, 4, 5], up: [3, 0, 5, 1], down: [1, 0, 3, 1] }),
      ],
    };
  }
  const specialChest = (m) => {
    if (m?.type === "minecraft:select") m = m.fallback;
    return m?.type === "minecraft:special" && m.model?.type === "minecraft:chest" && typeof m.model.texture === "string" ? m.model.texture : null;
  };
  async function modPicture(id) {
    const [ns, path] = id.split(":");
    if (COMPOSED[id]) {
      const parts = await Promise.all(COMPOSED[id].map(async ([m, dy]) => ({ model: await resolveModel(m), dy })));
      for (const part of parts) part.model.gui = parts[0].model.gui;
      return drawModel(parts);
    }
    const def = await readJson(`items:${ns}:${path}`);
    const chest = specialChest(def?.model);
    if (chest) return drawModel([{ model: chestModel(chest), dy: 0 }]);
    const name = def?.model?.type === "minecraft:model" && typeof def.model.model === "string" ? def.model.model : `${ns}:item/${path}`;
    const model = await resolveModel(name);
    if (model.generated || !model.elements) {
      const layer = texOf(model.textures, model.textures.layer0 || "");
      return layer && files.has(layer) ? urlOf(layer) : null;
    }
    return drawModel([{ model, dy: 0 }]);
  }
  /** A mod item's icon: its item texture, else its model drawn (async, swapped in when ready), else null (initials). */
  function modIconOf(id) {
    const [ns, path] = id.split(":");
    if (!/^[a-z0-9_.-]+$/.test(ns || "") || !/^[a-z0-9_/]+$/.test(path || "")) return null;
    const flat = files.has(`${ns}:item/${path}`) && !files.has(`items:${ns}:${path}`) && !files.has(`model:${ns}:item/${path}`);
    if (!COMPOSED[id] && flat) return { flat: urlOf(`${ns}:item/${path}`) };
    let pic = modPics.get(id);
    if (pic === undefined) {
      pic = modPicture(id).catch(() => null).then((url) => {
        modPics.set(id, url);
        for (const img of document.querySelectorAll(`img.mcui-icon[data-model="${id}"]`)) {
          if (url) img.src = url;
          else img.dispatchEvent(new Event("error"));
        }
        return url;
      });
      modPics.set(id, pic);
    }
    if (pic === null) return null;
    return { flat: typeof pic === "string" ? pic : CLEAR, model: id };
  }
  const initials = (name) => {
    const words = name.replace(/[^A-Za-z0-9 ]/g, "").split(" ").filter((w) => w && !SMALL_WORDS.has(w.toLowerCase()));
    return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || "?").slice(0, 2)).replace(/^(.)(.)?$/, (m, a, b) => a.toUpperCase() + (b || "").toLowerCase());
  };

  // ---- slots ----
  function paintSlot(slot) {
    const { item, opts } = slot._mc;
    const lines = describe(item, opts);
    const count = opts.count ?? item.count ?? 1;
    const shown = typeof count === "number" ? (count > 1 ? countText(count) : "") : String(count || "");
    const icon = iconOf(item);
    const mc = state === "ready";
    slot.className = `mcui-slot${mc ? " mc" : ""}${icon ? "" : " no-icon"}${hasGlint(item) ? " glint" : ""} r-${rarityOf(item)}${opts.dim ? " dim" : ""}${opts.done ? " done" : ""}`;
    slot.setAttribute("aria-label", `${typeof count === "number" && count > 1 ? `${count.toLocaleString()} × ` : ""}${lines.filter((l) => l.text).map((l) => l.text).join(". ").replace(/:\. /g, ": ")}`);
    const kids = [];
    if (icon?.flat) {
      const img = el("img", "mcui-icon", { src: icon.flat, alt: "", draggable: "false", "data-potion": icon.potion, "data-model": icon.model });
      img.addEventListener("error", () => { slot.classList.add("no-icon"); img.replaceWith(Object.assign(el("span", "mcui-initials"), { textContent: initials(lines[0].text) })); }, { once: true });
      kids.push(img);
      if (hasGlint(item)) { const g = el("i", "mcui-glint", { "aria-hidden": "true" }); g.style.setProperty("--mc-mask", `url("${icon.flat}")`); kids.push(g); }
    } else if (icon) {
      const cube = el("span", "mcui-cube", { "aria-hidden": "true" });
      cube.style.setProperty("--mc-top", `url("${icon.top}")`);
      cube.style.setProperty("--mc-side", `url("${icon.side}")`);
      cube.append(el("i", "t"), el("i", "l"), el("i", "r"));
      kids.push(cube);
    } else {
      kids.push(Object.assign(el("span", "mcui-initials", { "aria-hidden": "true" }), { textContent: initials(lines[0].text) }));
    }
    if (shown) { const c = el("span", "mcui-count", { "aria-hidden": "true" }); c.append(line(shown, "count")); kids.push(c); }
    slot.replaceChildren(...kids);
  }
  function slot(item, opts = {}) {
    if (state === "idle") load();
    const node = el("button", "mcui-slot", { type: "button" });
    node._mc = { item: item || {}, opts };
    paintSlot(node);
    return node;
  }

  // ---- panels ----
  function paintText(node) {
    const { text, tone, shadow } = node._mc;
    node.replaceChildren(line(text, tone, shadow));
  }
  /** A line in the game's font (the site's when it isn't there). opts: { tone: "title" | "common" | ..., shadow } */
  function text(str, opts = {}) {
    if (state === "idle") load();
    const node = el("span", `mcui-text${opts.cls ? ` ${opts.cls}` : ""}`);
    node._mc = { text: String(str), tone: opts.tone || "title", shadow: opts.shadow ?? (!!opts.tone && opts.tone !== "title") };
    paintText(node);
    return node;
  }
  function paintPanel(node) { node.classList.toggle("mc", state === "ready"); }
  /** The inventory panel: an optional title, then rows or slots. */
  function panel(titleText, ...kids) {
    if (state === "idle") load();
    const node = el("div", "mcui-panel");
    node._mc = { panel: true };
    paintPanel(node);
    if (titleText) node.append(text(titleText, { cls: "mcui-title" }));
    node.append(...kids.flat().filter(Boolean));
    return node;
  }
  /** A labelled row of slots in a panel. */
  function row(label, ...slots) {
    const node = el("div", "mcui-row");
    if (label) node.append(text(label, { cls: "mcui-row-label" }));
    const grid = el("div", "mcui-slots");
    grid.append(...slots.flat().filter(Boolean));
    node.append(grid);
    return node;
  }
  /** A slot with a line under it (a count too big to sit on the icon, a name). */
  function stack(slotNode, caption) {
    const node = el("div", "mcui-stack");
    node.append(slotNode, text(caption, { cls: "mcui-caption" }));
    return node;
  }
  const slots = (...kids) => { const grid = el("div", "mcui-slots"); grid.append(...kids.flat().filter(Boolean)); return grid; };

  /** The game's files just became readable: everything already on the page is drawn again with them. */
  function upgrade(root = document) {
    for (const node of root.querySelectorAll(".mcui-slot, .mcui-text, .mcui-panel")) {
      if (!node._mc) continue;
      if (node._mc.panel) paintPanel(node); else if (node._mc.item) paintSlot(node); else paintText(node);
    }
    hideTip();
  }

  // ---- the tooltip (one for the page) ----
  let tip = null, tipFor = null, pinned = false, watch = 0;
  function hideTip() {
    clearInterval(watch);
    tip?.remove();
    if (tipFor?.isConnected) tipFor.removeAttribute("aria-expanded");
    tip = tipFor = null;
    pinned = false;
  }
  function place(x, y, anchor) {
    if (!tip) return;
    const w = tip.offsetWidth, h = tip.offsetHeight, vw = document.documentElement.clientWidth, vh = innerHeight;
    let left, top;
    if (anchor) {
      const r = anchor.getBoundingClientRect();
      left = r.left;
      top = r.bottom + 8 + h > vh && r.top - 8 - h > 0 ? r.top - 8 - h : r.bottom + 8;
    } else {
      left = x + 16 + w > vw - 6 ? x - 14 - w : x + 16;
      top = y - 24;
    }
    tip.style.left = `${Math.round(Math.max(6, Math.min(left, vw - w - 6)))}px`;
    tip.style.top = `${Math.round(Math.max(6, Math.min(top, vh - h - 6)))}px`;
  }
  /** `text` split at spaces into lines that fit the tooltip in the game's font (one line when the font isn't used). */
  function wrapLine(text) {
    if (state !== "ready" || !font || !text) return [text];
    const px = innerWidth <= 420 ? 1.5 : 2; // (mcui.css --mc-px)
    const max = Math.floor((Math.min(360, innerWidth - 12) - 10 * px) / px) - 3; // (padding and border; the shadow and the italic lean)
    const width = (s) => { let w = 0; for (const ch of s) w += (font.widths[ch.codePointAt(0)] || 5) + 1; return w; };
    if (width(text) <= max) return [text];
    const out = [];
    let cur = "";
    for (const word of text.split(" ")) {
      const next = cur ? `${cur} ${word}` : word;
      if (cur && width(next) > max) { out.push(cur); cur = word; } else cur = next;
    }
    if (cur) out.push(cur);
    return out;
  }
  function showTip(node, x, y, anchored) {
    if (tipFor !== node) {
      hideTip();
      const { item, opts } = node._mc;
      tip = el("div", `mcui-tip ls-theme${state === "ready" ? " mc" : ""}`, { role: "tooltip" });
      for (const l of describe(item, opts)) {
        if (l.tone === "blank") { tip.append(el("div", "mcui-tip-line blank", { "aria-hidden": "true" })); continue; }
        // (a line wider than the tooltip goes on more lines: an image of it would be squashed to fit)
        for (const part of wrapLine(l.text)) {
          const p = el("div", "mcui-tip-line");
          p.append(line(part, l.tone));
          tip.append(p);
        }
      }
      document.body.append(tip);
      tipFor = node;
      // (the page repaints under it: a tooltip whose slot is gone goes too)
      watch = setInterval(() => { if (!tipFor?.isConnected) hideTip(); }, 400);
    }
    place(x, y, anchored ? node : null);
  }
  const slotAt = (target) => (target instanceof Element ? target.closest(".mcui-slot") : null);
  document.addEventListener("pointerover", (e) => {
    const node = e.pointerType === "mouse" ? slotAt(e.target) : null;
    if (node?._mc && !pinned) showTip(node, e.clientX, e.clientY, false);
  });
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || pinned || !tipFor) return;
    if (slotAt(e.target) === tipFor) place(e.clientX, e.clientY, null);
  });
  document.addEventListener("pointerout", (e) => {
    if (e.pointerType !== "mouse" || pinned || !tipFor) return;
    if (slotAt(e.target) === tipFor && slotAt(e.relatedTarget) !== tipFor && document.activeElement !== tipFor) hideTip();
  });
  document.addEventListener("focusin", (e) => {
    const node = slotAt(e.target);
    if (node?._mc && node.matches(":focus-visible")) showTip(node, 0, 0, true);
  });
  document.addEventListener("focusout", (e) => { if (!pinned && slotAt(e.target) === tipFor) hideTip(); });
  // A tap (or Enter / Space) pins the tooltip under the slot; again, or anywhere else, closes it.
  document.addEventListener("click", (e) => {
    const node = slotAt(e.target);
    if (!node?._mc) { if (tipFor) hideTip(); return; }
    if (pinned && tipFor === node) { hideTip(); return; }
    showTip(node, 0, 0, true);
    pinned = true;
    node.setAttribute("aria-expanded", "true");
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && tipFor) hideTip(); });
  addEventListener("scroll", () => { if (tipFor) hideTip(); }, { capture: true, passive: true });
  addEventListener("hashchange", hideTip);
  addEventListener("resize", hideTip);

  globalThis.McUI = {
    slot, stack, panel, row, slots, text, load, itemName, describe, rarityOf, upgrade, effectName, effectLine, gearName, enchantLine,
    /** "idle" | "loading" | "ready" | "none" */
    get state() { return state; },
    /** Called once the game's files were looked for: fn(found). */
    onLoad(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
})();
