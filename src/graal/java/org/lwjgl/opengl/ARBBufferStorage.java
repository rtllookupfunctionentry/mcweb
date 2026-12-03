package org.lwjgl.opengl;

/** Not available in WebGL2; GLCapabilities reports it absent, so vanilla never calls it. */
public final class ARBBufferStorage {
    private ARBBufferStorage() {
    }

    public static void glBufferStorage(int target, long size, int flags) {
        throw new UnsupportedOperationException("ARBBufferStorage is not available in WebGL2");
    }

    public static void glBufferStorage(int target, java.nio.ByteBuffer data, int flags) {
        throw new UnsupportedOperationException("ARBBufferStorage is not available in WebGL2");
    }
}
