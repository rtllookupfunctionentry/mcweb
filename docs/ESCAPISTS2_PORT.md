# The Escapists 2 port

The Escapists 2 (Team17 / Mouldy Toothbrush, Steam app 641990, build 5292929,
Unity 5.5.0p4, Mono) runs on the site from a private game file each player
builds from their own Steam copy. Nothing of the game is hosted.

- Page: `web/games/escapists2/` (`escapists2.js`, `install-worker.js`, `sw.js`,
  `play/main.js`); file type `.e2game`; games row in `friends/migrate-26.sql`.
- Tool: `tools/escapists2/build.mjs` (`build.ps1` wrapper). Steps:
  `export` (AssetRipper 2.0.0 headless, about 40 min), `patch`
  (`scripts/webpatch.mjs`), `build` (Unity 2021.3.45f1 WebGL, IL2CPP;
  player about 6 min + asset bundles about 40 min; `--player-only` keeps the
  bundles), `pack` (`scripts/game-file.mjs`, Escapists2_<n>.e2game).
- **No sound** (Wwise P/Invokes are silent stubs, audio disabled). Online
  play through the site (below). Paid DLC prisons (DLC01 dictator_prison, DLC02 halloween_prison,
  DLC04 dlc04_prison, DLC05 dlc05_prison) are only bundled with `--dlc`;
  the free DLC03/DLC06 prisons are always in.
- Saves: `autoSyncPersistentDataPath` on; the frame is served at
  `play/a/<account>/` so each account has its own storage.

## Code edits (webpatch.mjs)

MCWebPlatform (PCPlatform without Steam) replaces WindowsSteamPlatform;
MovieTexture/GUIText stand-ins; Slate AnimatorTrack on Playables;
AssetManager loads bundles with UnityWebRequestAssetBundle from
StreamingAssets; language forced to English (no SteamApps); T17EventSystem
calls base.OnEnable (else 13k EventSystem errors and no menu input);
GoogleAnalytics off; unsafe code on; NodeCanvas SyncBlackboard (UNET) removed.

## Online play (build 2)

The game is a PUN (Photon classic) game. Its Photon client stays as it is;
Photon's servers are answered in the browser (`files/Assets/MCWeb/MCWebNet.cs`):

- `MCWebPhotonSocket` is PUN's socket (webpatch sets it in
  `NetworkingPeer.SetupProtocol`, secure-WebSocket form so there is no
  encryption handshake). `T17NetConnectAgent` connects to `mcweb-master`.
- `MCWebMaster` answers the master server in each game. Creating a game makes
  a room on the site's relay (`play/e2-net.js`, from Stick Fight's
  `sf-net.js`: WebRTC, TURN fallback, id prefix `mcweb-e2-`, 4 players, no
  member mesh, no host takeover); its 4-letter code shows in the frame's top
  corner. Browse Games / Quick Match / Join open the frame's code box; the
  friend's game asks the host's game for the room (channel 1/2) and lists or
  joins it.
- `MCWebRoomServer` runs in the host's game and does what Photon's game server
  does for one room: actors, Join/Leave/properties events (CAS too), RaiseEvent
  with receivers, target actors, interest groups and the event cache
  (add/global/remove with filters, cleanup on leave, replay to joiners).
  Friends' Photon messages reach it unchanged over the relay (channel 0).
  Actor 1 is the host (PUN's master client); when the host leaves, the room ends.
- `MCWebPlatform.IsReadyForPhoton/OnlineCheck` are true when the page's
  script is there.

## Shaders

AssetRipper can only export placeholder shaders for this game (it ships
D3D9/D3D11 bytecode, no GLSL), and with placeholders the world draws white.
All 46 custom shaders were translated by hand from the game's own D3D11
programs:

1. With AssetRipper running headless and the game loaded (about 10 min),
   save `/Search/View?q=Shader` and run
   `node tools/escapists2/scripts/shader-dump.mjs <port> search.html <dir>`:
   per shader, `shader.json` (properties, pass states, tags, keywords) and
   the D3D11 programs (`.dxbc`) with a register map (`.map`).
2. `powershell -File tools/escapists2/scripts/dxbc-disasm.ps1 <dir>`
   disassembles them with Windows' d3dcompiler_47.dll.
3. The translations are in `tools/escapists2/shaders/` (one per shader,
   exact original names, pass order kept: FastBlur/SSDL are used by pass
   index). webpatch copies each over every exported copy (390 files; the
   .meta GUIDs stay).
4. Compile check: `files-check/Assets/Editor/ShaderCheck.cs` in a small
   Unity project with the shaders in Assets/Shaders, run with
   `-buildTarget WebGL -executeMethod ShaderCheck.Run`: compiles every pass
   for GLES3 with each keyword (552 compiles, 0 failed on 2026-11-10).

Gotchas: wrap expression arguments to `TRANSFORM_TEX(...)` in parentheses
(the macro appends `.xy` to the last term); the project is gamma colour space
and the translations assume it. Shaders live inside the asset bundles, so a
shader change needs a full build (not `--player-only`).

## Status (2026-11-10)

Build 1 DEPLOYED (Pages 43560b31, games row migrate-26, patch note synced,
Escapists2_1.e2game 296 MB in Drive). Checked locally: Precinct 17 renders
with the translated shaders, walking, E on the desk, mouse take; the real
install worker + sw.js install and boot from Cache Storage.

Build 2 (online play, Noto CJK font removed: game.data 98.5 -> 83.7 MB, logs
Error-only unless `?logs=1`). Checked locally with two frames
(`play/a/host/` + `play/a/friend/` over the local relay): host goes Private
from the pause menu, code shows, friend Browse Games -> code -> room listed ->
joins, picks a character, both inmates in the prison and in each other's
pause menu. Not yet: two real devices over the live relay, Chromebook test,
menu background video, the "New DLC" popups show on every boot.

Gotchas: the info reply's Hashtable keys are bytes (read `info[(byte)0]`, not
`info[0]`); in the frames, menu clicks need a hover first.

Build 3 (2026-11-10; user's friend: "upside down", "major rendering
issues", "the time period bar has bugs"). Escapists2_3.e2game (276 MB) in
Downloads + Drive (Escapists2_2 off Drive, kept in Downloads), patch note
build 3 synced; no site change.
- The world was drawn upside down (HUD fine): CompositePlayerCameras'
  translation kept D3D's v flip; SSDL's depth lookup too (its _Projection is
  camera.projectionMatrix, GL-style). Both now `#if UNITY_UV_STARTS_AT_TOP`.
- Inline icons ([TICON=Tick] after a routine, button prompts) sat over an
  earlier letter with the placeholder showing: Unity 2019+ UI Text makes no
  quads for whitespace/rich-text tags; webpatch adds T17Text.MCWebQuadIndex.
- Speed: SSDL shadow target capped at ~1100 px wide (halved until it fits).
- Checked locally: Rattlesnake Springs intro + play the right way up, routine
  text clean. Not seen: the ✓/✗ icon itself after the fix (game time is slow
  in a hidden pane). Cougar Creek's "TIME LEFT" bar is the game's own timed-
  prison display.
- Left as is: textures are crunched DXT (the game ships ~16k of 18k as
  RGBA32; uncompressed would be ~2-3x the file); title-screen background is
  white (menu video skipped).
- Testing gotcha: in a hidden pane set `e2Instance.Module.requestAnimationFrame`
  to a setTimeout and pause/resume the main loop (do it again after load).
