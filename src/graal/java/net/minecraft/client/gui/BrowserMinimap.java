package net.minecraft.client.gui;

import com.mojang.blaze3d.platform.NativeImage;
import it.unimi.dsi.fastutil.longs.Long2ObjectOpenHashMap;
import it.unimi.dsi.fastutil.objects.ObjectIterator;
import java.util.List;
import net.minecraft.client.BrowserMods;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.util.Mth;
import net.minecraft.util.Util;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.MobCategory;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.LightLayer;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.material.MapColor;

/**
 * Minimap (MC-Web mods). Xaero's, JourneyMap and VoxelMap are all rights
 * reserved, and none of them would run here anyway, so this is our own.
 *
 * <p>The surface comes from {@link BrowserMapStore} (biome-tinted colours with
 * relief shading, shared with the world map), so a frame only copies colours
 * into a texture, and only when the view moved, turned or the map changed.
 * Square or round; waypoints sit on it, pinned to the edge when they are
 * farther away.</p>
 *
 * <p>Build 27 (lag reports on build 26): the square north-up map's texture
 * has {@link #PAD} pixels to spare on each side and is drawn shifted by how
 * far the player moved since it was composed, so walking recomposes it every
 * eight pixels instead of every half pixel; map changes recompose at most
 * twice a second. Every element added to the HUD is checked against the ones
 * already there, so the player arrow (13 rectangles) and each entity dot (2)
 * are now one textured quad each, from a small marker texture. Entity dots
 * are refreshed every second tick.</p>
 *
 * <p>Underground in the Overworld, "cave mode" draws the floor of the layer
 * the player is in instead (kept here, not saved). In the Nether the stored
 * map is already that layer.</p>
 */
public final class BrowserMinimap {
    private static final Identifier TEXTURE = Identifier.fromNamespaceAndPath("mcweb", "minimap");
    private static final Identifier MARKERS = Identifier.fromNamespaceAndPath("mcweb", "minimap_markers");
    /** Spare texture pixels on each side of the map, for drawing it shifted. */
    private static final int PAD = 16;
    /** Ticks between recomposes for map changes alone. */
    private static final int MAP_REFRESH_TICKS = 10;
    private static final int MARGIN = 4;
    private static final int EMPTY = 0xFF14161A;
    private static final int FRAME_DARK = 0xFF1E1E1E;
    private static final int FRAME_LIGHT = 0xFF8B8B8B;
    private static final int[] SIZES = {64, 96, 128};
    private static final float[] BLOCKS_PER_PIXEL = {0.5F, 1.0F, 2.0F, 4.0F};
    private static final int MAX_CAVE_CHUNKS = 800;
    private static final int CAVE_SCAN_UP = 3;
    private static final int CAVE_SCAN_DOWN = 24;

    private static final class Entry {
        final int[] colors = new int[256];
        int stamp;
        long computedTick;
        long usedTick;
    }

    // Cave mode (Overworld underground) only.
    private static final Long2ObjectOpenHashMap<Entry> CAVE = new Long2ObjectOpenHashMap<>();
    private static ClientLevel cacheLevel;
    private static int caveChanges;
    private static long tick;

    private static DynamicTexture texture;
    private static int texSize;
    private static DynamicTexture markers;
    private static int composedX = Integer.MIN_VALUE;
    private static int composedZ;
    private static double composedPx;
    private static double composedPz;
    private static float composedYaw;
    private static int composedKey;
    private static int composedChanges;
    private static long composedTick;
    private static float drawU;
    private static float drawV;

    // Tick snapshot of what the frame draws.
    private static int stamp;
    private static boolean caveMode;
    private static final double[] dotX = new double[64];
    private static final double[] dotZ = new double[64];
    private static final int[] dotColor = new int[64];
    private static int dotCount;
    private static String coordsText = "";
    private static int coordsX = Integer.MIN_VALUE;
    private static int coordsY;
    private static int coordsZ;
    private static Component biomeText;
    private static long biomeTick;

    private BrowserMinimap() {
    }

    private static boolean visible(final Minecraft minecraft) {
        return BrowserMods.MINIMAP.get() && minecraft.player != null && minecraft.level != null
                && !minecraft.getDebugOverlay().showDebugScreen();
    }

    private static int size() {
        return SIZES[Mth.clamp(BrowserMods.MINIMAP_SIZE.get(), 0, 2)];
    }

    private static float blocksPerPixel() {
        return BLOCKS_PER_PIXEL[Mth.clamp(BrowserMods.MINIMAP_ZOOM.get(), 0, 3)];
    }

    private static boolean round() {
        return BrowserMods.MINIMAP_SHAPE.get() == 1;
    }

    /** Chunks from the player to the map's farthest corner (what the store scans with the world map off). */
    static int scanRadius() {
        return Mth.ceil(size() * 0.5F * blocksPerPixel() * 1.42F / 16.0F) + 1;
    }

    /** Hud.extractEffects' guiWidth(): with the map in the top right, the effect icons sit left of it. */
    public static int effectsRight(final GuiGraphicsExtractor graphics) {
        Minecraft minecraft = Minecraft.getInstance();
        if (BrowserMods.MINIMAP_POSITION.get() == 0 && visible(minecraft)) {
            return graphics.guiWidth() - size() - MARGIN * 2;
        }
        return graphics.guiWidth();
    }

    // ---- Tick: cave cache and the snapshot ------------------------------------------

    public static void tick(final Minecraft minecraft) {
        tick++;
        LocalPlayer player = minecraft.player;
        ClientLevel level = minecraft.level;
        if (level != cacheLevel) {
            CAVE.clear();
            cacheLevel = level;
            composedX = Integer.MIN_VALUE;
        }
        if (!visible(minecraft)) {
            return;
        }
        BlockPos feet = player.blockPosition();
        caveMode = BrowserMods.MINIMAP_CAVES.get() && !BrowserMapStore.caveDimension() && underground(level, player);
        if (caveMode) {
            tickCave(level, feet);
        }
        if (feet.getX() != coordsX || feet.getY() != coordsY || feet.getZ() != coordsZ) {
            coordsX = feet.getX();
            coordsY = feet.getY();
            coordsZ = feet.getZ();
            coordsText = coordsX + ", " + coordsY + ", " + coordsZ;
        }
        if (BrowserMods.MINIMAP_BIOME.get() && (biomeText == null || tick - biomeTick >= 20)) {
            biomeTick = tick;
            biomeText = level.getBiome(feet).unwrapKey()
                    .map(key -> (Component) Component.translatable(Util.makeDescriptionId("biome", key.identifier())))
                    .orElse(Component.empty());
        }
        if ((tick & 1) == 0) {
            snapshotEntities(level, player, size() * 0.5F * blocksPerPixel() * 1.42F);
        }
    }

    private static void tickCave(final ClientLevel level, final BlockPos feet) {
        stamp = feet.getY() >> 2;
        int radius = scanRadius();
        int pcx = feet.getX() >> 4;
        int pcz = feet.getZ() >> 4;
        // Build 27: a chunk is up to 7k block reads; one a tick on weak devices.
        int budget = dev.mcweb.graal.BrowserMinecraftMain.lowEnd() ? 1 : 2;
        // Missing or other-layer chunks, nearest ring first.
        for (int ring = 0; ring <= radius && budget > 0; ring++) {
            for (int dx = -ring; dx <= ring && budget > 0; dx++) {
                int step = Math.abs(dx) == ring ? 1 : ring * 2;
                for (int dz = -ring; dz <= ring && budget > 0; dz += step) {
                    Entry entry = CAVE.get(key(pcx + dx, pcz + dz));
                    if ((entry == null || entry.stamp != stamp) && computeCave(level, pcx + dx, pcz + dz, feet.getY())) {
                        budget--;
                    }
                }
            }
        }
        // Then the oldest in view, every fourth tick, so digging shows up.
        if (budget > 0 && (tick & 3) == 0) {
            Entry oldest = null;
            int ox = 0;
            int oz = 0;
            for (int dx = -radius; dx <= radius; dx++) {
                for (int dz = -radius; dz <= radius; dz++) {
                    Entry entry = CAVE.get(key(pcx + dx, pcz + dz));
                    if (entry != null && (oldest == null || entry.computedTick < oldest.computedTick)) {
                        oldest = entry;
                        ox = pcx + dx;
                        oz = pcz + dz;
                    }
                }
            }
            if (oldest != null && tick - oldest.computedTick > 40) {
                computeCave(level, ox, oz, feet.getY());
            }
        }
        if (CAVE.size() > MAX_CAVE_CHUNKS) {
            // Drop the quarter that was out of view the longest.
            long[] ages = new long[CAVE.size()];
            int n = 0;
            for (Entry entry : CAVE.values()) {
                ages[n++] = entry.usedTick;
            }
            java.util.Arrays.sort(ages);
            long cutoff = ages[n / 4];
            for (ObjectIterator<Entry> it = CAVE.values().iterator(); it.hasNext(); ) {
                if (it.next().usedTick <= cutoff) {
                    it.remove();
                }
            }
        }
    }

    private static boolean underground(final ClientLevel level, final LocalPlayer player) {
        BlockPos eye = BlockPos.containing(player.getEyePosition());
        if (level.getBrightness(LightLayer.SKY, eye) >= 4) {
            return false;
        }
        LevelChunk chunk = level.getChunkSource().getChunk(eye.getX() >> 4, eye.getZ() >> 4, ChunkStatus.FULL, false);
        return chunk != null && chunk.getHeight(Heightmap.Types.WORLD_SURFACE, eye.getX() & 15, eye.getZ() & 15) > eye.getY() + 3;
    }

    private static long key(final int cx, final int cz) {
        return (long) cx & 0xFFFFFFFFL | ((long) cz & 0xFFFFFFFFL) << 32;
    }

    /** Cave mode: the first floor at or below the player's layer, darker the deeper it is; false when the chunk is not loaded. */
    private static boolean computeCave(final ClientLevel level, final int cx, final int cz, final int playerY) {
        LevelChunk chunk = level.getChunkSource().getChunk(cx, cz, ChunkStatus.FULL, false);
        if (chunk == null) {
            return false;
        }
        long k = key(cx, cz);
        Entry entry = CAVE.get(k);
        if (entry == null) {
            entry = new Entry();
            CAVE.put(k, entry);
        }
        entry.stamp = stamp;
        entry.computedTick = tick;
        entry.usedTick = tick;
        caveChanges++;
        BlockPos.MutableBlockPos pos = new BlockPos.MutableBlockPos();
        int top = playerY + CAVE_SCAN_UP;
        int bottom = Math.max(playerY - CAVE_SCAN_DOWN, level.getMinY());
        for (int z = 0; z < 16; z++) {
            for (int x = 0; x < 16; x++) {
                int wx = (cx << 4) + x;
                int wz = (cz << 4) + z;
                int color = BrowserMapStore.ROCK;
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
                        MapColor.Brightness brightness = depth <= 1 ? MapColor.Brightness.HIGH
                                : depth <= 6 ? MapColor.Brightness.NORMAL : depth <= 14 ? MapColor.Brightness.LOW : MapColor.Brightness.LOWEST;
                        color = mapColor.calculateARGBColor(brightness);
                        break;
                    }
                }
                entry.colors[z << 4 | x] = 0xFF000000 | color;
            }
        }
        return true;
    }

    private static void snapshotEntities(final ClientLevel level, final LocalPlayer player, final float range) {
        dotCount = 0;
        if (!BrowserMods.MINIMAP_ENTITIES.get()) {
            return;
        }
        double rangeSqr = (double) range * range;
        for (Entity entity : level.entitiesForRendering()) {
            if (dotCount == dotX.length) {
                break;
            }
            if (entity == player || entity.isInvisible() || !entity.isAlive()) {
                continue;
            }
            int color;
            if (entity instanceof Player) {
                color = 0xFFFFFFFF;
            } else {
                MobCategory category = entity.getType().getCategory();
                if (category == MobCategory.MONSTER) {
                    color = 0xFFE03C31;
                } else if (category == MobCategory.MISC) {
                    continue;
                } else {
                    color = 0xFF7CD957;
                }
            }
            double dx = entity.getX() - player.getX();
            double dz = entity.getZ() - player.getZ();
            if (dx * dx + dz * dz > rangeSqr || Math.abs(entity.getY() - player.getY()) > 24.0) {
                continue;
            }
            dotX[dotCount] = entity.getX();
            dotZ[dotCount] = entity.getZ();
            dotColor[dotCount++] = color;
        }
    }

    // ---- Frame ----------------------------------------------------------------------

    /** Hud (with the status effects): waypoint markers in the world, then the map, its markers and the text under it. */
    public static void extract(final GuiGraphicsExtractor graphics, final DeltaTracker deltaTracker) {
        Minecraft minecraft = Minecraft.getInstance();
        BrowserWaypoints.extractInWorld(graphics);
        if (!visible(minecraft) || minecraft.level != cacheLevel) {
            return;
        }
        LocalPlayer player = minecraft.player;
        int size = size();
        int x0 = BrowserMods.MINIMAP_POSITION.get() == 0 ? graphics.guiWidth() - size - MARGIN : MARGIN;
        int y0 = MARGIN;
        float partial = deltaTracker.getGameTimeDeltaPartialTick(false);
        boolean rotate = BrowserMods.MINIMAP_ROTATE.get();
        boolean round = round();
        float yaw = player.getViewYRot(partial);
        float bpp = blocksPerPixel();
        double px = Mth.lerp((double) partial, player.xo, player.getX());
        double pz = Mth.lerp((double) partial, player.zo, player.getZ());
        if (!compose(size, bpp, rotate, round, yaw, px, pz)) {
            return;
        }

        if (!round) {
            // Frame: dark outer edge, light inner edge, like a vanilla slot.
            graphics.fill(x0 - 2, y0 - 2, x0 + size + 2, y0 + size + 2, FRAME_DARK);
            graphics.fill(x0 - 1, y0 - 1, x0 + size + 1, y0 + size + 1, FRAME_LIGHT);
        }
        graphics.blit(RenderPipelines.GUI_TEXTURED, TEXTURE, x0, y0, drawU, drawV, size, size, texSize, texSize);

        double sin = Math.sin(Math.toRadians(yaw));
        double cos = Math.cos(Math.toRadians(yaw));
        float half = size * 0.5F;
        float cxs = x0 + half;
        float cys = y0 + half;
        // Dots stay inside the round frame.
        float inner = round ? half - 5.0F : half;
        graphics.enableScissor(x0, y0, x0 + size, y0 + size);
        for (int i = 0; i < dotCount; i++) {
            float[] screen = toScreen(dotX[i] - px, dotZ[i] - pz, bpp, rotate, sin, cos);
            if (round && screen[0] * screen[0] + screen[1] * screen[1] > inner * inner) {
                continue;
            }
            int sx = Math.round(cxs + screen[0]);
            int sy = Math.round(cys + screen[1]);
            // Black-edged dot, tinted: the edge stays black.
            graphics.blit(RenderPipelines.GUI_TEXTURED, MARKERS, sx - 2, sy - 2, 0.0F, 0.0F, 4, 4, 16, 16, dotColor[i]);
        }
        graphics.disableScissor();

        if (BrowserMods.MINIMAP_WAYPOINTS.get()) {
            List<BrowserWaypoints.Waypoint> shown = BrowserWaypoints.shown();
            // Farthest first, so the nearest is drawn on top.
            shown.sort((a, b) -> Double.compare(b.distanceTo(px, b.y, pz), a.distanceTo(px, a.y, pz)));
            float limit = (round ? half - 3.0F : half) - 5.0F;
            for (BrowserWaypoints.Waypoint waypoint : shown) {
                float[] screen = toScreen(waypoint.x + 0.5 - px, waypoint.z + 0.5 - pz, bpp, rotate, sin, cos);
                float[] edge = round ? BrowserWaypoints.clampToCircle(screen[0], screen[1], limit)
                        : BrowserWaypoints.clampToBox(screen[0], screen[1], limit);
                BrowserWaypoints.icon(graphics, minecraft.font, Math.round(cxs + edge[0]), Math.round(cys + edge[1]), waypoint);
            }
        }

        // The player: an arrow pointing where they look (always up on the rotating map).
        graphics.pose().pushMatrix();
        graphics.pose().translate(cxs, cys);
        if (!rotate) {
            graphics.pose().rotate((float) Math.toRadians(yaw + 180.0F));
        }
        // The arrow() shape, drawn once into the marker texture.
        graphics.blit(RenderPipelines.GUI_TEXTURED, MARKERS, -5, -4, 0.0F, 5.0F, 11, 9, 16, 16);
        graphics.pose().popMatrix();

        // North, on the edge.
        float[] north = toScreen(0.0, -1000.0, 1.0F, rotate, sin, cos);
        double len = Math.sqrt(north[0] * north[0] + north[1] * north[1]);
        float nx = (float) (north[0] / len);
        float ny = (float) (north[1] / len);
        float limit = (round ? half - 3.0F : half) - 5.0F;
        float reach = round ? limit : limit / Math.max(Math.abs(nx), Math.abs(ny));
        int nsx = Math.round(cxs + nx * reach);
        int nsy = Math.round(cys + ny * reach);
        if (round) {
            graphics.fill(nsx - 4, nsy - 5, nsx + 5, nsy + 5, 0xC0000000);
        }
        graphics.centeredText(minecraft.font, "N", nsx + 1, nsy - 4, 0xFFFFFFFF);

        int textY = y0 + size + 4;
        if (BrowserMods.MINIMAP_COORDS.get()) {
            graphics.centeredText(minecraft.font, coordsText, Math.round(cxs), textY, 0xFFFFFFFF);
            textY += 10;
        }
        if (BrowserMods.MINIMAP_BIOME.get() && biomeText != null) {
            graphics.centeredText(minecraft.font, biomeText, Math.round(cxs), textY, 0xFFE0E0E0);
        }
    }

    /** The player arrow at the origin, pointing up (shared with the world map). */
    static void arrow(final GuiGraphicsExtractor graphics, final int color) {
        for (int r = 0; r < 7; r++) {
            int w = r / 2 + 1;
            graphics.fill(-w - 1, r - 4, w + 2, r - 2, 0xFF000000);
        }
        for (int r = 0; r < 6; r++) {
            int w = r / 2;
            graphics.fill(-w, r - 3, w + 1, r - 2, color);
        }
    }

    /** World offset from the player → offset from the map's centre, in GUI pixels. */
    private static float[] toScreen(final double dx, final double dz, final float bpp, final boolean rotate, final double sin, final double cos) {
        if (!rotate) {
            return new float[]{(float) (dx / bpp), (float) (dz / bpp)};
        }
        // forward = (-sin, cos), right = (-cos, -sin); up on screen is forward.
        double right = dx * -cos + dz * -sin;
        double forward = dx * -sin + dz * cos;
        return new float[]{(float) (right / bpp), (float) (-forward / bpp)};
    }

    /** Copies map colours into the texture when the view or the map changed; false when there is no texture. */
    private static boolean compose(final int size, final float bpp, final boolean rotate, final boolean round, final float yaw,
                                   final double px, final double pz) {
        Minecraft minecraft = Minecraft.getInstance();
        int needed = size + PAD * 2;
        if (texture == null || texSize != needed) {
            if (texture != null) {
                minecraft.getTextureManager().release(TEXTURE);
            }
            texture = new DynamicTexture(() -> "MC-Web minimap", needed, needed, true);
            minecraft.getTextureManager().register(TEXTURE, texture);
            texSize = needed;
            composedX = Integer.MIN_VALUE;
        }
        if (markers == null) {
            markers = makeMarkers();
            if (markers == null) {
                return false;
            }
            minecraft.getTextureManager().register(MARKERS, markers);
        }
        // The square north-up map scrolls inside its padding; rotating and round
        // ones (the round frame is in the texture) are recomposed every pixel.
        boolean scroll = !rotate && !round;
        double offX = (px - composedPx) / bpp;
        double offZ = (pz - composedPz) / bpp;
        int bx = Mth.floor(px / bpp);
        int bz = Mth.floor(pz / bpp);
        int viewKey = size * 31 + Float.floatToIntBits(bpp) * 7 + (rotate ? 1 : 0) + (round ? 2 : 0) + (caveMode ? 4 : 0);
        int changes = caveMode ? caveChanges : BrowserMapStore.changes();
        boolean stale = composedX == Integer.MIN_VALUE || viewKey != composedKey
                || (scroll ? Math.abs(offX) > PAD / 2.0 || Math.abs(offZ) > PAD / 2.0
                        : bx != composedX || bz != composedZ || rotate && Math.abs(Mth.wrapDegrees(yaw - composedYaw)) > 1.5F)
                || changes != composedChanges && tick - composedTick >= MAP_REFRESH_TICKS;
        if (!stale) {
            drawU = scroll ? PAD + (float) offX : PAD;
            drawV = scroll ? PAD + (float) offZ : PAD;
            return true;
        }
        NativeImage image = texture.getPixels();
        if (image == null) {
            return false;
        }
        composedX = bx;
        composedZ = bz;
        composedPx = px;
        composedPz = pz;
        composedKey = viewKey;
        composedYaw = yaw;
        composedTick = tick;
        composedChanges = changes;
        drawU = PAD;
        drawV = PAD;

        double sin = Math.sin(Math.toRadians(yaw));
        double cos = Math.cos(Math.toRadians(yaw));
        double half = size * 0.5;
        double mid = needed * 0.5;
        long lastKey = Long.MIN_VALUE;
        Entry entry = null;
        BrowserMapStore.Tile tile = null;
        boolean loaded = false;
        // Only the scrolling map draws from its padding.
        int from = scroll ? 0 : PAD;
        int to = scroll ? needed : PAD + size;
        for (int ty = from; ty < to; ty++) {
            for (int tx = from; tx < to; tx++) {
                double sx = (tx + 0.5 - mid) * bpp;
                double sy = (ty + 0.5 - mid) * bpp;
                if (round) {
                    double r = Math.sqrt((tx + 0.5 - mid) * (tx + 0.5 - mid) + (ty + 0.5 - mid) * (ty + 0.5 - mid));
                    if (r > half) {
                        image.setPixel(tx, ty, 0);
                        continue;
                    }
                    if (r > half - 2.0) {
                        image.setPixel(tx, ty, r > half - 1.0 ? FRAME_DARK : FRAME_LIGHT);
                        continue;
                    }
                }
                double wx;
                double wz;
                if (rotate) {
                    // screen right → world (-cos, -sin); screen up → forward (-sin, cos)
                    wx = px + sx * -cos + -sy * -sin;
                    wz = pz + sx * -sin + -sy * cos;
                } else {
                    wx = px + sx;
                    wz = pz + sy;
                }
                int ix = Mth.floor(wx);
                int iz = Mth.floor(wz);
                int color;
                if (caveMode) {
                    long k = key(ix >> 4, iz >> 4);
                    if (k != lastKey) {
                        lastKey = k;
                        entry = CAVE.get(k);
                        if (entry != null) {
                            entry.usedTick = tick;
                        }
                    }
                    color = entry == null ? 0 : entry.colors[(iz & 15) << 4 | (ix & 15)];
                } else {
                    int ttx = ix >> BrowserMapStore.TILE_SHIFT;
                    int ttz = iz >> BrowserMapStore.TILE_SHIFT;
                    long k = (long) ttx << 32 | ttz & 0xFFFFFFFFL;
                    if (k != lastKey) {
                        lastKey = k;
                        tile = BrowserMapStore.tile(ttx, ttz);
                        if (tile == null && !loaded && BrowserMapStore.known(ttx, ttz)) {
                            // A saved tile beyond the scanned area: one read per frame.
                            loaded = true;
                            tile = BrowserMapStore.load(ttx, ttz);
                        }
                    }
                    color = tile == null ? 0 : tile.color(ix & BrowserMapStore.TILE - 1, iz & BrowserMapStore.TILE - 1);
                }
                image.setPixel(tx, ty, color == 0 ? EMPTY : color);
            }
        }
        texture.upload();
        if (loaded) {
            // Another saved tile may still be missing: look again next frame.
            composedX = Integer.MIN_VALUE;
        }
        return true;
    }

    /** 16x16: a 4x4 dot (black edge, white middle) at 0,0 and the player arrow (11x9) at 0,5, as {@link #arrow} draws it. */
    private static DynamicTexture makeMarkers() {
        DynamicTexture made = new DynamicTexture(() -> "MC-Web minimap markers", 16, 16, true);
        NativeImage image = made.getPixels();
        if (image == null) {
            made.close();
            return null;
        }
        for (int y = 0; y < 16; y++) {
            for (int x = 0; x < 16; x++) {
                image.setPixel(x, y, 0);
            }
        }
        for (int y = 0; y < 4; y++) {
            for (int x = 0; x < 4; x++) {
                image.setPixel(x, y, x == 0 || x == 3 || y == 0 || y == 3 ? 0xFF000000 : 0xFFFFFFFF);
            }
        }
        // arrow() with its origin at (5, 9): outline rows r - 4 and r - 3, fill row r - 3.
        for (int r = 0; r < 7; r++) {
            int w = r / 2 + 1;
            for (int y = r - 4; y < r - 2; y++) {
                for (int x = -w - 1; x < w + 2; x++) {
                    image.setPixel(x + 5, y + 9, 0xFF000000);
                }
            }
        }
        for (int r = 0; r < 6; r++) {
            int w = r / 2;
            for (int x = -w; x < w + 1; x++) {
                image.setPixel(x + 5, r - 3 + 9, 0xFFFFFFFF);
            }
        }
        made.upload();
        return made;
    }
}
