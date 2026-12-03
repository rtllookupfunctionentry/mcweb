package net.minecraft.client.gui;

import com.mojang.blaze3d.platform.NativeImage;
import it.unimi.dsi.fastutil.longs.Long2ObjectOpenHashMap;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.client.BrowserMods;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.ConfirmScreen;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.util.Mth;
import net.minecraft.util.Util;

/**
 * Fullscreen world map (MC-Web mods, M): everything explored in this
 * dimension, from {@link BrowserMapStore}. Drag to move, scroll to zoom
 * around the cursor, right-click for waypoints and teleporting.
 *
 * <p>Each tile is drawn from its own texture, 256, 128 or 64 pixels across
 * depending on how big the tile is on screen (no shimmer when zoomed out,
 * full detail when zoomed in). Textures are filled a few per frame (and saved
 * tiles read a couple per frame), so opening the map never stalls a frame;
 * they are dropped when the map closes.</p>
 */
public class BrowserWorldMapScreen extends Screen {
    private static final float[] SCALES = {0.125F, 0.25F, 0.5F, 1.0F, 2.0F, 4.0F, 8.0F};
    private static final int BAR = 24;
    private static final int[] RESOLUTIONS = {64, 128, 256};
    private static final int[] MAX_TEXTURES = {160, 64, 28};
    private static final int LOADS_PER_FRAME = 2;
    private static final int FILLS_PER_FRAME = 4;
    private static final int MENU_ROW = 12;
    private static int zoom = 3;

    private static final class TileTexture {
        final Identifier id;
        final DynamicTexture texture;
        int version = -1;
        long used;

        TileTexture(final Identifier id, final DynamicTexture texture) {
            this.id = id;
            this.texture = texture;
        }
    }

    private static final class Menu {
        final int x;
        final int y;
        final List<Component> labels = new ArrayList<>();
        final List<Runnable> actions = new ArrayList<>();
        int width;

        Menu(final int x, final int y) {
            this.x = x;
            this.y = y;
        }

        int indexAt(final double mouseX, final double mouseY) {
            if (mouseX < this.x || mouseX >= this.x + this.width || mouseY < this.y + 2) {
                return -1;
            }
            int index = (int) (mouseY - this.y - 2) / MENU_ROW;
            return index < this.labels.size() ? index : -1;
        }
    }

    /** Tile textures per resolution (index into RESOLUTIONS). */
    @SuppressWarnings("unchecked")
    private final Long2ObjectOpenHashMap<TileTexture>[] caches = new Long2ObjectOpenHashMap[]{
            new Long2ObjectOpenHashMap<>(), new Long2ObjectOpenHashMap<>(), new Long2ObjectOpenHashMap<>()};
    private int textureEpoch = -1;
    private int serial;
    private long frame;
    private double centerX;
    private double centerZ;
    private boolean dragging;
    private Menu menu;

    public BrowserWorldMapScreen() {
        super(Component.translatable("mcweb.worldmap.title"));
        LocalPlayer player = net.minecraft.client.Minecraft.getInstance().player;
        if (player != null) {
            this.centerX = player.getX();
            this.centerZ = player.getZ();
        }
    }

    @Override
    protected void init() {
        int y = this.height - BAR + 2;
        this.addRenderableWidget(Button.builder(Component.translatable("gui.done"), button -> this.onClose())
                .bounds(this.width - 54, y, 50, 20).build());
        this.addRenderableWidget(Button.builder(Component.translatable("mcweb.worldmap.waypoints"), button ->
                this.minecraft.gui.setScreen(new BrowserWaypointsScreen(this))).bounds(this.width - 138, y, 80, 20).build());
        this.addRenderableWidget(Button.builder(Component.translatable("mcweb.worldmap.center"), button -> this.centerOnPlayer())
                .bounds(this.width - 202, y, 60, 20).build());
    }

    private float scale() {
        return SCALES[zoom];
    }

    private int mapHeight() {
        return this.height - BAR;
    }

    private int originX() {
        return Mth.floor(this.width / 2.0 - this.centerX * this.scale());
    }

    private int originZ() {
        return Mth.floor(this.mapHeight() / 2.0 - this.centerZ * this.scale());
    }

    private void centerOnPlayer() {
        LocalPlayer player = this.minecraft.player;
        if (player != null) {
            this.centerX = player.getX();
            this.centerZ = player.getZ();
        }
    }

    private void zoomAt(final double mouseX, final double mouseY, final int direction) {
        int next = Mth.clamp(zoom + direction, 0, SCALES.length - 1);
        if (next == zoom) {
            return;
        }
        // Keep the block under the cursor where it is.
        double worldX = (mouseX - this.originX()) / this.scale();
        double worldZ = (mouseY - this.originZ()) / this.scale();
        zoom = next;
        this.centerX = worldX - (mouseX - this.width / 2.0) / this.scale();
        this.centerZ = worldZ - (mouseY - this.mapHeight() / 2.0) / this.scale();
    }

    // ---- Textures -----------------------------------------------------------------------

    private void releaseTextures() {
        for (Long2ObjectOpenHashMap<TileTexture> cache : this.caches) {
            for (TileTexture texture : cache.values()) {
                this.minecraft.getTextureManager().release(texture.id);
            }
            cache.clear();
        }
    }

    /** Fills (creating or recycling) the texture of one tile. */
    private TileTexture fill(final Long2ObjectOpenHashMap<TileTexture> cache, final long key, final int resolution, final int max,
                             final BrowserMapStore.Tile tile) {
        TileTexture texture = cache.get(key);
        if (texture == null) {
            if (cache.size() >= max) {
                long oldestKey = 0L;
                TileTexture oldest = null;
                for (Long2ObjectOpenHashMap.Entry<TileTexture> entry : cache.long2ObjectEntrySet()) {
                    if (oldest == null || entry.getValue().used < oldest.used) {
                        oldest = entry.getValue();
                        oldestKey = entry.getLongKey();
                    }
                }
                cache.remove(oldestKey);
                texture = new TileTexture(oldest.id, oldest.texture);
            } else {
                Identifier id = Identifier.fromNamespaceAndPath("mcweb", "worldmap/" + resolution + "_" + this.serial++);
                DynamicTexture dynamic = new DynamicTexture(() -> "MC-Web world map", resolution, resolution, true);
                this.minecraft.getTextureManager().register(id, dynamic);
                texture = new TileTexture(id, dynamic);
            }
            cache.put(key, texture);
        }
        NativeImage image = texture.texture.getPixels();
        if (image == null) {
            return texture;
        }
        int step = BrowserMapStore.TILE / resolution;
        for (int z = 0; z < resolution; z++) {
            for (int x = 0; x < resolution; x++) {
                image.setPixel(x, z, tile.color(x * step, z * step));
            }
        }
        texture.texture.upload();
        texture.version = tile.version;
        return texture;
    }

    // ---- Drawing ------------------------------------------------------------------------

    @Override
    public void extractBackground(final GuiGraphicsExtractor graphics, final int mouseX, final int mouseY, final float a) {
        graphics.fill(0, 0, this.width, this.height, 0xFF0D0F12);
    }

    @Override
    public void extractRenderState(final GuiGraphicsExtractor graphics, final int mouseX, final int mouseY, final float a) {
        this.frame++;
        LocalPlayer player = this.minecraft.player;
        if (player == null || this.minecraft.level == null) {
            super.extractRenderState(graphics, mouseX, mouseY, a);
            return;
        }
        if (this.textureEpoch != BrowserMapStore.epoch()) {
            this.releaseTextures();
            this.textureEpoch = BrowserMapStore.epoch();
        }
        float scale = this.scale();
        int mapHeight = this.mapHeight();
        int ox = this.originX();
        int oz = this.originZ();
        int tilePx = Math.round(BrowserMapStore.TILE * scale);
        int screenPx = tilePx * this.minecraft.getWindow().getGuiScale();
        int level = screenPx >= 192 ? 2 : screenPx >= 96 ? 1 : 0;
        Long2ObjectOpenHashMap<TileTexture> cache = this.caches[level];
        int resolution = RESOLUTIONS[level];

        graphics.enableScissor(0, 0, this.width, mapHeight);
        int loads = LOADS_PER_FRAME;
        int fills = FILLS_PER_FRAME;
        int tx0 = Math.floorDiv(-ox, tilePx);
        int tx1 = Math.floorDiv(this.width - ox, tilePx);
        int tz0 = Math.floorDiv(-oz, tilePx);
        int tz1 = Math.floorDiv(mapHeight - oz, tilePx);
        // Never fewer textures than tiles on screen (a big window at GUI scale 1).
        int max = Math.max(MAX_TEXTURES[level], (tx1 - tx0 + 1) * (tz1 - tz0 + 1) + 8);
        for (int tz = tz0; tz <= tz1; tz++) {
            for (int tx = tx0; tx <= tx1; tx++) {
                if (!BrowserMapStore.known(tx, tz)) {
                    continue;
                }
                long key = BrowserMapStore.tileKey(tx, tz);
                TileTexture texture = cache.get(key);
                BrowserMapStore.Tile tile = BrowserMapStore.peek(tx, tz);
                boolean stale = texture == null || tile != null && texture.version != tile.version;
                if (stale && fills > 0) {
                    if (tile == null && loads > 0) {
                        loads--;
                        tile = BrowserMapStore.load(tx, tz);
                    }
                    if (tile != null) {
                        fills--;
                        texture = this.fill(cache, key, resolution, max, tile);
                    }
                }
                if (texture != null && texture.version != -1) {
                    texture.used = this.frame;
                    int x0 = ox + tx * tilePx;
                    int z0 = oz + tz * tilePx;
                    graphics.blit(texture.id, x0, z0, x0 + tilePx, z0 + tilePx, 0.0F, 1.0F, 0.0F, 1.0F);
                }
            }
        }

        // Waypoints, named when zoomed in (or hovered).
        BrowserWaypoints.Waypoint hovered = this.waypointAt(mouseX, mouseY);
        for (BrowserWaypoints.Waypoint waypoint : BrowserWaypoints.shown()) {
            int sx = ox + Mth.floor((waypoint.x + 0.5) * scale);
            int sy = oz + Mth.floor((waypoint.z + 0.5) * scale);
            BrowserWaypoints.icon(graphics, this.font, sx, sy, waypoint);
            if (scale >= 0.5F || waypoint == hovered) {
                int width = this.font.width(waypoint.name);
                graphics.fill(sx - width / 2 - 2, sy + 7, sx + width / 2 + 2, sy + 17, 0x90000000);
                graphics.centeredText(this.font, waypoint.name, sx, sy + 8, 0xFFFFFFFF);
            }
        }
        if (hovered != null && !hovered.death) {
            // Re-draw on top of any neighbour's label.
            int sx = ox + Mth.floor((hovered.x + 0.5) * scale);
            int sy = oz + Mth.floor((hovered.z + 0.5) * scale);
            BrowserWaypoints.icon(graphics, this.font, sx, sy, hovered);
        }

        // Other players.
        for (AbstractClientPlayer other : this.minecraft.level.players()) {
            if (other == player) {
                continue;
            }
            int sx = ox + Mth.floor(other.getX() * scale);
            int sy = oz + Mth.floor(other.getZ() * scale);
            graphics.fill(sx - 3, sy - 3, sx + 3, sy + 3, 0xFF000000);
            graphics.fill(sx - 2, sy - 2, sx + 2, sy + 2, 0xFFFFFFFF);
            if (Math.abs(mouseX - sx) <= 4 && Math.abs(mouseY - sy) <= 4) {
                graphics.centeredText(this.font, other.getName(), sx, sy - 13, 0xFFFFFFFF);
            }
        }

        // The player.
        float partial = a;
        double px = Mth.lerp((double) partial, player.xo, player.getX());
        double pz = Mth.lerp((double) partial, player.zo, player.getZ());
        graphics.pose().pushMatrix();
        graphics.pose().translate((float) (ox + px * scale), (float) (oz + pz * scale));
        graphics.pose().rotate((float) Math.toRadians(player.getViewYRot(partial) + 180.0F));
        graphics.pose().scale(1.5F, 1.5F);
        BrowserMinimap.arrow(graphics, 0xFFFFFFFF);
        graphics.pose().popMatrix();
        graphics.disableScissor();

        // Bottom bar: the block under the cursor, hints, buttons.
        graphics.fill(0, mapHeight, this.width, this.height, 0xE0000000);
        String status;
        if (mouseY < mapHeight) {
            int bx = Mth.floor((mouseX - ox) / scale);
            int bz = Mth.floor((mouseY - oz) / scale);
            status = "X " + bx + "  Z " + bz;
            if (this.minecraft.level.hasChunk(bx >> 4, bz >> 4)) {
                BlockPos pos = new BlockPos(bx, player.getBlockY(), bz);
                status += "  " + this.minecraft.level.getBiome(pos).unwrapKey()
                        .map(k -> Component.translatable(Util.makeDescriptionId("biome", k.identifier())).getString()).orElse("");
            }
        } else {
            status = "X " + player.getBlockX() + "  Z " + player.getBlockZ();
        }
        graphics.text(this.font, status, 6, mapHeight + 4, 0xFFFFFFFF);
        String zoomText = scale >= 1.0F ? (int) scale + "x" : "1/" + Math.round(1.0F / scale) + "x";
        Component hint = Component.translatable("mcweb.worldmap.hint", zoomText);
        int hintRight = this.width - 206;
        String hintText = this.font.plainSubstrByWidth(hint.getString(), Math.max(0, hintRight - 6));
        graphics.text(this.font, hintText, 6, mapHeight + 14, 0xFF909090);
        graphics.centeredText(this.font, this.title, this.width / 2, 6, 0xFFFFFFFF);

        super.extractRenderState(graphics, mouseX, mouseY, a);

        if (this.menu != null) {
            Menu m = this.menu;
            int height = m.labels.size() * MENU_ROW + 4;
            graphics.fill(m.x, m.y, m.x + m.width, m.y + height, 0xF0101010);
            graphics.outline(m.x, m.y, m.width, height, 0xFF707070);
            int over = m.indexAt(mouseX, mouseY);
            for (int i = 0; i < m.labels.size(); i++) {
                int ry = m.y + 2 + i * MENU_ROW;
                if (i == over) {
                    graphics.fill(m.x + 1, ry, m.x + m.width - 1, ry + MENU_ROW, 0x50FFFFFF);
                }
                graphics.text(this.font, m.labels.get(i), m.x + 5, ry + 2, 0xFFFFFFFF);
            }
        } else if (hovered != null) {
            graphics.setTooltipForNextFrame(this.font, Component.literal(hovered.name + "  " + hovered.x + ", " + hovered.y + ", " + hovered.z
                    + "  (" + (int) hovered.distanceTo(player.getX(), player.getY(), player.getZ()) + "m)"), mouseX, mouseY);
        }
    }

    private BrowserWaypoints.Waypoint waypointAt(final double mouseX, final double mouseY) {
        float scale = this.scale();
        int ox = this.originX();
        int oz = this.originZ();
        BrowserWaypoints.Waypoint best = null;
        double bestDistance = 7.0 * 7.0;
        for (BrowserWaypoints.Waypoint waypoint : BrowserWaypoints.shown()) {
            double dx = ox + Mth.floor((waypoint.x + 0.5) * scale) - mouseX;
            double dz = oz + Mth.floor((waypoint.z + 0.5) * scale) - mouseY;
            double distance = dx * dx + dz * dz;
            if (distance <= bestDistance) {
                bestDistance = distance;
                best = waypoint;
            }
        }
        return best;
    }

    // ---- Input ----------------------------------------------------------------------------

    private void openMenu(final double mouseX, final double mouseY) {
        int bx = Mth.floor((mouseX - this.originX()) / this.scale());
        int bz = Mth.floor((mouseY - this.originZ()) / this.scale());
        Menu m = new Menu((int) mouseX, (int) mouseY);
        BrowserWaypoints.Waypoint target = this.waypointAt(mouseX, mouseY);
        boolean teleport = BrowserWaypoints.canTeleport();
        if (target != null) {
            if (!target.death) {
                m.labels.add(Component.translatable("mcweb.worldmap.edit", target.name));
                m.actions.add(() -> this.minecraft.gui.setScreen(new BrowserWaypointEditScreen(this, target, false)));
            }
            if (teleport) {
                m.labels.add(Component.translatable("mcweb.worldmap.teleport_to", target.name));
                m.actions.add(() -> {
                    BrowserWaypoints.teleport(target);
                    this.onClose();
                });
            }
            if (!target.death) {
                m.labels.add(Component.translatable("mcweb.worldmap.hide", target.name));
                m.actions.add(() -> {
                    target.visible = false;
                    BrowserWaypoints.save();
                });
                m.labels.add(Component.translatable("mcweb.worldmap.delete", target.name));
                m.actions.add(() -> this.minecraft.gui.setScreen(new ConfirmScreen(yes -> {
                    if (yes) {
                        BrowserWaypoints.remove(target);
                    }
                    this.minecraft.gui.setScreen(this);
                }, Component.translatable("mcweb.waypoints.delete_title"), Component.literal(target.name))));
            }
        }
        m.labels.add(Component.translatable("mcweb.worldmap.create"));
        m.actions.add(() -> this.minecraft.gui.setScreen(new BrowserWaypointEditScreen(this, BrowserWaypoints.at(bx, bz), true)));
        if (teleport) {
            m.labels.add(Component.translatable("mcweb.worldmap.teleport_here"));
            m.actions.add(() -> {
                BrowserWaypoints.teleportTo(bx, bz);
                this.onClose();
            });
        }
        int width = 0;
        for (Component label : m.labels) {
            width = Math.max(width, this.font.width(label));
        }
        m.width = width + 10;
        int height = m.labels.size() * MENU_ROW + 4;
        // Keep it on screen.
        Menu placed = new Menu(Math.min(m.x, this.width - m.width - 2), Math.min(m.y, this.height - height - 2));
        placed.labels.addAll(m.labels);
        placed.actions.addAll(m.actions);
        placed.width = m.width;
        this.menu = placed;
    }

    @Override
    public boolean mouseClicked(final MouseButtonEvent event, final boolean doubleClick) {
        if (this.menu != null) {
            Menu m = this.menu;
            this.menu = null;
            int index = m.indexAt(event.x(), event.y());
            if (index >= 0) {
                m.actions.get(index).run();
            }
            return true;
        }
        if (super.mouseClicked(event, doubleClick)) {
            return true;
        }
        if (event.y() >= this.mapHeight()) {
            return false;
        }
        if (event.button() == 1) {
            this.openMenu(event.x(), event.y());
            return true;
        }
        if (event.button() == 0) {
            this.dragging = true;
            return true;
        }
        return false;
    }

    @Override
    public boolean mouseReleased(final MouseButtonEvent event) {
        if (event.button() == 0) {
            this.dragging = false;
        }
        return super.mouseReleased(event);
    }

    @Override
    public boolean mouseDragged(final MouseButtonEvent event, final double dx, final double dy) {
        if (this.dragging) {
            this.centerX -= dx / this.scale();
            this.centerZ -= dy / this.scale();
            return true;
        }
        return super.mouseDragged(event, dx, dy);
    }

    @Override
    public boolean mouseScrolled(final double x, final double y, final double scrollX, final double scrollY) {
        if (scrollY != 0.0 && y < this.mapHeight()) {
            this.menu = null;
            this.zoomAt(x, y, scrollY > 0.0 ? 1 : -1);
            return true;
        }
        return super.mouseScrolled(x, y, scrollX, scrollY);
    }

    @Override
    public boolean keyPressed(final KeyEvent event) {
        if (this.menu != null && event.isEscape()) {
            this.menu = null;
            return true;
        }
        if (BrowserMods.KEY_WORLD_MAP.matches(event)) {
            this.onClose();
            return true;
        }
        if (BrowserMods.KEY_WAYPOINT_NEW.matches(event) && this.minecraft.player != null) {
            this.minecraft.gui.setScreen(new BrowserWaypointEditScreen(this, BrowserWaypoints.atPlayer(), true));
            return true;
        }
        if (BrowserMods.KEY_WAYPOINTS.matches(event)) {
            this.minecraft.gui.setScreen(new BrowserWaypointsScreen(this));
            return true;
        }
        double step = 48.0 / this.scale();
        switch (event.key()) {
            case 87, 265 -> this.centerZ -= step;
            case 83, 264 -> this.centerZ += step;
            case 65, 263 -> this.centerX -= step;
            case 68, 262 -> this.centerX += step;
            case 32 -> this.centerOnPlayer();
            case 61, 334 -> this.zoomAt(this.width / 2.0, this.mapHeight() / 2.0, 1);
            case 45, 333 -> this.zoomAt(this.width / 2.0, this.mapHeight() / 2.0, -1);
            default -> {
                return super.keyPressed(event);
            }
        }
        return true;
    }

    @Override
    public void removed() {
        this.releaseTextures();
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }
}
