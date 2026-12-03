package dev.mcweb.graal;

import net.minecraft.core.Direction;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.entity.MobCategory;
import net.minecraft.world.level.levelgen.Heightmap;

/**
 * Shared enum arrays (Lithium alloc.enum_values, applied more widely; build 19).
 *
 * <p>{@code values()} clones the array on every call. build.gradle replaces
 * the call with these fields wherever javac compiled it as the source of a
 * for-each loop or an immediate index/length read: those forms only read the
 * array, so sharing one copy is safe. Leaves distance updates, neighbour
 * shape updates, block ticks, every living entity's per-tick equipment check
 * and the spawner's category filter loop over them. One holder class per
 * enum, so reading one array never initialises the other enums early.</p>
 */
public final class BrowserEnums {
    private BrowserEnums() {
    }

    public static final class Directions {
        public static final Direction[] VALUES = Direction.values();
    }

    public static final class Axes {
        public static final Direction.Axis[] VALUES = Direction.Axis.values();
    }

    public static final class EquipmentSlots {
        public static final EquipmentSlot[] VALUES = EquipmentSlot.values();
    }

    public static final class MobCategories {
        public static final MobCategory[] VALUES = MobCategory.values();
    }

    public static final class HeightmapTypes {
        public static final Heightmap.Types[] VALUES = Heightmap.Types.values();
    }
}
