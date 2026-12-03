package net.minecraft.client.gui.screens.options;

import net.minecraft.client.BrowserMods;
import net.minecraft.client.Options;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

/**
 * Options → MC-Web Mods: one page with every mod's switches, grouped by mod.
 * Changes apply at once and are saved to options.txt when the screen closes
 * (OptionsSubScreen.removed).
 */
public class BrowserModsScreen extends OptionsSubScreen {
    public BrowserModsScreen(final Screen lastScreen, final Options options) {
        super(lastScreen, options, Component.translatable("mcweb.options.title"));
    }

    @Override
    protected void addOptions() {
        this.list.addHeader(Component.translatable("mcweb.options.header.appleskin"));
        this.list.addSmall(BrowserMods.APPLESKIN_TOOLTIP, BrowserMods.APPLESKIN_SATURATION,
                BrowserMods.APPLESKIN_HUNGER_PREVIEW, BrowserMods.APPLESKIN_HEALTH_PREVIEW,
                BrowserMods.APPLESKIN_EXHAUSTION);
        this.list.addHeader(Component.translatable("mcweb.options.header.mousetweaks"));
        this.list.addSmall(BrowserMods.MT_RMB, BrowserMods.MT_LMB_ITEM, BrowserMods.MT_LMB_SHIFT,
                BrowserMods.MT_WHEEL, BrowserMods.MT_WHEEL_ORDER, BrowserMods.MT_WHEEL_INVERT);
        this.list.addHeader(Component.translatable("mcweb.options.header.minimap"));
        this.list.addSmall(BrowserMods.MINIMAP, BrowserMods.MINIMAP_POSITION, BrowserMods.MINIMAP_SIZE,
                BrowserMods.MINIMAP_SHAPE, BrowserMods.MINIMAP_ZOOM, BrowserMods.MINIMAP_ROTATE, BrowserMods.MINIMAP_CAVES,
                BrowserMods.MINIMAP_COORDS, BrowserMods.MINIMAP_BIOME, BrowserMods.MINIMAP_ENTITIES,
                BrowserMods.MINIMAP_WAYPOINTS, BrowserMods.MINIMAP_DEATH_POINT);
        this.list.addHeader(Component.translatable("mcweb.options.header.worldmap"));
        this.list.addSmall(BrowserMods.WORLD_MAP, BrowserMods.WAYPOINTS_IN_WORLD);
        this.list.addHeader(Component.translatable("mcweb.options.header.dynlights"));
        this.list.addSmall(BrowserMods.DYNLIGHTS, BrowserMods.DYNLIGHTS_ENTITIES, BrowserMods.DYNLIGHTS_WATER);
        this.list.addHeader(Component.translatable("mcweb.options.header.zoom"));
        this.list.addSmall(BrowserMods.ZOOM, BrowserMods.ZOOM_AMOUNT, BrowserMods.ZOOM_TOGGLE,
                BrowserMods.ZOOM_SCROLL, BrowserMods.ZOOM_SMOOTH, BrowserMods.ZOOM_CINEMATIC,
                BrowserMods.ZOOM_SENSITIVITY);
        this.list.addHeader(Component.translatable("mcweb.options.header.qol"));
        this.list.addSmall(BrowserMods.QOL_EFFECT_TIMERS, BrowserMods.QOL_DURABILITY, BrowserMods.QOL_REFILL,
                BrowserMods.QOL_DEATH_COORDS, BrowserMods.QOL_CONTAINER_PREVIEW, BrowserMods.QOL_MOB_PARTICLES,
                BrowserMods.QOL_CONNECTED_GLASS);
    }
}
