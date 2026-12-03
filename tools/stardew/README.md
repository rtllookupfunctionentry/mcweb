# Stardew Valley game file builder

Builds the file the site's Stardew Valley page loads (`Stardew_<build>.svgame`)
from **your own** Steam copy of Stardew Valley, the same way the Terraria
builder works: the game is compiled for the browser on your PC, and nothing of
Stardew Valley is downloaded, uploaded or hosted. The file is yours: keep it
private.

## Use

On a Windows PC with Stardew Valley (Steam) and Git for Windows, from this checkout:

```powershell
.\tools\install.ps1          # once: sets up Node.js
.\tools\stardew\build.ps1    # builds the game file into your Downloads folder
```

Then carry the `.svgame` file to the device you play on (USB stick, Google
Drive), open the Stardew Valley page in the launcher, and press **LOAD GAME FILE**.

The first build takes a while (30-60 minutes) and needs about 10 GB of free
disk space and 8 GB of RAM. Later builds reuse what they can. Options:

| Option | What it does |
| --- | --- |
| `--stardew DIR` | The game folder, if it isn't found from Steam |
| `--out FILE` | Where the game file goes |
| `--home DIR` | The build folder (default `%USERPROFILE%\.mcweb\stardew`) |
| `--interp` | No AOT compilation: a much quicker build, a slower game (testing) |
| `--from STEP` | Start at `tools`, `natives`, `decompile`, `prepare`, `publish` or `pack` |

## What it does

1. **tools**: installs, inside the build folder only, the .NET SDK and its
   WebAssembly tools (Microsoft), ilspycmd (NuGet), CMake (Kitware) and Ninja
   (GitHub releases). It clones FNA, SDL and LZ4 at pinned versions and applies the
   Terraria build's browser patches (`../terraria/patches/`), then
   `patches/FNA-stardew.patch`.
2. **natives**: builds SDL3, FNA3D and FAudio for the browser (threads, SIMD).
3. **decompile**: decompiles your `Stardew Valley.dll` and the libraries it
   builds against (`StardewValley.GameData`, `xTile`, `BmFont`, and
   `MonoGame.Framework` for its sound code). It also decompiles three types as
   C# 6 (see `localfuncs` below). It copies the plain .NET libraries the game
   ships (Lidgren.Network, the xxHash libraries).
4. **prepare** (`scripts/prepare.mjs`): copies the decompile to `port/` and
   fixes it:
   - `scripts/fixdecomp.mjs` fixes mechanical decompiler slips.
   - `scripts/localfuncs.mjs` puts back local functions ILSpy drops.
   - `scripts/webpatch.mjs` makes the browser edits:
     - the site in place of Steam, GOG or WeGame (no LAN co-op);
     - clipboard through SDL;
     - typed text through FNA.
   - `scripts/fnaxact.mjs` copies the game's own XACT sound classes into FNA.
5. **publish**: the .NET WebAssembly build (`project/StardewWeb`), AOT by default.
6. **pack**: writes the game file. It holds the build plus your `Content`
   folder, with the music taken out of the two wave banks (`scripts/xwb.mjs`).
   That leaves about 45 MB of sound instead of 475 MB.

## Sound

Sound effects and ambience play as on PC, through the game's own XACT code
(its cues, categories, volume curves and reverb) on top of FAudio. **The
music is left out**: the player asked for no music. Each song's entry stays in
the wave bank with no sound data, and the game plays it as silence of the same
length. Anything that waits for a song to end still works, such as the
mermaid show or events.

## Co-op, achievements, screenshots

The browser takes the place of Steam (`project/Shims/BrowserSDKHelper.cs`):

- **Co-op**: the game's own invite-code co-op. A farm open to co-op gets a
  6-letter code from the site's matchmaking (shown in chat, and in the game's
  Options → Show Invite Code); friends join with Co-op → Join → Enter Invite Code,
  or the launcher's Join button. The game's messages go over WebRTC data channels
  (`web/games/stardew/play/net.js`, using Terraria's matchmaking), compressed with
  the game's LZ4 (LZ4's own source, `project/StardewWeb/liblwjgl_lz4.c`). There's
  no LAN or IP join: browsers have no UDP. As with the game's LAN join, a friend
  can take any free farmhand.
- **Achievements**: the ones the game gives Steam are kept in the data folder
  (`StardewValley/achievements.txt`), and the site counts them as its own.
- **Map screenshots**: SkiaSharp's native library isn't built for browsers, so
  the part the game uses is managed code (`project/Shims/SkiaSharp.cs`). The page
  downloads each screenshot as the game saves it.

## Files

| File | What it is |
| --- | --- |
| `build.mjs`, `build.ps1` | The builder |
| `project/` | The .NET projects: the game, its libraries, `Shims` (the browser in place of Steam, and SkiaSharp), `StardewWeb` (the browser entry point) |
| `patches/FNA-stardew.patch` | FNA additions for the game: the members its MonoGame build has, and the bridge to the game's XACT code |
| `scripts/` | prepare, fixdecomp, localfuncs, webpatch, fnaxact, xact (cue and category reader), xwb (music strip), game-file (packer) |

The site page is `web/games/stardew/`. It holds the loader, the service
worker, the install worker and the game frame, and works like Terraria's.
Saves live in the browser's private file system under
`stardew/data/<account>/StardewValley/Saves`.
