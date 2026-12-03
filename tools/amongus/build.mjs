// Builds an Among Us game file (.augame) for the MC-Web page from the
// player's own copy of the game (Steam, Windows). The page runs MC-Web's own
// rebuild of the game; the file holds what it reads from the player's copy:
// art, maps, screens, sounds and text. Nothing of the game is downloaded,
// uploaded or kept anywhere but this PC. The game file is a private copy for
// the person who built it: never publish or host it.
//
//   node tools/amongus/build.mjs [--game DIR] [--out FILE] [--home DIR] [--from STEP] [--to STEP] [--assetripper EXE]
//
// --game         the game folder (default: found from Steam)
// --out          where the game file goes (default: Downloads\AmongUs_<build>.augame)
// --home         the private build folder (default: %USERPROFILE%\.mcweb\amongus)
// --from         start at a step: tools, export, pack, file
// --to           stop after a step
// --assetripper  an AssetRipper 2.0.0 already on this PC (AssetRipper.GUI.Free.exe)
//
// Steps, the first two skipped when their result is already there:
//   tools    AssetRipper 2.0.0 (GitHub release, checked by hash)
//   export   AssetRipper turns the game's files into a Unity project (about 3.5 GB)
//   pack     build-pack.mjs reads the export into the pack: what the page needs
//   file     the game file
//
// After a game update: --from export (the old export is replaced).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planGameFile, writeGameFile } from "./scripts/game-file.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STEPS = ["tools", "export", "pack", "file"];
// The newest build in patch-notes.json that needs a new game file (see the
// Getting Over It builder): bump it with every build that changes the game file.
const GAME_FILE_BUILD = 4;
const STEAM_APP = 945360;
const ASSETRIPPER = {
	url: "https://github.com/AssetRipper/AssetRipper/releases/download/2.0.0/AssetRipper_win_x64.zip",
	sha256: "9a7ef0e7c5c3ea5b90b4e6d855e2d98d5f7ec8c3f9e26fccbc194c6a7b01baf7",
};
// AssetRipper's export settings. Bundles keep their own folders (the
// cosmetics are found through the game's Addressables catalog); nothing is
// built from the export, so shaders are skipped.
const EXPORT_SETTINGS = {
	BundledAssetsExportMode: "GroupByBundleName", ScriptContentLevel: "Level2", AudioExportFormat: "Default", ImageExportFormat: "Png",
	LightmapTextureExportFormat: "Png", SpriteExportMode: "Yaml", ShaderExportMode: "Dummy", TextExportMode: "Parse",
	ScriptLanguageVersion: "AutoSafe", ScriptExportMode: "Decompiled", PreferOriginalTextureExtension: "on",
	DefaultVersion: "0.0.0a0", TargetVersion: "0.0.0a0",
};

// ---- arguments ----
const args = process.argv.slice(2);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const HOME = path.resolve(value("--home") || path.join(process.env.MCWEB_HOME || path.join(os.homedir(), ".mcweb"), "amongus"));
const FROM = value("--from") || "tools";
const TO = value("--to") || "file";
if (!STEPS.includes(FROM)) fail(`--from must be one of: ${STEPS.join(", ")}`);
if (!STEPS.includes(TO)) fail(`--to must be one of: ${STEPS.join(", ")}`);

const say = (text) => console.log(`amongus: ${text}`);
function fail(text) {
	console.error(`amongus: ${text}`);
	process.exit(1);
}
const exists = (p) => fs.existsSync(p);
const at = (...parts) => path.join(HOME, ...parts);
// build-pack.mjs keeps its index of the export next to it, in HOME.
const ASSETS = at("export", "ExportedProject", "Assets");
const PACK = at("pack");

// Runs a program, streaming its output to `log` (or this console); throws on failure.
function run(program, argv, { cwd = HOME, log = null, quiet = false, env = process.env } = {}) {
	return new Promise((resolve, reject) => {
		const out = log ? fs.openSync(log, "a") : null;
		const child = spawn(program, argv, { cwd, env, stdio: ["ignore", out ?? (quiet ? "ignore" : "inherit"), out ?? (quiet ? "ignore" : "inherit")], windowsHide: true });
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
const DATA = "Among Us_Data";
function findGame() {
	const given = value("--game");
	const candidates = given ? [given] : steamLibraries().map((lib) => path.join(lib, "steamapps", "common", "Among Us"));
	for (const dir of candidates) {
		if (exists(path.join(dir, "Among Us.exe")) && exists(path.join(dir, DATA))) return path.resolve(dir);
	}
	fail(given ? `no "Among Us.exe" and "${DATA}" in ${given}` : "couldn't find Among Us in your Steam libraries. Install it from Steam, or pass --game \"<game folder>\".");
}
// Steam's build number for the copy, as its version ("" when not from Steam).
function gameVersion(game) {
	const manifest = path.join(game, "..", "..", `appmanifest_${STEAM_APP}.acf`);
	const id = exists(manifest) ? fs.readFileSync(manifest, "utf8").match(/"buildid"\s+"(\d+)"/)?.[1] : null;
	return id ? `Steam build ${id}` : "";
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
	if (exists(exe)) return;
	if (value("--assetripper")) fail(`no AssetRipper at ${exe}`);
	fs.mkdirSync(at("tools", "assetripper"), { recursive: true });
	const zip = at("tools", "AssetRipper_win_x64.zip");
	if (!exists(zip)) await download(ASSETRIPPER.url, zip, ASSETRIPPER.sha256);
	await run("tar", ["-xf", zip, "-C", at("tools", "assetripper")], { quiet: true });
	if (!exists(exe)) fail("AssetRipper's download didn't hold AssetRipper.GUI.Free.exe");
}

const exported = () => exists(path.join(ASSETS, "GameObject", "Player.prefab"));
async function exportProject(game) {
	if (FROM !== "export" && exported()) return say("export: already done");
	fs.rmSync(at("export"), { recursive: true, force: true });
	fs.rmSync(at("index.json"), { force: true });
	const port = 18000 + Math.floor(Math.random() * 2000);
	const log = at("assetripper.log");
	say("export: AssetRipper is reading the game (5-20 minutes)…");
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
	if (!exported()) fail(`the export has no player prefab; see ${log}`);
}

async function pack(game) {
	if (!exported()) fail("there's no export yet: run the export step first");
	const log = at("pack.log");
	fs.writeFileSync(log, "");
	say("pack: reading the export (a minute or two)…");
	// The cosmetics are found through the game's own Addressables catalog.
	const env = { ...process.env, AMONGUS_CATALOG: path.join(game, DATA, "StreamingAssets", "aa", "catalog.json") };
	await run(process.execPath, [path.join(HERE, "build-pack.mjs"), ASSETS, PACK], { log, env });
	const said = fs.readFileSync(log, "utf8").split(/\r?\n/);
	for (const line of said) if (/^(pack|cosmetics|done in):?/.test(line)) say(`  ${line}`);
	const warnings = said.find((line) => /^\d+ warnings:/.test(line));
	if (warnings) say(`  ${warnings} (see ${log})`);
}

async function file(game) {
	if (!exists(path.join(PACK, "manifest.json"))) fail("there's no pack yet: run the pack step first");
	const plan = planGameFile({ pack: PACK, version: gameVersion(game), buildInfo: { number: GAME_FILE_BUILD } });
	const out = path.resolve(value("--out") || path.join(os.homedir(), "Downloads", `AmongUs_${GAME_FILE_BUILD}.augame`));
	say(`file: writing ${out}`);
	await writeGameFile(plan, fs.createWriteStream(out));
	say(`done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB). Load it on the Among Us page. Keep it private.`);
}

const step = (name) => STEPS.indexOf(name) >= STEPS.indexOf(FROM) && STEPS.indexOf(name) <= STEPS.indexOf(TO);
fs.mkdirSync(HOME, { recursive: true });
try {
	const game = findGame();
	if (step("tools")) await tools();
	if (step("export")) await exportProject(game);
	if (step("pack")) await pack(game);
	if (step("file")) await file(game);
} catch (error) {
	fail(error?.message || String(error));
}
