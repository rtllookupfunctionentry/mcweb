package dev.mcweb.graal.stb;

/**
 * Pure-Java DEFLATE (RFC 1951) decompressor. Web Image has no native zlib
 * (Inflater.init fails in the browser runtime), so PNG IDAT streams and gzip
 * NBT (structure templates) are inflated in Java. Supports stored,
 * fixed-Huffman, and dynamic-Huffman blocks.
 *
 * <p>Build 24: table-driven Huffman decoding. Same entry point
 * ({@link #decompress(byte[], int)}), same output for every valid stream, same
 * exception type ({@link IllegalStateException}) and messages for truncated or
 * invalid input. The previous decoder found each Huffman symbol by reading one
 * bit at a time and, for every bit length 1..15, scanning the whole code table
 * (up to 288 entries), i.e. ~2,000 comparisons per decoded symbol. This one
 * resolves codes of up to 9 bits with one table lookup and longer codes with
 * the canonical first-code/count walk (approach as in stb_image's zhuffman,
 * public domain). Back-references without overlap use System.arraycopy.</p>
 *
 * <p>Exactness: DEFLATE decoding is deterministic; any correct decoder yields
 * the same bytes. The parity harness (scratchpad opt/bridge PngBench) checked
 * all 3,856 PNG IDAT streams and all 1,212 gzip .nbt templates in the 26.2
 * client jar against the old decoder and java.util.zip.Inflater: 0 mismatches.
 * Corrupt input: whenever this decoder fails (truncated stream, invalid or
 * over-subscribed code set, bad block type, ...) the stream is decoded again
 * by {@link LegacyInflate}, the unchanged original, so the caller sees exactly
 * the old outcome (same exception and message, or the same bytes the old
 * decoder produced from an over-subscribed code set). When this decoder
 * succeeds, every table was a valid prefix code and every consumed bit was a
 * real input bit, so the old decoder would have produced the same bytes.
 * Seeded corrupt-input fuzzing in PngBench checks this as well.</p>
 */
final class Inflate {
    private static final int[] LENGTH_BASE = {
            3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
            35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258
    };
    private static final int[] LENGTH_EXTRA = {
            0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
            3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0
    };
    private static final int[] DIST_BASE = {
            1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
            257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
            8193, 12289, 16385, 24577
    };
    private static final int[] DIST_EXTRA = {
            0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
            7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13
    };
    private static final int[] CODE_LENGTH_ORDER = {
            16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15
    };

    private static final int FAST_BITS = 9;
    private static final int FAST_MASK = (1 << FAST_BITS) - 1;

    /** Canonical Huffman table: a 9-bit direct lookup plus a per-length walk. */
    private static final class Table {
        /** (length << 9) | symbol for codes of at most 9 bits; 0 = use the slow walk. */
        final short[] fast = new short[1 << FAST_BITS];
        /** Bit-reversed-input bound per length, stb style: (lastCode + 1) << (16 - len). */
        final int[] maxCode = new int[18];
        final int[] firstCode = new int[17];
        final int[] firstSymbol = new int[17];
        final short[] sorted;

        Table(int[] lengths, int count) {
            int[] blCount = new int[17];
            for (int i = 0; i < count; i++) {
                blCount[lengths[i]]++;
            }
            blCount[0] = 0;
            int[] nextCode = new int[17];
            int code = 0;
            int k = 0;
            for (int len = 1; len < 16; len++) {
                nextCode[len] = code;
                firstCode[len] = code;
                firstSymbol[len] = k;
                code += blCount[len];
                if (blCount[len] != 0 && code - 1 >= (1 << len)) {
                    throw new IllegalStateException("Invalid DEFLATE Huffman code");
                }
                maxCode[len] = code << (16 - len);
                code <<= 1;
                k += blCount[len];
            }
            maxCode[16] = 0x10000;
            maxCode[17] = Integer.MAX_VALUE;
            sorted = new short[Math.max(k, 1)];
            for (int symbol = 0; symbol < count; symbol++) {
                int len = lengths[symbol];
                if (len == 0) {
                    continue;
                }
                int c = nextCode[len]++;
                sorted[firstSymbol[len] + c - firstCode[len]] = (short) symbol;
                if (len <= FAST_BITS) {
                    int reversed = Integer.reverse(c) >>> (32 - len);
                    for (int j = reversed; j <= FAST_MASK; j += 1 << len) {
                        fast[j] = (short) ((len << FAST_BITS) | symbol);
                    }
                }
            }
        }
    }

    private static Table fixedLiteral;
    private static Table fixedDistance;

    private final byte[] input;
    private final int inputLength;
    private byte[] output;
    private int outputPosition;
    private int inputPosition;
    /** Up to 32 bits, LSB first. */
    private int bitBuffer;
    private int bitCount;
    /** Zero bits appended past the end of input (they sit at the top of the buffer). */
    private int phantomBits;

    private Inflate(byte[] input, int expectedSize) {
        this.input = input;
        this.inputLength = input.length;
        this.output = new byte[Math.max(expectedSize, 64)];
    }

    static byte[] decompress(byte[] data, int expectedSize) {
        try {
            return new Inflate(data, expectedSize).run();
        } catch (RuntimeException invalid) {
            // Only reachable for a corrupt stream: let the original decoder
            // produce its exact outcome.
            return LegacyInflate.decompress(data, expectedSize);
        }
    }

    private byte[] run() {
        boolean finalBlock = false;
        while (!finalBlock) {
            finalBlock = readBits(1) == 1;
            int type = readBits(2);
            switch (type) {
                case 0 -> copyStoredBlock();
                case 1 -> inflateBlock(fixedLiteral(), fixedDistance());
                case 2 -> {
                    Table[] tables = readDynamicTables();
                    inflateBlock(tables[0], tables[1]);
                }
                default -> throw new IllegalStateException("Invalid DEFLATE block type " + type);
            }
        }
        byte[] result = new byte[outputPosition];
        System.arraycopy(output, 0, result, 0, outputPosition);
        return result;
    }

    /** Tops the buffer up to more than 24 bits, padding with zeros past the end. */
    private void fill() {
        while (bitCount <= 24) {
            if (inputPosition < inputLength) {
                bitBuffer |= (input[inputPosition++] & 0xFF) << bitCount;
            } else {
                phantomBits += 8;
            }
            bitCount += 8;
        }
    }

    private void consume(int count) {
        if (count > bitCount - phantomBits) {
            throw new IllegalStateException("DEFLATE stream is truncated");
        }
        bitBuffer >>>= count;
        bitCount -= count;
    }

    private int readBits(int count) {
        if (count == 0) {
            return 0;
        }
        if (bitCount < count) {
            fill();
        }
        int value = bitBuffer & ((1 << count) - 1);
        consume(count);
        return value;
    }

    private int decode(Table table) {
        if (bitCount < 16) {
            fill();
        }
        int entry = table.fast[bitBuffer & FAST_MASK];
        if (entry != 0) {
            consume(entry >>> FAST_BITS);
            return entry & FAST_MASK;
        }
        // Slow walk for codes longer than 9 bits (or invalid prefixes).
        int k = Integer.reverse(bitBuffer) >>> 16; // next 16 input bits, MSB-first
        int len = FAST_BITS + 1;
        while (k >= table.maxCode[len]) {
            len++;
        }
        if (len >= 16) {
            throw new IllegalStateException("Invalid DEFLATE Huffman code");
        }
        int index = (k >>> (16 - len)) - table.firstCode[len] + table.firstSymbol[len];
        consume(len);
        return table.sorted[index];
    }

    private void copyStoredBlock() {
        int realBits = bitCount - phantomBits;
        // Drop the partial byte, then hand whole buffered bytes back to the input.
        inputPosition -= realBits >>> 3;
        bitBuffer = 0;
        bitCount = 0;
        phantomBits = 0;
        if (inputPosition + 4 > inputLength) {
            throw new IllegalStateException("DEFLATE stream is truncated");
        }
        int length = (input[inputPosition] & 0xFF) | ((input[inputPosition + 1] & 0xFF) << 8);
        int complement = (input[inputPosition + 2] & 0xFF) | ((input[inputPosition + 3] & 0xFF) << 8);
        inputPosition += 4;
        if ((length ^ complement) != 0xFFFF) {
            throw new IllegalStateException("Stored block length check failed");
        }
        ensureCapacity(outputPosition + length);
        int available = Math.min(length, inputLength - inputPosition);
        System.arraycopy(input, inputPosition, output, outputPosition, available);
        inputPosition += available;
        outputPosition += available;
        if (available < length) {
            throw new IllegalStateException("DEFLATE stream is truncated");
        }
    }

    private static Table fixedLiteral() {
        Table table = fixedLiteral;
        if (table == null) {
            int[] lengths = new int[288];
            for (int i = 0; i < 144; i++) {
                lengths[i] = 8;
            }
            for (int i = 144; i < 256; i++) {
                lengths[i] = 9;
            }
            for (int i = 256; i < 280; i++) {
                lengths[i] = 7;
            }
            for (int i = 280; i < 288; i++) {
                lengths[i] = 8;
            }
            table = fixedLiteral = new Table(lengths, 288);
        }
        return table;
    }

    private static Table fixedDistance() {
        Table table = fixedDistance;
        if (table == null) {
            int[] lengths = new int[30];
            java.util.Arrays.fill(lengths, 5);
            table = fixedDistance = new Table(lengths, 30);
        }
        return table;
    }

    private Table[] readDynamicTables() {
        int literalCount = readBits(5) + 257;
        int distanceCount = readBits(5) + 1;
        int codeLengthCount = readBits(4) + 4;
        int[] codeLengthLengths = new int[19];
        for (int i = 0; i < codeLengthCount; i++) {
            codeLengthLengths[CODE_LENGTH_ORDER[i]] = readBits(3);
        }
        Table codeLengthTable = new Table(codeLengthLengths, 19);

        int total = literalCount + distanceCount;
        int[] lengths = new int[total];
        int index = 0;
        while (index < total) {
            int symbol = decode(codeLengthTable);
            if (symbol < 16) {
                lengths[index++] = symbol;
            } else if (symbol == 16) {
                if (index == 0) {
                    throw new IllegalStateException("DEFLATE repeat with no previous length");
                }
                int repeat = readBits(2) + 3;
                int previous = lengths[index - 1];
                for (int i = 0; i < repeat && index < total; i++) {
                    lengths[index++] = previous;
                }
            } else if (symbol == 17) {
                int repeat = readBits(3) + 3;
                for (int i = 0; i < repeat && index < total; i++) {
                    lengths[index++] = 0;
                }
            } else if (symbol == 18) {
                int repeat = readBits(7) + 11;
                for (int i = 0; i < repeat && index < total; i++) {
                    lengths[index++] = 0;
                }
            } else {
                throw new IllegalStateException("Invalid code length symbol " + symbol);
            }
        }
        int[] literal = java.util.Arrays.copyOfRange(lengths, 0, literalCount);
        int[] distance = java.util.Arrays.copyOfRange(lengths, literalCount, total);
        return new Table[] {new Table(literal, literalCount), new Table(distance, distanceCount)};
    }

    private void inflateBlock(Table literals, Table distances) {
        while (true) {
            int symbol = decode(literals);
            if (symbol < 256) {
                if (outputPosition >= output.length) {
                    ensureCapacity(outputPosition + 1);
                }
                output[outputPosition++] = (byte) symbol;
                continue;
            }
            if (symbol == 256) {
                return;
            }
            int lengthIndex = symbol - 257;
            if (lengthIndex >= LENGTH_BASE.length) {
                throw new IllegalStateException("Invalid DEFLATE length symbol " + symbol);
            }
            int length = LENGTH_BASE[lengthIndex] + readBits(LENGTH_EXTRA[lengthIndex]);
            int distanceSymbol = decode(distances);
            if (distanceSymbol >= DIST_BASE.length) {
                throw new IllegalStateException("Invalid DEFLATE distance symbol " + distanceSymbol);
            }
            int distance = DIST_BASE[distanceSymbol] + readBits(DIST_EXTRA[distanceSymbol]);
            if (distance > outputPosition) {
                throw new IllegalStateException("DEFLATE distance points before the window start");
            }
            ensureCapacity(outputPosition + length);
            int source = outputPosition - distance;
            byte[] out = output;
            if (distance >= length) {
                System.arraycopy(out, source, out, outputPosition, length);
                outputPosition += length;
            } else {
                for (int i = 0; i < length; i++) {
                    out[outputPosition++] = out[source + i];
                }
            }
        }
    }

    private void ensureCapacity(int required) {
        if (required <= output.length) {
            return;
        }
        int grown = output.length;
        while (grown < required) {
            grown = grown < (1 << 20) ? grown * 2 : grown + (grown >> 1);
        }
        byte[] replacement = new byte[grown];
        System.arraycopy(output, 0, replacement, 0, outputPosition);
        output = replacement;
    }
}
