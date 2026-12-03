# Terraria game file builder

Builds the file the site's Terraria page loads (`terraria-game-<id>.tgame`)
from **your own** Steam copy of Terraria. It is the same idea as Minecraft's
game file: the game is compiled for the browser on your PC, and nothing of
Terraria is downloaded, uploaded or hosted. The file is yours: keep it private.

## Use

On a Windows PC with Terraria (Steam) and Git for Windows, from this checkout:

```powershell
.\tools\install.ps1          # once: sets up Node.js
.\tools\terraria\build.ps1   # builds the game file into your Downloads folder
```

Then carry the `.tgame` file to the device you play on (USB stick, Google
Drive), open the Terraria page in the launcher, and press **LOAD GAME FILE**.

The first build takes a while (30-60 minutes) and needs about 15 GB of free
disk space and 8 GB of RAM. Later builds reuse what they can. Options:

| Option | What it does |
| --- | --- |
| `--terraria DIR` | The game folder, if it isn't found from Steam |
| `--out FILE` | Where the game file goes |
| `--home DIR` | The build folder (default `%USERPROFILE%\.mcweb\terraria`) |
| `--interp` | No AOT compilation: a much quicker build, a slower game (testing) |
| `--from STEP` | Start at `tools`, `natives`, `decompile`, `prepare`, `publish` or `pack` |

## What it does

1. **tools**: installs, inside the build folder only: the .NET SDK and its
   WebAssembly tools (Microsoft), ilspycmd (NuGet), CMake (Kitware) and Ninja
   (GitHub releases), and clones FNA and SDL at pinned versions with the
   patches in `patches/`.
2. **natives**: builds SDL3, FNA3D and FAudio for the browser (threads, SIMD).
3. **decompile**: decompiles your `Terraria.exe` and the `ReLogic.dll` inside it.
4. **prepare**: copies the decompile to `port/`, fixes what the decompiler gets
   wrong (`scripts/fixdecomp.mjs`) and makes the browser edits
   (`scripts/webpatch.mjs`: no Steam, browser sockets and world codes,
   saves in browser storage, typing, clipboard, and so on).
5. **publish**: the .NET WebAssembly build of `project/` with AOT compilation.
6. **pack**: the game file: the build plus your `Content` folder.

The edits were written for Terraria 1.4.5.8. If Terraria updates and an edit
no longer fits, the prepare step stops and says which one.

## Files

- `project/`: the browser build's projects and the C# that runs Terraria in a
  page (`TerrariaWeb/`) plus small replacements for Windows-only parts (`Shims/`).
- `scripts/`: prepare, fixdecomp, webpatch, postpublish and game-file.
- `patches/`: changes to FNA, SDL3-CS and FNA3D for the browser.
- The page side is in `web/games/terraria/` (game page, unpacker, service
  worker, and the game frame in `play/`).
