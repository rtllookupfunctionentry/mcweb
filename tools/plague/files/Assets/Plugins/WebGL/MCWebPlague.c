// The disease simulation in the browser: the player's own PlagueExternal.dll
// (packed into their game file) runs in an x86-64 emulator (x64emu.c, which
// the builder copies next to this from tools/plague/emu). MCWebPlague.cs
// calls these in place of the DLL.
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "x64emu.h"

typedef float (*float_rand_fn)(float min, float max);
typedef int (*int_rand_fn)(int min, int max);
typedef int (*gene_fn)(float val, int seed);
typedef void (*debug_fn)(const char *text);

static emu_t *E;
static int failed;
static float_rand_fn float_rand;
static int_rand_fn int_rand;
static gene_fn gene;
static debug_fn debug;
static uint64_t hosts[4];
static uint64_t fns[96];
static int nfns;

static void h_float(emu_t *e, void *ctx) { (void)ctx; emu_set_ret_f32(e, float_rand(emu_arg_f32(e, 0), emu_arg_f32(e, 1))); }
static void h_int(emu_t *e, void *ctx) { (void)ctx; emu_set_ret_int(e, (uint32_t)int_rand((int32_t)emu_arg_int(e, 0), (int32_t)emu_arg_int(e, 1))); }
static void h_gene(emu_t *e, void *ctx) { (void)ctx; emu_set_ret_int(e, (uint32_t)gene(emu_arg_f32(e, 0), (int32_t)emu_arg_int(e, 1))); }
static void h_debug(emu_t *e, void *ctx) { (void)ctx; debug((const char *)(uintptr_t)emu_arg_int(e, 0)); }
static void say(const char *line) { printf("PlagueExternal: %s\n", line); }

// 0 when the DLL is running; otherwise see MCWebPlague_Error.
int MCWebPlague_Load(const uint8_t *dll, int len, float_rand_fn f, int_rand_fn i, gene_fn g, debug_fn d) {
	float_rand = f;
	int_rand = i;
	gene = g;
	debug = d;
	E = emu_create(1 << 20);
	if (!E) { failed = 1; return -1; }
	emu_set_log(E, say);
	if (emu_load(E, dll, (size_t)len)) { failed = 1; return -1; }
	hosts[0] = emu_host(E, h_float, NULL);
	hosts[1] = emu_host(E, h_int, NULL);
	hosts[2] = emu_host(E, h_gene, NULL);
	hosts[3] = emu_host(E, h_debug, NULL);
	return 0;
}

// An exported function's number for MCWebPlague_Call, or -1.
int MCWebPlague_Find(const char *name) {
	if (!E || failed || nfns >= (int)(sizeof fns / sizeof fns[0])) return -1;
	uint64_t at = emu_export(E, name);
	if (!at) return -1;
	fns[nfns] = at;
	return nfns++;
}

// The address the DLL calls for callback `which` (0 FloatRand, 1 IntRand,
// 2 gene bonus, 3 debug text): what its Set...Function exports take.
int64_t MCWebPlague_Host(int which) { return which >= 0 && which < 4 ? (int64_t)hosts[which] : 0; }

// Calls exported function `fn` with `n` arguments: 64-bit values, or float
// bits where bit i of `floats` is set. Returns RAX (MCWebPlague_RetFloat for
// a float result). After a failure nothing runs any more.
int64_t MCWebPlague_Call(int fn, int n, const int64_t *args, int floats) {
	if (!E || failed || fn < 0 || fn >= nfns || n > 8) return 0;
	emu_arg a[8];
	for (int k = 0; k < n; k++) {
		memset(&a[k], 0, sizeof a[k]);
		if ((floats >> k) & 1) {
			uint32_t u = (uint32_t)args[k];
			a[k].kind = EMU_F32;
			memcpy(&a[k].f, &u, 4);
		} else {
			a[k].kind = EMU_INT;
			a[k].i = (uint64_t)args[k];
		}
	}
	if (emu_call(E, fns[fn], n, a)) {
		failed = 1;
		printf("PlagueExternal stopped: %s\n", emu_error(E));
		return 0;
	}
	return (int64_t)emu_ret_int(E);
}

float MCWebPlague_RetFloat(void) { return E ? emu_ret_f32(E) : 0.0f; }
const char *MCWebPlague_Error(void) { return E ? emu_error(E) : "out of memory"; }
double MCWebPlague_Instructions(void) { return E ? (double)emu_steps(E) : 0.0; }
