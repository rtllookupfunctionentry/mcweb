package net.minecraft.client.particle;

import net.minecraft.core.particles.ParticleType;
import net.minecraft.core.particles.ParticleTypes;
import net.minecraft.network.protocol.game.ClientboundLevelParticlesPacket;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;

/**
 * Build 29: mob and player particles are dropped, world particles stay.
 *
 * <p>"Mob particles" are the ones a living entity makes on the client: everything
 * spawned while a mob or player ticks (potion swirls, sprint dust, eating crumbs,
 * enderman portal sparks, blaze smoke), while it handles an entity event (death
 * puffs, hearts, villager moods), tracking emitters on it (crits, the totem burst),
 * and the combat particles the server sends (damage hearts, sweeps, crits). Rain,
 * torches, fire, drips, biome ash and spores, block breaking, explosions, item
 * pickups and fireworks are not touched.</p>
 *
 * <p>Hooks (build.gradle, "build 29"): ClientLevel.tickNonPassenger's
 * {@code entity.tick()} and tickPassenger's {@code entity.rideTick()} go through
 * {@link #tickEntity} / {@link #rideTick}, ClientPacketListener.handleEntityEvent's
 * {@code entity.handleEntityEvent} through {@link #entityEvent};
 * ParticleEngine.createParticle and add return early while {@link #dropping};
 * createTrackingEmitter returns early for living entities; handleParticleEvent
 * returns early for {@link #dropServerParticles}. The Mods menu option
 * (BrowserMods.QOL_MOB_PARTICLES) sets {@link #keepMobParticles}.</p>
 */
public final class BrowserParticleFilter {
    /** True when the player turned mob particles back on (Options > Mods...). */
    public static volatile boolean keepMobParticles;
    /** How many living entities are ticking or handling an event right now. */
    private static int mobDepth;

    private BrowserParticleFilter() {
    }

    public static void tickEntity(final Entity entity) {
        if (keepMobParticles || !(entity instanceof LivingEntity)) {
            entity.tick();
            return;
        }
        mobDepth++;
        try {
            entity.tick();
        } finally {
            mobDepth--;
        }
    }

    public static void rideTick(final Entity entity) {
        if (keepMobParticles || !(entity instanceof LivingEntity)) {
            entity.rideTick();
            return;
        }
        mobDepth++;
        try {
            entity.rideTick();
        } finally {
            mobDepth--;
        }
    }

    public static void entityEvent(final Entity entity, final byte id) {
        if (keepMobParticles || !(entity instanceof LivingEntity)) {
            entity.handleEntityEvent(id);
            return;
        }
        mobDepth++;
        try {
            entity.handleEntityEvent(id);
        } finally {
            mobDepth--;
        }
    }

    /** ParticleEngine.createParticle / add: drop it when a mob or player made it. */
    public static boolean dropping() {
        return mobDepth > 0 && !keepMobParticles;
    }

    /** ParticleEngine.createTrackingEmitter: crits, enchanted hits and totems all follow a living entity. */
    public static boolean dropEmitter(final Entity entity) {
        return !keepMobParticles && entity instanceof LivingEntity;
    }

    /** ClientPacketListener.handleParticleEvent: the combat and mob particles the server sends. */
    public static boolean dropServerParticles(final ClientboundLevelParticlesPacket packet) {
        if (keepMobParticles) {
            return false;
        }
        ParticleType<?> type = packet.getParticle().getType();
        return type == ParticleTypes.DAMAGE_INDICATOR
                || type == ParticleTypes.SWEEP_ATTACK
                || type == ParticleTypes.CRIT
                || type == ParticleTypes.ENCHANTED_HIT
                || type == ParticleTypes.HEART
                || type == ParticleTypes.ANGRY_VILLAGER
                || type == ParticleTypes.ENTITY_EFFECT
                || type == ParticleTypes.POOF;
    }
}
