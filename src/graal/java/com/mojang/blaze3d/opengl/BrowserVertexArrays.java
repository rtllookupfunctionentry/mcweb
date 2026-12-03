package com.mojang.blaze3d.opengl;

import java.util.List;
import java.util.Map;

/**
 * Build 27: a one-entry memo in front of {@code VertexArrayCache.Emulated}'s
 * lookup (the WebGL2 path has no separate attribute binding, so every draw
 * goes through it). Vanilla keys that map by {@code Arrays.asList(formats)},
 * so each draw hashed every format's element list and, on a hit, compared the
 * element maps. Draws in a row almost always use the same format objects (the
 * {@code DefaultVertexFormat} constants): when the key holds the very same
 * objects as the last hit, in the same cache, the answer is the same entry,
 * because the cache only ever adds keys and never replaces a value.
 *
 * <p>Hook (build.gradle, "build 27" pre-pass): the {@code Map.get} in
 * {@code VertexArrayCache$Emulated.bindVertexArray} calls {@link #get}.</p>
 */
public final class BrowserVertexArrays {
    private static Map<?, ?> lastCache;
    private static Object[] lastKey = new Object[0];
    private static Object lastValue;

    private BrowserVertexArrays() {
    }

    public static Object get(final Map<?, ?> cache, final Object key) {
        if (cache == lastCache && key instanceof List<?> list && list.size() == lastKey.length) {
            boolean same = true;
            for (int i = 0; same && i < lastKey.length; i++) {
                same = list.get(i) == lastKey[i];
            }
            if (same) {
                return lastValue;
            }
        }
        Object value = cache.get(key);
        if (value != null && key instanceof List<?> list) {
            // A copy: the caller's array may be reused for the next draw.
            lastKey = list.toArray();
            lastCache = cache;
            lastValue = value;
        }
        return value;
    }
}
