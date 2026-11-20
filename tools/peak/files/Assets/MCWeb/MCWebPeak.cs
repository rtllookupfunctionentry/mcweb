// MC-Web: what the browser version of PEAK changes, in one place.
using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using UnityEngine;
using UnityEngine.SceneManagement;

public static class MCWebPeak
{
	public static bool Web => Application.platform == RuntimePlatform.WebGLPlayer;

	// The maps built into the web player (Level_N scenes in the build
	// settings; the game's 208 map bundles don't run in a browser).
	static List<int> s_maps;
	public static List<int> Maps
	{
		get
		{
			if (s_maps != null) return s_maps;
			s_maps = new List<int>();
			var name = new Regex(@"/Level_(\d+)\.unity$");
			for (int i = 0; i < SceneManager.sceneCountInBuildSettings; i++)
			{
				Match m = name.Match(SceneUtility.GetScenePathByBuildIndex(i));
				if (m.Success) s_maps.Add(int.Parse(m.Groups[1].Value));
			}
			return s_maps;
		}
	}

	// PEAK's server (VersionCheck) says which map is today's. The browser
	// version asks nobody: it works the day out as the game does offline
	// (NextLevelService), from 2025-06-14 17:00 UTC, a new map every 24 hours,
	// and plays that day's turn of the maps it has.
	public static LoginResponse OfflineLogin()
	{
		DateTime start = new DateTime(2025, 6, 14, 17, 0, 0, DateTimeKind.Utc);
		int day = (int)Math.Floor((DateTime.UtcNow - start).TotalHours / 24.0);
		TimeSpan left = start.AddHours((day + 1) * 24.0) - DateTime.UtcNow;
		List<int> maps = Maps;
		return new LoginResponse
		{
			VersionOkay = true,
			HoursUntilLevel = (int)Math.Floor(left.TotalHours),
			MinutesUntilLevel = left.Minutes,
			SecondsUntilLevel = left.Seconds,
			LevelIndex = maps.Count > 0 ? maps[((day % maps.Count) + maps.Count) % maps.Count] : day,
			Message = string.Empty,
		};
	}
}
