param(
    [ValidateRange(0, 32)][int]$Monitor = 0
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class DesktopStreamInput {
    [StructLayout(LayoutKind.Sequential)]
    struct Mouse { public int x, y, data; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)]
    struct Key { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)]
    struct Payload {
        [FieldOffset(0)] public Mouse mouse;
        [FieldOffset(0)] public Key key;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Input { public uint type; public Payload data; }
    [DllImport("user32.dll", SetLastError=true)]
    static extern uint SendInput(uint count, Input[] input, int size);
    [DllImport("user32.dll")] static extern uint MapVirtualKeyW(uint code, uint mapType);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int metric);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr LoadLibrary(string path);

    [StructLayout(LayoutKind.Sequential)]
    struct PadReport {
        public ushort buttons;
        public byte leftTrigger, rightTrigger;
        public short leftX, leftY, rightX, rightY;
    }
    const string PadLibrary = "ViGEmClient.dll";
    const uint PadSuccess = 0x20000000;
    [DllImport(PadLibrary, CallingConvention=CallingConvention.Cdecl)] static extern IntPtr vigem_alloc();
    [DllImport(PadLibrary, CallingConvention=CallingConvention.Cdecl)] static extern void vigem_free(IntPtr client);
    [DllImport(PadLibrary, CallingConvention=CallingConvention.Cdecl)] static extern uint vigem_connect(IntPtr client);
    [DllImport(PadLibrary, CallingConvention=CallingConvention.Cdecl)] static extern void vigem_disconnect(IntPtr client);
    [DllImport(PadLibrary, CallingConvention=CallingConvention.Cdecl)] static extern IntPtr vigem_target_x360_alloc();
    [DllImport(PadLibrary, CallingConvention=CallingConvention.Cdecl)] static extern void vigem_target_free(IntPtr target);
    [DllImport(PadLibrary, CallingConvention=CallingConvention.Cdecl)] static extern uint vigem_target_add(IntPtr client, IntPtr target);
    [DllImport(PadLibrary, CallingConvention=CallingConvention.Cdecl)] static extern uint vigem_target_x360_update(IntPtr client, IntPtr target, PadReport report);
    static IntPtr padClient, padTarget;
    static bool triedPad;

    static bool OpenPad() {
        string path = Environment.GetEnvironmentVariable("MCWEB_VIGEM_CLIENT");
        if (String.IsNullOrEmpty(path) || !System.IO.Path.IsPathRooted(path) || LoadLibrary(path) == IntPtr.Zero) return false;
        padClient = vigem_alloc();
        if (padClient == IntPtr.Zero || vigem_connect(padClient) != PadSuccess) return false;
        padTarget = vigem_target_x360_alloc();
        return padTarget != IntPtr.Zero && vigem_target_add(padClient, padTarget) == PadSuccess;
    }

    public static void Gamepad(int[] state) {
        if (!triedPad) {
            triedPad = true;
            try { if (!OpenPad()) ClosePad(); }
            catch (DllNotFoundException) { ClosePad(); }
            catch (EntryPointNotFoundException) { ClosePad(); }
            catch (BadImageFormatException) { ClosePad(); }
            if (padTarget == IntPtr.Zero) Console.Error.WriteLine("Controller unavailable. Install vgamepad and ViGEmBus, then restart the helper.");
        }
        if (padTarget == IntPtr.Zero) return;
        vigem_target_x360_update(padClient, padTarget, new PadReport {
            buttons=(ushort)state[0], leftTrigger=(byte)state[1], rightTrigger=(byte)state[2],
            leftX=(short)state[3], leftY=(short)state[4], rightX=(short)state[5], rightY=(short)state[6]
        });
    }

    public static void ClosePad() {
        if (padClient != IntPtr.Zero) vigem_disconnect(padClient);
        if (padTarget != IntPtr.Zero) vigem_target_free(padTarget);
        if (padClient != IntPtr.Zero) vigem_free(padClient);
        padClient = padTarget = IntPtr.Zero;
    }

    public static void SetDpi() {
        try { if (SetThreadDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero) return; }
        catch (EntryPointNotFoundException) {}
        SetProcessDPIAware();
    }

    static readonly HashSet<string> heldKeys = new HashSet<string>();
    static readonly Dictionary<int, long> heldButtons = new Dictionary<int, long>();
    static readonly System.Diagnostics.Stopwatch clickClock = System.Diagnostics.Stopwatch.StartNew();
    static readonly Dictionary<string, ushort> keys = new Dictionary<string, ushort> {
        {"Backspace",0x08},{"Tab",0x09},{"Enter",0x0D},{"NumpadEnter",0x0D},{"CapsLock",0x14},{"Escape",0x1B},{"Space",0x20},
        {"PageUp",0x21},{"PageDown",0x22},{"End",0x23},{"Home",0x24},{"ArrowLeft",0x25},{"ArrowUp",0x26},
        {"ArrowRight",0x27},{"ArrowDown",0x28},{"Insert",0x2D},{"Delete",0x2E},{"MetaLeft",0x5B},{"MetaRight",0x5C},
        {"NumpadMultiply",0x6A},{"NumpadAdd",0x6B},{"NumpadSubtract",0x6D},{"NumpadDecimal",0x6E},{"NumpadDivide",0x6F},
        {"ShiftLeft",0xA0},{"ShiftRight",0xA1},{"ControlLeft",0xA2},{"ControlRight",0xA3},{"AltLeft",0xA4},{"AltRight",0xA5},
        {"Semicolon",0xBA},{"Equal",0xBB},{"Comma",0xBC},{"Minus",0xBD},{"Period",0xBE},{"Slash",0xBF},
        {"Backquote",0xC0},{"BracketLeft",0xDB},{"Backslash",0xDC},{"BracketRight",0xDD},{"Quote",0xDE}
    };
    static readonly HashSet<string> extended = new HashSet<string> {
        "PageUp","PageDown","End","Home","ArrowLeft","ArrowUp","ArrowRight","ArrowDown","Insert","Delete",
        "MetaLeft","MetaRight","ControlRight","AltRight","NumpadDivide","NumpadEnter"
    };

    static bool Send(Input input) {
        return SendInput(1, new[] { input }, Marshal.SizeOf(typeof(Input))) == 1;
    }
    static Input MouseInput(int x, int y, int wheel, uint flags) {
        return new Input { data = new Payload { mouse = new Mouse { x=x, y=y, data=wheel, flags=flags } } };
    }
    static bool MouseEvent(int x, int y, int wheel, uint flags) {
        return Send(MouseInput(x, y, wheel, flags));
    }
    static Input? AbsoluteMove(int x, int y) {
        int left=GetSystemMetrics(76), top=GetSystemMetrics(77), w=GetSystemMetrics(78), h=GetSystemMetrics(79);
        if (w > 0 && h > 0 && x >= left && x < left+w && y >= top && y < top+h)
            return MouseInput((int)((x-left+0.5)*65536/w), (int)((y-top+0.5)*65536/h), 0, 0xE001);
        return null;
    }
    public static void Move(int x, int y) {
        Input? move = AbsoluteMove(x, y);
        if (move.HasValue) Send(move.Value);
    }
    public static void Relative(int x, int y) {
        if (x >= -2048 && x <= 2048 && y >= -2048 && y <= 2048) MouseEvent(x,y,0,1);
    }
    public static void Wheel(int y) {
        if (y >= -480 && y <= 480) MouseEvent(0,0,y,0x800);
    }
    public static void Button(int button, bool down) {
        SetButton(button, down, null, null);
    }
    public static void ButtonAt(int button, bool down, int x, int y) {
        SetButton(button, down, x, y);
    }
    static void SetButton(int button, bool down, int? x, int? y) {
        long pressedAt;
        if (button < 0 || button > 2 || heldButtons.TryGetValue(button, out pressedAt) == down) return;
        if (!down) {
            long remaining = 17 - (clickClock.ElapsedMilliseconds - pressedAt);
            if (remaining > 0) System.Threading.Thread.Sleep((int)remaining);
        }
        uint flags = button == 0 ? 2u : button == 1 ? 32u : 8u;
        Input click = MouseInput(0, 0, 0, down ? flags : flags << 1);
        if (down && x.HasValue && y.HasValue && AbsoluteMove(x.Value, y.Value).HasValue) SetCursorPos(x.Value, y.Value);
        if (Send(click)) {
            if (down) heldButtons.Add(button, clickClock.ElapsedMilliseconds); else heldButtons.Remove(button);
        }
    }
    public static void Keyboard(string code, bool down) {
        ushort vk;
        int n;
        if (String.IsNullOrEmpty(code) || heldKeys.Contains(code) == down) return;
        if (!keys.TryGetValue(code, out vk)) {
            if (code.Length == 4 && code.StartsWith("Key", StringComparison.Ordinal) && code[3] >= 'A' && code[3] <= 'Z') vk = code[3];
            else if (code.Length == 6 && code.StartsWith("Digit", StringComparison.Ordinal) && code[5] >= '0' && code[5] <= '9') vk = code[5];
            else if (code.Length == 7 && code.StartsWith("Numpad", StringComparison.Ordinal) && code[6] >= '0' && code[6] <= '9') vk = (ushort)(0x60 + code[6] - '0');
            else if (code.Length <= 3 && code[0]=='F' && Int32.TryParse(code.Substring(1), out n) && n>=1 && n<=12) vk = (ushort)(0x6F+n);
            else return;
        }
        uint flags = (extended.Contains(code) ? 1u : 0u) | (down ? 0u : 2u);
        uint mapped = MapVirtualKeyW(vk, 4); // MAPVK_VK_TO_VSC_EX
        ushort scan = (ushort)(mapped & 0xff);
        if (scan != 0) {
            if ((mapped & 0xff00) == 0xe000) flags |= 1;
            flags |= 8; // KEYEVENTF_SCANCODE
        }
        if (Send(new Input { type=1, data=new Payload { key=new Key { vk=scan == 0 ? vk : (ushort)0, scan=scan, flags=flags } } })) {
            if (down) heldKeys.Add(code); else heldKeys.Remove(code);
        }
    }
    public static void Release() {
        foreach (var key in new List<string>(heldKeys)) Keyboard(key, false);
        foreach (var button in new List<int>(heldButtons.Keys)) Button(button, false);
        if (padTarget != IntPtr.Zero) vigem_target_x360_update(padClient, padTarget, new PadReport());
    }

    // The read loop runs here, compiled, instead of in PowerShell. Each line
    // is one event that stream-desktop.mjs has already checked:
    //   R | K | k <code> <0|1> | b <0-2> <0|1> [x y] | m x y | r dx dy | w dy | p s0..s6
    // where x and y run from 0 to 1 across the selected monitor.
    static bool Num(string s, double lo, double hi, out double v) {
        return Double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out v)
            && v >= lo && v <= hi;
    }
    static bool Int(string s, int lo, int hi, out int v) {
        return Int32.TryParse(s, System.Globalization.NumberStyles.AllowLeadingSign, System.Globalization.CultureInfo.InvariantCulture, out v)
            && v >= lo && v <= hi;
    }
    public static void Run(int left, int top, int width, int height) {
        var clock = System.Diagnostics.Stopwatch.StartNew();
        long lastKeep = -10000;
        int[] padLimits = { 65535, 255, 255, 32767, 32767, 32767, 32767 };
        string line;
        while ((line = Console.In.ReadLine()) != null) {
            if (line.Length == 0 || line.Length > 200) continue;
            string[] a = line.Split(' ');
            string t = a[0];
            if (t == "R") { Release(); lastKeep = -10000; continue; }
            if (t == "K") { lastKeep = clock.ElapsedMilliseconds; continue; }
            if (clock.ElapsedMilliseconds - lastKeep > 8000) continue;
            double fx, fy;
            int b, down, ix, iy;
            switch (t) {
                case "k":
                    if (a.Length == 3 && Int(a[2], 0, 1, out down)) Keyboard(a[1], down == 1);
                    break;
                case "b":
                    if (a.Length < 3 || !Int(a[1], 0, 2, out b) || !Int(a[2], 0, 1, out down)) break;
                    if (a.Length == 5 && Num(a[3], 0, 1, out fx) && Num(a[4], 0, 1, out fy))
                        ButtonAt(b, down == 1, left + (int)Math.Round(fx * (width - 1)), top + (int)Math.Round(fy * (height - 1)));
                    else Button(b, down == 1);
                    break;
                case "m":
                    if (a.Length == 3 && Num(a[1], 0, 1, out fx) && Num(a[2], 0, 1, out fy))
                        Move(left + (int)Math.Round(fx * (width - 1)), top + (int)Math.Round(fy * (height - 1)));
                    break;
                case "r":
                    if (a.Length == 3 && Int(a[1], -2048, 2048, out ix) && Int(a[2], -2048, 2048, out iy)) Relative(ix, iy);
                    break;
                case "w":
                    if (a.Length == 2 && Int(a[1], -480, 480, out iy)) Wheel(iy);
                    break;
                case "p":
                    if (a.Length != 8) break;
                    var s = new int[7];
                    bool ok = true;
                    for (int i = 0; i < 7 && ok; i++) ok = Int(a[i + 1], i < 3 ? 0 : -padLimits[i], padLimits[i], out s[i]);
                    if (ok) Gamepad(s);
                    break;
            }
        }
    }
}
'@

[DesktopStreamInput]::SetDpi()
$screens = @([Windows.Forms.Screen]::PrimaryScreen) + @([Windows.Forms.Screen]::AllScreens | Where-Object { -not $_.Primary })
if ($Monitor -ge $screens.Count) { throw "Monitor $Monitor is unavailable. The primary monitor is index 0." }
$display = $screens[$Monitor]
$bounds = $display.Bounds
[Console]::Out.WriteLine("Monitor $Monitor ($($display.DeviceName), $($bounds.Width)x$($bounds.Height))")
# A game on this PC can take every CPU core. Run input ahead of it so clicks
# and keys don't wait behind it.
try { [Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'AboveNormal' } catch {}
try {
    [DesktopStreamInput]::Run($bounds.X, $bounds.Y, $bounds.Width, $bounds.Height)
} finally {
    [DesktopStreamInput]::Release()
    [DesktopStreamInput]::ClosePad()
}
