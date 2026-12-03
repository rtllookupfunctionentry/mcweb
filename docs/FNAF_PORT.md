# FNAF Collection port

Every Five Nights at Freddy's game from the user's own copies
(`Downloads\Five Nights at Freddy’s`), each a game of its own on the site (the
user, 2026-11-15: "i want them all separate with their own pages unified under
one collection like we did Minecraft with the versions"):

| site id | page | game file |
|---|---|---|
| fnaf1 | /games/fnaf1/ | FNAF1_<n>.fnafgame |
| fnaf2 | /games/fnaf2/ | FNAF2_<n>.fnafgame |
| fnaf3 | /games/fnaf3/ | FNAF3_<n>.fnafgame |
| fnaf4 | /games/fnaf4/ | FNAF4_<n>.fnafgame |
| fnaf4he | /games/fnaf4he/ | FNAF4HalloweenEdition_<n>.fnafgame |
| fnafworld | /games/fnafworld/ | FNaFWorld_<n>.fnafgame |
| fnafsl | /games/fnafsl/ | SisterLocation_<n>.fnafgame |
| fnafucn | /games/fnafucn/ | UltimateCustomNight_<n>.fnafgame |

The launcher lists them as one entry, "FNAF Collection" (8 games, a
dropdown), via `GROUPS` in web/launcher/launcher.js, like Minecraft's versions.
The list of games lives in `tools/fnaf/games.mjs`.

## Route (translation, not imitation)

All eight are Clickteam Fusion 2.5 games. Each game's own `.exe` is converted
with **Chowdren** (fnmwolf/Anaconda, GPLv3), a Clickteam translator:

- the game's events (its logic) become C++, one function per event group;
- its own pictures, sounds, fonts and shaders go into `Assets.dat`;
- the C++ is compiled with the Chowdren runtime (a C++ Clickteam runtime) to
  WebAssembly with Emscripten (SDL2, OpenAL, WebGL 1).

Nothing is hand-written game logic. The web changes are to the converter and
runtime (engine), listed below.

## Tools (this PC)

- `Downloads\Claude\Tools\Python27` (Pillow 6.2.2, freetype-py, numpy),
  `cmake-3.31.6`, `emsdk` (latest).
- Anaconda clone, patched: the session scratchpad
  `...\scratchpad\src\Anaconda` (moving it was blocked). If it is lost,
  re-clone fnmwolf/Anaconda and re-apply the converter edits listed below.
- `Downloads\Claude\FNAFPort\`:
  - `tools/run_all.sh <work> [ids]`: convert, patch, compile each game
    (ids fnaf1 fnaf2 fnaf3 fnaf4 fnaf4he sl world ucn).
  - `tools/fnafimg.py`: Clickteam image decoder (this fork has none) and
    the JPA1 picture format (JPEG q90 + zlib alpha; small images stay
    zlib RGBA) that keeps Assets.dat small.
  - `tools/patch_base.py`: web patches to each converted game's `base/`.
  - `tools/build_web.py`: the Emscripten build (incremental by .cpp mtime;
    touch a .cpp when a header it includes changes).
  - `web/`: `webgl_compat.h` (ARB GL -> GLES2), `web_shader.h` (GLSL 1.20 ->
    GLSL ES at load; also the Perspective shader), `webplatform.cpp`
    (Chowdren's desktop platform for the browser).
- `mcweb/tools/fnaf/build.mjs` (+ `build.ps1`): packs a game file per game
  from `~\.mcweb\fnaf` (`<dir>/Assets.dat`, `<dir>-web/game.js|wasm`; dirs
  fnaf1 fnaf2 fnaf3 fnaf4 fnaf4he world sl ucn, copied there from the
  run_all.sh work folder).
- `mcweb/tools/fnaf/pages.mjs`: writes each game's `web/games/<id>/index.html`,
  `play/index.html` and `sw.js` from `web/games/fnaf/page.html` and
  `play.html`. Edit the templates, then run it.

## Converter edits (Anaconda clone)

- `converter.py`: images via `fnafimg`, written to the cache one at a time
  (Sister Location ran out of memory holding them all), Pillow 6 API, no
  worker processes; Clickteam's **Mouse movement** -> `MouseMovement`.
- `imageworker.py`: zlib instead of zopfli (zopfli took hours).
- `writers/events/system.py`: `ShootToward` (FNaF World), `CompareScore`
  (Sister Location), `NoSamplesPlaying` (UCN).
- `writers/extensions/Perspective.py`: the extension's full action table
  (from its own source, github.com/Andos/Perspective `Main.cpp`
  ActionJumps) and its right-to-left flag.
- `writers/extensions/kcclock.py`: stopwatch reset/start/stop = no-ops.
- `writers/extensions/kccursor.py` (new): "set cursor" = no-op.

## Runtime patches (patch_base.py)

- Audio thread -> `emscripten_async_call` timer; SDL mutex headers.
- GL: WebGL names, vertex attributes instead of client arrays, GLSL ES
  conversion, ES 2.0 context, no GL extension check.
- Main loop runs at the game's own frame rate on browser frames; tells the
  page when the game quits (`Module.onGameQuit`).
- JPA1 pictures decoded with stb_image.
- Counter "Set color 1/2" (FNAF 2, UCN bars).
- Perspective: effect/direction setters; `web_shader.h` swaps Chowdren's
  wave-only shader for one translated from the extension's DisplayRunObject
  (panorama, perspective, sine wave, sine offset). Chowdren's shader would
  have drawn FNAF's office panorama wrong.
- `MouseMovement`, `Media::is_any_sample_playing`.
- Division (`mathhelper.h`): a whole value divided by a whole number drops the
  fraction, like Clickteam (counters/alterables are doubles in Chowdren, so
  FNAF 1's `power / 10` showed 99.1% ticking every second). Build 3, 2026-11-20:
  FNAF 1, Sister Location, UCN, FNaF World (FNAF 2/3/4/HE left at build 2).

## Site files

- Shared code, `web/games/fnaf/` (no page of its own): fnaf.js (the page
  script; the page's `data-game`/`data-title` say which game), fnaf.css,
  install-worker.js, sw-core.js, play/main.js, and the templates.
- Per game, `web/games/<id>/` (generated): index.html, play/index.html,
  sw.js (`importScripts("/games/fnaf/sw-core.js")`; its scope says the game).
- Each game has its own folder because the page gate (functions/games,
  server/games.js gameGate) finds the game from `/games/<slug>/`.
- `friends/migrate-30.sql`: the eight games rows (applied 2026-11-15).
- stage-site.mjs: pages from FNAF_GAMES; `games/fnaf` and the game folders
  are in ROUTES_UNLISTED (scripts pass the sign-in check without a database
  lookup). **_routes.json is now at exactly 100 rules**: the next game needs
  a cleanup first (games/amongus/play lists 37 scripts one by one).
- site.css (`.fnaf-locked`), launcher/builds.js, launcher/launcher.js
  (ART_COLOUR, GAME_FILE, aboutText, GROUPS), games/space.js, dev/dev.js.

- Game file: `"FNAFGAM1"` | u32 LE header length | header JSON
  (`{format:1, game:<id>, name, id, version, build, entries}`) | entries
  `game.js`, `game.wasm`, `Assets.dat`, no gzip. Loading another FNAF game's
  file on a page says which page it belongs on.
- Unpacked into Cache Storage (`<id>-build-<hash>`, 32 MB parts; meta in
  `<id>-meta` at `/games/<id>/__install.json`); sw serves
  `/games/<id>/play/Build/...` and the per-account play page
  `/games/<id>/play/a/<account>/`.
- Saves: IDBFS at `/mcweb-fnaf-<account>-<id>`, linked to `/save`, synced
  every 4 s and on hide.
- Presence: `playing` while the game frame is open.

## Known gaps

- FNaF World: the clock object's stopwatch is not drawn or timed; the custom
  mouse cursor image is not set (the browser cursor shows; cursor sprites
  that use Mouse movement do follow it).
- Perspective "custom" effects (4/5) draw undistorted (no game here uses them
  at start).
- Assets.dat is loaded whole into memory: big games (Sister Location, FNaF
  World, UCN) need a lot of RAM on a Chromebook.
- Only a minimal boot check was done (per the no-testing rule).

## Build 1 (2026-11-15)

- All eight convert with nothing missing and compile (clean builds). Sizes:
  FNAF1 126 MB, FNAF2 77, FNAF3 66, FNAF4 114, Halloween 115, FNaF World 249,
  Sister Location 382, UCN 208.
- Game files in `G:\My Drive\Downloads` (hashes checked).
- Deployed Pages af899a94; D1 backup `mcweb-backups/d1-20261115-1427`;
  migrate-30 applied; patch notes synced (one per game).
- Checked: FNAF 1 boots to its opening screen on the local test page (the
  new Perspective shader compiles). Not checked: the other seven in a
  browser, the signed-in page flow on the live site, play-through, saves,
  mouse/letterbox mapping, any Chromebook.
- Legitimacy of the copies could not be verified (no Steam manifest).
- build_web.py needs `--clean` after a reconvert (base/common.cpp includes
  the generated intern.cpp; the date check misses it). run_all.sh passes it.

## Launcher art (2026-11-15, deployed Pages ec69edc7)

- The user asked for art on every game plus a compilation for the collection
  and chose Steam's official art. Steam only has small headers for most of
  these games (no library hero/cover/logo except UCN), so the banners, covers
  and icons are crops of each game's OWN pictures from the user's copies
  (FNAF 1 stage + Freddy, FNAF 2 toy trio, Springtrap, Nightmare Freddy, the
  Halloween pumpkin, FNaF World's group on its sky, Circus Baby on her
  blueprint). UCN uses Steam's library hero, cover and logo. Nothing drawn.
- `fnafcollection` = the FNAF Collection's own art: banner = the eight games
  as slanted slices, cover = 2x4 grid, icon = 2x2. GROUPS `art: "fnafcollection"`;
  launcher.js `groupArt()` shows it on the group's library row, cover and
  group page; each game keeps its own art on its own panel.
- No logos except UCN (titles are text in the games): NO_LOGO in launcher.js;
  the launcher writes the name on the art.
- Game pages: fnaf.css sets `--hero-art` per `data-game`.
- Remake: `tools/fnaf/art/compose.py` (Python27 + Pillow 6; inputs are the
  extracted pictures, see the script's file names), then copy to
  web/launcher/art and logos. stage-site.mjs lists the FNAF logos/icons.

### Art swapped to SteamGridDB (2026-11-15, Pages 3249c16f)

The user asked for SteamGridDB-style internet art. Banners (1920x620), covers
(600x900, they carry the names: NAMED_COVERS), logos and icons (256 px) for all
eight are now SteamGridDB uploads (top-rated, no NSFW/humor/animated); credits
in `tools/fnaf/art/CREDITS.txt`. Halloween Edition has no SteamGridDB entry: its
cover/logo/icon are FNAF 4 uploads marked "Halloween Edition", and its banner
is that cover's pumpkin bunny on an orange glow. The collection's banner/cover
are slices of the eight banners (`tools/fnaf/art/compose-sgdb.py`; fetch with
`fetch-sgdb.mjs`, which uses SteamGridDB's public site API, no key). The
earlier game-file crops (compose.py) are replaced.

Art addresses carry `?v=2` (launcher.js `ART_V`, fnaf.css, page.html logo):
phones that asked for the icons before they existed kept Pages' "not found"
answer (the launcher page, 200) for a day (`/launcher/logos/*` max-age 86400).
Bump the number in ART_V (and fnaf.css/page.html) whenever FNAF art changes.
Game pages now show each game's logo in the header (Pages b413dad2).

## Build 2 (2026-11-16): 6 AM freeze, MP3 sounds

All eight rebuilt, a required update (patch notes build 2, synced). Files
`<Game>_2.fnafgame` in `G:\My Drive\Downloads\FNAF Collection`.

- **Paths stop at their end** (patch_base.py, movement.cpp): Chowdren's
  PathMovement marked a non-looping path finished but kept its speed, so
  "movement has stopped" never fired. FNAF 1's 6 AM screen waits for the 5 -> 6
  roll to stop before the cheer and the next night: it froze there (player
  report). Every game here waits on a stopped path somewhere (FNaF World 93 times).
- **MP3 sounds -> Ogg** (`FNAFPort/tools/mp3_to_ogg.py`, now in run_all.sh after
  the converter): the converter stores Clickteam's MP3s ("MOD" type) as NATIVE,
  which the runtime can't decode; `create_decoder` returned NULL and the stream
  called through it ("null function" at FNaF World's start). FNaF World 83/294
  sounds, Sister Location 214/392, UCN 250/308 converted (ffmpeg libvorbis q5;
  every length checked for World). FNAF 1-4 and Halloween are all WAV.
- **Silent decoder** (patch_base.py, audiodecoders.h): any sound no decoder can
  read plays as silence instead of crashing.
- FNAF 4 "no sound" report: its sound works (the user heard the crickets on the
  test page). The game itself plays at main volume 20-30% with 8% crickets on
  the sound-check screen, so it is very quiet by design; Clickteam's and
  Chowdren's volume are both linear, so nothing was changed. Stereo sounds can't
  be panned in the browser build (no AL_SOFT_buffer_sub_data).
- `build_web.py --names` keeps function names in the wasm (crash stacks).
- Checked: FNaF World boots to its intro on the muted test page. Not checked:
  playing through a night, the other games in a browser.
- Test pages: mute them (the pane plays sound out loud on the user's PC).

## Saves fixed (2026-11-18, site only)

The games save under bare names (`freddy`, `freddy2`, `freddy3`, `fn4`, `sl`, `cn`,
`info`, `fnafw*`) relative to the working folder, which was the in-memory `/`, so
nothing reached IndexedDB. `web/games/fnaf/play/main.js` now runs the game with the
saved folder as its working folder and sends `./Assets.dat` to `/Assets.dat`. No new
game file needed. INI files are written when a frame ends (or the game quits), then
synced within 4 s. Checked muted on FNAF 4: save written, read back after a reload.
Saves made before this fix were never stored, so they can't be recovered.
