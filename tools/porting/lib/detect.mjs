// Works out which engine a game folder (or file) was made with, and what that means for
// bringing it to MC-Web. Reads only: never changes the game folder.
import fs from "node:fs";
import path from "node:path";
import { exists, walk } from "./util.mjs";
import { asarHasLocalPage, missingAsarPage } from "./engines/html.mjs";

// How much work each route is (shown by `port.mjs detect`, explained in docs/PORTING-GUIDE.md):
//   auto     port.mjs builds the game file by itself (it may still need small edits)
//   semi     port.mjs does the steps it can; some game-specific fixes by hand
//   manual   a real porting project (days): compile/translate the game's code
//   rebuild  the code can't be translated; only a rebuild around the game's own assets/data
//   no       no browser route today (stream it instead)
const R = (o) => o;

function readHead(file, n = 4096) {
	try {
		const fd = fs.openSync(file, "r");
		const b = Buffer.alloc(Math.min(n, fs.fstatSync(fd).size));
		fs.readSync(fd, b, 0, b.length, 0);
		fs.closeSync(fd);
		return b;
	} catch { return Buffer.alloc(0); }
}
function readTail(file, n) {
	const fd = fs.openSync(file, "r");
	const size = fs.fstatSync(fd).size;
	const b = Buffer.alloc(Math.min(n, size));
	fs.readSync(fd, b, 0, b.length, size - b.length);
	fs.closeSync(fd);
	return { b, size };
}
/** Search a (possibly large) file for any of the byte strings, 8 MB at a time. */
function fileHas(file, needles, limit = 512 << 20) {
	const fd = fs.openSync(file, "r");
	const size = Math.min(fs.fstatSync(fd).size, limit);
	const bufs = needles.map((s) => Buffer.from(s, "latin1"));
	const chunk = Buffer.alloc(8 << 20);
	const found = new Set();
	for (let pos = 0; pos < size; pos += chunk.length - 64) {
		const n = fs.readSync(fd, chunk, 0, chunk.length, pos);
		const view = chunk.subarray(0, n);
		bufs.forEach((b, i) => { if (view.includes(b)) found.add(needles[i]); });
		if (found.size === needles.length || n < chunk.length) break;
	}
	fs.closeSync(fd);
	return found;
}

/** Godot pack header: { format, version, encrypted } or null. buf starts at "GDPC". */
export function godotHeader(buf) {
	if (buf.toString("latin1", 0, 4) !== "GDPC") return null;
	const format = buf.readUInt32LE(4);
	const [major, minor, patch] = [8, 12, 16].map((o) => buf.readUInt32LE(o));
	const flags = format >= 2 ? buf.readUInt32LE(20) : 0;
	return { format, major, minor, patch, version: `${major}.${minor}.${patch}`, encrypted: !!(flags & 1) };
}
/** A pack glued to the end of a Godot .exe: { start, size } or null. Trailer = u64 pack size | "GDPC". */
export function embeddedPck(exe) {
	const { b, size } = readTail(exe, 12);
	if (b.length < 12 || b.toString("latin1", 8, 12) !== "GDPC") return null;
	const pckSize = Number(b.readBigUInt64LE(0));
	const start = size - 12 - pckSize;
	return start > 0 ? { start, size: pckSize } : null;
}

export function detect(target) {
	target = path.resolve(target);
	if (!exists(target)) return R({ engine: "missing", label: "Not found", verdict: "no", notes: [`${target} doesn't exist`] });
	const stat = fs.statSync(target);
	const dir = stat.isDirectory() ? target : path.dirname(target);
	const single = stat.isDirectory() ? null : target;
	// A file list limited to a sensible depth (a game can hold 100k files).
	let files = [];
	try { files = single ? [{ rel: path.basename(single), full: single }] : walk(dir).slice(0, 200000); } catch { /* unreadable */ }
	const rels = files.map((f) => f.rel.toLowerCase());
	const has = (re) => rels.some((r) => re.test(r));
	const pick = (re) => files.filter((f) => re.test(f.rel.toLowerCase()));
	const top = (re) => files.filter((f) => !f.rel.includes("/") && re.test(f.rel.toLowerCase()));
	const exes = top(/\.exe$/).filter((f) => !/unitycrashhandler|crashpad|uninst|setup|redist|dxsetup|vc_redist|launcher\.exe$/.test(f.rel.toLowerCase()));
	const ev = [];
	const out = (o) => ({ dir, evidence: ev, notes: [], ...o });

	// ---- single files handed over directly ----
	if (single) {
		const lower = single.toLowerCase();
		if (lower.endsWith(".swf")) return out({ engine: "flash", label: "Flash (SWF)", verdict: "auto", route: "flash", main: single });
		if (lower.endsWith(".love")) return out({ engine: "love", label: "LÖVE (.love)", verdict: "auto", route: "love", main: single });
		if (lower.endsWith(".pck")) { const h = godotHeader(readHead(single, 64)); if (h) return out({ engine: `godot${h.major}`, label: `Godot ${h.version}`, version: h.version, verdict: "auto", route: "godot", pck: single, ...h }); }
		if (lower.endsWith(".apk")) return out({ engine: "apk", label: "Android APK", verdict: "manual", route: "apk", notes: ["Unity APKs (assets/bin/Data inside) go through AssetRipper like a Unity Mono game. Native APKs (lib/*.so, no Unity) need the Angry Birds route: an ARM emulator page. See the guide, section Android."] });
		if (lower.endsWith(".jar")) return out({ engine: "java", label: "Java (.jar)", verdict: "manual", route: "java" });
		if (lower.endsWith(".exe")) { /* fall through to the folder checks with this exe */ }
	}

	// ---- Unity ----
	const dataDirs = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && /_data$/i.test(d.name) && (exists(path.join(dir, d.name, "globalgamemanagers")) || exists(path.join(dir, d.name, "data.unity3d")) || exists(path.join(dir, d.name, "mainData"))));
	if (dataDirs.length) {
		const data = path.join(dir, dataDirs[0].name);
		const ggm = ["globalgamemanagers", "data.unity3d", "mainData"].map((n) => path.join(data, n)).find(exists);
		const version = readHead(ggm, 2048).toString("latin1").match(/(20\d\d|[56]|6000)\.\d+\.\d+[abfpx]\d+/)?.[0] || "unknown";
		const mono = exists(path.join(data, "Managed", "Assembly-CSharp.dll"));
		const il2cpp = exists(path.join(dir, "GameAssembly.dll")) || exists(path.join(data, "il2cpp_data"));
		const managed = mono ? fs.readdirSync(path.join(data, "Managed")).map((n) => n.toLowerCase()) : [];
		const sa = exists(path.join(data, "ScriptingAssemblies.json")) ? fs.readFileSync(path.join(data, "ScriptingAssemblies.json"), "utf8").toLowerCase() : "";
		const lib = (name) => managed.some((n) => n.includes(name)) || sa.includes(name);
		const notes = [];
		const hdrp = lib("highdefinition");
		const urp = lib("renderpipelines.universal");
		if (hdrp) notes.push("HDRP: Unity can't build HDRP for the web. Only a full render-pipeline swap to URP would work (very large job). Treat as 'no' unless the game is small.");
		if (urp) notes.push("URP: fine on the web (WebGL 2). Its shaders come out of AssetRipper as placeholders and must be rebuilt (see PEAK, guide section Unity > Shaders).");
		if (lib("steamworks")) notes.push("Steamworks: every Steam call must be stubbed out or replaced by the site (achievements -> nothing, lobbies -> the site relay).");
		if (lib("photon")) notes.push("Photon networking: either run offline mode, or answer Photon in the browser over the site relay (Escapists 2 MCWebNet.cs did this).");
		if (lib("mirror") || lib("netcode") || lib("fishnet")) notes.push("Mirror/Netcode/FishNet: needs a WebSocket/WebRTC transport over the site relay.");
		if (lib("rewired")) notes.push("Rewired input: copy the game's own Rewired_Core.dll back over AssetRipper's rewritten one (GOI gotcha).");
		if (exists(path.join(data, "StreamingAssets", "aa"))) notes.push("Addressables (StreamingAssets/aa): the bundles carry Windows-only shaders; they must be exported and rebuilt with the project (PEAK maps).");
		if (has(/wwise|aksoundengine|\.bnk$/)) notes.push("Wwise audio: no web runtime in old Unity. Either convert the banks to Unity audio or ship silent (Escapists 2 shipped silent on the user's call).");
		if (has(/fmodstudio|\.bank$/)) notes.push("FMOD: FMOD has an HTML5 build, but the game's FMOD version must match; often easier to convert to Unity audio.");
		ev.push(`${dataDirs[0].name}/ with ${path.basename(ggm)}`, mono ? "Managed/Assembly-CSharp.dll (Mono)" : "", il2cpp ? "GameAssembly.dll (IL2CPP)" : "");
		if (il2cpp && !mono) return out({ engine: "unity-il2cpp", label: `Unity ${version} (IL2CPP)`, version, verdict: "rebuild", route: "unity-il2cpp", dataDir: data, notes: ["The game's C# was compiled to machine code. AssetRipper still exports its scenes, art, sounds and data; the code needs Cpp2IL/Il2CppDumper + Ghidra and rewriting by hand (Among Us, BTD6). Guide section Unity IL2CPP.", ...notes] });
		return out({ engine: "unity-mono", label: `Unity ${version} (Mono)`, version, verdict: hdrp ? "no" : "semi", route: "unity", dataDir: data, notes });
	}

	// ---- Godot ----
	for (const f of [...top(/\.pck$/), ...pick(/\.pck$/)]) {
		const h = godotHeader(readHead(f.full, 64));
		if (h) {
			ev.push(`${f.rel} (Godot pack ${h.version}, format ${h.format})`);
			return out(godotResult(h, { pck: f.full, dir, has }));
		}
	}
	for (const e of exes) {
		const emb = embeddedPck(e.full);
		if (emb) {
			const fd = fs.openSync(e.full, "r"); const b = Buffer.alloc(64); fs.readSync(fd, b, 0, 64, emb.start); fs.closeSync(fd);
			const h = godotHeader(b);
			if (h) { ev.push(`${e.rel} has a Godot pack inside (${h.version})`); return out(godotResult(h, { exe: e.full, embedded: emb, dir, has })); }
		}
	}

	// ---- RPG Maker ----
	if (has(/(^|\/)js\/rmmz_core\.js$/)) return out({ engine: "rpgmaker-mz", label: "RPG Maker MZ (HTML5)", verdict: "auto", route: "html", web: path.dirname(pick(/(^|\/)js\/rmmz_core\.js$/)[0].full).replace(/[\\/]js$/, ""), notes: ["Already HTML5 on NW.js. Packed as an HTML game; nw.js-only plugins (greenworks/steam) are removed."] });
	if (has(/(^|\/)js\/rpg_core\.js$/)) return out({ engine: "rpgmaker-mv", label: "RPG Maker MV (HTML5)", verdict: "auto", route: "html", web: path.dirname(pick(/(^|\/)js\/rpg_core\.js$/)[0].full).replace(/[\\/]js$/, ""), notes: ["Already HTML5 on NW.js. Packed as an HTML game."] });
	if (has(/^rpg_rt\.(ldb|lmt)$/)) return out({ engine: "rpgmaker-2k", label: "RPG Maker 2000/2003", verdict: "semi", route: "easyrpg", notes: ["EasyRPG Player has an official web build (easyrpg.org/player): it runs the game folder as is. Guide section RPG Maker 2000/2003."] });
	if (has(/\.rgss3a$|rgss3\d*\.dll$/)) return out({ engine: "rpgmaker-vxace", label: "RPG Maker VX Ace (RGSS3, Ruby)", verdict: "manual", route: "rgss", notes: ["mkxp-z (open-source RGSS player) can be built with Emscripten; no maintained web build exists. Guide section RPG Maker XP/VX/VX Ace."] });
	if (has(/\.rgss2a$|rgss2\d*\.dll$|\.rgssad$|rgss1\d*\.dll$|rgss10\d+\.dll$/)) return out({ engine: "rpgmaker-xp-vx", label: "RPG Maker XP/VX (RGSS1/2)", verdict: "manual", route: "rgss" });

	// ---- Ren'Py ----
	if (has(/^renpy\//) && has(/^game\//)) {
		const vc = files.find((f) => /^renpy\/vc_version\.py$/i.test(f.rel));
		const version = vc ? fs.readFileSync(vc.full, "utf8").match(/version\s*=\s*u?['"]([\d.]+)/)?.[1] : "unknown";
		return out({ engine: "renpy", label: `Ren'Py ${version}`, version, verdict: "semi", route: "renpy", notes: ["Ren'Py has an official web export (RenPyWeb). Needs the Ren'Py SDK of the same version (renpy.org). .rpyc-only games work; .rpa archives are fine. Guide section Ren'Py."] });
	}

	// ---- LÖVE ----
	if (has(/^love\.dll$/) || top(/\.love$/).length) {
		const fused = exes.find((e) => fileHas(e.full, ["main.lua"], 1 << 30).size);
		return out({ engine: "love", label: "LÖVE (love2d)", verdict: "auto", route: "love", main: top(/\.love$/)[0]?.full || fused?.full, notes: ["Runs on love.js (LÖVE 11.4 for the web). Games for LÖVE 0.10 or older need changes. love.thread code must run on the main thread (Balatro did this)."] });
	}

	// ---- GameMaker ----
	if (has(/(^|\/)data\.win$/)) {
		return out({ engine: "gamemaker", label: "GameMaker (data.win)", verdict: "manual", route: "gamemaker", notes: [
			"GameMaker's runtime is closed. Two real routes: (1) UndertaleModTool decompiles the GML from data.win and a translator turns it into JS for a web GameMaker runtime of our own (the Deltarune Roblox port did this into Luau: weeks of work); (2) if the game was built with YYC (no bytecode in data.win, CODE chunk empty), there is no code to translate at all.",
		] });
	}

	// ---- Clickteam Fusion ----
	for (const e of exes) {
		const found = fileHas(e.full, ["PAMU", "PAME", "mmfs2"]);
		if (found.has("PAMU") || found.has("PAME")) {
			return out({ engine: "clickteam", label: "Clickteam Fusion 2.5", verdict: "manual", route: "clickteam", exe: e.full, notes: ["Chowdren (open-source Clickteam -> C++ translator) + Emscripten: the FNAF Collection route (FNAFPort/tools/run_all.sh). Extensions the game uses each need a Chowdren implementation. Guide section Clickteam."] });
		}
	}

	// ---- Adventure Game Studio ----
	if (has(/^acsetup\.cfg$/) || has(/\.ags$/) || exes.some((e) => fileHas(e.full, ["Adventure Creator Game File"]).size)) {
		return out({ engine: "ags", label: "Adventure Game Studio", verdict: "semi", route: "ags", notes: ["The AGS engine has an Emscripten web build (github.com/adventuregamestudio/ags, Web port). Runs the game's .ags/.exe data as is. Guide section Adventure Game Studio."] });
	}

	// ---- Electron / NW.js / plain HTML5 / Construct ----
	const asar = pick(/(^|\/)resources\/app\.asar$/)[0];
	const appDir = pick(/(^|\/)resources\/app\/(package\.json|index\.html)$/)[0];
	const nw = top(/^package\.nw$/)[0];
	const rootIndex = top(/^index\.html$/)[0];
	if (asar || appDir || nw || (rootIndex && (has(/^nw\.dll$/) || has(/^package\.json$/) || has(/c[23]runtime\.js$/)))) {
		const construct = has(/c3runtime\.js$/) ? "Construct 3" : has(/c2runtime\.js$/) ? "Construct 2" : null;
		ev.push(asar ? asar.rel : appDir ? appDir.rel : nw ? nw.rel : rootIndex.rel);
		if (asar) {
			try {
				if (asarHasLocalPage(asar.full) === false) return out({
					engine: "html", label: "Electron desktop app", verdict: "no", route: "html",
					asar: asar.full, notes: [missingAsarPage],
				});
			} catch { /* the builder reports invalid archives */ }
		}
		return out({ engine: "html", label: construct ? `${construct} (HTML5 on NW.js/Electron)` : asar || appDir ? "Electron (HTML5)" : "NW.js / HTML5", verdict: "auto", route: "html", asar: asar?.full, web: appDir ? path.dirname(appDir.full) : rootIndex ? dir : null, nw: nw?.full, notes: ["The game is already a web page. Node/Electron-only code (fs, require, greenworks/steamworks.js) must be removed or answered by a small shim; port.mjs flags each one it finds."] });
	}

	// ---- Flash / AIR ----
	const swfs = pick(/\.swf$/).sort((a, b) => fs.statSync(b.full).size - fs.statSync(a.full).size);
	if (swfs.length) {
		const air = has(/meta-inf\/air\/application\.xml$/) || has(/adobe air/);
		return out({ engine: air ? "air" : "flash", label: air ? "Adobe AIR (Flash)" : "Flash (SWF)", verdict: "auto", route: "flash", main: swfs[0].full, swfs: swfs.map((s) => s.rel), notes: ["Runs on Ruffle (open-source Flash player in WebAssembly). AS3 support is good but not complete; AIR-only APIs (File, NativeWindow) need small byte-code patches (Henry Stickmin did this)."] });
	}

	// ---- .NET: XNA / FNA / MonoGame ----
	if (has(/(^|\/)fna\.dll$/) || has(/(^|\/)monogame\.framework\.dll$/) || has(/microsoft\.xna\.framework/) || (has(/\.xnb$/) && exes.length)) {
		const kind = has(/(^|\/)fna\.dll$/) ? "FNA" : has(/(^|\/)monogame\.framework\.dll$/) ? "MonoGame" : "XNA 4";
		return out({ engine: "dotnet-xna", label: `.NET game on ${kind}`, verdict: "manual", route: "dotnet", notes: ["The Terraria/Stardew route: ILSpy decompiles the game's own .exe/.dll, browser edits are applied, FNA + SDL3 + FNA3D + FAudio are built for WebAssembly, and .NET's wasm tools compile it (AOT). tools/terraria and tools/stardew are complete working examples. Guide section .NET (XNA/FNA/MonoGame)."] });
	}

	// ---- GoldSrc (Half-Life engine) ----
	if (has(/^valve\//) && has(/\.wad$/)) return out({ engine: "goldsrc", label: "GoldSrc (Half-Life engine)", verdict: "semi", route: "goldsrc", notes: ["Xash3D FWGS (open-source GoldSrc engine) has an Emscripten build; the game's own valve/ or mod folder is its data. The site had Counter-Strike 1.6 this way (later removed). Guide section GoldSrc."] });

	// ---- Defold ----
	if (has(/game\.arcd$/) && has(/game\.dmanifest$/)) return out({ engine: "defold", label: "Defold", verdict: "semi", route: "defold", notes: ["Defold archives (game.arcd/arci/dmanifest) run on Defold's own web engine (dmengine.js/wasm) of the SAME version. Untested on MC-Web. Guide section Defold."] });

	// ---- DOS ----
	if (has(/dosbox/) || has(/\.(com|bat)$/) && !exes.length) return out({ engine: "dos", label: "DOS game", verdict: "semi", route: "dos", notes: ["js-dos (DOSBox in WebAssembly) runs it. Package the DOS folder as a .jsdos bundle. Guide section DOS."] });

	// ---- engines with no browser route ----
	if (has(/content\/paks\/.*\.pak$/) || has(/(^|\/)engine\/binaries\//)) return out({ engine: "unreal", label: "Unreal Engine", verdict: "no", route: "stream", notes: ["Unreal's web export was removed after 4.23 and the game's code is native C++. Stream it (the site's streaming app) instead."] });
	if (has(/\.vpk$/) || has(/(^|\/)bin\/engine\.dll$/)) return out({ engine: "source", label: "Source engine", verdict: "no", route: "stream" });
	if (has(/^hlboot\.dat$/)) return out({ engine: "hashlink", label: "Haxe/HashLink (Heaps)", verdict: "manual", route: "hashlink", notes: ["hlboot.dat is HashLink bytecode. There is no web HashLink runtime; it would mean writing one or translating the bytecode (very large). Usually 'no'."] });
	if (has(/lime\.ndll$/)) return out({ engine: "openfl", label: "Haxe OpenFL/Lime (native)", verdict: "no", route: "stream", notes: ["Compiled to C++. If an older Flash build of the same game exists, use that (Ruffle)."] });
	if (has(/python\d+\.dll$/) || has(/\.pyz$/)) return out({ engine: "python", label: "Python (pygame/other)", verdict: "manual", route: "python", notes: ["pygbag runs pygame games in the browser, but needs the game's Python source (PyInstaller: pyinstxtractor + a .pyc decompiler; often incomplete for new Python versions)."] });
	if (top(/\.jar$/).length || has(/lwjgl/)) return out({ engine: "java", label: "Java", verdict: "manual", route: "java", notes: ["Minecraft-style: the site's own Java->WebAssembly route (huge). CheerpJ runs plain Java/Swing jars, not LWJGL/OpenGL games."] });

	if (!exes.length && files.length < 400) return out({ engine: "empty", label: "No game here", verdict: "no", route: "none", notes: [`Only ${files.length} files and no .exe: the game isn't installed in this folder (uninstalled games leave mod/log files behind). Install it in Steam, or point at the folder that has the .exe.`] });
	return out({ engine: "native", label: exes.length ? "Native (C/C++ or unknown engine)" : "Unknown", verdict: "no", route: "stream", notes: ["No translatable code or data format was found. Old 32-bit Windows games might run in Boxedwine (x86 + Wine in WebAssembly); everything else: stream it."] });
}

function godotResult(h, { pck, exe, embedded, dir, has }) {
	const notes = [];
	let verdict = "auto";
	if (h.encrypted) { verdict = "manual"; notes.push("The pack is ENCRYPTED. It needs the game's 256-bit key (gdke / godot-key-extract can find it in the .exe) and a web engine built with that key. Guide section Godot > Encrypted packs."); }
	if (h.major === 4 && h.minor < 3) notes.push("Godot 4.0-4.2: runs on the 4.3 no-threads web engine (Dome Keeper did); a few 4.0/4.1 games hit API changes.");
	if (h.major === 4 && dir && (has(/godotsharp\.dll$/) || has(/^data_.*_windows/))) { verdict = "no"; notes.push("Godot 4 C#/.NET game: Godot 4 can't export C# to the web yet. Wait for engine support, or stream it."); }
	if (h.major === 3 && dir && has(/godotsharp\.dll$|\.mono\//)) { verdict = "no"; notes.push("Godot 3 Mono (C#) game: Godot 3's web export has no C# support."); }
	if (h.major < 3) { verdict = "manual"; notes.push("Godot 2 or older: no current web templates. Old 2.1 HTML5 templates exist but are untested."); }
	if (dir && has(/godotsteam|steam_api(64)?\.dll|\.gdnlib$|\.gdextension$/)) notes.push("Native plugins next to the game (GodotSteam/GDNative/GDExtension) can't load in a browser. port.mjs blanks the pack's _custom_features (store builds pick their own code path on 'steam'/'epic'); if the game still calls Steam without checking, its scripts need a patch.");
	return { engine: `godot${h.major}`, label: `Godot ${h.version}`, version: h.version, major: h.major, minor: h.minor, patch: h.patch, packFormat: h.format, verdict, route: "godot", pck, exe, embedded, notes };
}
