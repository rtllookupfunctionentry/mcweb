package net.minecraft.world.entity;

import net.minecraft.world.level.Level;

/**
 * Halves the AI rate of mobs that are far from every player and not after
 * anything.
 *
 * <p>The integrated server shares the Chromebook's two cores with rendering,
 * and mob AI (goal selection, pathfinding, sensing, brains) is a large part of
 * a server tick. A mob more than 32 blocks from every player with no target
 * gets its {@code serverAiStep} on alternate ticks only. Its last movement
 * input stays in place in between, and physics, movement, damage and despawn
 * checks still run every tick in {@code aiStep}, so it keeps walking smoothly;
 * it only decides what to do next half as often. Lives in this package because
 * {@code serverAiStep} is protected.</p>
 *
 * <p>Called from {@code LivingEntity.aiStep} by an exact-counted bytecode seam
 * in build.gradle.</p>
 */
public final class BrowserAiThrottle {
    private static final double NEAR_PLAYER_DISTANCE = 32.0;

    private BrowserAiThrottle() {
    }

    public static void serverAiStep(LivingEntity entity) {
        if (entity instanceof Mob mob && skipThisTick(mob)) {
            return;
        }
        entity.serverAiStep();
    }

    private static boolean skipThisTick(Mob mob) {
        if (((mob.tickCount + mob.getId()) & 1) == 0) {
            return false;
        }
        if (mob.getTarget() != null || mob.isPassenger() || mob.isVehicle()) {
            return false;
        }
        Level level = mob.level();
        if (level.isClientSide()) {
            return false;
        }
        return level.getNearestPlayer(mob, NEAR_PLAYER_DISTANCE) == null;
    }
}
