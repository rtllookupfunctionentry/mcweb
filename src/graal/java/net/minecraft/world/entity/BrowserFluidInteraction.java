package net.minecraft.world.entity;

import net.minecraft.core.BlockPos.MutableBlockPos;
import net.minecraft.core.SectionPos;
import net.minecraft.util.Mth;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.material.Fluid;
import net.minecraft.world.level.material.FluidState;
import net.minecraft.world.level.material.Fluids;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;

/**
 * Exact port of {@code EntityFluidInteraction.update} (26.2), run for every
 * entity every tick. Same loops in the same x, y, z order, same tracker
 * updates in the same order. The one change: the box's fluid reads used
 * {@code Level.getFluidState}, which resolves the chunk through the chunk
 * source for every block; here the chunk of the previous block is reused
 * while the column stays in it. Level.getFluidState is the valid-bounds
 * check, getChunkAt and LevelChunk.getFluidState; neither ServerLevel nor
 * ClientLevel overrides it, and hasFluidAndLoaded has already found every
 * chunk of the box loaded at FULL. Any other level type reads through the
 * level. Heights and flows still read through the level. The build swaps
 * the method body.
 */
public final class BrowserFluidInteraction {
    private BrowserFluidInteraction() {
    }

    public static void update(EntityFluidInteraction self, Entity entity, boolean ignoreCurrent) {
        self.trackerByFluid.values().forEach(EntityFluidInteraction.Tracker::reset);
        AABB box = entity.getFluidInteractionBox();
        if (box == null) {
            return;
        }
        int x0 = Mth.floor(box.minX);
        int y0 = Mth.floor(box.minY);
        int z0 = Mth.floor(box.minZ);
        int x1 = Mth.ceil(box.maxX) - 1;
        int y1 = Mth.ceil(box.maxY) - 1;
        int z1 = Mth.ceil(box.maxZ) - 1;
        if (!EntityFluidInteraction.hasFluidAndLoaded(entity.level(), x0 - 1, y0, z0 - 1, x1 + 1, y1, z1 + 1)) {
            return;
        }
        double entityY = entity.getBoundingBox().minY;
        int eyeBlockX = entity.getBlockX();
        double eyeY = entity.getEyeY();
        int eyeBlockZ = entity.getBlockZ();
        Fluid lastFluidType = null;
        EntityFluidInteraction.Tracker tracker = null;
        Level level = entity.level();
        boolean direct = level.getClass() == net.minecraft.server.level.ServerLevel.class
                || level.getClass() == net.minecraft.client.multiplayer.ClientLevel.class;
        MutableBlockPos mutablePos = new MutableBlockPos();
        LevelChunk chunk = null;
        int chunkX = 0;
        int chunkZ = 0;

        for (int x = x0; x <= x1; x++) {
            for (int y = y0; y <= y1; y++) {
                for (int z = z0; z <= z1; z++) {
                    mutablePos.set(x, y, z);
                    FluidState fluidState;
                    if (!direct) {
                        fluidState = level.getFluidState(mutablePos);
                    } else if (!level.isInValidBounds(mutablePos)) {
                        fluidState = Fluids.EMPTY.defaultFluidState();
                    } else {
                        int cx = SectionPos.blockToSectionCoord(x);
                        int cz = SectionPos.blockToSectionCoord(z);
                        if (chunk == null || cx != chunkX || cz != chunkZ) {
                            chunk = level.getChunkAt(mutablePos);
                            chunkX = cx;
                            chunkZ = cz;
                        }
                        fluidState = chunk.getFluidState(mutablePos);
                    }
                    if (!fluidState.isEmpty()) {
                        double fluidBottom = mutablePos.getY();
                        double fluidTop = fluidBottom + fluidState.getHeight(level, mutablePos);
                        if (!(fluidTop < box.minY)) {
                            Fluid fluidType = fluidState.getType();
                            if (fluidType != lastFluidType) {
                                lastFluidType = fluidType;
                                tracker = self.getTrackerFor(fluidType);
                            }

                            if (tracker != null) {
                                if (x == eyeBlockX && z == eyeBlockZ && eyeY >= fluidBottom && eyeY <= fluidTop) {
                                    tracker.eyesInside = true;
                                }

                                tracker.height = Math.max(fluidTop - entityY, tracker.height);
                                if (!ignoreCurrent) {
                                    Vec3 flow = fluidState.getFlow(level, mutablePos);
                                    if (tracker.height < 0.4) {
                                        flow = flow.scale(tracker.height);
                                    }

                                    tracker.accumulateCurrent(flow);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
