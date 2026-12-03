package net.minecraft.world.level;

import net.minecraft.core.BlockPos;

/**
 * Allocation-free random tick picks (Lithium alloc.chunk_random; build 19).
 *
 * <p>{@code ServerLevel.tickChunk} picks three random positions per ticking
 * section per chunk per tick through {@code Level.getBlockRandomPos}, which
 * allocates a BlockPos each time, and most picks land on blocks that do not
 * tick. build.gradle points that one call here: the same LCG step on the same
 * field in the same order, written into one reused mutable position. The two
 * randomTick calls get {@code pos.immutable()}, so a block or fluid that keeps
 * its position still gets its own copy. Each Wasm instance is single
 * threaded, and nothing re-enters tickChunk while a pick is live.</p>
 */
public final class BrowserRandomTickPos {
    private static final BlockPos.MutableBlockPos POS = new BlockPos.MutableBlockPos();

    private BrowserRandomTickPos() {
    }

    public static BlockPos pick(Level level, int x, int y, int z, int yMask) {
        level.randValue = level.randValue * 3 + 1013904223;
        int r = level.randValue >> 2;
        return POS.set(x + (r & 15), y + (r >> 16 & yMask), z + (r >> 8 & 15));
    }
}
