package net.minecraft.client;

import com.mojang.serialization.Codec;
import java.util.List;
import java.util.function.IntFunction;
import net.minecraft.client.gui.BrowserAppleSkin;
import net.minecraft.client.gui.BrowserMapStore;
import net.minecraft.client.gui.BrowserMinimap;
import net.minecraft.client.gui.BrowserQol;
import net.minecraft.client.gui.BrowserWaypointEditScreen;
import net.minecraft.client.gui.BrowserWaypoints;
import net.minecraft.client.gui.BrowserWaypointsScreen;
import net.minecraft.client.gui.BrowserWorldMapScreen;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.Tooltip;
import net.minecraft.client.gui.layouts.GridLayout;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.options.BrowserModsScreen;
import net.minecraft.client.particle.BrowserParticleFilter;
import net.minecraft.client.renderer.BrowserDynamicLights;
import net.minecraft.client.renderer.block.BrowserConnectedTextures;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;

/**
 * MC-Web mods (dev build 26): the settings, key mappings and tick shared by the
 * built-in client mods (AppleSkin, Mouse Tweaks, minimap with world map and
 * waypoints, dynamic lights, zoom and the small QOL features in {@link BrowserQol}).
 *
 * <p>Every feature reads its {@link OptionInstance} here. The options are saved
 * in options.txt next to vanilla's: {@code Options.processOptions} calls
 * {@link #processOptions} (build.gradle, "mods" pre-pass), so they load before
 * the first frame and persist the way every other option does. The key
 * mappings join {@code Options.keyMappings} in the Options constructor
 * ({@link #extendKeyMappings}), before options.txt is read, so they are
 * rebindable in Controls under their own category.</p>
 *
 * <p>Nothing here talks to the page or the server: every mod is client-side,
 * except AppleSkin's food sync, which the integrated server sends as a custom
 * payload that unmodded clients discard (see {@link BrowserAppleSkin}).</p>
 */
public final class BrowserMods {
    public static final KeyMapping.Category CATEGORY =
            KeyMapping.Category.register(Identifier.fromNamespaceAndPath("mcweb", "mods"));

    private static final int UNBOUND = -1;
    public static final KeyMapping KEY_ZOOM = new KeyMapping("key.mcweb.zoom", 67, CATEGORY);
    public static final KeyMapping KEY_MINIMAP_ZOOM = new KeyMapping("key.mcweb.minimap_zoom", 90, CATEGORY);
    public static final KeyMapping KEY_MINIMAP_TOGGLE = new KeyMapping("key.mcweb.minimap_toggle", UNBOUND, CATEGORY);
    public static final KeyMapping KEY_DYNAMIC_LIGHTS = new KeyMapping("key.mcweb.dynamic_lights", UNBOUND, CATEGORY);
    public static final KeyMapping KEY_SETTINGS = new KeyMapping("key.mcweb.settings", UNBOUND, CATEGORY);
    public static final KeyMapping KEY_WORLD_MAP = new KeyMapping("key.mcweb.world_map", 77, CATEGORY);
    public static final KeyMapping KEY_WAYPOINT_NEW = new KeyMapping("key.mcweb.waypoint_new", 66, CATEGORY);
    public static final KeyMapping KEY_WAYPOINTS = new KeyMapping("key.mcweb.waypoints", 85, CATEGORY);

    // AppleSkin
    public static final OptionInstance<Boolean> APPLESKIN_TOOLTIP = bool("appleskin.tooltip", true);
    public static final OptionInstance<Boolean> APPLESKIN_SATURATION = bool("appleskin.saturation", true);
    public static final OptionInstance<Boolean> APPLESKIN_HUNGER_PREVIEW = bool("appleskin.hunger_preview", true);
    public static final OptionInstance<Boolean> APPLESKIN_HEALTH_PREVIEW = bool("appleskin.health_preview", true);
    public static final OptionInstance<Boolean> APPLESKIN_EXHAUSTION = bool("appleskin.exhaustion", true);

    // Mouse Tweaks
    public static final OptionInstance<Boolean> MT_RMB = bool("mousetweaks.rmb", true);
    public static final OptionInstance<Boolean> MT_LMB_ITEM = bool("mousetweaks.lmb_item", true);
    public static final OptionInstance<Boolean> MT_LMB_SHIFT = bool("mousetweaks.lmb_shift", true);
    public static final OptionInstance<Boolean> MT_WHEEL = bool("mousetweaks.wheel", true);
    /** 0: last to first (Mouse Tweaks' default), 1: first to last. */
    public static final OptionInstance<Integer> MT_WHEEL_ORDER = choice("mousetweaks.wheel_order", 0,
            v -> Component.translatable(v == 0 ? "mcweb.options.mousetweaks.wheel_order.last" : "mcweb.options.mousetweaks.wheel_order.first"), 0, 1);
    public static final OptionInstance<Boolean> MT_WHEEL_INVERT = bool("mousetweaks.wheel_invert", false);

    // Minimap
    public static final OptionInstance<Boolean> MINIMAP = bool("minimap.enabled", true);
    /** 0: top right, 1: top left. */
    public static final OptionInstance<Integer> MINIMAP_POSITION = choice("minimap.position", 0,
            v -> Component.translatable(v == 0 ? "mcweb.options.minimap.position.right" : "mcweb.options.minimap.position.left"), 0, 1);
    /** Size on screen in GUI pixels: 64, 96 or 128. */
    public static final OptionInstance<Integer> MINIMAP_SIZE = choice("minimap.size", 1,
            v -> Component.translatable(v == 0 ? "mcweb.options.minimap.size.small" : v == 1 ? "mcweb.options.minimap.size.medium" : "mcweb.options.minimap.size.large"), 0, 1, 2);
    /** Blocks per map pixel: 0.5, 1, 2 or 4 (index 0..3). */
    public static final OptionInstance<Integer> MINIMAP_ZOOM = choice("minimap.zoom", 1,
            v -> Component.literal(v == 0 ? "2x" : v == 1 ? "1x" : v == 2 ? "1/2x" : "1/4x"), 0, 1, 2, 3);
    /** 0: square, 1: round. */
    public static final OptionInstance<Integer> MINIMAP_SHAPE = choice("minimap.shape", 0,
            v -> Component.translatable(v == 0 ? "mcweb.options.minimap.shape.square" : "mcweb.options.minimap.shape.round"), 0, 1);
    public static final OptionInstance<Boolean> MINIMAP_ROTATE = bool("minimap.rotate", false);
    public static final OptionInstance<Boolean> MINIMAP_CAVES = bool("minimap.caves", true);
    public static final OptionInstance<Boolean> MINIMAP_COORDS = bool("minimap.coords", true);
    public static final OptionInstance<Boolean> MINIMAP_BIOME = bool("minimap.biome", false);
    public static final OptionInstance<Boolean> MINIMAP_ENTITIES = bool("minimap.entities", true);
    public static final OptionInstance<Boolean> MINIMAP_DEATH_POINT = bool("minimap.death_point", true);
    public static final OptionInstance<Boolean> MINIMAP_WAYPOINTS = bool("minimap.waypoints", true);

    // World map and waypoints
    /** The M map, and saving the explored map between sessions. */
    public static final OptionInstance<Boolean> WORLD_MAP = bool("worldmap.enabled", true);
    public static final OptionInstance<Boolean> WAYPOINTS_IN_WORLD = bool("waypoints.in_world", true);

    // Dynamic lights
    public static final OptionInstance<Boolean> DYNLIGHTS = bool("dynlights.enabled", true);
    public static final OptionInstance<Boolean> DYNLIGHTS_ENTITIES = bool("dynlights.entities", true);
    public static final OptionInstance<Boolean> DYNLIGHTS_WATER = bool("dynlights.water", true);

    // Zoom
    public static final OptionInstance<Boolean> ZOOM = bool("zoom.enabled", true);
    public static final OptionInstance<Integer> ZOOM_AMOUNT = new OptionInstance<>("mcweb.options.zoom.amount",
            OptionInstance.noTooltip(), (caption, v) -> Options.genericValueLabel(caption, Component.literal(v + "x")),
            new OptionInstance.IntRange(2, 10), 4, value -> { });
    public static final OptionInstance<Boolean> ZOOM_TOGGLE = bool("zoom.toggle", false);
    public static final OptionInstance<Boolean> ZOOM_SCROLL = bool("zoom.scroll", true);
    public static final OptionInstance<Boolean> ZOOM_SMOOTH = bool("zoom.smooth", true);
    public static final OptionInstance<Boolean> ZOOM_CINEMATIC = bool("zoom.cinematic", false);
    public static final OptionInstance<Boolean> ZOOM_SENSITIVITY = bool("zoom.sensitivity", true);

    // Small QOL features
    public static final OptionInstance<Boolean> QOL_EFFECT_TIMERS = bool("qol.effect_timers", true);
    public static final OptionInstance<Boolean> QOL_DURABILITY = bool("qol.durability", true);
    public static final OptionInstance<Boolean> QOL_REFILL = bool("qol.refill", true);
    public static final OptionInstance<Boolean> QOL_DEATH_COORDS = bool("qol.death_coords", true);
    public static final OptionInstance<Boolean> QOL_CONTAINER_PREVIEW = bool("qol.container_preview", true);
    // Build 29: mob and player particles are dropped unless this is on (BrowserParticleFilter).
    public static final OptionInstance<Boolean> QOL_MOB_PARTICLES = OptionInstance.createBoolean(
            "mcweb.options.qol.mob_particles",
            value -> Tooltip.create(Component.translatable("mcweb.options.qol.mob_particles.tooltip")), false,
            value -> BrowserParticleFilter.keepMobParticles = value);
    // Build 30: connected glass (BrowserConnectedTextures), on for everyone; a change rebuilds the chunks.
    public static final OptionInstance<Boolean> QOL_CONNECTED_GLASS = OptionInstance.createBoolean(
            "mcweb.options.qol.connected_glass",
            value -> Tooltip.create(Component.translatable("mcweb.options.qol.connected_glass.tooltip")), true,
            value -> {
                BrowserConnectedTextures.enabled = value;
                Minecraft minecraft = Minecraft.getInstance();
                if (minecraft != null && minecraft.levelExtractor != null) {
                    minecraft.levelExtractor.allChanged();
                }
            });

    private static boolean hostPatched;

    private BrowserMods() {
    }

    private static OptionInstance<Boolean> bool(final String id, final boolean initial) {
        String key = "mcweb.options." + id;
        return OptionInstance.createBoolean(key, value -> Tooltip.create(Component.translatable(key + ".tooltip")), initial);
    }

    private static OptionInstance<Integer> choice(final String id, final int initial, final IntFunction<Component> label,
                                                  final Integer... values) {
        String key = "mcweb.options." + id;
        return new OptionInstance<>(key, value -> Tooltip.create(Component.translatable(key + ".tooltip")),
                // A cycle button adds "Caption: " itself (vanilla's forOptionEnum gives only the value).
                (caption, value) -> label.apply(value),
                new OptionInstance.Enum<>(List.of(values), Codec.INT), initial, value -> { });
    }

    /** Options constructor, right after keyMappings is assigned (before options.txt is read). */
    public static KeyMapping[] extendKeyMappings(final KeyMapping[] vanilla) {
        KeyMapping[] mine = {KEY_ZOOM, KEY_MINIMAP_ZOOM, KEY_MINIMAP_TOGGLE, KEY_WORLD_MAP, KEY_WAYPOINT_NEW, KEY_WAYPOINTS,
                KEY_DYNAMIC_LIGHTS, KEY_SETTINGS};
        KeyMapping[] all = new KeyMapping[vanilla.length + mine.length];
        System.arraycopy(vanilla, 0, all, 0, vanilla.length);
        System.arraycopy(mine, 0, all, vanilla.length, mine.length);
        // The Options constructor runs on the page before any shader is
        // compiled, which is when the dynamic-lights shader rewrite must be in.
        if (!hostPatched) {
            hostPatched = true;
            BrowserDynamicLights.installHostPatch();
        }
        return all;
    }

    /** End of Options.processOptions: load and save every mod option with the vanilla ones. */
    public static void processOptions(final Options.FieldAccess access) {
        access.process("mcwebAppleSkinTooltip", APPLESKIN_TOOLTIP);
        access.process("mcwebAppleSkinSaturation", APPLESKIN_SATURATION);
        access.process("mcwebAppleSkinHungerPreview", APPLESKIN_HUNGER_PREVIEW);
        access.process("mcwebAppleSkinHealthPreview", APPLESKIN_HEALTH_PREVIEW);
        access.process("mcwebAppleSkinExhaustion", APPLESKIN_EXHAUSTION);
        access.process("mcwebMouseTweaksRmb", MT_RMB);
        access.process("mcwebMouseTweaksLmbItem", MT_LMB_ITEM);
        access.process("mcwebMouseTweaksLmbShift", MT_LMB_SHIFT);
        access.process("mcwebMouseTweaksWheel", MT_WHEEL);
        access.process("mcwebMouseTweaksWheelOrder", MT_WHEEL_ORDER);
        access.process("mcwebMouseTweaksWheelInvert", MT_WHEEL_INVERT);
        access.process("mcwebMinimap", MINIMAP);
        access.process("mcwebMinimapPosition", MINIMAP_POSITION);
        access.process("mcwebMinimapSize", MINIMAP_SIZE);
        access.process("mcwebMinimapZoom", MINIMAP_ZOOM);
        access.process("mcwebMinimapShape", MINIMAP_SHAPE);
        access.process("mcwebMinimapRotate", MINIMAP_ROTATE);
        access.process("mcwebMinimapCaves", MINIMAP_CAVES);
        access.process("mcwebMinimapCoords", MINIMAP_COORDS);
        access.process("mcwebMinimapBiome", MINIMAP_BIOME);
        access.process("mcwebMinimapEntities", MINIMAP_ENTITIES);
        access.process("mcwebMinimapDeathPoint", MINIMAP_DEATH_POINT);
        access.process("mcwebMinimapWaypoints", MINIMAP_WAYPOINTS);
        access.process("mcwebWorldMap", WORLD_MAP);
        access.process("mcwebWaypointsInWorld", WAYPOINTS_IN_WORLD);
        access.process("mcwebDynamicLights", DYNLIGHTS);
        access.process("mcwebDynamicLightsEntities", DYNLIGHTS_ENTITIES);
        access.process("mcwebDynamicLightsWater", DYNLIGHTS_WATER);
        access.process("mcwebZoom", ZOOM);
        access.process("mcwebZoomAmount", ZOOM_AMOUNT);
        access.process("mcwebZoomToggle", ZOOM_TOGGLE);
        access.process("mcwebZoomScroll", ZOOM_SCROLL);
        access.process("mcwebZoomSmooth", ZOOM_SMOOTH);
        access.process("mcwebZoomCinematic", ZOOM_CINEMATIC);
        access.process("mcwebZoomSensitivity", ZOOM_SENSITIVITY);
        access.process("mcwebEffectTimers", QOL_EFFECT_TIMERS);
        access.process("mcwebDurability", QOL_DURABILITY);
        access.process("mcwebHotbarRefill", QOL_REFILL);
        access.process("mcwebDeathCoords", QOL_DEATH_COORDS);
        access.process("mcwebContainerPreview", QOL_CONTAINER_PREVIEW);
        access.process("mcwebMobParticles", QOL_MOB_PARTICLES);
        BrowserParticleFilter.keepMobParticles = QOL_MOB_PARTICLES.get();
        access.process("mcwebConnectedGlass", QOL_CONNECTED_GLASS);
        BrowserConnectedTextures.enabled = QOL_CONNECTED_GLASS.get();
    }

    /** OptionsScreen.init: one more button in the grid, after Credits & Attribution. */
    public static void addOptionsButton(final GridLayout.RowHelper helper, final Screen optionsScreen) {
        helper.addChild(Button.builder(Component.translatable("mcweb.options.title"),
                button -> Minecraft.getInstance().gui.setScreen(new BrowserModsScreen(optionsScreen, Minecraft.getInstance().options))).build());
    }

    /** Hud.tick(boolean), once per client tick (paused or not). */
    public static void clientTick(final boolean paused) {
        Minecraft minecraft = Minecraft.getInstance();
        while (KEY_SETTINGS.consumeClick()) {
            if (minecraft.gui.screen() == null) {
                minecraft.gui.setScreen(new BrowserModsScreen(null, minecraft.options));
            }
        }
        while (KEY_DYNAMIC_LIGHTS.consumeClick()) {
            DYNLIGHTS.set(!DYNLIGHTS.get());
            minecraft.options.save();
            status(minecraft, "mcweb.status.dynamic_lights", DYNLIGHTS.get());
        }
        while (KEY_MINIMAP_TOGGLE.consumeClick()) {
            MINIMAP.set(!MINIMAP.get());
            minecraft.options.save();
        }
        while (KEY_MINIMAP_ZOOM.consumeClick()) {
            MINIMAP_ZOOM.set((MINIMAP_ZOOM.get() + 1) % 4);
            minecraft.options.save();
        }
        while (KEY_WORLD_MAP.consumeClick()) {
            if (minecraft.gui.screen() == null && minecraft.level != null && WORLD_MAP.get()) {
                minecraft.gui.setScreen(new BrowserWorldMapScreen());
            }
        }
        while (KEY_WAYPOINT_NEW.consumeClick()) {
            if (minecraft.gui.screen() == null && minecraft.player != null) {
                minecraft.gui.setScreen(new BrowserWaypointEditScreen(null, BrowserWaypoints.atPlayer(), true));
            }
        }
        while (KEY_WAYPOINTS.consumeClick()) {
            if (minecraft.gui.screen() == null && minecraft.level != null) {
                minecraft.gui.setScreen(new BrowserWaypointsScreen(null));
            }
        }
        BrowserZoom.tick(minecraft);
        BrowserDynamicLights.tick(minecraft);
        BrowserMapStore.tick(minecraft, paused);
        if (!paused) {
            BrowserQol.tick(minecraft);
            BrowserMinimap.tick(minecraft);
        }
    }

    private static void status(final Minecraft minecraft, final String key, final boolean on) {
        minecraft.gui.hud.setOverlayMessage(Component.translatable(key,
                on ? Component.translatable("options.on") : Component.translatable("options.off")), false);
    }
}
