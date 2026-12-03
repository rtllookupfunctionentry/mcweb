// Unity (Mono) games -> MC-Web game file. AssetRipper turns the game's files back into a Unity
// project (scenes, prefabs, art, sound, and the game's own C# decompiled), a few generic browser
// fixes are applied, and Unity's own WebGL build compiles it. This is the Getting Over It /
// Stick Fight / Escapists 2 / PEAK route; their tools/<game>/ folders hold the game-specific fixes
// (Steam swapped for the site, rebuilt shaders, networking over the site relay).
//
// Steps (each skipped when its result is there already; --from STEP redoes from STEP, --to STEP stops after it):
//   tools   AssetRipper 2.0.0 (GitHub release, checked by hash) and a Unity with WebGL support
//   export  AssetRipper: game folder -> <home>/export/ExportedProject
//   patch   generic fixes (below) + tools/porting/templates/unity/ copied into the project
//   build   Unity -batchmode WebGL build (MCWebBuild.Build)
//   pack    the four build files -> the game file
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { HOME_BASE, ROOT, download, exists, fail, say, unzip, walk, warn } from "../util.mjs";

export const STEPS = ["tools", "export", "patch", "build", "pack"];
const ASSETRIPPER = {
	url: "https://github.com/AssetRipper/AssetRipper/releases/download/2.0.0/AssetRipper_win_x64.zip",
	sha256: "9a7ef0e7c5c3ea5b90b4e6d855e2d98d5f7ec8c3f9e26fccbc194c6a7b01baf7",
};
// The settings the GOI/Stick Fight/PEAK builders use: C# source for the game's scripts, real images and sounds.
const EXPORT_SETTINGS = {
	BundledAssetsExportMode: "DirectExport", ScriptContentLevel: "Level2", AudioExportFormat: "Default", ImageExportFormat: "Png",
	LightmapTextureExportFormat: "Yaml", SpriteExportMode: "Yaml", ShaderExportMode: "Decompile", TextExportMode: "Parse",
	ScriptLanguageVersion: "AutoSafe", ScriptExportMode: "Hybrid", PreferOriginalTextureExtension: "on",
	DefaultVersion: "0.0.0a0", TargetVersion: "0.0.0a0",
};
export const FILES = ["loader.js", "framework.js", "game.wasm", "game.data"];

/** Every Unity editor on this PC that can build for WebGL: [{ version, exe }] */
export function unityEditors() {
	const roots = [path.join(process.env.ProgramFiles || "C:\\Program Files", "Unity", "Hub", "Editor"), "C:\\Program Files\\Unity\\Editor", "D:\\Unity\\Hub\\Editor"];
	// Unity Hub > Settings > Installs > "Installs location" (when changed from the default).
	try { const p = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA || "", "UnityHub", "secondaryInstallPath.json"), "utf8")); if (p) roots.unshift(p); } catch { /* default location */ }
	const out = [];
	for (const r of roots) {
		if (!exists(r)) continue;
		for (const v of fs.readdirSync(r)) {
			const exe = path.join(r, v, "Editor", "Unity.exe");
			if (exists(exe) && exists(path.join(r, v, "Editor", "Data", "PlaybackEngines", "WebGLSupport"))) out.push({ version: v, exe });
		}
	}
	return out;
}
const vnum = (v) => { const m = String(v).match(/^(\d+)\.(\d+)\.(\d+)/); return m ? +m[1] * 1e6 + +m[2] * 1e3 + +m[3] : 0; };
function pickUnity(cfg, gameVersion) {
	if (cfg.unity && exists(cfg.unity)) return { version: "given", exe: cfg.unity };
	const eds = unityEditors();
	if (!eds.length) fail(`no Unity with WebGL Build Support on this PC. Install Unity Hub, sign in, then install Unity ${suggestUnity(gameVersion)} with the "WebGL Build Support" module. (Or pass --unity "C:\\path\\to\\Unity.exe".)`);
	const exact = eds.find((e) => e.version === gameVersion);
	if (exact) return exact;
	const newer = eds.filter((e) => vnum(e.version) >= vnum(gameVersion)).sort((a, b) => vnum(a.version) - vnum(b.version));
	const pickd = newer[0] || eds.sort((a, b) => vnum(b.version) - vnum(a.version))[0];
	warn(`the game is Unity ${gameVersion}; building with Unity ${pickd.version} (it upgrades the project when it opens it). Recommended: ${suggestUnity(gameVersion)}`);
	return pickd;
}
/** The Unity to install for a game: its own version for 2020.3+, otherwise the LTS that upgrades old projects best. */
export function suggestUnity(v) {
	const y = parseInt(v, 10);
	if (y >= 6000) return v;
	if (y >= 2022) return v;
	if (y >= 2020) return v;
	// Unity 5.x - 2019: the WebGL of those versions is asm.js-era and weak; Stick Fight (5.6) and
	// Escapists 2 (5.5) were built with 2021.3.45f1 after AssetRipper's export.
	return "2021.3.45f1";
}

const home = (cfg) => path.join(cfg.home || path.join(HOME_BASE, cfg.id));
const at = (cfg, ...p) => path.join(home(cfg), ...p);

function watchLog(file) {
	if (!process.env.MCWEB_PORTER_JOB || !file) return () => {};
	let offset = 0;
	let pending = "";
	const read = () => {
		if (!exists(file)) return;
		const fd = fs.openSync(file, "r");
		try {
			const chunk = Buffer.alloc(64 * 1024);
			let count;
			while ((count = fs.readSync(fd, chunk, 0, chunk.length, offset))) {
				offset += count;
				const lines = (pending + chunk.subarray(0, count).toString("utf8")).split(/\r?\n/);
				pending = lines.pop().slice(-4096);
				for (const line of lines) if (line) say(line);
			}
		} finally { fs.closeSync(fd); }
	};
	const timer = setInterval(() => { try { read(); } catch {} }, 1000);
	return () => { clearInterval(timer); try { read(); } catch {} if (pending) say(pending); };
}

function run(exe, args, log) {
	return new Promise((resolve, reject) => {
		const child = spawn(exe, args, { stdio: "ignore", windowsHide: true });
		const stopLog = watchLog(log);
		child.on("error", error => { stopLog(); reject(error); });
		child.on("close", (code) => {
			stopLog();
			if (code === 0) resolve();
			else reject(new Error(`${path.basename(exe)} stopped with code ${code}${log ? `; see ${log}` : ""}`));
		});
	});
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

async function tools(cfg) {
	const exe = cfg.assetripper || at(cfg, "tools", "assetripper", "AssetRipper.GUI.Free.exe");
	if (!exists(exe)) {
		const zip = at(cfg, "tools", "AssetRipper_win_x64.zip");
		if (!exists(zip)) await download(ASSETRIPPER.url, zip, ASSETRIPPER.sha256);
		const files = unzip(fs.readFileSync(zip));
		for (const [name, data] of Object.entries(files)) {
			const p = at(cfg, "tools", "assetripper", ...name.split("/"));
			fs.mkdirSync(path.dirname(p), { recursive: true });
			fs.writeFileSync(p, data);
		}
		if (!exists(exe)) fail("AssetRipper's download didn't hold AssetRipper.GUI.Free.exe");
	}
	return exe;
}

async function exportProject(cfg, det, assetripper) {
	const project = at(cfg, "export", "ExportedProject");
	if (exists(path.join(project, "Assets"))) return say("export: already done (delete the export folder or use --from export to redo it)");
	fs.rmSync(at(cfg, "export"), { recursive: true, force: true });
	const port = 18000 + Math.floor(Math.random() * 2000);
	const log = at(cfg, "assetripper.log");
	say(`export: AssetRipper is reading the game (10-60 minutes, several GB of RAM; close games and browsers). Log: ${log}`);
	const child = spawn(assetripper, ["--headless", "--port", String(port), "--log", "--log-path", log], { stdio: "ignore", windowsHide: true });
	const stopLog = watchLog(log);
	try {
		for (let i = 0; ; i++) {
			try { await post(port, "/Settings/Update", EXPORT_SETTINGS); break; } catch (e) {
				if (i > 240) throw new Error(`AssetRipper didn't start: ${e.message}`);
				await new Promise((r) => setTimeout(r, 500));
			}
		}
		await post(port, "/LoadFolder", { path: det.dir });
		await post(port, "/Export/UnityProject", { path: at(cfg, "export") });
	} finally { child.kill(); stopLog(); }
	if (!exists(path.join(project, "Assets"))) fail(`the export made no project; see ${log}`);
	say(`export: done (${project})`);
}

function patch(cfg, det) {
	const project = at(cfg, "export", "ExportedProject");
	const assets = path.join(project, "Assets");
	const notes = [];
	// 1. The build script and page bridge.
	const tpl = path.join(ROOT, "tools", "porting", "templates", "unity");
	for (const f of walk(tpl)) {
		const dst = path.join(assets, "MCWeb", ...f.rel.split("/"));
		fs.mkdirSync(path.dirname(dst), { recursive: true });
		fs.copyFileSync(f.full, dst);
	}
	// 2. Steamworks.NET wraps itself in #if !DISABLESTEAMWORKS; MCWEB lets game patches say "browser".
	fs.writeFileSync(path.join(assets, "csc.rsp"), "-define:DISABLESTEAMWORKS;MCWEB\n");
	// 3. AssetRipper rewrites third-party DLLs; its copies can break IL2CPP ("interface method not
	//    implemented", the GOI Rewired_Core.dll gotcha). Put the game's own copies back.
	const managed = path.join(det.dataDir, "Managed");
	const own = new Map(fs.readdirSync(managed).map((n) => [n.toLowerCase(), path.join(managed, n)]));
	let restored = 0, removed = 0;
	for (const f of walk(assets)) {
		const name = path.basename(f.full).toLowerCase();
		if (!name.endsWith(".dll")) continue;
		// Unity's own engine modules must not be in the project (Unity adds its own).
		if (/^unityengine(\..*module)?\.dll$|^unityeditor/.test(name) || /^(steam_api|steam_api64|sdkencryptedappticket.*|discord_game_sdk|galaxy.*)\.dll$/.test(name)) {
			fs.rmSync(f.full); fs.rmSync(f.full + ".meta", { force: true }); removed++; continue;
		}
		if (own.has(name) && !/^assembly-csharp/.test(name)) { fs.copyFileSync(own.get(name), f.full); restored++; }
	}
	notes.push(`restored ${restored} of the game's own DLLs, removed ${removed} engine/native DLLs`);
	// 4. Things the generic patch can't fix: list them for the person porting.
	const cs = walk(assets).filter((f) => f.rel.endsWith(".cs") && !f.rel.startsWith("MCWeb/"));
	const steamUse = cs.filter((f) => /\bSteamAPI\b|\bSteamUser\b|\bSteamFriends\b|SteamClient\.|Steamworks\./.test(fs.readFileSync(f.full, "utf8")));
	if (steamUse.length) notes.push(`${steamUse.length} game scripts use Steam directly (first: ${steamUse.slice(0, 5).map((f) => f.rel).join(", ")}). With DISABLESTEAMWORKS they won't compile: wrap those calls in #if !MCWEB ... #endif, or answer them from the site (see tools/peak/files/Assets/MCWeb/Managers for a worked example).`);
	const shaders = walk(assets).filter((f) => f.rel.endsWith(".shader"));
	const dummies = shaders.filter((f) => /DummyShaderTextExporter|AssetRipper/.test(fs.readFileSync(f.full, "utf8").slice(0, 4000)));
	if (dummies.length) notes.push(`${dummies.length} of ${shaders.length} shaders are AssetRipper placeholders: objects using them draw white/pink. Replace them with the official sources (Unity packages: URP, TextMeshPro, Post Processing) or translate them from the game's compiled shaders (guide: Unity > Shaders).`);
	for (const n of notes) say(`patch: ${n}`);
	fs.writeFileSync(at(cfg, "port-todo.txt"), notes.join("\n\n") + "\n");
	say(`patch: this list is saved in ${at(cfg, "port-todo.txt")}`);
}

async function buildWeb(cfg, det) {
	const unity = pickUnity(cfg, det.version);
	const project = at(cfg, "export", "ExportedProject");
	const out = at(cfg, "build-web");
	const log = at(cfg, "logs", `build-${Date.now()}.log`);
	fs.mkdirSync(path.dirname(log), { recursive: true });
	fs.rmSync(out, { recursive: true, force: true });
	say(`build: Unity ${unity.version} is importing and building (30 min to several hours the first time). Log: ${log}`);
	try {
		await run(unity.exe, ["-batchmode", "-quit", "-projectPath", project, "-buildTarget", "WebGL", "-executeMethod", "MCWebBuild.Build", "-mcwebOut", out, "-mcwebName", cfg.name, "-mcwebCompany", cfg.developer || "MC-Web", "-logFile", log], log);
	} catch (e) {
		const text = exists(log) ? fs.readFileSync(log, "utf8") : "";
		const errs = [...new Set(text.split(/\r?\n/).filter((l) => /error CS\d+|Error building Player|BuildFailedException|IL2CPP error/.test(l)))].slice(0, 40);
		if (errs.length) console.error(errs.join("\n"));
		fail(`${e.message}\nFix the scripts named above in ${path.join(project, "Assets")} (or add a patch), then run the build again with --from build.`);
	}
	if (!exists(path.join(out, "Build"))) fail(`Unity finished without a build; see ${log}`);
}

function packEntries(cfg) {
	const folder = at(cfg, "build-web", "Build");
	const names = fs.readdirSync(folder);
	const parts = [[".loader.js", "loader.js"], [".framework.js", "framework.js"], [".wasm", "game.wasm"], [".data", "game.data"]];
	return parts.map(([ending, p]) => {
		const found = names.filter((n) => n.endsWith(ending));
		if (found.length !== 1) fail(`${folder} should have one *${ending} (found ${found.length}); was the build compressed?`);
		return { path: p, file: path.join(folder, found[0]) };
	});
}

export async function build(cfg, det, { from = "tools", to = "pack" } = {}) {
	const i0 = STEPS.indexOf(from), i1 = STEPS.indexOf(to);
	if (i0 < 0 || i1 < 0) fail(`--from/--to must be one of: ${STEPS.join(", ")}`);
	fs.mkdirSync(home(cfg), { recursive: true });
	const step = (s) => STEPS.indexOf(s) >= i0 && STEPS.indexOf(s) <= i1;
	if (from === "export") fs.rmSync(at(cfg, "export"), { recursive: true, force: true });
	const assetripper = await tools(cfg);
	if (step("tools")) { const u = unityEditors(); say(`tools: AssetRipper ready; Unity editors with WebGL: ${u.map((e) => e.version).join(", ") || "none"}`); }
	if (step("export")) await exportProject(cfg, det, assetripper);
	if (step("patch")) patch(cfg, det);
	if (step("build")) await buildWeb(cfg, det);
	if (!step("pack")) return null;
	return { version: `Unity ${det.version} (WebGL)`, entries: packEntries(cfg) };
}
