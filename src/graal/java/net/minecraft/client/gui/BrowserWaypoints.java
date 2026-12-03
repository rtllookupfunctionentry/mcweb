package net.minecraft.client.gui;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import net.minecraft.client.BrowserMods;
import net.minecraft.client.Camera;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.GlobalPos;
import net.minecraft.server.permissions.Permissions;
import net.minecraft.util.Mth;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.phys.Vec3;
import org.joml.Matrix4f;
import org.joml.Vector4f;

/**
 * Waypoints (MC-Web mods): named, coloured points per world and dimension,
 * shown on the minimap, the world map and in the world itself, saved in
 * {@code mcweb-map/<world>/waypoints.json} on every change. The last death
 * point is a waypoint of its own while the death-point option is on.
 *
 * <p>Teleporting runs /tp, so it is offered only to players allowed to use it
 * (operators, or singleplayer with cheats on).</p>
 */
public final class BrowserWaypoints {
    public static final int[] COLORS = {
            0xFFE53935, 0xFFFB8C00, 0xFFFDD835, 0xFF7CB342, 0xFF2E7D32, 0xFF26A69A, 0xFF00ACC1, 0xFF1E88E5,
            0xFF3949AB, 0xFF8E24AA, 0xFFD81B60, 0xFFF48FB1, 0xFF6D4C41, 0xFFFFFFFF, 0xFF9E9E9E, 0xFF424242};
    private static final int DEATH_COLOR = 0xFF2A2A2A;

    public static final class Waypoint {
        public String name;
        public int x;
        public int y;
        public int z;
        public int color;
        public String dimension;
        public boolean visible = true;
        /** The death point: drawn like a waypoint, not saved, not editable. */
        public boolean death;

        public int argb() {
            return this.death ? DEATH_COLOR : COLORS[Math.floorMod(this.color, COLORS.length)];
        }

        public String initial() {
            if (this.death) {
                return "X";
            }
            String trimmed = this.name == null ? "" : this.name.trim();
            return trimmed.isEmpty() ? "?" : trimmed.substring(0, trimmed.offsetByCodePoints(0, 1)).toUpperCase(java.util.Locale.ROOT);
        }

        public double distanceTo(final double px, final double py, final double pz) {
            double dx = this.x + 0.5 - px;
            double dy = this.y - py;
            double dz = this.z + 0.5 - pz;
            return Math.sqrt(dx * dx + dy * dy + dz * dz);
        }
    }

    private static final List<Waypoint> LIST = new ArrayList<>();
    private static Path file;

    private BrowserWaypoints() {
    }

    // ---- List and file ------------------------------------------------------------

    static void load(final Path worldDir) {
        LIST.clear();
        file = worldDir.resolve("waypoints.json");
        try {
            if (!Files.isRegularFile(file)) {
                return;
            }
            JsonElement root = JsonParser.parseString(new String(Files.readAllBytes(file), StandardCharsets.UTF_8));
            for (JsonElement element : root.getAsJsonObject().getAsJsonArray("waypoints")) {
                JsonObject o = element.getAsJsonObject();
                Waypoint waypoint = new Waypoint();
                waypoint.name = o.get("name").getAsString();
                waypoint.x = o.get("x").getAsInt();
                waypoint.y = o.get("y").getAsInt();
                waypoint.z = o.get("z").getAsInt();
                waypoint.color = o.has("color") ? o.get("color").getAsInt() : 0;
                waypoint.dimension = o.get("dim").getAsString();
                waypoint.visible = !o.has("visible") || o.get("visible").getAsBoolean();
                LIST.add(waypoint);
            }
        } catch (Exception broken) {
            // A broken file starts an empty list (and is replaced on the next change).
        }
    }

    public static void save() {
        if (file == null) {
            return;
        }
        JsonArray array = new JsonArray();
        for (Waypoint waypoint : LIST) {
            JsonObject o = new JsonObject();
            o.addProperty("name", waypoint.name);
            o.addProperty("x", waypoint.x);
            o.addProperty("y", waypoint.y);
            o.addProperty("z", waypoint.z);
            o.addProperty("color", waypoint.color);
            o.addProperty("dim", waypoint.dimension);
            o.addProperty("visible", waypoint.visible);
            array.add(o);
        }
        JsonObject root = new JsonObject();
        root.add("waypoints", array);
        try {
            byte[] bytes = root.toString().getBytes(StandardCharsets.UTF_8);
            Files.createDirectories(file.getParent());
            Files.write(file, bytes);
            // mcweb-map is not in the page's periodic file walk (build 27).
            dev.mcweb.graal.BrowserPersistentStorage.storeClientFile(file, bytes);
        } catch (Exception ignored) {
            // Kept in memory for this session.
        }
    }

    public static List<Waypoint> all() {
        return LIST;
    }

    public static void add(final Waypoint waypoint) {
        LIST.add(waypoint);
        save();
    }

    public static void remove(final Waypoint waypoint) {
        LIST.remove(waypoint);
        save();
    }

    public static String currentDimension() {
        Minecraft minecraft = Minecraft.getInstance();
        return minecraft.level == null ? "" : minecraft.level.dimension().identifier().toString();
    }

    /** Visible waypoints in the current dimension, then the death point. */
    public static List<Waypoint> shown() {
        List<Waypoint> out = new ArrayList<>();
        String dimension = currentDimension();
        for (Waypoint waypoint : LIST) {
            if (waypoint.visible && dimension.equals(waypoint.dimension)) {
                out.add(waypoint);
            }
        }
        Waypoint death = death();
        if (death != null) {
            out.add(death);
        }
        return out;
    }

    private static Waypoint death() {
        Minecraft minecraft = Minecraft.getInstance();
        if (!BrowserMods.MINIMAP_DEATH_POINT.get() || minecraft.player == null || minecraft.level == null) {
            return null;
        }
        Optional<GlobalPos> location = minecraft.player.getLastDeathLocation();
        if (location.isEmpty() || location.get().dimension() != minecraft.level.dimension()) {
            return null;
        }
        BlockPos pos = location.get().pos();
        Waypoint death = new Waypoint();
        death.name = net.minecraft.network.chat.Component.translatable("mcweb.waypoints.death").getString();
        death.x = pos.getX();
        death.y = pos.getY();
        death.z = pos.getZ();
        death.dimension = currentDimension();
        death.death = true;
        return death;
    }

    /** A new waypoint where the player stands (not yet added). */
    public static Waypoint atPlayer() {
        LocalPlayer player = Minecraft.getInstance().player;
        Waypoint waypoint = new Waypoint();
        waypoint.x = player.getBlockX();
        waypoint.y = player.getBlockY();
        waypoint.z = player.getBlockZ();
        return named(waypoint);
    }

    /** A new waypoint at a map position: the surface when that chunk is loaded, else the player's height. */
    public static Waypoint at(final int x, final int z) {
        Minecraft minecraft = Minecraft.getInstance();
        Waypoint waypoint = new Waypoint();
        waypoint.x = x;
        waypoint.z = z;
        waypoint.y = minecraft.player.getBlockY();
        if (!BrowserMapStore.caveDimension()) {
            LevelChunk chunk = minecraft.level.getChunkSource().getChunk(x >> 4, z >> 4, ChunkStatus.FULL, false);
            if (chunk != null) {
                waypoint.y = chunk.getHeight(Heightmap.Types.MOTION_BLOCKING, x & 15, z & 15) + 1;
            }
        }
        return named(waypoint);
    }

    private static Waypoint named(final Waypoint waypoint) {
        waypoint.dimension = currentDimension();
        waypoint.color = LIST.size() % COLORS.length;
        waypoint.name = net.minecraft.network.chat.Component.translatable("mcweb.waypoints.default_name", LIST.size() + 1).getString();
        return waypoint;
    }

    // ---- Teleport ---------------------------------------------------------------------

    public static boolean canTeleport() {
        LocalPlayer player = Minecraft.getInstance().player;
        return player != null && player.permissions().hasPermission(Permissions.COMMANDS_GAMEMASTER);
    }

    public static void teleport(final Waypoint waypoint) {
        String tp = "tp @s " + waypoint.x + " " + waypoint.y + " " + waypoint.z;
        command(currentDimension().equals(waypoint.dimension) ? tp : "execute in " + waypoint.dimension + " run " + tp);
    }

    /**
     * World map "Teleport here": onto the ground. A loaded chunk gives the
     * height directly; otherwise spreadplayers finds a safe spot within a few
     * blocks (below the roof in the Nether). It refuses water and lava, so a
     * 1-block range failed by lakes.
     */
    public static void teleportTo(final int x, final int z) {
        Minecraft minecraft = Minecraft.getInstance();
        LevelChunk chunk = minecraft.level.getChunkSource().getChunk(x >> 4, z >> 4, ChunkStatus.FULL, false);
        if (BrowserMapStore.caveDimension()) {
            command("spreadplayers " + x + " " + z + " 0 8 under " + Math.max(minecraft.player.getBlockY() + 4, 32) + " false @s");
        } else if (chunk != null) {
            command("tp @s " + x + " " + (chunk.getHeight(Heightmap.Types.MOTION_BLOCKING, x & 15, z & 15) + 1) + " " + z);
        } else {
            command("spreadplayers " + x + " " + z + " 0 8 false @s");
        }
    }

    private static void command(final String command) {
        LocalPlayer player = Minecraft.getInstance().player;
        if (player != null && canTeleport()) {
            player.connection.sendCommand(command);
        }
    }

    // ---- Drawing ----------------------------------------------------------------------

    /** The 11x11 marker: outlined colour box with the name's first letter. */
    public static void icon(final GuiGraphicsExtractor graphics, final Font font, final int cx, final int cy, final Waypoint waypoint) {
        int argb = waypoint.argb();
        graphics.fill(cx - 5, cy - 5, cx + 6, cy + 6, 0xFF000000);
        graphics.fill(cx - 4, cy - 4, cx + 5, cy + 5, argb);
        int luminance = (argb >> 16 & 255) * 3 + (argb >> 8 & 255) * 6 + (argb & 255);
        String letter = waypoint.initial();
        graphics.text(font, letter, cx + 1 - font.width(letter) / 2, cy - 3, luminance > 1700 ? 0xFF000000 : 0xFFFFFFFF, false);
    }

    /** Hud: markers over the world where each waypoint is, with its distance (and name when looked at). */
    public static void extractInWorld(final GuiGraphicsExtractor graphics) {
        Minecraft minecraft = Minecraft.getInstance();
        if (!BrowserMods.WAYPOINTS_IN_WORLD.get() || minecraft.player == null || minecraft.level == null) {
            return;
        }
        List<Waypoint> shown = shown();
        if (shown.isEmpty()) {
            return;
        }
        Camera camera = minecraft.gameRenderer.mainCamera();
        if (!camera.isInitialized()) {
            return;
        }
        Vec3 eye = camera.position();
        Matrix4f matrix = camera.getViewRotationProjectionMatrix(new Matrix4f());
        int width = graphics.guiWidth();
        int height = graphics.guiHeight();
        Vector4f v = new Vector4f();
        Font font = minecraft.font;
        for (Waypoint waypoint : shown) {
            double dx = waypoint.x + 0.5 - eye.x;
            double dy = waypoint.y + 1.0 - eye.y;
            double dz = waypoint.z + 0.5 - eye.z;
            double distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (distance < 2.0) {
                continue;
            }
            v.set((float) dx, (float) dy, (float) dz, 1.0F);
            matrix.transform(v);
            if (v.w <= 0.05F) {
                continue;
            }
            int sx = Math.round((v.x / v.w * 0.5F + 0.5F) * width);
            int sy = Math.round((0.5F - v.y / v.w * 0.5F) * height);
            if (sx < -8 || sx > width + 8 || sy < -8 || sy > height + 8) {
                continue;
            }
            icon(graphics, font, sx, sy, waypoint);
            String label = (int) distance + "m";
            if (Math.abs(sx - width / 2) < 48 && Math.abs(sy - height / 2) < 48) {
                label = waypoint.name + "  " + label;
            }
            int labelWidth = font.width(label);
            int lx = sx - labelWidth / 2;
            int ly = sy + 8;
            graphics.fill(lx - 2, ly - 1, lx + labelWidth + 1, ly + 9, 0x90000000);
            graphics.text(font, label, lx, ly, 0xFFFFFFFF, false);
        }
    }

    /** Clamps a point to a box of half-size {@code limit} around the origin, keeping its direction. */
    static float[] clampToBox(final float x, final float y, final float limit) {
        float m = Math.max(Math.abs(x), Math.abs(y));
        if (m <= limit) {
            return new float[]{x, y};
        }
        return new float[]{x * limit / m, y * limit / m};
    }

    /** Clamps a point to a circle of radius {@code limit}, keeping its direction. */
    static float[] clampToCircle(final float x, final float y, final float limit) {
        float m = Mth.sqrt(x * x + y * y);
        if (m <= limit) {
            return new float[]{x, y};
        }
        return new float[]{x * limit / m, y * limit / m};
    }
}
