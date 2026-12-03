using UnityEngine;

// The browser build's platform (MC-Web): the PC platform without Steam. Saves
// go to Application.persistentDataPath (the browser's storage), the player is
// the site account's name, only the free DLC is unlocked, and online play
// goes through the site (MCWebNet) when the game page offers it.
public class MCWebPlatform : PCPlatform
{
	public static string PlayerName = "Player";

	// The game's analytics never start in the browser version.
	public static readonly bool NoAnalytics = true;

	public override bool GetSaveDirectory()
	{
		return true;
	}

	public override string GetPrimaryUserName()
	{
		return PlayerName;
	}

	public override string GetUserNameByControllerIndex(int controllerIndex)
	{
		return PlayerName;
	}

	public override bool OnlineCheck()
	{
		MCWebNet.Init();
		return MCWebNet.Available;
	}

	public override bool IsDLCAvailable(DLCFrontendData data)
	{
		return data != null && data.IsAvailableOnThisPlatform() && data.m_bFreeDLC;
	}

	public override bool ShowDLCStorePage(string dlcID)
	{
		return false;
	}

	public override bool IsReadyForPhoton()
	{
		MCWebNet.Init();
		return MCWebNet.Available;
	}
}
