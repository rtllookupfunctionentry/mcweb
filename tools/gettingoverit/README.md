# Getting Over It game file builder

Builds the file the site's Getting Over It page loads
(`gettingoverit-game-<id>.goigame`) from **your own** Steam copy of Getting
Over It with Bennett Foddy. The game is rebuilt for the browser on your PC, and
nothing of the game is downloaded, uploaded or hosted. The file is yours: keep
it private.

## Use

On a Windows PC with Getting Over It (Steam) and Git for Windows, from this
checkout:

```powershell
.\tools\install.ps1               # once: sets up Node.js
.\tools\gettingoverit\build.ps1   # builds the game file into your Downloads folder
```

It also needs **Unity 2020.3.48f1 with WebGL Build Support** (the game's own
Unity version; a free Personal license is enough). Install Unity Hub, sign in,
then install 2020.3.48f1 from the download archive with the WebGL module. The
builder finds it in the usual places, or pass `--unity`.

Then carry the `.goigame` file to the device you play on (USB stick, Google
Drive), open the Getting Over It page in the launcher, and press
**LOAD GAME FILE**.

The first build takes an hour or more (Unity recompresses every texture) and
needs about 20 GB of free disk space and 8 GB of RAM. Later builds reuse what
they can. Options:

| Option | What it does |
| --- | --- |
| `--game DIR` | The game folder, if it isn't found from Steam |
| `--unity EXE` | Unity 2020.3.48f1's `Unity.exe`, if it isn't found |
| `--out FILE` | Where the game file goes |
| `--home DIR` | The build folder (default `%USERPROFILE%\.mcweb\gettingoverit`) |
| `--from STEP` | Start at `tools`, `export`, `patch`, `build` or `pack` |

## What it does

1. **tools**: downloads AssetRipper 2.0.0 (GitHub release, checked by hash)
   into the build folder, and checks Unity is installed.
2. **export**: AssetRipper turns your game's files into a Unity project.
3. **patch**: the browser edits (`scripts/webpatch.mjs`): no Steam, no summit
   chat room (a finished run goes to the offline ending, and the page shows the
   MC-Web fastest-climbs board), the run time sent to the page, browser input,
   rebuilt shaders (AssetRipper can't export them, so `files/` has hand-written
   ones and the official Post Processing and TextMesh Pro shaders are copied
   from your Unity install), and lightmaps at half size.
4. **build**: Unity's WebGL build (`files/Assets/MCWeb/Editor/MCWebBuild.cs`):
   crunched textures capped at 1024 (2048 for the pot), smaller audio
   loaded as it plays.
5. **pack**: the game file (`scripts/game-file.mjs`).

The edits were written for Getting Over It 1.7. If the game updates and an
edit no longer fits, the patch step stops and says which one.

## Files

- `scripts/`: webpatch and game-file.
- `files/`: what the patch step adds to the project: shaders, the page bridge
  (`Assets/MCWeb/`, `Assets/Plugins/WebGL/mcweb.jslib`) and the build script.
- The page side is in `web/games/gettingoverit/` (game page, unpacker,
  service worker, and the game frame in `play/`).
