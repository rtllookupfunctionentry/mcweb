using System;
using System.Collections.Generic;
using System.IO;

namespace StardewValley.SDKs.Browser;

// The browser in place of Steam: co-op through the site (BrowserNetHelper), and
// achievements kept in the player's data folder, where the site reads them as its
// own achievements (web/social/achievements.js). Ids are Steam's ("a0", "1",
// "Achievement_Joja"...), as the game gives them to Steam.
public class BrowserSDKHelper : SDKHelper
{
	readonly BrowserNetHelper networking = new();
	HashSet<string> achieved;
	string achievementsFile;

	public string Name => "Browser";

	public SDKNetHelper Networking => networking;

	public bool ConnectionFinished => true;

	public int ConnectionProgress => 0;

	public bool HasOverlay => false;

	public bool IsEnterButtonAssignmentFlipped => false;

	public bool IsJapaneseRegionRelease => false;

	public void EarlyInitialize()
	{
	}

	public void Initialize()
	{
	}

	// Achievements earned in a save from before (another PC's, say) count too, as on Steam.
	public bool RetroactiveAchievementsAllowed() => true;

	public void GetAchievement(string achieve)
	{
		if (achieve == "0") achieve = "a0";
		try
		{
			if (achieved == null)
			{
				achievementsFile = Path.Combine(Program.GetAppDataFolder(), "achievements.txt");
				achieved = new HashSet<string>(File.Exists(achievementsFile) ? File.ReadAllLines(achievementsFile) : Array.Empty<string>());
			}
			if (achieved.Add(achieve)) File.AppendAllText(achievementsFile, achieve + "\n");
		}
		catch (Exception exception)
		{
			Game1.log.Error("Couldn't keep achievement " + achieve, exception);
		}
	}

	public void ResetAchievements()
	{
	}

	public void Update() => networking.Update();

	public void Shutdown()
	{
	}

	public void DebugInfo()
	{
	}

	public string FilterDirtyWords(string words) => words;
}
