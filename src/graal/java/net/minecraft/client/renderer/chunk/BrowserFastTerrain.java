package net.minecraft.client.renderer.chunk;

import com.mojang.blaze3d.buffers.GpuBuffer;
import com.mojang.blaze3d.buffers.GpuBufferSlice;
import com.mojang.blaze3d.opengl.GlBuffer;
import com.mojang.blaze3d.opengl.GlSampler;
import com.mojang.blaze3d.opengl.GlTextureView;
import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.textures.FilterMode;
import com.mojang.blaze3d.textures.GpuSampler;
import com.mojang.blaze3d.textures.GpuTextureView;
import com.oracle.svm.webimage.annotation.JSRawCall;
import com.oracle.svm.webimage.wasmgc.annotation.WasmExport;
import dev.mcweb.graal.BrowserLiveMeshDispatcher;
import dev.mcweb.graal.webgpu.BrowserGpu;
import it.unimi.dsi.fastutil.longs.LongIterator;
import it.unimi.dsi.fastutil.longs.LongOpenHashSet;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.client.color.block.BlockColors;
import net.minecraft.client.color.block.BlockTintSource;
import net.minecraft.client.model.geom.builders.UVPair;
import net.minecraft.client.renderer.block.BlockStateModelSet;
import net.minecraft.client.renderer.block.BrowserConnectedTextures;
import net.minecraft.client.renderer.block.dispatch.BlockStateModel;
import net.minecraft.client.renderer.block.dispatch.BlockStateModelPart;
import net.minecraft.client.renderer.block.dispatch.SingleVariant;
import net.minecraft.client.resources.model.geometry.BakedQuad;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.SectionPos;
import net.minecraft.util.ARGB;
import net.minecraft.util.LightCoordsUtil;
import net.minecraft.util.RandomSource;
import net.minecraft.util.Util;
import net.minecraft.world.level.CardinalLighting;
import net.minecraft.world.level.EmptyBlockGetter;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.LeavesBlock;
import net.minecraft.world.level.block.RenderShape;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.material.FluidState;
import net.minecraft.world.phys.Vec3;
import org.graalvm.webimage.api.JS;
import org.joml.Matrix4fc;
import org.joml.Vector3fc;

/**
 * Fast terrain for the WebGL2 renderer (see docs/PORT_STATUS.md, round 7).
 *
 * <p>Full cubes (stone, dirt, grass, ores, planks, logs, and since round 8
 * leaves and glass) are the bulk of every chunk. Vanilla tessellates each of them in Java, writes
 * Minecraft's large block vertex format and uploads it through the GL
 * emulation, then issues several GL calls per section and layer each frame.
 * On the 2-core Chromebook that is most of the frame.</p>
 *
 * <p>Here, {@link SectionCompiler#compile} still runs and still renders
 * everything else (fluids, translucent blocks, block entities, visibility).
 * Since round 10 the page draws any block model whose quads are all in the
 * SOLID or CUTOUT layer: besides cubes, plants (grass, flowers, ferns,
 * crops), slabs, stairs, torches, rails, carpets, fences and other multipart
 * models, with their random position offsets. For those it only records, per
 * block and model part, which culled faces show, the light each quad uses
 * and the tint, and tells vanilla the block is {@link RenderShape#INVISIBLE}.
 * The page builds the triangles on another core (a Worker in webgl2-host.js)
 * into a 20-byte vertex (position in 1/1024 block) and draws every section
 * with one call, using a GLSL port of vanilla's terrain shader and vanilla's
 * own uniform buffers, atlas, lightmap and samplers, right after vanilla's
 * opaque layers.</p>
 *
 * <p>What is reproduced exactly: face culling ({@link Block#shouldRenderFace}),
 * flat lighting as {@code ModelBlockRenderer.tesselateFlat} does it (culled
 * quads take the light at the neighbour they face; unculled quads take it
 * there when they lie flat on the block's boundary, or anywhere flat in a
 * block with a full collision shape, and at the block itself otherwise:
 * {@code BlockModelLighter.prepareQuadShape}), per-quad emission, directional
 * shade, tint colours, model variants and multipart parts (the same seeded
 * random as {@code ModelBlockRenderer}), {@code BlockState.getOffset}, atlas
 * UVs, cutout, fog, and opaque
 * leaves while the Leaves option is Fast ({@code ModelBlockRenderer.forceOpaque};
 * the leaf-to-leaf culling that goes with it is {@code LeavesBlock.skipRendering},
 * reached through {@link Block#shouldRenderFace}). What is not:
 * smooth lighting, so fast terrain only runs with Smooth Lighting off (the
 * low-end default), and the chunk fade-in. {@code ?mcweb_fastterrain=0} turns
 * it off.</p>
 *
 * <p>Compile cost (the Chromebook meshes on its main thread): light in front
 * of faces is read once per cell, not once per face; and a section whose every
 * non-air block went to the page skips vanilla's 4096-block loop, whose only
 * remaining job there is marking the visibility graph ({@link #blocks}).</p>
 *
 * <p>Build 24: the translucent layer (water, stained glass, ice...) goes to the
 * page too, see {@link BrowserFastWater}. With it on, a block counts as done
 * when vanilla's loop would have nothing left to do for it: no block entity,
 * its fluid (if any) sent to the page, and its model (if MODEL) drawn by the
 * page. Waterlogged blocks' models may then take the opaque path as well
 * (their water is a separate fluid pass).</p>
 */
public final class BrowserFastTerrain {
    private static final int KIND_SECTION = 1;
    private static final int KIND_MODEL = 2;
    private static final int KIND_CLEAR = 3;
    private static final int KIND_RESET = 4;
    private static final int KIND_FRAME = 7;
    /** A record's ints; a detail record (head bit 18) adds two (own light, offset). */
    private static final int RECORD_INTS = 5;
    private static final int DETAIL_INTS = 2;
    private static final int SECTION_HEADER_INTS = 13;
    private static final int MODEL_HEADER_INTS = 11;
    /** flags, then x, y, z (1/1024 block), u, v (float bits) per vertex. */
    private static final int QUAD_INTS = 21;
    /** Quad lists per model: the six cull faces (Direction order), then the unculled quads. */
    private static final int LISTS = 7;
    private static final float POSITION_UNITS = 1024.0f;
    /** Most model parts one block may have (multipart fences, walls, redstone...). */
    private static final int MAX_PARTS = 32;
    private static final int SIDE = 18;
    private static final Direction[] DIRECTIONS = Direction.values();
    /** Flush pending section data without a frame once this many ints wait. */
    private static final int FLUSH_INTS = 1 << 20;

    private static boolean configured;
    static boolean enabled;
    private static boolean rebuildPending;

    // State of the compile in progress (main thread only).
    private static boolean compileActive;
    private static int originX;
    private static int originY;
    private static int originZ;
    private static final long[] handled = new long[64];
    /** Solid-render cells of the section being compiled (vanilla's VisGraph.setOpaque set). */
    private static final long[] solid = new long[64];
    /** Every non-air block of the section being compiled went to the page. */
    private static boolean allHandled;
    /** Packed brightness per shell cell for the section being captured; -1 = not read yet. */
    private static final int[] lightCache = new int[SIDE * SIDE * SIDE];
    private static int lightOriginX;
    private static int lightOriginY;
    private static int lightOriginZ;
    private static final BlockPos.MutableBlockPos graphCursor = new BlockPos.MutableBlockPos();
    private static long skippedLoops;
    /** {@link LightCoordsUtil.BrightnessGetter#DEFAULT}, remembered per cell of the capture. */
    private static final LightCoordsUtil.BrightnessGetter CACHED_BRIGHTNESS = (level, pos) -> {
        int cell = shell(pos.getX() - lightOriginX, pos.getY() - lightOriginY, pos.getZ() - lightOriginZ);
        int known = lightCache[cell];
        if (known < 0) {
            // Packed brightness is never negative.
            known = LightCoordsUtil.BrightnessGetter.DEFAULT.packedBrightness(level, pos);
            lightCache[cell] = known;
        }
        return known;
    };
    private static final BlockState[] states = new BlockState[SIDE * SIDE * SIDE];
    private static final BlockPos.MutableBlockPos cursor = new BlockPos.MutableBlockPos();
    private static final BlockPos.MutableBlockPos neighbour = new BlockPos.MutableBlockPos();
    private static final RandomSource random = RandomSource.createThreadLocalInstance(0L);
    private static final List<BlockStateModelPart> parts = new ArrayList<>();

    // Tables, rebuilt when the resources (the model set) change.
    private static BlockStateModelSet modelSet;
    private static final IdentityHashMap<BlockState, StateInfo> stateInfo = new IdentityHashMap<>();
    private static final IdentityHashMap<BlockStateModelPart, Integer> partIndex = new IdentityHashMap<>();
    /** Leaf parts drawn opaque (the Leaves option off): their cutout quads lose the cutout flag. */
    private static final IdentityHashMap<BlockStateModelPart, Integer> opaquePartIndex = new IdentityHashMap<>();
    /** The Leaves option the leaf entries of {@link #stateInfo} were built for (true = Fast, opaque). */
    private static boolean opaqueLeaves;
    private static int[] modelFaces = new int[256];
    private static int[] modelTint = new int[256];
    /** Directions whose neighbour light the model's unculled quads may use. */
    private static int[] modelLightDirs = new int[256];
    /** Bit 0: an unculled quad may use the block's own light; bit 1: it has unculled quads. */
    private static int[] modelDetail = new int[256];
    private static int modelCount;
    private static final int[] partModels = new int[MAX_PARTS];
    private static BlockState lastState;
    private static StateInfo lastInfo;

    /** Sections whose fast-terrain geometry the page holds. */
    private static final LongOpenHashSet ftSections = new LongOpenHashSet();

    // Outgoing message stream, flushed to the page once per frame.
    static int[] out = new int[1 << 16];
    static int outLength;
    private static int[] recordBuffer = new int[4096 * (RECORD_INTS + DETAIL_INTS)];
    private static int recordInts;

    private static final float[] modelView = new float[16];
    private static boolean modelViewSet;
    /** Util.getMillis() at the start of prepareChunkRenders (ChunkSectionInfo's fade time). */
    static long prepareMillis;
    private static long lastEviction;
    static int result;

    private BrowserFastTerrain() {
    }

    private static final class StateInfo {
        static final StateInfo NONE = new StateInfo(null, -1, false, null, false, false, false, false);
        final BlockStateModel model;
        /** Model index when the state has one fixed part, else -1. */
        final int fixedModel;
        final boolean perPosition;
        final List<BlockTintSource> tints;
        /** Drawn without cutout (leaves with the Leaves option on Fast). */
        final boolean opaque;
        /** {@link BlockState#hasOffsetFunction()}: quads move by {@link BlockState#getOffset}. */
        final boolean offset;
        /** {@link BlockState#isCollisionShapeFullBlock}, for the light of flat unculled quads. */
        final boolean fullCollision;
        /** Glass or a pane: its parts go through BrowserConnectedTextures (per position). */
        final boolean connected;

        StateInfo(BlockStateModel model, int fixedModel, boolean perPosition, List<BlockTintSource> tints,
                boolean opaque, boolean offset, boolean fullCollision, boolean connected) {
            this.model = model;
            this.fixedModel = fixedModel;
            this.perPosition = perPosition;
            this.tints = tints;
            this.opaque = opaque;
            this.offset = offset;
            this.fullCollision = fullCollision;
            this.connected = connected;
        }
    }

    // ---- configuration ----

    private static boolean enabled() {
        if (!configured) {
            configured = true;
            boolean wanted = false;
            try {
                wanted = pageWantsFastTerrain() && !BrowserLiveMeshDispatcher.enabled();
                if (wanted) {
                    result = 0;
                    initRaw();
                    wanted = result == 1;
                }
                if (wanted) {
                    BrowserFastWater.configure();
                }
            } catch (Throwable failure) {
                BrowserGpu.reportProgress("fastterrain:init-failed:" + failure);
                wanted = false;
            }
            enabled = wanted;
            BrowserGpu.reportProgress("fastterrain:" + (enabled ? "on" : "off"));
        }
        return enabled;
    }

    /** True when fast terrain may run: WebGL2 renderer and not turned off by URL. */
    @JS.Coerce
    @JS(value = "return globalThis.mcWebRenderer === 'webgl2' && !!globalThis.mcWebGL?.ftInit"
            + " && new URLSearchParams(globalThis.location?.search || '').get('mcweb_fastterrain') !== '0';",
            args = {})
    private static native boolean pageWantsFastTerrain();

    @WasmExport(value = "mcweb.ft.result", comment = "Receive an i32 status from the fast-terrain renderer")
    public static void setResult(int value) {
        result = value;
    }

    @JSRawCall
    @JS(value = "getExport('mcweb.ft.result')(globalThis.mcWebGL.ftInit() | 0);", args = {})
    private static native void initRaw();

    @JSRawCall
    @JS(value = "getExport('mcweb.ft.result')(globalThis.mcWebGL.ftSubmit(words, count, getExport('array.int.read')) | 0);",
            args = {"words", "count"})
    private static native void submitRaw(int[] words, int count);

    /** Build 15: the records cross 32 ints per call (WebGl.putInts) instead of one per read. */
    @JSRawCall
    @JS(value = "globalThis.mcWebGL.ftBegin(count);", args = {"count"})
    private static native void submitBeginRaw(int count);

    @JSRawCall
    @JS(value = "getExport('mcweb.ft.result')(globalThis.mcWebGL.ftSubmitBulk(count) | 0);", args = {"count"})
    private static native void submitBulkRaw(int count);

    /** Turns fast terrain off for the session and rebuilds every section the vanilla way. */
    private static void disable(String why) {
        if (!enabled) {
            return;
        }
        enabled = false;
        compileActive = false;
        ftSections.clear();
        BrowserFastWater.reset(true);
        outLength = 0;
        BrowserGpu.reportProgress("fastterrain:disabled:" + why);
        rebuildPending = true;
    }

    /**
     * Called by the frame pump between frames: after fast terrain turns
     * itself off, every section is rebuilt the vanilla way (outside the
     * render pass that noticed the failure).
     */
    public static void beforeFrame() {
        if (!rebuildPending) {
            return;
        }
        rebuildPending = false;
        try {
            Minecraft minecraft = Minecraft.getInstance();
            if (minecraft.level != null) {
                minecraft.levelRenderer.invalidateCompiledGeometry(minecraft.level, minecraft.options,
                        minecraft.gameRenderer.mainCamera(), minecraft.getBlockColors());
            }
        } catch (Throwable ignored) {
            // The next resource or option change rebuilds the sections anyway.
        }
    }

    // ---- hook A: SectionCompiler.compile ----

    /**
     * Called at the start of {@code SectionCompiler.compile}. Records the
     * fast-terrain blocks of the section and marks them so that
     * {@link #renderShape} hides them from vanilla's tessellation.
     */
    public static void capture(BlockStateModelSet models, BlockColors colors, boolean ambientOcclusion,
            SectionPos section, RenderSectionRegion region) {
        compileActive = false;
        if (region.mcwebIsSnapshot() || !enabled()) {
            return;
        }
        long key = section.asLong();
        if (ambientOcclusion) {
            // Smooth lighting is vanilla-only; drop any fast geometry this section had.
            clear(section, key);
            BrowserFastWater.drop(section, key);
            return;
        }
        try {
            captureSection(models, colors, section, region, key);
        } catch (Throwable failure) {
            compileActive = false;
            disable("capture:" + failure);
        }
    }

    private static void clear(SectionPos section, long key) {
        if (ftSections.remove(key)) {
            ensureOut(4);
            out[outLength++] = KIND_CLEAR;
            out[outLength++] = section.x();
            out[outLength++] = section.y();
            out[outLength++] = section.z();
        }
    }

    private static void captureSection(BlockStateModelSet models, BlockColors colors, SectionPos section,
            RenderSectionRegion region, long key) {
        if (models != modelSet) {
            resetTables(models);
        }
        boolean opaque = !Minecraft.getInstance().options.cutoutLeaves().get();
        if (opaque != opaqueLeaves) {
            // Changing the option recompiles every section; leaf states pick the other look.
            opaqueLeaves = opaque;
            stateInfo.keySet().removeIf(known -> known.getBlock() instanceof LeavesBlock);
            lastState = null;
            lastInfo = null;
        }
        int ox = section.minBlockX();
        int oy = section.y() << 4;
        int oz = section.z() << 4;
        java.util.Arrays.fill(handled, 0L);
        java.util.Arrays.fill(solid, 0L);
        java.util.Arrays.fill(lightCache, -1);
        lightOriginX = ox;
        lightOriginY = oy;
        lightOriginZ = oz;
        int nonAir = 0;
        int handledCount = 0;

        // The section and the one-block shell around its faces (no edges or corners).
        for (int y = -1; y <= 16; y++) {
            boolean yOut = y < 0 || y > 15;
            for (int z = -1; z <= 16; z++) {
                boolean zOut = z < 0 || z > 15;
                if (yOut && zOut) {
                    continue;
                }
                for (int x = -1; x <= 16; x++) {
                    boolean xOut = x < 0 || x > 15;
                    if ((xOut ? 1 : 0) + (yOut ? 1 : 0) + (zOut ? 1 : 0) > 1) {
                        continue;
                    }
                    states[shell(x, y, z)] = region.getBlockState(cursor.set(ox + x, oy + y, oz + z));
                }
            }
        }

        CardinalLighting lighting = region.cardinalLighting();
        boolean water = BrowserFastWater.enabled();
        boolean waterCapture = water && BrowserFastWater.begin(models, colors);
        // Build 24: blocks vanilla's loop would have nothing left to do for, without and with
        // the page taking the section's translucent layer.
        int completeAlone = 0;
        int completeOwned = 0;
        int records = 0;
        recordInts = 0;
        for (int y = 0; y < 16; y++) {
            for (int z = 0; z < 16; z++) {
                for (int x = 0; x < 16; x++) {
                    BlockState state = states[shell(x, y, z)];
                    if (state.isAir()) {
                        continue;
                    }
                    nonAir++;
                    if (state.isSolidRender()) {
                        int solidCell = (y << 8) | (z << 4) | x;
                        solid[solidCell >>> 6] |= 1L << (solidCell & 63);
                    }
                    StateInfo info = info(state, colors);
                    int partCount = info == StateInfo.NONE ? -1 : 1;
                    if (partCount > 0) {
                        partModels[0] = info.fixedModel;
                        if (info.perPosition) {
                            cursor.set(ox + x, oy + y, oz + z);
                            random.setSeed(state.getSeed(cursor));
                            parts.clear();
                            info.model.collectParts(random, parts);
                            if (info.connected) {
                                BrowserConnectedTextures.swapParts(parts, region, cursor, state);
                            }
                            partCount = parts.size() <= MAX_PARTS ? parts.size() : -1;
                            for (int i = 0; i < partCount; i++) {
                                int index = modelIndex(parts.get(i), info.opaque);
                                if (index < 0) {
                                    partCount = -1;
                                    break;
                                }
                                partModels[i] = index;
                            }
                            parts.clear();
                        }
                    }
                    if (water) {
                        // What SectionCompiler's loop still has for this block: its block entity,
                        // its fluid, its model (if MODEL and not taken by the opaque path).
                        boolean blockEntity = state.hasBlockEntity();
                        FluidState fluid = state.getFluidState();
                        boolean noFluid = fluid.isEmpty();
                        boolean pageFluid = !noFluid && waterCapture && BrowserFastWater.noteFluid(fluid, x, y, z);
                        boolean modelDone = partCount >= 0 || state.getRenderShape() != RenderShape.MODEL;
                        int pageModel = 0;
                        if (!modelDone && waterCapture) {
                            pageModel = BrowserFastWater.noteModel(state, !blockEntity, x, y, z,
                                    cursor.set(ox + x, oy + y, oz + z));
                        }
                        if (!blockEntity) {
                            if (noFluid && modelDone) {
                                completeAlone++;
                            }
                            if ((noFluid || pageFluid) && (modelDone || pageModel > 0)) {
                                completeOwned++;
                            }
                        }
                    }
                    if (partCount < 0) {
                        continue;
                    }
                    int cell = (y << 8) | (z << 4) | x;
                    handled[cell >>> 6] |= 1L << (cell & 63);
                    handledCount++;

                    // Vanilla moves every quad of the block by getOffset (ModelBlockRenderer.tesselateBlock).
                    int offset = 0;
                    if (info.offset) {
                        Vec3 shift = state.getOffset(cursor.set(ox + x, oy + y, oz + z));
                        offset = (offsetUnits(shift.x) & 1023) | ((offsetUnits(shift.y) & 1023) << 10)
                                | ((offsetUnits(shift.z) & 1023) << 20);
                    }
                    int ownLight = -1;
                    int tintFor = Integer.MIN_VALUE;
                    int tintColor = -1;
                    for (int part = 0; part < partCount; part++) {
                        int model = partModels[part];
                        int faces = modelFaces[model];
                        int needed = modelLightDirs[model];
                        int detailBits = modelDetail[model];
                        int mask = 0;
                        int lightLow = 0;
                        int lightHigh = 0;
                        for (int f = 0; f < 6; f++) {
                            int bit = 1 << f;
                            if (((faces | needed) & bit) == 0) {
                                continue;
                            }
                            Direction direction = DIRECTIONS[f];
                            int nx = x + direction.getStepX();
                            int ny = y + direction.getStepY();
                            int nz = z + direction.getStepZ();
                            if ((faces & bit) != 0) {
                                BlockState next = states[shell(nx, ny, nz)];
                                if (!next.isSolidRender()
                                        && (next.isAir() || Block.shouldRenderFace(state, next, direction))) {
                                    mask |= bit;
                                } else if ((needed & bit) == 0) {
                                    continue;
                                }
                            }
                            int light = lightByte(region, state, ox + nx, oy + ny, oz + nz);
                            if (f < 4) {
                                lightLow |= light << (f << 3);
                            } else {
                                lightHigh |= light << ((f - 4) << 3);
                            }
                        }
                        boolean unculled = (detailBits & 2) != 0;
                        if (mask == 0 && !unculled) {
                            continue;
                        }
                        int tintIndex = modelTint[model];
                        if (tintIndex != tintFor) {
                            tintFor = tintIndex;
                            tintColor = -1;
                            if (tintIndex >= 0 && tintIndex < info.tints.size()) {
                                BlockTintSource source = info.tints.get(tintIndex);
                                if (source != null) {
                                    tintColor = source.colorInWorld(state, region, cursor.set(ox + x, oy + y, oz + z));
                                }
                            }
                        }
                        boolean detail = unculled || offset != 0;
                        int o = recordInts;
                        ensureRecords(o + RECORD_INTS + DETAIL_INTS);
                        recordBuffer[o] = cell | (mask << 12) | (detail ? 1 << 18 : 0);
                        recordBuffer[o + 1] = model;
                        recordBuffer[o + 2] = lightLow;
                        recordBuffer[o + 3] = lightHigh;
                        recordBuffer[o + 4] = tintColor;
                        recordInts += RECORD_INTS;
                        if (detail) {
                            int extra = info.fullCollision ? 1 << 8 : 0;
                            if ((detailBits & 1) != 0) {
                                if (ownLight < 0) {
                                    ownLight = lightByte(region, state, ox + x, oy + y, oz + z);
                                }
                                extra |= ownLight;
                            }
                            recordBuffer[o + 5] = extra;
                            recordBuffer[o + 6] = offset;
                            recordInts += DETAIL_INTS;
                        }
                        records++;
                    }
                }
            }
        }

        if (records == 0) {
            clear(section, key);
        } else {
            ftSections.add(key);
            ensureOut(SECTION_HEADER_INTS + recordInts);
            out[outLength++] = KIND_SECTION;
            out[outLength++] = section.x();
            out[outLength++] = section.y();
            out[outLength++] = section.z();
            out[outLength++] = records;
            out[outLength++] = recordInts;
            for (Direction direction : DIRECTIONS) {
                out[outLength++] = ARGB.gray(lighting.byFace(direction)) & 0xFF;
            }
            out[outLength++] = ARGB.gray(lighting.up()) & 0xFF;
            System.arraycopy(recordBuffer, 0, out, outLength, recordInts);
            outLength += recordInts;
        }
        // Needs the shell states: before they are cleared.
        boolean ownsTranslucent = water && BrowserFastWater.finish(section, key, region, ox, oy, oz);
        // Sections are cleared at the shell end too: the arrays are reused.
        java.util.Arrays.fill(states, null);
        originX = ox;
        originY = oy;
        originZ = oz;
        allHandled = water ? (ownsTranslucent ? completeOwned : completeAlone) == nonAir : handledCount == nonAir;
        compileActive = true;
        if (outLength > FLUSH_INTS) {
            flush();
        }
    }

    private static int shell(int x, int y, int z) {
        return ((y + 1) * SIDE + (z + 1)) * SIDE + (x + 1);
    }

    /** The captured state at a section-local cell or face neighbour (during captureSection only). */
    static BlockState stateAt(int x, int y, int z) {
        return states[shell(x, y, z)];
    }

    /**
     * {@code z << 8 | y << 4 | x} of a position in the section whose compile is
     * running, or -1 when no capture is active for it.
     */
    static int capturedCell(BlockPos pos) {
        if (!compileActive) {
            return -1;
        }
        int x = pos.getX() - originX;
        int y = pos.getY() - originY;
        int z = pos.getZ() - originZ;
        return (x | y | z) >= 0 && x < 16 && y < 16 && z < 16 ? (z << 8) | (y << 4) | x : -1;
    }

    /** Flat light at a position as the page's byte (sky << 4 | block), as BlockModelLighter reads it. */
    private static int lightByte(RenderSectionRegion region, BlockState state, int x, int y, int z) {
        int packed = LightCoordsUtil.getLightCoords(CACHED_BRIGHTNESS, region, state, neighbour.set(x, y, z));
        return ((packed >>> 4) & 15) | (((packed >>> 20) & 15) << 4);
    }

    /** An offset component in 1/1024 block, in the 10 signed bits a detail record gives it. */
    private static int offsetUnits(double value) {
        return Math.max(-512, Math.min(511, Math.round((float) value * POSITION_UNITS)));
    }

    private static void ensureRecords(int ints) {
        if (ints > recordBuffer.length) {
            recordBuffer = java.util.Arrays.copyOf(recordBuffer, Math.max(ints, recordBuffer.length * 2));
        }
    }

    /**
     * Replaces {@code BlockPos.betweenClosed(min, max)}, the iteration of
     * {@code SectionCompiler.compile}'s block loop. When every non-air block
     * of the section went to the page, that loop would only mark solid-render
     * blocks in the visibility graph (no fluids, block entities or vanilla
     * models remain), so that is done here and the loop gets nothing to visit.
     */
    public static Iterable<BlockPos> blocks(BlockPos min, BlockPos max, VisGraph graph) {
        if (!compileActive || !allHandled || min.getX() != originX || min.getY() != originY
                || min.getZ() != originZ || max.getX() != originX + 15 || max.getY() != originY + 15
                || max.getZ() != originZ + 15) {
            return BlockPos.betweenClosed(min, max);
        }
        for (int i = 0; i < solid.length; i++) {
            long bits = solid[i];
            while (bits != 0L) {
                int cell = (i << 6) | Long.numberOfTrailingZeros(bits);
                bits &= bits - 1L;
                graph.setOpaque(graphCursor.set(originX + (cell & 15), originY + (cell >>> 8),
                        originZ + ((cell >>> 4) & 15)));
            }
        }
        if (++skippedLoops == 1L || skippedLoops % 1024L == 0L) {
            BrowserGpu.reportProgress("fastterrain:loop-skipped=" + skippedLoops);
        }
        return java.util.Collections.emptyList();
    }

    /**
     * Replaces the one {@code BlockState.getRenderShape()} call in
     * {@code SectionCompiler.compile}: blocks the page draws are invisible to
     * vanilla's model tessellation (and only to it).
     */
    public static RenderShape renderShape(BlockState state, BlockPos pos) {
        RenderShape shape = state.getRenderShape();
        if (compileActive && shape == RenderShape.MODEL) {
            int x = pos.getX() - originX;
            int y = pos.getY() - originY;
            int z = pos.getZ() - originZ;
            if ((x | y | z) >= 0 && x < 16 && y < 16 && z < 16) {
                int cell = (y << 8) | (z << 4) | x;
                if ((handled[cell >>> 6] & (1L << (cell & 63))) != 0 || BrowserFastWater.takesModel(x, y, z)) {
                    return RenderShape.INVISIBLE;
                }
            }
        }
        return shape;
    }

    // ---- tables ----

    private static void resetTables(BlockStateModelSet models) {
        modelSet = models;
        BrowserConnectedTextures.noteModelSet(models);
        stateInfo.clear();
        partIndex.clear();
        opaquePartIndex.clear();
        modelCount = 0;
        lastState = null;
        lastInfo = null;
        ftSections.clear();
        BrowserFastWater.reset(false); // the page's reset drops its translucent meshes too
        outLength = 0;
        ensureOut(1);
        out[outLength++] = KIND_RESET;
    }

    private static StateInfo info(BlockState state, BlockColors colors) {
        if (state == lastState) {
            return lastInfo;
        }
        StateInfo info = stateInfo.get(state);
        if (info == null) {
            info = buildInfo(state, colors);
            stateInfo.put(state, info);
        }
        lastState = state;
        lastInfo = info;
        return info;
    }

    private static StateInfo buildInfo(BlockState state, BlockColors colors) {
        // Any model block: cubes, leaves and glass, but also plants, slabs, stairs and
        // multipart models. Neighbours' faces are culled by Block.shouldRenderFace as in
        // vanilla, and buildModel refuses anything with quads outside SOLID or CUTOUT.
        // Build 24: with fast water on, a block holding a fluid (waterlogged, kelp,
        // seagrass) is fine too: its fluid is a separate pass and the loop-skip test
        // (captureSection) checks the fluid on its own.
        if (state.getRenderShape() != RenderShape.MODEL || state.hasBlockEntity()
                || (!state.getFluidState().isEmpty() && !BrowserFastWater.enabled())) {
            return StateInfo.NONE;
        }
        boolean opaque = opaqueLeaves && state.getBlock() instanceof LeavesBlock;
        BlockStateModel model = modelSet.get(state);
        if (model == null) {
            return StateInfo.NONE;
        }
        List<BlockTintSource> tints = colors.getTintSources(state);
        boolean offset = state.hasOffsetFunction();
        boolean fullCollision;
        try {
            fullCollision = state.isCollisionShapeFullBlock(EmptyBlockGetter.INSTANCE, BlockPos.ZERO);
        } catch (RuntimeException shapeNeedsWorld) {
            return StateInfo.NONE;
        }
        if (model instanceof SingleVariant) {
            parts.clear();
            random.setSeed(0L);
            model.collectParts(random, parts);
            int index = parts.size() == 1 ? modelIndex(parts.get(0), opaque) : -1;
            parts.clear();
            if (index >= 0 && BrowserConnectedTextures.handles(state)) {
                // Build 30: connected glass picks its quads by neighbours, so per position.
                return new StateInfo(model, -1, true, tints, opaque, offset, fullCollision, true);
            }
            return index < 0 ? StateInfo.NONE
                    : new StateInfo(model, index, false, tints, opaque, offset, fullCollision, false);
        }
        return new StateInfo(model, -1, true, tints, opaque, offset, fullCollision,
                BrowserConnectedTextures.handles(state));
    }

    /** The page's model index for a part, adding it to the table; -1 if the page cannot draw it. */
    private static int modelIndex(BlockStateModelPart part, boolean opaque) {
        IdentityHashMap<BlockStateModelPart, Integer> table = opaque ? opaquePartIndex : partIndex;
        Integer known = table.get(part);
        if (known != null) {
            return known;
        }
        int index = buildModel(part, opaque);
        table.put(part, index);
        return index;
    }

    private static int buildModel(BlockStateModelPart part, boolean opaque) {
        int faces = 0;
        int tint = -1;
        int total = 0;
        int lightDirs = 0;
        int detail = 0;
        int[] counts = new int[LISTS];
        for (int l = 0; l < LISTS; l++) {
            List<BakedQuad> quads = part.getQuads(l < 6 ? DIRECTIONS[l] : null);
            for (BakedQuad quad : quads) {
                BakedQuad.MaterialInfo material = quad.materialInfo();
                ChunkSectionLayer layer = material.layer();
                if (layer != ChunkSectionLayer.SOLID && layer != ChunkSectionLayer.CUTOUT) {
                    return -1;
                }
                int quadTint = material.tintIndex();
                if (quadTint >= 0) {
                    if (tint >= 0 && tint != quadTint) {
                        return -1;
                    }
                    tint = quadTint;
                }
                int emission = material.lightEmission();
                if (emission < 0 || emission > 15) {
                    return -1;
                }
                for (int v = 0; v < 4; v++) {
                    Vector3fc p = quad.position(v);
                    if (!inRange(p.x()) || !inRange(p.y()) || !inRange(p.z())) {
                        return -1;
                    }
                }
                if (l == 6) {
                    int mode = lightMode(quad);
                    if (mode != 0) {
                        lightDirs |= 1 << quad.direction().ordinal();
                    }
                    if (mode != 1) {
                        detail |= 1;
                    }
                    detail |= 2;
                }
            }
            counts[l] = quads.size();
            total += quads.size();
            if (l < 6 && !quads.isEmpty()) {
                faces |= 1 << l;
            }
        }
        int index = modelCount++;
        if (index >= modelFaces.length) {
            modelFaces = java.util.Arrays.copyOf(modelFaces, index * 2);
            modelTint = java.util.Arrays.copyOf(modelTint, index * 2);
            modelLightDirs = java.util.Arrays.copyOf(modelLightDirs, index * 2);
            modelDetail = java.util.Arrays.copyOf(modelDetail, index * 2);
        }
        modelFaces[index] = faces;
        modelTint[index] = tint;
        modelLightDirs[index] = lightDirs;
        modelDetail[index] = detail;

        ensureOut(MODEL_HEADER_INTS + total * QUAD_INTS);
        out[outLength++] = KIND_MODEL;
        out[outLength++] = index;
        out[outLength++] = faces;
        out[outLength++] = total;
        for (int l = 0; l < LISTS; l++) {
            out[outLength++] = counts[l];
        }
        for (int l = 0; l < LISTS; l++) {
            for (BakedQuad quad : part.getQuads(l < 6 ? DIRECTIONS[l] : null)) {
                BakedQuad.MaterialInfo material = quad.materialInfo();
                int flags = quad.direction().ordinal() << 20;
                if (l == 6) {
                    flags |= lightMode(quad) << 24;
                }
                if (material.tintIndex() >= 0) {
                    flags |= 1 << 12;
                }
                if (material.shade()) {
                    flags |= 1 << 13;
                }
                if (material.layer() == ChunkSectionLayer.CUTOUT && !opaque) {
                    flags |= 1 << 14;
                }
                flags |= material.lightEmission() << 16;
                out[outLength++] = flags;
                for (int v = 0; v < 4; v++) {
                    Vector3fc p = quad.position(v);
                    out[outLength++] = Math.round(p.x() * POSITION_UNITS);
                    out[outLength++] = Math.round(p.y() * POSITION_UNITS);
                    out[outLength++] = Math.round(p.z() * POSITION_UNITS);
                    long uv = quad.packedUV(v);
                    out[outLength++] = Float.floatToRawIntBits(UVPair.unpackU(uv));
                    out[outLength++] = Float.floatToRawIntBits(UVPair.unpackV(uv));
                }
            }
        }
        return index;
    }

    /** Model coordinates the page's 16-bit positions hold (one block either side of the cell). */
    private static boolean inRange(float value) {
        return value >= -1.0f && value <= 2.0f;
    }

    /**
     * Where an unculled quad's flat light comes from, as
     * {@code BlockModelLighter.prepareQuadFlat}/{@code prepareQuadShape} decide it:
     * 1 = the neighbour it faces (flat on the block's boundary), 2 = that neighbour
     * when the block's collision shape is a full block and the block itself
     * otherwise (flat inside the block), 0 = the block itself (not flat).
     */
    private static int lightMode(BakedQuad quad) {
        float minX = 32.0f;
        float minY = 32.0f;
        float minZ = 32.0f;
        float maxX = -32.0f;
        float maxY = -32.0f;
        float maxZ = -32.0f;
        for (int v = 0; v < 4; v++) {
            Vector3fc p = quad.position(v);
            minX = Math.min(minX, p.x());
            minY = Math.min(minY, p.y());
            minZ = Math.min(minZ, p.z());
            maxX = Math.max(maxX, p.x());
            maxY = Math.max(maxY, p.y());
            maxZ = Math.max(maxZ, p.z());
        }
        boolean flat;
        boolean boundary;
        switch (quad.direction()) {
            case DOWN -> {
                flat = minY == maxY;
                boundary = minY < 1.0E-4f;
            }
            case UP -> {
                flat = minY == maxY;
                boundary = maxY > 0.9999f;
            }
            case NORTH -> {
                flat = minZ == maxZ;
                boundary = minZ < 1.0E-4f;
            }
            case SOUTH -> {
                flat = minZ == maxZ;
                boundary = maxZ > 0.9999f;
            }
            case WEST -> {
                flat = minX == maxX;
                boundary = minX < 1.0E-4f;
            }
            default -> {
                flat = minX == maxX;
                boundary = maxX > 0.9999f;
            }
        }
        return !flat ? 0 : boundary ? 1 : 2;
    }

    // ---- hooks B and C: LevelRenderer ----

    /** Called at the start of {@code LevelRenderer.prepareChunkRenders} with the terrain model-view matrix. */
    public static void noteModelView(Matrix4fc matrix) {
        if (enabled) {
            matrix.get(modelView);
            modelViewSet = true;
            prepareMillis = Util.getMillis();
        }
    }

    /**
     * Replaces {@code ChunkSectionsToRender.renderGroup} in the level's main
     * pass: vanilla's layers first, then, after the opaque group, the page's
     * fast terrain into the same target with the same depth buffer.
     */
    public static void renderGroup(ChunkSectionsToRender chunks, ChunkSectionLayerGroup group, GpuSampler sampler) {
        if (group == ChunkSectionLayerGroup.TRANSLUCENT && enabled && modelViewSet && BrowserFastWater.enabled()
                && BrowserFastWater.sectionCount() > 0) {
            boolean drawn;
            try {
                drawn = BrowserFastWater.drawTranslucent(chunks, group, sampler);
            } catch (Throwable failure) {
                // Part of the group may be drawn already: not drawn again this frame.
                disable("translucent-draw:" + failure);
                return;
            }
            if (drawn) {
                return;
            }
        }
        chunks.renderGroup(group, sampler);
        if (group != ChunkSectionLayerGroup.OPAQUE || !enabled || !modelViewSet) {
            return;
        }
        try {
            draw(chunks, group, sampler);
        } catch (Throwable failure) {
            disable("draw:" + failure);
        }
    }

    /**
     * Writes the 39-int header of a frame (opaque) or translucent draw
     * message: [kind, color tex, depth tex, w, h, atlas, sampler, atlas w, h,
     * lightmap, light sampler, projection buf/off/len, fog buf/off/len,
     * globals buf/size, camera section x, z, render distance, model-view x16,
     * section count]. Returns the count's index (the caller fills it), or -1
     * (nothing written) when one of vanilla's buffers is missing this frame.
     */
    static int frameHeader(int kind, ChunkSectionsToRender chunks, RenderTarget target, GpuSampler sampler) {
        Minecraft minecraft = Minecraft.getInstance();
        GpuTextureView depthView = target.getDepthTextureView();
        GpuBufferSlice fog = RenderSystem.getShaderFog();
        GpuBufferSlice projection = RenderSystem.getProjectionMatrixBuffer();
        GpuBuffer globals = RenderSystem.getGlobalSettingsUniform();
        if (depthView == null || fog == null || projection == null || globals == null) {
            return -1;
        }
        GpuTextureView atlas = chunks.textureView();
        GpuSampler lightSampler = RenderSystem.getSamplerCache().getClampToEdge(FilterMode.LINEAR);
        BlockPos camera = minecraft.gameRenderer.mainCamera().blockPosition();
        ensureOut(39);
        out[outLength++] = kind;
        out[outLength++] = ((GlTextureView) target.getColorTextureView()).texture().glId();
        out[outLength++] = ((GlTextureView) depthView).texture().glId();
        out[outLength++] = target.width;
        out[outLength++] = target.height;
        out[outLength++] = ((GlTextureView) atlas).texture().glId();
        out[outLength++] = ((GlSampler) sampler).getId();
        out[outLength++] = atlas.getWidth(0);
        out[outLength++] = atlas.getHeight(0);
        out[outLength++] = ((GlTextureView) minecraft.gameRenderer.lightmap()).texture().glId();
        out[outLength++] = ((GlSampler) lightSampler).getId();
        out[outLength++] = ((GlBuffer) projection.buffer()).handle();
        out[outLength++] = (int) projection.offset();
        out[outLength++] = (int) projection.length();
        out[outLength++] = ((GlBuffer) fog.buffer()).handle();
        out[outLength++] = (int) fog.offset();
        out[outLength++] = (int) fog.length();
        out[outLength++] = ((GlBuffer) globals).handle();
        out[outLength++] = (int) globals.size();
        out[outLength++] = camera.getX() >> 4;
        out[outLength++] = camera.getZ() >> 4;
        out[outLength++] = minecraft.options.getEffectiveRenderDistance();
        for (int i = 0; i < 16; i++) {
            out[outLength++] = Float.floatToRawIntBits(modelView[i]);
        }
        return outLength++;
    }

    private static void draw(ChunkSectionsToRender chunks, ChunkSectionLayerGroup group, GpuSampler sampler) {
        Minecraft minecraft = Minecraft.getInstance();
        BlockPos camera = minecraft.gameRenderer.mainCamera().blockPosition();
        int cameraSectionX = camera.getX() >> 4;
        int cameraSectionZ = camera.getZ() >> 4;
        int renderDistance = minecraft.options.getEffectiveRenderDistance();

        var visible = minecraft.levelRenderer.visibleSections();
        ensureOut(40 + visible.size() * 3);
        int countAt = frameHeader(KIND_FRAME, chunks, group.outputTarget(), sampler);
        if (countAt < 0) {
            flush();
            return;
        }
        int count = 0;
        for (int i = 0, n = visible.size(); i < n; i++) {
            SectionRenderDispatcher.RenderSection section = visible.get(i);
            if (section.getSectionMesh() == CompiledSectionMesh.UNCOMPILED) {
                continue;
            }
            BlockPos origin = section.getRenderOrigin();
            int sx = origin.getX() >> 4;
            int sy = origin.getY() >> 4;
            int sz = origin.getZ() >> 4;
            if (!ftSections.contains(SectionPos.asLong(sx, sy, sz))) {
                continue;
            }
            out[outLength++] = sx;
            out[outLength++] = sy;
            out[outLength++] = sz;
            count++;
        }
        out[countAt] = count;
        flush();
        if (result == 2) {
            disable("page renderer failed (see the console)");
        }
        // By time, not frames: at a few frames a second a frame count let
        // meshes pile up for minutes while the player moved.
        long now = System.nanoTime();
        if (now - lastEviction > 5_000_000_000L) {
            lastEviction = now;
            evictFar(cameraSectionX, cameraSectionZ, renderDistance + 2);
            BrowserFastWater.evictFar(cameraSectionX, cameraSectionZ, renderDistance + 2);
        }
    }

    /**
     * Frees sections well outside render distance (their chunks are unloaded;
     * a reloaded chunk is compiled, and so captured, again).
     */
    private static void evictFar(int cameraX, int cameraZ, int radius) {
        for (LongIterator it = ftSections.iterator(); it.hasNext(); ) {
            long key = it.nextLong();
            if (Math.abs(SectionPos.x(key) - cameraX) > radius || Math.abs(SectionPos.z(key) - cameraZ) > radius) {
                it.remove();
                ensureOut(4);
                out[outLength++] = KIND_CLEAR;
                out[outLength++] = SectionPos.x(key);
                out[outLength++] = SectionPos.y(key);
                out[outLength++] = SectionPos.z(key);
            }
        }
    }

    // ---- entry gate ----

    /** True when the page holds fast-terrain geometry for this (compiled) section. */
    public static boolean hasGeometry(SectionRenderDispatcher.RenderSection section) {
        if (!enabled || section.getSectionMesh() == CompiledSectionMesh.UNCOMPILED) {
            return false;
        }
        BlockPos origin = section.getRenderOrigin();
        long key = SectionPos.asLong(origin.getX() >> 4, origin.getY() >> 4, origin.getZ() >> 4);
        return ftSections.contains(key) || BrowserFastWater.owns(key);
    }

    /** Fast-terrain sections the page holds, for the terrain report. */
    public static int sectionCount() {
        return ftSections.size();
    }

    // ---- message stream ----

    static void ensureOut(int more) {
        if (outLength + more > out.length) {
            out = java.util.Arrays.copyOf(out, Math.max(out.length * 2, outLength + more));
        }
    }

    static void flush() {
        if (outLength == 0) {
            return;
        }
        result = 0;
        // The page reads vanilla's uniform buffers (Projection, Fog, Globals) for its draw.
        org.lwjgl.opengl.GL33C.flushPendingUploads();
        submitBeginRaw(outLength);
        dev.mcweb.graal.webgl.WebGl.putInts(out, outLength);
        submitBulkRaw(outLength);
        outLength = 0;
    }
}
