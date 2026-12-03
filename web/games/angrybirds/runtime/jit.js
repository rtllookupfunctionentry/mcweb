// ARM -> wasm block translator. emu/jit.c asks for a block when an ARM-state address that a jump
// reaches has run often enough; this turns the instructions from there up to the next jump into
// one wasm function (guest registers and flags in locals, memory accessed directly, since guest
// addresses are wasm addresses), compiles a batch of them into a small module that imports the
// emulator's memory, and puts the functions into the emulator's function table. Instructions it
// doesn't translate call back into the interpreter (jit_interp) for that one instruction.
//
// The result must match the interpreter exactly: same registers, flags, memory, r15 and step count
// (test/cpu/run_vectors.mjs --jit runs the CPU vectors through it).

// cpu_t field offsets (emu/cpu.h); bit i of a register mask: r0..r14 = 0..14, nf/zf/cf/vf = 16..19
const OFF_T = 88, OFF_FPSCR = 96, OFF_V = 104, OFF_STEPS = 360, OFF_BUDGET = 368, OFF_EXCL = 392; // excl_addr, excl_valid
const NF = 16, ZF = 17, CF = 18, VF = 19, FLAGS = 0xF0000, ALL = 0xF7FFF;
const loc = (i) => (i < 15 ? i + 1 : i);
// temps (i32 locals 20..29, i64 30..32, f64 33..34)
const TA = 20, TB = 21, TV = 22, TC = 23, TX = 24, TY = 25, TR = 26, T1 = 27, TV2 = 28, TE = 29, L0 = 30, L1 = 31, FA = 33, FB = 34;
const N_I32 = 29, N_I64 = 3, N_F64 = 2;
const SV = (i) => OFF_V + 4 * i, DV = (i) => OFF_V + 8 * i;

// wasm opcodes
const IF = 0x04, ELSE = 0x05, END = 0x0B, RETURN = 0x0F, CALL = 0x10, RETURN_CALL_INDIRECT = 0x13, SELECT = 0x1B, VOID = 0x40;
const LGET = 0x20, LSET = 0x21, LTEE = 0x22;
const I32_LOAD = 0x28, I64_LOAD = 0x29, I32_LOAD8_S = 0x2C, I32_LOAD8_U = 0x2D, I32_LOAD16_S = 0x2E, I32_LOAD16_U = 0x2F;
const I32_STORE = 0x36, I64_STORE = 0x37, I32_STORE8 = 0x3A, I32_STORE16 = 0x3B;
const F32_LOAD = 0x2A, F64_LOAD = 0x2B, F32_STORE = 0x38, F64_STORE = 0x39;
const F64_EQ = 0x61, F64_LT = 0x63, F64_GT = 0x64;
const F32_DEMOTE = 0xB6, F64_PROMOTE = 0xBB, F64_FROM_I32_S = 0xB7, F64_FROM_I32_U = 0xB8;
// per width: load, store, add, sub, mul, div, neg, sqrt
const FOPS = { 0: [F32_LOAD, F32_STORE, 0x92, 0x93, 0x94, 0x95, 0x8C, 0x91], 1: [F64_LOAD, F64_STORE, 0xA0, 0xA1, 0xA2, 0xA3, 0x9A, 0x9F] };
const I32_CONST = 0x41, I64_CONST = 0x42;
const EQZ = 0x45, EQ = 0x46, NE = 0x47, LT_S = 0x48, LT_U = 0x49, GE_S = 0x4E, GE_U = 0x4F;
const I64_NE = 0x52;
const CLZ = 0x67, ADD = 0x6A, SUB = 0x6B, MUL = 0x6C, AND = 0x71, OR = 0x72, XOR = 0x73, SHL = 0x74, SHR_S = 0x75, SHR_U = 0x76, ROTL = 0x77, ROTR = 0x78;
const I64_ADD = 0x7C, I64_MUL = 0x7E, I64_AND = 0x83, I64_OR = 0x84, I64_XOR = 0x85, I64_SHL = 0x86, I64_SHR_U = 0x88, I64_LT_U = 0x54, I64_LE_U = 0x58;
const WRAP = 0xA7, EXT_S = 0xAC, EXT_U = 0xAD, EXT8_S = 0xC0, EXT16_S = 0xC1;

const CONT = 0, ENDED = 1, STOP = 2;
const MAXLEN = 64; // emu/jit.c JIT_MAXLEN: a block may start only when this many steps are left in the time slice
const ror = (x, n) => (n ? ((x >>> n) | (x << (32 - n))) >>> 0 : x >>> 0);
const popcount = (x) => { let n = 0; for (; x; x &= x - 1) n++; return n; };

function uleb(out, v) { v >>>= 0; do { let b = v & 0x7F; v >>>= 7; if (v) b |= 0x80; out.push(b); } while (v); }
function sleb(out, v) {
	v |= 0;
	for (;;) {
		const b = v & 0x7F; v >>= 7;
		if ((v === 0 && !(b & 0x40)) || (v === -1 && (b & 0x40))) { out.push(b); return; }
		out.push(b | 0x80);
	}
}

// One block's function body
class Emit {
	constructor(all, jt) { this.b = []; this.used = 0; this.dirty = 0; this.all = all; this.pc = 0; this.jt = jt; }
	op(...xs) { for (const x of xs) this.b.push(x); }
	i32(v) { this.b.push(I32_CONST); sleb(this.b, v); }
	i64(v) { this.b.push(I64_CONST); sleb(this.b, v); } // small constants only
	get(l) { this.b.push(LGET); uleb(this.b, l); }
	set(l) { this.b.push(LSET); uleb(this.b, l); }
	tee(l) { this.b.push(LTEE); uleb(this.b, l); }
	mem(op, off = 0) { this.b.push(op, 0); uleb(this.b, off); }
	R(r) { if (r === 15) { this.i32(this.pc + 8); return; } this.used |= 1 << r; this.get(loc(r)); }
	W(r) { this.used |= 1 << r; this.dirty |= 1 << r; this.set(loc(r)); }
	F(f) { this.used |= 1 << f; this.get(f); }
	WF(f) { this.used |= 1 << f; this.dirty |= 1 << f; this.set(f); }
	store(mask) { for (let i = 0; i < 20; i++) if (mask & (1 << i)) { this.get(0); this.get(loc(i)); this.mem(I32_STORE, 4 * i); } }
	load(mask) { for (let i = 0; i < 20; i++) if (mask & (1 << i)) { this.get(0); this.mem(I32_LOAD, 4 * i); this.set(loc(i)); } }
	steps(k) { this.get(0); this.get(0); this.mem(I64_LOAD, OFF_STEPS); this.i64(k); this.op(I64_ADD); this.tee(L1); this.mem(I64_STORE, OFF_STEPS); }
	setPC(v) { this.get(0); this.i32(v); this.mem(I32_STORE, 60); }
	// Go straight on to the next translated block (a tail call through jit.c's table) while the
	// thread's time slice lasts; else back to cpu_run. Needs steps() just before (L1 = new steps).
	// target: a constant address, or null = the address in local TE.
	chain(target) {
		if (!this.jt) { this.op(RETURN); return; }
		this.get(L1); this.i64(MAXLEN); this.op(I64_ADD); this.get(0); this.mem(I64_LOAD, OFF_BUDGET); this.op(I64_LE_U); this.op(IF, VOID);
		if (target === null) { this.get(TE); this.i32(2); this.op(SHR_U); this.i32(0xFFFF); this.op(AND); this.i32(12); this.op(MUL); this.i32(this.jt); this.op(ADD); }
		else this.i32(this.jt + ((target >>> 2) & 0xFFFF) * 12);
		this.tee(T1); this.mem(I32_LOAD, 0);
		if (target === null) this.get(TE); else this.i32(target);
		this.op(EQ); this.op(IF, VOID);
		this.get(T1); this.mem(I32_LOAD, 8); this.tee(T1); this.op(IF, VOID);
		this.get(0); this.get(T1); this.op(RETURN_CALL_INDIRECT, 0, 0);
		this.op(END, END, END, RETURN);
	}
	exitTo(k, target, thumb) {
		this.store(this.dirty); this.steps(k); this.setPC(target);
		if (thumb) { this.get(0); this.i32(1); this.mem(I32_STORE, OFF_T); this.op(RETURN); }
		else this.chain(target);
	}
	// interworking branch to the value in local t (BX, POP {pc}, LDR pc, MOV pc)
	exitBx(k, t) {
		this.store(this.dirty); this.steps(k);
		this.get(0); this.get(t); this.i32(1); this.op(AND); this.mem(I32_STORE, OFF_T);
		this.get(0); this.get(t); this.i32(-4); this.get(t); this.i32(1); this.op(AND); this.i32(1); this.op(SHL); this.op(OR); this.op(AND); this.tee(TE); this.mem(I32_STORE, 60);
		this.get(t); this.i32(1); this.op(AND); this.op(IF, VOID, RETURN, END); // to Thumb: the interpreter
		this.chain(null);
	}
	cond(c) {
		switch (c) {
		case 0: this.F(ZF); this.op(EQZ); break;
		case 1: this.F(ZF); break;
		case 2: this.F(CF); break;
		case 3: this.F(CF); this.op(EQZ); break;
		case 4: this.F(NF); this.i32(0); this.op(LT_S); break;
		case 5: this.F(NF); this.i32(0); this.op(GE_S); break;
		case 6: this.F(VF); this.i32(0); this.op(LT_S); break;
		case 7: this.F(VF); this.i32(0); this.op(GE_S); break;
		case 8: this.F(CF); this.F(ZF); this.i32(0); this.op(NE); this.op(AND); break;
		case 9: this.F(CF); this.op(EQZ); this.F(ZF); this.op(EQZ); this.op(OR); break;
		case 10: this.F(NF); this.F(VF); this.op(XOR); this.i32(0); this.op(GE_S); break;
		case 11: this.F(NF); this.F(VF); this.op(XOR); this.i32(0); this.op(LT_S); break;
		case 12: this.F(ZF); this.i32(0); this.op(NE); this.F(NF); this.F(VF); this.op(XOR); this.i32(0); this.op(GE_S); this.op(AND); break;
		case 13: this.F(ZF); this.op(EQZ); this.F(NF); this.F(VF); this.op(XOR); this.i32(0); this.op(LT_S); this.op(OR); break;
		}
	}
}

// Immediate-shifted register into TY (and its carry into TC when needC). Returns true when the
// carry-out is the old C flag (LSL #0).
function shiftImm(e, rm, type, imm5, needC) {
	const carryBit = (n) => { if (needC) { e.R(rm); e.i32(n); e.op(SHR_U); e.i32(1); e.op(AND); e.set(TC); } };
	switch (type) {
	case 0:
		if (imm5 === 0) { e.R(rm); e.set(TY); return true; }
		carryBit(32 - imm5); e.R(rm); e.i32(imm5); e.op(SHL); e.set(TY); return false;
	case 1:
		if (imm5 === 0) { carryBit(31); e.i32(0); e.set(TY); return false; }
		carryBit(imm5 - 1); e.R(rm); e.i32(imm5); e.op(SHR_U); e.set(TY); return false;
	case 2: {
		const n = imm5 || 32;
		carryBit(n - 1); e.R(rm); e.i32(n === 32 ? 31 : n); e.op(SHR_S); e.set(TY); return false;
	}
	default:
		if (imm5 === 0) { // RRX
			if (needC) { e.R(rm); e.i32(1); e.op(AND); e.set(TC); }
			e.F(CF); e.i32(31); e.op(SHL); e.R(rm); e.i32(1); e.op(SHR_U); e.op(OR); e.set(TY); return false;
		}
		carryBit(imm5 - 1); e.R(rm); e.i32(imm5); e.op(ROTR); e.set(TY); return false;
	}
}

// fallback footprint: which cached registers the interpreter step may read / write
function footprint(w, cond) {
	const cf = cond < 14 ? FLAGS : 0;
	const top = (w >>> 24) & 0xF;
	if (cond !== 15 && ((w >>> 9) & 7) === 5) { // VFP (coprocessor 10/11)
		if (top === 0xE && !(w & 0x10)) return [cf, 0]; // data processing
		if ((top === 0xC || top === 0xD) && (w & 0x0FE00000) !== 0x0C400000) { // VLDR/VSTR/VLDM/VSTM
			const rn = (w >>> 16) & 0xF, r = rn === 15 ? 0 : 1 << rn;
			return [cf | r, (w & 0x00200000) ? r : 0];
		}
	}
	if (cond === 15) {
		if ((w & 0xFE000000) >>> 0 === 0xF2000000) return [0, 0]; // NEON data processing
		if ((w & 0xFF100000) >>> 0 === 0xF4000000) { // NEON element/structure load/store
			const rn = (w >>> 16) & 0xF, rm = w & 0xF;
			return [(1 << rn) | (rm < 13 ? 1 << rm : 0), rm === 15 ? 0 : 1 << rn];
		}
	}
	return [ALL, ALL];
}

export class Jit {
	// opts: sync (compile when asked; default in Node), batch (blocks per module), maxLen
	constructor(emu, opts = {}) {
		const M = this.M = emu.M;
		this.mem = M.wasmMemory;
		this.table = M.wasmTable;
		this.interp = M._jit_interp;
		if (!this.mem || !this.table || !this.interp) throw new Error('emulator build has no JIT exports');
		this.sync = opts.sync ?? true; // a browser that refuses big synchronous compiles makes pump() switch to async
		this.batch = opts.batch || 24;
		this.maxLen = Math.min(opts.maxLen || MAXLEN, MAXLEN);
		this.jt = opts.chain === false ? 0 : M._emu_jit_table() >>> 0; // jit.c's block table, for chaining
		this.map = new Map();      // pc -> table index (0 = can't start a block)
		this.pending = [];          // [{pc, body}]
		this.queued = new Set();
		this.busy = false;
		this.free = [];
		this.stats = { blocks: 0, insns: 0, fallbacks: 0, modules: 0, bytes: 0, ms: 0 };
		M.jitRequest = (pc) => this.request(pc);
		M._emu_jit_enable(1, opts.thresh || 0);
	}

	flush() {
		this.M._emu_jit_flush();
		for (const idx of this.map.values()) if (idx) this.free.push(idx);
		this.map.clear(); this.pending.length = 0; this.queued.clear();
	}

	request(pc) {
		const have = this.map.get(pc);
		if (have !== undefined) { this.M._emu_jit_install(pc, have); return; }
		if (this.queued.has(pc)) return;
		const t0 = performance.now();
		const body = this.translate(pc);
		this.stats.ms += performance.now() - t0;
		if (!body) { this.map.set(pc, 0); this.M._emu_jit_install(pc, 0); return; }
		this.pending.push({ pc, body }); this.queued.add(pc);
		if (this.pending.length >= this.batch) this.pump();
	}

	// compile what's waiting (the page calls this once a frame too)
	pump() {
		if (!this.pending.length || this.busy) return;
		const list = this.pending.splice(0, this.pending.length);
		const bytes = this.module(list.map(b => b.body));
		this.stats.bytes += bytes.length;
		const imports = { env: { m: this.mem, i: this.interp, t: this.table } };
		if (this.sync) {
			const t0 = performance.now();
			let inst;
			try { inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), imports); }
			catch (e) {
				if (!(e instanceof RangeError)) throw e;
				this.sync = false; // the browser's main thread refuses big synchronous compiles
				this.pending.unshift(...list); this.pump(); return;
			}
			this.stats.ms += performance.now() - t0;
			this.installAll(list, inst);
			return;
		}
		this.busy = true;
		WebAssembly.instantiate(bytes, imports).then(({ instance }) => {
			this.busy = false;
			this.installAll(list, instance);
			if (this.pending.length >= this.batch) this.pump();
		}, (e) => { this.busy = false; console.error('[jit] compile failed', e); for (const b of list) { this.queued.delete(b.pc); this.map.set(b.pc, 0); this.M._emu_jit_install(b.pc, 0); } });
	}

	installAll(list, inst) {
		this.stats.modules++;
		for (let i = 0; i < list.length; i++) {
			const { pc } = list[i];
			let idx = this.free.pop();
			if (idx === undefined) { idx = this.table.length; this.table.grow(64); for (let j = 63; j > 0; j--) this.free.push(idx + j); }
			this.table.set(idx, inst.exports['b' + i]);
			this.map.set(pc, idx); this.queued.delete(pc);
			this.M._emu_jit_install(pc, idx);
			this.stats.blocks++;
		}
	}

	module(bodies) {
		const out = [0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00];
		const sec = (id, bytes) => { out.push(id); uleb(out, bytes.length); for (const x of bytes) out.push(x); };
		const name = (o, s) => { uleb(o, s.length); for (let i = 0; i < s.length; i++) o.push(s.charCodeAt(i)); };
		sec(1, [2, 0x60, 1, 0x7F, 0, 0x60, 3, 0x7F, 0x7F, 0x7F, 1, 0x7F]);
		const imp = [3]; name(imp, 'env'); name(imp, 'm'); imp.push(0x02, 0x00, 0x00); name(imp, 'env'); name(imp, 'i'); imp.push(0x00, 0x01); name(imp, 'env'); name(imp, 't'); imp.push(0x01, 0x70, 0x00, 0x00);
		sec(2, imp);
		const fn = []; uleb(fn, bodies.length); for (let i = 0; i < bodies.length; i++) fn.push(0);
		sec(3, fn);
		const ex = []; uleb(ex, bodies.length); for (let i = 0; i < bodies.length; i++) { name(ex, 'b' + i); ex.push(0x00); uleb(ex, i + 1); }
		sec(7, ex);
		const code = []; uleb(code, bodies.length);
		for (const b of bodies) { uleb(code, b.length); for (let i = 0; i < b.length; i++) code.push(b[i]); }
		sec(10, code);
		return new Uint8Array(out);
	}

	// ---- translation
	translate(pc0) {
		const u32 = new Uint32Array(this.mem.buffer);
		if ((pc0 & 3) || (pc0 >>> 2) >= u32.length) return null;
		const first = this.pass(u32, pc0, ALL);
		if (!first) return null;
		const e = this.pass(u32, pc0, first.used);
		const body = [];
		uleb(body, 3); uleb(body, N_I32); body.push(0x7F); uleb(body, N_I64); body.push(0x7E); uleb(body, N_F64); body.push(0x7C);
		const pro = new Emit(0, 0); pro.load(e.used);
		for (const x of pro.b) body.push(x);
		for (const x of e.b) body.push(x);
		body.push(END);
		this.stats.insns += e.n;
		return body;
	}

	pass(u32, pc0, all) {
		const e = new Emit(all, this.jt);
		let n = 0, ended = false, pc = pc0 >>> 0;
		e.visited = new Set();
		e.maxLen = this.maxLen;
		for (; n < this.maxLen; n++) {
			if ((pc >>> 2) >= u32.length) break;
			e.pc = pc; e.n = n; e.next = null;
			e.visited.add(pc);
			const r = this.insn(e, pc, u32[pc >>> 2], n + 1);
			if (r === STOP) break;
			if (r === ENDED) { n++; ended = true; break; }
			pc = e.next ?? ((pc + 4) >>> 0); // an unconditional B / BL is followed inside the block
		}
		if (!n) return null;
		if (!ended) { e.store(e.dirty); e.steps(n); e.setPC(pc); e.chain(pc); }
		e.n = n;
		return e;
	}

	insn(e, pc, w, k) {
		const cond = w >>> 28;
		const h = this.decode(pc, w, k, cond);
		if (h === 'stop') return STOP;
		if (h === 'skip') return CONT;
		if (h === null) return this.fallback(e, pc, w, k, cond);
		if (cond >= 14) return h(e) ? ENDED : CONT;
		e.cond(cond); e.op(IF, VOID); h(e); e.op(END);
		return CONT;
	}

	fallback(e, pc, w, k, cond) {
		if (e.all !== ALL) this.stats.fallbacks++;
		const [reads, writes] = footprint(w, cond);
		const st = e.dirty & (reads | writes);
		e.store(st);
		e.dirty &= ~st;
		e.get(0); e.i32(w); e.i32(pc); e.op(CALL, 0);
		e.op(IF, VOID); e.store(e.dirty); e.steps(k); e.op(RETURN); e.op(END);
		e.load(e.all & writes);
		e.dirty &= ~writes;
		// an unconditional PC write always leaves the block (the interpreter step set r15)
		if (cond === 14 && writesPC(w)) { e.store(e.dirty); e.steps(k); e.op(RETURN); return ENDED; }
		return CONT;
	}

	// Returns a function emitting the instruction (true = it always leaves the block), null =
	// interpreter fallback, 'skip' = no effect, 'stop' = end the block before it.
	decode(pc, w, k, cond) {
		if (cond === 15) {
			if ((w & 0x0E000000) === 0x0A000000) { // BLX imm
				const off = ((w << 8) >> 6) | (((w >>> 24) & 1) << 1);
				return (e) => { e.i32(pc + 4); e.W(14); e.exitTo(k, (pc + 8 + off) >>> 0, true); return true; };
			}
			if ((w & 0x0D70F000) === 0x0550F000 || (w & 0x0D70F000) === 0x0510F000 || (w & 0x0F70F000) === 0x0450F000) return 'skip'; // PLD/PLI
			if ((w & 0x0FFFFF00) === 0x057FF000 && (w & 0xF0) !== 0x10) return 'skip'; // DSB/DMB/ISB
			return null;
		}
		switch ((w >>> 25) & 7) {
		case 0: {
			if ((w & 0x0F0000F0) === 0x00000090) return this.mul(w, cond);
			if ((w & 0x0F8000F0) === 0x01800090) return this.excl(w); // LDREX/STREX
			if ((w & 0x0FB00FF0) === 0x01000090) return null; // SWP
			if ((w & 0x90) === 0x90) return this.extraLdst(pc, w, k, cond);
			if ((w & 0x01900000) === 0x01000000) {
				if ((w & 0x0FFFFFF0) === 0x012FFF10) { const rm = w & 15; return (e) => { e.R(rm); e.set(TV); e.exitBx(k, TV); return true; }; } // BX
				if ((w & 0x0FFFFFF0) === 0x012FFF30) { const rm = w & 15; if (rm === 15) return null; return (e) => { e.R(rm); e.set(TV); e.i32(pc + 4); e.W(14); e.exitBx(k, TV); return true; }; } // BLX reg
				if ((w & 0x0FFF0FF0) === 0x016F0F10) { const rm = w & 15, rd = (w >>> 12) & 15; if (rm === 15 || rd === 15) return null; return (e) => { e.R(rm); e.op(CLZ); e.W(rd); }; } // CLZ
				return null;
			}
			return this.dp(pc, w, k, cond);
		}
		case 1: {
			const op = (w >>> 20) & 0x1F, rd = (w >>> 12) & 15;
			const imm16 = (((w >>> 16) & 15) << 12) | (w & 0xFFF);
			if (op === 0x10) { if (rd === 15) return null; return (e) => { e.i32(imm16); e.W(rd); }; } // MOVW
			if (op === 0x14) { if (rd === 15) return null; return (e) => { e.R(rd); e.i32(0xFFFF); e.op(AND); e.i32(imm16 << 16); e.op(OR); e.W(rd); }; } // MOVT
			if ((op & 0x1B) === 0x12) return op === 0x12 && ((w >>> 16) & 15) === 0 ? 'skip' : null; // hints / MSR
			return this.dp(pc, w, k, cond);
		}
		case 2: return this.ldst(pc, w, k, cond);
		case 3:
			if (w & 0x10) {
				if ((w & 0x0FF000F0) === 0x07F000F0) return 'stop'; // UDF: a stand-in trap
				return this.media(w);
			}
			return this.ldst(pc, w, k, cond);
		case 4: return this.ldm(pc, w, k, cond);
		case 5: {
			const off = (w << 8) >> 6, target = (pc + 8 + off) >>> 0, link = (w >>> 24) & 1;
			return (e) => {
				if (link) { e.i32(pc + 4); e.W(14); }
				if (cond === 14 && !e.visited.has(target) && e.n + 1 < e.maxLen) { e.next = target; return false; }
				e.exitTo(k, target, false); return true;
			};
		}
		default:
			if (((w >>> 24) & 0xF) === 0xF) return 'stop'; // SVC
			return this.vfp(pc, w);
		}
	}

	dp(pc, w, k, cond) {
		const op = (w >>> 21) & 15, S = (w >>> 20) & 1, rn = (w >>> 16) & 15, rd = (w >>> 12) & 15;
		const imm = (w >>> 25) & 1, test = op >= 8 && op <= 11;
		const logical = op <= 1 || op === 8 || op === 9 || op >= 12;
		const needC = S && logical;
		if (rd === 15 && (S || test)) return null;
		const regShift = !imm && (w & 0x10);
		const rm = w & 15, rs = (w >>> 8) & 15;
		if (regShift && (needC || rm === 15 || rs === 15 || rn === 15)) return null;
		return (e) => {
			let carrySame = false;
			if (imm) {
				const rot = ((w >>> 8) & 15) * 2, v = ror(w & 0xFF, rot);
				if (needC) { if (rot) { e.i32(v >>> 31); e.set(TC); } else carrySame = true; }
				e.i32(v); e.set(TY);
			} else if (!regShift) carrySame = shiftImm(e, rm, (w >>> 5) & 3, (w >>> 7) & 31, needC);
			else {
				const type = (w >>> 5) & 3;
				e.R(rs); e.i32(255); e.op(AND); e.set(T1);
				if (type === 0 || type === 1) { e.R(rm); e.get(T1); e.op(type ? SHR_U : SHL); e.i32(0); e.get(T1); e.i32(32); e.op(LT_U); e.op(SELECT); }
				else if (type === 2) { e.R(rm); e.get(T1); e.i32(31); e.get(T1); e.i32(31); e.op(LT_U); e.op(SELECT); e.op(SHR_S); }
				else { e.R(rm); e.get(T1); e.op(ROTR); }
				e.set(TY);
			}
			const nz = () => { e.get(TR); e.WF(NF); e.get(TR); e.WF(ZF); };
			// flags of x + y (+ carry): result in TR
			const addFlags = (x, y, carryIn) => {
				if (carryIn === null) {
					e.get(x); e.get(y); e.op(ADD); e.set(TR);
					e.get(TR); e.get(x); e.op(LT_U); e.WF(CF);
				} else {
					e.get(x); e.op(EXT_U); e.get(y); e.op(EXT_U); e.op(I64_ADD); e.F(CF); e.op(EXT_U); e.op(I64_ADD); e.set(L0);
					e.get(L0); e.op(WRAP); e.set(TR);
					e.get(L0); e.i64(32); e.op(I64_SHR_U); e.op(WRAP); e.WF(CF);
				}
				nz();
				e.get(x); e.get(TR); e.op(XOR); e.get(y); e.get(TR); e.op(XOR); e.op(AND); e.WF(VF);
			};
			// flags of x - y: result in TR
			const subFlags = (x, y) => {
				e.get(x); e.get(y); e.op(SUB); e.set(TR);
				e.get(x); e.get(y); e.op(GE_U); e.WF(CF);
				nz();
				e.get(x); e.get(y); e.op(XOR); e.get(x); e.get(TR); e.op(XOR); e.op(AND); e.WF(VF);
			};
			const notY = () => { e.get(TY); e.i32(-1); e.op(XOR); e.set(TY); };
			const notX = () => { e.get(TX); e.i32(-1); e.op(XOR); e.set(TX); };
			if (logical) {
				switch (op) {
				case 0: case 8: e.R(rn); e.get(TY); e.op(AND); break;
				case 1: case 9: e.R(rn); e.get(TY); e.op(XOR); break;
				case 12: e.R(rn); e.get(TY); e.op(OR); break;
				case 13: e.get(TY); break;
				case 14: e.R(rn); e.get(TY); e.i32(-1); e.op(XOR); e.op(AND); break;
				default: e.get(TY); e.i32(-1); e.op(XOR); break;
				}
				e.set(TR);
				if (S) { nz(); if (!carrySame) { e.get(TC); e.WF(CF); } }
			} else if (!S) {
				switch (op) {
				case 2: e.R(rn); e.get(TY); e.op(SUB); break;
				case 3: e.get(TY); e.R(rn); e.op(SUB); break;
				case 4: e.R(rn); e.get(TY); e.op(ADD); break;
				case 5: e.R(rn); e.get(TY); e.op(ADD); e.F(CF); e.op(ADD); break;
				case 6: e.R(rn); e.get(TY); e.i32(-1); e.op(XOR); e.op(ADD); e.F(CF); e.op(ADD); break;
				case 7: e.get(TY); e.R(rn); e.i32(-1); e.op(XOR); e.op(ADD); e.F(CF); e.op(ADD); break;
				}
				e.set(TR);
			} else {
				e.R(rn); e.set(TX);
				switch (op) {
				case 2: case 10: subFlags(TX, TY); break;
				case 3: subFlags(TY, TX); break;
				case 4: case 11: addFlags(TX, TY, null); break;
				case 5: addFlags(TX, TY, CF); break;
				case 6: notY(); addFlags(TX, TY, CF); break;
				case 7: notX(); addFlags(TY, TX, CF); break;
				}
			}
			if (test) return false;
			if (rd === 15) { e.exitBx(k, TR); return true; }
			e.get(TR); e.W(rd);
			return false;
		};
	}

	mul(w, cond) {
		const rd = (w >>> 16) & 15, ra = (w >>> 12) & 15, rs = (w >>> 8) & 15, rm = w & 15, S = (w >>> 20) & 1, op = (w >>> 21) & 7;
		if (rd === 15 || rs === 15 || rm === 15 || ((op === 1 || op >= 3) && ra === 15) || op === 2) return null;
		if (op === 3 && S) return null;
		return (e) => {
			if (op < 4) {
				if (op === 3) e.R(ra);
				e.R(rm); e.R(rs); e.op(MUL);
				if (op === 1) { e.R(ra); e.op(ADD); }
				if (op === 3) e.op(SUB);
				e.set(TR);
				if (S) { e.get(TR); e.WF(NF); e.get(TR); e.WF(ZF); }
				e.get(TR); e.W(rd);
				return;
			}
			const ext = op & 2 ? EXT_S : EXT_U;
			e.R(rm); e.op(ext); e.R(rs); e.op(ext); e.op(I64_MUL);
			if (op & 1) { e.R(rd); e.op(EXT_U); e.i64(32); e.op(I64_SHL); e.R(ra); e.op(EXT_U); e.op(I64_OR); e.op(I64_ADD); }
			e.set(L0);
			e.get(L0); e.op(WRAP); e.W(ra);
			e.get(L0); e.i64(32); e.op(I64_SHR_U); e.op(WRAP); e.W(rd);
			if (S) { e.R(rd); e.WF(NF); e.get(L0); e.i64(0); e.op(I64_NE); e.WF(ZF); }
		};
	}

	// LDR/STR/LDRB/STRB
	ldst(pc, w, k, cond) {
		const P = (w >>> 24) & 1, U = (w >>> 23) & 1, B = (w >>> 22) & 1, Wb = (w >>> 21) & 1, L = (w >>> 20) & 1;
		const rn = (w >>> 16) & 15, rt = (w >>> 12) & 15, reg = (w >>> 25) & 1, rm = w & 15;
		const wb = !P || Wb;
		if ((wb && rn === 15) || (!L && rt === 15) || (reg && rm === 15)) return null;
		const ld = B ? I32_LOAD8_U : I32_LOAD, stc = B ? I32_STORE8 : I32_STORE;
		const imm = w & 0xFFF;
		return (e) => {
			if (P && !wb && !reg) { // [rn, #imm]: the common case
				if (rn === 15) e.i32(((pc + 8) & ~3) + (U ? imm : -imm));
				else { e.R(rn); if (!U && imm) { e.i32(imm); e.op(SUB); } }
				const off = U && rn !== 15 ? imm : 0;
				if (L) { e.mem(ld, off); if (rt === 15) { e.set(TV); e.exitBx(k, TV); return true; } e.W(rt); }
				else { e.R(rt); e.mem(stc, off); }
				return false;
			}
			if (reg) shiftImm(e, rm, (w >>> 5) & 3, (w >>> 7) & 31, false);
			else { e.i32(imm); e.set(TY); }
			if (rn === 15) e.i32((pc + 8) & ~3); else e.R(rn);
			e.set(TB);
			e.get(TB); e.get(TY); e.op(U ? ADD : SUB); e.set(TA);
			const addr = P ? TA : TB;
			if (L) {
				e.get(addr); e.mem(ld); e.set(TV);
				if (wb && rn !== rt) { e.get(TA); e.W(rn); }
				if (rt === 15) { e.exitBx(k, TV); return true; }
				e.get(TV); e.W(rt);
			} else {
				e.get(addr); e.R(rt); e.mem(stc);
				if (wb) { e.get(TA); e.W(rn); }
			}
			return false;
		};
	}

	// LDRH/STRH/LDRSB/LDRSH/LDRD/STRD
	extraLdst(pc, w, k, cond) {
		const P = (w >>> 24) & 1, U = (w >>> 23) & 1, I = (w >>> 22) & 1, Wb = (w >>> 21) & 1, L = (w >>> 20) & 1;
		const rn = (w >>> 16) & 15, rt = (w >>> 12) & 15, op2 = (w >>> 5) & 3, rm = w & 15;
		const wb = !P || Wb;
		const dual = !L && op2 >= 2;
		if (rt === 15 || (wb && rn === 15) || (!I && rm === 15) || op2 === 0) return null;
		if (dual && ((rt & 1) || rt === 14)) return null;
		const imm = ((w >>> 4) & 0xF0) | (w & 0xF);
		const load = L || op2 === 2, ldrd = !L && op2 === 2;
		const skipWb = (load && rt === rn) || (ldrd && rt + 1 === rn);
		return (e) => {
			if (rn === 15) e.i32((pc + 8) & ~3); else e.R(rn);
			e.set(TB);
			e.get(TB); if (I) e.i32(imm); else e.R(rm); e.op(U ? ADD : SUB); e.set(TA);
			const addr = P ? TA : TB;
			if (op2 === 1) { if (L) { e.get(addr); e.mem(I32_LOAD16_U); e.W(rt); } else { e.get(addr); e.R(rt); e.mem(I32_STORE16); } }
			else if (L) { e.get(addr); e.mem(op2 === 2 ? I32_LOAD8_S : I32_LOAD16_S); e.W(rt); }
			else if (op2 === 2) { e.get(addr); e.mem(I32_LOAD); e.W(rt); e.get(addr); e.mem(I32_LOAD, 4); e.W(rt + 1); }
			else { e.get(addr); e.R(rt); e.mem(I32_STORE); e.get(addr); e.R(rt + 1); e.mem(I32_STORE, 4); }
			if (wb && !skipWb) { e.get(TA); e.W(rn); }
			return false;
		};
	}

	ldm(pc, w, k, cond) {
		const P = (w >>> 24) & 1, U = (w >>> 23) & 1, S = (w >>> 22) & 1, Wb = (w >>> 21) & 1, L = (w >>> 20) & 1;
		const rn = (w >>> 16) & 15, list = w & 0xFFFF, n = popcount(list);
		if (rn === 15 || !list || S) return null;
		const start = U ? (P ? 4 : 0) : -4 * n + (P ? 0 : 4), delta = U ? 4 * n : -4 * n;
		return (e) => {
			e.R(rn); e.set(TB);
			let base = TB;
			if (start) { e.get(TB); e.i32(start); e.op(ADD); e.set(TA); base = TA; }
			let off = 0;
			if (L) {
				for (let i = 0; i < 16; i++) {
					if (!(list & (1 << i))) continue;
					e.get(base); e.mem(I32_LOAD, off); off += 4;
					if (i === 15) e.set(TV); else e.W(i);
				}
				if (Wb && !(list & (1 << rn))) { e.get(TB); e.i32(delta); e.op(ADD); e.W(rn); }
				if (list & 0x8000) { e.exitBx(k, TV); return true; }
			} else {
				for (let i = 0; i < 16; i++) {
					if (!(list & (1 << i))) continue;
					e.get(base); e.R(i === 15 ? 15 : i); if (i === 15) { e.i32(4); e.op(ADD); } e.mem(I32_STORE, off); off += 4;
				}
				if (Wb) { e.get(TB); e.i32(delta); e.op(ADD); e.W(rn); }
			}
			return false;
		};
	}

	// VFPv3 (cpu_arm.c vfp_exec): loads/stores, register moves, arithmetic, compares, conversions
	vfp(pc, w) {
		const cp = (w >>> 8) & 15;
		if (cp !== 10 && cp !== 11) return null;
		const dbl = cp === 11 ? 1 : 0, top = (w >>> 24) & 15, bit = (n) => (w >>> n) & 1;
		const rn = (w >>> 16) & 15, rt = (w >>> 12) & 15;
		if (top === 0xC || top === 0xD) {
			if ((w & 0x0FE00000) === 0x0C400000) { // VMOV two core registers <-> d / s pair
				const rt2 = rn, toCore = bit(20);
				if (rt === 15 || rt2 === 15) return null;
				if (!dbl && (((w & 15) << 1) | bit(5)) === 63) return null;
				const a = dbl ? DV((bit(5) << 4) | (w & 15)) : SV(((w & 15) << 1) | bit(5));
				return (e) => {
					if (toCore) { e.get(0); e.mem(I32_LOAD, a); e.W(rt); e.get(0); e.mem(I32_LOAD, a + 4); e.W(rt2); }
					else { e.get(0); e.R(rt); e.mem(I32_STORE, a); e.get(0); e.R(rt2); e.mem(I32_STORE, a + 4); }
				};
			}
			const P = bit(24), U = bit(23), Wb = bit(21), L = bit(20), imm8 = w & 0xFF;
			const vd = dbl ? (bit(22) << 4) | rt : (rt << 1) | bit(22);
			if (P && !Wb) { // VLDR / VSTR
				const ld = dbl ? I64_LOAD : I32_LOAD, st = dbl ? I64_STORE : I32_STORE, slot = dbl ? DV(vd) : SV(vd), off = imm8 * 4;
				const addr = (e) => {
					if (rn === 15) { e.i32(((pc + 8) & ~3) + (U ? off : -off)); return 0; }
					e.R(rn); if (U) return off; if (off) { e.i32(off); e.op(SUB); } return 0;
				};
				return (e) => {
					if (L) { e.get(0); const o = addr(e); e.mem(ld, o); e.mem(st, slot); }
					else { const o = addr(e); e.get(0); e.mem(ld, slot); e.mem(st, o); }
				};
			}
			// VLDM / VSTM (increment after, decrement before)
			if (P === U || (rn === 15 && Wb)) return null;
			const n = dbl ? imm8 >> 1 : imm8;
			if (!n || vd + n > (dbl ? 32 : 64)) return null;
			return (e) => {
				if (rn === 15) e.i32((pc + 8) & ~3); else e.R(rn);
				e.set(TB);
				let base = TB;
				if (P) { e.get(TB); e.i32(imm8 * 4); e.op(SUB); e.set(TA); base = TA; }
				for (let i = 0; i < n; i++) {
					const slot = dbl ? DV(vd + i) : SV(vd + i), at = dbl ? 8 * i : 4 * i, ld = dbl ? I64_LOAD : I32_LOAD, st = dbl ? I64_STORE : I32_STORE;
					if (L) { e.get(0); e.get(base); e.mem(ld, at); e.mem(st, slot); }
					else { e.get(base); e.get(0); e.mem(ld, slot); e.mem(st, at); }
				}
				if (Wb) { e.get(TB); e.i32(U ? imm8 * 4 : -imm8 * 4); e.op(ADD); e.W(rn); }
			};
		}
		if (top !== 0xE) return null;
		if (w & 0x10) { // register transfers
			const opc1 = (w >>> 21) & 7, toCore = bit(20);
			if (!dbl && opc1 === 0) { // VMOV core <-> single
				const a = SV((rn << 1) | bit(7));
				if (rt === 15) return null;
				return (e) => { if (toCore) { e.get(0); e.mem(I32_LOAD, a); e.W(rt); } else { e.get(0); e.R(rt); e.mem(I32_STORE, a); } };
			}
			if (!dbl && opc1 === 7 && toCore && rn === 1 && rt === 15) // VMRS APSR_nzcv, FPSCR
				return (e) => {
					e.get(0); e.mem(I32_LOAD, OFF_FPSCR); e.set(TV);
					e.get(TV); e.i32(0x80000000 | 0); e.op(AND); e.WF(NF);
					e.get(TV); e.i32(30); e.op(SHR_U); e.i32(1); e.op(AND); e.i32(1); e.op(XOR); e.WF(ZF);
					e.get(TV); e.i32(29); e.op(SHR_U); e.i32(1); e.op(AND); e.WF(CF);
					e.get(TV); e.i32(3); e.op(SHL); e.i32(0x80000000 | 0); e.op(AND); e.WF(VF);
				};
			if (dbl && !bit(23) && rt !== 15) { // VMOV core <-> 32-bit scalar
				const opc = (((w >>> 21) & 3) << 2) | ((w >>> 5) & 3);
				if (opc & 0xB) return null;
				const a = DV((bit(7) << 4) | rn) + 4 * ((opc >> 2) & 1);
				return (e) => { if (toCore) { e.get(0); e.mem(I32_LOAD, a); e.W(rt); } else { e.get(0); e.R(rt); e.mem(I32_STORE, a); } };
			}
			return null;
		}
		// data processing
		const opc1 = (bit(23) << 2) | ((w >>> 20) & 3), opc2 = (w >>> 16) & 15, op = bit(6);
		let d, n, m;
		if (dbl) { d = (bit(22) << 4) | rt; n = (bit(7) << 4) | rn; m = (bit(5) << 4) | (w & 15); }
		else { d = (rt << 1) | bit(22); n = (rn << 1) | bit(7); m = ((w & 15) << 1) | bit(5); }
		const [LD, ST, FADD, FSUB, FMUL, FDIV, FNEG, FSQRT] = FOPS[dbl];
		const slot = (i) => (dbl ? DV(i) : SV(i));
		const ld = (e, i) => { e.get(0); e.mem(LD, slot(i)); };
		const arith = (body) => (e) => { e.get(0); body(e); e.mem(ST, slot(d)); };
		const ab = (e) => { ld(e, n); ld(e, m); };
		switch (opc1) {
		case 0: return arith((e) => { ld(e, d); ab(e); e.op(FMUL, op ? FSUB : FADD); });              // VMLA / VMLS
		case 1: return arith((e) => { ld(e, d); e.op(FNEG); ab(e); e.op(FMUL, op ? FSUB : FADD); }); // VNMLS / VNMLA
		case 2: return arith((e) => { ab(e); e.op(FMUL); if (op) e.op(FNEG); });                   // VMUL / VNMUL
		case 3: return arith((e) => { ab(e); e.op(op ? FSUB : FADD); });                           // VADD / VSUB
		case 4: return op ? null : arith((e) => { ab(e); e.op(FDIV); });                           // VDIV
		case 7: break;
		default: return null;
		}
		const ILD = dbl ? I64_LOAD : I32_LOAD, IST = dbl ? I64_STORE : I32_STORE;
		const bits = (e, fn) => { e.get(0); e.get(0); e.mem(ILD, slot(m)); fn(e); e.mem(IST, slot(d)); };
		if (!op) { // VMOV immediate
			const imm8 = (opc2 << 4) | (w & 15), sign = imm8 >> 7, b6 = (imm8 >> 6) & 1, rest = imm8 & 0x3F;
			if (dbl) {
				const exp = ((b6 ^ 1) << 10) | (b6 ? 0x3FC : 0) | (rest >> 4);
				const hi = ((sign << 31) | (exp << 20) | ((rest & 0xF) << 16)) | 0;
				return (e) => { e.get(0); e.i32(0); e.mem(I32_STORE, DV(d)); e.get(0); e.i32(hi); e.mem(I32_STORE, DV(d) + 4); };
			}
			const exp = ((b6 ^ 1) << 7) | (b6 ? 0x7C : 0) | (rest >> 4);
			const v = ((sign << 31) | (exp << 23) | ((rest & 0xF) << 19)) | 0;
			return (e) => { e.get(0); e.i32(v); e.mem(I32_STORE, SV(d)); };
		}
		const opc3 = (w >>> 6) & 3;
		switch (opc2) {
		case 0:
			if (opc3 === 1) return (e) => bits(e, () => {}); // VMOV reg
			return (e) => bits(e, (e) => { if (dbl) { e.op(I64_CONST, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x00); e.op(I64_AND); } else { e.i32(0x7FFFFFFF); e.op(AND); } }); // VABS
		case 1:
			if (opc3 === 1) return (e) => bits(e, (e) => { if (dbl) { e.op(I64_CONST, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x7F); e.op(I64_XOR); } else { e.i32(0x80000000 | 0); e.op(XOR); } }); // VNEG
			return arith((e) => { ld(e, m); e.op(FSQRT); }); // VSQRT
		case 4: case 5: // VCMP / VCMPE (5: with zero)
			return (e) => {
				ld(e, d); if (!dbl) e.op(F64_PROMOTE); e.set(FA);
				if (opc2 === 5) e.op(0x44, 0, 0, 0, 0, 0, 0, 0, 0); else { ld(e, m); if (!dbl) e.op(F64_PROMOTE); }
				e.set(FB);
				e.get(0);
				e.i32(6); e.i32(8); e.i32(2); e.i32(3);
				e.get(FA); e.get(FB); e.op(F64_GT); e.op(SELECT);
				e.get(FA); e.get(FB); e.op(F64_LT); e.op(SELECT);
				e.get(FA); e.get(FB); e.op(F64_EQ); e.op(SELECT);
				e.i32(28); e.op(SHL);
				e.get(0); e.mem(I32_LOAD, OFF_FPSCR); e.i32(0x0FFFFFFF); e.op(AND); e.op(OR);
				e.mem(I32_STORE, OFF_FPSCR);
			};
		case 7: // VCVT double <-> single
			if (dbl) { const sd = (rt << 1) | bit(22); return (e) => { e.get(0); ld(e, m); e.op(F32_DEMOTE); e.mem(F32_STORE, SV(sd)); }; }
			{ const dd = (bit(22) << 4) | rt; return (e) => { e.get(0); ld(e, m); e.op(F64_PROMOTE); e.mem(F64_STORE, DV(dd)); }; }
		case 8: { // VCVT int -> fp
			const sm = ((w & 15) << 1) | bit(5);
			return (e) => { e.get(0); e.get(0); e.mem(I32_LOAD, SV(sm)); e.op(bit(7) ? F64_FROM_I32_S : F64_FROM_I32_U); if (!dbl) e.op(F32_DEMOTE); e.mem(ST, slot(d)); };
		}
		case 12: case 13: { // VCVT fp -> int, round toward zero only (else the FPSCR mode)
			if (!bit(7)) return null;
			const sd = (rt << 1) | bit(22);
			return (e) => { e.get(0); ld(e, m); if (!dbl) e.op(F64_PROMOTE); e.op(0xFC, opc2 === 13 ? 2 : 3); e.mem(I32_STORE, SV(sd)); };
		}
		}
		return null;
	}

	// LDREX / STREX (word only; the others go to the interpreter)
	excl(w) {
		const rn = (w >>> 16) & 15, rt = (w >>> 12) & 15, rt2 = w & 15;
		if (((w >>> 21) & 3) !== 0 || rn === 15 || rt === 15) return null;
		if (w & 0x00100000) return (e) => {
			e.R(rn); e.set(TA);
			e.get(TA); e.mem(I32_LOAD); e.W(rt);
			e.get(0); e.get(TA); e.mem(I32_STORE, OFF_EXCL);
			e.get(0); e.i32(1); e.mem(I32_STORE, OFF_EXCL + 4);
		};
		if (rt2 === 15) return null;
		return (e) => {
			e.R(rn); e.set(TA);
			e.get(0); e.mem(I32_LOAD, OFF_EXCL + 4); e.get(0); e.mem(I32_LOAD, OFF_EXCL); e.get(TA); e.op(EQ); e.op(AND);
			e.op(IF, VOID); e.get(TA); e.R(rt2); e.mem(I32_STORE); e.i32(0); e.W(rt); e.op(ELSE); e.i32(1); e.W(rt); e.op(END);
			e.get(0); e.i32(0); e.mem(I32_STORE, OFF_EXCL + 4);
		};
	}

	media(w) {
		const rd = (w >>> 12) & 15, rn = (w >>> 16) & 15, rm = w & 15;
		if ((w & 0x0F8003F0) === 0x06800070) { // SXTB/SXTH/UXTB/UXTH (+ add)
			const o = (w >>> 20) & 7, rot = ((w >>> 10) & 3) * 8;
			if (rd === 15 || rm === 15 || !(o === 2 || o === 3 || o === 6 || o === 7)) return null;
			return (e) => {
				e.R(rm); if (rot) { e.i32(rot); e.op(ROTR); }
				if (o === 2) e.op(EXT8_S); else if (o === 3) e.op(EXT16_S); else if (o === 6) { e.i32(0xFF); e.op(AND); } else { e.i32(0xFFFF); e.op(AND); }
				if (rn !== 15) { e.R(rn); e.op(ADD); }
				e.W(rd);
			};
		}
		if (rd === 15 || (rm === 15 && (w & 0x0FE00070) !== 0x07C00010)) return null;
		if ((w & 0x0FFF0FF0) === 0x06BF0F30) return (e) => { e.R(rm); e.i32(8); e.op(ROTR); e.i32(0xFF00FF00 | 0); e.op(AND); e.R(rm); e.i32(8); e.op(ROTL); e.i32(0x00FF00FF); e.op(AND); e.op(OR); e.W(rd); }; // REV
		if ((w & 0x0FFF0FF0) === 0x06BF0FB0) return (e) => { e.R(rm); e.i32(8); e.op(SHR_U); e.i32(0x00FF00FF); e.op(AND); e.R(rm); e.i32(8); e.op(SHL); e.i32(0xFF00FF00 | 0); e.op(AND); e.op(OR); e.W(rd); }; // REV16
		const lsb = (w >>> 7) & 31, hi = (w >>> 16) & 31;
		if ((w & 0x0FE00070) === 0x07E00050) { // UBFX
			if (lsb + hi > 31) return null;
			return (e) => { e.R(rm); if (hi === 31) { e.W(rd); return; } e.i32(lsb); e.op(SHR_U); e.i32((1 << (hi + 1)) - 1); e.op(AND); e.W(rd); };
		}
		if ((w & 0x0FE00070) === 0x07C00010) { // BFC / BFI
			if (hi < lsb) return null;
			const mask = (hi - lsb === 31 ? 0xFFFFFFFF : ((1 << (hi - lsb + 1)) - 1) << lsb) | 0;
			return (e) => {
				e.R(rd); e.i32(~mask); e.op(AND);
				if (rm !== 15) { e.R(rm); e.i32(lsb); e.op(SHL); e.i32(mask); e.op(AND); e.op(OR); }
				e.W(rd);
			};
		}
		if ((w & 0x0FE00070) === 0x07A00050) { // SBFX
			if (lsb + hi > 31) return null;
			return (e) => { e.R(rm); e.i32(31 - lsb - hi); e.op(SHL); e.i32(31 - hi); e.op(SHR_S); e.W(rd); };
		}
		return null;
	}
}

// fallback instructions that always write PC (so the block ends after them)
function writesPC(w) {
	const top = (w >>> 25) & 7;
	if ((top === 0 || top === 1) && ((w >>> 12) & 15) === 15 && !(top === 0 && (w & 0x90) === 0x90)) {
		const op = (w >>> 21) & 15;
		return !(op >= 8 && op <= 11);
	}
	if (top === 4 && (w & 0x00108000) === 0x00108000) return true;
	return false;
}
