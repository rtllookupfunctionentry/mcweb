# Among Us game file builder

Builds the file the site's Among Us page loads (`amongus-game-<id>.augame`)
from **your own** Steam copy of Among Us. Among Us can't be ported (its code
is compiled to native code with IL2CPP, and online play runs on Innersloth's
servers), so the page runs MC-Web's own rebuild of the game
(`web/games/amongus/play/`). The game file holds what the rebuild reads from
your copy: art, maps, screens, sounds and text. Nothing of the game is
downloaded, uploaded or hosted. The file is yours: keep it private.

## Use

On a Windows PC with Among Us (Steam) and Git for Windows, from this checkout:

```powershell
.\tools\install.ps1          # once: sets up Node.js
.\tools\amongus\build.ps1    # builds the game file into your Downloads folder
```

Then carry the `.augame` file to the device you play on (USB stick, Google
Drive), open the Among Us page in the launcher, and press **LOAD GAME FILE**.

The first build takes 10-30 minutes and needs about 5 GB of free disk space
(the export is 3.5 GB) and 8 GB of RAM. Later builds reuse the export. No
Unity is needed. Options:

| Option | What it does |
| --- | --- |
| `--game DIR` | The game folder, if it isn't found from Steam |
| `--out FILE` | Where the game file goes |
| `--home DIR` | The build folder (default `%USERPROFILE%\.mcweb\amongus`) |
| `--from STEP` | Start at `tools`, `export`, `pack` or `file` (`--from export` after a game update) |
| `--to STEP` | Stop after a step |
| `--assetripper EXE` | An AssetRipper 2.0.0 already on this PC |

## What it does

1. **tools**: downloads AssetRipper 2.0.0 (GitHub release, checked by hash)
   into the build folder.
2. **export**: AssetRipper turns your game's files into a Unity project.
3. **pack** (`build-pack.mjs`): reads the export into the pack: The Skeld and
   the lobby (walls, rooms, vents, consoles, doors), every screen the rebuild
   draws (the game's own prefabs), the player's animations, the task screens,
   the sounds, fonts and the English text, and the free cosmetics (hats,
   visors, skins with `Free` set; found through the game's Addressables
   catalog, `Among Us_Data\StreamingAssets\aa\catalog.json`). Paid and
   collaboration cosmetics are left out: there's no way to check what a
   player bought.
4. **file**: the game file (`scripts/game-file.mjs`).

Written against Steam build 25134893 of Among Us. If an update moves
something the pack reads, the pack step says what it couldn't find (in
`pack.log` in the build folder).

## Files

- `build-pack.mjs` and `scripts/`: the pack (reading Unity's YAML, prefabs,
  sprites, animations, maps, screens, text and cosmetics), and the game file.
- `dev.mjs`: a local server for working on the rebuild. It serves the page
  with an unpacked pack instead of the browser copy, and stands in for the
  site's relay so tabs on one PC can play together:
  `node tools/amongus/dev.mjs 8840 <pack folder>`, then
  `http://localhost:8840/games/amongus/play/?debug`.
- The page side is in `web/games/amongus/` (game page, unpacker, service
  worker, and the rebuild itself in `play/`). How the rebuild works and what
  is still guessed: `docs/AMONGUS_REBUILD.md`.
