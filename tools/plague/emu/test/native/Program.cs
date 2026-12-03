// Runs the real PlagueExternal.dll (on Windows) on generated game data and
// records what each call did, so the emulator can replay the same calls and
// be checked byte for byte (../replay.c).
//
//   dotnet run -c Release -- <PlagueExternal.dll> <layout-sp.json> <out.bin> [scenarios] [calls] [seed]
//
// The DLL's start-up code picks AVX/FMA paths on a modern CPU; the emulator
// reports an SSE2-only CPU, so the same choices are forced here first.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

unsafe static class Program {
	// Every function the game calls. Signature: return type, then arguments.
	// D/C/L = disease, country and local-disease data; i int, l long, f float.
	static readonly (string Name, string Sig)[] Fns = {
		("DiseaseTest", "vD"), ("DiseaseUpdate", "vD"), ("DiseasePrepareTotals", "vD"), ("DiseaseCountryUpdate", "vDCL"),
		("DiseasePostCountryUpdate", "vDil"), ("DiseasePostLocalUpdate", "vDl"), ("DiseaseInitialise", "vD"),
		("GetGeneticDriftCost", "iDi"), ("CheckEvo", "iD"), ("SetEvoPoints", "vDi"), ("CheckTurn", "iD"), ("SetTurn", "vDi"),
		("DiseaseUpdate_Cure", "vD"), ("DiseasePrepareTotals_Cure", "vD"), ("DiseaseCountryUpdate_Cure", "vDCL"),
		("DiseasePostCountryUpdate_Cure", "vDil"), ("DiseasePostLocalUpdate_Cure", "vDil"), ("DiseasePostLocalUpdate_Cure2", "vDil"),
		("DiseaseUpdate_FakeNews", "vD"), ("DiseasePostCountryUpdate_FakeNews", "vDil"), ("DiseasePostLocalUpdate_FakeNews", "vDl"),
		("DiseaseUpdate_Vampire", "vD"), ("DiseasePrepareTotals_Vampire", "vD"), ("DiseaseCountryUpdate_Vampire", "vDCL"),
		("DiseasePostCountryUpdate_Vampire", "vDil"), ("DiseasePostLocalUpdate_Vampire", "vDl"),
		("CountryTest", "vC"), ("GetPublicOrderEffect", "fL"), ("UpdatePublicOrder", "vCfD"),
		("LocalDiseaseTest", "vL"), ("LocalDiseaseUpdate", "vLCD"), ("LocalDiseaseUpdateSecond", "vLCD"),
		("LocalSimianUpdateSecond", "vLCDi"), ("LocalDiseaseApeLabUpdate", "vLCDi"), ("LocalDiseaseApeActivityUpdate", "vLCDi"),
		("LocalDiseaseApeRampageUpdate", "vLCD"),
		("SeaTransfer", "iDLCLC"), ("AirTransfer", "iDLCLC"), ("LandTransfer", "iDLCLCi"), ("ZombieTransfer", "iDLCLC"), ("ApeTransfer", "iDLCLC"),
		("LocalDiseaseUpdate_Cure", "vLCD"), ("LocalDiseaseUpdate_Cure2", "vLCD"), ("LocalDiseaseUpdate_FakeNews", "vLCD"),
		("LocalDiseaseUpdate_Vampire", "vLCD"), ("LocalDiseaseUpdateSecond_Vampire", "vLCD"), ("LocalDiseaseUpdateThird_Vampire", "vLCD"),
		("LocalDiseaseUpdateFourth_Vampire", "vLCDfff"),
		("SeaTransfer_Vampire", "iDLCLC"), ("AirTransfer_Vampire", "iDLCLC"), ("LandTransfer_Vampire", "iDLCLCi"),
	};

	// The CRT's CPU-dispatch globals (RVAs in this DLL build) and the values its
	// start-up code picks on an SSE2-only CPU (read from the emulator).
	static readonly (int Rva, int Value)[] Dispatch = { (0x34018, 1), (0x3401c, 2), (0x35050, 0), (0x35b50, 0), (0x35b54, 0) };

	const int NBUF = 5; // D, C0, C1, L0, L1
	static readonly string[] BufClass = { "SPDiseaseData", "SPCountryData", "SPCountryData", "SPLocalDiseaseData", "SPLocalDiseaseData" };

	record Field(string Name, string Kind, int Offset, int Size, string Init, int[] Range);

	// ---- callbacks: deterministic stand-ins for the game's random numbers ----

	static ulong cb;
	static readonly List<(byte K, ulong A, ulong B, ulong R)> log = new();

	static ulong Next() {
		ulong z = cb += 0x9E3779B97F4A7C15UL;
		z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9UL;
		z = (z ^ (z >> 27)) * 0x94D049BB133111EBUL;
		return z ^ (z >> 31);
	}

	[UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvCdecl) })]
	static float FloatRand(float min, float max) {
		ulong x = Next();
		float u = (float)(x >> 40) * (1.0f / 16777216.0f);
		float r = min + u * (max - min);
		if (float.IsNaN(r)) r = BitConverter.Int32BitsToSingle(0x7FC00000);
		log.Add((1, BitConverter.SingleToUInt32Bits(min), BitConverter.SingleToUInt32Bits(max), BitConverter.SingleToUInt32Bits(r)));
		return r;
	}

	[UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvCdecl) })]
	static int IntRand(int min, int max) {
		ulong x = Next();
		int r = max < min ? min : (int)(min + (long)(x % (ulong)((long)max - min + 1)));
		log.Add((2, (uint)min, (uint)max, (uint)r));
		return r;
	}

	[UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvCdecl) })]
	static int GeneBonus(float val, int seed) {
		int r = (int)(Next() % 7);
		log.Add((3, BitConverter.SingleToUInt32Bits(val), (uint)seed, (uint)r));
		return r;
	}

	[UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvCdecl) })]
	static void Debug(byte* s) {
		ulong h = 14695981039346656037UL, n = 0;
		for (; s[n] != 0; n++) h = (h ^ s[n]) * 1099511628211UL;
		log.Add((4, h, n, 0));
	}

	// ---- inputs ----

	static ulong rs;
	static ulong R() {
		ulong z = rs += 0x9E3779B97F4A7C15UL;
		z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9UL;
		z = (z ^ (z >> 27)) * 0x94D049BB133111EBUL;
		return z ^ (z >> 31);
	}
	static double U() => (R() >> 11) * (1.0 / 9007199254740992.0);
	static int Pick(int n) => (int)(R() % (ulong)n);

	static float GenFloat(Field f) {
		int k = Pick(100);
		if (k < 15) return 0f;
		if (k < 25) return 1f;
		if (k < 35 && f.Init != null && float.TryParse(f.Init.TrimEnd('f'), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float v)) return v;
		if (k < 65) return (float)U();
		if (k < 80) return (float)(U() * 100);
		if (k < 90) return (float)(U() * 1e7);
		if (k < 95) return (float)(-U());
		float[] odd = { 1e-30f, -0f, 1e30f, float.Epsilon, 0.5f, 2f, 1e-7f };
		return odd[Pick(odd.Length)];
	}

	static long GenInt(Field f) {
		if (f.Range != null) {
			int hi = f.Name.Contains("Flag", StringComparison.OrdinalIgnoreCase) ? f.Range[1] * 2 - 1 : f.Range[1];
			return f.Range[0] + Pick(hi - f.Range[0] + 1);
		}
		int k = Pick(100);
		if (f.Kind == "i8") return Pick(2);
		if (f.Kind == "i64") return k < 20 ? 0 : k < 50 ? Pick(10000) : k < 85 ? (long)(U() * 1e9) : (long)(U() * 8e9);
		if (f.Init != null && long.TryParse(f.Init, out long v) && k < 10) return v;
		return k < 25 ? 0 : k < 40 ? 1 : k < 65 ? Pick(11) : k < 85 ? Pick(1001) : k < 95 ? Pick(1000001) : -1;
	}

	static void Fill(byte* p, List<Field> fields) {
		foreach (var f in fields) {
			switch (f.Kind) {
			case "f32": *(float*)(p + f.Offset) = GenFloat(f); break;
			case "f64": *(double*)(p + f.Offset) = GenFloat(f); break;
			case "ref": *(long*)(p + f.Offset) = 0; break;
			case "i8": p[f.Offset] = (byte)GenInt(f); break;
			case "i16": *(short*)(p + f.Offset) = (short)GenInt(f); break;
			case "i64": *(long*)(p + f.Offset) = GenInt(f); break;
			default: *(int*)(p + f.Offset) = (int)GenInt(f); break;
			}
		}
	}

	// ---- calls ----

	static ulong Invoke(nint fp, string sig, ulong[] a) {
		switch (sig) {
		case "vD": case "vC": case "vL": ((delegate* unmanaged[Cdecl]<nint, void>)fp)((nint)a[0]); return 0;
		case "vDCL": case "vLCD": ((delegate* unmanaged[Cdecl]<nint, nint, nint, void>)fp)((nint)a[0], (nint)a[1], (nint)a[2]); return 0;
		case "vDil": ((delegate* unmanaged[Cdecl]<nint, int, long, void>)fp)((nint)a[0], (int)a[1], (long)a[2]); return 0;
		case "vDl": ((delegate* unmanaged[Cdecl]<nint, long, void>)fp)((nint)a[0], (long)a[1]); return 0;
		case "iDi": return (uint)((delegate* unmanaged[Cdecl]<nint, int, int>)fp)((nint)a[0], (int)a[1]);
		case "iD": return (uint)((delegate* unmanaged[Cdecl]<nint, int>)fp)((nint)a[0]);
		case "vDi": ((delegate* unmanaged[Cdecl]<nint, int, void>)fp)((nint)a[0], (int)a[1]); return 0;
		case "fL": return BitConverter.SingleToUInt32Bits(((delegate* unmanaged[Cdecl]<nint, float>)fp)((nint)a[0]));
		case "vCfD": ((delegate* unmanaged[Cdecl]<nint, float, nint, void>)fp)((nint)a[0], BitConverter.UInt32BitsToSingle((uint)a[1]), (nint)a[2]); return 0;
		case "vLCDi": ((delegate* unmanaged[Cdecl]<nint, nint, nint, int, void>)fp)((nint)a[0], (nint)a[1], (nint)a[2], (int)a[3]); return 0;
		case "iDLCLC": return (uint)((delegate* unmanaged[Cdecl]<nint, nint, nint, nint, nint, int>)fp)((nint)a[0], (nint)a[1], (nint)a[2], (nint)a[3], (nint)a[4]);
		case "iDLCLCi": return (uint)((delegate* unmanaged[Cdecl]<nint, nint, nint, nint, nint, int, int>)fp)((nint)a[0], (nint)a[1], (nint)a[2], (nint)a[3], (nint)a[4], (int)a[5]);
		case "vLCDfff":
			((delegate* unmanaged[Cdecl]<nint, nint, nint, float, float, float, void>)fp)((nint)a[0], (nint)a[1], (nint)a[2],
				BitConverter.UInt32BitsToSingle((uint)a[3]), BitConverter.UInt32BitsToSingle((uint)a[4]), BitConverter.UInt32BitsToSingle((uint)a[5]));
			return 0;
		}
		throw new Exception("unknown signature " + sig);
	}

	static int Main(string[] args) {
		if (args.Length < 3) { Console.Error.WriteLine("usage: <dll> <layout.json> <out.bin> [scenarios] [calls] [seed]"); return 2; }
		int scenarios = args.Length > 3 ? int.Parse(args[3]) : 50, calls = args.Length > 4 ? int.Parse(args[4]) : 40;
		ulong seed = args.Length > 5 ? ulong.Parse(args[5]) : 1;

		var layouts = new Dictionary<string, (int Size, List<Field> Fields)>();
		foreach (var c in JsonDocument.Parse(File.ReadAllText(args[1])).RootElement.EnumerateArray()) {
			var fields = new List<Field>();
			foreach (var f in c.GetProperty("fields").EnumerateArray()) {
				int[] range = f.TryGetProperty("range", out var rg) ? new[] { rg[0].GetInt32(), rg[1].GetInt32() } : null;
				string init = f.TryGetProperty("init", out var iv) && iv.ValueKind == JsonValueKind.String ? iv.GetString() : null;
				fields.Add(new Field(f.GetProperty("name").GetString(), f.GetProperty("kind").GetString(), f.GetProperty("offset").GetInt32(), f.GetProperty("size").GetInt32(), init, range));
			}
			layouts[c.GetProperty("name").GetString()] = (c.GetProperty("size").GetInt32(), fields);
		}

		nint dll = NativeLibrary.Load(Path.GetFullPath(args[0]));
		foreach (var (rva, value) in Dispatch) *(int*)(dll + rva) = value;
		nint Export(string n) => NativeLibrary.GetExport(dll, n);
		((delegate* unmanaged[Cdecl]<nint, void>)Export("SetFloatRandFunction"))((nint)(delegate* unmanaged[Cdecl]<float, float, float>)&FloatRand);
		((delegate* unmanaged[Cdecl]<nint, void>)Export("SetIntRandFunction"))((nint)(delegate* unmanaged[Cdecl]<int, int, int>)&IntRand);
		((delegate* unmanaged[Cdecl]<nint, void>)Export("SetOutbreakGeneBonusValueFunction"))((nint)(delegate* unmanaged[Cdecl]<float, int, int>)&GeneBonus);
		((delegate* unmanaged[Cdecl]<nint, void>)Export("SetDebugFunction"))((nint)(delegate* unmanaged[Cdecl]<byte*, void>)&Debug);
		var fps = new nint[Fns.Length];
		for (int i = 0; i < Fns.Length; i++) fps[i] = Export(Fns[i].Name);

		var bufs = new byte*[NBUF];
		var sizes = new int[NBUF];
		for (int i = 0; i < NBUF; i++) {
			sizes[i] = layouts[BufClass[i]].Size;
			bufs[i] = (byte*)NativeMemory.AlignedAlloc((nuint)sizes[i], 16);
		}

		using var w = new BinaryWriter(File.Create(args[2]));
		w.Write(Encoding.ASCII.GetBytes("PLGT"));
		w.Write(1);
		w.Write(Fns.Length);
		foreach (var (n, s) in Fns) { w.Write(n); w.Write(s); }
		w.Write(NBUF);
		for (int i = 0; i < NBUF; i++) {
			var fl = layouts[BufClass[i]].Fields;
			w.Write(sizes[i]);
			w.Write(fl.Count);
			foreach (var f in fl) { w.Write(f.Name); w.Write(f.Offset); w.Write(f.Size); }
		}
		void Buffers() { for (int i = 0; i < NBUF; i++) w.Write(new ReadOnlySpan<byte>(bufs[i], sizes[i])); }

		int total = 0;
		var faults = new Dictionary<int, int>();
		for (int sc = 0; sc < scenarios; sc++) {
			rs = seed * 1000003 + (ulong)sc;
			for (int i = 0; i < NBUF; i++) Fill(bufs[i], layouts[BufClass[i]].Fields);
			w.Write((byte)1);
			Buffers();
			for (int k = 0; k < calls; k++) {
				int fi = Pick(Fns.Length);
				var (name, sig) = Fns[fi];
				int side = Pick(2), c = 1 + side, l = 3 + side, c2 = 2 - side, l2 = 4 - side;
				var a = new List<ulong>();
				var kinds = new List<byte>();
				int nc = 0, nl = 0; // a transfer's second country/local is the other side
				foreach (char ch in sig.Substring(1)) {
					switch (ch) {
					case 'D': kinds.Add(0); a.Add(0); break;
					case 'C': kinds.Add(0); a.Add((ulong)(nc++ == 0 ? c : c2)); break;
					case 'L': kinds.Add(0); a.Add((ulong)(nl++ == 0 ? l : l2)); break;
					// countryCount (the "il" pair) is never 0 in the game
					case 'i': kinds.Add(1); a.Add((uint)(sig.EndsWith("il") ? 1 + Pick(200) : Pick(4) == 0 ? Pick(2) : Pick(4) == 0 ? Pick(201) : Pick(11))); break;
					case 'l': kinds.Add(2); a.Add((ulong)(long)(U() * 8e9)); break;
					case 'f': kinds.Add(3); a.Add(BitConverter.SingleToUInt32Bits(Pick(5) == 0 ? (float)(U() * 100) : (float)U())); break;
					}
				}
				var argv = a.ToArray();
				var ptrs = (ulong[])argv.Clone();
				for (int j = 0; j < argv.Length; j++) if (kinds[j] == 0) ptrs[j] = (ulong)(nint)bufs[(int)argv[j]];
				ulong cbseed = seed * 0x100000001B3UL + (ulong)total * 7919 + 17;
				cb = cbseed;
				log.Clear();
				ulong ret;
				try {
					ret = Invoke(fps[fi], sig, ptrs);
				} catch (Exception ex) when (ex is DivideByZeroException || ex is OverflowException) {
					// The DLL itself crashed on this input (the game never gives it such data):
					// recorded so the replay skips it and carries on from the same data.
					faults[fi] = faults.GetValueOrDefault(fi) + 1;
					w.Write((byte)3);
					w.Write((ushort)fi);
					Buffers();
					total++;
					continue;
				}
				w.Write((byte)2);
				w.Write((ushort)fi);
				w.Write((byte)argv.Length);
				for (int j = 0; j < argv.Length; j++) { w.Write(kinds[j]); w.Write(argv[j]); }
				w.Write(cbseed);
				w.Write(ret);
				w.Write(log.Count);
				foreach (var e in log) { w.Write(e.K); w.Write(e.A); w.Write(e.B); w.Write(e.R); }
				Buffers();
				w.Flush();
				total++;
			}
		}
		w.Write((byte)0);
		Console.WriteLine($"{total} calls in {scenarios} scenarios written to {args[2]}");
		foreach (var (fi, n) in faults) Console.WriteLine($"  {Fns[fi].Name}: the DLL crashed {n} times (skipped)");
		return 0;
	}
}
