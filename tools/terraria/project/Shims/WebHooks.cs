// Points where the browser host plugs into the game. Set by TerrariaWeb before
// the game starts; null means "behave like the PC build".
namespace Terraria.Web
{
	// Host & Play: on PC the game starts TerrariaServer.exe with these arguments; in the
	// browser the host runs a second copy of the game as a dedicated server beside the page.
	public interface ILocalServer
	{
		void Start(string arguments);
		void Stop();
		bool HasExited { get; }
	}

	public static class WebHooks
	{
		public static ILocalServer LocalServer;

		// Start as the dedicated server (what TerrariaServer.exe is). Read when the game
		// starts, after the save folder is known: Main's static setup needs it, so the
		// host must not touch Main before then.
		public static bool DedicatedServer;

		// Every socket the game makes comes from here. Kept out of Netplay so setting it
		// doesn't run Netplay's static setup, which already makes sockets.
		public static System.Func<Terraria.Net.Sockets.ISocket> SocketFactory;

		public static Terraria.Net.Sockets.ISocket NewSocket()
		{
			return SocketFactory != null ? SocketFactory() : new Terraria.Net.Sockets.TcpSocket();
		}

		// Turns what the player typed in "Join via IP" into an address the browser can
		// reach (a world code, or the local server). Null means "not ours: use DNS".
		public static System.Func<string, System.Net.IPAddress> ResolveHost;

		public static System.Net.IPAddress TryResolveHost(string text)
		{
			return ResolveHost?.Invoke(text);
		}

		// The server sets the console title; browsers have no console window.
		static string consoleTitle = "";

		public static string ConsoleTitle
		{
			get { return consoleTitle; }
			set
			{
				consoleTitle = value ?? "";
				if (!System.OperatingSystem.IsBrowser())
					System.Console.Title = consoleTitle;
			}
		}

		// The dedicated server reads commands from the console on its own thread. In the
		// browser there is no console to read, so the thread isn't started.
		public static bool ServerConsoleInput => !System.OperatingSystem.IsBrowser();

		// Start-up steps: a [boot] line in the console with the time since the last one,
		// so a slow device's log says which step took the time.
		static long bootMark = System.Diagnostics.Stopwatch.GetTimestamp();

		public static void BootStep(string label)
		{
			long now = System.Diagnostics.Stopwatch.GetTimestamp();
			double ms = System.Diagnostics.Stopwatch.GetElapsedTime(bootMark, now).TotalMilliseconds;
			bootMark = now;
			System.Console.WriteLine("[boot] " + label + " (" + ms.ToString("0", System.Globalization.CultureInfo.InvariantCulture) + " ms)");
		}
	}
}
