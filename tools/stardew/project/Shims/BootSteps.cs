using System;
using System.Diagnostics;

namespace StardewValley.SDKs.Browser;

// Start-up timing in the browser console: "[boot] <step>: <ms> ms" for each step,
// counted from the step before, so a slow device's log says where the time went.
public static class BootSteps
{
	static readonly Stopwatch watch = Stopwatch.StartNew();

	public static void Step(string what)
	{
		Console.WriteLine("[boot] " + what + ": " + watch.ElapsedMilliseconds + " ms");
		watch.Restart();
	}
}
