// Source edits that turn the decompiled Windows build into the browser build.
//
// Usage: node webpatch.mjs <port-dir>
// Runs on a fresh copy of the decompile (prepare.mjs makes one). Every rule must
// match: if one doesn't, the decompile differs from the one these were written for
// (another Terraria or ILSpy version) and the script stops.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const NO_STEAM = 'throw new PlatformNotSupportedException("Steam and WeGame are not available in the browser.");';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Replaces the body of a method declared at class level (one tab).
const methodBody = (name, body) => [
	new RegExp("(" + escapeRe(name) + "\\s*\\r?\\n\\t\\{)([\\s\\S]*?)(\\r?\\n\\t\\})", "g"),
	(_, head, __, tail) => head + "\r\n\t\t" + body + tail,
];

// Deletes a class-level method (one tab deep), found by the start of its declaration.
class RemoveMethod {
	constructor(decl) { this.decl = decl; }
	apply(src) {
		let start = src.indexOf("\t" + this.decl);
		if (start < 0) return [src, 0];
		start = src.lastIndexOf("\n", start) + 1;
		const end = src.indexOf("\r\n\t}\r\n", start);
		if (end < 0) return [src, 0];
		return [src.slice(0, start) + src.slice(end + "\r\n\t}\r\n".length).replace(/^[\r\n]+/, ""), 1];
	}
}

const BOOT_LINES = [
	["\t\tSetupLogging();", "\t\t", "logging"],
	["\t\tPlatform.Get<IWindowService>().SetQuickEditEnabled(false);", "\t\t", "platform"],
	["\t\tLanguageManager.Instance.SetLanguage(GameCulture.DefaultCulture);", "\t\t", "language"],
	["\t\tMain main = new Main();", "\t\t", "game object"],
	["\t\t\tLang.InitializeLegacyLocalization();", "\t\t\t", "text"],
	["\t\t\tSocialAPI.Initialize();", "\t\t\t", "services"],
	["\t\t\tLaunchInitializer.LoadParameters(main);", "\t\t\t", "settings"],
];

const MAIN = "Terraria/Terraria/Main.cs";
const BOOT_STEPS = [
	["\t\tContentSamples.Initialize();", "item, NPC and projectile samples"],
	["\t\tLoadContent_TryEnteringHiDef();", "graphics profile"],
	["\t\tLoadSettings();", "settings"],
	["\t\tCheckBunny();", "display mode"],
	["\t\t_achievements = new AchievementManager();", "achievements"],
	["\t\tOpenRecent();", "recent worlds"],
	["\t\tUILinksInitializer.Load();", "menu links"],
	["\t\tChromaPainter.CollectBoundKeys();", "key lighting"],
	["\t\tClientInitialize();", "client set-up"],
	["\t\taudioSystem = SoundEngine.Initialize();", "audio engine"],
	["\t\tAssetSourceController = new AssetSourceController(Assets, (IEnumerable<IContentSource>)(object)new IContentSource[1] { (IContentSource)new XnaContentSource(base.Content.RootDirectory) });", "content file list"],
	["\t\tVanillaContentValidator.Instance = new VanillaContentValidator(\"Terraria.IO.Data.ResourcePacksDefaultInfo.tsv\");", "content checks"],
	["\t\t_assetRepository.SetSources((IEnumerable<IContentSource>)list, (AssetRequestMode)1);", "content sources", "Terraria/Terraria/GameContent/AssetSourceController.cs"],
	["\t\tLanguageManager.Instance.UseSources(list2);", "language", "Terraria/Terraria/GameContent/AssetSourceController.cs"],
	["\t\tMain.audioSystem.UseSources(list2);", "music sources", "Terraria/Terraria/GameContent/AssetSourceController.cs"],
	["\t\tSoundEngine.Reload();", "sound instances", "Terraria/Terraria/GameContent/AssetSourceController.cs"],
	["\t\tAssetSourceController.UseResourcePacks(AssetInitializer.CreateResourcePackList(base.Services));", "resource packs"],
	["\t\tLoadContent_Shaders();", "shaders"],
	["\t\tAssetInitializer.LoadSplashAssets();", "splash pictures"],
	["\t\tChromaInitializer.Load();", "key lighting effects"],
	["\t\tbase.Initialize();", "content set-up"],
	["\t\tQuickLoad.Load();", "quick load"],
	["\t\t_musicLoaded = true;", "music"],
	["\t\tAssetInitializer.Load(asyncLoad: true);", "asset requests"],
	["\t\t\t\tsplashTimer.Stop();", "splash done: menus ready"],
];

export const RULES = [
	// Platform: ReLogic picks its SDL (Linux) services; Terraria takes its FNA paths.
	["ReLogic/ReLogic/OS/Platform.cs", "using ReLogic.OS.Windows;", "using ReLogic.OS.Linux;"],
	["ReLogic/ReLogic/OS/Platform.cs", "new WindowsPlatform()", "new LinuxPlatform()"],
	["Terraria/Terraria/Program.cs", "public static bool IsXna = true;", "public static bool IsXna = false;"],
	["Terraria/Terraria/Program.cs", "public static bool IsFna = false;", "public static bool IsFna = true;"],

	// Steam / WeGame: never loaded; the browser build always runs with SocialMode.None.
	["Terraria/Terraria/Social/SocialAPI.cs", "using Terraria.Social.Steam;\r\n", ""],
	["Terraria/Terraria/Social/SocialAPI.cs", "using Terraria.Social.WeGame;\r\n", ""],
	["Terraria/Terraria/Social/SocialAPI.cs", "public static Terraria.Social.Steam.DLCSocialModule DLCs;",
		"public static Terraria.Social.Base.DLCSocialModule DLCs;"],
	["Terraria/Terraria/Social/SocialAPI.cs", /mode = SocialMode\.Steam;/g, "mode = SocialMode.None;"],
	["Terraria/Terraria/Social/SocialAPI.cs", ...methodBody("private static void LoadSteam()", NO_STEAM)],
	["Terraria/Terraria/Social/SocialAPI.cs", ...methodBody("private static void LoadWeGame()", NO_STEAM)],
	["Terraria/Terraria/GameContent/UI/Chat/GlyphTagHandler.cs", "using Steamworks;\r\n", ""],
	["Terraria/Terraria/GameContent/UI/Chat/GlyphTagHandler.cs", /SteamInput\.RunFrame\(true\);[\s\S]*?return result;/g, "return 0;"],
	["Terraria/Terraria/MessageBuffer.cs", "using Terraria.Social.Steam;\r\n", ""],
	["Terraria/Terraria/MessageBuffer.cs",
		"NetServerSocialModule netServerSocialModule = SocialAPI.Network as NetServerSocialModule;",
		"Terraria.Social.Base.NetSocialModule netServerSocialModule = null;"],
	["Terraria/Terraria/MessageBuffer.cs",
		"netServerSocialModule != null && netServerSocialModule.ShouldBlockAsNotFriends(remoteAddress)",
		"netServerSocialModule != null"],

	// RGB keyboard/mouse lighting (Razer, Corsair, Logitech, SteelSeries) needs native
	// Windows drivers: no vendor device groups in the browser. In-game lighting is untouched.
	["Terraria/Terraria/Initializers/ChromaInitializer.cs", "using ReLogic.Peripherals.RGB.SteelSeries;\r\n", ""],
	["Terraria/Terraria/Initializers/ChromaInitializer.cs", "using SteelSeries.GameSense;\r\n", ""],
	["Terraria/Terraria/Initializers/ChromaInitializer.cs", "using SteelSeries.GameSense.DeviceZone;\r\n", ""],
	["Terraria/Terraria/Initializers/ChromaInitializer.cs",
		/\t\t_engine\.AddDeviceGroup\("(Razer|Corsair|Logitech|SteelSeries)".*?;\r\n/g, ""],
	["Terraria/Terraria/Initializers/ChromaInitializer.cs",
		/_engine\.EnableDeviceGroup\("(Razer|Corsair|Logitech|SteelSeries)"\);/g, ";"],
	["Terraria/Terraria/Initializers/ChromaInitializer.cs", "\t\tLoadSpecialRulesFor_GameSense();\r\n", ""],
	["Terraria/Terraria/Initializers/ChromaInitializer.cs", new RemoveMethod("private static void LoadSpecialRulesFor_GameSense()"), null],
	["Terraria/Terraria/Initializers/ChromaInitializer.cs", new RemoveMethod("private static void LoadSpecialRulesFor_GameSense_Keyboard("), null],
	["Terraria/Terraria/Initializers/ChromaInitializer.cs", new RemoveMethod("private static void AddGameplayEvents(List<Bind_Event>"), null],
	["Terraria/Terraria/Initializers/ChromaInitializer.cs", new RemoveMethod("private static void LoadSpecialRulesFor_SecondaryDevice(List<Bind_Event>"), null],
	["Terraria/Terraria/Social/SocialAPI.cs", "(Platform.IsWindows || Environment.Is64BitOperatingSystem)",
		"(ReLogic.OS.Platform.IsWindows || Environment.Is64BitOperatingSystem)"],

	// .fx shader sources are a developer path (needs the XNA content pipeline); the
	// game itself loads its compiled .xnb effects, which still work.
	["Terraria/Terraria/Initializers/AssetInitializer.cs",
		/\t\tval\.RegisterReader\(\(IAssetReader\)\(object\)new FxReader\(.*?\);\r\n/g, ""],

	// Error dialogs go to the console (the page shows it) instead of a Windows dialog.
	["Terraria/Terraria/Utilities/MessageBox.cs", "using System.Windows.Forms;\r\n", ""],
	["Terraria/Terraria/Utilities/MessageBox.cs",
		/return \(DialogResult\)System\.Windows\.Forms\.MessageBox\.Show\(.*?\);/g,
		'System.Console.Error.WriteLine(title + ": " + message);\r\n\t\treturn buttons == MessageBoxButtons.OK ? DialogResult.OK : DialogResult.No;'],

	// The browser drives frames itself (requestAnimationFrame -> Game.RunOneFrame), so
	// startup hands the Main instance to the web host instead of entering Game.Run().
	["Terraria/Terraria/Program.cs", "\tpublic static string SavePath;",
		"\tpublic static string SavePath;\r\n\r\n\tpublic static Action<Main> WebRunner;"],
	// Host & Play's server frame runs this same game as the dedicated server.
	["Terraria/Terraria/Program.cs", "\t\tusing Main main = new Main();",
		"\t\tif (Terraria.Web.WebHooks.DedicatedServer)\r\n\t\t{\r\n\t\t\tMain.dedServ = true;\r\n\t\t}\r\n\t\tMain main = new Main();"],
	["Terraria/Terraria/Program.cs", "\t\t\tmain.Run();",
		"\t\t\tif (WebRunner != null)\r\n\t\t\t{\r\n\t\t\t\tWebRunner(main);\r\n\t\t\t\treturn;\r\n\t\t\t}\r\n\t\t\tmain.Run();"],

	// Multiplayer: sockets come from a factory the web host replaces (browsers have no TCP).
	["Terraria/Terraria/Netplay.cs", "TcpListener = new TcpSocket();", "TcpListener = Terraria.Web.WebHooks.NewSocket();"],
	["Terraria/Terraria/Netplay.cs", "Connection.Socket = new TcpSocket();", "Connection.Socket = Terraria.Web.WebHooks.NewSocket();"],
	["Terraria/Terraria/RemoteServer.cs", "public ISocket Socket = new TcpSocket();", "public ISocket Socket = Terraria.Web.WebHooks.NewSocket();"],

	// Host & Play starts the web host's local server instead of TerrariaServer.exe.
	// Browser .NET can't even create a Process object, so the game never makes one
	// there: the arguments go straight to the host, and the menu's cancel button and
	// "server failed" check ask the host instead of the process.
	["Terraria/Terraria/Main.cs",
		/\t\ttServer = new Process\(\);\r\n([\s\S]*?)(\t\tNetplay\.SetRemoteIP\("127\.0\.0\.1"\);)/,
		(_, rest, after) => "\t\tif (Terraria.Web.WebHooks.LocalServer != null)\r\n\t\t{\r\n"
			+ "\t\t\tTerraria.Web.WebHooks.LocalServer.Start(text);\r\n\t\t}\r\n\t\telse\r\n\t\t{\r\n"
			+ ("\t\ttServer = new Process();\r\n" + rest).replace(/^(?=.)/gm, "\t") + "\t\t}\r\n" + after],
	["Terraria/Terraria/Main.cs",
		"\t\t\t\tif (tServer != null)\r\n\t\t\t\t{\r\n\t\t\t\t\ttry\r\n\t\t\t\t\t{\r\n\t\t\t\t\t\ttServer.Kill();\r\n",
		"\t\t\t\tif (tServer != null || Terraria.Web.WebHooks.LocalServer != null)\r\n\t\t\t\t{\r\n\t\t\t\t\ttry\r\n\t\t\t\t\t{\r\n"
		+ "\t\t\t\t\t\tif (Terraria.Web.WebHooks.LocalServer != null) Terraria.Web.WebHooks.LocalServer.Stop(); else tServer.Kill();\r\n"],
	["Terraria/Terraria/Main.cs", "Netplay.IsHostAndPlay && tServer != null && tServer.HasExited",
		"Netplay.IsHostAndPlay && (Terraria.Web.WebHooks.LocalServer != null ? Terraria.Web.WebHooks.LocalServer.HasExited : tServer != null && tServer.HasExited)"],

	// "Join via IP" accepts world codes (and localhost) through the web host; DNS
	// doesn't exist in the browser.
	["Terraria/Terraria/Netplay.cs",
		"\t\t\tif (IPAddress.TryParse(remoteAddress, out var address))\r\n\t\t\t{\r\n\t\t\t\tServerIP = address;\r\n"
		+ "\t\t\t\tServerIPText = address.ToString();\r\n\t\t\t\treturn true;",
		"\t\t\tif (Terraria.Web.WebHooks.TryResolveHost(remoteAddress) is IPAddress webAddress)\r\n\t\t\t{\r\n"
		+ "\t\t\t\tServerIP = webAddress;\r\n\t\t\t\tServerIPText = remoteAddress.Trim();\r\n\t\t\t\treturn true;\r\n\t\t\t}\r\n"
		+ "\t\t\tif (IPAddress.TryParse(remoteAddress, out var address))\r\n\t\t\t{\r\n\t\t\t\tServerIP = address;\r\n"
		+ "\t\t\t\tServerIPText = address.ToString();\r\n\t\t\t\treturn true;"],
	["Terraria/Terraria/Netplay.cs",
		"\t\t\tif (IPAddress.TryParse(remoteAddress, out var address))\r\n\t\t\t{\r\n\t\t\t\tServerIP = address;\r\n"
		+ "\t\t\t\tServerIPText = address.ToString();\r\n\t\t\t\tsuccessCallBack();",
		"\t\t\tif (Terraria.Web.WebHooks.TryResolveHost(remoteAddress) is IPAddress webAddress)\r\n\t\t\t{\r\n"
		+ "\t\t\t\tServerIP = webAddress;\r\n\t\t\t\tServerIPText = remoteAddress.Trim();\r\n\t\t\t\tsuccessCallBack();\r\n"
		+ "\t\t\t\treturn;\r\n\t\t\t}\r\n"
		+ "\t\t\tif (IPAddress.TryParse(remoteAddress, out var address))\r\n\t\t\t{\r\n\t\t\t\tServerIP = address;\r\n"
		+ "\t\t\t\tServerIPText = address.ToString();\r\n\t\t\t\tsuccessCallBack();"],

	// Dedicated server: no console window to title, and no console to read commands from.
	["Terraria/Terraria/Main.cs", /\bConsole\.Title = /g, "Terraria.Web.WebHooks.ConsoleTitle = "],
	["Terraria/Terraria/Main.cs", "\t\tif (!autoShutdown)\r\n\t\t{\r\n\t\t\tstartDedInput();",
		"\t\tif (!autoShutdown && Terraria.Web.WebHooks.ServerConsoleInput)\r\n\t\t{\r\n\t\t\tstartDedInput();"],

	// Windows-only CPU diagnostics: its static fields ask for the current process, which
	// browsers don't have. Everything else in the class is already gated on Windows.
	["Terraria/Terraria/Testing/WindowsPerformanceDiagnostics.cs",
		"ProcessName = Process.GetCurrentProcess().ProcessName;",
		'ProcessName = Platform.IsWindows ? Process.GetCurrentProcess().ProcessName : "";'],
	["Terraria/Terraria/Testing/WindowsPerformanceDiagnostics.cs",
		"PID = Process.GetCurrentProcess().Id;",
		"PID = Platform.IsWindows ? Process.GetCurrentProcess().Id : 0;"],

	// Startup progress lines (the page shows them while loading).
	...BOOT_LINES.map(([stmt, indent, label]) =>
		["Terraria/Terraria/Program.cs", stmt, stmt + `\r\n${indent}System.Console.WriteLine("[boot] ${label}");`]),

	// The game's own start-up (its first frame, then the splash screen), timed step by
	// step in the console, so a slow device's log says where the time went.
	...BOOT_STEPS.map(([stmt, label, file = MAIN]) =>
		[file, stmt, `${stmt}\r\n${stmt.match(/^\t*/)[0]}Terraria.Web.WebHooks.BootStep("${label}");`]),

	// Say why a language file failed instead of hiding it.
	["Terraria/Terraria/Localization/LanguageManager.cs",
		/catch \(Exception\)(\r\n\t+\{\r\n\t+if \(Debugger\.IsAttached\)\r\n\t+\{\r\n\t+Debugger\.Break\(\);\r\n\t+\}\r\n\t+)Console\.WriteLine\("Failed to load language file: " \+ text\);/g,
		(_, middle) => `catch (Exception langError)${middle}Console.WriteLine("Failed to load language file: " + text + "\\n" + langError);`],

	// The PC copy is built for XNA, so its FNA text input is an empty shell: typed
	// characters never reach the game. Hook it to FNA's TextInputEXT like the Linux build.
	["ReLogic/ReLogic/Localization/IME/FnaIme.cs", "\tprivate bool _disposedValue;\r\n",
		"\tprivate bool _disposedValue;\r\n\r\n\tpublic FnaIme()\r\n\t{\r\n"
		+ "\t\tMicrosoft.Xna.Framework.Input.TextInputEXT.TextInput += OnCharCallback;\r\n\t}\r\n"],
	["ReLogic/ReLogic/Localization/IME/FnaIme.cs",
		...methodBody("protected override void OnEnable()", "Microsoft.Xna.Framework.Input.TextInputEXT.StartTextInput();")],
	["ReLogic/ReLogic/Localization/IME/FnaIme.cs",
		...methodBody("protected override void OnDisable()", "Microsoft.Xna.Framework.Input.TextInputEXT.StopTextInput();")],
	["ReLogic/ReLogic/Localization/IME/FnaIme.cs", "\t\t\t_disposedValue = true;",
		"\t\t\tMicrosoft.Xna.Framework.Input.TextInputEXT.TextInput -= OnCharCallback;\r\n\t\t\t_disposedValue = true;"],

	// The Windows build's Linux clipboard throws on paste. Keep an in-game clipboard
	// instead; the page fills Text from the browser's paste event.
	["ReLogic/ReLogic/OS/Linux/Clipboard.cs", "internal class Clipboard : ReLogic.OS.Base.Clipboard\r\n{\r\n",
		'internal class Clipboard : ReLogic.OS.Base.Clipboard\r\n{\r\n\tpublic static string Text = "";\r\n\r\n'],
	["ReLogic/ReLogic/OS/Linux/Clipboard.cs", ...methodBody("protected override string GetClipboard()", 'return Text ?? "";')],
	["ReLogic/ReLogic/OS/Linux/Clipboard.cs", ...methodBody("protected override void SetClipboard(string text)", 'Text = text ?? "";')],

	// The Windows build's SDL window service throws for these; answer from FNA instead.
	["ReLogic/ReLogic/OS/Base/SDLWindowService.cs",
		...methodBody("public bool IsSizeable(GameWindow window)", "return window.AllowUserResizing;")],
	["ReLogic/ReLogic/OS/Base/SDLWindowService.cs",
		...methodBody("public Rectangle GetBounds(GameWindow window)", "return window.ClientBounds;")],

	// "Open folder" buttons would start a process; browsers have no file manager.
	["Terraria/Terraria/Utils.cs", ...methodBody("public static void OpenFolder(string folderPath)",
		'System.Console.WriteLine("Folders can\'t be opened in the browser: " + folderPath);')],

	// Browser .NET has no AES; player and achievement files use a managed copy that
	// reads and writes the same bytes.
	...["Terraria/Terraria/Player.cs", "Terraria/Terraria/Achievements/AchievementManager.cs"].map((file) =>
		[file, /\bRijndaelManaged\b/g, "Terraria.Web.ManagedRijndael"]),

	// FastParallel's caller spun in an empty loop until the workers were done. In the
	// browser, threads stop for garbage collection only at safe points, and that loop
	// (compiled ahead of time) has none: a collection meanwhile waited for it forever
	// and the runtime aborted (it happened at the end of world generation). Spinning
	// also takes a whole core from the workers on two-core devices. Block instead.
	["ReLogic/ReLogic/Threading/FastParallel.cs",
		"\t\twhile (countdownEvent.CurrentCount != 0)\r\n\t\t{\r\n\t\t}\r\n",
		"\t\tcountdownEvent.Wait();\r\n"],

	// Loading speed. The game's files are in the browser's private file system (OPFS),
	// where every read is a round trip to another thread and then to the browser
	// (about half a millisecond on a fast PC, far more on a Chromebook). Content
	// readers read through a 4 KB buffer: the 863 sound files (177 MB) took 45,700
	// reads, 13 s on a fast PC, all before the first picture. Read each file whole,
	// in one go, and hand the reader a copy in memory.
	["ReLogic/ReLogic/Content/Sources/XnaContentSource.cs",
		"\t\ttry\r\n\t\t{\r\n\t\t\treturn TitleContainer.OpenStream(name);\r\n\t\t}",
		"\t\ttry\r\n\t\t{\r\n\t\t\tif (OperatingSystem.IsBrowser())\r\n\t\t\t{\r\n\t\t\t\treturn ReadWhole(TitleContainer.OpenStream(name));\r\n\t\t\t}\r\n"
		+ "\t\t\treturn TitleContainer.OpenStream(name);\r\n\t\t}"],
	["ReLogic/ReLogic/Content/Sources/XnaContentSource.cs", "\tpublic static string GetTitleLocationPath()\r\n",
		"\tprivate static Stream ReadWhole(Stream file)\r\n\t{\r\n\t\tusing (file)\r\n\t\t{\r\n"
		+ "\t\t\tbyte[] bytes = new byte[file.Length];\r\n\t\t\tint read = 0;\r\n"
		+ "\t\t\twhile (read < bytes.Length)\r\n\t\t\t{\r\n\t\t\t\tint n = file.Read(bytes, read, bytes.Length - read);\r\n"
		+ "\t\t\t\tif (n <= 0)\r\n\t\t\t\t{\r\n\t\t\t\t\tbreak;\r\n\t\t\t\t}\r\n\t\t\t\tread += n;\r\n\t\t\t}\r\n"
		+ "\t\t\treturn new MemoryStream(bytes, 0, read, writable: false, publiclyVisible: true);\r\n\t\t}\r\n\t}\r\n\r\n"
		+ "\tpublic static string GetTitleLocationPath()\r\n"],
	// Listing Content (16,000 files) with Directory.GetFiles took 13 s on a fast PC, all
	// before the first picture. The host lists it its own way (TerrariaWeb).
	["ReLogic/ReLogic/Content/Sources/XnaContentSource.cs", "\tpublic XnaContentSource(string rootDirectory)\r\n",
		"\t// Set by the browser host: the files under a folder whose names end in a suffix,\r\n"
		+ "\t// as Directory.GetFiles(folder, \"*\" + suffix, SearchOption.AllDirectories) gives them.\r\n"
		+ "\tpublic static Func<string, string, string[]> FileLister;\r\n\r\n"
		+ "\tpublic XnaContentSource(string rootDirectory)\r\n"],
	["ReLogic/ReLogic/Content/Sources/XnaContentSource.cs",
		"\t\tstring[] files = Directory.GetFiles(_rootDirectory, \"*.xnb\", SearchOption.AllDirectories);\r\n",
		"\t\tstring[] files = ((FileLister != null) ? FileLister(_rootDirectory, \".xnb\") : Directory.GetFiles(_rootDirectory, \"*.xnb\", SearchOption.AllDirectories));\r\n"],
	// Setting the content sources waits for every queued load (all the sounds, at
	// start-up) by spinning on the game thread. That spin holds a whole core, which
	// on a two-core device is one the loader thread needs. Sleep between checks.
	// The [boot] line says how long that wait took, and where the loader's time went.
	["ReLogic/ReLogic/Content/AssetRepository.cs",
		"\t\t\twhile (_asyncLoader.Remaining > 0)\r\n\t\t\t{\r\n\t\t\t\t_asyncLoader.TransferCompleted();\r\n\t\t\t}\r\n",
		"\t\t\tint waitingFor = _asyncLoader.Remaining;\r\n\t\t\tlong waitStart = System.Diagnostics.Stopwatch.GetTimestamp();\r\n"
		+ "\t\t\twhile (_asyncLoader.Remaining > 0)\r\n\t\t\t{\r\n\t\t\t\t_asyncLoader.TransferCompleted();\r\n"
		+ "\t\t\t\tif (OperatingSystem.IsBrowser() && _asyncLoader.Remaining > 0)\r\n\t\t\t\t{\r\n\t\t\t\t\tSystem.Threading.Thread.Sleep(1);\r\n\t\t\t\t}\r\n\t\t\t}\r\n"
		+ "\t\t\tif (OperatingSystem.IsBrowser() && waitingFor > 0)\r\n\t\t\t{\r\n"
		+ "\t\t\t\tdouble toMs = 1000.0 / System.Diagnostics.Stopwatch.Frequency;\r\n"
		+ "\t\t\t\tConsole.WriteLine(\"[boot] waited \" + (int)((System.Diagnostics.Stopwatch.GetTimestamp() - waitStart) * toMs) + \" ms for \" + waitingFor + \" queued loads (loader so far: \" + AsyncAssetLoader.FullLoads + \" files, \" + (int)(AsyncAssetLoader.FullLoadOpenTicks * toMs) + \" ms opening, \" + (int)(AsyncAssetLoader.FullLoadReadTicks * toMs) + \" ms reading)\");\r\n"
		+ "\t\t\t}\r\n"],
	["ReLogic/ReLogic/Content/AsyncAssetLoader.cs",
		"\t\t\tif (_readers.CanReadExtension(extension))\r\n\t\t\t{\r\n\t\t\t\tresultAsset = _readers.Read<T>(source.OpenStream(assetName), extension);\r\n\t\t\t}",
		"\t\t\tif (_readers.CanReadExtension(extension))\r\n\t\t\t{\r\n"
		+ "\t\t\t\tlong opening = System.Diagnostics.Stopwatch.GetTimestamp();\r\n\t\t\t\tStream stream = source.OpenStream(assetName);\r\n"
		+ "\t\t\t\tlong reading = System.Diagnostics.Stopwatch.GetTimestamp();\r\n\t\t\t\tresultAsset = _readers.Read<T>(stream, extension);\r\n"
		+ "\t\t\t\tFullLoadOpenTicks += reading - opening;\r\n\t\t\t\tFullLoadReadTicks += System.Diagnostics.Stopwatch.GetTimestamp() - reading;\r\n\t\t\t\tFullLoads++;\r\n\t\t\t}"],
	["ReLogic/ReLogic/Content/AsyncAssetLoader.cs", "\tprivate bool _isDisposed;\r\n",
		"\tprivate bool _isDisposed;\r\n\r\n\tpublic static long FullLoadOpenTicks;\r\n\r\n\tpublic static long FullLoadReadTicks;\r\n\r\n\tpublic static int FullLoads;\r\n"],

	// Frame pacing. With Frame Skip "Subtle" (the default) or "Off", the game turns
	// FNA's fixed timestep off and paces itself: EndDraw spins until 1/60 s has
	// passed, and forces a full garbage collection when a frame ends early (a hint
	// that .NET usually ignores, but this runtime always does). In the browser the
	// spin burns the time the page needs and the collections cost frames, and
	// without the spin a 144 Hz screen would run the game 2.4 times too fast. So the
	// browser always takes fixed 1/60 s steps (FNA's browser Tick in
	// patches/FNA-web.patch), catching up after a slow frame, and never spins or
	// forces collections.
	["Terraria/Terraria/Main.cs",
		"\t\t\tif (FrameSkipMode == FrameSkipMode.Off || FrameSkipMode == FrameSkipMode.Subtle)\r\n\t\t\t{\r\n\t\t\t\tbase.IsFixedTimeStep = ThrottleWhenInactive && !base.IsActive;\r\n",
		"\t\t\tif (OperatingSystem.IsBrowser())\r\n\t\t\t{\r\n\t\t\t\tbase.IsFixedTimeStep = true;\r\n\t\t\t\tgraphics.SynchronizeWithVerticalRetrace = true;\r\n\t\t\t}\r\n" +
		"\t\t\telse if (FrameSkipMode == FrameSkipMode.Off || FrameSkipMode == FrameSkipMode.Subtle)\r\n\t\t\t{\r\n\t\t\t\tbase.IsFixedTimeStep = ThrottleWhenInactive && !base.IsActive;\r\n"],
	["Terraria/Terraria/Main.cs",
		"\t\tif (Program.IsMono)\r\n\t\t{\r\n\t\t\tflag = true;\r\n\t\t}\r\n\t\tif (FrameSkipMode == FrameSkipMode.Subtle && improvedSubtleFrameSkip)\r\n",
		"\t\tif (Program.IsMono || OperatingSystem.IsBrowser())\r\n\t\t{\r\n\t\t\tflag = true;\r\n\t\t}\r\n\t\tif (FrameSkipMode == FrameSkipMode.Subtle && improvedSubtleFrameSkip && !OperatingSystem.IsBrowser())\r\n"],

	// The dedicated server (Host & Play) busy-waits in three places: while a world
	// loads, between its 60 Hz ticks (Sleep(0) is a spin here), and in its network
	// loop (which only sleeps every tenth pass). Each holds a whole core, and on a
	// two-core device the player's own game shares those cores; a loop that never
	// blocks can also stall garbage collections (see FastParallel above). Sleep
	// instead: ticks keep their average rate (the loop carries overshoot over).
	["Terraria/Terraria/Main.cs",
		/(\t+)while \(!(task2?)\.IsCompleted\)\r\n\1\{\r\n/g,
		"$1while (!$2.IsCompleted)\r\n$1{\r\n$1\tThread.Sleep(10);\r\n"],
	["Terraria/Terraria/Main.cs",
		"\t\t\tThread.Sleep(0);\r\n\t\t}\r\n\t\tif (Netplay.SaveOnServerExit)",
		"\t\t\tThread.Sleep(1);\r\n\t\t}\r\n\t\tif (Netplay.SaveOnServerExit)"],
	["Terraria/Terraria/Netplay.cs",
		"\t\t\tThread.Sleep((num == 0) ? 1 : 0);\r\n",
		"\t\t\tThread.Sleep(1);\r\n"],

	// The server announces itself to the local network over UDP for the PC's LAN
	// list. Browsers have no UDP (the thread would crash the server), and world codes
	// do this job, so it never starts; StopBroadCasting then has nothing to abort.
	["Terraria/Terraria/Netplay.cs",
		"\tpublic static void StartBroadCasting()\r\n\t{\r\n",
		"\tpublic static void StartBroadCasting()\r\n\t{\r\n\t\tif (OperatingSystem.IsBrowser())\r\n\t\t{\r\n\t\t\treturn;\r\n\t\t}\r\n"],

	// The title screen waits for a pass that asks the JIT to compile every method
	// of the game ahead of time. This build is already compiled (AOT), so in the
	// browser that pass only walks reflection data on a busy core; skip it. The
	// static data setup after it still runs, so nothing is set up later mid-game.
	["Terraria/Terraria/Program.cs",
		"\t\tThingsToLoad = assembly.GetTypes().Length;\r\n\t\tForceJITOnAssembly(assembly);\r\n",
		"\t\tThingsToLoad = assembly.GetTypes().Length;\r\n\t\tif (OperatingSystem.IsBrowser())\r\n\t\t{\r\n\t\t\tThingsLoaded = ThingsToLoad;\r\n\t\t}\r\n\t\telse\r\n\t\t{\r\n\t\t\tForceJITOnAssembly(assembly);\r\n\t\t}\r\n"],
	["Terraria/Terraria/Program.cs",
		"\t\tForceLoadAssembly(Assembly.GetExecutingAssembly(), initializeStaticMembers: true);\r\n\t\tLoadedEverything = true;\r\n",
		"\t\tlong loadStarted = System.Diagnostics.Stopwatch.GetTimestamp();\r\n\t\tForceLoadAssembly(Assembly.GetExecutingAssembly(), initializeStaticMembers: true);\r\n"
		+ "\t\tSystem.Console.WriteLine(\"[boot] static data ready in \" + System.Diagnostics.Stopwatch.GetElapsedTime(loadStarted).TotalMilliseconds.ToString(\"0\") + \" ms\");\r\n\t\tLoadedEverything = true;\r\n"],

	// ILSpy merged two out-arguments into one 'out var'; pass the same local twice, as the IL does.
	["Terraria/Terraria/GameContent/Drawing/TileDrawing.cs",
		"_windGrid.GetWindTime(i, j, 8, out var windTimeLeft, out var directionX, out directionX);",
		"int directionX;\r\n\t\t\t\t\t_windGrid.GetWindTime(i, j, 8, out var windTimeLeft, out directionX, out directionX);"],
];

export function apply(root) {
	let edits = 0;
	for (const [file, from, to] of RULES) {
		const p = path.join(root, file);
		const src = fs.readFileSync(p, "utf8").replace(/^﻿/, "");
		let out;
		let n;
		if (from instanceof RemoveMethod) {
			[out, n] = from.apply(src);
		} else if (from instanceof RegExp) {
			n = 0;
			out = src.replace(from, (...args) => {
				n++;
				if (typeof to === "function") return to(...args);
				const groups = args.slice(1, -2);
				return to.replace(/\$(\d)/g, (_, k) => groups[Number(k) - 1] ?? "");
			});
		} else {
			const parts = src.split(from);
			n = parts.length - 1;
			out = parts.join(to);
		}
		if (n === 0) {
			const what = from instanceof RegExp ? from.source : from instanceof RemoveMethod ? from.decl : from;
			throw new Error(`webpatch: no match in ${file}: ${JSON.stringify(what.slice(0, 70))}`);
		}
		fs.writeFileSync(p, out, "utf8");
		edits += n;
	}
	return { edits, rules: RULES.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const { edits, rules } = apply(process.argv[2]);
	console.log(`webpatch: ${edits} edits from ${rules} rules`);
}
