package org.lwjgl.opengl;

import java.nio.charset.StandardCharsets;
import org.lwjgl.system.BrowserNativeMemory;

/** Wraps a debug callback without a native upcall stub. */
public abstract class GLDebugMessageCallback implements GLDebugMessageCallbackI {
    public static GLDebugMessageCallback create(GLDebugMessageCallbackI instance) {
        if (instance instanceof GLDebugMessageCallback callback) {
            return callback;
        }
        return new GLDebugMessageCallback() {
            @Override
            public void invoke(int source, int type, int id, int severity, int length, long message,
                    long userParam) {
                instance.invoke(source, type, id, severity, length, message, userParam);
            }
        };
    }

    public static String getMessage(int length, long message) {
        byte[] bytes = new byte[Math.max(0, length)];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = BrowserNativeMemory.getByte(message + i);
        }
        return new String(bytes, StandardCharsets.UTF_8);
    }

    public void free() {
    }
}
