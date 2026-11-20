using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using ExitGames.Client.Photon;
using Photon.Pun;
using Photon.Realtime;
using Portningsbolaget.Photon;
using Portningsbolaget.Platforms;
using UnityEngine;
using UnityEngine.Scripting;

// Online play in the browser (MC-Web). PEAK is a Photon (PUN 2) game with
// Steam lobbies for invites. Both are kept as the game has them; what they
// talk to is answered here instead of by Photon's and Steam's servers:
// - MCWebPhotonSocket is PUN's socket (MCWebNet.PrepareConnect makes PUN use it).
//   "mcweb-master" is the master server, answered in this game (MCWebMaster);
//   "mcweb-host" is the room the host's own game runs (MCWebRoomServer);
//   "mcweb-room" is the room on a friend's game, reached through the site.
// - The Steam lobby is a room on the MC-Web site's matchmaking relay, found by
//   its 4-letter code (play/peak-net.js, through MCWebPeakNet.jslib): the
//   host's page holds it and friends' pages link to it over WebRTC. The game's
//   own lobby code (SteamLobbyHandler) runs on it through MCWebSteamMatchmaking.
// - Voice chat is the page's (MCWebVoice): WebRTC audio between the pages.
// Packets between games, by channel:
//   0  a Photon message (friend -> host: a request; host -> friend: a reply or event)
//   4  friend -> host: leaving the room
//   5  a Steam lobby chat message: [u32 sender][message] (the host passes it on)
public static class MCWebNet
{
#if UNITY_WEBGL && !UNITY_EDITOR
	[DllImport("__Internal")] private static extern int MCWebPeakNet_Start();
	[DllImport("__Internal")] private static extern string MCWebPeakNet_Name();
	[DllImport("__Internal")] private static extern void MCWebPeakNet_Call(string op, string arg);
	[DllImport("__Internal")] private static extern int MCWebPeakNet_NextEvent(byte[] buffer, int size);
	[DllImport("__Internal")] private static extern int MCWebPeakNet_Send(int to, int reliable, int channel, byte[] data, int size);
	[DllImport("__Internal")] private static extern int MCWebPeakNet_Receive(byte[] buffer, int size, int[] info);
#else
	private static int MCWebPeakNet_Start() { return 0; }
	private static string MCWebPeakNet_Name() { return ""; }
	private static void MCWebPeakNet_Call(string op, string arg) { }
	private static int MCWebPeakNet_NextEvent(byte[] buffer, int size) { return 0; }
	private static int MCWebPeakNet_Send(int to, int reliable, int channel, byte[] data, int size) { return 0; }
	private static int MCWebPeakNet_Receive(byte[] buffer, int size, int[] info) { return -1; }
#endif

	public const string MasterAddress = "mcweb-master";
	public const string HostAddress = "mcweb-host";
	public const string RoomAddress = "mcweb-room";
	// PUN's region name for everyone (rooms are found by code, not region).
	public const string Region = "mcweb";
	public const int MaxPlayers = 4;

	private static bool started;
	private static int me;

	// This player's id on the relay (0: no page, offline only).
	public static int Me { get { return me; } }
	public static bool Available { get { return me != 0; } }
	// Online play is there when the page is: "Play" hosts a room, "Join" joins one.
	public static bool Online { get { Init(); return me != 0; } }

	// The relay room this game is in: 0 for none.
	public static int Lobby;
	public static bool Owned;
	public static int Owner;
	public static readonly List<int> Members = new List<int>();
	public static readonly Dictionary<string, string> Data = new Dictionary<string, string>();

	// The room's 4-letter code, "" when not in one.
	public static string RoomCode { get { return Lobby != 0 ? LobbyToCode(Lobby) : string.Empty; } }

	public static void Init()
	{
		if (started)
		{
			return;
		}
		started = true;
		try
		{
			me = MCWebPeakNet_Start();
		}
		catch (Exception)
		{
			me = 0;
		}
		MCWebPlatform.Online = me != 0;
		MCWebPlatform.JoinDialog = Ask;
	}

	public static void Call(string op, string arg = "")
	{
		if (me == 0)
		{
			return;
		}
		try
		{
			MCWebPeakNet_Call(op, arg ?? "");
		}
		catch (Exception)
		{
		}
	}

	public static void Send(int to, int channel, byte[] data, int length, bool reliable = true)
	{
		if (me == 0 || to == 0 || to == me)
		{
			return;
		}
		try
		{
			MCWebPeakNet_Send(to, reliable ? 1 : 0, channel, data, length);
		}
		catch (Exception)
		{
		}
	}

	public static void Send(int to, int channel, byte[] data)
	{
		Send(to, channel, data, data.Length);
	}

	// Before PUN connects (NetworkingUtilities.ConnectToNetwork, webpatch-net.mjs):
	// PUN's servers are the ones in this file, its region is "mcweb", and the
	// player's ids are the browser's (MCWebPlatform).
	public static void PrepareConnect()
	{
		Init();
		AppSettings s = PhotonNetwork.PhotonServerSettings.AppSettings;
		s.UseNameServer = false;
		s.Server = MasterAddress;
		s.Port = 0;
		s.Protocol = ConnectionProtocol.WebSocketSecure;
		s.AuthMode = AuthModeOption.Auth;
		s.AppIdRealtime = "mcweb";
		s.AppIdVoice = string.Empty;
		s.AppIdChat = string.Empty;
		s.AppIdFusion = string.Empty;
		s.FixedRegion = Region;
		s.EnableProtocolFallback = false;
		s.EnableLobbyStatistics = false;
		s.ProxyServer = string.Empty;
		LoadBalancingPeer peer = PhotonNetwork.NetworkingClient.LoadBalancingPeer;
		peer.SocketImplementationConfig[ConnectionProtocol.WebSocket] = typeof(MCWebPhotonSocket);
		peer.SocketImplementationConfig[ConnectionProtocol.WebSocketSecure] = typeof(MCWebPhotonSocket);
		PhotonNetwork.NetworkingClient.CloudRegion = Region;
		string userId = PlatformManager.Platform.UserID.ToString();
		PhotonNetwork.AuthValues = new AuthenticationValues(userId);
		try
		{
			PhotonUtility.AssignPlayerProperties();
		}
		catch (Exception e)
		{
			Debug.LogError("MCWebNet: player properties: " + e);
		}
		// The page matches voices to players by this id (Photon's UserId).
		Call("me", userId);
	}

	// PhotonNetwork.ConnectToRegion always goes through Photon's name server
	// (ns.photonengine.io): the game calls it to "swap regions" when the room it
	// joins says another region than the one it's on (or it isn't connected yet).
	// In the browser there is one region, the relay: connect to it instead.
	public static bool ConnectToRegion(string region)
	{
		if (!MCWebPeak.Web)
		{
			return PhotonNetwork.ConnectToRegion(region);
		}
		Init();
		if (me == 0)
		{
			Debug.LogError("MCWebNet: no relay on this page, can't go online");
			return false;
		}
		if (PhotonNetwork.IsConnected && PhotonNetwork.NetworkingClient.Server == ServerConnection.MasterServer)
		{
			return true;
		}
		if (PhotonNetwork.OfflineMode && !PhotonNetwork.InRoom)
		{
			PhotonNetwork.OfflineMode = false;
		}
		Debug.Log("MCWebNet: connecting to the relay (the game asked for region " + region + ")");
		PrepareConnect();
		return PhotonNetwork.ConnectUsingSettings();
	}

	// ---- the page's code box (MainMenuJoinRoomPage -> MCWebPlatform.OpenDialog) ----
	private static Action<string, DialogueResult> asking;

	private static void Ask(Action<string, DialogueResult> callback)
	{
		Init();
		if (me == 0)
		{
			callback?.Invoke(string.Empty, DialogueResult.Aborted);
			return;
		}
		asking = callback;
		Call("ask");
	}

	// The join page goes back to the main menu; the game's invite flow
	// (GameBooter -> SteamLobbyHandler) takes it from there.
	private static void Answered()
	{
		Action<string, DialogueResult> callback = asking;
		asking = null;
		callback?.Invoke(string.Empty, DialogueResult.Aborted);
	}

	// The page shows the room's code (and copies it when asked).
	public static void ShowCode(bool copy)
	{
		Call("showcode", copy ? "1" : "0");
	}

	private static byte[] eventBuffer = new byte[4096];
	private static byte[] receiveBuffer = new byte[65536];
	private static readonly int[] receiveInfo = new int[2];

	// Each frame, before PUN: what the page heard, then what came from other games.
	public static void Pump()
	{
		if (me == 0)
		{
			MCWebPhotonSocket.PumpAll();
			MCWebSteamMatchmaking.Pump();
			return;
		}
		for (int guard = 0; guard < 256; guard++)
		{
			int n;
			try
			{
				n = MCWebPeakNet_NextEvent(eventBuffer, eventBuffer.Length);
			}
			catch (Exception)
			{
				break;
			}
			if (n == 0)
			{
				break;
			}
			if (n < 0)
			{
				eventBuffer = new byte[-n + 1024];
				continue;
			}
			string text = Encoding.UTF8.GetString(eventBuffer, 0, n);
			try
			{
				OnEvent(text);
			}
			catch (Exception e)
			{
				Debug.LogError("MCWebNet event " + text + ": " + e);
			}
		}
		for (int guard = 0; guard < 4096; guard++)
		{
			int n;
			try
			{
				n = MCWebPeakNet_Receive(receiveBuffer, receiveBuffer.Length, receiveInfo);
			}
			catch (Exception)
			{
				break;
			}
			if (n == -1)
			{
				break;
			}
			if (n < -1)
			{
				receiveBuffer = new byte[-n + 1024];
				continue;
			}
			byte[] data = new byte[n];
			Buffer.BlockCopy(receiveBuffer, 0, data, 0, n);
			try
			{
				OnPacket(receiveInfo[0], receiveInfo[1], data);
			}
			catch (Exception e)
			{
				Debug.LogError("MCWebNet packet: " + e);
			}
		}
		MCWebPhotonSocket.PumpAll();
		MCWebSteamMatchmaking.Pump();
	}

	private static int ToInt(string s)
	{
		long v;
		return long.TryParse(s, out v) ? (int)(uint)v : 0;
	}

	// Events from the page: one line of tab-separated fields (a lobby copy
	// has more lines: "m<TAB>id<TAB>name" members, "d<TAB>key<TAB>value" data).
	private static void OnEvent(string text)
	{
		string[] lines = text.Split('\n');
		string[] f = lines[0].Split('\t');
		switch (f[0])
		{
		case "created":
		{
			int lobby = f.Length > 1 ? ToInt(f[1]) : 0;
			if (lobby != 0)
			{
				Lobby = lobby;
				Owned = true;
				Owner = me;
				Members.Clear();
				Members.Add(me);
				Data.Clear();
				MCWebSteamMatchmaking.OnCreated(lobby, null);
				MCWebMaster.OnCreated(true, null);
			}
			else
			{
				string error = f.Length > 2 ? f[2] : null;
				MCWebSteamMatchmaking.OnCreated(0, error);
				MCWebMaster.OnCreated(false, error);
			}
			break;
		}
		case "entered":
			if (f.Length > 2 && f[1] == "1")
			{
				Lobby = ToInt(f[2]);
				Owned = false;
				Owner = 0;
				Members.Clear();
				Data.Clear();
			}
			else
			{
				MCWebSteamMatchmaking.OnJoinFailed(f.Length > 2 ? ToInt(f[2]) : 0, f.Length > 3 ? f[3] : null);
			}
			break;
		case "lobby":
			if (f.Length > 2 && ToInt(f[1]) == Lobby && Lobby != 0)
			{
				Owner = ToInt(f[2]);
				Members.Clear();
				Data.Clear();
				for (int i = 1; i < lines.Length; i++)
				{
					string[] g = lines[i].Split('\t');
					if (g.Length > 1 && g[0] == "m")
					{
						Members.Add(ToInt(g[1]));
					}
					else if (g.Length > 1 && g[0] == "d")
					{
						Data[g[1]] = g.Length > 2 ? g[2] : string.Empty;
					}
				}
				MCWebSteamMatchmaking.OnLobby();
			}
			break;
		case "member":
			if (f.Length > 2 && f[1] == "left" && Owned)
			{
				MCWebRoomServer.MemberLeft(ToInt(f[2]));
			}
			break;
		case "left":
			RoomLost();
			break;
		case "invite":
			Answered();
			if (f.Length > 1 && ToInt(f[1]) != 0)
			{
				MCWebMatchmaking.Invite((ulong)(uint)ToInt(f[1]));
			}
			break;
		case "cancelled":
			Answered();
			break;
		}
	}

	private static void OnPacket(int from, int channel, byte[] data)
	{
		switch (channel)
		{
		case 0:
			if (Owned)
			{
				MCWebRoomServer.Receive(from, data);
			}
			else if (from == Owner)
			{
				MCWebPhotonSocket.FromHost(data);
			}
			break;
		case 4:
			if (Owned)
			{
				MCWebRoomServer.MemberLeft(from);
			}
			break;
		case 5:
			MCWebSteamMatchmaking.OnChatPacket(from, data);
			break;
		}
	}

	// Out of the relay room (the host left, or this game left it).
	private static void RoomLost()
	{
		bool wasOwned = Owned;
		Lobby = 0;
		Owned = false;
		Owner = 0;
		Members.Clear();
		Data.Clear();
		if (wasOwned)
		{
			MCWebRoomServer.End(false);
		}
		MCWebPhotonSocket.RoomLost();
		MCWebSteamMatchmaking.OnLeft();
	}

	public static void LeaveRoom()
	{
		if (Lobby == 0)
		{
			return;
		}
		if (!Owned && Owner != 0)
		{
			Send(Owner, 4, new byte[1]);
		}
		Lobby = 0;
		Owned = false;
		Owner = 0;
		Members.Clear();
		Data.Clear();
		Call("leave");
		MCWebSteamMatchmaking.OnLeft();
	}

	// A room's lobby number is its code as a number: 1 + base-23 digits (as the page has it).
	private const string CodeLetters = "ABCDEFGHJKMNPQRSTUVWXYZ";

	public static string LobbyToCode(int lobby)
	{
		long n = (long)(uint)lobby - 1;
		if (n < 0)
		{
			return string.Empty;
		}
		char[] code = new char[4];
		for (int i = 3; i >= 0; i--)
		{
			code[i] = CodeLetters[(int)(n % CodeLetters.Length)];
			n /= CodeLetters.Length;
		}
		return new string(code);
	}

	// ---- Photon messages (WebSocket form: [0xF3][type][body]); PUN 2 uses protocol 1.8 ----
	public const byte TypeInit = 1;
	public const byte TypeOperation = 2;
	public const byte TypeResponse = 3;
	public const byte TypeEvent = 4;
	public const byte TypeInternalRequest = 6;
	public const byte TypeInternalResponse = 7;

	private static readonly IProtocol protocol = new Protocol18();
	private static readonly StreamBuffer writer = new StreamBuffer(256);

	public static byte[] InitMessage()
	{
		return new byte[2] { 243, TypeInit };
	}

	// A request from a client, or null when it isn't one.
	public static OperationRequest ReadRequest(byte[] message, out byte type)
	{
		type = 0;
		if (message == null || message.Length < 3 || message[0] != 243)
		{
			return null;
		}
		type = (byte)(message[1] & 0x7F);
		if (type != TypeOperation && type != TypeInternalRequest)
		{
			return null;
		}
		StreamBuffer stream = new StreamBuffer(message);
		stream.Position = 2;
		OperationRequest op = protocol.DeserializeOperationRequest(stream);
		if (op != null && op.Parameters == null)
		{
			op.Parameters = new ParameterDictionary();
		}
		return op;
	}

	private static ParameterDictionary Table(Dictionary<byte, object> parameters)
	{
		ParameterDictionary table = new ParameterDictionary();
		if (parameters != null)
		{
			foreach (KeyValuePair<byte, object> p in parameters)
			{
				table.Add(p.Key, p.Value);
			}
		}
		return table;
	}

	public static byte[] ResponseMessage(byte opCode, short returnCode, string debugMessage, Dictionary<byte, object> parameters, byte type = TypeResponse)
	{
		writer.Position = 0;
		writer.SetLength(0L);
		writer.WriteByte(243);
		writer.WriteByte(type);
		protocol.SerializeOperationResponse(writer, new OperationResponse
		{
			OperationCode = opCode,
			ReturnCode = returnCode,
			DebugMessage = debugMessage,
			Parameters = Table(parameters)
		}, false);
		return writer.ToArray();
	}

	public static byte[] EventMessage(byte code, Dictionary<byte, object> parameters)
	{
		EventData ev = new EventData();
		ev.Code = code;
		if (parameters != null)
		{
			foreach (KeyValuePair<byte, object> p in parameters)
			{
				ev.Parameters.Add(p.Key, p.Value);
			}
		}
		writer.Position = 0;
		writer.SetLength(0L);
		writer.WriteByte(243);
		writer.WriteByte(TypeEvent);
		protocol.SerializeEventData(writer, ev, false);
		return writer.ToArray();
	}

	// The answer to the client's ping: its time, and this "server's" (ints, as TPeer reads them).
	public static byte[] PongMessage(OperationRequest ping)
	{
		object sent;
		if (!ping.Parameters.TryGetValue(1, out sent) || !(sent is int))
		{
			sent = 0;
		}
		return ResponseMessage(1, 0, null, new Dictionary<byte, object>
		{
			{ 1, sent },
			{ 2, Environment.TickCount }
		}, TypeInternalResponse);
	}

	public static object Param(OperationRequest op, byte key)
	{
		object value;
		if (op.Parameters != null && op.Parameters.TryGetValue(key, out value))
		{
			return value;
		}
		return null;
	}

	public static string ParamString(OperationRequest op, byte key, string fallback)
	{
		string s = Param(op, key) as string;
		return s ?? fallback;
	}

	public static ExitGames.Client.Photon.Hashtable ParamTable(OperationRequest op, byte key)
	{
		return Param(op, key) as ExitGames.Client.Photon.Hashtable;
	}

	public static int ParamInt(OperationRequest op, byte key, int fallback)
	{
		object v = Param(op, key);
		if (v is int)
		{
			return (int)v;
		}
		if (v is byte)
		{
			return (byte)v;
		}
		if (v is short)
		{
			return (short)v;
		}
		return fallback;
	}

	public static byte ParamByte(OperationRequest op, byte key, byte fallback)
	{
		object v = Param(op, key);
		if (v is byte)
		{
			return (byte)v;
		}
		if (v is int)
		{
			return (byte)(int)v;
		}
		return fallback;
	}

	public static bool ParamBool(OperationRequest op, byte key, bool fallback)
	{
		object v = Param(op, key);
		return v is bool ? (bool)v : fallback;
	}
}

// Runs MCWebNet.Pump before PUN's PhotonHandler each frame.
[DefaultExecutionOrder(-32000)]
public class MCWebNetHost : MonoBehaviour
{
	[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
	private static void Boot()
	{
		if (!MCWebPeak.Web)
		{
			return;
		}
		MCWebNet.Init();
		if (FindFirstObjectByType<MCWebNetHost>() != null)
		{
			return;
		}
		GameObject host = new GameObject("MCWebNet", typeof(MCWebNetHost));
		DontDestroyOnLoad(host);
	}

	private void Update()
	{
		MCWebNet.Pump();
	}

	// The page's code box takes the keyboard while it's open (SendMessage from the page).
	public void CaptureKeys(int on)
	{
#if UNITY_WEBGL && !UNITY_EDITOR
		WebGLInput.captureAllKeyboardInput = on != 0;
#endif
	}
}

// PUN's socket. Everything runs on the main thread: replies are handed
// straight to PUN's incoming queue.
[Preserve]
public class MCWebPhotonSocket : IPhotonSocket
{
	private enum Kind
	{
		Master,
		Host,
		Remote
	}

	private static readonly List<MCWebPhotonSocket> sockets = new List<MCWebPhotonSocket>();

	private Kind kind;
	private bool connecting;
	internal MCWebRoomServer.Conn conn;

	[Preserve]
	public MCWebPhotonSocket(PeerBase peerBase)
		: base(peerBase)
	{
		PollReceive = false;
	}

	public override bool Connect()
	{
		if (State != PhotonSocketState.Disconnected)
		{
			return false;
		}
		string address = peerBase.ServerAddress ?? string.Empty;
		kind = address.Contains(MCWebNet.HostAddress) ? Kind.Host : (address.Contains(MCWebNet.RoomAddress) ? Kind.Remote : Kind.Master);
		ServerAddress = address;
		State = PhotonSocketState.Connecting;
		// PUN marks the peer as connecting after this returns: connect on the next pump.
		connecting = true;
		if (!sockets.Contains(this))
		{
			sockets.Add(this);
		}
		return true;
	}

	public static void PumpAll()
	{
		for (int i = 0; i < sockets.Count; i++)
		{
			MCWebPhotonSocket s = sockets[i];
			if (s.connecting)
			{
				s.connecting = false;
				s.Open();
			}
		}
	}

	private void Open()
	{
		bool ok;
		switch (kind)
		{
		case Kind.Host:
			conn = MCWebRoomServer.ConnectLocal(this);
			ok = conn != null;
			break;
		case Kind.Remote:
			ok = MCWebNet.Lobby != 0 && !MCWebNet.Owned && MCWebNet.Owner != 0;
			break;
		default:
			ok = MCWebNet.Available;
			MCWebMaster.Connected(this);
			break;
		}
		if (!ok)
		{
			HandleException(StatusCode.ExceptionOnConnect);
			return;
		}
		State = PhotonSocketState.Connected;
		peerBase.OnConnect();
		Deliver(MCWebNet.InitMessage());
	}

	public override bool Disconnect()
	{
		if (State == PhotonSocketState.Disconnected)
		{
			return false;
		}
		bool wasOpen = State == PhotonSocketState.Connected || State == PhotonSocketState.Disconnecting;
		State = PhotonSocketState.Disconnected;
		connecting = false;
		sockets.Remove(this);
		switch (kind)
		{
		case Kind.Host:
			if (conn != null)
			{
				MCWebRoomServer.LocalGone(conn);
				conn = null;
			}
			break;
		case Kind.Remote:
			if (wasOpen)
			{
				MCWebNet.LeaveRoom();
			}
			break;
		default:
			MCWebMaster.Disconnected(this);
			break;
		}
		return true;
	}

	public override PhotonSocketError Send(byte[] data, int length)
	{
		if (State != PhotonSocketState.Connected)
		{
			return PhotonSocketError.Skipped;
		}
		switch (kind)
		{
		case Kind.Remote:
			MCWebNet.Send(MCWebNet.Owner, 0, data, length);
			break;
		default:
		{
			// TPeer reuses its buffer.
			byte[] copy = new byte[length];
			Buffer.BlockCopy(data, 0, copy, 0, length);
			if (kind == Kind.Host)
			{
				MCWebRoomServer.Receive(conn, copy);
			}
			else
			{
				MCWebMaster.Receive(this, copy);
			}
			break;
		}
		}
		return PhotonSocketError.Success;
	}

	public override PhotonSocketError Receive(out byte[] data)
	{
		data = null;
		return PhotonSocketError.NoData;
	}

	internal void Deliver(byte[] message)
	{
		if (State == PhotonSocketState.Connected)
		{
			HandleReceivedDatagram(message, message.Length, false);
		}
	}

	internal static void FromHost(byte[] message)
	{
		for (int i = 0; i < sockets.Count; i++)
		{
			if (sockets[i].kind == Kind.Remote)
			{
				sockets[i].Deliver(message);
			}
		}
	}

	// The friend's room is gone: PUN hears the server dropped it.
	internal static void RoomLost()
	{
		for (int i = sockets.Count - 1; i >= 0; i--)
		{
			MCWebPhotonSocket s = sockets[i];
			if (s.kind == Kind.Remote && s.State == PhotonSocketState.Connected)
			{
				s.HandleException(StatusCode.DisconnectByServerLogic);
			}
		}
	}

	internal void Lost()
	{
		if (State == PhotonSocketState.Connected)
		{
			HandleException(StatusCode.DisconnectByServerLogic);
		}
	}
}

// Photon's master server, answered in this game. Hosting: the relay room is
// made first (the game's Steam lobby, MCWebSteamMatchmaking), so CreateGame
// sends PUN to this game's own room server. Joining: the game has the room's
// name from the host (the lobby's RoomID message), so JoinGame sends PUN to
// the friend's game through the relay room.
public static class MCWebMaster
{
	private static MCWebPhotonSocket socket;
	private static OperationRequest creating;

	internal static void Connected(MCWebPhotonSocket s)
	{
		socket = s;
	}

	internal static void Disconnected(MCWebPhotonSocket s)
	{
		if (socket == s)
		{
			socket = null;
			creating = null;
		}
	}

	private static void Reply(byte opCode, short returnCode, string message, Dictionary<byte, object> parameters)
	{
		if (socket != null)
		{
			socket.Deliver(MCWebNet.ResponseMessage(opCode, returnCode, message, parameters));
		}
	}

	internal static void Receive(MCWebPhotonSocket s, byte[] message)
	{
		byte type;
		OperationRequest op = MCWebNet.ReadRequest(message, out type);
		if (op == null)
		{
			return;
		}
		if (type == MCWebNet.TypeInternalRequest)
		{
			if (op.OperationCode == 1)
			{
				s.Deliver(MCWebNet.PongMessage(op));
			}
			return;
		}
		socket = s;
		switch (op.OperationCode)
		{
		case 229: // JoinLobby: no listed rooms here
			Reply(229, 0, null, null);
			s.Deliver(MCWebNet.EventMessage(230, new Dictionary<byte, object> { { 222, new ExitGames.Client.Photon.Hashtable() } }));
			break;
		case 227: // CreateGame
			if (!MCWebNet.Available)
			{
				Reply(227, 32766, "Online play needs the MC-Web game page.", null);
				break;
			}
			if (MCWebNet.Lobby != 0 && !MCWebNet.Owned)
			{
				MCWebNet.LeaveRoom();
			}
			creating = op;
			if (MCWebNet.Lobby != 0 && MCWebNet.Owned && !MCWebRoomServer.Open)
			{
				OnCreated(true, null);
			}
			else
			{
				if (MCWebNet.Owned)
				{
					MCWebNet.LeaveRoom();
				}
				MCWebNet.Call("create", MCWebNet.MaxPlayers.ToString());
			}
			break;
		case 226: // JoinGame: the friend's room this game is in on the relay
			if (MCWebNet.Lobby != 0 && !MCWebNet.Owned && MCWebNet.Owner != 0)
			{
				Reply(226, 0, null, new Dictionary<byte, object>
				{
					{ 255, MCWebNet.ParamString(op, 255, "MC-Web") },
					{ 230, MCWebNet.RoomAddress }
				});
			}
			else
			{
				Reply(226, 32758, "Game does not exist", null);
			}
			break;
		case 225: // JoinRandomGame: rooms are joined by code only
			Reply(225, 32760, "No match found", null);
			break;
		case 217: // GetGameList
			Reply(217, 0, null, new Dictionary<byte, object> { { 222, new ExitGames.Client.Photon.Hashtable() } });
			break;
		case 222: // FindFriends: nobody is on Photon
		{
			string[] names = MCWebNet.Param(op, 1) as string[] ?? new string[0];
			string[] rooms = new string[names.Length];
			for (int i = 0; i < rooms.Length; i++)
			{
				rooms[i] = string.Empty;
			}
			Reply(222, 0, null, new Dictionary<byte, object>
			{
				{ 1, new bool[names.Length] },
				{ 2, rooms }
			});
			break;
		}
		case 230: // Authenticate
			Reply(230, 0, null, null);
			break;
		default: // Settings, LeaveLobby, ...
			Reply(op.OperationCode, 0, null, null);
			break;
		}
	}

	// ---- from the page ----
	internal static void OnCreated(bool ok, string error)
	{
		OperationRequest op = creating;
		creating = null;
		if (op == null)
		{
			return;
		}
		if (!ok)
		{
			Reply(227, 32766, string.IsNullOrEmpty(error) ? "Couldn't make an online room. Try again." : error, null);
			return;
		}
		Reply(227, 0, null, new Dictionary<byte, object>
		{
			{ 255, MCWebNet.ParamString(op, 255, "MC-Web") },
			{ 230, MCWebNet.HostAddress }
		});
	}
}
