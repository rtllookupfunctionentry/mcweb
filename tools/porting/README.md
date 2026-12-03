# Adding games to MC-Web yourself

## The easy way: the app

Open `dist/MCWeb Game Porter.exe`. If it asks where your project is, choose the
`mcweb` folder in Settings. To run from source, use
`node tools/porting/app/server.mjs` from the project folder.

Choose **Add a new game** to check an installed game, make its page, review its
text and images, and build its file. Open an existing game to see its patch
notes and release options. Review each release step before confirming it.
Use **Settings** to change the Drive folder or sign in to Cloudflare.
Use **Quit** to close the app after the current task finishes.

If a game needs manual work, its detection screen includes an **AI handoff**.
Select **Copy prompt** and paste it into your coding assistant.

For supported games, **Create and build** creates the game page and library
files, runs the game builder, and stages a local website build. **Build
website** can stage the website again after you review the result.

Use **Add an application** to select a local EXE or installation folder.
Supported installations use the regular build pipeline and appear under Apps in Launcher.

## The command-line guide

This folder holds a script that does most of a port for you. You point it at a game you have
installed, and it:
- works out what engine the game uses
- makes the game's page on the site
- builds the game file players load
- adds the patch notes
- copies the file to Google Drive
- puts the game in the site's library

This guide walks through all of it in order. If something here isn't clear, the full
technical guide is `docs/PORTING-GUIDE.md`. Give that file to any AI you use later and it will
know how everything fits together.

All commands are typed in **PowerShell**, from the `mcweb` folder:
```powershell
cd "C:\Users\matts\Downloads\Claude\mcweb"
```

---

## 1. One-time setup

Install these once. Each is a normal installer:

| Program | Why | How |
| --- | --- | --- |
| Node.js (LTS) | runs every script | nodejs.org, or `winget install OpenJS.NodeJS.LTS` |
| ffmpeg | makes the launcher art | `winget install Gyan.FFmpeg` |
| Google Drive for desktop | the game files players download | already set up: `G:\My Drive\Downloads` |
| Unity Hub | only for Unity games | unity.com/download. Then install a Unity version **with "WebGL Build Support"** ticked |

Sign in to Cloudflare once (for the library, patch notes and deploying):
```powershell
npx wrangler login
```
A browser window opens. Sign in to the Cloudflare account that owns the site.

The script keeps its downloads (engines, tools) in `C:\Users\matts\.mcweb`. You can delete
that folder any time. It downloads them again when needed.

---

## 2. Step 1: what engine is the game?

Install the game on Steam (or anywhere), then:
```powershell
node tools/porting/port.mjs detect "C:\Program Files (x86)\Steam\steamapps\common\GAME FOLDER"
```
To find the folder: Steam → right-click the game → Manage → Browse local files, then copy
the address bar.

It prints something like:
```
  Engine:  Godot 3.5.1
  Verdict: AUTOMATIC: port.mjs builds it
  Route:   godot
```
What the verdicts mean:

| Verdict | What you do |
| --- | --- |
| **AUTOMATIC** | The script does everything. Carry on with step 2. Godot, LÖVE, HTML5/Electron, RPG Maker MV/MZ, Flash games. |
| **PARTLY AUTOMATIC** | Unity games. The script does the big steps. Usually some of the game's code needs small fixes, so expect to ask an AI or a programmer for help with the errors it prints. |
| **A PORTING PROJECT** | Terraria-style .NET, Clickteam, GameMaker and so on. Days to weeks of real work. Hand `docs/PORTING-GUIDE.md` to an AI and work through it together. |
| **REBUILD ONLY** | Unity IL2CPP games (like Among Us). The code can't be translated. Only a full rebuild works. |
| **NO BROWSER ROUTE** | Unreal, Source and native games. Use streaming instead. |
| **No game here** | The folder has no game in it (often leftover mod files from an uninstalled game). Install the game first. |

The lines starting with `-` are warnings about that game (Steam, online play, sound
system). Read them.

---

## 3. Step 2: add the game to the site

```powershell
node tools/porting/port.mjs new "C:\...\steamapps\common\GAME FOLDER" --id mygame --name "My Game" --developer "Studio Name" --tagline "One short line about it." --about "Two or three sentences for the game's info panel." --color "#2c6e49"
```
What to fill in:
- `--id`: short, lowercase, letters and digits only, no spaces (`hollowknight`, `celeste`).
  It is used in the address (`/games/hollowknight/`) and in file names. Don't change it
  later.
- `--name`: the real name, as players see it.
- `--developer`: who made it. It goes in the "not an official product" line.
- `--tagline`: one short plain sentence (120 characters at most).
- `--about`: 2-3 plain sentences.
- `--color`: the game's main colour as a hex code (pick one from the game's logo or art).
- `--hosted`: **only** add this if the game's makers gave you written permission to share the
  game file. Without it, players load their own copy (the normal way).
- `--drive-folder "Folder Name"`: only if the game belongs in a subfolder on Drive (like
  "FNAF Collection").

It makes:
- `web/games/mygame/`: the game's page, copied from the closest finished game and renamed
- `tools/mygame/build.mjs` and `tools/mygame/port.json`: the builder and its settings
- `friends/migrate-NN.sql`: the line that adds the game to the library (not sent yet)
- patch note build 1 in `patch-notes.json`
- the launcher art, taken from Steam (`web/launcher/art/` and `web/launcher/logos/`)
- the game's entries in all the launcher lists

At the end it prints **"Still to do by hand"**. Do those:
1. **Text**: the page is copied from another game, so the words describing gameplay are still
   that game's. Open `web/games/mygame/index.html` in any text editor (Notepad works; VS Code
   is nicer). Rewrite the intro and the how-to-play text in plain words. Also open
   `patch-notes.json`, search for `"mygame"`, and check the first note's wording.
2. **Art**: open the 6 new files in `web/launcher/art` and `web/launcher/logos` and check they
   are the right game. If the game isn't on Steam, get official art (store page, SteamGridDB,
   the maker's press kit) and save it with the same names and sizes:
   - `mygame-hero.webp`: 1600×517, wide banner
   - `mygame-capsule.webp`: 600×900, tall cover
   - `mygame.png` and `mygame.webp`: logo, 640 wide, see-through background
   - `mygame-icon.png` and `mygame-icon.webp`: 256×256

   Never use AI-made or drawn art.

---

## 4. Step 3: build the game file

```powershell
node tools/mygame/build.mjs
```
This makes `C:\Users\matts\Downloads\MyGame_1.mygamegame`: the file players load on the game
page. The number is the build number (from the patch notes). The ending comes from `--ext`
(default `<id>game`).

- **Godot / LÖVE / HTML / Flash**: takes seconds to a minute.
- **Unity**: takes a long time (an hour or more) and goes in steps: tools → export → patch →
  build → pack. If it stops at **build** with `error CS…` lines, those are code errors in the
  exported project (at `C:\Users\matts\.mcweb\mygame\export\ExportedProject\Assets`). Fix them
  (an AI can read the errors and fix them), then carry on from where it stopped:
  ```powershell
  node tools/mygame/build.mjs --from build
  ```
  The file `C:\Users\matts\.mcweb\mygame\port-todo.txt` lists other things that usually need a
  fix (Steam calls, online play, shaders).
- If the game is installed somewhere else, add `--game "D:\path\to\the game"`.
- If it warns the file is over 1.5 GB: Chromebooks with 4 GB of RAM will crash. See
  `docs/PORTING-GUIDE.md` section 9 for how to shrink it.

---

## 5. Step 4: try it

The safest way to test is on the real site, hidden. New games start **hidden from players**:
only admins (you) can see them until you open them up.

1. Do step 6 below (release) **without** opening it to everyone.
2. On the site, open the game, press LOAD GAME FILE, pick the file from Downloads, and play.
   Play past the menus: some ports looked fine on the title screen and broke later.
3. Try it on a Chromebook if you can.
4. When it's good: **Admin > Game library** → open it to everyone.

(Testing fully on your own PC without deploying is possible but fiddly: see
`docs/PORTING-GUIDE.md` section 7.)

---

## 6. Step 5: release it

Run these in this order. Each one can also be run on its own later.

```powershell
node tools/porting/port.mjs release mygame --drive
```
Copies the newest game file to `G:\My Drive\Downloads` (or its subfolder), checks the copy
matches, and removes that game's older file from Drive. Players download from there.

```powershell
node tools/porting/port.mjs release mygame --catalog
```
**First release only.** Adds the game to the site's library (hidden from players until you
open it in Admin > Game library).

```powershell
node tools/porting/port.mjs release mygame --notes
```
Checks the patch notes and sends them to the live site. Only do this **after** `--drive`,
otherwise players see "Update Needed" for a file that isn't on Drive yet.

```powershell
node tools/porting/port.mjs release mygame --deploy
```
Puts the new page live on both site addresses (the main site and the backup). It checks the
site's scripts first and stops if one is broken.

All in one go (first release):
```powershell
node tools/porting/port.mjs release mygame --drive --catalog --notes --deploy
```

### Hosting the file on the site (licensed games only)
If the makers gave you written permission (and you used `--hosted`, or set `"hosted": true` in
`tools/mygame/port.json`), players can install straight from the site instead of downloading
from Drive:
```powershell
npx wrangler r2 bucket create mcweb-games
```
(only the very first time, for any game), then:
```powershell
node tools/porting/port.mjs release mygame --drive --host
```

---

## 7. Updating a game later

Every new build gets a patch note first:
```powershell
node tools/porting/port.mjs note mygame --title "Faster loading" --change "The game loads about twice as fast." --change "Fixed the music cutting out." --new-file true
```
`--new-file`:
- `true`: players must load the new file (the site says Update Needed).
- `optional` / `recommended`: a new file is offered, and the old one still works.
- `false`: you only changed the website, so there is no new file.

Then:
```powershell
node tools/mygame/build.mjs
```
```powershell
node tools/porting/port.mjs release mygame --drive --notes --deploy
```
(For a website-only change with `--new-file false`, skip the build and `--drive`.)

Write patch notes in plain words, one change per `--change`. Only for games: never for the
site's chat, calls or friends features.

---

## 8. Where everything is

| What | Where |
| --- | --- |
| The game's page | `web/games/<id>/` |
| Its builder + settings | `tools/<id>/build.mjs`, `tools/<id>/port.json` |
| Game files you built | `C:\Users\matts\Downloads\<Name>_<build>.<ext>` |
| Game files players get | `G:\My Drive\Downloads\` |
| Patch notes | `patch-notes.json` |
| Library entries | `friends/migrate-NN.sql` (applied with `--catalog`) |
| Launcher art | `web/launcher/art/`, `web/launcher/logos/` |
| Downloaded tools, Unity exports | `C:\Users\matts\.mcweb\` |
| Everything, in detail | `docs/PORTING-GUIDE.md` |

---

## 9. When something goes wrong

| Message | Fix |
| --- | --- |
| `the site already has web/games/<id>` | You already made it. Use another id, or add `--force` to make the page again. |
| `the game folder … isn't there` | Add `--game "C:\path\to\the game"`, or fix `"game"` in `tools/<id>/port.json`. |
| `port.json isn't valid JSON` | In that file, Windows paths need `\\` or `/` (`C:/Games/My Game`). |
| `no Unity with WebGL Build Support` | Unity Hub → Installs → the version → Add modules → WebGL Build Support. |
| Unity `error CS…` lines | Code errors in the export. Fix them in the `Assets` folder it names (ask an AI with the errors), then `--from build`. |
| `the pack is ENCRYPTED` | Godot game with an encrypted pack. Needs a key and a custom engine: a porting project. |
| `wire MISSING` | One launcher list changed shape. Add the game there by hand (copy Luck be a Landlord's line next to it). |
| `G:\My Drive\Downloads isn't there` | Start Google Drive for desktop. |
| `wrangler` asks to log in | `npx wrangler login`. |
| Game loads but saves vanish | The engine's save code wasn't patched. Check the build output for a "save database" warning. |
| Black/pink screen in a Unity game | Shaders came out as placeholders. See `docs/PORTING-GUIDE.md` 5.5 "Shaders". |
| Chromebook crashes | File or memory too big. See `docs/PORTING-GUIDE.md` section 9. |

Run `node tools/porting/port.mjs help` any time to see every command.
