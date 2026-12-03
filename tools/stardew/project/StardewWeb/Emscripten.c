// Native helpers linked into the browser build.
#include <emscripten/wasmfs.h>

// Mounts the browser's Origin Private File System at /libsdl. The page puts the
// game's Content folder there; saves go there too, so they survive reloads.
int mount_opfs(void) {
	backend_t opfs = wasmfs_create_opfs_backend();
	return wasmfs_create_directory("/libsdl", 0777, opfs);
}
