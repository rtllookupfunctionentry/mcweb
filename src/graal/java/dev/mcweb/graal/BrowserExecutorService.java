package dev.mcweb.graal;

import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ChunkGenerationTask;
import net.minecraft.server.level.GenerationChunkHolder;
import net.minecraft.server.level.WorldGenRegion;
import net.minecraft.util.thread.BlockableEventLoop;
import net.minecraft.world.level.chunk.ChunkAccess;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.level.chunk.status.ChunkStep;

/**
 * The single executor boundary used by the public WasmGC image.
 *
 * <p>GraalVM's WasmGC image is cooperative and has one Java thread. Minecraft
 * still asks for several named executors and the transformed JAR still contains
 * diagnostic callbacks around world generation, so this class keeps those ABI
 * seams explicit while routing every executor to the proven inline service.
 * The public distribution has one fixed WasmGC execution path.</p>
 */
public final class BrowserExecutorService {
    private BrowserExecutorService() {
    }

    public static ExecutorService pool() {
        return InlineExecutorService.INSTANCE;
    }

    public static ExecutorService backgroundPool() {
        return InlineExecutorService.INSTANCE;
    }

    public static ExecutorService ioPool() {
        return InlineExecutorService.INSTANCE;
    }

    /**
     * ChunkMap's own background calls (chunk read/save serialisation) stay
     * inline: {@code isExistingChunkFull} joins {@code readChunk} directly.
     */
    public static ExecutorService serverWorldgenPool() {
        return InlineExecutorService.INSTANCE;
    }

    /**
     * MinecraftServer.executor: handed to every ServerLevel as the dispatcher
     * for world generation and lighting (and used by /reload's preparation).
     * Queued and run under a time budget; see {@link BrowserWorldgenExecutor}.
     */
    public static ExecutorService serverExecutor(MinecraftServer server) {
        return BrowserWorldgenExecutor.INSTANCE;
    }

    public static void maintain() {
    }

    public static int drainInlineIfStarved(int budget) {
        BrowserWorldgenExecutor.runOne();
        InlineExecutorService.drainMainLoopFromFrame();
        return 0;
    }

    public static int drainInlineWhileWaiting(int budget) {
        // Spawn-area preparation (prepareLevels) waits here between chunk-source
        // polls; nothing else needs the Worker, so generation gets a long slice.
        BrowserWorldgenExecutor.runUntil(System.nanoTime() + 40_000_000L);
        InlineExecutorService.drainMainLoopFromFrame();
        return 0;
    }

    public static void drainInlineForBlockedWait() {
        // A blocked wait may be waiting on queued generation (a synchronous
        // getChunk, a flushing save); run it one step per spin.
        BrowserWorldgenExecutor.runOne();
        InlineExecutorService.drainMainLoopFromFrame();
    }

    public static void onBlockingWaitSpin(BlockableEventLoop<?> loop) {
        BrowserWorldgenExecutor.runOne();
        InlineExecutorService.drainMainLoopFromFrame();
    }

    public static void safepointPoll() {
    }

    public static String stats() {
        return "executor=inline";
    }

    public static String queueState() {
        return "executor=inline pending=0";
    }

    public static void reportServerRunEnter(MinecraftServer server) {
    }

    public static void reportServerReady(MinecraftServer server) {
    }

    public static void reportServerRunExit(MinecraftServer server) {
    }

    public static void reportWorldgenEnter(ChunkAccess chunk) {
    }

    public static void reportWorldgenExit() {
    }

    public static void reportWorldgenBiomesEnter(ChunkAccess chunk) {
    }

    public static void reportWorldgenBiomesExit() {
    }

    public static void reportWorldgenBiomesPhase(int phase) {
    }

    public static void reportWorldgenBiomesObjects(int phase, Object first, Object second) {
    }

    public static void reportWorldgenRegionMissing(
            WorldGenRegion region,
            int x,
            int z,
            ChunkStatus status,
            ChunkStep step,
            GenerationChunkHolder holder
    ) {
    }

    public static void reportGenerationTaskWait(
            ChunkGenerationTask task,
            CompletableFuture<?> dependency
    ) {
    }

    public static void reportGenerationStepFailure(
            GenerationChunkHolder holder,
            ChunkStep step,
            ChunkAccess chunk,
            Throwable failure
    ) {
    }

    public static void reportGenerationFutureComplete(
            GenerationChunkHolder holder,
            ChunkStatus status,
            ChunkAccess chunk,
            boolean published
    ) {
    }
}
