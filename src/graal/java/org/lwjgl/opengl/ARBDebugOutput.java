package org.lwjgl.opengl;

/** Not available in WebGL2; GLCapabilities reports it absent, so vanilla never calls it. */
public final class ARBDebugOutput {
    private ARBDebugOutput() {
    }

    public static void glDebugMessageCallbackARB(GLDebugMessageARBCallbackI callback, long userParam) {
        throw new UnsupportedOperationException("ARBDebugOutput is not available in WebGL2");
    }

    public static void glDebugMessageControlARB(int source, int type, int severity, int[] ids, boolean enabled) {
        throw new UnsupportedOperationException("ARBDebugOutput is not available in WebGL2");
    }
}
