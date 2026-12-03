// The browser build's Steam. Stick Fight plays online through Steam lobbies
// and Steam's P2P packets; in the browser the MC-Web page answers instead
// (sf-net.js, through MCWebSteam.jslib): a lobby is a room with an invite
// code, packets travel between the players' pages over WebRTC, and the site
// account is the player. Steamworks.NET's wrappers (SteamMatchmaking,
// SteamNetworking, ...) call the methods here: webpatch.mjs points every
// wrapper method that has a "<Class>_<Method>" twin below at it. Everything
// else in Steamworks.NET stays as it was and is never called.
//
// Callbacks and call results (Callback<T>, CallResult<T>, rewritten for the
// browser) are delivered from RunCallbacks, which SteamManager calls every
// frame, as Steam does.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using UnityEngine;

namespace Steamworks
{
	public static class MCWebSteam
	{
		[DllImport("__Internal")] private static extern int MCWebSF_Start();
		[DllImport("__Internal")] private static extern string MCWebSF_Name();
		[DllImport("__Internal")] private static extern void MCWebSF_Call(string op, string arg);
		[DllImport("__Internal")] private static extern int MCWebSF_NextEvent(byte[] buffer, int size);
		[DllImport("__Internal")] private static extern int MCWebSF_Send(int to, int reliable, int channel, byte[] data, int size);
		[DllImport("__Internal")] private static extern int MCWebSF_Receive(byte[] buffer, int size, int[] info);
		[DllImport("__Internal")] private static extern int MCWebSF_Linked(int peer);

		public const uint AppId = 674940;
		private const uint LobbyInstance = 0x40000; // k_EChatInstanceFlagLobby

		private static bool started;
		private static uint me;
		private static string myName = "";

		public static bool Start()
		{
			if (!started)
			{
				started = true;
				try
				{
					me = (uint)MCWebSF_Start();
					myName = MCWebSF_Name() ?? "";
				}
				catch (Exception e)
				{
					Debug.LogError("MCWebSteam: the page's online play isn't there: " + e.Message);
				}
				if (me == 0) me = (uint)UnityEngine.Random.Range(1, int.MaxValue);
				names[me] = myName;
				MCWebSteamHost.Create();
			}
			return true;
		}

		public static CSteamID User(uint account) => new CSteamID(new AccountID_t(account), 1, EUniverse.k_EUniversePublic, EAccountType.k_EAccountTypeIndividual);
		public static CSteamID Lobby(uint account) => new CSteamID(new AccountID_t(account), LobbyInstance, EUniverse.k_EUniversePublic, EAccountType.k_EAccountTypeChat);
		private static uint Account(CSteamID id) => id.GetAccountID().m_AccountID;

		// ---- callbacks and call results ----
		internal static class Callbacks<T>
		{
			public static readonly List<Callback<T>> List = new List<Callback<T>>();
		}

		private static readonly Dictionary<ulong, object> results = new Dictionary<ulong, object>();
		private static readonly List<Action> due = new List<Action>();
		private static readonly List<Action> running = new List<Action>();
		private static ulong nextCall = 1;

		internal static void Register(ulong handle, object callResult) => results[handle] = callResult;
		internal static void Unregister(ulong handle, object callResult)
		{
			if (results.TryGetValue(handle, out object found) && found == callResult) results.Remove(handle);
		}

		private static SteamAPICall_t NewCall() => new SteamAPICall_t(nextCall++);

		// A callback to every Callback<T> registered when it's delivered.
		private static void Post<T>(T value)
		{
			due.Add(() =>
			{
				foreach (Callback<T> callback in Callbacks<T>.List.ToArray()) callback.Deliver(value);
			});
		}

		// A call result for the CallResult<T> waiting on `call`.
		private static void Complete<T>(SteamAPICall_t call, T value, bool failed = false)
		{
			ulong handle = call.m_SteamAPICall;
			due.Add(() =>
			{
				if (!results.TryGetValue(handle, out object found)) return;
				results.Remove(handle);
				(found as CallResult<T>)?.Deliver(value, failed, handle);
			});
		}

		public static void RunCallbacks()
		{
			Pump();
			ReadEvents();
			running.AddRange(due);
			due.Clear();
			foreach (Action action in running)
			{
				try { action(); }
				catch (Exception e) { Debug.LogException(e); }
			}
			running.Clear();
		}

		// ---- the lobby (a copy of the owner's, from the page) ----
		private static uint lobby;
		private static uint owner;
		private static int limit = 4;
		private static bool joinable;
		private static readonly List<uint> members = new List<uint>();
		private static readonly Dictionary<uint, string> names = new Dictionary<uint, string>();
		private static readonly Dictionary<string, string> data = new Dictionary<string, string>();
		private static SteamAPICall_t creating = SteamAPICall_t.Invalid, joining = SteamAPICall_t.Invalid, listing = SteamAPICall_t.Invalid;
		private static uint listed;

		// Why the last join failed (the page's words), for the game's error screen.
		public static string LastError { get; private set; } = "";
		// The page's "join with a code" was closed without a code.
		public static event Action JoinCancelled;

		private static byte[] eventBuffer = new byte[16384];

		private static void ReadEvents()
		{
			if (!started) return;
			for (int i = 0; i < 64; i++)
			{
				int n;
				try { n = MCWebSF_NextEvent(eventBuffer, eventBuffer.Length); }
				catch { return; }
				if (n == 0) return;
				if (n < 0)
				{
					eventBuffer = new byte[-n + 1024];
					continue;
				}
				string text = Encoding.UTF8.GetString(eventBuffer, 0, n);
				try { OnEvent(text); }
				catch (Exception e) { Debug.LogError("MCWebSteam: event " + text + ": " + e); }
			}
		}

		private static uint U(string s) => uint.TryParse(s, out uint v) ? v : 0;

		// Events, one per line set, fields split by tabs:
		//   created <lobby>             the room is open (or "created 0 <why>")
		//   entered <response> <lobby>  a join ended (1 = in; 2 no room, 4 full, 5 error)
		//   lobby <lobby> <owner> <limit> <joinable>, then "m <id> <name>" and "d <key> <value>" lines
		//   member <entered|left> <id>  someone came or went (after the lobby lines that show it)
		//   data                        the lobby's data changed
		//   left                        this player is out of the room (it closed, or the owner was lost)
		//   invite <lobby>              the page's "join a friend" (a Steam invite, accepted)
		//   cancelled                   the page's join box was closed without a code
		private static void OnEvent(string text)
		{
			string[] lines = text.Split('\n');
			string[] f = lines[0].Split('\t');
			switch (f[0])
			{
				case "created":
				{
					uint id = f.Length > 1 ? U(f[1]) : 0;
					if (id != 0) EnterLobby(id);
					else LastError = f.Length > 2 ? f[2] : "";
					if (creating != SteamAPICall_t.Invalid)
					{
						Complete(creating, new LobbyCreated_t { m_eResult = id != 0 ? EResult.k_EResultOK : EResult.k_EResultNoConnection, m_ulSteamIDLobby = id != 0 ? Lobby(id).m_SteamID : 0 });
						creating = SteamAPICall_t.Invalid;
					}
					if (id != 0) Post(new LobbyEnter_t { m_ulSteamIDLobby = Lobby(id).m_SteamID, m_EChatRoomEnterResponse = 1 });
					break;
				}
				case "entered":
				{
					uint response = U(f[1]);
					uint id = f.Length > 2 ? U(f[2]) : 0;
					if (response == 1) EnterLobby(id);
					else LastError = f.Length > 3 ? f[3] : "";
					var enter = new LobbyEnter_t { m_ulSteamIDLobby = id != 0 ? Lobby(id).m_SteamID : 0, m_EChatRoomEnterResponse = response };
					if (joining != SteamAPICall_t.Invalid)
					{
						Complete(joining, enter);
						joining = SteamAPICall_t.Invalid;
					}
					if (response == 1) Post(enter);
					break;
				}
				case "lobby":
				{
					if (U(f[1]) != lobby) break;
					owner = U(f[2]);
					limit = int.TryParse(f[3], out int l) ? l : 4;
					joinable = f[4] == "1";
					members.Clear();
					data.Clear();
					for (int i = 1; i < lines.Length; i++)
					{
						string[] g = lines[i].Split('\t');
						if (g[0] == "m" && g.Length >= 3)
						{
							uint id = U(g[1]);
							members.Add(id);
							names[id] = g[2];
						}
						else if (g[0] == "d" && g.Length >= 3) data[g[1]] = g[2];
					}
					break;
				}
				case "member":
				{
					if (lobby == 0) break;
					uint id = U(f[2]);
					EChatMemberStateChange change = f[1] == "entered" ? EChatMemberStateChange.k_EChatMemberStateChangeEntered : EChatMemberStateChange.k_EChatMemberStateChangeLeft;
					Post(new LobbyChatUpdate_t { m_ulSteamIDLobby = Lobby(lobby).m_SteamID, m_ulSteamIDUserChanged = User(id).m_SteamID, m_ulSteamIDMakingChange = User(id).m_SteamID, m_rgfChatMemberStateChange = (uint)change });
					break;
				}
				case "data":
					if (lobby != 0) Post(new LobbyDataUpdate_t { m_ulSteamIDLobby = Lobby(lobby).m_SteamID, m_ulSteamIDMember = Lobby(lobby).m_SteamID, m_bSuccess = 1 });
					break;
				case "left":
					LeaveLocal();
					break;
				case "invite":
				{
					uint id = U(f[1]);
					if (id != 0) Post(new GameLobbyJoinRequested_t { m_steamIDLobby = Lobby(id), m_steamIDFriend = User(me) });
					break;
				}
				case "list":
				{
					listed = U(f[1]);
					if (listing != SteamAPICall_t.Invalid)
					{
						Complete(listing, new LobbyMatchList_t { m_nLobbiesMatching = listed != 0 ? 1u : 0u });
						listing = SteamAPICall_t.Invalid;
					}
					break;
				}
				case "cancelled":
					try { JoinCancelled?.Invoke(); }
					catch (Exception e) { Debug.LogException(e); }
					break;
			}
		}

		private static void EnterLobby(uint id)
		{
			lobby = id;
			if (members.Count == 0)
			{
				members.Add(me);
				owner = me;
			}
		}

		private static void LeaveLocal()
		{
			lobby = 0;
			owner = 0;
			joinable = false;
			members.Clear();
			data.Clear();
			packets.Clear();
		}

		private static bool Current(CSteamID id) => lobby != 0 && Account(id) == lobby && id.IsLobby();

		// ---- the page's join box (the game's "join random" box opens it) ----
		public static void AskForCode() => Call("ask", "");

		private static void Call(string op, string arg)
		{
			Start();
			try { MCWebSF_Call(op, arg ?? ""); }
			catch (Exception e) { Debug.LogError("MCWebSteam: " + op + ": " + e.Message); }
		}

		// ---- SteamAPI ----
		public static bool SteamAPI_Init() => Start();
		public static void SteamAPI_Shutdown() { }
		public static bool SteamAPI_RestartAppIfNecessary(AppId_t unOwnAppID) => false;
		public static void SteamAPI_RunCallbacks() => RunCallbacks();
		public static bool SteamAPI_IsSteamRunning() => true;
		public static void SteamClient_SetWarningMessageHook(SteamAPIWarningMessageHook_t pFunction) { }
		public static void SteamUtils_SetWarningMessageHook(SteamAPIWarningMessageHook_t pFunction) { }

		// ---- SteamUser, SteamFriends, SteamUtils ----
		public static CSteamID SteamUser_GetSteamID()
		{
			Start();
			return User(me);
		}

		public static string SteamFriends_GetPersonaName()
		{
			Start();
			return myName;
		}

		public static string SteamFriends_GetFriendPersonaName(CSteamID steamIDFriend) =>
			names.TryGetValue(Account(steamIDFriend), out string name) && name != "" ? name : "Player";

		public static string SteamFriends_GetFriendPersonaNameHistory(CSteamID steamIDFriend, int iPersonaName) => "";
		public static void SteamFriends_ActivateGameOverlayToWebPage(string pchURL) { }
		public static int SteamFriends_GetSmallFriendAvatar(CSteamID steamIDFriend) => 0;
		public static bool SteamFriends_RequestUserInformation(CSteamID steamIDUser, bool bRequireNameOnly) => false;

		public static uint SteamUtils_GetServerRealTime() => (uint)DateTimeOffset.UtcNow.ToUnixTimeSeconds();
		public static AppId_t SteamUtils_GetAppID() => new AppId_t(AppId);

		public static bool SteamUtils_GetImageSize(int iImage, out uint pnWidth, out uint pnHeight)
		{
			pnWidth = pnHeight = 0;
			return false;
		}

		public static bool SteamUtils_GetImageRGBA(int iImage, byte[] pubDest, int nDestBufferSize) => false;

		// ---- SteamMatchmaking ----
		public static SteamAPICall_t SteamMatchmaking_CreateLobby(ELobbyType eLobbyType, int cMaxMembers)
		{
			LeaveLocal();
			creating = NewCall();
			Call("create", Math.Max(1, cMaxMembers) + "\t" + (int)eLobbyType);
			return creating;
		}

		public static SteamAPICall_t SteamMatchmaking_JoinLobby(CSteamID steamIDLobby)
		{
			LeaveLocal();
			joining = NewCall();
			Call("join", Account(steamIDLobby).ToString());
			return joining;
		}

		public static void SteamMatchmaking_LeaveLobby(CSteamID steamIDLobby)
		{
			if (Current(steamIDLobby) || lobby == 0) Call("leave", "");
			LeaveLocal();
		}

		public static CSteamID SteamMatchmaking_GetLobbyOwner(CSteamID steamIDLobby) => Current(steamIDLobby) && owner != 0 ? User(owner) : CSteamID.Nil;
		public static int SteamMatchmaking_GetNumLobbyMembers(CSteamID steamIDLobby) => Current(steamIDLobby) ? members.Count : 0;

		public static CSteamID SteamMatchmaking_GetLobbyMemberByIndex(CSteamID steamIDLobby, int iMember) =>
			Current(steamIDLobby) && iMember >= 0 && iMember < members.Count ? User(members[iMember]) : CSteamID.Nil;

		public static int SteamMatchmaking_GetLobbyMemberLimit(CSteamID steamIDLobby) => Current(steamIDLobby) ? limit : 0;

		public static bool SteamMatchmaking_SetLobbyMemberLimit(CSteamID steamIDLobby, int cMaxMembers)
		{
			if (!Current(steamIDLobby) || owner != me) return false;
			limit = cMaxMembers;
			Call("limit", cMaxMembers.ToString());
			return true;
		}

		public static string SteamMatchmaking_GetLobbyData(CSteamID steamIDLobby, string pchKey) =>
			Current(steamIDLobby) && pchKey != null && data.TryGetValue(pchKey, out string value) ? value : "";

		public static bool SteamMatchmaking_SetLobbyData(CSteamID steamIDLobby, string pchKey, string pchValue)
		{
			if (!Current(steamIDLobby) || owner != me || string.IsNullOrEmpty(pchKey)) return false;
			pchValue = (pchValue ?? "").Replace('\t', ' ').Replace('\n', ' ');
			data[pchKey] = pchValue;
			Call("data", pchKey.Replace('\t', ' ').Replace('\n', ' ') + "\t" + pchValue);
			return true;
		}

		public static bool SteamMatchmaking_SetLobbyJoinable(CSteamID steamIDLobby, bool bLobbyJoinable)
		{
			if (!Current(steamIDLobby) || owner != me) return false;
			joinable = bLobbyJoinable;
			Call("joinable", bLobbyJoinable ? "1" : "0");
			return true;
		}

		public static bool SteamMatchmaking_SetLobbyType(CSteamID steamIDLobby, ELobbyType eLobbyType) => Current(steamIDLobby) && owner == me;

		// The page asks for a code (there is no list of lobbies): one lobby, or none.
		public static SteamAPICall_t SteamMatchmaking_RequestLobbyList()
		{
			listing = NewCall();
			listed = 0;
			Call("ask", "");
			return listing;
		}

		public static CSteamID SteamMatchmaking_GetLobbyByIndex(int iLobby) => iLobby == 0 && listed != 0 ? Lobby(listed) : CSteamID.Nil;
		public static void SteamMatchmaking_AddRequestLobbyListDistanceFilter(ELobbyDistanceFilter eLobbyDistanceFilter) { }
		public static void SteamMatchmaking_AddRequestLobbyListStringFilter(string pchKeyToMatch, string pchValueToMatch, ELobbyComparison eComparisonType) { }
		public static void SteamMatchmaking_AddRequestLobbyListResultCountFilter(int cMaxResults) { }
		public static void SteamMatchmaking_AddRequestLobbyListFilterSlotsAvailable(int nSlotsAvailable) { }

		// ---- SteamNetworking ----
		private struct Packet
		{
			public uint from;
			public byte[] data;
		}

		private static readonly Dictionary<int, Queue<Packet>> packets = new Dictionary<int, Queue<Packet>>();
		private static byte[] receiveBuffer = new byte[65536];
		private static readonly int[] receiveInfo = new int[2];
		private static int pumped = -1;

		// Everything the page has received, into per-channel queues (once a frame).
		private static void Pump()
		{
			if (!started || pumped == Time.frameCount) return;
			pumped = Time.frameCount;
			for (int i = 0; i < 4096; i++)
			{
				int n;
				try { n = MCWebSF_Receive(receiveBuffer, receiveBuffer.Length, receiveInfo); }
				catch { return; }
				if (n == -1) return;
				if (n < -1)
				{
					receiveBuffer = new byte[-n + 1024];
					continue;
				}
				var bytes = new byte[n];
				Buffer.BlockCopy(receiveBuffer, 0, bytes, 0, n);
				if (!packets.TryGetValue(receiveInfo[1], out Queue<Packet> queue)) packets[receiveInfo[1]] = queue = new Queue<Packet>();
				queue.Enqueue(new Packet { from = (uint)receiveInfo[0], data = bytes });
			}
		}

		public static bool SteamNetworking_SendP2PPacket(CSteamID steamIDRemote, byte[] pubData, uint cubData, EP2PSend eP2PSendType, int nChannel)
		{
			if (!started || pubData == null) return false;
			uint to = Account(steamIDRemote);
			if (to == me)
			{
				// Steam delivers a packet to yourself too (the host sends some to everyone).
				var bytes = new byte[Math.Min(cubData, (uint)pubData.Length)];
				Buffer.BlockCopy(pubData, 0, bytes, 0, bytes.Length);
				if (!packets.TryGetValue(nChannel, out Queue<Packet> queue)) packets[nChannel] = queue = new Queue<Packet>();
				queue.Enqueue(new Packet { from = me, data = bytes });
				return true;
			}
			bool reliable = eP2PSendType == EP2PSend.k_EP2PSendReliable || eP2PSendType == EP2PSend.k_EP2PSendReliableWithBuffering;
			return MCWebSF_Send((int)to, reliable ? 1 : 0, nChannel, pubData, (int)Math.Min(cubData, (uint)pubData.Length)) != 0;
		}

		public static bool SteamNetworking_IsP2PPacketAvailable(out uint pcubMsgSize, int nChannel)
		{
			Pump();
			if (packets.TryGetValue(nChannel, out Queue<Packet> queue) && queue.Count > 0)
			{
				pcubMsgSize = (uint)queue.Peek().data.Length;
				return true;
			}
			pcubMsgSize = 0;
			return false;
		}

		public static bool SteamNetworking_ReadP2PPacket(byte[] pubDest, uint cubDest, out uint pcubMsgSize, out CSteamID psteamIDRemote, int nChannel)
		{
			Pump();
			if (!packets.TryGetValue(nChannel, out Queue<Packet> queue) || queue.Count == 0 || pubDest == null)
			{
				pcubMsgSize = 0;
				psteamIDRemote = CSteamID.Nil;
				return false;
			}
			Packet packet = queue.Dequeue();
			int n = (int)Math.Min(Math.Min(cubDest, (uint)pubDest.Length), (uint)packet.data.Length);
			Buffer.BlockCopy(packet.data, 0, pubDest, 0, n);
			pcubMsgSize = (uint)n;
			psteamIDRemote = User(packet.from);
			return true;
		}

		public static bool SteamNetworking_AcceptP2PSessionWithUser(CSteamID steamIDRemote) => true;
		public static bool SteamNetworking_CloseP2PSessionWithUser(CSteamID steamIDRemote) => true;
		public static bool SteamNetworking_CloseP2PChannelWithUser(CSteamID steamIDRemote, int nChannel) => true;
		public static bool SteamNetworking_AllowP2PPacketRelay(bool bAllow) => true;

		public static bool SteamNetworking_GetP2PSessionState(CSteamID steamIDRemote, out P2PSessionState_t pConnectionState)
		{
			pConnectionState = default(P2PSessionState_t);
			uint peer = Account(steamIDRemote);
			int state;
			try { state = started ? MCWebSF_Linked((int)peer) : 0; }
			catch { state = 0; }
			if (state == 0) return false;
			pConnectionState.m_bConnectionActive = 1;
			pConnectionState.m_bUsingRelay = (byte)(state == 2 ? 1 : 0);
			return true;
		}

		// ---- SteamUserStats: kept in PlayerPrefs; achievements also go to the site ----
		private static string StatKey(string name) => "mcweb_stat_" + name;
		private static string AchievementKey(string name) => "mcweb_ach_" + name;

		public static bool SteamUserStats_RequestCurrentStats()
		{
			Start();
			Post(new UserStatsReceived_t { m_nGameID = AppId, m_eResult = EResult.k_EResultOK, m_steamIDUser = User(me) });
			return true;
		}

		public static bool SteamUserStats_GetStat(string pchName, out int pData)
		{
			pData = PlayerPrefs.GetInt(StatKey(pchName), 0);
			return true;
		}

		public static bool SteamUserStats_GetStat(string pchName, out float pData)
		{
			pData = PlayerPrefs.GetFloat(StatKey(pchName), 0f);
			return true;
		}

		public static bool SteamUserStats_SetStat(string pchName, int nData)
		{
			PlayerPrefs.SetInt(StatKey(pchName), nData);
			return true;
		}

		public static bool SteamUserStats_SetStat(string pchName, float fData)
		{
			PlayerPrefs.SetFloat(StatKey(pchName), fData);
			return true;
		}

		public static bool SteamUserStats_GetAchievement(string pchName, out bool pbAchieved)
		{
			pbAchieved = PlayerPrefs.GetInt(AchievementKey(pchName), 0) == 1;
			return true;
		}

		public static bool SteamUserStats_SetAchievement(string pchName)
		{
			if (string.IsNullOrEmpty(pchName)) return false;
			PlayerPrefs.SetInt(AchievementKey(pchName), 1);
			Call("achievement", pchName);
			return true;
		}

		public static bool SteamUserStats_ClearAchievement(string pchName)
		{
			PlayerPrefs.DeleteKey(AchievementKey(pchName));
			return true;
		}

		public static bool SteamUserStats_StoreStats()
		{
			PlayerPrefs.Save();
			Post(new UserStatsStored_t { m_nGameID = AppId, m_eResult = EResult.k_EResultOK });
			return true;
		}

		public static string SteamUserStats_GetAchievementDisplayAttribute(string pchName, string pchKey) => pchName ?? "";

		// ---- SteamUGC, SteamRemoteStorage: no Workshop in the browser ----
		public static uint SteamUGC_GetNumSubscribedItems() => 0;
		public static uint SteamUGC_GetSubscribedItems(PublishedFileId_t[] pvecPublishedFileID, uint cMaxEntries) => 0;
		public static uint SteamUGC_GetItemState(PublishedFileId_t nPublishedFileID) => 0;
		public static bool SteamUGC_DownloadItem(PublishedFileId_t nPublishedFileID, bool bHighPriority) => false;

		public static bool SteamUGC_GetItemInstallInfo(PublishedFileId_t nPublishedFileID, out ulong punSizeOnDisk, out string pchFolder, uint cchFolderSize, out uint punTimeStamp)
		{
			punSizeOnDisk = 0;
			pchFolder = "";
			punTimeStamp = 0;
			return false;
		}

		public static SteamAPICall_t SteamUGC_SubscribeItem(PublishedFileId_t nPublishedFileID) => SteamAPICall_t.Invalid;
		public static SteamAPICall_t SteamUGC_UnsubscribeItem(PublishedFileId_t nPublishedFileID) => SteamAPICall_t.Invalid;
		public static UGCQueryHandle_t SteamUGC_CreateQueryUGCDetailsRequest(PublishedFileId_t[] pvecPublishedFileID, uint unNumPublishedFileIDs) => UGCQueryHandle_t.Invalid;
		public static SteamAPICall_t SteamUGC_SendQueryUGCRequest(UGCQueryHandle_t handle) => SteamAPICall_t.Invalid;

		public static bool SteamUGC_GetQueryUGCResult(UGCQueryHandle_t handle, uint index, out SteamUGCDetails_t pDetails)
		{
			pDetails = default(SteamUGCDetails_t);
			return false;
		}

		public static bool SteamUGC_ReleaseQueryUGCRequest(UGCQueryHandle_t handle) => true;
		public static SteamAPICall_t SteamUGC_CreateItem(AppId_t nConsumerAppId, EWorkshopFileType eFileType) => SteamAPICall_t.Invalid;
		public static UGCUpdateHandle_t SteamUGC_StartItemUpdate(AppId_t nConsumerAppId, PublishedFileId_t nPublishedFileID) => UGCUpdateHandle_t.Invalid;
		public static bool SteamUGC_SetItemTitle(UGCUpdateHandle_t handle, string pchTitle) => false;
		public static bool SteamUGC_SetItemDescription(UGCUpdateHandle_t handle, string pchDescription) => false;
		public static bool SteamUGC_SetItemContent(UGCUpdateHandle_t handle, string pszContentFolder) => false;
		public static bool SteamUGC_SetItemPreview(UGCUpdateHandle_t handle, string pszPreviewFile) => false;
		public static SteamAPICall_t SteamUGC_SubmitItemUpdate(UGCUpdateHandle_t handle, string pchChangeNote) => SteamAPICall_t.Invalid;
		public static SteamAPICall_t SteamRemoteStorage_UGCDownload(UGCHandle_t hContent, uint unPriority) => SteamAPICall_t.Invalid;
		public static int SteamRemoteStorage_UGCRead(UGCHandle_t hContent, byte[] pvData, int cubDataToRead, uint cOffset, EUGCReadAction eAction) => 0;
	}

	// The page talks to the game through this object (Unity's SendMessage):
	// keyboard capture while the page's code box is open, saving the settings
	// when the tab goes away, and the game's log (for testing).
	public class MCWebSteamHost : MonoBehaviour
	{
		internal static void Create()
		{
			if (FindObjectOfType<MCWebSteamHost>() != null) return;
			var host = new GameObject("MCWebSteam", typeof(MCWebSteamHost));
			DontDestroyOnLoad(host);
			// Speed: the game logs every scene load and, online, every second;
			// in the browser each line is a trip to the console. Errors still
			// show (Logs(1) shows everything).
			Debug.unityLogger.filterLogType = LogType.Error;
		}

		private float saveAt;

		private void Update()
		{
			// PlayerPrefs reach the browser's storage only on Save().
			if (Time.unscaledTime < saveAt) return;
			saveAt = Time.unscaledTime + 30f;
			PlayerPrefs.Save();
		}

		public void CaptureKeys(int on)
		{
#if UNITY_WEBGL && !UNITY_EDITOR
			WebGLInput.captureAllKeyboardInput = on != 0;
#endif
		}

		public void SavePrefs() => PlayerPrefs.Save();

		public void Logs(int all) => Debug.unityLogger.filterLogType = all != 0 ? LogType.Log : LogType.Error;
	}
}
