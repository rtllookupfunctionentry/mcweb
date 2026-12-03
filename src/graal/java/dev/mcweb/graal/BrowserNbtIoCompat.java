package dev.mcweb.graal;

import dev.mcweb.graal.stb.Gzip;
import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.NbtAccounter;
import net.minecraft.nbt.NbtIo;
import net.minecraft.nbt.StreamTagVisitor;

/**
 * NBT storage for Web Image, whose JDK zlib natives are unavailable.
 *
 * <p>Minecraft's path readers and writers normally wrap NBT in GZIP. Browser
 * worlds instead use the existing uncompressed NBT format; the NBT payload and
 * Mojang serialization logic are unchanged. Compressed NBT read from a stream
 * (the game's own gzipped data) is unpacked by a pure-Java GZIP reader.</p>
 */
public final class BrowserNbtIoCompat {
    private BrowserNbtIoCompat() {
    }

    public static void write(CompoundTag tag, Path path) throws IOException {
        NbtIo.write(tag, path);
    }

    public static CompoundTag read(Path path, NbtAccounter accounter) throws IOException {
        try (DataInputStream input = new DataInputStream(
                new BufferedInputStream(Files.newInputStream(path)))) {
            return NbtIo.read(input, accounter);
        }
    }

    public static void parse(
            Path path,
            StreamTagVisitor visitor,
            NbtAccounter accounter
    ) throws IOException {
        try (DataInputStream input = new DataInputStream(
                new BufferedInputStream(Files.newInputStream(path)))) {
            NbtIo.parse(input, visitor, accounter);
        }
    }

    /**
     * Replaces {@code NbtIo.readCompressed(InputStream, NbtAccounter)}.
     *
     * <p>Unlike the path methods, these streams really are GZIP: structure
     * templates (villages, temples, trial chambers, ancient cities...) are
     * gzipped {@code .nbt} files in the game's data. Vanilla wraps the stream
     * in {@code GZIPInputStream}, whose Inflater has no native zlib here, so
     * every template failed to load and structures were placed empty.</p>
     */
    public static CompoundTag readCompressed(InputStream stream, NbtAccounter accounter) throws IOException {
        try (DataInputStream input = gunzipped(stream)) {
            return NbtIo.read(input, accounter);
        }
    }

    /** Replaces {@code NbtIo.parseCompressed(InputStream, StreamTagVisitor, NbtAccounter)}. */
    public static void parseCompressed(
            InputStream stream,
            StreamTagVisitor visitor,
            NbtAccounter accounter
    ) throws IOException {
        try (DataInputStream input = gunzipped(stream)) {
            NbtIo.parse(input, visitor, accounter);
        }
    }

    private static DataInputStream gunzipped(InputStream stream) throws IOException {
        try (stream) {
            return new DataInputStream(new ByteArrayInputStream(Gzip.decompress(stream.readAllBytes())));
        }
    }
}
