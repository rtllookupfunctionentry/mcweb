package net.minecraft.world.level.block;

import net.minecraft.core.BlockPos;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.tags.BlockTags;
import net.minecraft.world.level.LevelAccessor;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.LevelChunkSection;

/**
 * Bodies of {@code LeavesBlock.tick}, {@code updateDistance} and {@code getDistanceAt}
 * (26.2), build 24.
 *
 * <p>Every leaf at the edge of a generated tree gets a scheduled tick (TreeFeature's
 * {@code updateShapeAtEdge} sees air outside the tree), and vanilla's tick is
 * {@code level.setBlock(pos, updateDistance(state, level, pos), 3)}. The new distance is
 * almost always the one the tree already wrote, so the setBlock writes the same state.
 *
 * <ul>
 * <li>{@link #distanceAt}: vanilla's {@code getOptionalDistanceAt(state).orElse(7)}
 * without the OptionalInt (same tag test, same property read).</li>
 * <li>{@link #updateDistance}: vanilla's loop (DOWN, UP, NORTH, SOUTH, WEST, EAST, stop
 * at distance 1), the same {@code level.getBlockState} reads in the same order, one
 * MutableBlockPos.</li>
 * <li>{@link #tick}: replays {@code Level.setBlock(pos, newState, 3, 512)} up to
 * {@code LevelChunk.setBlockState}: the bounds and debug returns, then the same
 * {@code getChunkAt(pos)} lookup (so the chunk cache and any miss behave as before). If
 * the section already holds {@code newState}, LevelChunk.setBlockState would write the
 * same palette id, leave every count unchanged and return null, and setBlock would return
 * false with nothing else done, so the call is skipped. Otherwise the vanilla setBlock
 * runs (its own lookup is then a cache hit, which has no side effects).
 * {@code newState} is a leaves state, never air, so LevelChunk's
 * {@code wasEmpty && state.isAir()} early return cannot apply.</li>
 * </ul>
 */
public final class BrowserLeaves {
    private static final int[] DX = {0, 0, 0, 0, -1, 1};
    private static final int[] DY = {-1, 1, 0, 0, 0, 0};
    private static final int[] DZ = {0, 0, -1, 1, 0, 0};

    private BrowserLeaves() {
    }

    public static int distanceAt(BlockState state) {
        if (state.is(BlockTags.PREVENTS_NEARBY_LEAF_DECAY)) {
            return 0;
        }
        return state.hasProperty(LeavesBlock.DISTANCE) ? state.getValue(LeavesBlock.DISTANCE) : 7;
    }

    public static BlockState updateDistance(BlockState state, LevelAccessor level, BlockPos pos) {
        int newDistance = 7;
        BlockPos.MutableBlockPos neighborPos = new BlockPos.MutableBlockPos();
        int x = pos.getX();
        int y = pos.getY();
        int z = pos.getZ();
        for (int i = 0; i < 6; i++) {
            neighborPos.set(x + DX[i], y + DY[i], z + DZ[i]);
            newDistance = Math.min(newDistance, distanceAt(level.getBlockState(neighborPos)) + 1);
            if (newDistance == 1) {
                break;
            }
        }
        return state.setValue(LeavesBlock.DISTANCE, newDistance);
    }

    public static void tick(BlockState state, ServerLevel level, BlockPos pos) {
        BlockState newState = updateDistance(state, level, pos);
        if (!level.isInValidBounds(pos)) {
            return;
        }
        if (!level.isClientSide() && level.isDebug()) {
            return;
        }
        LevelChunk chunk = level.getChunkAt(pos);
        int y = pos.getY();
        LevelChunkSection section = chunk.getSection(chunk.getSectionIndex(y));
        if (section.getBlockState(pos.getX() & 15, y & 15, pos.getZ() & 15) == newState) {
            return;
        }
        level.setBlock(pos, newState, 3);
    }
}
