package org.lwjgl.opengl;

/** Wraps a debug callback without a native upcall stub. */
public abstract class GLDebugMessageARBCallback implements GLDebugMessageARBCallbackI {
    public static GLDebugMessageARBCallback create(GLDebugMessageARBCallbackI instance) {
        if (instance instanceof GLDebugMessageARBCallback callback) {
            return callback;
        }
        return new GLDebugMessageARBCallback() {
            @Override
            public void invoke(int source, int type, int id, int severity, int length, long message,
                    long userParam) {
                instance.invoke(source, type, id, severity, length, message, userParam);
            }
        };
    }

    public void free() {
    }
}
