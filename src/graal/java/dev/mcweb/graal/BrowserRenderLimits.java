package dev.mcweb.graal;

/**
 * Render distances shortened on weak devices.
 *
 * <p>{@code BlockEntityRenderer.getViewDistance()}'s default of 64 blocks is
 * routed here by an exact-counted bytecode seam in build.gradle. Chests,
 * signs, banners, beds and skulls are each drawn as their own model; on the
 * 2-core Chromebook they stop being drawn past 32 blocks, which at its default
 * render distance of 5 chunks is most of the way to the fog anyway.</p>
 */
public final class BrowserRenderLimits {
    private static final int LOW_END_BLOCK_ENTITY_DISTANCE = 32;
    private static final int BLOCK_ENTITY_DISTANCE = 64;

    private BrowserRenderLimits() {
    }

    public static int blockEntityViewDistance() {
        return BrowserMinecraftMain.lowEnd() ? LOW_END_BLOCK_ENTITY_DISTANCE : BLOCK_ENTITY_DISTANCE;
    }
}
