// Edits that turn AssetRipper's export of the Windows build of PEAK into the
// project the MC-Web browser build is made from.
//
//   node webpatch.mjs <ExportedProject-dir> <game folder> <Unity Editor folder>
//
// Every rule must match (or already be applied): if one doesn't, the export
// differs from the one these were written for and the script stops. Running
// it twice changes nothing. Rules are written with "\n"; a file with CRLF
// line ends is matched with CRLF.
//
// What the browser build changes:
// - Render pipeline: Unity's own URP 17.3 / uGUI packages instead of the
//   game's compiled copies (packages.mjs).
// - Steam and Epic never start; the browser is the platform (MCWebPlatform:
//   stats, badges and achievements kept in the browser, the MC-Web name).
// - PEAK's server isn't asked which map is today's: the game's own offline
//   rule works it out (MCWebPeak.OfflineLogin).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { swapPackages } from "./packages.mjs";
import { dllToSource } from "./dllsource.mjs";
import { NET_EDITS } from "./webpatch-net.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILES = path.join(HERE, "..", "files");
const ACS = "Assets/Scripts/Assembly-CSharp/";
const WEB = "MCWebPeak.Web";
const NO_STEAM = "!CurrentPlayer.Tags.Contains(\"NoSteam\")";
const insertBefore = (file, anchor, text) => [file, anchor, text + anchor];

// [file, from, to]: `from` must appear exactly once, or `to` must already be there.
export const EDITS = [
	// No microphone on the web player (UnityEngine.Microphone isn't there): no voice chat.
	[ACS + "DebugVoiceTester.cs", "\tprivate void Start()\n\t{\n\t\taudioSource.clip", "\tprivate void Start()\n\t{\n#if !UNITY_WEBGL\n\t\taudioSource.clip"],
	[ACS + "DebugVoiceTester.cs", "\t\taudioSource.Play();\n\t}\n", "\t\taudioSource.Play();\n#endif\n\t}\n"],
	[ACS + "MicrophoneSetting.cs", "\t\tstring[] devices = Microphone.devices;", "#if UNITY_WEBGL\n\t\tstring[] devices = new string[0];\n#else\n\t\tstring[] devices = Microphone.devices;\n#endif"],
	// Unity's build step for the Input System puts the project-wide actions (and its
	// settings) in the preloaded assets; the export lost that list, so at boot
	// InputSystem.actions was null and InputHandler.OnCreated threw (GameHandler never
	// finished starting: dead menu). Both assets as Unity's build would add them.
	["ProjectSettings/ProjectSettings.asset", "  preloadedAssets: []\n",
		"  preloadedAssets:\n  - {fileID: 11400000, guid: 8790781bdf21743438cb84156bc66e05, type: 2}\n  - {fileID: 11400000, guid: 29d271f36e5c491409f044b4ebf7d536, type: 2}\n"],
	// The export says "old Input Manager only" (activeInputHandler 0): the player then
	// sends no keyboard/mouse events to the Input System PEAK uses, and nothing reacts.
	// Both, as some code still reads UnityEngine.Input.
	["ProjectSettings/ProjectSettings.asset", "  activeInputHandler: 0\n", "  activeInputHandler: 2\n"],
	// The airport photobooth saves its photo as a Steam screenshot (steam_api64 isn't there).
	[ACS + "AirportPhotoboothKiosk.cs", "\t\t\tSteamScreenshots.TriggerScreenshot();\n", `\t\t\tif (!${WEB})\n\t\t\t{\n\t\t\t\tSteamScreenshots.TriggerScreenshot();\n\t\t\t}\n`],
	// No Epic Online Services in the browser: its SDK and Portningsbolaget's
	// MemoryWrapper are native Windows DLLs, and the DllNotFoundException stopped
	// GameHandler.Initialize (and with it UIInputHandler) at boot. Without it the
	// game sees no sanctions (UnknownBan) and an empty Epic user id, as offline.
	[ACS + "GameHandler.cs", "\t\tUserManager.Initialize();\n", `\t\tif (!${WEB})\n\t\t{\n\t\t\tUserManager.Initialize();\n\t\t}\n`],
	[ACS + "GameHandler.cs", "\t\tUserManager.Teardown();\n", `\t\tif (!${WEB})\n\t\t{\n\t\t\tUserManager.Teardown();\n\t\t}\n`],
	// NetworkConnector, the pause menu, the airport kiosk and DefaultConnectionState
	// all ask GameHandler for the SteamLobbyHandler (a KeyNotFoundException when it
	// isn't registered): on the web it's there without its Steam callbacks, never in
	// a Steam lobby.
	[ACS + "GameHandler.cs", "\t\t\tbase.gameObject.AddComponent<SteamManager>();\n\t\t}\n",
		`\t\t\tbase.gameObject.AddComponent<SteamManager>();\n\t\t}\n\t\telse if (${WEB})\n\t\t{\n\t\t\tRegisterService(new SteamLobbyHandler());\n\t\t}\n`],
	[ACS + "SteamLobbyHandler.cs", "\t\tDebug.Log(\"Steam Lobby Handler initialized\");\n\t\tCallback<LobbyCreated_t>.Create(OnLobbyCreated);\n\t\tCallback<LobbyEnter_t>.Create(OnLobbyEnter);\n\t\tCallback<LobbyDataUpdate_t>.Create(OnLobbyDataUpdate);\n\t\tCallback<LobbyChatMsg_t>.Create(OnLobbyChat);\n",
		`\t\tDebug.Log(\"Steam Lobby Handler initialized\");\n\t\tif (!${WEB})\n\t\t{\n\t\t\tCallback<LobbyCreated_t>.Create(OnLobbyCreated);\n\t\t\tCallback<LobbyEnter_t>.Create(OnLobbyEnter);\n\t\t\tCallback<LobbyDataUpdate_t>.Create(OnLobbyDataUpdate);\n\t\t\tCallback<LobbyChatMsg_t>.Create(OnLobbyChat);\n\t\t}\n`],
	// Boot markers (GameHandler.Awake is async void: an exception in it shows a frame
	// later with no stack in the browser), so a failing step can be told apart.
	...[["NetworkStats networkStats = base.gameObject.AddComponent<NetworkStats>();", "stats"], ["RegisterService(new MapBundleService());", "bundles"],
		["RegisterService(new PlayerHandler());", "players"], ["RegisterService(new ConnectionService());", "connection"], ["SettingsHandler = new SettingsHandler();", "settings"]]
		.map(([line, step]) => insertBefore(ACS + "GameHandler.cs", `		${line}
`, `		if (${WEB})
		{
			Debug.Log("[mcweb] GameHandler: ${step}");
		}
`)),
	// AssetRipper's decompiler named a local function's parameter wrongly.
	[ACS + "Knot/KnotMaker.cs", "AddKnotPositionAtMousePosition(quality: false, -1);", "AddKnotPositionAtMousePosition(false, -1);"],
	// The day's map, without PEAK's server.
	insertBefore(ACS + "CloudAPI.cs", "\t\tBuildVersion buildVersion = new BuildVersion(Application.version);\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tGameHandler.ClearStatus<QueryingGameTimeStatus>();\n\t\t\tresponse?.Invoke(MCWebPeak.OfflineLogin());\n\t\t\treturn;\n\t\t}\n`),
	// No Photon in the browser (no lobby servers, no Steam auth): the game's own
	// offline mode from the start, as its "Play offline" button does.
	insertBefore(ACS + "Peak/Network/NetworkingUtilities.cs", "\t\t\tif (PhotonNetwork.IsConnected)\n\t\t\t{\n\t\t\t\tDebug.LogWarning(\"Attempted to connect to Photon",
		`\t\t\tif (${WEB})\n\t\t\t{\n\t\t\t\tPhotonNetwork.OfflineMode = true;\n\t\t\t\tConnectingToNetwork = false;\n\t\t\t\tFailedToAuth = false;\n\t\t\t\tcallback?.Invoke(obj: true);\n\t\t\t\treturn true;\n\t\t\t}\n`),
	// Forward instead of Forward+ (its light lists need GPU features WebGL
	// doesn't have, and plain Forward keeps the translated shaders simple);
	// no GPU Resident Drawer (needs compute).
	["Assets/MonoBehaviour/URP_Renderer.asset", "  m_RenderingMode: 2\n", "  m_RenderingMode: 0\n"],
	["Assets/MonoBehaviour/URP_RenderTexture.asset", "  m_RenderingMode: 2\n", "  m_RenderingMode: 0\n"],
	["Assets/MonoBehaviour/URPAsset.asset", "  m_GPUResidentDrawerMode: 1\n", "  m_GPUResidentDrawerMode: 0\n"],
	// Speed (build 3). No shader warm-up at startup: the game preloads its
	// AllVariants collection (439 variants), and in the browser every one is
	// compiled and linked in a single frame. That was the ~110 s freeze before
	// the title screen (575 programs; Chrome waits in getProgramParameter).
	// Shaders now compile when first drawn, as the Airport's already did.
	["ProjectSettings/GraphicsSettings.asset", "  m_PreloadedShaders:\n  - {fileID: 20000000, guid: 6e8929bbcd850534a8c2061559aabb98, type: 2}\n", "  m_PreloadedShaders: []\n"],
	// Shadow maps 1024 instead of 2048 (a quarter of the pixels to draw and
	// sample) and the cheapest soft-shadow filter.
	["Assets/MonoBehaviour/URPAsset.asset", "  m_MainLightShadowmapResolution: 2048\n", "  m_MainLightShadowmapResolution: 1024\n"],
	["Assets/MonoBehaviour/URPAsset.asset", "  m_AdditionalLightsShadowmapResolution: 2048\n", "  m_AdditionalLightsShadowmapResolution: 1024\n"],
	["Assets/MonoBehaviour/URPAsset.asset", "  m_SoftShadowQuality: 3\n", "  m_SoftShadowQuality: 1\n"],
	// Physics catches up at most 0.1 s per frame (6 steps), not 0.167 s (10):
	// on a slow frame that keeps it from making the next one slower still.
	["ProjectSettings/TimeManager.asset", "  Maximum Allowed Timestep: 0.16666666\n", "  Maximum Allowed Timestep: 0.1\n"],
	// Web defaults for the game's own graphics settings: the lowest option of
	// each (the user's call, build 3; players can raise them in Settings).
	// Render scale Low (0.2) with plain linear upscaling (STP needs compute
	// shaders), shadows Off, textures Low (mip limit 3), world quality Low
	// (LOD bias 0.7), ambient occlusion off. No other graphics settings: no
	// quality presets, MSAA is already off, window mode does nothing in a page.
	insertBefore(ACS + "RenderScaleSetting.cs", "\t\tif (SettingsHandler.IsOnSteamDeck)\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\treturn RenderScaleQuality.Low;\n\t\t}\n`),
	[ACS + "RenderScaleSetting.cs", "\t\t\t\tuniversalRenderPipelineAsset.upscalingFilter = UpscalingFilterSelection.STP;\n",
		`\t\t\t\tuniversalRenderPipelineAsset.upscalingFilter = ${WEB} ? UpscalingFilterSelection.Linear : UpscalingFilterSelection.STP;\n`],
	insertBefore(ACS + "ShadowDistanceSettings.cs", "\t\tif (SettingsHandler.IsOnSteamDeck)\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\treturn ShadowDistanceQuality.Off;\n\t\t}\n`),
	insertBefore(ACS + "TextureQualitySetting.cs", "\t\tif (SettingsHandler.IsOnSteamDeck)\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\treturn TextureQuality.Low;\n\t\t}\n`),
	[ACS + "LodQuality.cs", "\t\tif (SettingsHandler.IsOnSteamDeck)\n", `\t\tif (SettingsHandler.IsOnSteamDeck || ${WEB})\n`],
	[ACS + "AOSetting.cs", "\t\tif (SettingsHandler.IsOnSteamDeck)\n", `\t\tif (SettingsHandler.IsOnSteamDeck || ${WEB})\n`],
	// Once, for players who saved settings in builds 1-2: those graphics settings
	// go back to the new (lowest) defaults.
	[ACS + "SettingsHandler.cs", "\t\t_settingsSaveLoad = new CustomSettingsSaveLoad();\n",
		`\t\t_settingsSaveLoad = new CustomSettingsSaveLoad();\n\t\tif (${WEB} && !UnityEngine.PlayerPrefs.HasKey("MCWebLowestGraphics"))\n\t\t{\n\t\t\tforeach (string key in new string[] { "RenderScaleSetting", "ShadowDistanceSettings", "TextureQualitySetting", "LodQuality", "AOSetting" })\n\t\t\t{\n\t\t\t\tUnityEngine.PlayerPrefs.DeleteKey(key);\n\t\t\t}\n\t\t\tUnityEngine.PlayerPrefs.SetInt("MCWebLowestGraphics", 1);\n\t\t\tUnityEngine.PlayerPrefs.Save();\n\t\t}\n`],
	// The default frame cap (400) makes Unity's web player run its frames on
	// setTimeout as fast as it can, drawing frames the screen never shows. In
	// the browser a high cap means "every screen refresh" (requestAnimationFrame).
	[ACS + "FPSCapSetting.cs", "\t\tApplication.targetFrameRate = Mathf.RoundToInt(base.Value);\n",
		`\t\tApplication.targetFrameRate = (${WEB} && base.Value >= 120f) ? (-1) : Mathf.RoundToInt(base.Value);\n`],
	[ACS + "Peak/LimitFrameRate.cs", "\t\tprivate void Start()\n\t\t{\n\t\t\tApplication.targetFrameRate = FrameRate;\n",
		`\t\tprivate void Start()\n\t\t{\n\t\t\tApplication.targetFrameRate = ${WEB} ? (-1) : FrameRate;\n`],
	// Decals: Screen Space instead of DBuffer (the translated shaders leave out
	// the _DBUFFER_MRT keywords; screen-space decals need nothing from them).
	["Assets/MonoBehaviour/DecalRendererFeature.asset", "  m_Settings:\n    technique: 1\n", "  m_Settings:\n    technique: 2\n"],
	// Before (or without) the login answer, the same day's map as OfflineLogin:
	// one of the maps the web build has.
	insertBefore(ACS + "NextLevelService.cs", "\t\tDateTime dateTime = new DateTime(2025, 6, 14, 17, 0, 0);\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\treturn new NextLevelData(MCWebPeak.OfflineLogin());\n\t\t}\n`),
	// Chunk grass: no compute shaders or ComputeBuffers in WebGL. The GenerateGeometry
	// kernel runs in C# instead (MCWebGrass) and builds a Mesh from the provider's points.
	// Nothing in PEAK calls Render(); the LateUpdate only runs it when MCWebGrass.Enabled.
	[ACS + "GrassDataProvider.cs", "\tpublic abstract ComputeBuffer GetData();\n",
		"\tpublic abstract ComputeBuffer GetData();\n\n\t// MC-Web: the points themselves, for MCWebGrass.\n\tpublic virtual System.Collections.Generic.List<GrassPoint> GetPoints()\n\t{\n\t\treturn null;\n\t}\n"],
	[ACS + "GrassChunk.cs", "\tpublic override ComputeBuffer GetData()\n\t{\n",
		`\tpublic override List<GrassPoint> GetPoints()\n\t{\n\t\tisDirty = false;\n\t\treturn GrassPoints;\n\t}\n\n\tpublic override ComputeBuffer GetData()\n\t{\n\t\tif (${WEB})\n\t\t{\n\t\t\treturn null;\n\t\t}\n`],
	insertBefore(ACS + "GrassRenderer.cs", "\tprivate const int MAX_GRASS = 10000;\n", "\tprivate Mesh MCWebMesh;\n\n"),
	[ACS + "GrassRenderer.cs", "\t\tGrassPointsBuffer = null;\n\t}\n",
		`\t\tGrassPointsBuffer = null;\n\t\tif (${WEB})\n\t\t{\n\t\t\tMCWebGrass.Release(ref MCWebMesh);\n\t\t}\n\t}\n`],
	insertBefore(ACS + "GrassRenderer.cs", "\tprivate void Render()\n",
		`\tprivate void LateUpdate()\n\t{\n\t\tif (${WEB} && MCWebGrass.Enabled)\n\t\t{\n\t\t\tRender();\n\t\t}\n\t}\n\n`),
	insertBefore(ACS + "GrassRenderer.cs", "\t\tif (GrassPointsBuffer == null || DataProvider.IsDirty())\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tMCWebGrass.Render(ref MCWebMesh, DataProvider, CurrentChunk, m_grassRenderMaterial);\n\t\t\treturn;\n\t\t}\n`),
];

// [file, from, to, count]
export const REPLACE_ALL = [
	// Steam's services (lobbies, auth tickets, rich presence, Steam settings)
	// never start. AchievementManager keeps going: its stats go to the browser.
	...["GameHandler", "Peak/Network/NetCode", "Peak/Network/NetworkingUtilities", "RichPresenceService", "SettingsHandler"]
		.map((cls) => [ACS + cls + ".cs", NO_STEAM, `(${NO_STEAM} && !${WEB})`, 1]),
];

// Plugins that the browser build doesn't have: Managers.dll is replaced by
// its source (files/Assets/MCWeb/Managers, with the browser platform).
const REMOVED_PLUGINS = ["Managers.dll"];

const read = (root, file) => fs.readFileSync(path.join(root, file), "utf8");
// Edits a file as "\n" text and writes it back with its own line ends.
function rewrite(root, file, change) {
	const full = path.join(root, file), src = fs.readFileSync(full, "utf8"), crlf = src.includes("\r\n");
	const lf = crlf ? src.replace(/\r\n/g, "\n") : src;
	const out = change(lf);
	if (out === lf) return 0;
	fs.writeFileSync(full, crlf ? out.replace(/\n/g, "\r\n") : out);
	return 1;
}

// The same render settings in the maps' own copies (merge-map.mjs puts them in
// Assets/Maps; only there when maps were merged).
export const MAP_EDITS = [
	["Assets/Maps/MonoBehaviour/URP_Renderer.asset", "  m_RenderingMode: 2\n", "  m_RenderingMode: 0\n"],
	["Assets/Maps/MonoBehaviour/DecalRendererFeature.asset", "  m_Settings:\n    technique: 1\n", "  m_Settings:\n    technique: 2\n"],
];

// Photon Voice's Recorder starts recording as soon as a character spawns, through
// native AudioIn / UnityEngine.Microphone (neither exists in WebGL: errors and a
// throwing Microphone.End). Voice goes through the page instead (MCWebVoice), so every
// prefab's Recorder starts with recording off.
function quietRecorders(root) {
	let n = 0;
	const walk = (dir) => {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, e.name);
			if (e.isDirectory()) walk(full);
			else if (e.name.endsWith(".prefab")) {
				const src = fs.readFileSync(full, "utf8");
				if (!src.includes("recordWhenJoined:")) continue;
				const out = src.replace(/^(  recordingEnabled: )1(?=\s*$)/gm, "$10");
				if (out !== src) { fs.writeFileSync(full, out); n++; }
			}
		}
	};
	walk(path.join(root, "Assets"));
	return n;
}

export function applyEdit(root, [file, from, to]) {
	return rewrite(root, file, (src) => {
		if (src.includes(to)) return src;
		const at = src.indexOf(from);
		if (at < 0 || src.indexOf(from, at + 1) >= 0) throw new Error(`webpatch: ${file}: expected text ${at < 0 ? "not found" : "found twice"}:\n${from}`);
		return src.slice(0, at) + to + src.slice(at + from.length);
	});
}

function replaceAll(root, [file, from, to, count]) {
	return rewrite(root, file, (src) => {
		// Done already: the new text is there (it may hold `from` inside it).
		if (src.includes(to)) return src;
		const n = src.split(from).length - 1;
		if (n !== count) throw new Error(`webpatch: ${file}: expected ${count} of ${from}, found ${n}`);
		return src.replaceAll(from, to);
	});
}

function writeIfChanged(file, data) {
	const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
	if (fs.existsSync(file) && fs.readFileSync(file).equals(bytes)) return 0;
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, bytes);
	return 1;
}

// Plugin DLLs the web build compiles from their source in files/ (see dllsource.mjs).
const SOURCE_DLLS = {
	// The editor-only light baker uses Unified Ray Tracing, which isn't built for WebGL.
	"LightVolume.Runtime.dll": "Assets/MCWeb/LightVolume",
};

// AssetRipper re-writes plugin DLLs (and sometimes breaks them): the game's own go back.
function originalDlls(root, managed) {
	let n = 0;
	const plugins = path.join(root, "Assets", "Plugins");
	for (const name of fs.readdirSync(plugins)) {
		const original = path.join(managed, name);
		if (!name.toLowerCase().endsWith(".dll") || !fs.existsSync(original)) continue;
		const bytes = fs.readFileSync(original);
		n += writeIfChanged(path.join(plugins, name), bytes);
	}
	return n;
}

// AssetRipper 2.0.0 keeps engine modules it doesn't know as plugins
// (UnityEngine.HierarchyModule.dll, ...); the editor has its own, and two
// assemblies of one name stop the build.
function removePlugins(root) {
	let n = 0;
	const plugins = path.join(root, "Assets", "Plugins");
	for (const name of fs.readdirSync(plugins)) {
		const base = name.replace(/\.meta$/, "");
		if (!/^UnityEngine\.\w+Module\.dll$/.test(base) && !REMOVED_PLUGINS.includes(base)) continue;
		fs.rmSync(path.join(plugins, name));
		n++;
	}
	return n;
}

// The test island (WilIsland, 547 MB) isn't part of the game.
function buildScenes(root) {
	return rewrite(root, "ProjectSettings/EditorBuildSettings.asset", (src) =>
		src.replace(/  - enabled: 1\n    path: Assets\/8_SCENES\/WilIsland\.unity\n    guid: \w+\n/, ""));
}

// Web texture settings, written into the .meta files before Unity's first
// import (so the 6000+ textures import once): DXT (the GPU format desktop
// browsers have), at most 1024 (2048 until build 3: textures were 977 MB of
// the 1.36 GB game data, and a Chromebook holds them all). Crunch (much smaller game file, very slow to
// import) only with --crunch; MCWebBuild.Optimize uses the same values.
export const TEXTURE_MAX = 1024;
// The map's own textures (Assets/Maps, merge-map.mjs): at most 512 (1024 until build 3). One map
// is ~2000 textures more; at 2048 Unity's build of it runs past this PC's
// memory, and the browser holds them all at once.
export const MAP_TEXTURE_MAX = 512;
// Sprite sheets are never made smaller (build 4). AssetRipper writes each
// sprite as its own Sprite asset (Assets/**/Sprite/*.asset) whose rect is in
// the sheet's pixels; a smaller sheet makes it cut the wrong spot (build 3:
// key icons showed other keys, the backpack wheel's wedges came out small).
export function spriteSheetGuids(assets) {
	const guids = new Set();
	const walk = (dir) => {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			if (!e.isDirectory()) continue;
			const p = path.join(dir, e.name);
			if (e.name === "Sprite") {
				for (const f of fs.readdirSync(p)) {
					if (!f.endsWith(".asset")) continue;
					const m = /\n    texture: \{fileID: \d+, guid: (\w+)/.exec(fs.readFileSync(path.join(p, f), "utf8"));
					if (m) guids.add(m[1]);
				}
			} else walk(p);
		}
	};
	walk(assets);
	return guids;
}
function webTextures(root, crunch) {
	const maps = path.join(root, "Assets", "Maps") + path.sep;
	const sheets = spriteSheetGuids(path.join(root, "Assets"));
	let n = 0;
	const walk = (dir) => {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, e.name);
			if (e.isDirectory()) { walk(p); continue; }
			if (!/\.(png|jpg|jpeg|tga|exr|psd|tif|tiff)\.meta$/i.test(e.name)) continue;
			const src = fs.readFileSync(p, "utf8");
			if (!src.includes("TextureImporter:")) continue;
			const crlf = src.includes("\r\n");
			const lf = crlf ? src.replace(/\r\n/g, "\n") : src;
			const block = /\n  platformSettings:\n  - serializedVersion: (\d+)\n    buildTarget: DefaultTexturePlatform\n((?:    .*\n)+)/.exec(lf);
			if (!block) continue;
			const own = Number(/    maxTextureSize: (\d+)/.exec(block[2])?.[1] || 2048);
			const sheet = sheets.has(/\nguid: (\w+)/.exec(lf)?.[1]);
			const size = sheet ? own : Math.min(own, p.startsWith(maps) ? MAP_TEXTURE_MAX : TEXTURE_MAX);
			const normal = /\n  textureType: 1\n/.test(lf);
			const shape2d = /\n  textureShape: 1\n/.test(lf);
			const web = block[2]
				.replace(/    maxTextureSize: \d+/, `    maxTextureSize: ${size}`)
				.replace(/    textureFormat: -?\d+/, "    textureFormat: -1")
				.replace(/    textureCompression: \d+/, "    textureCompression: 1")
				.replace(/    compressionQuality: \d+/, `    compressionQuality: ${normal ? 70 : 80}`)
				.replace(/    crunchedCompression: \d+/, `    crunchedCompression: ${crunch && shape2d ? 1 : 0}`)
				.replace(/    overridden: \d+/, "    overridden: 1");
			const entry = `  - serializedVersion: ${block[1]}\n    buildTarget: WebGL\n${web}`;
			const old = /  - serializedVersion: \d+\n    buildTarget: WebGL\n(?:    .*\n)+/.exec(lf);
			const out = old ? lf.replace(old[0], entry) : lf.replace(block[0], block[0] + entry);
			if (out !== lf) { fs.writeFileSync(p, crlf ? out.replace(/\n/g, "\r\n") : out); n++; }
		}
	};
	walk(path.join(root, "Assets"));
	return n;
}

// Web audio settings (build 3): every clip mono. In Chrome (so on every
// Chromebook) Unity's web player decodes each clip it loads to 32-bit samples
// at the page's rate; the long ambience loops and music are ~100 MB each in
// stereo. Mono halves that, and the game file's audio.
function webAudio(root) {
	let n = 0;
	const walk = (dir) => {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, e.name);
			if (e.isDirectory()) { walk(p); continue; }
			if (!/\.(ogg|wav|mp3|aif|aiff|m4a|flac)\.meta$/i.test(e.name)) continue;
			const src = fs.readFileSync(p, "utf8");
			if (!src.includes("AudioImporter:")) continue;
			const out = src.replace(/^(  forceToMono: )0(?=\r?$)/m, "$11");
			if (out !== src) { fs.writeFileSync(p, out); n++; }
		}
	};
	walk(path.join(root, "Assets"));
	return n;
}

// The title screen (Title.unity, the island behind the main menu) has 1670
// mesh colliders and nothing that moves: no rigidbodies, no character. The
// web player cooks every collider on its one thread as a scene loads; these
// cost load time and memory for nothing, so they are off on the web.
// (Prebaking colliders at build time, PlayerSettings.bakeCollisionMeshes,
// also bakes map 193 and runs this PC out of memory building the map.)
function titleColliders(root) {
	return rewrite(root, "Assets/8_SCENES/Title.unity", (src) =>
		src.replace(/(\nMeshCollider:\n(?:  .*\n)*?  m_Enabled: )1\n/g, "$10\n"));
}

// The game's shaders, translated from their D3D11 programs to URP 17.3 for
// WebGL (tools/peak/shaders/<placeholder file name>, see SHADERS.md), go over
// AssetRipper's placeholders; the placeholders' .meta (guid) stay.
const SHADERS = path.join(HERE, "..", "shaders");
function translatedShaders(root) {
	if (!fs.existsSync(SHADERS)) return 0;
	const ours = new Map(fs.readdirSync(SHADERS).filter((n) => n.endsWith(".shader")).map((n) => [n, path.join(SHADERS, n)]));
	const includes = fs.readdirSync(SHADERS).filter((n) => n.endsWith(".hlsl"));
	let n = 0;
	(function walk(dir) {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, e.name);
			if (e.isDirectory()) { walk(p); continue; }
			const mine = ours.get(e.name);
			if (mine && !p.includes(`${path.sep}MCWeb${path.sep}`)) n += writeIfChanged(p, fs.readFileSync(mine));
		}
	})(path.join(root, "Assets"));
	for (const inc of includes) n += writeIfChanged(path.join(root, "Assets", "MCWeb", "Shaders", inc), fs.readFileSync(path.join(SHADERS, inc)));
	return n;
}

function addFiles(root) {
	let n = 0;
	(function walk(rel) {
		for (const e of fs.readdirSync(path.join(FILES, rel), { withFileTypes: true })) {
			const file = path.join(rel, e.name);
			if (e.isDirectory()) walk(file);
			else n += writeIfChanged(path.join(root, file), fs.readFileSync(path.join(FILES, file)));
		}
	})("");
	return n;
}

export function webpatch(root, game, unity, { crunch = false } = {}) {
	if (!unity) throw new Error("webpatch: needs the Unity Editor folder (its packages)");
	const managed = path.join(game, "PEAK_Data", "Managed");
	if (!fs.existsSync(path.join(managed, "Assembly-CSharp.dll"))) throw new Error(`webpatch: no PEAK_Data/Managed in ${game}`);
	let changed = 0;
	for (const scene of ["WilIsland.unity", "WilIsland.unity.meta"]) {
		const f = path.join(root, "Assets", "8_SCENES", scene);
		if (fs.existsSync(f)) { fs.rmSync(f); changed++; }
	}
	changed += buildScenes(root);
	if (fs.existsSync(path.join(root, "Assets", "Plugins", "Unity.RenderPipelines.Universal.Runtime.dll"))) changed += swapPackages(root, unity);
	for (const edit of [...EDITS, ...NET_EDITS]) changed += applyEdit(root, edit);
	for (const edit of MAP_EDITS) if (fs.existsSync(path.join(root, edit[0]))) changed += applyEdit(root, edit);
	for (const rule of REPLACE_ALL) changed += replaceAll(root, rule);
	changed += quietRecorders(root);
	for (const [dll, dir] of Object.entries(SOURCE_DLLS)) changed += dllToSource(root, dll, path.join(FILES, dir));
	changed += removePlugins(root);
	changed += originalDlls(root, managed);
	changed += addFiles(root);
	changed += translatedShaders(root);
	changed += webTextures(root, crunch);
	changed += webAudio(root);
	changed += titleColliders(root);
	return changed;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
	const [root, game, unity] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
	if (!root || !game || !unity) {
		console.error("usage: node webpatch.mjs <ExportedProject-dir> <game folder> <Unity Editor folder>");
		process.exit(2);
	}
	console.log(`webpatch: ${webpatch(root, game, unity, { crunch: process.argv.includes("--crunch") })} changes`);
}
