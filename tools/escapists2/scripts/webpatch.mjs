// Edits that turn AssetRipper's export of the Windows build of The Escapists 2
// (Unity 5.5.0p4, Steam build 5292929) into the Unity 2021.3 project the MC-Web
// browser build is made from.
//
//   node webpatch.mjs <ExportedProject-dir>
//
// Every edit must match (or already be applied): if one doesn't, the export
// differs from the one these were written for and the script stops. Running
// it twice changes nothing.
//
// What the browser build changes:
// - No sound at all (the user's choice): Wwise's native calls are answered by
//   silent stubs, so AkSoundEngine.IsInitialized() stays false and the game
//   skips its audio. The 1.1 GB of sound banks aren't kept.
// - Steam: the game runs on MCWebPlatform (files/), a PCPlatform with saves
//   in the browser, the site name as the player and only the free DLC.
// - Online play: Photon's servers are answered by MCWebNet.cs (files/): the
//   host's game runs the room, friends reach it through the site by code.
// - The Windows asset bundles are rebuilt for WebGL by the build step.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FILES = path.join(HERE, "..", "files");
const ACS = "Assets/Scripts/Assembly-CSharp/";

// Files and folders that can't be in the browser project.
export const REMOVE = [
	"Assets/StreamingAssets", "Assets/StreamingAssets.meta", // sound banks + Windows bundles
	// Speed and memory: a 16 MB Chinese font the English-only browser version
	// never shows (everything in Resources is loaded with the game's data).
	"Assets/Resources/fonts/NotoSansCJKsc-Regular.otf", "Assets/Resources/fonts/NotoSansCJKsc-Regular.otf.meta",
	// Unity 2021 brings its own copies of these.
	...["Mono.Posix", "System.Configuration", "System.Runtime.CompilerServices.Unsafe", "System.Runtime.InteropServices", "System.Security"]
		.flatMap((n) => [`Assets/Plugins/${n}.dll`, `Assets/Plugins/${n}.dll.meta`]),
];

// [file, from, to]: `from` must appear exactly once, or `to` must already be there.
export const EDITS = [
	[ACS + "Platform.cs", "\t\tparent.AddComponent<WindowsSteamPlatform>();\n", "\t\tparent.AddComponent<MCWebPlatform>();\n"],

	// Inline icons ([TICON=Tick] after a routine's name, button prompts):
	// since Unity 2019 UI Text makes no quads for spaces or rich-text tags,
	// so "character index * 4" put the icon over an earlier letter and left
	// the placeholder glyph showing. Count only the characters that make one.
	[ACS + "T17Text.cs", "\t\t\timageData.OriginalQuadIndex = imageData.PlaceInString * 4;\n",
		"\t\t\timageData.OriginalQuadIndex = MCWebQuadIndex(m_MarkedUpString, imageData.PlaceInString) * 4;\n"],
	[ACS + "T17Text.cs", "\tprotected override void OnPopulateMesh(VertexHelper toFill)\n",
		"\tprivate static readonly string[] s_MCWebTags = { \"b>\", \"/b>\", \"i>\", \"/i>\", \"size=\", \"/size>\", \"color=\", \"/color>\", \"material=\", \"/material>\" };\n\n" +
		"\t// The quad Unity 2019+ makes for the character at pos: whitespace and\n\t// rich-text tags make none, a <quad .../> makes one.\n" +
		"\tprivate static int MCWebQuadIndex(string s, int pos)\n\t{\n\t\tint quads = 0;\n\t\tfor (int i = 0; i < pos && i < s.Length; i++)\n\t\t{\n" +
		"\t\t\tchar c = s[i];\n\t\t\tif (c == '<')\n\t\t\t{\n\t\t\t\tint end = s.IndexOf('>', i);\n" +
		"\t\t\t\tif (end > i && string.CompareOrdinal(s, i + 1, \"quad\", 0, 4) == 0)\n\t\t\t\t{\n\t\t\t\t\tquads++;\n\t\t\t\t\ti = end;\n\t\t\t\t\tcontinue;\n\t\t\t\t}\n" +
		"\t\t\t\tbool tag = false;\n\t\t\t\tif (end > i) foreach (string t in s_MCWebTags) if (string.CompareOrdinal(s, i + 1, t, 0, t.Length) == 0) { tag = true; break; }\n" +
		"\t\t\t\tif (tag)\n\t\t\t\t{\n\t\t\t\t\ti = end;\n\t\t\t\t\tcontinue;\n\t\t\t\t}\n\t\t\t}\n" +
		"\t\t\tif (!char.IsWhiteSpace(c)) quads++;\n\t\t}\n\t\treturn quads;\n\t}\n\n" +
		"\tprotected override void OnPopulateMesh(VertexHelper toFill)\n"],

	// Speed: the screen-space shadows' ray-march (up to 100 depth reads a
	// pixel) runs at no more than ~1024 pixels wide; the pixel art is scaled
	// up on bigger screens, so the shadow edges stay within one art pixel.
	[ACS + "ScreenSpaceDirectionalLight.cs", "\t\tm_ShadowTexture = RenderTargetManager.RequestRenderTarget(",
		"\t\twhile (m_DesiredWidth > 1100)\n\t\t{\n\t\t\tm_DesiredWidth /= 2;\n\t\t\tm_DesiredHeight /= 2;\n\t\t}\n\t\tm_ShadowTexture = RenderTargetManager.RequestRenderTarget("],

	// ---- Unity 2021 ----
	// MovieTexture is gone: the intro and menu videos are skipped (MCWebNoMovie
	// is never set), and the boot flow is told the intro ended.
	[ACS + "VideoPlaybackSettings.cs", "\tpublic MovieTexture m_MovieTexture;\n", "\tpublic MCWebNoMovie m_MovieTexture;\n"],
	[ACS + "PCVideoDrone.cs", "\tprotected override void Update()\n\t{\n\t\tbase.Update();\n",
		"\tprivate bool m_MCWebEnded;\n\n\tprotected override void Update()\n\t{\n\t\tbase.Update();\n\t\tif (!m_MCWebEnded && m_Settings != null && m_Settings.m_MovieTexture == null)\n\t\t{\n\t\t\tm_MCWebEnded = true;\n\t\t\tSignalVideoEnded();\n\t\t}\n"],
	// GUIText is gone (only the game's on-screen debug log used it).
	["all", ACS + "LogUtil.cs", "GUIText", "MCWebGUIText"],
	// Slate's animator track: the 5.5 Experimental.Director API, moved to Playables.
	[ACS + "Slate/AnimatorTrack.cs", "using UnityEngine.Experimental.Director;\n", "using UnityEngine.Animations;\nusing UnityEngine.Playables;\n"],
	[ACS + "Slate/AnimatorTrack.cs", "\t\tprivate AnimationMixerPlayable mixerPlayable;\n", "\t\tprivate AnimationMixerPlayable mixerPlayable;\n\n\t\tprivate PlayableGraph graph;\n"],
	[ACS + "Slate/AnimatorTrack.cs",
		"\t\t\tmixerPlayable = AnimationMixerPlayable.Create();\n\t\t\tAnimationClipPlayable animationClipPlayable = AnimationClipPlayable.Create(baseAnimationClip);\n\t\t\tanimationClipPlayable.state = PlayState.Paused;\n\t\t\tmixerPlayable.AddInput(animationClipPlayable);\n",
		"\t\t\tgraph = PlayableGraph.Create(\"Slate\");\n\t\t\tgraph.SetTimeUpdateMode(DirectorUpdateMode.Manual);\n\t\t\tmixerPlayable = AnimationMixerPlayable.Create(graph, 0);\n\t\t\tAnimationClipPlayable animationClipPlayable = AnimationClipPlayable.Create(graph, baseAnimationClip);\n\t\t\tanimationClipPlayable.Pause();\n\t\t\tmixerPlayable.AddInput(animationClipPlayable, 0, 1f);\n"],
	[ACS + "Slate/AnimatorTrack.cs",
		"\t\t\t\tAnimationClipPlayable animationClipPlayable2 = AnimationClipPlayable.Create(item.animationClip);\n\t\t\t\tanimationClipPlayable2.state = PlayState.Paused;\n\t\t\t\tint num = mixerPlayable.AddInput(animationClipPlayable2);\n",
		"\t\t\t\tAnimationClipPlayable animationClipPlayable2 = AnimationClipPlayable.Create(graph, item.animationClip);\n\t\t\t\tanimationClipPlayable2.Pause();\n\t\t\t\tint num = mixerPlayable.AddInput(animationClipPlayable2, 0, 0f);\n"],
	[ACS + "Slate/AnimatorTrack.cs",
		"\t\t\tanimator.SetTimeUpdateMode(DirectorUpdateMode.Manual);\n\t\t\tanimator.Play(mixerPlayable);\n\t\t\tmixerPlayable.state = PlayState.Paused;\n",
		"\t\t\tAnimationPlayableOutput.Create(graph, \"Slate\", animator).SetSourcePlayable(mixerPlayable);\n\t\t\tgraph.Play();\n"],
	[ACS + "Slate/AnimatorTrack.cs",
		"\t\t\t\tif (!animator.isInitialized)\n\t\t\t\t{\n\t\t\t\t\tanimator.Play(mixerPlayable);\n\t\t\t\t}\n\t\t\t\tif (baseAnimationClip != null)\n\t\t\t\t{\n\t\t\t\t\tPlayable input = mixerPlayable.GetInput(0);\n\t\t\t\t\tinput.time = time;\n\t\t\t\t\tmixerPlayable.SetInput(input, 0);\n\t\t\t\t}\n\t\t\t\tanimator.Update(0f);\n",
		"\t\t\t\tif (baseAnimationClip != null)\n\t\t\t\t{\n\t\t\t\t\tmixerPlayable.GetInput(0).SetTime(time);\n\t\t\t\t}\n\t\t\t\tgraph.Evaluate(0f);\n"],
	[ACS + "Slate/AnimatorTrack.cs",
		"\t\t\t\tPlayable input = mixerPlayable.GetInput(num);\n\t\t\t\tinput.time = clipTime;\n\t\t\t\tmixerPlayable.SetInput(input, num);\n",
		"\t\t\t\tmixerPlayable.GetInput(num).SetTime(clipTime);\n"],
	[ACS + "Slate/AnimatorTrack.cs", "\t\t\t\tif (num3 > 0)\n\t\t\t\t{\n\t\t\t\t\tanimator.Update(num2);\n", "\t\t\t\tif (num3 > 0)\n\t\t\t\t{\n\t\t\t\t\tgraph.Evaluate(num2);\n"],
	[ACS + "Slate/AnimatorTrack.cs", "\t\t\tmixerPlayable.Destroy();\n", "\t\t\tif (graph.IsValid())\n\t\t\t{\n\t\t\t\tgraph.Destroy();\n\t\t\t}\n"],
	// GUILayer is gone (it drew the old GUIText layer).
	[ACS + "Slate/DirectorCamera.cs", "\t\t\t_cam.gameObject.AddComponent<GUILayer>();\n", "\t\t\t// MC-Web: no GUILayer in Unity 2021.\n"],
	// Bundles come over the page's own fetch (the browser has no files to
	// open): UnityWebRequest from StreamingAssets, which the page serves from
	// the unpacked game file.
	[ACS + "AssetManager.cs",
		"\t\t\tDebug.Log(\"ASSET MANAGER: loading bundle \" + m_BundleName);\n\t\t\tstring path = string.Format(\"{0}/AssetBundles/{1}\", Platform.GetStreamingAssetsPath(), m_BundleName);\n\t\t\tm_TheBundle = AssetBundle.LoadFromFile(path);\n\t\t\tif (m_TheBundle == null)\n\t\t\t{\n\t\t\t\tDebug.LogError(\"ASSET MANAGER: failed to load bundle \" + m_BundleName);\n\t\t\t}\n\t\t\tyield break;\n",
		"\t\t\tDebug.Log(\"ASSET MANAGER: loading bundle \" + m_BundleName);\n\t\t\tusing (UnityEngine.Networking.UnityWebRequest request = UnityEngine.Networking.UnityWebRequestAssetBundle.GetAssetBundle(Application.streamingAssetsPath + \"/Windows/AssetBundles/\" + System.Uri.EscapeDataString(m_BundleName)))\n\t\t\t{\n\t\t\t\tyield return request.SendWebRequest();\n\t\t\t\tm_TheBundle = (request.result == UnityEngine.Networking.UnityWebRequest.Result.Success) ? UnityEngine.Networking.DownloadHandlerAssetBundle.GetContent(request) : null;\n\t\t\t}\n\t\t\tif (m_TheBundle == null)\n\t\t\t{\n\t\t\t\tDebug.LogError(\"ASSET MANAGER: failed to load bundle \" + m_BundleName);\n\t\t\t}\n"],
	// The language came from Steam; the browser version is in English.
	[ACS + "Localization.cs", "\t\t\tnum = SteamApps.GetCurrentGameLanguage().GetHashCode();\n", "\t\t\tnum = -1; // MC-Web: no Steam; English\n"],
	// Unity 2021's EventSystem.current only takes an event system that
	// registered itself in OnEnable; the game's overrode OnEnable with nothing
	// (fine on 5.5), so no menu took input.
	[ACS + "T17EventSystem.cs", "\tprotected override void OnEnable()\n\t{\n\t}\n", "\tprotected override void OnEnable()\n\t{\n\t\tbase.OnEnable();\n\t}\n"],
	// Nothing goes online by itself: the game's Google Analytics is off.
	[ACS + "GoogleAnalyticsV3.cs", "\tprivate void Start()\n\t{\n\t\tif (sendLaunchEvent)\n", "\tprivate void Start()\n\t{\n\t\tif (MCWebPlatform.NoAnalytics)\n\t\t{\n\t\t\tinstance = null;\n\t\t\tUnityEngine.Object.Destroy(this);\n\t\t\treturn;\n\t\t}\n\t\tif (sendLaunchEvent)\n"],
	[ACS + "GoogleAnalyticsV3.cs", "\tprivate void InitializeTracker()\n\t{\n\t\tif (!initialized)\n", "\tprivate void InitializeTracker()\n\t{\n\t\tif (!initialized && !MCWebPlatform.NoAnalytics)\n"],
	// The game's C# uses pointers in a few places.
	["ProjectSettings/ProjectSettings.asset", "  allowUnsafeCode: 0\n", "  allowUnsafeCode: 1\n"],

	// ---- online play through the site (files/Assets/MCWeb/MCWebNet.cs) ----
	// PUN connects through MCWebPhotonSocket (secure WebSocket form: no
	// encryption handshake) instead of Photon's cloud sockets.
	[ACS + "NetworkingPeer.cs",
		"\t\tType type = Type.GetType(\"ExitGames.Client.Photon.SocketWebTcp, Assembly-CSharp\", false);\n\t\tif (type == null)\n\t\t{\n\t\t\ttype = Type.GetType(\"ExitGames.Client.Photon.SocketWebTcp, Assembly-CSharp-firstpass\", false);\n\t\t}\n",
		"\t\tType type = typeof(MCWebPhotonSocket);\n\t\tconnectionProtocol = ConnectionProtocol.WebSocketSecure;\n"],
	// The master server is answered in the game (no name server, no regions).
	[ACS + "T17NetConnectAgent.cs",
		"\t\tSetAuthValues();\n\t\tif (region == CloudRegionCode.none)\n\t\t{\n\t\t\tPhotonNetwork.ConnectUsingSettings(T17NetConnectAndJoinRoom.Instance.AppVersion);\n\t\t}\n\t\telse\n\t\t{\n\t\t\tPhotonNetwork.ConnectToRegion(region, T17NetConnectAndJoinRoom.Instance.AppVersion);\n\t\t}\n",
		"\t\tSetAuthValues();\n\t\tPhotonNetwork.ConnectToMaster(MCWebNet.MasterAddress, 0, \"mcweb\", T17NetConnectAndJoinRoom.Instance.AppVersion);\n"],
	// On the site's master there is no cloud region: don't drop it for a region setting.
	[ACS + "T17NetConnectAgent.cs",
		"\t\t\telse if (T17NetManager.IsConnectedOnline() && cloudRegionCode != CloudRegionCode.none && PhotonNetwork.networkingPeer.CloudRegion != cloudRegionCode)\n",
		"\t\t\telse if (false && T17NetManager.IsConnectedOnline() && cloudRegionCode != CloudRegionCode.none && PhotonNetwork.networkingPeer.CloudRegion != cloudRegionCode)\n"],
];

// UNET is gone; NodeCanvas's networked blackboard isn't used by the game.
REMOVE.push(ACS + "NodeCanvas/Framework/SyncBlackboard.cs", ACS + "NodeCanvas/Framework/SyncBlackboard.cs.meta");

// ParadoxNotion's [Icon] now clashes with UnityEngine.IconAttribute: files that
// use both namespaces get an alias to ParadoxNotion's.
const ICON_ALIAS = "using IconAttribute = ParadoxNotion.Design.IconAttribute;\n";
function iconAlias(text) {
	if (text.includes(ICON_ALIAS.trim()) || !/^using ParadoxNotion\.Design;\s*$/m.test(text) || !/^using UnityEngine;\s*$/m.test(text) || !/\[Icon\b/.test(text)) return text;
	const nl = text.includes("\r\n") ? "\r\n" : "\n";
	return text.replace(/^using ParadoxNotion\.Design;\s*?$/m, (m) => m + nl + ICON_ALIAS.trim());
}
function walk(dir, fn) {
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) walk(p, fn); else if (e.name.endsWith(".cs")) fn(p);
	}
}

// Wwise's P/Invoke table as silent C# stubs: each native call returns its
// type's default and sets its out parameters to theirs.
export function akStub(source) {
	if (!source.includes("[DllImport(\"AkSoundEngine\")]")) return source;
	const lines = source.replace(/\r\n/g, "\n").split("\n"), out = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (/^\s*\[DllImport\("AkSoundEngine"\)\]\s*$/.test(line)) continue;
		if (/^\s*\[return: MarshalAs\(.*\)\]\s*$/.test(line)) continue;
		const m = line.match(/^(\s*)public static extern (.+?) (\w+)\((.*)\);\s*$/);
		if (!m) { out.push(line); continue; }
		const [, ind, type, name, params] = m;
		const outs = [...params.matchAll(/\bout ([\w.\[\]]+) (\w+)/g)].map((p) => `${p[2]} = default(${p[1]}); `).join("");
		const ret = type === "void" ? "" : `return default(${type}); `;
		out.push(`${ind}public static ${type} ${name}(${params.replace(/\[(In|Out|MarshalAs\([^\]]*\))\]/g, "").replace(/\]\[/g, "")}) { ${outs}${ret}}`);
	}
	return out.join("\n");
}

function copyTree(from, to) {
	for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
		const a = path.join(from, entry.name), b = path.join(to, entry.name);
		if (entry.isDirectory()) { fs.mkdirSync(b, { recursive: true }); copyTree(a, b); }
		else if (!fs.existsSync(b) || !fs.readFileSync(a).equals(fs.readFileSync(b))) fs.copyFileSync(a, b);
	}
}

export function webpatch(project) {
	let changes = 0;
	for (const rel of REMOVE) {
		const p = path.join(project, rel);
		if (fs.existsSync(p)) { fs.rmSync(p, { recursive: true, force: true }); changes++; if (process.env.WP_DEBUG) console.log("removed", rel); }
	}
	for (const edit of EDITS) {
		if (edit[0] === "all") {
			const [, rel, from, to] = edit, file = path.join(project, rel), text = fs.readFileSync(file, "utf8");
			const done = text.split(from).join(to);
			if (done !== text && !text.includes(to)) { fs.writeFileSync(file, done); changes++; }
			else if (!text.includes(to)) throw new Error(`${rel}: no ${from}`);
			continue;
		}
		const [rel, from, to] = edit;
		const file = path.join(project, rel);
		let text = fs.readFileSync(file, "utf8");
		const crlf = text.includes("\r\n"), f = crlf ? from.replace(/\n/g, "\r\n") : from, t = crlf ? to.replace(/\n/g, "\r\n") : to;
		if (text.includes(t)) continue;
		const n = text.split(f).length - 1;
		if (n !== 1) throw new Error(`${rel}: expected the text once, found it ${n} times:\n${from}`);
		fs.writeFileSync(file, text.replace(f, t));
		changes++;
	}
	const pinvoke = path.join(project, ACS, "AkSoundEnginePINVOKE.cs");
	const before = fs.readFileSync(pinvoke, "utf8"), after = akStub(before);
	if (after !== before) { fs.writeFileSync(pinvoke, after); changes++; }
	walk(path.join(project, "Assets", "Scripts"), (file) => {
		const text = fs.readFileSync(file, "utf8"), next = iconAlias(text);
		if (next !== text) { fs.writeFileSync(file, next); changes++; }
	});
	copyTree(path.join(FILES, "Assets"), path.join(project, "Assets"));
	changes += shaders(project);
	return changes;
}

// The game's shaders, translated from its own D3D11 bytecode (AssetRipper
// only exports placeholders), go over every exported copy of each shader
// (materials point at the copies' GUIDs, so the .meta files stay).
function shaders(project) {
	const dir = path.join(HERE, "..", "shaders");
	if (!fs.existsSync(dir)) return 0;
	const byName = new Map();
	for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".shader"))) {
		const text = fs.readFileSync(path.join(dir, f), "utf8");
		const m = text.match(/^\s*Shader\s+"([^"]+)"/m);
		if (m) byName.set(m[1], text);
	}
	let n = 0;
	const out = path.join(project, "Assets", "Shader");
	for (const f of fs.readdirSync(out).filter((x) => x.endsWith(".shader"))) {
		const file = path.join(out, f), text = fs.readFileSync(file, "utf8");
		const m = text.match(/^\s*Shader\s+"([^"]+)"/m);
		const next = m && byName.get(m[1]);
		if (next && next !== text) { fs.writeFileSync(file, next); n++; }
	}
	return n;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const project = process.argv[2];
	if (!project) { console.error("usage: node webpatch.mjs <ExportedProject-dir>"); process.exit(2); }
	console.log(`${webpatch(project)} changes`);
}
