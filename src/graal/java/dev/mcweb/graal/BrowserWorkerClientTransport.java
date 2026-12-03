package dev.mcweb.graal;

import java.util.Base64;
import org.graalvm.webimage.api.JS;
import com.oracle.svm.webimage.annotation.JSRawCall;
import com.oracle.svm.webimage.wasmgc.annotation.WasmExport;
import dev.mcweb.graal.webgpu.BrowserGpu;

/** Main-realm Java bridge to the integrated-server Worker packet port. */
public final class BrowserWorkerClientTransport {
    private static PacketHandler packetHandler;
    private BrowserWorkerClientTransport() {
    }

    @JS.Coerce
    @JS(value = "return globalThis.mcWebServer !== undefined;", args = {})
    public static native boolean isAvailable();

    @JS.Coerce
    @JS(value = "const q=new URLSearchParams(globalThis.location?.search || '');"
            + "return q.get('mcweb_inline_server') !== '1'"
            + "&& q.get('mcweb_server_worker') !== '0';", args = {})
    public static native boolean isRequested();

    /** Default world write-back; {@code ?mcweb_world_writeback=0} is diagnostic only. */
    @JS.Coerce
    @JS(value = "return new URLSearchParams(globalThis.location?.search || '')"
            + ".get('mcweb_world_writeback') !== '0';", args = {})
    public static native boolean isWorldWriteBackEnabled();

    @JS.Coerce
    @JS(value = "globalThis.mcWebServer.launch(image).catch(e=>console.error(e));",
            args = {"image"})
    public static native void launch(String image);

    @JS.Coerce
    @JS(value = "return globalThis.mcWebServer.info().state;", args = {})
    public static native String state();

    @JS.Coerce
    @JS(value = "return globalThis.mcWebServer.consumeLoadProgress();", args = {})
    public static native String consumeLoadProgress();

    @JS.Coerce
    @JS(value = "const r=globalThis.mcWebServer.startWorld(json);"
            + "if(r.error)throw new Error(r.error);",
            args = {"json"})
    public static native void startWorld(String json);

    @JS.Coerce
    @JS(value = "globalThis.mcWebServer.stop();", args = {})
    public static native void stop();
    public static void send(byte[] bytes) {
        sendBase64(Base64.getEncoder().encodeToString(bytes));
    }

    /**
     * Control-plane state push to the server Worker. {@code world-entered}
     * flips the Worker server out of its accelerated world-load branch into
     * the normal 20 TPS pacing once the client drops the loading screen; see
     * {@link BrowserIntegratedServerCompat#markClientWorldEntered()}.
     */
    @JS.Coerce
    @JS(value = "globalThis.mcWebServer.sendState(state);", args = {"state"})
    public static native void sendState(String state);

    /**
     * Returns the saved world the Worker shipped back, or null while none has
     * arrived. The Worker answers every {@code save-snapshot} request exactly
     * once, with {@code ""} when it had nothing to send.
     */
    @JS.Coerce
    @JS(value = "return globalThis.mcWebServer.consumeWorldSnapshot();", args = {})
    public static native String consumeWorldSnapshot();

    @JS.Coerce
    @JS(value = "globalThis.mcWebServer.sendPacket64(base64);", args = {"base64"})
    private static native void sendBase64(String base64);

    public static void onPacket(PacketHandler handler) {
        packetHandler = handler;
        // Deliberately no per-packet handler: see drainInbound().
    }

    /**
     * Drains one frame's worth of inbound packets in a single boundary crossing.
     *
     * <p>The previous seam installed a JS callback that ran
     * {@code getExport('mcweb.client.packet')(toJavaString(...))} <em>per packet</em>.
     * Measured against a private server Worker, inbound runs at a sustained
     * ~2,500 packets/s (about 125 per 20 Hz server tick, ~16 bytes each late in a
     * run) against ~34 outbound — so that seam was doing ~2,500 Java string
     * materialisations and ~2,500 wasm crossings every second. A CPU profile of
     * the moving render thread put {@code charArrayToString} at 34.4% of it, the
     * single largest entry.</p>
     *
     * <p>The host now queues frames and hands over one length-prefixed blob, so
     * the cost becomes one crossing and one Base64 decode per frame regardless of
     * how many packets arrived. Dispatching at the frame boundary rather than on
     * the port event also matches how the same-heap path already behaves
     * ({@code Connection.drainBrowserClient}).</p>
     */
    public static void drainInbound() {
        PacketHandler handler = packetHandler;
        if (handler == null) {
            return;
        }
        byte[] data = drainRaw();
        if (data == null) {
            String batch = drainPackets64();
            if (batch == null || batch.isEmpty()) {
                return;
            }
            data = Base64.getDecoder().decode(batch);
        }
        int offset = 0;
        while (offset + 4 <= data.length) {
            int length = ((data[offset] & 0xFF) << 24)
                    | ((data[offset + 1] & 0xFF) << 16)
                    | ((data[offset + 2] & 0xFF) << 8)
                    | (data[offset + 3] & 0xFF);
            offset += 4;
            // A truncated tail means the host framing and this reader disagree;
            // dropping the remainder is safer than handing a partial packet to
            // the protocol decoder, which would desynchronise the connection.
            if (length < 0 || offset + length > data.length) {
                BrowserGpu.reportProgress("worker-client:truncated-batch length=" + length
                        + " remaining=" + (data.length - offset));
                break;
            }
            handler.accept(java.util.Arrays.copyOfRange(data, offset, offset + length));
            offset += length;
        }
    }

    @JS.Coerce
    @JS(value = "return globalThis.mcWebServer.drainPackets64();", args = {})
    private static native String drainPackets64();

    /*
     * Raw path. Every @JS.Coerce crossing boxes its values in a Proxy that Web
     * Image tracks in a WeakMap; V8 traces those ephemerons in a slow linear
     * pass during major GC, which is where the 0.7-1.6 s main-thread freezes
     * on the target Chromebook come from. These two raw calls move a frame's
     * packets with only primitives and an opaque int[] crossing the boundary.
     * A raw import cannot return a value, so the length comes back through an
     * export. -1 means an older host without drainPacketsInto().
     */
    private static int rawInboundLength;

    @WasmExport(value = "mcweb.client.inboundLength", comment = "Receive the queued inbound byte count")
    public static void setInboundLength(int length) {
        rawInboundLength = length;
    }

    @JSRawCall
    @JS(value = "const s = globalThis.mcWebServer;"
            + "getExport('mcweb.client.inboundLength')("
            + "s && typeof s.drainPacketsInto === 'function' ? s.inboundLength() | 0 : -1);",
            args = {})
    private static native void queryInboundLength();

    /*
     * Build 19: 32 words per crossing instead of one. The host fills the
     * target through this export (a frame's chunk packets used to take one
     * JS-to-Wasm call per 4 bytes). The target is sized to whole 32-word
     * blocks, so every call can write all 32. Hosts without
     * drainPacketsPut32, or ?mcweb_put32_in=0, use the per-word path.
     */
    private static int[] put32Target;

    @WasmExport(value = "mcweb.client.put32", comment = "Write 32 inbound packet words")
    public static void put32(int at, int a0, int a1, int a2, int a3, int a4, int a5, int a6, int a7, int a8, int a9, int a10, int a11, int a12, int a13, int a14, int a15, int a16, int a17, int a18, int a19, int a20, int a21, int a22, int a23, int a24, int a25, int a26, int a27, int a28, int a29, int a30, int a31) {
        int[] w = put32Target;
        w[at + 0] = a0;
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
    @JS(value = "const s = globalThis.mcWebServer;"
            + " if (typeof s.drainPacketsPut32 === 'function') s.drainPacketsPut32(getExport('mcweb.client.put32'));"
            + " else s.drainPacketsInto(words, getExport('array.int.write'));",
            args = {"words"})
    private static native void drainPacketsInto(int[] words);

    /** Returns the framed batch, an empty array when idle, or null to use Base64. */
    private static byte[] drainRaw() {
        rawInboundLength = -1;
        queryInboundLength();
        int length = rawInboundLength;
        if (length < 0) {
            return null;
        }
        if (length == 0) {
            return new byte[0];
        }
        int[] words = new int[((length + 127) >>> 7) << 5];
        put32Target = words;
        drainPacketsInto(words);
        put32Target = null;
        byte[] data = new byte[length];
        for (int i = 0; i < length; i++) {
            data[i] = (byte) (words[i >>> 2] >>> (24 - ((i & 3) << 3)));
        }
        return data;
    }

    @FunctionalInterface
    public interface PacketHandler {
        void accept(byte[] data);
    }
}
