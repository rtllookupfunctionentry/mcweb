package dev.mcweb.graal;

/**
 * Client time per tick that vanilla's chunk-send throttle aims for.
 *
 * <p>{@code ChunkBatchSizeCalculator} asks the server for as many chunks per
 * tick as fit in 7 ms of the client's measured chunk-packet handling time. The
 * Chromebook spends several milliseconds on each chunk packet, so 7 ms came to
 * one or two chunks a tick, and even terrain the server already had (walking
 * back to visited land) streamed in slowly. The build swaps that constant for
 * {@link #targetNanos()}: weak devices aim for {@link #LOW_END_TARGET_NANOS},
 * so chunks arrive about 1.7 times as fast, for a few milliseconds more per
 * tick while they stream. Other devices keep vanilla's value.</p>
 */
public final class BrowserChunkReceive {
    private static final double VANILLA_TARGET_NANOS = 7_000_000.0;
    private static final double LOW_END_TARGET_NANOS = 12_000_000.0;

    private BrowserChunkReceive() {
    }

    /** Replaces the 7 ms constant in {@code ChunkBatchSizeCalculator.getDesiredChunksPerTick}. */
    public static double targetNanos() {
        return BrowserMinecraftMain.lowEnd() ? LOW_END_TARGET_NANOS : VANILLA_TARGET_NANOS;
    }
}
