package net.minecraft.util.thread;

import net.minecraft.client.Minecraft;

/**
 * Holds the main-loop drain method. The build transplants this method's
 * bytecode into the Minecraft class with COMPUTE_MAXS, which preserves its
 * javac-generated frames.
 *
 * <p>The body calls Minecraft directly: no reflection and no exception per
 * call (the old reflective version threw NoSuchMethodException twice on every
 * drain while walking up to BlockableEventLoop, and the drain runs after every
 * inline task and every frame). This holder lives in BlockableEventLoop's
 * package only so javac accepts the call to the protected runAllTasks(); the
 * build widens runAllTasks() to public, so the call also verifies once the
 * method is transplanted into Minecraft. The bytecode references only
 * Minecraft and Throwable, never this holder, and the holder is never on the
 * image classpath; only its method bytes are reused.
 */
public final class McwebDrainHolder {
    private McwebDrainHolder() {
    }

    public static void mcwebDrainMainLoop() {
        try {
            Minecraft instance = Minecraft.getInstance();
            if (instance != null) {
                instance.runAllTasks();
            }
        } catch (Throwable ignored) {
            // Best effort: the next task or frame drains again.
        }
    }
}
