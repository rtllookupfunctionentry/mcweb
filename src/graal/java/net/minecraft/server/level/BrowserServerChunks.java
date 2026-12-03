package net.minecraft.server.level;

import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.chunk.ChunkAccess;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.status.ChunkStatus;

/**
 * Body of {@code Level.getChunk(int, int)} (26.2), build 24.
 *
 * <p>Vanilla: {@code (LevelChunk) getChunk(x, z, FULL)} goes through
 * {@code LevelReader.getChunk(x, z, FULL)}, {@code Level.getChunk(x, z, FULL, true)},
 * {@code getChunkSource()} and {@code ServerChunkCache.getChunk(x, z, FULL, true)}. On the
 * server thread that method scans its four-entry last-chunk cache
 * ({@code lastChunkPos}/{@code lastChunkStatus}/{@code lastChunk}, index 0 to 3) and
 * returns the first entry with the same packed position, status FULL and a non-null
 * chunk; only a miss runs the ticket/future path and stores the result.
 *
 * <p>Here, for a ServerLevel on its chunk cache's main thread, the same scan runs over
 * the same fields in the same order and returns the same object. Every other case (off
 * the server thread, no hit, any other level class) runs vanilla's chain unchanged, so
 * misses, tickets and cache stores happen exactly as before. A vanilla hit changes no
 * game state: it only bumps the profiler counter "getChunk" and MC-Web's
 * {@code reportChunkOwner} diagnostic counter, which this path skips. ServerLevel does
 * not override getChunk(int, int, ChunkStatus[, boolean]) and its getChunkSource()
 * returns the {@code chunkSource} field. The build widens the four ServerChunkCache
 * fields read here and swaps the body.
 *
 * <p>Every server-side {@code Level.getBlockState/getFluidState/getChunkAt/setBlock}
 * resolves its chunk here (block and fluid ticks, leaves, spawning, entity AI).
 */
public final class BrowserServerChunks {
    private BrowserServerChunks() {
    }

    public static LevelChunk levelChunk(Level level, int chunkX, int chunkZ) {
        if (level instanceof ServerLevel serverLevel) {
            ServerChunkCache cache = serverLevel.getChunkSource();
            if (Thread.currentThread() == cache.mainThread) {
                long key = ChunkPos.pack(chunkX, chunkZ);
                long[] positions = cache.lastChunkPos;
                ChunkStatus[] statuses = cache.lastChunkStatus;
                ChunkAccess[] chunks = cache.lastChunk;
                for (int i = 0; i < 4; i++) {
                    if (key == positions[i] && ChunkStatus.FULL == statuses[i]) {
                        ChunkAccess chunk = chunks[i];
                        if (chunk != null) {
                            return (LevelChunk) chunk;
                        }
                    }
                }
            }
        }
        return (LevelChunk) level.getChunk(chunkX, chunkZ, ChunkStatus.FULL);
    }
}
