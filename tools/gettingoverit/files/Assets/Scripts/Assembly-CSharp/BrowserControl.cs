// Stands in for the original summit chat room, which ran in an embedded
// Chromium (ZenFulcrum) on Bennett Foddy's server. The MC-Web build has no chat:
// it always uses the game's offline ending, and MC-Web shows its own
// leaderboard there. The fields stay so the scenes' references still load.
using TMPro;
using UnityEngine;

public class BrowserControl : MonoBehaviour
{
	public TMP_InputField inputfield;

	public GameObject nameScreen;

	public RewardLogic logic;

	public int wins;

	private void Start()
	{
		if (logic != null) logic.SendMessage("NoConnection");
	}

	public void DismissNameField(string _name) { }

	public void SetTime(float _time) { }

	public void Send(string message) { }

	public void SendFromButton() { }
}
