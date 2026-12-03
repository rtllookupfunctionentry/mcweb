package org.lwjgl.opengl;

/** Not available in WebGL2; GLCapabilities reports it absent, so vanilla never calls it. */
public final class ARBDirectStateAccess {
    private ARBDirectStateAccess() {
    }

    public static void glBlitNamedFramebuffer(int a, int b, int c, int d, int e, int f, int g, int h, int i, int j, int mask, int filter) {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static void glCopyNamedBufferSubData(int read, int write, long readOffset, long writeOffset, long size) {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static int glCreateBuffers() {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static int glCreateFramebuffers() {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static void glFlushMappedNamedBufferRange(int buffer, long offset, long length) {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static java.nio.ByteBuffer glMapNamedBufferRange(int buffer, long offset, long length, int access) {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static void glNamedBufferData(int buffer, long size, int usage) {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static void glNamedBufferData(int buffer, java.nio.ByteBuffer data, int usage) {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static void glNamedBufferStorage(int buffer, long size, int flags) {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static void glNamedBufferStorage(int buffer, java.nio.ByteBuffer data, int flags) {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static void glNamedBufferSubData(int buffer, long offset, java.nio.ByteBuffer data) {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static void glNamedFramebufferTexture(int framebuffer, int attachment, int texture, int level) {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }

    public static boolean glUnmapNamedBuffer(int buffer) {
        throw new UnsupportedOperationException("ARBDirectStateAccess is not available in WebGL2");
    }
}
