// Writes friends/migrate-52.sql: the achievement pictures the site was missing.
//   node tools/achievement-icons.mjs --rows <ach_rows.json> [--out friends/migrate-52.sql]
// Balatro and Brotato lists come from the game files (tools/achievements.mjs),
// which have no Steam pictures, so theirs are read from Steam's public
// achievement pages and linked, like every other Steam game's. Nothing is saved
// from Steam but the links. Only pictures are changed (UPDATE), never rows.
//
// --rows is optional: [[game, id, name, icon], ...] of what the database holds,
// used to find old links that no longer load.
import { readFileSync, writeFileSync } from "node:fs";

const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; };
const OLD = "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/";
const NEW = "https://shared.fastly.steamstatic.com/community_assets/images/apps/";
const UA = { "user-agent": "launcher-tools" };

async function steamPage(app) {
	const html = await (await fetch(`https://steamcommunity.com/achievements/${app}?l=english`, { headers: UA })).text();
	// (the page carries its list as JSON inside a string, quotes escaped a few times over)
	const flat = html.replace(/\\+"/g, '"');
	const found = new Map();
	for (const m of flat.matchAll(/"api_name":"([^"]+)","name":"(.*?)","description":".*?","hidden":(?:true|false),"archived":(?:true|false),"icon_achieved":"([0-9a-f]{40}\.jpg)"/g)) {
		const name = m[2].replace(/\\+u([0-9a-f]{4})/gi, (x, code) => String.fromCharCode(parseInt(code, 16))).replace(/\\+/g, "");
		found.set(m[1], { api: m[1], name, url: `${NEW}${app}/${m[3]}` });
	}
	return [...found.values()];
}

const loads = async (url) => {
	for (let i = 0; i < 3; i++) {
		try { const r = await fetch(url, { method: "HEAD", headers: UA, signal: AbortSignal.timeout(25_000) }); if (r.ok) return true; if (r.status === 404) return false; } catch {}
	}
	return false;
};
async function inBatches(list, run) {
	const out = [];
	for (let i = 0; i < list.length; i += 12) out.push(...await Promise.all(list.slice(i, i + 12).map(run)));
	return out;
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

const balatro = await steamPage(2379780);
const brotato = await steamPage(1942280);
if (balatro.length < 31 || brotato.length < 100) throw new Error(`Steam's pages gave too few (${balatro.length}, ${brotato.length}); nothing written`);
const missing = (await inBatches([...balatro, ...brotato], async (a) => ((await loads(a.url)) ? null : a))).filter(Boolean);
if (missing.length) throw new Error(`${missing.length} new links don't load, e.g. ${missing[0].url}; nothing written`);

const rows = arg("--rows") ? JSON.parse(readFileSync(arg("--rows"), "utf8")) : [];
// every one of our Balatro and Brotato rows has to find its picture
for (const [game, id, name] of rows) {
	if (game === "balatro" && !balatro.some((a) => a.name.toLowerCase() === name.toLowerCase())) throw new Error(`no Steam picture for Balatro "${name}"`);
	if (game === "brotato" && !brotato.some((a) => a.api.toLowerCase() === id)) throw new Error(`no Steam picture for Brotato ${id}`);
}
const old = rows.filter((r) => r[3]?.startsWith(OLD));
const broken = (await inBatches(old, async (r) => ((await loads(r[3])) ? null : r))).filter(Boolean);
const moved = await inBatches(broken, async ([game, id, , icon]) => {
	const url = icon.replace(OLD, NEW);
	if (!(await loads(url))) throw new Error(`${game} ${id}: no working picture found`);
	return [game, id, url];
});

const out = [
	"-- 2026-11-29: achievement pictures (tools/achievement-icons.mjs). Only pictures change.",
	"-- Balatro (matched by name) and Brotato (by Steam id): Steam's own, linked.",
	...balatro.map((a) => `UPDATE achievements SET icon = ${q(a.url)} WHERE game = 'balatro' AND name = ${q(a.name)} COLLATE NOCASE;`),
	...brotato.map((a) => `UPDATE achievements SET icon = ${q(a.url)} WHERE game = 'brotato' AND id = ${q(a.api.toLowerCase())};`),
	"-- Links that stopped loading, at Steam's newer address.",
	...moved.map(([game, id, url]) => `UPDATE achievements SET icon = ${q(url)} WHERE game = ${q(game)} AND id = ${q(id)};`),
	"-- FNAF's achievements are the site's own (the games have none on Steam): each game's app icon.",
	...["fnaf1", "fnaf2", "fnaf3", "fnaf4", "fnaf4he", "fnafucn"].map((g) => `UPDATE achievements SET icon = '/launcher/logos/${g}-icon.webp' WHERE game = '${g}';`),
];
const file = arg("--out", "friends/migrate-52.sql");
writeFileSync(file, out.join("\n") + "\n");
console.log(`balatro ${balatro.length}, brotato ${brotato.length}, moved links ${moved.length} -> ${file}`);
