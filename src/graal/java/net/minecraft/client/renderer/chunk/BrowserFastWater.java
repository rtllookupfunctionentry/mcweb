package net.minecraft.client.renderer.chunk;

import com.mojang.blaze3d.buffers.GpuBufferSlice;
import com.mojang.blaze3d.systems.RenderPass;
import com.mojang.blaze3d.textures.GpuSampler;
import com.mojang.blaze3d.vertex.VertexConsumer;
import com.oracle.svm.webimage.annotation.JSRawCall;
import dev.mcweb.graal.webgpu.BrowserGpu;
import it.unimi.dsi.fastutil.ints.Int2ObjectOpenHashMap;
import it.unimi.dsi.fastutil.longs.LongIterator;
import it.unimi.dsi.fastutil.longs.LongOpenHashSet;
import it.unimi.dsi.fastutil.objects.ObjectArrayList;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.IdentityHashMap;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.client.color.block.BlockColors;
import net.minecraft.client.renderer.LevelRenderer;
import net.minecraft.client.renderer.block.BlockAndTintGetter;
import net.minecraft.client.renderer.block.BlockQuadOutput;
import net.minecraft.client.renderer.block.BlockStateModelSet;
import net.minecraft.client.renderer.block.BrowserConnectedTextures;
import net.minecraft.client.renderer.block.FluidRenderer;
import net.minecraft.client.renderer.block.FluidStateModelSet;
import net.minecraft.client.renderer.block.ModelBlockRenderer;
import net.minecraft.client.renderer.block.dispatch.BlockStateModel;
import net.minecraft.client.renderer.block.dispatch.BlockStateModelPart;
import net.minecraft.client.renderer.block.dispatch.SingleVariant;
import net.minecraft.client.resources.model.geometry.BakedQuad;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.SectionPos;
import net.minecraft.util.RandomSource;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.material.Fluid;
import net.minecraft.world.level.material.FluidState;
import net.minecraft.world.phys.Vec3;
import org.graalvm.webimage.api.JS;

/**
 * Build 24: water and the other translucent blocks (stained glass and panes,
 * ice, slime, honey, tinted glass, nether portals, the water of waterlogged
 * blocks) on the fast-terrain path of the WebGL2 renderer. See
 * {@link BrowserFastTerrain} for the opaque half.
 *
 * <p>Vanilla puts every TRANSLUCENT quad of a section in one mesh (vertex
 * format BLOCK, 28 bytes: position f32x3, colour RGBA8, UV0 f32x2, UV2
 * s16x2), in the order {@code SectionCompiler.compile} meets them: blocks in
 * {@code BlockPos.betweenClosed} order (x fastest, then y, then z), and per
 * block the fluid's quads before the model's. It sorts the quads back to front
 * ({@code MeshData.sortQuads}: centroid = (vertex 0 + vertex 2) / 2, key =
 * {@code Vector3f.distanceSquared} to the camera, stable merge sort, farthest
 * first) and sorts again when the camera moves ({@code LevelRenderer.scheduleResort},
 * {@code ResortTransparencyTask}). The translucent pass draws the sections
 * far to near (the TRANSLUCENT draw list reversed) with blending on and depth
 * writes on.</p>
 *
 * <p>Here a section's translucent layer is either the page's or vanilla's,
 * never split. The page takes it when every block that has TRANSLUCENT quads
 * is one the page can take: a fluid whose model is in the TRANSLUCENT layer
 * (water), or a model whose quads are all TRANSLUCENT and that has no block
 * entity. The quads themselves still come from vanilla: the capture runs
 * {@link FluidRenderer#tesselate} and {@link ModelBlockRenderer#tesselateBlock}
 * (flat lighting, as {@code SectionCompiler} with smooth lighting off) in
 * betweenClosed order into a recorder ({@link Sink}) that keeps exactly what
 * {@code BufferBuilder.addVertex} would write. Vanilla then skips those
 * fluids ({@link #tesselateFluid}) and models ({@code BrowserFastTerrain.renderShape}).
 * A water block whose six neighbours are all the same fluid is skipped without
 * the call: {@code FluidRenderer.tesselate} draws nothing for it either.</p>
 *
 * <p>The page (webgl2-host.js) rebuilds the 28-byte vertices bit for bit, sorts
 * with the same float arithmetic on its Worker, and draws with a GLSL port of
 * terrain.vsh/terrain.fsh (ALPHA_CUTOUT 0.1, ChunkVisibility) under
 * TRANSLUCENT_TERRAIN's state. Its sections are drawn inside the translucent
 * pass in vanilla's order, interleaved with the sections vanilla still draws
 * ({@link #drawTranslucent}). Resorting follows vanilla's rules: the redirected
 * {@code hasTranslucentGeometry}/{@code resortTransparency} in
 * {@code LevelRenderer.scheduleResort} send the camera the
 * {@code ResortTransparencyTask} would use, under the same cancel rule.</p>
 *
 * <p>{@code ?mcweb_ft_water=0} turns it off (build 23 behaviour).</p>
 */
public final class BrowserFastWater {
    static final int KIND_TSECTION = 5;
    static final int KIND_RESORT = 6;
    static final int KIND_TDRAW = 8;
    /** [5, sx, sy, sz, quads, stream ints, origin x, y, z (float bits)]; 0 quads drops the mesh. */
    private static final int TSECTION_HEADER_INTS = 9;
    /** x, y, z (float bits), colour (ARGB), u, v (float bits), packed light. */
    private static final int VERTEX_INTS = 7;
    private static final int QUAD_INTS = 4 * VERTEX_INTS;
    /** Vanilla's key of the one TRANSLUCENT draw group (prepareChunkRenders' combinedHash seed). */
    private static final int TRANSLUCENT_GROUP = 173;
    /** DefaultVertexFormat.BLOCK's vertex size. */
    private static final int BLOCK_VERTEX_BYTES = 28;
    private static final int PLAN_NONE = -1;
    private static final int PLAN_PAGE = -2;
    private static final Direction[] DIRECTIONS = Direction.values();

    private static boolean enabled;
    private static boolean reportedMismatch;
    private static boolean reportedFailure;

    // The compiler's model sets, noted by SectionCompiler's constructor (pre-pass).
    private static BlockStateModelSet notedBlockModels;
    private static FluidStateModelSet notedFluidModels;

    // Tables, rebuilt when the model sets change.
    private static BlockStateModelSet models;
    private static FluidStateModelSet fluidModels;
    private static FluidRenderer fluidRenderer;
    private static BlockColors modelColors;
    private static ModelBlockRenderer modelRenderer;
    private static final IdentityHashMap<FluidState, Boolean> pageFluid = new IdentityHashMap<>();
    /** Bit 0: TRANSLUCENT quads, bit 1: other quads; per SingleVariant state and per part. */
    private static final IdentityHashMap<BlockState, Integer> stateBits = new IdentityHashMap<>();
    private static final IdentityHashMap<BlockStateModelPart, Integer> partBits = new IdentityHashMap<>();
    private static boolean cutoutLeaves;

    // The section being captured (main thread only). Cells are z << 8 | y << 4 | x, so
    // set bits in increasing order are BlockPos.betweenClosed's order.
    private static final long[] fluidCells = new long[64];
    private static final long[] modelCells = new long[64];
    private static boolean ownable;
    private static int candidates;
    private static final Sink sink = new Sink();
    private static final BlockPos.MutableBlockPos pos = new BlockPos.MutableBlockPos();
    private static final RandomSource random = RandomSource.createThreadLocalInstance(0L);
    private static final List<BlockStateModelPart> parts = new ArrayList<>();

    /** Sections whose translucent layer the page holds (non-empty). */
    private static final LongOpenHashSet ftTranslucent = new LongOpenHashSet();
    private static int[] plan = new int[1024];

    private static final FluidRenderer.Output FLUID_OUTPUT = layer -> {
        if (layer != ChunkSectionLayer.TRANSLUCENT) {
            throw new IllegalStateException("fluid layer " + layer);
        }
        return sink;
    };
    private static final BlockQuadOutput MODEL_OUTPUT = (x, y, z, quad, instance) -> {
        if (quad.materialInfo().layer() != ChunkSectionLayer.TRANSLUCENT) {
            throw new IllegalStateException("model layer " + quad.materialInfo().layer());
        }
        sink.putBlockBakedQuad(x, y, z, quad, instance);
    };

    private BrowserFastWater() {
    }

    // ---- configuration ----

    @JS.Coerce
    @JS(value = "return !!globalThis.mcWebGL?.ftInitWater"
            + " && new URLSearchParams(globalThis.location?.search || '').get('mcweb_ft_water') !== '0';",
            args = {})
    private static native boolean pageWantsFastWater();

    @JSRawCall
    @JS(value = "getExport('mcweb.ft.result')(globalThis.mcWebGL.ftInitWater() | 0);", args = {})
    private static native void initWaterRaw();

    /** Called once by BrowserFastTerrain after the page's fast terrain started. */
    static void configure() {
        enabled = false;
        try {
            if (pageWantsFastWater()) {
                BrowserFastTerrain.result = 0;
                initWaterRaw();
                enabled = BrowserFastTerrain.result == 1;
            }
        } catch (Throwable failure) {
            BrowserGpu.reportProgress("fastwater:init-failed:" + failure);
            enabled = false;
        }
        BrowserGpu.reportProgress("fastwater:" + (enabled ? "on" : "off"));
    }

    static boolean enabled() {
        return enabled;
    }

    /** Fast terrain turned off, or the resources changed (the page dropped everything). */
    static void reset(boolean off) {
        if (off) {
            enabled = false;
        }
        ftTranslucent.clear();
        stateBits.clear();
        partBits.clear();
        pageFluid.clear();
        models = null;
        java.util.Arrays.fill(fluidCells, 0L);
        java.util.Arrays.fill(modelCells, 0L);
    }

    /**
     * Pre-pass hook at the end of {@code SectionCompiler.<init>}: the compiler's
     * own model sets, so the capture uses the FluidStateModelSet vanilla's
     * compile would use (capture only receives the block models).
     */
    public static void noteModelSets(BlockStateModelSet blockModels, FluidStateModelSet fluids) {
        notedBlockModels = blockModels;
        notedFluidModels = fluids;
        BrowserConnectedTextures.noteModelSet(blockModels);
    }

    // ---- capture (from BrowserFastTerrain.captureSection) ----

    /** Start of a section's capture; true when its translucent layer may go to the page. */
    static boolean begin(BlockStateModelSet blockModels, BlockColors colors) {
        java.util.Arrays.fill(fluidCells, 0L);
        java.util.Arrays.fill(modelCells, 0L);
        candidates = 0;
        sink.reset();
        ownable = false;
        if (!enabled) {
            return false;
        }
        FluidStateModelSet fluids = blockModels == notedBlockModels ? notedFluidModels : null;
        if (fluids == null) {
            return false;
        }
        if (blockModels != models) {
            models = blockModels;
            stateBits.clear();
            partBits.clear();
        }
        if (fluids != fluidModels) {
            fluidModels = fluids;
            fluidRenderer = new FluidRenderer(fluids);
            pageFluid.clear();
        }
        if (colors != modelColors) {
            modelColors = colors;
            // SectionCompiler's renderer with smooth lighting off (capture never runs with it on).
            modelRenderer = new ModelBlockRenderer(false, true, colors);
        }
        cutoutLeaves = Minecraft.getInstance().options.cutoutLeaves().get();
        ownable = true;
        return true;
    }

    /** A fluid block; true when its quads go to the page (if the section's layer does). */
    static boolean noteFluid(FluidState fluid, int x, int y, int z) {
        Boolean page = pageFluid.get(fluid);
        if (page == null) {
            page = fluidModels.get(fluid).layer() == ChunkSectionLayer.TRANSLUCENT;
            pageFluid.put(fluid, page);
        }
        if (!page) {
            return false;
        }
        int cell = (z << 8) | (y << 4) | x;
        fluidCells[cell >>> 6] |= 1L << (cell & 63);
        candidates++;
        return true;
    }

    /**
     * A MODEL block the opaque path did not take. Returns 1 when the page takes
     * its quads (all TRANSLUCENT, no block entity), 0 when it has no TRANSLUCENT
     * quads (vanilla keeps it, no effect here), -1 when vanilla keeps it although
     * it has TRANSLUCENT quads: then the section's whole translucent layer stays
     * vanilla's.
     */
    static int noteModel(BlockState state, boolean takeable, int x, int y, int z, BlockPos at) {
        if (ModelBlockRenderer.forceOpaque(cutoutLeaves, state)) {
            return 0; // every quad goes to SOLID
        }
        BlockStateModel model = models.get(state);
        if (model == null) {
            return 0;
        }
        int bits;
        Integer known = stateBits.get(state);
        if (known != null) {
            bits = known;
        } else {
            // ModelBlockRenderer.tesselateBlock's parts: the same seeded random.
            random.setSeed(state.getSeed(at));
            parts.clear();
            model.collectParts(random, parts);
            bits = 0;
            for (int i = 0, n = parts.size(); i < n; i++) {
                bits |= partBits(parts.get(i));
            }
            parts.clear();
            if (model instanceof SingleVariant) {
                stateBits.put(state, bits);
            }
        }
        if ((bits & 1) == 0) {
            return 0;
        }
        if (bits == 1 && takeable) {
            int cell = (z << 8) | (y << 4) | x;
            modelCells[cell >>> 6] |= 1L << (cell & 63);
            candidates++;
            return 1;
        }
        ownable = false;
        return -1;
    }

    private static int partBits(BlockStateModelPart part) {
        Integer known = partBits.get(part);
        if (known != null) {
            return known;
        }
        int bits = 0;
        for (int l = 0; l < 7; l++) {
            for (BakedQuad quad : part.getQuads(l < 6 ? DIRECTIONS[l] : null)) {
                bits |= quad.materialInfo().layer() == ChunkSectionLayer.TRANSLUCENT ? 1 : 2;
            }
        }
        partBits.put(part, bits);
        return bits;
    }

    /**
     * End of the capture, before the shell states are cleared: tessellates the
     * page's translucent blocks and queues the section for the page. Returns
     * true when the page owns the section's translucent layer (possibly empty).
     */
    static boolean finish(SectionPos section, long key, RenderSectionRegion region, int ox, int oy, int oz) {
        if (!ownable) {
            java.util.Arrays.fill(fluidCells, 0L);
            java.util.Arrays.fill(modelCells, 0L);
            drop(section, key);
            return false;
        }
        if (candidates > 0) {
            try {
                tesselate(region, ox, oy, oz);
            } catch (Throwable failure) {
                // Vanilla tessellates them all again and fails (or not) the same way.
                java.util.Arrays.fill(fluidCells, 0L);
                java.util.Arrays.fill(modelCells, 0L);
                sink.reset();
                drop(section, key);
                if (!reportedFailure) {
                    reportedFailure = true;
                    BrowserGpu.reportProgress("fastwater:tesselate-failed:" + failure);
                }
                return false;
            }
        }
        if (sink.quads == 0) {
            drop(section, key); // vanilla would have no translucent geometry either
            return true;
        }
        // The camera vanilla's CompileTask sorts this compile with (createVertexSorting).
        Vec3 camera = dispatcherCamera();
        ftTranslucent.add(key);
        BrowserFastTerrain.ensureOut(TSECTION_HEADER_INTS + sink.length);
        int[] out = BrowserFastTerrain.out;
        int o = BrowserFastTerrain.outLength;
        out[o++] = KIND_TSECTION;
        out[o++] = section.x();
        out[o++] = section.y();
        out[o++] = section.z();
        out[o++] = sink.quads;
        out[o++] = sink.length;
        out[o++] = Float.floatToRawIntBits((float) (camera.x - (double) section.minBlockX()));
        out[o++] = Float.floatToRawIntBits((float) (camera.y - (double) section.minBlockY()));
        out[o++] = Float.floatToRawIntBits((float) (camera.z - (double) section.minBlockZ()));
        System.arraycopy(sink.data, 0, out, o, sink.length);
        BrowserFastTerrain.outLength = o + sink.length;
        return true;
    }

    /** The page's translucent blocks of the section, in vanilla's order, into the sink. */
    private static void tesselate(RenderSectionRegion region, int ox, int oy, int oz) {
        sink.reset();
        for (int i = 0; i < 64; i++) {
            long fluids = fluidCells[i];
            long blocks = modelCells[i];
            long bits = fluids | blocks;
            while (bits != 0L) {
                long bit = bits & -bits;
                bits &= bits - 1L;
                int cell = (i << 6) | Long.numberOfTrailingZeros(bit);
                int x = cell & 15;
                int y = (cell >>> 4) & 15;
                int z = cell >>> 8;
                BlockState state = BrowserFastTerrain.stateAt(x, y, z);
                pos.set(ox + x, oy + y, oz + z);
                if ((fluids & bit) != 0L) {
                    FluidState fluid = state.getFluidState();
                    if (!surrounded(fluid, x, y, z)) {
                        fluidRenderer.tesselate(region, pos, FLUID_OUTPUT, state, fluid);
                    }
                }
                if ((blocks & bit) != 0L) {
                    // SectionCompiler: (float) sectionRelative(pos), the block's own seed.
                    modelRenderer.tesselateBlock(MODEL_OUTPUT, (float) x, (float) y, (float) z, region, pos, state,
                            models.get(state), state.getSeed(pos));
                }
                if (sink.pendingVertices != 0) {
                    throw new IllegalStateException("partial quad at " + pos);
                }
            }
        }
    }

    /** All six neighbours hold the same fluid: FluidRenderer.tesselate renders no face. */
    private static boolean surrounded(FluidState fluid, int x, int y, int z) {
        Fluid type = fluid.getType();
        for (Direction direction : DIRECTIONS) {
            BlockState next = BrowserFastTerrain.stateAt(x + direction.getStepX(), y + direction.getStepY(),
                    z + direction.getStepZ());
            // FluidRenderer.isNeighborSameFluid(fluidState, neighbour): neighbour.getType().isSame(type).
            if (!next.getFluidState().getType().isSame(type)) {
                return false;
            }
        }
        return true;
    }

    /** Drops the page's translucent mesh for the section, if it has one. */
    static void drop(SectionPos section, long key) {
        if (ftTranslucent.remove(key)) {
            emitDrop(section.x(), section.y(), section.z());
        }
    }

    private static void emitDrop(int sx, int sy, int sz) {
        BrowserFastTerrain.ensureOut(TSECTION_HEADER_INTS);
        int[] out = BrowserFastTerrain.out;
        int o = BrowserFastTerrain.outLength;
        out[o] = KIND_TSECTION;
        out[o + 1] = sx;
        out[o + 2] = sy;
        out[o + 3] = sz;
        for (int i = 4; i < TSECTION_HEADER_INTS; i++) {
            out[o + i] = 0;
        }
        BrowserFastTerrain.outLength = o + TSECTION_HEADER_INTS;
    }

    /** Frees translucent meshes well outside render distance (as BrowserFastTerrain.evictFar). */
    static void evictFar(int cameraX, int cameraZ, int radius) {
        for (LongIterator it = ftTranslucent.iterator(); it.hasNext(); ) {
            long key = it.nextLong();
            if (Math.abs(SectionPos.x(key) - cameraX) > radius || Math.abs(SectionPos.z(key) - cameraZ) > radius) {
                it.remove();
                emitDrop(SectionPos.x(key), SectionPos.y(key), SectionPos.z(key));
            }
        }
    }

    static boolean owns(long key) {
        return ftTranslucent.contains(key);
    }

    static int sectionCount() {
        return ftTranslucent.size();
    }

    private static long key(SectionRenderDispatcher.RenderSection section) {
        BlockPos origin = section.getRenderOrigin();
        return SectionPos.asLong(origin.getX() >> 4, origin.getY() >> 4, origin.getZ() >> 4);
    }

    private static Vec3 dispatcherCamera() {
        SectionRenderDispatcher dispatcher = Minecraft.getInstance().levelRenderer.sectionRenderDispatcher();
        // cameraPosition: widened by the build-24 pre-pass (vanilla's CompileTask/ResortTransparencyTask read it).
        return dispatcher == null ? Vec3.ZERO : dispatcher.cameraPosition.get();
    }

    // ---- vanilla's block loop (SectionCompiler.compile, pre-pass redirect) ----

    /**
     * Replaces {@code fluidRenderer.tesselate(region, pos, output, state, fluid)}
     * in SectionCompiler's block loop: fluids the capture already sent to the
     * page are skipped, every other one is vanilla's.
     */
    public static void tesselateFluid(FluidRenderer renderer, BlockAndTintGetter level, BlockPos at,
            FluidRenderer.Output output, BlockState state, FluidState fluid) {
        // z << 8 | y << 4 | x of the section being compiled, or -1 (not captured, or outside it).
        int cell = BrowserFastTerrain.capturedCell(at);
        if (cell >= 0 && (fluidCells[cell >>> 6] & (1L << (cell & 63))) != 0L) {
            return;
        }
        renderer.tesselate(level, at, output, state, fluid);
    }

    /** True when the page draws this block's model (all TRANSLUCENT); local cell coordinates. */
    static boolean takesModel(int x, int y, int z) {
        int cell = (z << 8) | (y << 4) | x;
        return (modelCells[cell >>> 6] & (1L << (cell & 63))) != 0L;
    }

    // ---- resort (LevelRenderer.scheduleResort, pre-pass redirects) ----

    /** Replaces {@code section.hasTranslucentGeometry()} in scheduleResort. */
    public static boolean hasTranslucentGeometry(SectionRenderDispatcher.RenderSection section) {
        if (section.hasTranslucentGeometry()) {
            return true;
        }
        return enabled && BrowserFastTerrain.enabled && section.getSectionMesh() instanceof CompiledSectionMesh
                && ftTranslucent.contains(key(section));
    }

    /**
     * Replaces {@code section.resortTransparency()} in scheduleResort. For a
     * page section this is {@code ResortTransparencyTask.doTask} run at once:
     * the dispatcher's camera, the same cancel rule, the same point-of-view
     * update; the page sorts on its Worker.
     */
    public static void resortTransparency(SectionRenderDispatcher.RenderSection section) {
        SectionMesh mesh = section.getSectionMesh();
        if (mesh.hasTranslucentGeometry() || !enabled || !BrowserFastTerrain.enabled
                || !(mesh instanceof CompiledSectionMesh compiled)) {
            section.resortTransparency();
            return;
        }
        long node = section.getSectionNode();
        if (!ftTranslucent.contains(node)) {
            section.resortTransparency();
            return;
        }
        Vec3 camera = dispatcherCamera();
        TranslucencyPointOfView pointOfView = TranslucencyPointOfView.of(camera, node);
        if (!compiled.isDifferentPointOfView(pointOfView) && !pointOfView.isAxisAligned()) {
            return; // the task would be CANCELLED
        }
        int sx = SectionPos.x(node);
        int sy = SectionPos.y(node);
        int sz = SectionPos.z(node);
        BrowserFastTerrain.ensureOut(7);
        int[] out = BrowserFastTerrain.out;
        int o = BrowserFastTerrain.outLength;
        out[o] = KIND_RESORT;
        out[o + 1] = sx;
        out[o + 2] = sy;
        out[o + 3] = sz;
        // RenderSection.createVertexSorting(SectionPos.of(sectionNode), cameraPos).
        out[o + 4] = Float.floatToRawIntBits((float) (camera.x - (double) SectionPos.sectionToBlockCoord(sx)));
        out[o + 5] = Float.floatToRawIntBits((float) (camera.y - (double) SectionPos.sectionToBlockCoord(sy)));
        out[o + 6] = Float.floatToRawIntBits((float) (camera.z - (double) SectionPos.sectionToBlockCoord(sz)));
        BrowserFastTerrain.outLength = o + 7;
        compiled.setTranslucencyPointOfView(pointOfView);
    }

    // ---- draw (BrowserFastTerrain.renderGroup, TRANSLUCENT group) ----

    /**
     * Draws the translucent group with the page's sections in vanilla's order:
     * visibleSections back to front, a run of vanilla sections through
     * vanilla's own renderGroup (a ChunkSectionsToRender holding just that run
     * of the TRANSLUCENT draw list), a run of page sections through one page
     * draw. Returns false (nothing drawn) when no page section is visible.
     */
    static boolean drawTranslucent(ChunkSectionsToRender chunks, ChunkSectionLayerGroup group, GpuSampler sampler) {
        LevelRenderer levelRenderer = Minecraft.getInstance().levelRenderer;
        ObjectArrayList<SectionRenderDispatcher.RenderSection> visible = levelRenderer.visibleSections();
        int n = visible.size();
        if (plan.length < n) {
            plan = new int[Math.max(n, plan.length * 2)];
        }
        int pages = 0;
        for (int i = 0; i < n; i++) {
            SectionRenderDispatcher.RenderSection section = visible.get(i);
            if (section.getSectionMesh() != CompiledSectionMesh.UNCOMPILED && ftTranslucent.contains(key(section))) {
                plan[i] = PLAN_PAGE;
                pages++;
            } else {
                plan[i] = PLAN_NONE;
            }
        }
        if (pages == 0) {
            return false;
        }

        // Which entry of vanilla's TRANSLUCENT draw list belongs to which section: the list was
        // built from visibleSections in order, one entry per section passing this same test.
        EnumMap<ChunkSectionLayer, Int2ObjectOpenHashMap<List<RenderPass.Draw<GpuBufferSlice[]>>>> layers =
                chunks.drawGroupsPerLayer();
        Int2ObjectOpenHashMap<List<RenderPass.Draw<GpuBufferSlice[]>>> groups = layers.get(ChunkSectionLayer.TRANSLUCENT);
        List<RenderPass.Draw<GpuBufferSlice[]>> draws = groups == null ? null : groups.get(TRANSLUCENT_GROUP);
        int expected = draws == null ? 0 : draws.size();
        boolean matched = groups != null && groups.size() == (draws == null ? 0 : 1);
        SectionRenderDispatcher dispatcher = levelRenderer.sectionRenderDispatcher();
        int d = 0;
        if (matched && dispatcher != null) {
            dispatcher.lock();
            try {
                for (int i = 0; i < n && matched; i++) {
                    SectionMesh mesh = visible.get(i).getSectionMesh();
                    SectionMesh.SectionDraw draw = mesh.getSectionDraw(ChunkSectionLayer.TRANSLUCENT);
                    if (draw == null) {
                        continue;
                    }
                    SectionRenderDispatcher.RenderSectionBufferSlice slice =
                            dispatcher.getRenderSectionSlice(mesh, ChunkSectionLayer.TRANSLUCENT);
                    if (slice == null || (draw.hasCustomIndexBuffer() && slice.indexBuffer() == null)) {
                        continue;
                    }
                    if (d >= expected) {
                        matched = false;
                        break;
                    }
                    RenderPass.Draw<GpuBufferSlice[]> entry = draws.get(d);
                    if (entry.vertexBuffer() != slice.vertexBuffer()
                            || entry.baseVertex() != (int) (slice.vertexBufferOffset() / BLOCK_VERTEX_BYTES)) {
                        matched = false;
                        break;
                    }
                    plan[i] = d++; // vanilla's draw wins over a page mesh (a recompile in flight)
                }
            } finally {
                dispatcher.unlock();
            }
        } else {
            matched = false;
        }
        if (!matched || d != expected) {
            // Never seen; keeps the frame whole: vanilla's sections, then the page's, each back to front.
            if (!reportedMismatch) {
                reportedMismatch = true;
                BrowserGpu.reportProgress("fastwater:draw-order-mismatch matched=" + d + " of " + expected);
            }
            chunks.renderGroup(group, sampler);
            for (int i = 0; i < n; i++) {
                if (plan[i] >= 0) {
                    plan[i] = PLAN_NONE;
                }
            }
            drawPage(chunks, group, sampler, visible, n - 1, true);
            return true;
        }

        int i = n - 1;
        while (i >= 0) {
            int step = plan[i];
            if (step == PLAN_NONE) {
                i--;
            } else if (step >= 0) {
                int high = step;
                int low = step;
                i--;
                while (i >= 0 && plan[i] != PLAN_PAGE) {
                    if (plan[i] >= 0) {
                        low = plan[i];
                    }
                    i--;
                }
                // renderGroup reverses the TRANSLUCENT list itself: pass the run in list order.
                EnumMap<ChunkSectionLayer, Int2ObjectOpenHashMap<List<RenderPass.Draw<GpuBufferSlice[]>>>> run =
                        new EnumMap<>(ChunkSectionLayer.class);
                Int2ObjectOpenHashMap<List<RenderPass.Draw<GpuBufferSlice[]>>> runGroup = new Int2ObjectOpenHashMap<>(1);
                runGroup.put(TRANSLUCENT_GROUP, draws.subList(low, high + 1));
                run.put(ChunkSectionLayer.TRANSLUCENT, runGroup);
                new ChunkSectionsToRender(chunks.textureView(), run, chunks.maxIndicesRequired(), chunks.chunkSectionInfos())
                        .renderGroup(group, sampler);
            } else {
                i = drawPage(chunks, group, sampler, visible, i, false);
            }
        }
        return true;
    }

    /**
     * One page draw of the page sections from index {@code from} down, until a
     * vanilla section ({@code all}: to the start); returns the next index.
     */
    private static int drawPage(ChunkSectionsToRender chunks, ChunkSectionLayerGroup group, GpuSampler sampler,
            ObjectArrayList<SectionRenderDispatcher.RenderSection> visible, int from, boolean all) {
        BrowserFastTerrain.ensureOut(40 + (from + 1) * 4);
        int countAt = BrowserFastTerrain.frameHeader(KIND_TDRAW, chunks, group.outputTarget(), sampler);
        int i = from;
        if (countAt < 0) {
            // A resource is missing this frame: skip the page's sections as the opaque draw does.
            while (i >= 0 && (all || plan[i] < 0)) {
                i--;
            }
            return i;
        }
        int[] out = BrowserFastTerrain.out;
        int o = BrowserFastTerrain.outLength;
        int count = 0;
        long now = BrowserFastTerrain.prepareMillis;
        while (i >= 0 && (all || plan[i] < 0)) {
            if (plan[i] == PLAN_PAGE) {
                SectionRenderDispatcher.RenderSection section = visible.get(i);
                BlockPos origin = section.getRenderOrigin();
                out[o++] = origin.getX() >> 4;
                out[o++] = origin.getY() >> 4;
                out[o++] = origin.getZ() >> 4;
                // ChunkSectionInfo's ChunkVisibility (the fade-in), at prepareChunkRenders' time.
                out[o++] = Float.floatToRawIntBits(section.getVisibility(now));
                count++;
            }
            i--;
        }
        BrowserFastTerrain.outLength = o;
        out[countAt] = count;
        BrowserFastTerrain.flush();
        if (BrowserFastTerrain.result == 2) {
            throw new IllegalStateException("page translucent draw failed (see the console)");
        }
        return i;
    }

    // ---- the recorder ----

    /**
     * Records what {@code BufferBuilder.addVertex} writes for the BLOCK format
     * (position, colour, UV0, light; overlay and normal are not in it). A quad
     * that is the previous quad's back face (vertices 0, 3, 2, 1, as
     * {@code FluidRenderer.addFace} adds it) is stored as one flag int.
     */
    static final class Sink implements VertexConsumer {
        int[] data = new int[1 << 14];
        int length;
        int quads;
        int pendingVertices;
        private final int[] pending = new int[QUAD_INTS];
        private final int[] last = new int[QUAD_INTS];
        private boolean lastValid;

        void reset() {
            length = 0;
            quads = 0;
            pendingVertices = 0;
            lastValid = false;
        }

        @Override
        public void addVertex(float x, float y, float z, int color, float u, float v, int overlayCoords,
                int lightCoords, float nx, float ny, float nz) {
            int o = pendingVertices * VERTEX_INTS;
            pending[o] = Float.floatToRawIntBits(x);
            pending[o + 1] = Float.floatToRawIntBits(y);
            pending[o + 2] = Float.floatToRawIntBits(z);
            pending[o + 3] = color;
            pending[o + 4] = Float.floatToRawIntBits(u);
            pending[o + 5] = Float.floatToRawIntBits(v);
            pending[o + 6] = lightCoords;
            if (++pendingVertices == 4) {
                pendingVertices = 0;
                endQuad();
            }
        }

        private void endQuad() {
            quads++;
            if (lastValid && same(0, 0) && same(1, 3) && same(2, 2) && same(3, 1)) {
                ensure(1);
                data[length++] = 1;
                lastValid = false;
                return;
            }
            ensure(1 + QUAD_INTS);
            data[length++] = 0;
            System.arraycopy(pending, 0, data, length, QUAD_INTS);
            length += QUAD_INTS;
            System.arraycopy(pending, 0, last, 0, QUAD_INTS);
            lastValid = true;
        }

        private boolean same(int pendingVertex, int lastVertex) {
            int a = pendingVertex * VERTEX_INTS;
            int b = lastVertex * VERTEX_INTS;
            for (int i = 0; i < VERTEX_INTS; i++) {
                if (pending[a + i] != last[b + i]) {
                    return false;
                }
            }
            return true;
        }

        private void ensure(int more) {
            if (length + more > data.length) {
                data = java.util.Arrays.copyOf(data, Math.max(data.length * 2, length + more));
            }
        }

        // Only the 11-argument addVertex is used by FluidRenderer and putBlockBakedQuad;
        // anything else would mean a vanilla change the recorder does not know.
        @Override
        public VertexConsumer addVertex(float x, float y, float z) {
            throw new UnsupportedOperationException();
        }

        @Override
        public VertexConsumer setColor(int r, int g, int b, int a) {
            throw new UnsupportedOperationException();
        }

        @Override
        public VertexConsumer setColor(int color) {
            throw new UnsupportedOperationException();
        }

        @Override
        public VertexConsumer setUv(float u, float v) {
            throw new UnsupportedOperationException();
        }

        @Override
        public VertexConsumer setUv1(int u, int v) {
            throw new UnsupportedOperationException();
        }

        @Override
        public VertexConsumer setUv2(int u, int v) {
            throw new UnsupportedOperationException();
        }

        @Override
        public VertexConsumer setNormal(float x, float y, float z) {
            throw new UnsupportedOperationException();
        }

        @Override
        public VertexConsumer setLineWidth(float width) {
            throw new UnsupportedOperationException();
        }
    }
}
