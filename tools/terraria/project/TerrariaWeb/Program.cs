using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.JavaScript;
using System.Threading.Tasks;
using Microsoft.Xna.Framework;

[assembly: System.Runtime.Versioning.SupportedOSPlatform("browser")]

// Browser entry point. The page calls PreInit once, Init once, then MainLoop from
// requestAnimationFrame. These run on .NET's "deputy" worker thread, which also
// owns the game canvas (handed to it as an OffscreenCanvas).
public static partial class Program
{
	// The browser's private file system (OPFS) is mounted here. The page unpacks the
	// game's Content folder into it, and saves live in it so they survive reloads.
	const string Storage = "/libsdl";

	static Terraria.Main game;
	static bool started;
	static FieldInfo runApplication;

	static void Main() => Console.WriteLine("TerrariaWeb: runtime ready");

	[DllImport("Emscripten")]
	static extern int mount_opfs();

	[JSExport]
	internal static Task PreInit()
	{
		return Task.Run(() =>
		{
			int ret = mount_opfs();
			if (ret != 0)
				throw new IOException($"Could not open this browser's game storage (OPFS mount returned {ret}).");
			Environment.SetEnvironmentVariable("FNA_PLATFORM_BACKEND", "SDL3");
		});
	}

	// The page may only make async calls into C# when threads are on; the work itself
	// runs synchronously on the deputy thread, which owns the canvas.
	[JSExport]
	internal static Task Init()
	{
		StartGame();
		return Task.CompletedTask;
	}

	static void StartGame()
	{
		string saves = Prepare();
		Terraria.Web.WebHooks.LocalServer = new NetBridge.LocalServer();

		Terraria.Program.WebRunner = main => game = main;
		Terraria.Program.LaunchGame(new[] { "-savedirectory", saves });
		if (game == null)
			throw new InvalidOperationException("Terraria did not start; the console has the error.");
		runApplication = typeof(Game).GetField("RunApplication", BindingFlags.Instance | BindingFlags.NonPublic);
	}

	// Content link, network and save folder, for the game and the server alike.
	// Saves go in the folder the page names (TERRARIA_SAVES: one per launcher
	// account), else /libsdl/saves.
	static string Prepare()
	{
		if (!Directory.Exists(Storage + "/Content"))
			throw new DirectoryNotFoundException("The game files are not installed in this browser yet.");
		// Terraria and FNA look for ./Content next to the game.
		Environment.CurrentDirectory = "/";
		if (!Directory.Exists("/Content"))
			Directory.CreateSymbolicLink("/Content", Storage + "/Content");
		string saves = Environment.GetEnvironmentVariable("TERRARIA_SAVES");
		if (string.IsNullOrEmpty(saves) || !saves.StartsWith(Storage + "/") || saves.Contains("..") || saves.Contains('"'))
			saves = Storage + "/saves";
		Directory.CreateDirectory(saves);
		UseBrowserNetwork();
		ReLogic.Content.Sources.XnaContentSource.FileLister = ListFiles;
		return saves;
	}

	[DllImport("Emscripten")]
	static extern IntPtr list_files([MarshalAs(UnmanagedType.LPUTF8Str)] string root, [MarshalAs(UnmanagedType.LPUTF8Str)] string suffix);

	[DllImport("Emscripten")]
	static extern void free_files(IntPtr files);

	// The game lists every file in Content (16,000) before its first picture.
	// Directory.GetFiles took 13 s for that here on a fast PC; list_files reads each
	// folder in a few large reads instead.
	static string[] ListFiles(string root, string suffix)
	{
		var watch = Stopwatch.StartNew();
		string[] files = ListFilesNative(root, suffix);
		// Test (dev page: ?env=TERRARIA_LIST_COMPARE=1): the time against Directory.GetFiles,
		// and whether both give the same list.
		if (Environment.GetEnvironmentVariable("TERRARIA_LIST_COMPARE") == "1")
		{
			double fast = watch.Elapsed.TotalMilliseconds;
			watch.Restart();
			string[] slow = Directory.GetFiles(root, "*" + suffix, SearchOption.AllDirectories);
			double dotnet = watch.Elapsed.TotalMilliseconds;
			watch.Restart();
			ListFilesNative(root, suffix);
			Console.WriteLine($"[boot] list_files: {files.Length} files in {fast:0} ms (again: {watch.Elapsed.TotalMilliseconds:0} ms); "
				+ $"Directory.GetFiles: {slow.Length} in {dotnet:0} ms; same list: {System.Linq.Enumerable.SequenceEqual(files, slow)}");
		}
		return files;
	}

	static string[] ListFilesNative(string root, string suffix)
	{
		IntPtr list = list_files(root, suffix);
		if (list == IntPtr.Zero)
		{
			Console.Error.WriteLine($"Could not list the files in {root} quickly; listing them the slow way.");
			return Directory.GetFiles(root, "*" + suffix, SearchOption.AllDirectories);
		}
		try
		{
			return Marshal.PtrToStringUTF8(list).Split('\n', StringSplitOptions.RemoveEmptyEntries);
		}
		finally
		{
			free_files(list);
		}
	}

	// Browsers have no TCP or DNS: every game socket is a BrowserSocket, and "Join via IP"
	// takes world codes.
	static void UseBrowserNetwork()
	{
		Terraria.Web.WebHooks.SocketFactory = () => new BrowserSocket();
		Terraria.Web.WebHooks.ResolveHost = NetBridge.Addresses.Resolve;
	}

	// The hidden server frame: the same game, started as a dedicated server (what
	// TerrariaServer.exe does) with the arguments Host & Play gave. Runs on its own
	// thread so this runtime stays free to pass packets.
	// Nothing here may touch Terraria.Main: its static setup reads the save folder,
	// which LaunchGame sets, and the runtime runs that setup as soon as a method
	// that mentions Main is entered.
	[JSExport]
	internal static Task StartServer(string arguments)
	{
		string saves = Prepare();
		Terraria.Web.WebHooks.DedicatedServer = true;
		// After the server loop ends, RunGame would start the windowed game.
		Terraria.Program.WebRunner = _ => { };
		string[] args = SplitArguments(arguments + " -savedirectory \"" + saves + "\"");
		var thread = new System.Threading.Thread(() =>
		{
			try
			{
				serverRunning = true;
				Terraria.Program.LaunchGame(args);
			}
			catch (Exception e)
			{
				Console.Error.WriteLine("The server stopped with an error:");
				Console.Error.WriteLine(e);
			}
			finally
			{
				NetBridge.ServerExited();
			}
		}) { Name = "Server", IsBackground = true };
		thread.Start();
		return Task.CompletedTask;
	}

	// Command-line splitting as Windows does it for the arguments Host & Play builds:
	// spaces separate, double quotes group, \" is a literal quote.
	static string[] SplitArguments(string line)
	{
		var args = new System.Collections.Generic.List<string>();
		var current = new System.Text.StringBuilder();
		bool quoted = false, any = false;
		for (int i = 0; i < line.Length; i++)
		{
			char c = line[i];
			if (c == '\\' && i + 1 < line.Length && line[i + 1] == '"')
			{
				current.Append('"');
				i++;
				any = true;
			}
			else if (c == '"')
			{
				quoted = !quoted;
				any = true;
			}
			else if (char.IsWhiteSpace(c) && !quoted)
			{
				if (any) args.Add(current.ToString());
				current.Clear();
				any = false;
			}
			else
			{
				current.Append(c);
				any = true;
			}
		}
		if (any) args.Add(current.ToString());
		return args.ToArray();
	}

	// What Game.Run() does before its loop: FNA's own loop can't run in a browser.
	static void Start()
	{
		const BindingFlags Private = BindingFlags.Instance | BindingFlags.NonPublic;
		Type type = typeof(Game);
		Console.WriteLine("[host] initialize");
		type.GetMethod("DoInitialize", Private).Invoke(game, null);
		type.GetField("hasInitialized", Private).SetValue(game, true);
		Console.WriteLine("[host] begin run");
		type.GetMethod("BeginRun", Private).Invoke(game, null);
		type.GetMethod("BeforeLoop", Private).Invoke(game, null);
		type.GetField("gameTimer", Private).SetValue(game, Stopwatch.StartNew());
		Console.WriteLine("[host] running");
	}

	// The launcher's Join button: a friend's world code, ready in the box that
	// Multiplayer → Join via IP shows.
	[JSExport]
	internal static Task SetJoinCode(string code)
	{
		Terraria.Main.getIP = code ?? "";
		return Task.CompletedTask;
	}

	// For tests and the page's diagnostics: where the game is, and frame times since
	// the last call (as JSON).
	[JSExport]
	internal static Task<string> DebugState()
	{
		// Main isn't safe to touch until the game or server has started (see StartServer).
		if (game == null && !serverRunning)
			return Task.FromResult("{\"started\":false}");
		return Task.FromResult(DescribeState());
	}

	static volatile bool serverRunning;

	[System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
	static string DescribeState()
	{
		var inv = System.Globalization.CultureInfo.InvariantCulture;
		string player = "null";
		try
		{
			var p = Terraria.Main.player[Terraria.Main.myPlayer];
			if (p != null)
				player = string.Format(inv, "{{\"name\":{0},\"x\":{1:0},\"y\":{2:0},\"life\":{3}}}", Quote(p.name), p.position.X / 16, p.position.Y / 16, p.statLife);
		}
		catch (Exception)
		{
		}
		string json = string.Format(inv,
			"{{\"menuMode\":{0},\"gameMenu\":{1},\"netMode\":{2},\"world\":{3},\"status\":{4},\"frames\":{5},\"avgMs\":{6:0.00},\"maxMs\":{7:0.00},\"fps\":{8},\"screen\":\"{9}x{10}\",\"player\":{11},\"gc\":[{12},{13},{14}],\"heapMB\":{15}}}",
			Terraria.Main.menuMode, Terraria.Main.gameMenu ? "true" : "false", Terraria.Main.netMode, Quote(Terraria.Main.worldName), Quote(Terraria.Main.statusText),
			frameCount, frameCount > 0 ? frameMsTotal / frameCount : 0, frameMsMax, Terraria.Main.frameRate, Terraria.Main.screenWidth, Terraria.Main.screenHeight, player,
			GC.CollectionCount(0), GC.CollectionCount(1), GC.CollectionCount(2), GC.GetTotalMemory(false) >> 20);
		frameMsTotal = frameMsMax = 0;
		frameCount = 0;
		return json;
	}

	// For tests: the game's own timings of each part of a frame (TimeLogger: median,
	// 90th percentile and worst of the last 300 frames, in ms), slowest first.
	[JSExport]
	internal static Task<string> TimeReport()
	{
		return Task.FromResult(game == null ? "[]" : DescribeTimes());
	}

	[System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
	static string DescribeTimes()
	{
		var inv = System.Globalization.CultureInfo.InvariantCulture;
		var entries = (System.Collections.IList)typeof(Terraria.TimeLogger).GetField("entries", BindingFlags.Static | BindingFlags.NonPublic).GetValue(null);
		double ms = 1000.0 / Stopwatch.Frequency;
		var rows = new System.Collections.Generic.List<(int Order, string Json)>();
		foreach (Terraria.TimeLogger.TimeLogData entry in entries)
		{
			var d = entry.data[0];
			if (d.HasData)
				rows.Add((d.p90, string.Format(inv, "{{\"name\":{0},\"median\":{1:0.000},\"p90\":{2:0.000},\"max\":{3:0.000}}}", Quote(entry.name), d.median * ms, d.p90 * ms, d.max * ms)));
		}
		rows.Sort((a, b) => b.Order.CompareTo(a.Order));
		return "[" + string.Join(",", rows.ConvertAll(r => r.Json)) + "]";
	}

	// The page's loading line during the splash screen: "loaded/total" game files, or
	// "" once the menus are ready.
	[JSExport]
	internal static Task<string> LoadState()
	{
		return Task.FromResult(game == null ? "0/0" : DescribeLoad());
	}

	[System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
	static string DescribeLoad()
	{
		var assets = Terraria.Main.Assets;
		if (!Terraria.Main.showSplash || assets == null)
			return "";
		return assets.LoadedAssets + "/" + assets.TotalAssets;
	}

	static string Quote(string s) => "\"" + (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", " ").Replace("\r", "") + "\"";

	// Test settings from the page (dev page: ?env=NAME=value&env=...).
	[JSExport]
	internal static Task SetEnvironment(string name, string value)
	{
		Environment.SetEnvironmentVariable(name, value);
		return Task.CompletedTask;
	}

	// Time spent in frames since the last DebugState (FNA no longer waits inside a
	// frame in the browser, so this is the game's own work).
	static readonly Stopwatch frameWatch = new Stopwatch();
	static double frameMsTotal, frameMsMax;
	static int frameCount;
	static bool firstFrameDone;

	// One frame. Returns 0 once the game has asked to exit, else 1, plus 2 while the
	// player is typing (chat, signs, names, search boxes, world codes): the page's
	// touchpad mode leaves R alone then. (Game files before build 5 returned true/false.)
	[JSExport]
	internal static Task<int> MainLoop()
	{
		try
		{
			if (!started)
			{
				started = true;
				Start();
			}
			frameWatch.Restart();
			game.RunOneFrame();
			double ms = frameWatch.Elapsed.TotalMilliseconds;
			if (!firstFrameDone)
			{
				firstFrameDone = true;
				Terraria.Web.WebHooks.BootStep("first frame");
			}
			frameMsTotal += ms;
			frameCount++;
			if (ms > frameMsMax)
				frameMsMax = ms;
		}
		catch (Exception e)
		{
			Console.Error.WriteLine("Terraria stopped with an error:");
			Console.Error.WriteLine(e);
			return Task.FromException<int>(e);
		}
		if (!(bool)runApplication.GetValue(game))
			return Task.FromResult(0);
		// (Text boxes set WritingText while they update or draw, after the input step
		// clears it, so at the end of a frame it says whether one was in use.)
		bool typing = Terraria.GameInput.PlayerInput.WritingText || Terraria.Main.drawingPlayerChat
			|| Terraria.Main.editSign || Terraria.Main.editChest;
		return Task.FromResult(typing ? 3 : 1);
	}
}
