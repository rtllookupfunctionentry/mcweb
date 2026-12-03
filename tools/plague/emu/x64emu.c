// x86-64 interpreter for one Windows DLL (see x64emu.h).
//
// It covers what an MSVC-built DLL using SSE2 needs: the integer instruction
// set, SSE/SSE2 scalar and packed maths, and the CRT's start-up. cpuid
// reports an SSE2-only CPU, so the CRT never picks its AVX/FMA/SSE4 paths.
// Floating point follows the hardware exactly, NaN payloads included (wasm
// doesn't promise those, so every NaN result is rebuilt by x86 rules).
// Anything not covered stops the call with an error that names it.
#include "x64emu.h"

#ifdef __FAST_MATH__
#error "x64emu needs exact floating point: build it without -ffast-math"
#endif
#pragma STDC FP_CONTRACT OFF

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { RAX, RCX, RDX, RBX, RSP, RBP, RSI, RDI };

#define CF 0x001u
#define PF 0x004u
#define AF 0x010u
#define ZF 0x040u
#define SF 0x080u
#define DF 0x400u
#define OF 0x800u
#define ARITH (CF | PF | AF | ZF | SF | OF)

// Addresses no real pointer can have (guest memory is wasm32 memory). The
// guest landing on one runs a stand-in, a host function, or hands back.
#define MAGIC_IMPORT 0x100000000ull
#define MAGIC_HOST 0x200000000ull
#define MAGIC_RET 0x300000000ull

#define MXCSR_DAZ 0x0040u
#define MXCSR_RC 0x6000u
#define MXCSR_FTZ 0x8000u

typedef union {
	uint8_t b[16];
	int8_t sb[16];
	uint16_t w[8];
	int16_t sw[8];
	uint32_t d[4];
	int32_t sd[4];
	uint64_t q[2];
	int64_t sq[2];
} xmm_t;

typedef void (*impfn)(emu_t *e);

struct emu {
	uint64_t r[16], rip, fl;
	xmm_t x[16];
	uint32_t mxcsr;
	uint64_t gs;
	uint64_t steps, cur;
	int stop; // 0 running, 1 back to the host, -1 failed
	int dead; // a failure is final
	int depth;
	char err[640];
	void (*log)(const char *line);
	uint64_t trail[16]; // last instructions run, for error reports
	unsigned ntrail;

	uint8_t *img;
	uint32_t img_size, code_lo, code_hi;
	uint64_t pref_base;
	uint8_t *stack;
	size_t stack_size;
	uint8_t *teb;

	int nimp;
	struct {
		const char *name;
		impfn fn;
	} imp[192];
	int nhost;
	struct {
		emu_hostfn fn;
		void *ctx;
	} host[64];

	uint64_t tls[64], fls[64];
	int ntls, nfls;
	uint32_t last_error;
	uint64_t ticks;
	uint8_t *cmd_a, *cmd_w, *env_w;
	uint8_t *cov; // EMU_COVERAGE builds: one byte per image byte, set where an instruction ran
};

// ---- failures ----

static void fail(emu_t *e, const char *fmt, ...) {
	if (e->stop < 0) return;
	va_list ap;
	va_start(ap, fmt);
	int n = vsnprintf(e->err, sizeof e->err, fmt, ap);
	va_end(ap);
	if (n < 0 || n >= (int)sizeof e->err) n = (int)sizeof e->err - 1;
	uint64_t base = (uint64_t)(uintptr_t)e->img;
	n += snprintf(e->err + n, sizeof e->err - n, " [at rva %llx; before:", (unsigned long long)(e->cur - base));
	for (unsigned i = 2; i <= 7 && i <= e->ntrail && n < (int)sizeof e->err - 24; i++)
		n += snprintf(e->err + n, sizeof e->err - n, " %llx", (unsigned long long)(e->trail[(e->ntrail - i) & 15] - base));
	if (n < (int)sizeof e->err - 2) snprintf(e->err + n, sizeof e->err - n, "]");
	e->stop = -1;
	e->dead = 1;
}

static void logf_(emu_t *e, const char *fmt, ...) {
	if (!e->log) return;
	char line[512];
	va_list ap;
	va_start(ap, fmt);
	vsnprintf(line, sizeof line, fmt, ap);
	va_end(ap);
	e->log(line);
}

// ---- memory: guest addresses are host addresses ----

static uint8_t junk[64];

static inline uint64_t memtop(void) {
#ifdef __wasm__
	return (uint64_t)__builtin_wasm_memory_size(0) << 16;
#else
	return ~0ull;
#endif
}

static inline uint8_t *M(emu_t *e, uint64_t a, uint64_t n) {
	if (a < 0x1000 || a + n > memtop() || a + n < a) {
		fail(e, "bad memory access at %llx", (unsigned long long)a);
		memset(junk, 0, sizeof junk);
		return junk;
	}
	return (uint8_t *)(uintptr_t)a;
}

static inline uint64_t rd(emu_t *e, uint64_t a, int n) {
	uint8_t *p = M(e, a, n);
	switch (n) {
	case 1: return *p;
	case 2: { uint16_t v; memcpy(&v, p, 2); return v; }
	case 4: { uint32_t v; memcpy(&v, p, 4); return v; }
	default: { uint64_t v; memcpy(&v, p, 8); return v; }
	}
}

static inline void wr(emu_t *e, uint64_t a, int n, uint64_t v) {
	uint8_t *p = M(e, a, n);
	switch (n) {
	case 1: *p = (uint8_t)v; break;
	case 2: { uint16_t t = (uint16_t)v; memcpy(p, &t, 2); break; }
	case 4: { uint32_t t = (uint32_t)v; memcpy(p, &t, 4); break; }
	default: memcpy(p, &v, 8); break;
	}
}

static inline uint64_t G(const void *p) { return (uint64_t)(uintptr_t)p; }
static inline void *H(uint64_t a) { return (void *)(uintptr_t)a; }

// ---- decoding ----

typedef struct {
	const uint8_t *p; // next byte
	int rex, w, R, X, B;
	int p66, rep, seg, a32;
	int sz; // operand size: 2, 4 or 8
	int mod, reg, rm, ext, mem;
	uint64_t ea, lea; // memory operand's address with / without segment base
	int jumped;
} dec_t;

static inline uint64_t PC(const dec_t *d) { return G(d->p); }
static inline uint8_t f8(dec_t *d) { return *d->p++; }
static inline int16_t fs16(dec_t *d) { int16_t v; memcpy(&v, d->p, 2); d->p += 2; return v; }
static inline int32_t fs32(dec_t *d) { int32_t v; memcpy(&v, d->p, 4); d->p += 4; return v; }
static inline uint64_t f64(dec_t *d) { uint64_t v; memcpy(&v, d->p, 8); d->p += 8; return v; }
// An immediate of 1, 2 or 4 bytes, sign-extended.
static inline uint64_t fimm(dec_t *d, int n) {
	return n == 1 ? (uint64_t)(int64_t)(int8_t)f8(d) : n == 2 ? (uint64_t)(int64_t)fs16(d) : (uint64_t)(int64_t)fs32(d);
}
static inline int immsz(int sz) { return sz == 2 ? 2 : 4; }

// Reads a ModRM operand. `imm` = immediate bytes after it (RIP-relative
// addresses count from the end of the instruction).
static void modrm(emu_t *e, dec_t *d, int imm) {
	uint8_t m = f8(d);
	d->mod = m >> 6;
	d->ext = (m >> 3) & 7;
	d->reg = d->ext | d->R;
	d->rm = m & 7;
	if (d->mod == 3) {
		d->rm |= d->B;
		d->mem = 0;
		return;
	}
	d->mem = 1;
	uint64_t ea = 0;
	if (d->rm == 4) {
		uint8_t s = f8(d);
		int idx = ((s >> 3) & 7) | d->X, base = s & 7;
		if (idx != 4) ea = e->r[idx] << (s >> 6);
		if (base == 5 && d->mod == 0) ea += (uint64_t)(int64_t)fs32(d);
		else ea += e->r[base | d->B];
	} else if (d->rm == 5 && d->mod == 0) {
		int32_t disp = fs32(d);
		ea = PC(d) + imm + (int64_t)disp;
	} else
		ea = e->r[d->rm | d->B];
	if (d->mod == 1) ea += (uint64_t)(int64_t)(int8_t)f8(d);
	else if (d->mod == 2) ea += (uint64_t)(int64_t)fs32(d);
	if (d->a32) ea = (uint32_t)ea;
	d->lea = ea;
	d->ea = d->seg == 2 ? ea + e->gs : ea;
}

static inline uint64_t mask(int sz) { return sz == 8 ? ~0ull : (1ull << (sz * 8)) - 1; }
static inline uint64_t sbit(int sz) { return 1ull << (sz * 8 - 1); }
static inline int64_t sext(uint64_t v, int sz) { int s = 64 - sz * 8; return (int64_t)(v << s) >> s; }

static inline uint64_t getr(emu_t *e, const dec_t *d, int r, int sz) {
	switch (sz) {
	case 1: return !d->rex && r >= 4 && r < 8 ? (e->r[r - 4] >> 8) & 0xFF : e->r[r] & 0xFF;
	case 2: return e->r[r] & 0xFFFF;
	case 4: return (uint32_t)e->r[r];
	default: return e->r[r];
	}
}

static inline void setr(emu_t *e, const dec_t *d, int r, int sz, uint64_t v) {
	switch (sz) {
	case 1:
		if (!d->rex && r >= 4 && r < 8) e->r[r - 4] = (e->r[r - 4] & ~0xFF00ull) | ((v & 0xFF) << 8);
		else e->r[r] = (e->r[r] & ~0xFFull) | (v & 0xFF);
		break;
	case 2: e->r[r] = (e->r[r] & ~0xFFFFull) | (v & 0xFFFF); break;
	case 4: e->r[r] = (uint32_t)v; break;
	default: e->r[r] = v; break;
	}
}

static inline uint64_t getrm(emu_t *e, const dec_t *d, int sz) { return d->mem ? rd(e, d->ea, sz) : getr(e, d, d->rm, sz); }
static inline void setrm(emu_t *e, const dec_t *d, int sz, uint64_t v) {
	if (d->mem) wr(e, d->ea, sz, v);
	else setr(e, d, d->rm, sz, v);
}

static inline void push(emu_t *e, uint64_t v) { e->r[RSP] -= 8; wr(e, e->r[RSP], 8, v); }
static inline uint64_t pop(emu_t *e) { uint64_t v = rd(e, e->r[RSP], 8); e->r[RSP] += 8; return v; }
static inline void jump(emu_t *e, dec_t *d, uint64_t to) { e->rip = to; d->jumped = 1; }

// ---- integer flags ----

static inline uint64_t szp(uint64_t r, int sz) {
	uint64_t f = 0;
	r &= mask(sz);
	if (!r) f |= ZF;
	if (r & sbit(sz)) f |= SF;
	if (!__builtin_parity((unsigned)(r & 0xFF))) f |= PF;
	return f;
}

// op: 0 add, 1 or, 2 adc, 3 sbb, 4 and, 5 sub, 6 xor, 7 cmp
static uint64_t alu(emu_t *e, int op, uint64_t a, uint64_t b, int sz) {
	uint64_t m = mask(sz), r = 0, f = 0, c;
	a &= m;
	b &= m;
	switch (op) {
	case 0:
	case 2:
		c = op == 2 ? (e->fl & CF) : 0;
		r = (a + b + c) & m;
		if (sz == 8 ? (r < a || (c && r == a)) : (a + b + c) > m) f |= CF;
		if (~(a ^ b) & (a ^ r) & sbit(sz)) f |= OF;
		f |= (a ^ b ^ r) & AF;
		break;
	case 3:
	case 5:
	case 7:
		c = op == 3 ? (e->fl & CF) : 0;
		r = (a - b - c) & m;
		if (a < b || (c && a == b)) f |= CF;
		if ((a ^ b) & (a ^ r) & sbit(sz)) f |= OF;
		f |= (a ^ b ^ r) & AF;
		break;
	case 1: r = a | b; break;
	case 4: r = a & b; break;
	case 6: r = a ^ b; break;
	}
	e->fl = (e->fl & ~(uint64_t)ARITH) | f | szp(r, sz);
	return r;
}

static uint64_t incdec(emu_t *e, uint64_t a, int dec, int sz) {
	uint64_t cf = e->fl & CF, r = alu(e, dec ? 5 : 0, a, 1, sz);
	e->fl = (e->fl & ~(uint64_t)CF) | cf;
	return r;
}

// op: 0 rol, 1 ror, 2 rcl, 3 rcr, 4 shl, 5 shr, 6 sal, 7 sar
static uint64_t shift(emu_t *e, int op, uint64_t a, unsigned cnt, int sz) {
	int bits = sz * 8;
	uint64_t m = mask(sz), r, f = e->fl;
	a &= m;
	cnt &= sz == 8 ? 63 : 31;
	if (!cnt) return a;
	switch (op) {
	case 0: {
		unsigned c = cnt % bits;
		r = c ? ((a << c) | (a >> (bits - c))) & m : a;
		f &= ~(uint64_t)(CF | OF);
		if (r & 1) f |= CF;
		if (((r >> (bits - 1)) ^ r) & 1) f |= OF;
		break;
	}
	case 1: {
		unsigned c = cnt % bits;
		r = c ? ((a >> c) | (a << (bits - c))) & m : a;
		f &= ~(uint64_t)(CF | OF);
		if ((r >> (bits - 1)) & 1) f |= CF;
		if (((r >> (bits - 1)) ^ (r >> (bits - 2))) & 1) f |= OF;
		break;
	}
	case 2:
	case 3: {
		unsigned c = cnt % (bits + 1);
		uint64_t cf = f & CF;
		r = a;
		for (; c; c--) {
			uint64_t out;
			if (op == 2) { out = (r >> (bits - 1)) & 1; r = ((r << 1) | cf) & m; }
			else { out = r & 1; r = (r >> 1) | (cf << (bits - 1)); }
			cf = out;
		}
		f &= ~(uint64_t)(CF | OF);
		if (cf) f |= CF;
		if (op == 2 ? (((r >> (bits - 1)) & 1) ^ cf) : (((r >> (bits - 1)) ^ (r >> (bits - 2))) & 1)) f |= OF;
		break;
	}
	case 4:
	case 6:
		r = cnt < 64 ? (a << cnt) & m : 0;
		f = (f & ~(uint64_t)ARITH) | szp(r, sz);
		if ((int)cnt <= bits && ((a >> (bits - cnt)) & 1)) f |= CF;
		if (((r >> (bits - 1)) & 1) ^ !!(f & CF)) f |= OF;
		break;
	case 5:
		r = a >> cnt;
		f = (f & ~(uint64_t)ARITH) | szp(r, sz);
		if ((a >> (cnt - 1)) & 1) f |= CF;
		if (cnt == 1 && ((a >> (bits - 1)) & 1)) f |= OF;
		break;
	default: {
		int64_t s = sext(a, sz);
		r = (uint64_t)(s >> (cnt > 63 ? 63 : cnt)) & m;
		f = (f & ~(uint64_t)ARITH) | szp(r, sz);
		if ((s >> (cnt - 1 > 63 ? 63 : cnt - 1)) & 1) f |= CF;
		break;
	}
	}
	e->fl = f;
	return r;
}

static uint64_t shxd(emu_t *e, uint64_t a, uint64_t b, unsigned cnt, int sz, int right) {
	int bits = sz * 8;
	uint64_t m = mask(sz), r, f;
	a &= m;
	b &= m;
	cnt &= sz == 8 ? 63 : 31;
	if (!cnt) return a;
	if ((int)cnt > bits) { fail(e, "shld/shrd count %u", cnt); return a; }
	if (right) r = ((a >> cnt) | (cnt < 64 ? b << (bits - cnt) : 0)) & m;
	else r = ((a << cnt) | (b >> (bits - cnt))) & m;
	f = (e->fl & ~(uint64_t)ARITH) | szp(r, sz);
	if (right ? (a >> (cnt - 1)) & 1 : (a >> (bits - cnt)) & 1) f |= CF;
	if (((r ^ a) >> (bits - 1)) & 1) f |= OF;
	e->fl = f;
	return r;
}

static uint64_t imul2(emu_t *e, uint64_t a, uint64_t b, int sz) {
	int64_t x = sext(a, sz), y = sext(b, sz);
	uint64_t lo;
	int ovf;
	if (sz == 8) {
		__int128 p = (__int128)x * y;
		lo = (uint64_t)p;
		ovf = p != (__int128)(int64_t)lo;
	} else {
		int64_t p = x * y;
		lo = (uint64_t)p & mask(sz);
		ovf = p != sext(lo, sz);
	}
	e->fl = (e->fl & ~(uint64_t)ARITH) | szp(lo, sz) | (ovf ? CF | OF : 0);
	return lo;
}

static inline int cond(uint64_t f, int cc) {
	int r;
	switch (cc >> 1) {
	case 0: r = !!(f & OF); break;
	case 1: r = !!(f & CF); break;
	case 2: r = !!(f & ZF); break;
	case 3: r = !!(f & (CF | ZF)); break;
	case 4: r = !!(f & SF); break;
	case 5: r = !!(f & PF); break;
	case 6: r = !!(f & SF) != !!(f & OF); break;
	default: r = (f & ZF) || (!!(f & SF) != !!(f & OF)); break;
	}
	return r ^ (cc & 1);
}

// ---- floating point, bit-exact to SSE ----

static inline float F32(uint32_t u) { float f; memcpy(&f, &u, 4); return f; }
static inline uint32_t U32(float f) { uint32_t u; memcpy(&u, &f, 4); return u; }
static inline double F64(uint64_t u) { double f; memcpy(&f, &u, 8); return f; }
static inline uint64_t U64(double f) { uint64_t u; memcpy(&u, &f, 8); return u; }
static inline int nan32(uint32_t a) { return (a & 0x7FFFFFFFu) > 0x7F800000u; }
static inline int nan64(uint64_t a) { return (a & 0x7FFFFFFFFFFFFFFFull) > 0x7FF0000000000000ull; }
#define Q32 0x00400000u
#define Q64 0x0008000000000000ull
#define NAN32 0xFFC00000u
#define NAN64 0xFFF8000000000000ull

static inline int rounding_ok(emu_t *e) {
	if (e->mxcsr & MXCSR_RC) { fail(e, "rounding mode %u isn't supported", (e->mxcsr >> 13) & 3); return 0; }
	return 1;
}
static inline uint32_t daz32(emu_t *e, uint32_t a) { return (e->mxcsr & MXCSR_DAZ) && !(a & 0x7F800000u) ? a & 0x80000000u : a; }
static inline uint64_t daz64(emu_t *e, uint64_t a) { return (e->mxcsr & MXCSR_DAZ) && !(a & 0x7FF0000000000000ull) ? a & 0x8000000000000000ull : a; }
static inline uint32_t ftz32(emu_t *e, uint32_t r) { return (e->mxcsr & MXCSR_FTZ) && !(r & 0x7F800000u) ? r & 0x80000000u : r; }
static inline uint64_t ftz64(emu_t *e, uint64_t r) { return (e->mxcsr & MXCSR_FTZ) && !(r & 0x7FF0000000000000ull) ? r & 0x8000000000000000ull : r; }

// op is the opcode: 51 sqrt (of b), 58 add, 59 mul, 5C sub, 5D min, 5E div, 5F max
static uint32_t fp32(emu_t *e, int op, uint32_t a, uint32_t b) {
	if (e->mxcsr & (MXCSR_DAZ | MXCSR_RC)) {
		if (!rounding_ok(e)) return 0;
		a = daz32(e, a);
		b = daz32(e, b);
	}
	float x = F32(a), y = F32(b), r;
	switch (op) {
	case 0x58: r = x + y; break;
	case 0x59: r = x * y; break;
	case 0x5C: r = x - y; break;
	case 0x5E: r = x / y; break;
	case 0x5D: return x < y ? a : b;
	case 0x5F: return x > y ? a : b;
	default:
		if (nan32(b)) return b | Q32;
		if ((b >> 31) && (b & 0x7FFFFFFFu)) return NAN32;
		r = __builtin_sqrtf(y);
		break;
	}
	uint32_t u = U32(r);
	if (nan32(u)) return nan32(a) && op != 0x51 ? a | Q32 : nan32(b) ? b | Q32 : NAN32;
	return ftz32(e, u);
}

static uint64_t fp64(emu_t *e, int op, uint64_t a, uint64_t b) {
	if (e->mxcsr & (MXCSR_DAZ | MXCSR_RC)) {
		if (!rounding_ok(e)) return 0;
		a = daz64(e, a);
		b = daz64(e, b);
	}
	double x = F64(a), y = F64(b), r;
	switch (op) {
	case 0x58: r = x + y; break;
	case 0x59: r = x * y; break;
	case 0x5C: r = x - y; break;
	case 0x5E: r = x / y; break;
	case 0x5D: return x < y ? a : b;
	case 0x5F: return x > y ? a : b;
	default:
		if (nan64(b)) return b | Q64;
		if ((b >> 63) && (b & 0x7FFFFFFFFFFFFFFFull)) return NAN64;
		r = __builtin_sqrt(y);
		break;
	}
	uint64_t u = U64(r);
	if (nan64(u)) return nan64(a) && op != 0x51 ? a | Q64 : nan64(b) ? b | Q64 : NAN64;
	return ftz64(e, u);
}

static int fcmp32(uint32_t a, uint32_t b, int pred) {
	int un = nan32(a) || nan32(b);
	float x = F32(a), y = F32(b);
	switch (pred & 7) {
	case 0: return !un && x == y;
	case 1: return !un && x < y;
	case 2: return !un && x <= y;
	case 3: return un;
	case 4: return un || x != y;
	case 5: return un || !(x < y);
	case 6: return un || !(x <= y);
	default: return !un;
	}
}

static int fcmp64(uint64_t a, uint64_t b, int pred) {
	int un = nan64(a) || nan64(b);
	double x = F64(a), y = F64(b);
	switch (pred & 7) {
	case 0: return !un && x == y;
	case 1: return !un && x < y;
	case 2: return !un && x <= y;
	case 3: return un;
	case 4: return un || x != y;
	case 5: return un || !(x < y);
	case 6: return un || !(x <= y);
	default: return !un;
	}
}

static void comi(emu_t *e, int un, int lt, int eq) {
	e->fl = (e->fl & ~(uint64_t)ARITH) | (un ? ZF | PF | CF : lt ? CF : eq ? ZF : 0);
}

static uint64_t f2d(emu_t *e, uint32_t a) {
	if (nan32(a)) return ((uint64_t)(a >> 31) << 63) | 0x7FF0000000000000ull | ((uint64_t)(a & 0x7FFFFF) << 29) | Q64;
	return U64((double)F32(daz32(e, a)));
}

static uint32_t d2f(emu_t *e, uint64_t a) {
	if (nan64(a)) return (uint32_t)(a >> 63 << 31) | 0x7F800000u | (uint32_t)((a >> 29) & 0x7FFFFF) | Q32;
	if (!rounding_ok(e)) return 0;
	return ftz32(e, U32((float)F64(daz64(e, a))));
}

// Float/double value to a 32- or 64-bit integer; out of range or NaN gives
// the "integer indefinite" value like the hardware.
static uint64_t f2i(emu_t *e, double v, int is64, int trunc) {
	if (trunc) v = __builtin_trunc(v);
	else {
		if (!rounding_ok(e)) return 0;
		v = __builtin_nearbyint(v);
	}
	if (is64) return v >= -9223372036854775808.0 && v < 9223372036854775808.0 ? (uint64_t)(int64_t)v : 0x8000000000000000ull;
	return v >= -2147483648.0 && v < 2147483648.0 ? (uint32_t)(int32_t)v : 0x80000000u;
}
static inline double f32val(emu_t *e, uint32_t a) { return (double)F32(daz32(e, a)); }
static inline double f64val(emu_t *e, uint64_t a) { return F64(daz64(e, a)); }

static uint32_t i2f(emu_t *e, int64_t v) { if (!rounding_ok(e)) return 0; return U32((float)v); }
static uint64_t i2d(emu_t *e, int64_t v) { if (!rounding_ok(e)) return 0; return U64((double)v); }

// ---- SSE operands ----

static void ld128(emu_t *e, const dec_t *d, xmm_t *out, int align) {
	if (!d->mem) { *out = e->x[d->rm]; return; }
	if (align && (d->ea & 15)) { fail(e, "misaligned 16-byte read at %llx", (unsigned long long)d->ea); return; }
	memcpy(out, M(e, d->ea, 16), 16);
}

static void st128(emu_t *e, const dec_t *d, const xmm_t *v, int align) {
	if (!d->mem) { e->x[d->rm] = *v; return; }
	if (align && (d->ea & 15)) { fail(e, "misaligned 16-byte write at %llx", (unsigned long long)d->ea); return; }
	memcpy(M(e, d->ea, 16), v, 16);
}

static inline uint32_t src32(emu_t *e, const dec_t *d) { return d->mem ? (uint32_t)rd(e, d->ea, 4) : e->x[d->rm].d[0]; }
static inline uint64_t src64(emu_t *e, const dec_t *d) { return d->mem ? rd(e, d->ea, 8) : e->x[d->rm].q[0]; }

static inline int8_t sat8(int v) { return v > 127 ? 127 : v < -128 ? -128 : (int8_t)v; }
static inline uint8_t satu8(int v) { return v > 255 ? 255 : v < 0 ? 0 : (uint8_t)v; }
static inline int16_t sat16(int v) { return v > 32767 ? 32767 : v < -32768 ? -32768 : (int16_t)v; }
static inline uint16_t satu16(int v) { return v > 65535 ? 65535 : v < 0 ? 0 : (uint16_t)v; }

static void bad(emu_t *e, const dec_t *d, const char *what) {
	const uint8_t *at = (const uint8_t *)H(e->cur);
	fail(e, "unsupported instruction (%s) %02x %02x %02x %02x %02x %02x", what, at[0], at[1], at[2], at[3], at[4], at[5]);
	(void)d;
}

// SSE2 integer operations on whole registers (66 0F xx).
static void sse_int(emu_t *e, dec_t *d, uint8_t op) {
	modrm(e, d, 0);
	xmm_t a = e->x[d->reg], b, r;
	ld128(e, d, &b, 1);
	int i;
	unsigned n;
	switch (op) {
	case 0x60: for (i = 0; i < 8; i++) { r.b[2 * i] = a.b[i]; r.b[2 * i + 1] = b.b[i]; } break;
	case 0x61: for (i = 0; i < 4; i++) { r.w[2 * i] = a.w[i]; r.w[2 * i + 1] = b.w[i]; } break;
	case 0x62: r.d[0] = a.d[0]; r.d[1] = b.d[0]; r.d[2] = a.d[1]; r.d[3] = b.d[1]; break;
	case 0x63: for (i = 0; i < 8; i++) { r.sb[i] = sat8(a.sw[i]); r.sb[8 + i] = sat8(b.sw[i]); } break;
	case 0x64: for (i = 0; i < 16; i++) r.b[i] = a.sb[i] > b.sb[i] ? 0xFF : 0; break;
	case 0x65: for (i = 0; i < 8; i++) r.w[i] = a.sw[i] > b.sw[i] ? 0xFFFF : 0; break;
	case 0x66: for (i = 0; i < 4; i++) r.d[i] = a.sd[i] > b.sd[i] ? 0xFFFFFFFFu : 0; break;
	case 0x67: for (i = 0; i < 8; i++) { r.b[i] = satu8(a.sw[i]); r.b[8 + i] = satu8(b.sw[i]); } break;
	case 0x68: for (i = 0; i < 8; i++) { r.b[2 * i] = a.b[8 + i]; r.b[2 * i + 1] = b.b[8 + i]; } break;
	case 0x69: for (i = 0; i < 4; i++) { r.w[2 * i] = a.w[4 + i]; r.w[2 * i + 1] = b.w[4 + i]; } break;
	case 0x6A: r.d[0] = a.d[2]; r.d[1] = b.d[2]; r.d[2] = a.d[3]; r.d[3] = b.d[3]; break;
	case 0x6B: for (i = 0; i < 4; i++) { r.sw[i] = sat16(a.sd[i]); r.sw[4 + i] = sat16(b.sd[i]); } break;
	case 0x6C: r.q[0] = a.q[0]; r.q[1] = b.q[0]; break;
	case 0x6D: r.q[0] = a.q[1]; r.q[1] = b.q[1]; break;
	case 0x74: for (i = 0; i < 16; i++) r.b[i] = a.b[i] == b.b[i] ? 0xFF : 0; break;
	case 0x75: for (i = 0; i < 8; i++) r.w[i] = a.w[i] == b.w[i] ? 0xFFFF : 0; break;
	case 0x76: for (i = 0; i < 4; i++) r.d[i] = a.d[i] == b.d[i] ? 0xFFFFFFFFu : 0; break;
	case 0xD1: n = b.q[0] > 15 ? 16 : (unsigned)b.q[0]; for (i = 0; i < 8; i++) r.w[i] = n > 15 ? 0 : a.w[i] >> n; break;
	case 0xD2: n = b.q[0] > 31 ? 32 : (unsigned)b.q[0]; for (i = 0; i < 4; i++) r.d[i] = n > 31 ? 0 : a.d[i] >> n; break;
	case 0xD3: n = b.q[0] > 63 ? 64 : (unsigned)b.q[0]; for (i = 0; i < 2; i++) r.q[i] = n > 63 ? 0 : a.q[i] >> n; break;
	case 0xD4: r.q[0] = a.q[0] + b.q[0]; r.q[1] = a.q[1] + b.q[1]; break;
	case 0xD5: for (i = 0; i < 8; i++) r.w[i] = (uint16_t)(a.sw[i] * b.sw[i]); break;
	case 0xD8: for (i = 0; i < 16; i++) r.b[i] = satu8(a.b[i] - b.b[i]); break;
	case 0xD9: for (i = 0; i < 8; i++) r.w[i] = satu16(a.w[i] - b.w[i]); break;
	case 0xDA: for (i = 0; i < 16; i++) r.b[i] = a.b[i] < b.b[i] ? a.b[i] : b.b[i]; break;
	case 0xDB: r.q[0] = a.q[0] & b.q[0]; r.q[1] = a.q[1] & b.q[1]; break;
	case 0xDC: for (i = 0; i < 16; i++) r.b[i] = satu8(a.b[i] + b.b[i]); break;
	case 0xDD: for (i = 0; i < 8; i++) r.w[i] = satu16(a.w[i] + b.w[i]); break;
	case 0xDE: for (i = 0; i < 16; i++) r.b[i] = a.b[i] > b.b[i] ? a.b[i] : b.b[i]; break;
	case 0xDF: r.q[0] = ~a.q[0] & b.q[0]; r.q[1] = ~a.q[1] & b.q[1]; break;
	case 0xE0: for (i = 0; i < 16; i++) r.b[i] = (uint8_t)((a.b[i] + b.b[i] + 1) >> 1); break;
	case 0xE1: n = b.q[0] > 15 ? 15 : (unsigned)b.q[0]; for (i = 0; i < 8; i++) r.sw[i] = (int16_t)(a.sw[i] >> n); break;
	case 0xE2: n = b.q[0] > 31 ? 31 : (unsigned)b.q[0]; for (i = 0; i < 4; i++) r.sd[i] = a.sd[i] >> n; break;
	case 0xE3: for (i = 0; i < 8; i++) r.w[i] = (uint16_t)((a.w[i] + b.w[i] + 1) >> 1); break;
	case 0xE4: for (i = 0; i < 8; i++) r.w[i] = (uint16_t)(((uint32_t)a.w[i] * b.w[i]) >> 16); break;
	case 0xE5: for (i = 0; i < 8; i++) r.w[i] = (uint16_t)((uint32_t)(a.sw[i] * b.sw[i]) >> 16); break;
	case 0xE8: for (i = 0; i < 16; i++) r.sb[i] = sat8(a.sb[i] - b.sb[i]); break;
	case 0xE9: for (i = 0; i < 8; i++) r.sw[i] = sat16(a.sw[i] - b.sw[i]); break;
	case 0xEA: for (i = 0; i < 8; i++) r.sw[i] = a.sw[i] < b.sw[i] ? a.sw[i] : b.sw[i]; break;
	case 0xEB: r.q[0] = a.q[0] | b.q[0]; r.q[1] = a.q[1] | b.q[1]; break;
	case 0xEC: for (i = 0; i < 16; i++) r.sb[i] = sat8(a.sb[i] + b.sb[i]); break;
	case 0xED: for (i = 0; i < 8; i++) r.sw[i] = sat16(a.sw[i] + b.sw[i]); break;
	case 0xEE: for (i = 0; i < 8; i++) r.sw[i] = a.sw[i] > b.sw[i] ? a.sw[i] : b.sw[i]; break;
	case 0xEF: r.q[0] = a.q[0] ^ b.q[0]; r.q[1] = a.q[1] ^ b.q[1]; break;
	case 0xF1: n = b.q[0] > 15 ? 16 : (unsigned)b.q[0]; for (i = 0; i < 8; i++) r.w[i] = n > 15 ? 0 : (uint16_t)(a.w[i] << n); break;
	case 0xF2: n = b.q[0] > 31 ? 32 : (unsigned)b.q[0]; for (i = 0; i < 4; i++) r.d[i] = n > 31 ? 0 : a.d[i] << n; break;
	case 0xF3: n = b.q[0] > 63 ? 64 : (unsigned)b.q[0]; for (i = 0; i < 2; i++) r.q[i] = n > 63 ? 0 : a.q[i] << n; break;
	case 0xF4: r.q[0] = (uint64_t)a.d[0] * b.d[0]; r.q[1] = (uint64_t)a.d[2] * b.d[2]; break;
	case 0xF5: for (i = 0; i < 4; i++) r.d[i] = (uint32_t)((int64_t)a.sw[2 * i] * b.sw[2 * i] + (int64_t)a.sw[2 * i + 1] * b.sw[2 * i + 1]); break;
	case 0xF6:
		for (i = 0; i < 2; i++) {
			unsigned s = 0;
			for (int j = 0; j < 8; j++) s += a.b[8 * i + j] > b.b[8 * i + j] ? a.b[8 * i + j] - b.b[8 * i + j] : b.b[8 * i + j] - a.b[8 * i + j];
			r.q[i] = s;
		}
		break;
	case 0xF8: for (i = 0; i < 16; i++) r.b[i] = (uint8_t)(a.b[i] - b.b[i]); break;
	case 0xF9: for (i = 0; i < 8; i++) r.w[i] = (uint16_t)(a.w[i] - b.w[i]); break;
	case 0xFA: for (i = 0; i < 4; i++) r.d[i] = a.d[i] - b.d[i]; break;
	case 0xFB: r.q[0] = a.q[0] - b.q[0]; r.q[1] = a.q[1] - b.q[1]; break;
	case 0xFC: for (i = 0; i < 16; i++) r.b[i] = (uint8_t)(a.b[i] + b.b[i]); break;
	case 0xFD: for (i = 0; i < 8; i++) r.w[i] = (uint16_t)(a.w[i] + b.w[i]); break;
	case 0xFE: for (i = 0; i < 4; i++) r.d[i] = a.d[i] + b.d[i]; break;
	default: bad(e, d, "sse2 integer"); return;
	}
	e->x[d->reg] = r;
}

// 66 0F 71/72/73: shifts by an immediate.
static void sse_shift_imm(emu_t *e, dec_t *d, uint8_t op) {
	modrm(e, d, 1);
	unsigned n = f8(d);
	if (d->mem) { bad(e, d, "shift imm mem"); return; }
	xmm_t *x = &e->x[d->rm], a = *x;
	int i;
	switch (op << 4 | d->ext) {
	case 0x712: for (i = 0; i < 8; i++) x->w[i] = n > 15 ? 0 : a.w[i] >> n; break;
	case 0x714: for (i = 0; i < 8; i++) x->sw[i] = (int16_t)(a.sw[i] >> (n > 15 ? 15 : n)); break;
	case 0x716: for (i = 0; i < 8; i++) x->w[i] = n > 15 ? 0 : (uint16_t)(a.w[i] << n); break;
	case 0x722: for (i = 0; i < 4; i++) x->d[i] = n > 31 ? 0 : a.d[i] >> n; break;
	case 0x724: for (i = 0; i < 4; i++) x->sd[i] = a.sd[i] >> (n > 31 ? 31 : n); break;
	case 0x726: for (i = 0; i < 4; i++) x->d[i] = n > 31 ? 0 : a.d[i] << n; break;
	case 0x732: for (i = 0; i < 2; i++) x->q[i] = n > 63 ? 0 : a.q[i] >> n; break;
	case 0x736: for (i = 0; i < 2; i++) x->q[i] = n > 63 ? 0 : a.q[i] << n; break;
	case 0x733: for (i = 0; i < 16; i++) x->b[i] = i + n < 16 ? a.b[i + n] : 0; break;
	case 0x737: for (i = 0; i < 16; i++) x->b[i] = i >= (int)n ? a.b[i - n] : 0; break;
	default: bad(e, d, "shift imm"); break;
	}
}

static void cpuid(emu_t *e) {
	uint32_t leaf = (uint32_t)e->r[RAX], a = 0, b = 0, c = 0, dd = 0;
	if (leaf == 0) {
		a = 1;
		b = 0x756E6547; // "GenuineIntel"
		dd = 0x49656E69;
		c = 0x6C65746E;
	} else if (leaf == 1) {
		a = 0x000206A7;
		b = 0x00010800;
		// FPU, TSC, CX8, CMOV, MMX, FXSR, SSE, SSE2 (no SSE3+, no OSXSAVE/AVX)
		dd = (1u << 0) | (1u << 4) | (1u << 8) | (1u << 15) | (1u << 23) | (1u << 24) | (1u << 25) | (1u << 26);
	}
	e->r[RAX] = a;
	e->r[RBX] = b;
	e->r[RCX] = c;
	e->r[RDX] = dd;
}

// ---- one-byte opcodes ----

static void strop(emu_t *e, dec_t *d, uint8_t op) {
	int sz = (op & 1) ? d->sz : 1;
	int64_t st = (e->fl & DF) ? -sz : sz;
	uint64_t *si = &e->r[RSI], *di = &e->r[RDI], *cx = &e->r[RCX];
	switch (op) {
	case 0xA4:
	case 0xA5:
		if (!d->rep) { wr(e, *di, sz, rd(e, *si, sz)); *si += st; *di += st; return; }
		if (st > 0 && *cx) {
			uint64_t n = *cx * sz;
			if (*di <= *si || *di >= *si + n) {
				uint8_t *dst = M(e, *di, n), *src = M(e, *si, n);
				if (e->stop < 0) return;
				memmove(dst, src, n);
				*si += n; *di += n; *cx = 0;
				return;
			}
		}
		while (*cx && e->stop >= 0) { wr(e, *di, sz, rd(e, *si, sz)); *si += st; *di += st; (*cx)--; }
		return;
	case 0xAA:
	case 0xAB: {
		uint64_t v = getr(e, d, RAX, sz);
		if (!d->rep) { wr(e, *di, sz, v); *di += st; return; }
		if (st > 0 && sz == 1 && *cx) {
			uint8_t *dst = M(e, *di, *cx);
			if (e->stop < 0) return;
			memset(dst, (int)v, *cx);
			*di += *cx; *cx = 0;
			return;
		}
		while (*cx && e->stop >= 0) { wr(e, *di, sz, v); *di += st; (*cx)--; }
		return;
	}
	case 0xAC:
	case 0xAD:
		if (d->rep) { bad(e, d, "rep lods"); return; }
		setr(e, d, RAX, sz, rd(e, *si, sz));
		*si += st;
		return;
	case 0xA6:
	case 0xA7:
	case 0xAE:
	case 0xAF: {
		int scas = op >= 0xAE;
		do {
			if (d->rep && !*cx) return;
			uint64_t a = scas ? getr(e, d, RAX, sz) : rd(e, *si, sz), b = rd(e, *di, sz);
			alu(e, 7, a, b, sz);
			if (!scas) *si += st;
			*di += st;
			if (!d->rep) return;
			(*cx)--;
		} while (e->stop >= 0 && (d->rep == 0xF3 ? (e->fl & ZF) : !(e->fl & ZF)));
		return;
	}
	}
}

static void grp3(emu_t *e, dec_t *d, int sz) {
	int ext = (*d->p >> 3) & 7, isz = ext < 2 ? (sz == 1 ? 1 : immsz(sz)) : 0;
	modrm(e, d, isz);
	uint64_t a = getrm(e, d, sz), m = mask(sz);
	int bits = sz * 8;
	switch (ext) {
	case 0:
	case 1: alu(e, 4, a, fimm(d, isz), sz); return;
	case 2: setrm(e, d, sz, ~a); return;
	case 3: setrm(e, d, sz, alu(e, 5, 0, a, sz)); return;
	case 4:
	case 5: {
		uint64_t lo, hi;
		int ovf;
		if (sz == 8) {
			if (ext == 4) {
				unsigned __int128 p = (unsigned __int128)e->r[RAX] * a;
				lo = (uint64_t)p; hi = (uint64_t)(p >> 64); ovf = hi != 0;
			} else {
				__int128 p = (__int128)(int64_t)e->r[RAX] * (int64_t)a;
				lo = (uint64_t)p; hi = (uint64_t)((unsigned __int128)p >> 64); ovf = p != (__int128)(int64_t)lo;
			}
			e->r[RAX] = lo;
			e->r[RDX] = hi;
		} else {
			uint64_t x = e->r[RAX] & m;
			if (ext == 4) { uint64_t p = x * a; lo = p & m; hi = p >> bits; ovf = hi != 0; }
			else { int64_t p = sext(x, sz) * sext(a, sz); lo = (uint64_t)p & m; hi = ((uint64_t)p >> bits) & m; ovf = p != sext(lo, sz); }
			if (sz == 1) e->r[RAX] = (e->r[RAX] & ~0xFFFFull) | (hi << 8) | lo;
			else { setr(e, d, RAX, sz, lo); setr(e, d, RDX, sz, hi); }
		}
		e->fl = (e->fl & ~(uint64_t)ARITH) | szp(lo, sz) | (ovf ? CF | OF : 0);
		return;
	}
	default: {
		if (!a) { fail(e, "divide by zero"); return; }
		uint64_t q, rem;
		if (sz == 8) {
			unsigned __int128 n = ((unsigned __int128)e->r[RDX] << 64) | e->r[RAX];
			if (ext == 6) {
				unsigned __int128 qq = n / a;
				if (qq >> 64) { fail(e, "divide overflow"); return; }
				q = (uint64_t)qq; rem = (uint64_t)(n % a);
			} else {
				__int128 sn = (__int128)n, dv = (int64_t)a;
				if (dv == -1) {
					if (sn == (__int128)INT64_MIN || sn != (__int128)(int64_t)sn) { fail(e, "divide overflow"); return; }
					q = (uint64_t)-(int64_t)sn; rem = 0;
				} else {
					__int128 qq = sn / dv;
					if (qq != (__int128)(int64_t)qq) { fail(e, "divide overflow"); return; }
					q = (uint64_t)qq; rem = (uint64_t)(sn % dv);
				}
			}
			e->r[RAX] = q;
			e->r[RDX] = rem;
			return;
		}
		uint64_t lo = e->r[RAX] & m, hi = sz == 1 ? (e->r[RAX] >> 8) & 0xFF : e->r[RDX] & m;
		uint64_t n = (hi << bits) | lo;
		if (ext == 6) {
			q = n / a; rem = n % a;
			if (q > m) { fail(e, "divide overflow"); return; }
		} else {
			int64_t sn = sext(n, sz * 2), dv = sext(a, sz);
			if (dv == -1 && sn == INT64_MIN) { fail(e, "divide overflow"); return; }
			int64_t sq = sn / dv, sr = sn % dv;
			if (sq != sext((uint64_t)sq & m, sz)) { fail(e, "divide overflow"); return; }
			q = (uint64_t)sq & m; rem = (uint64_t)sr & m;
		}
		if (sz == 1) e->r[RAX] = (e->r[RAX] & ~0xFFFFull) | (rem << 8) | q;
		else { setr(e, d, RAX, sz, q); setr(e, d, RDX, sz, rem); }
		return;
	}
	}
}

static void op2(emu_t *e, dec_t *d);

static void op1(emu_t *e, dec_t *d, uint8_t op) {
	int sz = d->sz;
	uint64_t a, b;
	if (op < 0x40 && (op & 7) < 6) {
		int k = op >> 3, s = (op & 1) ? sz : 1;
		switch (op & 7) {
		case 0:
		case 1:
			modrm(e, d, 0);
			a = alu(e, k, getrm(e, d, s), getr(e, d, d->reg, s), s);
			if (k != 7) setrm(e, d, s, a);
			return;
		case 2:
		case 3:
			modrm(e, d, 0);
			a = alu(e, k, getr(e, d, d->reg, s), getrm(e, d, s), s);
			if (k != 7) setr(e, d, d->reg, s, a);
			return;
		default:
			b = fimm(d, s == 1 ? 1 : immsz(s));
			a = alu(e, k, getr(e, d, RAX, s), b, s);
			if (k != 7) setr(e, d, RAX, s, a);
			return;
		}
	}
	switch (op) {
	case 0x50: case 0x51: case 0x52: case 0x53: case 0x54: case 0x55: case 0x56: case 0x57:
		if (d->p66) { bad(e, d, "push16"); return; }
		push(e, e->r[(op & 7) | d->B]);
		return;
	case 0x58: case 0x59: case 0x5A: case 0x5B: case 0x5C: case 0x5D: case 0x5E: case 0x5F:
		if (d->p66) { bad(e, d, "pop16"); return; }
		a = pop(e);
		e->r[(op & 7) | d->B] = a;
		return;
	case 0x63:
		modrm(e, d, 0);
		if (d->w) e->r[d->reg] = (uint64_t)(int64_t)(int32_t)getrm(e, d, 4);
		else setr(e, d, d->reg, sz, getrm(e, d, sz));
		return;
	case 0x68: push(e, (uint64_t)(int64_t)fs32(d)); return;
	case 0x6A: push(e, (uint64_t)(int64_t)(int8_t)f8(d)); return;
	case 0x69:
	case 0x6B: {
		int is = op == 0x69 ? immsz(sz) : 1;
		modrm(e, d, is);
		a = getrm(e, d, sz);
		setr(e, d, d->reg, sz, imul2(e, a, fimm(d, is), sz));
		return;
	}
	case 0x70: case 0x71: case 0x72: case 0x73: case 0x74: case 0x75: case 0x76: case 0x77:
	case 0x78: case 0x79: case 0x7A: case 0x7B: case 0x7C: case 0x7D: case 0x7E: case 0x7F: {
		int8_t rel = (int8_t)f8(d);
		if (cond(e->fl, op & 15)) jump(e, d, PC(d) + rel);
		return;
	}
	case 0x80:
	case 0x81:
	case 0x83: {
		int s = op == 0x80 ? 1 : sz, is = op == 0x81 ? immsz(sz) : 1;
		modrm(e, d, is);
		a = getrm(e, d, s);
		a = alu(e, d->ext, a, fimm(d, is), s);
		if (d->ext != 7) setrm(e, d, s, a);
		return;
	}
	case 0x84:
	case 0x85: {
		int s = op == 0x84 ? 1 : sz;
		modrm(e, d, 0);
		alu(e, 4, getrm(e, d, s), getr(e, d, d->reg, s), s);
		return;
	}
	case 0x86:
	case 0x87: {
		int s = op == 0x86 ? 1 : sz;
		modrm(e, d, 0);
		a = getrm(e, d, s);
		b = getr(e, d, d->reg, s);
		setrm(e, d, s, b);
		setr(e, d, d->reg, s, a);
		return;
	}
	case 0x88: modrm(e, d, 0); setrm(e, d, 1, getr(e, d, d->reg, 1)); return;
	case 0x89: modrm(e, d, 0); setrm(e, d, sz, getr(e, d, d->reg, sz)); return;
	case 0x8A: modrm(e, d, 0); setr(e, d, d->reg, 1, getrm(e, d, 1)); return;
	case 0x8B: modrm(e, d, 0); setr(e, d, d->reg, sz, getrm(e, d, sz)); return;
	case 0x8D:
		modrm(e, d, 0);
		if (!d->mem) { bad(e, d, "lea reg"); return; }
		setr(e, d, d->reg, sz, d->lea);
		return;
	case 0x8F:
		a = pop(e);
		modrm(e, d, 0);
		setrm(e, d, 8, a);
		return;
	case 0x90:
		if (d->B) { a = e->r[8]; setr(e, d, 8, sz, e->r[RAX]); setr(e, d, RAX, sz, a); }
		return;
	case 0x91: case 0x92: case 0x93: case 0x94: case 0x95: case 0x96: case 0x97: {
		int r = (op & 7) | d->B;
		a = getr(e, d, r, sz);
		setr(e, d, r, sz, getr(e, d, RAX, sz));
		setr(e, d, RAX, sz, a);
		return;
	}
	case 0x98:
		if (sz == 8) e->r[RAX] = (uint64_t)(int64_t)(int32_t)e->r[RAX];
		else if (sz == 4) e->r[RAX] = (uint32_t)(int32_t)(int16_t)e->r[RAX];
		else setr(e, d, RAX, 2, (uint64_t)(int64_t)(int8_t)e->r[RAX]);
		return;
	case 0x99:
		if (sz == 8) e->r[RDX] = (uint64_t)((int64_t)e->r[RAX] >> 63);
		else if (sz == 4) e->r[RDX] = (uint32_t)((int32_t)e->r[RAX] >> 31);
		else setr(e, d, RDX, 2, (uint64_t)((int16_t)e->r[RAX] >> 15));
		return;
	case 0x9C: push(e, (e->fl & (ARITH | DF)) | 0x202); return;
	case 0x9D: e->fl = pop(e) & (ARITH | DF); return;
	case 0x9E: e->fl = (e->fl & ~(uint64_t)(SF | ZF | AF | PF | CF)) | ((e->r[RAX] >> 8) & (SF | ZF | AF | PF | CF)); return;
	case 0x9F: e->r[RAX] = (e->r[RAX] & ~0xFF00ull) | (((e->fl & (SF | ZF | AF | PF | CF)) | 2) << 8); return;
	case 0xA0: case 0xA1: case 0xA2: case 0xA3: {
		uint64_t at = f64(d) + (d->seg == 2 ? e->gs : 0);
		int s = (op & 1) ? sz : 1;
		if (op < 0xA2) setr(e, d, RAX, s, rd(e, at, s));
		else wr(e, at, s, getr(e, d, RAX, s));
		return;
	}
	case 0xA8: alu(e, 4, getr(e, d, RAX, 1), f8(d), 1); return;
	case 0xA9: alu(e, 4, getr(e, d, RAX, sz), fimm(d, immsz(sz)), sz); return;
	case 0xA4: case 0xA5: case 0xA6: case 0xA7: case 0xAA: case 0xAB: case 0xAC: case 0xAD: case 0xAE: case 0xAF:
		strop(e, d, op);
		return;
	case 0xB0: case 0xB1: case 0xB2: case 0xB3: case 0xB4: case 0xB5: case 0xB6: case 0xB7:
		setr(e, d, (op & 7) | d->B, 1, f8(d));
		return;
	case 0xB8: case 0xB9: case 0xBA: case 0xBB: case 0xBC: case 0xBD: case 0xBE: case 0xBF: {
		int r = (op & 7) | d->B;
		if (sz == 8) e->r[r] = f64(d);
		else setr(e, d, r, sz, sz == 2 ? (uint16_t)fs16(d) : (uint32_t)fs32(d));
		return;
	}
	case 0xC0: case 0xC1: case 0xD0: case 0xD1: case 0xD2: case 0xD3: {
		int s = (op & 1) ? sz : 1;
		modrm(e, d, op <= 0xC1 ? 1 : 0);
		unsigned cnt = op <= 0xC1 ? f8(d) : op <= 0xD1 ? 1 : (uint8_t)e->r[RCX];
		a = getrm(e, d, s);
		setrm(e, d, s, shift(e, d->ext, a, cnt, s));
		return;
	}
	case 0xC2: {
		uint16_t n = (uint16_t)fs16(d);
		jump(e, d, pop(e));
		e->r[RSP] += n;
		return;
	}
	case 0xC3: jump(e, d, pop(e)); return;
	case 0xC6: modrm(e, d, 1); setrm(e, d, 1, f8(d)); return;
	case 0xC7: {
		int is = immsz(sz);
		modrm(e, d, is);
		setrm(e, d, sz, fimm(d, is));
		return;
	}
	case 0xC9: e->r[RSP] = e->r[RBP]; e->r[RBP] = pop(e); return;
	case 0xCC: fail(e, "int3 (breakpoint)"); return;
	case 0xCD: {
		uint8_t n = f8(d);
		if (n == 0x29) fail(e, "fast fail, code %u", (unsigned)e->r[RCX]);
		else fail(e, "int %02x", n);
		return;
	}
	case 0xE3: {
		int8_t rel = (int8_t)f8(d);
		if (!(d->a32 ? (uint32_t)e->r[RCX] : e->r[RCX])) jump(e, d, PC(d) + rel);
		return;
	}
	case 0xE8: {
		int32_t rel = fs32(d);
		push(e, PC(d));
		jump(e, d, PC(d) + (int64_t)rel);
		return;
	}
	case 0xE9: { int32_t rel = fs32(d); jump(e, d, PC(d) + (int64_t)rel); return; }
	case 0xEB: { int8_t rel = (int8_t)f8(d); jump(e, d, PC(d) + rel); return; }
	case 0xF5: e->fl ^= CF; return;
	case 0xF6: grp3(e, d, 1); return;
	case 0xF7: grp3(e, d, sz); return;
	case 0xF8: e->fl &= ~(uint64_t)CF; return;
	case 0xF9: e->fl |= CF; return;
	case 0xFC: e->fl &= ~(uint64_t)DF; return;
	case 0xFD: e->fl |= DF; return;
	case 0xFE:
		modrm(e, d, 0);
		if (d->ext > 1) { bad(e, d, "FE"); return; }
		setrm(e, d, 1, incdec(e, getrm(e, d, 1), d->ext, 1));
		return;
	case 0xFF:
		modrm(e, d, 0);
		switch (d->ext) {
		case 0:
		case 1: setrm(e, d, sz, incdec(e, getrm(e, d, sz), d->ext, sz)); return;
		case 2: a = getrm(e, d, 8); push(e, PC(d)); jump(e, d, a); return;
		case 4: jump(e, d, getrm(e, d, 8)); return;
		case 6: push(e, getrm(e, d, 8)); return;
		}
		bad(e, d, "FF");
		return;
	case 0x0F: op2(e, d); return;
	}
	bad(e, d, "opcode");
}

// ---- two-byte opcodes ----

static void op2(emu_t *e, dec_t *d) {
	uint8_t op = f8(d);
	int sz = d->sz, i;
	xmm_t t, *X = e->x;
	uint64_t a, b;
	switch (op) {
	case 0x0D: case 0x18: case 0x19: case 0x1A: case 0x1B: case 0x1C: case 0x1D: case 0x1E: case 0x1F:
		modrm(e, d, 0); // prefetch, hint nops, endbr64
		return;
	case 0x10:
	case 0x11:
		modrm(e, d, 0);
		if (d->rep == 0xF3) {
			if (op == 0x10) {
				if (d->mem) { uint32_t v = (uint32_t)rd(e, d->ea, 4); X[d->reg].q[0] = v; X[d->reg].q[1] = 0; }
				else X[d->reg].d[0] = X[d->rm].d[0];
			} else if (d->mem) wr(e, d->ea, 4, X[d->reg].d[0]);
			else X[d->rm].d[0] = X[d->reg].d[0];
		} else if (d->rep == 0xF2) {
			if (op == 0x10) {
				if (d->mem) { X[d->reg].q[0] = rd(e, d->ea, 8); X[d->reg].q[1] = 0; }
				else X[d->reg].q[0] = X[d->rm].q[0];
			} else if (d->mem) wr(e, d->ea, 8, X[d->reg].q[0]);
			else X[d->rm].q[0] = X[d->reg].q[0];
		} else if (op == 0x10) { ld128(e, d, &t, 0); X[d->reg] = t; }
		else st128(e, d, &X[d->reg], 0);
		return;
	case 0x12: case 0x13: case 0x16: case 0x17: {
		int hi = op >= 0x16;
		modrm(e, d, 0);
		if (d->rep) { bad(e, d, "sse3 move"); return; }
		if (op & 1) {
			if (!d->mem) { bad(e, d, "movlps/movhps store"); return; }
			wr(e, d->ea, 8, X[d->reg].q[hi]);
		} else if (d->mem) X[d->reg].q[hi] = rd(e, d->ea, 8);
		else if (d->p66) { bad(e, d, "movlpd/movhpd reg"); return; }
		else X[d->reg].q[hi] = X[d->rm].q[!hi];
		return;
	}
	case 0x14:
	case 0x15: {
		modrm(e, d, 0);
		ld128(e, d, &t, 1);
		xmm_t s = X[d->reg], *r = &X[d->reg];
		if (d->p66) { r->q[0] = s.q[op & 1]; r->q[1] = t.q[op & 1]; }
		else {
			int o = (op & 1) * 2;
			r->d[0] = s.d[o]; r->d[1] = t.d[o]; r->d[2] = s.d[o + 1]; r->d[3] = t.d[o + 1];
		}
		return;
	}
	case 0x28: modrm(e, d, 0); ld128(e, d, &t, 1); X[d->reg] = t; return;
	case 0x29: case 0x2B: modrm(e, d, 0); st128(e, d, &X[d->reg], 1); return;
	case 0x2A:
		modrm(e, d, 0);
		a = getrm(e, d, d->w ? 8 : 4);
		if (d->rep == 0xF3) X[d->reg].d[0] = i2f(e, d->w ? (int64_t)a : (int64_t)(int32_t)a);
		else if (d->rep == 0xF2) X[d->reg].q[0] = i2d(e, d->w ? (int64_t)a : (int64_t)(int32_t)a);
		else bad(e, d, "cvtpi2ps");
		return;
	case 0x2C:
	case 0x2D:
		modrm(e, d, 0);
		if (d->rep == 0xF3) a = f2i(e, f32val(e, src32(e, d)), d->w, op == 0x2C);
		else if (d->rep == 0xF2) a = f2i(e, f64val(e, src64(e, d)), d->w, op == 0x2C);
		else { bad(e, d, "cvtps2pi"); return; }
		setr(e, d, d->reg, d->w ? 8 : 4, a);
		return;
	case 0x2E:
	case 0x2F:
		modrm(e, d, 0);
		if (d->p66) {
			uint64_t x = daz64(e, X[d->reg].q[0]), y = daz64(e, src64(e, d));
			comi(e, nan64(x) || nan64(y), F64(x) < F64(y), F64(x) == F64(y));
		} else {
			uint32_t x = daz32(e, X[d->reg].d[0]), y = daz32(e, src32(e, d));
			comi(e, nan32(x) || nan32(y), F32(x) < F32(y), F32(x) == F32(y));
		}
		return;
	case 0x31:
		e->ticks += 1000;
		e->r[RAX] = (uint32_t)e->ticks;
		e->r[RDX] = (uint32_t)(e->ticks >> 32);
		return;
	case 0x40: case 0x41: case 0x42: case 0x43: case 0x44: case 0x45: case 0x46: case 0x47:
	case 0x48: case 0x49: case 0x4A: case 0x4B: case 0x4C: case 0x4D: case 0x4E: case 0x4F:
		modrm(e, d, 0);
		a = getrm(e, d, sz);
		if (cond(e->fl, op & 15)) setr(e, d, d->reg, sz, a);
		else if (sz == 4) e->r[d->reg] = (uint32_t)e->r[d->reg];
		return;
	case 0x50:
		modrm(e, d, 0);
		if (d->mem) { bad(e, d, "movmsk mem"); return; }
		if (d->p66) a = (X[d->rm].q[0] >> 63) | ((X[d->rm].q[1] >> 63) << 1);
		else a = (X[d->rm].d[0] >> 31) | ((X[d->rm].d[1] >> 31) << 1) | ((X[d->rm].d[2] >> 31) << 2) | ((X[d->rm].d[3] >> 31) << 3);
		e->r[d->reg] = a;
		return;
	case 0x51: case 0x58: case 0x59: case 0x5C: case 0x5D: case 0x5E: case 0x5F:
		modrm(e, d, 0);
		if (d->rep == 0xF3) X[d->reg].d[0] = fp32(e, op, X[d->reg].d[0], src32(e, d));
		else if (d->rep == 0xF2) X[d->reg].q[0] = fp64(e, op, X[d->reg].q[0], src64(e, d));
		else {
			ld128(e, d, &t, 1);
			xmm_t *r = &X[d->reg];
			if (d->p66) for (i = 0; i < 2; i++) r->q[i] = fp64(e, op, r->q[i], t.q[i]);
			else for (i = 0; i < 4; i++) r->d[i] = fp32(e, op, r->d[i], t.d[i]);
		}
		return;
	case 0x54: case 0x55: case 0x56: case 0x57: {
		modrm(e, d, 0);
		ld128(e, d, &t, 1);
		xmm_t *r = &X[d->reg];
		for (i = 0; i < 2; i++)
			r->q[i] = op == 0x54 ? r->q[i] & t.q[i] : op == 0x55 ? ~r->q[i] & t.q[i] : op == 0x56 ? r->q[i] | t.q[i] : r->q[i] ^ t.q[i];
		return;
	}
	case 0x5A: {
		modrm(e, d, 0);
		xmm_t *r = &X[d->reg];
		if (d->rep == 0xF3) r->q[0] = f2d(e, src32(e, d));
		else if (d->rep == 0xF2) r->d[0] = d2f(e, src64(e, d));
		else if (d->p66) {
			ld128(e, d, &t, 1);
			r->d[0] = d2f(e, t.q[0]); r->d[1] = d2f(e, t.q[1]); r->q[1] = 0;
		} else {
			uint64_t v = src64(e, d);
			r->q[0] = f2d(e, (uint32_t)v); r->q[1] = f2d(e, (uint32_t)(v >> 32));
		}
		return;
	}
	case 0x5B: {
		modrm(e, d, 0);
		ld128(e, d, &t, 1);
		xmm_t *r = &X[d->reg];
		if (d->p66) for (i = 0; i < 4; i++) r->d[i] = (uint32_t)f2i(e, f32val(e, t.d[i]), 0, 0);
		else if (d->rep == 0xF3) for (i = 0; i < 4; i++) r->d[i] = (uint32_t)f2i(e, f32val(e, t.d[i]), 0, 1);
		else for (i = 0; i < 4; i++) r->d[i] = i2f(e, t.sd[i]);
		return;
	}
	case 0x60: case 0x61: case 0x62: case 0x63: case 0x64: case 0x65: case 0x66: case 0x67:
	case 0x68: case 0x69: case 0x6A: case 0x6B: case 0x6C: case 0x6D: case 0x74: case 0x75: case 0x76:
		if (!d->p66) { bad(e, d, "mmx"); return; }
		sse_int(e, d, op);
		return;
	case 0x6E:
		if (!d->p66) { bad(e, d, "mmx movd"); return; }
		modrm(e, d, 0);
		a = getrm(e, d, d->w ? 8 : 4);
		X[d->reg].q[0] = a;
		X[d->reg].q[1] = 0;
		return;
	case 0x6F:
		if (!d->p66 && d->rep != 0xF3) { bad(e, d, "mmx movq"); return; }
		modrm(e, d, 0);
		ld128(e, d, &t, d->p66);
		X[d->reg] = t;
		return;
	case 0x70: {
		modrm(e, d, 1);
		ld128(e, d, &t, 1);
		unsigned im = f8(d);
		xmm_t *r = &X[d->reg];
		if (d->p66) for (i = 0; i < 4; i++) r->d[i] = t.d[(im >> (2 * i)) & 3];
		else if (d->rep == 0xF3) { r->q[0] = t.q[0]; for (i = 0; i < 4; i++) r->w[4 + i] = t.w[4 + ((im >> (2 * i)) & 3)]; }
		else if (d->rep == 0xF2) { r->q[1] = t.q[1]; for (i = 0; i < 4; i++) r->w[i] = t.w[(im >> (2 * i)) & 3]; }
		else bad(e, d, "pshufw");
		return;
	}
	case 0x71: case 0x72: case 0x73:
		if (!d->p66) { bad(e, d, "mmx shift"); return; }
		sse_shift_imm(e, d, op);
		return;
	case 0x7E:
		modrm(e, d, 0);
		if (d->rep == 0xF3) { a = src64(e, d); X[d->reg].q[0] = a; X[d->reg].q[1] = 0; }
		else if (d->p66) setrm(e, d, d->w ? 8 : 4, X[d->reg].q[0]);
		else bad(e, d, "mmx movd");
		return;
	case 0x7F:
		if (!d->p66 && d->rep != 0xF3) { bad(e, d, "mmx movq"); return; }
		modrm(e, d, 0);
		st128(e, d, &X[d->reg], d->p66);
		return;
	case 0x80: case 0x81: case 0x82: case 0x83: case 0x84: case 0x85: case 0x86: case 0x87:
	case 0x88: case 0x89: case 0x8A: case 0x8B: case 0x8C: case 0x8D: case 0x8E: case 0x8F: {
		int32_t rel = fs32(d);
		if (cond(e->fl, op & 15)) jump(e, d, PC(d) + (int64_t)rel);
		return;
	}
	case 0x90: case 0x91: case 0x92: case 0x93: case 0x94: case 0x95: case 0x96: case 0x97:
	case 0x98: case 0x99: case 0x9A: case 0x9B: case 0x9C: case 0x9D: case 0x9E: case 0x9F:
		modrm(e, d, 0);
		setrm(e, d, 1, cond(e->fl, op & 15));
		return;
	case 0xA2: cpuid(e); return;
	case 0xA3: case 0xAB: case 0xB3: case 0xBB: case 0xBA: {
		int kind, bits = sz * 8;
		uint64_t at = 0;
		if (op == 0xBA) {
			modrm(e, d, 1);
			if (d->ext < 4) { bad(e, d, "0F BA"); return; }
			kind = d->ext - 4;
			b = f8(d) & (bits - 1);
			at = d->ea;
		} else {
			modrm(e, d, 0);
			kind = op == 0xA3 ? 0 : op == 0xAB ? 1 : op == 0xB3 ? 2 : 3;
			b = getr(e, d, d->reg, sz);
			if (d->mem) {
				int64_t off = sext(b, sz);
				at = d->ea + (uint64_t)((off >> (sz == 8 ? 6 : sz == 4 ? 5 : 4)) * sz);
			}
			b &= bits - 1;
		}
		a = d->mem ? rd(e, at, sz) : getr(e, d, d->rm, sz);
		e->fl = (e->fl & ~(uint64_t)CF) | ((a >> b) & 1);
		if (kind) {
			a = kind == 1 ? a | (1ull << b) : kind == 2 ? a & ~(1ull << b) : a ^ (1ull << b);
			if (d->mem) wr(e, at, sz, a);
			else setr(e, d, d->rm, sz, a);
		}
		return;
	}
	case 0xA4: case 0xA5: case 0xAC: case 0xAD: {
		modrm(e, d, (op & 1) ? 0 : 1);
		unsigned cnt = (op & 1) ? (uint8_t)e->r[RCX] : f8(d);
		a = getrm(e, d, sz);
		setrm(e, d, sz, shxd(e, a, getr(e, d, d->reg, sz), cnt, sz, op >= 0xAC));
		return;
	}
	case 0xAE:
		if ((*d->p >> 6) == 3) { d->p++; return; } // lfence, mfence, sfence
		modrm(e, d, 0);
		if (d->ext == 2) e->mxcsr = (uint32_t)rd(e, d->ea, 4);
		else if (d->ext == 3) wr(e, d->ea, 4, e->mxcsr);
		else bad(e, d, "0F AE");
		return;
	case 0xAF:
		modrm(e, d, 0);
		setr(e, d, d->reg, sz, imul2(e, getr(e, d, d->reg, sz), getrm(e, d, sz), sz));
		return;
	case 0xB0:
	case 0xB1: {
		int s = op == 0xB0 ? 1 : sz;
		modrm(e, d, 0);
		a = getrm(e, d, s);
		b = getr(e, d, RAX, s);
		alu(e, 7, b, a, s);
		if (e->fl & ZF) setrm(e, d, s, getr(e, d, d->reg, s));
		else setr(e, d, RAX, s, a);
		return;
	}
	case 0xB6: modrm(e, d, 0); setr(e, d, d->reg, sz, getrm(e, d, 1)); return;
	case 0xB7: modrm(e, d, 0); setr(e, d, d->reg, sz, getrm(e, d, 2)); return;
	case 0xBE: modrm(e, d, 0); setr(e, d, d->reg, sz, (uint64_t)sext(getrm(e, d, 1), 1)); return;
	case 0xBF: modrm(e, d, 0); setr(e, d, d->reg, sz, (uint64_t)sext(getrm(e, d, 2), 2)); return;
	case 0xBC:
	case 0xBD: {
		int bits = sz * 8;
		modrm(e, d, 0);
		a = getrm(e, d, sz) & mask(sz);
		if (d->rep == 0xF3) {
			b = !a ? (uint64_t)bits : op == 0xBC ? (uint64_t)__builtin_ctzll(a) : (uint64_t)(__builtin_clzll(a) - (64 - bits));
			setr(e, d, d->reg, sz, b);
			e->fl = (e->fl & ~(uint64_t)(CF | ZF)) | (!a ? CF : 0) | (!b ? ZF : 0);
		} else if (!a) e->fl |= ZF;
		else {
			e->fl &= ~(uint64_t)ZF;
			setr(e, d, d->reg, sz, op == 0xBC ? (uint64_t)__builtin_ctzll(a) : (uint64_t)(63 - __builtin_clzll(a)));
		}
		return;
	}
	case 0xC0:
	case 0xC1: {
		int s = op == 0xC0 ? 1 : sz;
		modrm(e, d, 0);
		a = getrm(e, d, s);
		b = getr(e, d, d->reg, s);
		uint64_t r = alu(e, 0, a, b, s);
		setr(e, d, d->reg, s, a);
		setrm(e, d, s, r);
		return;
	}
	case 0xC2: {
		modrm(e, d, 1);
		xmm_t *r = &X[d->reg];
		if (d->rep == 0xF3) { uint32_t y = src32(e, d); r->d[0] = fcmp32(r->d[0], y, f8(d)) ? 0xFFFFFFFFu : 0; }
		else if (d->rep == 0xF2) { uint64_t y = src64(e, d); r->q[0] = fcmp64(r->q[0], y, f8(d)) ? ~0ull : 0; }
		else {
			ld128(e, d, &t, 1);
			int pr = f8(d);
			if (d->p66) for (i = 0; i < 2; i++) r->q[i] = fcmp64(r->q[i], t.q[i], pr) ? ~0ull : 0;
			else for (i = 0; i < 4; i++) r->d[i] = fcmp32(r->d[i], t.d[i], pr) ? 0xFFFFFFFFu : 0;
		}
		return;
	}
	case 0xC3:
		modrm(e, d, 0);
		if (!d->mem) { bad(e, d, "movnti reg"); return; }
		wr(e, d->ea, sz, getr(e, d, d->reg, sz));
		return;
	case 0xC6: {
		modrm(e, d, 1);
		ld128(e, d, &t, 1);
		unsigned im = f8(d);
		xmm_t s = X[d->reg], *r = &X[d->reg];
		if (d->p66) { r->q[0] = s.q[im & 1]; r->q[1] = t.q[(im >> 1) & 1]; }
		else { r->d[0] = s.d[im & 3]; r->d[1] = s.d[(im >> 2) & 3]; r->d[2] = t.d[(im >> 4) & 3]; r->d[3] = t.d[(im >> 6) & 3]; }
		return;
	}
	case 0xC8: case 0xC9: case 0xCA: case 0xCB: case 0xCC: case 0xCD: case 0xCE: case 0xCF: {
		int r = (op & 7) | d->B;
		if (sz == 8) e->r[r] = __builtin_bswap64(e->r[r]);
		else e->r[r] = __builtin_bswap32((uint32_t)e->r[r]);
		return;
	}
	case 0xD6:
		if (!d->p66) { bad(e, d, "movq2dq"); return; }
		modrm(e, d, 0);
		if (d->mem) wr(e, d->ea, 8, X[d->reg].q[0]);
		else { X[d->rm].q[0] = X[d->reg].q[0]; X[d->rm].q[1] = 0; }
		return;
	case 0xD7:
		if (!d->p66) { bad(e, d, "mmx pmovmskb"); return; }
		modrm(e, d, 0);
		if (d->mem) { bad(e, d, "pmovmskb mem"); return; }
		for (a = 0, i = 0; i < 16; i++) a |= (uint64_t)(X[d->rm].b[i] >> 7) << i;
		e->r[d->reg] = a;
		return;
	case 0xE6: {
		modrm(e, d, 0);
		xmm_t *r = &X[d->reg];
		if (d->rep == 0xF3) {
			uint64_t v = src64(e, d);
			r->q[0] = U64((double)(int32_t)(uint32_t)v);
			r->q[1] = U64((double)(int32_t)(uint32_t)(v >> 32));
		} else if (d->p66 || d->rep == 0xF2) {
			ld128(e, d, &t, 1);
			int tr = d->p66;
			r->d[0] = (uint32_t)f2i(e, f64val(e, t.q[0]), 0, tr);
			r->d[1] = (uint32_t)f2i(e, f64val(e, t.q[1]), 0, tr);
			r->q[1] = 0;
		} else bad(e, d, "0F E6");
		return;
	}
	case 0xE7:
		if (!d->p66) { bad(e, d, "movntq"); return; }
		modrm(e, d, 0);
		if (!d->mem) { bad(e, d, "movntdq reg"); return; }
		st128(e, d, &X[d->reg], 1);
		return;
	default:
		if (op >= 0xD1 && op <= 0xFE) {
			if (!d->p66) { bad(e, d, "mmx"); return; }
			sse_int(e, d, op);
			return;
		}
		bad(e, d, "0F opcode");
		return;
	}
}

// ---- stepping ----

static void magic(emu_t *e, uint64_t t) {
	if (t == MAGIC_RET) { e->stop = 1; return; }
	uint64_t back = rd(e, e->r[RSP], 8);
	if (t >= MAGIC_IMPORT && t < MAGIC_IMPORT + (uint64_t)e->nimp) {
		int i = (int)(t - MAGIC_IMPORT);
		if (!e->imp[i].fn) { fail(e, "the DLL called %s, which isn't available here", e->imp[i].name); return; }
		e->imp[i].fn(e);
	} else if (t >= MAGIC_HOST && t < MAGIC_HOST + (uint64_t)e->nhost) {
		int i = (int)(t - MAGIC_HOST);
		e->host[i].fn(e, e->host[i].ctx);
	} else {
		fail(e, "jump to %llx", (unsigned long long)t);
		return;
	}
	if (e->stop < 0) return;
	e->r[RSP] += 8;
	e->rip = back;
}

static void step(emu_t *e) {
	uint64_t at = e->rip;
	if (at >> 32) { magic(e, at); return; }
	uint64_t base = G(e->img);
	if (at < base + e->code_lo || at >= base + e->code_hi) { fail(e, "jump outside the DLL's code to %llx", (unsigned long long)at); return; }
	e->cur = at;
	e->trail[e->ntrail++ & 15] = at;
	e->steps++;
#ifdef EMU_COVERAGE
	if (e->cov) e->cov[at - base] = 1;
#endif
	dec_t d;
	d.p = (const uint8_t *)H(at);
	d.rex = d.p66 = d.rep = d.seg = d.a32 = d.jumped = 0;
	for (;;) {
		uint8_t c = *d.p;
		if (c == 0x66) d.p66 = 1;
		else if (c == 0xF2 || c == 0xF3) d.rep = c;
		else if (c == 0x65) d.seg = 2;
		else if (c == 0x64) d.seg = 1;
		else if (c == 0x67) d.a32 = 1;
		else if (c != 0xF0 && c != 0x2E && c != 0x3E && c != 0x26 && c != 0x36) break;
		d.p++;
	}
	if ((*d.p & 0xF0) == 0x40) d.rex = *d.p++;
	d.w = (d.rex >> 3) & 1;
	d.R = (d.rex & 4) << 1;
	d.X = (d.rex & 2) << 2;
	d.B = (d.rex & 1) << 3;
	d.sz = d.w ? 8 : d.p66 ? 2 : 4;
	if (d.seg == 1) { bad(e, &d, "fs segment"); return; }
	op1(e, &d, f8(&d));
	if (!d.jumped) e->rip = PC(&d);
}

// ---- host-facing API ----

static const int ARGREG[4] = { RCX, RDX, 8, 9 };

uint64_t emu_arg_int(emu_t *e, int i) { return i < 4 ? e->r[ARGREG[i]] : rd(e, e->r[RSP] + 8 + 8 * (uint64_t)i, 8); }
float emu_arg_f32(emu_t *e, int i) { return F32(i < 4 ? e->x[i].d[0] : (uint32_t)rd(e, e->r[RSP] + 8 + 8 * (uint64_t)i, 4)); }
double emu_arg_f64(emu_t *e, int i) { return F64(i < 4 ? e->x[i].q[0] : rd(e, e->r[RSP] + 8 + 8 * (uint64_t)i, 8)); }
void emu_set_ret_int(emu_t *e, uint64_t v) { e->r[RAX] = v; }
void emu_set_ret_f32(emu_t *e, float v) { e->x[0].q[0] = U32(v); e->x[0].q[1] = 0; }
uint64_t emu_ret_int(emu_t *e) { return e->r[RAX]; }
float emu_ret_f32(emu_t *e) { return F32(e->x[0].d[0]); }
double emu_ret_f64(emu_t *e) { return F64(e->x[0].q[0]); }
const char *emu_error(emu_t *e) { return e->err; }
uint64_t emu_steps(emu_t *e) { return e->steps; }
uint8_t *emu_coverage(emu_t *e) {
	if (!e->cov && e->img) e->cov = calloc(1, e->img_size);
	return e->cov;
}
void emu_set_log(emu_t *e, void (*log)(const char *line)) { e->log = log; }

uint8_t *emu_image(emu_t *e, uint32_t *size, uint64_t *preferred_base) {
	if (size) *size = e->img_size;
	if (preferred_base) *preferred_base = e->pref_base;
	return e->img;
}

uint64_t emu_host(emu_t *e, emu_hostfn fn, void *ctx) {
	if (e->nhost >= (int)(sizeof e->host / sizeof e->host[0])) return 0;
	e->host[e->nhost].fn = fn;
	e->host[e->nhost].ctx = ctx;
	return MAGIC_HOST + (uint64_t)e->nhost++;
}

int emu_call(emu_t *e, uint64_t fn, int n, const emu_arg *args) {
	if (e->dead) return -1;
	uint64_t save_rip = e->rip, save_rsp = e->r[RSP];
	uint64_t top = e->depth ? (e->r[RSP] - 256) & ~15ull : G(e->stack + e->stack_size) & ~15ull;
	int nst = n > 4 ? n - 4 : 0;
	uint64_t sp = (top - (0x20 + 8 * (uint64_t)nst)) & ~15ull;
	for (int i = 0; i < n; i++) {
		uint64_t bits = args[i].kind == EMU_INT ? args[i].i : args[i].kind == EMU_F32 ? U32(args[i].f) : U64(args[i].d);
		if (i >= 4) wr(e, sp + 0x20 + 8 * (uint64_t)(i - 4), 8, bits);
		else if (args[i].kind == EMU_INT) e->r[ARGREG[i]] = bits;
		else { e->x[i].q[0] = bits; e->x[i].q[1] = 0; }
	}
	sp -= 8;
	wr(e, sp, 8, MAGIC_RET);
	e->r[RSP] = sp;
	e->rip = fn;
	e->stop = 0;
	e->depth++;
	while (!e->stop) step(e);
	e->depth--;
	int ok = e->stop > 0;
	if (e->depth) {
		e->r[RSP] = save_rsp;
		e->rip = save_rip;
		e->stop = ok ? 0 : -1;
	}
	return ok ? 0 : -1;
}

// ---- KERNEL32 stand-ins (single thread, no files, no other DLLs) ----

#define ARG(i) emu_arg_int(e, i)
#define RET(v) (e->r[RAX] = (uint64_t)(v))

static void *heap_alloc(uint64_t n, int zero) {
	uint8_t *p = aligned_alloc(16, (size_t)((n + 16 + 15) & ~15ull));
	if (!p) return NULL;
	memcpy(p, &n, 8);
	if (zero) memset(p + 16, 0, (size_t)n);
	return p + 16;
}
static uint64_t heap_size(uint64_t p) { uint64_t n; memcpy(&n, H(p - 16), 8); return n; }

static void k_none(emu_t *e) { (void)e; }
static void k_zero(emu_t *e) { RET(0); }
static void k_one(emu_t *e) { RET(1); }
static void k_minus1(emu_t *e) { RET(~0ull); }
static void k_GetLastError(emu_t *e) { RET(e->last_error); }
static void k_SetLastError(emu_t *e) { e->last_error = (uint32_t)ARG(0); }
static void k_GetCurrentThreadId(emu_t *e) { RET(0x1004); }
static void k_GetCurrentProcessId(emu_t *e) { RET(0x1000); }
static void k_QueryPerformanceCounter(emu_t *e) { e->ticks += 1000; wr(e, ARG(0), 8, e->ticks); RET(1); }
static void k_GetSystemTimeAsFileTime(emu_t *e) { wr(e, ARG(0), 8, 0x01DB000000000000ull); }
static void k_IsProcessorFeaturePresent(emu_t *e) { uint64_t f = (uint32_t)ARG(0); RET(f == 6 || f == 10 || f == 23); }
static void k_InitializeSListHead(emu_t *e) { memset(M(e, ARG(0), 16), 0, 16); }
static void k_InterlockedFlushSList(emu_t *e) { RET(0); }
static void k_GetStartupInfoW(emu_t *e) { uint8_t *p = M(e, ARG(0), 104); memset(p, 0, 104); p[0] = 104; }
static void k_GetModuleHandleW(emu_t *e) {
	if (!ARG(0)) { RET(G(e->img)); return; }
	e->last_error = 126;
	RET(0);
}
static void k_GetModuleHandleExW(emu_t *e) {
	uint64_t a = ARG(1), base = G(e->img);
	int mine = (ARG(0) & 4) && a >= base && a < base + e->img_size;
	if (ARG(2)) wr(e, ARG(2), 8, mine ? base : 0);
	if (!mine) e->last_error = 126;
	RET(mine);
}
static void k_GetModuleFileNameW(emu_t *e) {
	static const char name[] = "C:\\PlagueExternal.dll";
	uint64_t buf = ARG(1), size = (uint32_t)ARG(2), n = sizeof name - 1, k;
	if (!size) { RET(0); return; }
	for (k = 0; k < n && k < size - 1; k++) wr(e, buf + 2 * k, 2, (uint8_t)name[k]);
	wr(e, buf + 2 * k, 2, 0);
	if (k < n) { e->last_error = 122; RET(size); }
	else RET(n);
}
static void k_TlsAlloc(emu_t *e) { RET(e->ntls < 64 ? (uint64_t)e->ntls++ : 0xFFFFFFFFull); }
static void k_TlsGetValue(emu_t *e) { uint32_t i = (uint32_t)ARG(0); e->last_error = 0; RET(i < 64 ? e->tls[i] : 0); }
static void k_TlsSetValue(emu_t *e) { uint32_t i = (uint32_t)ARG(0); if (i < 64) e->tls[i] = ARG(1); RET(i < 64); }
static void k_FlsAlloc(emu_t *e) { RET(e->nfls < 64 ? (uint64_t)e->nfls++ : 0xFFFFFFFFull); }
static void k_FlsGetValue(emu_t *e) { uint32_t i = (uint32_t)ARG(0); e->last_error = 0; RET(i < 64 ? e->fls[i] : 0); }
static void k_FlsSetValue(emu_t *e) { uint32_t i = (uint32_t)ARG(0); if (i < 64) e->fls[i] = ARG(1); RET(i < 64); }
static void k_GetProcAddress(emu_t *e) { e->last_error = 127; RET(0); }
static void k_LoadLibraryExW(emu_t *e) { e->last_error = 126; RET(0); }
static void k_EncodePointer(emu_t *e) { RET(ARG(0)); }
static void k_GetProcessHeap(emu_t *e) { RET(0x7E0000); }
static void k_HeapAlloc(emu_t *e) { void *p = heap_alloc(ARG(2), (ARG(1) & 8) != 0); if (!p) e->last_error = 8; RET(G(p)); }
static void k_HeapFree(emu_t *e) { uint64_t p = ARG(2); if (p) free(H(p - 16)); RET(1); }
static void k_HeapSize(emu_t *e) { RET(heap_size(ARG(2))); }
static void k_HeapReAlloc(emu_t *e) {
	uint64_t p = ARG(2), n = ARG(3);
	uint8_t *q = heap_alloc(n, (ARG(1) & 8) != 0);
	if (!q) { e->last_error = 8; RET(0); return; }
	if (p) {
		uint64_t old = heap_size(p);
		memcpy(q, H(p), (size_t)(old < n ? old : n));
		free(H(p - 16));
	}
	RET(G(q));
}
static void k_GetACP(emu_t *e) { RET(1252); }
static void k_GetOEMCP(emu_t *e) { RET(437); }
static void k_GetCPInfo(emu_t *e) {
	uint8_t *p = M(e, ARG(1), 18);
	memset(p, 0, 18);
	p[0] = 1;   // MaxCharSize
	p[4] = '?'; // DefaultChar
	RET(1);
}
static void k_GetCommandLineA(emu_t *e) { RET(G(e->cmd_a)); }
static void k_GetCommandLineW(emu_t *e) { RET(G(e->cmd_w)); }
static void k_GetEnvironmentStringsW(emu_t *e) { RET(G(e->env_w)); }
static int64_t alen(emu_t *e, uint64_t s, int64_t n) {
	if (n >= 0) return n;
	int64_t k = 0;
	while (rd(e, s + k, 1) && e->stop >= 0) k++;
	return k + 1;
}
static uint64_t wlen(emu_t *e, uint64_t s, int64_t n);
static void k_MultiByteToWideChar(emu_t *e) {
	uint64_t src = ARG(2), dst = ARG(4);
	int64_t n = alen(e, src, (int32_t)ARG(3)), cap = (int32_t)ARG(5);
	if (!cap) { RET(n); return; }
	if (cap < n) { e->last_error = 122; RET(0); return; }
	for (int64_t i = 0; i < n; i++) wr(e, dst + 2 * i, 2, rd(e, src + i, 1));
	RET(n);
}
static void k_WideCharToMultiByte(emu_t *e) {
	uint64_t src = ARG(2), dst = ARG(4), used = ARG(7);
	int64_t n = (int64_t)wlen(e, src, (int32_t)ARG(3)), cap = (int32_t)ARG(5);
	if (used) wr(e, used, 4, 0);
	if (!cap) { RET(n); return; }
	if (cap < n) { e->last_error = 122; RET(0); return; }
	for (int64_t i = 0; i < n; i++) {
		uint64_t c = rd(e, src + 2 * i, 2);
		wr(e, dst + i, 1, c < 256 ? c : '?');
	}
	RET(n);
}
static uint64_t wlen(emu_t *e, uint64_t s, int64_t n) {
	if (n >= 0) return (uint64_t)n;
	uint64_t k = 0;
	while (rd(e, s + 2 * k, 2) && e->stop >= 0) k++;
	return k + 1;
}
static void k_LCMapStringW(emu_t *e) {
	uint64_t flags = (uint32_t)ARG(1), src = ARG(2), dst = ARG(4), n = wlen(e, src, (int32_t)ARG(3));
	int64_t cap = (int32_t)ARG(5);
	if (!cap) { RET(n); return; }
	if ((uint64_t)cap < n) { e->last_error = 122; RET(0); return; }
	for (uint64_t i = 0; i < n; i++) {
		uint64_t c = rd(e, src + 2 * i, 2);
		if ((flags & 0x100) && ((c >= 'A' && c <= 'Z') || (c >= 0xC0 && c <= 0xDE && c != 0xD7))) c += 32;
		if ((flags & 0x200) && ((c >= 'a' && c <= 'z') || (c >= 0xE0 && c <= 0xFE && c != 0xF7))) c -= 32;
		wr(e, dst + 2 * i, 2, c);
	}
	RET(n);
}
static void k_GetStringTypeW(emu_t *e) {
	uint64_t src = ARG(1), out = ARG(3), n = wlen(e, src, (int32_t)ARG(2));
	for (uint64_t i = 0; i < n; i++) {
		uint64_t c = rd(e, src + 2 * i, 2), t = 0;
		if (c >= 'A' && c <= 'Z') t = 0x1 | 0x100 | (c <= 'F' ? 0x80 : 0);
		else if (c >= 'a' && c <= 'z') t = 0x2 | 0x100 | (c <= 'f' ? 0x80 : 0);
		else if (c >= '0' && c <= '9') t = 0x4 | 0x80;
		else if (c == ' ') t = 0x8 | 0x40;
		else if (c == '\t') t = 0x8 | 0x20 | 0x40;
		else if (c >= 9 && c <= 13) t = 0x8 | 0x20;
		else if (c < 32 || c == 127) t = 0x20;
		else if (c < 127) t = 0x10;
		wr(e, out + 2 * i, 2, t);
	}
	RET(1);
}
static void k_VirtualProtect(emu_t *e) { if (ARG(3)) wr(e, ARG(3), 4, 4); RET(1); }
static void k_WriteFile(emu_t *e) {
	uint64_t buf = ARG(1), n = (uint32_t)ARG(2);
	char line[256];
	uint64_t k = n < sizeof line - 1 ? n : sizeof line - 1;
	memcpy(line, M(e, buf, k), (size_t)k);
	line[k] = 0;
	logf_(e, "DLL wrote: %s", line);
	if (ARG(3)) wr(e, ARG(3), 4, n);
	RET(1);
}

static const struct {
	const char *name;
	impfn fn;
} K32[] = {
	{ "GetLastError", k_GetLastError },
	{ "SetLastError", k_SetLastError },
	{ "EnterCriticalSection", k_none },
	{ "LeaveCriticalSection", k_none },
	{ "DeleteCriticalSection", k_none },
	{ "InitializeCriticalSectionAndSpinCount", k_one },
	{ "InitializeCriticalSectionEx", k_one },
	{ "GetCurrentThreadId", k_GetCurrentThreadId },
	{ "GetCurrentProcessId", k_GetCurrentProcessId },
	{ "GetCurrentProcess", k_minus1 },
	{ "QueryPerformanceCounter", k_QueryPerformanceCounter },
	{ "GetSystemTimeAsFileTime", k_GetSystemTimeAsFileTime },
	{ "IsProcessorFeaturePresent", k_IsProcessorFeaturePresent },
	{ "IsDebuggerPresent", k_zero },
	{ "InitializeSListHead", k_InitializeSListHead },
	{ "InterlockedFlushSList", k_InterlockedFlushSList },
	{ "GetStartupInfoW", k_GetStartupInfoW },
	{ "GetModuleHandleW", k_GetModuleHandleW },
	{ "GetModuleHandleExW", k_GetModuleHandleExW },
	{ "GetModuleFileNameW", k_GetModuleFileNameW },
	{ "TlsAlloc", k_TlsAlloc },
	{ "TlsGetValue", k_TlsGetValue },
	{ "TlsSetValue", k_TlsSetValue },
	{ "TlsFree", k_one },
	{ "FlsAlloc", k_FlsAlloc },
	{ "FlsGetValue", k_FlsGetValue },
	{ "FlsSetValue", k_FlsSetValue },
	{ "FlsFree", k_one },
	{ "FreeLibrary", k_one },
	{ "GetProcAddress", k_GetProcAddress },
	{ "LoadLibraryExW", k_LoadLibraryExW },
	{ "EncodePointer", k_EncodePointer },
	{ "SetUnhandledExceptionFilter", k_zero },
	{ "GetProcessHeap", k_GetProcessHeap },
	{ "HeapAlloc", k_HeapAlloc },
	{ "HeapFree", k_HeapFree },
	{ "HeapSize", k_HeapSize },
	{ "HeapReAlloc", k_HeapReAlloc },
	{ "GetStdHandle", k_zero },
	{ "GetFileType", k_zero },
	{ "IsValidCodePage", k_one },
	{ "GetACP", k_GetACP },
	{ "GetOEMCP", k_GetOEMCP },
	{ "GetCPInfo", k_GetCPInfo },
	{ "GetCommandLineA", k_GetCommandLineA },
	{ "GetCommandLineW", k_GetCommandLineW },
	{ "MultiByteToWideChar", k_MultiByteToWideChar },
	{ "WideCharToMultiByte", k_WideCharToMultiByte },
	{ "GetEnvironmentStringsW", k_GetEnvironmentStringsW },
	{ "FreeEnvironmentStringsW", k_one },
	{ "VirtualProtect", k_VirtualProtect },
	{ "LCMapStringW", k_LCMapStringW },
	{ "GetStringTypeW", k_GetStringTypeW },
	{ "FindFirstFileExW", k_minus1 },
	{ "FindNextFileW", k_zero },
	{ "FindClose", k_one },
	{ "GetConsoleOutputCP", k_GetOEMCP },
	{ "GetConsoleMode", k_zero },
	{ "CloseHandle", k_one },
	{ "CreateFileW", k_minus1 },
	{ "WriteFile", k_WriteFile },
	{ "WriteConsoleW", k_zero },
	{ "SetFilePointerEx", k_zero },
	{ "SetStdHandle", k_one },
	{ "FlushFileBuffers", k_one },
	// Exceptions, unwinding and process exit stay missing: reaching one fails the call.
};

// ---- loading ----

static uint16_t L16(const uint8_t *p) { uint16_t v; memcpy(&v, p, 2); return v; }
static uint32_t L32(const uint8_t *p) { uint32_t v; memcpy(&v, p, 4); return v; }
static uint64_t L64(const uint8_t *p) { uint64_t v; memcpy(&v, p, 8); return v; }

static int lfail(emu_t *e, const char *what) {
	snprintf(e->err, sizeof e->err, "can't load the DLL: %s", what);
	e->dead = 1;
	return -1;
}

static void *zalloc(size_t align, size_t n) {
	n = (n + align - 1) & ~(align - 1);
	void *p = aligned_alloc(align, n);
	if (p) memset(p, 0, n);
	return p;
}

emu_t *emu_create(size_t stack_bytes) {
	emu_t *e = zalloc(64, sizeof(emu_t));
	if (!e) return NULL;
	e->mxcsr = 0x1F80;
	e->fl = 0x202;
	e->stack_size = stack_bytes ? stack_bytes : (1 << 20);
	e->stack = zalloc(4096, e->stack_size);
	e->teb = zalloc(4096, 0x3000);
	if (!e->stack || !e->teb) return NULL;
	uint8_t *peb = e->teb + 0x1000, *tlsv = e->teb + 0x2000;
	uint64_t v;
	v = G(e->stack + e->stack_size); memcpy(e->teb + 0x08, &v, 8); // StackBase
	v = G(e->stack); memcpy(e->teb + 0x10, &v, 8);                 // StackLimit
	v = G(e->teb); memcpy(e->teb + 0x30, &v, 8);                   // Self
	v = 0x1000; memcpy(e->teb + 0x40, &v, 8);                      // ClientId
	v = 0x1004; memcpy(e->teb + 0x48, &v, 8);
	v = G(tlsv); memcpy(e->teb + 0x58, &v, 8);                     // ThreadLocalStoragePointer
	v = G(peb); memcpy(e->teb + 0x60, &v, 8);                      // ProcessEnvironmentBlock
	e->gs = G(e->teb);
	static const char cmd[] = "PlagueExternal.dll";
	e->cmd_a = zalloc(16, sizeof cmd);
	e->cmd_w = zalloc(16, 2 * sizeof cmd);
	e->env_w = zalloc(16, 16);
	if (!e->cmd_a || !e->cmd_w || !e->env_w) return NULL;
	memcpy(e->cmd_a, cmd, sizeof cmd);
	for (size_t i = 0; i < sizeof cmd; i++) e->cmd_w[2 * i] = (uint8_t)cmd[i];
	return e;
}

int emu_load(emu_t *e, const uint8_t *f, size_t len) {
	if (len < 0x200 || f[0] != 'M' || f[1] != 'Z') return lfail(e, "not a DLL");
	uint32_t pe = L32(f + 0x3C);
	if ((uint64_t)pe + 24 + 240 > len || memcmp(f + pe, "PE\0\0", 4)) return lfail(e, "no PE header");
	const uint8_t *fh = f + pe + 4, *oh = fh + 20;
	if (L16(fh) != 0x8664) return lfail(e, "not a 64-bit x86 DLL");
	if (L16(oh) != 0x20B) return lfail(e, "not PE32+");
	uint16_t nsec = L16(fh + 2), ohsz = L16(fh + 16);
	uint32_t entry = L32(oh + 16), imgsz = L32(oh + 56), hdrsz = L32(oh + 60), ndir = L32(oh + 108);
	uint64_t base = L64(oh + 24);
	const uint8_t *dir = oh + 112, *sh = oh + ohsz;
	if ((uint64_t)(sh - f) + 40ull * nsec > len || hdrsz > imgsz || imgsz > (64u << 20)) return lfail(e, "bad headers");
	uint8_t *img = zalloc(65536, imgsz);
	if (!img) return lfail(e, "out of memory");
	e->img = img;
	e->img_size = imgsz;
	e->pref_base = base;
	memcpy(img, f, hdrsz < len ? hdrsz : len);
	e->code_lo = imgsz;
	for (int i = 0; i < nsec; i++, sh += 40) {
		uint32_t vsz = L32(sh + 8), va = L32(sh + 12), raw = L32(sh + 16), at = L32(sh + 20), ch = L32(sh + 36);
		uint32_t n = raw < ((vsz + 0xFFF) & ~0xFFFu) ? raw : ((vsz + 0xFFF) & ~0xFFFu);
		if (va > imgsz || n > imgsz - va || (uint64_t)at + n > len) return lfail(e, "bad section");
		memcpy(img + va, f + at, n);
		if (ch & 0x20000000) {
			if (va < e->code_lo) e->code_lo = va;
			if (va + vsz > e->code_hi) e->code_hi = va + vsz;
		}
	}
	if (ndir < 6) return lfail(e, "no relocations");
	// Relocations (the DLL runs wherever the allocator put it).
	uint64_t delta = G(img) - base;
	uint32_t rr = L32(dir + 5 * 8), rs = L32(dir + 5 * 8 + 4);
	for (uint32_t o = 0; o + 8 <= rs;) {
		uint32_t page = L32(img + rr + o), bs = L32(img + rr + o + 4);
		if (bs < 8 || o + bs > rs) return lfail(e, "bad relocation block");
		for (uint32_t k = 8; k + 2 <= bs; k += 2) {
			uint16_t v = L16(img + rr + o + k);
			if ((v >> 12) == 10) {
				uint32_t at = page + (v & 0xFFF);
				if (at + 8 > imgsz) return lfail(e, "bad relocation");
				uint64_t x = L64(img + at) + delta;
				memcpy(img + at, &x, 8);
			} else if (v >> 12) return lfail(e, "unsupported relocation type");
		}
		o += bs;
	}
	// Imports: every one points at a stand-in (or a stub that fails if called).
	uint32_t ir = L32(dir + 8);
	for (const uint8_t *id = img + ir; ir && L32(id + 12); id += 20) {
		const char *dll = (const char *)img + L32(id + 12);
		if (strcmp(dll, "KERNEL32.dll") && strcmp(dll, "kernel32.dll") && strcmp(dll, "KERNEL32.DLL")) return lfail(e, "it imports from a DLL other than KERNEL32");
		uint32_t look = L32(id) ? L32(id) : L32(id + 16), iat = L32(id + 16);
		for (uint32_t k = 0;; k++) {
			uint64_t t = L64(img + look + 8 * k);
			if (!t) break;
			if (t >> 63) return lfail(e, "imports by ordinal");
			if (e->nimp >= (int)(sizeof e->imp / sizeof e->imp[0])) return lfail(e, "too many imports");
			const char *name = (const char *)img + (uint32_t)t + 2;
			e->imp[e->nimp].name = name;
			e->imp[e->nimp].fn = NULL;
			for (size_t j = 0; j < sizeof K32 / sizeof K32[0]; j++)
				if (!strcmp(K32[j].name, name)) e->imp[e->nimp].fn = K32[j].fn;
			uint64_t slot = MAGIC_IMPORT + (uint64_t)e->nimp++;
			memcpy(img + iat + 8 * k, &slot, 8);
		}
	}
	if (ndir > 9 && L32(dir + 9 * 8)) return lfail(e, "thread-local storage isn't supported");
	if (entry) {
		emu_arg a[3] = { { EMU_INT, G(img), 0, 0 }, { EMU_INT, 1, 0, 0 }, { EMU_INT, 0, 0, 0 } };
		if (emu_call(e, G(img) + entry, 3, a)) return -1;
		if (!(uint32_t)e->r[RAX]) return lfail(e, "its start-up code failed");
	}
	logf_(e, "DLL ready after %llu instructions", (unsigned long long)e->steps);
	return 0;
}

uint64_t emu_export(emu_t *e, const char *name) {
	const uint8_t *img = e->img, *ohd = img + L32(img + 0x3C) + 24;
	uint32_t er = L32(ohd + 112), es = L32(ohd + 116);
	if (!er) return 0;
	const uint8_t *ed = img + er;
	uint32_t nn = L32(ed + 24), fns = L32(ed + 28), names = L32(ed + 32), ords = L32(ed + 36);
	for (uint32_t i = 0; i < nn; i++) {
		if (strcmp((const char *)img + L32(img + names + 4 * i), name)) continue;
		uint32_t fr = L32(img + fns + 4 * L16(img + ords + 2 * i));
		if (fr >= er && fr < er + es) return 0; // forwarded
		return G(img) + fr;
	}
	return 0;
}
