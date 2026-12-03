// The game compresses big co-op messages with LZ4 through LWJGL's native library
// (LWJGL/LZ4.cs, by its JNI entry points). This is that library for the browser:
// the same three entry points over LZ4's own source (the build's src/lz4), shaped
// as the game's declarations pass them (the env and class pointers are unused).
#include "../../src/lz4/lib/lz4.c"

int Java_org_lwjgl_util_lz4_LZ4_LZ4_1compressBound(void* env, void* clazz, int inputSize)
{
	return LZ4_compressBound(inputSize);
}

int Java_org_lwjgl_util_lz4_LZ4_nLZ4_1compress_1default(void* env, void* clazz, const char* src, char* dst, int srcSize, int dstCapacity)
{
	return LZ4_compress_default(src, dst, srcSize, dstCapacity);
}

int Java_org_lwjgl_util_lz4_LZ4_nLZ4_1decompress_1safe(void* env, void* clazz, const char* src, char* dst, int compressedSize, int dstCapacity)
{
	return LZ4_decompress_safe(src, dst, compressedSize, dstCapacity);
}
