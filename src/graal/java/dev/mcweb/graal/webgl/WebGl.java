package dev.mcweb.graal.webgl;

import java.nio.ByteBuffer;
import org.graalvm.webimage.api.JS;
import org.lwjgl.system.BrowserNativeMemory;
import com.oracle.svm.webimage.annotation.JSRawCall;
import com.oracle.svm.webimage.wasmgc.annotation.WasmExport;

/**
 * Java side of web/dev/webgl2-host.js, used by the org.lwjgl.opengl shadows so
 * vanilla's OpenGL renderer runs on WebGL2.
 *
 * <p>Per-frame calls are {@code @JSRawCall}: only i32 values cross, so no
 * interop Proxy is created (see BrowserWorkerClientTransport for why that
 * matters). Floats travel as bit patterns. A raw import cannot return a value,
 * so results come back through the {@code mcweb.gl.result} export. Strings
 * (shader source, names, logs) only cross while pipelines are built and use
 * ordinary coerced calls.</p>
 */
public final class WebGl {
    private WebGl() {
    }

    // ---- results ----

    private static int result;

    @WasmExport(value = "mcweb.gl.result", comment = "Receive an i32 result from a raw WebGL import")
    public static void setResult(int value) {
        result = value;
    }

    // ---- renderer selection ----

    @JS.Coerce
    @JS(value = "return globalThis.mcWebRenderer === 'webgl2';", args = {})
    public static native boolean isActive();

    @JS.Coerce
    @JS(value = "return globalThis.mcWebGL.hasAnisotropy() === 1;", args = {})
    public static native boolean hasAnisotropy();

    // ---- byte staging (little-endian) ----
    //
    // WasmGC arrays are opaque to JavaScript: the page reads them one element
    // per call into Web Image's array export, and that call is most of an
    // upload's cost. Bytes therefore travel packed eight to an element, as the
    // bit pattern of a double, which halves the crossings of the four-per-int
    // path. JavaScript may canonicalize NaN bit patterns (common in packed
    // bytes: any 0xFF 0xF? pair in the top two), so the wide path is used only
    // after a startup self-test sends NaN-heavy data both ways and compares it
    // byte for byte; ?mcweb_stage=int forces the narrow path.

    private static int[] words = new int[1 << 14];
    private static double[] wideWords = new double[1 << 13];
    /** 0 not chosen yet, 1 eight bytes per crossing, 2 four. */
    private static int stagePath;

    private static int[] words(int count) {
        if (words.length < count) {
            words = new int[Math.max(count, words.length * 2)];
        }
        return words;
    }

    public static void stage(byte[] data, int offset, int length) {
        if (stagePath == 0) {
            selectStagePath();
        }
        if (stagePath == 3) {
            stageBulk(data, offset, length);
        } else if (stagePath == 1) {
            stageWide(data, offset, length);
        } else {
            stageNarrow(data, offset, length);
        }
    }

    // ---- bulk path (build 15) ----
    //
    // Any per-element read from JavaScript costs one JS-to-Wasm call per
    // element; on the 26.2 renderer, whose entity, item and GUI vertices all go
    // through a staging buffer every frame, that was about a sixth of the main
    // thread. Here Wasm calls one JavaScript import with 32 int arguments
    // instead (128 bytes per crossing, 16 times the f64 path), and ints carry
    // any bit pattern exactly, so no NaN self-test is needed.

    private static final int[] TAIL = new int[32];

    private static int le(byte[] d, int i) {
        return (d[i] & 0xFF) | ((d[i + 1] & 0xFF) << 8) | ((d[i + 2] & 0xFF) << 16) | (d[i + 3] << 24);
    }

    private static void stageBulk(byte[] data, int offset, int length) {
        int wordCount = (length + 3) >>> 2;
        stageBeginRaw((wordCount + 31) & ~31, length);
        int blocks = length >>> 7;
        int i = offset;
        int w = 0;
        for (int b = 0; b < blocks; b++, i += 128, w += 32) {
            put32(w, le(data, i + 0), le(data, i + 4), le(data, i + 8), le(data, i + 12), le(data, i + 16), le(data, i + 20), le(data, i + 24), le(data, i + 28), le(data, i + 32), le(data, i + 36), le(data, i + 40), le(data, i + 44), le(data, i + 48), le(data, i + 52), le(data, i + 56), le(data, i + 60), le(data, i + 64), le(data, i + 68), le(data, i + 72), le(data, i + 76), le(data, i + 80), le(data, i + 84), le(data, i + 88), le(data, i + 92), le(data, i + 96), le(data, i + 100), le(data, i + 104), le(data, i + 108), le(data, i + 112), le(data, i + 116), le(data, i + 120), le(data, i + 124));
        }
        int rest = length - (blocks << 7);
        if (rest > 0) {
            int[] t = TAIL;
            java.util.Arrays.fill(t, 0);
            for (int k = 0; k < rest; k++) {
                t[k >>> 2] |= (data[i + k] & 0xFF) << ((k & 3) << 3);
            }
            put32(w, t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7], t[8], t[9], t[10], t[11], t[12], t[13], t[14], t[15], t[16], t[17], t[18], t[19], t[20], t[21], t[22], t[23], t[24], t[25], t[26], t[27], t[28], t[29], t[30], t[31]);
        }
    }

    /**
     * Sends {@code values[0, count)} to the int array the page's last
     * {@code *Begin} call selected, 32 per crossing (the page reserved
     * {@code count} rounded up to 32).
     */
    public static void putInts(int[] values, int count) {
        int full = count & ~31;
        int w = 0;
        for (; w < full; w += 32) {
            put32(w, values[w + 0], values[w + 1], values[w + 2], values[w + 3], values[w + 4], values[w + 5], values[w + 6], values[w + 7], values[w + 8], values[w + 9], values[w + 10], values[w + 11], values[w + 12], values[w + 13], values[w + 14], values[w + 15], values[w + 16], values[w + 17], values[w + 18], values[w + 19], values[w + 20], values[w + 21], values[w + 22], values[w + 23], values[w + 24], values[w + 25], values[w + 26], values[w + 27], values[w + 28], values[w + 29], values[w + 30], values[w + 31]);
        }
        if (w < count) {
            int[] t = TAIL;
            java.util.Arrays.fill(t, 0);
            System.arraycopy(values, w, t, 0, count - w);
            put32(w, t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7], t[8], t[9], t[10], t[11], t[12], t[13], t[14], t[15], t[16], t[17], t[18], t[19], t[20], t[21], t[22], t[23], t[24], t[25], t[26], t[27], t[28], t[29], t[30], t[31]);
        }
    }

    @JSRawCall
    @JS(value = "globalThis.mcWebGL.stageBegin(wordCount, byteLength);", args = {"wordCount", "byteLength"})
    private static native void stageBeginRaw(int wordCount, int byteLength);

    @JSRawCall
    @JS(value = "globalThis.mcWebGL.put32(at, a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15, a16, a17, a18, a19, a20, a21, a22, a23, a24, a25, a26, a27, a28, a29, a30, a31);", args = {"at", "a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "a10", "a11", "a12", "a13", "a14", "a15", "a16", "a17", "a18", "a19", "a20", "a21", "a22", "a23", "a24", "a25", "a26", "a27", "a28", "a29", "a30", "a31"})
    private static native void put32(int at, int a0, int a1, int a2, int a3, int a4, int a5, int a6, int a7, int a8, int a9, int a10, int a11, int a12, int a13, int a14, int a15, int a16, int a17, int a18, int a19, int a20, int a21, int a22, int a23, int a24, int a25, int a26, int a27, int a28, int a29, int a30, int a31);

    private static void stageWide(byte[] data, int offset, int length) {
        int count = (length + 7) >>> 3;
        if (wideWords.length < count) {
            wideWords = new double[Math.max(count, wideWords.length * 2)];
        }
        double[] out = wideWords;
        int full = length & ~7;
        int w = 0;
        for (int i = offset, end = offset + full; i < end; i += 8) {
            int lo = (data[i] & 0xFF) | ((data[i + 1] & 0xFF) << 8)
                    | ((data[i + 2] & 0xFF) << 16) | (data[i + 3] << 24);
            int hi = (data[i + 4] & 0xFF) | ((data[i + 5] & 0xFF) << 8)
                    | ((data[i + 6] & 0xFF) << 16) | (data[i + 7] << 24);
            out[w++] = Double.longBitsToDouble((lo & 0xFFFF_FFFFL) | ((long) hi << 32));
        }
        if (full < length) {
            long value = 0L;
            for (int i = full; i < length; i++) {
                value |= (long) (data[offset + i] & 0xFF) << ((i - full) << 3);
            }
            out[w] = Double.longBitsToDouble(value);
        }
        stageWideRaw(out, count, length);
    }

    /**
     * Chooses the staging path once: the wide one only when this browser
     * carries every test pattern through it unchanged, interpreted and
     * optimized (48 rounds of 2048 elements reach V8's optimizing tiers).
     */
    private static boolean selectStagePath() {
        if (pageStageMode() == 0) {
            stagePath = 3;
            dev.mcweb.graal.webgpu.BrowserGpu.reportProgress("gl:stage=bulk32");
            return false;
        }
        stagePath = 2;
        String outcome;
        try {
            if (!pageAllowsWideStage()) {
                outcome = "int (?mcweb_stage=int)";
            } else {
                byte[] pattern = stageTestPattern();
                stageNarrow(pattern, 0, pattern.length);
                stageKeepRaw();
                outcome = "f64";
                for (int round = 0; round < 48; round++) {
                    stageWide(pattern, 0, pattern.length);
                    result = 0;
                    stageMatchesRaw();
                    if (result != 1) {
                        outcome = "int (f64 self-test failed in round " + round + ")";
                        break;
                    }
                }
                if (outcome.equals("f64")) {
                    stagePath = 1;
                }
            }
        } catch (Throwable failure) {
            stagePath = 2;
            outcome = "int (f64 unavailable: " + failure + ")";
        }
        dev.mcweb.graal.webgpu.BrowserGpu.reportProgress("gl:stage=" + outcome);
        return stagePath == 1;
    }

    /** NaN payloads of every kind (signalling, quiet, V8's hole NaN, negative), then random bits, half with NaN exponents. */
    private static byte[] stageTestPattern() {
        long[] special = {
            0x7FF8_0000_0000_0000L, 0xFFF8_0000_0000_0000L, 0x7FF0_0000_0000_0001L, 0x7FF4_0000_0000_0000L,
            0xFFF0_0000_0000_0001L, 0xFFF7_FFFF_FFF7_FFFFL, 0x7FF7_FFFF_FFFF_FFFFL, 0xFFFF_FFFF_FFFF_FFFFL,
            0x7FFF_FFFF_FFFF_FFFFL, 0x8000_0000_0000_0000L, 0x7FF0_0000_0000_0000L, 0xFFF0_0000_0000_0000L,
            0x0000_0000_0000_0001L, 0x000F_FFFF_FFFF_FFFFL, 0x7FF8_0000_0000_0001L, 0xFFF8_0000_DEAD_BEEFL,
        };
        int count = 2048;
        byte[] bytes = new byte[count * 8 + 5];
        long x = 0x9E37_79B9_7F4A_7C15L;
        for (int i = 0; i < count; i++) {
            long value;
            if (i < special.length * 4) {
                value = special[i % special.length];
            } else {
                x ^= x << 13;
                x ^= x >>> 7;
                x ^= x << 17;
                value = (i & 1) == 0 ? x | 0x7FF0_0000_0000_0000L : x;
            }
            for (int b = 0; b < 8; b++) {
                bytes[i * 8 + b] = (byte) (value >>> (b << 3));
            }
        }
        for (int i = count * 8; i < bytes.length; i++) {
            bytes[i] = (byte) (0xF0 | i);
        }
        return bytes;
    }

    @JS.Coerce
    @JS(value = "return new URLSearchParams(globalThis.location?.search || '').get('mcweb_stage') !== 'int';",
            args = {})
    private static native boolean pageAllowsWideStage();

    /** 0 bulk (default); ?mcweb_stage=f64 or =int pick the older paths. */
    @JS.Coerce
    @JS(value = "const m = new URLSearchParams(globalThis.location?.search || '').get('mcweb_stage');"
            + " return m === 'f64' || m === 'int' ? 1 : 0;", args = {})
    private static native int pageStageMode();

    @JSRawCall
    @JS(value = "globalThis.mcWebGL.stageF64(words, count, byteLength, getExport('array.double.read'));",
            args = {"words", "count", "byteLength"})
    private static native void stageWideRaw(double[] words, int count, int byteLength);

    @JSRawCall
    @JS(value = "globalThis.mcWebGL.stageKeep();", args = {})
    private static native void stageKeepRaw();

    @JSRawCall
    @JS(value = "getExport('mcweb.gl.result')(globalThis.mcWebGL.stageMatches() | 0);", args = {})
    private static native void stageMatchesRaw();

    private static void stageNarrow(byte[] data, int offset, int length) {
        int wordCount = (length + 3) >>> 2;
        int[] out = words(wordCount);
        int full = length & ~3;
        int w = 0;
        for (int i = offset, end = offset + full; i < end; i += 4) {
            out[w++] = (data[i] & 0xFF) | ((data[i + 1] & 0xFF) << 8)
                    | ((data[i + 2] & 0xFF) << 16) | (data[i + 3] << 24);
        }
        if (full < length) {
            int value = 0;
            for (int i = full; i < length; i++) {
                value |= (data[offset + i] & 0xFF) << ((i - full) << 3);
            }
            out[w] = value;
        }
        stageRaw(out, wordCount, length);
    }

    public static void stage(ByteBuffer buffer) {
        if (buffer.hasArray()) {
            stage(buffer.array(), buffer.arrayOffset() + buffer.position(), buffer.remaining());
        } else {
            byte[] copy = new byte[buffer.remaining()];
            buffer.duplicate().get(copy);
            stage(copy, 0, copy.length);
        }
    }

    public static void stageAddress(long address, int length) {
        if (length <= 0) {
            stageRaw(words(1), 0, 0);
            return;
        }
        stage(BrowserNativeMemory.storageAt(address), BrowserNativeMemory.offsetAt(address), length);
    }

    /** Stages ints as-is (multi-draw parameter lists). */
    public static void stageInts(int[] values, int count) {
        if (stagePath == 0) {
            selectStagePath();
        }
        if (stagePath == 3) {
            stageBeginRaw((count + 31) & ~31, count * 4);
            putInts(values, count);
        } else {
            stageRaw(values, count, count * 4);
        }
    }

    @JSRawCall
    @JS(value = "globalThis.mcWebGL.stage(words, wordCount, byteLength, getExport('array.int.read'));",
            args = {"words", "wordCount", "byteLength"})
    private static native void stageRaw(int[] words, int wordCount, int byteLength);

    /** Copies the stage (filled by a readback) into {@code dst[offset, offset + length)}. */
    public static void unstageToArray(byte[] dst, int offset, int length) {
        if (length <= 0) {
            return;
        }
        int wordCount = (length + 3) >>> 2;
        int[] in = words(wordCount);
        unstageRaw(in, wordCount);
        for (int i = 0; i < length; i++) {
            dst[offset + i] = (byte) (in[i >>> 2] >>> ((i & 3) << 3));
        }
    }

    /** Copies the stage (filled by a readback) into native memory at {@code address}. */
    public static void unstageTo(long address, int length) {
        if (length <= 0) {
            return;
        }
        int wordCount = (length + 3) >>> 2;
        int[] in = words(wordCount);
        unstageRaw(in, wordCount);
        byte[] data = BrowserNativeMemory.storageAt(address);
        int offset = BrowserNativeMemory.offsetAt(address);
        for (int i = 0; i < length; i++) {
            data[offset + i] = (byte) (in[i >>> 2] >>> ((i & 3) << 3));
        }
    }

    @JSRawCall
    @JS(value = "globalThis.mcWebGL.unstage(words, wordCount, getExport('array.int.write'));",
            args = {"words", "wordCount"})
    private static native void unstageRaw(int[] words, int wordCount);

    // ---- raw calls returning an int ----

    @JSRawCall
    @JS(value = "getExport('mcweb.gl.result')(globalThis.mcWebGL[name0 === 0 ? 'genBuffer' : name0 === 1 ? 'genTexture'"
            + " : name0 === 2 ? 'genVertexArray' : name0 === 3 ? 'genFramebuffer' : name0 === 4 ? 'genSampler'"
            + " : name0 === 5 ? 'createProgram' : name0 === 6 ? 'fenceSync' : 'getError']() | 0);",
            args = {"name0"})
    private static native void genRaw(int name0);

    public static int genBuffer() { result = 0; genRaw(0); return result; }
    public static int genTexture() { result = 0; genRaw(1); return result; }
    public static int genVertexArray() { result = 0; genRaw(2); return result; }
    public static int genFramebuffer() { result = 0; genRaw(3); return result; }
    public static int genSampler() { result = 0; genRaw(4); return result; }
    public static int createProgram() { result = 0; genRaw(5); return result; }
    public static int fenceSync() { result = 0; genRaw(6); return result; }
    public static int getError() { result = 0; genRaw(7); return result; }

    @JSRawCall
    @JS(value = "getExport('mcweb.gl.result')(globalThis.mcWebGL.createShader(type) | 0);", args = {"type"})
    private static native void createShaderRaw(int type);

    public static int createShader(int type) { result = 0; createShaderRaw(type); return result; }

    @JSRawCall
    @JS(value = "getExport('mcweb.gl.result')(globalThis.mcWebGL.getInteger(pname) | 0);", args = {"pname"})
    private static native void getIntegerRaw(int pname);

    public static int getInteger(int pname) { result = 0; getIntegerRaw(pname); return result; }

    @JSRawCall
    @JS(value = "getExport('mcweb.gl.result')(globalThis.mcWebGL.getShaderi(id, pname) | 0);", args = {"id", "pname"})
    private static native void getShaderiRaw(int id, int pname);

    public static int getShaderi(int id, int pname) { result = 0; getShaderiRaw(id, pname); return result; }

    @JSRawCall
    @JS(value = "getExport('mcweb.gl.result')(globalThis.mcWebGL.getProgrami(id, pname) | 0);", args = {"id", "pname"})
    private static native void getProgramiRaw(int id, int pname);

    public static int getProgrami(int id, int pname) { result = 0; getProgramiRaw(id, pname); return result; }

    @JSRawCall
    @JS(value = "getExport('mcweb.gl.result')(globalThis.mcWebGL.getTexLevelParameteri(target, level, pname) | 0);",
            args = {"target", "level", "pname"})
    private static native void getTexLevelParameteriRaw(int target, int level, int pname);

    public static int getTexLevelParameteri(int target, int level, int pname) {
        result = 0;
        getTexLevelParameteriRaw(target, level, pname);
        return result;
    }

    // ---- raw void calls ----

    @JSRawCall @JS(value = "globalThis.mcWebGL.enable(cap);", args = {"cap"})
    public static native void enable(int cap);
    @JSRawCall @JS(value = "globalThis.mcWebGL.disable(cap);", args = {"cap"})
    public static native void disable(int cap);
    @JSRawCall @JS(value = "globalThis.mcWebGL.blendFuncSeparate(a, b, c, d);", args = {"a", "b", "c", "d"})
    public static native void blendFuncSeparate(int a, int b, int c, int d);
    @JSRawCall @JS(value = "globalThis.mcWebGL.blendEquationSeparate(a, b);", args = {"a", "b"})
    public static native void blendEquationSeparate(int a, int b);
    @JSRawCall @JS(value = "globalThis.mcWebGL.depthFunc(f);", args = {"f"})
    public static native void depthFunc(int f);
    @JSRawCall @JS(value = "globalThis.mcWebGL.depthMask(m);", args = {"m"})
    public static native void depthMask(int m);
    @JSRawCall @JS(value = "globalThis.mcWebGL.colorMaski(i, r, g, b, a);", args = {"i", "r", "g", "b", "a"})
    public static native void colorMaski(int i, int r, int g, int b, int a);
    @JSRawCall @JS(value = "const h = globalThis.mcWebGL; h.polygonOffset(h._f32(f), h._f32(u));", args = {"f", "u"})
    public static native void polygonOffsetBits(int f, int u);
    @JSRawCall @JS(value = "globalThis.mcWebGL.polygonMode();", args = {})
    public static native void polygonMode();
    @JSRawCall @JS(value = "globalThis.mcWebGL.logicOp();", args = {})
    public static native void logicOp();
    @JSRawCall @JS(value = "globalThis.mcWebGL.scissor(x, y, w, h);", args = {"x", "y", "w", "h"})
    public static native void scissor(int x, int y, int w, int h);
    @JSRawCall @JS(value = "globalThis.mcWebGL.viewport(x, y, w, h);", args = {"x", "y", "w", "h"})
    public static native void viewport(int x, int y, int w, int h);
    @JSRawCall
    @JS(value = "const h = globalThis.mcWebGL; h.clearColor(h._f32(r), h._f32(g), h._f32(b), h._f32(a));",
            args = {"r", "g", "b", "a"})
    public static native void clearColorBits(int r, int g, int b, int a);
    @JSRawCall @JS(value = "const h = globalThis.mcWebGL; h.clearDepth(h._f32(d));", args = {"d"})
    public static native void clearDepthBits(int d);
    @JSRawCall @JS(value = "globalThis.mcWebGL.clear(mask);", args = {"mask"})
    public static native void clear(int mask);
    @JSRawCall
    @JS(value = "const h = globalThis.mcWebGL;"
            + "h.clearBufferfv(buffer, drawBuffer, h._f32(a), h._f32(b), h._f32(c), h._f32(d));",
            args = {"buffer", "drawBuffer", "a", "b", "c", "d"})
    public static native void clearBufferfvBits(int buffer, int drawBuffer, int a, int b, int c, int d);
    @JSRawCall @JS(value = "globalThis.mcWebGL.pixelStorei(p, v);", args = {"p", "v"})
    public static native void pixelStorei(int p, int v);
    @JSRawCall @JS(value = "globalThis.mcWebGL.finish();", args = {})
    public static native void finish();

    @JSRawCall @JS(value = "globalThis.mcWebGL.deleteBuffer(id);", args = {"id"})
    public static native void deleteBuffer(int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.bindBuffer(t, id);", args = {"t", "id"})
    public static native void bindBuffer(int t, int id);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.bindBufferRange(t, index, id, offset, size);",
            args = {"t", "index", "id", "offset", "size"})
    public static native void bindBufferRange(int t, int index, int id, int offset, int size);
    @JSRawCall @JS(value = "globalThis.mcWebGL.bufferDataSize(t, size, usage);", args = {"t", "size", "usage"})
    public static native void bufferDataSize(int t, int size, int usage);
    @JSRawCall @JS(value = "globalThis.mcWebGL.bufferDataStaged(t, usage);", args = {"t", "usage"})
    public static native void bufferDataStaged(int t, int usage);
    @JSRawCall @JS(value = "globalThis.mcWebGL.bufferSubDataStaged(t, offset);", args = {"t", "offset"})
    public static native void bufferSubDataStaged(int t, int offset);
    @JSRawCall @JS(value = "globalThis.mcWebGL.subDataId(id, offset);", args = {"id", "offset"})
    public static native void subDataId(int id, int offset);
    @JSRawCall @JS(value = "globalThis.mcWebGL.readBuffer(t, offset, length);", args = {"t", "offset", "length"})
    public static native void readBuffer(int t, int offset, int length);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.copyBufferSubData(r, w, ro, wo, size);", args = {"r", "w", "ro", "wo", "size"})
    public static native void copyBufferSubData(int r, int w, int ro, int wo, int size);

    @JSRawCall @JS(value = "globalThis.mcWebGL.deleteVertexArray(id);", args = {"id"})
    public static native void deleteVertexArray(int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.bindVertexArray(id);", args = {"id"})
    public static native void bindVertexArray(int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.enableVertexAttribArray(i);", args = {"i"})
    public static native void enableVertexAttribArray(int i);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.vertexAttribPointer(i, size, type, norm, stride, offset);",
            args = {"i", "size", "type", "norm", "stride", "offset"})
    public static native void vertexAttribPointer(int i, int size, int type, int norm, int stride, int offset);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.vertexAttribIPointer(i, size, type, stride, offset);",
            args = {"i", "size", "type", "stride", "offset"})
    public static native void vertexAttribIPointer(int i, int size, int type, int stride, int offset);
    @JSRawCall @JS(value = "globalThis.mcWebGL.vertexAttribDivisor(i, d);", args = {"i", "d"})
    public static native void vertexAttribDivisor(int i, int d);

    @JSRawCall @JS(value = "globalThis.mcWebGL.drawArrays(m, f, c);", args = {"m", "f", "c"})
    public static native void drawArrays(int m, int f, int c);
    @JSRawCall @JS(value = "globalThis.mcWebGL.drawArraysInstanced(m, f, c, n);", args = {"m", "f", "c", "n"})
    public static native void drawArraysInstanced(int m, int f, int c, int n);
    @JSRawCall @JS(value = "globalThis.mcWebGL.drawElements(m, c, t, o);", args = {"m", "c", "t", "o"})
    public static native void drawElements(int m, int c, int t, int o);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.drawElementsInstancedBaseVertex(m, c, t, o, n, b);",
            args = {"m", "c", "t", "o", "n", "b"})
    public static native void drawElementsInstancedBaseVertex(int m, int c, int t, int o, int n, int b);
    @JSRawCall @JS(value = "globalThis.mcWebGL.multiDrawElementsBaseVertex(m, t, n);", args = {"m", "t", "n"})
    public static native void multiDrawElementsBaseVertex(int m, int t, int n);
    @JSRawCall @JS(value = "globalThis.mcWebGL.multiDrawArrays(m, n);", args = {"m", "n"})
    public static native void multiDrawArrays(int m, int n);

    @JSRawCall @JS(value = "globalThis.mcWebGL.deleteTexture(id);", args = {"id"})
    public static native void deleteTexture(int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.activeTexture(u);", args = {"u"})
    public static native void activeTexture(int u);
    @JSRawCall @JS(value = "globalThis.mcWebGL.bindTexture(t, id);", args = {"t", "id"})
    public static native void bindTexture(int t, int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.texBuffer(t, f, b);", args = {"t", "f", "b"})
    public static native void texBuffer(int t, int f, int b);
    @JSRawCall @JS(value = "globalThis.mcWebGL.texParameteri(t, p, v);", args = {"t", "p", "v"})
    public static native void texParameteri(int t, int p, int v);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.texImage2D(t, level, ifmt, w, h, border, fmt, type, staged !== 0);",
            args = {"t", "level", "ifmt", "w", "h", "border", "fmt", "type", "staged"})
    public static native void texImage2D(int t, int level, int ifmt, int w, int h, int border, int fmt, int type,
            int staged);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.texSubImage2DStaged(t, level, x, y, w, h, fmt, type);",
            args = {"t", "level", "x", "y", "w", "h", "fmt", "type"})
    public static native void texSubImage2DStaged(int t, int level, int x, int y, int w, int h, int fmt, int type);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.texSubImage2DOffset(t, level, x, y, w, h, fmt, type, offset);",
            args = {"t", "level", "x", "y", "w", "h", "fmt", "type", "offset"})
    public static native void texSubImage2DOffset(int t, int level, int x, int y, int w, int h, int fmt, int type,
            int offset);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.readPixelsOffset(x, y, w, h, fmt, type, offset);",
            args = {"x", "y", "w", "h", "fmt", "type", "offset"})
    public static native void readPixelsOffset(int x, int y, int w, int h, int fmt, int type, int offset);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.readPixelsStaged(x, y, w, h, fmt, type, length);",
            args = {"x", "y", "w", "h", "fmt", "type", "length"})
    public static native void readPixelsStaged(int x, int y, int w, int h, int fmt, int type, int length);

    @JSRawCall @JS(value = "globalThis.mcWebGL.deleteSampler(id);", args = {"id"})
    public static native void deleteSampler(int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.bindSampler(u, id);", args = {"u", "id"})
    public static native void bindSampler(int u, int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.samplerParameteri(id, p, v);", args = {"id", "p", "v"})
    public static native void samplerParameteri(int id, int p, int v);
    @JSRawCall
    @JS(value = "const h = globalThis.mcWebGL; h.samplerParameterf(id, p, h._f32(v));", args = {"id", "p", "v"})
    public static native void samplerParameterfBits(int id, int p, int v);

    @JSRawCall @JS(value = "globalThis.mcWebGL.deleteFramebuffer(id);", args = {"id"})
    public static native void deleteFramebuffer(int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.bindFramebuffer(t, id);", args = {"t", "id"})
    public static native void bindFramebuffer(int t, int id);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.framebufferTexture2D(t, a, tt, tex, level);", args = {"t", "a", "tt", "tex", "level"})
    public static native void framebufferTexture2D(int t, int a, int tt, int tex, int level);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.blitFramebuffer(a, b, c, d, e, f, g, h, mask, filter);",
            args = {"a", "b", "c", "d", "e", "f", "g", "h", "mask", "filter"})
    public static native void blitFramebuffer(int a, int b, int c, int d, int e, int f, int g, int h, int mask,
            int filter);
    @JSRawCall @JS(value = "globalThis.mcWebGL.drawBuffer(b);", args = {"b"})
    public static native void drawBuffer(int b);
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.drawBuffers(n, a, b, c, d, e, f, g, h);",
            args = {"n", "a", "b", "c", "d", "e", "f", "g", "h"})
    public static native void drawBuffers(int n, int a, int b, int c, int d, int e, int f, int g, int h);

    @JSRawCall @JS(value = "globalThis.mcWebGL.deleteShader(id);", args = {"id"})
    public static native void deleteShader(int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.compileShader(id);", args = {"id"})
    public static native void compileShader(int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.deleteProgram(id);", args = {"id"})
    public static native void deleteProgram(int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.attachShader(p, s);", args = {"p", "s"})
    public static native void attachShader(int p, int s);
    @JSRawCall @JS(value = "globalThis.mcWebGL.linkProgram(id);", args = {"id"})
    public static native void linkProgram(int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.useProgram(id);", args = {"id"})
    public static native void useProgram(int id);
    @JSRawCall @JS(value = "globalThis.mcWebGL.uniform1i(l, v);", args = {"l", "v"})
    public static native void uniform1i(int l, int v);
    @JSRawCall @JS(value = "globalThis.mcWebGL.uniformBlockBinding(p, i, b);", args = {"p", "i", "b"})
    public static native void uniformBlockBinding(int p, int i, int b);
    @JSRawCall @JS(value = "globalThis.mcWebGL.deleteSync(id);", args = {"id"})
    public static native void deleteSync(int id);

    // ---- coerced calls (strings; pipeline build time only) ----

    @JS.Coerce
    @JS(value = "return globalThis.mcWebGL.getString(name);", args = {"name"})
    public static native String getString(int name);

    @JS.Coerce
    @JS(value = "return globalThis.mcWebGL.getFloat(pname);", args = {"pname"})
    public static native float getFloat(int pname);

    @JS.Coerce
    @JS(value = "globalThis.mcWebGL.shaderSource(id, source);", args = {"id", "source"})
    public static native void shaderSource(int id, String source);

    @JS.Coerce
    @JS(value = "return globalThis.mcWebGL.getShaderInfoLog(id);", args = {"id"})
    public static native String getShaderInfoLog(int id);

    @JS.Coerce
    @JS(value = "return globalThis.mcWebGL.getProgramInfoLog(id);", args = {"id"})
    public static native String getProgramInfoLog(int id);

    @JS.Coerce
    @JS(value = "globalThis.mcWebGL.bindAttribLocation(p, i, name);", args = {"p", "i", "name"})
    public static native void bindAttribLocation(int p, int i, String name);

    @JS.Coerce
    @JS(value = "return globalThis.mcWebGL.getUniformLocation(p, name);", args = {"p", "name"})
    public static native int getUniformLocation(int p, String name);

    @JS.Coerce
    @JS(value = "return globalThis.mcWebGL.getUniformBlockIndex(p, name);", args = {"p", "name"})
    public static native int getUniformBlockIndex(int p, String name);

    @JS.Coerce
    @JS(value = "return globalThis.mcWebGL.getActiveUniformBlockName(p, i);", args = {"p", "i"})
    public static native String getActiveUniformBlockName(int p, int i);
}
