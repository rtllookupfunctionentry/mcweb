package dev.mcweb.graal;

import net.minecraft.core.BlockPos;
import net.minecraft.core.SectionPos;
import net.minecraft.util.Mth;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.entity.EntityAccess;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.phys.shapes.BooleanOp;
import net.minecraft.world.phys.shapes.Shapes;

/**
 * Allocation-free per-entity, per-tick checks (build 19).
 *
 * <p>{@link #isInWall}: the suffocation check every living entity runs every
 * tick (Lithium entity.fast_suffocation_check). Vanilla builds an eye Vec3,
 * an AABB and a Stream pipeline over BlockPos.betweenClosed with a capturing
 * predicate; this walks the same cursor over the same floored bounds in the
 * same order and only builds the AABB when a suffocating block is found.</p>
 *
 * <p>{@link #sectionOf} and {@link #chunkKey}: ChunkMap.tick's entity
 * tracking loop made a SectionPos and a ChunkPos per tracked entity per tick
 * just to compare and pack them. An unchanged section reuses the last one
 * (vanilla compares them with equals and then drops the new copy).</p>
 */
public final class BrowserEntityChecks {
    private BrowserEntityChecks() {
    }

    public static boolean isInWall(Entity entity, boolean noPhysics, float width) {
        if (noPhysics) {
            return false;
        }
        float f = width * 0.8F;
        double x = entity.getX();
        double y = entity.getEyeY();
        double z = entity.getZ();
        double xs = (double) f;
        double ys = 1.0E-6;
        double zs = (double) f;
        int x0 = Mth.floor(Math.min(x - xs / 2.0, x + xs / 2.0));
        int y0 = Mth.floor(Math.min(y - ys / 2.0, y + ys / 2.0));
        int z0 = Mth.floor(Math.min(z - zs / 2.0, z + zs / 2.0));
        int x1 = Mth.floor(Math.max(x - xs / 2.0, x + xs / 2.0));
        int y1 = Mth.floor(Math.max(y - ys / 2.0, y + ys / 2.0));
        int z1 = Mth.floor(Math.max(z - zs / 2.0, z + zs / 2.0));
        AABB box = null;
        for (BlockPos pos : BlockPos.betweenClosed(x0, y0, z0, x1, y1, z1)) {
            Level level = entity.level();
            BlockState state = level.getBlockState(pos);
            if (!state.isAir() && state.isSuffocating(level, pos)) {
                if (box == null) {
                    box = AABB.ofSize(new Vec3(x, y, z), xs, ys, zs);
                }
                if (Shapes.joinIsNotEmpty(state.getCollisionShape(level, pos).move(pos), Shapes.create(box), BooleanOp.AND)) {
                    return true;
                }
            }
        }
        return false;
    }

    public static SectionPos sectionOf(EntityAccess entity, SectionPos last) {
        BlockPos pos = entity.blockPosition();
        if (last != null
                && last.x() == SectionPos.blockToSectionCoord(pos.getX())
                && last.y() == SectionPos.blockToSectionCoord(pos.getY())
                && last.z() == SectionPos.blockToSectionCoord(pos.getZ())) {
            return last;
        }
        return SectionPos.of(pos);
    }

    public static long chunkKey(SectionPos pos) {
        return ChunkPos.pack(pos.x(), pos.z());
    }
}
