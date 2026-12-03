package dev.mcweb.graal;

import com.oracle.svm.webimage.annotation.JSRawCall;
import com.oracle.svm.webimage.wasmgc.annotation.WasmExport;
import java.nio.charset.StandardCharsets;
import org.graalvm.webimage.api.JS;

/**
 * Bulk bytes across the Java/JavaScript boundary without Base64, JSON or
 * {@code @JS.Coerce} strings (build 24).
 *
 * <p>The WasmGC module has no linear memory, so JavaScript cannot view a Java
 * array. World files used to cross as Base64 inside JSON strings: Java to
 * JavaScript costs ~184 ns per payload byte ({@code charArrayToString} over an
 * interop Proxy, one export call per character), JavaScript to Java ~47 ns
 * per byte ({@code toJavaString}), plus Gson and Base64 on both sides, and
 * every coerced value leaves a Proxy/WeakMap entry for V8's major GC to trace.
 * The build-15/19 packet paths showed the fix: 32 big-endian words per call,
 * primitives only (~0.8 ns/B out through a raw import, ~0.2 ns/B in through an
 * export).</p>
 *
 * <p>JavaScript installs {@code globalThis.mcWebBytes} (server-worker.js) with
 * numbered sinks (Java to JavaScript) and sources (JavaScript to Java):</p>
 * <ul>
 *   <li>push: {@code begin(sink, tag, wordCount)}, {@code put32(at, 32 words)}
 *       per 128 bytes, {@code commit(sink, tag, length)}, which hands a fresh
 *       Uint8Array to {@code sinks[sink](bytes, tag)};</li>
 *   <li>pull: {@code prepare(source, arg, setLength)} asks
 *       {@code sources[source](arg)} for a Uint8Array (or null) and reports its
 *       length through {@code mcweb.bytes.length}; Java sizes an int[]; then
 *       {@code fill(put)} writes it through {@code mcweb.bytes.put32}.</li>
 * </ul>
 * <p>A raw import cannot return a value, so lengths come back through an
 * export, as {@code BrowserWorkerClientTransport.drainRaw} does. Single-threaded
 * per realm, so the static pull state is safe.</p>
 */
public final class BrowserBytes {
    /** Worker: one world file entry ({@link #entry}) of a save snapshot. */
    public static final int SINK_SNAPSHOT_FILE = 1;
    /** Worker: end of a snapshot; bytes are the UTF-8 level id, tag the file count (-1 = failed). */
    public static final int SINK_SNAPSHOT_END = 2;

    /**
     * Worker: entry {@code arg} of the chunk files the page sent with the world
     * command. -1 asks for the count (4 bytes), -2 releases them.
     */
    public static final int SOURCE_WORLD_BULK = 3;

    private static final int[] BLOCK = new int[32];
    private static int availability = -1;
    private static int pullLength;
    private static int[] pullTarget;

    private BrowserBytes() {
    }

    /** True when the JavaScript side is installed (older hosts keep the Base64 paths). */
    public static boolean isAvailable() {
        if (availability < 0) {
            boolean present;
            try {
                present = probe();
            } catch (Throwable missing) {
                present = false;
            }
            availability = present ? 1 : 0;
        }
        return availability == 1;
    }

    @JS.Coerce
    @JS(value = "const b = globalThis.mcWebBytes; return !!b && (b.version | 0) >= 1;", args = {})
    private static native boolean probe();

    // ---- Java -> JavaScript ----

    public static void push(int sink, int tag, byte[] bytes) {
        push(sink, tag, bytes, 0, bytes.length);
    }

    public static void push(int sink, int tag, byte[] bytes, int offset, int length) {
        if (offset < 0 || length < 0 || offset + length > bytes.length) {
            throw new IndexOutOfBoundsException("push " + offset + "+" + length + " of " + bytes.length);
        }
        int wordCount = (length + 3) >>> 2;
        begin(sink, tag, wordCount);
        int[] b = BLOCK;
        int end = offset + length;
        int p = offset;
        for (int w = 0; w < wordCount; w += 32) {
            for (int k = 0; k < 32; k++, p += 4) {
                b[k] = word(bytes, p, end);
            }
            put32(w, b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15],
                    b[16], b[17], b[18], b[19], b[20], b[21], b[22], b[23], b[24], b[25], b[26], b[27], b[28], b[29], b[30], b[31]);
        }
        commit(sink, tag, length);
    }

    /** Big-endian word at {@code p}, zero-padded past {@code end}. */
    static int word(byte[] bytes, int p, int end) {
        if (p + 4 <= end) {
            return ((bytes[p] & 0xFF) << 24) | ((bytes[p + 1] & 0xFF) << 16)
                    | ((bytes[p + 2] & 0xFF) << 8) | (bytes[p + 3] & 0xFF);
        }
        int value = 0;
        for (int k = 0; k < 4; k++) {
            value = (value << 8) | (p + k < end ? bytes[p + k] & 0xFF : 0);
        }
        return value;
    }

    @JSRawCall
    @JS(value = "globalThis.mcWebBytes.begin(sink, tag, wordCount);", args = {"sink", "tag", "wordCount"})
    private static native void begin(int sink, int tag, int wordCount);

    @JSRawCall
    @JS(value = "globalThis.mcWebBytes.put32(at, a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15, a16, a17, a18, a19, a20, a21, a22, a23, a24, a25, a26, a27, a28, a29, a30, a31);",
            args = {"at", "a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "a10", "a11", "a12", "a13", "a14", "a15",
                    "a16", "a17", "a18", "a19", "a20", "a21", "a22", "a23", "a24", "a25", "a26", "a27", "a28", "a29", "a30", "a31"})
    private static native void put32(int at, int a0, int a1, int a2, int a3, int a4, int a5, int a6, int a7, int a8, int a9,
            int a10, int a11, int a12, int a13, int a14, int a15, int a16, int a17, int a18, int a19, int a20, int a21,
            int a22, int a23, int a24, int a25, int a26, int a27, int a28, int a29, int a30, int a31);

    @JSRawCall
    @JS(value = "globalThis.mcWebBytes.commit(sink, tag, length);", args = {"sink", "tag", "length"})
    private static native void commit(int sink, int tag, int length);

    // ---- JavaScript -> Java ----

    /** The source's bytes for {@code arg}, or null when it has none. */
    public static byte[] pull(int source, int arg) {
        pullLength = -1;
        prepare(source, arg);
        int length = pullLength;
        if (length < 0) {
            return null;
        }
        int[] words = new int[((length + 127) >>> 7) << 5];
        if (length > 0) {
            pullTarget = words;
            try {
                fill();
            } finally {
                pullTarget = null;
            }
        }
        return unpack(words, length);
    }

    /** A 4-byte big-endian count answer, or -1 when the source gave none. */
    public static int count(byte[] answer) {
        if (answer == null || answer.length != 4) {
            return -1;
        }
        return ((answer[0] & 0xFF) << 24) | ((answer[1] & 0xFF) << 16)
                | ((answer[2] & 0xFF) << 8) | (answer[3] & 0xFF);
    }

    static byte[] unpack(int[] words, int length) {
        byte[] out = new byte[length];
        int full = length & ~3;
        int w = 0;
        for (int i = 0; i < full; i += 4, w++) {
            int v = words[w];
            out[i] = (byte) (v >>> 24);
            out[i + 1] = (byte) (v >>> 16);
            out[i + 2] = (byte) (v >>> 8);
            out[i + 3] = (byte) v;
        }
        for (int i = full; i < length; i++) {
            out[i] = (byte) (words[w] >>> (24 - ((i - full) << 3)));
        }
        return out;
    }

    @WasmExport(value = "mcweb.bytes.length", comment = "Receive the byte count of a prepared pull")
    public static void setPullLength(int length) {
        pullLength = length;
    }

    @WasmExport(value = "mcweb.bytes.put32", comment = "Write 32 words of a prepared pull")
    public static void put32In(int at, int a0, int a1, int a2, int a3, int a4, int a5, int a6, int a7, int a8, int a9,
            int a10, int a11, int a12, int a13, int a14, int a15, int a16, int a17, int a18, int a19, int a20, int a21,
            int a22, int a23, int a24, int a25, int a26, int a27, int a28, int a29, int a30, int a31) {
        int[] w = pullTarget;
        w[at] = a0;
        w[at + 1] = a1;
        w[at + 2] = a2;
        w[at + 3] = a3;
        w[at + 4] = a4;
        w[at + 5] = a5;
        w[at + 6] = a6;
        w[at + 7] = a7;
        w[at + 8] = a8;
        w[at + 9] = a9;
        w[at + 10] = a10;
        w[at + 11] = a11;
        w[at + 12] = a12;
        w[at + 13] = a13;
        w[at + 14] = a14;
        w[at + 15] = a15;
        w[at + 16] = a16;
        w[at + 17] = a17;
        w[at + 18] = a18;
        w[at + 19] = a19;
        w[at + 20] = a20;
        w[at + 21] = a21;
        w[at + 22] = a22;
        w[at + 23] = a23;
        w[at + 24] = a24;
        w[at + 25] = a25;
        w[at + 26] = a26;
        w[at + 27] = a27;
        w[at + 28] = a28;
        w[at + 29] = a29;
        w[at + 30] = a30;
        w[at + 31] = a31;
    }

    @JSRawCall
    @JS(value = "globalThis.mcWebBytes.prepare(source, arg, getExport('mcweb.bytes.length'));", args = {"source", "arg"})
    private static native void prepare(int source, int arg);

    @JSRawCall
    @JS(value = "globalThis.mcWebBytes.fill(getExport('mcweb.bytes.put32'));", args = {})
    private static native void fill();

    // ---- file entries: [u16 BE path length][UTF-8 path][data] ----

    public static byte[] entry(String path, byte[] data) {
        byte[] name = path.getBytes(StandardCharsets.UTF_8);
        if (name.length > 0xFFFF) {
            throw new IllegalArgumentException("path too long: " + path);
        }
        byte[] out = new byte[2 + name.length + data.length];
        out[0] = (byte) (name.length >>> 8);
        out[1] = (byte) name.length;
        System.arraycopy(name, 0, out, 2, name.length);
        System.arraycopy(data, 0, out, 2 + name.length, data.length);
        return out;
    }

    public static String entryPath(byte[] entry) {
        int n = ((entry[0] & 0xFF) << 8) | (entry[1] & 0xFF);
        return new String(entry, 2, n, StandardCharsets.UTF_8);
    }

    /** Offset of an entry's data within the entry. */
    public static int entryDataOffset(byte[] entry) {
        return 2 + (((entry[0] & 0xFF) << 8) | (entry[1] & 0xFF));
    }
}
