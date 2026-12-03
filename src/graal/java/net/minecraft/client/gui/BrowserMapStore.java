package net.minecraft.client.gui;

import dev.mcweb.graal.BrowserMinecraftMain;
import dev.mcweb.graal.BrowserPersistentStorage;
import dev.mcweb.graal.BrowserWorkerClientCompat;
import it.unimi.dsi.fastutil.ints.Int2IntOpenHashMap;
import it.unimi.dsi.fastutil.longs.Long2LongOpenHashMap;
import it.unimi.dsi.fastutil.longs.Long2ObjectOpenHashMap;
import it.unimi.dsi.fastutil.longs.LongIterator;
import it.unimi.dsi.fastutil.longs.LongOpenHashSet;
import it.unimi.dsi.fastutil.objects.ObjectIterator;
import java.io.IOException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.client.BrowserMods;
import net.minecraft.client.Minecraft;
import net.minecraft.client.color.block.BlockTintSource;
import net.minecraft.client.gui.screens.PauseScreen;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.util.Mth;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.material.MapColor;

/**
 * The explored map behind the minimap and the world map (MC-Web mods).
 *
 * <p>The world is cut into tiles of 256x256 blocks. Each block keeps a palette
 * index (its colour: the vanilla map colour, or the biome tint for grass,
 * leaves and water) and a shade level (relief, lit from the north-west), so
 * hills read at a glance. Loaded chunks are scanned one or two per tick,
 * nearest first; nearby chunks are rescanned every few seconds so building and
 * digging show up. Chunks seen before stay on the map after they unload.</p>
 *
 * <p>With the world map on, tiles are saved under
 * {@code mcweb-map/<world>/<dimension>/} and handed to the page's storage as
 * they are written (BrowserPersistentStorage.storeClientFile), so the map
 * survives reloads: one changed tile every 2 seconds, all of them when the
 * game pauses and when the world or dimension changes. Singleplayer worlds
 * are keyed by their save folder, servers by their address.</p>
 *
 * <p>Build 27 (lag reports on build 26): the budget is one chunk a tick on
 * weak devices and two elsewhere (was four), the ring search runs only when
 * the player changes chunk or there is more to scan, the nearby refresh runs
 * every third tick, and saves are spread out instead of writing every changed
 * tile at once every 30 seconds.</p>
 *
 * <p>In dimensions with a ceiling (the Nether) the tiles hold the floor of
 * the layer the player is in, not the roof.</p>
 */
public final class BrowserMapStore {
    public static final int TILE_SHIFT = 8;
    public static final int TILE = 1 << TILE_SHIFT;
    private static final int MAGIC = 0x4D43574D;
    private static final int VERSION = 1;
    private static final int MAX_IN_MEMORY = 24;
    private static final int MAX_ON_DISK = 300;
    /** Ticks between single-tile saves while playing (build 27; was every changed tile every 600). */
    private static final int SAVE_EVERY = 40;
    private static final int STALE_TICKS = 6000;
    private static final int REFRESH_TICKS = 100;
    private static final int REFRESH_RADIUS = 3;
    private static final int MAX_RADIUS = 16;
    /** Ticks between rescans of the oldest nearby chunk. */
    private static final int REFRESH_EVERY = 3;
    private static final int CAVE_SCAN_UP = 3;
    private static final int CAVE_SCAN_DOWN = 32;
    static final int VOID = 0xFF0B0B12;
    static final int ROCK = 0xFF161616;
    /** Brightness x256 per shade level (index: the signed level & 15). */
    private static final int[] SHADE = new int[16];

    static {
        for (int s = -8; s < 8; s++) {
            SHADE[s & 15] = Math.round(256.0F * (1.0F + Mth.clamp(s * 0.07F, -0.35F, 0.25F)));
        }
    }

    public static final class Tile {
        public final int tx;
        public final int tz;
        final byte[] idx = new byte[TILE * TILE];
        final byte[] shade = new byte[TILE * TILE];
        final int[] palette = new int[256];
        final Int2IntOpenHashMap lookup = new Int2IntOpenHashMap();
        int paletteSize = 1;
        /** Bumped on every change, so screens know to refresh their textures. */
        public int version;
        boolean dirty;
        boolean changed;
        long usedTick;

        Tile(final int tx, final int tz) {
            this.tx = tx;
            this.tz = tz;
            this.lookup.defaultReturnValue(-1);
        }

        /** ARGB of a block (tile-local coordinates), or 0 when it was never seen. */
        public int color(final int lx, final int lz) {
            int i = lz << TILE_SHIFT | lx;
            int p = this.idx[i] & 0xFF;
            return p == 0 ? 0 : shaded(this.palette[p], this.shade[i]);
        }

        void set(final int lx, final int lz, final int argb, final int shadeLevel) {
            int i = lz << TILE_SHIFT | lx;
            byte p = (byte) this.paletteIndex(argb);
            byte s = (byte) (shadeLevel & 15);
            if (this.idx[i] != p || this.shade[i] != s) {
                this.idx[i] = p;
                this.shade[i] = s;
                this.changed = true;
            }
        }

        private int paletteIndex(final int argb) {
            int key = rgb565(argb);
            int p = this.lookup.get(key);
            if (p >= 0) {
                return p;
            }
            if (this.paletteSize < 256) {
                p = this.paletteSize++;
                this.palette[p] = expand565(key);
                this.lookup.put(key, p);
                return p;
            }
            // Full (255 colours in one tile is rare): the nearest one.
            int c = expand565(key);
            int best = 1;
            int bestDistance = Integer.MAX_VALUE;
            for (int q = 1; q < 256; q++) {
                int o = this.palette[q];
                int dr = (o >> 16 & 255) - (c >> 16 & 255);
                int dg = (o >> 8 & 255) - (c >> 8 & 255);
                int db = (o & 255) - (c & 255);
                int distance = dr * dr + dg * dg + db * db;
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = q;
                }
            }
            this.lookup.put(key, best);
            return best;
        }
    }

    private static final Long2ObjectOpenHashMap<Tile> TILES = new Long2ObjectOpenHashMap<>();
    private static final LongOpenHashSet ON_DISK = new LongOpenHashSet();
    /** Chunk → (tick << 8 | band) of its last scan. */
    private static final Long2LongOpenHashMap SCANNED = new Long2LongOpenHashMap();
    private static ClientLevel contextLevel;
    private static String worldKey;
    private static Path dimensionDir;
    private static boolean diskListed;
    private static boolean pauseSaved;
    private static boolean caveDimension;
    private static long tick;
    private static int epoch;
    private static int changes;

    static {
        SCANNED.defaultReturnValue(-1L);
    }

    private BrowserMapStore() {
    }

    // ---- Colours ----------------------------------------------------------------

    static int rgb565(final int argb) {
        return (argb >> 19 & 31) << 11 | (argb >> 10 & 63) << 5 | (argb >> 3 & 31);
    }

    static int expand565(final int c) {
        int r = (c >> 11 & 31) * 255 / 31;
        int g = (c >> 5 & 63) * 255 / 63;
        int b = (c & 31) * 255 / 31;
        return 0xFF000000 | r << 16 | g << 8 | b;
    }

    static int shaded(final int argb, final int level) {
        int f = SHADE[level & 15];
        if (f == 256) {
            return argb;
        }
        int r = Math.min(255, (argb >> 16 & 255) * f >> 8);
        int g = Math.min(255, (argb >> 8 & 255) * f >> 8);
        int b = Math.min(255, (argb & 255) * f >> 8);
        return 0xFF000000 | r << 16 | g << 8 | b;
    }

    static int scale(final int argb, final float f) {
        int r = Math.min(255, (int) ((argb >> 16 & 255) * f));
        int g = Math.min(255, (int) ((argb >> 8 & 255) * f));
        int b = Math.min(255, (int) ((argb & 255) * f));
        return 0xFF000000 | r << 16 | g << 8 | b;
    }

    // ---- Queries (screens and the minimap) ----------------------------------------

    /** Changes whenever the world or dimension does; textures made before are stale. */
    public static int epoch() {
        return epoch;
    }

    /** Changes whenever any tile does. */
    public static int changes() {
        return changes;
    }

    public static boolean caveDimension() {
        return caveDimension;
    }

    static long tileKey(final int tx, final int tz) {
        return (long) tx << 32 | tz & 0xFFFFFFFFL;
    }

    /** A tile that is in memory, or null. */
    public static Tile tile(final int tx, final int tz) {
        Tile tile = TILES.get(tileKey(tx, tz));
        if (tile != null) {
            tile.usedTick = tick;
        }
        return tile;
    }

    /** A tile that is in memory, or null, without counting as a use (the world map only reads its version). */
    public static Tile peek(final int tx, final int tz) {
        return TILES.get(tileKey(tx, tz));
    }

    /** True when the tile is in memory or saved. */
    public static boolean known(final int tx, final int tz) {
        long key = tileKey(tx, tz);
        return TILES.containsKey(key) || ON_DISK.contains(key);
    }

    /** A tile from memory, or read from disk (a few ms: callers limit how many per frame). */
    public static Tile load(final int tx, final int tz) {
        Tile tile = tile(tx, tz);
        if (tile != null || dimensionDir == null || !ON_DISK.contains(tileKey(tx, tz))) {
            return tile;
        }
        tile = read(tx, tz);
        if (tile == null) {
            ON_DISK.remove(tileKey(tx, tz));
            return null;
        }
        tile.usedTick = tick;
        TILES.put(tileKey(tx, tz), tile);
        evict();
        return tile;
    }

    static Path worldDir() {
        return Minecraft.getInstance().gameDirectory.toPath().resolve("mcweb-map").resolve(worldKey);
    }

    // ---- Tick ------------------------------------------------------------------------

    /** Every client tick, paused or not (pausing saves). */
    public static void tick(final Minecraft minecraft, final boolean paused) {
        tick++;
        ClientLevel level = minecraft.level;
        if (level != contextLevel) {
            switchContext(minecraft, level);
        }
        LocalPlayer player = minecraft.player;
        if (level == null || player == null) {
            return;
        }
        boolean saving = BrowserMods.WORLD_MAP.get();
        if (paused || minecraft.gui.screen() instanceof PauseScreen) {
            if (!pauseSaved && saving) {
                pauseSaved = true;
                saveDirty(Integer.MAX_VALUE);
            }
            return;
        }
        pauseSaved = false;
        if (saving && !diskListed) {
            // Just switched on: what was scanned without the saved map would overwrite it.
            TILES.clear();
            SCANNED.clear();
            ringX = Integer.MIN_VALUE;
            changes++;
            listDisk();
        }
        if (!saving && !BrowserMods.MINIMAP.get()) {
            return;
        }
        // Chunks past the render distance are never loaded.
        int loaded = minecraft.options.getEffectiveRenderDistance() + 1;
        scan(minecraft, level, player, Math.min(saving ? MAX_RADIUS : BrowserMinimap.scanRadius(), loaded));
        if (saving && tick % SAVE_EVERY == 0) {
            saveDirty(1);
        }
        if (tick % 100 == 0) {
            evict();
        }
    }

    private static void switchContext(final Minecraft minecraft, final ClientLevel level) {
        if (BrowserMods.WORLD_MAP.get()) {
            saveDirty(Integer.MAX_VALUE);
        }
        TILES.clear();
        ON_DISK.clear();
        SCANNED.clear();
        ringX = Integer.MIN_VALUE;
        diskListed = false;
        epoch++;
        changes++;
        contextLevel = level;
        if (level == null) {
            dimensionDir = null;
            return;
        }
        caveDimension = level.dimensionType().hasCeiling();
        String key = computeWorldKey(minecraft);
        if (!key.equals(worldKey)) {
            worldKey = key;
            BrowserWaypoints.load(worldDir());
        }
        dimensionDir = worldDir().resolve(sanitize(level.dimension().identifier().toString()));
    }

    private static String computeWorldKey(final Minecraft minecraft) {
        String levelId = BrowserWorkerClientCompat.currentLevelId();
        if (levelId != null && minecraft.isLocalServer()) {
            return sanitize("sp_" + levelId);
        }
        ServerData server = minecraft.getCurrentServer();
        return server != null ? sanitize("mp_" + server.ip) : "world";
    }

    static String sanitize(final String name) {
        StringBuilder out = new StringBuilder(Math.min(name.length(), 80));
        for (int i = 0; i < name.length() && out.length() < 80; i++) {
            char c = name.charAt(i);
            out.append(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '-' || c == '.' ? c : '_');
        }
        return out.toString();
    }

    // ---- Scanning ----------------------------------------------------------------------

    private static long chunkKey(final int cx, final int cz) {
        return (long) cx << 32 | cz & 0xFFFFFFFFL;
    }

    // The last ring search: where, and when to search again without moving.
    private static int ringX = Integer.MIN_VALUE;
    private static int ringZ;
    private static int ringBand;
    private static int ringRadius;
    private static long ringAgain;

    private static void scan(final Minecraft minecraft, final ClientLevel level, final LocalPlayer player, final int radius) {
        int pcx = player.getBlockX() >> 4;
        int pcz = player.getBlockZ() >> 4;
        int playerY = player.getBlockY();
        int band = caveDimension ? playerY >> 3 & 0xFF : 0;
        if (pcx != ringX || pcz != ringZ || band != ringBand || radius != ringRadius || tick >= ringAgain) {
            ringX = pcx;
            ringZ = pcz;
            ringBand = band;
            ringRadius = radius;
            // Out of budget: more to scan next tick. Otherwise a second later,
            // for chunks that load meanwhile and ones that go stale.
            ringAgain = scanRing(minecraft, level, pcx, pcz, playerY, band, radius) ? tick : tick + 20;
        }
        if (tick % REFRESH_EVERY == 0) {
            refreshOldest(minecraft, level, pcx, pcz, playerY, band);
        }
        if (SCANNED.size() > 20000) {
            int keep = radius + 8;
            for (LongIterator it = SCANNED.keySet().iterator(); it.hasNext(); ) {
                long key = it.nextLong();
                if (Math.abs((int) (key >> 32) - pcx) > keep || Math.abs((int) key - pcz) > keep) {
                    it.remove();
                }
            }
        }
    }

    /** Scans missing, stale or other-layer chunks, nearest ring first; true when the budget ran out. */
    private static boolean scanRing(final Minecraft minecraft, final ClientLevel level, final int pcx, final int pcz,
                                    final int playerY, final int band, final int radius) {
        int budget = BrowserMinecraftMain.lowEnd() ? 1 : 2;
        for (int ring = 0; ring <= radius && budget > 0; ring++) {
            for (int dx = -ring; dx <= ring && budget > 0; dx++) {
                // Inside the ring only its top and bottom rows.
                int step = Math.abs(dx) == ring ? 1 : ring * 2;
                for (int dz = -ring; dz <= ring && budget > 0; dz += step) {
                    long previous = SCANNED.get(chunkKey(pcx + dx, pcz + dz));
                    if (previous != -1L && (previous & 0xFF) == band && tick - (previous >>> 8) < STALE_TICKS) {
                        continue;
                    }
                    if (scanChunk(minecraft, level, pcx + dx, pcz + dz, playerY, band)) {
                        budget--;
                    }
                }
            }
        }
        return budget == 0;
    }

    /** The oldest scan close by, so changes show up within seconds. */
    private static void refreshOldest(final Minecraft minecraft, final ClientLevel level, final int pcx, final int pcz,
                                      final int playerY, final int band) {
        long oldest = Long.MAX_VALUE;
        int ox = 0;
        int oz = 0;
        for (int dx = -REFRESH_RADIUS; dx <= REFRESH_RADIUS; dx++) {
            for (int dz = -REFRESH_RADIUS; dz <= REFRESH_RADIUS; dz++) {
                long previous = SCANNED.get(chunkKey(pcx + dx, pcz + dz));
                if (previous != -1L && previous >>> 8 < oldest) {
                    oldest = previous >>> 8;
                    ox = pcx + dx;
                    oz = pcz + dz;
                }
            }
        }
        if (oldest != Long.MAX_VALUE && tick - oldest > REFRESH_TICKS) {
            scanChunk(minecraft, level, ox, oz, playerY, band);
        }
    }

    private static boolean scanChunk(final Minecraft minecraft, final ClientLevel level, final int cx, final int cz,
                                     final int playerY, final int band) {
        LevelChunk chunk = level.getChunkSource().getChunk(cx, cz, ChunkStatus.FULL, false);
        if (chunk == null) {
            return false;
        }
        SCANNED.put(chunkKey(cx, cz), tick << 8 | band);
        int tx = cx >> 4;
        int tz = cz >> 4;
        Tile tile = load(tx, tz);
        if (tile == null) {
            tile = new Tile(tx, tz);
            tile.usedTick = tick;
            TILES.put(tileKey(tx, tz), tile);
            evict();
        }
        tile.changed = false;
        int lx0 = (cx & 15) << 4;
        int lz0 = (cz & 15) << 4;
        BlockPos.MutableBlockPos pos = new BlockPos.MutableBlockPos();
        if (caveDimension) {
            scanLayer(level, chunk, tile, pos, cx, cz, lx0, lz0, playerY);
        } else {
            scanSurface(minecraft, level, chunk, tile, pos, cx, cz, lx0, lz0);
        }
        if (tile.changed) {
            tile.version++;
            tile.dirty = true;
            changes++;
        }
        return true;
    }

    private static void scanSurface(final Minecraft minecraft, final ClientLevel level, final LevelChunk chunk, final Tile tile,
                                    final BlockPos.MutableBlockPos pos, final int cx, final int cz, final int lx0, final int lz0) {
        int minY = level.getMinY();
        LevelChunk north = level.getChunkSource().getChunk(cx, cz - 1, ChunkStatus.FULL, false);
        LevelChunk west = level.getChunkSource().getChunk(cx - 1, cz, ChunkStatus.FULL, false);
        for (int z = 0; z < 16; z++) {
            for (int x = 0; x < 16; x++) {
                int wx = (cx << 4) + x;
                int wz = (cz << 4) + z;
                int y = chunk.getHeight(Heightmap.Types.WORLD_SURFACE, x, z);
                BlockState state = chunk.getBlockState(pos.set(wx, y, wz));
                MapColor mapColor = state.getMapColor(level, pos);
                while (mapColor == MapColor.NONE && y > minY) {
                    y--;
                    state = chunk.getBlockState(pos.set(wx, y, wz));
                    mapColor = state.getMapColor(level, pos);
                }
                int color;
                int shade = 0;
                if (mapColor == MapColor.NONE) {
                    color = VOID;
                } else if (!state.getFluidState().isEmpty()) {
                    color = tinted(minecraft, level, state, mapColor, pos);
                    int depth = 0;
                    int dy = y - 1;
                    while (dy > minY && depth < 12 && !chunk.getBlockState(pos.set(wx, dy, wz)).getFluidState().isEmpty()) {
                        dy--;
                        depth++;
                    }
                    color = scale(color, depth < 2 ? 1.0F : depth < 5 ? 0.88F : depth < 9 ? 0.76F : 0.64F);
                } else {
                    color = tinted(minecraft, level, state, mapColor, pos);
                    int h = chunk.getHeight(Heightmap.Types.MOTION_BLOCKING, x, z);
                    int hn = z > 0 ? chunk.getHeight(Heightmap.Types.MOTION_BLOCKING, x, z - 1)
                            : north != null ? north.getHeight(Heightmap.Types.MOTION_BLOCKING, x, 15) : h;
                    int hw = x > 0 ? chunk.getHeight(Heightmap.Types.MOTION_BLOCKING, x - 1, z)
                            : west != null ? west.getHeight(Heightmap.Types.MOTION_BLOCKING, 15, z) : h;
                    shade = Mth.clamp(Math.round((h - hn) + 0.5F * (h - hw)), -6, 5);
                }
                tile.set(lx0 + x, lz0 + z, color, shade);
            }
        }
    }

    /** Ceiling dimensions: the first floor at or below the player's layer, darker the deeper it is. */
    private static void scanLayer(final ClientLevel level, final LevelChunk chunk, final Tile tile, final BlockPos.MutableBlockPos pos,
                                  final int cx, final int cz, final int lx0, final int lz0, final int playerY) {
        int top = playerY + CAVE_SCAN_UP;
        int bottom = Math.max(playerY - CAVE_SCAN_DOWN, level.getMinY());
        int[] floors = new int[256];
        for (int z = 0; z < 16; z++) {
            for (int x = 0; x < 16; x++) {
                int wx = (cx << 4) + x;
                int wz = (cz << 4) + z;
                int color = ROCK;
                int floor = Integer.MIN_VALUE;
                boolean open = false;
                for (int y = top; y >= bottom; y--) {
                    BlockState state = chunk.getBlockState(pos.set(wx, y, wz));
                    MapColor mapColor = state.isAir() ? MapColor.NONE : state.getMapColor(level, pos);
                    if (mapColor == MapColor.NONE) {
                        open = true;
                        continue;
                    }
                    if (open || !state.getFluidState().isEmpty()) {
                        int depth = playerY - y;
                        float f = depth <= 1 ? 1.0F : depth <= 6 ? 0.86F : depth <= 14 ? 0.7F : 0.55F;
                        color = scale(0xFF000000 | mapColor.col, f);
                        floor = y;
                        break;
                    }
                }
                floors[z << 4 | x] = floor;
                int shade = 0;
                if (floor != Integer.MIN_VALUE) {
                    int fn = z > 0 ? floors[z - 1 << 4 | x] : floor;
                    int fw = x > 0 ? floors[z << 4 | x - 1] : floor;
                    fn = fn == Integer.MIN_VALUE ? floor : fn;
                    fw = fw == Integer.MIN_VALUE ? floor : fw;
                    shade = Mth.clamp(Math.round((floor - fn) + 0.5F * (floor - fw)), -6, 5);
                }
                tile.set(lx0 + x, lz0 + z, color, shade);
            }
        }
    }

    /** The map colour, or the biome tint for grass, leaves, water and the like (darkened toward the texture's average). */
    private static int tinted(final Minecraft minecraft, final ClientLevel level, final BlockState state, final MapColor mapColor,
                              final BlockPos pos) {
        BlockTintSource source = minecraft.getBlockColors().getTintSource(state, 0);
        if (source != null) {
            int tint = source.colorInWorld(state, level, pos);
            if (tint != -1) {
                return scale(tint, mapColor == MapColor.GRASS ? 0.82F : mapColor == MapColor.WATER ? 0.86F : 0.68F);
            }
        }
        return 0xFF000000 | mapColor.col;
    }

    // ---- Memory and disk ------------------------------------------------------------------

    private static void evict() {
        while (TILES.size() > MAX_IN_MEMORY) {
            Tile oldest = null;
            for (Tile tile : TILES.values()) {
                if (tile.usedTick < tick && (oldest == null || tile.usedTick < oldest.usedTick)) {
                    oldest = tile;
                }
            }
            if (oldest == null) {
                // All in use this tick (a zoomed-out world map): over the cap until the next one.
                return;
            }
            if (oldest.dirty && BrowserMods.WORLD_MAP.get()) {
                write(oldest);
            }
            TILES.remove(tileKey(oldest.tx, oldest.tz));
        }
    }

    /** Saves up to {@code max} changed tiles. */
    public static void saveDirty(final int max) {
        if (dimensionDir == null) {
            return;
        }
        int saved = 0;
        for (ObjectIterator<Tile> it = TILES.values().iterator(); it.hasNext() && saved < max; ) {
            Tile tile = it.next();
            if (tile.dirty) {
                write(tile);
                saved++;
            }
        }
        if (saved > 0 && ON_DISK.size() > MAX_ON_DISK) {
            trimDisk();
        }
    }

    private static void listDisk() {
        diskListed = true;
        if (dimensionDir == null || !Files.isDirectory(dimensionDir)) {
            return;
        }
        try (DirectoryStream<Path> stream = Files.newDirectoryStream(dimensionDir)) {
            for (Path file : stream) {
                String name = file.getFileName().toString();
                if (!name.startsWith("t_") || !name.endsWith(".bin")) {
                    continue;
                }
                String[] parts = name.substring(2, name.length() - 4).split("_");
                if (parts.length == 2) {
                    try {
                        ON_DISK.add(tileKey(Integer.parseInt(parts[0]), Integer.parseInt(parts[1])));
                    } catch (NumberFormatException ignored) {
                        // Not ours.
                    }
                }
            }
        } catch (IOException | RuntimeException ignored) {
            // An unreadable folder only means no saved map.
        }
    }

    private static Path file(final int tx, final int tz) {
        return dimensionDir.resolve("t_" + tx + "_" + tz + ".bin");
    }

    private static Tile read(final int tx, final int tz) {
        try {
            byte[] data = Files.readAllBytes(file(tx, tz));
            if (data.length < 8 || readInt(data) != MAGIC || data[4] != VERSION) {
                return null;
            }
            int size = (data[5] & 0xFF) | (data[6] & 0xFF) << 8;
            if (size < 1 || size > 256 || data.length < 7 + (size - 1) * 2) {
                return null;
            }
            Tile tile = new Tile(tx, tz);
            tile.paletteSize = size;
            int offset = 7;
            for (int p = 1; p < size; p++) {
                int key = (data[offset] & 0xFF) | (data[offset + 1] & 0xFF) << 8;
                offset += 2;
                tile.palette[p] = expand565(key);
                tile.lookup.put(key, p);
            }
            if (!BrowserMapCodec.decode(data, offset, tile.idx, tile.shade)) {
                return null;
            }
            for (byte b : tile.idx) {
                if ((b & 0xFF) >= size) {
                    return null;
                }
            }
            return tile;
        } catch (IOException | RuntimeException failure) {
            return null;
        }
    }

    private static int readInt(final byte[] data) {
        return (data[0] & 0xFF) << 24 | (data[1] & 0xFF) << 16 | (data[2] & 0xFF) << 8 | data[3] & 0xFF;
    }

    private static void write(final Tile tile) {
        tile.dirty = false;
        if (dimensionDir == null) {
            return;
        }
        byte[] head = new byte[7 + 255 * 2];
        head[0] = (byte) (MAGIC >>> 24);
        head[1] = (byte) (MAGIC >>> 16);
        head[2] = (byte) (MAGIC >>> 8);
        head[3] = (byte) MAGIC;
        head[4] = VERSION;
        head[5] = (byte) tile.paletteSize;
        head[6] = (byte) (tile.paletteSize >> 8);
        int offset = 7;
        for (int p = 1; p < tile.paletteSize; p++) {
            int key = rgb565(tile.palette[p]);
            head[offset++] = (byte) key;
            head[offset++] = (byte) (key >> 8);
        }
        try {
            byte[] data = BrowserMapCodec.encode(head, offset, tile.idx, tile.shade);
            Files.createDirectories(dimensionDir);
            Path path = file(tile.tx, tile.tz);
            Files.write(path, data);
            BrowserPersistentStorage.storeClientFile(path, data);
            ON_DISK.add(tileKey(tile.tx, tile.tz));
        } catch (IOException | RuntimeException ignored) {
            // Out of space or similar: the tile stays in memory for this session.
        }
    }

    /** Keeps the saved map to MAX_ON_DISK tiles per dimension, dropping the farthest from the player. */
    private static void trimDisk() {
        LocalPlayer player = Minecraft.getInstance().player;
        if (player == null) {
            return;
        }
        int ptx = player.getBlockX() >> TILE_SHIFT;
        int ptz = player.getBlockZ() >> TILE_SHIFT;
        List<long[]> byDistance = new ArrayList<>();
        for (LongIterator it = ON_DISK.iterator(); it.hasNext(); ) {
            long key = it.nextLong();
            long dx = (int) (key >> 32) - ptx;
            long dz = (int) key - ptz;
            byDistance.add(new long[]{dx * dx + dz * dz, key});
        }
        byDistance.sort((a, b) -> Long.compare(b[0], a[0]));
        for (int i = 0; i < byDistance.size() - MAX_ON_DISK; i++) {
            long key = byDistance.get(i)[1];
            int tx = (int) (key >> 32);
            int tz = (int) key;
            if (TILES.containsKey(key)) {
                continue;
            }
            try {
                Path path = file(tx, tz);
                if (Files.deleteIfExists(path)) {
                    BrowserPersistentStorage.deleteClientFile(path);
                }
            } catch (IOException ignored) {
                // Try again next save.
            }
            ON_DISK.remove(key);
        }
    }
}
