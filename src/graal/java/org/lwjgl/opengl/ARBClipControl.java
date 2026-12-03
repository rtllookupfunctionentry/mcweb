package org.lwjgl.opengl;

/** Not available in WebGL2; GLCapabilities reports it absent, so vanilla never calls it. */
public final class ARBClipControl {
    private ARBClipControl() {
    }

    public static void glClipControl(int origin, int depth) {
        throw new UnsupportedOperationException("ARBClipControl is not available in WebGL2");
    }
}
