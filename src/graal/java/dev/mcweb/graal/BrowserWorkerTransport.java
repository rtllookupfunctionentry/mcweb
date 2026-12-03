package dev.mcweb.graal;

import org.graalvm.webimage.api.JS;
import java.util.Base64;
import com.oracle.svm.webimage.annotation.JSRawCall;
import com.oracle.svm.webimage.wasmgc.annotation.WasmExport;

/**
 * Java-to-JavaScript bridge for the server Worker's packet transport.
 * The Worker's {@code mcWebServerTransport} object is set up by
 * {@code server-worker.js} after the Wasm instantiates.
 */
public final class BrowserWorkerTransport {
    private static PacketHandler packetHandler;
    private static CommandHandler commandHandler;
    private static StateHandler stateHandler;
    private static Runnable tickCallback;
    private BrowserWorkerTransport() {
    }

    @JS.Coerce
    @JS(value = "return globalThis.mcWebServerTransport !== undefined;", args = {})
    public static native boolean isAvailable();

    /** Reused big-endian word buffer for the raw send path. */
    private static int[] sendWords = new int[4096];

    public static void send(byte[] bytes) {
        // Build 15: 32 words per crossing (one Wasm-to-JS call) instead of one
        // JS-to-Wasm read per word.
        int wordCount = (bytes.length + 3) >>> 2;
        int[] words = pack(bytes);
        sendBeginRaw(wordCount);
        int full = wordCount & ~31;
        int w = 0;
        int[] values = words;
        for (; w < full; w += 32) {
            put32(w, values[w + 0], values[w + 1], values[w + 2], values[w + 3], values[w + 4], values[w + 5], values[w + 6], values[w + 7], values[w + 8], values[w + 9], values[w + 10], values[w + 11], values[w + 12], values[w + 13], values[w + 14], values[w + 15], values[w + 16], values[w + 17], values[w + 18], values[w + 19], values[w + 20], values[w + 21], values[w + 22], values[w + 23], values[w + 24], values[w + 25], values[w + 26], values[w + 27], values[w + 28], values[w + 29], values[w + 30], values[w + 31]);
        }
        if (w < wordCount) {
            int[] t = TAIL;
            java.util.Arrays.fill(t, 0);
            System.arraycopy(words, w, t, 0, wordCount - w);
            put32(w, t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7], t[8], t[9], t[10], t[11], t[12], t[13], t[14], t[15], t[16], t[17], t[18], t[19], t[20], t[21], t[22], t[23], t[24], t[25], t[26], t[27], t[28], t[29], t[30], t[31]);
        }
        sendBulkRaw(bytes.length);
    }

    private static final int[] TAIL = new int[32];

    @JSRawCall
    @JS(value = "globalThis.mcWebServerTransport.sendBegin(wordCount);", args = {"wordCount"})
    private static native void sendBeginRaw(int wordCount);

    @JSRawCall
    @JS(value = "globalThis.mcWebServerTransport.put32(at, a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15, a16, a17, a18, a19, a20, a21, a22, a23, a24, a25, a26, a27, a28, a29, a30, a31);", args = {"at", "a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "a10", "a11", "a12", "a13", "a14", "a15", "a16", "a17", "a18", "a19", "a20", "a21", "a22", "a23", "a24", "a25", "a26", "a27", "a28", "a29", "a30", "a31"})
    private static native void put32(int at, int a0, int a1, int a2, int a3, int a4, int a5, int a6, int a7, int a8, int a9, int a10, int a11, int a12, int a13, int a14, int a15, int a16, int a17, int a18, int a19, int a20, int a21, int a22, int a23, int a24, int a25, int a26, int a27, int a28, int a29, int a30, int a31);

    @JSRawCall
    @JS(value = "globalThis.mcWebServerTransport.sendBulk(length);", args = {"length"})
    private static native void sendBulkRaw(int length);

    /** A packet for a friend on a hosted world; see Connection.openPeerServer. */
    public static void sendPeer(int peerId, byte[] bytes) {
        sendPeerWordsRaw(peerId, pack(bytes), bytes.length);
    }

    @JSRawCall
    @JS(value = "globalThis.mcWebServerTransport.sendPeerWords(peerId, words, length, getExport('array.int.read'));",
            args = {"peerId", "words", "length"})
    private static native void sendPeerWordsRaw(int peerId, int[] words, int length);

    @JSRawCall
    @JS(value = "globalThis.mcWebServerTransport.closePeer(peerId);", args = {"peerId"})
    public static native void closePeer(int peerId);

    /** Peer events from the hosting page: open, packet (Base64), close. */
    public interface PeerHandler {
        void open(int peerId);

        void packet(int peerId, byte[] bytes);

        void close(int peerId);
    }

    private static PeerHandler peerHandler;

    public static void onPeer(PeerHandler handler) {
        peerHandler = handler;
        installPeerHandler();
    }

    @JSRawCall
    @JS("globalThis.mcWebServerControl.onPeer("
            + "(kind, id, base64) => getExport('mcweb.server.peer')(kind, id, toJavaString(String(base64 ?? ''))));")
    private static native void installPeerHandler();

    @WasmExport(value = "mcweb.server.peer", comment = "Dispatch a hosted-world friend event into the server Worker")
    public static void dispatchPeer(int kind, int peerId, String base64) {
        PeerHandler handler = peerHandler;
        if (handler == null) {
            return;
        }
        switch (kind) {
            case 0 -> handler.open(peerId);
            case 1 -> handler.packet(peerId, Base64.getDecoder().decode(base64));
            default -> handler.close(peerId);
        }
    }

    private static int[] pack(byte[] bytes) {
        // Raw path: no Base64 String, so no per-packet charArrayToString or
        // interop Proxy (3.4% of the server Worker while generating terrain).
        int length = bytes.length;
        int wordCount = (length + 3) >>> 2;
        int[] words = sendWords;
        if (words.length < wordCount) {
            words = sendWords = new int[Math.max(wordCount, words.length * 2)];
        }
        int full = length & ~3;
        for (int i = 0, w = 0; i < full; i += 4, w++) {
            words[w] = (bytes[i] << 24) | ((bytes[i + 1] & 0xFF) << 16)
                    | ((bytes[i + 2] & 0xFF) << 8) | (bytes[i + 3] & 0xFF);
        }
        if (full < length) {
            int word = 0;
            for (int i = full; i < length; i++) {
                word |= (bytes[i] & 0xFF) << (24 - ((i - full) << 3));
            }
            words[full >>> 2] = word;
        }
        return words;
    }

    @JSRawCall
    @JS(value = "globalThis.mcWebServerTransport.sendWords(words, length, getExport('array.int.read'));",
            args = {"words", "length"})
    private static native void sendWordsRaw(int[] words, int length);

    static void sendLegacyBase64(byte[] bytes) {
        sendBase64(Base64.getEncoder().encodeToString(bytes));
    }

    @JS.Coerce
    @JS(value = "globalThis.mcWebServerTransport.sendBase64(base64);", args = {"base64"})
    private static native void sendBase64(String base64);

    /**
     * Makes packets already produced by Java visible to the client realm before
     * this Worker enters another long cooperative server slice. Optional by
     * design: the inline WasmGC lane shares this class but has no Worker host.
     */
    @JS.Coerce
    @JS(value = "globalThis.mcWebServerTransport?.flush?.();", args = {})
    public static native void flush();

    public static void onPacket(PacketHandler handler) {
        packetHandler = handler;
        installPacketHandler();
    }

    @JSRawCall
    @JS("globalThis.mcWebServerTransport.onPacket(base64=>"
            + "getExport('mcweb.server.packet')(toJavaString(String(base64))));")
    private static native void installPacketHandler();

    @WasmExport(value = "mcweb.server.packet", comment = "Dispatch a client packet into the server Worker")
    public static void dispatchPacket(String base64) {
        packetHandler.accept(Base64.getDecoder().decode(base64));
    }

    public static void onCommand(CommandHandler handler) {
        commandHandler = handler;
        installCommandHandler();
    }

    @JSRawCall
    @JS("globalThis.mcWebServerControl.onCommand(json=>"
            + "getExport('mcweb.server.command')(toJavaString(String(json))));")
    private static native void installCommandHandler();

    @WasmExport(value = "mcweb.server.command", comment = "Dispatch a browser command into the server Worker")
    public static void dispatchCommand(String json) {
        commandHandler.accept(json);
    }

    public static void onState(StateHandler handler) {
        stateHandler = handler;
        installStateHandler();
    }

    @JSRawCall
    @JS("globalThis.mcWebServerControl.onState(state=>"
            + "getExport('mcweb.server.state')(toJavaString(String(state))));")
    private static native void installStateHandler();

    @WasmExport(value = "mcweb.server.state", comment = "Dispatch a client state change into the server Worker")
    public static void dispatchState(String state) {
        StateHandler handler = stateHandler;
        if (handler != null) {
            handler.accept(state);
        }
    }

    public static void registerTickCallback(Runnable callback) {
        tickCallback = callback;
        installTickCallback();
    }

    @JSRawCall
    @JS("globalThis.mcWebServerPump.register(()=>getExport('mcweb.server.tick')());")
    private static native void installTickCallback();

    @WasmExport(value = "mcweb.server.tick", comment = "Run one integrated-server tick")
    public static void dispatchTick() {
        tickCallback.run();
    }

    @JS.Coerce
    @JS(value = "globalThis.mcWebServerPump.reportTick(count);", args = {"count"})
    public static native void reportTick(long count);

    /**
     * Ships a saved world back to the client realm. An empty string is the
     * "nothing to send" answer, which still releases a client that is waiting.
     */
    @JS.Coerce
    @JS(value = "globalThis.mcWebServerControl.sendSnapshot(json);", args = {"json"})
    public static native void sendSnapshot(String json);

    @JS.Coerce
    @JS(value = "const r={stage,type,message};"
            + "globalThis.__mcWebServerFailure=r;"
            + "if(globalThis.mcWebServerStatus){"
            + "globalThis.mcWebServerStatus.lastFailure=r;"
            + "if(typeof globalThis.mcWebServerStatus.reportFailure==='function'){"
            + "try{globalThis.mcWebServerStatus.reportFailure(stage,type,message);}"
            + "catch(e){}}}",
            args = {"stage", "type", "message"})
    public static native void reportFailure(String stage, String type, String message);

    @JS.Coerce
    @JS(value = "globalThis.__mcWebServerStage = stage;"
            + "if(globalThis.mcWebServerStatus){"
            + "globalThis.mcWebServerStatus.reportProgress(stage);}",
            args = {"stage"})
    public static native void reportProgress(String stage);

    @FunctionalInterface
    public interface CommandHandler {
        void accept(String json);
    }

    @FunctionalInterface
    public interface PacketHandler {
        void accept(byte[] data);
    }

    @FunctionalInterface
    public interface StateHandler {
        void accept(String state);
    }
}
