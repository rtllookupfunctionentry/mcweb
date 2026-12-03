// Steam in the browser build: there's no Steam client, so the game runs as a
// signed-in player with nothing online (tools/plague/scripts/webpatch.mjs).
// What Steam kept for the player is kept in the browser's storage instead:
// - stats (unlocks, completion, genes, lifetime counts) and achievements:
//   MCWebSteamStats, with the calls the game makes on SteamUserStats;
// - Steam Cloud files (saves, completion, outbreak settings): MCWebCloud.
// DLC stays locked (Main.HasCureDLC / HasXenolithDLC need Steam).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Steamworks;
using UnityEngine;

public static class MCWebSteam
{
	public const uint AppId = 246620u;

	public static bool Web => Application.platform == RuntimePlatform.WebGLPlayer;

	// The local player (never sent anywhere): an individual account id 0.
	public static readonly CSteamID PlayerId = new CSteamID(new AccountID_t(0u), EUniverse.k_EUniversePublic, EAccountType.k_EAccountTypeIndividual);

	public const string PlayerName = "Player";

	public static uint GameId()
	{
		return Web ? AppId : SteamUtils.GetAppID().m_AppId;
	}

	// Where the game keeps its own files (saves' map textures, scenario cache):
	// on the web, the folder the browser stores.
	public static string LocalAppData()
	{
		return Web ? Application.persistentDataPath : Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
	}

	// Steam's name for the game's language (CLocalisationManager.SteamLanguageConversion):
	// on the web, the browser's language.
	public static string GameLanguage()
	{
		if (!Web)
		{
			return SteamApps.GetCurrentGameLanguage();
		}
		switch (Application.systemLanguage)
		{
		case SystemLanguage.ChineseSimplified:
		case SystemLanguage.Chinese:
			return "schinese";
		case SystemLanguage.ChineseTraditional:
			return "tchinese";
		case SystemLanguage.Portuguese:
			return "brazilian";
		default:
			return Application.systemLanguage.ToString().ToLowerInvariant();
		}
	}

	// For a menu entry that needs Steam or Ndemic's servers.
	public static void NotInBrowser(string what)
	{
		CConfirmOverlay overlay = CUIManager.instance.redSingleButtonConfirmOverlay;
		CUIManager.instance.LocalisedConfirmOverlay(overlay, what, what + " isn't in the browser version.", "OK", null, () =>
		{
			CUIManager.instance.HideOverlay(overlay);
		});
	}
}

// The game's calls on SteamUserStats. On the web the values live in
// stats.txt; anywhere else they go to Steam as before.
public static class MCWebSteamStats
{
	static Dictionary<string, int> ints;
	static Dictionary<string, float> floats;
	static HashSet<string> achievements;
	static bool dirty;

	static string StatsFile => Path.Combine(Application.persistentDataPath, "MCWeb", "stats.txt");

	// What the game checks (as SteamManager.Initialized) before using stats.
	public static bool Ready => MCWebSteam.Web || SteamManager.Initialized;

	static void Load()
	{
		if (ints != null)
		{
			return;
		}
		ints = new Dictionary<string, int>();
		floats = new Dictionary<string, float>();
		achievements = new HashSet<string>();
		if (!System.IO.File.Exists(StatsFile))
		{
			return;
		}
		// "i NAME value", "f NAME value", "a NAME"
		foreach (string line in System.IO.File.ReadAllLines(StatsFile))
		{
			string[] p = line.Split(' ');
			if (p.Length == 3 && p[0] == "i" && int.TryParse(p[2], NumberStyles.Integer, CultureInfo.InvariantCulture, out int i))
			{
				ints[p[1]] = i;
			}
			else if (p.Length == 3 && p[0] == "f" && float.TryParse(p[2], NumberStyles.Float, CultureInfo.InvariantCulture, out float f))
			{
				floats[p[1]] = f;
			}
			else if (p.Length == 2 && p[0] == "a")
			{
				achievements.Add(p[1]);
				// The site's achievements catch up with ones unlocked while it couldn't hear them.
				MCWebSaves.Achievement(p[1]);
			}
			else if (line.Length > 0)
			{
				Debug.LogWarning("MC-Web: stats.txt: can't read \"" + line + "\"");
			}
		}
	}

	// Writes stats.txt if anything changed (StoreStats, and every few seconds).
	public static void Save()
	{
		if (!dirty)
		{
			return;
		}
		dirty = false;
		StringBuilder text = new StringBuilder();
		foreach (KeyValuePair<string, int> s in ints)
		{
			text.Append("i ").Append(s.Key).Append(' ').Append(s.Value.ToString(CultureInfo.InvariantCulture)).Append('\n');
		}
		foreach (KeyValuePair<string, float> s in floats)
		{
			text.Append("f ").Append(s.Key).Append(' ').Append(s.Value.ToString("R", CultureInfo.InvariantCulture)).Append('\n');
		}
		foreach (string a in achievements)
		{
			text.Append("a ").Append(a).Append('\n');
		}
		try
		{
			Directory.CreateDirectory(Path.GetDirectoryName(StatsFile));
			System.IO.File.WriteAllText(StatsFile, text.ToString());
			MCWebSaves.Store();
		}
		catch (Exception ex)
		{
			dirty = true;
			Debug.LogError("MC-Web: couldn't save stats: " + ex);
		}
	}

	// Steam knows every stat of the game's schema (0 until set); so does this.
	public static bool GetStat(string name, out int value)
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.GetStat(name, out value);
		}
		Load();
		ints.TryGetValue(name, out value);
		return true;
	}

	public static bool GetStat(string name, out float value)
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.GetStat(name, out value);
		}
		Load();
		floats.TryGetValue(name, out value);
		return true;
	}

	public static bool SetStat(string name, int value)
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.SetStat(name, value);
		}
		Load();
		if (!ints.TryGetValue(name, out int old) || old != value)
		{
			ints[name] = value;
			dirty = true;
		}
		return true;
	}

	public static bool SetStat(string name, float value)
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.SetStat(name, value);
		}
		Load();
		if (!floats.TryGetValue(name, out float old) || !old.Equals(value))
		{
			floats[name] = value;
			dirty = true;
		}
		return true;
	}

	// Only the local player has stats in the browser.
	public static bool GetUserStat(CSteamID user, string name, out int value)
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.GetUserStat(user, name, out value);
		}
		if (user != MCWebSteam.PlayerId)
		{
			value = 0;
			return false;
		}
		return GetStat(name, out value);
	}

	public static bool GetUserStat(CSteamID user, string name, out float value)
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.GetUserStat(user, name, out value);
		}
		if (user != MCWebSteam.PlayerId)
		{
			value = 0f;
			return false;
		}
		return GetStat(name, out value);
	}

	public static bool GetUserAchievement(CSteamID user, string name, out bool achieved)
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.GetUserAchievement(user, name, out achieved);
		}
		Load();
		achieved = user == MCWebSteam.PlayerId && achievements.Contains(name);
		return user == MCWebSteam.PlayerId;
	}

	public static bool SetAchievement(string name)
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.SetAchievement(name);
		}
		Load();
		if (achievements.Add(name))
		{
			dirty = true;
			MCWebSaves.Achievement(name);
		}
		return true;
	}

	public static bool ClearAchievement(string name)
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.ClearAchievement(name);
		}
		Load();
		dirty |= achievements.Remove(name);
		return true;
	}

	public static bool IndicateAchievementProgress(string name, uint current, uint max)
	{
		return !MCWebSteam.Web && SteamUserStats.IndicateAchievementProgress(name, current, max);
	}

	public static bool StoreStats()
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.StoreStats();
		}
		Save();
		return true;
	}

	public static bool RequestCurrentStats()
	{
		return MCWebSteam.Web || SteamUserStats.RequestCurrentStats();
	}

	public static SteamAPICall_t RequestUserStats(CSteamID user)
	{
		return MCWebSteam.Web ? SteamAPICall_t.Invalid : SteamUserStats.RequestUserStats(user);
	}

	// Everyone's totals: not in the browser.
	public static SteamAPICall_t RequestGlobalStats(int historyDays)
	{
		return MCWebSteam.Web ? SteamAPICall_t.Invalid : SteamUserStats.RequestGlobalStats(historyDays);
	}

	public static bool GetGlobalStat(string name, out long value)
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.GetGlobalStat(name, out value);
		}
		value = 0;
		return false;
	}

	public static bool GetGlobalStat(string name, out double value)
	{
		if (!MCWebSteam.Web)
		{
			return SteamUserStats.GetGlobalStat(name, out value);
		}
		value = 0.0;
		return false;
	}

	[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
	static void SaveRegularly()
	{
		if (MCWebSteam.Web)
		{
			GameObject saver = new GameObject("MCWebSteamStats");
			UnityEngine.Object.DontDestroyOnLoad(saver);
			saver.AddComponent<MCWebStatsSaver>();
		}
	}
}

// Writes changed stats every few seconds: the game sets them as it goes and
// stores them (StoreStats) only now and then.
public class MCWebStatsSaver : MonoBehaviour
{
	float next;

	void Update()
	{
		if (Time.unscaledTime >= next)
		{
			next = Time.unscaledTime + 3f;
			MCWebSteamStats.Save();
		}
	}
}

// The game's Steam Cloud files on the web: ordinary files in SteamCloud/.
public static class MCWebCloud
{
	static string PathOf(string name)
	{
		return Path.Combine(Application.persistentDataPath, "SteamCloud", name);
	}

	public static void Write(string name, byte[] data)
	{
		string path = PathOf(name);
		try
		{
			Directory.CreateDirectory(Path.GetDirectoryName(path));
			System.IO.File.WriteAllBytes(path, data);
			MCWebSaves.Store();
		}
		catch (Exception ex)
		{
			Debug.LogError("Error writing cloud file '" + name + "'\n" + ex);
		}
	}

	public static bool Exists(string name)
	{
		return System.IO.File.Exists(PathOf(name));
	}

	public static byte[] Read(string name, bool quiet)
	{
		string path = PathOf(name);
		if (System.IO.File.Exists(path))
		{
			try
			{
				byte[] data = System.IO.File.ReadAllBytes(path);
				if (data.Length > 0)
				{
					return data;
				}
			}
			catch (Exception ex)
			{
				Debug.LogError("Error reading cloud file: '" + name + "'\n" + ex);
				return null;
			}
		}
		if (!quiet)
		{
			Debug.LogWarning($"CLOUD: Couldn't read \"{name}\", file does not exist");
		}
		return null;
	}

	public static void Delete(string name)
	{
		string path = PathOf(name);
		if (System.IO.File.Exists(path))
		{
			System.IO.File.Delete(path);
			MCWebSaves.Store();
		}
	}
}

// Unity keeps the game's files in memory and stores them in IndexedDB when
// asked (MCWebSave.jslib): right after a save, and every few seconds for the
// rest (map textures, settings files).
public static class MCWebSaves
{
	[DllImport("__Internal")] static extern void MCWebSave_Store();
	[DllImport("__Internal")] static extern void MCWebSave_StoreEvery(int ms);
	[DllImport("__Internal")] static extern void MCWebSave_Achievement(string name);

	// Tells the game page (the site) about an unlocked achievement.
	public static void Achievement(string name)
	{
		if (MCWebSteam.Web)
		{
			MCWebSave_Achievement(name);
		}
	}

	public static void Store()
	{
		if (MCWebSteam.Web)
		{
			MCWebSave_Store();
		}
	}

	[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
	static void StoreRegularly()
	{
		if (MCWebSteam.Web)
		{
			MCWebSave_StoreEvery(3000);
		}
	}
}
