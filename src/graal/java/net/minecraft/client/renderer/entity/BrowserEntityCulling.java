package net.minecraft.client.renderer.entity;

import it.unimi.dsi.fastutil.longs.LongIterator;
import net.minecraft.client.Camera;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.LevelRenderer;
import net.minecraft.client.renderer.SectionOcclusionGraph;
import net.minecraft.client.renderer.ViewArea;
import net.minecraft.client.renderer.chunk.CompiledSectionMesh;
import net.minecraft.client.renderer.chunk.SectionRenderDispatcher;
import net.minecraft.client.renderer.culling.Frustum;
import net.minecraft.client.renderer.extract.LevelExtractor;
import net.minecraft.core.BlockPos;
import net.minecraft.core.SectionPos;
import net.minecraft.server.level.ChunkTrackingView;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.Leashable;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.phys.AABB;
import org.graalvm.webimage.api.JS;

/**
 * Occlusion culling for entities (build 24).
 *
 * <p>Vanilla ({@code LevelExtractor.isEntityVisible}) draws an entity when its
 * renderer's frustum test passes and the section at its block position is
 * compiled; it does not ask the section occlusion graph, so mobs in caves
 * under the player, behind hills or inside other closed spaces are extracted,
 * animated and drawn every frame and then hidden by the depth test. Block
 * entities already go through the graph (they are taken from the visible
 * sections), so only entities are handled here.</p>
 *
 * <p>This helper replaces the one {@code isEntityVisible} call in
 * {@code extractVisibleEntities}. It calls vanilla's method first; only when
 * vanilla says "draw" can it say "do not draw", and only when every section
 * the entity can paint into has no node in {@link SectionOcclusionGraph}.</p>
 *
 * <p>Why a section without a node cannot be seen: the graph is a breadth-first
 * search from the camera's section through section faces, stepping from face A
 * to face B of a section only when its {@code VisGraph} connects them through
 * blocks that are not {@code isSolidRender} (full opaque cubes), and never
 * stepping back along an axis it already moved along. A straight line of
 * sight from the eye to a point of the entity crosses a chain of sections that
 * is monotonic on every axis, enters and leaves each through faces joined by
 * the non-opaque cells the line passes through, and so every section on it
 * gets a node (by induction on the search's steps, which equal the chain's
 * length). Two parts of the search are heuristics that can drop a section
 * that is in fact visible, and both are excluded here:</p>
 * <ul>
 * <li>the ray-march test for sections more than 3 sections away on some axis
 *     ({@code distantFromCamera}, 60 blocks): only sections within 3 of the
 *     camera's section on every axis are culled (a monotonic chain to such a
 *     section never leaves that box, so the test never ran on it);</li>
 * <li>sections whose chunk the search is still waiting for stop it: no culling
 *     in a frame where such a chunk is within that box.</li>
 * </ul>
 * <p>The search also stops, while drawing nothing, at sections not compiled yet
 * ({@code UNCOMPILED.facesCanSeeEachother} is false) and lags one update behind
 * sections compiled since ({@code schedulePropagationFrom}): no culling in a
 * frame with an uncompiled section in the box or a propagation pending. And the
 * graph must be this camera's: its camera section must be the node with step 0
 * (a full update from another section, still running or stale, turns culling
 * off until it lands). Partial updates only add nodes.</p>
 *
 * <p>What an entity paints outside its own culling box is kept: the box is the
 * renderer's own {@code getBoundingBoxForCulling} (what vanilla's frustum test
 * uses) widened by 1 block and by the last tick's movement (interpolation);
 * shadows (only drawn within 16 blocks) keep entities within 18 blocks when
 * entity shadows are on; renderers that draw beyond their box or decide
 * visibility themselves (beams, fishing lines, end crystals, the dragon,
 * lightning, displays, shulkers, falling blocks) are never culled; nor are
 * players, named or glowing entities (name tags and outlines show through
 * walls), leashed entities (the leash reaches the holder), the camera entity,
 * the crosshair target, the player's vehicle and passengers, and anything
 * within one section of the camera's section.</p>
 *
 * <p>Side effects: vanilla resets {@code xOld/yOld/zOld} of an entity it
 * extracts on its first tick ({@code tickCount == 0}); a culled entity skips
 * that, which only matters for drawing it (the next tick overwrites them).
 * The debug screen's rendered-entity count drops by the culled entities.</p>
 *
 * <p>{@code ?mcweb_entity_cull=0} turns it off.</p>
 */
public final class BrowserEntityCulling {
    /** {@code SectionOcclusionGraph.MINIMUM_ADVANCED_CULLING_SECTION_DISTANCE}: blockToSectionCoord(60). */
    private static final int NEAR = 3;
    /** Shadows are drawn up to 16 blocks from the camera ({@code EntityRenderer.extractShadow}). */
    private static final double SHADOW_KEEP_SQ = 18.0 * 18.0;
    private static final double MARGIN = 1.0;

    private static int configured = -1;
    private static boolean active;
    private static SectionOcclusionGraph graph;
    private static ViewArea viewArea;
    private static int cameraX;
    private static int cameraY;
    private static int cameraZ;
    private static int viewDistance;
    private static int minSectionY;
    private static int maxSectionY;
    private static final BlockPos.MutableBlockPos probe = new BlockPos.MutableBlockPos();
    /** Entities culled in the frame being extracted, and in the last one (for a perf overlay). */
    private static int culled;
    private static int culledLastFrame;

    private BrowserEntityCulling() {
    }

    @JS.Coerce
    @JS(value = "return new URLSearchParams(globalThis.location?.search || '').get('mcweb_entity_cull') !== '0';",
            args = {})
    private static native boolean pageWantsEntityCulling();

    private static boolean enabled() {
        if (configured < 0) {
            boolean wanted;
            try {
                wanted = pageWantsEntityCulling();
            } catch (Throwable notInBrowser) {
                wanted = false;
            }
            configured = wanted ? 1 : 0;
        }
        return configured == 1;
    }

    public static int culledLastFrame() {
        return culledLastFrame;
    }

    /**
     * Inserted at the start of {@code LevelExtractor.extractVisibleEntities}:
     * decides once per frame whether the occlusion graph can be trusted.
     */
    public static void beginFrame(Camera camera) {
        culledLastFrame = culled;
        culled = 0;
        active = false;
        graph = null;
        viewArea = null;
        if (!enabled()) {
            return;
        }
        try {
            Minecraft minecraft = Minecraft.getInstance();
            LevelRenderer levelRenderer = minecraft.levelRenderer;
            SectionOcclusionGraph occlusion = levelRenderer.sectionOcclusionGraph();
            ViewArea area = levelRenderer.viewArea();
            if (minecraft.level == null || occlusion == null || area == null) {
                return;
            }
            // initializeQueueForFullUpdate starts at the section of camera.blockPos.
            BlockPos eye = camera.blockPosition();
            SectionRenderDispatcher.RenderSection eyeSection = area.getRenderSectionAt(eye);
            if (eyeSection == null || eyeSection.getSectionNode() != SectionPos.asLong(eye)) {
                return;
            }
            SectionOcclusionGraph.Node start = occlusion.getNode(eyeSection);
            if (start == null || start.step != 0) {
                return;
            }
            int sx = SectionPos.blockToSectionCoord(eye.getX());
            int sy = SectionPos.blockToSectionCoord(eye.getY());
            int sz = SectionPos.blockToSectionCoord(eye.getZ());
            for (LongIterator it = occlusion.expectedChunks().iterator(); it.hasNext(); ) {
                long chunk = it.nextLong();
                if (Math.abs(ChunkPos.getX(chunk) - sx) <= NEAR && Math.abs(ChunkPos.getZ(chunk) - sz) <= NEAR) {
                    return;
                }
            }
            // Sections compiled (or no longer empty) since the last update have not
            // propagated yet: what lies behind them has no node although it may be seen.
            if (!occlusion.currentGraph.get().sectionsToPropagateFrom().isEmpty()) {
                return;
            }
            int distance = area.getViewDistance();
            int minY = area.minSectionY();
            int maxY = area.maxSectionY();
            // An uncompiled section stops the search (UNCOMPILED.facesCanSeeEachother is
            // false) but draws nothing, so what is behind it shows through.
            for (int y = sy - NEAR; y <= sy + NEAR; y++) {
                if (y < minY || y > maxY || Math.abs(y - sy) > distance) {
                    continue;
                }
                for (int z = sz - NEAR; z <= sz + NEAR; z++) {
                    for (int x = sx - NEAR; x <= sx + NEAR; x++) {
                        if (!ChunkTrackingView.isInViewDistance(sx, sz, distance, x, z)) {
                            continue;
                        }
                        SectionRenderDispatcher.RenderSection section = area.getRenderSectionAt(
                                probe.set(SectionPos.sectionToBlockCoord(x), SectionPos.sectionToBlockCoord(y),
                                        SectionPos.sectionToBlockCoord(z)));
                        if (section == null || section.getSectionNode() != SectionPos.asLong(x, y, z)
                                || section.getSectionMesh() == CompiledSectionMesh.UNCOMPILED) {
                            return;
                        }
                    }
                }
            }
            graph = occlusion;
            viewArea = area;
            cameraX = sx;
            cameraY = sy;
            cameraZ = sz;
            viewDistance = distance;
            minSectionY = minY;
            maxSectionY = maxY;
            active = true;
        } catch (RuntimeException unexpected) {
            active = false;
        }
    }

    /** Replaces {@code this.isEntityVisible(entity, frustum, camX, camY, camZ)} in extractVisibleEntities. */
    public static boolean isEntityVisible(LevelExtractor extractor, Entity entity, Frustum frustum,
            double camX, double camY, double camZ) {
        if (!extractor.isEntityVisible(entity, frustum, camX, camY, camZ)) {
            return false;
        }
        if (!active) {
            return true;
        }
        try {
            if (hidden(entity, camX, camY, camZ)) {
                culled++;
                return false;
            }
        } catch (RuntimeException unexpected) {
            active = false;
        }
        return true;
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    private static boolean hidden(Entity entity, double camX, double camY, double camZ) {
        Minecraft minecraft = Minecraft.getInstance();
        if (entity instanceof Player || entity == minecraft.getCameraEntity() || entity == minecraft.crosshairPickEntity
                || entity.hasCustomName() || minecraft.shouldEntityAppearGlowing(entity)) {
            return false;
        }
        Player player = minecraft.player;
        if (player != null && (entity.hasIndirectPassenger(player) || player.hasIndirectPassenger(entity))) {
            return false;
        }
        if (entity instanceof Leashable leashable && leashable.getLeashHolder() != null) {
            return false;
        }
        EntityRenderer renderer = minecraft.getEntityRenderDispatcher().getRenderer(entity);
        if (renderer == null || ownVisibility(renderer) || !renderer.affectedByCulling(entity)) {
            return false;
        }
        if (minecraft.options.entityShadows().get() && entity.distanceToSqr(camX, camY, camZ) < SHADOW_KEEP_SQ) {
            return false;
        }
        AABB box = renderer.getBoundingBoxForCulling(entity);
        if (box.hasNaN() || box.getSize() == 0.0) {
            // EntityRenderer.shouldRender's own fallback.
            box = new AABB(entity.getX() - 2.0, entity.getY() - 2.0, entity.getZ() - 2.0,
                    entity.getX() + 2.0, entity.getY() + 2.0, entity.getZ() + 2.0);
        }
        // Drawn at the interpolated position: cover last tick's position too.
        double dx = entity.xOld - entity.getX();
        double dy = entity.yOld - entity.getY();
        double dz = entity.zOld - entity.getZ();
        if (!Double.isFinite(dx) || !Double.isFinite(dy) || !Double.isFinite(dz)) {
            return false;
        }
        int x0 = SectionPos.blockToSectionCoord(Math.min(box.minX, box.minX + dx) - MARGIN);
        int y0 = SectionPos.blockToSectionCoord(Math.min(box.minY, box.minY + dy) - MARGIN);
        int z0 = SectionPos.blockToSectionCoord(Math.min(box.minZ, box.minZ + dz) - MARGIN);
        int x1 = SectionPos.blockToSectionCoord(Math.max(box.maxX, box.maxX + dx) + MARGIN);
        int y1 = SectionPos.blockToSectionCoord(Math.max(box.maxY, box.maxY + dy) + MARGIN);
        int z1 = SectionPos.blockToSectionCoord(Math.max(box.maxZ, box.maxZ + dz) + MARGIN);
        if (x1 - x0 > 2 || y1 - y0 > 2 || z1 - z0 > 2) {
            return false;
        }
        for (int y = y0; y <= y1; y++) {
            for (int z = z0; z <= z1; z++) {
                for (int x = x0; x <= x1; x++) {
                    if (!sectionHidden(x, y, z)) {
                        return false;
                    }
                }
            }
        }
        return true;
    }

    /** True only for a section the graph is exact about and has no node for. */
    private static boolean sectionHidden(int x, int y, int z) {
        int ax = Math.abs(x - cameraX);
        int ay = Math.abs(y - cameraY);
        int az = Math.abs(z - cameraZ);
        if (ax > NEAR || ay > NEAR || az > NEAR || Math.max(ax, Math.max(ay, az)) <= 1) {
            return false;
        }
        if (y < minSectionY || y > maxSectionY || ay > viewDistance
                || !ChunkTrackingView.isInViewDistance(cameraX, cameraZ, viewDistance, x, z)) {
            return false;
        }
        SectionRenderDispatcher.RenderSection section = viewArea.getRenderSectionAt(
                probe.set(SectionPos.sectionToBlockCoord(x), SectionPos.sectionToBlockCoord(y),
                        SectionPos.sectionToBlockCoord(z)));
        if (section == null || section.getSectionNode() != SectionPos.asLong(x, y, z)) {
            return false;
        }
        return graph.getNode(section) == null;
    }

    /**
     * Renderers that decide visibility themselves ({@code shouldRender} or
     * {@code affectedByCulling} overridden in 26.2) or draw beyond their box.
     */
    private static boolean ownVisibility(EntityRenderer<?, ?> renderer) {
        return renderer instanceof GuardianRenderer
                || renderer instanceof FishingHookRenderer
                || renderer instanceof EndCrystalRenderer
                || renderer instanceof EnderDragonRenderer
                || renderer instanceof LightningBoltRenderer
                || renderer instanceof DisplayRenderer
                || renderer instanceof ShulkerRenderer
                || renderer instanceof FallingBlockRenderer;
    }
}
