// Builds a Stardew Valley game file (.svgame) for the MC-Web Stardew Valley page from
// the player's own copy of Stardew Valley (Steam, Windows). The toolchain comes from
// official sources (Microsoft's .NET SDK, NuGet, GitHub releases and repositories);
// nothing of Stardew Valley is downloaded, uploaded or kept anywhere but this PC. The
// game file is a private copy for the person who built it: never publish or host it.
//
//   node tools/stardew/build.mjs [--stardew DIR] [--out FILE] [--home DIR] [--interp] [--from STEP]
//
// --stardew  the game folder (default: found from Steam)
// --out      where the game file goes (default: Downloads\Stardew_<build>.svgame)
// --home     the private build folder (default: %USERPROFILE%\.mcweb\stardew)
// --interp   skip AOT compilation (faster build, slower game; for testing)
// --from     start at a step: tools, natives, decompile, prepare, publish, pack
//
// Steps, each skipped when its result is already there:
//   tools      .NET SDK + wasm-tools workload, ilspycmd, CMake, Ninja, FNA and SDL sources
//   natives    SDL3, FNA3D (+MojoShader) and FAudio as threaded WebAssembly libraries
//   decompile  Stardew Valley.dll and the libraries it ships, with ilspycmd
//   prepare    decompiler fixes and the browser edits (scripts/prepare.mjs)
//   publish    the .NET WebAssembly build (AOT: 20-60 minutes, about 8 GB of RAM)
//   pack       the game file: the build plus the game's Content folder, without the
//              music (the wave banks keep each song's length as silence)
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = path.dirname(HERE);
const STEPS = ["tools", "natives", "decompile", "prepare", "publish", "pack"];

// What the browser edits were written against. Another version may still build; if
// an edit no longer fits, the prepare step says which.
const STARDEW_VERSION = "1.6.15";
// The newest build in patch-notes.json that needs a new game file. Game files carry
// it; the site shows Update Needed when a newer one comes out. Bump it with every
// build that changes what goes into the game file.
const GAME_FILE_BUILD = 4;
const DOTNET_SDK = "10.0.402";
const ILSPY = "9.1.0.7988";
const CMAKE = { version: "3.31.6", url: "https://github.com/Kitware/CMake/releases/download/v3.31.6/cmake-3.31.6-windows-x86_64.zip", dir: "cmake-3.31.6-windows-x86_64" };
const NINJA = { version: "1.12.1", url: "https://github.com/ninja-build/ninja/releases/download/v1.12.1/ninja-win.zip" };
// FNA 26.04 (its lib/ holds FNA3D and FAudio at the matching commits) and SDL 3.4.4,
// with the Terraria build's browser patches, then Stardew Valley's (its MonoGame
// build's extra members, and the bridge to the game's own XACT sound code).
const SOURCES = [
	{ name: "FNA", url: "https://github.com/FNA-XNA/FNA.git", commit: "5d510f8837d3c88bbfe53176fa913fa6578bf238",
		patches: [["terraria/patches/FNA-web.patch", ""], ["terraria/patches/SDL3-CS-web.patch", "lib/SDL3-CS"], ["terraria/patches/FNA3D-emscripten.patch", "lib/FNA3D"],
			["stardew/patches/FNA-stardew.patch", ""]] },
	{ name: "SDL", url: "https://github.com/libsdl-org/SDL.git", commit: "5848e584a1b606de26e3dbd1c7e4ecbc34f807a6", patches: [] },
	// LZ4 1.10.0, for the game's co-op message compression (project/StardewWeb/liblwjgl_lz4.c).
	{ name: "lz4", url: "https://github.com/lz4/lz4.git", commit: "ebb370ca83af193212df4dcbadcc5d87bc0de2f0", patches: [] },
];
// The game's assemblies, decompiled and rebuilt against FNA (MonoGame.Framework only
// for its XACT sound classes, see scripts/fnaxact.mjs).
const ASSEMBLIES = ["StardewValley.GameData", "xTile", "BmFont", "MonoGame.Framework", "Stardew Valley"];
// Plain .NET libraries the game ships, used as they are.
const LIBRARIES = ["Lidgren.Network.dll", "System.Data.HashFunction.Interfaces.dll", "System.Data.HashFunction.Core.dll", "System.Data.HashFunction.xxHash.dll"];
// (SkiaSharp, for map screenshots, is project/Shims/SkiaSharp.cs: its native library
// isn't built for browsers.)
// Types ILSpy writes without some of their local functions; their C# 6 form restores
// them (scripts/localfuncs.mjs).
const CSHARP6 = ["StardewValley.GameLocation", "StardewValley.Menus.CarpenterMenu", "StardewValley.SaveMigrations.SaveMigrator_1_6"];

// ---- arguments ----
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const HOME = path.resolve(value("--home") || path.join(process.env.MCWEB_HOME || path.join(os.homedir(), ".mcweb"), "stardew"));
const AOT = !flag("--interp");
const FROM = value("--from") || "tools";
if (!STEPS.includes(FROM)) fail(`--from must be one of: ${STEPS.join(", ")}`);

const say = (text) => console.log(`stardew: ${text}`);
function fail(text) {
	console.error(`stardew: ${text}`);
	process.exit(1);
}
const exists = (p) => fs.existsSync(p);
const at = (...parts) => path.join(HOME, ...parts);

// Runs a program, streaming its output to `log` (or this console); throws on failure.
function run(program, argv, { cwd = HOME, env = {}, log = null, quiet = false } = {}) {
	return new Promise((resolve, reject) => {
		const out = log ? fs.openSync(log, "a") : null;
		const child = spawn(program, argv, {
			cwd, env: { ...process.env, ...env },
			stdio: ["ignore", out ?? (quiet ? "ignore" : "inherit"), out ?? (quiet ? "ignore" : "inherit")],
			windowsHide: true,
		});
		child.on("error", (e) => { if (out) fs.closeSync(out); reject(e); });
		child.on("exit", (code) => {
			if (out) fs.closeSync(out);
			if (code === 0) resolve();
			else reject(new Error(`${path.basename(program)} ${argv.slice(0, 3).join(" ")} failed (exit ${code})${log ? `; see ${log}` : ""}`));
		});
	});
}

async function download(url, file) {
	say(`downloading ${url}`);
	const res = await fetch(url, { redirect: "follow" });
	if (!res.ok) throw new Error(`download failed (${res.status}): ${url}`);
	const part = file + ".part";
	await fs.promises.writeFile(part, Buffer.from(await res.arrayBuffer()));
	fs.renameSync(part, file);
}

// Windows' own tar.exe reads .zip files.
async function unzip(file, dir) {
	fs.mkdirSync(dir, { recursive: true });
	await run("tar", ["-xf", file, "-C", dir], { quiet: true });
}

// ---- where Stardew Valley is ----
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
function findStardew() {
	const given = value("--stardew");
	const candidates = given ? [given] : steamLibraries().map((lib) => path.join(lib, "steamapps", "common", "Stardew Valley"));
	for (const dir of candidates) {
		if (exists(path.join(dir, "Stardew Valley.dll")) && exists(path.join(dir, "Content", "XACT", "Wave Bank.xwb"))) return path.resolve(dir);
	}
	fail(given ? `no Stardew Valley.dll and Content folder in ${given}` : "couldn't find Stardew Valley in your Steam libraries. Install it from Steam, or pass --stardew \"<game folder>\".");
}
function fileVersion(file) {
	try {
		return execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Item -LiteralPath '${file.replace(/'/g, "''")}').VersionInfo.FileVersion`], { encoding: "utf8" }).trim();
	} catch {
		return "";
	}
}

// ---- toolchain ----
const DOTNET = () => at("dotnet", "dotnet.exe");
const dotnetEnv = () => ({
	DOTNET_ROOT: at("dotnet"), DOTNET_CLI_TELEMETRY_OPTOUT: "1", DOTNET_NOLOGO: "1", DOTNET_SKIP_FIRST_TIME_EXPERIENCE: "1",
	DOTNET_MULTILEVEL_LOOKUP: "0", PATH: `${at("dotnet")};${process.env.PATH}`,
});

async function tools() {
	fs.mkdirSync(at("downloads"), { recursive: true });
	// .NET SDK, private to this folder.
	if (!exists(path.join(at("dotnet", "sdk"), DOTNET_SDK))) {
		const script = at("downloads", "dotnet-install.ps1");
		if (!exists(script)) await download("https://dot.net/v1/dotnet-install.ps1", script);
		say(`installing the .NET SDK ${DOTNET_SDK}`);
		await run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Version", DOTNET_SDK, "-InstallDir", at("dotnet"), "-NoPath"],
			{ log: at("downloads", "dotnet-install.log") });
	}
	if (!emscripten()) {
		say("installing the .NET WebAssembly tools (wasm-tools workload)");
		await run(DOTNET(), ["workload", "install", "wasm-tools", "--skip-manifest-update"], { env: dotnetEnv(), log: at("downloads", "workload.log") });
		if (!emscripten()) throw new Error(`the wasm-tools workload installed no Emscripten; see ${at("downloads", "workload.log")}`);
	}
	if (!exists(at("tools", "ilspycmd.exe"))) {
		say(`installing ilspycmd ${ILSPY}`);
		await run(DOTNET(), ["tool", "install", "ilspycmd", "--version", ILSPY, "--tool-path", at("tools")], { env: dotnetEnv(), log: at("downloads", "ilspycmd.log") });
	}
	if (cmake() === "cmake") {
		const zip = at("downloads", "cmake.zip");
		if (!exists(zip)) await download(CMAKE.url, zip);
		await unzip(zip, at("tools"));
	}
	if (ninja() === "ninja") {
		const zip = at("downloads", "ninja.zip");
		if (!exists(zip)) await download(NINJA.url, zip);
		await unzip(zip, at("tools"));
	}
	for (const src of SOURCES) await source(src);
}

async function git(argv, cwd) {
	await run("git", ["-c", "advice.detachedHead=false", ...argv], { cwd, quiet: true });
}
async function source({ name, url, commit, patches }) {
	const dir = at("src", name);
	const stamp = path.join(dir, ".mcweb-stardew");
	const want = JSON.stringify({ commit, patches: patches.map(([p]) => fs.readFileSync(path.join(TOOLS, p), "utf8")) });
	if (exists(stamp) && fs.readFileSync(stamp, "utf8") === want) return;
	say(`getting ${name} (${commit.slice(0, 10)})`);
	if (!exists(path.join(dir, ".git"))) {
		fs.mkdirSync(path.dirname(dir), { recursive: true });
		await git(["clone", "--no-checkout", url, dir]);
	}
	await git(["fetch", "--quiet", "origin", commit], dir).catch(() => {});
	await git(["checkout", "--force", commit], dir);
	await git(["submodule", "update", "--init", "--recursive", "--force"], dir);
	// Back to the pinned sources, then the patches.
	await git(["submodule", "foreach", "--recursive", "git checkout -- . && git clean -fdq"], dir);
	await git(["checkout", "--", "."], dir);
	await git(["clean", "-fdq", "--", "src"], dir);
	for (const [patch, sub] of patches) {
		await git(["apply", "--whitespace=nowarn", path.join(TOOLS, patch)], path.join(dir, sub));
	}
	fs.writeFileSync(stamp, want);
}

// The Emscripten that ships in the wasm-tools workload (same compiler as the final link).
function emscripten() {
	const packs = at("dotnet", "packs");
	if (!exists(packs)) return null;
	const sdk = fs.readdirSync(packs).find((n) => /^Microsoft\.NET\.Runtime\.Emscripten\.[\d.]+\.Sdk\.win-x64$/.test(n));
	if (!sdk) return null;
	const emVersion = sdk.split(".").slice(4, 7).join(".");
	const versions = fs.readdirSync(path.join(packs, sdk));
	const v = versions.sort().at(-1);
	const pack = (kind) => path.join(packs, `Microsoft.NET.Runtime.Emscripten.${emVersion}.${kind}.win-x64`, v, "tools");
	const tools = pack("Sdk");
	if (!exists(path.join(tools, "emscripten", "emcc.py"))) return null;
	return {
		toolchain: path.join(tools, "emscripten", "cmake", "Modules", "Platform", "Emscripten.cmake"),
		env: {
			EMSDK_PYTHON: path.join(pack("Python"), "python.exe"),
			DOTNET_EMSCRIPTEN_LLVM_ROOT: path.join(tools, "bin"),
			DOTNET_EMSCRIPTEN_BINARYEN_ROOT: tools + path.sep,
			DOTNET_EMSCRIPTEN_NODE_JS: path.join(pack("Node"), "bin", "node.exe"),
			EM_CONFIG: path.join(tools, "emscripten", ".emscripten"),
			EM_CACHE: path.join(pack("Cache"), "emscripten", "cache"),
			PATH: [path.join(tools, "emscripten"), path.join(tools, "bin"), at("tools", CMAKE.dir, "bin"), at("tools"), process.env.PATH].join(";"),
		},
	};
}

// ---- natives ----
// CMake and Ninja: the downloaded ones, else ones already on this PC.
const onPath = (name) => (process.env.PATH || "").split(";").map((d) => path.join(d, name)).find(exists);
const cmake = () => [at("tools", CMAKE.dir, "bin", "cmake.exe")].find(exists) || onPath("cmake.exe") || "cmake";
const ninja = () => [at("tools", "ninja.exe")].find(exists) || onPath("ninja.exe") || "ninja";
async function natives() {
	const em = emscripten();
	if (!em) throw new Error("no Emscripten; run the tools step first");
	const statics = at("statics");
	const stamp = path.join(statics, ".mcweb-stardew");
	const want = JSON.stringify(SOURCES.map((s) => s.commit).concat(fs.readFileSync(path.join(TOOLS, "terraria", "patches", "FNA3D-emscripten.patch"), "utf8")));
	const outputs = ["SDL3.a", "FNA3D.a", "libmojoshader.a", "FAudio.a"].map((n) => path.join(statics, n));
	if (exists(stamp) && fs.readFileSync(stamp, "utf8") === want && outputs.every(exists)) return;
	fs.mkdirSync(statics, { recursive: true });
	const flags = "-pthread -msimd128 -O3";
	const fwd = (p) => p.split(path.sep).join("/");
	const build = at("build");
	const conf = async (name, src, extra) => {
		say(`building ${name} for the browser`);
		const log = path.join(build, `${name}.log`);
		fs.mkdirSync(build, { recursive: true });
		fs.rmSync(log, { force: true });
		await run(cmake(), ["-S", src, "-B", path.join(build, name), "-G", "Ninja", `-DCMAKE_MAKE_PROGRAM=${fwd(ninja())}`, `-DCMAKE_TOOLCHAIN_FILE=${fwd(em.toolchain)}`, "-DCMAKE_BUILD_TYPE=Release",
			`-DCMAKE_C_FLAGS=${flags}`, `-DCMAKE_CXX_FLAGS=${flags}`, ...extra], { env: em.env, log });
		await run(cmake(), ["--build", path.join(build, name), "-j", String(Math.max(2, os.cpus().length))], { env: em.env, log });
	};
	await conf("SDL3", at("src", "SDL"), ["-DSDL_SHARED=OFF", "-DSDL_STATIC=ON", "-DSDL_TESTS=OFF", "-DSDL_EXAMPLES=OFF", "-DSDL_PTHREADS=ON", "-DSDL_PTHREADS_SEM=ON"]);
	fs.copyFileSync(path.join(build, "SDL3", "libSDL3.a"), path.join(statics, "SDL3.a"));
	const sdl = [`-DSDL3_INCLUDE_DIRS=${fwd(at("src", "SDL", "include"))};${fwd(path.join(build, "SDL3", "include-revision"))}`, `-DSDL3_LIBRARIES=${fwd(path.join(statics, "SDL3.a"))}`];
	await conf("FNA3D", at("src", "FNA", "lib", "FNA3D"), ["-DBUILD_SDL3=ON", "-DBUILD_SHARED_LIBS=OFF", ...sdl]);
	fs.copyFileSync(path.join(build, "FNA3D", "libFNA3D.a"), path.join(statics, "FNA3D.a"));
	fs.copyFileSync(path.join(build, "FNA3D", "libmojoshader.a"), path.join(statics, "libmojoshader.a"));
	await conf("FAudio", at("src", "FNA", "lib", "FAudio"), ["-DBUILD_SDL3=ON", "-DBUILD_SHARED_LIBS=OFF", ...sdl]);
	fs.copyFileSync(path.join(build, "FAudio", "libFAudio.a"), path.join(statics, "FAudio.a"));
	fs.writeFileSync(stamp, want);
}

// ---- decompile ----
async function decompile(game) {
	const dll = path.join(game, "Stardew Valley.dll");
	const stamp = at("work", ".mcweb-stardew");
	const st = fs.statSync(dll);
	const want = JSON.stringify({ size: st.size, mtime: st.mtimeMs, ilspy: ILSPY });
	if (exists(stamp) && fs.readFileSync(stamp, "utf8") === want) return;
	const env = { ...dotnetEnv(), DOTNET_ROLL_FORWARD: "Major" };
	const ilspy = at("tools", "ilspycmd.exe");
	for (const name of ASSEMBLIES) {
		const out = at("work", name.replace(/ /g, ""));
		fs.rmSync(out, { recursive: true, force: true });
		fs.mkdirSync(out, { recursive: true });
		say(`decompiling ${name}.dll${name === "Stardew Valley" ? " (a few minutes)" : ""}`);
		await run(ilspy, ["-p", "-o", out, "--nested-directories", "-lv", "CSharp12_0", path.join(game, `${name}.dll`)], { env, log: `${out}.log` });
	}
	const cs6 = at("work", "csharp6");
	fs.rmSync(cs6, { recursive: true, force: true });
	fs.mkdirSync(cs6, { recursive: true });
	for (const type of CSHARP6) {
		// One type, printed: ilspycmd -t writes to standard out.
		const text = execFileSync(ilspy, ["-t", type, "-lv", "CSharp6", "-r", game, dll], { env: { ...process.env, ...env }, encoding: "utf8", maxBuffer: 256 << 20, windowsHide: true });
		fs.writeFileSync(path.join(cs6, `${type}.cs`), text);
	}
	fs.mkdirSync(at("libs"), { recursive: true });
	for (const name of LIBRARIES) {
		if (!exists(path.join(game, name))) throw new Error(`the game folder has no ${name}`);
		fs.copyFileSync(path.join(game, name), at("libs", name));
	}
	fs.writeFileSync(stamp, want);
}

// ---- the build projects (copied fresh from tools/stardew/project each time) ----
function projects() {
	const web = at("web");
	const copyTree = (from, to) => {
		fs.mkdirSync(to, { recursive: true });
		for (const item of fs.readdirSync(from, { withFileTypes: true })) {
			// Only the sources: bin/ and obj/ stay, so builds after the first are quicker.
			if (item.isFile()) copyIfChanged(path.join(from, item.name), path.join(to, item.name));
			else if (item.isDirectory()) copyTree(path.join(from, item.name), path.join(to, item.name));
		}
	};
	copyTree(path.join(HERE, "project"), web);
}
function copyIfChanged(src, dst) {
	const data = fs.readFileSync(src);
	if (exists(dst) && fs.readFileSync(dst).equals(data)) return;
	fs.writeFileSync(dst, data);
}

async function prepare() {
	say("applying the browser edits");
	await run(process.execPath, [path.join(HERE, "scripts", "prepare.mjs"), HOME], {});
}

async function publish() {
	projects();
	say(`building for the browser${AOT ? " with AOT: this takes 20-60 minutes and most of your RAM; close other programs" : ""}`);
	const log = at("build", AOT ? "publish-aot.log" : "publish-interp.log");
	fs.mkdirSync(at("build"), { recursive: true });
	fs.rmSync(log, { force: true });
	const started = Date.now();
	try {
		await run(DOTNET(), ["publish", "-c", "Release", "-nologo", "-clp:NoSummary", `-p:Aot=${AOT}`], { cwd: at("web", "StardewWeb"), env: dotnetEnv(), log });
	} catch (error) {
		const errors = fs.readFileSync(log, "utf8").split(/\r?\n/).filter((l) => /: error |error MSB|error :/.test(l));
		for (const line of [...new Set(errors)].slice(0, 20)) console.error(line.trim());
		throw error;
	}
	say(`built in ${Math.round((Date.now() - started) / 60000)} min`);
	await run(process.execPath, [path.join(TOOLS, "terraria", "scripts", "postpublish.mjs"), framework()], {});
}
const framework = () => at("web", "StardewWeb", "bin", "Release", "net10.0", "publish", "wwwroot", "_framework");

async function pack(game, version) {
	const { stripMusic } = await import(pathToUrl(path.join(HERE, "scripts", "xwb.mjs")));
	const { planGameFile, writeGameFile } = await import(pathToUrl(path.join(HERE, "scripts", "game-file.mjs")));
	// The wave banks without the music: each song keeps its length, as silence.
	const overrides = at("content-web");
	fs.rmSync(overrides, { recursive: true, force: true });
	for (const [name, r] of Object.entries(stripMusic(path.join(game, "Content", "XACT"), path.join(overrides, "XACT")))) {
		say(`${name}: music left out (${r.dropped} of ${r.entries} sounds), ${(r.bytes / 1048576).toFixed(0)} MB left`);
	}
	const options = { framework: framework(), content: path.join(game, "Content"), overrides, version, build: { aot: AOT, builder: 1, number: GAME_FILE_BUILD } };
	const plan = planGameFile(options);
	const out = path.resolve(value("--out") || path.join(os.homedir(), "Downloads", `Stardew_${GAME_FILE_BUILD}.svgame`));
	const total = plan.header.entries.reduce((n, e) => n + e.bytes, 0);
	say(`packing ${(total / 1048576).toFixed(0)} MB into ${out}`);
	const part = out + ".part";
	await writeGameFile(options, fs.createWriteStream(part));
	fs.renameSync(part, out);
	return out;
}
const pathToUrl = (p) => "file:///" + p.split(path.sep).join("/");

// ---- main ----
async function main() {
	if (process.platform !== "win32") fail("this builder runs on Windows (it builds from the Windows Steam version of Stardew Valley).");
	const game = findStardew();
	const version = fileVersion(path.join(game, "Stardew Valley.dll"));
	say(`Stardew Valley ${version || "(unknown version)"} at ${game}`);
	if (version && !version.startsWith(STARDEW_VERSION)) say(`note: these tools were made for Stardew Valley ${STARDEW_VERSION}; ${version} may need updated edits`);
	say(`build folder: ${HOME}`);
	fs.mkdirSync(HOME, { recursive: true });
	const from = STEPS.indexOf(FROM);
	const step = (name) => STEPS.indexOf(name) >= from;
	if (step("tools")) await tools();
	if (step("natives")) await natives();
	if (step("decompile")) await decompile(game);
	if (step("prepare")) await prepare();
	if (step("publish")) await publish();
	const out = await pack(game, version);
	say(`done: ${out}`);
	say("Load it on the Stardew Valley page (LOAD GAME FILE). It's your own copy: keep it private and don't share or upload it.");
}

main().catch((error) => fail(error?.stack || String(error)));
