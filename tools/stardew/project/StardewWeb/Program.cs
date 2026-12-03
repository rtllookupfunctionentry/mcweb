using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.JavaScript;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Xna.Framework;
using StardewValley;
using StardewValley.SDKs.Browser;

[assembly: System.Runtime.Versioning.SupportedOSPlatform("browser")]

// Browser entry point. The page calls PreInit once, Init once, then MainLoop from
// requestAnimationFrame. These run on .NET's "deputy" worker thread, which also
// owns the game canvas (handed to it as an OffscreenCanvas).
public static partial class StardewWeb
{
	// The browser's private file system (OPFS) is mounted at /libsdl; this game's part
	// of it is stardew/ (other games' pages use the same storage). The page unpacks the
	// game's Content folder there, and saves live there so they survive reloads.
	const string Storage = "/libsdl/stardew";

	static GameRunner game;
	static bool started;
	static FieldInfo runApplication;

	static void Main() => Console.WriteLine("StardewWeb: runtime ready");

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
		BootSteps.Step("starting");
		Prepare();
		BootSteps.Step("game folders");
		// What StardewValley.Program.Main does before gameRunner.Run().
		Thread.CurrentThread.CurrentCulture = CultureInfo.InvariantCulture;
		StardewValley.Program.GameTesterMode = true;
		AppDomain.CurrentDomain.UnhandledException += StardewValley.Program.handleException;
		game = new GameRunner();
		GameRunner.instance = game;
		runApplication = typeof(Game).GetField("RunApplication", BindingFlags.Instance | BindingFlags.NonPublic);
		Console.WriteLine("[host] saves in " + StardewValley.Program.GetSavesFolder());
		return Task.CompletedTask;
	}

	// The page's network router (play/net.js): co-op, invites and screenshots.
	[JSExport]
	internal static Task<string> NetWait() => StardewValley.SDKs.Browser.BrowserLink.Wait();

	[JSExport]
	internal static Task NetDeliver(byte[] batch)
	{
		StardewValley.SDKs.Browser.BrowserLink.Deliver(batch);
		return Task.CompletedTask;
	}

	// The Content link and the data folder. The game keeps saves and settings under
	// ApplicationData and screenshots and logs under LocalApplicationData, which .NET
	// takes from XDG_CONFIG_HOME and XDG_DATA_HOME: both the folder the page names
	// (STARDEW_DATA: one per launcher account), else /libsdl/stardew/data.
	static void Prepare()
	{
		if (!Directory.Exists(Storage + "/Content"))
			throw new DirectoryNotFoundException("The game files are not installed in this browser yet.");
		// The game and FNA look for ./Content next to the game.
		Environment.CurrentDirectory = "/";
		if (!Directory.Exists("/Content"))
			Directory.CreateSymbolicLink("/Content", Storage + "/Content");
		string data = Environment.GetEnvironmentVariable("STARDEW_DATA");
		if (string.IsNullOrEmpty(data) || !data.StartsWith(Storage + "/") || data.Contains(".."))
			data = Storage + "/data";
		Directory.CreateDirectory(data);
		Environment.SetEnvironmentVariable("XDG_CONFIG_HOME", data);
		Environment.SetEnvironmentVariable("XDG_DATA_HOME", data);
	}

	// What Game.Run() does before its loop: FNA's own loop can't run in a browser.
	static void Start()
	{
		const BindingFlags Private = BindingFlags.Instance | BindingFlags.NonPublic;
		Type type = typeof(Game);
		BootSteps.Step("first frame called");
		type.GetMethod("DoInitialize", Private).Invoke(game, null);
		type.GetField("hasInitialized", Private).SetValue(game, true);
		BootSteps.Step("Initialize and LoadContent");
		type.GetMethod("BeginRun", Private).Invoke(game, null);
		type.GetMethod("BeforeLoop", Private).Invoke(game, null);
		type.GetField("gameTimer", Private).SetValue(game, Stopwatch.StartNew());
		BootSteps.Step("BeginRun");
	}

	// For tests and the page's diagnostics: where the game is, and frame times since
	// the last call (as JSON).
	[JSExport]
	internal static Task<string> DebugState()
	{
		if (game == null || !started)
			return Task.FromResult("{\"started\":false}");
		var inv = CultureInfo.InvariantCulture;
		string location = "null";
		try
		{
			location = Quote(Game1.currentLocation?.NameOrUniqueName);
		}
		catch (Exception)
		{
		}
		string json = string.Format(inv,
			"{{\"started\":true,\"gameMode\":{0},\"location\":{1},\"saving\":{2},\"frames\":{3},\"avgMs\":{4:0.00},\"maxMs\":{5:0.00},\"screen\":\"{6}x{7}\",\"gc\":[{8},{9},{10}],\"heapMB\":{11},\"error\":{12}}}",
			Game1.gameMode, location, SaveGame.IsProcessing ? "true" : "false",
			frameCount, frameCount > 0 ? frameMsTotal / frameCount : 0, frameMsMax,
			Game1.graphics.PreferredBackBufferWidth, Game1.graphics.PreferredBackBufferHeight,
			GC.CollectionCount(0), GC.CollectionCount(1), GC.CollectionCount(2), GC.GetTotalMemory(false) >> 20,
			Quote(Game1.errorMessage));
		frameMsTotal = frameMsMax = 0;
		frameCount = 0;
		return Task.FromResult(json);
	}

	static string Quote(string s) => s == null ? "null" : "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", " ").Replace("\r", "") + "\"";

	// Test settings from the page (dev page: ?env=NAME=value&env=...).
	[JSExport]
	internal static Task SetEnvironment(string name, string value)
	{
		Environment.SetEnvironmentVariable(name, value);
		return Task.CompletedTask;
	}

	// Time spent in frames since the last DebugState.
	static readonly Stopwatch frameWatch = new Stopwatch();
	static double frameMsTotal, frameMsMax;
	static int frameCount, bootFrames;

	// One frame. Returns 0 once the game has asked to exit, else 1, plus 2 while the
	// player is typing in a text box (the page's touchpad mode leaves R alone then).
	// (Game files before build 4 returned true/false.)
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
			if (bootFrames < 2)
				BootSteps.Step(bootFrames++ == 0 ? "first frame" : "second frame");
			double ms = frameWatch.Elapsed.TotalMilliseconds;
			frameMsTotal += ms;
			frameCount++;
			if (ms > frameMsMax)
				frameMsMax = ms;
		}
		catch (Exception e)
		{
			Console.Error.WriteLine("Stardew Valley stopped with an error:");
			Console.Error.WriteLine(e);
			return Task.FromException<int>(e);
		}
		if (!(bool)runApplication.GetValue(game))
			return Task.FromResult(0);
		var typing = Game1.keyboardDispatcher?.Subscriber;
		return Task.FromResult(typing != null && typing.Selected ? 3 : 1);
	}
}
