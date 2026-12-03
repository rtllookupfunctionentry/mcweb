package dev.mcweb.graal;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;

/**
 * Copies a world directory between the client realm and the server Worker.
 *
 * <p>The two realms have separate in-memory filesystems, so a world is only
 * ever a copy on either side. The client ships one at world start
 * ({@link BrowserWorkerClientCompat#beginWorld}); the Worker ships one back
 * when the player leaves, because everything the server writes after world
 * start — region data, player data, the updated {@code level.dat}, and the
 * {@code data/world_gen_settings.dat} that 26.2 moved out of {@code level.dat}
 * — exists only in the Worker's filesystem until then.</p>
 *
 * <p>Losing that write-back is not a partial loss: without
 * {@code data/world_gen_settings.dat} a reopened world has no dimensions, so
 * {@code WorldDimensions.bake} throws {@code IllegalStateException: Overworld
 * settings missing} and Minecraft reports the save as corrupted.</p>
 */
public final class BrowserWorldSnapshot {
    /**
     * Never travels. The lock is held open by whichever realm owns the
     * directory, and copying one across would hand the other realm a lock file
     * describing a session it does not have.
     */
    private static final String SESSION_LOCK = "session.lock";

    private BrowserWorldSnapshot() {
    }

    /**
     * Chunk storage. Everything outside these is small — level.dat, the saved
     * data under {@code data/}, player data, advancements — which is all the
     * client needs to *open* a world; the bulk only carries what was built in it.
     */
    private static final List<String> BULK_DIRECTORIES = List.of("region", "entities", "poi");

    /** Serializes every regular file under {@code root}, sorted for determinism. */
    public static JsonArray captureFiles(Path root) throws IOException {
        return captureFiles(root, true);
    }

    /**
     * @param includeBulk false to skip chunk storage, leaving only the files
     *                    that decide whether the world can be opened at all
     */
    public static JsonArray captureFiles(Path root, boolean includeBulk) throws IOException {
        JsonArray files = new JsonArray();
        if (!Files.isDirectory(root)) {
            return files;
        }
        try (Stream<Path> paths = Files.walk(root)) {
            List<Path> regular = paths.filter(Files::isRegularFile)
                    .sorted(Comparator.comparing(Path::toString))
                    .toList();
            for (Path path : regular) {
                String relative = root.relativize(path).toString().replace('\\', '/');
                if (SESSION_LOCK.equals(relative)) {
                    continue;
                }
                if (!includeBulk && isBulk(relative)) {
                    continue;
                }
                JsonObject file = new JsonObject();
                file.addProperty("path", relative);
                file.addProperty("data",
                        Base64.getEncoder().encodeToString(Files.readAllBytes(path)));
                files.add(file);
            }
        }
        return files;
    }

    private static boolean isBulk(String relative) {
        for (String segment : relative.split("/")) {
            if (BULK_DIRECTORIES.contains(segment)) {
                return true;
            }
        }
        return false;
    }

    /** A whole-world message: {@code {levelId, files:[{path,data}]}}. */
    public static String capture(String levelId, Path root) throws IOException {
        return capture(levelId, root, true);
    }

    public static String capture(String levelId, Path root, boolean includeBulk)
            throws IOException {
        JsonObject snapshot = new JsonObject();
        snapshot.addProperty("levelId", levelId);
        snapshot.add("files", captureFiles(root, includeBulk));
        return snapshot.toString();
    }

    /**
     * Writes a captured file list into {@code root}, replacing existing files.
     *
     * <p>Files absent from the snapshot are left alone rather than deleted: the
     * snapshot is a copy of a live directory, and a delete pass would race the
     * owning realm for no benefit on the paths that matter.</p>
     */
    public static int apply(Path root, JsonArray files) throws IOException {
        // LevelStorageAccess may hand this seam a syntactically non-canonical
        // root (for example, one ending in the ROOT resource's "." component).
        // Comparing a normalized child against that spelling rejects ordinary
        // descendants after an IndexedDB restore as directory escapes. Anchor
        // both creation and containment to the same absolute normalized path.
        Path safeRoot = root.toAbsolutePath().normalize();
        Files.createDirectories(safeRoot);
        int written = 0;
        for (JsonElement element : files) {
            JsonObject file = element.getAsJsonObject();
            String relative = file.get("path").getAsString();
            if (SESSION_LOCK.equals(relative)) {
                continue;
            }
            Path target = safeRoot.resolve(relative).normalize();
            if (!target.startsWith(safeRoot)) {
                throw new IllegalArgumentException("World file escapes its directory: " + relative);
            }
            Path parent = target.getParent();
            if (parent != null) {
                Files.createDirectories(parent);
            }
            Files.write(target, Base64.getDecoder().decode(file.get("data").getAsString()));
            written++;
        }
        return written;
    }

    /**
     * Build 24 snapshot without Base64 or JSON: the same sorted file list as
     * {@link #captureFiles}, each pushed as one raw entry to
     * {@link BrowserBytes#SINK_SNAPSHOT_FILE}. Returns the number of files.
     */
    public static int pushFiles(Path root) throws IOException {
        if (!Files.isDirectory(root)) {
            return 0;
        }
        int count = 0;
        try (Stream<Path> paths = Files.walk(root)) {
            List<Path> regular = paths.filter(Files::isRegularFile)
                    .sorted(Comparator.comparing(Path::toString))
                    .toList();
            for (Path path : regular) {
                String relative = root.relativize(path).toString().replace('\\', '/');
                if (SESSION_LOCK.equals(relative)) {
                    continue;
                }
                BrowserBytes.push(BrowserBytes.SINK_SNAPSHOT_FILE, count,
                        BrowserBytes.entry(relative, Files.readAllBytes(path)));
                count++;
            }
        }
        return count;
    }

    /**
     * Build 24 world open: writes the chunk files (region, entities, poi) the
     * page sent straight to the Worker with the world command, so they never
     * cross the client realm as Base64 JSON. Fails rather than open a world
     * whose chunks did not arrive. Returns the number of files written.
     */
    public static int pullBulk(Path root) throws IOException {
        if (!BrowserBytes.isAvailable()) {
            throw new IOException("World chunk transfer is unavailable in this Worker");
        }
        int count = BrowserBytes.count(BrowserBytes.pull(BrowserBytes.SOURCE_WORLD_BULK, -1));
        if (count < 0) {
            throw new IOException("The page did not send the world's chunk files");
        }
        Path safeRoot = root.toAbsolutePath().normalize();
        Files.createDirectories(safeRoot);
        try {
            for (int i = 0; i < count; i++) {
                byte[] entry = BrowserBytes.pull(BrowserBytes.SOURCE_WORLD_BULK, i);
                if (entry == null || entry.length < 2) {
                    throw new IOException("World chunk file " + i + " of " + count + " is missing");
                }
                String relative = BrowserBytes.entryPath(entry);
                if (SESSION_LOCK.equals(relative) || !isBulk(relative)) {
                    continue;
                }
                Path target = safeRoot.resolve(relative).normalize();
                if (!target.startsWith(safeRoot)) {
                    throw new IllegalArgumentException("World file escapes its directory: " + relative);
                }
                Path parent = target.getParent();
                if (parent != null) {
                    Files.createDirectories(parent);
                }
                int offset = BrowserBytes.entryDataOffset(entry);
                try (java.io.OutputStream out = Files.newOutputStream(target)) {
                    out.write(entry, offset, entry.length - offset);
                }
            }
        } finally {
            BrowserBytes.pull(BrowserBytes.SOURCE_WORLD_BULK, -2);
        }
        return count;
    }
}
