// Coverage: which tower models compile with every behaviour supported, and
// the behaviour types still missing (model.js's compileTower "unsupported").
//   node tools/btd6/coverage.mjs [towerRegex] [topN] [--primary]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const PACK = path.join(process.env.USERPROFILE || os.homedir(), ".mcweb/btd6/pack");
const PLAY = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../../web/games/btd6/play/js");
const PRIMARY = ["DartMonkey", "BoomerangMonkey", "BombShooter", "TackShooter", "IceMonkey", "GlueGunner", "SniperMonkey", "MonkeySub", "MonkeyBuccaneer", "MonkeyAce", "HeliPilot", "MortarMonkey", "DartlingGunner", "WizardMonkey", "SuperMonkey", "NinjaMonkey", "Alchemist", "Druid", "Mermonkey", "BananaFarm", "SpikeFactory", "MonkeyVillage", "EngineerMonkey", "BeastHandler", "Desperado"];
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const primary = process.argv.includes("--primary");
// compileTower isn't exported: a copy of model.js that exports it
const tmp = path.join(os.tmpdir(), `btd6-model-x-${process.pid}.mjs`);
fs.writeFileSync(tmp, fs.readFileSync(path.join(PLAY, "model.js"), "utf8").replace("function compileTower", "export function compileTower"));
const { ModelFile, compileTower } = await import(pathToFileURL(tmp));
fs.unlinkSync(tmp);
const core = JSON.parse(fs.readFileSync(path.join(PACK, "model/core.json"), "utf8"));
const ix = JSON.parse(fs.readFileSync(path.join(PACK, "index.json"), "utf8"));
const only = args[0] ? new RegExp(args[0]) : null;
const count = new Map();
let okAll = 0, allAll = 0;
for (const [base, entry] of Object.entries(core.r.towerFiles)) {
	if (only && !only.test(base)) continue;
	if (primary && !PRIMARY.includes(base)) continue;
	const f = new ModelFile(JSON.parse(fs.readFileSync(path.join(PACK, entry.file), "utf8")));
	let ok = 0, all = 0;
	const miss = new Map();
	for (const i of f.r.towers) {
		const tm = f.o[i];
		if (tm.isParagon || /Paragon/.test(tm.name || "")) continue;
		const t = compileTower(f, tm, { ix, displays: {} });
		all++;
		if (!t.unsupported.length) ok++;
		for (const u of t.unsupported) { count.set(u, (count.get(u) || 0) + 1); miss.set(u, (miss.get(u) || 0) + 1); }
	}
	okAll += ok; allAll += all;
	console.log(base.padEnd(22), `${ok}/${all}`.padEnd(7), [...miss].sort((a, b) => b[1] - a[1]).slice(0, +(process.env.TOPN || 6)).map(([k, v]) => `${k}:${v}`).join(" "));
}
console.log(`\nall: ${okAll}/${allAll}\nTOP:`);
console.log([...count].sort((a, b) => b[1] - a[1]).slice(0, +args[1] || 50).map(([k, v]) => `${v} ${k}`).join("\n"));
// --tiers 000,100,…: what those tier models of each tower still miss
if (process.argv.includes("--tiers")) {
	const want = process.argv[process.argv.indexOf("--tiers") + 1].split(",");
	for (const [base, entry] of Object.entries(core.r.towerFiles)) {
		if ((only && !only.test(base)) || (primary && !PRIMARY.includes(base))) continue;
		const f = new ModelFile(JSON.parse(fs.readFileSync(path.join(PACK, entry.file), "utf8")));
		for (const i of f.r.towers) {
			const tm = f.o[i], tiers = (f.get(tm.tiers) || [0, 0, 0]).join("");
			if (!want.includes(tiers)) continue;
			const t = compileTower(f, tm, { ix, displays: {} });
			if (t.unsupported.length) console.log(`${base}-${tiers}: ${t.unsupported.join(", ")}`);
		}
	}
}
