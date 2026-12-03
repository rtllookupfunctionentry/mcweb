// Adds a new game to the site: its page (copied from the closest existing game and renamed), its
// catalog row (a D1 migration), its first patch note, its launcher art, and its entries in the
// launcher's lists (wire). Nothing here deploys anything or touches the live database.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT, exists, fail, readNotes, say, steamAppId, steamLibraries, walk, warn, writeConfig, writeNotes } from "./util.mjs";

// The page each engine starts from. Each of these pages is a finished, working game page.
export const TEMPLATES = {
	godot3: { from: "landlord", names: ["Luck be a Landlord"], file: "LuckBeALandlord", host: "LandlordHost", magic: "LANDLRD1", ext: "lbalgame", db: "LANDLORD_DB", dev: "TRAMPOLINE TALES" },
	godot4: { from: "domekeeper", names: ["Dome Keeper"], file: "DomeKeeper", host: "DomeKeeperHost", magic: "DOMEKPR1", ext: "dkgame", db: "DOMEKEEPER_DB", dev: "BIPPINBITS OR RAW FURY" },
	love: { from: "balatro", names: ["Balatro"], file: "Balatro", host: "BalatroHost", magic: "BALATRO1", ext: "balatrogame", db: "BALATRO_DB", dev: "LOCALTHUNK OR PLAYSTACK" },
	html: { from: "cookieclicker", names: ["Cookie Clicker"], file: "CookieClicker", host: "CookieClickerHost", magic: "COOKIE01", ext: "ccgame", db: null, dev: "ORTEIL OR DASHNET", extra: [["mcweb-cc-", "mcweb-__ID__-"]] },
	flash: { from: "henrystickmin", names: ["The Henry Stickmin Collection", "Henry Stickmin"], file: "HenryStickmin", host: "HenryStickminHost", magic: "HENRY001", ext: "hsgame", db: "HENRYSTICKMIN_DB", dev: "PUFFBALLSUNITED OR INNERSLOTH", extra: [['e.path === "Henry.swf"', 'e.path === "game.json"'], ["mcweb-hs-", "mcweb-__ID__-"]] },
	unity: { from: "gettingoverit", names: ["Getting Over It with Bennett Foddy", "Getting Over It"], file: "GettingOverIt", host: "GoiHost", magic: "GOIGAME1", ext: "goigame", db: null, dev: "BENNETT FODDY" },
};
export const templateFor = (det) => det.engine === "godot3" ? "godot3" : det.engine === "godot4" ? "godot4" : det.engine === "love" ? "love"
	: det.route === "html" ? "html" : det.route === "flash" ? "flash" : det.route === "unity" ? "unity" : null;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function renameText(text, t, g) {
	const pairs = [
		[`NOT AN OFFICIAL ${t.names[t.names.length - 1].toUpperCase()} PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH ${t.dev}.`, `NOT AN OFFICIAL ${g.name.toUpperCase()} PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH ${(g.developer || "ITS MAKERS").toUpperCase()}.`],
		...(t.extra || []).map(([a, b]) => [a, b.replaceAll("__ID__", g.id)]),
		...t.names.flatMap((n) => [[n.toUpperCase(), g.name.toUpperCase()], [n, g.name]]),
		[t.host, g.host], [t.magic, g.magic], [`.${t.ext}`, `.${g.ext}`], [t.ext, g.ext],
		...(t.db ? [[t.db, g.dbVar]] : []),
		[t.file, g.file],
		[t.from, g.id],
	];
	// File names ("Cookie Clicker_<build>") use the no-spaces form.
	pairs.unshift(...t.names.map((n) => [`${n}_`, `${g.file}_`]));
	// One pass, longest first, so a replacement is never renamed again (".ccgame" -> ".mygamegame" must not
	// then have its "ccgame" replaced a second time).
	const map = new Map();
	for (const [a, b] of pairs) if (!map.has(a)) map.set(a, b);
	const re = new RegExp([...map.keys()].sort((x, y) => y.length - x.length).map(esc).join("|"), "g");
	return text.replace(re, (m) => map.get(m));
}

export function newGame(det, opts) {
	const key = templateFor(det);
	if (!key) fail(`no page template for ${det.label}. Make the page by hand from the closest game in web/games/ (guide: Adding a game by hand).`);
	const t = TEMPLATES[key];
	const g = opts;
	const pageDir = path.join(ROOT, "web", "games", g.id);
	if (exists(pageDir) && !opts.force) fail(`web/games/${g.id} already exists (use --force to make it again)`);

	// 1. The page.
	const src = path.join(ROOT, "web", "games", t.from);
	for (const f of walk(src)) {
		const rel = f.rel.split("/").map((p) => p.replaceAll(t.from, g.id)).join("/");
		const dst = path.join(pageDir, ...rel.split("/"));
		fs.mkdirSync(path.dirname(dst), { recursive: true });
		if (/\.(html|js|css|json|txt)$/.test(f.rel)) fs.writeFileSync(dst, renameText(fs.readFileSync(f.full, "utf8"), t, g));
		else fs.copyFileSync(f.full, dst);
	}
	if (key === "flash") {
		const main = fs.readFileSync(path.join(ROOT, "tools", "porting", "templates", "flash", "main.js"), "utf8");
		fs.writeFileSync(path.join(pageDir, "play", "main.js"), main.replaceAll("__HOST__", g.host).replaceAll("__ID__", g.id));
	}
	say(`page: web/games/${g.id}/ (from ${t.from})`);
	// What still describes the old game: listed for a human to rewrite.
	const left = [];
	const words = [t.from, ...t.names, t.file].map((w) => new RegExp(esc(w), "i"));
	for (const f of walk(pageDir)) {
		if (!/\.(html|js|css)$/.test(f.rel)) continue;
		fs.readFileSync(f.full, "utf8").split(/\r?\n/).forEach((line, i) => { if (words.some((w) => w.test(line))) left.push(`web/games/${g.id}/${f.rel}:${i + 1}: ${line.trim().slice(0, 140)}`); });
	}

	// 2. Its settings and builder.
	writeConfig({ id: g.id, name: g.name, developer: g.developer || "", engine: det.engine, route: det.route, template: key, game: det.dir, main: det.main || null,
		pck: det.pck || null, exe: det.exe || null, ext: g.ext, magic: g.magic, dbVar: g.dbVar, host: g.host, file: g.file, appid: g.appid || null, created: new Date().toLocaleDateString("en-CA") });
	fs.writeFileSync(path.join(ROOT, "tools", g.id, "build.mjs"), `// Builds the ${g.name} game file from your own copy of the game.
//   node tools/${g.id}/build.mjs [--game DIR] [--out FILE]   (more options: node tools/porting/port.mjs help)
// Settings: tools/${g.id}/port.json. Made by tools/porting (${det.label}).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const port = fileURLToPath(new URL("../porting/port.mjs", import.meta.url));
const r = spawnSync(process.execPath, [port, "build", ${JSON.stringify(g.id)}, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(r.status ?? 1);
`);
	say(`builder: tools/${g.id}/build.mjs + tools/${g.id}/port.json`);

	// 3. The catalog row (applied to the real database only when you run it: see the guide).
	const mig = path.join(ROOT, "friends");
	// Making the page again (--force) reuses the game's own migration instead of adding another.
	const mine = fs.readdirSync(mig).find((f) => /^migrate-\d+\.sql$/.test(f) && fs.readFileSync(path.join(mig, f), "utf8").includes(`(made by tools/porting).`) && fs.readFileSync(path.join(mig, f), "utf8").includes(`VALUES ('${g.id}',`));
	const n = mine ? +mine.match(/\d+/)[0] : Math.max(...fs.readdirSync(mig).map((f) => +(f.match(/^migrate-(\d+)\.sql$/)?.[1] || 0))) + 1;
	const sort = Math.max(0, ...fs.readdirSync(mig).flatMap((f) => [...fs.readFileSync(path.join(mig, f), "utf8").matchAll(/'live', [01], (\d+),/g)].map((m) => +m[1]))) + 1;
	const sql = (s) => `'${String(s).replace(/'/g, "''")}'`;
	fs.writeFileSync(path.join(mig, `migrate-${n}.sql`), `-- ${new Date().toLocaleDateString("en-CA")}: ${g.name} (made by tools/porting).
-- open_to_all 0: only admins and people you give access to see it until you open it to everyone
-- (Admin > Game library, or: UPDATE games SET open_to_all = 1 WHERE id = '${g.id}';)
INSERT OR IGNORE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag)
  VALUES (${sql(g.id)}, ${sql(g.name)}, ${sql(g.tagline)}, '/games/${g.id}/', ${sql(g.id)}, 'live', 0, ${sort}, ${Date.now()}, NULL);
`);
	say(`catalog: friends/migrate-${n}.sql (not applied yet)`);

	// 4. The first patch note (build 1, needs a game file).
	const notes = readNotes();
	notes.games[g.id] ||= [];
	if (!notes.games[g.id].length) {
		notes.games[g.id].unshift({ build: 1, date: new Date().toLocaleDateString("en-CA"), title: `${g.name} is here`, newGameFile: true,
			changes: [`${g.name} runs in the browser (${det.label}), from a game file you build from your own copy of the game.`] });
		writeNotes(notes);
		say("patch note: build 1 added to patch-notes.json (edit its text before you sync)");
	}

	// 5. Art and 6. launcher lists.
	art(g);
	return { left, migration: `friends/migrate-${n}.sql` };
}

// ---- launcher art from Steam's own cache (header, capsule, hero, logo) ----
export function art(g) {
	const out = { hero: path.join(ROOT, "web", "launcher", "art", `${g.id}-hero.webp`), capsule: path.join(ROOT, "web", "launcher", "art", `${g.id}-capsule.webp`),
		logo: path.join(ROOT, "web", "launcher", "logos", `${g.id}.webp`), logoPng: path.join(ROOT, "web", "launcher", "logos", `${g.id}.png`),
		icon: path.join(ROOT, "web", "launcher", "logos", `${g.id}-icon.webp`), iconPng: path.join(ROOT, "web", "launcher", "logos", `${g.id}-icon.png`) };
	const cacheDir = g.appid && steamLibraries().map((l) => path.join(l, "appcache", "librarycache", String(g.appid))).find(exists);
	const files = cacheDir ? walk(cacheDir) : [];
	const find = (re) => files.filter((f) => re.test(f.rel.toLowerCase())).sort((a, b) => fs.statSync(b.full).size - fs.statSync(a.full).size)[0]?.full;
	const picks = { hero: find(/library_hero\.(jpg|png)$/), capsule: find(/library_600x900(_2x)?\.(jpg|png)$/) || find(/library_capsule/), logo: find(/logo\.(png)$/), icon: find(/^[0-9a-f]{40}\.jpg$/) };
	const ffmpeg = (() => { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();
	const conv = (from, to, scale) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", from, ...(scale ? ["-vf", scale] : []), ...(to.endsWith(".webp") ? ["-c:v", "libwebp", "-quality", "86"] : []), to]);
	const made = [];
	if (ffmpeg) {
		try {
			if (picks.hero && !exists(out.hero)) { conv(picks.hero, out.hero, "scale=1600:-2"); made.push("hero"); }
			if (picks.capsule && !exists(out.capsule)) { conv(picks.capsule, out.capsule, "scale=600:900"); made.push("capsule"); }
			if (picks.logo && !exists(out.logo)) { conv(picks.logo, out.logo, "scale='min(640,iw)':-2"); conv(picks.logo, out.logoPng, "scale='min(640,iw)':-2"); made.push("logo"); }
			if (picks.icon && !exists(out.icon)) { conv(picks.icon, out.icon, "scale=256:256"); conv(picks.icon, out.iconPng, "scale=256:256"); made.push("icon"); }
		} catch (e) { warn(`art: ffmpeg failed (${e.message.split("\n")[0]})`); }
	}
	const missing = Object.entries({ hero: out.hero, capsule: out.capsule, logo: out.logo, icon: out.icon }).filter(([, p]) => !exists(p)).map(([k]) => k);
	if (made.length) say(`art: made ${made.join(", ")} from Steam's library cache`);
	if (missing.length) warn(`art still missing: ${missing.join(", ")}. Sizes: hero 1600x517 webp, capsule 600x900 webp, logo 640 wide png+webp (transparent), icon 256x256 png+webp. Put them in web/launcher/art/ and web/launcher/logos/ named ${g.id}-hero.webp, ${g.id}-capsule.webp, ${g.id}.png/.webp, ${g.id}-icon.png/.webp.${g.appid ? "" : " (Pass --appid N to pull them from Steam's cache.)"}`);
}

// ---- the launcher's lists: each new entry goes right after Luck be a Landlord's ----
// Every list a game must be in, found by the entry the landlord game has there. Dry run unless apply.
export function wire(g, { apply = false } = {}) {
	const J = JSON.stringify;
	const edits = [
		["web/launcher/launcher.js", /(\blandlord: "#[0-9a-fA-F]{6}",)/, (m) => `${m} ${g.id}: ${J(g.color)},`],
		["web/launcher/launcher.js", /(const ART_PICS = new Set\(\[[^\]]*"landlord",)/, (m) => `${m} ${J(g.id)},`],
		["web/launcher/launcher.js", /(const NAMED_COVERS = new Set\(\[[^\]]*"landlord",)/, (m) => `${m} ${J(g.id)},`],
		["web/launcher/launcher.js", /(\blandlord: "\.lbalgame",)/, (m) => `${m} ${g.id}: ${J("." + g.ext)},`],
		["web/launcher/launcher.js", /(\n(\s*)landlord: "A slot machine[^\n]*\n)/, (m, _a, ind) => `${m}${ind}${g.id}: ${J(g.about)},\n`],
		["web/launcher/launcher.js", /(\n(\s*)landlord: "NOT AN OFFICIAL[^\n]*\n)/, (m, _a, ind) => `${m}${ind}${g.id}: ${J(`NOT AN OFFICIAL ${g.name.toUpperCase()} PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH ${(g.developer || "ITS MAKERS").toUpperCase()}.`)},\n`],
		["web/launcher/loading.js", /(\blandlord: "Luck be a Landlord",)/, (m) => `${m} ${g.id}: ${J(g.name)},`],
		["web/launcher/builds.js", /(\n(\s*)landlord: \(\) => unpacked\([^\n]*\n)/, (m, _a, ind) => `${m}${ind}${g.id}: () => unpacked(${J(g.id + "-meta")}, ${J(`/games/${g.id}/__install.json`)}, 1),\n`],
		["web/launcher/builds.js", /(\n(\s*)landlord: "Download the new game file[^\n]*\n)/, (m, _a, ind) => `${m}${ind}${g.id}: "Download the new game file from the Downloads folder on Google Drive, then load it with LOAD GAME FILE. Your saves stay.",\n`],
		["web/social/core.js", /(\n(\s*)"landlord": "[^\n]*\n)/, (m, _a, ind) => `${m}${ind}${J(g.id)}: ${J(g.tagline)},\n`],
		["web/social/ui.js", /(const ICON_ART = new Set\(\[[^\]]*"landlord",)/, (m) => `${m} ${J(g.id)},`],
		["web/games/space.js", /(\["landlord", "Luck be a Landlord"\],)/, (m) => `${m} [${J(g.id)}, ${J(g.name)}],`],
		["web/site.css", /\.landlord-locked, /g, () => `.landlord-locked, .${g.id}-locked, `],
		["tools/stage-site.mjs", /(\n\t\["web\/games\/landlord\/play\/index\.html", "games\/landlord\/play\/index\.html"\],)/, (m) => `${m}\n\t["web/games/${g.id}/index.html", "games/${g.id}/index.html"],\n\t["web/games/${g.id}/play/index.html", "games/${g.id}/play/index.html"],`],
		["tools/stage-site.mjs", /(\n\t\["web\/launcher\/logos\/landlord-icon\.webp", "launcher\/logos\/landlord-icon\.webp"\],)/, (m) => `${m}\n${["", "-icon"].flatMap((s) => ["png", "webp"].map((x) => `\t["web/launcher/logos/${g.id}${s}.${x}", "launcher/logos/${g.id}${s}.${x}"],`)).join("\n")}`],
		["tools/stage-site.mjs", /("games\/landlord", "games\/landlord\/play",)/, (m) => `${m} "games/${g.id}", "games/${g.id}/play",`],
		["tools/stage-site.mjs", /(const ROUTES_UNLISTED = \[[^\]]*"games\/landlord",)/, (m) => `${m} "games/${g.id}",`],
	];
	if (g.hosted) edits.push(["tools/host-files.mjs", /(\n\s*landlord: \{ dir: "", match: [^\n]*\n)/, (m) => `${m}  ${g.id}: { dir: ${J(g.driveFolder || "")}, match: /^${g.file}_(\\d+)\\.${g.ext}$/i },\n`]);
	const results = [];
	const texts = new Map();
	for (const [file, re, make] of edits) {
		const full = path.join(ROOT, file);
		let text = texts.get(file) ?? fs.readFileSync(full, "utf8");
		let found = false, already = false;
		// Every edit adds text right after the landlord entry it matched; adding it twice is skipped.
		text = text.replace(re, (...a) => {
			found = true;
			const rep = make(...a);
			const added = rep.slice(a[0].length).trim();
			const offset = a.find((x, i) => i > 0 && typeof x === "number");
			// The game's own key ("mygame:", "\"mygame\"", ".mygame-locked") right after Landlord's = already added,
			// even when the value (tagline, colour) has changed since.
			const key = added.match(/^[^:,]+/)?.[0] || added;
			if (added && text.slice(offset + a[0].length).trimStart().startsWith(key)) { already = true; return a[0]; }
			return rep;
		});
		results.push(!found ? ["MISSING", file, `couldn't find Luck be a Landlord's entry (${re.source.slice(0, 50)}...): add ${g.id} by hand`] : already ? ["skip", file, "already there"] : ["ok", file, ""]);
		texts.set(file, text);
	}
	if (apply) for (const [file, text] of texts) fs.writeFileSync(path.join(ROOT, file), text);
	return results;
}
