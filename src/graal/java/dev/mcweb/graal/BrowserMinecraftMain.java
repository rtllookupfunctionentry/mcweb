package dev.mcweb.graal;

import com.mojang.blaze3d.platform.DisplayData;
import com.mojang.blaze3d.systems.RenderSystem;
import dev.mcweb.graal.webgpu.BrowserGpu;
import java.io.File;
import java.net.Proxy;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
import net.minecraft.SharedConstants;
import net.minecraft.client.ClientBootstrap;
import net.minecraft.client.Minecraft;
import net.minecraft.client.PreferredGraphicsApi;
import net.minecraft.client.User;
import net.minecraft.client.main.GameConfig;
import net.minecraft.client.gui.screens.worldselection.CreateWorldScreen;
import net.minecraft.server.Bootstrap;
import org.graalvm.webimage.api.JS;

/**
 * Browser launcher for the real client. It omits only desktop launcher/native
 * setup and enters Minecraft through its original GameConfig constructor.
 */
public final class BrowserMinecraftMain {
    private static Minecraft minecraft;
    private static boolean benchmarkSeedApplied;

    private BrowserMinecraftMain() {
    }

    public static void main(String[] args) throws Throwable {
        if (args.length > 0 && "--decode-worker".equals(args[0])) {
            BrowserDecodeWorkerMain.main(args);
            return;
        }
        if (args.length > 0 && "--mesh-worker".equals(args[0])) {
            BrowserMeshWorkerMain.main(args);
            return;
        }
        if (args.length > 0 && "--server".equals(args[0])) {
            BrowserWorkerServerMain.main(args);
            return;
        }
        // Web Image buffers are managed heap views; force JOML's safe NIO
        // writers instead of its desktop Unsafe/direct-address fast path.
        // SLF4J picks a provider by ServiceLoader, and log4j-slf4j2-impl is on
        // the classpath offering one — while the log4j backend itself is
        // excluded from the image. Bound to that, every Mojang log line is
        // discarded, which is why a full world load emitted 1317 console lines
        // and zero [MC] ones and every `catch { LOGGER.warn(...) }` in vanilla
        // was a black hole. Name our provider explicitly (slf4j-api 2.0.9+).
        System.setProperty("slf4j.provider", "dev.mcweb.graal.log.McwebSlf4jProvider");
        System.setProperty("joml.nounsafe", "true");
        // Graal Web Image reports os.name=Browser, which LWJGL's Platform
        // clinit rejects with LinkageError. Claim a supported desktop OS so
        // library path mappers can initialize; natives are never loaded.
        if ("Browser".equals(System.getProperty("os.name"))) {
            System.setProperty("os.name", "Linux");
        }
        String arch = System.getProperty("os.arch", "");
        if (arch.isEmpty() || "browser".equalsIgnoreCase(arch) || "wasm".equalsIgnoreCase(arch)) {
            System.setProperty("os.arch", "aarch64");
        }
        String stage = "SharedConstants.tryDetectVersion";
        BrowserGpu.reportProgress(stage);

        try {
            SharedConstants.tryDetectVersion();
            stage = "Bootstrap.bootStrap";
            BrowserGpu.reportProgress(stage);
            Bootstrap.bootStrap();
            stage = "ClientBootstrap.bootstrap";
            BrowserGpu.reportProgress(stage);
            ClientBootstrap.bootstrap();
            stage = "Bootstrap.validate";
            BrowserGpu.reportProgress(stage);
            Bootstrap.validate();
            stage = "RegionFileVersion.configure";
            BrowserGpu.reportProgress(stage);
            // Web Image has no native zlib. The classpath-first LZ4/XXHash
            // factories bind lz4-java's JavaSafe implementations directly, so
            // browser storage can use Minecraft's compressed region format.
            net.minecraft.world.level.chunk.storage.RegionFileVersion.configure("lz4");
            stage = "RenderSystem.initRenderThread";
            BrowserGpu.reportProgress(stage);
            RenderSystem.initRenderThread();

            File gameDirectory = new File("/tmp/mcgame");
            gameDirectory.mkdirs();
            BrowserPersistentStorage.restoreStartup(gameDirectory.toPath());
            GameConfig config = createGameConfig(gameDirectory);

            // Probe LWJGL seams that fail in static initializers before the
            // monolithic constructor swallows the class name.
            stage = "probe.MemoryUtil";
            BrowserGpu.reportProgress(stage);
            org.lwjgl.system.MemoryUtil.memAlloc(16).clear();
            stage = "probe.MemoryStack";
            BrowserGpu.reportProgress(stage);
            try (org.lwjgl.system.MemoryStack stack = org.lwjgl.system.MemoryStack.stackPush()) {
                stack.malloc(16);
            }
            stage = "probe.PointerBuffer";
            BrowserGpu.reportProgress(stage);
            org.lwjgl.PointerBuffer.allocateDirect(4);

            stage = "probe.MinecraftClassInit";
            BrowserGpu.reportProgress(stage);
            Class.forName("net.minecraft.client.Minecraft");

            stage = "probe.DataFixers";
            BrowserGpu.reportProgress(stage);
            net.minecraft.util.datafix.DataFixers.getDataFixer();

            stage = "probe.ClientPackSource";
            BrowserGpu.reportProgress(stage);
            net.minecraft.world.level.validation.DirectoryValidator validator =
                    net.minecraft.world.level.storage.LevelStorageSource.parseValidator(
                            gameDirectory.toPath().resolve("allowed_symlinks.txt")
                    );
            net.minecraft.client.resources.ClientPackSource packSource =
                    new net.minecraft.client.resources.ClientPackSource(
                            config.location.getExternalAssetSource(),
                            validator
                    );

            stage = "probe.AuthService";
            BrowserGpu.reportProgress(stage);
            // Browser-safe authlib factory: passes ServicesKeySet.EMPTY and skips
            // YggdrasilServicesKeyInfo.get, whose static scheduled executor
            // starts a daemon thread (IllegalThreadStateException in Web Image)
            // and blocks on CompletableFuture.join. The local Node gateway has
            // already required a live official Launcher session before this image starts;
            // authlib URL construction still runs for the profile bridges.
            com.mojang.authlib.yggdrasil.YggdrasilAuthenticationService authService =
                    com.mojang.authlib.yggdrasil.YggdrasilAuthenticationService.createOffline(Proxy.NO_PROXY);
            net.minecraft.server.Services services =
                    net.minecraft.server.Services.create(authService, gameDirectory);

            fsRecon();

            stage = "Minecraft(GameConfig)";
            BrowserGpu.reportProgress(stage);
            try {
                minecraft = new Minecraft(config);
            } catch (Throwable t) {
                stage = "Minecraft(GameConfig).failed:" + t.getClass().getName() + ":" + t.getMessage();
                BrowserGpu.reportProgress(stage);
                throw t;
            }
            InlineExecutorService.activateMainLoopDrain();
            applyBrowserOptions(gameDirectory);
            benchmarkSeedApplied = false;
            BrowserSkinTextureCompat.installRuntimeProbe();
            BrowserGpu.reportSuccess(
                    0xFF59A64D,
                    "WebGPU",
                    "Minecraft(GameConfig) constructed from the 26.2 JAR"
            );

            // One-shot: which @JS argument shapes actually cross the boundary.
            // SoundManager's call throws before reaching JavaScript and Web
            // Image strips stack traces, so the shape has to be bisected here.
            BrowserAudio.reportBridgeSelfTest();

            // Hand scheduling to the browser: one real runTick per browser
            // frame task. Desktop Minecraft.run() is never called as a
            // blocking loop; BrowserFramePump honors the real VSync/max-FPS
            // options configured above.
            BrowserFramePump.start(minecraft);
        } catch (Throwable failure) {
            String activeStage = MinecraftInitProgress.lastStage;
            if (activeStage == null || activeStage.isEmpty()) {
                activeStage = stage;
            }
            String detail = describeFailure(failure);
            if (isHeapExhaustion(failure)) {
                detail += " | " + describeHeapAtFailure();
            }
            BrowserGpu.reportJavaFailure(
                    activeStage,
                    failure.getClass().getName(),
                    detail
            );
            throw failure;
        }
    }

    /** Render distance the browser heap can actually mesh; see below. */
    private static final int BROWSER_RENDER_DISTANCE = 8;

    /**
     * Widest view worth attempting. Vanilla's own maximum is 32; anything above
     * that is a typo rather than an experiment.
     */
    private static final int MAX_RENDER_DISTANCE = 32;

    /**
     * The normal client and a private mesh image need the same browser-shaped
     * GameConfig. Keeping this construction in one place also makes it explicit
     * that the mesh image gets its own virtual save directory.
     */
    static GameConfig createGameConfig(File gameDirectory) {
        String name;
        UUID uuid;
        try {
            String launcherName = BrowserRemoteTransport.launcherProfileName();
            String launcherId = BrowserRemoteTransport.launcherProfileId();
            UUID authenticatedId = parseProfileId(launcherId);
            if (authenticatedId == null || launcherName == null
                    || launcherName.isEmpty() || launcherName.length() > 16) {
                throw new IllegalStateException("authenticated official Launcher profile required");
            }
            name = launcherName;
            uuid = authenticatedId;
        } catch (Throwable unavailable) {
            throw new IllegalStateException("authenticated official Launcher profile required", unavailable);
        }
        User user = new User(name, uuid, "", Optional.empty(), Optional.empty());
        gameDirectory.mkdirs();
        File optionsFile = new File(gameDirectory, "options.txt");
        if (!optionsFile.exists()) {
            try {
                java.nio.file.Files.writeString(optionsFile.toPath(),
                        "version:4903\nmipmapLevels:0\n"
                                + "enableVsync:false\nmaxFps:260\n",
                        StandardCharsets.UTF_8);
            } catch (java.io.IOException optionsFailure) {
                // Non-fatal: the client falls back to defaults.
            }
        }

        return new GameConfig(
                new GameConfig.UserData(user, Proxy.NO_PROXY),
                new DisplayData(
                        BrowserGpu.canvasWidth(),
                        BrowserGpu.canvasHeight(),
                        OptionalInt.empty(),
                        OptionalInt.empty(),
                        false
                ),
                new GameConfig.FolderData(
                        gameDirectory,
                        new File(gameDirectory, "resourcepacks"),
                        new File("/assets"),
                        null
                ),
                new GameConfig.GameData(
                        false,
                        "26.2",
                        "release",
                        true,
                        // disableChat. True restricted chat "by the launcher" on
                        // every remote world (friends' worlds, MC-Web Server):
                        // no sending and no player messages shown.
                        false,
                        false,
                        false,
                        false,
                        PreferredGraphicsApi.DEFAULT,
                        true
                ),
                new GameConfig.QuickPlayData(
                        null,
                        GameConfig.QuickPlayVariant.DISABLED
                )
        );
    }

    private static UUID parseProfileId(String raw) {
        if (raw == null) {
            return null;
        }
        String compact = raw.replace("-", "");
        if (compact.length() != 32) {
            return null;
        }
        try {
            return UUID.fromString(
                    compact.substring(0, 8) + "-"
                            + compact.substring(8, 12) + "-"
                            + compact.substring(12, 16) + "-"
                            + compact.substring(16, 20) + "-"
                            + compact.substring(20)
            );
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    /**
     * Applies the optional benchmark world overrides to the real Create World
     * state once it exists. The browser test still drives Mojang's own screen
     * and create button; these only remove otherwise random variation from a
     * controlled run. No query parameter means the shipping UI is unchanged.
     *
     * <p>{@code ?mcweb_seed=N} fixes the seed (existing).
     * {@code ?mcweb_gamemode=creative} selects the creative game mode.
     * {@code ?mcweb_worldtype=superflat} selects the flat world preset. Both
     * use the same {@code WorldCreationUiState} setters the UI buttons call,
     * so the Worker command carries the selection exactly as a hand click
     * would.</p>
     */
    static void applyBenchmarkSeedIfPresent() {
        if (benchmarkSeedApplied || minecraft == null) {
            return;
        }
        String seed = requestedBenchmarkSeed();
        String gameMode = requestedBenchmarkGameMode();
        String worldType = requestedBenchmarkWorldType();
        if (seed.isEmpty() && gameMode.isEmpty() && worldType.isEmpty()) {
            benchmarkSeedApplied = true;
            return;
        }
        if (!(minecraft.gui.screen() instanceof CreateWorldScreen createWorld)) {
            return;
        }
        net.minecraft.client.gui.screens.worldselection.WorldCreationUiState uiState =
                createWorld.getUiState();
        if ("superflat".equalsIgnoreCase(worldType)) {
            boolean found = false;
            for (net.minecraft.client.gui.screens.worldselection
                    .WorldCreationUiState.WorldTypeEntry entry : uiState.getNormalPresetList()) {
                if (entry.preset().is(net.minecraft.world.level.levelgen.presets
                        .WorldPresets.FLAT)) {
                    uiState.setWorldType(entry);
                    found = true;
                    break;
                }
            }
            BrowserGpu.reportProgress(found
                    ? "benchmark:worldtype=superflat"
                    : "benchmark:worldtype=superflat NOT FOUND in preset list");
        }
        if ("1".equals(requestedBenchmarkCheats())) {
            // Allow commands so probes can /summon mobs and run controlled
            // combat experiments; vanilla ships the toggle as
            // WorldCreationUiState.setAllowCommands.
            uiState.setAllowCommands(true);
            BrowserGpu.reportProgress("benchmark:cheats=on");
        }
        if ("creative".equalsIgnoreCase(gameMode)) {
            uiState.setGameMode(net.minecraft.client.gui.screens.worldselection
                    .WorldCreationUiState.SelectedGameMode.CREATIVE);
            BrowserGpu.reportProgress("benchmark:gamemode=creative");
        }
        // Seed last, mirroring the UI flow where the type is chosen before the
        // seed is edited: setWorldType rebuilds the world dimensions.
        if (!seed.isEmpty()) {
            uiState.setSeed(seed);
            BrowserGpu.reportProgress("benchmark:seed=" + seed);
        }
        benchmarkSeedApplied = true;
    }

    @JS.Coerce
    @JS(value = "return new URLSearchParams(globalThis.location?.search || '')"
            + ".get('mcweb_seed') || '';", args = {})
    private static native String requestedBenchmarkSeed();

    @JS.Coerce
    @JS(value = "return new URLSearchParams(globalThis.location?.search || '')"
            + ".get('mcweb_cheats') || '';", args = {})
    private static native String requestedBenchmarkCheats();

    @JS.Coerce
    @JS(value = "return new URLSearchParams(globalThis.location?.search || '')"
            + ".get('mcweb_gamemode') || '';", args = {})
    private static native String requestedBenchmarkGameMode();

    @JS.Coerce
    @JS(value = "return new URLSearchParams(globalThis.location?.search || '')"
            + ".get('mcweb_worldtype') || '';", args = {})
    private static native String requestedBenchmarkWorldType();

    /** Written once the first-launch video defaults have been applied. */
    private static final String OPTIONS_MARKER = "mcweb-options-v3.txt";
    private static final String FPS_MARKER = "mcweb-fps60-v1.txt";
    private static final String SPEED_MARKER = "mcweb-speed-v27.txt";
    private static final int LOW_END_FRAMERATE_LIMIT = 60;
    /**
     * Render distance on weak devices, and the most they may select. v3 (build
     * 17) re-applies the defaults once: render and simulation distance 3. The
     * server fully generates everything within the simulation distance, so a
     * lower render distance alone did not reduce generation (vanilla's
     * simulation minimum of 5 is lowered to 2 by the build's Options patch).
     */
    private static final int LOW_END_RENDER_DISTANCE = 3;
    private static final int LOW_END_MAX_RENDER_DISTANCE = 8;
    private static final int LOW_END_SIMULATION_DISTANCE = 3;
    private static final int LOW_END_MAX_SIMULATION_DISTANCE = 6;

    private static boolean lowEnd;

    /** True on the weak-device path chosen by the page (see webgpu-host.js). */
    public static boolean lowEnd() {
        return lowEnd;
    }

    /**
     * Video options for the browser, applied after construction.
     *
     * <p>The first launch of this build applies browser defaults once and
     * writes a marker; after that the player's own choices in options.txt are
     * kept (it syncs to IndexedDB with the other client files). Earlier builds
     * forced render distance 8, VSync off and 260 FPS on every launch, which
     * threw away whatever the player picked in Video Settings.</p>
     *
     * <p>Why defaults at all: Mojang's default render distance of 16 gives a
     * {@code ViewArea} of 33*33*24 = 26136 sections and the Wasm heap runs out
     * a few frames into meshing; 8 is 17*17*24 = 6936. On weak devices (the
     * 2-core Chromebook) the lowest settings are the default instead.</p>
     *
     * <p>Query parameters still override, for that launch.</p>
     */
    private static void applyBrowserOptions(File gameDirectory) {
        try {
            lowEnd = isLowEndDevice();
            File marker = new File(gameDirectory, OPTIONS_MARKER);
            boolean firstLaunch = !marker.exists();
            if (firstLaunch) {
                if (lowEnd) {
                    applyLowEndDefaults(minecraft.options);
                    trySet(minecraft.options.enableVsync(), false);
                    trySet(minecraft.options.framerateLimit(), LOW_END_FRAMERATE_LIMIT);
                } else {
                    minecraft.options.renderDistance().set(BROWSER_RENDER_DISTANCE);
                    minecraft.options.enableVsync().set(false);
                    minecraft.options.framerateLimit().set(260);
                }
            }
            // Build 19: vsync on a weak device snaps any frame slower than
            // 16.7 ms to the next refresh, so 20 ms frames ran at 30 FPS.
            // Vsync off with a 60 limit paces frames by time instead. Applied
            // once to existing low-end installs without touching their other
            // settings (the v3 marker stays as it is).
            File fpsMarker = new File(gameDirectory, FPS_MARKER);
            if (lowEnd && !fpsMarker.exists()) {
                trySet(minecraft.options.enableVsync(), false);
                trySet(minecraft.options.framerateLimit(), LOW_END_FRAMERATE_LIMIT);
                minecraft.options.save();
                java.nio.file.Files.writeString(fpsMarker.toPath(), "vsync off, 60 fps" + System.lineSeparator(), StandardCharsets.UTF_8);
            }
            // Build 27: once, on weak devices (now including every Chromebook),
            // the three settings that keep sections off the fast terrain
            // renderer or make each rebuild dearer. Smooth Lighting alone sends
            // every section back to vanilla meshing. The rest stays the player's.
            File speedMarker = new File(gameDirectory, SPEED_MARKER);
            if (lowEnd && !firstLaunch && !speedMarker.exists()) {
                trySet(minecraft.options.ambientOcclusion(), false);
                trySet(minecraft.options.biomeBlendRadius(), 0);
                trySet(minecraft.options.chunkSectionFadeInTime(), 0.0);
                minecraft.options.save();
                java.nio.file.Files.writeString(speedMarker.toPath(), "flat lighting, no biome blend, no fade-in" + System.lineSeparator(), StandardCharsets.UTF_8);
            } else if (firstLaunch && !speedMarker.exists()) {
                java.nio.file.Files.writeString(speedMarker.toPath(), "first launch defaults" + System.lineSeparator(), StandardCharsets.UTF_8);
            }
            String requestedDistance = requestedRenderDistanceParam();
            if (requestedDistance != null && !requestedDistance.isEmpty()) {
                minecraft.options.renderDistance().set(requestedRenderDistance());
            }
            if (hasQueryParam("mcweb_vsync")) {
                minecraft.options.enableVsync().set(requestedVsync());
            }
            if (hasQueryParam("mcweb_max_fps")) {
                minecraft.options.framerateLimit().set(requestedMaxFps());
            }
            enforceOptionLimits();
            if (firstLaunch) {
                minecraft.options.save();
                java.nio.file.Files.writeString(marker.toPath(),
                        lowEnd ? "low-end defaults\n" : "browser defaults\n", StandardCharsets.UTF_8);
            }
            BrowserGpu.reportProgress("options:lowEnd=" + lowEnd
                    + " firstLaunch=" + firstLaunch
                    + " renderDistance=" + minecraft.options.renderDistance().get()
                    + " simulationDistance=" + minecraft.options.simulationDistance().get()
                    + " vsync=" + minecraft.options.enableVsync().get()
                    + " maxFps=" + minecraft.options.framerateLimit().get());
        } catch (Throwable optionFailure) {
            // Options that fail to apply are a performance problem, not a boot problem.
            BrowserGpu.reportProgress(
                    "options:apply-failed:" + optionFailure.getClass().getName()
            );
        }
    }

    /**
     * The lowest-cost real Minecraft settings, set through the same
     * {@code OptionInstance}s the Video Settings screen uses (which also
     * switches the preset to Custom). Cheaper chunk meshing comes mostly from
     * here: flat lighting, no biome blending and opaque leaves each remove
     * work from every section rebuild.
     */
    private static void applyLowEndDefaults(net.minecraft.client.Options options) {
        trySet(options.renderDistance(), LOW_END_RENDER_DISTANCE);
        trySet(options.simulationDistance(), LOW_END_SIMULATION_DISTANCE);
        trySet(options.ambientOcclusion(), false);
        trySet(options.biomeBlendRadius(), 0);
        trySet(options.cutoutLeaves(), false);
        trySet(options.improvedTransparency(), false);
        trySet(options.cloudStatus(), net.minecraft.client.CloudStatus.OFF);
        trySet(options.particles(), net.minecraft.server.level.ParticleStatus.MINIMAL);
        trySet(options.entityShadows(), false);
        trySet(options.entityDistanceScaling(), 0.5);
        trySet(options.weatherRadius(), 3);
        trySet(options.mipmapLevels(), 0);
        trySet(options.textureFiltering(), net.minecraft.client.TextureFilteringMethod.NONE);
        trySet(options.prioritizeChunkUpdates(), net.minecraft.client.PrioritizeChunkUpdates.NONE);
        trySet(options.chunkSectionFadeInTime(), 0.0);
        trySet(options.menuBackgroundBlurriness(), 0);
        trySet(options.bobView(), false);
        trySet(options.vignette(), false);
        trySet(options.screenEffectScale(), 0.0);
    }

    /** One option at a time: a setter that throws must not cost the rest. */
    private static <T> void trySet(net.minecraft.client.OptionInstance<T> option, T value) {
        try {
            option.set(value);
        } catch (Throwable failure) {
            BrowserGpu.reportProgress("options:set-failed " + option + " " + failure.getClass().getName());
        }
    }

    /**
     * Weak devices only: keeps Video Settings from selecting settings that
     * cannot run there. The Fancy and Fabulous presets set render distance 16
     * (out of heap on the Chromebook: dragging the preset slider through Fancy
     * crashed the game), so picking either falls back to the low-end defaults.
     * Called before every frame: slider input arrives between frames, so this
     * runs before the new value is ever rendered.
     */
    static void enforceOptionLimits() {
        if (!lowEnd || minecraft == null) {
            return;
        }
        net.minecraft.client.Options options = minecraft.options;
        net.minecraft.client.GraphicsPreset preset = options.graphicsPreset().get();
        if (preset == net.minecraft.client.GraphicsPreset.FANCY
                || preset == net.minecraft.client.GraphicsPreset.FABULOUS) {
            applyLowEndDefaults(options);
            BrowserGpu.reportProgress("options:preset-" + preset.getSerializedName() + "-replaced-by-low-end");
        }
        if (options.renderDistance().get() > LOW_END_MAX_RENDER_DISTANCE) {
            options.renderDistance().set(LOW_END_MAX_RENDER_DISTANCE);
        }
        if (options.simulationDistance().get() > LOW_END_MAX_SIMULATION_DISTANCE) {
            options.simulationDistance().set(LOW_END_MAX_SIMULATION_DISTANCE);
        }
        if (options.improvedTransparency().get()) {
            options.improvedTransparency().set(false);
        }
    }

    @JS.Coerce
    @JS(value = "const f = new URLSearchParams(globalThis.location?.search || '').get('mcweb_lowend');"
            + "if (f === '1') return true; if (f === '0') return false;"
            + "if (typeof globalThis.mcWebLowEnd === 'function') return globalThis.mcWebLowEnd() === true;"
            + "const n = globalThis.navigator || {};"
            + "return (Number(n.hardwareConcurrency) || 8) <= 4 || (Number(n.deviceMemory) || 8) <= 4"
            + " || /\\bCrOS\\b/.test(n.userAgent || '');", args = {})
    private static native boolean isLowEndDevice();

    @JS.Coerce
    @JS(value = "return new URLSearchParams(globalThis.location?.search || '').has(name);",
            args = {"name"})
    private static native boolean hasQueryParam(String name);

    @JS.Coerce
    @JS(value = "return new URLSearchParams(globalThis.location?.search || '')"
            + ".get('mcweb_vsync') === '1';", args = {})
    private static native boolean requestedVsync();

    @JS.Coerce
    @JS(value = "const raw = new URLSearchParams(globalThis.location?.search || '')"
            + ".get('mcweb_max_fps');"
            + "const value = Number(raw);"
            + "return Number.isInteger(value) && value >= 10 && value <= 260 ? value : 260;",
            args = {})
    private static native int requestedMaxFps();

    /**
     * Render distance for this launch, from {@code ?mcweb_render_distance=N}.
     *
     * <p>A query parameter rather than a constant because sweeping the view is
     * the measurement: each rebuild of this image costs about nine minutes, so
     * baking the distance in makes a three-point sweep three builds. The client
     * also sends this value to the private server Worker as {@code viewDistance}
     * (see {@code BrowserWorkerClientCompat}), so one knob moves both sides and
     * the server cannot end up feeding a wider client an 8-chunk radius.</p>
     *
     * <p>Out-of-range and unparseable values fall back to the default rather
     * than failing the launch: a typo in a query string should cost a
     * measurement, not a boot.</p>
     */
    private static int requestedRenderDistance() {
        String requested = requestedRenderDistanceParam();
        if (requested == null || requested.isEmpty()) {
            return BROWSER_RENDER_DISTANCE;
        }
        try {
            int value = Integer.parseInt(requested.trim());
            if (value < 2 || value > MAX_RENDER_DISTANCE) {
                BrowserGpu.reportProgress("options:renderDistance-out-of-range=" + value);
                return BROWSER_RENDER_DISTANCE;
            }
            return value;
        } catch (NumberFormatException malformed) {
            BrowserGpu.reportProgress("options:renderDistance-malformed=" + requested);
            return BROWSER_RENDER_DISTANCE;
        }
    }

    @JS.Coerce
    @JS(value = "return new URLSearchParams(globalThis.location?.search || '')"
            + ".get('mcweb_render_distance') || '';", args = {})
    private static native String requestedRenderDistanceParam();

    /**
     * Fixed-size OOM-time dump: final heap numbers plus the largest live
     * synthetic-native blocks. Allocations are minimized because the heap is
     * already exhausted when this runs.
     */
    static String describeHeapAtFailure() {
        try {
            return MinecraftInitProgress.heapStats() + " "
                    + org.lwjgl.system.BrowserNativeMemory.describeLargest(12);
        } catch (Throwable dumpFailure) {
            return "heap-dump-failed:" + dumpFailure.getClass().getName();
        }
    }

    static boolean isHeapExhaustion(Throwable failure) {
        Throwable cursor = failure;
        int depth = 0;
        while (cursor != null && depth < 8) {
            if (cursor instanceof OutOfMemoryError) {
                return true;
            }
            Throwable cause = cursor.getCause();
            if (cause == cursor) {
                break;
            }
            cursor = cause;
            depth++;
        }
        return false;
    }

    /**
     * Web Image often leaves outer wrapper messages empty
     * ({@code ExceptionInInitializerError}); surface the cause chain so the
     * browser host can show the next real seam.
     */
    static String describeFailure(Throwable failure) {
        StringBuilder detail = new StringBuilder();
        Throwable cursor = failure;
        int depth = 0;
        while (cursor != null && depth < 8) {
            if (depth > 0) {
                detail.append(" <- ");
            }
            detail.append(cursor.getClass().getName());
            String message = cursor.getMessage();
            if (message != null && !message.isEmpty()) {
                detail.append(": ").append(message);
            }
            // Include frames from every cause; Web Image often blanks the outer
            // stack while the root NPE still names the initializer class.
            StackTraceElement[] stack = cursor.getStackTrace();
            int frames = Math.min(stack == null ? 0 : stack.length, 8);
            for (int i = 0; i < frames; i++) {
                detail.append(" @ ").append(stack[i].toString());
            }
            Throwable cause = cursor.getCause();
            if (cause == cursor) {
                break;
            }
            cursor = cause;
            depth++;
        }
        return detail.toString();
    }

    /**
     * Crash reports carry the useful owner/stage details that a
     * {@link net.minecraft.ReportedException}'s message drops.  Keep the dump
     * bounded because this is a diagnostic path that can run while the heap is
     * already under pressure.
     */
    static void reportCrashReport(String prefix, net.minecraft.CrashReport report) {
        if (report == null) {
            return;
        }
        String details = report.getDetails();
        int chunkSize = 1400;
        int count = Math.max(1, (details.length() + chunkSize - 1) / chunkSize);
        for (int index = 0; index < count; index++) {
            int start = index * chunkSize;
            int end = Math.min(details.length(), start + chunkSize);
            BrowserGpu.reportProgress(prefix + (index + 1) + '/' + count + ':'
                    + details.substring(start, end));
        }
    }

    public static Minecraft minecraft() {
        return minecraft;
    }

    /**
     * One-shot filesystem reconnaissance: what does the browser image's
     * virtual FS expose, and can image-embedded resources be streamed?
     */
    static void fsRecon() {
        try {
            StringBuilder report = new StringBuilder();
            report.append("user.dir=").append(System.getProperty("user.dir"));
            java.nio.file.Path cwd = java.nio.file.Path.of(System.getProperty("user.dir", "/"));
            report.append(" | root:");
            try (var stream = java.nio.file.Files.list(cwd.getRoot())) {
                stream.limit(15).forEach(p -> report.append(' ').append(p));
            } catch (Throwable failure) {
                report.append(" list-fail:").append(failure.getClass().getSimpleName());
            }
            report.append(" | cwd:");
            try (var stream = java.nio.file.Files.list(cwd)) {
                stream.limit(15).forEach(p -> report.append(' ').append(p));
            } catch (Throwable failure) {
                report.append(" list-fail:").append(failure.getClass().getSimpleName());
            }
            try {
                var codeSource = Minecraft.class.getProtectionDomain().getCodeSource();
                report.append(" | codeSource=").append(
                        codeSource == null ? "null" : String.valueOf(codeSource.getLocation()));
            } catch (Throwable failure) {
                report.append(" | codeSource-fail:").append(failure.getClass().getSimpleName());
            }
            for (String candidate : new String[]{
                    "/minecraft-26.2-browser-input.jar",
                    "/minecraft/minecraft-26.2-browser-input.jar",
                    "/minecraft",
                    "/assets/minecraft/textures/gui/title/background/panorama_0.png"
            }) {
                boolean exists;
                try {
                    exists = java.nio.file.Files.exists(java.nio.file.Path.of(candidate));
                } catch (Throwable failure) {
                    report.append(" | ").append(candidate).append("=err");
                    continue;
                }
                report.append(" | ").append(candidate).append('=').append(exists ? "YES" : "no");
            }
            try (var input = BrowserMinecraftMain.class.getResourceAsStream(
                    "/assets/minecraft/textures/gui/title/background/panorama_0.png")) {
                if (input == null) {
                    report.append(" | resStream=null");
                } else {
                    report.append(" | resStream=").append(input.readAllBytes().length).append("B");
                }
            } catch (Throwable failure) {
                report.append(" | resStream-fail:").append(failure.getClass().getSimpleName());
            }
            BrowserGpu.reportProgress("fsrecon:" + report);
        } catch (Throwable failure) {
            BrowserGpu.reportProgress("fsrecon-outer-fail:" + failure);
        }
    }
}
