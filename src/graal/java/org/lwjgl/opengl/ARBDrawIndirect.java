package org.lwjgl.opengl;

/** Not available in WebGL2; GLCapabilities reports it absent, so vanilla never calls it. */
public final class ARBDrawIndirect {
    private ARBDrawIndirect() {
    }

    public static void glDrawArraysIndirect(int mode, long indirect) {
        throw new UnsupportedOperationException("ARBDrawIndirect is not available in WebGL2");
    }

    public static void glDrawElementsIndirect(int mode, int type, long indirect) {
        throw new UnsupportedOperationException("ARBDrawIndirect is not available in WebGL2");
    }
}
