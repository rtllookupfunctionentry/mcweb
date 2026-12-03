package net.minecraft.world.level.levelgen;

import java.util.Set;
import net.minecraft.core.BlockPos.MutableBlockPos;
import net.minecraft.core.Holder;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.LevelHeightAccessor;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.biome.BiomeManager;
import net.minecraft.world.level.biome.Biomes;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.BlockColumn;
import net.minecraft.world.level.chunk.ChunkAccess;
import net.minecraft.world.level.chunk.LevelChunkSection;
import net.minecraft.world.level.chunk.ProtoChunk;
import net.minecraft.world.level.dimension.DimensionType;

/**
 * Exact port of {@code SurfaceSystem.buildSurface} (26.2) with one column read.
 *
 * <p>Vanilla reads every block of a column through the anonymous BlockColumn
 * and {@code ChunkAccess.getBlockState} (bounds check, section lookup), and
 * reads each stone run a second time in its look-ahead for the stone below.
 * Within the column loop the only write is {@code setBlock(y)} after every
 * read of y, and all later reads are below y, so a snapshot of the column
 * taken after the eroded-badlands step returns exactly what the live reads
 * would. For a ProtoChunk the snapshot reads the sections directly with
 * ProtoChunk.getBlockState's rules (void air outside the build height, air
 * for a section with only air); any other chunk type reads through
 * getBlockState. Writes, the rule, the context and both extensions are
 * vanilla's, in vanilla's order. The build swaps the method body.</p>
 *
 * <p>Build 21: {@link Plan} skips the rule tree where its answer is fixed by
 * y alone. The top-level rule of the overworld is a sequence of
 * {@code if_true} tests on vertical gradients (bedrock floor, deepslate) and
 * "above preliminary surface", most with a plain block result. For y outside
 * every gradient's random band each such test is a comparison, so the first
 * passing test's block (or null when none passes) is the rule's result without
 * running it. Any other case, including y inside a band, runs the vanilla
 * rule. Skipped conditions are lazy caches keyed on the context's update
 * counters (updateY still runs every block), random draws only happen inside
 * the bands, and the minimum surface level is a pure per-column value, so the
 * output is identical.</p>
 *
 * <p>Build 22: {@link DeepWriter} writes rule results that land well below
 * both worldgen heightmaps (mostly deepslate) straight into the section.
 * ProtoChunk.setBlockState would do the same section write, skip its light
 * branch (the chunk is before INITIALIZE_LIGHT) and run two heightmap updates
 * that return at their first check ({@code y <= firstAvailable - 2}), so
 * skipping them changes nothing. Air, upgrading chunks and any other status or
 * heightmap set take the vanilla path.</p>
 */
public final class BrowserSurfaceBuild {
    private BrowserSurfaceBuild() {
    }

    /** Top-level rule shape, resolved once per chunk; see the class comment. */
    static final class Plan {
        static final int RUN = -2;
        static final int NONE = -1;
        private static final int GRADIENT = 0;
        private static final int ABOVE_SURFACE = 1;
        private static final int ALWAYS = 2;
        private static final int OTHER = 3;

        final int[] kinds;
        final int[] trueAtAndBelow;
        final int[] falseAtAndAbove;
        final BlockState[] results;

        private Plan(int size) {
            kinds = new int[size];
            trueAtAndBelow = new int[size];
            falseAtAndAbove = new int[size];
            results = new BlockState[size];
        }

        static Plan of(SurfaceRules.RuleSource source, WorldGenerationContext generationContext) {
            java.util.List<SurfaceRules.RuleSource> rules = source instanceof SurfaceRules.SequenceRuleSource sequence
                    ? sequence.sequence() : java.util.List.of(source);
            Plan plan = new Plan(rules.size());
            boolean useful = false;
            for (int i = 0; i < rules.size(); i++) {
                SurfaceRules.RuleSource r = rules.get(i);
                SurfaceRules.RuleSource then = null;
                int kind = OTHER;
                if (r instanceof SurfaceRules.BlockRuleSource) {
                    kind = ALWAYS;
                    then = r;
                } else if (r instanceof SurfaceRules.TestRuleSource test) {
                    then = test.thenRun();
                    if (test.ifTrue() instanceof SurfaceRules.VerticalGradientConditionSource gradient) {
                        kind = GRADIENT;
                        plan.trueAtAndBelow[i] = gradient.trueAtAndBelow().resolveY(generationContext);
                        plan.falseAtAndAbove[i] = gradient.falseAtAndAbove().resolveY(generationContext);
                        useful = true;
                    } else if (test.ifTrue() == SurfaceRules.AbovePreliminarySurface.INSTANCE) {
                        kind = ABOVE_SURFACE;
                    }
                }
                plan.kinds[i] = kind;
                plan.results[i] = then instanceof SurfaceRules.BlockRuleSource block ? block.resultState() : null;
            }
            return useful ? plan : null;
        }

        /** RUN, NONE, or the index of the rule whose block is the result. */
        int decide(int y, SurfaceRules.Context context) {
            for (int i = 0; i < kinds.length; i++) {
                boolean pass;
                switch (kinds[i]) {
                    case GRADIENT:
                        if (y <= trueAtAndBelow[i]) {
                            pass = true;
                        } else if (y >= falseAtAndAbove[i]) {
                            pass = false;
                        } else {
                            return RUN;
                        }
                        break;
                    case ABOVE_SURFACE:
                        pass = y >= context.getMinSurfaceLevel();
                        break;
                    case ALWAYS:
                        pass = true;
                        break;
                    default:
                        return RUN;
                }
                if (pass) {
                    return results[i] != null ? i : RUN;
                }
            }
            return NONE;
        }
    }

    /** Direct section writes below both heightmaps; see the class comment. */
    static final class DeepWriter {
        private final ProtoChunk chunk;
        private final Heightmap oceanFloor;
        private final Heightmap worldSurface;

        private DeepWriter(ProtoChunk chunk, Heightmap oceanFloor, Heightmap worldSurface) {
            this.chunk = chunk;
            this.oceanFloor = oceanFloor;
            this.worldSurface = worldSurface;
        }

        static DeepWriter of(ChunkAccess access, boolean direct) {
            if (!direct || !(access instanceof ProtoChunk chunk) || chunk.getHeightAccessorForGeneration() != chunk) {
                return null;
            }
            net.minecraft.world.level.chunk.status.ChunkStatus status = chunk.getPersistedStatus();
            if (status.isOrAfter(net.minecraft.world.level.chunk.status.ChunkStatus.INITIALIZE_LIGHT)
                    || !status.heightmapsAfter().equals(java.util.EnumSet.of(Heightmap.Types.OCEAN_FLOOR_WG,
                            Heightmap.Types.WORLD_SURFACE_WG))
                    || !chunk.hasPrimedHeightmap(Heightmap.Types.OCEAN_FLOOR_WG)
                    || !chunk.hasPrimedHeightmap(Heightmap.Types.WORLD_SURFACE_WG)) {
                return null;
            }
            return new DeepWriter(chunk, chunk.getOrCreateHeightmapUnprimed(Heightmap.Types.OCEAN_FLOOR_WG),
                    chunk.getOrCreateHeightmapUnprimed(Heightmap.Types.WORLD_SURFACE_WG));
        }

        /** Writes and returns true, or returns false for the vanilla path. */
        boolean write(int localX, int y, int localZ, BlockState state, MutableBlockPos columnPos) {
            if (state.isAir() || !chunk.isInsideBuildHeight(y)
                    || y > oceanFloor.getFirstAvailable(localX, localZ) - 2
                    || y > worldSurface.getFirstAvailable(localX, localZ) - 2) {
                return false;
            }
            chunk.getSection(chunk.getSectionIndex(y)).setBlockState(localX, y & 15, localZ, state);
            if (!state.getFluidState().isEmpty()) {
                chunk.markPosForPostProcessing(columnPos.setY(y));
            }
            return true;
        }
    }

    private static final class Column implements BlockColumn {
        private final ChunkAccess chunk;
        private final MutableBlockPos columnPos;
        private final ChunkPos chunkPos;

        Column(ChunkAccess chunk, MutableBlockPos columnPos, ChunkPos chunkPos) {
            this.chunk = chunk;
            this.columnPos = columnPos;
            this.chunkPos = chunkPos;
        }

        @Override
        public BlockState getBlock(int blockY) {
            return chunk.getBlockState(columnPos.setY(blockY));
        }

        @Override
        public void setBlock(int blockY, BlockState state) {
            LevelHeightAccessor heightAccessor = chunk.getHeightAccessorForGeneration();
            if (heightAccessor.isInsideBuildHeight(blockY)) {
                chunk.setBlockState(columnPos.setY(blockY), state);
                if (!state.getFluidState().isEmpty()) {
                    chunk.markPosForPostProcessing(columnPos);
                }
            }
        }

        @Override
        public String toString() {
            return "ChunkBlockColumn " + chunkPos;
        }
    }

    private static boolean isStone(BlockState state) {
        return !state.isAir() && state.getFluidState().isEmpty();
    }

    /** Fills {@code out[y - base]} for y in [low, high] with what getBlockState returns. */
    private static void snapshot(ChunkAccess chunk, boolean direct, MutableBlockPos pos, int blockX, int blockZ,
            int low, int high, int base, BlockState[] out) {
        if (!direct) {
            for (int y = high; y >= low; y--) {
                out[y - base] = chunk.getBlockState(pos.set(blockX, y, blockZ));
            }
            return;
        }
        int localX = blockX & 15;
        int localZ = blockZ & 15;
        BlockState air = Blocks.AIR.defaultBlockState();
        BlockState voidAir = Blocks.VOID_AIR.defaultBlockState();
        int y = high;
        while (y >= low) {
            if (chunk.isOutsideBuildHeight(y)) {
                out[y - base] = voidAir;
                y--;
                continue;
            }
            LevelChunkSection section = chunk.getSection(chunk.getSectionIndex(y));
            int sectionBottom = Math.max(low, y & ~15);
            if (section.hasOnlyAir()) {
                for (; y >= sectionBottom; y--) {
                    out[y - base] = air;
                }
            } else {
                for (; y >= sectionBottom; y--) {
                    out[y - base] = section.getBlockState(localX, y & 15, localZ);
                }
            }
        }
    }

    public static void buildSurface(SurfaceSystem system, RandomState randomState, BiomeManager biomeManager,
            boolean useLegacyRandom, WorldGenerationContext generationContext, ChunkAccess protoChunk,
            NoiseChunk noiseChunk, SurfaceRules.RuleSource ruleSource, Set<Holder<Biome>> possibleBiomes) {
        MutableBlockPos columnPos = new MutableBlockPos();
        ChunkPos chunkPos = protoChunk.getPos();
        int minBlockX = chunkPos.getMinBlockX();
        int minBlockZ = chunkPos.getMinBlockZ();
        BlockColumn column = new Column(protoChunk, columnPos, chunkPos);
        SurfaceRules.Context context = new SurfaceRules.Context(system, randomState, protoChunk, noiseChunk,
                biomeManager::getBiome, generationContext, possibleBiomes);
        SurfaceRules.SurfaceRule rule = ruleSource.apply(context);
        Plan plan = Plan.of(ruleSource, generationContext);
        MutableBlockPos blockPos = new MutableBlockPos();
        BlockState defaultBlock = system.defaultBlock;
        boolean direct = protoChunk.getClass() == ProtoChunk.class;
        DeepWriter deep = DeepWriter.of(protoChunk, direct);
        MutableBlockPos readPos = new MutableBlockPos();
        BlockState[] col = new BlockState[0];

        for (int x = 0; x < 16; x++) {
            for (int z = 0; z < 16; z++) {
                int blockX = minBlockX + x;
                int blockZ = minBlockZ + z;
                int startingHeight = protoChunk.getHeight(Heightmap.Types.WORLD_SURFACE_WG, x, z) + 1;
                columnPos.setX(blockX).setZ(blockZ);
                Holder<Biome> surfaceBiome = biomeManager.getBiome(
                        blockPos.set(blockX, useLegacyRandom ? 0 : startingHeight, blockZ));
                if (surfaceBiome.is(Biomes.ERODED_BADLANDS)) {
                    system.erodedBadlandsExtension(column, blockX, blockZ, startingHeight, protoChunk);
                }

                int height = protoChunk.getHeight(Heightmap.Types.WORLD_SURFACE_WG, x, z) + 1;
                context.updateXZ(blockX, blockZ);
                int stoneAboveDepth = 0;
                int waterHeight = Integer.MIN_VALUE;
                int nextCeilingStoneY = Integer.MAX_VALUE;
                int endY = protoChunk.getMinY();

                int base = endY - 1;
                if (height >= base) {
                    int size = height - base + 1;
                    if (col.length < size) {
                        col = new BlockState[size];
                    }
                    snapshot(protoChunk, direct, readPos, blockX, blockZ, base, height, base, col);
                }

                for (int y = height; y >= endY; y--) {
                    BlockState old = col[y - base];
                    if (old.isAir()) {
                        stoneAboveDepth = 0;
                        waterHeight = Integer.MIN_VALUE;
                    } else if (!old.getFluidState().isEmpty()) {
                        if (waterHeight == Integer.MIN_VALUE) {
                            waterHeight = y + 1;
                        }
                    } else {
                        if (nextCeilingStoneY >= y) {
                            nextCeilingStoneY = DimensionType.WAY_BELOW_MIN_Y;
                            for (int lookaheadY = y - 1; lookaheadY >= endY - 1; lookaheadY--) {
                                BlockState nextState = col[lookaheadY - base];
                                if (!isStone(nextState)) {
                                    nextCeilingStoneY = lookaheadY + 1;
                                    break;
                                }
                            }
                        }

                        stoneAboveDepth++;
                        int stoneBelowDepth = y - nextCeilingStoneY + 1;
                        context.updateY(stoneAboveDepth, stoneBelowDepth, waterHeight, y);
                        if (old == defaultBlock) {
                            int decided = plan == null ? Plan.RUN : plan.decide(y, context);
                            BlockState state = decided == Plan.RUN ? rule.tryApply(blockX, y, blockZ)
                                    : decided == Plan.NONE ? null : plan.results[decided];
                            if (state != null && (deep == null || !deep.write(x, y, z, state, columnPos))) {
                                column.setBlock(y, state);
                            }
                        }
                    }
                }

                if (surfaceBiome.is(Biomes.FROZEN_OCEAN) || surfaceBiome.is(Biomes.DEEP_FROZEN_OCEAN)) {
                    system.frozenOceanExtension(context.getMinSurfaceLevel(), surfaceBiome.value(), column, blockPos,
                            blockX, blockZ, startingHeight);
                }
            }
        }
    }
}
