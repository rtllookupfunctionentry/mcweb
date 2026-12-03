using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal static class ExplorerPicker
{
    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    private class FileOpenDialog {}

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Filter
    {
        public string Name;
        public string Pattern;
    }

    [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface FileDialog
    {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(uint count, [MarshalAs(UnmanagedType.LPArray)] Filter[] filters);
        void SetFileTypeIndex(uint index);
        void GetFileTypeIndex(out uint index);
        void Advise(IntPtr events, out uint cookie);
        void Unadvise(uint cookie);
        void SetOptions(uint options);
        void GetOptions(out uint options);
        void SetDefaultFolder(IntPtr folder);
        void SetFolder(IntPtr folder);
        void GetFolder(out IntPtr folder);
        void GetCurrentSelection(out IntPtr item);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetFileName(out IntPtr name);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void GetResult(out ShellItem item);
    }

    [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ShellItem
    {
        void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IntPtr result);
        void GetParent(out ShellItem parent);
        void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 3) return 2;
        if (args[0] != "folder" && args[0] != "exe" && args[0] != "image") return 2;
        var dialog = (FileDialog)new FileOpenDialog();
        try
        {
            uint options;
            dialog.GetOptions(out options);
            const uint filesystem = 0x40, pathExists = 0x800, fileExists = 0x1000, pickFolders = 0x20;
            bool folder = args[0] == "folder";
            dialog.SetOptions(options | filesystem | pathExists | (folder ? pickFolders : fileExists));
            dialog.SetTitle(folder ? "Choose a folder" : args[0] == "exe" ? "Choose a Windows program" : "Choose an image");
            if (!folder)
            {
                var filter = args[0] == "exe"
                    ? new Filter { Name = "Windows programs", Pattern = "*.exe" }
                    : new Filter { Name = "Images", Pattern = "*.png;*.jpg;*.jpeg;*.webp;*.bmp" };
                dialog.SetFileTypes(1, new[] { filter });
            }
            if (args[2] == "--check") return 0;
            IntPtr owner = IntPtr.Zero;
            int pid;
            if (Int32.TryParse(args[2], out pid) && pid > 0)
            {
                try { using (var process = Process.GetProcessById(pid)) owner = process.MainWindowHandle; }
                catch (ArgumentException) {}
            }
            int result;
            if (owner != IntPtr.Zero) result = dialog.Show(owner);
            else
            {
                using (var window = new Form { TopMost = true, ShowInTaskbar = false, Opacity = 0,
                    StartPosition = FormStartPosition.CenterScreen, Width = 1, Height = 1 })
                {
                    window.Show();
                    window.Activate();
                    result = dialog.Show(window.Handle);
                }
            }
            if (result == unchecked((int)0x800704C7)) return 0;
            Marshal.ThrowExceptionForHR(result);
            ShellItem item;
            dialog.GetResult(out item);
            try
            {
                string value;
                item.GetDisplayName(0x80058000, out value);
                File.WriteAllText(args[1], value);
            }
            finally { Marshal.ReleaseComObject(item); }
            return 0;
        }
        finally { Marshal.ReleaseComObject(dialog); }
    }
}
