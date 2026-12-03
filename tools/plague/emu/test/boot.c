// Loads PlagueExternal.dll in the emulator and runs its start-up code.
//   node boot.js <PlagueExternal.dll>
#include <stdio.h>
#include <stdlib.h>

#include "../x64emu.h"

static void say(const char *line) { printf("%s\n", line); }

int main(int argc, char **argv) {
	if (argc < 2) { fprintf(stderr, "usage: boot <dll>\n"); return 2; }
	FILE *f = fopen(argv[1], "rb");
	if (!f) { perror(argv[1]); return 1; }
	fseek(f, 0, SEEK_END);
	long n = ftell(f);
	fseek(f, 0, SEEK_SET);
	uint8_t *buf = malloc(n);
	if (fread(buf, 1, n, f) != (size_t)n) { perror("read"); return 1; }
	fclose(f);
	emu_t *e = emu_create(0);
	emu_set_log(e, say);
	if (emu_load(e, buf, n)) { printf("FAILED: %s\n(%llu instructions)\n", emu_error(e), (unsigned long long)emu_steps(e)); return 1; }
	uint32_t size;
	uint8_t *img = emu_image(e, &size, NULL);
	// The CRT's CPU-dispatch choices (the native test runner copies these).
	printf("isa_available=%d isa_enabled=%d favor=%d fma=%d,%d\n", *(int *)(img + 0x34018), *(int *)(img + 0x3401c), *(int *)(img + 0x35050),
	       *(int *)(img + 0x35b50), *(int *)(img + 0x35b54));
	return 0;
}
