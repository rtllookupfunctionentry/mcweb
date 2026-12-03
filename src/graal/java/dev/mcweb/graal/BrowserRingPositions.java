package dev.mcweb.graal;

import java.util.AbstractList;
import java.util.List;
import java.util.RandomAccess;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;
import net.minecraft.world.level.ChunkPos;

/**
 * Lazy concentric-ring (stronghold) positions.
 *
 * <p>{@code ChunkGeneratorStructureState.generateRingPositions} runs, for each
 * of the 128 strongholds, a {@code findBiomeHorizontal} search over a
 * 112-block radius (57x57 biome samples) to nudge the ring point onto a
 * preferred biome. Vanilla runs those searches on its background pool when a
 * level opens; here they ran inline and were about a quarter of opening any
 * world, yet only strongholds near terrain actually being generated (or a
 * {@code /locate} / eye of ender) ever need their position.
 *
 * <p>The build keeps vanilla's loop (angles, distances and the
 * {@code random.fork()} per stronghold, in order) and swaps only its
 * {@code supplyAsync(search, executor)} for {@link #defer} and its
 * {@code Util.sequence} for {@link #sequence}. Each search therefore still
 * gets its own forked random and returns exactly the vanilla position, just
 * when first needed. {@link List#contains} (the per-chunk check in
 * {@code ConcentricRingsStructurePlacement.isPlacementChunk}) only evaluates
 * strongholds whose ring point is near the queried chunk: a search result
 * stays within 112 blocks (7 chunks) of its ring point, so no other entry can
 * match. Every other List operation evaluates what it touches, so a full
 * iteration ({@code /locate}, eyes of ender) sees the complete vanilla list.
 */
public final class BrowserRingPositions extends AbstractList<ChunkPos> implements RandomAccess {
    /** Chunks a search may move a stronghold from its ring point (7), plus slack. */
    private static final int REACH = 10;

    /** One stronghold whose search has not run yet. */
    public static final class Pending extends CompletableFuture<ChunkPos> {
        final Supplier<ChunkPos> search;
        final int ringX;
        final int ringZ;

        Pending(Supplier<ChunkPos> search, int ringX, int ringZ) {
            this.search = search;
            this.ringX = ringX;
            this.ringZ = ringZ;
        }
    }

    private final Supplier<ChunkPos>[] searches;
    private final int[] ringX;
    private final int[] ringZ;
    private final ChunkPos[] positions;
    private int evaluated;

    @SuppressWarnings("unchecked")
    private BrowserRingPositions(List<Pending> pending) {
        int count = pending.size();
        searches = new Supplier[count];
        ringX = new int[count];
        ringZ = new int[count];
        positions = new ChunkPos[count];
        for (int i = 0; i < count; i++) {
            Pending entry = pending.get(i);
            searches[i] = entry.search;
            ringX[i] = entry.ringX;
            ringZ[i] = entry.ringZ;
        }
    }

    /** Replaces {@code CompletableFuture.supplyAsync(search, executor)}; the ring point rides along. */
    public static CompletableFuture<ChunkPos> defer(Supplier<ChunkPos> search, int ringX, int ringZ) {
        return new Pending(search, ringX, ringZ);
    }

    /** Replaces {@code Util.sequence} over the futures {@link #defer} made. */
    @SuppressWarnings({"unchecked", "rawtypes"})
    public static CompletableFuture<List<ChunkPos>> sequence(List<? extends CompletableFuture<ChunkPos>> futures) {
        for (CompletableFuture<ChunkPos> future : futures) {
            if (!(future instanceof Pending)) {
                throw new IllegalStateException("ring position future not made by BrowserRingPositions.defer");
            }
        }
        return CompletableFuture.completedFuture(new BrowserRingPositions((List) futures));
    }

    @Override
    public ChunkPos get(int index) {
        ChunkPos position = positions[index];
        if (position == null) {
            position = searches[index].get();
            positions[index] = position;
            searches[index] = null;
            evaluated++;
            if (evaluated == positions.length || (evaluated & 15) == 0) {
                dev.mcweb.graal.webgpu.BrowserGpu.reportProgress(
                        "strongholds:evaluated=" + evaluated + "/" + positions.length);
            }
        }
        return position;
    }

    @Override
    public int size() {
        return positions.length;
    }

    @Override
    public boolean contains(Object value) {
        if (!(value instanceof ChunkPos target)) {
            return false;
        }
        int x = target.x();
        int z = target.z();
        for (int i = 0; i < positions.length; i++) {
            if (Math.abs(ringX[i] - x) <= REACH && Math.abs(ringZ[i] - z) <= REACH && get(i).equals(target)) {
                return true;
            }
        }
        return false;
    }
}
