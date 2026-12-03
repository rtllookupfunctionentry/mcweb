package net.minecraft.world.level.levelgen;

import java.util.function.Predicate;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos.MutableBlockPos;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.StructureManager;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.ChunkAccess;
import net.minecraft.world.level.chunk.LevelChunkSection;
import net.minecraft.world.level.levelgen.blending.Blender;

/**
 * Exact port of {@code NoiseBasedChunkGenerator.doFill} (26.2).
 *
 * <p>Same loops, block writes and post-processing marks in the same order.
 * Three things are cheaper:</p>
 * <ul>
 * <li>Each column's heightmap updates stop once an opaque block (for that
 * heightmap) has been passed: after such a call the stored height is at least
 * y + 1, and every later voxel of the column is lower, so vanilla's update
 * returns at its first check from then on.</li>
 * <li>The default block (settings holder lookup) and the debug-void-terrain
 * test (a pure function of the chunk position) are evaluated once.</li>
 * <li>The fluid test runs before the aquifer's flag read (both are plain
 * reads), so stone skips the interface call.</li>
 * </ul>
 * <p>The build swaps the method body.</p>
 */
public final class BrowserNoiseFill {
    private BrowserNoiseFill() {
    }

    public static ChunkAccess doFill(NoiseBasedChunkGenerator generator, Blender blender,
            StructureManager structureManager, RandomState randomState, ChunkAccess centerChunk, int cellMinY,
            int cellCountY) {
        NoiseChunk noiseChunk = centerChunk.getOrCreateNoiseChunk(
                chunk -> generator.createNoiseChunk(chunk, structureManager, blender, randomState));
        Heightmap oceanFloor = centerChunk.getOrCreateHeightmapUnprimed(Heightmap.Types.OCEAN_FLOOR_WG);
        Heightmap worldSurface = centerChunk.getOrCreateHeightmapUnprimed(Heightmap.Types.WORLD_SURFACE_WG);
        Predicate<BlockState> oceanOpaque = Heightmap.Types.OCEAN_FLOOR_WG.isOpaque();
        Predicate<BlockState> surfaceOpaque = Heightmap.Types.WORLD_SURFACE_WG.isOpaque();
        boolean[] oceanDone = new boolean[256];
        boolean[] surfaceDone = new boolean[256];
        ChunkPos chunkPos = centerChunk.getPos();
        int chunkStartBlockX = chunkPos.getMinBlockX();
        int chunkStartBlockZ = chunkPos.getMinBlockZ();
        Aquifer aquifer = noiseChunk.aquifer();
        noiseChunk.initializeForFirstCellX();
        MutableBlockPos blockPos = new MutableBlockPos();
        int cellWidth = noiseChunk.cellWidth();
        int cellHeight = noiseChunk.cellHeight();
        int cellCountX = 16 / cellWidth;
        int cellCountZ = 16 / cellWidth;
        BlockState air = NoiseBasedChunkGenerator.AIR;
        BlockState defaultBlock = null;
        boolean voidTerrain = SharedConstants.debugVoidTerrain(centerChunk.getPos());

        for (int cellXIndex = 0; cellXIndex < cellCountX; cellXIndex++) {
            noiseChunk.advanceCellX(cellXIndex);

            for (int cellZIndex = 0; cellZIndex < cellCountZ; cellZIndex++) {
                int lastSectionIndex = centerChunk.getSectionsCount() - 1;
                LevelChunkSection section = centerChunk.getSection(lastSectionIndex);

                for (int cellYIndex = cellCountY - 1; cellYIndex >= 0; cellYIndex--) {
                    noiseChunk.selectCellYZ(cellYIndex, cellZIndex);

                    for (int yInCell = cellHeight - 1; yInCell >= 0; yInCell--) {
                        int posY = (cellMinY + cellYIndex) * cellHeight + yInCell;
                        int yInSection = posY & 15;
                        int sectionIndex = centerChunk.getSectionIndex(posY);
                        if (lastSectionIndex != sectionIndex) {
                            lastSectionIndex = sectionIndex;
                            section = centerChunk.getSection(sectionIndex);
                        }

                        double factorY = (double) yInCell / (double) cellHeight;
                        noiseChunk.updateForY(posY, factorY);

                        for (int xInCell = 0; xInCell < cellWidth; xInCell++) {
                            int posX = chunkStartBlockX + cellXIndex * cellWidth + xInCell;
                            int xInSection = posX & 15;
                            double factorX = (double) xInCell / (double) cellWidth;
                            noiseChunk.updateForX(posX, factorX);

                            for (int zInCell = 0; zInCell < cellWidth; zInCell++) {
                                int posZ = chunkStartBlockZ + cellZIndex * cellWidth + zInCell;
                                int zInSection = posZ & 15;
                                double factorZ = (double) zInCell / (double) cellWidth;
                                noiseChunk.updateForZ(posZ, factorZ);
                                dev.mcweb.graal.BrowserExecutorService.safepointPoll();
                                BlockState state = noiseChunk.getInterpolatedState();
                                if (state == null) {
                                    if (defaultBlock == null) {
                                        defaultBlock = generator.settings.value().defaultBlock();
                                    }
                                    state = defaultBlock;
                                }

                                if (SharedConstants.DEBUG_AQUIFERS) {
                                    state = generator.debugPreliminarySurfaceLevel(noiseChunk, posX, posY, posZ, state);
                                }
                                if (state != air && !voidTerrain) {
                                    section.setBlockState(xInSection, yInSection, zInSection, state, false);
                                    int column = zInSection << 4 | xInSection;
                                    if (!oceanDone[column]) {
                                        oceanFloor.update(xInSection, posY, zInSection, state);
                                        if (oceanOpaque.test(state)) {
                                            oceanDone[column] = true;
                                        }
                                    }
                                    if (!surfaceDone[column]) {
                                        worldSurface.update(xInSection, posY, zInSection, state);
                                        if (surfaceOpaque.test(state)) {
                                            surfaceDone[column] = true;
                                        }
                                    }
                                    if (!state.getFluidState().isEmpty() && aquifer.shouldScheduleFluidUpdate()) {
                                        blockPos.set(posX, posY, posZ);
                                        centerChunk.markPosForPostProcessing(blockPos);
                                    }
                                }
                            }
                        }
                    }
                }
            }

            noiseChunk.swapSlices();
        }

        noiseChunk.stopInterpolation();
        return centerChunk;
    }
}
