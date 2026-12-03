package dev.mcweb.graal.stb;

import java.io.IOException;

/**
 * Pure-Java GZIP (RFC 1952) reader. Web Image has no native zlib, so
 * {@code GZIPInputStream} cannot run in the browser runtime; this reads the
 * gzip container itself and inflates its DEFLATE body with {@link Inflate}.
 * The trailer's CRC-32 and length are checked, as {@code GZIPInputStream}
 * does ({@code java.util.zip.CRC32} is native too, so it is computed here).
 */
public final class Gzip {
    private static final int FHCRC = 2;
    private static final int FEXTRA = 4;
    private static final int FNAME = 8;
    private static final int FCOMMENT = 16;
    private static final int[] CRC_TABLE = new int[256];

    static {
        for (int n = 0; n < 256; n++) {
            int c = n;
            for (int k = 0; k < 8; k++) {
                c = (c & 1) != 0 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            }
            CRC_TABLE[n] = c;
        }
    }

    private Gzip() {
    }

    /** True when {@code data} starts with the gzip magic bytes. */
    public static boolean isGzip(byte[] data) {
        return data.length >= 2 && (data[0] & 0xFF) == 0x1F && (data[1] & 0xFF) == 0x8B;
    }

    /** The decompressed bytes of a single-member gzip stream. */
    public static byte[] decompress(byte[] data) throws IOException {
        if (data.length < 18 || !isGzip(data)) {
            throw new IOException("Not in GZIP format");
        }
        if ((data[2] & 0xFF) != 8) {
            throw new IOException("Unsupported GZIP compression method " + (data[2] & 0xFF));
        }
        int flags = data[3] & 0xFF;
        int at = 10;
        if ((flags & FEXTRA) != 0) {
            at += 2 + ((data[at] & 0xFF) | (data[at + 1] & 0xFF) << 8);
        }
        if ((flags & FNAME) != 0) {
            at = skipZeroTerminated(data, at);
        }
        if ((flags & FCOMMENT) != 0) {
            at = skipZeroTerminated(data, at);
        }
        if ((flags & FHCRC) != 0) {
            at += 2;
        }
        int end = data.length - 8;
        if (at > end) {
            throw new IOException("GZIP header is truncated");
        }
        int expectedCrc = readIntLe(data, end);
        int expectedSize = readIntLe(data, end + 4);
        byte[] body = java.util.Arrays.copyOfRange(data, at, end);
        byte[] output;
        try {
            // The trailer's length only sizes the first buffer (it grows as needed),
            // so a damaged trailer cannot ask for a huge allocation.
            int initial = expectedSize > 0 && expectedSize <= (64 << 20) ? expectedSize : body.length * 4;
            output = Inflate.decompress(body, initial);
        } catch (RuntimeException failure) {
            throw new IOException("GZIP stream is corrupt: " + failure.getMessage(), failure);
        }
        if (output.length != expectedSize) {
            throw new IOException("GZIP length mismatch (" + output.length + " bytes, trailer says " + expectedSize + ")");
        }
        if (crc32(output) != expectedCrc) {
            throw new IOException("GZIP CRC-32 mismatch");
        }
        return output;
    }

    /** CRC-32 (IEEE 802.3), the one gzip uses. */
    public static int crc32(byte[] data) {
        int c = 0xFFFFFFFF;
        for (byte b : data) {
            c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8);
        }
        return ~c;
    }

    private static int skipZeroTerminated(byte[] data, int at) throws IOException {
        while (at < data.length && data[at] != 0) {
            at++;
        }
        if (at >= data.length) {
            throw new IOException("GZIP header is truncated");
        }
        return at + 1;
    }

    private static int readIntLe(byte[] data, int at) {
        return (data[at] & 0xFF) | (data[at + 1] & 0xFF) << 8 | (data[at + 2] & 0xFF) << 16 | (data[at + 3] & 0xFF) << 24;
    }
}
