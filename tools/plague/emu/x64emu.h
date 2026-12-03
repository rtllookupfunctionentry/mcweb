// A small x86-64 interpreter that runs one Windows DLL's exported functions
// inside the browser build: Plague Inc's simulation (PlagueExternal.dll, the
// player's own copy) works on the game's data in place. Guest addresses are
// host addresses (wasm32 memory), so pointers pass straight through.
#ifndef X64EMU_H
#define X64EMU_H

#include <stddef.h>
#include <stdint.h>

typedef struct emu emu_t;

typedef enum { EMU_INT, EMU_F32, EMU_F64 } emu_kind;
typedef struct {
	emu_kind kind;
	uint64_t i;
	float f;
	double d;
} emu_arg;

// A host function the guest can call: read arguments with emu_arg_*, set the
// result with emu_set_ret_*.
typedef void (*emu_hostfn)(emu_t *e, void *ctx);

emu_t *emu_create(size_t stack_bytes);
// Loads a DLL image (the file's bytes; copied), relocates it, wires its
// imports to built-in stand-ins and runs its start-up code. 0 on success.
int emu_load(emu_t *e, const uint8_t *file, size_t len);
const char *emu_error(emu_t *e);
uint64_t emu_export(emu_t *e, const char *name);
// A guest-callable address for a host function.
uint64_t emu_host(emu_t *e, emu_hostfn fn, void *ctx);
// Calls guest code with the Windows x64 calling convention. 0 on success.
int emu_call(emu_t *e, uint64_t fn, int n, const emu_arg *args);
uint64_t emu_ret_int(emu_t *e);
float emu_ret_f32(emu_t *e);
double emu_ret_f64(emu_t *e);

uint64_t emu_arg_int(emu_t *e, int i);
float emu_arg_f32(emu_t *e, int i);
double emu_arg_f64(emu_t *e, int i);
void emu_set_ret_int(emu_t *e, uint64_t v);
void emu_set_ret_f32(emu_t *e, float v);

uint8_t *emu_image(emu_t *e, uint32_t *size, uint64_t *preferred_base);
uint64_t emu_steps(emu_t *e);
// Builds with EMU_COVERAGE: a byte per image byte, 1 where an instruction started.
uint8_t *emu_coverage(emu_t *e);
// Called with every line the guest's start-up or stand-ins want logged.
void emu_set_log(emu_t *e, void (*log)(const char *line));

#endif
