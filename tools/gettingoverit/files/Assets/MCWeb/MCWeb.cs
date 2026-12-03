// The browser build's link to the MC-Web page around it (Plugins/WebGL/mcweb.jslib).
// In the editor and in the Windows player every call does nothing.
using System.Runtime.InteropServices;
using UnityEngine;

public static class MCWeb
{
#if UNITY_WEBGL && !UNITY_EDITOR
	[DllImport("__Internal")] private static extern void MCWebFinished(float seconds);
	[DllImport("__Internal")] private static extern void MCWebScene(string name);
	[DllImport("__Internal")] private static extern void MCWebQuit();
#else
	private static void MCWebFinished(float seconds) { }
	private static void MCWebScene(string name) { }
	private static void MCWebQuit() { }
#endif

	// A run reached the top: the page records the time on the leaderboard.
	public static void Finished(float seconds) => MCWebFinished(seconds);

	// The page shows the leaderboard on the end screen and hides it elsewhere.
	public static void Scene(string name) => MCWebScene(name);

	// Quit on the title menu: the page closes the game.
	public static void Quit() => MCWebQuit();

	[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
	private static void Hook()
	{
		UnityEngine.SceneManagement.SceneManager.activeSceneChanged += (_, next) => Scene(next.name);
		Scene(UnityEngine.SceneManagement.SceneManager.GetActiveScene().name);
	}
}
