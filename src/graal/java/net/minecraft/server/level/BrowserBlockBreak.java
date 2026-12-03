package net.minecraft.server.level;

import net.minecraft.core.BlockPos;
import net.minecraft.server.network.ServerGamePacketListenerImpl;
import net.minecraft.world.level.block.state.BlockState;

/**
 * Block breaking measured in real time when the integrated server falls
 * behind (build 24).
 *
 * <p>{@code ServerPlayerGameMode} measures how long a player has been mining
 * in its own server ticks. When the browser's server runs below 20 TPS, a
 * client that mined for the full time sends STOP_DESTROY_BLOCK while the
 * server has counted only part of it: the server answers "not yet" (progress
 * under 0.7), the client puts the block back, and the server breaks it later
 * by itself through its delayed destroy. Players saw blocks pop back again
 * and again and drop late.</p>
 *
 * <p>Elapsed time is now the larger of the server-tick count (vanilla) and
 * the real time since mining started in whole 50 ms periods. A server that
 * keeps up counts the same ticks as vanilla, so nothing changes there; a
 * server that is behind is no longer stricter than the client. The build
 * stamps {@code mcweb$startNanos} wherever {@code destroyProgressStart} is
 * set, calls {@link #delayedDestroyStarted} where {@code delayedTickStart} is
 * set, swaps the body of {@code incrementDestroyProgress}, and replaces the
 * one {@code gameTicks - destroyProgressStart} in the STOP_DESTROY_BLOCK
 * branch with {@link #ticksSinceStart}.</p>
 *
 * <p>A break can still land on the delayed path when the START and STOP
 * packets reach a busy server in the same batch. Vanilla acknowledges the
 * STOP at once, so the client drops its prediction and shows the block again
 * until the delayed destroy removes it. The acknowledgement of that STOP (and
 * of break actions after it) is now held until the delayed destroy is over,
 * plus one tick, so the block-update packet goes out before the ack. The
 * client keeps showing the broken block meanwhile; if the server does not
 * break it after all, the ack still puts it back. Other acks are unchanged.</p>
 */
public final class BrowserBlockBreak {
    private static final long TICK_NANOS = 50_000_000L;

    private BrowserBlockBreak() {
    }

    private static int ticksSince(ServerPlayerGameMode mode, int startTick, long startNanos) {
        int ticks = mode.gameTicks - startTick;
        long wall = (System.nanoTime() - startNanos) / TICK_NANOS;
        return wall > ticks ? (int) Math.min(wall, Integer.MAX_VALUE) : ticks;
    }

    /** {@code gameTicks - destroyProgressStart} in the STOP_DESTROY_BLOCK branch. */
    public static int ticksSinceStart(ServerPlayerGameMode mode) {
        return ticksSince(mode, mode.destroyProgressStart, mode.mcweb$startNanos);
    }

    /**
     * Vanilla {@code incrementDestroyProgress}. tick() passes delayedTickStart
     * while a delayed destroy is pending and destroyProgressStart otherwise,
     * so the pending flag picks the matching start time.
     */
    public static float incrementDestroyProgress(ServerPlayerGameMode mode, BlockState blockState, BlockPos pos, int startTick) {
        long startNanos = mode.hasDelayedDestroy ? mode.mcweb$delayedNanos : mode.mcweb$startNanos;
        int ticksSpentDestroying = ticksSince(mode, startTick, startNanos);
        float destroyProgress = blockState.getDestroyProgress(mode.player, mode.player.level(), pos) * (float) (ticksSpentDestroying + 1);
        int state = (int) (destroyProgress * 10.0F);
        if (state != mode.lastSentState) {
            mode.level.destroyBlockProgress(mode.player.getId(), pos, state);
            mode.lastSentState = state;
        }
        return destroyProgress;
    }

    /**
     * Runs right after STOP_DESTROY_BLOCK sets {@code delayedTickStart} (the
     * delayed destroy has just begun): carries the start time over and holds
     * this STOP's acknowledgement.
     */
    public static void delayedDestroyStarted(ServerPlayerGameMode mode, int sequence) {
        mode.mcweb$delayedNanos = mode.mcweb$startNanos;
        mode.mcweb$ackSequence = mode.mcweb$ackPending ? Math.max(mode.mcweb$ackSequence, sequence) : sequence;
        mode.mcweb$ackPending = true;
        mode.mcweb$ackReady = false;
    }

    /** Replaces {@code ackBlockChangesUpTo} after {@code handleBlockBreakAction} in handlePlayerAction. */
    public static void ackBreakAction(ServerGamePacketListenerImpl listener, int sequence) {
        ServerPlayerGameMode mode = listener.player.gameMode;
        if (mode.mcweb$ackPending) {
            mode.mcweb$ackSequence = Math.max(mode.mcweb$ackSequence, sequence);
            return;
        }
        listener.ackBlockChangesUpTo(sequence);
    }

    /**
     * End of {@code tick()}. The tick that ends the delayed destroy only marks
     * the ack ready: the destroyed block is broadcast at the start of the next
     * level tick, and the ack goes out in the connection tick after it.
     */
    public static void afterTick(ServerPlayerGameMode mode) {
        if (!mode.mcweb$ackPending || mode.hasDelayedDestroy) {
            return;
        }
        if (!mode.mcweb$ackReady) {
            mode.mcweb$ackReady = true;
            return;
        }
        mode.mcweb$ackPending = false;
        mode.mcweb$ackReady = false;
        ServerGamePacketListenerImpl connection = mode.player.connection;
        if (connection != null) {
            connection.ackBlockChangesUpTo(mode.mcweb$ackSequence);
        }
    }
}
