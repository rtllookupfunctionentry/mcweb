# Disassembles every *.dxbc in a folder to *.asm with Windows' own
# d3dcompiler_47.dll (D3DDisassemble). Dev tool for reading the game's
# shaders; see shader-dump.mjs.
param([Parameter(Mandatory = $true)][string]$Dir)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("8BA5FB08-5195-40e2-AC58-0D989C3A0102"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ID3DBlob { [PreserveSig] IntPtr GetBufferPointer(); [PreserveSig] UIntPtr GetBufferSize(); }
public static class Dxbc {
	[DllImport("d3dcompiler_47.dll")]
	static extern int D3DDisassemble(byte[] src, UIntPtr size, uint flags, [MarshalAs(UnmanagedType.LPStr)] string comments, out ID3DBlob text);
	public static string Disassemble(byte[] code) {
		ID3DBlob b;
		int hr = D3DDisassemble(code, (UIntPtr)code.Length, 0, null, out b);
		if (hr != 0) return "; D3DDisassemble failed 0x" + hr.ToString("x8");
		return Marshal.PtrToStringAnsi(b.GetBufferPointer(), (int)b.GetBufferSize()).TrimEnd('\0');
	}
}
"@
foreach ($f in Get-ChildItem -Path $Dir -Filter *.dxbc) {
	$text = [Dxbc]::Disassemble([IO.File]::ReadAllBytes($f.FullName))
	[IO.File]::WriteAllText(($f.FullName -replace '\.dxbc$', '.asm'), $text)
}
