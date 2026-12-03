// Edits that turn AssetRipper's export of the Windows build of Stick Fight:
// The Game (Unity 5.6) into the Unity 2021.3 project the MC-Web browser
// build is made from.
//
//   node webpatch.mjs <ExportedProject-dir> <game folder>
//
// Every rule must match (or already be applied): if one doesn't, the export
// differs from the one these were written for and the script stops. Running
// it twice changes nothing. Rules are written with "\n"; a file with CRLF
// line ends is matched with CRLF.
//
// What the browser build changes:
// - Steam: Steamworks.NET's wrappers answer from MCWebSteam (the MC-Web page:
//   lobbies by invite code, packets over WebRTC, the site account as the
//   player), and its callbacks are delivered without Steam's native code.
// - The game's "join a random game" box asks the page for a friend's code.
// - Nothing goes online by itself: Unity's analytics and crash reports and
//   the game's install-attribution ping are off.
// - Controllers: an InControl profile for the browser's standard gamepads.
import fs from "node:fs";
import os from "node:os";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { untgz } from "../../gettingoverit/scripts/webpatch.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILES = path.join(HERE, "..", "files");
const ACS = "Assets/Scripts/Assembly-CSharp/";
const STEAMWORKS = "Assets/Plugins/Assembly-CSharp-firstpass/Steamworks/";

const insertAfter = (file, anchor, text) => [file, anchor, anchor + text];
const insertBefore = (file, anchor, text) => [file, anchor, text + anchor];

// [file, from, to]: `from` must appear exactly once, or `to` must already be there.
export const EDITS = [
	// ---- online play ----
	// The quick-match box: there's no list of public games, so the page asks
	// for a friend's invite code (and sends the join as a Steam invite would);
	// closing the code box goes back to the menu.
	insertAfter(ACS + "MatchmakingHandler.cs",
		"\tpublic void JoinRandomServer()\n\t{\n",
		"\t\tMCWebSteam.JoinCancelled -= OnWebJoinCancelled;\n\t\tMCWebSteam.JoinCancelled += OnWebJoinCancelled;\n\t\tMCWebSteam.AskForCode();\n\t\treturn;\n"),
	insertBefore(ACS + "MatchmakingHandler.cs",
		"\tpublic void JoinRandomServer()\n",
		"\tprivate static void OnWebJoinCancelled()\n\t{\n\t\tMCWebSteam.JoinCancelled -= OnWebJoinCancelled;\n\t\tLoadingScreenManager loadingScreenManager = UnityEngine.Object.FindObjectOfType<LoadingScreenManager>();\n\t\tif ((bool)loadingScreenManager)\n\t\t{\n\t\t\tloadingScreenManager.LoadThenFail();\n\t\t}\n\t}\n\n"),
	// The lobby's hint: friends join with the room code (shown top left by the page).
	[ACS + "ServerLobbyTextUI.cs", "\t\t\tm_Text.text = \"INVITE YOUR FRIENDS THROUGH STEAM\";\n", "\t\t\tm_Text.text = \"SHARE YOUR ROOM CODE (TOP LEFT)\";\n"],
	// A join that didn't get in says why (a Steam lobby join can't fail that way).
	insertAfter(ACS + "MultiplayerManager.cs",
		"\t\tDebug.Log(\"Joined Server!\");\n\t\tCSteamID cSteamID = new CSteamID(param.m_ulSteamIDLobby);\n",
		"\t\tif (param.m_EChatRoomEnterResponse != 1)\n\t\t{\n\t\t\tUnityEngine.Object.FindObjectOfType<LoadingScreenManager>().LoadThenFail((param.m_EChatRoomEnterResponse == 4) ? ConnectionErrorType.MatchFull : ConnectionErrorType.NoConnectionToHost, MCWebSteam.LastError);\n\t\t\treturn;\n\t\t}\n"),

	// ---- 8 players online (the game was made for 4) ----
	// Client slots, room size, and players 5-8's colours, name tags and win
	// counters (files/Assets/MCWeb/MCWebPlayers.cs).
	[ACS + "MultiplayerManager.cs", "\tprivate ConnectedClientData[] mConnectedClients = new ConnectedClientData[4];\n", "\tprivate ConnectedClientData[] mConnectedClients = new ConnectedClientData[MCWebPlayers.Max];\n"],
	[ACS + "MultiplayerManager.cs", "\t\tmConnectedClients = new ConnectedClientData[4];\n", "\t\tmConnectedClients = new ConnectedClientData[MCWebPlayers.Max];\n"],
	[ACS + "MultiplayerManager.cs", "\t\tm_Colors = instance.Colors;\n", "\t\tm_Colors = MCWebPlayers.Materials(instance.Colors);\n"],
	[ACS + "MultiplayerManager.cs", "new List<Controller>(4) { null, null, null, null };", "new List<Controller>(new Controller[MCWebPlayers.Max]);"],
	[ACS + "OnlineBox.cs", "MatchmakingHandler.Instance.CreateSteamLobby(4, true);", "MatchmakingHandler.Instance.CreateSteamLobby(MCWebPlayers.Max, true);"],
	[ACS + "MatchmakingHandler.cs", "\t\t\tCreateSteamLobby(4, false);\n", "\t\t\tCreateSteamLobby(MCWebPlayers.Max, false);\n"],
	insertAfter(ACS + "OnlinePlayerUI.cs", "\tprivate void Awake()\n\t{\n", "\t\tMCWebPlayers.Extend(ref mPlayerTexts, ref mPlayerColors, false);\n"),
	insertAfter(ACS + "WinCounterUI.cs", "\tprivate void Start()\n\t{\n", "\t\tMCWebPlayers.Extend(ref mPlayerWinTexts, ref mPlayerColors, true);\n"),
	// A player's packets go on channels 2 + 2 * index; 10 and 11 belong to the
	// level's moving objects, so players 5-8 use 12-19.
	[ACS + "NetworkPlayer.cs", "\t\tmUpdateChannel = mNetworkSpawnID * 2 + 2;\n", "\t\tmUpdateChannel = mNetworkSpawnID * 2 + ((mNetworkSpawnID < 4) ? 2 : 4);\n"],
	// Maps have 4 spawn points: players 5-8 start above players 1-4.
	insertAfter(ACS + "GameManager.cs",
		"\t\t\t\t\ttargetPosition = currentMapInfo.spawnPoints[num].localPosition;\n",
		"\t\t\t\t\tif (b >= currentMapInfo.spawnPoints.Length && currentMapInfo.spawnPoints.Length > 0)\n\t\t\t\t\t{\n\t\t\t\t\t\ttargetPosition = currentMapInfo.spawnPoints[b % currentMapInfo.spawnPoints.Length].localPosition + Vector3.up * 2f;\n\t\t\t\t\t}\n"),

	// ---- nothing online by itself ----
	// The install-attribution ping (to ldns.co).
	insertAfter(ACS + "SteamDataSuite/SteamDataAttribution.cs",
		"\t\tprivate IEnumerator HandleFormPost(string milestone, bool savePlayerPrefs)\n\t\t{\n",
		"\t\t\tyield break;\n"),
	// Renamed since 5.6 (the old name is an error in player builds).
	[ACS + "SteamDataSuite/SteamDataAttribution.cs", "\t\t\telse if (www.isError)\n", "\t\t\telse if (www.isNetworkError)\n"],
	// Unity 5.6's analytics event tracker (its own DLL, not in Unity 2021):
	// the end-of-match event it sent isn't sent.
	["Assets/Scripts/Assembly-CSharp/AnalytcisTrigger.cs", "\t[SerializeField]\n\tprivate AnalyticsTracker m_MatchEndTracker;\n\n", ""],
	["Assets/Scripts/Assembly-CSharp/AnalytcisTrigger.cs", "\t\tm_MatchEndTracker.TriggerEvent();\n", ""],
	// Gone from Unity's API since 5.6.
	[ACS + "GameManager.cs", "\t\tAnalytics.SetUserId(SteamUser.GetSteamID().m_SteamID.ToString());\n", ""],
	[ACS + "InControl/KeyInfo.cs", "Application.platform == RuntimePlatform.OSXPlayer || Application.platform == RuntimePlatform.OSXDashboardPlayer)", "Application.platform == RuntimePlatform.OSXPlayer)"],

	// ---- speed ----
	// Cap visual impact particles across all beams without changing hit detection,
	// explosion forces or damage.
	insertBefore(ACS + "LaserRaycast.cs", "\tprivate bool done;\n",
		"\tprivate static int webParticleFrame = -1;\n\tprivate static int webParticleBudget;\n\n"),
	[ACS + "LaserRaycast.cs", "\t\t\t\thitParts[j].Emit(particleNumbers[j]);\n",
		"\t\t\t\tif (webParticleFrame != Time.frameCount)\n\t\t\t\t{\n\t\t\t\t\twebParticleFrame = Time.frameCount;\n\t\t\t\t\twebParticleBudget = 64;\n\t\t\t\t}\n\t\t\t\tint count = Mathf.Min(particleNumbers[j], Mathf.Min(6, webParticleBudget));\n\t\t\t\tif (count > 0)\n\t\t\t\t{\n\t\t\t\t\thitParts[j].Emit(count);\n\t\t\t\t\twebParticleBudget -= count;\n\t\t\t\t}\n"],
	// Skip redundant transform writes on environmental laser beams. Keep
	// performing the collision query every frame so obstacles still stop them.
	[ACS + "LaserSpecialBehaviour.cs",
		"\t\tbase.transform.localScale = new Vector3(base.transform.localScale.x, base.transform.localScale.y, num);\n",
		"\t\tVector3 scale = base.transform.localScale;\n\t\tif (scale.z != num)\n\t\t{\n\t\t\tscale.z = num;\n\t\t\tbase.transform.localScale = scale;\n\t\t}\n"],
	// The page sizes the canvas and the browser paces frames (a fixed frame
	// rate would swap requestAnimationFrame for timers); the resolution list
	// is just "Browser".
	insertBefore(ACS + "OptionsHolder.cs",
		"\t\tList<Resolution> list = new List<Resolution>(Screen.resolutions).Distinct().ToList();\n\t\tlist.Sort((Resolution x, Resolution y) => x.width - y.width);\n\t\tif (resolutionIndex >= 0",
		"\t\tif (Application.platform == RuntimePlatform.WebGLPlayer)\n\t\t{\n\t\t\tApplication.targetFrameRate = -1;\n\t\t\treturn;\n\t\t}\n"),
	insertAfter(ACS + "SetTargetFrameRate.cs",
		"\tprivate void Start()\n\t{\n",
		"\t\tif (Application.platform == RuntimePlatform.WebGLPlayer)\n\t\t{\n\t\t\tApplication.targetFrameRate = -1;\n\t\t\treturn;\n\t\t}\n"),
	insertAfter(ACS + "ResolutionSetting.cs",
		"\tprivate void Awake()\n\t{\n",
		"\t\tif (Application.platform == RuntimePlatform.WebGLPlayer)\n\t\t{\n\t\t\tif (ResolutionOptionsButton != null)\n\t\t\t{\n\t\t\t\tResolutionOptionsButton.values = new string[1] { \"Browser\" };\n\t\t\t}\n\t\t\treturn;\n\t\t}\n"),

	// ---- controllers ----
	// InControl names the platform from the Windows registry; in the browser
	// it's "WEBGL", which only MCWebStandardGamepadProfile supports.
	insertAfter(ACS + "InControl/Utility.cs",
		"\t\tpublic static string GetWindowsVersion()\n\t\t{\n",
		"\t\t\tif (Application.platform == RuntimePlatform.WebGLPlayer)\n\t\t\t{\n\t\t\t\treturn \"WEBGL \" + SystemInfo.operatingSystem;\n\t\t\t}\n"),
];

// [file, regex, replace(match...)]: the regex must match once, or `done` must already be there.
export const REGEX_EDITS = [
	// The browser's gamepad profile first, so it's tried before the others.
	[ACS + "InControl/UnityInputDeviceProfileList.cs", /public static string\[\] Profiles = new string\[(\d+)\]\r?\n(\t*)\{\r?\n/,
		(m, n, tabs) => `public static string[] Profiles = new string[${+n + 1}]\n${tabs}{\n${tabs}\t"InControl.MCWebStandardGamepadProfile",\n`, "\"InControl.MCWebStandardGamepadProfile\""],
];

// Unity 2021.3 opening a Unity 5.6 project adds its default packages (among
// them a TextMeshPro that clashes with the game's own TMP DLL). The project
// gets exactly what the game uses, and is marked as already upgraded.
const MANIFEST = {
	dependencies: Object.fromEntries([
		["com.unity.ugui", "1.0.0"],
		...["animation", "assetbundle", "audio", "imageconversion", "imgui", "jsonserialize", "particlesystem", "physics", "physics2d",
			"screencapture", "ui", "unityanalytics", "unitywebrequest", "unitywebrequestassetbundle", "unitywebrequestaudio",
			"unitywebrequesttexture", "unitywebrequestwww"].map((m) => [`com.unity.modules.${m}`, "1.0.0"]),
	]),
};

const eol = (src, text) => (src.includes("\r\n") ? text.replace(/\r?\n/g, "\r\n") : text);

export function applyEdit(root, [file, from, to]) {
	const full = path.join(root, file);
	const src = fs.readFileSync(full, "utf8");
	from = eol(src, from);
	to = eol(src, to);
	// Done already: the new text is there (an insertion keeps `from` inside `to`),
	// or, for an edit that deletes text, the text is gone.
	if (to ? src.includes(to) : !src.includes(from)) return false;
	const at = src.indexOf(from);
	if (at < 0 || src.indexOf(from, at + 1) >= 0) throw new Error(`webpatch: ${file}: expected text ${at < 0 ? "not found" : "found twice"}:\n${from}`);
	fs.writeFileSync(full, src.slice(0, at) + to + src.slice(at + from.length));
	return true;
}

// [file, regex, value]: Unity rewrites its settings files, so these set a
// value wherever it is (group 1 of the regex is what comes before it).
export const SETTINGS = [
	// Unity's cloud services under Landfall's project: analytics and crash reports.
	["ProjectSettings/UnityConnectSettings.asset", /(\n  CrashReportingSettings:\r?\n(?:    .*\n)*?    m_Enabled: )\d+/, "0"],
	["ProjectSettings/UnityConnectSettings.asset", /(\n  UnityAnalyticsSettings:\r?\n(?:    .*\n)*?    m_Enabled: )\d+/, "0"],
	// No lights cast shadows in the game; soft particles would need a depth pass.
	["ProjectSettings/QualitySettings.asset", /(\n    shadows: )\d+/, "0"],
	["ProjectSettings/QualitySettings.asset", /(\n    shadowResolution: )\d+/, "0"],
	["ProjectSettings/QualitySettings.asset", /(\n    shadowCascades: )\d+/, "1"],
	["ProjectSettings/QualitySettings.asset", /(\n    anisotropicTextures: )\d+/, "0"],
	["ProjectSettings/QualitySettings.asset", /(\n    softParticles: )\d+/, "0"],
	["ProjectSettings/QualitySettings.asset", /(\n    softVegetation: )\d+/, "0"],
	["ProjectSettings/QualitySettings.asset", /(\n    realtimeReflectionProbes: )\d+/, "0"],
	// Avoid multisample costs in the browser's camera and canvas targets.
	["ProjectSettings/QualitySettings.asset", /(\n    antiAliasing: )\d+/, "0"],
];
function applySetting(root, [file, regex, value]) {
	const full = path.join(root, file);
	const src = fs.readFileSync(full, "utf8");
	const all = [...src.matchAll(new RegExp(regex.source, "g"))];
	if (all.length !== 1) throw new Error(`webpatch: ${file}: expected one match of ${regex}, found ${all.length}`);
	if (all[0][0] === all[0][1] + value) return 0;
	fs.writeFileSync(full, src.replace(regex, (m, before) => before + value));
	return 1;
}

function applyRegex(root, [file, regex, replace, done]) {
	const full = path.join(root, file);
	const src = fs.readFileSync(full, "utf8");
	if (src.includes(done)) return false;
	const all = [...src.matchAll(new RegExp(regex.source, "g"))];
	if (all.length !== 1) throw new Error(`webpatch: ${file}: expected one match of ${regex}, found ${all.length}`);
	fs.writeFileSync(full, src.replace(regex, (...m) => eol(src, replace(...m))));
	return true;
}

// Steamworks.NET's wrappers (SteamMatchmaking.CreateLobby, ...) forward to
// MCWebSteam's "<Class>_<Method>" twins: the wrapper's body is replaced by a
// call with the same arguments. Overloads are told apart by parameter types.
const types = (params) => params.split(",").map((p) => p.trim().replace(/\s*=.*$/, "").replace(/\s+\w+$/, "")).filter(Boolean).join(",");
export function steamTwins() {
	const src = fs.readFileSync(path.join(FILES, "Assets/Plugins/MCWeb/MCWebSteam.cs"), "utf8");
	return [...src.matchAll(/public static ([\w.<>\[\]]+) (Steam\w+?)_(\w+)\(([^)]*)\)/g)].map(([, ret, cls, method, params]) => ({ ret, cls, method, params, types: types(params) }));
}

function forwardSteam(root) {
	let n = 0;
	const byFile = new Map();
	for (const twin of steamTwins()) {
		if (!byFile.has(twin.cls)) byFile.set(twin.cls, []);
		byFile.get(twin.cls).push(twin);
	}
	for (const [cls, twins] of byFile) {
		const full = path.join(root, STEAMWORKS, `${cls}.cs`);
		let src = fs.readFileSync(full, "utf8");
		const nl = src.includes("\r\n") ? "\r\n" : "\n";
		for (const twin of twins) {
			const sig = new RegExp(`\\t\\tpublic static ([\\w.<>\\[\\]]+) ${twin.method}\\(([^)]*)\\)${nl === "\r\n" ? "\\r\\n" : "\\n"}\\t\\t\\{`, "g");
			const found = [...src.matchAll(sig)].filter((m) => types(m[2]) === twin.types);
			if (found.length !== 1) throw new Error(`webpatch: ${STEAMWORKS}${cls}.cs: expected one ${twin.method}(${twin.types}), found ${found.length}`);
			const m = found[0];
			const start = m.index + m[0].length;
			const end = src.indexOf(`${nl}\t\t}`, start);
			const args = m[2].split(",").map((p) => p.trim().replace(/\s*=.*$/, "")).filter(Boolean)
				.map((p) => { const words = p.split(/\s+/); return (words[0] === "out" || words[0] === "ref" ? words[0] + " " : "") + words[words.length - 1]; });
			const call = `MCWebSteam.${cls}_${twin.method}(${args.join(", ")});`;
			const body = `${nl}\t\t\t${m[1] === "void" ? "" : "return "}${call}`;
			if (src.slice(start, end) === body) continue;
			src = src.slice(0, start) + body + src.slice(end);
			n++;
		}
		if (n) fs.writeFileSync(full, src);
	}
	return n;
}

function writeIfChanged(file, text) {
	if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return 0;
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, text);
	return 1;
}

// AssetRipper writes its own copy of every DLL it keeps (TextMeshPro,
// Lidgren), changed for decompiling; IL2CPP can reject those, so each goes
// back to the game's own file (same types, so scenes keep their scripts).
function originalDlls(root, managed) {
	let n = 0;
	(function walk(dir) {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, e.name);
			if (e.isDirectory()) { walk(p); continue; }
			const original = path.join(managed, e.name);
			if (!e.name.toLowerCase().endsWith(".dll") || !fs.existsSync(original) || FIX_UV.includes(e.name)) continue;
			const data = fs.readFileSync(original);
			if (fs.readFileSync(p).equals(data)) continue;
			fs.writeFileSync(p, data);
			n++;
		}
	})(path.join(root, "Assets"));
	return n;
}

// The browser build's own files: everything in ../files, at the same path in
// the project (some replace exported files, like Steamworks.NET's Callback.cs).
function addFiles(root) {
	let n = 0;
	(function walk(rel) {
		for (const e of fs.readdirSync(path.join(FILES, rel), { withFileTypes: true })) {
			const file = path.join(rel, e.name);
			if (e.isDirectory()) { walk(file); continue; }
			const data = fs.readFileSync(path.join(FILES, file)), dst = path.join(root, file);
			if (fs.existsSync(dst) && fs.readFileSync(dst).equals(data)) continue;
			fs.mkdirSync(path.dirname(dst), { recursive: true });
			fs.writeFileSync(dst, data);
			n++;
		}
	})("");
	return n;
}

// AssetRipper can't recover shader source. Post Processing v1's shaders go
// (PostProcessingBehaviour is replaced by one LUT pass, MCWebGrade.shader);
// TextMeshPro's come from the TMP package in Unity's install folder, each in
// place of the placeholder with the same shader name, keeping its .meta (the
// GUID the game's materials refer to).
const PP_SHADERS = ["ambientocclusion", "blit", "bloom", "builtindebugviews", "depthoffield", "eyeadaptation", "fog", "fxaa",
	"graingen", "lutgen", "motionblur", "screenspacereflection", "taa", "uber"];
const TMP = { tgz: "Data/Resources/PackageManager/Editor/com.unity.textmeshpro-3.0.6.tgz",
	unitypackage: "package/Package Resources/TMP Essential Resources.unitypackage", from: "Assets/TextMesh Pro/Shaders/", to: "Assets/MCWeb/Resources/TextMeshPro/" };
const shaderName = (text) => (text.match(/^\s*Shader\s+"([^"]+)"/m) || [])[1];

function shaders(root, unity) {
	let n = 0;
	const dir = path.join(root, "Assets", "Resources", "shaders");
	for (const name of PP_SHADERS) {
		for (const file of [name + ".shader", name + ".shader.meta"]) {
			if (fs.existsSync(path.join(dir, file))) { fs.rmSync(path.join(dir, file)); n++; }
		}
	}
	const dummies = {};
	for (const e of fs.readdirSync(dir)) {
		if (!e.endsWith(".shader")) continue;
		const text = fs.readFileSync(path.join(dir, e), "utf8");
		if (text.includes("//DummyShaderTextExporter")) dummies[shaderName(text)] = path.join(dir, e);
	}
	const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sfpatch-")), "p.tgz");
	fs.writeFileSync(tmp, untgz(path.join(unity, TMP.tgz))[TMP.unitypackage]);
	const inner = untgz(tmp);
	fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
	let found = 0;
	for (const [name, data] of Object.entries(inner)) {
		const m = name.match(/^(?:\.\/)?([0-9a-f]{32})\/pathname$/);
		const asset = m && (inner[`${m[1]}/asset`] || inner[`./${m[1]}/asset`]);
		const rel = m && data.toString("utf8").split("\n")[0].trim();
		if (!asset || !rel.startsWith(TMP.from)) continue;
		found++;
		// Only the game's shaders (in a Resources folder, as they were) and their includes.
		const dst = path.join(root, TMP.to, rel.slice(TMP.from.length));
		const dummy = rel.endsWith(".shader") && dummies[shaderName(asset.toString("utf8"))];
		if (rel.endsWith(".shader") && !dummy && !fs.existsSync(dst)) continue;
		fs.mkdirSync(path.dirname(dst), { recursive: true });
		if (!fs.existsSync(dst) || !fs.readFileSync(dst).equals(asset)) { fs.writeFileSync(dst, asset); n++; }
		if (!dummy) continue;
		fs.renameSync(dummy + ".meta", dst + ".meta");
		fs.rmSync(dummy);
		n++;
	}
	if (!found) throw new Error(`webpatch: no TMP shaders in ${TMP.tgz}`);
	return n;
}

// TextMeshPro's DLL (built for Unity 5.6) gets its UIVertex uv fields fixed
// (fixuv.cs, built with the Mono and Cecil that come with Unity).
const FIX_UV = ["TextMeshPro-1.0.55.56.0b9.dll"];

// AssetRipper marks the game's DLLs as not for the Editor. TextMeshPro's must load there: the
// build reads the scenes in the Editor, and without TMP's scripts it drops every text component
// (game file build 2 shipped that way: no text, and the Online room's door never opened).
function tmpInEditor(root) {
	const meta = path.join(root, "Assets", "Plugins", FIX_UV[0] + ".meta");
	const src = fs.readFileSync(meta, "utf8");
	const out = src.replace(/(\n\s*Editor: Editor\r?\n\s*second:\r?\n\s*enabled: )0/, "$11");
	if (out === src) return 0;
	fs.writeFileSync(meta, out);
	return 1;
}

function fixUv(root, managed, unity) {
	const mono = path.join(unity, "Data", "MonoBleedingEdge");
	const run = (args) => execFileSync(path.join(mono, "bin", "mono.exe"), args, { encoding: "utf8" });
	const dir = path.join(root, "..", "mcweb-fixuv"), exe = path.join(dir, "fixuv.exe"), source = path.join(HERE, "fixuv.cs");
	if (!fs.existsSync(exe) || fs.statSync(exe).mtimeMs < fs.statSync(source).mtimeMs) {
		fs.mkdirSync(dir, { recursive: true });
		const cecil = path.join(dir, "Mono.Cecil.dll");
		fs.copyFileSync(path.join(unity, "Data", "il2cpp", "build", "deploy", "Mono.Cecil.dll"), cecil);
		run([path.join(mono, "lib", "mono", "4.5", "csc.exe"), "-nologo", "-r:" + cecil, "-r:" + path.join(mono, "lib", "mono", "4.5", "Facades", "netstandard.dll"), "-out:" + exe, source]);
	}
	let n = 0;
	for (const name of FIX_UV) {
		const dst = path.join(root, "Assets", "Plugins", name), tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sfuv-")), name);
		const count = run([exe, path.join(managed, name), tmp, managed]).trim();
		if (!(+count > 0)) throw new Error(`webpatch: fixuv found nothing to fix in ${name}`);
		const data = fs.readFileSync(tmp);
		fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
		if (fs.existsSync(dst) && fs.readFileSync(dst).equals(data)) continue;
		fs.writeFileSync(dst, data);
		n++;
	}
	return n;
}

// game: the game folder (its own DLLs replace AssetRipper's copies).
export function webpatch(root, game, unity = "C:/Program Files/Unity 2021.3.45f1/Editor") {
	const managed = path.join(game, "StickFight_Data", "Managed");
	if (!fs.existsSync(path.join(managed, "Assembly-CSharp.dll"))) throw new Error(`webpatch: no game DLLs in ${managed}`);
	let changed = 0;
	changed += writeIfChanged(path.join(root, "Packages", "manifest.json"), JSON.stringify(MANIFEST, null, 2) + "\n");
	if (fs.existsSync(path.join(root, "Packages", "packages-lock.json")) && !fs.readFileSync(path.join(root, "Packages", "packages-lock.json"), "utf8").includes("com.unity.ugui")) {
		fs.rmSync(path.join(root, "Packages", "packages-lock.json"));
		changed++;
	}
	changed += writeIfChanged(path.join(root, "ProjectSettings", "ProjectVersion.txt"), "m_EditorVersion: 2021.3.45f1\nm_EditorVersionWithRevision: 2021.3.45f1 (0da89fac8e79)\n");
	for (const edit of EDITS) changed += applyEdit(root, edit);
	for (const edit of REGEX_EDITS) changed += applyRegex(root, edit);
	for (const setting of SETTINGS) changed += applySetting(root, setting);
	changed += originalDlls(root, managed);
	changed += fixUv(root, managed, unity);
	changed += tmpInEditor(root);
	changed += addFiles(root);
	changed += forwardSteam(root);
	changed += shaders(root, unity);
	return changed;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
	const [root, game] = process.argv.slice(2);
	if (!root || !game) {
		console.error("usage: node webpatch.mjs <ExportedProject-dir> <game folder>");
		process.exit(2);
	}
	console.log(`webpatch: ${webpatch(root, game)} changes`);
}
