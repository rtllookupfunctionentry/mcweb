package org.lwjgl.opengl;

import dev.mcweb.graal.webgl.WebGl;
import it.unimi.dsi.fastutil.ints.Int2IntOpenHashMap;
import it.unimi.dsi.fastutil.ints.Int2ObjectOpenHashMap;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import org.lwjgl.system.BrowserNativeMemory;

/**
 * Browser GL33C: the OpenGL 3.3 core entry points vanilla's
 * {@code com.mojang.blaze3d.opengl} backend calls, carried out by WebGL2
 * (web/dev/webgl2-host.js). Only the methods that backend uses exist.
 *
 * <p>Pointer arguments are addresses from {@link BrowserNativeMemory}; their
 * bytes are staged to the host. Fences are always signalled and timer queries
 * read zero: WebGL2 runs the GPU queue in order and has no synchronous
 * timestamp query.</p>
 *
 * <p>Every WebGL call costs several microseconds of validation and command
 * encoding in Chrome on the target Chromebook, so this class keeps the GL
 * state it has set and drops calls that would not change it:</p>
 * <ul>
 * <li>Fixed-function state, program, vertex array, framebuffers, texture and
 *     sampler bindings per unit, texture parameters per texture, uniform
 *     buffer ranges and {@code glUniform1i} values are cached. Every cache
 *     starts unknown, and deleting an object forgets it (the host recycles
 *     object names). The page's own drawing (fast terrain) restores what it
 *     changes, so the caches stay true.</li>
 * <li>Buffer bindings other than the element array (vertex-array state) are
 *     lazy: a bind is only recorded, and reaches WebGL when a call that uses
 *     that target runs. Vanilla's bind/upload/unbind pairs mostly vanish.</li>
 * <li>WebGL2 has no buffer mapping. A mapped buffer gets one persistent CPU
 *     copy (its mirror) that every mapping of it points into, so a map neither
 *     allocates nor reads the GPU back: write-only maps of a buffer whose
 *     contents all came through here need no readback at all. Writes into a
 *     mirrored buffer (flushes, unmaps, glBufferSubData) only mark a dirty
 *     range; the ranges go up, merged, right before anything on the GPU could
 *     read them (draws, copies, pixel transfers, the page's fast terrain).</li>
 * </ul>
 */
public final class GL33C {
    private GL33C() {
    }

    private static final int GL_ARRAY_BUFFER = 0x8892;
    private static final int GL_ELEMENT_ARRAY_BUFFER = 0x8893;
    private static final int GL_PIXEL_PACK_BUFFER = 0x88EB;
    private static final int GL_PIXEL_UNPACK_BUFFER = 0x88EC;
    private static final int GL_COPY_READ_BUFFER = 0x8F36;
    private static final int GL_COPY_WRITE_BUFFER = 0x8F37;
    private static final int GL_UNIFORM_BUFFER = 0x8A11;
    private static final int GL_TEXTURE_BUFFER = 0x8C2A;
    private static final int GL_TRANSFORM_FEEDBACK_BUFFER = 0x8C8E;
    private static final int GL_MAP_READ_BIT = 0x1;
    private static final int GL_MAP_WRITE_BIT = 0x2;
    private static final int GL_MAP_INVALIDATE_RANGE_BIT = 0x4;
    private static final int GL_MAP_INVALIDATE_BUFFER_BIT = 0x8;
    private static final int GL_MAP_FLUSH_EXPLICIT_BIT = 0x10;
    private static final int GL_QUERY_RESULT_AVAILABLE = 0x8867;
    private static final int GL_TIMESTAMP = 0x8E28;
    private static final int GL_ALREADY_SIGNALED = 0x911A;
    private static final int GL_TEXTURE0 = 0x84C0;
    private static final int GL_FRAMEBUFFER = 0x8D40;
    private static final int GL_READ_FRAMEBUFFER = 0x8CA8;
    private static final int GL_DRAW_FRAMEBUFFER = 0x8CA9;

    /** A cached value nothing has set yet: the next call always goes through. */
    private static final int UNKNOWN = Integer.MIN_VALUE;

    // ---- buffer bindings ----

    /** Lazily bound targets; their slot is {@link #slot}. */
    private static final int[] wanted = new int[8];
    /** What WebGL (and the host's own record of the game's bindings) has at each slot. */
    private static final int[] applied = new int[8];
    /** Targets WebGL2 does not have, passed straight through. */
    private static final Int2IntOpenHashMap OTHER_BOUND = new Int2IntOpenHashMap(); // absent = 0
    /**
     * Element array binding per vertex array (0 = default VAO); absent = unknown ({@link #UNKNOWN}).
     * Build 24: primitive maps here and below: these are read on every draw (vanilla binds the
     * index buffer per draw), and HashMap<Integer, ...> boxed every id above 127 each time.
     */
    private static final Int2IntOpenHashMap VAO_ELEMENT = new Int2IntOpenHashMap();
    static {
        VAO_ELEMENT.defaultReturnValue(UNKNOWN);
    }
    private static int currentVao;

    private static int slot(int target) {
        switch (target) {
            case GL_ARRAY_BUFFER: return 0;
            case GL_COPY_READ_BUFFER: return 1;
            case GL_COPY_WRITE_BUFFER: return 2;
            case GL_PIXEL_PACK_BUFFER: return 3;
            case GL_PIXEL_UNPACK_BUFFER: return 4;
            case GL_UNIFORM_BUFFER: return 5;
            case GL_TEXTURE_BUFFER: return 6;
            case GL_TRANSFORM_FEEDBACK_BUFFER: return 7;
            default: return -1;
        }
    }

    private static final int[] SLOT_TARGETS = {
        GL_ARRAY_BUFFER, GL_COPY_READ_BUFFER, GL_COPY_WRITE_BUFFER, GL_PIXEL_PACK_BUFFER,
        GL_PIXEL_UNPACK_BUFFER, GL_UNIFORM_BUFFER, GL_TEXTURE_BUFFER, GL_TRANSFORM_FEEDBACK_BUFFER,
    };

    /** The buffer the game has bound at {@code target}. */
    private static int bound(int target) {
        if (target == GL_ELEMENT_ARRAY_BUFFER) {
            int id = VAO_ELEMENT.get(currentVao);
            return id == UNKNOWN ? 0 : id;
        }
        int s = slot(target);
        if (s >= 0) {
            return wanted[s];
        }
        return OTHER_BOUND.get(target);
    }

    /** Makes WebGL's binding at {@code target} the game's, before a call that uses it. */
    private static void apply(int target) {
        int s = slot(target);
        if (s < 0) {
            return;
        }
        int id = wanted[s];
        if (applied[s] != id) {
            // Copy targets take whichever WebGL copy exists; the rest need the non-index one.
            noteUse(id, s == 1 || s == 2 ? 0 : 1);
            WebGl.bindBuffer(target, id);
            applied[s] = id;
        }
    }

    private static void applyAll() {
        for (int s = 0; s < SLOT_TARGETS.length; s++) {
            apply(SLOT_TARGETS[s]);
        }
    }

    /**
     * Before a buffer is first bound as index data after other uses (or the
     * reverse), the host gives it a second WebGL copy filled from the first:
     * its pending writes must be on the GPU by then. {@code kind}: 0 copy
     * target, 1 non-index, 2 index.
     */
    private static void noteUse(int id, int kind) {
        if (id == 0 || kind == 0) {
            return;
        }
        BufferInfo info = BUFFERS.get(id);
        if (info == null) {
            return;
        }
        if (kind == 2 && !info.asElement) {
            if (info.asOther) {
                flushBuffer(info);
            }
            info.asElement = true;
        } else if (kind == 1 && !info.asOther) {
            if (info.asElement) {
                flushBuffer(info);
            }
            info.asOther = true;
        }
    }

    // ---- buffer contents: mirrors and deferred uploads ----

    private static final class Mapping {
        final long address;
        final long offset;
        final int length;
        final int access;
        /** Points into the buffer's mirror (not freed at unmap). */
        final boolean persistent;
        ByteBuffer view;

        Mapping(long address, long offset, int length, int access, boolean persistent) {
            this.address = address;
            this.offset = offset;
            this.length = length;
            this.access = access;
            this.persistent = persistent;
        }
    }

    private static final class BufferInfo {
        final int id;
        /** Size from the last glBufferData, -1 before one. */
        int size = -1;
        long mirror;
        int mirrorCapacity;
        /** The mirror holds the buffer's exact contents. */
        boolean mirrorValid;
        /** Something besides glBufferData's zero fill may be in the buffer. */
        boolean hasContent;
        /** Mirror bytes [dirtyStart, dirtyEnd) not yet uploaded; dirtyStart < 0 when none. */
        int dirtyStart = -1;
        int dirtyEnd;
        boolean asElement;
        boolean asOther;
        /** In PENDING (build 24: a flag instead of ArrayList.remove, which searched the list). */
        boolean pending;
        Mapping mapping;
        /** Union of the slices GlBuffer$Direct.map handed out for writing since the last unmap; noteEnd < 0 when none. */
        long noteStart;
        long noteEnd = -1;

        BufferInfo(int id) {
            this.id = id;
        }
    }

    private static final Int2ObjectOpenHashMap<BufferInfo> BUFFERS = new Int2ObjectOpenHashMap<>();
    private static final ArrayList<BufferInfo> PENDING = new ArrayList<>();
    /** Larger buffers map the old way (memory per map, readback when contents are kept). */
    private static final int MIRROR_LIMIT = 4 * 1024 * 1024;
    private static final long MIRROR_TOTAL_LIMIT = 32L * 1024 * 1024;
    /** Dirty ranges further apart than this go up separately instead of as one span. */
    private static final int DIRTY_GAP = 16 * 1024;
    private static long mirrorBytes;

    private static BufferInfo info(int buffer) {
        if (buffer == 0) {
            return null;
        }
        BufferInfo info = BUFFERS.get(buffer);
        if (info == null) {
            info = new BufferInfo(buffer);
            BUFFERS.put(buffer, info);
        }
        return info;
    }

    private static boolean ensureMirror(BufferInfo info) {
        if (info.mirror != 0L && info.mirrorCapacity >= info.size) {
            return true;
        }
        dropMirror(info);
        if (mirrorBytes + info.size > MIRROR_TOTAL_LIMIT) {
            return false;
        }
        info.mirror = BrowserNativeMemory.malloc(Math.max(1, info.size));
        info.mirrorCapacity = info.size;
        info.mirrorValid = !info.hasContent;
        mirrorBytes += info.size;
        return true;
    }

    private static void dropMirror(BufferInfo info) {
        clearDirty(info);
        if (info.mirror != 0L) {
            BrowserNativeMemory.free(info.mirror);
            mirrorBytes -= info.mirrorCapacity;
        }
        info.mirror = 0L;
        info.mirrorCapacity = 0;
        info.mirrorValid = false;
    }

    private static void markDirty(BufferInfo info, int start, int end) {
        start = Math.max(0, start);
        end = Math.min(end, info.size);
        if (end <= start) {
            return;
        }
        if (info.dirtyStart >= 0) {
            if (start <= info.dirtyEnd + DIRTY_GAP && end >= info.dirtyStart - DIRTY_GAP) {
                info.dirtyStart = Math.min(info.dirtyStart, start);
                info.dirtyEnd = Math.max(info.dirtyEnd, end);
                return;
            }
            uploadDirty(info);
        } else if (!info.pending) {
            info.pending = true;
            PENDING.add(info);
        }
        info.dirtyStart = start;
        info.dirtyEnd = end;
    }

    /** Uploads the dirty range (the info stays in PENDING; flushPendingUploads clears the list). */
    private static void uploadDirty(BufferInfo info) {
        if (info.dirtyStart < 0) {
            return;
        }
        int start = info.dirtyStart;
        int length = info.dirtyEnd - start;
        info.dirtyStart = -1;
        WebGl.stage(BrowserNativeMemory.storageAt(info.mirror), BrowserNativeMemory.offsetAt(info.mirror) + start,
                length);
        WebGl.subDataId(info.id, start);
    }

    // A clean info may stay in PENDING until the next flush: uploadDirty skips it.
    private static void flushBuffer(BufferInfo info) {
        if (info.dirtyStart >= 0) {
            uploadDirty(info);
        }
    }

    private static void clearDirty(BufferInfo info) {
        if (info.dirtyStart >= 0) {
            info.dirtyStart = -1;
        }
    }

    /**
     * Puts every deferred buffer write on the GPU. Called before anything that
     * reads buffers there, here and by the page's fast terrain.
     */
    public static void flushPendingUploads() {
        if (PENDING.isEmpty()) {
            return;
        }
        for (int i = 0, n = PENDING.size(); i < n; i++) {
            BufferInfo info = PENDING.get(i);
            info.pending = false;
            uploadDirty(info);
        }
        PENDING.clear();
    }

    // ---- cached state ----

    private static final int[] capKeys = new int[32];
    private static final int[] capValues = new int[32];
    private static int capCount;

    private static int capState(int cap) {
        for (int i = 0; i < capCount; i++) {
            if (capKeys[i] == cap) {
                return capValues[i];
            }
        }
        return UNKNOWN;
    }

    private static void setCap(int cap, int value) {
        for (int i = 0; i < capCount; i++) {
            if (capKeys[i] == cap) {
                capValues[i] = value;
                return;
            }
        }
        if (capCount < capKeys.length) {
            capKeys[capCount] = cap;
            capValues[capCount++] = value;
        }
    }

    private static final int[] blendFunc = {UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN};
    private static final int[] blendEquation = {UNKNOWN, UNKNOWN};
    private static int depthFunc = UNKNOWN;
    private static int depthMask = UNKNOWN;
    private static int colorMask = UNKNOWN;
    private static final int[] polygonOffset = {UNKNOWN, UNKNOWN};
    private static final int[] scissor = {UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN};
    private static final int[] viewport = {UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN};
    private static final int[] clearColor = {UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN};
    private static int clearDepth = UNKNOWN;
    private static int program = UNKNOWN;
    private static int vaoBinding = UNKNOWN;
    private static int drawFramebuffer = UNKNOWN;
    private static int readFramebuffer = UNKNOWN;
    private static int activeTexture = UNKNOWN;

    private static final int UNITS = 32;
    /** Texture per unit and target slot ({@link #textureSlot}). */
    private static final int[] unitTextures = filled(UNITS * 4);
    private static final int[] unitSamplers = filled(UNITS);
    /**
     * Uniform buffer range per binding index: buffer, offset, size. Only the
     * indices below the page's fast-terrain bindings (20-22), which it sets
     * without restoring.
     */
    private static final int UBO_SLOTS = 20;
    private static final int[] uboBuffer = filled(UBO_SLOTS);
    private static final int[] uboOffset = new int[UBO_SLOTS];
    private static final int[] uboSize = new int[UBO_SLOTS];
    /** Texture parameters per texture, by {@link #parameterSlot}. */
    private static final Int2ObjectOpenHashMap<int[]> TEXTURE_PARAMETERS = new Int2ObjectOpenHashMap<>();
    /** glUniform1i values per location (the host gives one location id per program and name); absent = UNKNOWN. */
    private static final Int2IntOpenHashMap UNIFORM_INTS = new Int2IntOpenHashMap();
    static {
        UNIFORM_INTS.defaultReturnValue(UNKNOWN);
    }
    private static final int[] pixelStore = filled(8);

    private static int[] filled(int length) {
        int[] array = new int[length];
        Arrays.fill(array, UNKNOWN);
        return array;
    }

    /** Buffer textures are 2D textures in the host, so they share the 2D slot. */
    private static int textureSlot(int target) {
        switch (target) {
            case 0x0DE1: case GL_TEXTURE_BUFFER: return 0; // 2D
            case 0x8513: return 1; // cube map
            case 0x806F: return 2; // 3D
            case 0x8C1A: return 3; // 2D array
            default: return -1;
        }
    }

    private static int parameterSlot(int pname) {
        switch (pname) {
            case 0x2801: return 0;  // MIN_FILTER
            case 0x2800: return 1;  // MAG_FILTER
            case 0x2802: return 2;  // WRAP_S
            case 0x2803: return 3;  // WRAP_T
            case 0x8072: return 4;  // WRAP_R
            case 0x813C: return 5;  // BASE_LEVEL
            case 0x813D: return 6;  // MAX_LEVEL
            case 0x813A: return 7;  // MIN_LOD
            case 0x813B: return 8;  // MAX_LOD
            case 0x884C: return 9;  // COMPARE_MODE
            case 0x884D: return 10; // COMPARE_FUNC
            default: return -1;
        }
    }

    private static int pixelStoreSlot(int pname) {
        switch (pname) {
            case 0x0CF2: return 0;
            case 0x0CF3: return 1;
            case 0x0CF4: return 2;
            case 0x0CF5: return 3;
            case 0x0D02: return 4;
            case 0x0D03: return 5;
            case 0x0D04: return 6;
            case 0x0D05: return 7;
            default: return -1;
        }
    }

    /** Index into {@link #unitTextures} for the active unit, or -1 when not tracked. */
    private static int textureIndex(int target) {
        int s = textureSlot(target);
        int unit = activeTexture - GL_TEXTURE0;
        if (activeTexture == UNKNOWN || s < 0 || unit < 0 || unit >= UNITS) {
            return -1;
        }
        return unit * 4 + s;
    }

    private static int unpackRowLength;
    private static int unpackSkipRows;
    private static int unpackSkipPixels;
    private static int unpackAlignment = 4;
    private static int packRowLength;
    private static int packSkipRows;
    private static int packSkipPixels;
    private static int packAlignment = 4;

    private static int nextQuery = 1;

    // ---- state ----

    public static void glEnable(int cap) {
        if (capState(cap) != 1) {
            setCap(cap, 1);
            WebGl.enable(cap);
        }
    }

    public static void glDisable(int cap) {
        if (capState(cap) != 0) {
            setCap(cap, 0);
            WebGl.disable(cap);
        }
    }

    public static void glBlendFuncSeparate(int a, int b, int c, int d) {
        if (blendFunc[0] != a || blendFunc[1] != b || blendFunc[2] != c || blendFunc[3] != d) {
            blendFunc[0] = a;
            blendFunc[1] = b;
            blendFunc[2] = c;
            blendFunc[3] = d;
            WebGl.blendFuncSeparate(a, b, c, d);
        }
    }

    public static void glBlendEquationSeparate(int a, int b) {
        if (blendEquation[0] != a || blendEquation[1] != b) {
            blendEquation[0] = a;
            blendEquation[1] = b;
            WebGl.blendEquationSeparate(a, b);
        }
    }

    public static void glDepthFunc(int func) {
        if (depthFunc != func) {
            depthFunc = func;
            WebGl.depthFunc(func);
        }
    }

    public static void glDepthMask(boolean flag) {
        int value = flag ? 1 : 0;
        if (depthMask != value) {
            depthMask = value;
            WebGl.depthMask(value);
        }
    }

    public static void glColorMaski(int index, boolean r, boolean g, boolean b, boolean a) {
        int packed = (r ? 1 : 0) | (g ? 2 : 0) | (b ? 4 : 0) | (a ? 8 : 0);
        if (index == 0) {
            if (colorMask == packed) {
                return;
            }
            colorMask = packed;
        }
        WebGl.colorMaski(index, r ? 1 : 0, g ? 1 : 0, b ? 1 : 0, a ? 1 : 0);
    }

    public static void glPolygonOffset(float factor, float units) {
        int f = Float.floatToRawIntBits(factor);
        int u = Float.floatToRawIntBits(units);
        if (polygonOffset[0] != f || polygonOffset[1] != u) {
            polygonOffset[0] = f;
            polygonOffset[1] = u;
            WebGl.polygonOffsetBits(f, u);
        }
    }

    public static void glPolygonMode(int face, int mode) {
        if (mode != 0x1B02) { // GL_FILL is the only WebGL2 mode
            WebGl.polygonMode();
        }
    }

    public static void glLogicOp(int op) {
        if (op != 0x1503) { // GL_COPY is what blending without a logic op does
            WebGl.logicOp();
        }
    }

    public static void glScissor(int x, int y, int w, int h) {
        if (scissor[0] != x || scissor[1] != y || scissor[2] != w || scissor[3] != h) {
            scissor[0] = x;
            scissor[1] = y;
            scissor[2] = w;
            scissor[3] = h;
            WebGl.scissor(x, y, w, h);
        }
    }

    public static void glViewport(int x, int y, int w, int h) {
        if (viewport[0] != x || viewport[1] != y || viewport[2] != w || viewport[3] != h) {
            viewport[0] = x;
            viewport[1] = y;
            viewport[2] = w;
            viewport[3] = h;
            WebGl.viewport(x, y, w, h);
        }
    }

    public static void glClearColor(float r, float g, float b, float a) {
        int rb = Float.floatToRawIntBits(r);
        int gb = Float.floatToRawIntBits(g);
        int bb = Float.floatToRawIntBits(b);
        int ab = Float.floatToRawIntBits(a);
        if (clearColor[0] != rb || clearColor[1] != gb || clearColor[2] != bb || clearColor[3] != ab) {
            clearColor[0] = rb;
            clearColor[1] = gb;
            clearColor[2] = bb;
            clearColor[3] = ab;
            WebGl.clearColorBits(rb, gb, bb, ab);
        }
    }

    public static void glClearDepth(double depth) {
        int bits = Float.floatToRawIntBits((float) depth);
        if (clearDepth != bits) {
            clearDepth = bits;
            WebGl.clearDepthBits(bits);
        }
    }

    public static void glClear(int mask) { WebGl.clear(mask); }

    public static void glClearBufferfv(int buffer, int drawBuffer, float[] value) {
        float a = value.length > 0 ? value[0] : 0f;
        float b = value.length > 1 ? value[1] : 0f;
        float c = value.length > 2 ? value[2] : 0f;
        float d = value.length > 3 ? value[3] : 0f;
        WebGl.clearBufferfvBits(buffer, drawBuffer, Float.floatToRawIntBits(a), Float.floatToRawIntBits(b),
                Float.floatToRawIntBits(c), Float.floatToRawIntBits(d));
    }

    public static void glPixelStorei(int pname, int param) {
        switch (pname) {
            case 0x0CF2 -> unpackRowLength = param;
            case 0x0CF3 -> unpackSkipRows = param;
            case 0x0CF4 -> unpackSkipPixels = param;
            case 0x0CF5 -> unpackAlignment = param;
            case 0x0D02 -> packRowLength = param;
            case 0x0D03 -> packSkipRows = param;
            case 0x0D04 -> packSkipPixels = param;
            case 0x0D05 -> packAlignment = param;
            default -> {
            }
        }
        int s = pixelStoreSlot(pname);
        if (s >= 0) {
            if (pixelStore[s] == param) {
                return;
            }
            pixelStore[s] = param;
        }
        WebGl.pixelStorei(pname, param);
    }

    public static void glFinish() {
        flushPendingUploads();
        WebGl.finish();
    }

    public static int glGetError() { return WebGl.getError(); }

    public static int glGetInteger(int pname) {
        // Binding queries must see the game's bindings, not the lazy ones.
        applyAll();
        return WebGl.getInteger(pname);
    }

    public static float glGetFloat(int pname) { return WebGl.getFloat(pname); }
    public static String glGetString(int name) { return WebGl.getString(name); }

    public static long glGetInteger64(int pname) {
        if (pname == GL_TIMESTAMP) {
            return System.nanoTime();
        }
        applyAll();
        return WebGl.getInteger(pname);
    }

    // ---- buffers ----

    public static int glGenBuffers() {
        int id = WebGl.genBuffer();
        BUFFERS.remove(id);
        return id;
    }

    public static void glDeleteBuffers(int buffer) {
        BufferInfo info = BUFFERS.remove(buffer);
        if (info != null) {
            if (info.mapping != null) {
                releaseMapping(info);
            }
            dropMirror(info);
        }
        for (int s = 0; s < wanted.length; s++) {
            if (wanted[s] == buffer) {
                wanted[s] = 0;
            }
            if (applied[s] == buffer) {
                applied[s] = UNKNOWN;
            }
        }
        for (int i = 0; i < UBO_SLOTS; i++) {
            if (uboBuffer[i] == buffer) {
                uboBuffer[i] = UNKNOWN;
            }
        }
        OTHER_BOUND.values().removeIf((int id) -> id == buffer);
        VAO_ELEMENT.values().removeIf((int id) -> id == buffer);
        forgetAttribBuffer(buffer);
        WebGl.deleteBuffer(buffer);
    }

    public static void glBindBuffer(int target, int buffer) {
        if (target == GL_ELEMENT_ARRAY_BUFFER) {
            if (VAO_ELEMENT.get(currentVao) == buffer) { // UNKNOWN never equals a buffer name
                return;
            }
            VAO_ELEMENT.put(currentVao, buffer);
            noteUse(buffer, 2);
            WebGl.bindBuffer(target, buffer);
            return;
        }
        int s = slot(target);
        if (s >= 0) {
            wanted[s] = buffer;
            return;
        }
        OTHER_BOUND.put(target, buffer);
        WebGl.bindBuffer(target, buffer);
    }

    public static void glBindBufferRange(int target, int index, int buffer, long offset, long size) {
        int s = slot(target);
        boolean tracked = target == GL_UNIFORM_BUFFER && index >= 0 && index < UBO_SLOTS;
        if (tracked && uboBuffer[index] == buffer && uboOffset[index] == (int) offset
                && uboSize[index] == (int) size) {
            wanted[s] = buffer;
            return;
        }
        noteUse(buffer, 1);
        WebGl.bindBufferRange(target, index, buffer, (int) offset, (int) size);
        // Indexed binding also sets the generic binding point, as in GL.
        if (s >= 0) {
            wanted[s] = buffer;
            applied[s] = buffer;
        } else {
            OTHER_BOUND.put(target, buffer);
        }
        if (tracked) {
            uboBuffer[index] = buffer;
            uboOffset[index] = (int) offset;
            uboSize[index] = (int) size;
        }
    }

    /** The host widens uniform ranges to the buffer's size: re-bind ranges of a resized buffer. */
    private static void forgetRanges(int buffer) {
        for (int i = 0; i < UBO_SLOTS; i++) {
            if (uboBuffer[i] == buffer) {
                uboBuffer[i] = UNKNOWN;
            }
        }
    }

    public static void glBufferData(int target, long size, int usage) {
        apply(target);
        BufferInfo info = info(bound(target));
        if (info != null) {
            if (info.mapping != null) {
                releaseMapping(info);
            }
            clearDirty(info);
            info.size = (int) size;
            info.hasContent = false;
            if (info.mirror != 0L && info.mirrorCapacity >= info.size) {
                // WebGL zero-fills a sized bufferData.
                BrowserNativeMemory.set(info.mirror, 0, info.size);
                info.mirrorValid = true;
            } else {
                dropMirror(info);
            }
            forgetRanges(info.id);
        }
        WebGl.bufferDataSize(target, (int) size, usage);
    }

    public static void glBufferData(int target, ByteBuffer data, int usage) {
        apply(target);
        BufferInfo info = info(bound(target));
        if (info != null) {
            if (info.mapping != null) {
                releaseMapping(info);
            }
            clearDirty(info);
            info.size = data.remaining();
            info.hasContent = true;
            if (info.mirror != 0L && info.mirrorCapacity >= info.size) {
                data.duplicate().get(BrowserNativeMemory.storageAt(info.mirror),
                        BrowserNativeMemory.offsetAt(info.mirror), info.size);
                info.mirrorValid = true;
            } else {
                dropMirror(info);
            }
            forgetRanges(info.id);
        }
        WebGl.stage(data);
        WebGl.bufferDataStaged(target, usage);
    }

    public static void glBufferSubData(int target, long offset, ByteBuffer data) {
        int length = data.remaining();
        BufferInfo info = info(bound(target));
        if (info != null) {
            info.hasContent = true;
            if (info.mirror != 0L && info.mirrorValid && offset >= 0 && offset + length <= info.size) {
                data.duplicate().get(BrowserNativeMemory.storageAt(info.mirror),
                        BrowserNativeMemory.offsetAt(info.mirror) + (int) offset, length);
                markDirty(info, (int) offset, (int) offset + length);
                return;
            }
            if (info.mirror != 0L) {
                flushBuffer(info);
                info.mirrorValid = false;
            }
        }
        apply(target);
        WebGl.stage(data);
        WebGl.bufferSubDataStaged(target, (int) offset);
    }

    public static void glCopyBufferSubData(int readTarget, int writeTarget, long readOffset, long writeOffset,
            long size) {
        flushPendingUploads();
        apply(readTarget);
        apply(writeTarget);
        BufferInfo dest = info(bound(writeTarget));
        if (dest != null) {
            dest.hasContent = true;
            if (dest.mirror != 0L && dest.mirrorValid) {
                BufferInfo source = BUFFERS.get(bound(readTarget));
                if (source != null && source.mirror != 0L && source.mirrorValid && readOffset >= 0
                        && readOffset + size <= source.size && writeOffset >= 0 && writeOffset + size <= dest.size) {
                    BrowserNativeMemory.copy(source.mirror + readOffset, dest.mirror + writeOffset, size);
                } else {
                    dest.mirrorValid = false;
                }
            }
        }
        WebGl.copyBufferSubData(readTarget, writeTarget, (int) readOffset, (int) writeOffset, (int) size);
    }

    public static long nglMapBufferRange(int target, long offset, long length, int access) {
        int buffer = bound(target);
        BufferInfo info = info(buffer);
        if (info != null && info.mapping != null) {
            releaseMapping(info);
        }
        int size = (int) length;
        boolean read = (access & GL_MAP_READ_BIT) != 0;
        boolean keep = read || (access & (GL_MAP_INVALIDATE_RANGE_BIT | GL_MAP_INVALIDATE_BUFFER_BIT)) == 0;
        long address;
        boolean persistent = false;
        if (info != null && info.size >= 0 && info.size <= MIRROR_LIMIT && offset >= 0 && offset + size <= info.size
                && ensureMirror(info)) {
            if (keep && !info.mirrorValid) {
                // Contents written behind the mirror's back (GPU copies, pixel readbacks): read them once.
                flushPendingUploads();
                apply(target);
                if (info.size > 0) {
                    WebGl.readBuffer(target, 0, info.size);
                    WebGl.unstageTo(info.mirror, info.size);
                }
                info.mirrorValid = true;
            }
            address = info.mirror + offset;
            persistent = true;
        } else {
            address = BrowserNativeMemory.malloc(Math.max(1, size));
            if (size > 0 && keep) {
                flushPendingUploads();
                apply(target);
                WebGl.readBuffer(target, (int) offset, size);
                WebGl.unstageTo(address, size);
            }
        }
        Mapping mapping = new Mapping(address, offset, size, access, persistent);
        if (info != null) {
            info.mapping = mapping;
        } else {
            STRAY_MAPPINGS.put(target, mapping);
        }
        return address;
    }

    /** A map of buffer 0 (a GL error) still hands out memory; kept only to free it. */
    private static final Map<Integer, Mapping> STRAY_MAPPINGS = new HashMap<>();

    public static ByteBuffer glMapBufferRange(int target, long offset, long length, int access) {
        long address = nglMapBufferRange(target, offset, length, access);
        ByteBuffer view = BrowserNativeMemory.wrapByte(address, (int) length);
        BufferInfo info = BUFFERS.get(bound(target));
        Mapping mapping = info != null ? info.mapping : STRAY_MAPPINGS.get(target);
        if (mapping != null) {
            mapping.view = view;
        }
        return view;
    }

    /** Uploads (or, for a mirror, marks dirty) {@code [offset, offset + length)} of the mapping. */
    private static void writeMapped(int target, BufferInfo info, Mapping mapping, long offset, long length) {
        if (length <= 0) {
            return;
        }
        info.hasContent = true;
        long at = mapping.offset + offset;
        if (mapping.persistent) {
            markDirty(info, (int) at, (int) (at + length));
            return;
        }
        if (info.mirror != 0L) {
            flushBuffer(info);
            info.mirrorValid = false;
        }
        apply(target);
        WebGl.stageAddress(mapping.address + offset, (int) length);
        WebGl.bufferSubDataStaged(target, (int) at);
    }

    public static void glFlushMappedBufferRange(int target, long offset, long length) {
        BufferInfo info = BUFFERS.get(bound(target));
        if (info == null || info.mapping == null) {
            return;
        }
        if (info.noteEnd >= 0) {
            // GlBuffer$Direct's closer flushes the whole buffer; only the slices can hold writes.
            long start = Math.max(offset, info.noteStart - info.mapping.offset);
            long end = Math.min(offset + length, info.noteEnd - info.mapping.offset);
            offset = start;
            length = end - start;
        }
        writeMapped(target, info, info.mapping, offset, length);
    }

    /**
     * Called (via the build's patch) at the top of GlBuffer$Direct.map. That
     * method maps the whole buffer and returns a MemoryUtil slice of
     * [offset, offset + length), so nothing outside the slices can be written
     * through it; the unmap then uploads their union instead of the whole buffer.
     */
    public static void mcwebNoteMappedSlice(int buffer, long offset, long length, boolean write) {
        BufferInfo info = BUFFERS.get(buffer);
        if (info == null || !write || length <= 0) {
            return;
        }
        if (info.noteEnd < 0) {
            info.noteStart = offset;
            info.noteEnd = offset + length;
        } else {
            info.noteStart = Math.min(info.noteStart, offset);
            info.noteEnd = Math.max(info.noteEnd, offset + length);
        }
    }

    public static boolean glUnmapBuffer(int target) {
        BufferInfo info = BUFFERS.get(bound(target));
        if (info == null || info.mapping == null) {
            Mapping stray = STRAY_MAPPINGS.remove(target);
            if (stray != null) {
                if (stray.view != null) {
                    BrowserNativeMemory.unregister(stray.view);
                }
                BrowserNativeMemory.free(stray.address);
            }
            return false;
        }
        Mapping mapping = info.mapping;
        if ((mapping.access & GL_MAP_WRITE_BIT) != 0 && (mapping.access & GL_MAP_FLUSH_EXPLICIT_BIT) == 0) {
            long start = 0;
            long end = mapping.length;
            if (info.noteEnd >= 0) {
                // Only the handed-out slices can have been written (see mcwebNoteMappedSlice).
                start = Math.max(start, info.noteStart - mapping.offset);
                end = Math.min(end, info.noteEnd - mapping.offset);
            }
            writeMapped(target, info, mapping, start, end - start);
        }
        info.noteEnd = -1;
        releaseMapping(info);
        return true;
    }

    private static void releaseMapping(BufferInfo info) {
        Mapping mapping = info.mapping;
        info.mapping = null;
        if (mapping.view != null) {
            BrowserNativeMemory.unregister(mapping.view);
        }
        if (!mapping.persistent) {
            BrowserNativeMemory.free(mapping.address);
        }
    }

    // ---- vertex arrays ----

    public static int glGenVertexArrays() {
        int id = WebGl.genVertexArray();
        VAO_ELEMENT.remove(id);
        VAO_ATTRIBS.remove(id);
        return id;
    }

    /**
     * Build 29: what each vertex array's attributes were last set to. Vanilla's
     * emulated vertex arrays set every attribute again whenever the bound array
     * changes (VertexArrayCache$Emulated.setupCombinedAttributes), mostly to the same
     * buffer, layout and divisor; those repeats are skipped. Per attribute: buffer,
     * size, type, flags (1 normalized, 2 integer), stride, offset, divisor, enabled.
     * The host's base-vertex shifts stay correct: every draw re-applies its base.
     */
    private static final Int2ObjectOpenHashMap<int[]> VAO_ATTRIBS = new Int2ObjectOpenHashMap<>();
    private static final int ATTRIB_SLOTS = 16;
    private static final int ATTRIB_FIELDS = 8;

    private static int[] attribs() {
        int[] a = VAO_ATTRIBS.get(currentVao);
        if (a == null) {
            a = new int[ATTRIB_SLOTS * ATTRIB_FIELDS];
            Arrays.fill(a, UNKNOWN);
            VAO_ATTRIBS.put(currentVao, a);
        }
        return a;
    }

    /** True when attribute {@code index} of the bound vertex array already reads this way. */
    private static boolean samePointer(int index, int size, int type, int flags, int stride, int offset) {
        if (index < 0 || index >= ATTRIB_SLOTS) {
            return false;
        }
        int[] a = attribs();
        int k = index * ATTRIB_FIELDS;
        if (a[k] == wanted[0] && a[k + 1] == size && a[k + 2] == type && a[k + 3] == flags
                && a[k + 4] == stride && a[k + 5] == offset) {
            return true;
        }
        a[k] = wanted[0];
        a[k + 1] = size;
        a[k + 2] = type;
        a[k + 3] = flags;
        a[k + 4] = stride;
        a[k + 5] = offset;
        return false;
    }

    /** Forgets every attribute that read from a deleted buffer (its id may be handed out again). */
    private static void forgetAttribBuffer(int buffer) {
        for (int[] a : VAO_ATTRIBS.values()) {
            for (int k = 0; k < a.length; k += ATTRIB_FIELDS) {
                if (a[k] == buffer) {
                    a[k] = UNKNOWN;
                }
            }
        }
    }

    public static void glBindVertexArray(int array) {
        currentVao = array;
        if (vaoBinding != array) {
            vaoBinding = array;
            WebGl.bindVertexArray(array);
        }
    }

    public static void glEnableVertexAttribArray(int index) {
        if (index >= 0 && index < ATTRIB_SLOTS) {
            int[] a = attribs();
            int k = index * ATTRIB_FIELDS + 7;
            if (a[k] == 1) {
                return;
            }
            a[k] = 1;
        }
        WebGl.enableVertexAttribArray(index);
    }

    public static void glVertexAttribPointer(int index, int size, int type, boolean normalized, int stride,
            long pointer) {
        if (samePointer(index, size, type, normalized ? 1 : 0, stride, (int) pointer)) {
            return;
        }
        apply(GL_ARRAY_BUFFER);
        WebGl.vertexAttribPointer(index, size, type, normalized ? 1 : 0, stride, (int) pointer);
    }

    public static void glVertexAttribIPointer(int index, int size, int type, int stride, long pointer) {
        if (samePointer(index, size, type, 2, stride, (int) pointer)) {
            return;
        }
        apply(GL_ARRAY_BUFFER);
        WebGl.vertexAttribIPointer(index, size, type, stride, (int) pointer);
    }

    public static void glVertexAttribDivisor(int index, int divisor) {
        if (index >= 0 && index < ATTRIB_SLOTS) {
            int[] a = attribs();
            int k = index * ATTRIB_FIELDS + 6;
            if (a[k] == divisor) {
                return;
            }
            a[k] = divisor;
        }
        WebGl.vertexAttribDivisor(index, divisor);
    }

    // ---- draws ----

    public static void glDrawArrays(int mode, int first, int count) {
        flushPendingUploads();
        WebGl.drawArrays(mode, first, count);
    }

    public static void glDrawArraysInstanced(int mode, int first, int count, int instances) {
        flushPendingUploads();
        WebGl.drawArraysInstanced(mode, first, count, instances);
    }

    public static void glDrawElements(int mode, int count, int type, long indices) {
        flushPendingUploads();
        WebGl.drawElements(mode, count, type, (int) indices);
    }

    public static void glDrawElementsInstancedBaseVertex(int mode, int count, int type, long indices,
            int instances, int baseVertex) {
        flushPendingUploads();
        WebGl.drawElementsInstancedBaseVertex(mode, count, type, (int) indices, instances, baseVertex);
    }

    private static int[] drawParams = new int[96];

    private static int[] drawParams(int count) {
        if (drawParams.length < count) {
            drawParams = new int[Math.max(count, drawParams.length * 2)];
        }
        return drawParams;
    }

    private static int readInt(byte[] data, int at) {
        return (data[at] & 0xFF) | ((data[at + 1] & 0xFF) << 8) | ((data[at + 2] & 0xFF) << 16) | (data[at + 3] << 24);
    }

    /** counts: int*, indices: pointer* (offsets), baseVertex: int*. */
    public static void nglMultiDrawElementsBaseVertex(int mode, long count, int type, long indices, int drawCount,
            long baseVertex) {
        if (drawCount <= 0) {
            return;
        }
        flushPendingUploads();
        int[] params = drawParams(drawCount * 3);
        // Each list is one native allocation: resolve its array once, not per element.
        byte[] counts = BrowserNativeMemory.storageAt(count);
        int countsAt = BrowserNativeMemory.offsetAt(count);
        byte[] offsets = BrowserNativeMemory.storageAt(indices);
        int offsetsAt = BrowserNativeMemory.offsetAt(indices);
        byte[] bases = BrowserNativeMemory.storageAt(baseVertex);
        int basesAt = BrowserNativeMemory.offsetAt(baseVertex);
        if (countsAt + 4 * drawCount <= counts.length && offsetsAt + 8 * drawCount <= offsets.length
                && basesAt + 4 * drawCount <= bases.length) {
            for (int i = 0; i < drawCount; i++) {
                params[i * 3] = readInt(counts, countsAt + 4 * i);
                params[i * 3 + 1] = readInt(offsets, offsetsAt + 8 * i);
                params[i * 3 + 2] = readInt(bases, basesAt + 4 * i);
            }
        } else {
            for (int i = 0; i < drawCount; i++) {
                params[i * 3] = BrowserNativeMemory.getInt(count + 4L * i);
                params[i * 3 + 1] = (int) BrowserNativeMemory.getAddress(indices + 8L * i);
                params[i * 3 + 2] = BrowserNativeMemory.getInt(baseVertex + 4L * i);
            }
        }
        WebGl.stageInts(params, drawCount * 3);
        WebGl.multiDrawElementsBaseVertex(mode, type, drawCount);
    }

    /** first: int*, count: int*. */
    public static void nglMultiDrawArrays(int mode, long first, long count, int drawCount) {
        if (drawCount <= 0) {
            return;
        }
        flushPendingUploads();
        int[] params = drawParams(drawCount * 2);
        for (int i = 0; i < drawCount; i++) {
            params[i * 2] = BrowserNativeMemory.getInt(first + 4L * i);
            params[i * 2 + 1] = BrowserNativeMemory.getInt(count + 4L * i);
        }
        WebGl.stageInts(params, drawCount * 2);
        WebGl.multiDrawArrays(mode, drawCount);
    }

    // ---- textures ----

    public static int glGenTextures() {
        int id = WebGl.genTexture();
        TEXTURE_PARAMETERS.remove(id);
        return id;
    }

    public static void glDeleteTextures(int texture) {
        TEXTURE_PARAMETERS.remove(texture);
        for (int i = 0; i < unitTextures.length; i++) {
            if (unitTextures[i] == texture) {
                unitTextures[i] = UNKNOWN;
            }
        }
        WebGl.deleteTexture(texture);
    }

    public static void glActiveTexture(int unit) {
        if (activeTexture != unit) {
            activeTexture = unit;
            WebGl.activeTexture(unit);
        }
    }

    public static void glBindTexture(int target, int texture) {
        int index = textureIndex(target);
        if (index >= 0) {
            if (unitTextures[index] == texture) {
                return;
            }
            unitTextures[index] = texture;
        }
        WebGl.bindTexture(target, texture);
    }

    public static void glTexBuffer(int target, int format, int buffer) {
        flushPendingUploads();
        int index = textureIndex(target);
        if (index >= 0 && unitTextures[index] != UNKNOWN) {
            // The host sets the emulated 2D texture's filters itself.
            TEXTURE_PARAMETERS.remove(unitTextures[index]);
        }
        WebGl.texBuffer(target, format, buffer);
    }

    public static void glTexParameteri(int target, int pname, int param) {
        int index = textureIndex(target);
        int s = parameterSlot(pname);
        if (index >= 0 && s >= 0) {
            int texture = unitTextures[index];
            if (texture != UNKNOWN && texture != 0) {
                int[] values = TEXTURE_PARAMETERS.get(texture);
                if (values == null) {
                    values = filled(11);
                    TEXTURE_PARAMETERS.put(texture, values);
                }
                if (values[s] == param) {
                    return;
                }
                values[s] = param;
            }
        }
        WebGl.texParameteri(target, pname, param);
    }

    public static int glGetTexLevelParameteri(int target, int level, int pname) {
        return WebGl.getTexLevelParameteri(target, level, pname);
    }

    /** Pixel transfers: WebGL picks "from client memory" or "from the unpack buffer" by its binding. */
    private static void beforeUnpack() {
        apply(GL_PIXEL_UNPACK_BUFFER);
        if (bound(GL_PIXEL_UNPACK_BUFFER) != 0) {
            flushPendingUploads();
        }
    }

    public static void glTexImage2D(int target, int level, int internalFormat, int width, int height, int border,
            int format, int type, ByteBuffer pixels) {
        beforeUnpack();
        if (pixels != null) {
            WebGl.stage(pixels);
        }
        WebGl.texImage2D(target, level, internalFormat, width, height, border, format, type, pixels != null ? 1 : 0);
    }

    public static void glTexSubImage2D(int target, int level, int x, int y, int width, int height, int format,
            int type, ByteBuffer pixels) {
        beforeUnpack();
        WebGl.stage(pixels);
        WebGl.texSubImage2DStaged(target, level, x, y, width, height, format, type);
    }

    public static void glTexSubImage2D(int target, int level, int x, int y, int width, int height, int format,
            int type, long pixels) {
        beforeUnpack();
        if (bound(GL_PIXEL_UNPACK_BUFFER) != 0) {
            WebGl.texSubImage2DOffset(target, level, x, y, width, height, format, type, (int) pixels);
            return;
        }
        int length = imageBytes(width, height, format, type, unpackRowLength, unpackSkipRows, unpackSkipPixels,
                unpackAlignment);
        WebGl.stageAddress(pixels, length);
        WebGl.texSubImage2DStaged(target, level, x, y, width, height, format, type);
    }

    public static void glReadPixels(int x, int y, int width, int height, int format, int type, long pixels) {
        apply(GL_PIXEL_PACK_BUFFER);
        int pack = bound(GL_PIXEL_PACK_BUFFER);
        if (pack != 0) {
            flushPendingUploads();
            BufferInfo info = info(pack);
            info.hasContent = true;
            info.mirrorValid = false;
            WebGl.readPixelsOffset(x, y, width, height, format, type, (int) pixels);
            return;
        }
        int length = imageBytes(width, height, format, type, packRowLength, packSkipRows, packSkipPixels,
                packAlignment);
        WebGl.readPixelsStaged(x, y, width, height, format, type, length);
        WebGl.unstageTo(pixels, length);
    }

    /** Bytes GL reads or writes for an image under the given pixel-store parameters. */
    private static int imageBytes(int width, int height, int format, int type, int rowLength, int skipRows,
            int skipPixels, int alignment) {
        if (width <= 0 || height <= 0) {
            return 0;
        }
        int pixelBytes = pixelBytes(format, type);
        int rowPixels = rowLength > 0 ? rowLength : width;
        int align = Math.max(1, alignment);
        int stride = (rowPixels * pixelBytes + align - 1) / align * align;
        return (skipRows + height - 1) * stride + (skipPixels + width) * pixelBytes;
    }

    private static int pixelBytes(int format, int type) {
        switch (type) {
            case 0x8367, 0x8035, 0x8C3B, 0x8C3E, 0x8368, 0x84FA -> {
                return 4; // packed 32-bit types
            }
            case 0x8363, 0x8033, 0x8034, 0x8364, 0x8365, 0x8366 -> {
                return 2; // packed 16-bit types
            }
            default -> {
            }
        }
        int channels = switch (format) {
            case 0x1908, 0x8D99, 0x80E1 -> 4; // RGBA, RGBA_INTEGER, BGRA
            case 0x1907, 0x8D98 -> 3;          // RGB, RGB_INTEGER
            case 0x8227, 0x8228, 0x84F9 -> 2;  // RG, RG_INTEGER, DEPTH_STENCIL
            default -> 1;                      // RED, RED_INTEGER, DEPTH_COMPONENT, ...
        };
        int size = switch (type) {
            case 0x1402, 0x1403, 0x140B -> 2;  // SHORT, UNSIGNED_SHORT, HALF_FLOAT
            case 0x1404, 0x1405, 0x1406 -> 4;  // INT, UNSIGNED_INT, FLOAT
            default -> 1;
        };
        return channels * size;
    }

    // ---- samplers ----

    public static int glGenSamplers() { return WebGl.genSampler(); }

    public static void glDeleteSamplers(int sampler) {
        for (int i = 0; i < UNITS; i++) {
            if (unitSamplers[i] == sampler) {
                unitSamplers[i] = UNKNOWN;
            }
        }
        WebGl.deleteSampler(sampler);
    }

    public static void glBindSampler(int unit, int sampler) {
        if (unit >= 0 && unit < UNITS) {
            if (unitSamplers[unit] == sampler) {
                return;
            }
            unitSamplers[unit] = sampler;
        }
        WebGl.bindSampler(unit, sampler);
    }

    public static void glSamplerParameteri(int sampler, int pname, int param) {
        WebGl.samplerParameteri(sampler, pname, param);
    }

    public static void glSamplerParameterf(int sampler, int pname, float param) {
        WebGl.samplerParameterfBits(sampler, pname, Float.floatToRawIntBits(param));
    }

    // ---- framebuffers ----

    public static int glGenFramebuffers() { return WebGl.genFramebuffer(); }

    public static void glDeleteFramebuffers(int framebuffer) {
        DRAW_BUFFERS.remove(framebuffer);
        if (drawFramebuffer == framebuffer) {
            drawFramebuffer = UNKNOWN;
        }
        if (readFramebuffer == framebuffer) {
            readFramebuffer = UNKNOWN;
        }
        WebGl.deleteFramebuffer(framebuffer);
    }

    public static void glBindFramebuffer(int target, int framebuffer) {
        if (target == GL_FRAMEBUFFER) {
            if (drawFramebuffer == framebuffer && readFramebuffer == framebuffer) {
                return;
            }
            drawFramebuffer = framebuffer;
            readFramebuffer = framebuffer;
        } else if (target == GL_DRAW_FRAMEBUFFER) {
            if (drawFramebuffer == framebuffer) {
                return;
            }
            drawFramebuffer = framebuffer;
        } else if (target == GL_READ_FRAMEBUFFER) {
            if (readFramebuffer == framebuffer) {
                return;
            }
            readFramebuffer = framebuffer;
        }
        WebGl.bindFramebuffer(target, framebuffer);
    }

    public static void glFramebufferTexture2D(int target, int attachment, int texTarget, int texture, int level) {
        WebGl.framebufferTexture2D(target, attachment, texTarget, texture, level);
    }

    public static void glBlitFramebuffer(int srcX0, int srcY0, int srcX1, int srcY1, int dstX0, int dstY0,
            int dstX1, int dstY1, int mask, int filter) {
        WebGl.blitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter);
    }

    // Draw buffers are framebuffer state, and vanilla sets them before every
    // draw (GlCommandEncoder.trySetup): the last list per framebuffer, so a
    // repeat stays on this side of the bridge. glDrawBuffer(x) and
    // glDrawBuffers({x}) do the same on the host, so they share entries.
    private static final Int2ObjectOpenHashMap<int[]> DRAW_BUFFERS = new Int2ObjectOpenHashMap<>();

    public static void glDrawBuffer(int buffer) {
        if (drawBuffersUnchanged(1, buffer, null)) {
            return;
        }
        WebGl.drawBuffer(buffer);
    }

    public static void glDrawBuffers(int[] buffers) {
        int n = Math.min(8, buffers.length);
        if (drawBuffersUnchanged(n, 0, buffers)) {
            return;
        }
        WebGl.drawBuffers(n, n > 0 ? buffers[0] : 0, n > 1 ? buffers[1] : 0, n > 2 ? buffers[2] : 0,
                n > 3 ? buffers[3] : 0, n > 4 ? buffers[4] : 0, n > 5 ? buffers[5] : 0,
                n > 6 ? buffers[6] : 0, n > 7 ? buffers[7] : 0);
    }

    /** True when the bound draw framebuffer already has these draw buffers; otherwise records them. */
    private static boolean drawBuffersUnchanged(int n, int single, int[] buffers) {
        if (drawFramebuffer == UNKNOWN) {
            return false;
        }
        int[] last = DRAW_BUFFERS.get(drawFramebuffer);
        boolean same = last != null && last.length == n;
        for (int i = 0; same && i < n; i++) {
            same = last[i] == (buffers == null ? single : buffers[i]);
        }
        if (same) {
            return true;
        }
        int[] copy = new int[n];
        for (int i = 0; i < n; i++) {
            copy[i] = buffers == null ? single : buffers[i];
        }
        DRAW_BUFFERS.put(drawFramebuffer, copy);
        return false;
    }

    // ---- shaders and programs ----

    public static int glCreateShader(int type) { return WebGl.createShader(type); }
    public static void glDeleteShader(int shader) { WebGl.deleteShader(shader); }
    public static void glCompileShader(int shader) { WebGl.compileShader(shader); }
    public static int glGetShaderi(int shader, int pname) { return WebGl.getShaderi(shader, pname); }
    public static String glGetShaderInfoLog(int shader, int maxLength) { return WebGl.getShaderInfoLog(shader); }

    /** strings: char** of {@code count} pointers; length: int* or NULL for NUL-terminated strings. */
    public static void nglShaderSource(int shader, int count, long strings, long length) {
        StringBuilder source = new StringBuilder();
        for (int i = 0; i < count; i++) {
            long pointer = BrowserNativeMemory.getAddress(strings + 8L * i);
            int size;
            if (length != 0L) {
                size = BrowserNativeMemory.getInt(length + 4L * i);
            } else {
                size = 0;
                while (BrowserNativeMemory.getByte(pointer + size) != 0) {
                    size++;
                }
            }
            byte[] bytes = new byte[Math.max(0, size)];
            for (int j = 0; j < bytes.length; j++) {
                bytes[j] = BrowserNativeMemory.getByte(pointer + j);
            }
            source.append(new String(bytes, StandardCharsets.UTF_8));
        }
        WebGl.shaderSource(shader, source.toString());
    }

    public static int glCreateProgram() { return WebGl.createProgram(); }

    public static void glDeleteProgram(int program) {
        if (GL33C.program == program) {
            // Its name goes back to the host's pool while WebGL may still have it current.
            GL33C.program = UNKNOWN;
        }
        UNIFORM_INTS.clear();
        WebGl.deleteProgram(program);
    }

    public static void glAttachShader(int program, int shader) { WebGl.attachShader(program, shader); }

    public static void glBindAttribLocation(int program, int index, CharSequence name) {
        WebGl.bindAttribLocation(program, index, name.toString());
    }

    public static void glLinkProgram(int program) {
        UNIFORM_INTS.clear();
        WebGl.linkProgram(program);
    }
    public static int glGetProgrami(int program, int pname) { return WebGl.getProgrami(program, pname); }
    public static String glGetProgramInfoLog(int program, int maxLength) { return WebGl.getProgramInfoLog(program); }

    public static void glUseProgram(int program) {
        if (GL33C.program != program) {
            GL33C.program = program;
            WebGl.useProgram(program);
        }
    }

    public static int glGetUniformLocation(int program, CharSequence name) {
        return WebGl.getUniformLocation(program, name.toString());
    }

    public static void glUniform1i(int location, int value) {
        if (location > 0) {
            // A stored UNKNOWN (value Integer.MIN_VALUE) only costs one call it could have skipped.
            if (UNIFORM_INTS.get(location) == value && value != UNKNOWN) {
                return;
            }
            UNIFORM_INTS.put(location, value);
        }
        WebGl.uniform1i(location, value);
    }

    public static int glGetUniformBlockIndex(int program, CharSequence name) {
        return WebGl.getUniformBlockIndex(program, name.toString());
    }

    public static void glUniformBlockBinding(int program, int index, int binding) {
        WebGl.uniformBlockBinding(program, index, binding);
    }

    public static String glGetActiveUniformBlockName(int program, int index) {
        return WebGl.getActiveUniformBlockName(program, index);
    }

    // ---- sync and queries ----

    public static long glFenceSync(int condition, int flags) { return WebGl.fenceSync(); }
    public static void glDeleteSync(long sync) { WebGl.deleteSync((int) sync); }

    public static int glClientWaitSync(long sync, int flags, long timeout) {
        return GL_ALREADY_SIGNALED;
    }

    public static void glGenQueries(int[] ids) {
        for (int i = 0; i < ids.length; i++) {
            ids[i] = nextQuery++;
        }
    }

    public static void glDeleteQueries(int[] ids) {
    }

    public static void glQueryCounter(int id, int target) {
    }

    public static int glGetQueryObjecti(int id, int pname) {
        return pname == GL_QUERY_RESULT_AVAILABLE ? 1 : 0;
    }

    public static long glGetQueryObjectui64(int id, int pname) {
        return pname == GL_QUERY_RESULT_AVAILABLE ? 1L : 0L;
    }
}
