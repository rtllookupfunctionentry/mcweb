// Builds a Plague Inc: Evolved game file (.plaguegame) for the MC-Web page
// from the player's own copy of the game (Steam, Windows). Nothing of the
// game is downloaded, uploaded or kept anywhere but this PC. The game file
// is a private copy for the person who built it: never publish or host it.
//
//   node tools/plague/build.mjs [--game DIR] [--unity EXE] [--out FILE] [--home DIR] [--from STEP] [--to STEP] [--assetripper EXE]
//
// --game         the game folder (default: found from Steam)
// --unity        Unity 6000.3.21f1's Unity.exe (default: found in the usual places)
// --out          where the game file goes (default: Downloads\PlagueInc_<build>.plaguegame)
// --home         the private build folder (default: %USERPROFILE%\.mcweb\plague)
// --from         start at a step: tools, export, patch, build, pack
// --to           stop after a step (the export doesn't need Unity; the patch reads its Post Processing package)
// --assetripper  an AssetRipper 2.0.0 already on this PC (AssetRipper.GUI.Free.exe)
//
// Steps, each skipped when its result is already there:
//   tools    AssetRipper 2.0.0 (GitHub release); checks Unity 6000.3.21f1 with Web support is installed
//   export   AssetRipper turns the game's files into a Unity project
//   patch    the browser edits (scripts/webpatch.mjs), files/ and the x86-64 emulator added to the project
//   build    Unity's WebGL build (the first one takes an hour or more: it recompresses every texture)
//   pack     the game file
//
// The disease simulation is the game's own PlagueExternal.dll, run by an
// x86-64 emulator compiled into the build (emu/, tested against the real DLL).
// Disk: about 15 GB free for the export and Unity's build.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { webpatch } from "./scripts/webpatch.mjs";
import { planGameFile, writeGameFile } from "./scripts/game-file.mjs";

const STEPS = ["tools", "export", "patch", "build", "pack"];
// What the browser edits were written against (the game's bundleVersion).
const GAME_VERSION = "1.24.0.8";
// The newest build in patch-notes.json that needs a new game file (see the
// Getting Over It builder): bump it with every build that changes the game file.
const GAME_FILE_BUILD = 1;
const UNITY_VERSION = "6000.3.21f1";
const ASSETRIPPER = {
	url: "https://github.com/AssetRipper/AssetRipper/releases/download/2.0.0/AssetRipper_win_x64.zip",
	sha256: "9a7ef0e7c5c3ea5b90b4e6d855e2d98d5f7ec8c3f9e26fccbc194c6a7b01baf7",
};
// AssetRipper's export settings: C# source for the game's own scripts (the
// browser edits change some), shaders decompiled.
const EXPORT_SETTINGS = {
	BundledAssetsExportMode: "DirectExport", ScriptContentLevel: "Level2", AudioExportFormat: "Default", ImageExportFormat: "Png",
	LightmapTextureExportFormat: "Yaml", SpriteExportMode: "Yaml", ShaderExportMode: "Decompile", TextExportMode: "Parse",
	ScriptLanguageVersion: "AutoSafe", ScriptExportMode: "Hybrid", PreferOriginalTextureExtension: "on",
	DefaultVersion: "0.0.0a0", TargetVersion: "0.0.0a0",
};
// A script the export must have (the simulation's own wrappers).
const EXPORT_CHECK = path.join("Assembly-CSharp", "SPDiseaseExternal.cs");

// ---- arguments ----
const args = process.argv.slice(2);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const HOME = path.resolve(value("--home") || path.join(process.env.MCWEB_HOME || path.join(os.homedir(), ".mcweb"), "plague"));
const FROM = value("--from") || "tools";
const TO = value("--to") || "pack";
if (!STEPS.includes(FROM)) fail(`--from must be one of: ${STEPS.join(", ")}`);
if (!STEPS.includes(TO)) fail(`--to must be one of: ${STEPS.join(", ")}`);

const say = (text) => console.log(`plague: ${text}`);
function fail(text) {
	console.error(`plague: ${text}`);
	process.exit(1);
}
const exists = (p) => fs.existsSync(p);
const at = (...parts) => path.join(HOME, ...parts);
const PROJECT = at("export", "ExportedProject");
const SCRIPTS = path.join(PROJECT, "Assets", "Scripts");
const BUILD = at("build-web");

// Runs a program, streaming its output to `log` (or this console); throws on failure.
function run(program, argv, { cwd = HOME, log = null, quiet = false } = {}) {
	return new Promise((resolve, reject) => {
		const out = log ? fs.openSync(log, "a") : null;
		const child = spawn(program, argv, { cwd, stdio: ["ignore", out ?? (quiet ? "ignore" : "inherit"), out ?? (quiet ? "ignore" : "inherit")], windowsHide: true });
		child.on("error", (e) => { if (out) fs.closeSync(out); reject(e); });
		child.on("exit", (code) => {
			if (out) fs.closeSync(out);
			if (code === 0) resolve();
			else reject(new Error(`${path.basename(program)} failed (exit ${code})${log ? `; see ${log}` : ""}`));
		});
	});
}

// ---- where things are ----
function steamLibraries() {
	const roots = [];
	for (const base of [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, "C:\\Program Files (x86)", "C:\\Program Files"]) {
		if (!base) continue;
		const steam = path.join(base, "Steam");
		if (!exists(steam) || roots.includes(steam)) continue;
		roots.push(steam);
		const vdf = path.join(steam, "steamapps", "libraryfolders.vdf");
		if (exists(vdf)) {
			for (const m of fs.readFileSync(vdf, "utf8").matchAll(/"path"\s+"([^"]+)"/g)) {
				const lib = m[1].replace(/\\\\/g, "\\");
				if (!roots.includes(lib)) roots.push(lib);
			}
		}
	}
	return roots;
}
function findGame() {
	const given = value("--game");
	const candidates = given ? [given] : steamLibraries().map((lib) => path.join(lib, "steamapps", "common", "PlagueInc"));
	for (const dir of candidates) {
		if (exists(path.join(dir, "PlagueIncEvolved.exe")) && exists(path.join(dir, "PlagueIncEvolved_Data", "Plugins", "x86_64", "PlagueExternal.dll"))) return path.resolve(dir);
	}
	fail(given ? `no PlagueIncEvolved.exe and PlagueIncEvolved_Data in ${given}` : "couldn't find Plague Inc: Evolved in your Steam libraries. Install it from Steam, or pass --game \"<game folder>\".");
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
		const webgl = path.join(path.dirname(exe), "Data", "PlaybackEngines", "WebGLSupport");
		if (!exists(webgl)) fail(`Unity at ${exe} has no Web support. In Unity Hub: Installs → ${UNITY_VERSION} → Add modules → Web Build Support.`);
		return exe;
	}
	fail(given ? `no Unity.exe at ${given}` : `Unity ${UNITY_VERSION} isn't installed. Install Unity Hub (https://unity.com/download), sign in (a free Personal license is enough), then install ${UNITY_VERSION} with Web Build Support (Hub → Installs → Install Editor → Archive → download archive). Then run this again.`);
}
function assetRipper() {
	return value("--assetripper") || at("tools", "assetripper", "AssetRipper.GUI.Free.exe");
}

async function download(url, file, sha256) {
	say(`downloading ${url}`);
	const res = await fetch(url);
	if (!res.ok) throw new Error(`${url}: ${res.status}`);
	const bytes = Buffer.from(await res.arrayBuffer());
	const hash = createHash("sha256").update(bytes).digest("hex");
	if (hash !== sha256) throw new Error(`${url} isn't the expected file (sha256 ${hash})`);
	fs.writeFileSync(file, bytes);
}

// AssetRipper's local web API: one POST per call, answered when the work is done.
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

// ---- steps ----
async function tools() {
	const exe = assetRipper();
	if (!exists(exe)) {
		if (value("--assetripper")) fail(`no AssetRipper at ${exe}`);
		fs.mkdirSync(at("tools", "assetripper"), { recursive: true });
		const zip = at("tools", "AssetRipper_win_x64.zip");
		if (!exists(zip)) await download(ASSETRIPPER.url, zip, ASSETRIPPER.sha256);
		await run("tar", ["-xf", zip, "-C", at("tools", "assetripper")], { quiet: true });
		if (!exists(exe)) fail("AssetRipper's download didn't hold AssetRipper.GUI.Free.exe");
	}
	if (step("patch") || step("build")) findUnity();
}

async function exportProject(game) {
	if (exists(path.join(SCRIPTS, EXPORT_CHECK))) return say("export: already done");
	fs.rmSync(at("export"), { recursive: true, force: true });
	const port = 18000 + Math.floor(Math.random() * 2000);
	const log = at("assetripper.log");
	say("export: AssetRipper is reading the game (a few minutes)…");
	const child = spawn(assetRipper(), ["--headless", "--port", String(port), "--log", "--log-path", log], { stdio: "ignore", windowsHide: true });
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
	if (!exists(path.join(SCRIPTS, EXPORT_CHECK))) fail(`the export has no game scripts; see ${log}`);
}

// unity: Unity.exe (the patch takes the Post Processing shaders from its packages).
async function patch(game, unity) {
	say(`patch: ${webpatch(PROJECT, game, path.dirname(unity))} changes`);
}

async function build(unity) {
	fs.mkdirSync(at("logs"), { recursive: true });
	const log = at("logs", `build-${Date.now()}.log`);
	say(`build: Unity is building the browser version (an hour or more the first time). Progress: ${log}`);
	fs.rmSync(BUILD, { recursive: true, force: true });
	await run(unity, ["-batchmode", "-quit", "-projectPath", PROJECT, "-buildTarget", "WebGL", "-executeMethod", "MCWebBuild.Build", "-mcwebOut", BUILD, "-mcwebVersion", GAME_VERSION, "-logFile", log], { quiet: true });
	if (!exists(path.join(BUILD, "Build"))) fail(`Unity finished without a build; see ${log}`);
	// Without the emulator (MCWebPlague.c, x64emu.c) the game has no disease
	// simulation; without MCWebSave.jslib nothing it saves is kept.
	const names = fs.readdirSync(path.join(BUILD, "Build"));
	const wasm = names.find((name) => name.endsWith(".wasm"));
	const framework = names.find((name) => name.endsWith(".framework.js"));
	if (!wasm || !fs.readFileSync(path.join(BUILD, "Build", wasm)).includes("PlagueExternal stopped: ")) {
		fail(`the build has no disease simulation: the emulator wasn't linked in; see ${log}`);
	}
	if (!framework || !fs.readFileSync(path.join(BUILD, "Build", framework), "utf8").includes("MCWebSave_Store")) {
		fail(`the build can't keep saves: MCWebSave.jslib wasn't linked in; see ${log}`);
	}
}

async function pack() {
	const plan = planGameFile({ build: BUILD, version: GAME_VERSION, buildInfo: { number: GAME_FILE_BUILD } });
	const out = path.resolve(value("--out") || path.join(os.homedir(), "Downloads", `PlagueInc_${GAME_FILE_BUILD}.plaguegame`));
	say(`pack: writing ${out}`);
	await writeGameFile(plan, fs.createWriteStream(out));
	say(`done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB). Load it on the Plague Inc page. Keep it private.`);
}

const step = (name) => STEPS.indexOf(name) >= STEPS.indexOf(FROM) && STEPS.indexOf(name) <= STEPS.indexOf(TO);
fs.mkdirSync(HOME, { recursive: true });
try {
	const game = findGame();
	if (step("tools")) await tools();
	const unity = step("patch") || step("build") ? findUnity() : null;
	if (step("export")) await exportProject(game);
	if (step("patch")) await patch(game, unity);
	if (step("build")) await build(unity);
	if (step("pack")) await pack();
} catch (error) {
	fail(error?.message || String(error));
}
