// Builds a PEAK game file (.peakgame) for the MC-Web page from the player's
// own copy of the game (Steam, Windows). Nothing of the game is downloaded,
// uploaded or kept anywhere but this PC. The game file is a private copy for
// the person who built it: never publish or host it.
//
//   node tools/peak/build.mjs [--game DIR] [--unity EXE] [--out FILE] [--home DIR] [--from STEP] [--to STEP] [--assetripper EXE] [--maps LIST]
//
// --game         the game folder (default: found from Steam)
// --unity        Unity 6000.3's Unity.exe (default: found in the usual places)
// --out          where the game file goes (default: Downloads\Peak_<build>.peakgame)
// --home         the private build folder (default: %USERPROFILE%\.mcweb\peak)
// --from / --to  steps: stage, export, maps, patch, build, pack
// --assetripper  AssetRipper 2.0.0's AssetRipper.GUI.Free.exe (default: <home>\tools\assetripper)
// --maps         which daily maps to build in, by number (default 193; each map is
//                about 0.5 GB in the build, and all 208 are 14 GB)
//
// --code-opt     Unity's wasm optimization (default BuildTimes = -O2 link; RuntimeSpeed
//                needs several GB more while Unity is still open)
//
// Memory: AssetRipper and Unity each need several GB; close games first. If
// Unity stops during the link, the build is finished without it (finish-bee.mjs).
import { spawn } from "node:child_process";
import fs from "node:fs";
import { finishFromBee } from "./scripts/finish-bee.mjs";
import { mergeMap } from "./scripts/merge-map.mjs";
import { planGameFile, writeGameFile } from "./scripts/game-file.mjs";
import { rip } from "./scripts/rip.mjs";
import { mapNodes, readBundle, sceneListPatches, writeBundle } from "./scripts/unityfs.mjs";
import { webpatch } from "./scripts/webpatch.mjs";
import os from "node:os";
import path from "node:path";

const STEPS = ["stage", "export", "maps", "patch", "build", "pack"];
const GAME_VERSION = "26542162"; // Steam build the edits were written against (version.txt: 3.1.0, 55f91cd1d)
// The newest build in patch-notes.json that needs a new game file.
const GAME_FILE_BUILD = 4;
const UNITY_VERSIONS = ["6000.3.15f1", "6000.3.21f1"];

const args = process.argv.slice(2);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const HOME = path.resolve(value("--home") || path.join(process.env.MCWEB_HOME || path.join(os.homedir(), ".mcweb"), "peak"));
const FROM = value("--from") || "stage";
const TO = value("--to") || "pack";
const MAPS = (value("--maps") || "193").split(",").map(Number);
if (MAPS.some((m) => !Number.isInteger(m) || m < 0)) fail("--maps: map numbers, e.g. 193 or 193,10");
if (!STEPS.includes(FROM) || !STEPS.includes(TO)) fail(`--from/--to must be one of: ${STEPS.join(", ")}`);

const say = (text) => console.log(`peak: ${text}`);
function fail(text) { console.error(`peak: ${text}`); process.exit(1); }
const exists = (p) => fs.existsSync(p);
const at = (...parts) => path.join(HOME, ...parts);
const STAGE = at("game");
const PROJECT = at("export", "ExportedProject");
const EXPORTED = path.join(PROJECT, "Assets", "Scripts", "Assembly-CSharp", "MapBundleService.cs");
const BUILD = at("build-web");

function run(program, argv, { log = null, quiet = false } = {}) {
	return new Promise((resolve, reject) => {
		const out = log ? fs.openSync(log, "a") : null;
		const child = spawn(program, argv, { cwd: HOME, stdio: ["ignore", out ?? (quiet ? "ignore" : "inherit"), out ?? (quiet ? "ignore" : "inherit")], windowsHide: true });
		child.on("error", (e) => { if (out) fs.closeSync(out); reject(e); });
		child.on("exit", (code) => {
			if (out) fs.closeSync(out);
			if (code === 0) resolve(); else reject(new Error(`${path.basename(program)} failed (exit ${code})${log ? `; see ${log}` : ""}`));
		});
	});
}

function steamLibraries() {
	const roots = [];
	for (const base of [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, "C:\\Program Files (x86)", "C:\\Program Files"]) {
		if (!base) continue;
		const steam = path.join(base, "Steam");
		if (!exists(steam) || roots.includes(steam)) continue;
		roots.push(steam);
		const vdf = path.join(steam, "steamapps", "libraryfolders.vdf");
		if (exists(vdf)) for (const m of fs.readFileSync(vdf, "utf8").matchAll(/"path"\s+"([^"]+)"/g)) {
			const lib = m[1].replace(/\\\\/g, "\\");
			if (!roots.includes(lib)) roots.push(lib);
		}
	}
	return roots;
}
function findGame() {
	const given = value("--game");
	const candidates = given ? [given] : steamLibraries().map((lib) => path.join(lib, "steamapps", "common", "PEAK"));
	for (const dir of candidates) if (exists(path.join(dir, "PEAK.exe")) && exists(path.join(dir, "PEAK_Data"))) return path.resolve(dir);
	fail(given ? `no PEAK.exe in ${given}` : "couldn't find PEAK in your Steam libraries. Install it from Steam, or pass --game \"<game folder>\".");
}
function findUnity() {
	const given = value("--unity");
	const programs = process.env.ProgramFiles || "C:\\Program Files";
	const candidates = given ? [given] : UNITY_VERSIONS.flatMap((v) => [
		path.join(programs, "Unity", "Hub", "Editor", v, "Editor", "Unity.exe"),
		path.join(programs, `Unity ${v}`, "Editor", "Unity.exe"),
	]);
	for (const exe of candidates) {
		if (!exists(exe)) continue;
		if (!exists(path.join(path.dirname(exe), "Data", "PlaybackEngines", "WebGLSupport"))) fail(`Unity at ${exe} has no Web support (Unity Hub → Installs → Add modules → Web Build Support).`);
		return exe;
	}
	fail(`Unity ${UNITY_VERSIONS.join(" or ")} with Web Build Support isn't installed (Unity Hub, free Personal license), or pass --unity.`);
}

// A copy of the game folder made of hard links (no extra disk space) without
// the map bundles, so AssetRipper reads the base game only (it holds
// everything it reads in memory).
function stage(game) {
	const maps = path.join("PEAK_Data", "StreamingAssets", "maps");
	fs.rmSync(STAGE, { recursive: true, force: true });
	let count = 0;
	const walk = (rel) => {
		fs.mkdirSync(path.join(STAGE, rel), { recursive: true });
		for (const entry of fs.readdirSync(path.join(game, rel), { withFileTypes: true })) {
			const child = path.join(rel, entry.name);
			if (entry.isDirectory()) { walk(child); continue; }
			if (rel === maps && /^levels/i.test(entry.name)) continue;
			link(path.join(game, child), path.join(STAGE, child));
			count++;
		}
	};
	walk("");
	say(`stage: ${count} files linked`);
}
function link(from, to) {
	try { fs.linkSync(from, to); } catch { fs.copyFileSync(from, to); }
}

const ASSETRIPPER = () => {
	const exe = value("--assetripper") || at("tools", "assetripper", "AssetRipper.GUI.Free.exe");
	if (!exists(exe)) fail(`no AssetRipper at ${exe} (AssetRipper 2.0.0, github.com/AssetRipper/AssetRipper; pass --assetripper)`);
	return exe;
};

async function exportProject() {
	if (exists(EXPORTED)) return say("export: already done");
	say("export: AssetRipper is reading the game (several minutes)…");
	await rip(ASSETRIPPER(), STAGE, at("export"), { log: at("logs", "assetripper.log"), say });
	if (!exists(EXPORTED)) fail(`the export has no game scripts; see ${at("logs", "assetripper.log")}`);
}

// The chosen daily maps: each map bundle (StreamingAssets/maps/levelsA-B)
// cut down to the chosen maps (unityfs.mjs), exported next to the game's
// scripts, then merged into the project as build scenes (merge-map.mjs).
async function addMaps(game, unity) {
	const dir = path.join(game, "PEAK_Data", "StreamingAssets", "maps");
	const bundles = fs.readdirSync(dir).map((name) => /^levels(\d+)-(\d+)\.assetbundle$/i.exec(name)).filter(Boolean)
		.map((m) => ({ file: path.join(dir, m[0]), from: Number(m[1]), to: Number(m[2]) }));
	const input = at("maps-in");
	fs.rmSync(input, { recursive: true, force: true });
	fs.mkdirSync(path.join(input, "Managed"), { recursive: true });
	for (const dll of fs.readdirSync(path.join(game, "PEAK_Data", "Managed"))) link(path.join(game, "PEAK_Data", "Managed", dll), path.join(input, "Managed", dll));
	for (const b of bundles) {
		const mine = MAPS.filter((m) => m >= b.from && m <= b.to);
		if (!mine.length) continue;
		const bundle = readBundle(b.file);
		const out = path.join(input, `levels${mine.join("_")}.assetbundle`);
		writeBundle(bundle, mapNodes(bundle, mine), out, sceneListPatches(bundle, mine));
		fs.closeSync(bundle.fd);
		say(`maps: cut ${path.basename(b.file)} to map ${mine.join(", ")} (${(fs.statSync(out).size / 2 ** 20).toFixed(0)} MB)`);
	}
	const missing = MAPS.filter((m) => !bundles.some((b) => m >= b.from && m <= b.to));
	if (missing.length) fail(`maps: no map bundle has map ${missing.join(", ")}`);
	say("maps: AssetRipper is reading the maps…");
	await rip(ASSETRIPPER(), input, at("export-map"), { log: at("logs", "assetripper-maps.log"), say });
	mergeMap(path.join(at("export-map"), "ExportedProject"), PROJECT, path.dirname(unity), MAPS, say);
	fs.rmSync(input, { recursive: true, force: true });
}

function patch(game, unity) {
	say(`patch: ${webpatch(PROJECT, game, path.dirname(unity), { crunch: args.includes("--crunch") })} changes`);
}

async function build(unity) {
	fs.mkdirSync(at("logs"), { recursive: true });
	const started = Date.now();
	const log = at("logs", `build-${started}.log`);
	say(`build: Unity is building the browser version (an hour or more the first time). Progress: ${log}`);
	fs.rmSync(BUILD, { recursive: true, force: true });
	// Light link (-O2) and 2 job threads: with map 193 a 16 GB PC runs out of
	// memory with Unity's full-speed link (--code-opt RuntimeSpeed for that).
	const codeOpt = value("--code-opt") || "BuildTimes";
	try {
		await run(unity, ["-batchmode", "-quit", "-nographics", "-job-worker-count", "2", "-projectPath", PROJECT, "-buildTarget", "WebGL", "-executeMethod", "MCWebBuild.Build", "-mcwebCodeOpt", codeOpt, "-mcwebOut", BUILD, "-logFile", log], { quiet: true });
	} catch (error) {
		say(`build: ${error.message}; finishing from Unity's build graph without the editor…`);
	}
	if (!exists(path.join(BUILD, "Build"))) {
		try { finishFromBee(PROJECT, path.dirname(unity), say, started); } catch (error) { fail(`${error.message}; see ${log}`); }
	}
	if (!exists(path.join(BUILD, "Build"))) fail(`Unity finished without a build; see ${log}`);
}

async function pack() {
	const plan = planGameFile({ build: BUILD, version: GAME_VERSION, buildInfo: { number: GAME_FILE_BUILD, maps: MAPS } });
	const out = path.resolve(value("--out") || path.join(os.homedir(), "Downloads", `Peak_${GAME_FILE_BUILD}.peakgame`));
	say(`pack: writing ${out}`);
	await writeGameFile(plan, fs.createWriteStream(out));
	say(`done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB). Load it on the PEAK page. Keep it private.`);
}

const step = (name) => STEPS.indexOf(name) >= STEPS.indexOf(FROM) && STEPS.indexOf(name) <= STEPS.indexOf(TO);
fs.mkdirSync(at("logs"), { recursive: true });
try {
	const game = findGame();
	const unity = step("maps") || step("patch") || step("build") ? findUnity() : null;
	if (step("stage")) stage(game);
	if (step("export")) await exportProject();
	if (step("maps")) await addMaps(game, unity);
	if (step("patch")) patch(game, unity);
	if (step("build")) await build(unity);
	if (step("pack")) await pack();
} catch (error) {
	fail(error?.message || String(error));
}
