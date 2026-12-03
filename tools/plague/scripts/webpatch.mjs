// Edits that turn AssetRipper's export of the Windows build of Plague Inc:
// Evolved into the project the MC-Web browser build is made from.
//
//   node webpatch.mjs <ExportedProject-dir> <game folder> <Unity Editor folder>
//
// Every rule must match (or already be applied): if one doesn't, the export
// differs from the one these were written for and the script stops. Running
// it twice changes nothing. Rules are written with "\n"; a file with CRLF
// line ends is matched with CRLF.
//
// What the browser build changes:
// - The disease simulation: the game's own PlagueExternal.dll (x86-64
//   Windows code) runs in an emulator compiled into the build
//   (tools/plague/emu, MCWebPlague.c/.cs). Its [DllImport]s become calls into
//   the emulator, and the data it works on gets the exact field offsets the
//   DLL was built for (Mono x64), checked again when the game starts.
// - Co-op and versus (PlagueExternalCoop/MP.dll) aren't in the browser yet:
//   their imports are stubs, and Multiplayer says so.
// - Steam: never started (SteamManager), but the game runs as a signed-in
//   player: its stats (unlocks, completion, genes) and achievements are kept
//   in the browser (MCWebSteamStats), and its Steam Cloud files (saves) are
//   files in the browser's storage (MCWebCloud). DLC stays locked.
// - Nothing goes to Ndemic, Google or Sentry: no crash reports, analytics,
//   news, score posts. The Scenario Creator (a Windows program) and custom
//   scenarios (Steam Workshop and Ndemic's server) say they aren't here.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { layout } from "./layout.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILES = path.join(HERE, "..", "files");
const EMU = path.join(HERE, "..", "emu");
const ACS = "Assets/Scripts/Assembly-CSharp/";
const DATA_CLASSES = ["SPDiseaseData", "SPCountryData", "SPLocalDiseaseData"];
const SP_IMPORTS = ["SPDiseaseExternal", "SPLocalDiseaseExternal", "SPCountryExternal", "SPPluginManager"];
const OTHER_IMPORTS = ["CoopDiseaseExternal", "CoopLocalDiseaseExternal", "CoopCountryExternal", "CoopPluginManager",
	"MPDiseaseExternal", "MPLocalDiseaseExternal", "MPCountryExternal", "MPPluginManager"];
// SPPluginManager's callback setters: the DLL gets the emulator's address for each.
const CALLBACKS = { SetFloatRandFunction: 0, SetIntRandFunction: 1, SetOutbreakGeneBonusValueFunction: 2, SetDebugFunction: 3 };

const WEB = "MCWebSteam.Web";
const RETURN_ON_WEB = `\t\tif (${WEB})\n\t\t{\n\t\t\treturn;\n\t\t}\n`;
const insertAfter = (file, anchor, text) => [file, anchor, anchor + text];
const insertBefore = (file, anchor, text) => [file, anchor, text + anchor];

// [file, from, to]: `from` must appear exactly once, or `to` must already be there.
export const EDITS = [
	// ---- Steam: never started; the game goes on as if it had the stats ----
	insertAfter(ACS + "SteamManager.cs", "\t\tUnityEngine.Object.DontDestroyOnLoad(base.gameObject);\n", RETURN_ON_WEB),
	// Main waited up to 10 s for Steam, then showed the "no Steam" screen.
	[ACS + "Main.cs",
		"\t\twhile (!SteamManager.Initialized && timeout < 10f)",
		`\t\twhile (!SteamManager.Initialized && !${WEB} && timeout < 10f)`],
	[ACS + "Main.cs",
		"\t\tif (!SteamManager.Initialized)\n\t\t{\n\t\t\tAnalytics.Event(\"FAIL NO STEAM\");",
		`\t\tif (!SteamManager.Initialized && !${WEB})\n\t\t{\n\t\t\tAnalytics.Event("FAIL NO STEAM");`],
	[ACS + "Main.cs",
		"\t\telse if (SteamApps.BIsSubscribedApp(new AppId_t(246620u)))",
		`\t\telse if (${WEB} || SteamApps.BIsSubscribedApp(new AppId_t(246620u)))`],
	// Steam Input (controllers through Steam).
	[ACS + "Main.cs",
		"\t\t\t\t\tCSteamControllerManager.instance.Initialize();\n",
		`\t\t\t\t\tif (!${WEB})\n\t\t\t\t\t{\n\t\t\t\t\t\tCSteamControllerManager.instance.Initialize();\n\t\t\t\t\t}\n`],
	// The local player, and the "stats received" Steam would send (Main is
	// waiting for it: CGameManager.CheckUnlocks, language, menus).
	insertBefore(ACS + "CNetworkSteam.cs",
		"\t\tif (SteamManager.Initialized)\n\t\t{\n\t\t\tSteamManager.AddCleanupCallback(base.Terminate);",
		`\t\tif (${WEB})\n\t\t{\n` +
		"\t\t\tif (localPlayerInfo == null)\n\t\t\t{\n" +
		"\t\t\t\tlocalPlayerInfo = new CPlayerInfoSteam();\n" +
		"\t\t\t\tlocalPlayerInfo.name = MCWebSteam.PlayerName;\n" +
		"\t\t\t\t((CPlayerInfoSteam)localPlayerInfo).steamID = MCWebSteam.PlayerId;\n" +
		"\t\t\t\t((CPlayerInfoSteam)localPlayerInfo).countryCode = \"\";\n" +
		"\t\t\t}\n" +
		"\t\t\tif (!connectedPlayerInfos.Contains(localPlayerInfo))\n\t\t\t{\n\t\t\t\tconnectedPlayerInfos.Add(localPlayerInfo);\n\t\t\t}\n" +
		"\t\t\tNetworkState = CNetworkManager.ENetworkState.Idle;\n" +
		"\t\t\tUserStatsReceived(new UserStatsReceived_t\n\t\t\t{\n" +
		"\t\t\t\tm_nGameID = MCWebSteam.AppId,\n" +
		"\t\t\t\tm_eResult = EResult.k_EResultOK,\n" +
		"\t\t\t\tm_steamIDUser = MCWebSteam.PlayerId\n" +
		"\t\t\t});\n" +
		"\t\t\treturn;\n\t\t}\n"),
	// Steam Cloud files: in the browser's storage.
	insertAfter(ACS + "CSavesSteam.cs", "\tpublic static void SaveCloudData(string filename, byte[] data)\n\t{\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tMCWebCloud.Write(filename, data);\n\t\t\treturn;\n\t\t}\n`),
	[ACS + "CSavesSteam.cs",
		"\t\t\treturn SteamRemoteStorage.FileExists(filename);",
		`\t\t\treturn ${WEB} ? MCWebCloud.Exists(filename) : SteamRemoteStorage.FileExists(filename);`],
	insertAfter(ACS + "CSavesSteam.cs", "\tpublic static byte[] LoadCloudBinaryData(string filename, bool quiet = false)\n\t{\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\treturn MCWebCloud.Read(filename, quiet);\n\t\t}\n`),
	insertAfter(ACS + "CSavesSteam.cs", "\tpublic static void DeleteCloudData(string filename, bool quiet = false)\n\t{\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tMCWebCloud.Delete(filename);\n\t\t\treturn;\n\t\t}\n`),
	// The soundtrack button opened its store page in the Steam overlay.
	insertBefore(ACS + "MerchandiseScreen.cs",
		"\t\tSteamFriends.ActivateGameOverlayToStore(new AppId_t\n\t\t{\n\t\t\tm_AppId = 315960u\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tApplication.OpenURL("https://store.steampowered.com/app/315960/");\n\t\t\treturn;\n\t\t}\n`),

	// ---- what the browser version doesn't have ----
	insertAfter(ACS + "CMainStartSubScreen.cs", "\tprivate void MultiPlayer()\n\t{\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tMCWebSteam.NotInBrowser("Multiplayer");\n\t\t\treturn;\n\t\t}\n`),
	insertAfter(ACS + "CMainStartSubScreen.cs", "\tpublic void ScenarioCreator()\n\t{\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tMCWebSteam.NotInBrowser("The Scenario Creator");\n\t\t\treturn;\n\t\t}\n`),
	insertBefore(ACS + "CMainNewSubScreen.cs",
		"\t\t\tCUIManager.instance.SaveBreadcrumbCurrent();\n\t\t\tCUIManager.instance.SetSubScreen(gameScreen.GetSubScreen(\"Menu_Sub_Custom\"));\n",
		`\t\t\tif (${WEB})\n\t\t\t{\n\t\t\t\tMCWebSteam.NotInBrowser("Custom scenarios");\n\t\t\t\tbreak;\n\t\t\t}\n`),

	// The intro video is a webm WebGL can't prepare, so the splash waited
	// forever on a black screen; the browser takes the game's own "video off" path.
	[ACS + "CSplashScreenVideo.cs",
		"\t\tif (COptionsManager.instance.videoSettings.playVideo == EState.On)",
		`\t\tif (!${WEB} && COptionsManager.instance.videoSettings.playVideo == EState.On)`],

	// ---- nothing sent to Ndemic, Google or Sentry ----
	insertAfter(ACS + "BugsinkSentryConfig.cs", "\tpublic override void Configure(SentryUnityOptions options)\n\t{\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\toptions.Enabled = false;\n\t\t\toptions.Dsn = null;\n\t\t\treturn;\n\t\t}\n`),
	// News, pop-ups and the multiplayer version (which sends the device id).
	insertAfter(ACS + "DynamicNewsLoader.cs", "\tprivate void Start()\n\t{\n\t\tinstance = this;\n", RETURN_ON_WEB),
	// Daily mission scores.
	insertAfter(ACS + "MissionController.cs", "\tprivate void PostData(string url, int seed, int score, string uid = \"\")\n\t{\n", RETURN_ON_WEB),
];

// [file, from, to, count]: every one of `count` copies of `from` becomes `to`.
export const REPLACE_ALL = [
	// The player's stats, achievements and language come from MCWebSteamStats.
	[ACS + "CPlayerInfoSteam.cs", "SteamUserStats.", "MCWebSteamStats.", 50],
	[ACS + "CPlayerInfoSteam.cs", "SteamManager.Initialized", "MCWebSteamStats.Ready", 20],
	[ACS + "CPlayerInfoSteam.cs", "SteamApps.GetCurrentGameLanguage()", "MCWebSteam.GameLanguage()", 2],
	[ACS + "CNetworkSteam.cs", "SteamUserStats.", "MCWebSteamStats.", 11],
	[ACS + "CNetworkSteam.cs", "SteamUtils.GetAppID().m_AppId", "MCWebSteam.GameId()", 4],
	[ACS + "COptionsManager.cs", "SteamApps.GetCurrentGameLanguage()", "MCWebSteam.GameLanguage()", 1],
	// The game's own files (map textures of saves, scenario cache) in the folder the browser stores.
	...["CSavesSteam", "CGameManager", "CMainCustomSubScreen", "CSLocalUGCHandler", "CustomScenarioCache"].map((cls) =>
		[ACS + cls + ".cs", "Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)", "MCWebSteam.LocalAppData()", 1]),
	// Google Analytics events.
	[ACS + "Analytics.cs", "\t{\n\t\tinstance.ga.", `\t{\n${RETURN_ON_WEB}\t\tinstance.ga.`, 3],
];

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

export function applyEdit(root, [file, from, to]) {
	return rewrite(root, file, (src) => {
		// Done already: the new text is there (an insertion keeps `from` inside it).
		if (src.includes(to)) return src;
		const at = src.indexOf(from);
		if (at < 0 || src.indexOf(from, at + 1) >= 0) throw new Error(`webpatch: ${file}: expected text ${at < 0 ? "not found" : "found twice"}:\n${from}`);
		return src.slice(0, at) + to + src.slice(at + from.length);
	});
}

function replaceAll(root, [file, from, to, count]) {
	return rewrite(root, file, (src) => {
		const n = src.split(from).length - 1;
		if (n === 0 && src.includes(to)) return src;
		if (n !== count) throw new Error(`webpatch: ${file}: expected ${count} of ${from}, found ${n}`);
		return src.replaceAll(from, to);
	});
}

// ---- the simulation's data: the DLL's own field offsets ----

const FIELD = /^\t(?:public|private|internal|protected) (?!static|const)([\w.]+) (\w+)(?: = ([^;]+))?;/gm;

// Each data class gets LayoutKind.Explicit with the offsets the DLL reads
// (layout.mjs: Mono x64, Sequential, Pack 8), and MCWebAddr(): the address
// GCHandle.AddrOfPinnedObject gave (its first field).
function dataLayout(root) {
	const dir = path.join(root, ACS);
	let n = 0;
	const tables = [];
	for (const cls of DATA_CLASSES) {
		const file = ACS + cls + ".cs";
		const lf = read(root, file).replace(/\r\n/g, "\n");
		// The offsets come from the file as the game has it (before this edit).
		const sequential = !lf.includes("LayoutKind.Explicit");
		const info = sequential ? layout(dir, cls) : JSON.parse(lf.match(/\/\/ MCWeb layout: (.*)/)[1]);
		tables.push(info);
		if (!sequential) continue;
		n += rewrite(root, file, (src) => {
			const head = src.match(/\[StructLayout\(LayoutKind\.Sequential, (CharSet = CharSet\.\w+, )?Pack = 8\)\]\n(public class \w+\n\{\n)/);
			if (!head) throw new Error(`webpatch: ${file}: no Sequential, Pack 8 layout`);
			let i = 0;
			let out = src.replace(FIELD, (line, type, name) => {
				const f = info.fields[i++];
				if (!f || f.name !== name) throw new Error(`webpatch: ${file}: field ${name} isn't the layout's ${f?.name}`);
				return `\t[FieldOffset(${f.offset})]\n${line}`;
			});
			if (i !== info.fields.length) throw new Error(`webpatch: ${file}: ${i} fields, the layout has ${info.fields.length}`);
			const first = info.fields[0];
			if (first.type !== "int") throw new Error(`webpatch: ${file}: the first field isn't an int`);
			const compact = JSON.stringify({ name: info.name, size: info.size, fields: info.fields.map(({ name, offset }) => ({ name, offset })) });
			out = out.replace(head[0],
				`// MCWeb layout: ${compact}\n[StructLayout(LayoutKind.Explicit${head[1] ? ", " + head[1].replace(/, $/, "") : ""})]\n${head[2]}` +
				`\t// What GCHandle.AddrOfPinnedObject gave PlagueExternal.dll: the first field.\n` +
				`\tpublic unsafe System.IntPtr MCWebAddr()\n\t{\n\t\tfixed (int* p = &${first.name})\n\t\t{\n\t\t\treturn (System.IntPtr)p;\n\t\t}\n\t}\n\n`);
			return out;
		});
	}
	// The same offsets for the check when the game starts (MCWebPlague.cs).
	const cs = [
		"// Made by tools/plague/scripts/webpatch.mjs from the game's own source: where",
		"// PlagueExternal.dll expects each field of the data it works on (Mono x64,",
		"// from the first field). Check() compares them with this build's layout.",
		"using System;",
		"using System.Reflection;",
		"using Unity.Collections.LowLevel.Unsafe;",
		"",
		"static class MCWebPlagueLayout",
		"{",
		`\tstatic readonly Type[] types = { ${tables.map((t) => `typeof(${t.name})`).join(", ")} };`,
		"",
		"\tstatic readonly string[][] names = {",
		...tables.map((t) => `\t\tnew[] { ${t.fields.map((f) => JSON.stringify(f.name)).join(", ")} },`),
		"\t};",
		"",
		"\tstatic readonly int[][] offsets = {",
		...tables.map((t) => `\t\tnew[] { ${t.fields.map((f) => f.offset).join(", ")} },`),
		"\t};",
		"",
		"\tpublic static string Check()",
		"\t{",
		"\t\tconst BindingFlags all = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;",
		"\t\tfor (int t = 0; t < types.Length; t++)",
		"\t\t{",
		"\t\t\tFieldInfo first = types[t].GetField(names[t][0], all);",
		"\t\t\tif (first == null) return types[t].Name + \" has no \" + names[t][0];",
		"\t\t\tint start = UnsafeUtility.GetFieldOffset(first);",
		"\t\t\tfor (int i = 0; i < names[t].Length; i++)",
		"\t\t\t{",
		"\t\t\t\tFieldInfo f = types[t].GetField(names[t][i], all);",
		"\t\t\t\tif (f == null) return types[t].Name + \" has no \" + names[t][i];",
		"\t\t\t\tint at = UnsafeUtility.GetFieldOffset(f) - start;",
		"\t\t\t\tif (at != offsets[t][i]) return types[t].Name + \".\" + names[t][i] + \" is at \" + at + \", the DLL expects \" + offsets[t][i];",
		"\t\t\t}",
		"\t\t}",
		"\t\treturn null;",
		"\t}",
		"}",
		"",
	].join("\n");
	n += writeIfChanged(path.join(root, "Assets", "MCWeb", "MCWebPlagueLayout.cs"), cs);
	return n;
}

// ---- the DLL's functions: calls into the emulator ----

const IMPORT = /\t\[DllImport\("(PlagueExternal\w*)"\)\]\n\tpublic static extern (\w+) (\w+)\(([^)]*)\);\n/g;
const ARG = { IntPtr: (n) => `MCWebPlague.P(${n})`, int: (n) => `(long)${n}`, long: (n) => n, float: (n) => `MCWebPlague.F(${n})` };

function nativeCalls(root) {
	let n = 0;
	for (const cls of [...SP_IMPORTS, ...OTHER_IMPORTS]) {
		const file = ACS + cls + ".cs";
		n += rewrite(root, file, (src) => {
			let out = src.replace(IMPORT, (all, dll, ret, name, params) => {
				const ps = params.trim() ? params.split(",").map((p) => p.trim().split(/\s+/)) : [];
				if (dll !== "PlagueExternal") {
					// Co-op / versus: not in the browser yet.
					return `\tpublic static ${ret} ${name}(${params})\n\t{\n${ret === "void" ? "" : "\t\treturn default;\n"}\t}\n`;
				}
				for (const [type] of ps) if (!ARG[type]) throw new Error(`webpatch: ${file}: ${name} takes a ${type}`);
				if (!["void", "int", "float"].includes(ret)) throw new Error(`webpatch: ${file}: ${name} returns ${ret}`);
				const sig = `public static unsafe ${ret} ${name}(${params})`;
				const id = `mcweb_${name}`;
				const lines = [`\tstatic int ${id} = -1;`, "", `\t${sig}`, "\t{", `\t\tlong* a = stackalloc long[${Math.max(ps.length, 1)}];`];
				let floats = 0;
				ps.forEach(([type, pname], i) => {
					if (type === "float") floats |= 1 << i;
					lines.push(`\t\ta[${i}] = ${name in CALLBACKS ? `MCWebPlague.Host(${CALLBACKS[name]})` : ARG[type](pname)};`);
				});
				const call = `MCWebPlague.Call(ref ${id}, "${name}", ${ps.length}, a, ${floats})`;
				if (ret === "void") lines.push(`\t\t${call};`);
				else if (ret === "int") lines.push(`\t\treturn (int)${call};`);
				else lines.push(`\t\t${call};`, "\t\treturn MCWebPlague.RetFloat();");
				lines.push("\t}");
				return lines.join("\n") + "\n";
			});
			// The pinned data: the first field's address (IL2CPP won't pin a class
			// with a string in it, and its collector never moves objects anyway).
			if (cls.startsWith("SP")) out = out.replace(/GCHandle (\w+) = GCHandle\.Alloc\((\w+), GCHandleType\.Pinned\);/g, "MCWebPin $1 = new MCWebPin($2.MCWebAddr());");
			// IL2CPP only hands native code a delegate marked [MonoPInvokeCallback]
			// (it throws otherwise, and Main then stops with "DLL Error"): the
			// emulator has its own callbacks (MCWebPlague.cs), and the co-op and
			// versus setters are stubs.
			if (cls.endsWith("PluginManager")) out = out.replace(/Marshal\.GetFunctionPointerForDelegate\(\w+\)/g, "IntPtr.Zero");
			return out;
		});
	}
	// Nothing may be left for IL2CPP to link against a missing library.
	for (const cls of [...SP_IMPORTS, ...OTHER_IMPORTS]) {
		const src = read(root, ACS + cls + ".cs");
		if (/DllImport\("PlagueExternal/.test(src)) throw new Error(`webpatch: ${cls}.cs still imports from a PlagueExternal DLL`);
		if (cls.startsWith("SP") && /GCHandle\.Alloc/.test(src)) throw new Error(`webpatch: ${cls}.cs still pins with GCHandle`);
		if (/GetFunctionPointerForDelegate/.test(src)) throw new Error(`webpatch: ${cls}.cs still marshals a delegate`);
	}
	return n;
}

// ---- files ----

// AssetRipper writes its own copy of every DLL it keeps (Steamworks.NET,
// Sentry, Newtonsoft.Json, ...), changed for decompiling: setters added to
// properties, explicit overrides next to methods that already override by
// name. IL2CPP can reject those (a method overridden twice), so each DLL goes
// back to the game's own file. The types are the same, so scenes keep their
// scripts, and the game's scripts compile against the originals.
// AssetRipper leaves some DLLs out altogether: those are copied in as well.
const MISSING_DLLS = ["ICSharpCode.SharpZipLib.dll"];
function originalDlls(root, managed) {
	let n = 0;
	for (const name of MISSING_DLLS) n += writeIfChanged(path.join(root, "Assets", "Plugins", name), fs.readFileSync(path.join(managed, name)));
	(function walk(dir) {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, e.name);
			if (e.isDirectory()) { walk(p); continue; }
			const original = path.join(managed, e.name);
			if (!e.name.toLowerCase().endsWith(".dll") || !fs.existsSync(original)) continue;
			n += writeIfChanged(p, fs.readFileSync(original));
		}
	})(path.join(root, "Assets"));
	return n;
}

function writeIfChanged(file, data) {
	const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
	if (fs.existsSync(file) && fs.readFileSync(file).equals(bytes)) return 0;
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, bytes);
	return 1;
}

// AssetRipper 2.0.0 keeps engine modules it doesn't know as plugins
// (UnityEngine.HierarchyModule.dll, ...); Unity 6.3 has its own, and two
// assemblies of one name stop the build.
function engineModules(root) {
	let n = 0;
	const plugins = path.join(root, "Assets", "Plugins");
	for (const name of fs.readdirSync(plugins)) {
		if (!/^UnityEngine\.\w+Module\.dll(\.meta)?$/.test(name)) continue;
		fs.rmSync(path.join(plugins, name));
		n++;
	}
	return n;
}

// AssetRipper 2.0.0 drops the legacy flag of some clips that the old
// Animation component plays (the news panel, the menu's blades); Unity then
// won't play them. Every clip an Animation component lists becomes legacy.
function assetFiles(root) {
	const files = [];
	(function walk(dir) {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, e.name);
			if (e.isDirectory()) walk(p);
			else files.push(p);
		}
	})(path.join(root, "Assets"));
	return files;
}

// AssetRipper 2.0.0 writes some .wav files (the Xenolith sounds) with 0 as
// the RIFF and data sizes; Unity's importer then fails ("FSBTool ERROR") and
// the sound is silent. The data chunk is the file's last one.
function wavSizes(files) {
	let n = 0;
	for (const f of files) {
		if (!f.endsWith(".wav")) continue;
		const b = fs.readFileSync(f);
		if (b.length < 20 || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WAVE") continue;
		let fixed = false;
		for (let off = 12; off + 8 <= b.length;) {
			const id = b.toString("latin1", off, off + 4);
			const size = b.readUInt32LE(off + 4);
			if (id === "data") {
				const rest = b.length - off - 8;
				if (size === 0 && rest > 0 || size > rest) { b.writeUInt32LE(rest, off + 4); fixed = true; }
				break;
			}
			off += 8 + size + (size & 1);
		}
		if (b.readUInt32LE(4) !== b.length - 8) { b.writeUInt32LE(b.length - 8, 4); fixed = true; }
		if (fixed) { fs.writeFileSync(f, b); n++; }
	}
	return n;
}

function legacyClips(files) {
	const clips = new Map(); // guid -> .anim file
	for (const f of files) {
		if (!f.endsWith(".anim.meta")) continue;
		const guid = fs.readFileSync(f, "utf8").match(/guid: ([0-9a-f]{32})/);
		if (guid) clips.set(guid[1], f.slice(0, -".meta".length));
	}
	const played = new Set();
	for (const f of files) {
		if (!/\.(prefab|unity)$/.test(f)) continue;
		for (const block of fs.readFileSync(f, "utf8").split("\n--- ")) {
			if (!block.startsWith("!u!111 ")) continue;
			for (const m of block.matchAll(/guid: ([0-9a-f]{32})/g)) if (clips.has(m[1])) played.add(clips.get(m[1]));
		}
	}
	let n = 0;
	for (const anim of played) {
		const text = fs.readFileSync(anim, "utf8");
		if (!text.includes("  m_Legacy: 0\n") && !text.includes("  m_Legacy: 0\r\n")) continue;
		fs.writeFileSync(anim, text.replace(/  m_Legacy: 0(\r?\n)/, "  m_Legacy: 1$1"));
		n++;
	}
	return n;
}

// AssetRipper can't recover shader source: every shader comes out as a
// placeholder that only draws _MainTex (white screens, "Invalid pass number").
// The game's own shaders are rewritten from their compiled programs in
// ../files (addFiles). Post Processing's come from the package Unity ships in
// its install folder, the same version the game was built with: each replaces
// the placeholder of the same shader name and takes over its .meta (the GUID
// the game's PostProcessResources refers to).
const PP = { tgz: "Data/Resources/PackageManager/Editor/com.unity.postprocessing-3.5.4.tgz", from: "package/PostProcessing/Shaders/",
	to: "Assets/MCWeb/PostProcessing/Shaders/", skip: /^Editor\/|\.compute$|\.meta$/, include: "Packages/com.unity.postprocessing/PostProcessing/Shaders/" };
const shaderName = (text) => (text.match(/^\s*Shader\s+"([^"]+)"/m) || [])[1];

// A .tgz's files as { path: Buffer } (ustar, with pax and GNU long names).
function untgz(file) {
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

function placeholders(files) {
	const byName = {};
	for (const f of files) {
		if (!f.endsWith(".shader")) continue;
		const text = fs.readFileSync(f, "utf8");
		if (text.includes("//DummyShaderTextExporter")) byName[shaderName(text)] = f;
	}
	return byName;
}

function postProcessingShaders(root, unity, files) {
	const tgz = path.join(unity, PP.tgz);
	if (!fs.existsSync(tgz)) throw new Error(`webpatch: no ${tgz}`);
	const pkg = untgz(tgz);
	const dummies = placeholders(files);
	let n = 0;
	for (const name of Object.keys(pkg)) {
		if (!name.startsWith(PP.from) || PP.skip.test(name.slice(PP.from.length))) continue;
		const dst = path.join(root, PP.to, name.slice(PP.from.length));
		let data = pkg[name];
		if (/\.(shader|hlsl|cginc)$/.test(name)) data = Buffer.from(data.toString("utf8").replaceAll(PP.include, PP.to));
		n += writeIfChanged(dst, data);
		const dummy = name.endsWith(".shader") && dummies[shaderName(data.toString("utf8"))];
		if (!dummy) continue;
		fs.renameSync(dummy + ".meta", dst + ".meta");
		fs.rmSync(dummy);
		n++;
	}
	return n;
}

// The browser build's own files: everything in ../files at the same path in
// the project, the emulator next to its glue, and the player's
// PlagueExternal.dll as a resource the emulator loads.
function addFiles(root, game) {
	let n = 0;
	(function walk(rel) {
		for (const e of fs.readdirSync(path.join(FILES, rel), { withFileTypes: true })) {
			const file = path.join(rel, e.name);
			if (e.isDirectory()) walk(file);
			else n += writeIfChanged(path.join(root, file), fs.readFileSync(path.join(FILES, file)));
		}
	})("");
	for (const name of ["x64emu.c", "x64emu.h"]) n += writeIfChanged(path.join(root, "Assets", "Plugins", "WebGL", name), fs.readFileSync(path.join(EMU, name)));
	const dll = path.join(game, "PlagueIncEvolved_Data", "Plugins", "x86_64", "PlagueExternal.dll");
	n += writeIfChanged(path.join(root, "Assets", "Resources", "MCWebPlague", "PlagueExternal.bytes"), fs.readFileSync(dll));
	return n;
}

// game: the game folder; unity: the Unity Editor folder (its Data/ holds the packages).
export function webpatch(root, game, unity) {
	if (!unity) throw new Error("webpatch: needs the Unity Editor folder (for the Post Processing shaders)");
	if (!fs.existsSync(path.join(game, "PlagueIncEvolved_Data", "Plugins", "x86_64", "PlagueExternal.dll"))) throw new Error(`webpatch: no PlagueExternal.dll in ${game}`);
	let changed = 0;
	changed += dataLayout(root);
	changed += nativeCalls(root);
	for (const edit of EDITS) changed += applyEdit(root, edit);
	for (const rule of REPLACE_ALL) changed += replaceAll(root, rule);
	changed += engineModules(root);
	const files = assetFiles(root);
	changed += legacyClips(files);
	changed += wavSizes(files);
	changed += postProcessingShaders(root, unity, files);
	changed += originalDlls(root, path.join(game, "PlagueIncEvolved_Data", "Managed"));
	changed += addFiles(root, game);
	return changed;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
	const [root, game, unity] = process.argv.slice(2);
	if (!root || !game || !unity) {
		console.error("usage: node webpatch.mjs <ExportedProject-dir> <game folder> <Unity Editor folder>");
		process.exit(2);
	}
	console.log(`webpatch: ${webpatch(root, game, unity)} changes`);
}
