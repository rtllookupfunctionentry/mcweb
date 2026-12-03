using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using ExitGames.Client.Photon;
using UnityEngine;
using UnityEngine.Scripting;
using Hashtable = ExitGames.Client.Photon.Hashtable;

// Online play in the browser (MC-Web). The game is a Photon (PUN) game: its
// Photon client is kept as it is, and what it talks to is answered here
// instead of by Photon's cloud servers:
// - MCWebPhotonSocket is the client's socket (webpatch.mjs makes PUN use it).
//   "mcweb-master" is the master server, answered in this game (MCWebMaster);
//   "mcweb-host" is the room the host's own game runs (MCWebRoomServer);
//   "mcweb-room" is the room on a friend's game, reached through the site.
// - A game's room is a room on the MC-Web site's matchmaking relay, found by
//   its 4-letter invite code (play/e2-net.js, through MCWebNet.jslib): the
//   host's page holds it and friends' pages link to it over WebRTC. Photon's
//   messages go between the friends' games and the host's game unchanged.
// Packets between games, by channel:
//   0  a Photon message (friend -> host: a request; host -> friend: a reply or event)
//   1  friend -> host: what is the room? (its name and lobby properties)
//   2  host -> friend: the answer, a Photon-serialized Hashtable {0: name, 1: properties, 2: error}
//   4  friend -> host: leaving the room
public static class MCWebNet
{
#if UNITY_WEBGL && !UNITY_EDITOR
	[DllImport("__Internal")] private static extern int MCWebE2_Start();
	[DllImport("__Internal")] private static extern string MCWebE2_Name();
	[DllImport("__Internal")] private static extern void MCWebE2_Call(string op, string arg);
	[DllImport("__Internal")] private static extern int MCWebE2_NextEvent(byte[] buffer, int size);
	[DllImport("__Internal")] private static extern int MCWebE2_Send(int to, int reliable, int channel, byte[] data, int size);
	[DllImport("__Internal")] private static extern int MCWebE2_Receive(byte[] buffer, int size, int[] info);
#else
	private static int MCWebE2_Start() { return 0; }
	private static string MCWebE2_Name() { return ""; }
	private static void MCWebE2_Call(string op, string arg) { }
	private static int MCWebE2_NextEvent(byte[] buffer, int size) { return 0; }
	private static int MCWebE2_Send(int to, int reliable, int channel, byte[] data, int size) { return 0; }
	private static int MCWebE2_Receive(byte[] buffer, int size, int[] info) { return -1; }
#endif

	public const string MasterAddress = "mcweb-master";
	public const string HostAddress = "mcweb-host";
	public const string RoomAddress = "mcweb-room";
	public const int MaxPlayers = 4;

	private static bool started;
	private static int me;

	// This player's id on the relay (0: no page, offline only).
	public static int Me { get { return me; } }
	public static bool Available { get { return me != 0; } }

	// The relay room this game is in: 0 for none.
	public static int Lobby;
	public static bool Owned;
	public static int Owner;

	public static void Init()
	{
		if (started)
		{
			return;
		}
		started = true;
		try
		{
			me = MCWebE2_Start();
			if (me != 0)
			{
				string name = MCWebE2_Name();
				if (!string.IsNullOrEmpty(name))
				{
					MCWebPlatform.PlayerName = name;
				}
			}
		}
		catch (Exception)
		{
			me = 0;
		}
	}

	public static void Call(string op, string arg = "")
	{
		if (me == 0)
		{
			return;
		}
		try
		{
			MCWebE2_Call(op, arg ?? "");
		}
		catch (Exception)
		{
		}
	}

	public static void Send(int to, int channel, byte[] data, int length)
	{
		if (me == 0 || to == 0)
		{
			return;
		}
		try
		{
			MCWebE2_Send(to, 1, channel, data, length);
		}
		catch (Exception)
		{
		}
	}

	public static void Send(int to, int channel, byte[] data)
	{
		Send(to, channel, data, data.Length);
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
			return;
		}
		for (int guard = 0; guard < 256; guard++)
		{
			int n;
			try
			{
				n = MCWebE2_NextEvent(eventBuffer, eventBuffer.Length);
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
				n = MCWebE2_Receive(receiveBuffer, receiveBuffer.Length, receiveInfo);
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
	}

	private static int ToInt(string s)
	{
		long v;
		return long.TryParse(s, out v) ? (int)(uint)v : 0;
	}

	private static void OnEvent(string text)
	{
		int nl = text.IndexOf('\n');
		string[] f = (nl < 0 ? text : text.Substring(0, nl)).Split('\t');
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
				MCWebMaster.OnCreated(true, null);
			}
			else
			{
				MCWebMaster.OnCreated(false, f.Length > 2 ? f[2] : null);
			}
			break;
		}
		case "entered":
			if (f.Length > 2 && f[1] == "1")
			{
				Lobby = ToInt(f[2]);
				Owned = false;
				Owner = 0;
			}
			else
			{
				MCWebMaster.OnJoinFailed(f.Length > 3 ? f[3] : null);
			}
			break;
		case "lobby":
			if (f.Length > 2)
			{
				Lobby = ToInt(f[1]);
				Owner = ToInt(f[2]);
				if (!Owned)
				{
					MCWebMaster.OnInRoom();
				}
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
			MCWebMaster.OnJoinFailed("The host left.");
			break;
		case "cancelled":
			MCWebMaster.OnJoinFailed(null);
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
		case 1:
			if (Owned)
			{
				MCWebRoomServer.InfoRequest(from);
			}
			break;
		case 2:
			if (!Owned && from == Owner)
			{
				MCWebMaster.OnInfo(data);
			}
			break;
		case 4:
			if (Owned)
			{
				MCWebRoomServer.MemberLeft(from);
			}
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
		if (wasOwned)
		{
			MCWebRoomServer.End(false);
		}
		MCWebPhotonSocket.RoomLost();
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
		Call("leave");
	}

	// ---- Photon messages (WebSocket form: [0xF3][type][body]) ----
	public const byte TypeInit = 1;
	public const byte TypeOperation = 2;
	public const byte TypeResponse = 3;
	public const byte TypeEvent = 4;
	public const byte TypeInternalRequest = 6;
	public const byte TypeInternalResponse = 7;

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
		stream.Seek(2L, System.IO.SeekOrigin.Begin);
		return Protocol.ProtocolDefault.DeserializeOperationRequest(stream);
	}

	public static byte[] ResponseMessage(byte opCode, short returnCode, string debugMessage, Dictionary<byte, object> parameters, byte type = TypeResponse)
	{
		writer.Position = 0L;
		writer.SetLength(0L);
		writer.WriteByte(243);
		writer.WriteByte(type);
		Protocol.ProtocolDefault.SerializeOperationResponse(writer, new OperationResponse
		{
			OperationCode = opCode,
			ReturnCode = returnCode,
			DebugMessage = debugMessage,
			Parameters = parameters ?? new Dictionary<byte, object>()
		}, false);
		return writer.ToArray();
	}

	public static byte[] EventMessage(byte code, Dictionary<byte, object> parameters)
	{
		writer.Position = 0L;
		writer.SetLength(0L);
		writer.WriteByte(243);
		writer.WriteByte(TypeEvent);
		Protocol.ProtocolDefault.SerializeEventData(writer, new EventData
		{
			Code = code,
			Parameters = parameters
		}, false);
		return writer.ToArray();
	}

	// The answer to the client's ping (its time, and this "server's").
	public static byte[] PongMessage(OperationRequest ping)
	{
		object sent;
		ping.Parameters.TryGetValue(1, out sent);
		return ResponseMessage(1, 0, null, new Dictionary<byte, object>
		{
			{ 1, sent ?? 0 },
			{ 2, SupportClass.GetTickCount() }
		}, TypeInternalResponse);
	}

	public static T Param<T>(OperationRequest op, byte key, T fallback)
	{
		object value;
		if (op.Parameters != null && op.Parameters.TryGetValue(key, out value) && value is T)
		{
			return (T)value;
		}
		return fallback;
	}
}

// Runs MCWebNet.Pump before PUN's PhotonHandler each frame.
[DefaultExecutionOrder(-32000)]
public class MCWebNetHost : MonoBehaviour
{
	// Speed: the game (and PUN) log a lot, and in the browser each line is a
	// trip to the console. Errors still show; ?logs=1 on the page shows all.
	[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
	private static void Quiet()
	{
		string url = Application.absoluteURL ?? string.Empty;
		if (!url.Contains("logs=1"))
		{
			Debug.unityLogger.filterLogType = LogType.Error;
		}
	}

	[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
	private static void Boot()
	{
		MCWebNet.Init();
		if (FindObjectOfType<MCWebNetHost>() != null)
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

	// The page's code box takes the keyboard while it's open.
	public void CaptureKeys(int on)
	{
#if UNITY_WEBGL && !UNITY_EDITOR
		WebGLInput.captureAllKeyboardInput = on != 0;
#endif
	}
}

// PUN's socket (PhotonPeer.SocketImplementationConfig, set in
// NetworkingPeer.SetupProtocol by webpatch.mjs). Everything runs on the main
// thread: replies are handed straight to PUN's incoming queue.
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
		Protocol = ConnectionProtocol.WebSocketSecure;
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
		sockets.Add(this);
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
				s.HandleException(StatusCode.DisconnectByServer);
			}
		}
	}

	internal void Lost()
	{
		if (State == PhotonSocketState.Connected)
		{
			HandleException(StatusCode.DisconnectByServer);
		}
	}
}

// Photon's master server, answered in this game. Hosting makes a relay room
// (its code is the invite); joining asks the player for a friend's code and
// asks that friend's game what its room is.
public static class MCWebMaster
{
	private static MCWebPhotonSocket socket;
	private static OperationRequest creating;
	private static readonly List<OperationRequest> waiting = new List<OperationRequest>();
	private static bool asking;

	// The friend's room this game is in (relay), once its game has said what it is.
	private static string roomName;
	private static Hashtable roomListing;
	private static string roomError;
	private static bool infoAsked;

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
			waiting.Clear();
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
		case 229: // JoinLobby
			Reply(229, 0, null, null);
			if (KnowsRoom())
			{
				s.Deliver(MCWebNet.EventMessage(230, new Dictionary<byte, object> { { 222, ListOfRooms() } }));
			}
			break;
		case 227: // CreateGame: a relay room first
			if (!MCWebNet.Available)
			{
				Reply(227, 32766, "Online play needs the MC-Web game page.", null);
				break;
			}
			if (MCWebNet.Lobby != 0 && !MCWebNet.Owned)
			{
				MCWebNet.LeaveRoom();
				ForgetRoom();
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
		case 225: // JoinRandomGame
		case 226: // JoinGame
		case 217: // GetGameList
			if (!MCWebNet.Available)
			{
				Answer(op, false);
				break;
			}
			if (MCWebNet.Owned)
			{
				MCWebNet.LeaveRoom();
			}
			if (KnowsRoom())
			{
				Answer(op, true);
				break;
			}
			waiting.Add(op);
			if (MCWebNet.Lobby != 0 && MCWebNet.Owner != 0)
			{
				AskHost();
			}
			else if (!asking && MCWebNet.Lobby == 0)
			{
				asking = true;
				MCWebNet.Call("ask");
			}
			break;
		case 222: // FindFriends: nobody is on Photon
		{
			string[] names = MCWebNet.Param<string[]>(op, 1, new string[0]);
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
		default: // Authenticate, Settings, LeaveLobby, ...
			Reply(op.OperationCode, 0, null, null);
			break;
		}
	}

	private static bool KnowsRoom()
	{
		return MCWebNet.Lobby != 0 && !MCWebNet.Owned && roomName != null;
	}

	private static Hashtable ListOfRooms()
	{
		Hashtable rooms = new Hashtable();
		if (KnowsRoom())
		{
			rooms[roomName] = roomListing ?? new Hashtable();
		}
		return rooms;
	}

	private static void Answer(OperationRequest op, bool found)
	{
		switch (op.OperationCode)
		{
		case 217:
			Reply(217, 0, null, new Dictionary<byte, object> { { 222, ListOfRooms() } });
			break;
		case 225:
			if (found)
			{
				Reply(225, 0, null, new Dictionary<byte, object>
				{
					{ 255, roomName },
					{ 230, MCWebNet.RoomAddress }
				});
			}
			else
			{
				Reply(225, 32760, roomError ?? "No match found", null);
			}
			break;
		case 226:
			if (found)
			{
				Reply(226, 0, null, new Dictionary<byte, object>
				{
					{ 255, roomName },
					{ 230, MCWebNet.RoomAddress }
				});
			}
			else
			{
				Reply(226, 32758, roomError ?? "Game does not exist", null);
			}
			break;
		}
	}

	private static void AnswerAll(bool found)
	{
		asking = false;
		OperationRequest[] all = waiting.ToArray();
		waiting.Clear();
		foreach (OperationRequest op in all)
		{
			Answer(op, found);
		}
	}

	private static void ForgetRoom()
	{
		roomName = null;
		roomListing = null;
		infoAsked = false;
	}

	private static void AskHost()
	{
		if (infoAsked)
		{
			return;
		}
		infoAsked = true;
		MCWebNet.Send(MCWebNet.Owner, 1, new byte[1]);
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
			{ 255, MCWebNet.Param<string>(op, 255, "MC-Web") },
			{ 230, MCWebNet.HostAddress }
		});
	}

	internal static void OnInRoom()
	{
		ForgetRoom();
		roomError = null;
		if (waiting.Count > 0)
		{
			AskHost();
		}
	}

	internal static void OnInfo(byte[] data)
	{
		Hashtable info = null;
		try
		{
			info = Protocol.Deserialize(data) as Hashtable;
		}
		catch (Exception)
		{
		}
		infoAsked = false;
		string name = info != null ? info[(byte)0] as string : null;
		if (name == null)
		{
			roomError = (info != null ? info[(byte)2] as string : null) ?? "That room isn't taking players right now.";
			MCWebNet.LeaveRoom();
			ForgetRoom();
			AnswerAll(false);
			return;
		}
		roomName = name;
		roomListing = info[(byte)1] as Hashtable;
		roomError = null;
		AnswerAll(true);
	}

	internal static void OnJoinFailed(string error)
	{
		ForgetRoom();
		roomError = string.IsNullOrEmpty(error) ? null : error;
		AnswerAll(false);
	}
}

// The room, run in the host's game: what Photon's game server does for a
// room (players, properties, events and the event cache). Actor 1 is the
// host's own game, which is also PUN's master client.
public static class MCWebRoomServer
{
	public class Conn
	{
		public int Member;
		public MCWebPhotonSocket Local;
		public Actor Actor;

		public void Send(byte[] message)
		{
			if (Local != null)
			{
				Local.Deliver(message);
			}
			else
			{
				MCWebNet.Send(Member, 0, message);
			}
		}
	}

	public class Actor
	{
		public int Nr;
		public Hashtable Props = new Hashtable();
		public Conn Conn;
		public readonly HashSet<byte> Groups = new HashSet<byte>();
		public bool AllGroups;
	}

	private class Cached
	{
		public byte Code;
		public object Data;
		public int Sender;
		public bool Global;
	}

	private static Conn local;
	private static readonly Dictionary<int, Conn> remote = new Dictionary<int, Conn>();
	private static readonly List<int> waitingInfo = new List<int>();

	private static bool open;
	private static string name;
	private static Hashtable props;
	private static bool cleanupOnLeave;
	private static int lastNr;
	private static readonly List<Actor> actors = new List<Actor>();
	private static readonly List<Cached> cache = new List<Cached>();

	public static bool Open { get { return open; } }

	internal static Conn ConnectLocal(MCWebPhotonSocket socket)
	{
		if (!MCWebNet.Owned)
		{
			return null;
		}
		local = new Conn { Member = MCWebNet.Me, Local = socket };
		return local;
	}

	internal static void LocalGone(Conn conn)
	{
		if (conn == local)
		{
			if (conn.Actor != null)
			{
				RemoveActor(conn);
			}
			local = null;
			// The host's game left its room before entering it: give the code back.
			if (!open && MCWebNet.Owned)
			{
				MCWebNet.LeaveRoom();
			}
		}
	}

	internal static void Receive(int member, byte[] message)
	{
		Conn conn;
		if (!remote.TryGetValue(member, out conn))
		{
			conn = new Conn { Member = member };
			remote[member] = conn;
		}
		Receive(conn, message);
	}

	internal static void MemberLeft(int member)
	{
		Conn conn;
		if (remote.TryGetValue(member, out conn))
		{
			remote.Remove(member);
			if (conn.Actor != null)
			{
				RemoveActor(conn);
			}
		}
		waitingInfo.Remove(member);
	}

	internal static void InfoRequest(int member)
	{
		if (open)
		{
			SendInfo(member);
		}
		else if (!waitingInfo.Contains(member))
		{
			waitingInfo.Add(member);
		}
	}

	private static void SendInfo(int member)
	{
		Hashtable info = new Hashtable();
		if (!open)
		{
			info[(byte)2] = "That room has closed.";
		}
		else if (!IsOpen())
		{
			info[(byte)2] = "That room isn't taking players right now.";
		}
		else if (IsFull())
		{
			info[(byte)2] = "That room is full.";
		}
		else
		{
			info[(byte)0] = name;
			info[(byte)1] = Listing();
		}
		MCWebNet.Send(member, 2, Protocol.Serialize(info));
	}

	// The properties a lobby shows for the room.
	private static Hashtable Listing()
	{
		Hashtable listing = new Hashtable();
		foreach (System.Collections.DictionaryEntry p in props)
		{
			if (p.Key is string || (p.Key is byte && ((byte)p.Key == 253 || (byte)p.Key == 254 || (byte)p.Key == 255)))
			{
				listing[p.Key] = p.Value;
			}
		}
		listing[(byte)252] = (byte)actors.Count;
		return listing;
	}

	private static bool IsOpen()
	{
		object v = props[(byte)253];
		return !(v is bool) || (bool)v;
	}

	private static int MaxPlayers()
	{
		object v = props[(byte)255];
		int max = v is byte ? (byte)v : (v is int ? (int)v : 0);
		return max <= 0 || max > MCWebNet.MaxPlayers ? MCWebNet.MaxPlayers : max;
	}

	private static bool IsFull()
	{
		return actors.Count >= MaxPlayers();
	}

	private static int MasterNr()
	{
		object v = props[(byte)248];
		if (v is int && FindActor((int)v) != null)
		{
			return (int)v;
		}
		return actors.Count > 0 ? actors[0].Nr : 0;
	}

	private static Actor FindActor(int nr)
	{
		for (int i = 0; i < actors.Count; i++)
		{
			if (actors[i].Nr == nr)
			{
				return actors[i];
			}
		}
		return null;
	}

	private static int[] ActorList()
	{
		int[] list = new int[actors.Count];
		for (int i = 0; i < list.Length; i++)
		{
			list[i] = actors[i].Nr;
		}
		return list;
	}

	private static Hashtable AllActorProps()
	{
		Hashtable all = new Hashtable();
		for (int i = 0; i < actors.Count; i++)
		{
			all[actors[i].Nr] = actors[i].Props;
		}
		return all;
	}

	private static void Reply(Conn conn, byte opCode, short returnCode, string message, Dictionary<byte, object> parameters)
	{
		conn.Send(MCWebNet.ResponseMessage(opCode, returnCode, message, parameters));
	}

	internal static void Receive(Conn conn, byte[] message)
	{
		if (conn == null)
		{
			return;
		}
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
				conn.Send(MCWebNet.PongMessage(op));
			}
			return;
		}
		if (op.Parameters == null)
		{
			op.Parameters = new Dictionary<byte, object>();
		}
		switch (op.OperationCode)
		{
		case 227:
			Create(conn, op);
			break;
		case 226:
		case 225:
			Join(conn, op);
			break;
		case 253:
			if (conn.Actor != null)
			{
				RaiseEvent(conn, op);
			}
			break;
		case 252:
			SetProperties(conn, op);
			break;
		case 251:
			Reply(conn, 251, 0, null, new Dictionary<byte, object>
			{
				{ 249, AllActorProps() },
				{ 248, props ?? new Hashtable() }
			});
			break;
		case 248:
			ChangeGroups(conn, op);
			break;
		case 254:
			Reply(conn, 254, 0, null, null);
			if (conn.Actor != null)
			{
				RemoveActor(conn);
			}
			break;
		default: // Authenticate, ...
			Reply(conn, op.OperationCode, 0, null, null);
			break;
		}
	}

	private static void Create(Conn conn, OperationRequest op)
	{
		if (conn != local || open)
		{
			Reply(conn, 227, 32766, "A game with the specified id already exist.", null);
			return;
		}
		open = true;
		name = MCWebNet.Param<string>(op, 255, "MC-Web");
		props = MCWebNet.Param<Hashtable>(op, 248, null) ?? new Hashtable();
		cleanupOnLeave = MCWebNet.Param<bool>(op, 241, props[(byte)249] is bool && (bool)props[(byte)249]);
		lastNr = 0;
		actors.Clear();
		cache.Clear();
		Enter(conn, op, 227);
		MCWebNet.Call("limit", MaxPlayers().ToString());
		int[] waiters = waitingInfo.ToArray();
		waitingInfo.Clear();
		foreach (int member in waiters)
		{
			SendInfo(member);
		}
	}

	private static void Join(Conn conn, OperationRequest op)
	{
		if (!open || conn.Actor != null)
		{
			Reply(conn, op.OperationCode, 32758, "Game does not exist", null);
			return;
		}
		if (!IsOpen())
		{
			Reply(conn, op.OperationCode, 32764, "Game closed", null);
			return;
		}
		if (IsFull())
		{
			Reply(conn, op.OperationCode, 32765, "Game full", null);
			return;
		}
		Enter(conn, op, op.OperationCode);
	}

	private static void Enter(Conn conn, OperationRequest op, byte opCode)
	{
		Actor actor = new Actor
		{
			Nr = ++lastNr,
			Conn = conn,
			Props = MCWebNet.Param<Hashtable>(op, 249, null) ?? new Hashtable()
		};
		actors.Add(actor);
		conn.Actor = actor;
		int[] list = ActorList();
		Reply(conn, opCode, 0, null, new Dictionary<byte, object>
		{
			{ 254, actor.Nr },
			{ 249, AllActorProps() },
			{ 248, props },
			{ 252, list }
		});
		byte[] joined = MCWebNet.EventMessage(255, new Dictionary<byte, object>
		{
			{ 254, actor.Nr },
			{ 249, actor.Props },
			{ 252, list }
		});
		for (int i = 0; i < actors.Count; i++)
		{
			actors[i].Conn.Send(joined);
		}
		// What was sent before this player came, in order.
		for (int i = 0; i < cache.Count; i++)
		{
			conn.Send(CachedMessage(cache[i]));
		}
	}

	private static byte[] CachedMessage(Cached c)
	{
		Dictionary<byte, object> p = new Dictionary<byte, object>(2);
		if (c.Data != null)
		{
			p[245] = c.Data;
		}
		p[254] = c.Sender;
		return MCWebNet.EventMessage(c.Code, p);
	}

	private static void RemoveActor(Conn conn)
	{
		Actor actor = conn.Actor;
		conn.Actor = null;
		if (actor == null || !actors.Remove(actor))
		{
			return;
		}
		if (cleanupOnLeave)
		{
			cache.RemoveAll((Cached c) => !c.Global && c.Sender == actor.Nr);
		}
		byte[] left = MCWebNet.EventMessage(254, new Dictionary<byte, object>
		{
			{ 254, actor.Nr },
			{ 252, ActorList() }
		});
		for (int i = 0; i < actors.Count; i++)
		{
			actors[i].Conn.Send(left);
		}
		if (conn == local)
		{
			End(true);
		}
	}

	// The room is over: the host's game left it (or lost the relay room).
	internal static void End(bool leaveRelay)
	{
		bool was = open;
		open = false;
		actors.Clear();
		cache.Clear();
		props = null;
		foreach (Conn c in remote.Values)
		{
			c.Actor = null;
		}
		remote.Clear();
		waitingInfo.Clear();
		if (local != null)
		{
			local.Actor = null;
		}
		if (leaveRelay && MCWebNet.Owned)
		{
			MCWebNet.LeaveRoom();
		}
		else if (!leaveRelay && was && local != null)
		{
			local.Local.Lost();
		}
	}

	private static void RaiseEvent(Conn conn, OperationRequest op)
	{
		byte code = MCWebNet.Param<byte>(op, 244, 0);
		object data;
		op.Parameters.TryGetValue(245, out data);
		byte caching = MCWebNet.Param<byte>(op, 247, 0);
		byte receivers = MCWebNet.Param<byte>(op, 246, 0);
		byte group = MCWebNet.Param<byte>(op, 240, 0);
		int[] targets = MCWebNet.Param<int[]>(op, 252, null);
		int sender = conn.Actor.Nr;
		switch (caching)
		{
		case 6: // RemoveFromRoomCache
		{
			Hashtable filter = data as Hashtable;
			cache.RemoveAll((Cached c) => (code == 0 || c.Code == code) && (targets == null || Array.IndexOf(targets, c.Sender) >= 0) && Matches(c.Data, filter));
			return;
		}
		case 7: // RemoveFromRoomCacheForActorsLeft
			cache.RemoveAll((Cached c) => !c.Global && FindActor(c.Sender) == null);
			return;
		case 4: // AddToRoomCache
		case 5: // AddToRoomCacheGlobal
			cache.Add(new Cached
			{
				Code = code,
				Data = data,
				Sender = sender,
				Global = caching == 5
			});
			break;
		}
		Dictionary<byte, object> p = new Dictionary<byte, object>(2);
		if (data != null)
		{
			p[245] = data;
		}
		p[254] = sender;
		byte[] message = null;
		int master = receivers == 2 ? MasterNr() : 0;
		for (int i = 0; i < actors.Count; i++)
		{
			Actor a = actors[i];
			bool to = targets != null ? Array.IndexOf(targets, a.Nr) >= 0 : (receivers == 1 || (receivers == 2 ? a.Nr == master : a.Nr != sender));
			if (to && group != 0 && !a.AllGroups && !a.Groups.Contains(group))
			{
				to = false;
			}
			if (to)
			{
				message = message ?? MCWebNet.EventMessage(code, p);
				a.Conn.Send(message);
			}
		}
	}

	private static bool Matches(object data, Hashtable filter)
	{
		if (filter == null)
		{
			return true;
		}
		Hashtable h = data as Hashtable;
		if (h == null)
		{
			return false;
		}
		foreach (System.Collections.DictionaryEntry f in filter)
		{
			if (!h.ContainsKey(f.Key) || !object.Equals(h[f.Key], f.Value))
			{
				return false;
			}
		}
		return true;
	}

	private static void SetProperties(Conn conn, OperationRequest op)
	{
		Hashtable changes = MCWebNet.Param<Hashtable>(op, 251, null);
		int target = MCWebNet.Param<int>(op, 254, 0);
		Hashtable expected = MCWebNet.Param<Hashtable>(op, 231, null);
		Hashtable dest = !open ? null : (target == 0 ? props : FindActor(target)?.Props);
		if (changes == null || dest == null)
		{
			Reply(conn, 252, -2, "Invalid operation", null);
			return;
		}
		if (expected != null)
		{
			foreach (System.Collections.DictionaryEntry e in expected)
			{
				if (!object.Equals(dest[e.Key], e.Value))
				{
					Reply(conn, 252, -2, "CAS update failed: property not found or value differs", null);
					return;
				}
			}
		}
		foreach (System.Collections.DictionaryEntry c in changes)
		{
			if (c.Value == null)
			{
				dest.Remove(c.Key);
			}
			else
			{
				dest[c.Key] = c.Value;
			}
		}
		Reply(conn, 252, 0, null, null);
		if (conn.Actor == null)
		{
			return;
		}
		byte[] message = MCWebNet.EventMessage(253, new Dictionary<byte, object>
		{
			{ 253, target },
			{ 251, changes },
			{ 254, conn.Actor.Nr }
		});
		for (int i = 0; i < actors.Count; i++)
		{
			if (expected != null || actors[i] != conn.Actor)
			{
				actors[i].Conn.Send(message);
			}
		}
	}

	private static void ChangeGroups(Conn conn, OperationRequest op)
	{
		Actor a = conn.Actor;
		if (a != null)
		{
			byte[] remove = MCWebNet.Param<byte[]>(op, 239, null);
			byte[] add = MCWebNet.Param<byte[]>(op, 238, null);
			if (remove != null)
			{
				if (remove.Length == 0)
				{
					a.AllGroups = false;
					a.Groups.Clear();
				}
				else
				{
					foreach (byte g in remove)
					{
						a.Groups.Remove(g);
					}
				}
			}
			if (add != null)
			{
				if (add.Length == 0)
				{
					a.AllGroups = true;
				}
				else
				{
					foreach (byte g in add)
					{
						a.Groups.Add(g);
					}
				}
			}
		}
		Reply(conn, 248, 0, null, null);
	}
}
