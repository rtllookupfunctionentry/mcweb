package org.lwjgl.opengl;

/** Not available in WebGL2; GLCapabilities reports it absent, so vanilla never calls it. */
public final class EXTDebugLabel {
    private EXTDebugLabel() {
    }

    public static void glLabelObjectEXT(int type, int object, CharSequence label) {
        throw new UnsupportedOperationException("EXTDebugLabel is not available in WebGL2");
    }
}
