package dev.mcweb.graal;

import java.util.ArrayDeque;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.AbstractExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Deferred executor for the integrated server's ChunkMap background work
 * (world generation and lighting).
 *
 * <p>Vanilla hands that work to worker threads, so a server tick never waits
 * for it. This port used to route it to {@link InlineExecutorService}, which
 * ran every step the moment it was scheduled. Scheduling happens inside the
 * tick (distance-manager updates while the player moves), so each tick ran an
 * unbounded amount of generation and lighting before it could finish. On the
 * 2-core Chromebook that held the world at ~3 ticks/s while flying into new
 * terrain: blocks broke late, mobs froze, and everything felt laggy.</p>
 *
 * <p>Here tasks are only queued. {@link BrowserIntegratedServerCompat} runs
 * them in the time left after each tick, under a deadline, and blocked waits
 * ({@code managedBlock}) run them one at a time so synchronous chunk loads
 * still progress. Each queued task is one consecutive-executor step (one
 * generation or light step for one chunk), so a deadline overruns by at most
 * one step. Order is FIFO, which keeps per-executor completion order intact.</p>
 */
public final class BrowserWorldgenExecutor extends AbstractExecutorService {
    public static final BrowserWorldgenExecutor INSTANCE = new BrowserWorldgenExecutor();

    private final ArrayDeque<Runnable> queue = new ArrayDeque<>();
    private long completed;
    private int maxQueued;

    private BrowserWorldgenExecutor() {
    }

    @Override
    public void execute(Runnable command) {
        queue.addLast(Objects.requireNonNull(command, "command"));
        if (queue.size() > maxQueued) {
            maxQueued = queue.size();
        }
    }

    /** Runs one queued task. Returns false when the queue was empty. */
    public static boolean runOne() {
        Runnable task = INSTANCE.queue.pollFirst();
        if (task == null) {
            return false;
        }
        INSTANCE.completed++;
        task.run();
        return true;
    }

    /** Runs queued tasks until the deadline passes or the queue empties. */
    public static int runUntil(long deadlineNanos) {
        int ran = 0;
        while (System.nanoTime() < deadlineNanos && runOne()) {
            ran++;
        }
        return ran;
    }

    public static int pending() {
        return INSTANCE.queue.size();
    }

    public static String stats() {
        String text = "worldgenQueued=" + INSTANCE.queue.size() + " worldgenMaxQueued=" + INSTANCE.maxQueued
                + " worldgenDone=" + INSTANCE.completed;
        INSTANCE.maxQueued = INSTANCE.queue.size();
        return text;
    }

    @Override
    public void shutdown() {
    }

    @Override
    public List<Runnable> shutdownNow() {
        return Collections.emptyList();
    }

    @Override
    public boolean isShutdown() {
        return false;
    }

    @Override
    public boolean isTerminated() {
        return false;
    }

    @Override
    public boolean awaitTermination(long timeout, TimeUnit unit) {
        // Drain what is left so a server stop still finishes its chunk work.
        while (runOne()) {
            // keep going
        }
        return true;
    }
}
