# Among Us rebuild

Started 2026-10-24. Among Us can't be ported like Ultimate Chicken Horse: it is
a Unity **IL2CPP** build (the game's code is Windows machine code in
`GameAssembly.dll`, with no C# to rebuild for the web), and online play runs on
Innersloth's servers. So this is a **rebuild**: new browser code that plays like
Among Us, using the art, maps and sounds from each player's own Steam copy. The
site marks it with the Rebuild flag (Admin > Game library).

Nothing of the game is hosted: like the other games, each player builds a
private game file from their own copy and loads it on the game page.

## What comes from the player's copy

The builder (`tools/amongus/`, to be written) runs AssetRipper on the Steam
folder and keeps only what the rebuild draws, plays and reads:

- **Art:** map backgrounds and props, players (body, visor, legs, animations),
  task screens, buttons, meeting screen, vents, bodies, ejection screens, fonts
  where the licence allows (otherwise a free font).
- **Map data:** from each map's prefab: walls (2D colliders), rooms, vents and
  their connections, task consoles and their positions, cameras, admin table,
  doors, sabotage consoles, spawn points.
- **Values:** from the game's settings objects and prefabs, e.g. walk speed,
  vision, kill distances, cooldowns, so they match the real game.
- **Sounds:** footsteps, kill, report, meeting, vote, task, sabotage alarms,
  ambience, music.
- **Cosmetics:** only the free ones. There is no way to check what a player
  bought, so paid hats, skins, pets and collaborations are left out.

Install facts (this PC): Unity 2022.3.44f1, IL2CPP, Steam build 25134893.
Maps are in Addressables (`StreamingAssets/aa/Steam/StandaloneWindows/
initialmaps_assets_all.bundle`), cosmetics in `initialcosmetics_*` and the
collaboration "cube" bundles.

## How it runs

- **Page** `web/games/amongus/` like the other games: load the game file once,
  it is unpacked into this browser, then PLAY.
- **Drawing:** WebGL 2D sprite batcher (no engine), fixed 60 Hz sim, the
  camera follows the player, vision is a shadow polygon cut from the walls.
- **Online:** friends only. The host's page runs the game (host-authoritative);
  others join with an invite code over WebRTC data channels, using the site's
  relay for signalling and TURN, as Terraria and UCH do. No public lobbies, no
  bots, 4-15 players.
- **Voice:** meetings can use the site's own voice calls.

## Order of work

1. Extract The Skeld; walk around it alone with walls, vision and animations.
2. Lobby + invite codes; several players moving together.
3. Roles, kill, report, body, emergency button, meeting, chat, voting, ejection,
   win conditions.
4. The Skeld's tasks (each task screen), task bar, common/short/long tasks.
5. Sabotages (reactor, O2, lights, comms, doors), vents, admin, cameras.
6. Sounds, settings screen, cosmetics (free), polish; tune feel with the user.
7. Builder (`tools/amongus/build.ps1`), site page, game file, achievements
   (site-only, since Among Us has no Steam achievement list), patch note,
   Drive copy.
8. Later maps: MIRA HQ, Polus, the Airship, the Fungle; later roles.

## Status

- 2026-10-24: Rebuild flag on the site (Pages 552f9964). AssetRipper export of
  the user's copy into `Downloads\Claude\.amongus-home\export`.
- 2026-10-24: steps 1-2 working on the dev server (not on the site yet).
  - Builder: `node tools/amongus/build-pack.mjs <export Assets> <pack>` makes
    the pack (manifest, textures, maps/skeld.json, maps/lobby.json, fonts).
    Sprites carry their tight meshes (Unity draws those, not rectangles: the
    cafeteria floor's texture has other art packed in its corners).
    Seasonal decorations keep their DateHide dates; freeplay-only consoles
    (`SystemConsole.FreeplayOnly`) are marked and left out of real games.
  - Dev: `node tools/amongus/dev.mjs 8840 <pack>` (launch.json `amongus-dev`)
    serves the page and stands in for the site's relay, so tabs on one PC can
    play together. `?debug` shows walls and lets 1 player start; `?solo=skeld`
    walks a map alone.
  - Game frame (`web/games/amongus/play/`): menu (name, host, join by code),
    dropship lobby (spawn points, engine flames, starfield, invite code,
    player count, the game's teal Start button, colour picker, 4 players
    needed as in the game), 5 s countdown, The Skeld with vision (others
    hidden outside your light), End game back to the lobby, leave/host-left.
  - Player colours are from memory of the game's palette; check them against
    the real game.
- 2026-10-24: step 3 mostly working on the dev server: roles, kill, body,
  report, emergency button, meeting (discussion, voting, results), ejection,
  win screens (`match.js`, `rules.js`, `meeting.js`, `cutscenes.js`). Chat
  came later (below).
- 2026-10-24, look round (the user: "this is not among us accurate"): every
  screen is now the game's own prefab drawn by `ui.js` (UiScene: node tree,
  sliced sprites, TextMeshPro words, AspectPosition edges incl. alignment 16 =
  a point of the screen) instead of HTML: meeting, vote rows, intro, alert,
  exile, end screen, lobby (`lobbyui.js`: room pane, host row, Start, gear
  menu, Use button for the laptop and wardrobe), wardrobe (`customize.js`,
  Colors tab), Game Settings (`gamesettings.js`, host: map picker + every
  ClassicModeSettingsList setting, Edit button or the laptop) and the View
  overview (`viewsettings.js`, everyone). Settings go to everyone
  (`session.setSettings`, `settings {s}` message, also in `welcome`) and into
  the round (`HostRules`, `Match.s`).
  - Script code is stubs in the export (IL2CPP), so layout numbers that live
    in code (GameOptionsMenu.CreateSettings, LobbyViewSettingsPane
    .DrawNormalTab) were checked against screenshots of the real game on the
    Among Us wiki (among-us.fandom.com: `api.php?action=query&prop=imageinfo`
    gives the file URLs; e.g. "Game settings.png", "Options view.gif",
    "Among Us Lobby (v2024.16.8).png", "Colors wardrobe tab.png").
  - Settings data: `MonoBehaviour/ClassicModeSettingsList.asset` (per-setting
    assets: Title, Type 1 checkbox / 3 string / 4 float / 5 int, ValidRange,
    Increment, SuffixType 1 x / 2 s, FormatString) → `values.settings`.
  - Tests: a CDP script drives 2-4 headless pages through a whole round (host,
    join, settings, start, kill, report, vote, exile, win, back to lobby).
- 2026-10-24: chat (`chat.js`, the HUD's ChatUi + ChatBubble prefabs): chat
  button and new-message pip, chat screen (bubbles, own ones mirrored right,
  ghosts' half see-through with the X, wrapping, scroll), typing bar (a hidden
  text box takes the keys; counter /100, Send, "Too fast" after 3 s rule),
  the note at the top when it's shut (ChatNotification), and "X has voted.
  N remaining." lines. Who may chat: everyone in the lobby and meetings,
  ghosts only while playing and only to ghosts (the host relays and checks,
  `relayChat` in main.js). Bubble height, gap and the crewmate's size were
  measured from the wiki's "Chat screen.png" (the prefab's are runtime-set).
  - The settings button and its menu (Return To Game, Leave Game) are
    `menu.js`, shared by the lobby and the round; the HTML Leave / End game
    buttons are gone (the real game has no End game; `session.endGame()` is
    still there for tests).
- 2026-10-24: step 4, The Skeld's task screens (`play/minigame.js` base,
  `play/minigames/*.js`, one per game class, registered by name). Each is
  the game's own prefab (`values.minigames[key]`: script fields `f`, child
  Minigame scripts `parts`, an ObjectPoolBehavior's prefab `pool`), driven by
  code rewritten from how the real task plays (the export's scripts are
  stubs). Built and played through to the end: Swipe Card, Fix Wiring, Prime
  Shields, Unlock Manifolds, Calibrate Distributor, Divert/Accept Power,
  Upload/Download, Stabilize Steering, Chart Course, Align Engine Output, Fuel
  Engines (both stages), Start Reactor, Clean O2 Filter, Empty Garbage/Chute
  (both stages), Submit Scan, Inspect Sample (the minute runs with the panel
  shut), Clear Asteroids. Clean Vent waits for vents (step 5).
  - Physics screens (`minigames/bodies.js`): the prefabs' EdgeCollider2D walls
    are packed as `walls`; Physics2D gravity −12; UI-layer bodies don't hit
    each other (the game's collision matrix), garbage does.
  - Checked against the wiki's task images (`?debug&mg=<ScreenKey>&step=N`
    opens one screen alone on the dev server).
  - Not yet: the visual-task parts seen on the ship (scanner, guns, shields),
    MedScan's queue, the minigames' on-ship sounds.
- 2026-10-24: step 5 working on the dev server (2-player CDP runs):
  - Sabotages (`sabotage.js` on every page, `sabrules.js` on the host):
    reactor, O2, lights, comms, doors, with their fixing screens, the
    sabotage map's buttons and cooldowns, the alarm and red flash, no
    meetings while one is on.
  - Vents: in, along (arrows) and out, host-checked; Clean Vent
    (`minigames/ventclean.js`): click the grate, pick out the junk; while
    it's open the host throws out whoever hides in that vent (the cleaner
    hears ImpostorDiscovered), nobody can get in, and arrows to it get the
    game's red X (`Vent.CleaningIndicators`, packed as `arrow.x`).
  - The ship map (`shipmap.js`): your map, the sabotage map, Admin's
    head counts (and comms-down look). The game's MapShader is redone as gfx
    mode 8 (`rgb = tint*(r-g)+g`). Opening it hides the task list, the
    room name and the buttons (HudManager.SetHudActive(false)).
  - Security (`minigames/surv.js`): each camera drawn into a 256-high
    texture (256 x CamAspect), centred on the camera's hallway; static and
    "COMMS DISABLED" with comms down; the cameras' lights blink while a living
    player watches (host counts, ghosts don't light them).
  - The Hull2 mesh (vertex colours) is packed and drawn behind the ship.
  - Escape closes every task screen (`Minigame.onKey`; a field named
    `key` was hiding the old method).
  - Guessed (the shaders or code didn't come out of the export): Security's
    FillQuad (50 % black), the static (alpha 0.18, 1-pixel specks), the
    blinking text's timing, Clean Vent's 5-7 bits of junk (the pool holds 7,
    the wiki's shot has 5), which 2 of the 4 cobwebs show. Ghosts cleaning a
    vent don't block it (not known for the real game).
- 2026-10-24: step 6 under way (dev server; 1-, 2- and 4-player CDP runs):
  - Sounds (`values.sounds` in the pack, `sound.js`, `ambience.js`): every
    stinger and screen sound (intro, roles, alert, kill, vote, lock-in,
    eject, victory/defeat, chat, countdown, settings change, join/leave);
    the ship's hum, each room's hum by distance, footsteps by floor (the
    walk clip's events; carpet, metal, tile; the dropship too), the
    engines' steam and sparks; button click and hover sounds from each
    button's own PassiveButton/ButtonRolloverHandler (packed as node `snd`).
  - The lobby plays the Skeld theme (`LobbyBehaviour.MapTheme`, 4 minutes,
    streamed through an `<audio>` element rather than decoded: about 100 MB
    decoded) and then the dropship's hum. A blocked autoplay retries on the
    next click or key.
  - Settings menu: the Sound group's SFX and Music sliders work (two gain
    buses under the master; kept in localStorage `amongus.volume`). The
    other groups (controls, colourblind, streamer mode, censor chat) stay
    hidden until they really work.
  - Emergency button screen (`minigames/emergency.js`): meetings left,
    cooldown, crisis states, matched to the wiki's three shots.
  - The meeting opens on its overview (MeetingIntroAnimation): the caller's
    card bottom left, who died since the last meeting slammed in under DEAD
    with its sound, then the grid; the host adds the overview's time to
    discussion. In a meeting the task bar and the map button stay up and the
    map opens over the phone (both wiki meeting shots show them).
  - The intro starts with the "Shhhhh!" emblem (ShhhBehaviour from
    OnlineGame: rays turning, hand to the lips, words rising, pulse, hold;
    2.35 s), then the team and role parts (the host's intro is 9.35 s).
  - Guessed: the last 10 s of voting tick; the task chime only for tasks of
    5 steps or fewer; kill sound volume 0.8; lobby hum volume 1 and 1 s
    after the theme starts; the overview's lengths (3 s with dead, 1.5 s
    without), when the dead slam in (0.4 s, over 0.25 s, from 2.5x); the
    emblem's hand and words moving together after its delay (fits the
    round-start stinger's hit at 1.0 s), the words fading in as they rise.
  - Cosmetics, the free ones only (`CosmeticData.Free`; 61 hats, 3 visors, 9
    skins plus "none" of each). `tools/amongus/scripts/cosmetics.mjs` finds
    them through the game's Addressables catalog (`aa/catalog.json`: env
    `AMONGUS_CATALOG`, else `.amongus-home/catalog.json`, else the Steam
    install), names from English.tsv `Cosmetic.<ProductId>`, in the game's
    `displayOrder`. The body clips' node curves (`m_node0/1`) are packed per
    frame so the hat bobs with the walk (`play/cosmetics.js`: `wear` in the
    world, `dress` on every UI PoolablePlayer: meeting cards, intro, exile,
    end screen, chat, lobby host icon).
  - Wardrobe (the laptop): the game's PlayerTab with Color, Hats, Skins and
    Visor tabs (pets, nameplates and cubes hidden), its HatChip items,
    scrolling by wheel or scrollbar, hover previews, click equips. The look
    is kept in localStorage `amongus.look` and synced to everyone in the
    lobby (`look` message, the host keeps only what its pack has).
  - Guessed: the layer order (visor, hat front, a behindHats visor, skin,
    body, hat back; spacing 1e-7 in the world, 0.001 in UI prefabs); a hat
    marked InFront is all in front, one with a back image puts it behind and
    its main image in front, any other goes behind the body; NoBounce hats
    sit on node 1 (the head) and BlocksVisors hides the visor; ghosts keep
    hat and visor but no skin; facing left everything is mirrored and an
    item's left image replaces its sprite; the exiled player's skin uses
    EjectFrame; only the open tab shows its background, hover shows the
    ControllerHighlight. Not done: skins' kill animations in the kill
    overlay, cosmetics on dead bodies (none, as far as I know).
- 2026-10-24: step 7, DEPLOYED on the user's "Deploy!" (Pages c69844db,
  backup `mcweb-backups/d1-20261024-0935`, `friends/migrate-15.sql` for the
  games row, patch note synced; see docs/PORT_STATUS.md):
  - Builder: `tools/amongus/build.ps1` runs `build.mjs`: tools (AssetRipper
    2.0.0), export, pack (`build-pack.mjs`, with `AMONGUS_CATALOG` pointed at
    the game folder's catalog), file (`scripts/game-file.mjs`: "AMONGUS1",
    `.augame`, `GAME_FILE_BUILD` 1). A run from scratch in
    `%USERPROFILE%\.mcweb\amongus` took about 12 minutes (export 8.5) and
    made a pack byte-identical to the dev pack. See `tools/amongus/README.md`.
  - Page `web/games/amongus/` (index.html, amongus.js, amongus.css,
    install-worker.js, sw.js), as UCH's: the file is unpacked into Cache
    Storage `amongus-files-<id>`, and sw.js serves it at
    `/games/amongus/play/files/`. The frame reads `parent.AmongUsHost` (the
    account's name as the default name, started/failed) and gives the page
    `amongUsState()` for its Quit prompt.
  - Site: launcher.js (tile colour, install check, help text, `.augame`),
    builds.js, stage-site.mjs (pages, logo, icon, folders; a folder of only
    scripts is one wildcard route rule, since `_routes.json` takes 100),
    patch-notes.json (amongus build 1) and the tests. Logo: the main menu's
    LOGO-AU sprite; icon: Among Us.exe's 256 px icon at 128.
  - Tested on a local Pages copy (local D1 with an amongus row, two
    accounts): the file unpacks (103 MB in about 2 s), PLAY, host and join
    through the site's relay, library page, patch note, Tutorial chip.
  - Game file `amongus-game-67e2e078.augame` (83 MB) in Downloads and on
    Drive.
  - Not done: site achievements (Among Us has no Steam list to copy, and
    none were made up); library store art (the tile is flat red with the
    logo; Steam's art would need downloading); the menu (name, host, join)
    is still HTML, not one of the game's own screens.
- 2026-10-24: the roles round, DEPLOYED (Pages e660a2dd, dist/site-roles,
  diffed against dist/site-tags; patch note amongus build 2 synced, 39 notes;
  `GAME_FILE_BUILD` 2, game file `amongus-game-ca24f380.augame` (99 MB) in
  Downloads and on Drive, the old one off Drive):
  - The v19.0.0 roles (sources and defaults: the shared notes'
    among-us-roles-research.md): Engineer, Scientist, Noisemaker, Tracker,
    Detective, Judge; ghost roles Guardian Angel and Influencer (internal
    SpiritGuide, id 21); Shapeshifter, Phantom, Viper.
  - roles.js (role data, quotas, selection), rolerules.js (host: abilities,
    ghost roles on death, cases and snapshots, overrules), abilities.js
    (client RoleState: buttons, effects, Noisemaker arrows, the Influencer's
    wheel, message and camera), rolesettings.js (lobby ROLES TAB), the View
    pane's Roles tab, minigames/rolescreens.js (vitals, Shapeshifter menu,
    DetectiveNotesMinigame), shipmap.js "detective" mode (pick a room with
    the pencils), meeting.js (Overrule button, JudgeGavel).
  - Pack: Viper kill clips (KillViper_Acid/_victim, animated from a base
    path), `values.detectiveZones` (DetectiveLocationsSkeld), `values.spirit`
    (56 images, wheel and message places from SpiritGuideRole /
    SpiritGuideMessage), PlayerMaterial sprites flagged `pm` (only those take
    player colours). A DYNAMIC TMP font asset (m_AtlasPopulationMode 1, e.g.
    Barlow-Bold-Outline SDF, 22 glyphs baked) is packed as the static asset
    made from the same source font (text.mjs staticTwin): the game makes the
    missing glyphs at runtime.
  - Fixed on the way: the kill screen never showed killer or victim (scene
    drawn behind the overlay); lobby overlaps (top-right buttons, host
    buttons).
  - Tests (scratchpad roles/mk-r2, r4, r5 with multi.mjs; host overrides in
    `globalThis.amongusTest` {impostors, tasks, roles, ghosts, noEnd}): every
    role's intro and ability, GA shield + blocked kill, Phantom vanish, Viper
    dissolve, Noisemaker alert, Tracker map mark, Detective interrogate +
    notes (In/By/Maybe, room off the map, killer type), Judge overrule +
    gavel, Influencer pick/follow/send/receive, Engineer vent timer + boot.
    Dev server only; the new game file was not loaded on the live page.
  - Not done: Detective notes during meetings; the Influencer panel's open
    animation and the image buttons' float animation; others don't see the
    Influencer's camera.
- 2026-11-09: MIRA HQ + Polus and the spawn fix, DEPLOYED (Pages f5218499,
  dist/site-aumaps, diffed against dist/site-mcspace; another session's
  unshipped launcher.js / social/core.js / launcher.css were swapped back to
  the live copies before deploying). Patch note amongus build 3 synced;
  `GAME_FILE_BUILD` 3; game file AmongUs_3.augame (121 MB) in Downloads and
  on Drive (AmongUs_2 off Drive, AmongUs_1 recycled from Downloads).
  - Spawn fix (user: "players spawn inside of the main table"): world.js
    spawnAt spreads players round the ship's spawn point with an offset,
    then nudges each spot out of any wall/table collider.
  - Pack: all three ships packed (maps.mjs also takes ColorVertices.mat
    meshes: Polus snow ground 60k verts, Cliff, Mira CafeteriaTops);
    tasks.mjs: doorConsoles, decon, deconControls, logSensors, Polus
    cams, WeatherNode node + stage-2 screen; `values.names` (room/task
    names from StringNames by the SystemTypes/TaskTypes enum names);
    `values.exileShips` (MiraExileCutscene clouds, PbExileCutscene lava).
  - Code: sabrules.js shipFix/criticalOf/HQ comms (2 keypads, each done
    for 10 s), Polus seismic (reactor kind, type 35, no O2), Polus doors stay
    shut until opened at the panel (DoorBreakerGame) or a meeting; doors.js
    (DeconRules, ShipDoors, DoorLogRules); mapscreens.js (AuthGame,
    DoorBreakerGame, PlanetSurveillanceMinigame, SecurityLogGame); task
    screens in minigames/mira1, mira2, polus1, polus2 (+ the per-task files);
    cutscenes.js exile per ship; shipmap.js HqMap/PbMap.
  - Checked on amongus-dev: real 1-player rounds on Polus and Mira (right
    tasks, room names, sabotage maps, seismic countdown), ejections on both,
    the new screens, decon room; host rules 23/23 (scratchpad hostrules.mjs).
    The new game file was not loaded on the live page.
  - GUESSES: critical countdowns (Skeld 30, Mira 45, Polus 60 s); door panel
    reach 1; Mira cloud speed (CLOUD_SPEED 3.5); Polus lava drop and wave sum;
    exile hand not shown; DoorBreaker starting switch states; task-screen
    agents' layout guesses (see each file's MY GUESS comments).
- 2026-11-10: role abilities fix, game file build 4 (user: "role abilities
  don't work"). Patch note amongus build 4 synced; `GAME_FILE_BUILD` 4;
  AmongUs_4.augame (121 MB) in Downloads and on Drive (AmongUs_3 off Drive,
  kept in Downloads; AmongUs_2 recycled). No site change, no deploy.
  - Cause: since build 3 build-pack.mjs copies each ship's screens into
    `values.minigames` inside the ships' loop, but the roles (extractRoles,
    later) pack their own screens through the Skeld's screenOf, so
    ShapeshifterMinigame and DetectiveMinigame never reached the pack and
    openMinigame returned null: Shift and Notes did nothing. Fix: copy every
    ship's list again just before packer.finish().
  - Checked on amongus-dev (two tabs, friend not host, roles forced and from
    the lobby's role settings): Phantom vanish/appear (F, click, after a
    meeting), Shapeshifter menu + shift, Tracker, Detective notes, Scientist
    vitals. Engineer and the ghost roles' code was not touched or re-checked.
