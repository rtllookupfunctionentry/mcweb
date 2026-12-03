package net.minecraft.client.gui;

import java.util.Arrays;

/**
 * Packs one world-map tile (MC-Web mods) small enough for the synced game
 * folder. The browser image has no zlib, and plain run lengths did badly on
 * shaded terrain, so this is an adaptive binary range coder (LZMA's) with two
 * cheap contexts: a palette index is usually the same as its west or north
 * neighbour, and a shade level follows its neighbours. Typical tiles pack to
 * 5-20 KB instead of 128 KB.
 */
final class BrowserMapCodec {
    private static final int BITS = 11;
    private static final int ONE = 1 << BITS;
    private static final int MOVE = 5;
    private static final int SIZE = BrowserMapStore.TILE * BrowserMapStore.TILE;
    private static final int ROW = BrowserMapStore.TILE;

    // Models, reused (everything runs on the main thread).
    private static final short[] SAME = new short[8];
    private static final short[] BYTES = new short[256 * 256];
    private static final short[] SHADES = new short[256 * 16];

    private BrowserMapCodec() {
    }

    private static void reset() {
        Arrays.fill(SAME, (short) (ONE / 2));
        Arrays.fill(BYTES, (short) (ONE / 2));
        Arrays.fill(SHADES, (short) (ONE / 2));
    }

    /** Appends the coded indices and shades to {@code head} (already written by the caller). */
    static byte[] encode(final byte[] head, final int headLength, final byte[] idx, final byte[] shade) {
        reset();
        Encoder enc = new Encoder(head, headLength);
        boolean lastSame = true;
        for (int i = 0; i < SIZE; i++) {
            int west = west(idx, i);
            int north = i >= ROW ? idx[i - ROW] & 0xFF : west;
            int v = idx[i] & 0xFF;
            int ctx = (north == west ? 1 : 0) | (lastSame ? 2 : 0);
            boolean same = v == west;
            enc.bit(SAME, ctx, same ? 0 : 1);
            if (!same) {
                boolean useNorth = north != west;
                if (useNorth) {
                    enc.bit(SAME, 4 + (lastSame ? 1 : 0), v == north ? 0 : 1);
                }
                if (!useNorth || v != north) {
                    int base = west << 8;
                    int m = 1;
                    for (int b = 7; b >= 0; b--) {
                        int bit = v >>> b & 1;
                        enc.bit(BYTES, base + m, bit);
                        m = m << 1 | bit;
                    }
                }
            }
            lastSame = same;
        }
        for (int i = 0; i < SIZE; i++) {
            int base = shadeContext(shade, i) << 4;
            int v = shade[i] & 15;
            int m = 1;
            for (int b = 3; b >= 0; b--) {
                int bit = v >>> b & 1;
                enc.bit(SHADES, base + m, bit);
                m = m << 1 | bit;
            }
        }
        enc.flush();
        return Arrays.copyOf(enc.out, enc.n);
    }

    /** Fills idx and shade from data[offset..]; false when the data ran out early (a truncated file). */
    static boolean decode(final byte[] data, final int offset, final byte[] idx, final byte[] shade) {
        reset();
        Decoder dec = new Decoder(data, offset);
        boolean lastSame = true;
        for (int i = 0; i < SIZE; i++) {
            int west = west(idx, i);
            int north = i >= ROW ? idx[i - ROW] & 0xFF : west;
            int ctx = (north == west ? 1 : 0) | (lastSame ? 2 : 0);
            int v;
            boolean same = dec.bit(SAME, ctx) == 0;
            if (same) {
                v = west;
            } else {
                boolean useNorth = north != west;
                if (useNorth && dec.bit(SAME, 4 + (lastSame ? 1 : 0)) == 0) {
                    v = north;
                } else {
                    int base = west << 8;
                    int m = 1;
                    for (int b = 0; b < 8; b++) {
                        m = m << 1 | dec.bit(BYTES, base + m);
                    }
                    v = m - 256;
                }
            }
            idx[i] = (byte) v;
            lastSame = same;
        }
        for (int i = 0; i < SIZE; i++) {
            int base = shadeContext(shade, i) << 4;
            int m = 1;
            for (int b = 0; b < 4; b++) {
                m = m << 1 | dec.bit(SHADES, base + m);
            }
            shade[i] = (byte) (m - 16);
        }
        return dec.pos <= data.length + 4;
    }

    private static int west(final byte[] idx, final int i) {
        if ((i & (ROW - 1)) != 0) {
            return idx[i - 1] & 0xFF;
        }
        return i >= ROW ? idx[i - ROW] & 0xFF : 0;
    }

    private static int shadeContext(final byte[] shade, final int i) {
        int west = (i & (ROW - 1)) != 0 ? shade[i - 1] & 15 : 0;
        int north = i >= ROW ? shade[i - ROW] & 15 : 0;
        return north << 4 | west;
    }

    private static final class Encoder {
        byte[] out;
        int n;
        private long low;
        private int range = -1;
        private int cache;
        private long cacheSize = 1;

        Encoder(final byte[] head, final int headLength) {
            this.out = Arrays.copyOf(head, Math.max(headLength + 16384, head.length));
            this.n = headLength;
        }

        void bit(final short[] probs, final int index, final int bit) {
            int p = probs[index];
            int bound = (this.range >>> BITS) * p;
            if (bit == 0) {
                this.range = bound;
                probs[index] = (short) (p + ((ONE - p) >>> MOVE));
            } else {
                this.low += bound & 0xFFFFFFFFL;
                this.range -= bound;
                probs[index] = (short) (p - (p >>> MOVE));
            }
            while ((this.range & 0xFF000000) == 0) {
                this.range <<= 8;
                this.shiftLow();
            }
        }

        private void shiftLow() {
            int high = (int) (this.low >>> 32);
            if (high != 0 || this.low < 0xFF000000L) {
                int temp = this.cache;
                do {
                    this.put(temp + high);
                    temp = 0xFF;
                } while (--this.cacheSize != 0);
                this.cache = (int) this.low >>> 24;
            }
            this.cacheSize++;
            this.low = (this.low & 0xFFFFFFL) << 8;
        }

        private void put(final int b) {
            if (this.n == this.out.length) {
                this.out = Arrays.copyOf(this.out, this.n * 2);
            }
            this.out[this.n++] = (byte) b;
        }

        void flush() {
            for (int i = 0; i < 5; i++) {
                this.shiftLow();
            }
        }
    }

    private static final class Decoder {
        private final byte[] data;
        int pos;
        private int range = -1;
        private int code;

        Decoder(final byte[] data, final int offset) {
            this.data = data;
            this.pos = offset;
            for (int i = 0; i < 5; i++) {
                this.code = this.code << 8 | this.next();
            }
        }

        private int next() {
            return this.pos < this.data.length ? this.data[this.pos++] & 0xFF : (this.pos++ & 0);
        }

        int bit(final short[] probs, final int index) {
            int p = probs[index];
            int bound = (this.range >>> BITS) * p;
            int bit;
            if (Integer.compareUnsigned(this.code, bound) < 0) {
                this.range = bound;
                probs[index] = (short) (p + ((ONE - p) >>> MOVE));
                bit = 0;
            } else {
                this.range -= bound;
                this.code -= bound;
                probs[index] = (short) (p - (p >>> MOVE));
                bit = 1;
            }
            while ((this.range & 0xFF000000) == 0) {
                this.range <<= 8;
                this.code = this.code << 8 | this.next();
            }
            return bit;
        }
    }
}
