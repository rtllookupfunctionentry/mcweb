// Angry Birds Collection runtime: wraps the wasm ARM emulator (abemu) and lets JS stand-ins
// (GL, JNI, Java glue) be called by the guest. Works in the browser and in Node (tests).

export class Emu {
	constructor(M) {
		this.M = M;
		this.js = [];           // trap index -> handler(a: Args)
		this.mod = -1;
		this.logLines = [];
		this.onLog = null;
	}

	static async create(createModule, opts = {}) {
		let emu;
		const M = await createModule({
			hleCall: (idx, cpu) => emu.dispatch(idx, cpu),
			emuLog: s => emu.log(s),
			onFileSaved: (p, d) => emu.onFileSaved && emu.onFileSaved(p, d),
			onFileMissing: p => (emu.onFileMissing ? emu.onFileMissing(p) : 0),
			print: s => emu && emu.log('[wasm] ' + s),
			printErr: s => emu && emu.log('[wasm!] ' + s),
			...(opts.moduleArgs || {}),
		});
		emu = new Emu(M);
		M._emu_init();
		emu.cpu = M._emu_main_cpu();
		return emu;
	}

	// ARM -> wasm translation of hot code (runtime/jit.js); off when the build has no JIT exports
	async enableJit(opts) {
		if (!this.M.wasmTable || !this.M._jit_interp) return null;
		const { Jit } = await import('./jit.js');
		this.jit = new Jit(this, opts);
		return this.jit;
	}

	log(s) {
		if (this.onLog) this.onLog(s);
		else console.log(s);
	}

	get u8() { return this.M.HEAPU8; }
	get u32() { return this.M.HEAPU32; }
	get i32() { return this.M.HEAP32; }
	get f32() { return this.M.HEAPF32; }

	// ---- memory helpers
	malloc(n) { return this.M._malloc(n) >>> 0; }
	free(p) { this.M._free(p); }
	cstr(s) { const n = this.M.lengthBytesUTF8(s) + 1, p = this.malloc(n); this.M.stringToUTF8(s, p, n); return p; }
	str(p) { return p ? this.M.UTF8ToString(p) : null; }
	rd32(a) { return this.u32[a >>> 2] >>> 0; }
	wr32(a, v) { this.u32[a >>> 2] = v; }
	bytes(p, n) { return this.u8.subarray(p, p + n); }
	put(bytes) { const p = this.malloc(bytes.length || 1); this.u8.set(bytes, p); return p; }

	// ---- stand-ins
	register(name, fn) {
		const p = this.cstr(name);
		const idx = this.M._emu_register_js(p);
		this.free(p);
		this.js[idx] = { name, fn };
		return idx;
	}
	registerAll(table) { for (const [k, fn] of Object.entries(table)) this.register(k, fn); }
	addr(idx) { return this.M._emu_hle_addr(idx) >>> 0; }

	dispatch(idx, cpu) {
		const h = this.js[idx];
		if (!h) { this.log(`no JS stand-in for trap ${idx}`); return; }
		const a = new Args(this, cpu);
		try {
			h.fn(a);
		} catch (e) {
			this.log(`JS stand-in ${h.name} threw: ${e && e.stack || e}`);
			throw e;
		}
	}

	table(indices) {
		const p = this.malloc(indices.length * 4);
		this.M.HEAP32.set(Int32Array.from(indices), p >>> 2);
		const t = this.M._emu_table(p, indices.length) >>> 0;
		this.free(p);
		return t;
	}

	// ---- loading
	load(bytes, name) {
		const p = this.put(bytes);
		const n = this.cstr(name);
		this.mod = this.M._emu_load(p, bytes.length, n);
		this.free(n);
		this.free(p);
		if (this.mod < 0) throw new Error('ELF load failed: ' + name);
		return this.mod;
	}
	runInit() { if (this.M._emu_run_init(this.mod) !== 0) throw new Error('library start-up code faulted'); }
	sym(name) { const p = this.cstr(name); const a = this.M._emu_sym(this.mod, p) >>> 0; this.free(p); return a; }
	symbolize(a) { return this.str(this.M._emu_symbolize(a)); }

	// Call guest fn with AAPCS words (numbers, or {i64} / {f32} / {f64} objects). Returns r0 (and .hi).
	call(fn, args = [], cpu = 0) {
		const words = [];
		for (const v of args) {
			if (typeof v === 'number') words.push(v >>> 0);
			else if (typeof v === 'boolean') words.push(v ? 1 : 0);
			else if (v && v.f32 !== undefined) { F32[0] = v.f32; words.push(U32F[0]); }
			else if (v && (v.i64 !== undefined || v.f64 !== undefined)) {
				if (words.length & 1) words.push(0);
				let lo, hi;
				if (v.f64 !== undefined) { F64[0] = v.f64; lo = U32D[0]; hi = U32D[1]; }
				else { const b = BigInt.asUintN(64, BigInt(v.i64)); lo = Number(b & 0xFFFFFFFFn); hi = Number(b >> 32n); }
				words.push(lo, hi);
			} else words.push(0);
		}
		const p = this.malloc(words.length * 4 + 4);
		for (let i = 0; i < words.length; i++) this.u32[(p >>> 2) + i] = words[i];
		const r = this.M._emu_call_on(cpu, fn, words.length, p) >>> 0;
		this.free(p);
		this.lastHi = this.M._emu_ret_hi() >>> 0;
		if (this.M._emu_faulted()) {
			this.M._emu_clear_fault();
			throw new Error('guest fault in ' + this.symbolize(fn));
		}
		return r;
	}
	steps() { return this.M._emu_steps(); }
	runThreads(budget = 2000000) { return this.M._emu_run_threads(budget); }

	// ---- files
	vfsPut(path, bytes) { const p = this.cstr(path); const d = this.put(bytes); this.M._emu_vfs_put_owned(p, d, bytes.length); this.free(p); }
	vfsRoot(path) { const p = this.cstr(path); this.M._emu_vfs_add_root(p); this.free(p); }
}

const F32 = new Float32Array(1), U32F = new Uint32Array(F32.buffer);
const F64 = new Float64Array(1), U32D = new Uint32Array(F64.buffer);
export function f32bits(f) { F32[0] = f; return U32F[0]; }
export function bitsf32(u) { U32F[0] = u; return F32[0]; }
export function bitsf64(lo, hi) { U32D[0] = lo; U32D[1] = hi; return F64[0]; }

// Argument reader for a stand-in call (soft-float AAPCS).
export class Args {
	constructor(emu, cpu) { this.e = emu; this.cpu = cpu >>> 0; }
	r(i) { return this.e.u32[(this.cpu >>> 2) + i] >>> 0; }
	setr(i, v) { this.e.u32[(this.cpu >>> 2) + i] = v; }
	get sp() { return this.r(13); }
	get lr() { return this.r(14); }
	u(i) { return i < 4 ? this.r(i) : this.e.rd32(this.sp + 4 * (i - 4)); }
	i(i) { return this.u(i) | 0; }
	f(i) { return bitsf32(this.u(i)); }
	d(i) { return bitsf64(this.u(i), this.u(i + 1)); }
	s(i) { return this.e.str(this.u(i)); }
	ret(v) { this.setr(0, (typeof v === 'boolean' ? (v ? 1 : 0) : v) >>> 0); }
	retf(f) { this.setr(0, f32bits(f)); }
	ret64(lo, hi) { this.setr(0, lo >>> 0); this.setr(1, hi >>> 0); }
	retd(d) { F64[0] = d; this.setr(0, U32D[0]); this.setr(1, U32D[1]); }
	// variadic walker starting at argument index `first`
	va(first) { return new VaRegs(this, first); }
	vaList(ptr) { return new VaList(this.e, ptr); }
}

class VaRegs {
	constructor(a, first) { this.a = a; this.reg = first < 4 ? first : 4; this.sp = a.sp + (first > 4 ? 4 * (first - 4) : 0); }
	w() { if (this.reg < 4) return this.a.r(this.reg++); const v = this.a.e.rd32(this.sp); this.sp += 4; return v; }
	w64() {
		if (this.reg < 4) { if (this.reg & 1) this.reg++; if (this.reg < 4) { const lo = this.a.r(this.reg), hi = this.a.r(this.reg + 1); this.reg += 2; return [lo, hi]; } }
		this.reg = 4; this.sp = (this.sp + 7) & ~7;
		const lo = this.a.e.rd32(this.sp), hi = this.a.e.rd32(this.sp + 4); this.sp += 8; return [lo, hi];
	}
}
class VaList {
	constructor(e, p) { this.e = e; this.p = p >>> 0; }
	w() { const v = this.e.rd32(this.p); this.p += 4; return v; }
	w64() { this.p = (this.p + 7) & ~7; const lo = this.e.rd32(this.p), hi = this.e.rd32(this.p + 4); this.p += 8; return [lo, hi]; }
}
export class JValues {
	constructor(e, p) { this.e = e; this.p = p >>> 0; }
	w() { const v = this.e.rd32(this.p); this.p += 8; return v; }
	w64() { const lo = this.e.rd32(this.p), hi = this.e.rd32(this.p + 4); this.p += 8; return [lo, hi]; }
	isJValue = true;
}

// ---------------------------------------------------------------- zip reading (APKs, game files)
export async function inflateRaw(bytes) {
	if (typeof DecompressionStream !== 'undefined') {
		const ds = new DecompressionStream('deflate-raw');
		const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
		return new Uint8Array(await out.arrayBuffer());
	}
	const zlib = await import('node:zlib');
	return new Uint8Array(zlib.inflateRawSync(bytes));
}

export function zipIndex(buf) {
	const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	let eocd = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
	if (eocd < 0) throw new Error('not a zip file');
	let n = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true);
	const td = new TextDecoder();
	const out = new Map();
	for (let k = 0; k < n; k++) {
		if (dv.getUint32(off, true) !== 0x02014b50) throw new Error('bad zip directory');
		const method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true), usize = dv.getUint32(off + 24, true);
		const nl = dv.getUint16(off + 28, true), xl = dv.getUint16(off + 30, true), cl = dv.getUint16(off + 32, true);
		const lho = dv.getUint32(off + 42, true);
		const name = td.decode(buf.subarray(off + 46, off + 46 + nl));
		out.set(name, { name, method, csize, usize, lho });
		off += 46 + nl + xl + cl;
	}
	return out;
}

export async function zipRead(buf, ent) {
	const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	const o = ent.lho;
	const start = o + 30 + dv.getUint16(o + 26, true) + dv.getUint16(o + 28, true);
	const raw = buf.subarray(start, start + ent.csize);
	if (ent.method === 0) return raw;
	if (ent.method === 8) return inflateRaw(raw);
	throw new Error('zip method ' + ent.method);
}
