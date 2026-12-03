using System;
using System.Collections.Concurrent;
using System.IO;
using System.Net;
using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Terraria.Net;
using Terraria.Net.Sockets;

// Terraria's socket interface over the page (browsers have no TCP). The game only sees
// ISocket; the bytes go through NetBridge to the page's JavaScript, which carries them
// to the local server frame or over a WebRTC data channel to a friend.
public interface IPeerLink
{
	void Send(byte[] data, int offset, int count);
	void Close();
	string Name { get; }
}

public sealed class BrowserSocket : ISocket
{
	readonly ConcurrentQueue<byte[]> incoming = new();
	readonly object gate = new();
	byte[] current;
	int currentOffset;
	IPeerLink link;
	volatile bool connected;

	// A pending AsyncReceive, waiting for data.
	byte[] receiveBuffer;
	int receiveOffset, receiveSize;
	SocketReceiveCallback receiveCallback;
	object receiveState;

	public BrowserSocket() { }

	public BrowserSocket(IPeerLink link)
	{
		this.link = link;
		connected = true;
	}

	// Called by the transport when bytes arrive for this socket.
	public void Deliver(byte[] data)
	{
		if (data.Length == 0) return;
		incoming.Enqueue(data);
		TryCompleteReceive();
	}

	// Called by the transport when the other side has gone.
	public void RemoteClosed()
	{
		connected = false;
		Interlocked.Exchange(ref link, null);
		TryCompleteReceive();
	}

	public void Close()
	{
		connected = false;
		IPeerLink old = Interlocked.Exchange(ref link, null);
		old?.Close();
		TryCompleteReceive();
	}

	public bool IsConnected() => connected;

	public void Connect(RemoteAddress address)
	{
		link = NetBridge.Connect(this, address);
		connected = true;
	}

	public void AsyncSend(byte[] data, int offset, int size, SocketSendCallback callback, object state = null)
	{
		IPeerLink target = link;
		if (target == null || !connected) throw new IOException("Not connected.");
		target.Send(data, offset, size);
		ThreadPool.UnsafeQueueUserWorkItem(_ => callback(state), null);
	}

	public void AsyncReceive(byte[] data, int offset, int size, SocketReceiveCallback callback, object state = null)
	{
		lock (gate)
		{
			if (receiveCallback != null) throw new InvalidOperationException("A receive is already waiting.");
			receiveBuffer = data;
			receiveOffset = offset;
			receiveSize = size;
			receiveCallback = callback;
			receiveState = state;
		}
		TryCompleteReceive();
	}

	public bool IsDataAvailable() => current != null || !incoming.IsEmpty;

	public bool StartListening(SocketConnectionAccepted callback) => NetBridge.StartListening(callback);

	public void StopListening() => NetBridge.StopListening();

	public RemoteAddress GetRemoteAddress() => new PeerAddress(link?.Name ?? "browser");

	// Copies queued bytes into the waiting receive, if both exist. A closed socket
	// completes the receive with 0 bytes, as TCP does.
	void TryCompleteReceive()
	{
		SocketReceiveCallback callback;
		object state;
		int copied = 0;
		lock (gate)
		{
			if (receiveCallback == null) return;
			if (current == null && !incoming.TryDequeue(out current))
			{
				current = null;
				if (connected) return;
			}
			if (current != null)
			{
				copied = Math.Min(receiveSize, current.Length - currentOffset);
				Buffer.BlockCopy(current, currentOffset, receiveBuffer, receiveOffset, copied);
				currentOffset += copied;
				if (currentOffset >= current.Length)
				{
					current = null;
					currentOffset = 0;
				}
			}
			callback = receiveCallback;
			state = receiveState;
			receiveCallback = null;
			receiveBuffer = null;
			receiveState = null;
		}
		ThreadPool.UnsafeQueueUserWorkItem(_ => callback(state, copied), null);
	}
}

// What the game shows for a browser peer (in the player list, bans and logs).
public sealed class PeerAddress : RemoteAddress
{
	readonly string name;

	public PeerAddress(string name)
	{
		this.name = name;
		Type = AddressType.Tcp;
	}

	public override string GetIdentifier() => name;
	public override string GetFriendlyName() => name;
	public override bool IsLocalHost() => name == "local";
	public override string ToString() => name;
}

// The game side of the page's network router. Everything crosses as batches of records:
// [kind:u8][connection:i32][length:i32][payload]. Outgoing batches go to the page through
// one waiting call (NetWait), so packets leave as soon as the game writes them; incoming
// batches arrive through NetDeliver.
public static partial class NetBridge
{
	// Game -> page.
	const byte OutData = 1, OutConnect = 2, OutClose = 4, OutListen = 8, OutUnlisten = 9;
	const byte OutServerStart = 10, OutServerStop = 11, OutServerExited = 12;
	// Page -> game.
	const byte InData = 1, InOpened = 2, InFailed = 3, InClosed = 4, InAccept = 5, InServerExited = 6, InClipboard = 7;

	static readonly object gate = new();
	static MemoryStream pending = new();
	static TaskCompletionSource<string> waiter;
	static readonly ConcurrentDictionary<int, BrowserSocket> sockets = new();
	static readonly ConcurrentDictionary<int, Opening> openings = new();
	static int nextId;
	static SocketConnectionAccepted acceptCallback;

	sealed class Opening
	{
		public readonly ManualResetEventSlim Done = new();
		public bool Ok;
		public string Message;
	}

	sealed class Link : IPeerLink
	{
		readonly int id;
		public string Name { get; }

		public Link(int id, string name)
		{
			this.id = id;
			Name = name;
		}

		public void Send(byte[] data, int offset, int count) => Post(OutData, id, data.AsSpan(offset, count));

		public void Close()
		{
			if (sockets.TryRemove(id, out _)) Post(OutClose, id, default);
		}
	}

	static void Post(byte kind, int id, ReadOnlySpan<byte> payload)
	{
		TaskCompletionSource<string> wake = null;
		lock (gate)
		{
			Span<byte> head = stackalloc byte[9];
			head[0] = kind;
			BitConverter.TryWriteBytes(head.Slice(1), id);
			BitConverter.TryWriteBytes(head.Slice(5), payload.Length);
			pending.Write(head);
			pending.Write(payload);
			if (waiter != null)
			{
				wake = waiter;
				waiter = null;
			}
		}
		wake?.TrySetResult(Drain());
	}

	// Bytes travel to JavaScript as a string of chars 0-255 (Task<byte[]> can't cross).
	static string Drain()
	{
		lock (gate)
		{
			if (pending.Length == 0) return "";
			ReadOnlySpan<byte> bytes = pending.GetBuffer().AsSpan(0, (int)pending.Length);
			string text = Encoding.Latin1.GetString(bytes);
			pending.SetLength(0);
			return text;
		}
	}

	// Resolves with the next batch of outgoing records (waits until there is one).
	[JSExport]
	internal static Task<string> NetWait()
	{
		lock (gate)
		{
			if (pending.Length > 0) return Task.FromResult(Drain());
			waiter = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
			return waiter.Task;
		}
	}

	[JSExport]
	internal static Task NetDeliver(byte[] batch)
	{
		int at = 0;
		while (at + 9 <= batch.Length)
		{
			byte kind = batch[at];
			int id = BitConverter.ToInt32(batch, at + 1);
			int length = BitConverter.ToInt32(batch, at + 5);
			at += 9;
			if (length < 0 || at + length > batch.Length) break;
			byte[] payload = batch.AsSpan(at, length).ToArray();
			at += length;
			switch (kind)
			{
				case InData:
					if (sockets.TryGetValue(id, out BrowserSocket socket)) socket.Deliver(payload);
					break;
				case InOpened:
				case InFailed:
					if (openings.TryGetValue(id, out Opening opening))
					{
						opening.Ok = kind == InOpened;
						opening.Message = Encoding.UTF8.GetString(payload);
						opening.Done.Set();
					}
					break;
				case InClosed:
					if (sockets.TryRemove(id, out BrowserSocket closed)) closed.RemoteClosed();
					if (openings.TryGetValue(id, out Opening cut))
					{
						cut.Message = "The connection closed.";
						cut.Done.Set();
					}
					break;
				case InAccept:
					Accept(id, Encoding.UTF8.GetString(payload));
					break;
				case InServerExited:
					LocalServer.Exited = true;
					break;
				case InClipboard:
					SetClipboard(Encoding.UTF8.GetString(payload));
					break;
			}
		}
		return Task.CompletedTask;
	}

	// Client side: blocks the game's connect thread until the page has a link (or not).
	public static IPeerLink Connect(BrowserSocket socket, RemoteAddress address)
	{
		string target = Addresses.TargetFor(address);
		int id = Interlocked.Increment(ref nextId);
		var opening = new Opening();
		openings[id] = opening;
		sockets[id] = socket;
		try
		{
			Post(OutConnect, id, Encoding.UTF8.GetBytes(target));
			if (!opening.Done.Wait(TimeSpan.FromSeconds(45)))
				opening.Message = "Timed out.";
			if (opening.Ok) return new Link(id, opening.Message.Length > 0 ? opening.Message : target);
		}
		finally
		{
			openings.TryRemove(id, out _);
		}
		sockets.TryRemove(id, out _);
		Post(OutClose, id, default);
		// The game retries at once in a loop; give the page and any friend a moment.
		Thread.Sleep(target == "local" ? 500 : 2000);
		throw new IOException(opening.Message ?? "Could not connect.");
	}

	// Server side.
	public static bool StartListening(SocketConnectionAccepted callback)
	{
		acceptCallback = callback;
		Post(OutListen, 0, default);
		return true;
	}

	public static void StopListening()
	{
		acceptCallback = null;
		Post(OutUnlisten, 0, default);
	}

	static void Accept(int id, string name)
	{
		SocketConnectionAccepted callback = acceptCallback;
		if (callback == null)
		{
			Post(OutClose, id, default);
			return;
		}
		var socket = new BrowserSocket(new Link(id, name));
		sockets[id] = socket;
		ThreadPool.UnsafeQueueUserWorkItem(_ => callback(socket), null);
	}

	public static void ServerExited() => Post(OutServerExited, 0, default);

	static void SetClipboard(string text)
	{
		Type clipboard = typeof(ReLogic.OS.Platform).Assembly.GetType("ReLogic.OS.Linux.Clipboard");
		clipboard?.GetField("Text")?.SetValue(null, text);
	}

	// Host & Play: the page runs the dedicated server in a hidden frame.
	public sealed class LocalServer : Terraria.Web.ILocalServer
	{
		public static volatile bool Exited = true;

		public void Start(string arguments)
		{
			Exited = false;
			Post(OutServerStart, 0, Encoding.UTF8.GetBytes(arguments));
		}

		public void Stop() => Post(OutServerStop, 0, default);

		public bool HasExited => Exited;
	}

	// What can be typed in "Join via IP": a world code (6 letters/numbers) or localhost.
	// Codes get stand-in addresses from the shared range 100.64.0.0/10 so the game can
	// carry them in its IPAddress fields.
	public static class Addresses
	{
		static readonly Regex Code = new("^[A-HJ-KM-NP-Z2-9]{6}$");
		static readonly ConcurrentDictionary<string, string> codes = new();
		static int nextCode;

		public static IPAddress Resolve(string text)
		{
			string clean = (text ?? "").Trim();
			if (clean.Equals("localhost", StringComparison.OrdinalIgnoreCase)) return IPAddress.Loopback;
			string code = Regex.Replace(clean.ToUpperInvariant(), "[^A-Z0-9]", "");
			if (!Code.IsMatch(code)) return null;
			int n = Interlocked.Increment(ref nextCode);
			var address = new IPAddress(new byte[] { 100, (byte)(64 + ((n >> 16) & 63)), (byte)(n >> 8), (byte)n });
			codes[address.ToString()] = code;
			return address;
		}

		public static string TargetFor(RemoteAddress address)
		{
			if (address is TcpAddress tcp)
			{
				if (IPAddress.IsLoopback(tcp.Address)) return "local";
				if (codes.TryGetValue(tcp.Address.ToString(), out string code)) return "code:" + code;
				return "ip:" + tcp.Address + ":" + tcp.Port;
			}
			return "ip:" + address;
		}
	}
}
