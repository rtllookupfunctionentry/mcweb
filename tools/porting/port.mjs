#!/usr/bin/env node
// MC-Web porting toolkit: bring a PC game you own to the site.
//   node tools/porting/port.mjs help
// The full guide: tools/porting/README.md (for you) and docs/PORTING-GUIDE.md (everything, for AI and people).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { detect } from "./lib/detect.mjs";
import { addNote, release } from "./lib/release.mjs";
import { newGame, templateFor, wire, art } from "./lib/scaffold.mjs";
import { DOWNLOADS, ROOT, Stop, exists, fail, gameFileBuild, isId, magicFor, parseArgs, pascal, readConfig, say, setTag, steamAppId, warn, writeConfig, writeGameFile } from "./lib/util.mjs";

const HELP = `MC-Web porting toolkit

  node tools/porting/port.mjs detect "<game folder or file>"
      What engine the game uses, and how it can come to the site.

  node tools/porting/port.mjs new "<game folder>" --id <id> --name "<Name>" [options]
      Adds the game to the site: page, builder, catalog row, first patch note, art, launcher lists.
      --id          short lowercase name, letters/digits only (e.g. hollowknight)
      --name        the game's name as players see it
      --developer   who made it (for the "not official" line)
      --tagline     one short line for the library (<= 120 characters)
      --about       2-3 sentences for the game's info panel
      --color       the game's colour, like "#2c6e49" (tiles and loading)
      --ext         game file ending without the dot (default: <id>game)
      --appid       Steam app id (found by itself for Steam games): pulls the launcher art from Steam
      --hosted      ONLY if the makers gave you written permission to share the game file
      --drive-folder  subfolder in Google Drive\\Downloads for this game (e.g. "FNAF Collection")
      --force       make the page again even if it exists

  node tools/porting/port.mjs build <id> [--game DIR] [--out FILE] [--from STEP] [--to STEP] [--unity EXE]
      Builds the game file (into Downloads as <File>_<build>.<ext>).

  node tools/porting/port.mjs note <id> --title "..." --change "..." [--change "..."] [--new-file true|false|optional|recommended]
      Adds a patch note (the next build number). Build the new file after a new-file note.

  node tools/porting/port.mjs release <id> [--drive] [--catalog] [--notes] [--host] [--deploy] [--file F]
      --drive    copy the newest game file to Google Drive (removes that game's older file there)
      --catalog  add the game to the live database (first release only)
      --notes    check + sync patch notes to the live site
      --host     upload the file to the site's storage (licensed games only)
      --deploy   deploy the site to both addresses

  node tools/porting/port.mjs wire <id> [--apply]      launcher lists only (dry run without --apply)
  node tools/porting/port.mjs art <id>                 launcher art only (from Steam's cache)
`;

const BUILDERS = { godot: "./lib/engines/godot.mjs", love: "./lib/engines/love.mjs", html: "./lib/engines/html.mjs", flash: "./lib/engines/flash.mjs", unity: "./lib/engines/unity.mjs" };

function printDetect(det) {
	const v = { auto: "AUTOMATIC: port.mjs builds it", semi: "PARTLY AUTOMATIC: port.mjs does the main steps, some fixes by hand", manual: "A PORTING PROJECT: see the guide section", rebuild: "REBUILD ONLY: code can't be translated", no: "NO BROWSER ROUTE (stream it instead)" }[det.verdict];
	console.log(`\n  Engine:  ${det.label}`);
	console.log(`  Verdict: ${v}`);
	if (det.route) console.log(`  Route:   ${det.route}  (docs/PORTING-GUIDE.md, engine section)`);
	for (const e of (det.evidence || []).filter(Boolean)) console.log(`  Found:   ${e}`);
	for (const n of det.notes || []) console.log(`  - ${n}`);
	console.log("");
}

export async function main(argv = process.argv.slice(2), options) {
	const [cmd, ...rest] = argv;
	const a = options || parseArgs(rest);
	if (!cmd || cmd === "help" || a.help) return console.log(HELP);

	if (cmd === "detect") {
		if (!a._[0]) fail('give a game folder: node tools/porting/port.mjs detect "C:\\...\\steamapps\\common\\Game"');
		const det = detect(a._[0]);
		printDetect(det);
		const app = steamAppId(det.dir);
		if (app) console.log(`  Steam:   ${app.name} (app ${app.appid}, build ${app.buildid})\n`);
		return;
	}

	if (cmd === "new") {
		const dir = a._[0];
		if (!dir) fail("give the game folder first");
		if (!isId(a.id || "")) fail("--id must be 2-24 lowercase letters/digits, starting with a letter (e.g. --id hollowknight)");
		if (!a.name) fail('--name "Game Name" is needed');
		if (exists(path.join(ROOT, "web", "games", a.id)) && !a.force) fail(`the site already has web/games/${a.id}`);
		const det = detect(dir);
		printDetect(det);
		if (!templateFor(det)) fail(`${det.label} has no automatic page. Follow the guide section for ${det.route}.`);
		if (det.verdict === "no") fail("this game has no browser route");
		setTag(a.id);
		const app = a.appid ? { appid: a.appid } : steamAppId(det.dir);
		const g = {
			id: a.id, name: a.name, developer: a.developer || "", tagline: (a.tagline || `${a.name}, from your own copy.`).slice(0, 120),
			about: a.about || `${a.name} in your browser, built from your own copy of the game.`, color: /^#[0-9a-f]{6}$/i.test(a.color || "") ? a.color : "#3a4a5c",
			ext: (a.ext || `${a.id}game`).replace(/^\./, "").toLowerCase(), magic: magicFor(a.id), dbVar: `${a.id.toUpperCase()}_DB`, host: `${pascal(a.name)}Host`,
			file: pascal(a.name), appid: app?.appid || null, hosted: !!a.hosted, force: !!a.force,
			driveFolder: a["drive-folder"] || "",
		};
		const { left, migration } = newGame(det, g);
		const cfg = readConfig(a.id);
		Object.assign(cfg, { migration, hosted: g.hosted, driveFolder: a["drive-folder"] || "", color: g.color, tagline: g.tagline });
		writeConfig(cfg);
		const results = wire(g, { apply: true });
		for (const [s, f, why] of results) if (s !== "ok") warn(`wire ${s}: ${f} ${why}`);
		say(`launcher lists: ${results.filter((r) => r[0] === "ok").length} entries added`);
		console.log(`\nStill to do by hand (the guide, "After port.mjs new", says how):`);
		console.log(`  1. Rewrite the text that still talks about the template game (${left.length} lines):`);
		for (const l of left.slice(0, 60)) console.log(`     ${l}`);
		if (left.length > 60) console.log(`     ... and ${left.length - 60} more`);
		console.log(`  2. Check the art in web/launcher/art and web/launcher/logos.`);
		console.log(`  3. Build: node tools/${a.id}/build.mjs`);
		console.log(`  4. Test locally (guide: Testing), then release: node tools/porting/port.mjs release ${a.id} --drive --catalog --notes --deploy\n`);
		return { left, migration, results };
	}

	const id = a._[0];
	if (!id) fail(`give the game id: node tools/porting/port.mjs ${cmd} <id>`);
	const cfg = readConfig(id);
	setTag(id);

	if (cmd === "build") {
		if (a.game) cfg.game = path.resolve(a.game);
		if (a.unity) cfg.unity = path.resolve(a.unity);
		if (!exists(cfg.game)) fail(`the game folder ${cfg.game} isn't there: pass --game "C:\\path\\to\\the game"`);
		const det = detect(cfg.main && cfg.route === "flash" ? cfg.main : cfg.game);
		if (cfg.pck && exists(cfg.pck)) det.pck = cfg.pck;
		const mod = BUILDERS[det.route === "godot" ? "godot" : det.route];
		if (!mod) fail(`no automatic builder for ${det.label}; see the guide`);
		const { build } = await import(mod);
		const number = gameFileBuild(id);
		const res = await build(cfg, det, { from: a.from || "tools", to: a.to || "pack", keepFeatures: !!a["keep-features"] });
		if (!res) return say(`stopped after --to ${a.to}`);
		const out = path.resolve(a.out || path.join(DOWNLOADS, `${cfg.file}_${number}.${cfg.ext}`));
		say(`packing ${res.entries.length} files into ${out} ...`);
		const { size } = await writeGameFile({ out, magic: cfg.magic, game: id, build: number, version: res.version, entries: res.entries });
		say(`done: ${out} (${(size / 1048576).toFixed(0)} MB). Load it on the ${cfg.name} page with LOAD GAME FILE.`);
		if (size > 1.5 * 1073741824) warn("over 1.5 GB: Chromebooks with 4 GB of RAM will struggle (guide: Chromebooks).");
		return;
	}
	if (cmd === "note") {
		const changes = rest.reduce((acc, v, i) => (rest[i - 1] === "--change" ? [...acc, v] : acc), []);
		addNote(cfg, { title: a.title, changes, newFile: a["new-file"] });
		return;
	}
	if (cmd === "release") return release(cfg, a);
	if (cmd === "wire") {
		const results = wire({ ...cfg, color: cfg.color || "#3a4a5c", tagline: cfg.tagline || `${cfg.name}, from your own copy.`, about: cfg.about || `${cfg.name} in your browser, built from your own copy of the game.` }, { apply: !!a.apply });
		for (const [s, f, why] of results) console.log(`  ${s.padEnd(7)} ${f} ${why}`);
		if (!a.apply) console.log("\n  (dry run: add --apply to write these)");
		return;
	}
	if (cmd === "art") return art(cfg);
	fail(`unknown command "${cmd}" (try: node tools/porting/port.mjs help)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch((e) => {
	if (e instanceof Stop) { console.error(`\nport: ${e.message}`); process.exit(1); }
	console.error(e);
	process.exit(1);
});
