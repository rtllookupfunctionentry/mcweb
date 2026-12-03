package org.lwjgl.opengl;

/** Not available in WebGL2; GLCapabilities reports it absent, so vanilla never calls it. */
public final class ARBBaseInstance {
    private ARBBaseInstance() {
    }

    public static void glDrawArraysInstancedBaseInstance(int mode, int first, int count, int primcount, int baseinstance) {
        throw new UnsupportedOperationException("ARBBaseInstance is not available in WebGL2");
    }

    public static void glDrawElementsInstancedBaseVertexBaseInstance(int mode, int count, int type, long indices, int primcount, int basevertex, int baseinstance) {
        throw new UnsupportedOperationException("ARBBaseInstance is not available in WebGL2");
    }
}
