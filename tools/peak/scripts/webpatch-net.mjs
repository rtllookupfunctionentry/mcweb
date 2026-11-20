// Online play and voice chat through the site's relay (see docs/PEAK_PORT.md).
// [file, from, to]: same rules as webpatch.mjs EDITS (`from` exactly once, or `to` already there).
// The platform side is in files/Assets/MCWeb/Net (MCWebNet, MCWebRoomServer,
// MCWebLobby, MCWebVoice), files/Assets/Plugins/WebGL/MCWebPeakNet.jslib and
// web/games/peak/play/peak-net.js; these edits point the game's own code at it.
const ACS = "Assets/Scripts/Assembly-CSharp/";
const WEB = "MCWebPeak.Web";
const insertBefore = (file, anchor, text) => [file, anchor, text + anchor];
const insertAfter = (file, anchor, text) => [file, anchor, anchor + text];

export const NET_EDITS = [
	// The game's matchmaking API (lobbies and invites, as SteamLobbyAPI on Steam):
	// MCWebMatchmaking, with the relay room as the Steam lobby.
	[ACS + "Peak/Network/NetCode.cs", "IMatchmakingAPI matchmakingAPI = new NoMatchmaking();",
		`IMatchmakingAPI matchmakingAPI = ${WEB} ? (IMatchmakingAPI)new MCWebMatchmaking() : new NoMatchmaking();`],
	// With the page there, PUN connects (to this game's own master server, MCWebNet)
	// instead of going offline; without it, webpatch.mjs's offline mode as before.
	insertAfter(ACS + "Peak/Network/NetworkingUtilities.cs", "\t\tpublic static bool ConnectToNetwork(Action<bool> callback = null, bool explicitRetry = false)\n\t\t{\n",
		`\t\t\tif (${WEB} && MCWebNet.Online)
\t\t\t{
\t\t\t\tif (PhotonNetwork.OfflineMode && !PhotonNetwork.InRoom)
\t\t\t\t{
\t\t\t\t\tPhotonNetwork.OfflineMode = false;
\t\t\t\t}
\t\t\t\tif (PhotonNetwork.IsConnected)
\t\t\t\t{
\t\t\t\t\tDebug.LogWarning("Attempted to connect to Photon even though we're already connected? Doing nothing.");
\t\t\t\t\treturn false;
\t\t\t\t}
\t\t\t\tMCWebNet.PrepareConnect();
\t\t\t\tFailedToAuth = false;
\t\t\t\tbool connected = ConnectToPhotonNetwork();
\t\t\t\tcallback?.Invoke(connected);
\t\t\t\treturn connected;
\t\t\t}
`),
	// The player's name is the MC-Web account's (SteamFriends throws without Steam).
	[ACS + "Peak/Network/NetworkingUtilities.cs", "\t\t\treturn Sanitize(SteamFriends.GetPersonaName());",
		`\t\t\treturn Sanitize(${WEB} ? PlatformManager.Platform.NickName : SteamFriends.GetPersonaName());`],
	// SteamLobbyHandler's lobby calls go to the relay room (MCWebSteamMatchmaking),
	// and its Steam callbacks come from there.
	[ACS + "SteamLobbyHandler.cs", "using Steamworks;\n",
		"using Steamworks;\nusing SteamMatchmaking = MCWebSteamMatchmaking;\nusing SteamUser = MCWebSteamUser;\n"],
	insertAfter(ACS + "SteamLobbyHandler.cs", "\t\t\tCallback<LobbyChatMsg_t>.Create(OnLobbyChat);\n\t\t}\n",
		"\t\telse\n\t\t{\n\t\t\tMCWebSteamMatchmaking.Hook(OnLobbyCreated, OnLobbyEnter, OnLobbyDataUpdate, OnLobbyChat);\n\t\t}\n"),
	// Photon Voice stays off (it would follow PUN to a voice server): the page carries voices.
	insertBefore(ACS + "VoiceClientHandler.cs", "\t\tbase.transform.SetParent(null);\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tcomponent.AutoConnectAndJoin = false;\n\t\t}\n`),
	// Each voice as the game would play it, to the page (MCWebVoice); the level
	// back is what OnAudioFilterRead measures on desktop (for the mouths).
	insertAfter(ACS + "CharacterVoiceHandler.cs", "\t\taudioSource.mute = mute;\n",
		`\t\tif (${WEB})
\t\t{
\t\t\tfloat mcwebLevel = MCWebVoice.Update(m_character, m_source, mute, m_currentlyTransmitting && transmitting, _audioListener, voiceObscuranceFilter);
\t\t\tLastReadSquaredMax = ((_lastMeasuredFalloff < 0.01f) ? 0f : (mcwebLevel / _lastMeasuredFalloff));
\t\t\tLastReadSquaredMax *= LastReadSquaredMax;
\t\t}
`),
	// The pause menu's room code is the relay room's 4-letter code; copying it and
	// "Invite friends" (Steam's overlay on desktop) show it on the page instead.
	[ACS + "PauseMenuMainPage.cs", "\t\tm_roomCode = PhotonNetwork.CurrentRoom.Name;\n",
		`\t\tm_roomCode = (${WEB} && MCWebNet.RoomCode != "") ? MCWebNet.RoomCode : PhotonNetwork.CurrentRoom.Name;\n`],
	insertBefore(ACS + "PauseMenuMainPage.cs", "\t\tGUIUtility.systemCopyBuffer = m_roomCode;\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tMCWebNet.ShowCode(copy: true);\n\t\t\treturn;\n\t\t}\n`),
	insertAfter(ACS + "PauseMenuMainPage.cs", "\tprivate void InviteFriendsClicked()\n\t{\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tMCWebNet.ShowCode(copy: true);\n\t\t\treturn;\n\t\t}\n`),
	// Build 3: online play never goes to Photon's servers. Every "swap region"
	// (PhotonNetwork.ConnectToRegion: Photon's name server, ns.photonengine.io)
	// goes to the relay instead (MCWebNet.ConnectToRegion), and on the web there
	// is one region: joining a room only needs a connection to the relay.
	[ACS + "NetworkConnector.cs", "\t\t\tif (PhotonNetwork.CloudRegion != joinSpecificRoomState.RegionToJoin && !string.IsNullOrEmpty(joinSpecificRoomState.RegionToJoin))\n",
		`\t\t\tif (${WEB} && !PhotonNetwork.IsConnectedAndReady)\n\t\t\t{\n\t\t\t\tif (!PhotonNetwork.IsConnected)\n\t\t\t\t{\n\t\t\t\t\tMCWebNet.ConnectToRegion(joinSpecificRoomState.RegionToJoin);\n\t\t\t\t}\n\t\t\t}\n\t\t\telse if (!${WEB} && PhotonNetwork.CloudRegion != joinSpecificRoomState.RegionToJoin && !string.IsNullOrEmpty(joinSpecificRoomState.RegionToJoin))\n`],
	[ACS + "NetworkConnector.cs", "\t\t\t\tPhotonNetwork.ConnectToRegion(joinSpecificRoomState.RegionToJoin);\n",
		"\t\t\t\tMCWebNet.ConnectToRegion(joinSpecificRoomState.RegionToJoin);\n"],
	insertAfter(ACS + "NetworkConnector.cs", "\tprivate void SwapRegionAuthentication(string regionToAuthenticateIn)\n\t{\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tMCWebNet.ConnectToRegion(regionToAuthenticateIn);\n\t\t\treturn;\n\t\t}\n`),
	[ACS + "NetworkConnector.cs", "\t\t\t\tPhotonNetwork.ConnectToRegion(regionToAuthenticateIn);\n",
		"\t\t\t\tMCWebNet.ConnectToRegion(regionToAuthenticateIn);\n"],
	// HOST GAME: no "best region" check (it would swap to a Photon region).
	[ACS + "MainMenuMainPage.cs", "\t\tif (!string.IsNullOrEmpty(bestRegion) && PhotonNetwork.CloudRegion != bestRegion)\n",
		`\t\tif (!${WEB} && !string.IsNullOrEmpty(bestRegion) && PhotonNetwork.CloudRegion != bestRegion)\n`],
	// A typed room code's first letter is a Photon region on desktop: not here.
	[ACS + "MainMenuJoinRoomPage.cs", "\t\tif (PhotonNetwork.CloudRegion != text && !string.IsNullOrEmpty(text))\n",
		`\t\tif (!${WEB} && PhotonNetwork.CloudRegion != text && !string.IsNullOrEmpty(text))\n`],
	insertBefore(ACS + "MainMenuJoinRoomPage.cs", "\t\tPhotonUtility.Authenticate((bool authenticated) =>\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tif (PhotonNetwork.IsConnectedAndReady)\n\t\t\t{\n\t\t\t\tonSuccess?.Invoke();\n\t\t\t}\n\t\t\telse\n\t\t\t{\n\t\t\t\tSwapToRegion(regionToAuthenticateIn, onSuccess);\n\t\t\t}\n\t\t\treturn;\n\t\t}\n`),
	[ACS + "MainMenuJoinRoomPage.cs", "\t\tif (!PhotonNetwork.ConnectToRegion(regionSwap.TargetRegion))\n",
		"\t\tif (!MCWebNet.ConnectToRegion(regionSwap.TargetRegion))\n"],
	[ACS + "MainMenuJoinRoomPage.cs", "\t\t\t\tPhotonNetwork.ConnectToRegion(regionSwap.PreviousRegion);\n",
		"\t\t\t\tMCWebNet.ConnectToRegion(regionSwap.PreviousRegion);\n"],
	// The airport's invite kiosk opens Steam's invite overlay on desktop.
	insertAfter(ACS + "AirportInviteFriendsKiosk.cs", "\tpublic void Interact(Character interactor)\n\t{\n",
		`\t\tif (${WEB})\n\t\t{\n\t\t\tif (interactor != null && interactor.IsLocal)\n\t\t\t{\n\t\t\t\tMCWebNet.ShowCode(copy: true);\n\t\t\t}\n\t\t\treturn;\n\t\t}\n`),
];
