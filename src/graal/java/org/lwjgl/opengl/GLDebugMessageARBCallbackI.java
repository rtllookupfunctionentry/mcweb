package org.lwjgl.opengl;

/** Plain callback interface; WebGL2 never delivers GL debug messages. */
@FunctionalInterface
public interface GLDebugMessageARBCallbackI {
    void invoke(int source, int type, int id, int severity, int length, long message, long userParam);
}
