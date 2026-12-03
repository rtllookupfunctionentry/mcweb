// The disease simulation for the browser build: the game's own
// PlagueExternal.dll, packed into the game file as a resource, runs in an
// x86-64 emulator (Plugins/WebGL/MCWebPlague.c). The game's
// [DllImport("PlagueExternal")] functions call Call() instead, and its pinned
// data objects become MCWebPin (tools/plague/scripts/webpatch.mjs).
using System;
using System.Runtime.InteropServices;
using AOT;
using UnityEngine;

public static unsafe class MCWebPlague
{
	[DllImport("__Internal")] static extern int MCWebPlague_Load(byte* dll, int len, IntPtr floatRand, IntPtr intRand, IntPtr gene, IntPtr debug);
	[DllImport("__Internal")] static extern int MCWebPlague_Find(string name);
	[DllImport("__Internal")] static extern long MCWebPlague_Call(int fn, int n, long* args, int floats);
	[DllImport("__Internal")] static extern float MCWebPlague_RetFloat();
	[DllImport("__Internal")] static extern long MCWebPlague_Host(int which);
	[DllImport("__Internal")] static extern IntPtr MCWebPlague_Error();

	delegate float FloatRandFn(float min, float max);
	delegate int IntRandFn(int min, int max);
	delegate int GeneFn(float val, int seed);
	delegate void DebugFn(IntPtr text);

	// The DLL's callbacks, as the game sets them up (SPPluginManager).
	[MonoPInvokeCallback(typeof(FloatRandFn))]
	static float FloatRand(float min, float max) { return ModelUtils.FloatRand(min, max); }

	[MonoPInvokeCallback(typeof(IntRandFn))]
	static int IntRand(int min, int max) { return ModelUtils.IntRand(min, max); }

	[MonoPInvokeCallback(typeof(GeneFn))]
	static int Gene(float val, int seed) { return ModelUtils.GeneBonusValueFunction(val, seed); }

	[MonoPInvokeCallback(typeof(DebugFn))]
	static void DebugText(IntPtr text) { Debug.Log("::External Debug:: " + Marshal.PtrToStringAnsi(text)); }

	static readonly FloatRandFn floatRand = FloatRand;
	static readonly IntRandFn intRand = IntRand;
	static readonly GeneFn gene = Gene;
	static readonly DebugFn debugText = DebugText;

	// 0 not started, 1 running, -1 can't run
	static int state;

	static bool Ready()
	{
		if (state != 0) return state > 0;
		state = -1;
		string problem = MCWebPlagueLayout.Check();
		if (problem != null)
		{
			Debug.LogError("MC-Web: the disease simulation can't run in this build: " + problem);
			return false;
		}
		TextAsset dll = Resources.Load<TextAsset>("MCWebPlague/PlagueExternal");
		if (dll == null)
		{
			Debug.LogError("MC-Web: the game file has no PlagueExternal.dll");
			return false;
		}
		byte[] bytes = dll.bytes;
		int result;
		fixed (byte* p = bytes)
		{
			result = MCWebPlague_Load(p, bytes.Length, Marshal.GetFunctionPointerForDelegate(floatRand), Marshal.GetFunctionPointerForDelegate(intRand),
				Marshal.GetFunctionPointerForDelegate(gene), Marshal.GetFunctionPointerForDelegate(debugText));
		}
		Resources.UnloadAsset(dll);
		if (result != 0)
		{
			Debug.LogError("MC-Web: PlagueExternal.dll didn't start: " + Marshal.PtrToStringAnsi(MCWebPlague_Error()));
			return false;
		}
		state = 1;
		return true;
	}

	// `id` is the caller's slot for the function's number (-1 until found).
	public static long Call(ref int id, string name, int n, long* args, int floats)
	{
		if (id == -1)
		{
			id = Ready() ? MCWebPlague_Find(name) : -2;
			if (id == -1)
			{
				id = -2;
				Debug.LogError("MC-Web: PlagueExternal.dll has no " + name);
			}
		}
		return id < 0 ? 0 : MCWebPlague_Call(id, n, args, floats);
	}

	public static float RetFloat() { return MCWebPlague_RetFloat(); }

	// Arguments as the emulator takes them: pointers zero-extended, floats as bits.
	public static long P(IntPtr p) { return (long)(ulong)p.ToPointer(); }
	public static long F(float f) { return (long)(uint)BitConverter.SingleToInt32Bits(f); }

	// The DLL-side address of callback `which` (0 FloatRand, 1 IntRand, 2 gene bonus, 3 debug).
	public static long Host(int which) { return Ready() ? MCWebPlague_Host(which) : 0; }
}

// What GCHandle.Alloc(data, GCHandleType.Pinned) gave the game: the address
// of the object's first field. IL2CPP's garbage collector never moves objects.
public struct MCWebPin
{
	readonly IntPtr at;

	public MCWebPin(IntPtr at) { this.at = at; }

	public IntPtr AddrOfPinnedObject() { return at; }

	public void Free() { }
}
