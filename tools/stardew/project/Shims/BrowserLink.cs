using System;
using System.Collections.Concurrent;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using StardewValley.Network;

namespace StardewValley.SDKs.Browser;

// The game side of the page's network router (web/games/stardew/play/net.js), in
// Terraria's record format: [kind:u8][connection:i32][length:i32][payload]. Outgoing
// records reach the page through one waiting call (StardewWeb.NetWait), so they leave
// as soon as the game writes them; incoming ones arrive through StardewWeb.NetDeliver
// and wait here until the game's server or client reads them on its own thread.
public static class BrowserLink
{
	// Game -> page.
	public const byte OutData = 1, OutConnect = 2, OutClose = 4, OutListen = 8, OutUnlisten = 9;
	public const byte OutInvite = 20, OutScreenshot = 21, OutScreenshots = 22;
	// Page -> game.
	public const byte InData = 1, InOpened = 2, InFailed = 3, InClosed = 4, InAccept = 5, InCode = 8, InJoin = 9;

	// One connection: a client's link to a host, or a friend's link into our server.
	public sealed class Link
	{
		public readonly ConcurrentQueue<byte[]> Data = new();
		public readonly MessageReader Reader = new();
		// 0 opening, 1 open, 2 failed, 3 closed.
		public volatile int State;
		// The host's name (opened), why it failed, or the friend's "account\nname" (accepted).
		public volatile string Text = "";
	}

	static readonly object gate = new();
	static readonly MemoryStream pending = new();
	static TaskCompletionSource<string> waiter;
	static readonly ConcurrentDictionary<int, Link> links = new();
	static int nextId;

	// Friends' links into our server, by the page's (negative) ids.
	public static readonly ConcurrentQueue<int> Accepted = new();
	// Our farm's code while the site's matchmaking has it, else null.
	public static volatile string HostCode;
	// A friend's farm to join, from the site's Join button.
	public static volatile string JoinCode;

	public static Link Get(int id) => links.TryGetValue(id, out Link link) ? link : null;

	public static int Connect(string target)
	{
		int id = Interlocked.Increment(ref nextId);
		links[id] = new Link();
		Post(OutConnect, id, Encoding.UTF8.GetBytes(target));
		return id;
	}

	public static void Close(int id)
	{
		if (links.TryRemove(id, out Link link) && link.State != 3) Post(OutClose, id, default);
	}

	public static void Post(byte kind, int id, ReadOnlySpan<byte> payload) => Post(kind, id, payload, false);

	// A game message as one record, length first: the page carries a byte stream.
	// Big messages are compressed with the game's own LZ4, as on its other transports.
	public static void Send(int id, OutgoingMessage message)
	{
		byte[] data;
		using (var memory = new MemoryStream())
		{
			using (var writer = new BinaryWriter(memory)) message.Write(writer);
			data = memory.ToArray();
		}
		Post(OutData, id, Program.netCompression.CompressAbove(data, 1024), true);
	}

	static void Post(byte kind, int id, ReadOnlySpan<byte> payload, bool framed)
	{
		TaskCompletionSource<string> wake = null;
		lock (gate)
		{
			Span<byte> head = stackalloc byte[13];
			head[0] = kind;
			BitConverter.TryWriteBytes(head.Slice(1), id);
			BitConverter.TryWriteBytes(head.Slice(5), payload.Length + (framed ? 4 : 0));
			BitConverter.TryWriteBytes(head.Slice(9), payload.Length);
			pending.Write(head.Slice(0, framed ? 13 : 9));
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
			string text = Encoding.Latin1.GetString(pending.GetBuffer().AsSpan(0, (int)pending.Length));
			pending.SetLength(0);
			// A world's first sync is megabytes: don't keep that much buffer for the rest.
			if (pending.Capacity > 1 << 20) pending.Capacity = 64 * 1024;
			return text;
		}
	}

	// Resolves with the next batch of outgoing records (waits until there is one).
	public static Task<string> Wait()
	{
		lock (gate)
		{
			if (pending.Length > 0) return Task.FromResult(Drain());
			waiter = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
			return waiter.Task;
		}
	}

	public static void Deliver(byte[] batch)
	{
		int at = 0;
		while (at + 9 <= batch.Length)
		{
			byte kind = batch[at];
			int id = BitConverter.ToInt32(batch, at + 1);
			int length = BitConverter.ToInt32(batch, at + 5);
			at += 9;
			if (length < 0 || at + length > batch.Length) break;
			var payload = new ReadOnlySpan<byte>(batch, at, length);
			at += length;
			Link link = Get(id);
			switch (kind)
			{
				case InData:
					link?.Data.Enqueue(payload.ToArray());
					break;
				case InOpened:
				case InFailed:
					if (link == null) break;
					link.Text = Encoding.UTF8.GetString(payload);
					link.State = kind == InOpened ? 1 : 2;
					break;
				case InClosed:
					if (link != null) link.State = 3;
					break;
				case InAccept:
					links[id] = new Link { State = 1, Text = Encoding.UTF8.GetString(payload) };
					Accepted.Enqueue(id);
					break;
				case InCode:
					HostCode = length > 0 ? Encoding.UTF8.GetString(payload) : null;
					break;
				case InJoin:
					JoinCode = Encoding.UTF8.GetString(payload);
					break;
			}
		}
	}

	// Cuts a link's byte stream back into the game's messages.
	public sealed class MessageReader
	{
		byte[] buffer = new byte[16 * 1024];
		int start, end;

		public void Add(byte[] bytes)
		{
			if (end + bytes.Length > buffer.Length)
			{
				int kept = end - start;
				if (kept + bytes.Length > buffer.Length)
				{
					var bigger = new byte[Math.Max(buffer.Length * 2, kept + bytes.Length)];
					Buffer.BlockCopy(buffer, start, bigger, 0, kept);
					buffer = bigger;
				}
				else Buffer.BlockCopy(buffer, start, buffer, 0, kept);
				start = 0;
				end = kept;
			}
			Buffer.BlockCopy(bytes, 0, buffer, end, bytes.Length);
			end += bytes.Length;
		}

		// The next whole message (uncompressed), or null until it has all arrived.
		public IncomingMessage Next()
		{
			if (end - start < 4) return null;
			int size = BitConverter.ToInt32(buffer, start);
			if (size < 0) throw new InvalidDataException("Bad message length.");
			if (end - start - 4 < size) return null;
			byte[] data = Program.netCompression.DecompressBytes(buffer.AsSpan(start + 4, size).ToArray());
			start += 4 + size;
			if (start == end)
			{
				start = end = 0;
				if (buffer.Length > 1 << 20) buffer = new byte[16 * 1024];
			}
			var message = new IncomingMessage();
			using (var reader = new BinaryReader(new MemoryStream(data))) message.Read(reader);
			return message;
		}
	}
}
