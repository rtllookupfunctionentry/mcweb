using System;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;
using StardewValley.SDKs.Browser;

// The part of SkiaSharp the game's map screenshots use (Game1.takeMapScreenshot), in
// managed code: SkiaSharp's native library isn't built for the browser. The game draws
// the map in pieces, copies each into one big surface and saves that as a PNG; here
// the surface is plain RGB bytes and the PNG is written with .NET's zlib. The saved
// screenshot is handed to the page, which downloads it.
namespace SkiaSharp;

public enum SKColorType
{
	Unknown,
	Rgb888x
}

public enum SKAlphaType
{
	Unknown,
	Opaque
}

public enum SKEncodedImageFormat
{
	Png
}

public struct SKRect
{
	public float Left, Top, Right, Bottom;

	public static SKRect Create(float x, float y, float width, float height) => new SKRect { Left = x, Top = y, Right = x + width, Bottom = y + height };
}

public class SKPaint : IDisposable
{
	public void Dispose()
	{
	}
}

// 4 bytes a pixel (R, G, B, unused), in memory the game writes to through GetPixels.
public class SKBitmap : IDisposable
{
	readonly int width, height;
	IntPtr pixels;

	public SKBitmap(int width, int height, SKColorType colorType, SKAlphaType alphaType)
	{
		this.width = width;
		this.height = height;
		pixels = Marshal.AllocHGlobal(checked(width * height * 4));
	}

	public int Width => width;

	public int Height => height;

	public IntPtr GetPixels() => pixels;

	public void Dispose()
	{
		if (pixels != IntPtr.Zero) Marshal.FreeHGlobal(pixels);
		pixels = IntPtr.Zero;
	}
}

// 3 bytes a pixel (R, G, B).
public class SKSurface : IDisposable
{
	internal readonly int Width, Height;
	internal byte[] Rgb;

	SKSurface(int width, int height)
	{
		Width = width;
		Height = height;
		Rgb = new byte[checked(width * height * 3)];
		Canvas = new SKCanvas(this);
	}

	// Too big throws, as the game expects: it retries at a smaller scale.
	public static SKSurface Create(int width, int height, SKColorType colorType, SKAlphaType alphaType) => new SKSurface(width, height);

	public SKCanvas Canvas { get; }

	public SKImage Snapshot() => new SKImage(this);

	public void Dispose() => Rgb = null;
}

public class SKCanvas
{
	readonly SKSurface surface;

	internal SKCanvas(SKSurface surface)
	{
		this.surface = surface;
	}

	// The game only draws bitmaps at their own size: a copy, clipped to the surface.
	public unsafe void DrawBitmap(SKBitmap bitmap, SKRect dest, SKPaint paint)
	{
		int left = (int)dest.Left, top = (int)dest.Top;
		int x0 = Math.Max(0, left), x1 = Math.Min(surface.Width, left + bitmap.Width);
		int y0 = Math.Max(0, top), y1 = Math.Min(surface.Height, top + bitmap.Height);
		if (x0 >= x1 || y0 >= y1) return;
		byte* source = (byte*)bitmap.GetPixels();
		byte[] rgb = surface.Rgb;
		for (int y = y0; y < y1; y++)
		{
			byte* from = source + ((y - top) * bitmap.Width + (x0 - left)) * 4;
			int to = (y * surface.Width + x0) * 3;
			for (int x = x0; x < x1; x++, from += 4, to += 3)
			{
				rgb[to] = from[0];
				rgb[to + 1] = from[1];
				rgb[to + 2] = from[2];
			}
		}
	}
}

public class SKImage
{
	readonly SKSurface surface;

	internal SKImage(SKSurface surface)
	{
		this.surface = surface;
	}

	public SKData Encode(SKEncodedImageFormat format, int quality) => new SKData(Png.Write(surface.Rgb, surface.Width, surface.Height));
}

public class SKData
{
	readonly byte[] bytes;

	internal SKData(byte[] bytes)
	{
		this.bytes = bytes;
	}

	public void SaveTo(Stream target)
	{
		target.Write(bytes, 0, bytes.Length);
		target.Flush();
		// The game hands over a new file it never closes: close it so the browser's
		// storage lets the page read it, and offer it as a download.
		if (target is FileStream file)
		{
			file.SetLength(file.Position);
			string path = file.Name;
			file.Dispose();
			BrowserLink.Post(BrowserLink.OutScreenshot, 0, Encoding.UTF8.GetBytes(path));
		}
	}
}

static class Png
{
	static readonly uint[] crcTable = MakeCrcTable();

	static uint[] MakeCrcTable()
	{
		var table = new uint[256];
		for (uint n = 0; n < 256; n++)
		{
			uint c = n;
			for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
			table[n] = c;
		}
		return table;
	}

	static void Chunk(Stream output, string type, ReadOnlySpan<byte> data)
	{
		Span<byte> head = stackalloc byte[8];
		System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(head, data.Length);
		Encoding.ASCII.GetBytes(type, head.Slice(4));
		output.Write(head);
		output.Write(data);
		uint crc = 0xFFFFFFFFu;
		foreach (byte b in head.Slice(4)) crc = crcTable[(crc ^ b) & 0xFF] ^ (crc >> 8);
		foreach (byte b in data) crc = crcTable[(crc ^ b) & 0xFF] ^ (crc >> 8);
		Span<byte> tail = stackalloc byte[4];
		System.Buffers.Binary.BinaryPrimitives.WriteUInt32BigEndian(tail, ~crc);
		output.Write(tail);
	}

	// 8-bit RGB, each row with the Sub filter (flat colours, as in the game's art,
	// pack well), deflated at zlib's fastest level: a whole farm is tens of megapixels.
	public static byte[] Write(byte[] rgb, int width, int height)
	{
		var output = new MemoryStream();
		output.Write(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A });
		Span<byte> header = stackalloc byte[13];
		System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(header, width);
		System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(header.Slice(4), height);
		header[8] = 8;
		header[9] = 2;
		Chunk(output, "IHDR", header);
		var idat = new MemoryStream();
		using (var zlib = new ZLibStream(idat, CompressionLevel.Fastest, leaveOpen: true))
		{
			int stride = width * 3;
			var row = new byte[1 + stride];
			row[0] = 1;
			for (int y = 0; y < height; y++)
			{
				int at = y * stride;
				for (int i = 0; i < 3 && i < stride; i++) row[1 + i] = rgb[at + i];
				for (int i = 3; i < stride; i++) row[1 + i] = (byte)(rgb[at + i] - rgb[at + i - 3]);
				zlib.Write(row);
			}
		}
		Chunk(output, "IDAT", idat.GetBuffer().AsSpan(0, (int)idat.Length));
		Chunk(output, "IEND", ReadOnlySpan<byte>.Empty);
		return output.ToArray();
	}
}
