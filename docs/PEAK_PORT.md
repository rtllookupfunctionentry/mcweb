# PEAK browser port (2026-11-19)

PEAK (Steam 3527290, build 26542162, Unity 6000.3.15f1, Mono, URP 17.3) rebuilt
for WebGL 2 with Unity 6000.3.21f1, from the player's own Steam copy. Page:
`/games/peak/` (open to all, tag Testing, `friends/migrate-34.sql`). Game file
`Peak_<build>.peakgame` (PEAKGM01 + gzip: loader, framework, wasm, data,
StreamingAssets), built by `node tools/peak/build.mjs`.

## Pipeline (tools/peak)

- **stage / export**: a hard-linked copy of the game without its map bundles,
  exported by AssetRipper 2.0.0 (`scripts/rip.mjs`, commit-memory watchdog).
- **maps**: the daily maps are 208 scenes in 7 bundles carrying their own
  D3D11-only shader copies, so they can't load on the web. `--maps` (default
  193) cuts the bundle down to the chosen scenes (`scripts/unityfs.mjs`,
  AssetBundle scene list patched with `scripts/serialized.mjs`), exports it,
  and `scripts/merge-map.mjs` adds it as an ordinary build scene (map shader
  copies remapped to the base shaders). `MCWebPeak.OfflineLogin` picks the
  day's map among the built ones.
- **patch** (`scripts/webpatch.mjs`): package DLLs to real packages, Managers
  and LightVolume.Runtime to source, NoSteam/offline Photon/CloudAPI, Forward
  rendering, decals Screen Space (also the map's own copies), no GPU Resident
  Drawer, DXT textures (max 2048, map textures 1024), translated shaders.
- **shaders**: `tools/peak/shaders`: 163 shaders + shared includes translated
  from the game's D3D11 programs to URP/GLES3 (brief: `SHADERS.md`; check:
  `scripts/shadercheck.sh`, 1960 variant compiles, 0 real errors).
- **build**: Unity WebGL, `-mcwebCodeOpt BuildTimes` (-O2 link) and 2 job
  threads. With a map, Unity holds ~2.5-4.3 GB while the linker runs; on a
  16 GB PC that ran out of commit memory, so if Unity stops, the build is
  finished from Bee's graph without the editor (`scripts/finish-bee.mjs`).
- **pack**: `scripts/game-file.mjs`.

## Web-only changes worth knowing

- Light volume: kept at half resolution per axis in the browser
  (`CompressableLightMap.DecompressHalf`, LightVolume.Spacing): map 193's
  196x276x612 volume is 265 MB at full size plus a CPU copy. Not unpacked in
  batch mode (saves ~800 MB during the build).
- Grass: the shipped game never calls `GrassRenderer.Render()` (no grass on
  Windows either). `MCWebGrass` is a CPU port of the compute kernel, off
  (`MCWebGrass.Enabled = false`) to match the PC game.

## Build 1 (2026-11-19)

497 MB game file, map 193 only, single player, -O2 wasm. In Drive
(`G:\My Drive\Downloads\Peak_1.peakgame`, SHA-256 cda1c773…2c60). D1 backup
`mcweb-backups/d1-20261119-2244`, migrate-34 applied, patch note synced, site
deployed to mcweb (9a823295) and backuplauncher (b11f57cf).

Not checked: the build was never run in a browser (no game test without the
user asking), so how it plays, how fast it is and how the translated shaders
look are all unverified.

## Online play (build 2)

Up to 4 players over the site's relay, with voice chat; nothing talks to
Photon's or Steam's servers. Code: `tools/peak/files/Assets/MCWeb/Net`
(MCWebNet, MCWebRoomServer, MCWebLobby, MCWebVoice),
`files/Assets/Plugins/WebGL/MCWebPeakNet.jslib`, `scripts/webpatch-net.mjs`
(NET_EDITS, applied after webpatch.mjs EDITS) and
`web/games/peak/play/peak-net.js` (from The Escapists 2's e2-net.js).

- PUN 2 keeps running as the game has it. `MCWebNet.PrepareConnect` (from
  `NetworkingUtilities.ConnectToNetwork`, only when the page script is there)
  points it at `MCWebPhotonSocket`: "mcweb-master" is answered in the game
  itself, "mcweb-host" is the room the host's game runs (`MCWebRoomServer`,
  protocol 1.8, master client = actor 1, room property 248), "mcweb-room" is
  the host's room reached over WebRTC. Region is "mcweb" for everyone.
- The Steam lobby is the relay room: `SteamLobbyHandler.cs` gets
  `using SteamMatchmaking = MCWebSteamMatchmaking; using SteamUser = MCWebSteamUser;`
  so the game's own lobby flow runs unchanged (lobby data, RoomID chat
  message, JoinSpecificRoomState). Lobby id = room code as a number.
  `NetCode.Matchmaking` is `MCWebMatchmaking` on the web.
- Host: main menu Play -> relay room -> code in the frame's top corner and
  in the pause menu (copy / invite / airport kiosk show and copy it on the
  page). Friends wait until the host's PUN room is up (lobby data
  PhotonRegion), up to 90 s.
- Join: main menu Join -> the frame's code box (MCWebPlatform.OpenDialog) ->
  an "invite" as from Steam (GameBooter -> RequestLobbyData). The room ends
  when the host leaves.
- Voice: Photon Voice is off (`VoiceClientHandler`: AutoConnectAndJoin =
  false). The page sends microphones over the same WebRTC links (the host
  passes each friend's voice on). `CharacterVoiceHandler.Update` hands
  MCWebVoice the game's own volume (AudioSource volume x 3D falloff x voice
  and master settings), pan and muffle cutoffs each frame. The page plays it
  with Web Audio and returns the level for the mouths. The microphone is
  asked for only when hosting or joining, and is released on leaving.
  peak.js lets the frame use the microphone.

Compiled into build 2 (no errors). Not checked: two players over the relay
(no second game running locally: not enough memory), the room server against
PUN 2's real traffic, and voice across browsers. Echo cancellation depends on Chrome cancelling
Web Audio output.

## Build 2 (2026-11-20): why build 1 didn't load

Build 1 reached the main menu but nothing reacted. Causes, all fixed in webpatch:

- `activeInputHandler: 0` in the exported ProjectSettings (old Input Manager
  only): the Input System got no keyboard/mouse events. Now 2 (both).
- `preloadedAssets: []`: the project-wide input actions weren't loaded, so
  `InputSystem.actions` was null and `InputHandler.OnCreated` threw inside
  GameHandler.Awake (no services: KeyNotFoundException for
  Connection/NextLevel/RichPresence). Both input assets are preloaded again.
- `UserManager.Initialize` (Epic Online Services) loads native
  MemoryWrapper/EOS DLLs: skipped on the web (it threw in GameHandler.Initialize,
  so UIInputHandler never started).
- SteamLobbyHandler registered on the web (several screens look it up), without
  its Steam callbacks; NetworkingUtilities.GetUsername and the photobooth
  screenshot no longer call Steam; Photon Voice's Recorder starts with
  recording off in every prefab (voice is the page's).
- GameHandler.Awake logs `[mcweb] GameHandler: <step>` markers (async void:
  its exceptions show a frame later with no stack in the browser).

Checked locally (muted test page): menu clicks, PLAY OFFLINE, Airport loads,
character spawns and walks. Not checked: the mountain itself, online play with
two players, voice. Still in the log: WebGL "Mismatch between texture format
and sampler type" on draws that use the shadow-map sampler (those draws may be
dropped; to look at).

Builds on this PC run out of commit memory at the link: `finish-bee.mjs` now
waits for Unity's leftover bee_backend/wasm-opt and only trusts link outputs
newer than the build start.

Game file `Peak_2.peakgame` (521,405,380 bytes, SHA-256 9118ca02…0450) in
Drive; patch note peak build 2 synced.

## Build 3 (2026-11-20): speed, lowest settings, multiplayer fix

Measured locally (muted test page; this PC, so absolute frame times are far
better than a Chromebook's; the before/after ratio is what counts):

| | Build 2 | Build 3 |
|---|---|---|
| Game file | 497 MB | 385 MB |
| build-web.data | 572 MB | 441 MB (textures 977 -> 571 MB unpacked) |
| Page open -> title screen | 129 s (110.6 s of it one frozen frame) | 45 s |
| Airport, CPU per frame | 12.0 ms (frames on setTimeout, uncapped) | 9.9 ms (one per screen refresh) |
| Airport, wasm heap / JS heap | 995 / 579 MB | 906 / 442 MB |
| Airport, decoded audio | (not measured; stereo) | 208 MB (mono) |

What changed (webpatch.mjs, MCWebBuild.cs, play/main.js):

- **The title freeze was shader warm-up**, not physics: GraphicsSettings
  preloads the `AllVariants` ShaderVariantCollection (439 variants) and the web
  player compiled/linked all 575 programs in one frame (106 s inside
  `getProgramParameter`, found by timing every WebGL call: test page
  `?glprof=1`). `m_PreloadedShaders: []` on the web; shaders compile when
  first drawn (a ~1-3 s hitch when the Airport first shows).
- Title.unity's 1670 MeshColliders are off (nothing there moves or collides).
  `bakeCollisionMeshes` was tried and dropped: baking map 193 runs this PC
  out of commit memory during the build.
- Textures at most 1024 (map 193's own 512); every AudioClip `forceToMono`
  (Unity's web player in Chrome decodes every clip to 32-bit samples; WebGL
  AAC is a fixed bitrate, so the file doesn't shrink, the memory does).
- Shadow maps 1024 (were 2048), soft shadows low; Maximum Allowed Timestep
  0.1 s; frame cap >= 120 (default 400) and LimitFrameRate = -1 on the web,
  so Unity uses requestAnimationFrame instead of setTimeout as fast as it can.
- Page pixel ratio at most 1 (was 1.25).
- **Lowest graphics by default** (the user's call): render scale Low (0.2,
  linear upscale; STP needs compute), shadow distance Off, texture quality Low
  (mip limit 3), world quality Low (LOD bias 0.7), AO off. SettingsHandler
  deletes those five saved keys once (PlayerPrefs `MCWebLowestGraphics`), so
  build 1-2 players get the new defaults too.
- Code optimization `--code-opt RuntimeSpeed` (wasm 88.9 -> 87.8 MB).

**Multiplayer fix.** Players reported online play "still tries to connect to
photon". `PhotonNetwork.ConnectToRegion` always goes through Photon's name
server (ns.photonengine.io); the game calls it to "swap regions" when a room's
region differs from the current one or the client isn't connected yet
(NetworkConnector JoinSpecificRoomState and SwapRegionAuthentication,
MainMenuJoinRoomPage, MainMenuMainPage's best-region check). On the web all of
those go to `MCWebNet.ConnectToRegion` (the relay's in-game master), and the
region checks are skipped (one region, "mcweb"). Tested with two muted local
clients on the real play page (`scratchpad/mp-server.cjs`, public PeerJS
relay, silent fake microphone): host made room FCYE, the second client joined
by code, both spawned in the Airport and saw each other (2/4 players); no
request to any Photon host. Not tested: voice audio, the mountain together,
the live site's own relay.

Builds on this PC: Unity is stopped by the memory guard at the link (as
before); `finish-bee` completes it. Also stop Unity's idle VBCSCompiler once
scripts are compiled (~0.8 GB) or the map scene can tip the build over.

Game file `Peak_3.peakgame` (403,891,338 bytes, SHA-256 cb444970…df72) in
Drive; Peak_2 kept as the one version behind.

## Build 4 (2026-11-20): UI fix

Build 3's smaller textures broke the UI: key icons showed other keys, the
backpack wheel's wedges came out small. AssetRipper writes every sprite as its
own Sprite asset (`Assets/**/Sprite/*.asset`) with its rect in the sheet's
pixels, so a sheet imported smaller makes each sprite cut the wrong spot. The
map's copies (Assets/Maps, cap 512) were the ones the UI uses: 47 sheets were
over 512 (8 were already over build 2's 1024).

- webpatch `spriteSheetGuids` + MCWebBuild.Optimize: textures any Sprite asset
  points into keep their own max size (2048); every other texture keeps the
  build 3 caps.
- Play page pixel ratio: the screen's own again (at most 2, still at most about
  1080p worth of pixels). At 1 per CSS pixel the browser stretched the picture
  on high-DPI screens and the HUD text went blocky. The HUD (GUIManager) is a
  Screen Space - Overlay canvas, so the render scale (Low = 0.2) never touched
  it; the 3D is still drawn at the render scale.

Peak_4.peakgame: 407,673,630 bytes, sha256
7791b7fe6719c043238db725805a54f3c367d73c5b29295d71ffb1022602af29 (in Drive).
Deployed mcweb 95fb5bb0, backuplauncher 23e957ae. Checked locally (muted):
title menu signs, hotbar key glyphs 1-4 read right. Not checked: the backpack
wheel itself, the rope prompts from the report.
