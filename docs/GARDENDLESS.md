# PvZ2 Gardendless on the launcher

Status 2026-10-22: **deployed** (Pages 0ab5feba with the speed-ups below; migrate-4 applied to remote D1).
Signed-in play on production and a real-Chrome service worker are not yet
checked. Same idea as
Minecraft: each player loads their own download, and nothing from the game is
hosted here except its logo and app icon (the user's choice).

## How it works

1. The player downloads the Windows build from pvzge.com (`pvzge-<version>.exe`,
   about 1.2 GB; a Tauri app) and picks it with **LOAD GAME FILE** on
   `/games/gardendless/`. It isn't run, only read.
2. `pvzge-file.js` finds the game's files inside the .exe: Tauri embeds them
   brotli-compressed in `.rdata`, behind a table of 32-byte records (key ptr/len,
   value ptr/len). 0.14.0 has 8,439 files. Paths are checked (no `..`, no `//`,
   no control bytes) and a few files must be present, or it's refused.
3. `install-worker.js` (up to 4 module workers) unpacks into Cache Storage under
   `/games/gardendless/play/…`:
   - **Sound is skipped** (every `.mp3`, plus any `.zip` holding only sound:
     the game's 116 MB music archive). The user decided the game plays muted.
   - PNGs from 256 KB up become **WebP at quality 0.9** (about 1/8 the size).
   - Text-like files are stored deflate-raw (`x-gd-enc`).
   - 0.14.0: **220 MB stored, 4,253 files, about 90 s** on the dev PC (was
     1.46 GB with sound and PNGs). With half-size sheets: about 95 MB, 34-42 s.
   - A stopped install picks up where it stopped (the partial cache is kept).
4. `sw.js` (scope `/games/gardendless/play/`) serves the game frame from that cache:
   - It also maps the game's absolute paths (`/assets/…`, `/cocos-js/…`).
   - It injects `bridge.js` into `index.html`.
   - Sound requests get about 1 s of silent MP3; skipped archives get an empty zip.
   - It patches the game's `"New Player"` default to the account name.
5. `bridge.js` runs first in the frame:
   - **Per-account localStorage.** The prefix is `gardendless:<userId>:`, so each
     account keeps its own save.
   - **Tauri shim.** It answers the wrapper's calls: window, fs (GP Next's files
     live in the save storage), dialog, opener, events, deep-link and drpc stubs.
   - **Startup fullscreen call ignored.** The game's `set_fullscreen` at startup
     is skipped unless a player's click or key triggered it.
   - **Player name.** Players still named "New Player" take the account's name.
6. `gardendless.js` runs the page:
   - Install, with checks for storage space, a persistence request, and that the
     browser hasn't cleared storage partway.
   - Play: fullscreen; Quit shows when playing in a window.
   - Social overlay on P, forwarded from the frame. The Social button hides
     while the game runs, because the game has buttons in every corner.
   - Save backup and restore (`.json`).

Saves and installs are per browser. On another device, the player downloads the
.exe there and loads it. Saves move with **Back up save** / **Restore save**.

## Speed and memory (2026-10-22, deployed in Pages 0ab5feba)

Everything below is in `sw.js` (text patches to the engine `cocos-js/_virtual_cc-*.js`,
the game's `assets/main/index.js`, `src/settings.json` and import packs, plus
helpers injected into the frame after the bridge), `install-worker.js` and
`gardendless.js`. Each patch is an exact-string replace, so a different game
version that changed the code just goes unpatched.

- **Cache lookups are exact** (no `ignoreSearch`, which read the whole cache on
  every lookup: about 1.5 s a file).
- **Materials:** the game re-assigns the same material to every plant and zombie
  each frame, and the engine rebuilt its copies each time. Now the new values
  are copied into the existing copies (`GardendlessRefreshMaterial`).
- **Half-size animation sheets** on devices with 4 GB or less, or screens 900 px
  tall or less (`HALF_SHEETS`): stored at half width and height, a quarter of
  the graphics memory. The engine is told to go by the sheet data's size. An
  install from before is converted once from the cache (`lighten`, no .exe
  needed); sheets already halved (`x-gd-half`) are skipped.
- **Animation stepping when slow:** if, after a scene's first 240 frames,
  frames come 15% late and the game's own work fills most of each frame, the
  DragonBones animations step every other frame by twice the time, until the
  next scene. Real time is used, so the speed button and 30 Hz screens don't
  trigger it.
- **Idle cameras skipped:** a level has 11 cameras, each a render pass. Ones
  with nothing to draw and nothing lasting to clear are dropped from the frame,
  as is the 2048x1280 see-through picture camera (and drawing it to the screen)
  while it's empty: 5 of 11 in a level on the dev PC.
- **Render-texture pictures at half size** (2048x1280 to 1024x640) in the import
  packs (only files of 4 KB or less are read).
- **Pictures decoded off the main thread** (the engine's ImageBitmap path, which
  it ships turned off), and big ones let go once on the graphics chip
  (`GardendlessReleaseImage`). Upload time at start-up: 772 to 138 ms.
- **No 2 s splash wait,** and the game starts loading during its 1.33 s fade
  instead of after it. Start-up to the main menu: about 6.5 s to 4 s on the dev PC.
- **Install:** the music zip is recognised from its last MB, streamed
  (`BrotliDecode.chunks`, added to the vendored decoder), not unpacked whole
  (it took about 330 MB at once). Workers: up to one per core (the page no
  longer keeps a core for itself), still at most 4 and fewer on 4 GB or less.

Not tried on a real Chromebook. Measured in headless Chrome on the dev PC
(fast GPU), so graphics-chip savings weren't measurable there.
Rejected: DragonBones frame caching (memory), PNG instead of WebP (6x storage).

## Deploying (needs the user's OK)

1. Apply `friends/migrate-4.sql` to remote D1, after a backup. It adds the
   library row. Alternatively, add the game from the admin panel.
2. `node tools/stage-site.mjs && npx --yes wrangler@4.146.0 pages deploy dist/site --project-name=mcweb --branch=main`

## Testing notes

- `tests/gardendless.test.mjs` covers:
  - the reader against a fake PE;
  - the bridge: saves, names, fullscreen and fs;
  - the real `sw.js` in a vm, against a fake cache, including every speed patch;
  - the slow-animation stepping and the music-zip check.
- The desktop app's browser pane can't register service workers. Local play
  tests used a harness that runs the real `sw.js` in Node against a copy of the
  pane's own install. A real-Chrome run of the actual service worker is still
  untested.

## Follow-ups

- The game and its mod loader (GP Next, which can load npm mods) run on the
  site's own origin. Moving the frame to an isolated origin would contain them.
- Newer Gardendless (0.15.0) is out: loading it should just work, but it hasn't
  been tried.
