// Compile-only stand-ins for the Windows desktop types that Terraria's Windows
// build references. Every use in the game sits behind Platform.IsWindows or
// Program.IsXna, which are false in the browser build, so none of this runs; if
// something ever does reach it, it throws instead of pretending to work.
using System;

namespace System.Windows.Forms
{
	public enum FormBorderStyle { None, FixedSingle, Fixed3D, FixedDialog, Sizable, FixedToolWindow, SizableToolWindow }
	public enum FormWindowState { Normal, Minimized, Maximized }

	public class Control
	{
		public static Control FromHandle(IntPtr handle) => throw new PlatformNotSupportedException("Windows Forms is not available in the browser.");
		public System.Drawing.Rectangle Bounds { get => throw Nope(); set => throw Nope(); }
		public System.Drawing.Point Location { get => throw Nope(); set => throw Nope(); }
		public int Width { get => throw Nope(); set => throw Nope(); }
		public int Height { get => throw Nope(); set => throw Nope(); }
		protected static Exception Nope() => new PlatformNotSupportedException("Windows Forms is not available in the browser.");
	}

	public class Form : Control
	{
		public static Form ActiveForm => throw Nope();
		public FormBorderStyle FormBorderStyle { get => throw Nope(); set => throw Nope(); }
		public FormWindowState WindowState { get => throw Nope(); set => throw Nope(); }
		public System.Drawing.Size MinimumSize { get => throw Nope(); set => throw Nope(); }
		public System.Drawing.Size ClientSize { get => throw Nope(); set => throw Nope(); }
		public void BringToFront() => throw Nope();
		public void SendToBack() => throw Nope();
	}

	public static class Application
	{
		// Windows raises this when the process exits; the browser build never does.
		public static event EventHandler ApplicationExit { add { } remove { } }
	}

	public class Screen
	{
		static Exception Nope() => new PlatformNotSupportedException("Windows Forms is not available in the browser.");
		public static Screen[] AllScreens => throw Nope();
		public static Screen FromPoint(System.Drawing.Point point) => throw Nope();
		public string DeviceName => throw Nope();
		public System.Drawing.Rectangle Bounds => throw Nope();
		public System.Drawing.Rectangle WorkingArea => throw Nope();
	}
}

namespace System.Drawing.Imaging
{
	public sealed class ImageFormat
	{
		public static ImageFormat Png { get; } = new ImageFormat();
		public static ImageFormat Jpeg { get; } = new ImageFormat();
		public static ImageFormat Bmp { get; } = new ImageFormat();
	}
	public enum ImageLockMode { ReadOnly = 1, WriteOnly = 2, ReadWrite = 3 }
	public enum PixelFormat { Format32bppArgb = 2498570, Format32bppPArgb = 925707 }
	public sealed class BitmapData
	{
		public IntPtr Scan0 => throw new PlatformNotSupportedException("System.Drawing is not available in the browser.");
	}
}

namespace System.Drawing
{
	public sealed class Bitmap : IDisposable
	{
		static Exception Nope() => new PlatformNotSupportedException("System.Drawing is not available in the browser.");
		public Bitmap(int width, int height) => throw Nope();
		public Imaging.BitmapData LockBits(Rectangle rect, Imaging.ImageLockMode mode, Imaging.PixelFormat format) => throw Nope();
		public void UnlockBits(Imaging.BitmapData data) => throw Nope();
		public void Save(string filename, Imaging.ImageFormat format) => throw Nope();
		public void Dispose() { }
	}
}

namespace System.IO
{
	// Lives in System.IO.Packaging on modern .NET; Terraria only throws and catches it.
	public class FileFormatException : FormatException
	{
		public FileFormatException() { }
		public FileFormatException(string message) : base(message) { }
		public FileFormatException(string message, Exception innerException) : base(message, innerException) { }
	}
}
