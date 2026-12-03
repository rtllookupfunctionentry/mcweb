package org.lwjgl.opengl;

/** Not available in WebGL2; GLCapabilities reports it absent, so vanilla never calls it. */
public final class ARBVertexAttribBinding {
    private ARBVertexAttribBinding() {
    }

    public static void glBindVertexBuffer(int index, int buffer, long offset, int stride) {
        throw new UnsupportedOperationException("ARBVertexAttribBinding is not available in WebGL2");
    }

    public static void glVertexAttribBinding(int attribindex, int bindingindex) {
        throw new UnsupportedOperationException("ARBVertexAttribBinding is not available in WebGL2");
    }

    public static void glVertexAttribFormat(int attribindex, int size, int type, boolean normalized, int relativeoffset) {
        throw new UnsupportedOperationException("ARBVertexAttribBinding is not available in WebGL2");
    }

    public static void glVertexAttribIFormat(int attribindex, int size, int type, int relativeoffset) {
        throw new UnsupportedOperationException("ARBVertexAttribBinding is not available in WebGL2");
    }

    public static void glVertexBindingDivisor(int bindingindex, int divisor) {
        throw new UnsupportedOperationException("ARBVertexAttribBinding is not available in WebGL2");
    }
}
