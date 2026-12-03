// Writes the SQL that loads every game's achievement list into D1 (table
// achievements, friends/migrate-11.sql). The names and descriptions come from
// files already on this PC: Steam's achievement schemas
// (appcache/stats/UserGameStatsSchema_<appid>.bin, the public schema, never a
// player's progress file) and the Minecraft jar's advancements. Nothing is
// kept in this repository; the SQL goes to the path given.
//
//   node tools/achievements.mjs --out <file.sql> [--steam <Steam folder>] [--jar <minecraft client jar>]
//   npx wrangler d1 execute mcweb-friends --remote --file <file.sql>
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
// Site game id -> Steam app id.
export const STEAM_APPS = {
	terraria: 105600, gettingoverit: 240720, stardew: 413150,
	cookieclicker: 1454400, peak: 3527290, amongus: 945360, btd6: 960090,
	escapists2: 641990, stickfight: 674940, brotato: 1942280,
};
const ICON_URL = (app, file) => `https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/${app}/${file}`;

// ---- Steam's binary KeyValues ----
function parseKV(buf) {
	let p = 0;
	const cstr = () => {
		const end = buf.indexOf(0, p);
		if (end < 0) throw new Error(`unterminated string at ${p}`);
		const s = buf.toString("utf8", p, end);
		p = end + 1;
		return s;
	};
	const section = () => {
		const out = [];
		while (p < buf.length) {
			const t = buf[p++];
			if (t === 0x08 || t === 0x0b) return out;
			const key = cstr();
			let v;
			if (t === 0x00) v = section();
			else if (t === 0x01) v = cstr();
			else if (t === 0x02 || t === 0x04 || t === 0x06) { v = buf.readInt32LE(p); p += 4; }
			else if (t === 0x03) { v = buf.readFloatLE(p); p += 4; }
			else if (t === 0x05) { let e = p; while (e + 1 < buf.length && (buf[e] || buf[e + 1])) e += 2; v = buf.toString("utf16le", p, e); p = e + 2; }
			else if (t === 0x07 || t === 0x0a) { v = buf.readBigUInt64LE(p).toString(); p += 8; }
			else throw new Error(`unknown KeyValues type 0x${t.toString(16)} at ${p - 1}`);
			out.push([key, v]);
		}
		return out;
	};
	return section();
}
const get = (list, key) => (Array.isArray(list) ? list.find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1] : undefined);
const english = (v) => (typeof v === "string" ? v : get(v, "english") ?? "");

/** A Steam game's achievements in the schema's order. */
export function steamAchievements(file, app) {
	const out = [];
	for (const [, body] of parseKV(readFileSync(file))) {
		for (const [, stat] of get(body, "stats") || []) {
			for (const [, bit] of get(stat, "bits") || []) {
				const id = get(bit, "name");
				const d = get(bit, "display") || [];
				if (!id) continue;
				const icon = get(d, "icon");
				out.push({ id: String(id), name: english(get(d, "name")).trim(), descr: english(get(d, "desc")).trim(), icon: icon ? ICON_URL(app, icon) : null, hidden: String(get(d, "hidden")) === "1" });
			}
		}
	}
	return out;
}

// ---- Minecraft: the jar's advancements (recipe unlocks left out) ----
// A small zip reader: the central directory, then each entry's stored or deflated bytes.
export function readZip(file) {
	const buf = readFileSync(file);
	let end = buf.length - 22;
	while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
	if (end < 0) throw new Error(`${file} isn't a zip`);
	const entries = new Map();
	for (let p = buf.readUInt32LE(end + 16), n = buf.readUInt16LE(end + 10); n-- > 0;) {
		const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nameLen = buf.readUInt16LE(p + 28);
		const extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
		entries.set(buf.toString("utf8", p + 46, p + 46 + nameLen), { method, size, local });
		p += 46 + nameLen + extra + comment;
	}
	return {
		names: [...entries.keys()],
		bytes(name) {
			const e = entries.get(name);
			if (!e) throw new Error(`${name} isn't in ${file}`);
			const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
			const raw = buf.subarray(start, start + e.size);
			return e.method === 8 ? inflateRawSync(raw) : raw;
		},
		text(name) {
			return this.bytes(name).toString("utf8");
		},
	};
}

/** Text component of an advancement title: {translate: key} or a plain string. */
const tr = (lang, v) => (typeof v === "string" ? v : v?.translate ? lang[v.translate] ?? v.fallback ?? v.translate : v?.text ?? "");

export function minecraftAchievements(jar) {
	const zip = readZip(jar);
	const lang = JSON.parse(zip.text("assets/minecraft/lang/en_us.json"));
	const names = zip.names.filter((n) => /^data\/minecraft\/advancement\/(?!recipes\/).+\.json$/.test(n));
	const out = [];
	// The tabs in the game's order, then each file's path.
	const TAB = ["story", "nether", "end", "adventure", "husbandry"];
	names.sort((a, b) => (TAB.indexOf(a.split("/")[3]) - TAB.indexOf(b.split("/")[3])) || a.localeCompare(b));
	for (const name of names) {
		const adv = JSON.parse(zip.text(name));
		const d = adv.display;
		// Tab roots ("story/root") and advancements without a toast aren't shown in game either.
		if (!d || name.endsWith("/root.json")) continue;
		const id = "minecraft:" + name.slice("data/minecraft/advancement/".length, -".json".length);
		out.push({ id, name: tr(lang, d.title), descr: tr(lang, d.description), icon: `mc:${d.frame || "task"}`, hidden: !!d.hidden });
	}
	return out;
}

const q = (s) => (s == null ? "NULL" : `'${String(s).replace(/'/g, "''")}'`);

export function achievementsSql(games, { prune = true } = {}) {
	const lines = ["-- Generated by tools/achievements.mjs. Game text from the player's own files: don't commit."];
	for (const [game, list] of Object.entries(games)) {
		if (prune) lines.push(`DELETE FROM achievements WHERE game = ${q(game)} AND id NOT IN (${list.map((a) => q(a.id)).join(", ") || "''"});`);
		list.forEach((a, i) => lines.push(`INSERT INTO achievements (game, id, name, descr, icon, hidden, sort) VALUES (${q(game)}, ${q(a.id)}, ${q(a.name)}, ${q(a.descr)}, ${q(a.icon)}, ${a.hidden ? 1 : 0}, ${i}) `
			+ "ON CONFLICT (game, id) DO UPDATE SET name = excluded.name, descr = excluded.descr, icon = COALESCE(excluded.icon, achievements.icon), hidden = excluded.hidden, sort = excluded.sort;"));
	}
	return lines.join("\n") + "\n";
}

export function balatroAchievements(zipFile) {
	const zip = readZip(zipFile);
	const source = zip.text("functions/common_events.lua");
	const english = zip.text("localization/en-us.lua");
	const section = (name) => Object.fromEntries(
		[...(english.match(new RegExp(`\\b${name}\\s*=\\s*\\{([^}]+)\\}`))?.[1] || "")
			.matchAll(/^\s*([a-z_0-9]+)="([^"]*)",/gm)].map(([, id, label]) => [id, label]),
	);
	const names = section("achievement_names");
	const descriptions = section("achievement_descriptions");
	const catalog = [...source.matchAll(/^\s*([a-z_0-9]+)\s*=\s*\{order\s*=\s*(\d+),[^\n]*steamid = "(BAL_\d+)"/gm)]
		.sort((a, b) => Number(a[2]) - Number(b[2]));
	if (!catalog.length || catalog.some(([, id]) => !names[id] || !descriptions[id])) throw new Error("Incomplete Balatro achievement catalog");
	return catalog.map(([, id]) => ({ id, name: names[id], descr: descriptions[id], icon: null, hidden: false }));
}

export function brotatoAchievements(file) {
	const source = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
	const catalog = [];
	// Quoted fields can contain commas, quotes, and line breaks.
	const rows = source.matchAll(/^(chal_[\w]+),default,("(?:[^"]|"")*"|[^,\r\n]*),("(?:[^"]|"")*"|[^,\r\n]*),/gm);
	const unquote = (field) => field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field;
	for (const [, id, title, description] of rows) {
		catalog.push({ id, name: unquote(title), descr: unquote(description), icon: null, hidden: false });
	}
	if (!catalog.length) throw new Error("No English Brotato achievements found");
	return catalog;
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/").replace(/^\//, "")}`) {
	const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; };
	const out = arg("--out");
	if (!out) { console.error("usage: node tools/achievements.mjs --out <file.sql> [--steam <Steam folder>] [--jar <minecraft client jar>]"); process.exit(2); }
	const steam = arg("--steam", "C:/Program Files (x86)/Steam");
	const jar = arg("--jar", path.join(ROOT, "minecraft-26.2-client.jar"));
	const balatro = arg("--balatro", null);
	const brotato = arg("--brotato", null);
	const only = arg("--only", "").split(",").filter(Boolean);
	const selected = (id) => !only.length || only.includes(id);
	const games = {};
	for (const [game, app] of Object.entries(STEAM_APPS)) {
		if (!selected(game)) continue;
		if (game === "brotato" && brotato) continue;
		const file = path.join(steam, "appcache", "stats", `UserGameStatsSchema_${app}.bin`);
		if (!existsSync(file)) { console.warn(`${game}: no ${file}, skipped`); continue; }
		const list = steamAchievements(file, app);
		games[game] = game === "brotato" ? list.map((a) => ({ ...a, id: a.id.toLowerCase() })) : list;
	}
	if (selected("minecraft")) {
		if (existsSync(jar)) games.minecraft = minecraftAchievements(jar);
		else console.warn(`minecraft: no jar at ${jar}, skipped`);
	}
	if (balatro && selected("balatro")) games.balatro = balatroAchievements(balatro);
	if (brotato && selected("brotato")) games.brotato = brotatoAchievements(brotato);
	writeFileSync(out, achievementsSql(games, { prune: !process.argv.includes("--keep-existing") }));
	for (const [game, list] of Object.entries(games)) console.log(`${game}: ${list.length} achievements`);
	console.log(`wrote ${out}`);
}
