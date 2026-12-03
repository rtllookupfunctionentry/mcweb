// Edits that turn AssetRipper's export of the Windows build of Getting Over It
// into the project the MC-Web browser build is made from.
//
// Usage: node webpatch.mjs <ExportedProject-dir> <game folder> [<Unity Editor dir>]
// Every rule must match (or already be applied): if one doesn't, the export
// differs from the one these were written for (another game or AssetRipper
// version) and the script stops. Running it twice changes nothing.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILES = path.join(HERE, "..", "files");
const WEB = "Application.platform == RuntimePlatform.WebGLPlayer";
const SCRIPTS = "Assets/Scripts/Assembly-CSharp/";

// [file, from, to]: `from` must appear exactly once, or `to` must already be there.
export const EDITS = [
	// No Steam in the browser: SteamManager.Initialized stays false, and every
	// Steam call in the game checks it first.
	[SCRIPTS + "SteamManager.cs",
		"\t\tUnityEngine.Object.DontDestroyOnLoad(base.gameObject);\r\n",
		"\t\tUnityEngine.Object.DontDestroyOnLoad(base.gameObject);\r\n\t\tif (" + WEB + ")\r\n\t\t{\r\n\t\t\treturn;\r\n\t\t}\r\n"],
	// The summit chat room is gone (see files/.../BrowserControl.cs): a finished
	// run always goes to the game's own offline ending, where the page shows
	// the MC-Web leaderboard.
	[SCRIPTS + "Scroller.cs",
		"\t\t\tSceneManager.LoadScene(\"Reward Loader\");",
		"\t\t\tSceneManager.LoadScene(\"Reward Loader Offline\");"],
	// The run's time goes to the leaderboard when the end credits start.
	[SCRIPTS + "Scroller.cs",
		"\t\t\tPlayerPrefs.SetFloat(\"LastTime\", narrator.timePlayedThisGame);\r\n",
		"\t\t\tPlayerPrefs.SetFloat(\"LastTime\", narrator.timePlayedThisGame);\r\n\t\t\tMCWeb.Finished(narrator.timePlayedThisGame);\r\n"],
	// Each autosave checks that its XML starts with "<?" and ends with ">", but
	// the text read back starts with the UTF-8 byte order mark and runs on into
	// the stream's unused (zero) bytes. Desktop .NET's culture-aware StartsWith/
	// EndsWith skip those invisible characters; the browser build compares them
	// as they are, so every save failed the check and was never kept. Read only
	// the written bytes, without the mark (the loader accepts either).
	[SCRIPTS + "Saviour.cs",
		"\t\tsaveString = Encoding.UTF8.GetString(stream.GetBuffer());\r\n",
		"\t\tstreamWriter.Flush();\r\n\t\tsaveString = Encoding.UTF8.GetString(stream.GetBuffer(), 0, (int)stream.Length).TrimStart('\\uFEFF');\r\n"],
	// First run in the browser starts on "Good" instead of "Great": lighter
	// post effects (FXAA instead of SMAA) and fewer cloud steps, for Chromebooks.
	// The menu still offers every level.
	[SCRIPTS + "SettingsManager.cs",
		"\t\t\tQualitySettings.SetQualityLevel(4);\r\n\t\t\tPlayerPrefs.SetInt(\"Quality\", 4);\r\n\t\t\tcurrentQualityText.text = qualityNames[4];\r\n\t\t\tSetPostFXQuality(4);\r\n",
		"\t\t\tint firstQuality = (" + WEB + ") ? 3 : 4;\r\n\t\t\tQualitySettings.SetQualityLevel(firstQuality);\r\n\t\t\tPlayerPrefs.SetInt(\"Quality\", firstQuality);\r\n\t\t\tcurrentQualityText.text = qualityNames[firstQuality];\r\n\t\t\tSetPostFXQuality(firstQuality);\r\n"],
	// A browser reports no screen resolutions (the game draws at the window's
	// size), which left the menu's Resolution box empty.
	[SCRIPTS + "SettingsManager.cs",
		"\t\tresolutionDropdown.AddOptions(list);\r\n",
		"\t\tif (" + WEB + ")\r\n\t\t{\r\n\t\t\tlist.Clear();\r\n\t\t\tlist.Add(\"Fits the window\");\r\n\t\t\tresolutionDropdown.interactable = false;\r\n\t\t}\r\n\t\tresolutionDropdown.AddOptions(list);\r\n"],
	// The page runs fullscreen itself (PLAY, hold Esc to leave); the game's own
	// toggle would fullscreen just its canvas inside the page.
	[SCRIPTS + "SettingsManager.cs",
		"\t\tfullscreenToggle.isOn = flag;\r\n",
		"\t\tfullscreenToggle.isOn = flag;\r\n\t\tfullscreenToggle.interactable = !(" + WEB + ");\r\n"],
	// Quit on the title menu: a web page can't close itself (Unity's Quit just
	// freezes the canvas), so the page closes the game instead.
	[SCRIPTS + "Loader.cs",
		"\tpublic void DoQuit()\r\n\t{\r\n\t\tApplication.Quit();\r\n",
		"\tpublic void DoQuit()\r\n\t{\r\n\t\tif (" + WEB + ")\r\n\t\t{\r\n\t\t\tMCWeb.Quit();\r\n\t\t\treturn;\r\n\t\t}\r\n\t\tApplication.Quit();\r\n"],
	// Rewired's Windows input library is left out (see WINDOWS_ONLY). Without a
	// platform initializer Rewired reads Unity's own input, which is what the
	// game uses in the browser (mouse, keyboard and gamepads).
	[SCRIPTS + "Rewired/Utils/ExternalTools.cs",
		"using Rewired.Utils.Platforms.Windows;\r\n",
		""],
	[SCRIPTS + "Rewired/Utils/ExternalTools.cs",
		"GetPlatformInitializer()\r\n\t\t{\r\n\t\t\treturn Main.GetPlatformInitializer();",
		"GetPlatformInitializer()\r\n\t\t{\r\n\t\t\treturn null;"],
	// The browser has no threads. Curvy's own source turns threading off for
	// WebGL, but the game was built for Windows, so the spline the progress
	// meter follows (LevelSpline) would wait on threads that never run.
	[SCRIPTS + "FluffyUnderware/Curvy/CurvySpline.cs",
		"\t\t\t\treturn m_UseThreading;\r\n",
		"\t\t\t\treturn false; // no threads in the browser\r\n"],
	// The chat room's scene is not built.
	["ProjectSettings/EditorBuildSettings.asset",
		"  - enabled: 1\n    path: Assets/Scenes/Reward Loader.unity\n    guid: 17fc3ded3dfe46a409c89ade9de8f0b8\n",
		""],
	// The clouds' 3D noise comes out as its 128 slices stacked in one image:
	// tell the importer how to cut it back into a 128x128x128 texture.
	["Assets/Resources/3DNoise.png.meta",
		"  flipbookRows: 0\n  flipbookColumns: 0\n",
		"  flipbookRows: 128\n  flipbookColumns: 1\n"],
	// Standard and SpeedTree are on the always-included list, which builds every
	// variant: 1.2 GB of Standard alone, all unpacked when the shader loads (the
	// game ran out of memory before its first scene). Off the list, Unity builds
	// the variants the game's materials use.
	["ProjectSettings/GraphicsSettings.asset", "  - {fileID: 46, guid: 0000000000000000f000000000000000, type: 0}\n", ""],
	["ProjectSettings/GraphicsSettings.asset", "  - {fileID: 14000, guid: 0000000000000000f000000000000000, type: 0}\n", ""],
	// And only what the scenes use: Exp2 fog (the mountain; the rest have none),
	// baked Subtractive lightmaps, no GPU instancing.
	["ProjectSettings/GraphicsSettings.asset",
		"  m_LightmapStripping: 0\n  m_FogStripping: 0\n  m_InstancingStripping: 0\n  m_LightmapKeepPlain: 1\n  m_LightmapKeepDirCombined: 1\n"
			+ "  m_LightmapKeepDynamicPlain: 1\n  m_LightmapKeepDynamicDirCombined: 1\n  m_LightmapKeepShadowMask: 1\n  m_LightmapKeepSubtractive: 1\n"
			+ "  m_FogKeepLinear: 1\n  m_FogKeepExp: 1\n  m_FogKeepExp2: 1\n",
		"  m_LightmapStripping: 1\n  m_FogStripping: 1\n  m_InstancingStripping: 1\n  m_LightmapKeepPlain: 1\n  m_LightmapKeepDirCombined: 1\n"
			+ "  m_LightmapKeepDynamicPlain: 0\n  m_LightmapKeepDynamicDirCombined: 0\n  m_LightmapKeepShadowMask: 0\n  m_LightmapKeepSubtractive: 1\n"
			+ "  m_FogKeepLinear: 0\n  m_FogKeepExp: 0\n  m_FogKeepExp2: 1\n"],
];

// The chat room: its scene and the embedded Chromium it ran in. Then package
// assemblies the build carried that nothing in the game uses (store, ads, VR
// tracking, Timeline, JSON): no script or asset refers to them, and the XR one
// can't be built for the web at all.
export const DELETE = [
	"Assets/Scenes/Reward Loader.unity",
	"Assets/Scenes/Reward Loader",
	SCRIPTS + "ZenFulcrum",
	"Assets/Plugins/ZFBrowser.dll",
	...["ArabicSupport", "Newtonsoft.Json", "Purchasing.Common", "System.Runtime.CompilerServices.Unsafe", "Unity.Analytics.DataPrivacy",
		"Unity.Timeline", "UnityEngine.Advertisements", "UnityEngine.Monetization", "UnityEngine.Purchasing", "UnityEngine.Purchasing.AppleCore",
		"UnityEngine.Purchasing.AppleMacosStub", "UnityEngine.Purchasing.AppleStub", "UnityEngine.Purchasing.Codeless",
		"UnityEngine.Purchasing.SecurityCore", "UnityEngine.Purchasing.SecurityStub", "UnityEngine.Purchasing.Stores",
		"UnityEngine.Purchasing.WinRTCore", "UnityEngine.Purchasing.WinRTStub", "UnityEngine.SpatialTracking", "UnityEngine.XR.LegacyInputHelpers",
	].map((name) => `Assets/Plugins/${name}.dll`),
];

// Plugins that only work on Windows: kept for the Windows player, left out of the web build.
export const WINDOWS_ONLY = ["Assets/Plugins/Rewired_Windows.dll.meta"];

const WINDOWS_ONLY_PLATFORMS = [
	"  platformData:",
	"  - first:",
	"      Any:",
	"    second:",
	"      enabled: 0",
	"      settings: {}",
	"  - first:",
	"      Editor: Editor",
	"    second:",
	"      enabled: 0",
	"      settings:",
	"        DefaultValueInitialized: true",
	"  - first:",
	"      Standalone: Win64",
	"    second:",
	"      enabled: 1",
	"      settings: {}",
	"",
].join("\n");

export function applyEdit(root, [file, from, to]) {
	const full = path.join(root, file);
	const src = fs.readFileSync(full, "utf8");
	// Done already: the new text is there (an insertion keeps `from` inside `to`),
	// or, for an edit that deletes text, the text is gone.
	if (to ? src.includes(to) : !src.includes(from)) return false;
	const at = src.indexOf(from);
	if (at < 0 || src.indexOf(from, at + 1) >= 0) throw new Error(`webpatch: ${file}: expected text ${at < 0 ? "not found" : "found twice"}:\n${from}`);
	fs.writeFileSync(full, src.slice(0, at) + to + src.slice(at + from.length));
	return true;
}

export function windowsOnly(root, file) {
	const full = path.join(root, file);
	const src = fs.readFileSync(full, "utf8");
	if (src.includes("Standalone: Win64")) return false;
	const out = src.replace(/  platformData:\n[\s\S]*?(?=  output:\n)/, WINDOWS_ONLY_PLATFORMS);
	if (out === src) throw new Error(`webpatch: ${file}: no platformData block`);
	fs.writeFileSync(full, out);
	return true;
}

function remove(root, rel) {
	let n = 0;
	for (const p of [rel, rel + ".meta"]) {
		const full = path.join(root, p);
		if (fs.existsSync(full)) { fs.rmSync(full, { recursive: true, force: true }); n = 1; }
	}
	return n;
}

// Copies files/ over the project. A replaced script keeps the export's .meta
// (its GUID), so the scenes' references to it still resolve.
function copyFiles(root, dir = FILES, rel = "") {
	let n = 0;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const src = path.join(dir, entry.name), dst = path.join(root, rel, entry.name);
		if (entry.isDirectory()) { fs.mkdirSync(dst, { recursive: true }); n += copyFiles(root, src, path.join(rel, entry.name)); continue; }
		const data = fs.readFileSync(src);
		if (fs.existsSync(dst) && fs.readFileSync(dst).equals(data)) continue;
		fs.writeFileSync(dst, data);
		n++;
	}
	return n;
}

// The lightmaps are 2048x2048 DXT5 with full mip chains (about 100 MB in the
// main scene). Dropping the top mip makes them 1024x1024 at a quarter of the
// size; the blocks below it are already the 1024 level, so nothing is re-encoded.
const BLOCK_BYTES = { 10: 8, 12: 16 }; // DXT1, DXT5

export function halveLightmap(file, minSize = 1024) {
	const src = fs.readFileSync(file, "latin1");
	const num = (key) => Number((src.match(new RegExp(`\\n  ${key}: (\\d+)\\n`)) || [])[1]);
	const w = num("m_Width"), h = num("m_Height"), mips = num("m_MipCount"), format = num("m_TextureFormat");
	if (!BLOCK_BYTES[format] || Math.min(w, h) <= minSize || mips < 2 || !/\n  m_LightmapFormat: /.test(src)) return false;
	const top = Math.ceil(w / 4) * Math.ceil(h / 4) * BLOCK_BYTES[format];
	const size = num("m_CompleteImageSize");
	const at = src.indexOf("\n  _typelessdata: ");
	if (at < 0 || num("image data") !== size) throw new Error(`webpatch: ${file}: unexpected texture layout`);
	const start = at + "\n  _typelessdata: ".length, end = src.indexOf("\n", start);
	if ((end - start) !== size * 2) throw new Error(`webpatch: ${file}: image data is ${(end - start) / 2} bytes, expected ${size}`);
	const set = (text, key, value) => text.replace(new RegExp(`\\n  ${key}: \\d+\\n`), `\n  ${key}: ${value}\n`);
	let head = src.slice(0, at + 1);
	head = set(head, "m_Width", w / 2);
	head = set(head, "m_Height", h / 2);
	head = set(head, "m_CompleteImageSize", size - top);
	head = set(head, "m_MipCount", mips - 1);
	head = set(head, "image data", size - top);
	fs.writeFileSync(file, head + "  _typelessdata: " + src.slice(start + top * 2), "latin1");
	return true;
}

function halveLightmaps(root) {
	let n = 0;
	(function walk(dir) {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, e.name);
			if (e.isDirectory()) walk(p);
			else if (/^Lightmap-\d+_comp_(light|dir)\.texture2D$/.test(e.name)) n += halveLightmap(p);
		}
	})(path.join(root, "Assets", "Scenes"));
	return n;
}

// A .tgz's files as { path: Buffer } (ustar, with pax and GNU long names).
export function untgz(file) {
	const tar = zlib.gunzipSync(fs.readFileSync(file));
	const out = {};
	let longName = null;
	for (let at = 0; at + 512 <= tar.length;) {
		const header = tar.subarray(at, at + 512);
		if (header.every((b) => b === 0)) break;
		const str = (from, len) => header.toString("utf8", from, from + len).replace(/\0.*$/s, "");
		const size = parseInt(str(124, 12).trim() || "0", 8);
		const type = String.fromCharCode(header[156] || 48);
		const body = tar.subarray(at + 512, at + 512 + size);
		at += 512 + Math.ceil(size / 512) * 512;
		if (type === "x") { longName = (body.toString("utf8").match(/\d+ path=([^\n]*)\n/) || [])[1] || null; continue; }
		if (type === "L") { longName = body.toString("utf8").replace(/\0.*$/s, ""); continue; }
		const prefix = str(345, 155);
		const name = longName || (prefix ? prefix + "/" : "") + str(0, 100);
		longName = null;
		if (type === "0" || type === "\0") out[name] = Buffer.from(body);
	}
	return out;
}

// AssetRipper can't recover shader source, so the post-processing and
// TextMeshPro shaders come out as placeholders. Their real source ships with
// Unity itself (the packages in the editor's install folder): each one is put
// in the project in place of the placeholder with the same shader name, which
// keeps the placeholder's .meta (its GUID, which the game's assets refer to).
const PACKAGES = "Data/Resources/PackageManager/Editor";
// `include` is the package's own path in its #include lines, which then points at the copy.
const OFFICIAL = [
	{ tgz: "com.unity.postprocessing-3.2.2.tgz", from: "package/PostProcessing/Shaders/", to: "Assets/MCWeb/PostProcessing/Shaders/", skip: /^Editor\/|\.compute$|\.meta$/,
		include: "Packages/com.unity.postprocessing/PostProcessing/Shaders/" },
	{ tgz: "com.unity.textmeshpro-3.0.6.tgz", unitypackage: "package/Package Resources/TMP Essential Resources.unitypackage", from: "Assets/TextMesh Pro/Shaders/", to: "Assets/MCWeb/TextMeshPro/Shaders/", skip: /\.meta$/ },
];
const shaderName = (text) => (text.match(/^\s*Shader\s+"([^"]+)"/m) || [])[1];

function packageFiles(unity, pkg) {
	let files = untgz(path.join(unity, PACKAGES, pkg.tgz));
	if (pkg.unitypackage) {
		// A .unitypackage is a .tgz of <guid>/pathname + <guid>/asset pairs.
		const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "webpatch-")), "p.tgz");
		fs.writeFileSync(tmp, files[pkg.unitypackage]);
		const inner = untgz(tmp);
		fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
		files = {};
		for (const [name, data] of Object.entries(inner)) {
			const m = name.match(/^(?:\.\/)?([0-9a-f]{32})\/pathname$/);
			if (m && inner[`${m[1]}/asset`]) files[data.toString("utf8").split("\n")[0].trim()] = inner[`${m[1]}/asset`];
			else if (m && inner[`./${m[1]}/asset`]) files[data.toString("utf8").split("\n")[0].trim()] = inner[`./${m[1]}/asset`];
		}
	}
	return files;
}

function placeholders(root) {
	const byName = {};
	(function walk(dir) {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, e.name);
			if (e.isDirectory()) walk(p);
			else if (e.name.endsWith(".shader")) {
				const text = fs.readFileSync(p, "utf8");
				if (text.includes("//DummyShaderTextExporter")) byName[shaderName(text)] = p;
			}
		}
	})(path.join(root, "Assets"));
	return byName;
}

function officialShaders(root, unity) {
	let n = 0;
	const dummies = placeholders(root);
	for (const pkg of OFFICIAL) {
		const files = packageFiles(unity, pkg);
		const names = Object.keys(files).filter((name) => name.startsWith(pkg.from) && !pkg.skip.test(name.slice(pkg.from.length)));
		if (!names.some((name) => name.endsWith(".shader"))) throw new Error(`webpatch: no shaders in ${pkg.tgz}`);
		for (const name of names) {
			const dst = path.join(root, pkg.to, name.slice(pkg.from.length));
			fs.mkdirSync(path.dirname(dst), { recursive: true });
			let data = files[name];
			if (pkg.include && /\.(shader|hlsl|cginc)$/.test(name)) data = Buffer.from(data.toString("utf8").replaceAll(pkg.include, pkg.to));
			if (!fs.existsSync(dst) || !fs.readFileSync(dst).equals(data)) { fs.writeFileSync(dst, data); n++; }
			const dummy = name.endsWith(".shader") && dummies[shaderName(files[name].toString("utf8"))];
			if (!dummy) continue;
			fs.renameSync(dummy + ".meta", dst + ".meta");
			fs.rmSync(dummy);
			n++;
		}
	}
	return n;
}

// AssetRipper writes the plugin assemblies out again, and its copy of Rewired's
// obfuscated core trips IL2CPP ("interface method not implemented"). The game's
// own file goes in its place.
export const ORIGINAL_DLLS = ["Rewired_Core.dll"];

function originalDlls(root, game) {
	let n = 0;
	for (const name of ORIGINAL_DLLS) {
		const src = path.join(game, "GettingOverIt_Data", "Managed", name), dst = path.join(root, "Assets", "Plugins", name);
		if (!fs.existsSync(src)) throw new Error(`webpatch: no ${src}`);
		const data = fs.readFileSync(src);
		if (fs.readFileSync(dst).equals(data)) continue;
		fs.writeFileSync(dst, data);
		n++;
	}
	return n;
}

export const DEFAULT_UNITY = "C:/Program Files/Unity 2020.3.48f1/Editor";

export function webpatch(root, { unity = DEFAULT_UNITY, game } = {}) {
	if (!game) throw new Error("webpatch: the game folder is needed (its original assemblies)");
	let changed = 0;
	for (const edit of EDITS) changed += applyEdit(root, edit);
	for (const rel of DELETE) changed += remove(root, rel);
	for (const file of WINDOWS_ONLY) changed += windowsOnly(root, file);
	changed += originalDlls(root, game);
	changed += copyFiles(root);
	changed += halveLightmaps(root);
	changed += officialShaders(root, unity);
	return changed;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
	const [root, game, unity] = process.argv.slice(2);
	if (!root || !game) {
		console.error("usage: node webpatch.mjs <ExportedProject-dir> <game folder> [<Unity 2020.3.48f1 Editor dir>]");
		process.exit(2);
	}
	console.log(`webpatch: ${webpatch(root, { game, unity })} changes`);
}
