package net.minecraft.server.level;

import net.minecraft.core.BlockPos;
import net.minecraft.core.SectionPos;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.ChunkAccess;
import net.minecraft.world.level.material.FluidState;

/**
 * Bodies of {@code WorldGenRegion.getBlockState/getFluidState} (26.2) with a
 * one-entry chunk cache. Features, carvers and structure pieces read blocks
 * through the region many times per chunk, mostly from the same chunk, and
 * each read resolved its chunk through getChunk (distance, dependency list,
 * holder cache, holder status lookup). A region lives for one generation
 * step, during which getChunk(x, z) returns the same chunk for the same
 * coordinates, so the cached chunk is the one vanilla would look up; misses
 * (and any exception) go through vanilla's getChunk. The write-zone check
 * still runs on every read. The build swaps the two bodies.
 */
public final class BrowserWorldGenRegion {
    private BrowserWorldGenRegion() {
    }

    public static BlockState blockState(WorldGenRegion region, BlockPos pos) {
        int chunkX = SectionPos.blockToSectionCoord(pos.getX());
        int chunkZ = SectionPos.blockToSectionCoord(pos.getZ());
        region.warnIfReadOutsideWriteZone(chunkX, chunkZ);
        return chunk(region, chunkX, chunkZ).getBlockState(pos);
    }

    public static FluidState fluidState(WorldGenRegion region, BlockPos pos) {
        int chunkX = SectionPos.blockToSectionCoord(pos.getX());
        int chunkZ = SectionPos.blockToSectionCoord(pos.getZ());
        region.warnIfReadOutsideWriteZone(chunkX, chunkZ);
        return chunk(region, chunkX, chunkZ).getFluidState(pos);
    }

    private static ChunkAccess chunk(WorldGenRegion region, int chunkX, int chunkZ) {
        ChunkAccess chunk = region.mcweb$lastChunk;
        if (chunk != null && region.mcweb$lastChunkX == chunkX && region.mcweb$lastChunkZ == chunkZ) {
            return chunk;
        }
        chunk = region.getChunk(chunkX, chunkZ);
        region.mcweb$lastChunk = chunk;
        region.mcweb$lastChunkX = chunkX;
        region.mcweb$lastChunkZ = chunkZ;
        return chunk;
    }
}
