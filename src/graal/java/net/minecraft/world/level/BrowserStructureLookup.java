package net.minecraft.world.level;

import it.unimi.dsi.fastutil.longs.LongSet;
import java.util.Map;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Holder;
import net.minecraft.core.QuartPos;
import net.minecraft.core.SectionPos;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.chunk.ChunkAccess;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.level.levelgen.structure.Structure;

/**
 * Body of {@code StructureManager.getAllStructuresAt} (26.2), build 22.
 *
 * <p>Natural spawning asks for it on every spawn attempt (mob list and
 * position check). Vanilla resolves the chunk at STRUCTURE_REFERENCES, which
 * misses ServerChunkCache's last-chunk cache (keyed on status), takes the
 * future path, and then evicts the FULL entries that the spawner's block
 * reads use. For a chunk that is loaded at FULL, the STRUCTURE_REFERENCES
 * holder is the ImposterProtoChunk wrapping that LevelChunk, and its
 * getAllReferences returns the wrapped chunk's map. So on the server thread
 * of a ServerLevel the FULL chunk's map is returned directly. Any other level,
 * thread or chunk takes vanilla's lookup. The build swaps the method body.</p>
 *
 * <p>{@link #noiseBiome} does the same for {@code LevelReader.getNoiseBiome}
 * (every {@code level.getBiome}, also once per spawn attempt). Vanilla asks
 * for the chunk at BIOMES without loading it, with the same cache misses. A
 * FULL chunk's BIOMES holder is the imposter, whose getNoiseBiome delegates
 * to the LevelChunk. Neither Level, ServerLevel nor WorldGenRegion overrides
 * the default method.</p>
 */
public final class BrowserStructureLookup {
    private BrowserStructureLookup() {
    }

    public static Map<Structure, LongSet> allStructuresAt(LevelAccessor level, BlockPos pos) {
        int chunkX = SectionPos.blockToSectionCoord(pos.getX());
        int chunkZ = SectionPos.blockToSectionCoord(pos.getZ());
        if (level.getClass() == ServerLevel.class) {
            LevelChunk chunk = ((ServerLevel) level).getChunkSource().getChunkNow(chunkX, chunkZ);
            if (chunk != null) {
                return chunk.getAllReferences();
            }
        }
        return level.getChunk(chunkX, chunkZ, ChunkStatus.STRUCTURE_REFERENCES).getAllReferences();
    }

    public static Holder<Biome> noiseBiome(LevelReader level, int quartX, int quartY, int quartZ) {
        int chunkX = QuartPos.toSection(quartX);
        int chunkZ = QuartPos.toSection(quartZ);
        if (level.getClass() == ServerLevel.class) {
            LevelChunk chunk = ((ServerLevel) level).getChunkSource().getChunkNow(chunkX, chunkZ);
            if (chunk != null) {
                return chunk.getNoiseBiome(quartX, quartY, quartZ);
            }
        }
        ChunkAccess chunk = level.getChunk(chunkX, chunkZ, ChunkStatus.BIOMES, false);
        return chunk != null ? chunk.getNoiseBiome(quartX, quartY, quartZ) : level.getUncachedNoiseBiome(quartX, quartY, quartZ);
    }
}
