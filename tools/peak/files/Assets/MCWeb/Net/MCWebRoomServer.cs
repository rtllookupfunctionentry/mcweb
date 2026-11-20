using System;
using System.Collections;
using System.Collections.Generic;
using ExitGames.Client.Photon;
using Hashtable = ExitGames.Client.Photon.Hashtable;

// The room, run in the host's game: what Photon's game server does for a
// room (players, properties, events and the event cache), as PUN 2 expects
// it. Actor 1 is the host's own game, which is also PUN's master client
// (room property 248). When the host leaves, the room ends.
public static class MCWebRoomServer
{
	public class Conn
	{
		public int Member;
		public MCWebPhotonSocket Local;
		public Actor Actor;
		public string UserId;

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

	// Room flags (Photon's RoomOptionBit).
	private const int FlagDeleteCacheOnLeave = 2;
	private const int FlagPublishUserId = 8;
	private const int FlagBroadcastPropsChangeToAll = 0x20;

	private static Conn local;
	private static readonly Dictionary<int, Conn> remote = new Dictionary<int, Conn>();

	private static bool open;
	private static string name;
	private static Hashtable props;
	private static int flags;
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
		if (conn != local)
		{
			return;
		}
		if (conn.Actor != null)
		{
			RemoveActor(conn);
		}
		// The relay room stays: it's the game's Steam lobby (SteamLobbyHandler leaves it).
		local = null;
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
		object v2 = props[(byte)243];
		if (v2 is int && (int)v2 > 0)
		{
			max = (int)v2;
		}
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
		switch (op.OperationCode)
		{
		case 230: // Authenticate: the player's UserId (published to the room)
		case 231:
			conn.UserId = MCWebNet.ParamString(op, 225, conn.UserId);
			Reply(conn, op.OperationCode, 0, null, null);
			break;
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
		default:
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
		name = MCWebNet.ParamString(op, 255, "MC-Web");
		props = MCWebNet.ParamTable(op, 248) ?? new Hashtable();
		flags = MCWebNet.ParamInt(op, 191, 0);
		if (MCWebNet.ParamBool(op, 241, false))
		{
			flags |= FlagDeleteCacheOnLeave;
		}
		if (MCWebNet.ParamBool(op, 239, false))
		{
			flags |= FlagPublishUserId;
		}
		lastNr = 0;
		actors.Clear();
		cache.Clear();
		Enter(conn, op, 227);
		MCWebNet.Call("limit", MaxPlayers().ToString());
	}

	private static void Join(Conn conn, OperationRequest op)
	{
		if (!open || conn.Actor != null || MCWebNet.ParamString(op, 255, name) != name)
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
			Props = MCWebNet.ParamTable(op, 249) ?? new Hashtable()
		};
		if ((flags & FlagPublishUserId) != 0 && !string.IsNullOrEmpty(conn.UserId))
		{
			actor.Props[(byte)253] = conn.UserId;
		}
		actors.Add(actor);
		conn.Actor = actor;
		if (actor.Nr == 1 || !(props[(byte)248] is int))
		{
			// The host's game is PUN's master client.
			props[(byte)248] = actor.Nr;
		}
		int[] list = ActorList();
		Reply(conn, opCode, 0, null, new Dictionary<byte, object>
		{
			{ 254, actor.Nr },
			{ 249, AllActorProps() },
			{ 248, props },
			{ 252, list },
			{ 191, flags }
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
		if ((flags & FlagDeleteCacheOnLeave) != 0)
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
		byte code = MCWebNet.ParamByte(op, 244, 0);
		object data = MCWebNet.Param(op, 245);
		byte caching = MCWebNet.ParamByte(op, 247, 0);
		byte receivers = MCWebNet.ParamByte(op, 246, 0);
		byte group = MCWebNet.ParamByte(op, 240, 0);
		int[] targets = MCWebNet.Param(op, 252) as int[];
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
		foreach (DictionaryEntry f in filter)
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
		Hashtable changes = MCWebNet.ParamTable(op, 251);
		int target = MCWebNet.ParamInt(op, 254, 0);
		Hashtable expected = MCWebNet.ParamTable(op, 231);
		Hashtable dest = !open ? null : (target == 0 ? props : FindActor(target)?.Props);
		if (changes == null || dest == null)
		{
			Reply(conn, 252, -2, "Invalid operation", null);
			return;
		}
		if (expected != null)
		{
			foreach (DictionaryEntry e in expected)
			{
				if (!object.Equals(dest[e.Key], e.Value))
				{
					Reply(conn, 252, -2, "CAS update failed: property not found or value differs", null);
					return;
				}
			}
		}
		foreach (DictionaryEntry c in changes)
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
		// The sender hears its own change too when the room says so (PUN then
		// doesn't apply it locally), or when it was a checked (CAS) change.
		bool echo = (flags & FlagBroadcastPropsChangeToAll) != 0 || expected != null;
		for (int i = 0; i < actors.Count; i++)
		{
			if (echo || actors[i] != conn.Actor)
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
			byte[] remove = MCWebNet.Param(op, 239) as byte[];
			byte[] add = MCWebNet.Param(op, 238) as byte[];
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
