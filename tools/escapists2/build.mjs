// Builds a The Escapists 2 game file (.e2game) for the MC-Web page from the
// player's own copy of the game (Steam, Windows). Nothing of the game is
// downloaded, uploaded or kept anywhere but this PC. The game file is a
// private copy for the person who built it: never publish or host it.
//
//   node tools/escapists2/build.mjs [--game DIR] [--unity EXE] [--out FILE] [--home DIR] [--from STEP] [--to STEP] [--assetripper EXE] [--dlc LIST]
//
// --game         the game folder (default: found from Steam)
// --unity        Unity 2021.3.45f1's Unity.exe (default: found in the usual places)
// --out          where the game file goes (default: Downloads\Escapists2_<build>.e2game)
// --home         the private build folder (default: %USERPROFILE%\.mcweb\escapists2)
// --from / --to  steps: export, patch, build, pack
// --assetripper  AssetRipper 2.0.0's AssetRipper.GUI.Free.exe (default: <home>\tools\assetripper)
// --player-only  rebuild only the game code and scenes, keeping the bundles (code fixes)
// --dlc          paid DLC you own, comma separated (DLC01,DLC02,DLC04,DLC05); default none.
//                The free DLC prisons are always in.
//
// No sound: the browser version is silent (the 1.1 GB of Wwise sound banks
// are left out).
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { webpatch } from "./scripts/webpatch.mjs";
import { planGameFile, writeGameFile } from "./scripts/game-file.mjs";

const STEPS = ["export", "patch", "build", "pack"];
const GAME_VERSION = "5292929"; // Steam build the edits were written against
// The newest build in patch-notes.json that needs a new game file.
const GAME_FILE_BUILD = 3;
const UNITY_VERSION = "2021.3.45f1";
// Paid DLC and the bundle each one adds (the free DLC, dlc03/dlc06, is always in).
const PAID_DLC = { DLC01: "dictator_prison", DLC02: "halloween_prison", DLC04: "dlc04_prison", DLC05: "dlc05_prison" };
const EXPORT_SETTINGS = {
	BundledAssetsExportMode: "DirectExport", ScriptContentLevel: "Level2", AudioExportFormat: "Default", ImageExportFormat: "Png",
	LightmapTextureExportFormat: "Yaml", SpriteExportMode: "Yaml", ShaderExportMode: "Decompile", TextExportMode: "Parse",
	ScriptLanguageVersion: "AutoSafe", ScriptExportMode: "Hybrid", PreferOriginalTextureExtension: "on",
	DefaultVersion: "0.0.0a0", TargetVersion: "0.0.0a0",
};

const args = process.argv.slice(2);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const HOME = path.resolve(value("--home") || path.join(process.env.MCWEB_HOME || path.join(os.homedir(), ".mcweb"), "escapists2"));
const FROM = value("--from") || "export";
const TO = value("--to") || "pack";
const OWNED = (value("--dlc") || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
for (const d of OWNED) if (!PAID_DLC[d]) fail(`--dlc: unknown DLC ${d} (use ${Object.keys(PAID_DLC).join(", ")})`);
if (!STEPS.includes(FROM) || !STEPS.includes(TO)) fail(`--from/--to must be one of: ${STEPS.join(", ")}`);

const say = (text) => console.log(`escapists2: ${text}`);
function fail(text) { console.error(`escapists2: ${text}`); process.exit(1); }
const exists = (p) => fs.existsSync(p);
const at = (...parts) => path.join(HOME, ...parts);
const PROJECT = at("export", "ExportedProject");
const EXPORTED = path.join(PROJECT, "Assets", "Scripts", "Assembly-CSharp", "AssetManager.cs");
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
	const candidates = given ? [given] : steamLibraries().map((lib) => path.join(lib, "steamapps", "common", "The Escapists 2"));
	for (const dir of candidates) if (exists(path.join(dir, "TheEscapists2.exe")) && exists(path.join(dir, "TheEscapists2_Data"))) return path.resolve(dir);
	fail(given ? `no TheEscapists2.exe in ${given}` : "couldn't find The Escapists 2 in your Steam libraries. Install it from Steam, or pass --game \"<game folder>\".");
}
function findUnity() {
	const given = value("--unity");
	const programs = process.env.ProgramFiles || "C:\\Program Files";
	const candidates = given ? [given] : [
		path.join(programs, "Unity", "Hub", "Editor", UNITY_VERSION, "Editor", "Unity.exe"),
		path.join(programs, `Unity ${UNITY_VERSION}`, "Editor", "Unity.exe"),
	];
	for (const exe of candidates) {
		if (!exists(exe)) continue;
		if (!exists(path.join(path.dirname(exe), "Data", "PlaybackEngines", "WebGLSupport"))) fail(`Unity at ${exe} has no WebGL support (Unity Hub → Installs → ${UNITY_VERSION} → Add modules → WebGL Build Support).`);
		return exe;
	}
	fail(`Unity ${UNITY_VERSION} with WebGL Build Support isn't installed (Unity Hub, free Personal license), or pass --unity.`);
}

function post(port, route, form) {
	const body = new URLSearchParams(form).toString();
	return new Promise((resolve, reject) => {
		const req = http.request({ host: "127.0.0.1", port, path: route, method: "POST", timeout: 0,
			headers: { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) } }, (res) => {
			res.resume();
			res.on("end", () => (res.statusCode < 400 ? resolve() : reject(new Error(`AssetRipper ${route}: HTTP ${res.statusCode}`))));
		});
		req.on("error", reject);
		req.end(body);
	});
}

async function exportProject(game) {
	if (exists(EXPORTED)) return say("export: already done");
	const exe = value("--assetripper") || at("tools", "assetripper", "AssetRipper.GUI.Free.exe");
	if (!exists(exe)) fail(`no AssetRipper at ${exe} (AssetRipper 2.0.0, github.com/AssetRipper/AssetRipper; pass --assetripper)`);
	fs.rmSync(at("export"), { recursive: true, force: true });
	const port = 18000 + Math.floor(Math.random() * 2000);
	say("export: AssetRipper is reading the game (about 40 minutes)…");
	const child = spawn(exe, ["--headless", "--port", String(port), "--log", "--log-path", at("assetripper.log")], { stdio: "ignore", windowsHide: true });
	try {
		for (let i = 0; ; i++) {
			try { await post(port, "/Settings/Update", EXPORT_SETTINGS); break; } catch (e) {
				if (i > 120) throw new Error(`AssetRipper didn't start: ${e.message}`);
				await new Promise((r) => setTimeout(r, 500));
			}
		}
		await post(port, "/LoadFolder", { path: game });
		await post(port, "/Export/UnityProject", { path: at("export") });
	} finally {
		child.kill();
	}
	if (!exists(EXPORTED)) fail(`the export has no game scripts; see ${at("assetripper.log")}`);
}

// The game's bundles (from its own manifests), minus paid DLC not owned.
function bundleList(game) {
	const dir = path.join(game, "TheEscapists2_Data", "StreamingAssets", "Windows", "AssetBundles");
	const skip = new Set(Object.entries(PAID_DLC).filter(([id]) => !OWNED.includes(id)).map(([, b]) => b));
	const lines = [];
	for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".manifest") && f !== "AssetBundles.manifest")) {
		const bundle = name.slice(0, -".manifest".length);
		if (skip.has(bundle)) continue;
		const text = fs.readFileSync(path.join(dir, name), "utf8");
		const assets = (text.split("Assets:")[1] || "").split("Dependencies:")[0];
		for (const m of assets.matchAll(/^- (.+)$/gm)) lines.push(`${bundle}\t${m[1].trim()}`);
	}
	return lines.join("\n") + "\n";
}

async function patch(game) {
	say(`patch: ${webpatch(PROJECT)} changes`);
	fs.writeFileSync(path.join(PROJECT, "Assets", "MCWeb", "Editor", "bundles.txt"), bundleList(game));
	say(`patch: bundles${OWNED.length ? ` (with ${OWNED.join(", ")})` : " (free DLC only)"}`);
}

async function build(unity) {
	fs.mkdirSync(at("logs"), { recursive: true });
	const log = at("logs", `build-${Date.now()}.log`);
	say(`build: Unity is building the browser version (an hour or more the first time). Progress: ${log}`);
	const playerOnly = args.includes("--player-only") && exists(path.join(BUILD, "StreamingAssets"));
	if (playerOnly) fs.rmSync(path.join(BUILD, "Build"), { recursive: true, force: true });
	else fs.rmSync(BUILD, { recursive: true, force: true });
	await run(unity, ["-batchmode", "-quit", "-projectPath", PROJECT, "-buildTarget", "WebGL", "-executeMethod", "MCWebBuild.Build", "-mcwebOut", BUILD, ...(playerOnly ? ["-mcwebPlayerOnly", "1"] : []), "-logFile", log], { quiet: true });
	if (!exists(path.join(BUILD, "Build")) || !exists(path.join(BUILD, "StreamingAssets", "Windows", "AssetBundles", "frontend"))) fail(`Unity finished without a full build; see ${log}`);
}

async function pack() {
	const plan = planGameFile({ build: BUILD, version: GAME_VERSION, buildInfo: { number: GAME_FILE_BUILD, dlc: OWNED } });
	const out = path.resolve(value("--out") || path.join(os.homedir(), "Downloads", `Escapists2_${GAME_FILE_BUILD}.e2game`));
	say(`pack: writing ${out}`);
	await writeGameFile(plan, fs.createWriteStream(out));
	say(`done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB). Load it on The Escapists 2 page. Keep it private.`);
}

const step = (name) => STEPS.indexOf(name) >= STEPS.indexOf(FROM) && STEPS.indexOf(name) <= STEPS.indexOf(TO);
fs.mkdirSync(HOME, { recursive: true });
try {
	const game = findGame();
	const unity = step("build") ? findUnity() : null;
	if (step("export")) await exportProject(game);
	if (step("patch")) await patch(game);
	if (step("build")) await build(unity);
	if (step("pack")) await pack();
} catch (error) {
	fail(error?.message || String(error));
}
