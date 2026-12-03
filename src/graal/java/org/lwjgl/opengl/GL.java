package org.lwjgl.opengl;

import java.nio.ByteBuffer;
import org.lwjgl.system.FunctionProvider;

/**
 * Browser GL: there is no native OpenGL library to load. Capabilities
 * describe the WebGL2 context behind {@link GL33C}.
 */
public final class GL {
    private static GLCapabilities capabilities;

    private GL() {
    }

    public static GLCapabilities createCapabilities() {
        capabilities = new GLCapabilities();
        return capabilities;
    }

    public static GLCapabilities getCapabilities() {
        if (capabilities == null) {
            throw new IllegalStateException("No GLCapabilities instance set for the current thread");
        }
        return capabilities;
    }

    /** No GL function has a native address in the browser. */
    public static FunctionProvider getFunctionProvider() {
        return new FunctionProvider() {
            public long getFunctionAddress(CharSequence functionName) {
                return 0L;
            }

            @Override
            public long getFunctionAddress(ByteBuffer functionName) {
                return 0L;
            }
        };
    }
}
