# Disassembles every .dxbc under a folder (from shader-dump.mjs) to .asm next
# to it, with Windows' own d3dcompiler_47.dll.
#   powershell -File dxbc-disasm.ps1 <dir>
param([string]$Dir)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Dis {
	[ComImport, Guid("8BA5FB08-5195-40e2-AC58-0D989C3A0102"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
	interface IBlob { [PreserveSig] IntPtr GetBufferPointer(); [PreserveSig] UIntPtr GetBufferSize(); }
	[DllImport("d3dcompiler_47.dll")]
	static extern int D3DDisassemble(byte[] src, UIntPtr size, uint flags, string comments, out IBlob text);
	public static string Run(byte[] code) {
		IBlob b;
		int hr = D3DDisassemble(code, (UIntPtr)code.Length, 0, null, out b);
		if (hr != 0) return "// D3DDisassemble failed 0x" + hr.ToString("x");
		return Marshal.PtrToStringAnsi(b.GetBufferPointer(), (int)b.GetBufferSize()).TrimEnd('\0');
	}
}
"@
$n = 0
Get-ChildItem -Path $Dir -Recurse -Filter *.dxbc | ForEach-Object {
	$asm = [IO.Path]::ChangeExtension($_.FullName, ".asm")
	if (-not (Test-Path $asm)) { [IO.File]::WriteAllText($asm, [Dis]::Run([IO.File]::ReadAllBytes($_.FullName))); $n++ }
}
"disassembled $n"
