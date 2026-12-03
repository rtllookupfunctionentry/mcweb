using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using StardewValley.Menus;
using StardewValley.Network;

namespace StardewValley.SDKs.Browser;

// Co-op in the browser: the game's own invite-code menus, with the farm's code coming
// from the site's matchmaking and the game's messages carried by the page (WebRTC data
// channels, or the site's relay). Modeled on the game's GOG Galaxy networking.
public class BrowserNetHelper : SDKNetHelper
{
	// The site account playing (the page sets it): farmhands remember who plays them.
	public static string UserId => Environment.GetEnvironmentVariable("STARDEW_USER") ?? "";

	// No 0/O or 1/I/L: codes are read aloud and typed.
	static readonly Regex CodePattern = new("^[A-HJ-KM-NP-Z2-9]{6}$");

	readonly List<LobbyUpdateListener> listeners = new();
	string requested;

	// A farm code as typed, or null if it can't be one.
	public static string Code(string text)
	{
		string clean = Regex.Replace((text ?? "").ToUpperInvariant(), "[^A-Z0-9]", "");
		return CodePattern.IsMatch(clean) ? clean : null;
	}

	public string GetUserID() => UserId;

	public Client CreateClient(object lobby) => Game1.multiplayer.InitClient(new BrowserNetClient((string)lobby));

	public Client GetRequestedClient()
	{
		if (requested == null) return null;
		string code = requested;
		requested = null;
		return CreateClient(code);
	}

	public Server CreateServer(IGameServer gameServer) => Game1.multiplayer.InitServer(new BrowserNetServer(gameServer));

	public void AddLobbyUpdateListener(LobbyUpdateListener listener) => listeners.Add(listener);

	public void RemoveLobbyUpdateListener(LobbyUpdateListener listener) => listeners.Remove(listener);

	public void RequestFriendLobbyData()
	{
	}

	public string GetLobbyData(object lobby, string key) => "";

	public string GetLobbyOwnerName(object lobby) => "";

	public bool SupportsInviteCodes() => true;

	public object GetLobbyFromInviteCode(string inviteCode) => Code(inviteCode);

	public void ShowInviteDialog(object lobby) => BrowserLink.Post(BrowserLink.OutInvite, 0, default);

	public void MutePlayer(string userId, bool mute)
	{
	}

	public bool IsPlayerMuted(string userId) => false;

	public void ShowProfile(string userId)
	{
	}

	// The site's Join button: joins from the title screen, as the game does with an
	// accepted invite. A join asked for during a game waits for the title screen.
	public void Update()
	{
		string join = BrowserLink.JoinCode;
		if (join != null)
		{
			BrowserLink.JoinCode = null;
			requested = Code(join);
		}
		if (requested == null || Game1.activeClickableMenu is not TitleMenu title || !title.titleInPosition || title.isTransitioningButtons) return;
		IClickableMenu sub = TitleMenu.subMenu;
		if (sub == null || sub is CoopMenu || (sub is FarmhandMenu farmhands && farmhands.client == null))
			Game1.multiplayer.inviteAccepted();
	}
}

public class BrowserNetServer : HookableServer
{
	sealed class Friend
	{
		public int Id;
		public string User = "";
		public string Name = "";
	}

	readonly Dictionary<int, Friend> friends = new();
	readonly List<Friend> friendList = new();
	protected Bimap<long, int> peers = new();
	bool listening;
	string announced;

	public BrowserNetServer(IGameServer gameServer)
		: base(gameServer)
	{
	}

	public override int connectionsCount => friends.Count;

	static string connectionId(int id) => "B_" + id;

	public override bool connected() => listening;

	public override bool canOfferInvite() => listening;

	public override void offerInvite() => BrowserLink.Post(BrowserLink.OutInvite, 0, default);

	public override string getInviteCode() => listening ? BrowserLink.HostCode : null;

	public override void setPrivacy(ServerPrivacy privacy)
	{
	}

	public override void setLobbyData(string key, string value)
	{
	}

	public override void initialize()
	{
		Game1.log.Verbose("Starting browser server");
		listening = true;
		announced = null;
		BrowserLink.Post(BrowserLink.OutListen, 0, default);
	}

	public override void stopServer()
	{
		Game1.log.Verbose("Stopping browser server");
		listening = false;
		BrowserLink.Post(BrowserLink.OutUnlisten, 0, default);
		foreach (Friend friend in friendList) BrowserLink.Close(friend.Id);
		friends.Clear();
		friendList.Clear();
		peers.Clear();
	}

	public override bool isConnectionActive(string connectionId)
	{
		foreach (Friend friend in friendList)
		{
			if (BrowserNetServer.connectionId(friend.Id) == connectionId) return BrowserLink.Get(friend.Id)?.State == 1;
		}
		return false;
	}

	Friend friendOf(long farmerId) => peers.ContainsLeft(farmerId) && friends.TryGetValue(peers[farmerId], out Friend friend) ? friend : null;

	public override string getUserId(long farmerId) => friendOf(farmerId)?.User;

	public override bool hasUserId(string userId)
	{
		foreach (Friend friend in friendList)
		{
			if (friend.User == userId) return true;
		}
		return false;
	}

	public override string getUserName(long farmerId)
	{
		Friend friend = friendOf(farmerId);
		return string.IsNullOrEmpty(friend?.Name) ? null : friend.Name;
	}

	public override void receiveMessages()
	{
		if (!listening) return;
		// The farm's code, in chat as the game's own online lobbies show theirs.
		string code = BrowserLink.HostCode;
		if (code != null && code != announced)
		{
			announced = code;
			Game1.chatBox?.addInfoMessage(Game1.content.LoadString("Strings\\UI:Chat_LobbyJoined", Game1.content.LoadString("Strings\\UI:Chat_LobbyJoined_InviteCode", code)).Trim());
		}
		while (BrowserLink.Accepted.TryDequeue(out int id)) accept(id);
		for (int i = friendList.Count - 1; i >= 0; i--)
		{
			Friend friend = friendList[i];
			BrowserLink.Link link = BrowserLink.Get(friend.Id);
			if (link != null)
			{
				while (link.Data.TryDequeue(out byte[] bytes)) link.Reader.Add(bytes);
				for (;;)
				{
					IncomingMessage message = link.Reader.Next();
					if (message == null) break;
					bandwidthLogger?.RecordBytesDown(message.Data.Length);
					try
					{
						receive(friend.Id, message);
					}
					finally
					{
						message.Dispose();
					}
					if (!friends.ContainsKey(friend.Id)) break;
				}
			}
			if (friends.ContainsKey(friend.Id) && (link == null || link.State == 3)) left(friend);
		}
		bandwidthLogger?.Update();
	}

	void accept(int id)
	{
		BrowserLink.Link link = BrowserLink.Get(id);
		if (link == null) return;
		string[] who = link.Text.Split('\n');
		var friend = new Friend { Id = id, User = who[0], Name = who.Length > 1 ? who[1] : "" };
		if (friend.User != "" && gameServer.isUserBanned(friend.User))
		{
			BrowserLink.Close(id);
			return;
		}
		Game1.log.Verbose($"{friend.Name} ({friend.User}) connected");
		friends[id] = friend;
		friendList.Add(friend);
		onConnect(connectionId(id));
		// As the game's LAN server: anyone with the code picks any free farmhand.
		if (!gameServer.whenGameAvailable(delegate
		{
			gameServer.sendAvailableFarmhands("", connectionId(id), delegate(OutgoingMessage msg)
			{
				send(id, msg);
			});
		}, () => Game1.gameMode != 6))
		{
			Game1.log.Verbose("Postponing introduction message");
			send(id, new OutgoingMessage(11, Game1.player, "Strings\\UI:Client_WaitForHostLoad"));
		}
	}

	void receive(int id, IncomingMessage message)
	{
		base.OnProcessingMessage(message, delegate(OutgoingMessage outgoing)
		{
			send(id, outgoing);
		}, delegate
		{
			if (peers.ContainsLeft(message.FarmerID) && peers[message.FarmerID] == id)
			{
				gameServer.processIncomingMessage(message);
			}
			else if (message.MessageType == 2)
			{
				NetFarmerRoot farmer = Game1.multiplayer.readFarmer(message.Reader);
				gameServer.checkFarmhandRequest("", connectionId(id), farmer, delegate(OutgoingMessage msg)
				{
					send(id, msg);
				}, delegate
				{
					peers[farmer.Value.UniqueMultiplayerID] = id;
				});
			}
		});
	}

	void left(Friend friend)
	{
		Game1.log.Verbose($"{friend.Name} ({friend.User}) disconnected");
		friends.Remove(friend.Id);
		friendList.Remove(friend);
		BrowserLink.Close(friend.Id);
		onDisconnect(connectionId(friend.Id));
		if (peers.ContainsRight(friend.Id)) playerDisconnected(peers[friend.Id]);
	}

	public override void kick(long disconnectee)
	{
		base.kick(disconnectee);
		Friend friend = friendOf(disconnectee);
		if (friend == null) return;
		send(friend.Id, new OutgoingMessage(23, Game1.player));
		left(friend);
	}

	public override void playerDisconnected(long disconnectee)
	{
		base.playerDisconnected(disconnectee);
		peers.RemoveLeft(disconnectee);
	}

	public override void sendMessage(long peerId, OutgoingMessage message)
	{
		if (peers.ContainsLeft(peerId)) send(peers[peerId], message);
	}

	void send(int id, OutgoingMessage message)
	{
		if (friends.ContainsKey(id)) BrowserLink.Send(id, message);
	}
}

public class BrowserNetClient : HookableClient
{
	readonly string code;
	int id;
	string hostName;

	public BrowserNetClient(string code)
	{
		this.code = code;
	}

	public override string getUserID() => BrowserNetHelper.UserId;

	protected override string getHostUserName() => !string.IsNullOrEmpty(hostName) ? hostName : Game1.serverHost?.Value?.Name ?? "";

	protected override void connectImpl()
	{
		Game1.log.Verbose("Joining farm " + code);
		id = BrowserLink.Connect("code:" + code);
	}

	public override void disconnect(bool neatly = true)
	{
		if (id == 0) return;
		Game1.log.Verbose("Disconnecting from farm " + code);
		BrowserLink.Close(id);
		id = 0;
		connectionMessage = null;
	}

	protected override void receiveMessagesImpl()
	{
		BrowserLink.Link link = id != 0 ? BrowserLink.Get(id) : null;
		if (link == null) return;
		if (link.State == 2)
		{
			// Why, on the farmhand menu (until the game's own connection timeout).
			connectionMessage = link.Text;
			BrowserLink.Close(id);
			id = 0;
			return;
		}
		if (link.State != 0 && hostName == null) hostName = link.Text;
		while (link.Data.TryDequeue(out byte[] bytes)) link.Reader.Add(bytes);
		for (;;)
		{
			IncomingMessage message = link.Reader.Next();
			if (message == null) break;
			bandwidthLogger?.RecordBytesDown(message.Data.Length);
			try
			{
				base.OnProcessingMessage(message, sendMessageImpl, delegate
				{
					processIncomingMessage(message);
				});
			}
			finally
			{
				message.Dispose();
			}
			if (id == 0) return;
		}
		if (link.State == 3)
		{
			timedOut = true;
			pendingDisconnect = Multiplayer.DisconnectType.HostLeft;
			BrowserLink.Close(id);
			id = 0;
		}
	}

	protected virtual void sendMessageImpl(OutgoingMessage message)
	{
		if (id != 0 && BrowserLink.Get(id)?.State == 1) BrowserLink.Send(id, message);
	}

	public override void sendMessage(OutgoingMessage message)
	{
		base.OnSendingMessage(message, sendMessageImpl, delegate
		{
			sendMessageImpl(message);
		});
	}
}
