# Stick Fight: The Game port

Started 2026-10-24 (Stick Fight session). Same pattern as Ultimate Chicken
Horse: each player builds one private game file from their own Steam copy
(game version 25, Unity 5.6) and loads it on `/games/stickfight/` with LOAD
GAME FILE. Nothing of the game is hosted.

## Pieces

- `tools/stickfight/`: `build.ps1` / `build.mjs` (AssetRipper 2.0.0 export,
  `scripts/webpatch.mjs`, Unity 2021.3.45f1 WebGL build, `.sfgame` pack).
  See its README for the steps and options.
- `web/games/stickfight/`: game page, unpacker, service worker (copied from
  the UCH page), and `play/` (game frame, `sf-net.js` online play, code box).
- Shared files: `web/launcher/builds.js`, `tools/stage-site.mjs`,
  `friends/migrate-16.sql` (games row, 'soon' until 2026-10-25 06:00 UTC),
  `patch-notes.json` + `tests/patch-notes.test.mjs`.

## Online play

- Steamworks.NET is answered by `MCWebSteam` (C#) → `MCWebSteam.jslib` →
  `window.MCWebSFNet` (`sf-net.js`). A Steam lobby is a room on the site's
  relay, found by a 4-letter code; packets go over WebRTC (mesh between all
  members, since the game sends client to client), with forwarding through
  the room owner when a direct link fails.
- In the game: Play Online → Host Match creates the room (code shown top
  left by the page); Quick Match opens the page's code box. Closing the box
  goes back to the menu.
- The room owner is the game's server. When it leaves, the game's own host
  migration picks the next player and `sf-net.js` moves the code to them.
- **8 players** (the game was made for 4): 8 client slots, 8-member rooms,
  players 5-8 get purple/pink/cyan/white materials, name tags and win
  counters (`files/Assets/MCWeb/MCWebPlayers.cs`), packet channels 12-19
  (10/11 are the level objects'), and spawn above players 1-4 (maps have 4
  spawn points). Local play stays at 4 per device.

## Look and speed

- Post Processing v1 is replaced by one full-screen pass
  (`MCWebGrade.shader`): the profile's colour grading as a CPU-baked 32³
  LUT, and dithering. Edges come from 4x MSAA, switched on at runtime by
  `PostProcessingBehaviour` (the project keeps 0 so the browser canvas
  itself isn't multisampled). FXAA was tried and dropped: it smeared text.
  Bloom (0.1, threshold 1.1) is dropped: invisible without HDR.
- Of the game's three cameras, the level editor's screenshot camera (drew
  the whole map under the main camera every frame) only renders when the
  editor asks, and the pause camera (drew its closed menus every frame and
  graded the picture a second time) only runs while a menu is open or
  moving. Meanwhile the main camera's LUT carries both gradings, so the
  picture matches with one pass instead of three.
- Controllers: this InControl reads "2021.3" as Unity 2021 and rejects
  every profile made for Unity 9 or older, so the browser profile
  (`MCWebStandardGamepadProfile`) sets its max version high.
- No shadows, soft particles or reflection probes; IL2CPP Master + speed
  codegen; crunched textures; AAC audio; browser-paced frames; canvas at most
  1.25 device pixels per CSS pixel and about 1080p worth of pixels.
- The game's own logging is filtered to errors (`SendMessage("MCWebSteam",
  "Logs", 1)` shows everything again).

## Tested (headless Chrome, local copy, 2026-10-24)

- Build 1: game starts, host via Host Match, join via Quick Match + code,
  lobby fight starts a match, movement and weapons sync, host leaves → the
  joiner takes over the room and the old host can rejoin mid-match.
- Build 1 (look/8-player builds): 3 browsers in one room (full mesh),
  room limit 8, colours and names, cancel from the code box.
- Camera savings: 10 draw calls a frame on the menu (pause camera off),
  129 with the pause menu open; colours match the earlier two-pass build.
- A fake standard gamepad joins, walks and jumps (it only joined before
  the InControl version fix).
- 5 players (4 controllers hosting + 1 keyboard joining): player 5 is
  purple on both screens and its movement syncs. Found and fixed: the
  game's `m_Players` list had exactly 4 slots (exception on join).
