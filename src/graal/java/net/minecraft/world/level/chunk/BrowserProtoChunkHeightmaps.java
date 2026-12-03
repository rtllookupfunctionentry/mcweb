package net.minecraft.world.level.chunk;

import java.util.EnumSet;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.level.levelgen.Heightmap;

/**
 * Heightmap tail of {@code ProtoChunk.setBlockState} (build 19).
 *
 * <p>Vanilla walks {@code getPersistedStatus().heightmapsAfter()} twice with
 * fresh EnumSet iterators on every worldgen block write: surface rules (all
 * the deepslate), carvers and features call it tens of thousands of times per
 * chunk. This is the same two loops over the same types in the same (ordinal)
 * order, over an array cached per status. build.gradle replaces that part of
 * setBlockState with a call here. It lives in this package for the protected
 * {@code ChunkAccess.heightmaps}.</p>
 */
public final class BrowserProtoChunkHeightmaps {
    private static ChunkStatus lastStatus;
    private static Heightmap.Types[] lastTypes;

    private BrowserProtoChunkHeightmaps() {
    }

    public static void update(ProtoChunk chunk, int localX, int y, int localZ, BlockState state) {
        ChunkStatus status = chunk.getPersistedStatus();
        Heightmap.Types[] types = lastTypes;
        if (status != lastStatus) {
            types = status.heightmapsAfter().toArray(new Heightmap.Types[0]);
            lastStatus = status;
            lastTypes = types;
        }
        EnumSet<Heightmap.Types> toPrime = null;
        for (Heightmap.Types type : types) {
            if (chunk.heightmaps.get(type) == null) {
                if (toPrime == null) {
                    toPrime = EnumSet.noneOf(Heightmap.Types.class);
                }
                toPrime.add(type);
            }
        }
        if (toPrime != null) {
            Heightmap.primeHeightmaps(chunk, toPrime);
        }
        for (Heightmap.Types type : types) {
            chunk.heightmaps.get(type).update(localX, y, localZ, state);
        }
    }
}
