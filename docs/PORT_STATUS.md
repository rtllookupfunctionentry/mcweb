# MC-Web port status (Minecraft Java 26.2)

Living status document for the local browser port. Facts below are marked
**verified** (observed by running something here) or **source** (read from
code/docs, not yet exercised).

## Initial technical report — 2026-10-16

### 1. What the repository contains
- Upstream: `github.com/vano04/mcweb`, a single "Initial commit" (`032b397`), 3.8 MB, no Mojang code or assets (**verified**: `git status` clean of proprietary files; `.gitignore` covers jar, staged PNGs, `build/`, `dist/`).
- Approach (**source**): Mojang's real 26.2 client jar is compiled ahead-of-time to **WasmGC** with **Oracle GraalVM Web Image**. The repo supplies the platform layer LWJGL normally provides:
  - `src/graal/java` – classes shadowing LWJGL/GLFW/STB/netty/jtracy/some `net.minecraft` entry points; WebGPU backend for Blaze3D (`dev/mcweb/graal/webgpu`), input, audio, storage, cooperative scheduler, worker chunk meshing.
  - `src/feature` – GraalVM substitutions for JDK code that can't run in a browser.
  - `build.gradle` (478 KB) – image build plus exact-count bytecode transforms on a *copy* of the jar.
  - `web/dev` – browser host: `webgpu-host.js` (7k lines, WGSL), `audio-host.js` (WebAudio), `persistent-storage.js` (IndexedDB), `mc-net.js` (WebSocket), `server-worker.js` (integrated server runs the same Wasm image in a Worker).
  - `tools/` – pinned installer, build, dev server, relay, Microsoft auth helper.
- It is a real port attempt, not a mockup: the shipped game logic is Mojang's bytecode.

### 2. Builds on this OS?
- Host: Windows 11 Pro 26200, x64, i7-12650H (10C/16T), 15.7 GB RAM, Intel UHD + RTX 4070 Laptop, ~16 GB free on C:.
- Windows x64 is a documented native build host; uses llvm-mingw behind `cl.exe`/`vswhere.exe` shims (no Visual Studio needed).
- Build result: see "Build log" below.

### 3. Version compatibility
- Hard-pinned to **26.2 only**. Client jar SHA-256 `40896ee9…afa290`; transforms assert exact match counts, so other versions fail by design.
- **Verified**: official Mojang CDN download matched that hash (asset index 32, 54 libraries, 4872 sounds).

### 4. Prerequisites / build requirements (pinned by installer)
- Node 24.19.0 (system Node 22 accepted), Oracle GraalVM 25.2.4 (25i2, JDK 25.0.4, Web Image), Binaryen 131 (`wasm-as`), llvm-mingw 20260616, Gradle 9.6.1 wrapper.
- ≥10 GB free RAM for `native-image` (builder heap auto = RAM−4 GB → 11 GB here); README estimates 9–15 min build.
- Disk: ~0.5 GB Mojang inputs + ~2–3 GB toolchains + build outputs.

### 5. Subsystem state (source until browser-tested)
| Area | Implementation | Status |
|---|---|---|
| Rendering | Blaze3D → WebGPU command stream, WGSL shaders, frame pacing | needs browser test |
| Controls | Pointer Lock + key/mouse mapping (`input-mapping.js`) | needs browser test |
| Audio | WebAudio host, sounds staged from asset index 32 (`--no-audio` optional) | needs browser test |
| Storage | IndexedDB-backed filesystem for saves/options | needs browser test |
| Single-player | Integrated server in a dedicated Worker running the same image | needs browser test |
| Networking | (upstream: WebSocket → Node gateway → upstream author's Cloudflare Worker) | **removed 2026-10-16**, server refuses all WS upgrades |
| Auth | (upstream: Microsoft PKCE / reading `launcher_accounts.json` tokens) | **removed 2026-10-16** at user request; offline profile instead |

### 6. Blockers / missing pieces found
1. **`_JAVA_OPTIONS=-Xmx1024M` is set user- and machine-wide** on this PC. `_JAVA_OPTIONS` overrides `-J-Xmx11g`, so native-image would OOM. Fixed per-process only (env var removed in the build shell; global setting untouched).
2. **Free memory**: at inspection only ~1.7 GB commit was free (Roblox, Brave, Discord, ChatGPT, Dropbox open).
3. **Tests not Windows-portable**: 48/97 failed because tests derived the repo root from `URL.pathname` (`C:\C:\…`). Fixed with `fileURLToPath` → 97/102 pass. Remaining 5 are POSIX-only assumptions (forward-slash expected paths, `sh` wrapper, GNU `tar -C C:`), not product bugs.
4. Multiplayer depends on third-party infrastructure (see 5); needs a self-hosted relay design before any use.
5. WebGPU requires a **secure context**: testing from another LAN device over `http://<lan-ip>` will have no `navigator.gpu`. Chromebook testing needs HTTPS (local cert) or a Chrome flag on that device.

### 7. Low-end suitability (assessment, not measured yet)
- Requires WebGPU **and** WasmGC (Chrome/Edge ≥119-ish; ChromeOS WebGPU support varies by GPU).
- The integrated server loads a **second copy of the full client image** in a Worker → roughly double the Wasm heap/code memory. Likely the biggest problem on 4 GB Chromebooks.
- Each image instance is single-threaded (no SharedArrayBuffer path); chunk meshing has a worker path (`BrowserLiveMeshDispatcher`, `MeshSnapshotWire`).
- Existing knobs: DPR capped at 2, Minecraft's own render distance/framerate options, menu/AFK throttling in `BrowserFramePump`.

### 8. Licensing & redistribution
- MC-Web platform code: **GPLv3** – you may use/modify/host it; distributing modified versions requires source under GPLv3.
- **Minecraft (Mojang EULA)**: no redistribution of the client, assets, or derived builds. The generated `minecraft-client.js(.wasm)` and `dist/build` *are* derived from Mojang's jar → **must stay local**; the public site cannot serve them, even to owners.
- **Oracle GraalVM (GFTC)**: accepted by the user 2026-10-16 for local use; don't redistribute the JDK.
- Binaryen (Apache-2.0), llvm-mingw (Apache/LLVM + MinGW permissive), Node (MIT), postject (MIT).
- Lawful public model (to design later): website ships only GPL launcher/runtime code; each user builds or supplies their own client image locally from their own licensed files. Get legal advice before public launch.

### 9. Shortest credible path to a playable local build
1. Installer `--verify` (toolchains + input gate) into `mcweb/.mcweb-home`.
2. `build.ps1` with `_JAVA_OPTIONS` cleared, GRADLE_USER_HOME in project, ≥10 GB free.
3. `run.ps1` → `http://127.0.0.1:4199/` in a WebGPU browser; walk the milestone checklist.

## Local setup conventions (this workspace)
- `MCWEB_HOME=<repo>\.mcweb-home` (toolchains + verified Mojang cache), `GRADLE_USER_HOME=<repo>\.gradle-home`. Both gitignored.
- Build shell must remove `_JAVA_OPTIONS` (process scope only).

## Changes made in this workspace (2026-10-16)
1. **Tests made Windows-portable**: `URL.pathname` → `fileURLToPath` for repo root (6 test files).
2. **Build fix**: `tools/windows-pointsto-patch/build.mjs` hardcoded `~/.gradle`; now honours `GRADLE_USER_HOME` (failed with "ASM is not present in the Gradle cache").
3. **Account sign-in removed (user decision)**: no Microsoft sign-in, no launcher-file/token reading, no third-party relay.
   - New `web/dev/offline-profile.js`: player name → vanilla offline UUID (`nameUUIDFromBytes("OfflinePlayer:"+name)`, verified against Node's MD5 for 4 names).
   - `web/index.html`, `web/dev/dev.js`, `runtime-bootstrap.js`, `mc-net.js`: player-name field; Play needs only an installed build + local server.
   - `tools/dev-server.mjs`: config `auth.mode = "offline"`, no `/mcweb/auth/*` routes, every WebSocket upgrade refused.
   - Deleted (recoverable from git): `tools/{launcher-auth,microsoft-browser-auth,mc-relay,worker-tcp-upstream,profile-property-verifier}.mjs`, `web/dev/microsoft-auth.js`, `web/auth/`, and their 4 test files. Tests asserting the old behaviour were rewritten to assert the new one.
   - Consequence: no ownership check. Legal posture rests on users supplying their own game files; nothing proprietary is served publicly.
   - Java image unchanged (no Wasm rebuild needed); it still requires a name+UUID, now supplied locally.

## Build log
| Run | Command | Result |
|---|---|---|
| install | `tools/install.ps1 --verify` (MCWEB_HOME in repo) | OK: GraalVM 25.2.4, Binaryen 131, llvm-mingw, Mojang inputs verified |
| build-1 | `build.ps1` | **FAILED** `:windowsPointstoPatch` – ASM not found (hardcoded `~/.gradle`) |
| build-2 | `build.ps1` after fix | **OK** – 504 s total (Gradle 8m08s); native-image peak RSS 10.47 GiB; image 132.6 MiB (Wasm file 138.9 MB); audio 369 MB |
| build-3/4 | `build.ps1 --offline` (web restage only) | OK – 19 s, image task up-to-date |

Image SHA-256 `6b4945a6e29269cb8c5d78049adb8ee14138de6caf32adf9d64880899c3ab5b2` (local only, never distribute).

## Milestones (2026-10-16, automated in the Claude desktop built-in browser, Chromium 152, Windows 11)
| # | Milestone | Status | Evidence |
|---|---|---|---|
| 1 | Web server starts | ✅ | `run.ps1`, bound to 127.0.0.1:4199 only |
| 2 | Runtime + assets load | ✅ | "Install in this browser" → hash-verified, 139 MB in Cache Storage |
| 3 | Rendering surface | ✅ | WebGPU adapter nvidia/lovelace; F3 shows "Browser WebGPU adapter" |
| 4 | Client initializes | ✅ | `[MC-INIT] reload:all-done result=success`, 0 uncaught errors |
| 5 | Title screen | ✅ | ~25 s from Play (first run), ~20 s on later runs; "Minecraft 26.2 (Modded)" |
| 6 | Keyboard/mouse | ✅* | Menu clicks, text entry, F3, E, Esc, chat. *Synthetic events; pointer lock is denied inside the embedded pane (`WrongDocumentError`), absolute-coordinate fallback used. Pointer-lock mouse-look needs a manual test in Chrome/Edge. |
| 7 | Enter a world | ✅ | Survival default world ≤31 s; superflat ≤12 s from Create |
| 8 | Move/look/blocks/inventory | ✅ | Swim/walk, camera, break grass, creative inventory → hotbar, place oak logs, `/tp` command, drowning + death screen |
| 9 | Save/load | ✅ | Save & Quit → full page reload → world list, placed logs, hotbar item and options all persisted (IndexedDB ~8.5 MB) |
| 10 | Console triage | partial | No uncaught errors. Known: pointer-lock denial (embedded pane), SLF4J info logged at error level (benign), `storage.persisted() == false` (eviction risk), F3 Java memory readout shows 0/4096 MiB (MXBean stub). |

## Performance (desktop only — NOT low-end)
Hardware: i7-12650H, 15.7 GB RAM, RTX 4070 Laptop (WebGPU adapter), canvas 1350×1268 @ DPR 1, render distance default (8), Chromium 152 embedded pane.
| Scenario | Avg FPS | p50 / p95 / p99 frame ms | Spikes | Memory |
|---|---|---|---|---|
| Walk 10 s, new superflat | 85.0 | 10.0 / 10.2 / 10.3 | 1 × 1461 ms | JS heap ~0.8 GB |
| Walk + turn 40 s, reloaded world | 97.2 | 10.0 / 10.2 / 10.3 | 821 ms @16.7 s, 230 ms @32.1 s | JS heap 1091 → 760 MB; renderer process WS **2.7 GB** |
| F3 readout (idle) | 141–199 | – | – | – |
- Frame cadence is capped at ~100 Hz (display) and smooth between spikes.
- **Main problems**: (a) 0.2–2.5 s hitches while flying into new terrain, now confirmed as main-thread V8 major GCs (see below); (b) ~2.5–2.9 GB renderer memory (client image + second full image in the server Worker).
- Low-end: untested. A 4 GB Chromebook is unlikely to fit 2.7 GB plus the OS.

### Terrain-loading hitches: root cause and first fix (2026-10-16)
Harness: `tools/browser-bench/cdp.mjs` drives a separate Chrome 155 (throwaway profile, loopback CDP) with trusted input. Each run reloads the page, creates the `?mcweb_seed=12345&mcweb_gamemode=creative` world, takes off, and then flies 90 s holding W with a slow constant turn (`walk 90 --trace`). The other conditions were the same i7-12650H / RTX 4070 laptop, a 1264×765 canvas, render distance 8, and 2.6–3.4 GB of system RAM free.

**Root cause, from the traces:**
- Every main-thread task over 50 ms was a V8 mark-compact pause (`MajorGC` → `GC_MC_MARK`). None came from meshing, uploads or rendering, and server ticks (70–215 ms) run in the Worker.
- The earlier 2.5 s hitch was an atomic memory-reducing GC (`GCFinalizeMCReduceMemory`, 2.35 s of marking). It happened with only 2.9 GB of system RAM free, which fits Chrome's memory-pressure path. On a low-RAM device these will be common.
- Most of each pause is spent on **ephemerons**: `MARK_WEAK_CLOSURE_EPHEMERON_LINEAR` was 220 ms of a 615 ms pause, and the serial closure fixpoint 357 ms. The ephemerons are Graal Web Image's `Conversion.proxies` WeakMap (`minecraft-client.js`, `toProxy`). Every Java value crossing a `@JS.Coerce` bridge adds an entry: a boxed `Double` from `JSNumber.of`, a `String` through `JSString.of`/`asString`, or a Java object. Each entry is a Java object, a function, a `Proxy` and a WeakMap slot. Only a major GC frees them, and the pause grows with how many piled up since the last one.
- The per-frame sources, resolved by mapping CPU-profile Wasm indices through `build/graal/minecraft-client.js.wat`:
  - `WebGpuCommandEncoderBackend.createRenderPass`, which hands `BrowserGpu.beginRenderPass` a JSON string on every one of ~84 passes per frame
  - `CommandEncoder.copyToBuffer`
  - `GpuSurface.blitFromTexture`
  - `BrowserGpu.clearColorAndDepth`
  - `BrowserAudio.isPlaying`
- Old-generation garbage, from heap sampling of objects freed only by a major GC: ~7.5–9.7 MB/s. The largest share (~55%) is allocated in Wasm frame code. The JS-side contributors were `ensureBindGroups` (37.5 MB per 45 s) and the per-draw diagnostics (~45 MB per 45 s).

**Fix applied (JS only, `web/dev/webgpu-host.js`):**
- `ensureBindGroups` no longer allocates on a cache hit. The cache hits essentially always: about 10k groups/s with 0 misses.
  - Before, each draw built a `Set`, a filtered array, an entries array and a joined signature string.
  - Now a binding plan is built once per GPU pipeline, and the key is the bound handles/offsets written into one reused array, looked up through a per-group trie of Maps.
  - The 32768-entry cap and the `mcweb_bindgroup_cache=pass` A/B switch keep the same meaning.
- `shaderFamily` is memoized.
- The per-draw diagnostics skip without building their params objects once their bounded rings are full (`_decodeGuiDraw`) or for non-text draws (`_noteFontDraw`). What they record is unchanged.

| 90 s flight, fresh page | Avg FPS | p99 ms | Frames > 33 ms / > 100 ms | Main-thread scavenges | Major GCs (total / max ms) | Renderer private |
|---|---|---|---|---|---|---|
| Before (old code) | 98.0 | 10.2 | 16 / 3 | 974 | 15 (1218 / 325) | 2.50 GB |
| After, bind groups only | 98.6 | 10.2 | 12 / 2 | 460 | 9 (925 / 301) | – |
| After, full fix, run 1 | 98.5 | 10.2 | 10 / 1 | 405 | 8 (1017 / 616) | 2.59 GB |
| After, full fix, run 2 | 98.2 | 10.2 | 5 / 3 | 410 | 3 (1287 / 657) | 2.93 GB |

**Result:**
- Main-thread allocation fell by more than half (scavenges −58%), and major GCs and slow frames happen far less often.
- **Total GC pause time and the worst hitch did not improve.** With fewer collections, more proxy ephemerons pile up between them, so each pause runs longer (up to 657 ms vs 325 ms).
- Renderer memory is unchanged.
- Gameplay and rendering are unchanged: 0 bind-group cache clears, 0 validation errors, 0 `MC-FAIL`s, and the screenshots look correct.

**The bigger change still needed (Java side, needs a full Wasm rebuild):**
- Move the per-frame `@JS.Coerce` bridges in `webgpu/BrowserGpu.java` (and `BrowserAudio.isPlaying`) to `@JSRawCall` with primitive arguments, the way `writeBufferWasmGc` and `rpCommandStream` already do.
- Replace the per-pass JSON `String` descriptor with numeric arguments or a `char[]`.
- Doing this removes the proxy/WeakMap churn that sets the pause length. Reducing heap size and the server Worker's footprint is a separate memory task.
- Tooling caveat: `mcweb_live_mesh=1` currently fails (`Cannot read properties of undefined (reading 'submit')` on every submit, then a Render Frame crash report). It was not used.

## Game file (Chromebook install), 2026-10-16
- `tools/game-file.mjs` exports the runtime + 4872 staged sounds as one gzip container (real build: 388.9 MB, 16 s CLI, 14 s via the PC page's `/mcweb/game-file`, which refuses non-loopback Host headers).
- `web/dev/game-file.js` streams it in the browser, checking size + SHA-256 per entry, allowlisted paths, and no trailing data; `dev.js` stores it in the same caches the local install uses. Play no longer needs the local server.
- Verified in Chrome against a static-only copy of `web/` (no build, no audio, no /mcweb routes) with a fresh profile: runtime installed in ~4 s, all 4872 sounds cached, Play reached the title screen, and no audio was fetched from the network. 6 new tests pass.
- Gotcha: a Chrome profile in a very long Windows path makes CacheStorage.open fail ("Unexpected internal error"); use a short profile path.

## Target device and no-graphics probe, 2026-10-16
- **Target**: the user's school-managed HP Chromebook 14A G5. It has an AMD Stoney Ridge processor with Radeon R3 graphics, 2 cores, and most likely 4 GB of RAM.
  - `chrome://` pages are blocked by the school's management.
  - WebGPU exists, but every `requestAdapter` preference returns null ("no compatible adapter").
  - WebGL2 is hardware accelerated: `ANGLE (AMD, AMD Radeon R3 Graphics (stoney LLVM 15.0.7), OpenGL ES 3.2)`.
  - So the shipping WebGPU-only renderer cannot run there. A WebGL2 backend is the route to this device.
- **Probe**: `?mcweb_nullgpu=1` loads `web/dev/chromebook-probe.js`.
  - The whole game runs against a WebGPU stand-in that accepts every call and draws nothing.
  - An on-page readout shows game frames/s, server ticks/s, page JS heap, and the GPU memory the game requested.
  - It drives Mojang's own screens by keyboard: onboarding (Escape), Singleplayer (Tab, Enter), Create (Enter). It then stands for `mcweb_probe_stand` seconds (default 30) and flies forward for `mcweb_probe_fly` seconds (default 60), then prints a RESULT block.
  - Use it with `mcweb_seed=12345&mcweb_gamemode=creative`. It stops with a message if a saved world list appears instead of Create World.
- **Desktop reference** (i7-12650H, fresh Chrome profile, 15 s stand / 25 s fly):
  - About 99.5 frames/s, a full 20 ticks/s, and 0 frames over 100 ms.
  - Page JS heap peaked at 980 MB. The game asked for about 206 MB of GPU memory.
  - **The renderer process still used about 2.4 GB private memory with nothing drawn.** Most of the memory problem is the game images themselves (client plus server Worker), not graphics.
- **First Chromebook run** (14A G5, hosted site, default render distance 8, uncapped, 30 s stand / 60 s fly). It completed without crashing.

  | Phase | Frames/s | Longest freeze | Freezes > 100 ms | Server ticks/s |
  |---|---|---|---|---|
  | Standing still | 39.4 | 167 ms | 4 | 14.6 |
  | Flying forward | 56.9 | 350 ms | 2 | 2.6 |

  - Page JS heap peaked at 725 MB, and the game asked for about 181 MB of GPU memory.
  - That run counted animation frames, which matches game frames only when uncapped. The probe now counts `present()` calls.
  - **The bottleneck is the integrated server's CPU time.** While flying into new terrain the world ran at about 13% speed (2.6 ticks/s), and it still showed 0 ticks/s just after the flight ended. Chunk generation in the Worker is competing for 2 cores with an uncapped client.
  - Next measurements: `mcweb_render_distance=4&mcweb_max_fps=30` (also sets the server's view distance), then the same with `mcweb_worldtype=superflat` to separate world-generation cost from everything else.
- **Second Chromebook run** (render distance 4, 30 fps cap; `present()`-counted frames). I matched the photos to their runs by GPU memory: about 138 MB fits flat terrain.

  | World | Phase | Frames/s | Longest freeze | Freezes > 100 ms | Server ticks/s |
  |---|---|---|---|---|---|
  | Normal | Standing | 23.2 | 1283 ms | 19 | 14.9 |
  | Normal | Flying | 29.2 | 683 ms | 6 | 2.7 |
  | Superflat | Standing | 28.5 | 267 ms | 2 | 18.9 |
  | Superflat | Flying | 28.3 | 1650 ms | 14 | 20.3 |

  - Peak page JS was 620 MB (normal) and 695 MB (superflat).
  - **World generation is what starves the server.** On superflat the server holds full speed even while flying. On normal terrain it drops to about 13% while flying, the same as at render distance 8, so generation is throughput-bound rather than radius-bound at creative flight speed.
  - The client holds its 30 fps cap with nothing drawn, but has main-thread freezes of 0.7–1.65 s. These are the GC pauses diagnosed above, scaled by the slower CPU, so the `@JSRawCall` bridge fix matters most on this device.
  - Caveat: none of this includes rendering cost. A WebGL2 renderer will add main-thread work on top.
- Probe handling of a saved-worlds list: Tab ×3 then Enter reaches Create New World. Saved worlds are never touched.

### Freeze fix and server speed-ups (2026-10-16, round 2)
- **Raw bridges.** The per-frame and per-tick Java→JS calls now use `@JSRawCall`, so they create no interop Proxy and no WeakMap ephemeron:
  - inbound packet batch: `drainPacketsInto` writes words into an `int[]`; Base64 is kept as a fallback for older hosts
  - render passes with 0–1 colour attachments: `beginRenderPassRaw`; JSON is kept for more attachments
  - `copyBuffer`, `copyTexture`, all clears, `submit`, `present`, `createCommandEncoder`, `acquireCanvasTexture`
  - audio `isPlaying` and `positionInstance`
- Raw imports cannot return a value. Results come back through the setter exports `mcweb.gpu.result`, `mcweb.client.inboundLength` and `mcweb.audio.playing`. Floats and doubles travel as bit patterns and are decoded by `mcWebGpu._f32` and `mcWebGpu._f64`.
- **Server Worker (PC profile, normal terrain, creative flight at render distance 4).** The Worker was 79% busy:
  - chunk generation 54%: noise 21.6, surface 14.1, features 8.9, biomes 6.1
  - mob AI ~6%
  - saving unloaded chunks ~4%
  - per-packet Base64 strings 3.5%
  - `ThreadingDetector` locks ~1.2%
- Port-only overhead removed:
  - The outbound packet path is now raw (`sendWords`, `int[]` words).
  - `net.minecraft.util.ThreadingDetector` is shadowed with a plain flag. WasmGC is single-threaded; re-entry still produces the vanilla crash report.
- Everything else is vanilla generation and was left as it is. Dropping minor decoration would save only about 2–3%, below the "helps a lot" bar.
- Known limit: no further large server gain is possible without changing vanilla terrain.

## Remaining blockers / open items
- Chromebook test needs a **secure context**: `http://<LAN-IP>` disables WebGPU. Options: local HTTPS cert, or Chrome's "Insecure origins treated as secure" flag on the device. Exposing the server on the LAN needs explicit approval.
- Multiplayer: none yet. Decided 2026-10-16: browser-hosted "Open to LAN" worlds (host = a Chromebook tab) over WebRTC, joined by exchanging codes, with no online service and no server program. The earlier PC-side LAN TCP bridge was built, then removed at the user's request. Chromebooks will load a game file built on a PC (file import not built yet).
- Performance presets (Low/Balanced/High) not started; profile first.
- 3 POSIX-only tests fail on Windows (pre-existing).

## WebGL2 renderer, audio fixes, browser-hosted multiplayer (2026-10-16, round 3)

- **WebGL2 renderer** (Chromebooks have no WebGPU adapter). Vanilla's own OpenGL backend (`com.mojang.blaze3d.opengl`) runs over classpath-first `org.lwjgl.opengl` shadows (`GL33C`, `GL`, `GLCapabilities`, unsupported-extension stubs) that call `web/dev/webgl2-host.js` through `dev.mcweb.graal.webgl.WebGl` (raw i32 calls; floats as bits; bytes staged as little-endian int[] words).
  - Picked automatically when the browser has no WebGPU adapter; `?mcweb_gl=webgl2` forces it, `?mcweb_gl=webgpu` refuses the fallback. `PreferredGraphicsApi` returns `GlBackend` when `globalThis.mcWebRenderer === "webgl2"`.
  - All extension caps false (except anisotropy) → vanilla's GL 3.3 paths. Emulated in the shim/Java: buffer mapping (native-memory copy uploaded on flush/unmap), base vertex, texture buffers (2048-wide integer 2D texture), proxy-texture size probe, fences (always signalled), timer queries (zero).
  - GLSL 330 → ES 300: header swap plus `ES_FIXES` for vanilla's implicit int→float spots. `?mcweb_glsl_capture` keeps every source in `mcWebGL._captureSources` for in-page compile checks. Verified on PC: all shaders compile, title screen and a new world render.
- **Audio**: volume sliders now reach the host (`refreshCategoryVolume` was a no-op; master maps to the master bus). Tickable sounds are ticked from `play()` like vanilla, with per-tick volume/pitch/position updates, so the underwater loop stops when leaving water.
- **Multiplayer (browser-hosted, no server)**: `web/dev/lan-peer.js`. Host: INVITE FRIENDS button over the pause menu → invite code; friend: JOIN A FRIEND on the start page → reply code; WebRTC data channel (STUN for address discovery only). Host page forwards packets to the server Worker as extra connections (`Connection.openPeerServer`, peer-tagged frames, auth off for offline profiles); the friend's client uses the data channel as its `mc-net` socket (host `friend.mcweb`). Not yet tested end to end.

- 2026-10-16: build 3 verified on PC with WebGL2 (title + world render, audio context running). Multiplayer: invite/reply handshake and data channel open verified between two tabs; the full in-game join was not completed because running two game instances in one browser crashed the host tab. Needs a two-device test. Restaged dist/site and exported mcweb-game-e4c0df52-f4bce0dd.mcweb.

### Round 4 (2026-10-16, JS only, untested by request)
- Multiplayer: the host now gets one 6-character world code, registered on PeerJS's public signalling server (wss://0.peerjs.com) only when INVITE FRIENDS is opened. Every friend types the same code, so there's no limit of one friend. Long manual codes are still available as a fallback. When the host leaves the world or closes the tab, all friends are dropped; friends also detect a vanished host after about 5 s of transport silence.
- Chunk-generation governor (webgpu-host.js, mcWebPump): on devices with 4 or fewer cores, frames are held to 30/s while the integrated server runs below 14 TPS, then released after 3 s at 18 TPS or more. Override with ?mcweb_governor=0/1.
- The boot error box now keeps every console.error line, so a Java uncaught exception shows its full trace instead of just 'Exception in thread "main"'.
- Open: a WebGL2 boot failure on the Chromebook (14A G5) with 'Exception in thread "main"'. Needs the full trace from the device. Deeper chunk-lag fixes need Java changes (server pump budgets in BrowserIntegratedServerCompat) and therefore a rebuild.

### Round 5 (2026-10-16): worldgen off the tick, plain launcher, GL diagnostics
- **Root cause of the chunk-generation lag:** MinecraftServer.executor (passed to every ServerLevel/ChunkMap as the worldgen and light dispatcher) was InlineExecutorService. Every generation or light step ran synchronously wherever it was scheduled, which was mostly inside tickServer (distance-manager updates as the player moves). So ticks took unbounded time while new terrain generated (Chromebook: ~2.7 TPS flying).
- **Fix:** BrowserExecutorService.serverExecutor now returns BrowserWorldgenExecutor, a FIFO queue.
  - BrowserIntegratedServerCompat runs it after each tick, until 3 ms before the next tick's deadline, interleaved with runAllTasks every 4 steps or 4 ms.
  - When the server is behind, it still gets a 15 ms floor per pump.
  - Blocked waits (managedBlock spin and waitForTasks hooks) run one step per spin.
  - prepareLevels waits run 40 ms slices.
  - The loading-screen budget was raised from 25 to 40 ms (the Worker has no frame to protect).
  - ChunkMap's own Util.backgroundExecutor calls (readChunk, save, scheduleChunkLoad) stay inline, because isExistingChunkFull joins readChunk outside any managedBlock.
  - Heartbeat lines now include worldgenQueued/MaxQueued/Done and worldgenMs.
- Launcher page restyled as a plain how-to page: system font, no pixel art or Google Fonts.
- webgl2-host.js: an on-screen overlay lists renderer limits, warnings, shader compile/link failures, context loss, and GL errors after draws (every draw for the first 4000, then every 64th). Added for the Chromebook 'invisible UI' report, since DevTools is blocked there.

- Chromebook WebGL2 'everything invisible except text' (overlay photo: INVALID_OPERATION at drawElementsBaseVertex, ubo-align=4). Fix in webgl2-host.js: glGetInteger(UNIFORM_BUFFER_OFFSET_ALIGNMENT) now reports at least 256, and uniform bindBufferRange calls get up to 256 bytes of headroom (clamped to the buffer). The failing-draw diagnostics now list any undersized uniform block. A blitFramebuffer INVALID_OPERATION also seen on that device is now reported with mask, filter, size and formats. Not yet confirmed on the device. Game file: mcweb-game-e4c0df52-673d389a.mcweb (build 4 + worldgen executor).

## Round 6: weak-device performance (2026-10-16)

Target: HP Chromebook 14A G5 (2 cores, 4 GB, Radeon R3, WebGL2). `globalThis.mcWebLowEnd()` (webgpu-host.js) is true for <= 4 cores or <= 4 GB; `?mcweb_lowend=1/0` overrides.

Page side (no rebuild):
- WebGL2 `gl.getError()` checks stop after the first 4000 draws unless `?mcweb_gldebug=1` (each is a sync GPU-process round trip).
- Render scale: canvas backing store at 0.75 on weak devices (`?mcweb_scale=0.3..1`). Dynamic resolution (steps down under 22 fps) was REMOVED 2026-10-24 on the user's request (it was annoying); the scale no longer changes while playing.
- Frame governor releases at >= 17 TPS after 2 s (was 18 TPS / 3 s).
- ` (Backquote) maps to F3 for keyboards without F keys.
- Game-file import hashes and stores up to 12 entries concurrently; PLAY is usable once the runtime is stored while sounds keep importing. The audio host retries a missing sounds.json after 10 s.

Game side (build 5):
- `BrowserMinecraftMain.applyBrowserOptions`: first launch of this build (marker `mcweb-options-v1.txt`) applies defaults once (weak devices: RD 5, sim 5, flat lighting, biome blend 0, fast leaves, clouds off, minimal particles, no entity shadows, entity distance 0.5, no fade-in/bobbing/vignette/distortion, VSync on). After that options.txt is the player's; render distance, VSync and max FPS are no longer forced every launch. URL params still override per launch.
- `enforceOptionLimits` (every frame, weak devices): Fancy/Fabulous preset → low-end defaults (Fancy sets RD 16, which exhausted the heap), RD <= 8, sim <= 6, improved transparency off.
- `BrowserTerrainEntryGate`: loading screen also waits until visible renderable sections stop growing for 40 ticks (max 400).
- Transforms: `LivingEntity.aiStep` → `BrowserAiThrottle.serverAiStep` (mobs > 32 blocks from players with no target think on alternate ticks); `MinecraftServer.computeNextAutosaveInterval` 300 s → 1800 s (the Worker's in-memory autosave is not durable; the durable save is the snapshot on leaving the world); `BlockEntityRenderer.getViewDistance` → `BrowserRenderLimits` (32 on weak devices).
- Terrain diagnostics sample every 1200 frames after the first 40 (was 60).

Not done, and why: browser GC has no tuning knobs under WasmGC; vanilla already precompiles all static pipelines at resource load; vanilla already does frustum and section-occlusion culling.
Known risk (pre-existing): the world only reaches IndexedDB when the player leaves it, so a tab crash loses that session's progress.

### Round 6b (build 6): fewer bridge crossings
Per-frame `@JS.Coerce` crossings that created `Conversion.proxies` entries were moved to `@JSRawCall` or filtered: `BrowserGpu.reportFrame`, `BrowserAudio.setListener`, and chatty `reportProgress` prefixes (unless `?mcweb_log_all`). The `?mcweb_perf=1` overlay lists frame time split into Java/host, TPS, the top host calls, and the options line. Game file: `mcweb-game-7171d483-24ea533c.mcweb`.

## Round 7: fast terrain for the WebGL2 renderer (2026-10-16)

On the WebGL2 path (the Chromebook), full opaque cubes are meshed and drawn by the page instead of vanilla. Everything else (fluids, plants, slabs, stairs, glass, leaves, block entities, entities, the visibility graph) is unchanged vanilla.

- **Capture** (`net.minecraft.client.renderer.chunk.BrowserFastTerrain`, hooked at the start of `SectionCompiler.compile`):
  - Reads the section plus a one-block shell.
  - For each eligible block it records the visible faces, the light in front of each face and the tint.
  - Visible faces: neighbour not `isSolidRender`, and `Block.shouldRenderFace`.
  - Light: `LightCoordsUtil.getLightCoords` at the neighbour, which is what flat lighting uses.
  - Tint: the block's `BlockTintSource.colorInWorld`.
  - Eligible block: `isSolidRender`, model shape, no block entity or fluid, no random offset, and a single model part whose quads are all culled-face quads on the unit cube in the SOLID or CUTOUT layer, with one tint index.
  - Model variants use the same seeded random as `ModelBlockRenderer`.
  - The one `getRenderShape()` call in compile is redirected, so that those blocks, and only those, are `INVISIBLE` to vanilla's tessellation.
- **Mesh** (`webgl2-host.js`, a Blob Worker; falls back to the page if a Worker is unavailable):
  - 16-byte vertex: position + light as u8×4, UV f32×2, colour u8×4.
  - Colour = `ARGB.gray(shade)` × tint, as in `QuadInstance`, with per-quad emission.
- **Draw**: `LevelRenderer`'s `ChunkSectionsToRender.renderGroup` calls go through `BrowserFastTerrain.renderGroup`. After the OPAQUE group it draws every visible fast-terrain section with one `drawElements` each.
  - Target: Minecraft's main target.
  - Shaders: `terrain.vsh/fsh` ported to GLSL ES.
  - Resources: vanilla's Projection/Fog/Globals UBOs, block atlas and chunk-layer sampler, and lightmap with its sampler.
  - State: all GL state it touches is saved and restored.
  - The visible list is vanilla's `visibleSections()`, which is already frustum- and occlusion-culled.
  - `prepareChunkRenders` supplies the model-view matrix.
- **Off switches**:
  - `?mcweb_fastterrain=0` turns it off.
  - It only runs with Smooth Lighting off, the low-end default; with it on, sections go back to vanilla.
  - If the page renderer fails (shader, framebuffer), it reports once and every section is rebuilt the vanilla way.
- **Not reproduced**: smooth lighting and the chunk fade-in.
- **Other changes**:
  - The `?mcweb_perf=1` overlay gains a `fast terrain:` line: sections drawn, quads, meshes, queue, and mesher ms/s.
  - The entry gate counts fast-terrain sections as renderable.
- **Game file**: `mcweb-game-58ca4fbb-0f1609b7.mcweb` (build 7; build OK, tests 67/70 with the 3 known failures).
- **Checked**:
  - Transforms are exact-counted.
  - The mesher was checked offline in Node.
  - The Java class compiles.
  - **Not run in a browser by me** (user tests on the Chromebook).

### Round 7b (build 8)
- **Fast terrain drew nothing on the Chromebook (superflat photo).** It reported 61 sections drawn, but 26.2 uses reversed depth (`DepthStencilState.DEFAULT` is `GREATER_THAN_OR_EQUAL`) and the renderer tested with `LEQUAL`. It now uses `GEQUAL`.
- **Per-frame GPU readbacks removed.** The same photo showed `gl.readBuffer` at 15.8 ms over 11 calls per frame, plus 11 ms of `gl.stage`. `GL33C` read back every buffer the game mapped for writing without invalidating (the uniform rings and the streamed vertices), then re-uploaded the whole range.
  - Buffers up to 8 MB that get mapped this way now keep a Java-side shadow copy. It is created with one readback and kept exact by `glBufferData`/`glBufferSubData`/`glCopyBufferSubData`; `readPixels` into a buffer drops it.
  - Maps copy from the shadow. Unmap and flush upload only the span that differs from it.
- **Game file**: `mcweb-game-58ca4fbb-653eb76c.mcweb`.
- **Checked**: tests 67/70, the same 3 known failures. Not run in a browser by me.

## Round 8: graphics bridge overhaul (2026-10-17, build 9)
Build 8 on the Chromebook, normal world: 6.5 fps, frame 147.5 ms (java 60.4 + host 87.1). The top host costs were `readBuffer` 21.7 ms over 16 calls, `stage` 20.2 ms, `unstage` 18.9 ms and `getError` 10.2 ms over 16 calls. Walking into new chunks crashed the tab ("Aw, Snap!", out of memory).
- **Crash cause.** Build 8's shadow copies also read back buffers that vanilla maps with INVALIDATE (its 512 KB transient blocks, which are new every frame). It also allocated fresh memory for every map, and the garbage built up until the tab ran out of memory.
- **Mapped buffers (`GL33C`).** A mapped buffer of up to 4 MB gets one persistent CPU copy (a "mirror"), with at most 32 MB of mirrors in total. Every map of that buffer points into its mirror.
  - Maps neither allocate nor read back, except for one readback when the GPU wrote the buffer behind the mirror's back.
  - Flushes, unmaps and `glBufferSubData` into a mirrored buffer only mark a dirty range. Ranges merge when they are less than 16 KB apart.
  - The dirty ranges are uploaded right before anything on the GPU reads the buffer: draws, buffer copies, `texBuffer`, pixel transfers with an unpack buffer, readbacks, `glFinish`, and fast terrain's submit. The upload goes by buffer id (`subDataId`), so it changes no game binding.
- **Fewer WebGL calls.** Crossing into JavaScript is cheap (well under a microsecond); each WebGL call costs about 5–10 µs. So "batching" is done by dropping calls rather than by a command buffer.
  - `GL33C` caches the state it has set and skips calls that would not change it. That covers: caps; blend, depth, colour mask, polygon offset, scissor, viewport and clear values; pixel store; program; VAO; framebuffers; texture and sampler bindings per unit; texture parameters per texture; uniform buffer ranges (indices below 20); and `glUniform1i` values.
  - Buffer bindings other than the element array are lazy: they reach WebGL only when a call uses that target.
  - Deleted objects drop out of the caches. Fast terrain restores what it changes.
- **Byte transfer.** `WebGl.stage` packs 8 bytes into each crossing (the bits of a double) instead of 4. A startup self-test with NaN-heavy data must come through byte for byte, or the old 4-byte path is used.
  - The progress log shows `gl:stage=f64` or `gl:stage=int (...)`.
  - `?mcweb_stage=int` forces the old path. Readbacks (`unstage`) are still 4 bytes per crossing.
- **Error checks.** After the first 4000 draws, `glGetError` returns errors collected between frames, every 2 s. Each synchronous check cost about 0.6 ms. Errors are still logged and shown on screen, just later. `?mcweb_gldebug=1` keeps every check synchronous.
- **Base vertex (host).** Some indexed triangle draws have an element buffer holding vanilla's quad pattern (0,1,2,2,3,0…) and a base vertex that is a multiple of 4. Those now draw from a page-owned 32-bit quad-pattern index buffer, at an offset, instead of re-pointing every vertex attribute for the base vertex. Fast terrain uses the same pattern buffer.
- **Smaller host changes.**
  - A buffer with one WebGL copy is written through its own target.
  - Uniform location ids are stable per program and name.
  - The `?mcweb_perf=1` HUD lists the top 10 host calls.
- **Fast terrain.**
  - Leaves and glass (non-solid-render unit cubes in the SOLID or CUTOUT layer) now take the fast path.
  - With the Leaves option on Fast, leaves are drawn opaque, as vanilla's `ModelBlockRenderer.forceOpaque` does. Leaf-to-leaf culling comes from `LeavesBlock.skipRendering`, reached through `Block.shouldRenderFace`.
  - Far sections are evicted every 5 s at render distance + 2 (it was every 600 frames at + 4).
- **Checked**:
  - `javac` of the changed Java files passes, and `node --check` passes on both hosts.
  - Tests are 67/70, the same 3 known failures.
  - **Build 9**: `build.ps1` succeeded (image `c73625b0...`), and the site is staged.
  - **Game file**: `mcweb-game-5cfde4a8-c73625b0.mcweb`.
  - Not run in a browser by me.

## Round 9: chunk loading and touchpad mode (2026-10-17, build 10)
Build 9 on the Chromebook: 20 fps on a normal world, 30 fps on a superflat. Chunks loaded too slowly, both new terrain and terrain already visited. The user asked for no more stat rounds, so this round was not measured on the device first. Every change below targets a cause found by reading the code.
- **Meshing on weak devices (`BrowserMeshPaceExecutor`).** The interactive pace only meshes in frames with slack, and a Chromebook frame never has any. Only the 50 ms deferral let a section through, about one every other frame. Weak devices now mesh for 9 ms every frame that has work, and 15 ms while 12 or more sections wait. Any `?mcweb_mesh_*` parameter restores the interactive pace.
- **Cheaper section compiles (`BrowserFastTerrain`).**
  - The light in front of a face is read once per cell of the capture, not once per face.
  - When every non-air block in a section went to the fast path, vanilla's 4096-block loop is skipped. The build swaps `BlockPos.betweenClosed` in `SectionCompiler.compile` for `BrowserFastTerrain.blocks` (counter `FastTerrainLoop`). That method marks the visibility graph's opaque cells itself and returns an empty iterable. The progress log shows `fastterrain:loop-skipped=N`.
- **One draw per chunk layer (`webgl2-host.js`).** With `WEBGL_multi_draw`, a layer whose sections all have the quad-pattern shape is drawn with one `multiDrawElementsWEBGL` call. Before, it took one `drawElements` per section. Without the extension it falls back to the old loop.
- **Chunk sending (`BrowserChunkReceive`).** The client asks the server for as many chunks per tick as fit in 7 ms of its measured chunk-packet time. On a weak device that came to one or two chunks a tick, even for terrain the server already had. Weak devices now aim for 12 ms (counter `ChunkBatchTarget`, in `ChunkBatchSizeCalculator.getDesiredChunksPerTick`).
- **Generation time (`BrowserIntegratedServerCompat`).** On a weak device (Worker-side check: 4 or fewer cores, or 4 GB or less) an overrunning pump guarantees generation 25 ms instead of 15. The world runs a little under 20 TPS while terrain generates.
- **Generate-ahead (`BrowserIntegratedServerCompat.generateAhead`).**
  - Runs once the whole view is delivered and no generation, lighting or chunk task is queued.
  - Each pass gives one more chunk a `PLAYER_SPAWN` ticket at FULL (radius 0). Candidates sit up to 2 rings past the view distance. Nearest come first, the side the player faces before the sides, and chunks behind the player are skipped.
  - At most 2 are in flight. Each chunk is ticketed once per level and session. The ticket is not persisted and expires a second after the chunk loads, then vanilla unloads and saves the chunk.
  - The heartbeat shows `ahead=ticketed/inFlight`. `?mcweb_gen_ahead=0` turns it off.
- **Touchpad mode (site checkbox, `webgpu-host.js`).**
  - The box is under PLAY, remembered per browser. On ChromeOS a hint suggests it until the box is first changed.
  - While the game holds the cursor, the R key is the right mouse button (R is unbound in vanilla 26.2). A tap of R places or uses; holding it eats, draws a bow or blocks.
  - Touchpad clicks stay left-click, so attacking is unchanged. Screens and the inventory get ordinary clicks.
  - The first version turned a quick tap into a right-click and needed press-and-hold for left-click. The user found attacking awkward, so that was removed (JS and page only, restaged; no rebuild).
- **Not done.**
  - Plants and other non-cube blocks on the fast path: the 16-byte vertex has integer positions only.
  - `-O2`: not attempted, because of the WasmGC function-size risk.
  - "Generate Structures" off is a world-creation choice. It makes generation cheaper but is left to the player.
- **Checked**:
  - `javac` of the changed Java files passes, and `node --check` passes on every `web/dev` script.
  - Tests are 67/70, the same 3 known failures.
  - **Build 10**: `build.ps1` succeeded (12 min 31 s, image `857e4f3d...`).
    - Both new patches are in the transformed jar: `getDesiredChunksPerTick` calls `BrowserChunkReceive.targetNanos`, and `SectionCompiler.compile` calls `BrowserFastTerrain.blocks` with the VisGraph local (slot 8).
    - The site is staged.
  - **Game file**: `mcweb-game-9ef27659-857e4f3d.mcweb`.
    - It holds only the wasm runtime and audio. The host scripts (multi-draw, touchpad mode) and the page change come with the site (`dist/site`), so the hosted site must be updated too.
  - Not run in a browser by me.

## Round 10: plants on the fast path, -O2 tried (2026-10-17, build 12)
Chunks still loaded "FOREVER" on the Chromebook. The user picked two of the remaining options: draw plants and other small blocks on the fast path, and a higher compiler optimization level. Build 10 is backed up in `..\mcweb-backups\build10-2026-10-17\` (site, sources, game file, README with rollback steps).
- **Every SOLID/CUTOUT model on the fast path (`BrowserFastTerrain`, `webgl2-host.js`).**
  - Before, only plain cubes (and leaves and glass) went to the page. Everything else (grass, flowers, ferns, crops, slabs, stairs, fences, rails, torches...) went through vanilla's tessellation, which is slow under WasmGC. That is most of what a normal world's surface has, which is why superflat ran faster.
  - Now any model block goes, except: translucent quads, block entities, blocks holding a fluid (waterlogged), quads further than one block outside their cell, and models mixing tint indices. Those keep vanilla's path.
  - Vanilla's flat-lighting rules are copied. Culled quads light from the neighbour they face. An unculled quad lights from that neighbour when it lies flat on the block's boundary, and also when it is flat inside the block and the block's collision shape is full. Otherwise it uses the block's own cell (`BlockModelLighter.prepareQuadShape`).
  - Random offsets (`state.getOffset`, flowers and grass) and multipart models (fences, walls: up to 32 parts) are supported. Each part is its own record.
  - New wire format: a model now has 7 quad lists (6 cull faces plus unculled), with real corner positions in 1/1024 block. A record gains two optional ints (own light, full-collision flag, offset).
  - New vertex: 20 bytes (`u16 x, y, z` in 1/1024 block with a 16-block bias, `u16 light | cutout << 8`, `f32 u, v`, `rgba8`). It was 16 bytes.
  - `tests/fast-terrain-mesher.test.mjs` extracts the page mesher from `webgl2-host.js` and checks cube faces, culling, an offset tinted cross plant, the light-mode rule and mixed record lengths.
- **-O2: built, measured, not adopted (`build.gradle`, `graalOptimizationLevel`).**
  - The image was -O1 because -O2 once made a wasm function past V8's 7,654,321-byte limit. -O2 inlined the whole single-caller frame/tick chain into one function.
  - The chain is now cut with `-H:NeverInline` at the per-frame and per-tick entry points (`BrowserFramePump.frame`, `Minecraft.runTick`/`tick`, `GameRenderer.render`/`renderLevel`, `LevelRenderer.renderLevel`, the server pump and `MinecraftServer.tickServer`/`tickChildren`, `ServerLevel.tick`). These are applied only for levels above 1.
  - **Build 11** (-O2, build 10's Java) succeeded in 17 min (12.5 for -O1). The compile stage took 45.6 s against 22.9 s. 281,041 functions, 58.3 MiB of code (-O1: 281,037, 58.0 MiB). The largest function is 2.16 MB (the image-heap fillers, as in -O1).
  - **Browser A/B on the PC** (separate CDP Chrome, fresh profile per run, no CPU throttling, `?mcweb_gl=webgl2&mcweb_lowend=1&mcweb_fastterrain=0&mcweb_seed=12345&mcweb_gamemode=creative`, 2560x1440 fullscreen, the same `.wasm` loader):

    | | -O1 (build 10) | -O2 (build 11) |
    |---|---|---|
    | PLAY to menu music | 12.7 s | 12.8 s |
    | Create to in world | 20.3 / 20.5 s | 20.3 s |
    | Server pump busy during the load | 17.2 / 17.5 s | 17.2 s |
    | Walk 30 s (vsync, 144 Hz) | 137-138 fps, 0 frames > 100 ms | 138 fps, 0 frames > 100 ms |
    | Main-thread script per frame (walking, `Performance.getMetrics`) | 3.06 / 3.08 ms | 3.15 / 3.13 ms |

    The world load is paced by ticks and budgets on this PC, so it cannot separate the two. The per-frame script time can, and -O2 is not faster (about 2% slower, near noise). The server's own speed was not measured: its heartbeat is dropped as chatty and `?mcweb_log_all` does not reach the Worker (below).
  - Default is back to **-O1**. `-PgraalOptimizationLevel=2` builds the working -O2 image.
  - `tools/wasm-function-sizes.mjs` lists the largest functions of a built `.wasm` and exits 1 if any is over the limit.
- **Found: the server Worker never sees the page's query.** It is started as `server-worker.js?v=...`, and its `@JS` checks read `globalThis.location.search` of the Worker. So `?mcweb_gen_ahead=0`, `?mcweb_lowend=1/0` and `?mcweb_log_all` do nothing on the server side. The low-end check still works on the Chromebook through its fallback (2 cores). Not fixed this round: it needs the page to hand its query to the Worker.
- **Checked**:
  - `javac` of the changed Java files passes; `node --check` passes on every `web/dev` script; tests are 72/75 (the 3 known failures; 5 new mesher tests pass).
  - **Build 12** (-O1, plants on the fast path): `build.ps1` succeeded (15 min 38 s). 281,051 functions, 58.0 MiB of code, largest 2.17 MB. Game file `mcweb-game-9ef27659-e297e317.mcweb`; `dist/site` restaged (the page mesher changed, so the hosted site must be updated together with the game file).
  - **Browser, this PC** (same harness as the -O2 A/B, seed 2: a river in an oak/birch forest with grass, tall grass and leaf litter; creative flight, sprinting 25 s after a 6 s climb):

    | | Build 10 fast terrain | Build 12 fast terrain | Build 12, `?mcweb_fastterrain=0` |
    |---|---|---|---|
    | Create to in world | 27.4 s | 18.2 s | 27.4 s |
    | Main-thread script per frame, flying | 2.32 ms | 2.12 ms | 2.32 ms |
    | Longest frame, flying | 21 ms | 21 ms | 49 ms |
    | Fast-terrain quads drawn | 44k | 65k | - |

    No console errors. Screenshots at the same moment with the fast path on and off match: grass tufts, tall grass (tint, cutout, random offsets), leaf litter, trees and water.
  - Test pitfall: `tools/dev-server.mjs` serves `/dev/*.js` from `web/`, not from `build/web-graal` (only `graal/` and audio come from there). Running an older `.wasm` against the current `web/dev/webgl2-host.js` makes fast terrain disable itself ("unknown message 153 at 138"), which is a mismatched test, not a bug.

## Round 11: ready-made worlds, empty-structure fix (2026-10-17, build 13)
- **Ten ready-made worlds on the site (`worlds/`, `web/dev/dev.js`, `web/site.css`).**
  - The launcher lists `worlds/worlds.json` as cards: name, size, seed (famous seeds only) and a description. Each card has "Add to my worlds" (imports the zip into the browser's saves) and a plain download link. The zips are 26.2 Java layout, so they also open in Java Edition 26.2. Players can still import their own zips.
  - Worlds are Survival, commands on, 32x32 full chunks around the spawn (512x512 blocks). 48x48 was tried first; its first zip was 34.2 MB, so all ten use 32x32 (7-14 MB each, about 100 MB together).
  - | File | Seed | Spawn |
    |---|---|---|
    | ancient-city-below | 7980363013909395816 | 194 151 -7, snow in frozen peaks; ancient city start at 248 40 |
    | pale-garden-mansion | 6942819957569141 | 132 120 168 |
    | ice-spike-village | 105849523 | 0 66 0 |
    | frozen-cherry-valley | -5592633653095784779 | -780 128 1376 |
    | snowy-mountain-island | -3149142039438819319 | -244 72 15 (the source's own coordinates; ocean monument) |
    | jungle-desert-oasis | -640074097040031353 | -3 65 3 (jungle temple at 0 32) |
    | mesa-island-village | -3137932460246144489 | 0 111 1 (village at 0 0) |
    | twin-islands | 7850875 | 96 111 176 |
    | swamp-edge | -1938254521409696635 (random) | -26 63 13 |
    | savanna-river | 3744749925087808682 (random) | 0 68 0 |
  - Seeds found online were checked in 26.2 before use. These held. These did not (worldgen changed since the seed was posted): Mansion Crossroads, Dark Tower, Crater Lake, Not-so-deserted Island (its village is 4,967 blocks away), Badlands Lake (partly).
  - Tools:
    - `tools/browser-bench/world-pregen.mjs`: creates a world by seed in a CDP Chrome, forceloads the square (max 256 chunks per `/forceload`; forcing 28x28 leaves 32x32 full chunks), waits until no chunk is missing, picks a safe spawn (or `--spawn X,Z`) and saves. One fresh Chrome per world: several reloads in one tab ended in a CDP "Internal error".
    - `tools/browser-bench/game-session.mjs`: the shared harness (boot, windowed PLAY, typed commands, `holds()` via a playsound counter, import).
    - `tools/world-info.mjs`: reads a world zip (seed, spawn, ground under the player, biome shares, structure starts). `withSpawn` writes the spawn, `Data.GameType` 0 and `--name`.
    - `tools/worlds-manifest.mjs`: writes `worlds/worlds.json` from `worlds/sources.json`. It refuses a zip whose seed does not match, or whose spawn is unsafe or not Survival. The descriptions are made from the chunks, so they match what the player finds.
  - The dev server serves `/worlds/` from the project's `worlds/` folder. `tools/stage-site.mjs` copies only `worlds.json` and the zips it lists, and fails on a stale size. On the site the zips are stored as `.bin` (2026-10-18): Cloudflare Pages drag-and-drop takes "a zip file or a folder", and a folder with .zip files inside failed to upload. The staged `worlds.json` names the `.bin` files with `download: "<id>.zip"`, so the download link still saves a `.zip`. Checked on a plain static server: 10 cards, `.bin` links saving as `.zip`, and "Add to my worlds" imports.
- **Fixed: every template structure was generated empty (build 13).**
  - Villages, outposts, mansions, ruined portals, trial chambers, ancient cities, igloos, shipwrecks and fossils had their structure starts and bounding boxes, but no blocks. Code-built structures (mineshafts, strongholds) were fine.
  - Cause: `StructureTemplateManager` reads the game's `.nbt` templates with `NbtIo.readCompressed(InputStream, NbtAccounter)`. That uses `GZIPInputStream`, which needs native zlib, which the image has no working copy of. The exception only reached the Worker console, which the CDP harness does not see (below).
  - Fix: `stb/Gzip.java` (header flags, inflate with the existing `Inflate`, CRC32 and length check) and `BrowserNbtIoCompat.readCompressed/parseCompressed(InputStream, ...)`. `build.gradle` patches both NbtIo methods (`patchedNbtPathCompression` 3 -> 5). The integrity pin in `tools/source-integrity.mjs` was updated.
  - Checked on the JVM: `Gzip.decompress` matches `GZIPInputStream` on all 1,212 `.nbt` templates of the client jar, and NbtIo reads every result.
  - Checked in the game: village bells, the ancient city's reinforced deepslate, the jungle temple and the mesa village are there.
  - **Worlds made before build 13 have empty structures in every chunk already generated.** New chunks are fine.
  - Still broken: `NbtIo.writeCompressed(OutputStream)` (saving with a structure block).
- **Fixed: a world imported while the game runs was lost on reload (`web/dev/persistent-storage.js`).** The game reads its world list only at boot, and `BrowserPersistentStorage.syncDeletedWorlds()` deletes every stored world it has no folder for. So an import made from the launcher after PLAY was deleted again before the reload that would show it. `storeImportedWorld` now marks such a world, and `deleteWorld` keeps marked worlds until the next page load. `tests/persistent-storage.test.mjs` covers it.
- **Found, not fixed:**
  - The port always spawns a new player at 0 0; in an ocean that drowns a Survival player. The ready-made worlds avoid it with a saved player position.
  - The pause menu does not pause the integrated server.
  - Console output of the server Worker is invisible to the CDP harness. That is why the structure bug went unseen.
- **Checked**:
  - Build 13 `build.ps1` succeeded. `dist/site` is restaged with the worlds, and the game file is re-exported (`mcweb-game-9ef27659-6b11b512.mcweb`, 389 MB). Build 12 and its site are in `..\mcweb-backups\build12-2026-10-17` (README.txt has the rollback).
  - Tests are 86/89: the 3 known POSIX failures. The world-files and persistent-storage tests pass.
  - Browser, this PC:
    - Card test on Ancient City Below: 10 cards; the download link is 200 `application/zip`; "Added..."; Survival, alive, reinforced deepslate at 229 -35 32; no console errors.
    - Ice Spike Village: bell at 5 67 -9; the screenshot shows the village and an iron golem.
    - A Java-style zip (zlib chunks, gzipped `.dat`) imports with its blocks intact.
    - The import-then-reload test passes.
  - The zips were checked against the Java 26.2 format only. They were not opened in a real Java client.

## Round 12: optimization pass (2026-10-18, build 14)
The user asked for as many optimizations as possible, with no more measuring. Build 13 is backed up in `..\mcweb-backups\build13-2026-10-18\` (game file, site, sources, rollback README).
- **Perlin noise (`synth/BrowserNoise`).** `ImprovedNoise.noise`/`sampleAndLerp` and `PerlinNoise.getValue` go to inlined copies: a flat gradient table, no helper calls, and amplitudes in a `double[]`. This follows C2ME's c2me-opts-math (MIT). They were ~23% of the server Worker's self time.
- **Biome lookup (`biome/BrowserClimate`).** `Climate.RTree.search` walks a flattened copy of the tree, with the same order and strict comparisons as vanilla. The last-result slot is kept per tree (one thread per realm). This was ~10% of the Worker.
- **Strongholds (`BrowserRingPositions`).** The 128 ring biome searches no longer run on every world open (~26% of opening a world). Vanilla's loop and its `random.fork()` per stronghold are kept. Each search runs when a chunk within 10 chunks of its ring point is checked; a search moves a stronghold at most 7 chunks. A full iteration (`/locate`, eyes of ender) evaluates all of them.
- **Surface rules (`BrowserSurfaceRules`).** `SequenceRule.tryApply` iterates an array instead of allocating an iterator per call (after C2ME c2me-opts-allocs).
- **Main-loop drain.** `Minecraft.mcwebDrainMainLoop` calls `runAllTasks()` directly. The holder moved to `src/drain/java/net/minecraft/util/thread/`. The old version used reflection and threw two `NoSuchMethodException`s on every task and every frame. `InlineExecutorService` now calls it statically.
- **WebGL2 host (`webgl2-host.js`).**
  - GL state is tracked by wrapping its setters, so `ftDraw` no longer calls `getParameter` every frame.
  - Index data copied from a buffer of the other kind now uses a GPU element twin instead of a `getBufferSubData` readback every frame.
- **Checked:**
  - **JVM parity test**: the vanilla jar and the transformed jar were loaded side by side. 6,000,000 noise values were bit-identical, and 2,000,000 overworld biome lookups were identical, including box-edge ties.
  - **Build 14**: `build.ps1` succeeded (image `1aeb0b80...`). It has 281,113 functions; the largest is 2.18 MB.
  - **Terrain**: the Ice Spike Village seed was pregenerated (12x12 chunks) and compared block for block with build 13's 32x32 world. Biomes were identical. There were no stone/air (terrain shape or cave) differences. Every remaining difference came from generation order or ticks: overlapping ore blobs, ice spikes on snow, flowing water and lava, falling sand, grass spread.
  - **Browser smoke test (PC)**: fast terrain was on (126 sections) with 0 console errors, and terrain, entities, the HUD and the hand render.
- **Game file**: `mcweb-game-9ef27659-1aeb0b80.mcweb`. The site was restaged and deployed with Wrangler; only `webgl2-host.js` changed.

## Round 13: compiled terrain density, bulk transfers, staging upload fix (2026-10-18, build 16)
- **Pre-compiled density functions (`levelgen/BrowserDensityCode`, generated by `tools/dfc/BrowserDensityGen.java`).** The overworld noise router is compiled ahead of time into plain Java: 45 regions, 32 of them compiled, 470 tokens. `NoiseChunk.<init>` walks its wrapped router (`BrowserDensityWalker`). If the walk matches the generated tables exactly, it swaps in `BrowserCompiledDensity`; otherwise it keeps vanilla (`density:compiled=off`), for example for blended or modded routers. Splines, markers' caches, blending and unknown nodes stay ordinary calls.
- **Bulk JS<->Wasm transfers.** The runtime has no bulk copy, and every array read is one JS->Wasm call per element. Staging (`WebGl.stage`/`stageInts`), fast-terrain records and Worker->page packets now go through a Wasm->JS import with 32 int arguments (128 bytes per call). `?mcweb_stage=f64|int` selects the old paths.
- **Staging upload volume.** `GlBuffer$Direct.map` maps the whole buffer, and its closer flushes the whole buffer explicitly. As a result, `StagedVertexBuffer` uploaded three full 256 KB pool buffers every frame. A build patch now reports each handed-out slice to `GL33C.mcwebNoteMappedSlice`. Flush and unmap are clipped to the union of those slices; nothing else can be written through the mapping.
- **Measured (PC):**
  - **JVM density parity**: 12,731,392 values were identical over 64 chunk runs (4 seeds; interpolated densities, block states, climate, surface level).
  - **Staged bytes per frame**: 844 KB -> 73 KB.
  - **Main-thread profile**: `PureTransformer.compute` in the Worker fell from 1.3% to 0.1%; mesh capture is only ~1.4% of the main thread, so it was not moved off the main thread.
  - **Build 16**: built (image `4f70d6bd...`). Smoke test OK with 0 console errors and 126 fast-terrain sections drawn.
- **Game file**: `mcweb-game-2c59addd-4f70d6bd.mcweb`. Site restaged and deployed.

## Round 14: chunk-load latency (2026-10-18, build 17)
The Chromebook ran at 30 FPS on build 16, but new chunks took a long time to appear. One PC measurement settled the question: teleporting into fresh terrain at the weak-device settings (render and simulation distance 5) took ~20 s to fill, even on this fast PC. The server Worker spent ~70% of its time generating chunks; noise was 29%, surface 20%, features 8% and biomes 7%. Lighting was only 1.2% (`ThreadedLevelLightEngine.runUpdate`). The page's main thread was 75% idle, and section meshing was 0.3%. So the limit is how many chunks the server generates and how fast; client meshing, chunk sending and lighting are not the limit. A lighting-engine port (ScalableLux) would gain at most ~1% and was not done.
- **Simulation distance 3.** The server fully generates everything within the simulation distance. Vanilla's minimum of 5 therefore kept generation at 11x11 chunks, whatever the render distance was (a render distance of 2 did not help). The build patches `Options` so the slider reaches 2 (vanilla's own debug range). Weak-device defaults are now render 3 and simulation 3, applied once to existing installs (`mcweb-options-v3.txt`). That is about half the chunks to generate per area.
- **Generation share while terrain is missing (weak devices).** While the player's view is incomplete, generation gets at least 40 ms of each pump instead of 25 ms. The world runs at roughly 12-15 TPS meanwhile, and returns to 20 TPS once the view is delivered. The tick margin left before the next pump is now 1 ms instead of 3 ms (less idle time).
- **Banner.** The informational "a buffer is used for both index and vertex data" note goes to the console only. Real GL errors still show on screen.
- **Not changed, by measurement:** client meshing and chunk sending. The client keeps up (75% idle on the PC), and vanilla's chunk batch rate is far above the generation rate.
- **Not verified:** at the user's request, no browser test was run for build 17. It was compiled and built only. None of the changes touch terrain generation math.

## Round 15: on-device stats, build 17 floor reverted (2026-10-18, build 18)
- **Reverted:** build 17's 40 ms generation floor during catch-up. On the Chromebook, chunks showed up later: chunks are sent from server ticks, and the floor cut the tick rate. The tick margin is back to 3 ms. The distance-3 defaults stay.
- **Tunable on the device:** `?mcweb_gen_floor=MS` sets the minimum generation time per pump while generation is queued (default 25 on weak devices, 15 otherwise). `?mcweb_gen_margin=MS` sets how far short of the next tick generation stops (default 3).
- **Stats overlay:** `?mcweb_stats=1` turns it on and remembers it; `=0` turns it off. Once a second it shows:
  - FPS;
  - server TPS and average tick time, and the share of server time spent generating;
  - view delivered/tracked, the current fill stretch, and how long the last fill took;
  - the generation queue, chunk tasks and mesh queue.
- **Chunk test:** the overlay's "Chunk test" button asks the server to bring a fresh 5x5 area to FULL, about 320 chunks away (the player stays put). It reports the seconds and the generation milliseconds. It uses a `PLAYER_LOADING` ticket, which loads the chunks without ticking them and is not saved with the world; the ticket is removed when the test ends.
- **Not verified in a browser** (the user asked for no tests on the PC). It was compiled and built only.

## Round 16: safe spawn, server TPS, fill FPS cap (2026-10-18, build 19 — built + deployed, game file mcweb-game-30393e92-985f7263.mcweb)
- **Safe spawn.** `browserInitialSpawn` returned 0,80,0 for every world, ignoring the land-biased chunk vanilla's climate sampler had picked. That is why worlds kept starting in the ocean. It now searches outward from that chunk on a 16-block grid using only the biome source. It skips ocean, deep ocean, river and beach biomes, and requires a surface above sea level whose top block is not a fluid. It tries at most 64 columns, then falls back to the old point. `?mcweb_safe_spawn=0` restores the old behavior.
- **Chunk-task floor.** When the server runs behind 20 TPS, every tick is overdue: the post-tick drain gets no time, the between-tick drain never runs, and the worldgen floor only runs while generation is queued. So chunk promotion and sends starved (view stuck at 39/49 with 92 chunk tasks and nothing generating). Every scheduled pump now ends with a fresh 8 ms task slice (6 ms off weak devices), followed by a chunk-send reconcile and a flush. `?mcweb_task_floor=MS`; 0 turns it off.
- **Spawn throttle.** `ServerChunkCache.tickSpawningChunk` now calls `BrowserIntegratedServerCompat.spawnForChunkThrottled` (a build.gradle call-site swap, counter `patchedSpawnThrottle`). On weak devices natural spawning runs every 2nd tick; caps and rules are unchanged. `?mcweb_spawn_every=N`; 1 means every tick.
- **Biome lookup cache.** `BiomeManager.getBiome` calls `BrowserBiomeFiddle.distance` instead of `getFiddledDistance` (call-site swap, counter `patchedBiomeFiddle`). It caches each corner's three fiddle offsets (4096-entry direct-mapped cache), so neighbouring lookups skip the nine LCG steps per corner. It is bit-identical: 0 mismatches in 2M random JVM samples against vanilla. That cost was 8.8% of server time in the PC profile, and it also feeds surface building and the client's biome blending.
- **Lithium temperature_cache port.** `Biome.getTemperature` now calls `getHeightAdjustedTemperature` directly instead of going through a ThreadLocal LRU map (counter `patchedTemperatureDirect`). The results are the same. The cache is hit by snow/ice features, surface temperature rules and precipitation.
- **C2ME opts-allocs ports.** `OreFeature.doPlace` reuses a cleared BitSet per size (`BrowserAllocs.oreBitSet`, counter `patchedOreBitSet`). `new CompoundTag()` is backed by fastutil `Object2ObjectOpenHashMap` instead of HashMap (counter `patchedCompoundMap`, 2 instructions); equals, hashCode and SNBT were checked on the JVM.
- **Lithium alloc.enum_values, widened.** 68 read-only `Direction.values()` sites (for-each sources, length reads, index reads, and only when the temp slot is never stored again or passed on) read the shared `BrowserEnums.DIRECTIONS` instead of cloning. That includes `LeavesBlock.updateDistance`. The counter `patchedDirectionValues` must be ≥10; the 68 was counted on the JVM with the same matcher.
- **ProtoChunk heightmap tail.** In `ProtoChunk.setBlockState`, everything from `getPersistedStatus()` up to the final return (two EnumSet iterator walks over `heightmapsAfter()` per worldgen block write) is replaced by `BrowserProtoChunkHeightmaps.update` (package `net.minecraft.world.level.chunk`, for the protected `heightmaps`). It runs the same loops in the same order over an array cached per status. That method's LocalVariableTable is dropped, because the collapsed ranges duplicate. Counter `patchedProtoHeightmaps`; it passes the JVM verifier in the scratchpad/asmv harness. This covers surface deepslate, carvers and features.
- **Worker pump without the 4 ms clamp.** The pump reschedules itself from inside its own callback, so once nesting passed 5 levels the browser clamped every `setTimeout(0)`, i.e. every pump while the server was behind, to at least 4 ms of idle. A zero delay now wakes through a MessageChannel, which isn't clamped and still queues behind pending port messages. `?mcweb_pump_channel=0` restores setTimeout.
- **Mob-cap census throttled with spawning.** `tickChunks` calls `createSpawnStateThrottled` (same args plus the chunk cache, pushed last). On the ticks where spawning is skipped it returns `getLastSpawnState()` instead of re-counting every entity. `patchedSpawnThrottle` is now 2.
- **Inbound packets 32 words per crossing.** The page hands queued packets to Java through the `mcweb.client.put32` export (128 bytes per call) instead of one `array.int.write` call per 4 bytes. `?mcweb_put32_in=0` falls back.
- **javac check:** every Java file edited this round compiles against `build/transformed/minecraft-26.2-browser-input.jar` plus the toolchain's svm-wasm/library-support jars (scratchpad/jc). The WasmExport with 33 int parameters is only checked by the image build.
- **Eager re-save cooldown 30 s on weak devices.** ChunkMap.saveChunkIfNeeded's 10 s constant now comes from `eagerSaveCooldownMillis()` (counter `patchedSaveCooldown`). Unload, autosave flush and quit saves are unchanged. `?mcweb_save_cooldown=SECONDS`.
- **60 FPS on weak devices (user request).** Vsync snapped every frame slower than 16.7 ms to 30 FPS. Low-end installs now get vsync off with a 60 limit: on first launch, or once via the `mcweb-fps60-v1.txt` marker for existing installs (other settings untouched). The 24 FPS fill cap stays on, at the user's request.
- **PlacedFeature without Streams.** `placeWithContext`'s body calls `BrowserPlacedFeature.place`: nested forEach over the modifiers instead of a `Stream.of(origin).flatMap(...)` chain. That gives the same depth-first visiting and random order as flatMap's forEach push (counter `patchedPlacedFeature`).
- **Random tick picks without allocation** (Lithium alloc.chunk_random). `ServerLevel.tickChunk` gets its per-section random positions from `net.minecraft.world.level.BrowserRandomTickPos.pick`: the same LCG on `randValue`, written into one reused MutableBlockPos. The two `randomTick` calls get `pos.immutable()`. The precipitation pick is unchanged. Counter `patchedRandomTickPos` = 3. JVM harness: ServerLevel verifies; 0/200000 mismatches vs `getBlockRandomPos`.
- **Inline build height** (Lithium world.inline_height, widened). Level, ChunkAccess and WorldGenRegion cache minY/height in fields when they are constructed (their sources are final). They answer all 13 LevelHeightAccessor methods (bounds checks, section index, max Y, section counts) through `BrowserHeights`, without the interface → dimensionType() → Holder chain. Counter `patchedInlineHeight` = 3. Harness: 0/50478 mismatches vs vanilla defaults over six height layouts.
- **Suffocation check without streams** (Lithium entity.fast_suffocation_check). `Entity.isInWall` → `BrowserEntityChecks.isInWall`: same floored bounds, same betweenClosed cursor order, AABB built only when a suffocating block is hit (`patchedWallCheck` = 1).
- **Entity tracking without per-entity allocations.** `ChunkMap.tick` reuses the tracked SectionPos when unchanged and packs the chunk key straight from it, with no ChunkPos (`patchedTrackingSection` = 2).
- **GoalSelector without iterators.** `goalContainsAnyFlags` and `goalCanBeReplacedForAllFlags` loop the flags in ordinal order (EnumSet order). Lock cleanup replaces `entrySet().removeIf` (`BrowserGoals`, `patchedGoalFlags` = 3).
- **AttributeMap.getInstance** does a plain get before computeIfAbsent, so a hit no longer allocates the capturing lambda (`patchedAttributeLookup` = 1).
- These pre-passes were verified by running the real build.gradle Groovy code against the vanilla classes (all counters hit), then JVM-linking every patched class after Bootstrap.
- **Build note: `-H:WasmComments=NONE`.** The first build-19 attempt failed in wasm-as.exe with "expected end of module" at byte 2^30-1 of a 2.42 GB .wat (it read only the first 1 GiB). Earlier .wat files stayed under 2 GiB. The node-id comments were 26% of the text, so they are now off, and the .wat is 1.74 GB. If it ever grows past 2 GiB again, the next lever is stripping indentation (39%) in a wasm-as wrapper. Build 19 then built in 7m55s, and the image sha256 starts 985f7263. Deployed 2026-10-18; not yet run in a browser.
- **Shared enum arrays widened.** Besides Direction: Direction.Axis, EquipmentSlot (checked per living entity per tick), MobCategory and Heightmap.Types, with one holder class each (`BrowserEnums$Directions` etc.). 83 read-only sites were counted on the JVM.
- **NBT loader map.** `CompoundTag$1.loadCompound` gets its map from `BrowserAllocs.newTagMap()` (fastutil), and its stack-map frames are retyped HashMap→Map. The build fails if any HashMap-only call remains. `patchedCompoundMap` is now 3. Write→read round trip checked on the JVM.
- **Skipped:** Lithium combined_heightmap_update, which only helps when a column's top block is removed.
- **Skipped Lithium ports:** most of the rest targets JIT inlining/devirtualization, which AOT already does. The tick scheduler's cost is executing the ticks, not the queue.
- **Mod sources reviewed (2026-10-18).** Read only, never built, kept in the scratchpad: Lithium 26.2 branch and C2ME preview/26.2.0. Already covered by earlier builds: surface-rule arrays (C2ME allocs), PalettedContainer no-locking (Lithium), fast ImprovedNoise/Perlin (C2ME math), compiled density (our DFC). Mixins can't be applied at runtime in an AOT WasmGC image; the useful ones are ported as build-time ASM patches. Ports that still look worth doing: Lithium `world.tick_scheduler` and C2ME `aquifer`.
- The tick breakdown was dropped at the user's request. The build.gradle hash was updated.
- **Fill FPS cap.** On weak devices, while the server reports missing chunks, the frame rate can be capped (now off by default; see the 60 FPS item below) so the server Worker gets more CPU. `?mcweb_fill_fps=N` sets the cap; 0 turns it off.
- **Chromebook readings on build 18:** view stalled at 39-41/49, chunk tasks 24-92, TPS ≤13 (5-10 while walking), and the chunk test crept up to 12/25.

## Round 17: worldgen inner loops, exact ports (2026-10-18, build 20 — built + deployed, game file mcweb-game-30393e92-e1369cae.mcweb)
Chunk generation is the limit on the Chromebook (round 14 profile: noise 29%, surface 20%, features 8%, biomes 7%), so this round rewrites the hot worldgen loops. Every change is an exact port (same results, same order of writes and random draws), so there are no kill-switches. All of it is in the "Pre-pass (worldgen loops, exact ports)" and "Pre-pass (spawn lists)" blocks in build.gradle; the helpers sit in the vanilla packages so they can reach widened fields.
- **Aquifer rewrite** (`BrowserAquifer.computeSubstance`). Per-aquifer state lives in the added `mcweb$fast` field. The 12 nearest-anchor indices and their positions are cached per grid cell and loaded in vanilla's x→y→z order, with lazy `aquiferLocationCache` fill. The closest-3 insertion uses vanilla's `>=` tie order and skips anchors that can't place. `pressure()`'s barrier noise is memoized with a NaN sentinel, reset wherever vanilla creates its MutableDouble.
- **Beardifier** (`BrowserBeardifier.compute`). Pieces and junctions are flattened into int arrays (`mcweb$pieces` / `mcweb$junctions`). Terms that are exactly zero are skipped: NONE pieces; BURY when dx≥6, dz≥6 or |dy|≥12; ENCAPSULATE past 12; BEARD outside the [-12,11] kernel. The remaining terms are summed in vanilla order.
- **Noise interpolation loops** (`BrowserNoiseLoops`). `selectCellYZ`, `updateForY/X/Z` and `swapSlices` walk array snapshots of the interpolators and cell caches (re-snapshotted when the list size changes) instead of List iterators. The lerps are inlined.
- **doFill** (`BrowserNoiseFill.doFill`). Same loops and block writes. A column's heightmap updates stop once an opaque block (per heightmap) has been passed, because vanilla's update returns at its first check from then on. The default block and debug-void-terrain lookups are hoisted out of the loop, and the fluid test runs before the aquifer flag read. It polls the safepoint itself, so the chain's doFill safepoint patch now detects the swapped body and skips its own insert (`patchedNoiseFillSafepoint` still 1).
- **Surface build** (`BrowserSurfaceBuild.buildSurface`). Its column reads a per-column snapshot from endY-1 up to the column height (taken after the eroded-badlands extension). It reads ProtoChunk sections directly, falling back to `getBlockState` for any other chunk class.
- **Spawn lists** (`BrowserSpawnLists`). NaturalSpawner's mob pick and the position check that follows it share one `mobsAt` result. It is keyed on level, structure manager, generator, category and position, used only when the check passes no biome, and cleared on every check.
- **WeightedList.contains**: an indexed loop with an identity test before equals (`BrowserWeighted`).
- **Counters:** `patchedWorldgenLoops` = 12, `patchedSpawnLists` = 3.
- **Verification (JVM, vanilla vs patched class loaders, scratchpad/p20):**
  - Density + aquifer: 49,934,976 values identical over 168 chunk runs (14 chunks × 6 seeds × 2 paths), including the fluid-update flags.
  - Beardifier: 16,000,000 values identical (3,393,090 non-zero).
  - Real doFill + buildSurface: 120 chunks, 11,858,040 values identical (block ids, heightmaps, post-processing marks; 16 eroded-badlands and 176 frozen-ocean columns). JVM time went from 4123 ms to 3435 ms.
  - Every patched class verifies and initializes (scratchpad/h20).
  - The real build.gradle Groovy ran against the vanilla classes: all counters hit, and the NoiseChunk, aquifer and noise-generator chain branches still apply on top of the swapped bodies. build.gradle parses, and the integrity hash was updated.
- **Not done, and why:**
  - Lighting engine: not ported. Lighting was 1.2% of worker time in the round 14 profile, so a Starlight-style rewrite would be large for almost no gain.
  - Collision: Lithium's collide rewrite was not ported, because it can't be shown to be exact.
  - Upload diffing: dropped, because staged uploads have been 73 KB/frame since build 16.
- **Build 20:** built in 7m42s (image sha256 starts e1369cae; .wat 1.63 GiB, deleted afterwards). The transformed jar carries the swapped bodies. The game file is mcweb-game-30393e92-e1369cae.mcweb, and the build 19 file is the single rollback in mcweb-backups/build19-2026-10-18. Pages deploy 2026-10-18 (site unchanged, 0 new files). Not yet run in a browser.

## Round 18: idle fill, climate columns, surface rule plan (2026-10-18, build 21 — built + deployed, game file mcweb-game-30393e92-25da1384.mcweb)
The user said build 20 is "noticeably better" but chunks still load too slowly. The worker profile (build 15/16 era) showed 18% idle while generation was queued, biomes at 7% and surface rules as the largest part of surface's 20%.
- **Worldgen fills the rest of each tick period** (`BrowserIntegratedServerCompat.fillUntilNextTick`). After a tick, its catch-ups, the worldgen floor and the task floor, any time left before the next tick is due now runs queued generation, up to a 3 ms margin. The finished chunks are then promoted and their sends are queued and flushed. Ticks keep their 50 ms schedule. `?mcweb_gen_fill=MS` sets the margin; 0 turns it off.
- **Climate column cache** (`levelgen/BrowserClimateColumns`). Biome fill samples all six climate parameters at every quart (96 per column). Temperature and vegetation are `shifted_noise` with y_scale 0 and a constant shift_y, so vanilla recomputes the same value 96 times. A hook before `NoiseChunk.cachedClimateSampler`'s return gives those two a 64-entry cache keyed on the exact (blockX, blockZ). It applies only after a structural check of the router function proves it ignores y; anything else keeps vanilla's evaluation.
- **Surface rule plan** (`BrowserSurfaceBuild.Plan`). The overworld's top-level surface rule is a sequence of tests: bedrock-floor gradient, above preliminary surface, deepslate gradient. Below the surface band and outside the gradients' random bands, every test is a plain comparison on y. So deep stone gets null (y ≥ 8) or deepslate (y ≤ 0) without walking the rule tree. Every other case still runs the vanilla rule. The rule-source records are private nested classes, so a new pre-pass widens SurfaceRules' member-class entries (access flags only).
- **Counter:** `patchedWorldgen21` = 2 (SurfaceRules widening, climate hook).
- **Verification (JVM, scratchpad/p20, vanilla vs patched loaders):**
  - Surface: 120 chunks, 12,042,360 values identical. The probe now fills biomes through the noise chunk's own climate sampler, as `doCreateBiomes` does, and outputs every biome quart as well as blocks, heightmaps and post-processing marks.
  - Density + climate targets: 49,934,976 values identical.
  - Beardifier: 16,000,000 values identical.
  - The real build.gradle pre-passes ran on the vanilla NoiseChunk/SurfaceRules (CompiledDensity=9, Worldgen21=2), and the SurfaceRules$SequenceRule chain branch still finds its methods on the widened class.
  - javac is clean for all changed files. build.gradle parses, and the integrity hash was updated.
- Not measured on a device; the speed gain is expected, not shown.
- **Build 21:** built in 10m07s (image sha256 starts 25da1384; .wat 1.63 GiB, deleted). The game file is mcweb-game-30393e92-25da1384.mcweb, and build 20 is the single rollback in mcweb-backups/build20-2026-10-18. Pages deploy 2026-10-18. Not yet run in a browser.

## Round 19: deep surface writes, region chunk cache, entity fluid reads, fill margin, battery cap, placement streams, no spawn throttle (2026-10-18, build 22 — built + deployed, game file mcweb-game-d597f9de-4c4037ae.mcweb)
The user asked for more TPS and chunk-loading speed and said "we'll call it at build 22". No browser tests or profiling this round; every change is an exact port or a proven-equal shortcut.
- **Deep surface writes** (`BrowserSurfaceBuild.DeepWriter`). In the surface step, rule results that land at least 2 below both worldgen heightmaps (mostly deepslate) go straight to `LevelChunkSection.setBlockState`. `ProtoChunk.setBlockState` would do the same write, skip its light branch (the status is before INITIALIZE_LIGHT) and run two `Heightmap.update` calls that return at their first check (`y <= firstAvailable - 2`). It applies only to a plain ProtoChunk that is not upgrading, whose heightmaps are exactly OCEAN_FLOOR_WG + WORLD_SURFACE_WG and both primed. Air goes through the vanilla path, and so does any other case.
- **WorldGenRegion chunk cache** (`server/level/BrowserWorldGenRegion`). Features, carvers and structure pieces read blocks through the region, and each read resolved its chunk through `getChunk` (distance, dependency list, holder cache, status lookup). The `getBlockState`/`getFluidState` bodies are swapped for vanilla's own body plus a one-entry cache of the last (chunkX, chunkZ) → chunk. Within one region's step that lookup returns the same chunk. The write-zone warning still runs on every read; misses and errors go through vanilla's `getChunk`. The existing chain branch (getChunk throw-site diagnostics) still applies to the patched class.
- **Entity fluid reads** (`world/entity/BrowserFluidInteraction`). This is an exact port of `EntityFluidInteraction.update`, which runs for every entity every tick, with the same x/y/z loop and the same tracker updates. On ServerLevel or ClientLevel (the exact classes; neither overrides getFluidState, getChunk or getChunkAt), the box's fluid reads reuse the previous block's LevelChunk: valid-bounds check, then `getChunkAt` only when the chunk changes, then `LevelChunk.getFluidState`. This is the same sequence as `Level.getFluidState`. Other level types, and the height and flow reads, still go through the level.
- **More of each tick period for generation.** The idle-fill margin before the next tick is now 1 ms, down from 3 ms. `?mcweb_gen_fill=MS` still overrides it.
- **Battery: 30 FPS cap on battery (weak devices).** When the Battery Status API reports the device is not charging, frames are capped at 30. This also applies in menus, and the fill cap (24) still applies on top. It is polled every 32 frames. `?mcweb_battery_fps=N` sets the cap; 0 turns it off.
- **No mob-spawn throttling.** At the user's request, natural spawning runs every tick on all devices. The build 19 every-2nd-tick default on weak devices is off, and the fill-time throttle tried earlier in this round was removed. `?mcweb_spawn_every=N` still opts in.
- **Placement modifiers without per-position Streams** (`BrowserPlacedFeature.walk`, exact). Every placed feature in every chunk ran each modifier's `getPositions` Stream.
  - Filters (`PlacementFilter.getPositions` is final: `shouldPlace ? of(pos) : of()`) now call `shouldPlace` directly.
  - Count, NoiseBasedCount and NoiseThresholdCount, which inherit `IntStream.range(0, count).mapToObj(i -> origin)`, now loop `count` times.
  - InSquare draws x then z and recurses on one position.
  - HeightRange, Heightmap and RandomOffset (their fields are widened by a small pre-pass) build their one position the same way vanilla does.
  - The random draws and the visiting order are the same. Every other modifier still uses its Stream.
- **Structure lookups for spawning** (`world/level/BrowserStructureLookup`, exact). Every spawn attempt calls `StructureManager.getAllStructuresAt`.
  - Vanilla resolves that chunk at STRUCTURE_REFERENCES. That misses ServerChunkCache's status-keyed last-chunk cache, takes the future path, and evicts the FULL entries the spawner's block reads rely on.
  - On a ServerLevel's server thread, a chunk that is loaded at FULL now returns its own references map. The STRUCTURE_REFERENCES holder is the ImposterProtoChunk around that LevelChunk, which delegates `getAllReferences`, so the result is the same map.
  - Anything else takes vanilla's lookup.
  - `LevelReader.getNoiseBiome` (every `level.getBiome`, once per spawn attempt too) gets the same FULL-chunk fast path. It had the same cache misses at BIOMES. The imposter delegates `getNoiseBiome`, and no level class overrides the default method.
- **build.gradle:** a new pre-pass, "Pre-pass (build 22)". It widens `warnIfReadOutsideWriteZone`, adds the cache fields, swaps the two region read bodies, widens the EntityFluidInteraction/Tracker members it uses, and swaps `update(Entity, boolean)`. Counter `patchedBuild22` = 8 (also the placement field widening, the StructureManager swap and the LevelReader.getNoiseBiome swap).
- **Verification (JVM, scratchpad):**
  - The build.gradle pre-passes ran on the vanilla classes: Build22=3, Worldgen21=2, CompiledDensity=9, WorldgenLoops=6, InlineHeight=1.
  - javap confirms the body swaps.
  - javac is clean for all helpers.
  - The patched WorldGenRegion, EntityFluidInteraction, Tracker and all the helpers load, verify and initialize after Bootstrap.
  - The WorldGenRegion chain branch patches the class (patchedWorldGenRegion=1).
  - Surface parity, which exercises DeepWriter: 120 chunks, 12,042,360 values identical (blocks, every biome quart, heightmaps, post-processing). Patched 6061 ms vs vanilla 7353 ms.
  - Density: 49,934,976 values identical. Beardifier: 16,000,000 identical.
  - build.gradle parses, and the integrity hash was updated.
- **Not done:**
  - The pump, spawn, battery and placement changes compile (javac clean) but are not browser-tested (the user asked for no PC runs). Placement has no feature-parity run; it was checked by code comparison with the 26.2 modifiers.
  - The region cache and the fluid port have no runtime parity test; they are checked by code comparison with vanilla 26.2 plus the link check.
  - No device measurement.
  - Stopped when the 5-hour window reached ~93% (weekly ~94%). The user's weekly line was 96%.
- **Build 22:** built 2026-10-19 in 10m23s (image sha256 starts 4c4037ae; .wat 1.74 GB, deleted). All patch counters matched (`patchedBuild22` = 8). Game file mcweb-game-d597f9de-4c4037ae.mcweb; build 21 is the single rollback in mcweb-backups/build21-2026-10-18. Pages deploy https://34b2b782.mcweb-8ek.pages.dev (site files unchanged; the new code is in the game file). Not yet run in a browser.

## Round 20: stats overlay removed (2026-10-19, site only)
- At the user's request, the top-right FPS / server stats box and its "Chunk test" button are gone from `web/dev/webgpu-host.js`. The page also clears the old `mcweb_stats` localStorage opt-in, which is what made the box stick. `mcWebStats.filling()` (used by the loading FPS cap) is kept. Deployed https://65ebc050.mcweb-8ek.pages.dev; the game file is unchanged (the host JS is served by the site). The Java-side `chunk-test` command handler is still in the build 22 image but nothing can trigger it now; remove it on the next rebuild. Not browser-tested (no PC runs).

## Round 21 — friends system (site only, 2026-10-19)

- Site-only deploy 4ea4990b (no rebuild). Pages Function `functions/api/[[path]].js` + D1 `mcweb-friends`
  (binding DB, see `wrangler.toml`; schema in `friends/schema.sql`, already applied remotely).
- Deploy from the mcweb directory so `functions/` and `wrangler.toml` are picked up.
- Client `web/dev/friends.js` (script tag after lan-peer.js): permanent username + 64-hex account key in
  localStorage (server stores SHA-256 only), friend requests, statuses Joinable/Away/Do not join/Invisible,
  "last online X ago", avatars (128px webp data URL, ≤80 KB), DMs (3 s poll), presence sync every 15 s.
- Joinable + hosting a world auto-starts `mcWebLan.startHosting()` and publishes the code; Join fills
  `#lan-invite-code` and clicks `#lan-make-reply` on the start page.
- Verified: deployed API returns 401/400 correctly and queries D1. Not yet tested in a browser.
- Follow-ups (deploys 20308553 → 5272c11b): claimed username locks the start page player name; Friends
  hotkey (default P, rebindable) + message/request toasts; old JOIN A FRIEND / INVITE FRIENDS UI removed
  (Join calls mcWebLan.join + presses PLAY; hosting auto-starts when Joinable); auto-away (Joinable shows
  Away after 5/10/15 min idle, still joinable; D1 columns idle_since, left_site); online window 120 s +
  tab-close "leaving" sync; step 2 trimmed to LOAD GAME FILE; ready-made worlds removed from page + staging
  (world .zip import/export kept).

## Round 22 — friends v2 (site only, 2026-10-19, deploy 3c64eb6d)

Password accounts (PBKDF2, sessions table), block + request limits, in-your-world/kick, invites, typing/seen,
pictures/screenshots, edit/delete/reactions, parties, live push (worker `rt/` = mcweb-rt Durable Object, Pages binding RT).
D1 migration `friends/migrate-2.sql` applied. Page locked until a game file is loaded. Not browser-tested.

## Round 23 — saves + multiplayer (site only, 2026-10-21, deploy ab01a9ac)

- Saves only reached IndexedDB via the Worker snapshot (Save and Quit). Added web/dev/save-guard.js: storage.persist(),
  autosave (save-snapshot every 5 min while ticking, and on tab hide), Saving/Saved/Failed chip, beforeunload guard while
  a save is in flight. persistent-storage.js refuses game-sync deletes of a world saved <60 s ago.
- Matchmaking moved to our own relay: /api/relay -> mcweb-rt Hub (PeerJS protocol subset: OPEN/ID-TAKEN/forward/EXPIRE,
  HEARTBEAT auto-answered). lan-peer.js uses it first, PeerJS as fallback (host and joiner). More STUN servers.
- Join now connects first, then shows a PLAY prompt (booting while negotiating timed out). Relay tested end to end; game
  saving/joining not browser-tested.

## World storage v2 (2026-10-21, DEPLOYED as Pages 1006a6a9)
- `web/dev/persistent-storage.js` rewritten: worlds now live in IndexedDB `mcweb-worlds` / store `files`, one row per file (`[levelId, path]`), raw bytes (no base64), deflate-raw when it saves ≥3 %. Region files are compacted canonically (chunks in index order, stale sectors dropped, verified) so unchanged regions compare equal and are not rewritten.
- Saves write only changed files (old code re-stringified and rewrote the whole world JSON every save: ~113 MB / 1.8 s for a 58 MB Java save).
- Migration: old `mcweb-player-data`/`worlds` rows are moved in the background after boot; full write → read-back verify → only then delete the old row. An old row found next to new rows wins (an older page wrote it).
- `runtime-bootstrap.js` waits (≤20 s) for storage to be ready before loading `webgpu-host.js`; script cache param `20261021-worlds2`.
- Measured: 58 MB Java save → old row 75 MB on disk, new 43 MB; unchanged autosave writes 0 files; export→import byte-identical (59 files).
- Real game (build 22, local): world list from new store, new world created/autosaved/Save & Quit, page reload, world reopened with terrain (`storage:world-restored files=37`), `lastError` null.
- Not done: removing base64 from the Java↔JS bridge (needs a game rebuild — user's go). Imported old-version worlds (e.g. Spongebob) show "Failed to load world summary" — the world itself, bytes are identical before/after.
- Live check after deploy: live scripts byte-match local; on the live origin a test world was stored (200 KB → 317 B), survived a reload byte-identical, then deleted. Not checked live: a real game session (pane is not signed in on the live site).

## Skins (2026-10-21) — build 23, DEPLOYED 2026-10-22 (Pages fbfbba74)
- Game page "Your skin" panel (`web/dev/mc-skins.js`, `#skin-panel`): upload a 64×64 / 64×32 PNG (re-encoded through a canvas), or copy a Java player's public skin by username; Classic/Slim arms (auto-guessed, 64×32 forced Classic); front/back preview; saved to the launcher account.
- Server (`server/skins.js`, table in `friends/migrate-5.sql` — migrate-4 is the Gardendless games row): POST `skin`, `skin-set`, `skin-clear`, `skin-java` (Mojang public profile API, server-side, rate-limited); GET `/api/skin/u/<offline uuid>` (signed-in, same-origin) and `/api/skin/t/<sha256>` (PNG, immutable). Renamed/banned/disabled accounts don't match.
- Game: `BrowserSkinTextureCompat.supplyUnpackedAsync(..., UUID)` + build.gradle SkinManager$1 transform now passes `CacheKey.profileId()`. Offline profiles (no textures property) ask `mcWebSkinFetch.lookupSkin` → same-origin PNG URL → vanilla download/legacy conversion/registration, marked SIGNED. Any failure = default skin. `skin-fetch.js` cache param `20261021-skins1`.
- Verified: `tests/skins.test.mjs` 2/2, local API 11/11 (incl. a live Mojang copy of jeb_), panel in the pane (copy, upload, slim, save, remove, 375 px), page-side lookup + PNG fetch. Java file compiles (javac against the build classpath). NOT verified: in game (needs the rebuild).
- Ship order: rebuild (user's go; RAM) → test in game locally → migrate-5 remote → Pages deploy with the new game file. Deploying the page before the game makes skins save but not show in game.
- Build 23 (2026-10-22, on the user's go): image 06e9709a, game file `mcweb-game-110134f1-06e9709a.mcweb`; rollback = `mcweb-backups/build22-2026-10-19` (build 21 backup removed). build.gradle digest updated in tools/source-integrity.mjs (user approved). First run's final staging step failed (no error text; another session was writing web/ files at that moment); re-run was UP-TO-DATE and succeeded.
- Verified in game locally: account skin lookup → fetch → registered (`skin-live ... secure=true model=WIDE bodyDynamic=true`), magenta test skin visible in first and third person. Not tested in game: slim arms, a legacy 64×32 skin, another player's skin over LAN.
- Deployed 2026-10-22 on the user's yes: backup mcweb-backups/d1-20261022-0053 (restores: 17 users, 58 friends, 180 messages) → migrate-5 applied remote (skins table + 2 indexes, users unchanged) → Pages fbfbba74 (only skins files differed from the previous deploy 663b3d9e). Live signed-out checks pass (files match, lookup 401/403, PNG 404, skin-java 401, game page 302). Not checked on production: signed-in skin save and in-game use (no test login on live). Players need the build 23 game file to see skins in game; older game files keep default skins.

## Round 24: optimize everything (2026-10-22, build 24 — BUILT, image 14c473a8)
The user asked to port the 9-item list (compile once, water on the fast path, saves without base64, worldgen ports, textures, leaf distance, tick scheduler, path cache, entity culling), plus anything else, and to fix blocks popping back after being broken. Everything stays vanilla-exact. No browser runs this round; the parity checks ran on the JVM.

- **Blocks popping back** (`server/level/BrowserBlockBreak`). Two fixes:
  - Mining time is counted from wall-clock time, so a slow server no longer makes the client finish first.
  - The STOP acknowledgement is held until the delayed destroy resolves plus one tick, so the block-update broadcast reaches the client before the ack. JVM check: "held ack: -1 -1 -1 9 10".
  - Pre-passes "build 24, block breaking" and "build 24, block-break ack".
- **Launch.** One `compileStreaming` of the wasm, shared with the server Worker as a `WebAssembly.Module` (`mcWebWasmShare` in runtime-bootstrap.js; prewarm on PLAY hover). `?mcweb_wasm_share=0` turns it off.
- **Saves and world open without base64 or giant strings** (`dev/mcweb/graal/BrowserBytes`, Worker only). Snapshots come back as raw file entries (sinks 1/2), and `persistent-storage.storeWorldFiles` stores them. At world open the page sends the chunk files straight to the Worker (source 3, `bulkFromPage`); only small files go through the Java client. Each side checks the other, so old wasm with new JS works and so does the reverse. Autosaves go to storage only and no longer stall the client.
- **Friends' packets.** The host batches them (`minecraft-b1` label, one message per flush), and joiners decode with native Base64 (mc-net.js).
- **Textures.** Table-driven inflate and a faster PNG unfilter (stb/Inflate, PngDecoder): byte-identical on all 3,856 game textures and about 20–30× faster on the JVM. `noteGameplayEvent` returns early unless diagnostics are on.
- **Server tick.**
  - `Level.getChunk(II)` answers from ServerChunkCache's 4-entry cache on the server thread (BrowserServerChunks). Parity: 2,000,000 lookups identical.
  - LeavesBlock tick/updateDistance skip the no-op setBlock and the OptionalInt (BrowserLeaves). Parity: 3M events identical; setBlock calls fell from 2.4M to 1.04M.
  - Pathfinding: no capturing lambdas, EnumSet or MutableBlockPos in the node-evaluator caches (BrowserPathing). Parity: four evaluators identical.
  - Lithium tick_scheduler was **not** ported: its drain order differs from vanilla.
- **Worldgen.** On the JVM, 256 chunks took 8.5 s, down from 11.5 s (−26%). Parity: 7,840 chunks on 4 seeds match vanilla; only the minecart UUIDs differ, which vanilla randomizes too.
  - NoiseChunk wraps each shared router subtree once per chunk (BrowserWrapMemo).
  - Preliminary surface levels are shared across chunks through a table owned by the RandomState (BrowserSurfaceLevels; empty blender and a y-independent function only).
  - The biome RTree search stops a child's distance sum early (BrowserClimate).
- **Water and translucent blocks on the fast path** (`client/renderer/chunk/BrowserFastWater` + webgl2-host.js kinds 5/6/8). The page takes a section's whole translucent layer when every translucent block is water or an all-translucent model without a block entity.
  - Quads still come from vanilla's FluidRenderer and ModelBlockRenderer, and the vertex bytes are vanilla's.
  - The sort uses the same float math on the Worker. The draw is a GLSL port of terrain.vsh/fsh (checked against the 26.2 shaders), interleaved with vanilla's own translucent draws in vanilla's order.
  - Offline parity: 0 of 172,322 quads and 0 of 1,200 sorts differ.
  - `?mcweb_ft_water=0` turns it off. **Needs a browser look:** water, glass, ice, portals, Fabulous graphics.
- **Entity occlusion culling** (`client/renderer/entity/BrowserEntityCulling`). Only within 3 sections, and only when vanilla would draw the entity. It hides an entity only when none of the sections its box covers has an occlusion-graph node. It never hides players, named, glowing or leashed entities, or special renderers.
  - Proof harness: 606,810 sight lines, 0 violations.
  - `?mcweb_entity_cull=0` turns it off.
- **Per frame.** GL33C maps are fastutil primitives (no boxing per draw), and the PENDING list uses a flag. webgl2-host.js now has numeric fast-terrain keys and reuses its save/restore state and arrays (no per-frame garbage). BrowserFramePump micro-changes were skipped.
- **build.gradle.** `patchedBuild24` = 26, checked with `!= 26`. All pre-passes ran on the vanilla classes in one chain (Build24=26, CompiledDensity=9, WorldgenLoops=6). The NoiseChunk, RecursiveVisitor, SectionCompiler, LevelRenderer and SectionRenderDispatcher chain branches still pass. javac is clean (19 classes), and the patched classes load. Integrity digest updated.
- **Script versions:** persistent-storage, mc-net and webgpu-host are `20261022-*`; webgl2-host is `20261022-water1` (also in webgpu-host's fallback loader).
- **Tests:** 115/120. The 5 failures are old installer/launcher tests (Windows paths, no `sh`, launcher title).
- **Not done:**
  - Running two Chromebooks as one server: not feasible for the tick.
  - Raw peer/remote packet paths (R6).
  - Pre-inflated structure templates.
  - The friend batching has not been tried with two browsers.
  - Nothing has been measured on a device.
- **Built 2026-10-22** (14m12s, image `14c473a8`, game file `mcweb-game-51cb9166-14c473a8.mcweb`; build 23 kept in `mcweb-backups/build23-2026-10-22`). The first attempt failed in 37 s with Groovy's `MethodTooLargeException`: the pre-passes made the per-entry closure's `doCall` exceed 64 KB. The build 22-24 pre-passes and the build 21/worldgen ones now run in their own closures (`mcwebPrePassesMid`, `mcwebPrePassesLate`), unchanged inside. Not browser-tested (the water path is the main visual risk).

## Round 25: MC-Web Server and patch notes (2026-10-22, site only)

- **MC-Web Server:** a laptop-hosted vanilla 26.2 server in every player's Multiplayer list as `play.mcweb`. Design, protocol and security review: `docs/MCSERVER.md`. Laptop kit: `laptop-server/` (its `config.json` holds the laptop's private key; never publish it).
- **Patch notes:** every game's library page lists patch notes by build, newest first. Admins with the new `patch_notes` permission (and the head admin) add, edit and delete them there. Table `patch_notes` (`friends/migrate-7.sql`); past entries seeded from this file's history.
- **Automatic patch notes + Update Needed (2026-10-22, later):** notes are now written in `patch-notes.json` (repo root) and pushed with `node tools/patch-notes.mjs sync`. The sync is an upsert that keeps rows edited on the site. `newGameFile` marks builds that need a new game file. D1 `migrate-8` adds `patch_notes.reinstall`, and the games list gives each game's newest such build as `gameFileBuild`. `web/launcher/builds.js` works out the installed build:
  - Minecraft: pointer `build`, stamped by `tools/game-file.mjs` from the newest note; older files are mapped by hash.
  - Terraria: tgame `header.build.number` = `GAME_FILE_BUILD` in `tools/terraria/build.mjs`.
  - Gardendless: `INSTALL_BUILD`.

  The library then shows an UPDATE tag and button, and each game page shows an "UPDATE NEEDED" box. Checked on a local `wrangler pages dev` copy with the local D1. Migration and sync are applied live (backup `mcweb-backups/d1-20261022-2146`). Deployed on the user's yes as Pages 8157c252 (signed-out live checks pass; signed-in view not checked live). The laptop server's default view and simulation distance are now 3 (`laptop-server/setup.mjs`, zip rebuilt).
- **Update link (2026-10-22):** Admin → Site → Update link (setting `update_url`, Google Drive only, falls back to the Downloads link). UPDATE, the "Update needed" line and each game page's UPDATE NEEDED box open it in a new tab. Deployed as Pages 8f4efc30 (signed-out live checks pass).
- **UPDATE vs UPDATE NOW (2026-10-23, user request):** the library's big UPDATE button opens the game page again (the Drive link alone left no way to reinstall). A new UPDATE NOW button beside it, and each game page's UPDATE NEEDED box (link now labelled UPDATE NOW), open the Update link in a new tab. Tutorial and admin help text match. Checked on a local `wrangler pages dev` copy (test session + placeholder link, removed after), desktop + 375 px. Deployed as Pages 785a4a18; no patch note (site only).
- **No account creation limit (2026-10-23, user request):** `server/auth.js` register no longer caps new accounts per IP (was 3 a day). The 10-an-hour sign-up limit now counts only wrong secret phrases (`usedUp` in `server/util.js` checks it before the phrase), so a shared school IP can sign up any number of players while phrase guessing stays limited. Tested with an in-memory SQLite (live schema, no data): 15 accounts from one IP, 10 wrong phrases then 429 even for the right phrase, other IP and an hour later fine. Deployed as Pages eba8ab38; no patch note (site only).
- **No banner on the sign-in page (2026-10-23, user request):** the announcement banner (which held the sign-up phrase) shows only to signed-in players: `authShell` no longer draws it, and the public `site` route no longer sends it (only `boot` does). Checked locally (signed-out fresh headless Chrome: no banner; signed in: banner) and live (signed-out page and `/api/site`). Deployed as Pages 82036caa.
- **Getting Over It + played together (2026-10-23, overnight, on the user's yes):** GOI page `/games/gettingoverit/` (players build a `.goigame` from their own Steam copy with `tools/gettingoverit/build.ps1`; nothing of the game is hosted), fastest-times board under the account name (`server/times.js`, admin can remove times), the game's summit chat removed. A friend's profile now shows "Played together" (worlds, whose, how long) instead of "Worlds played together". Backup `mcweb-backups/d1-20261023-0412` (dry-run restore + migrate passed) → `friends/migrate-9.sql` applied live (5 old played rows carried over) → Pages 97115b97 → patch notes synced (33). Signed-out live checks pass; signed-in use not checked live. Full GOI notes: `tools/gettingoverit/README.md`.
- **Ultimate Chicken Horse: REMOVED 2026-10-25 (user request).** It was live from 2026-10-23 (`/games/uch/`, built from the player's Steam copy), but the sprites never drew right: AssetRipper exported placeholder shaders, and the rebuilt ones in build 3 still looked wrong. The user chose to drop it. The page, `tools/uch`, the launcher entries, the patch notes, the game files and its database rows (`friends/migrate-18.sql`) are all gone.

## Round 26: in-game chat + inventory mouse (2026-10-23, build 25, DEPLOYED Pages 61fdbacd)
- **Chat on remote worlds.** `BrowserMinecraftMain.createGameConfig` passed `disableChat = true`. In 26.2 that adds `ChatRestriction.DISABLED_BY_LAUNCHER` whenever `Minecraft.isMultiplayerServer()` is true, which covers friends' worlds over lan-peer and the MC-Web Server (`isLocalServer = false` in BrowserMultiplayerCompat). Players there could not send chat or see other players' messages ("Chat is restricted by the launcher"). The host's own client was unaffected (`isLocalServer = true`, no `singleplayerServer`). The flag is now false. The host's IntegratedServer does not enforce secure chat, so unsigned messages are accepted.
- **Mouse after closing a screen** (`web/dev/webgpu-host.js`, `relockSoon`, site only). Closing the inventory with E, sending chat with Enter, or clicking Back to Game/Respawn used to need one more click. Now the key or click that closed the screen still counts as the user gesture, so the page takes pointer lock as soon as Minecraft grabs the cursor (watched for 1.5 s). It never relocks under the social overlay, within 500 ms of the browser dropping the lock, or on Escape (browsers never count Escape as a gesture, so closing the pause menu with Escape still needs a click).
- **Tests** (two headless Chromes, real build 25 game file, local Pages):
  - E open/close relocked 10/10.
  - Escape still releases the mouse and pauses.
  - Chat works host→joiner, joiner→host, and each player sees their own lines. The joiner's very first own line didn't show once; it didn't repeat.
  - `node --test`: 121/126, the same 5 old failures.
- Build 25: 18m39s, image `cf29665f`, game file `mcweb-game-51cb9166-cf29665f.mcweb` (also in Google Drive Downloads in place of build 24). Build 24 kept in `mcweb-backups/build24-2026-10-22`. Patch note 25 synced (reinstall = 1).
- **Among Us, a rebuild (2026-10-24, on the user's "Deploy!", open to everyone with the Testing tag and the Rebuild flag):** page `/games/amongus/`. Among Us can't be ported (IL2CPP), so MC-Web's own code plays it (`web/games/amongus/play/`); players build a `.augame` from their own Steam copy with `tools/amongus/build.ps1` (no Unity; about 12 minutes), which holds the art, maps, screens, sounds, text and free cosmetics the rebuild reads. Nothing of the game is hosted. The Skeld only, 4-15 players by invite code through the site relay. Details and what is still guessed: `docs/AMONGUS_REBUILD.md`.
  - Backup `mcweb-backups/d1-20261024-0935` → Pages c69844db (staged `dist/site-amongus-live`; diffed against the live `dist/site-adv` first: only the Among Us changes) → `friends/migrate-15.sql` applied live (games row) → patch notes synced (38; only Among Us build 1 was new).
  - `_routes.json` now takes a whole folder of scripts as one wildcard rule (`/games/amongus/play/minigames/*`), since the list is capped at 100.
  - Signed-out live checks pass (the page and play frame redirect, scripts and logos serve). Signed in: checked on a local Pages copy only (two accounts, real game file load, host and join through the relay), not live.
  - Game file `amongus-game-67e2e078.augame` (83 MB) in Downloads and Google Drive Downloads.

## Round 27: client mods (2026-10-24, build 26 — PROMOTED 2026-10-25 as an OPTIONAL update, Pages c3e66503)

**2026-10-25 promotion (user: optional, don't force anyone):** patch note 26 has `newGameFile: "optional"` (D1 `patch_notes.reinstall = 2`). Optional notes don't raise `gameFileBuild` (still 25, so nobody sees Update Needed); the boot games list adds `optionalUpdate {build, title}`, and the launcher shows a blue UPDATE tag / "GET UPDATE ↗ optional" line next to PLAY, the Minecraft page a blue UPDATE AVAILABLE notice. `Minecraft_26.mcweb` (header build 26, sha256 4ef3b725…) is in Drive; Minecraft_25 removed from Drive. Live in Pages c3e66503 with patch notes synced. The dev-only notes below are history.

The user asked for AppleSkin, cursor tweaks, a minimap, other QOL mods and held-item dynamic lights, as a build only they load. Fabric mods can't load in the AOT image, so each one is **our own reimplementation** (Java helpers in `src/graal/java` + ASM hooks in build.gradle). No mod code or jar was downloaded. Every feature can be turned off in Options → **Mods...** (`BrowserModsScreen`), and its keys are under Controls → "MC-Web Mods".
- **Gate.** All hooks are in build.gradle's `mcwebPrePassesMods` and run only with `-PmcwebMods=true` (or env `ORG_GRADLE_PROJECT_mcwebMods=true`; `tools/build.mjs` passes the env through). Without the flag, only the access widening runs: the helpers compile but nothing calls them, so the public image is unchanged. The build checks the exact hook list and logs `MC-Web mods: ON (29 hooks)` or `off (access widening only)`. New text lives in `src/graal/mods/en_us.json` and is merged into the jar's `en_us.json`; a key vanilla already has fails the build.
- **Dev-only release.**
  - **Build number 26 is reserved for this file.** It was exported with `node tools/game-file.mjs export --build 26` with **no patch note and no sync**. `needsUpdate` compares the installed build against `gameFileBuild` from D1 patch notes, which is still 25, so nobody is prompted. The user loads it with LOAD GAME FILE.
  - **To promote:** add patch note 26 (`newGameFile: true`) to `patch-notes.json`, run `node tools/patch-notes.mjs sync`, and put the same file in Drive.
  - If a public build is needed before then, build it without the flag as 26 and rebuild the mods file as 27.
- **AppleSkin** (Unlicense; `BrowserAppleSkin`):
  - A saturation outline over the hunger bar (drawn from `food_full.png`'s outline).
  - An exhaustion underlay.
  - Flashing hunger, saturation and health previews for the held food (healing estimated with a `FoodData.tick` simulation).
  - A hunger/saturation row in food tooltips.
  - The server sends saturation and exhaustion as `mcweb:food` (`BrowserFoodPayload`, registered in the empty gameplay payload list): on a change, at most every 4 ticks. Older clients read it as `DiscardedPayload` and drop it. On a host without it there's no exhaustion bar, and saturation is whatever vanilla sends.
- **Mouse Tweaks** (BSD-3; `BrowserMouseTweaks`):
  - RMB-drag places one item per slot.
  - LMB-drag with an item gathers that item; Shift+LMB-drag shift-clicks.
  - Shift+LMB-drag with an empty hand moves stacks.
  - The wheel moves one item between inventories (hotbar ↔ main in the player's own screen). Order and invert are options.
  - Vanilla clicks only, so it works on any server. The creative screen is left alone.
- **Minimap, world map and waypoints** (own code; Xaero's, JourneyMap, VoxelMap and FTB Chunks are all-rights-reserved). Rewritten 2026-10-25 after the user said the first minimap "kinda sucks" and asked for fullscreen + waypoints:
  - `BrowserMapStore`: the explored map in 256x256-block tiles. Per block a palette index (map colour, or the biome tint via `BlockColors.getTintSource(state, 0).colorInWorld` for grass/leaves/water, darkened toward the texture average) and a 4-bit relief shade (MOTION_BLOCKING height vs north/west, lit from the NW); water darkens with depth. Ceiling dimensions (Nether) store the floor of the player's 8-block layer instead. Scans 4 loaded chunks per tick, nearest first, within render distance + 1; rescans the oldest chunk within 3 every 5 s and anything older than 5 min. 24 tiles in memory (LRU; tiles used this tick are never evicted).
  - Saved (World Map option on) to `mcweb-map/<sp_levelId | mp_ip>/<dimension>/t_<tx>_<tz>.bin` — synced by BrowserPersistentStorage like options.txt — every 30 s, on pause, on world/dimension change. No zlib in the image, so `BrowserMapCodec` is an LZMA-style adaptive binary range coder (same-as-west/north flags + order-1 contexts): 2–14 KB per tile in the test (1 KB empty, ~29 KB pure noise; 128 KB raw). 300 tiles per dimension, farthest deleted.
  - `BrowserMinimap`: square or round (ring + transparent corners in the texture), 3 sizes, 4 zooms (Z), north-up or rotating, top right/left; mob dots, waypoints pinned to the edge, death X, N on the rim, coords/biome. Overworld cave mode keeps its own transient per-chunk cache.
  - `BrowserWorldMapScreen` (M): not a pause screen; scales 1/8x–8x (scroll zooms around the cursor), drag/WASD/arrows pan, Space centres. One DynamicTexture per tile at 64/128/256 px by on-screen size; ≤4 fills and ≤2 disk reads per frame; textures released on close. Bottom bar: X/Z (+ biome when loaded), zoom, Center / Waypoints / Done. Right-click menu: create waypoint here, teleport here; on a waypoint: edit, teleport, hide, delete.
  - `BrowserWaypoints` (+ `BrowserWaypointsScreen` U, `BrowserWaypointEditScreen` B): name, x/y/z, 16 colours, shown/hidden, per world + dimension in `mcweb-map/<world>/waypoints.json` (Gson tree, no reflection), saved on every change. Death point = virtual waypoint. In-world markers via `Camera.getViewRotationProjectionMatrix` (distance always, name near the crosshair). Teleport only with COMMANDS_GAMEMASTER: `tp` (`execute in` across dimensions); "Teleport here" = `tp` to the MOTION_BLOCKING top when the chunk is loaded, else `spreadplayers x z 0 8` (a 1-block range failed beside a lake: spreadplayers refuses water).
  - Keys M / B / U under Controls → MC-Web Mods; options Shape, Waypoints on Minimap, World Map, Waypoints in World.
  - Status-effect icons move left of the map.
  - Tested 2026-10-25 on WebGL2 (image 51585646, then the final **be70f055** = current `Minecraft_26.mcweb`, 389.2 MB; earlier files recycled): tinted/shaded minimap, round shape + top-left, edge-pinned waypoints, B editor, in-world markers ("Home 107m"), M map zoom/drag/right-click menus, create-from-map, U list + teleport, map and waypoints intact after Save & Quit + page reload, Nether layer map, death X, Teleport Here onto a lake (fixed in be70f055). No console errors. Not tried on the Chromebook.
- **Dynamic lights** (own code; LambDynamicLights' licence forbids porting; `BrowserDynamicLights`):
  - Held or dropped torches, lanterns, glowstone, lava buckets and other light blocks/items, plus burning entities, blazes, fireballs and lit TNT. Up to 8 nearest lights within 64 blocks.
  - Terrain: the light positions go into the Globals UBO, which grows from 56 to 208 bytes. The terrain vertex shader takes `max(block light, level − distance)`, so there are no chunk rebuilds and no light engine work. The shader text is patched at `shaderSource`/`createShaderModule` (GLSL and WGSL) by a script installed from the game image, and only when the expected text is found.
  - Entities and block entities get the same light through their packed light.
  - Torches, campfires and fire charges go out under water (toggle). Other entities can be turned off.
- **Zoom** (own code in the style of Zoomify, LGPL; Ok Zoomer is ARR; `BrowserZoom`):
  - Hold C. **C is also vanilla's Save Toolbar Activator, as in OptiFine; rebind in Controls.**
  - Scroll to change the zoom.
  - Smooth, cinematic and lower-sensitivity options; can be set to toggle.
- **QOL** (`BrowserQol`):
  - Time left and level on status-effect icons (like Status Effect Timer, LGPL).
  - Durability in tooltips.
  - Hotbar refill when the held stack runs out.
  - Death coordinates in chat.
  - Shulker box contents as a slot grid in the tooltip (like ShulkerBoxTooltip, MIT).
- **Option labels.** `BrowserMods.choice()` options are cycle buttons, which add "Caption: " themselves (vanilla's `forOptionEnum` returns only the value). The first build 26 image (09a404c8) wrapped the value in `genericValueLabel` too, so Scroll Order and the minimap Position/Size/Zoom read "Position: Position: Top Right". Fixed in the rebuilt image **df40bb69** (the current `Minecraft_26.mcweb`; the old file went to the Recycle Bin; rechecked on the title-screen Mods screen and in a new world: 5 shaders patched, no errors), along with two labels that were too long or unclear: "Wet Torches Go Out" (was "Torches Go Out Underwater"), and Scroll Order "Bottom Up"/"Top Down" (was "Last First"/"First First").
- **Tests (2026-10-24, CDP Chrome on this PC, `Minecraft_26.mcweb` imported).**
  - **WebGL2, low end (`?mcweb_gl=webgl2&mcweb_lowend=1`), fixed 0.75 scale:**
    - Loads with no console errors; 5 shaders patched.
    - Dynamic lights: midnight ground brightness 34 with an empty hand, 78 holding a torch.
    - Minimap: colours, mob dots, rotating arrow, N marker, coordinates, death x.
    - AppleSkin: saturation outline, exhaustion underlay, flashing hunger preview with a steak at food 5, food tooltip row.
    - Effect timers: icon with level and time, left of the map.
    - Zoom: hold C.
    - Mouse Tweaks: wheel both ways; RMB-drag 6 slots; LMB gather 3+10; Shift-drag 6 stacks back.
    - Tooltips: durability ("161 / 1561"), shulker grid.
    - Hotbar refill: the last cobblestone placed → the 20-stack moved in.
    - Death coordinates in chat.
    - The Mods screen: every section, where the label bug above was found.
  - **WebGPU (no `mcweb_gl`):** loads; 8 shader modules patched; no shader or pipeline errors. The light can't be judged there: **WebGPU ignores the lightmap in build 25 too**. Midnight terrain and a sealed cave at y=30 render fully lit in the public build 25 as well, while WebGL2 is dark, so this is an older renderer bug, not the mods. Separate follow-up.
  - **Harness notes:**
    - `game-session.mjs` `type()` has no `{ } "` keys, so SNBT commands need raw key events.
    - `boot()` still looks for install-locally; the page now has LOAD GAME FILE / PLAY, and PLAY must be measured after `scrollIntoView` plus a pause.
    - After `/tp x y z` to whole numbers the player stands on a block corner, and a block placed at pitch 60 overlaps the hitbox; tp to .5 and look at pitch 35.

## Presence = real play (site only, 2026-10-25, Pages c3e66503, no patch note)

The user: friends' "Playing X" only meant the tab was open. Now each game page's `core.game.presence()` returns `playing` (Minecraft: first frame drawn; iframe games: the game frame exists) and an `activity` line; `web/social/core.js` sends `game` only while playing and syncs within 5 s when the game starts/stops or the world changes (activity-only changes wait 20 s since the last sync). Server (`server/social.js` sync) stores `users.activity` and `users.game_since` (`friends/migrate-19.sql`, D1 backup `mcweb-backups/d1-20261025-1714`); `presence()` returns `activity` and `since`. Play time (`play_stats`) now counts only real play. UI: "Playing Minecraft · On the MC-Web Server" in status lines, Active Now cards add "· for 23m". Activities: Minecraft (In the menus / In <world> / On the MC-Web Server / guest = in X's world), Among Us (menus / lobby · N players / In a match), BTD6 (Map · Difficulty · Round N, Co-op), Stick Fight (online lobby · N players), Terraria (In <world> when hosting); Gardendless, Getting Over It, Plague: playing only.

## Cursor relock + touchpad R in screens (site only, 2026-10-25, Pages cd92335b, no patch note yet)

The user: after closing a menu the cursor sometimes stayed free (camera dead) until another click; and R (touchpad mode) should right-click everywhere, not just in the world. Site-only, no rebuild.
- **Relock:** `mcWebInput.lockPointerOnNextClick` is now an accessor (`web/dev/webgpu-host.js`). When the game grabs the cursor (screen closed), the page requests pointer lock at once. Chrome allows that without a gesture after a page-initiated unlock (every screen the game opens), so Escape out of a chest after idling, slow Chromebook frames, and screens that close themselves (portals, bed, respawn) all relock. The old `relockSoon` only watched for 1.5 s after a key/click and required `navigator.userActivation.isActive`; Escape doesn't grant activation, so "Escape after >5 s in a menu" always left the cursor free. A denied request retries once after 1.3 s (Chrome refuses for ~1.25 s after the player's own Escape); any key but Escape also takes the lock. A lock that lands while a screen or the social overlay is open is released again. `mcWebInput.watchCursor(fn)` reports grab/free; mc-social.js uses it (it used to redefine the property itself).
- **Touchpad R:** in a screen opened from the world (inventory, chests, map), R right-clicks at the cursor; hold + drag spreads items. R stays a letter in chat (T, /), the waypoint editor (B), and in any screen once a letter other than E/Q/F has been typed (signs, books, anvils, search). If that letter follows an R right-click within 3 s, an "r" is typed first. The game can't tell the page when a text box has focus without a rebuild (Java GLFW stub ignores GLFW_IME), hence the heuristic.
- **Tested** (CDP Chrome, Minecraft_26.mcweb, cheats world): E→wait 6.5 s→Escape relocks with `userActivation.isActive` false; E→E relocks; R takes half a stack (32/32), drops singles, hold-R drag spreads 4; sign "rock …" keeps its first r; chat commands with r and "/say rr Rr" type correctly. **Gotcha:** once the test window has OS focus (`Page.bringToFront`), its pointer lock captures the PC's real mouse; release it (`document.exitPointerLock()`) and close the window as soon as the lock checks are done.

## Round 28: lag round (2026-10-25, build 27 with mods, image ddf54264 — DEPLOYED as an OPTIONAL update; site Pages d0b338f6; Minecraft_27.mcweb sha256 6ca4f981 in Drive)

The user: friends report "insane lag" on build 26; optimize way further, beyond build 25, and no benchmarks ("just optimize"). Diagnosis came from one existing CPU profile (build 26 vs 25 on the PC): the mods cost ~5% of the main thread (minimap HUD elements + text 2.6%, mod tick 1.6%, AppleSkin 0.8%), with periodic hitches from saving every dirty map tile at once and the 2 s storage walk over hundreds of map tiles. No measurement runs were made after the changes.
- **Site (all builds, deployed):** WebGL2 is the default renderer wherever the browser has it (`web/dev/webgpu-host.js`, the probe context is released at once); WebGPU only with `?mcweb_gl=webgpu` or no WebGL2. WebGPU lacks fast terrain/water, multi-draw, the GL state cache, and ignores the lightmap. `mcWebLowEnd()` now counts every Chromebook (`CrOS` user agent) as weak: 0.75 render scale, low-end first-launch defaults, option limits. Minecraft page fine print updated.
- **Minimap (`BrowserMinimap`):** the texture is `size + 2*16` px; the square north-up map (the default) is drawn shifted by the player's movement since it was composed and recomposes only past 8 px (was every half pixel); rotating/round maps recompose per pixel or 1.5° and only their visible area; map changes recompose at most every 10 ticks (was 2). The arrow (13 fills) and each entity dot (2 fills) are now one blit each from a 16x16 `mcweb:minimap_markers` texture (each GUI element is checked against all elements above it, so fewer elements = less quadratic work). Coords text only rebuilt when the block changes; entity dots every 2 ticks; cave scan 1 chunk/tick on weak devices (2 otherwise), oldest-chunk refresh every 4th tick.
- **Map store (`BrowserMapStore`):** ring search only on chunk/band/radius change or when it ran out of budget (budget 1 weak / 2), refresh of the oldest tile every 3 ticks, one dirty tile saved every 40 ticks (pause/world switch still save all). Tile writes and deletes and waypoint saves go straight to IndexedDB (`BrowserPersistentStorage.storeClientFile/deleteClientFile`), and the 2 s storage walk skips `mcweb-map/`.
- **Dynamic lights:** entity sweep every second tick (the player-only mode stays per tick).
- **Engine (WebGL2 path):** `GL33C` caches `glDrawBuffer(s)` per draw framebuffer (vanilla's `GlCommandEncoder.trySetup` set them on every draw; cleared on framebuffer delete). `VertexArrayCache$Emulated.bindVertexArray`'s `Map.get` (hash + deep-equals of `Arrays.asList(formats)` per draw) goes through `BrowserVertexArrays.get`, a one-entry identity memo — build.gradle "build 27" pre-pass, checked as exactly one hook (`MC-Web build 27 pre-passes: 1`), integrity digest updated.
- **Settings (`BrowserMinecraftMain`, marker `mcweb-speed-v27.txt`):** on weak devices (now incl. Chromebooks), existing players get Smooth Lighting off (fast terrain needs it off), Biome Blend 0 and chunk fade-in 0 once; first launches just write the marker. `lowEnd()` is public; the Java-side JS fallback also checks CrOS.
- **Skipped:** GuiRenderState node-bounds acceleration (vanilla, modest gain once the minimap draws fewer elements), AppleSkin saturation compositing, animateTick changes.
- **Patch note 27** is `newGameFile: "optional"` like 26.
- **Checked (boot only, no FPS numbers, per the user):** build-27.log shows "MC-Web mods: ON (29 hooks)" and "MC-Web build 27 pre-passes: 1"; javac clean on all 8 changed files. Minecraft_27.mcweb in CDP Chrome with `mcweb_lowend=1` and no `mcweb_gl`: "[MC-GL] WebGL2 renderer (default)", world made, walked 8 s, minimap (scrolling map, marker-texture arrow and dots, coords) and AppleSkin overlay drawn right, no new console errors. NOT checked: rotating/round minimap, cave view, world map, the v27 settings pass on an existing low-end profile, a real Chromebook.
- Drive: Minecraft_27 in, Minecraft_26 removed; local keeps 26 + 27 (25 recycled). Patch note 27 synced (`reinstall` 2 = optional). Gotcha: one `patch-notes.mjs sync` failed with a D1 import "Authentication error [code: 10000]" while queries worked; the retry 20 min later went through.

## Round 29: redstone crash fix (2026-10-28, build 28 with mods, image a772363c — REQUIRED update, patch note 28 newGameFile true; no site redeploy)

- Bug: placing redstone dust (or loading a world that has some) crashed every frame once it was on screen. Web Image's ImmutableMap-backed `getShapeForEachState` lookup returns null, the same bug as fire, so the crosshair pick hit a null VoxelShape.
- Fix: `MinecraftShapeCompat.restoreRedstoneShape` rebuilds vanilla's `makeShapes()` outline (10x1 dot + floor arm per side + wall arm for UP). The build.gradle fire-shape ASM pass now also hooks `RedStoneWireBlock.getShape`, so `patchedFireShapeFallback` must be 3.
- Not tested in game (the user asked to ship with no testing). Any other block that uses `getShapeForEachState` may have the same null-shape crash; check this first if a block crashes on look.

## Round 30: speed round, mob particles off (2026-10-30, build 29 with mods — optional, RECOMMENDED update: patch_notes.reinstall 3)
The user asked for the round I offered (models, drawing calls, "all the rest") plus no mob particles, while keeping world particles, and for the update to be optional but recommended. The work comes from the build 26 PC profile (main thread: entity models ~4%, GL calls ~19% incl. the WebGL work, HUD layer search ~1%, frame report ~1%); no new measurements, per the user.
- **Mob particles off** (`net/minecraft/client/particle/BrowserParticleFilter`): particles made while a living entity ticks (ClientLevel.tickNonPassenger/tickPassenger), handles an entity event (ClientPacketListener.handleEntityEvent), tracking emitters on living entities (crits, totem), and server-sent DAMAGE_INDICATOR/SWEEP_ATTACK/CRIT/ENCHANTED_HIT/HEART/ANGRY_VILLAGER/ENTITY_EFFECT/POOF are dropped. Rain, torches, drips, biome ash/spores, block breaking, explosions, item pickups and fireworks are kept. Options > Mods... > Mob Particles (QOL, default off) turns them back on; without the mods flag the filter is simply on.
- **Model and vertex writes** (`com/mojang/blaze3d/vertex/BrowserVertexWriter`): ModelPart.Cube.compile writes all of a cube's vertices with one heap-block lookup when the consumer is a plain entity-format BufferBuilder; BufferBuilder.addVertex's entity/block fast paths write a vertex with one lookup (vanilla: 8-11 memPut calls, each a BrowserNativeMemory block lookup). Same bytes and bookkeeping as vanilla's beginVertex; anything unusual falls back to vanilla.
- **GL calls** (`GL33C`): per-vertex-array cache of attribute pointers, divisors and enables; VertexArrayCache$Emulated re-set every attribute on each array switch. Invalidated on buffer delete and array gen; the host's base-vertex shifts stay right because every draw re-applies its base. A command-list "bundle" was not done: the per-call crossing itself was ~2.4%, the rest is WebGL's own work, which a bundle does not remove.
- **HUD layers** (`net/minecraft/client/renderer/state/gui/BrowserGuiLayers`): GuiRenderState.Node gets a bounding box (fields `mcweb$x0..y1/any`, grown in the four Node.add* methods); navigateToAboveHighestElementWithIntersectingBounds tests the box before the elements. Exact: intersects() is a strict overlap test.
- **Page** (`web/dev/webgpu-host.js` frameReported): after 120 frames only every 30th report writes `body.dataset.frames` / touches the DOM.
- **Site:** patch_notes.reinstall 3 = optional and recommended (tools/patch-notes.mjs `newGameFile: "recommended"`, server/games.js `optionalUpdate.recommended`, builds.js "RECOMMENDED UPDATE" box, launcher tags and admin select).
- **Not done, and why:** block effects (ClientLevel.animateTick, 2.7%): it is mostly the world and biome lookups vanilla needs, with nothing exact to skip. Chunk loading: no fresh worker profile to aim at, and the user asked for no measuring.
- build.gradle "build 29" pre-pass (`mcwebPrePasses29`, after build 27's): must log "MC-Web build 29 pre-passes: 11".
- **Shipped 2026-10-30:** Minecraft_29.mcweb (sha256 DE984947...) in Drive, Pages a1811ad5, patch notes synced (minecraft 29 = reinstall 3). Boot check on the PC: world loads at 60 fps, cow and sheep models, first-person arm and HUD draw right, no errors besides the known Cp1252 warning. The summoned test mobs never spawned (the commands went to chat without "/"), so zombies, villagers and armor were not seen. No Chromebook test.

## Round 31: connected glass + too-dark-to-plant hint (2026-10-30, build 31 with mods — OPTIONAL update; build 30 was never shipped)
The user asked to "force install" a connected-textures pack for everyone, and reported seeds that sometimes won't plant on the server. Shipped as an optional update. **Nothing in build 31 was tested** (the user said so); build 30 (the same thing minus the pane seams) was looked at once on the PC, and the user liked the glass.
- **Connected glass** (`net/minecraft/client/renderer/block/BrowserConnectedTextures`, on by default, Options > Mods... > Connected Glass): no texture pack ships. When the block atlas loads (SpriteSourceList.load pre-pass → `withSources`), four variants of block/glass, tinted_glass and the 16 stained glasses are generated from whatever texture is loaded (open u, open v, open all round, open all round with corners) as `mcweb:block/<name>_connected_<0-3>`. At mesh time (ModelBlockRenderer.tesselateBlock pre-pass after collectParts, and fast terrain's per-position parts for TransparentBlock/IronBarsBlock) each glass quad is cut at texture u/v 0.5 and each quarter takes the variant its two edges and diagonal call for ("compact" CTM). Stand-in parts are cached per base part + 64-bit mask (max 4096, then cleared). Iron bars are left alone (no glass texture).
- **Stacked panes (build 31):** mask bits 48-57 = same pane above / below and that pane's N/E/S/W arms; the pane's flat top (bottom) edge quads are left out where the pane above (below) covers them (post, plus arms the other pane also has).
- **Seed hint** (`net/minecraft/client/multiplayer/BrowserCropHint`, MultiPlayerGameMode.useItemOn pre-pass): clicking the top of crop-supporting farmland with a crop item where raw light above is < 8 (the vanilla 26.x rule: the seed is refused) shows "Too dark to plant here..." in the action bar. Other possible cause on the server: spawn protection (16 blocks, non-ops) — `spawn-protection=0` in the laptop's server.properties is the user's call.
- build.gradle "build 30" pre-pass (`mcwebPrePasses30`): must log "MC-Web build 30 pre-passes: 3".
- **Shipped 2026-10-30:** Minecraft_31.mcweb (image 4128548b, file sha256 3AD33A03...) in Drive (Minecraft_29 recycled from Drive), patch note minecraft 31 newGameFile "optional" synced; no site redeploy needed. Local: Minecraft_31 + Minecraft_29 kept.
