# Stick Fight: The Game file builder

Builds the file the site's Stick Fight page loads
(`StickFight_<build>.sfgame`) from **your own** Steam copy of Stick Fight:
The Game. The game is rebuilt for the browser on your PC, and nothing of the
game is downloaded, uploaded or hosted. The file is yours: keep it private.

## Use

On a Windows PC with Stick Fight: The Game (Steam) and Git for Windows, from
this checkout:

```powershell
.\tools\install.ps1             # once: sets up Node.js
.\tools\stickfight\build.ps1    # builds the game file into your Downloads folder
```

It also needs **Unity 2021.3.45f1 with WebGL Build Support** (a free Personal
license is enough). Install Unity Hub, sign in, then install 2021.3.45f1 from
the download archive with the WebGL module. The builder finds it in the usual
places, or pass `--unity`.

Then carry the `.sfgame` file to the device you play on (USB stick, Google
Drive), open the Stick Fight page in the launcher, and press **LOAD GAME
FILE**.

The first build takes half an hour or more (Unity recompresses every texture)
and needs about 15 GB of free disk space. Later builds reuse what they can.
Options:

| Option | What it does |
| --- | --- |
| `--game DIR` | The game folder, if it isn't found from Steam |
| `--unity EXE` | Unity 2021.3.45f1's `Unity.exe`, if it isn't found |
| `--out FILE` | Where the game file goes |
| `--home DIR` | The build folder (default `%USERPROFILE%\.mcweb\stickfight`) |
| `--from STEP` | Start at `tools`, `export`, `patch`, `build` or `pack` |
| `--to STEP` | Stop after a step (`export` doesn't need Unity) |
| `--assetripper EXE` | An AssetRipper 2.0.0 already on this PC |

## What it does

1. **tools**: downloads AssetRipper 2.0.0 (GitHub release, checked by hash)
   into the build folder, and checks Unity is installed.
2. **export**: AssetRipper turns your game's files (Unity 5.6) into a Unity
   project.
3. **patch**: the browser edits (`scripts/webpatch.mjs`):
   - Online play: Steamworks.NET's calls are answered by `MCWebSteam`
     (`files/Assets/Plugins/MCWeb/`): a Steam lobby is a room on the site's
     relay, found by a 4-letter code, and P2P packets go over WebRTC
     (`web/games/stickfight/play/sf-net.js`). The game's Join box asks for a
     friend's code. Steam itself is never contacted.
   - Speed: the post-processing stack is replaced by one colour-grading pass
     (a lookup table baked from the game's own grading settings), cameras
     render without HDR, no shadows or soft particles, and the browser paces
     frames.
   - Controllers: an InControl profile for the browser's standard gamepads.
   - Nothing goes online by itself: Unity's analytics and crash reports and
     the game's install-attribution ping are off.
   - The game's own DLLs replace AssetRipper's copies; TextMeshPro's gets its
     old `UIVertex` fields fixed (`scripts/fixuv.cs`, with the Mono and Cecil
     that come with Unity); TextMeshPro's shaders come from Unity's own TMP
     package.
4. **build**: Unity's WebGL build (`files/Assets/MCWeb/Editor/MCWebBuild.cs`).
5. **pack**: the game file (`scripts/game-file.mjs`).

The edits were written for Stick Fight: The Game as on Steam in October 2026
(game version 25). If the game updates and an edit no longer fits, the patch
step stops and says which one.

## Files

- `scripts/`: webpatch, game-file, fixuv.
- `files/`: what the patch step adds to the project.
- The page side is in `web/games/stickfight/` (game page, unpacker, service
  worker, and the game frame in `play/`, with online play and the code box).
