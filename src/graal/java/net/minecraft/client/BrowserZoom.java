package net.minecraft.client;

import net.minecraft.client.player.LocalPlayer;
import net.minecraft.util.Mth;

/**
 * OptiFine-style zoom (MC-Web mods, own code; Zoomify/OptiFine behaviour).
 *
 * <p>Hold the zoom key (C) to divide the field of view by the chosen amount
 * (2x–10x, default 4x); with "toggle" the key switches it on and off. While
 * zoomed, the scroll wheel zooms further in or out instead of changing the
 * hotbar slot, mouse sensitivity drops with the zoom so aiming stays steady,
 * and the cinematic camera can be switched on for the duration.</p>
 *
 * <p>Hooks (build.gradle, "mods" pre-pass): {@code Camera.calculateFov}'s
 * result goes through {@link #modifyFov}; {@code MouseHandler.turnPlayer}'s
 * one {@code LocalPlayer.turn} call goes through {@link #turn};
 * {@code MouseHandler.onScroll} asks {@link #onScroll} first.</p>
 */
public final class BrowserZoom {
    private static final double SCROLL_STEP = 1.25;

    private static float current = 1.0F;
    private static long lastNanos;
    private static int scrollSteps;
    private static boolean toggled;
    private static boolean active;
    private static boolean cinematicSet;
    private static boolean previousSmoothCamera;

    private BrowserZoom() {
    }

    /** Client tick: the toggle key, and the cinematic camera on/off edges. */
    static void tick(final Minecraft minecraft) {
        if (BrowserMods.ZOOM_TOGGLE.get()) {
            while (BrowserMods.KEY_ZOOM.consumeClick()) {
                toggled = !toggled;
            }
        } else {
            while (BrowserMods.KEY_ZOOM.consumeClick()) {
                // Hold mode reads isDown(); drop queued clicks so a later switch to toggle mode starts clean.
            }
            toggled = false;
        }
        boolean wanted = wanted(minecraft);
        if (wanted && BrowserMods.ZOOM_CINEMATIC.get() && !cinematicSet) {
            previousSmoothCamera = minecraft.options.smoothCamera;
            minecraft.options.smoothCamera = true;
            cinematicSet = true;
        } else if (!wanted && cinematicSet) {
            minecraft.options.smoothCamera = previousSmoothCamera;
            cinematicSet = false;
        }
        if (!wanted) {
            scrollSteps = 0;
        }
    }

    private static boolean wanted(final Minecraft minecraft) {
        if (!BrowserMods.ZOOM.get() || minecraft.player == null || minecraft.gui.screen() != null) {
            return false;
        }
        return BrowserMods.ZOOM_TOGGLE.get() ? toggled : BrowserMods.KEY_ZOOM.isDown();
    }

    private static float target(final Minecraft minecraft) {
        if (!wanted(minecraft)) {
            return 1.0F;
        }
        double amount = BrowserMods.ZOOM_AMOUNT.get() * Math.pow(SCROLL_STEP, scrollSteps);
        return (float) Mth.clamp(amount, 1.5, 64.0);
    }

    /** Camera.calculateFov, every frame: the vanilla FOV divided by the current zoom. */
    public static float modifyFov(final float fov) {
        Minecraft minecraft = Minecraft.getInstance();
        float target = target(minecraft);
        long now = System.nanoTime();
        float dt = lastNanos == 0L ? 0.0F : Math.min((now - lastNanos) / 1.0E9F, 0.25F);
        lastNanos = now;
        if (!BrowserMods.ZOOM_SMOOTH.get() || dt <= 0.0F) {
            current = target;
        } else {
            // Exponential ease (about 90% of the way in 0.15 s), in log space so
            // zooming in and out feel the same.
            float k = 1.0F - (float) Math.exp(-dt * 15.0F);
            current = (float) Math.exp(Math.log(current) + (Math.log(target) - Math.log(current)) * k);
            if (Math.abs(current - target) < 0.002F) {
                current = target;
            }
        }
        active = current > 1.001F;
        return active ? fov / current : fov;
    }

    /** MouseHandler.turnPlayer: slower turning while zoomed. */
    public static void turn(final LocalPlayer player, final double dx, final double dy) {
        if (active && BrowserMods.ZOOM_SENSITIVITY.get()) {
            double scale = 1.0 / current;
            player.turn(dx * scale, dy * scale);
        } else {
            player.turn(dx, dy);
        }
    }

    /** MouseHandler.onScroll, before vanilla: the wheel zooms while the zoom key is held. */
    public static boolean onScroll(final long handle, final double xoffset, final double yoffset) {
        Minecraft minecraft = Minecraft.getInstance();
        if (!BrowserMods.ZOOM_SCROLL.get() || !wanted(minecraft) || yoffset == 0.0) {
            return false;
        }
        scrollSteps = Mth.clamp(scrollSteps + (yoffset > 0.0 ? 1 : -1), -6, 8);
        return true;
    }
}
