package net.minecraft.world.level;

import net.minecraft.core.BlockPos;
import net.minecraft.core.Holder;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.util.random.WeightedList;
import net.minecraft.world.entity.MobCategory;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.biome.MobSpawnSettings;
import net.minecraft.world.level.chunk.ChunkGenerator;

/**
 * Reuses NaturalSpawner's spawn list between picking a mob and checking the
 * same position (26.2).
 *
 * <p>In spawnCategoryForPosition, getRandomSpawnMobAt(pos) and then
 * isValidSpawnPostitionForType's canSpawnMobAt(pos) both run mobsAt for the
 * same position: the fortress check (block below), the biome and the
 * structure-override scan. Nothing between the two changes the world: a mob
 * is only added after canSpawnMobAt has passed. The pick stores its list;
 * the next canSpawnMobAt takes it if the level, category and position match,
 * and clears it either way. Every canSpawnMobAt in a spawn group follows that
 * group's pick, which overwrites any older entry, so a stale list is never
 * used. Only identity hashes of the level, structure manager and generator
 * are kept, so a closed world is never held. The build redirects the two
 * mobsAt calls.</p>
 */
public final class BrowserSpawnLists {
    private static int level;
    private static int structureManager;
    private static int generator;
    private static MobCategory category;
    private static long pos;
    private static WeightedList<MobSpawnSettings.SpawnerData> list;

    private BrowserSpawnLists() {
    }

    public static WeightedList<MobSpawnSettings.SpawnerData> pick(ServerLevel level, StructureManager structureManager,
            ChunkGenerator generator, MobCategory category, BlockPos pos, Holder<Biome> biome) {
        WeightedList<MobSpawnSettings.SpawnerData> result =
                NaturalSpawner.mobsAt(level, structureManager, generator, category, pos, biome);
        BrowserSpawnLists.level = System.identityHashCode(level);
        BrowserSpawnLists.structureManager = System.identityHashCode(structureManager);
        BrowserSpawnLists.generator = System.identityHashCode(generator);
        BrowserSpawnLists.category = category;
        BrowserSpawnLists.pos = pos.asLong();
        list = result;
        return result;
    }

    public static WeightedList<MobSpawnSettings.SpawnerData> check(ServerLevel level, StructureManager structureManager,
            ChunkGenerator generator, MobCategory category, BlockPos pos, Holder<Biome> biome) {
        WeightedList<MobSpawnSettings.SpawnerData> cached = list;
        boolean hit = cached != null && biome == null && System.identityHashCode(level) == BrowserSpawnLists.level
                && System.identityHashCode(structureManager) == BrowserSpawnLists.structureManager
                && System.identityHashCode(generator) == BrowserSpawnLists.generator
                && category == BrowserSpawnLists.category && pos.asLong() == BrowserSpawnLists.pos;
        list = null;
        return hit ? cached : NaturalSpawner.mobsAt(level, structureManager, generator, category, pos, biome);
    }
}
