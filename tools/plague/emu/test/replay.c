// Replays what the real DLL did (recorded by native/Program.cs) in the
// emulator and reports every difference: return values, the callbacks the
// DLL made (in order, with their arguments) and each byte of the game data.
//   node replay.js <PlagueExternal.dll> <vectors.bin> [max reports] [coverage out]
// (built with -DEMU_COVERAGE, it saves which instructions ran to [coverage out])
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../x64emu.h"
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#define NOW() emscripten_get_now()
#else
#define NOW() 0.0
#endif

#define NBUF 5

typedef struct { char name[64]; uint32_t off, size; } field_t;
typedef struct { char name[64], sig[16]; uint64_t fn; } fn_t;
typedef struct { uint8_t k; uint64_t a, b, r; } rec_t;

static const uint8_t *in, *end;
static int bad_input;

static void need(size_t n) { if ((size_t)(end - in) < n) { fprintf(stderr, "vectors file is cut short\n"); exit(1); } }
static uint8_t u8(void) { need(1); return *in++; }
static uint16_t u16(void) { uint16_t v; need(2); memcpy(&v, in, 2); in += 2; return v; }
static uint32_t u32(void) { uint32_t v; need(4); memcpy(&v, in, 4); in += 4; return v; }
static uint64_t u64(void) { uint64_t v; need(8); memcpy(&v, in, 8); in += 8; return v; }
static void str(char *out, size_t cap) { // .NET BinaryWriter string: 7-bit length, UTF-8
	uint32_t n = 0, shift = 0;
	uint8_t b;
	do { b = u8(); n |= (uint32_t)(b & 0x7F) << shift; shift += 7; } while (b & 0x80);
	need(n);
	size_t k = n < cap - 1 ? n : cap - 1;
	memcpy(out, in, k);
	out[k] = 0;
	in += n;
}

// ---- the same deterministic callbacks as the native runner ----

static uint64_t cb;
static rec_t logv[4096];
static int nlog;

static uint64_t next(void) {
	uint64_t z = cb += 0x9E3779B97F4A7C15ull;
	z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
	z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
	return z ^ (z >> 31);
}
static uint32_t fbits(float f) { uint32_t u; memcpy(&u, &f, 4); return u; }
static float bitsf(uint32_t u) { float f; memcpy(&f, &u, 4); return f; }
static void add(uint8_t k, uint64_t a, uint64_t b, uint64_t r) {
	if (nlog < (int)(sizeof logv / sizeof logv[0])) logv[nlog] = (rec_t){ k, a, b, r };
	nlog++;
}

static void h_float(emu_t *e, void *ctx) {
	(void)ctx;
	float min = emu_arg_f32(e, 0), max = emu_arg_f32(e, 1);
	uint64_t x = next();
	float u = (float)(x >> 40) * (1.0f / 16777216.0f);
	float r = min + u * (max - min);
	if (isnan(r)) r = bitsf(0x7FC00000u);
	add(1, fbits(min), fbits(max), fbits(r));
	emu_set_ret_f32(e, r);
}
static void h_int(emu_t *e, void *ctx) {
	(void)ctx;
	int32_t min = (int32_t)emu_arg_int(e, 0), max = (int32_t)emu_arg_int(e, 1);
	uint64_t x = next();
	int32_t r = max < min ? min : (int32_t)(min + (int64_t)(x % (uint64_t)((int64_t)max - min + 1)));
	add(2, (uint32_t)min, (uint32_t)max, (uint32_t)r);
	emu_set_ret_int(e, (uint32_t)r);
}
static void h_gene(emu_t *e, void *ctx) {
	(void)ctx;
	float val = emu_arg_f32(e, 0);
	int32_t seed = (int32_t)emu_arg_int(e, 1), r = (int32_t)(next() % 7);
	add(3, fbits(val), (uint32_t)seed, (uint32_t)r);
	emu_set_ret_int(e, (uint32_t)r);
}
static void h_debug(emu_t *e, void *ctx) {
	(void)ctx;
	const uint8_t *s = (const uint8_t *)(uintptr_t)emu_arg_int(e, 0);
	uint64_t h = 14695981039346656037ull, n = 0;
	for (; s[n]; n++) h = (h ^ s[n]) * 1099511628211ull;
	add(4, h, n, 0);
}

static uint8_t *readall(const char *path, size_t *len) {
	FILE *f = fopen(path, "rb");
	if (!f) { perror(path); exit(1); }
	fseek(f, 0, SEEK_END);
	long n = ftell(f);
	fseek(f, 0, SEEK_SET);
	uint8_t *b = malloc(n ? n : 1);
	if (fread(b, 1, n, f) != (size_t)n) { perror(path); exit(1); }
	fclose(f);
	*len = (size_t)n;
	return b;
}

static void say(const char *line) { printf("  [dll] %s\n", line); }

int main(int argc, char **argv) {
	if (argc < 3) { fprintf(stderr, "usage: replay <dll> <vectors.bin> [max reports]\n"); return 2; }
	int max_reports = argc > 3 ? atoi(argv[3]) : 20;
	size_t dlen, vlen;
	uint8_t *dll = readall(argv[1], &dlen), *vec = readall(argv[2], &vlen);
	in = vec;
	end = vec + vlen;
	need(8);
	if (memcmp(in, "PLGT", 4)) { fprintf(stderr, "not a vectors file\n"); return 1; }
	in += 4;
	if (u32() != 1) { fprintf(stderr, "unknown vectors version\n"); return 1; }

	emu_t *e = emu_create(0);
	emu_set_log(e, say);
	if (emu_load(e, dll, dlen)) { printf("LOAD FAILED: %s\n", emu_error(e)); return 1; }

#ifdef EMU_COVERAGE
	uint8_t *cov = emu_coverage(e);
#endif
	uint32_t nfn = u32();
	fn_t *fns = calloc(nfn, sizeof *fns);
	for (uint32_t i = 0; i < nfn; i++) {
		str(fns[i].name, sizeof fns[i].name);
		str(fns[i].sig, sizeof fns[i].sig);
		fns[i].fn = emu_export(e, fns[i].name);
		if (!fns[i].fn) { printf("missing export %s\n", fns[i].name); return 1; }
	}
	if (u32() != NBUF) { fprintf(stderr, "unexpected buffer count\n"); return 1; }
	uint32_t size[NBUF], nfield[NBUF];
	field_t *fields[NBUF];
	uint8_t *buf[NBUF];
	static const char *bufname[NBUF] = { "disease", "country A", "country B", "local A", "local B" };
	for (int i = 0; i < NBUF; i++) {
		size[i] = u32();
		nfield[i] = u32();
		fields[i] = calloc(nfield[i], sizeof(field_t));
		for (uint32_t k = 0; k < nfield[i]; k++) {
			str(fields[i][k].name, sizeof fields[i][k].name);
			fields[i][k].off = u32();
			fields[i][k].size = u32();
		}
		buf[i] = aligned_alloc(16, (size[i] + 15) & ~15u);
	}

	struct { const char *setter; emu_hostfn fn; } cbs[] = {
		{ "SetFloatRandFunction", h_float }, { "SetIntRandFunction", h_int },
		{ "SetOutbreakGeneBonusValueFunction", h_gene }, { "SetDebugFunction", h_debug },
	};
	for (size_t i = 0; i < sizeof cbs / sizeof cbs[0]; i++) {
		emu_arg a = { EMU_INT, emu_host(e, cbs[i].fn, NULL), 0, 0 };
		if (emu_call(e, emu_export(e, cbs[i].setter), 1, &a)) { printf("%s failed: %s\n", cbs[i].setter, emu_error(e)); return 1; }
	}

	int calls = 0, bad_calls = 0, reports = 0, scen = -1, skipped = 0;
	double call_ms = 0;
	uint64_t steps0 = emu_steps(e);
	uint32_t *seen = calloc(nfn, sizeof *seen), *badfn = calloc(nfn, sizeof *badfn);
	for (;;) {
		uint8_t tag = u8();
		if (!tag) break;
		if (tag == 1) {
			scen++;
			for (int i = 0; i < NBUF; i++) { need(size[i]); memcpy(buf[i], in, size[i]); in += size[i]; }
			continue;
		}
		if (tag == 3) { // the real DLL crashed on this input: skip it, carry on from its data
			uint16_t fi = u16();
			skipped++;
			seen[fi]++;
			for (int i = 0; i < NBUF; i++) { need(size[i]); memcpy(buf[i], in, size[i]); in += size[i]; }
			calls++;
			continue;
		}
		if (tag != 2) { fprintf(stderr, "bad record %d\n", tag); return 1; }
		uint16_t fi = u16();
		uint8_t na = u8();
		emu_arg args[8];
		uint8_t kinds[8];
		uint64_t raw[8];
		for (int j = 0; j < na; j++) {
			kinds[j] = u8();
			raw[j] = u64();
			args[j].kind = kinds[j] == 3 ? EMU_F32 : EMU_INT;
			args[j].i = kinds[j] == 0 ? (uint64_t)(uintptr_t)buf[raw[j]] : kinds[j] == 1 ? (uint64_t)(uint32_t)raw[j] : raw[j];
			args[j].f = bitsf((uint32_t)raw[j]);
			args[j].d = 0;
		}
		uint64_t cbseed = u64(), want_ret = u64();
		uint32_t want_nlog = u32();
		rec_t *want = calloc(want_nlog ? want_nlog : 1, sizeof *want);
		for (uint32_t k = 0; k < want_nlog; k++) { want[k].k = u8(); want[k].a = u64(); want[k].b = u64(); want[k].r = u64(); }
		const uint8_t *after[NBUF];
		for (int i = 0; i < NBUF; i++) { need(size[i]); after[i] = in; in += size[i]; }

		cb = cbseed;
		nlog = 0;
		const char *sig = fns[fi].sig;
		seen[fi]++;
		double t0 = NOW();
		int failed = emu_call(e, fns[fi].fn, na, args);
		call_ms += NOW() - t0;
		if (failed) {
			printf("call %d (scenario %d) %s FAILED: %s\n", calls, scen, fns[fi].name, emu_error(e));
			return 1;
		}
		uint64_t got_ret = sig[0] == 'i' ? (uint32_t)emu_ret_int(e) : sig[0] == 'f' ? fbits(emu_ret_f32(e)) : 0;
		int diffs = 0;
		char head[160];
		snprintf(head, sizeof head, "call %d (scenario %d) %s", calls, scen, fns[fi].name);
#define REPORT(...) do { if (!diffs++ && reports < max_reports) printf("%s:\n", head); if (reports < max_reports) printf(__VA_ARGS__); } while (0)
		if (got_ret != want_ret) REPORT("  return %llx, native %llx\n", (unsigned long long)got_ret, (unsigned long long)want_ret);
		if ((uint32_t)nlog != want_nlog) REPORT("  %d callbacks, native %u\n", nlog, want_nlog);
		for (uint32_t k = 0; k < want_nlog && k < (uint32_t)nlog && k < 4096; k++)
			if (memcmp(&logv[k], &want[k], sizeof(rec_t)) && (logv[k].k != want[k].k || logv[k].a != want[k].a || logv[k].b != want[k].b || logv[k].r != want[k].r)) {
				REPORT("  callback %u: kind %d (%llx, %llx) -> %llx, native kind %d (%llx, %llx) -> %llx\n", k, logv[k].k, (unsigned long long)logv[k].a,
				       (unsigned long long)logv[k].b, (unsigned long long)logv[k].r, want[k].k, (unsigned long long)want[k].a, (unsigned long long)want[k].b,
				       (unsigned long long)want[k].r);
				break;
			}
		for (int i = 0; i < NBUF; i++) {
			if (!memcmp(buf[i], after[i], size[i])) continue;
			for (uint32_t k = 0; k < nfield[i]; k++) {
				field_t *f = &fields[i][k];
				if (!memcmp(buf[i] + f->off, after[i] + f->off, f->size)) continue;
				uint64_t g = 0, w = 0;
				memcpy(&g, buf[i] + f->off, f->size > 8 ? 8 : f->size);
				memcpy(&w, after[i] + f->off, f->size > 8 ? 8 : f->size);
				REPORT("  %s.%s = %llx, native %llx", bufname[i], f->name, (unsigned long long)g, (unsigned long long)w);
				if (f->size == 4 && reports < max_reports) printf("  (%.9g vs %.9g)", bitsf((uint32_t)g), bitsf((uint32_t)w));
				if (reports < max_reports) printf("\n");
			}
			// Carry on from the native state so one difference doesn't hide the rest.
			memcpy(buf[i], after[i], size[i]);
		}
		if (diffs) { bad_calls++; badfn[fi]++; if (reports < max_reports) reports++; }
		free(want);
		calls++;
	}
	uint64_t steps = emu_steps(e) - steps0;
	printf("\n%d calls (%d skipped: the real DLL crashed), %d with differences; %llu instructions (%.0f per call)\n", calls, skipped, bad_calls,
	       (unsigned long long)steps, calls > skipped ? (double)steps / (calls - skipped) : 0.0);
	printf("time in the emulator: %.0f ms (%.1f million instructions a second)\n", call_ms, call_ms > 0 ? steps / call_ms / 1000 : 0.0);
	for (uint32_t i = 0; i < nfn; i++)
		if (!seen[i] || badfn[i]) printf("  %-36s %u calls, %u differ\n", fns[i].name, seen[i], badfn[i]);
#ifdef EMU_COVERAGE
	if (argc > 4) {
		uint32_t isz;
		emu_image(e, &isz, NULL);
		FILE *cf = fopen(argv[4], "wb");
		if (cf) { fwrite(cov, 1, isz, cf); fclose(cf); }
	}
#endif
	(void)bad_input;
	return bad_calls ? 3 : 0;
}
