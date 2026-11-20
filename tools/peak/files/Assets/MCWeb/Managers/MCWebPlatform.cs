// MC-Web: the browser stands in for Steam. Stats and achievements (PEAK keeps
// its badges, ascents and guidebook pages in Steam stats) are kept in
// PlayerPrefs, which the web player saves in the browser (IndexedDB). The
// player's name is their MC-Web account name, from the page. Online play
// (build 2) is the page's too: see Assets/MCWeb/Net.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using UnityEngine;

namespace Portningsbolaget.Platforms
{
	public class MCWebPlatform : IPlatform
	{
		const string StatKey = "mcweb.stat.", AchievementKey = "mcweb.ach.", ProgressKey = "mcweb.progress.";
		readonly ulong userId;
		string nickName;

#if UNITY_WEBGL && !UNITY_EDITOR
		[DllImport("__Internal")] static extern string MCWebPlayerName();
		[DllImport("__Internal")] static extern void MCWebSaveNow();
#else
		static string MCWebPlayerName() => "";
		static void MCWebSaveNow() { }
#endif

		public MCWebPlatform()
		{
			// A stable id per browser: Photon and the game use it to tell players apart.
			string saved = PlayerPrefs.GetString("mcweb.userid", "");
			if (!ulong.TryParse(saved, out userId) || userId == 0)
			{
				userId = ((ulong)(uint)UnityEngine.Random.Range(1, int.MaxValue) << 31) | (uint)UnityEngine.Random.Range(1, int.MaxValue);
				PlayerPrefs.SetString("mcweb.userid", userId.ToString());
			}
		}

		public bool Initialized => true;
		public string NickName
		{
			get
			{
				if (string.IsNullOrEmpty(nickName))
				{
					try { nickName = MCWebPlayerName(); } catch (Exception) { }
					if (string.IsNullOrEmpty(nickName)) nickName = "Scout";
				}
				return nickName;
			}
		}
		public ulong UserID => userId;
		public string FileOutputDirectory => Application.persistentDataPath;
		public PlatformUtility.PlatformFamily PlatformFamily => PlatformUtility.PlatformFamily.Windows;
		public Action<bool> OnStatsReceived { get; set; }
		public Action<string, string> OnJoinedSession { get; set; }
		public Action<bool> OnSignedInStateChanged { get; set; }

		public void InitializeAfterAssembliesLoaded() { }
		public void InitializeAfterSceneLoad() { }
		public void Teardown() { Save(); }
		public void Update() { }

		static void Save()
		{
			PlayerPrefs.Save();
			try { MCWebSaveNow(); } catch (Exception) { }
		}

		public void UnlockAchievement(string achievement) { PlayerPrefs.SetInt(AchievementKey + achievement, 1); }
		public void ProgressAchievement(string achievement, int amount)
		{
			if (GetStat(achievement, out int value)) SetStat(achievement, value + amount);
		}
		public void GetAchievementState(string achievement, out bool achieved) { achieved = PlayerPrefs.GetInt(AchievementKey + achievement, 0) != 0; }
		public void ClearAchievementsProgress() { }
		public void RequestStats() { OnStatsReceived?.Invoke(true); }
		public void RequestStats(string[] achievements) { RequestStats(); }
		public void StoreStats() { Save(); }
		public void InitStats(Tuple<string, int>[] targets) { }
		public bool GetStat(string achievement, out int value) { value = PlayerPrefs.GetInt(StatKey + achievement, 0); return true; }
		public bool SetStat(string achievement, int value) { PlayerPrefs.SetInt(StatKey + achievement, value); return true; }

		public void SaveProgress(Action<FileResult> callback) { Save(); callback?.Invoke(FileResult.Succeeded); }
		public void LoadProgress(Action<FileResult> callback) { callback?.Invoke(FileResult.Succeeded); }
		public IEnumerator LoadProgressAsync(Action<FileResult> callback) { callback?.Invoke(FileResult.Succeeded); yield break; }
		public bool GetProgress(string name, out int progress, bool fromPrefs = false) { progress = PlayerPrefs.GetInt(ProgressKey + name, 0); return true; }
		public bool SetProgress(string name, int progress, bool toPrefs = false)
		{
			if (PlayerPrefs.GetInt(ProgressKey + name, int.MinValue) == progress) return false;
			PlayerPrefs.SetInt(ProgressKey + name, progress);
			return true;
		}

		// Online play goes through the MC-Web page (Assets/MCWeb/Net, in the game's
		// assembly, sets these): without it the game is single player.
		public static bool Online;
		// The page's code box for "Join" (MainMenuJoinRoomPage opens it through OpenDialog).
		public static Action<Action<string, DialogueResult>> JoinDialog;

		public void HasInternetConnection(Action<bool> callback, bool explicitRetry = false) { callback?.Invoke(Online); }
		public void CanPlayMultiplayer(Action<RestrictedReason> callback) { callback?.Invoke(Online ? RestrictedReason.None : RestrictedReason.NoInternet); }
		public void OpenDialog(string title, DialogType dialogType, Action<string, DialogueResult> callback)
		{
			if (dialogType == DialogType.JoinRoom && JoinDialog != null) JoinDialog(callback);
			else callback?.Invoke(string.Empty, DialogueResult.Aborted);
		}
	}
}
