# MC-Web porting guide: bringing a game to the site

This is the full reference for adding PC games to MC-Web. It is written for an AI agent or a
developer picking up the site with no history. The owner's own, plainer walkthrough is
`tools/porting/README.md`. Read this whole file before starting a port. Each section starts
with what to do, then explains why.

Contents:
1. Ground rules (read first)
2. How a game lives on the site (game file, page, catalog, notes)
3. The toolkit: `tools/porting/port.mjs`
4. Engine table: what can be ported and how hard it is
5. Recipes by engine (Godot, LÖVE, HTML5/Electron/NW.js/RPG Maker MV/MZ/Construct, Flash/AIR,
   Unity Mono, Unity IL2CPP, .NET XNA/FNA/MonoGame, Clickteam, GameMaker, Android, the rest)
6. After `port.mjs new`: the page text, art, catalog
7. Testing locally
8. Releasing: patch notes, Google Drive, the catalog, R2 hosting, deploy
9. Chromebook rules (performance and memory)
10. Lessons from every port so far (gotchas)
11. Reference: files, commands, tool versions

---

## 1. Ground rules

- **Translate, don't imitate.** A port converts or translates the game's *own* code and files
  (decompiled C#, the original .pck/.love/.swf, AssetRipper exports, Chowdren output) and runs
  them in the browser. Writing a look-alike game by hand is not a port and was refused for
  PvZ GW2 and others. When the code can't be translated (Unity IL2CPP, GameMaker YYC), a
  "rebuild" re-implements the logic but still loads every asset and data table from the player's
  own copy (Among Us, BTD6). Say which one it is.
- **The player supplies the game.** The site never ships game content by default. The builder
  runs on the player's PC against *their own installed copy* and makes a *game file*. The player
  loads that file on the game page. The page keeps it in the browser's Cache Storage.
- **Hosting game files needs a license.** `tools/host-files.mjs` uploads game files to the R2
  bucket so players can install them straight from the site. Only do this for a game when the
  owner says its makers gave **written permission**. (Pasted emails that all use one template
  were not accepted for BTD6, Minecraft or Horizon.) `port.json "hosted": true` is the switch,
  and `release --host` refuses without it.
- **Deploying is the owner's call.** The previous agent was told "dont deploy the site ever".
  Build and test locally. Give the owner the exact commands (section 8). Only deploy if the
  owner, in their own words in this conversation, tells you to.
- **File names**: game files are `<File>_<build>.<ext>`, e.g. `LuckBeALandlord_1.lbalgame`,
  `Minecraft_31.mcweb`. `<File>` has no spaces. `<build>` is the build number of the newest
  patch note that asks for a new game file.
- **Google Drive**: every new game file goes to `G:\My Drive\Downloads` (grouped games use
  subfolders: `Minecraft`, `FNAF Collection`, `Angry Birds Collection`). Copy it, check the hash,
  then remove that game's older file. `release --drive` does all of this.
- **Patch notes are part of every build** (section 8). They cover games only: never patch notes
  for the site's social features (calls, chat, friends, keybinds).
- **UI text is plain**: short plain sentences. No "bold title + tagline" bullet lists, no
  hype, no "coming soon" promises. Never show free-space numbers or low-space warnings from
  `navigator.storage.estimate()`.
- **Tests are quiet.** Mute any test page (game audio has played out loud on the owner's PC).
  Stop servers right after. Run at most 2 heavy jobs at once (AssetRipper, Unity, .NET AOT,
  Emscripten). The PC is 16 GB and crashed once when the owner was gaming. Don't test game
  builds in a browser unless the owner asks.
- **Storage**: keep the current build plus one older build per game on disk. Delete test
  browser profiles in `%TEMP%` and spent export folders when done.

---

## 2. How a game lives on the site

### 2.1 The game file
A gzip of:
```
MAGIC (8 ASCII bytes, e.g. "LANDLRD1")
u32 LE  header length
header  JSON: { format: 1, game: "<id>", id: "<16 hex>", version: "<text>", build: { number: N },
                entries: [ { path, bytes }, ... ] }
bytes   every entry's bytes, in entry order
```
`tools/porting/lib/util.mjs writeGameFile()` writes it (streamed, so multi-GB files are fine).
The page's `install-worker.js` reads it in a Worker, checks MAGIC and `game`, and writes each
entry to Cache Storage at `/games/<id>/play/Build/<path>`. Then it writes `__install.json`
(build number, file count, cache name). `sw.js` (the page's service worker) serves
`/games/<id>/play/Build/*` from that cache. That is how `play/index.html` loads engine files as
if they were on the server. Nothing from the game ever goes to the server.

### 2.2 The page: `web/games/<id>/`
| File | Job |
| --- | --- |
| `index.html` | The game page: LOAD GAME FILE, PLAY, update notice, disclaimer |
| `<id>.js` | Install state, update checks against patch notes, the play frame, the host object (`window.<Name>Host`) the frame calls |
| `<id>.css` | Page style (shares the site style) |
| `install-worker.js` | Unpacks the game file into Cache Storage |
| `sw.js` | Serves `play/Build/*` from Cache Storage |
| `play/index.html` + `play/main.js` | The engine frame: loads the engine from `Build/` and runs the game |

The host object gives the frame: `account` (separate saves per MC-Web account), `hookKeys(win)`
(the site's keybinds work inside the game), `started()`, `failed(msg)`, and per-game extras
(achievements, relay for online play). Saves are split per account. IndexedDB names get a
prefix through `globalThis.<ID>_DB`, which the builders patch into the engine's IDBFS `open()`
call. localStorage gets a `mcweb-<id>-<account>:` prefix.

### 2.3 The launcher lists
A game appears in the launcher only when it is in these places. `port.mjs wire` adds all of
them, right after Luck be a Landlord's entry each time:

| File | What |
| --- | --- |
| `web/launcher/launcher.js` | `ART_COLOUR`, `ART_PICS`, `NAMED_COVERS`, `GAME_FILE` (file ending), description (~line 2016), disclaimer (~line 2047) |
| `web/launcher/loading.js` | name on the loading cover |
| `web/launcher/builds.js` | `unpacked()` install check (~line 61), update help text (~line 107) |
| `web/social/core.js` | tagline (~line 252) |
| `web/social/ui.js` | `ICON_ART` |
| `web/games/space.js` | game list (storage page) |
| `web/site.css` | `.<id>-locked` selectors |
| `tools/stage-site.mjs` | page files, logos, `FOLDERS`, `ROUTES_UNLISTED` |
| `tools/host-files.mjs` | only for licensed (hosted) games |

Art files: `web/launcher/art/<id>-hero.webp` (1600×517), `<id>-capsule.webp` (600×900),
`web/launcher/logos/<id>.png` + `.webp` (640 wide), `<id>-icon.png` + `.webp` (256).
`port.mjs art` makes them from Steam's library cache
(`Steam/appcache/librarycache/<appid>/`) with ffmpeg. For non-Steam games, find official art
(Steam store, SteamGridDB, the publisher's press kit). Don't draw art. Drawn art was rejected,
and AI-made images got the owner's account moderated once.

### 2.4 The catalog (Cloudflare D1, database `mcweb-friends`)
Table `games`: `id, name, tagline, path, art, state ('live'|'soon'|'hidden'), open_to_all (0|1),
sort, created (ms), tag`. Rows are added by numbered files `friends/migrate-N.sql`.
`port.mjs new` writes the next one with `open_to_all 0`, so only admins (and people given
access) see the game until the owner opens it in **Admin > Game library**. Apply a migration:
```
npx wrangler d1 execute mcweb-friends --remote --file friends/migrate-N.sql
```

### 2.5 Patch notes
`patch-notes.json` → `games[<id>]` = list, newest first:
`{ build, date: "YYYY-MM-DD", title, newGameFile: true|false|"optional"|"recommended", changes: [..] }`.
- `true`: players must load the new file (the site shows Update Needed).
- `"optional"` / `"recommended"`: the new file is offered and the old one keeps working.
- `false`: site-side change only.

The game file's build number = the newest note whose `newGameFile` is not false.
`node tools/patch-notes.mjs check` validates. `sync` writes them to the live D1. Sync only
**after** the new game file is on Drive. Otherwise players get "Update Needed" for a file they
can't download yet. `tests/patch-notes.test.mjs` pins `GAME_FILE_BUILD` for a few hand-made
builders (terraria, goi, amongus, stickfight): bump it there too when you bump one of those.

---

## 3. The toolkit: `tools/porting/port.mjs`

```
node tools/porting/port.mjs detect "<game folder | .pck | .love | .swf | .exe | .apk>"
node tools/porting/port.mjs new "<game folder>" --id <id> --name "<Name>" [--developer --tagline --about --color --ext --appid --hosted --drive-folder --force]
node tools/porting/port.mjs build <id> [--game DIR] [--out FILE] [--from STEP] [--to STEP] [--unity EXE] [--keep-features]
node tools/porting/port.mjs note <id> --title "..." --change "..." [--change ...] [--new-file true|false|optional|recommended]
node tools/porting/port.mjs release <id> [--drive] [--catalog] [--notes] [--host] [--deploy] [--file F] [--force]
node tools/porting/port.mjs wire <id> [--apply]
node tools/porting/port.mjs art <id>
```
Layout:
```
tools/porting/
  port.mjs                  the command line
  lib/util.mjs              paths, Steam lookup, downloads, zip reading, game file writer, notes
  lib/detect.mjs            engine detection + verdict (auto/semi/manual/rebuild/no)
  lib/scaffold.mjs          new page from a template game, catalog migration, first note, art, wire
  lib/release.mjs           note, Drive copy, catalog, notes sync, hosting, deploy
  lib/engines/godot.mjs     Godot 3/4 (.pck or embedded in .exe)
  lib/engines/love.mjs      LÖVE (.love or fused .exe)
  lib/engines/html.mjs      Electron/NW.js/HTML5/RPG Maker MV/MZ/Construct
  lib/engines/flash.mjs     Flash/AIR via Ruffle
  lib/engines/unity.mjs     Unity Mono: AssetRipper -> Unity WebGL (steps)
  templates/unity/Editor/MCWebBuild.cs   the batch build script copied into the project
  templates/flash/main.js                the generic Ruffle frame
tools/<id>/port.json        per-game settings, written by `new`
tools/<id>/build.mjs        one-line wrapper: runs `port.mjs build <id>`
```
Work and cache folder: `%USERPROFILE%\.mcweb\` (override with `MCWEB_HOME`). Godot templates
are cached in `godot-templates/<ver>`, Ruffle in `ruffle/`, love.js in `lovejs-11.4.1/`,
AssetRipper in `assetripper/`, Unity exports in `<id>/`. Drive folder:
`MCWEB_DRIVE` (default `G:\My Drive\Downloads`).

`port.json` fields: `id, name, developer, engine, route, template, game` (install folder),
`main` (.love/.swf/.exe), `pck, exe, ext, magic, dbVar, host, file, appid, migration, hosted,
driveFolder, color, tagline`. Edit by hand when needed. In JSON, paths use `/` or `\\`.

What each command does:
- `detect` only reads files. It prints the engine, the verdict, the route, evidence, and
  engine-specific warnings (Steamworks, Photon, Wwise, HDRP, encrypted packs...).
- `new` copies the closest finished page (`TEMPLATES` in scaffold.mjs: godot3→landlord,
  godot4→domekeeper, love→balatro, html→cookieclicker, flash→henrystickmin,
  unity→gettingoverit). It renames names, ids, magic, file ending, host object and DB variable
  in one pass, then lists lines that still mention the old game. It also writes `port.json` +
  `build.mjs`, the migration, patch note build 1 ("<Name> is here", newGameFile true), the art,
  and wires the launcher lists. Wiring can be re-run safely: an entry already right after
  Landlord's is skipped. `--force` remakes the page and reuses the game's own migration.
- `build` dispatches on `route`. It writes `Downloads\<File>_<build>.<ext>` (the build number
  comes from patch notes) and warns above 1.5 GB.
- `release` runs only the steps you flag (section 8).

Tested on 2026-11-28: detect over the installed Steam library. Real builds: Cookie Clicker
(Electron, 464 files, 35 MB), a LÖVE 11.4 game, a Godot 3.5.1 pack (store tag blanked, save DB
patched). Wire apply + re-run, notes, the full `new` flow (then reverted), and the Unity route's
`tools` step. Not run end to end: the Unity export/build (no Unity installed at the time) and
Flash. Check those the first time they're used.

---

## 4. Engine table

| Engine (how to recognise it) | Verdict | Route | Done on MC-Web |
| --- | --- | --- | --- |
| Godot 3.x (`*.pck`, or a pck glued to the exe: trailer `u64 size + "GDPC"`) | auto | official web template + the game's pck | Luck be a Landlord, Brotato |
| Godot 4.x | auto (4.0–4.2 run on 4.3) | `web_nothreads_release.zip` + pck | Dome Keeper |
| Godot C# (GodotSharp.dll, `data_*_windows`) | no | Godot can't export C# to the web | — |
| LÖVE (`love.dll`, `.love`, zip at the end of the exe) | auto | love.js 11.4.1 compat | Balatro |
| Electron (`resources/app.asar` or `resources/app/`) | auto | page + shim | Cookie Clicker |
| NW.js / HTML5 / Construct 2-3 (`package.nw`, `nw.dll`, `c2/c3runtime.js`) | auto | page + shim | — |
| RPG Maker MV/MZ (`js/rpg_core.js`, `js/rmmz_core.js`) | auto | page + shim | — |
| Flash (`.swf`) / Adobe AIR | auto | Ruffle | Henry Stickmin Collection |
| Unity Mono (`<Game>_Data/Managed/Assembly-CSharp.dll`) | semi | AssetRipper → Unity WebGL | Getting Over It, Stick Fight, Escapists 2, PEAK |
| Unity HDRP | no (in practice) | would need URP conversion | — |
| Unity IL2CPP (`GameAssembly.dll`, `il2cpp_data`) | rebuild | Cpp2IL/Il2CppDumper + Ghidra + AssetRipper assets | Among Us, BTD6 |
| .NET XNA / FNA / MonoGame (`FNA.dll`, `MonoGame.Framework.dll`, `.xnb`) | manual | ILSpy → patches → FNA+SDL3 wasm → .NET wasm AOT | Terraria, Stardew Valley |
| Clickteam Fusion 2.5 (`PAMU`/`PAME` in the exe) | manual | Chowdren → C++ → Emscripten | FNAF Collection (8 games) |
| Android APK, Unity inside (`assets/bin/Data`) | semi | AssetRipper like Unity Mono | — |
| Android APK, native (`lib/*.so`) | manual | ARM emulator page | Angry Birds Collection |
| GameMaker (`data.win`) | manual | UndertaleModTool + GML translator; YYC builds have no bytecode at all | Deltarune (to Roblox, not the site) |
| Ren'Py (`renpy/`, `game/`) | semi | RenPyWeb, same SDK version | — |
| RPG Maker 2000/2003 (`RPG_RT.ldb`) | semi | EasyRPG Player web build | — |
| RPG Maker XP/VX/VX Ace (`.rgss*a`) | manual | mkxp-z built with Emscripten | — |
| Adventure Game Studio (`acsetup.cfg`, `.ags`) | semi | AGS Emscripten build | — |
| GoldSrc (`valve/`, `.wad`) | semi | Xash3D FWGS Emscripten | Counter-Strike 1.6 (later removed) |
| Defold (`game.arcd`, `game.dmanifest`) | semi | Defold web engine, same version | — |
| DOS | semi | js-dos bundle | — |
| Old 32-bit Windows native | manual | Boxedwine (x86 + Wine in wasm), slow | — |
| Python (pygame) | manual | pygbag; needs source (pyinstxtractor + decompiler) | — |
| Java (plain Swing) | manual | CheerpJ | — |
| Java LWJGL (Minecraft-like) | manual (huge) | the site's own GraalVM WasmGC route | Minecraft 26.2 |
| Rust game (own source) | manual | wasm32 build | Horizon |
| HashLink (`hlboot.dat`) | manual/no | no web HashLink runtime | — |
| Haxe OpenFL native (`lime.ndll`) | no | use an old Flash build if one exists | — |
| Unreal (`Content/Paks`) | no | stream it | — |
| Source (`.vpk`, `bin/engine.dll`) | no | stream it | — |
| Native C/C++ unknown | no | stream it (`tools/stream-app`) | — |
| PvZ2 Gardendless (already a web game) | special | own launcher page | Gardendless |

---

## 5. Recipes

### 5.1 Godot (auto)
```
node tools/porting/port.mjs detect "C:\...\steamapps\common\Game"
node tools/porting/port.mjs new "C:\...\Game" --id game --name "Game" --developer "Studio" --tagline "..." --about "..." --color "#336699"
node tools/game/build.mjs
```
What the builder does (`lib/engines/godot.mjs`, same as `tools/landlord`, `tools/domekeeper`):
1. Finds the pack: `*.pck` next to the exe, or embedded. For an embedded pack it cuts
   `[start, start+size)` out to `%MCWEB_HOME%\<id>\game.pck` (the trailer gives the size).
2. Reads the header (`GDPC`, format, version). Format 1 (Godot 3): file count at offset 84,
   entries from 88. Format 2 (Godot 4.0–4.3): flags at 20, file base at 24, count at 96,
   entries from 100, +4 bytes per entry. Encrypted packs (flag bit 1) stop the build.
3. Finds `res://project.binary` and **blanks `_custom_features`**. Steam/Epic builds set
   `steam`/`epic` there and take store-only code paths that crash without the store. The value
   is overwritten in place with `x` characters, so sizes stay the same. `--keep-features`
   skips this.
4. Downloads the export templates (`github.com/godotengine/godot-builds/releases`,
   `<ver>-stable/Godot_v<ver>-stable_export_templates.tpz`). Only the web zip entry is fetched,
   using range requests (`remoteZipEntry`). Godot 3: `webassembly_release.zip`, trying the exact
   version, then major.minor, then 3.6, then 3.5.3. Godot 4: `web_nothreads_release.zip`
   (4.0–4.2 use 4.3). No-threads builds don't need cross-origin isolation, and Chromebooks run
   them better.
5. Patches the engine's IDBFS `indexedDB().open(name, …)` to prefix `globalThis.<ID>_DB` (saves
   per account).
6. Game file entries: `godot.js`, `godot.wasm`, `godot.audio.worklet.js`, `game.pck`.

Fixes by hand, when needed:
- **GDNative/GDExtension/GodotSteam** can't load. If the game calls Steam without checking
  `Engine.has_singleton("Steam")`, patch its script. Godot 3 scripts are text or `.gdc`
  bytecode; decompile with gdsdecomp (GDRE Tools), edit, re-pack with GDRE or godotpcktool.
- **Encrypted packs**: get the key with gdke (or by scanning the exe), then build web
  templates with `SCRIPT_AES256_ENCRYPTION_KEY` set (Godot's web build docs, emsdk + scons).
  That's a big job.
- **Brotato** (Godot 3.7-dev1): the epic tag had to be blanked. The pack is large, so it is
  split into parts in Cache Storage.
- Windows-only file paths (`OS.get_executable_path()`, `user://` is fine) need script patches.

### 5.2 LÖVE (auto)
`lib/engines/love.mjs` (same as `tools/balatro`):
1. Takes the `.love`, or the zip glued to the end of a fused `Game.exe` (`zipStart()` finds the
   end-of-central-directory and works back to the first local header).
2. Downloads `love.js-11.4.1.tgz` from the npm registry and takes `src/compat/love.js` and
   `love.wasm` (the compat build has no SharedArrayBuffer, so no cross-origin isolation is
   needed).
3. Patches the IDBFS DB name the same way as Godot.
4. Entries: `love.js`, `love.wasm`, `game.love`.

Fixes by hand:
- `conf.lua` with `t.version` below 11: colours went from 0–255 to 0–1, and other APIs changed.
- `love.thread`: love.js compat has no threads. Move the thread's work onto the main thread
  (Balatro's save/load thread was rewritten as a direct call).
- FFI (`require("ffi")`) and native Lua modules (Steam) don't exist. Stub them.
- Large games: love.js loads the whole .love into memory, so keep it small. Recompress PNGs
  only if they're bloated, and never resize sprite sheets.

### 5.3 HTML5: Electron, NW.js, RPG Maker MV/MZ, Construct (auto)
`lib/engines/html.mjs` (same idea as `tools/cookieclicker`):
1. Reads `resources/app.asar` (its own parser), `resources/app/`, `package.nw` (a zip), or the
   game's web folder (`www/` for RPG Maker).
2. Skips native modules (`.node/.dll/.exe`), `greenworks`, `steamworks.js`, and
   `node_modules/electron*`.
3. Finds the start page: `package.json main` if it is .html. Otherwise it reads Electron's main
   script for `loadFile()/loadURL()` and falls back to `index.html`, `www/index.html`,
   `src/index.html`. It reports Electron start/preload scripts: whatever the preload gave the
   page (`window.steam`, file saves) is missing on the site.
4. Injects the shim into the start page: `<base href>` to the Build folder, the site's key hook,
   per-account prefixes for localStorage and IndexedDB, and do-nothing `require()`,
   `process`, `nw` objects. It lists every `require('fs'|'electron'|'greenworks'|…)` in the
   game's own code.
5. Writes a root `index.html` that opens the start page.

Fixes by hand:
- Saves through `fs`/`electron-store`/`nw` file APIs: redirect them to localStorage (patch the
  game's save function). RPG Maker MV/MZ already fall back to localStorage when not on NW.js
  (`Utils.isNwjs()` false), so they mostly just work.
- Steam achievements/cloud via greenworks: remove the calls (or guard them). The game pages
  have no achievement hook today; site achievements live in `tools/achievements.mjs` + the
  API, so adding one per game is site work.
- Cookie Clicker runs without its preload's Steam layer because the game checks for it before
  using it. Games that don't check need their calls guarded.

### 5.4 Flash and Adobe AIR (auto)
`lib/engines/flash.mjs` + `templates/flash/main.js` (same idea as `tools/henrystickmin`):
1. Gets the newest Ruffle "web-selfhosted" zip from the GitHub releases API (cached).
2. Entries: Ruffle's js/wasm, `game.json` (`{ main, air, width, height }`), and `game/<rel>`
   for every file in the main swf's folder (games load other swfs/xml by relative path).
3. The frame loads `game/<main>` with `base` = its folder, and saves SharedObjects in
   localStorage per account.

Fixes by hand: AIR-only APIs (`flash.filesystem.File`, `NativeWindow`, `NativeApplication`)
need bytecode patches (JPEXS FFDec edits AS3 and saves). Henry Stickmin's AIR menus were
patched this way. Check Ruffle's AVM2 compatibility for the game (ruffle.rs/compatibility).

### 5.5 Unity Mono (semi): AssetRipper → Unity WebGL
Proof: Getting Over It (Unity 2020.3, `tools/gettingoverit`), Stick Fight (5.6 → built in
2021.3.45f1, `tools/stickfight`), The Escapists 2 (2017-era, `tools/escapists2`,
`docs/ESCAPISTS2_PORT.md`), PEAK (Unity 6000.3, URP, `tools/peak`, `docs/PEAK_PORT.md`).

Needs: Unity Hub with a Unity editor plus **WebGL Build Support**. Use the game's major
version, or 2021.3.45f1 for games older than 2020 (5.x/2017/2018/2019 projects upgrade fine
into 2021.3 and build far better for the web). AssetRipper 2.0.0 is downloaded by the tool. A
32 GB pagefile helps on 16 GB PCs.

Steps (`port.mjs build <id>`; `--from` / `--to` pick a step range):
1. **tools**: AssetRipper 2.0.0 (`github.com/AssetRipper/AssetRipper/releases/2.0.0`,
   sha-checked), plus finding Unity (Hub's install folder, or `--unity`).
2. **export**: starts AssetRipper's headless web API. `POST /Settings/Update`
   (`EXPORT_SETTINGS`: scripts as decompiled C#, Unity project layout, …),
   `POST /LoadFolder` (the game folder), `POST /Export/UnityProject` →
   `%MCWEB_HOME%\<id>\export\ExportedProject`.
3. **patch**: copies `templates/unity/Editor/MCWebBuild.cs` to `Assets/MCWeb/Editor`, writes
   `Assets/csc.rsp` with `-define:DISABLESTEAMWORKS;MCWEB`, and restores the game's **original
   DLLs** for plugins AssetRipper rewrote badly (e.g. `Rewired_Core.dll`). It deletes
   UnityEngine module DLLs that clash with the editor's and `steam_api*`. It writes everything
   that still needs a hand fix to `%MCWEB_HOME%\<id>\port-todo.txt` (Steam calls, dummy shaders,
   Photon, …).
4. **build**: `Unity.exe -batchmode -quit -projectPath … -buildTarget WebGL -executeMethod
   MCWebBuild.Build -mcwebOut …`. It prints the `error CS` lines when scripts don't compile. Fix
   them in `Assets/` and re-run `--from build`.
5. **pack**: the four build files become `loader.js`, `framework.js`, `game.wasm`, `game.data`.

What `MCWebBuild.cs` sets, and why:
- WebGL 2 only, IL2CPP Release, **Low** stripping (AssetRipper projects break on higher).
- No Unity compression and no Unity data caching: the site gzips the whole game file and keeps
  unpacked files in Cache Storage.
- `WebGL.template = "APPLICATION:Minimal"`: AssetRipper leaves it empty, and the build fails.
- Before 2021.2: `linkerTarget = Wasm` and `-s BINARYEN_TRAP_MODE=clamp`. Desktop C# turns
  NaN→int casts into junk; old wasm traps instead. GOI froze without this.
- Textures capped at `-mcwebMaxTexture` (default 1024) and crunched. **Sprite sheets keep their
  size**: AssetRipper stores sprite rects in sheet pixels, so shrinking a sheet cuts every
  sprite wrong (PEAK build 4).
- Audio: Vorbis quality 0.5, CompressedInMemory, **no preload**, load in background. Preloading
  compressed clips fails on WebGL ("Cannot load audio data").
- Removes preloaded ShaderVariantCollections. PEAK's title screen froze 110 s linking 575 GL
  programs.
- Uses build-settings scenes, or every scene if none are listed.

The hand work that is normal for Unity ports:
- **Steamworks.NET**: `DISABLESTEAMWORKS` removes most of it. Calls that remain (`SteamAPI.Init`,
  `SteamUser`, achievements) need `#if !MCWEB` or a stub class. Lobbies/P2P → the site relay
  (Stick Fight and Escapists 2 do online play with room codes over the site's relay; PEAK
  answers Photon in the browser).
- **Photon PUN**: offline mode for single player. For online play, answer Photon over the site
  relay (Escapists 2 `MCWebNet.cs`, PEAK build 2/3).
- **Shaders**: AssetRipper exports compiled shaders as dummies (pink or invisible). Built-in
  pipeline: map them to Unity's own shaders with the same names/properties. Custom shaders:
  translate the DXBC disassembly to HLSL by hand (Escapists 2: 46 shaders; PEAK: 163 URP shaders,
  `tools/peak/SHADERS.md`). Watch for D3D's flipped V: use `#if UNITY_UV_STARTS_AT_TOP`
  (Escapists 2 build 3 was upside down).
- **Wwise**: no web runtime for old Unity. Convert the banks to Unity audio or ship silent
  (Escapists 2 shipped silent, the owner's call). FMOD has an HTML5 build, but versions must
  match.
- **Addressables / AssetBundles** (`StreamingAssets/aa`): bundles carry D3D-only shaders. Export
  them with AssetRipper and merge them into the project as normal scenes (PEAK maps:
  `scripts/unityfs.mjs`, `merge-map.mjs`).
- **Input System**: projects on the new Input System need Active Input Handling = Both.
- **Threads/Tasks**: WebGL has no threads. `Thread.Start` and `Task.Run` work loops must become
  coroutines or run inline. `Thread.Sleep` in the main loop freezes the tab.
- **File IO**: `Application.persistentDataPath` works (IDBFS, synced by Unity). Raw
  `System.IO` on other paths doesn't.
- **Big builds**: Unity can be killed during the wasm link (commit memory).
  `tools/peak/scripts/finish-bee.mjs` finishes the build from Bee's graph. Kill leftover
  `VBCSCompiler.exe` and `Unity.exe` between runs.

### 5.6 Unity IL2CPP (rebuild)
The C# was compiled to native code (`GameAssembly.dll` + `global-metadata.dat`). There is no
code to translate automatically.
1. AssetRipper still exports every scene, prefab, texture, sound, ScriptableObject and data
   table.
2. Il2CppDumper or Cpp2IL (with `global-metadata.dat`) gives class/field/method names and
   offsets. Ghidra (with the dumper's script) shows the method bodies as pseudo-C.
3. Write a web build (Unity WebGL, or a lighter custom engine) that loads the player's
   assets/data and re-implements the logic from the decompiled pseudo-C. Among Us
   (`docs/AMONGUS_REBUILD.md`) and BTD6 (`docs/BTD6_REBUILD.md`, own TypeScript/WebGL engine,
   data from the game's JSON and AssetBundles) are the examples. This takes weeks, so tell the
   owner it is a rebuild before starting.

### 5.7 .NET XNA / FNA / MonoGame (manual)
Proof: Terraria (`tools/terraria`, XNA 4 → FNA) and Stardew Valley (`tools/stardew`,
MonoGame). Read both READMEs. They are full working builders.
1. **tools**: .NET SDK + `wasm-tools` workload, ilspycmd, CMake, Ninja, FNA and SDL at pinned
   versions with the browser patches in `tools/terraria/patches/`.
2. **natives**: SDL3, FNA3D, FAudio built with Emscripten (threads + SIMD).
3. **decompile**: `ilspycmd` the game's exe/dll and embedded libraries (Terraria has
   `ReLogic.dll` inside the exe).
4. **prepare**: `fixdecomp.mjs` fixes decompiler slips (local functions ILSpy drops, ref locals,
   switch-on-string). `webpatch.mjs` makes the browser edits: no Steam, browser sockets
   (PeerJS/WebRTC over the site's signal server: the relay only accepts ids starting with
   `mcweb-`, and the signal message shape must match PeerJS's own), saves in IDBFS, text input,
   clipboard.
5. **publish**: .NET wasm AOT (`PublishTrimmed` is required for AOT), max heap 2 GB.
6. **pack**: build output + the game's `Content/` folder (Stardew strips music out of the
   wave banks: 475 → 45 MB).

Rules learned:
- **No busy-waits.** `while (!done) {}` / `SpinWait` on the browser thread deadlocks the GC at
  its safepoint. Use `MONO_SLEEP_ABORT_LIMIT` and make waits yield.
- Static constructors run in a different order. Terraria's `Main` static setup must not run
  before `LaunchGame`.
- MonoGame games: swap MonoGame for FNA (API-compatible) and keep the game's own XACT/sound
  classes (`fnaxact.mjs`).

### 5.8 Clickteam Fusion 2.5 (manual)
FNAF Collection (`docs/FNAF_PORT.md`, `FNAFPort/tools/run_all.sh`): Chowdren (the open-source
Clickteam → C++ converter, Anaconda-based) converts the exe's data to C++. Emscripten builds it
to wasm. A runtime patch layer (`patch_base.py`) handles saves, audio (MP3) and timers. Every
Clickteam extension the game uses needs a Chowdren implementation. Use whole-number math where
Clickteam does (FNAF build 3 power meter).

### 5.9 GameMaker (manual, often impossible)
`data.win` holds VM bytecode, unless the game was built with **YYC** (compiled to C++; the
CODE chunk is empty), and then there is nothing to translate. UndertaleModTool can decompile
VM bytecode to GML. A translator from GML to JS, plus a web GameMaker runtime of our own, is a
weeks-long project. (The Deltarune Roblox port did GML → Luau.) Tell the owner before starting.

### 5.10 Android APK
- Unity inside (`assets/bin/Data`): treat it like Unity Mono or IL2CPP (`lib/*/libil2cpp.so`
  means IL2CPP).
- Native (`lib/armeabi-v7a/*.so`, no Unity): the Angry Birds route. An ARM emulator page runs
  the game's own `.so` with shims for the Android APIs it calls. Hook mpg123 by address and turn
  off webp NEON for speed. Slow to load. See the Angry Birds milestone notes.

### 5.11 The rest (none done on MC-Web yet; same page pattern applies)
For each one, make the page from the closest template by hand (copy `web/games/landlord`,
rename) and write a `build.mjs` that packs the engine files + the game's data with
`writeGameFile()`.
- **Ren'Py**: download the Ren'Py SDK of the game's version (`renpy/vc_version.py`) and the
  `renpyweb` add-on. Put the game's `game/` folder into an SDK project and run Build Web. Pack
  the web output.
- **RPG Maker 2000/2003**: EasyRPG Player's web build (`easyrpg.org/player`, `index.js` +
  `.wasm`) + the game folder (with an `index.json` made by EasyRPG's `gencache`). Saves go to
  IDBFS, so patch the DB name.
- **RPG Maker XP/VX/VX Ace**: mkxp-z needs building with Emscripten (Ruby + SDL2). The RGSS
  archives (`.rgss3a`) are read as is. Large job.
- **AGS**: build the AGS engine's Emscripten port (`github.com/adventuregamestudio/ags`, Web
  folder) and pack the game's `.ags` (or the exe's data).
- **GoldSrc**: Xash3D FWGS Emscripten + the game's `valve/` (or mod) folder. CS 1.6 ran this way
  but was removed from the site.
- **Defold**: needs `dmengine.js/wasm` of the exact version the game was built with
  (`d.defold.com`), + `game.arcd/arci/dmanifest/projectc`.
- **DOS**: js-dos (`js-dos.com`), bundle the folder as `.jsdos` (a zip with
  `.jsdos/dosbox.conf`).
- **Old Windows 32-bit**: Boxedwine has a wasm build. Expect slowness. Last resort.
- **Python**: pygbag (`pygame-web`) packs pygame games for the web. It needs the source:
  pyinstxtractor + pycdc/decompyle3, which often fails on Python 3.9+.
- **Java**: plain Java/Swing jars → CheerpJ (needs a license for commercial use). LWJGL games →
  the GraalVM WasmGC route the site built for Minecraft (very large).
- **No route** (Unreal, Source, native C++, HDRP, Godot C#): the site's streaming app
  (`tools/stream-app`, the owner's PC streams to the browser) is the answer.

---

## 6. After `port.mjs new`

1. **Page text**: the copy says the new name everywhere, but the *descriptions* still describe
   the template game (e.g. "cards", "slot machine"). Fix:
   - `web/games/<id>/index.html` (intro text, how-to list, controls)
   - the description and disclaimer in `launcher.js` (from `--about`, `--developer`)
   - the tagline in `social/core.js`
   - the patch note text in `patch-notes.json`

   Check every line `new` listed as still naming the template.
2. **Template-specific code** in `web/games/<id>/<id>.js` and `play/main.js`: Balatro's
   page has Balatro-only bits (its save-thread shim), Cookie Clicker's has its Steam
   replacement, and so on. Read the frame code once and remove what doesn't apply.
3. **Art**: check the 6 files exist and look right. Re-run `port.mjs art <id>` after
   setting `appid` in `port.json`. Use official art only.
4. **Catalog**: `friends/migrate-N.sql` is ready but not applied (`release --catalog`
   applies it). `sort` is the next free number. `tag` can be `'Testing'` for the badge.
5. **Grouped games** (collections like FNAF/Angry Birds) need launcher code beyond the lists:
   copy what the FNAF entries do in `launcher.js` (search `fnafcollection`).

---

## 7. Testing locally

- Quick check that a game file is well formed (header, sizes, entries): read it back with the
  snippet in section 11.
- The game page needs sign-in, so a real test runs the whole site locally:
  1. `node tools/stage-site.mjs` (→ `dist/site`).
  2. `npx wrangler pages dev dist/site --persist-to <dir>`.
  3. Fill the local D1: apply `friends/schema.sql` and every `friends/migrate-*.sql` to the
     local database (`npx wrangler d1 execute mcweb-friends --local --persist-to <dir> --file …`,
     or node:sqlite on the sqlite file under `<dir>`).
  4. Insert an admin account and a session row whose token hash is `sha256("a" * 64)`. Fetch
     once with `Authorization: Bearer <"a"*64>`, then reload. (Cookies `__Host-lsid` aren't
     sent by headless Chrome on http://127.0.0.1. Curl with a Cookie header works.)
  5. Open `http://127.0.0.1:8788/games/<id>/`, load the game file, PLAY. **Mute the page**
     first.
- Simpler for the owner: deploy with the catalog row at `open_to_all 0`. Only admins see the
  game, so they can test on the real site, then open it to everyone in Admin > Game library.
- Test on a Chromebook-class machine (or Chrome with CPU 4× slowdown and the window at
  1366×768) before calling a port done (section 9).

---

## 8. Releasing (the order matters)

```
node tools/porting/port.mjs note <id> --title "..." --change "..." --new-file true   # for every new build
node tools/<id>/build.mjs                                                            # makes <File>_<build>.<ext> in Downloads
node tools/porting/port.mjs release <id> --drive                                     # Drive copy, hash checked, old build removed
node tools/porting/port.mjs release <id> --catalog                                   # FIRST release only: applies the migration
node tools/porting/port.mjs release <id> --notes                                     # patch-notes check + sync to live D1
node tools/porting/port.mjs release <id> --host                                      # ONLY licensed games (port.json hosted:true)
node tools/porting/port.mjs release <id> --deploy                                    # node tools/deploy-site.mjs
```
Flags can be combined in one call (`--drive --catalog --notes --deploy`). They run in the
order above. `release` refuses `--host` when `hosted` is false. It warns if `--notes` would
announce a new file that isn't on Drive.

- **Deploy** = `node tools/deploy-site.mjs` from the mcweb root (never from `dist/`: then
  Functions are missing and the API goes down). It runs `node --check` on the site scripts,
  stages, and deploys to every Pages project in its `PROJECTS` list (mcweb, backuplauncher, and
  the others). Both addresses must always match. Needs `npx wrangler login` once.
- **Site-only changes** (page fixes, no new game file): note with `--new-file false`, then
  `--notes --deploy`.
- **R2 hosting** (licensed only):
  - Create the bucket once: `npx wrangler r2 bucket create mcweb-games`.
  - `node tools/host-files.mjs --dry` shows what would go up.
  - `--remote --only <id>` uploads from the Drive folder in 256 MiB parts with an `index.json`.
    `functions/api/files/[[path]].js` serves them, and the launcher shows INSTALL.
  - Add the game to `host-files.mjs` (wire does it when `--hosted`).
- **Never** commit or log secrets (TURN credentials, API keys, the Open Cloud key).

---

## 9. Chromebook rules

The site's main players use school Chromebooks: 4 GB RAM (some 8), weak GPUs (Intel UHD/ARM
Mali), Chrome only, often small screens (1366×768) and touchpads.
- **Memory is the limit.** A game file over ~1.5 GB, or a wasm heap over ~1–1.5 GB, will crash
  4 GB machines. Cap textures (1024; 2048 only for key art), crunch/DXT-compress, Vorbis 0.5,
  strip unused audio (Stardew's music out of the wave banks), cut levels/maps if needed (PEAK
  ships a chosen subset).
- **No threads unless needed**: no-threads builds (Godot `web_nothreads`, love.js compat, Unity
  threadsSupport off) avoid cross-origin isolation and SharedArrayBuffer memory overhead.
- **Never preload everything**: no audio preload, no ShaderVariantCollection preload, load
  scenes on demand. First-frame time matters more than steady FPS.
- **Shaders**: WebGL 2 / GLES3 only. Every unique shader variant costs a link on first use,
  which shows up as a stutter. Fewer keywords, simpler materials. Forward rendering (PEAK
  switched from deferred).
- **Lowest settings by default**: shadows off/low, post-processing off, resolution scale to
  fit, 30–60 FPS cap. (The launcher marks small machines with `html.lx-low`; the game frame
  can't see it, so bake low defaults into the build, as PEAK build 3 did.)
- **Big downloads**: the site stores unpacked files in Cache Storage parts (32 MB parts for
  Minecraft). Don't ask for persistent storage prompts. Don't show free-space numbers.
- **Input**: touchpad right-click (the site maps R in inventories for Minecraft), pointer lock
  re-taken after menus, keys hooked through `host.hookKeys` so site shortcuts keep working.
- **Hidden tabs**: browsers throttle background tabs. Pause the main loop when hidden instead of
  letting timers pile up (Escapists 2 pauses/resumes the Emscripten main loop).
- **Measure**: Chrome DevTools Performance with 4× CPU slowdown and the Memory panel. A port
  isn't done until it loads and plays there.

---

## 10. Lessons from every port (gotchas)

| Port | Lesson |
| --- | --- |
| Getting Over It | AssetRipper rewrote `Rewired_Core.dll` badly: put the game's own back. BINARYEN clamp needed on 2020.3. Template must be `APPLICATION:Minimal`. Preloaded audio fails on WebGL. |
| Stick Fight | Unity 5.6 → 2021.3 upgrade works. Online play = site relay room codes instead of Steam lobbies. A controller mapping fix was needed in the browser. |
| The Escapists 2 | 46 shaders translated from DXBC. D3D V-flip left in camera compositing (`UNITY_UV_STARTS_AT_TOP`). Wwise → shipped silent. Photon answered over the relay. Text inline icon quads (Unity 2019+ skips whitespace). |
| PEAK | 16 GB PC ran out of commit memory during the link (`finish-bee.mjs`). ShaderVariantCollection preload = 110 s freeze. Sprite sheets must keep their size. Map bundles carry D3D-only shaders. Light volume at half resolution. Watch Unity's memory with a watchdog. |
| Terraria | GC safepoint deadlocks from busy-waits. Static init order. Max heap 2 GB. AOT needs PublishTrimmed. PeerJS signal shape. Relay id prefix `mcweb-`. |
| Stardew Valley | ILSpy drops local functions (`localfuncs.mjs`). Keep the game's XACT classes. Music stripped (no music on the site, the owner's call). |
| Luck be a Landlord / Brotato / Dome Keeper | Blank `_custom_features`. Patch the IDBFS name. Godot 4.0–4.2 on 4.3 no-threads. Brotato's pack split into cache parts. |
| Balatro | love.thread → main thread. love.js compat. |
| Cookie Clicker | Electron app: the page in `resources/app/src`, start/preload scripts unused; the game already checks for Steam. |
| Henry Stickmin | AIR API patches with FFDec. Ruffle self-hosted. Saves per account in localStorage. |
| FNAF | Chowdren + Emscripten. Whole-number math. MP3 sounds. Save paths. |
| Angry Birds | ARM emulator page. mpg123 hooked by address. webp NEON off. 2 min load for Go! (not shipped fast). |
| Among Us / BTD6 | IL2CPP = rebuild: assets from the player's copy, logic re-written from Ghidra pseudo-C and data tables. |
| Plague Inc, Ultimate Chicken Horse | Removed after shipping broken ("broken as hell", sprites never drew right). Test the whole game, not the title screen. |
| CS 1.6 | Removed later. Don't host files without a license. |
| All | Ship sooner: after quick checks, release and iterate on reports instead of stacking more internal QA rounds. |

---

## 11. Reference

Read a game file's header:
```
node -e "const b=require('zlib').gunzipSync(require('fs').readFileSync(process.argv[1]));const n=b.readUInt32LE(8),h=JSON.parse(b.toString('utf8',12,12+n));console.log(b.toString('latin1',0,8),h.game,h.build,h.entries.length,'ok:',12+n+h.entries.reduce((a,e)=>a+e.bytes,0)===b.length)" "C:\Users\<you>\Downloads\Game_1.ext"
```
Tool versions and sources (pinned where it matters):
| Tool | Where | Used for |
| --- | --- | --- |
| Godot export templates | github.com/godotengine/godot-builds releases | Godot 3/4 web engine |
| love.js 11.4.1 | registry.npmjs.org/love.js | LÖVE |
| Ruffle (latest web-selfhosted) | github.com/ruffle-rs/ruffle releases | Flash/AIR |
| AssetRipper 2.0.0 | github.com/AssetRipper/AssetRipper releases | Unity export |
| Unity 2021.3.45f1 / 2020.3.48f1 / 6000.3.x + WebGL Build Support | Unity Hub | Unity WebGL builds |
| Il2CppDumper / Cpp2IL, Ghidra | GitHub, ghidra-sre.org | IL2CPP rebuilds |
| ilspycmd, .NET SDK + wasm-tools, CMake, Ninja, emsdk | NuGet, Microsoft, Kitware, GitHub | .NET ports, natives |
| FNA, SDL3, FNA3D, FAudio | GitHub (pinned in tools/terraria) | XNA/MonoGame ports |
| Chowdren | github (Anaconda fork) | Clickteam |
| UndertaleModTool | GitHub | GameMaker data.win |
| gdsdecomp (GDRE Tools), godotpcktool | GitHub | Godot pack edits |
| JPEXS FFDec | GitHub | SWF edits |
| ffmpeg | ffmpeg.org (winget install ffmpeg) | launcher art |
| wrangler | npm (npx) | D1, R2, Pages deploy |

Related docs: `tools/porting/README.md` (the owner's guide), `docs/PEAK_PORT.md`,
`docs/ESCAPISTS2_PORT.md`, `docs/FNAF_PORT.md`, `docs/AMONGUS_REBUILD.md`,
`docs/BTD6_REBUILD.md`, `docs/GARDENDLESS.md`, `docs/BACKUP_SITE.md`, `tools/terraria/README.md`,
`tools/stardew/README.md`, `tools/gettingoverit/README.md`, `tools/stickfight/README.md`.
