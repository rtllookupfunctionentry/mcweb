using System;
using System.Collections.Generic;
using Peak.Network;
using Photon.Pun;
using Photon.Realtime;
using Steamworks;
using UnityEngine;

// The game's matchmaking API on the web (NetCode.Matchmaking, webpatch-net.mjs):
// what SteamLobbyAPI does, with the relay room standing in for the Steam
// lobby. An invite is a code typed in the page's code box.
public class MCWebMatchmaking : IMatchmakingAPI, IMatchmakingEvents, IMatchmakingCallbacks, IDisposable
{
	private static MCWebMatchmaking instance;
	private bool hasPending;
	private ulong pending;

	public string LobbyId => LobbyHandler?.CurrentLobbyID ?? string.Empty;

	public string InvitedLobbyId => hasPending ? pending.ToString() : string.Empty;

	public bool InLobby => LobbyHandler?.InSteamLobby() ?? false;

	public bool HasPendingInvite => hasPending;

	private static SteamLobbyHandler LobbyHandler => GameHandler.Initialized ? GameHandler.GetService<SteamLobbyHandler>() : null;

	public event Action InviteReceived;

	public event Action<short, string> JoinLobbyFailed;

	public event Action JoinedLobby;

	public event Action LeftLobby;

	public MCWebMatchmaking()
	{
		instance = this;
		PhotonNetwork.AddCallbackTarget(this);
	}

	public void Dispose()
	{
		PhotonNetwork.RemoveCallbackTarget(this);
	}

	// A code from the page's code box: the game joins as it does a Steam invite (GameBooter).
	public static void Invite(ulong lobby)
	{
		MCWebMatchmaking m = instance;
		if (m == null)
		{
			return;
		}
		m.hasPending = true;
		m.pending = lobby;
		m.InviteReceived?.Invoke();
	}

	public void CreateLobby(LobbyTypeSetting.LobbyType lobbyType)
	{
		MCWebSteamMatchmaking.CreateLobby();
	}

	public void LeaveLobby()
	{
		LobbyHandler?.LeaveLobby();
	}

	public bool PlayerIsInLobby(string playerId)
	{
		return true;
	}

	public void ConsumePendingJoin(bool andJoin)
	{
		if (!hasPending)
		{
			Debug.LogWarning("Attempted to consume join request but we have none pending.");
			return;
		}
		hasPending = false;
		if (andJoin && LobbyHandler != null)
		{
			LobbyHandler.RequestLobbyData(new CSteamID(pending));
		}
	}

	public bool TrySetLobbyData(string key, string value)
	{
		SteamLobbyHandler handler = LobbyHandler;
		return handler != null && MCWebSteamMatchmaking.SetLobbyData(handler.LobbySteamId, key, value);
	}

	public bool TryGetLobbyData(string lobbyId, string key, out string value)
	{
		ulong id;
		value = ulong.TryParse(lobbyId, out id) ? MCWebSteamMatchmaking.GetLobbyData(new CSteamID(id), key) : null;
		return value != null;
	}

	public void OnJoinRoomFailed(short returnCode, string message)
	{
		JoinLobbyFailed?.Invoke(returnCode, message);
	}

	public void OnFriendListUpdate(List<FriendInfo> friendList)
	{
	}

	public void OnCreatedRoom()
	{
		JoinedLobby?.Invoke();
	}

	public void OnCreateRoomFailed(short returnCode, string message)
	{
	}

	public void OnJoinedRoom()
	{
		JoinedLobby?.Invoke();
	}

	public void OnJoinRandomFailed(short returnCode, string message)
	{
	}

	public void OnLeftRoom()
	{
		LeftLobby?.Invoke();
	}
}

// Steam's lobby calls, as SteamLobbyHandler makes them (its file uses this
// class as "SteamMatchmaking", webpatch-net.mjs). The lobby is the relay room;
// its id is the room's number (MCWebNet.Lobby). Steam's callbacks go to the
// handler's own methods (Hook), from MCWebNetHost's Update.
public static class MCWebSteamMatchmaking
{
	private static Action<LobbyCreated_t> onCreated;
	private static Action<LobbyEnter_t> onEnter;
	private static Action<LobbyDataUpdate_t> onData;
	private static Action<LobbyChatMsg_t> onChat;

	private static readonly Queue<Action> callbacks = new Queue<Action>();

	private static bool creating;
	// Joining: the room a lobby data request is for, until when; then how long
	// the game has to join it (JoinLobby) before this leaves it again.
	private static int fetching;
	private static float fetchUntil;
	private static int peeked;
	private static float peekUntil;
	private static int entered;

	// How long a friend's game waits for the host's room to be up (its lobby data).
	private const float FetchSeconds = 90f;
	private const float PeekSeconds = 15f;

	private struct ChatEntry
	{
		public ulong User;
		public byte[] Data;
	}

	private static readonly Dictionary<int, ChatEntry> chat = new Dictionary<int, ChatEntry>();
	private static int chatId;

	public static void Hook(Action<LobbyCreated_t> created, Action<LobbyEnter_t> enter, Action<LobbyDataUpdate_t> data, Action<LobbyChatMsg_t> message)
	{
		onCreated = created;
		onEnter = enter;
		onData = data;
		onChat = message;
	}

	private static void Later(Action a)
	{
		callbacks.Enqueue(a);
	}

	internal static void Pump()
	{
		for (int guard = 0; guard < 64 && callbacks.Count > 0; guard++)
		{
			Action a = callbacks.Dequeue();
			try
			{
				a();
			}
			catch (Exception e)
			{
				Debug.LogError("MCWebSteamMatchmaking: " + e);
			}
		}
		float now = Time.realtimeSinceStartup;
		if (fetching != 0 && now > fetchUntil)
		{
			int lobby = fetching;
			fetching = 0;
			if (MCWebNet.Lobby == lobby && !MCWebNet.Owned)
			{
				MCWebNet.LeaveRoom();
			}
			DataUpdate(lobby, false);
		}
		if (peeked != 0 && now > peekUntil)
		{
			// The game didn't join (a version mismatch, or it was busy): leave the room.
			int lobby = peeked;
			peeked = 0;
			if (entered != lobby && MCWebNet.Lobby == lobby && !MCWebNet.Owned && !PhotonNetwork.InRoom)
			{
				MCWebNet.LeaveRoom();
			}
		}
	}

	private static void DataUpdate(int lobby, bool ok)
	{
		LobbyDataUpdate_t e = default(LobbyDataUpdate_t);
		e.m_ulSteamIDLobby = (ulong)(uint)lobby;
		e.m_ulSteamIDMember = (ulong)(uint)lobby;
		if (ok)
		{
			e.m_bSuccess = 1;
		}
		else
		{
			e.m_bSuccess = 0;
		}
		Later(delegate
		{
			onData?.Invoke(e);
		});
	}

	private static void Enter(int lobby, bool ok)
	{
		LobbyEnter_t e = default(LobbyEnter_t);
		e.m_ulSteamIDLobby = (ulong)(uint)lobby;
		if (ok)
		{
			e.m_EChatRoomEnterResponse = 1;
		}
		else
		{
			e.m_EChatRoomEnterResponse = 5;
		}
		Later(delegate
		{
			onEnter?.Invoke(e);
		});
	}

	// ---- hosting ----
	public static void CreateLobby()
	{
		if (MCWebNet.Lobby != 0)
		{
			MCWebNet.LeaveRoom();
		}
		fetching = 0;
		peeked = 0;
		entered = 0;
		creating = true;
		MCWebNet.Call("create", NetworkingUtilities.MAX_PLAYERS.ToString());
	}

	internal static void OnCreated(int lobby, string error)
	{
		if (!creating)
		{
			return;
		}
		creating = false;
		LobbyCreated_t e = default(LobbyCreated_t);
		e.m_ulSteamIDLobby = (ulong)(uint)lobby;
		e.m_eResult = lobby != 0 ? EResult.k_EResultOK : EResult.k_EResultFail;
		if (lobby == 0)
		{
			Debug.LogError("MCWebNet: no room: " + error);
			NetworkingUtilities.EnteringRoom = false;
		}
		Later(delegate
		{
			onCreated?.Invoke(e);
		});
		if (lobby != 0)
		{
			entered = lobby;
			Enter(lobby, true);
		}
	}

	// ---- joining ----
	public static bool RequestLobbyData(CSteamID lobbyId)
	{
		int lobby = (int)(uint)lobbyId.m_SteamID;
		if (lobby == 0 || !MCWebNet.Available)
		{
			return false;
		}
		if (MCWebNet.Lobby == lobby)
		{
			// Already in it (a session joined from a room's "csid").
			DataUpdate(lobby, true);
			return true;
		}
		if (MCWebNet.Lobby != 0)
		{
			if (PhotonNetwork.InRoom)
			{
				return false;
			}
			MCWebNet.LeaveRoom();
		}
		fetching = lobby;
		fetchUntil = Time.realtimeSinceStartup + FetchSeconds;
		peeked = 0;
		entered = 0;
		MCWebNet.Call("join", lobby.ToString());
		return true;
	}

	internal static void OnJoinFailed(int lobby, string error)
	{
		if (fetching == 0)
		{
			return;
		}
		int was = fetching;
		fetching = 0;
		Debug.LogError("MCWebNet: couldn't join: " + error);
		DataUpdate(was, false);
	}

	// A new copy of the lobby: the host's game is ready for friends once its
	// room is up (it sets PhotonRegion then, SteamLobbyHandler.SetLobbyData).
	internal static void OnLobby()
	{
		if (fetching != 0 && fetching == MCWebNet.Lobby && !MCWebNet.Owned && MCWebNet.Data.ContainsKey("PhotonRegion") && MCWebNet.Data.ContainsKey("PeakVersion"))
		{
			int lobby = fetching;
			fetching = 0;
			peeked = lobby;
			peekUntil = Time.realtimeSinceStartup + PeekSeconds;
			DataUpdate(lobby, true);
		}
	}

	public static void JoinLobby(CSteamID lobbyId)
	{
		int lobby = (int)(uint)lobbyId.m_SteamID;
		bool ok = lobby != 0 && MCWebNet.Lobby == lobby;
		if (ok)
		{
			entered = lobby;
			peeked = 0;
		}
		Enter(lobby, ok);
	}

	public static void LeaveLobby(CSteamID lobbyId)
	{
		int lobby = (int)(uint)lobbyId.m_SteamID;
		if (lobby != 0 && lobby == entered)
		{
			entered = 0;
		}
		if (MCWebNet.Lobby != lobby || MCWebNet.Lobby == 0)
		{
			return;
		}
		// The relay room also carries the game (PUN's room): it ends with that.
		if (PhotonNetwork.InRoom || PhotonNetwork.NetworkClientState == ClientState.Joining || PhotonNetwork.NetworkClientState == ClientState.ConnectingToGameServer)
		{
			return;
		}
		MCWebNet.LeaveRoom();
	}

	internal static void OnLeft()
	{
		creating = false;
		peeked = 0;
		entered = 0;
		chat.Clear();
		if (fetching != 0)
		{
			int was = fetching;
			fetching = 0;
			DataUpdate(was, false);
		}
	}

	// ---- lobby data: the host sets it, everyone has a copy ----
	public static string GetLobbyData(CSteamID lobbyId, string key)
	{
		string value;
		if ((int)(uint)lobbyId.m_SteamID == MCWebNet.Lobby && MCWebNet.Lobby != 0 && MCWebNet.Data.TryGetValue(key, out value))
		{
			return value;
		}
		return string.Empty;
	}

	public static bool SetLobbyData(CSteamID lobbyId, string key, string value)
	{
		if ((int)(uint)lobbyId.m_SteamID != MCWebNet.Lobby || MCWebNet.Lobby == 0 || !MCWebNet.Owned || string.IsNullOrEmpty(key))
		{
			return false;
		}
		string text = (value ?? string.Empty).Replace('\t', ' ').Replace('\n', ' ');
		MCWebNet.Data[key] = text;
		MCWebNet.Call("data", key + "\t" + text);
		return true;
	}

	public static int GetNumLobbyMembers(CSteamID lobbyId)
	{
		return (int)(uint)lobbyId.m_SteamID == MCWebNet.Lobby ? MCWebNet.Members.Count : 0;
	}

	public static CSteamID GetLobbyMemberByIndex(CSteamID lobbyId, int index)
	{
		return index >= 0 && index < MCWebNet.Members.Count ? new CSteamID((ulong)(uint)MCWebNet.Members[index]) : CSteamID.Nil;
	}

	// ---- lobby chat (SteamLobbyHandler asks the host for the room's name this way) ----
	public static bool SendLobbyChatMsg(CSteamID lobbyId, byte[] message, int length)
	{
		if ((int)(uint)lobbyId.m_SteamID != MCWebNet.Lobby || MCWebNet.Lobby == 0 || message == null)
		{
			return false;
		}
		length = Math.Max(0, Math.Min(length, message.Length));
		byte[] packet = ChatPacket(MCWebNet.Me, message, length);
		if (MCWebNet.Owned)
		{
			for (int i = 0; i < MCWebNet.Members.Count; i++)
			{
				MCWebNet.Send(MCWebNet.Members[i], 5, packet);
			}
		}
		else if (MCWebNet.Owner != 0)
		{
			MCWebNet.Send(MCWebNet.Owner, 5, packet);
		}
		else
		{
			return false;
		}
		return true;
	}

	private static byte[] ChatPacket(int sender, byte[] message, int length)
	{
		byte[] packet = new byte[length + 4];
		packet[0] = (byte)sender;
		packet[1] = (byte)(sender >> 8);
		packet[2] = (byte)(sender >> 16);
		packet[3] = (byte)(sender >> 24);
		Buffer.BlockCopy(message, 0, packet, 4, length);
		return packet;
	}

	internal static void OnChatPacket(int from, byte[] packet)
	{
		if (packet.Length < 4 || MCWebNet.Lobby == 0)
		{
			return;
		}
		int sender = packet[0] | (packet[1] << 8) | (packet[2] << 16) | (packet[3] << 24);
		if (MCWebNet.Owned)
		{
			// From a member: pass it on to the others.
			sender = from;
			byte[] onward = new byte[packet.Length];
			Buffer.BlockCopy(packet, 0, onward, 0, packet.Length);
			onward[0] = (byte)sender;
			onward[1] = (byte)(sender >> 8);
			onward[2] = (byte)(sender >> 16);
			onward[3] = (byte)(sender >> 24);
			for (int i = 0; i < MCWebNet.Members.Count; i++)
			{
				int m = MCWebNet.Members[i];
				if (m != from)
				{
					MCWebNet.Send(m, 5, onward);
				}
			}
		}
		else if (from != MCWebNet.Owner)
		{
			return;
		}
		byte[] data = new byte[packet.Length - 4];
		Buffer.BlockCopy(packet, 4, data, 0, data.Length);
		int id = ++chatId;
		chat[id] = new ChatEntry { User = (ulong)(uint)sender, Data = data };
		chat.Remove(id - 64);
		LobbyChatMsg_t e = default(LobbyChatMsg_t);
		e.m_ulSteamIDLobby = (ulong)(uint)MCWebNet.Lobby;
		e.m_ulSteamIDUser = (ulong)(uint)sender;
		e.m_iChatID = (uint)id;
		Later(delegate
		{
			onChat?.Invoke(e);
		});
	}

	public static int GetLobbyChatEntry(CSteamID lobbyId, int id, out CSteamID user, byte[] data, int size, out EChatEntryType type)
	{
		ChatEntry entry;
		user = CSteamID.Nil;
		type = EChatEntryType.k_EChatEntryTypeChatMsg;
		if (data == null || !chat.TryGetValue(id, out entry))
		{
			return 0;
		}
		user = new CSteamID(entry.User);
		int n = Math.Min(size, Math.Min(data.Length, entry.Data.Length));
		Buffer.BlockCopy(entry.Data, 0, data, 0, n);
		return n;
	}
}

// SteamUser for SteamLobbyHandler: this player's "Steam id" is its relay id.
public static class MCWebSteamUser
{
	public static CSteamID GetSteamID()
	{
		return new CSteamID((ulong)(uint)MCWebNet.Me);
	}
}
