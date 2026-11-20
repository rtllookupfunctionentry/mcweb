// MC-Web: Managers.dll from the game, as source (decompiled), so the browser platform can stand in for Steam.
using System;
using UnityEngine;

namespace Portningsbolaget.Platforms
{

public static class PlatformManager
{
	private static IPlatform s_platform;

	private static bool s_waitingForResponse;

	public static IPlatform Platform => s_platform;

	[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.SubsystemRegistration)]
	private static void InitializePlatformSubsystemRegistration()
	{
		PlatformUtility.InitializePlatform();
		s_platform = new MCWebPlatform(); // MC-Web: was SteamRuntimeManager
	}

	[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterAssembliesLoaded)]
	private static void InitializePlatformAfterAssembliesLoaded()
	{
		s_platform.InitializeAfterAssembliesLoaded();
	}

	[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
	private static void InitializePlatformAfterSceneLoad()
	{
		s_platform.InitializeAfterSceneLoad();
	}

	public static void Update()
	{
		if (s_platform != null)
		{
			s_platform.Update();
		}
	}

	public static void TearDown()
	{
		if (s_platform != null)
		{
			s_platform.Teardown();
		}
	}

	public static void CanPlayMultiplayer(Action<RestrictedReason> callback)
	{
		if (s_waitingForResponse)
		{
			return;
		}
		s_waitingForResponse = true;
		s_platform.HasInternetConnection(delegate(bool hasInternetConnection)
		{
			if (hasInternetConnection)
			{
				s_platform.CanPlayMultiplayer(delegate(RestrictedReason canPlayMultiplayer)
				{
					if (canPlayMultiplayer == RestrictedReason.None)
					{
						Debug.Log("Can play multiplayer");
						s_waitingForResponse = false;
						callback?.Invoke(canPlayMultiplayer);
					}
					else
					{
						Debug.Log("Can't play multiplayer");
						s_waitingForResponse = false;
						callback?.Invoke(canPlayMultiplayer);
					}
				});
			}
			else
			{
				Debug.Log("No Internet Connection");
				s_waitingForResponse = false;
				callback?.Invoke(RestrictedReason.NoInternet);
			}
		});
	}

	public static void CanCrossPlay(PlatformUtility.PlatformFamily targetPlatform, Action<bool> callback)
	{
		if (targetPlatform != PlatformUtility.CurrentPlatform)
		{
			s_platform.CanCrossPlay(targetPlatform, callback);
		}
		else
		{
			callback?.Invoke(obj: true);
		}
	}

	public static void CanJoinGame(bool usesMods, Action<bool> callback)
	{
		callback?.Invoke(obj: true);
	}
}
}
