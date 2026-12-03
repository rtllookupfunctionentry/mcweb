# Plague Inc: Evolved game file builder

Builds the file the site's Plague Inc page loads
(`plague-game-<id>.plaguegame`) from **your own** Steam copy of Plague Inc:
Evolved. The game is rebuilt for the browser on your PC, and nothing of the
game is downloaded, uploaded or hosted. The file is yours: keep it private.

## Use

On a Windows PC with Plague Inc: Evolved (Steam) and Git for Windows, from
this checkout:

```powershell
.\tools\install.ps1        # once: sets up Node.js
.\tools\plague\build.ps1   # builds the game file into your Downloads folder
```

It also needs **Unity 6000.3.21f1 with Web Build Support** (the game's own
Unity version; a free Personal license is enough). Install Unity Hub, sign in,
then install 6000.3.21f1 from the download archive with the Web module. The
builder finds it in the usual places, or pass `--unity`.

Then carry the `.plaguegame` file to the device you play on (USB stick, Google
Drive), open the Plague Inc page in the launcher, and press **LOAD GAME FILE**.

The first build takes an hour or more (Unity recompresses every texture) and
needs about 15 GB of free disk space and 8 GB of RAM. Later builds reuse what
they can. Options:

| Option | What it does |
| --- | --- |
| `--game DIR` | The game folder, if it isn't found from Steam |
| `--unity EXE` | Unity 6000.3.21f1's `Unity.exe`, if it isn't found |
| `--out FILE` | Where the game file goes |
| `--home DIR` | The build folder (default `%USERPROFILE%\.mcweb\plague`) |
| `--from STEP` | Start at `tools`, `export`, `patch`, `build` or `pack` |
| `--to STEP` | Stop after a step (`export` doesn't need Unity) |
| `--assetripper EXE` | An AssetRipper 2.0.0 already on this PC |

## What it does

1. **tools**: downloads AssetRipper 2.0.0 (GitHub release, checked by hash)
   into the build folder, and checks Unity is installed.
2. **export**: AssetRipper turns your game's files into a Unity project.
3. **patch**: the browser edits (`scripts/webpatch.mjs`):
   - The disease simulation is the game's own native `PlagueExternal.dll`
     (x86-64 Windows code). A browser can't run it, so the build carries an
     x86-64 emulator (`emu/`), and the game's calls into the DLL go to it
     (`files/Assets/MCWeb/MCWebPlague.cs`,
     `files/Assets/Plugins/WebGL/MCWebPlague.c`). Your copy of the DLL is
     packed into the game file. The data the DLL works on gets the exact
     field offsets it was built for, and the game checks them when it starts.
   - Steam is never started. Your progress (unlocks, completion, genes,
     achievements) and saves are kept in the browser's storage
     (`files/Assets/MCWeb/MCWebSteam.cs`). DLC stays locked.
   - Nothing goes online: no crash reports (Sentry), analytics (Google,
     Ndemic), news, or score posts.
   - The intro video is skipped (a WebGL build can't prepare its webm, so the
     splash waited forever): the game takes its own "video off" path.
   - Not in the browser version: multiplayer (co-op and versus), custom
     scenarios (Steam Workshop and Ndemic's server) and the Scenario Creator
     (a Windows program). Their menu entries say so.
   - The game's own DLLs replace AssetRipper's rewritten copies, and the
     engine modules AssetRipper kept as plugins are removed (Unity has its own).
   - Shaders: AssetRipper can't recover shader source (every shader comes out
     as a placeholder that only draws its texture). The game's own shaders
     (UI, map, models, Amplify Color, the camera effects) are rewritten from
     their compiled D3D11 programs in `files/Assets/Resources` and
     `files/Assets/Shader`, at the placeholders' paths so they keep their
     GUIDs. Post Processing's come from the package in Unity's install folder
     (`com.unity.postprocessing-3.5.4.tgz`, so the patch step needs Unity too)
     and take over the placeholders' `.meta` files.
   - Animation clips the old Animation component plays are marked legacy, and
     `.wav` files AssetRipper wrote with zero sizes get their real sizes.
4. **build**: Unity's WebGL build (`files/Assets/MCWeb/Editor/MCWebBuild.cs`).
   Textures keep their size: the menus' sprite sheets are found by pixel
   position.
5. **pack**: the game file (`scripts/game-file.mjs`).

The edits were written for Plague Inc: Evolved 1.24.0.8. If the game updates
and an edit no longer fits, the patch step stops and says which one.

## The emulator

`emu/x64emu.c` runs the DLL's x86-64 code (the instructions MSVC's compiler
and C runtime use, SSE2 included, with x86's exact floating-point rules),
loads it like Windows would, and stands in for the few KERNEL32 functions it
imports. Its tests compare it with the real DLL, call by call:

- `emu/test/native`: a .NET program that calls the real DLL on random game
  data and records every call (arguments, callbacks, return value and the
  data afterwards);
- `emu/test/replay.c`: replays the recording in the emulator (built with
  Emscripten, run with Node) and reports any byte that differs;
- `emu/test/coverage.mjs`: which of the DLL's instructions the recording
  reached.

`scripts/layout.mjs` works out the field offsets the DLL expects from the
game's own scripts.
