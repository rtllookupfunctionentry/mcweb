package org.lwjgl.opengl;

/** Not available in WebGL2; GLCapabilities reports it absent, so vanilla never calls it. */
public final class KHRDebug {
    private KHRDebug() {
    }

    public static void glDebugMessageCallback(GLDebugMessageCallbackI callback, long userParam) {
        throw new UnsupportedOperationException("KHRDebug is not available in WebGL2");
    }

    public static void glDebugMessageControl(int source, int type, int severity, int[] ids, boolean enabled) {
        throw new UnsupportedOperationException("KHRDebug is not available in WebGL2");
    }

    public static void glObjectLabel(int identifier, int name, CharSequence label) {
        throw new UnsupportedOperationException("KHRDebug is not available in WebGL2");
    }

    public static void glPopDebugGroup() {
        throw new UnsupportedOperationException("KHRDebug is not available in WebGL2");
    }

    public static void glPushDebugGroup(int source, int id, CharSequence message) {
        throw new UnsupportedOperationException("KHRDebug is not available in WebGL2");
    }
}
