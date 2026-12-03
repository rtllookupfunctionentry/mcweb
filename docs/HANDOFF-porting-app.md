# Handoff: turn the MC-Web porting toolkit into a Windows app (.exe)

For: ChatGPT (or any coding agent). Written 2026-11-28 by Claude, who built the toolkit.
Read this whole file first, then `tools/porting/README.md` and `docs/PORTING-GUIDE.md`.

## 1. The goal

The owner adds games to their website (MC-Web) with command-line scripts in `tools/porting/`.
They want **one double-clickable Windows program** that does the same work:
- buttons and forms instead of typed commands
- plain, simple wording (the owner is not a programmer)
- a decent-looking UI
- clear progress and plain error messages

Everything the app does must call the **existing, tested logic** in `tools/porting/lib/`. Don't
rewrite porting logic. The app is a new front end over it.

## 2. What exists today (don't break it)

Repo root: `C:\Users\matts\Downloads\Claude\mcweb` (no git; back up the files you change before
editing). Node 22 is installed (`node -v` → v22.17.1).

```
tools/porting/
  port.mjs                 command line: detect | new | build | note | release | wire | art | help
  lib/util.mjs             paths (ROOT, DOWNLOADS, HOME_BASE=~/.mcweb), Steam lookup (steamLibraries,
                           steamAppId, findInstalled), download(), unzip, writeGameFile(), patch notes
                           (readNotes, writeNotes keeps CRLF, gameFileBuild), readConfig/writeConfig
                           (tools/<id>/port.json), say/warn/fail (fail throws class Stop)
  lib/detect.mjs           detect(path) -> { engine, label, verdict: auto|semi|manual|rebuild|no,
                           route, dir, evidence[], notes[], ... }
  lib/scaffold.mjs         newGame(det, opts) -> { left, migration }, wire(g, {apply}), art(g),
                           templateFor(det), TEMPLATES
  lib/release.mjs          addNote(cfg, {title, changes, newFile}), release(cfg, flags)
  lib/engines/{godot,love,html,flash,unity}.mjs   build(cfg, det, {from,to,keepFeatures}) ->
                           { entries, version }  (unity has STEPS tools/export/patch/build/pack)
  templates/               Unity build script, Flash frame
  README.md                the owner's guide (update it when the app exists)
tools/<id>/port.json, tools/<id>/build.mjs   per game, made by `new`
tools/build-sea-exe.mjs    EXISTING helper that packs a JS file into a Windows .exe with Node SEA
                           (args: --node-dir --shim --out). Read it; reuse it if it fits.
tools/patch-notes.mjs, tools/deploy-site.mjs, tools/host-files.mjs   called by release.mjs
```
Read `port.mjs` closely: it shows how each command uses the libraries, and the app should do the
same (including the `new` flow: newGame → save migration/hosted/driveFolder/color/tagline into
port.json → wire({apply:true}) → show the "still to do" list).

Important behaviour to keep:
- `say()` / `warn()` print to the console. Change them in util.mjs so a listener can receive the
  lines (e.g. `export const events = new EventEmitter()` and emit `{kind:"say"|"warn", text}`
  alongside the console print). The CLI must still work exactly as before.
- `fail()` throws `Stop`: show `e.message` to the user as a plain error, not a stack trace.
- `release` only runs flagged steps; `--host` refuses unless `port.json "hosted": true` (license
  rule: never upload a game file without the makers' written permission). Keep that guard in the UI.
- Patch notes must sync only after the new game file is on Drive (release.mjs warns). The UI
  should do the steps in order: Drive → Library (first time) → Patch notes → Publish.
- Long builds (Unity: an hour+) must not freeze the UI; run them in a child process or worker
  and stream the log.
- Things that change the live site (`--catalog`, `--notes`, `--host`, `--deploy`) need a
  confirmation dialog saying exactly what will happen.

## 3. Recommended way to build the .exe

Recommended: **a local web UI served by Node, packed into one .exe**:
1. `tools/porting/app/server.mjs`: a tiny `node:http` server on `127.0.0.1` (random free port,
   loopback only, plus a random token in the URL so other pages can't call it). It serves
   `app/ui/` (HTML/CSS/JS) and a small JSON API that calls the libraries. Progress lines go to
   the page over Server-Sent Events.
2. On start, it opens the page in the user's default browser (`start "" http://127.0.0.1:PORT/?t=TOKEN`)
   or, better, in an app-style window: `msedge --app=URL` (Edge is on every Windows 11 PC), so it
   looks like a program, not a browser tab.
3. Pack it: bundle `server.mjs` + `lib/` with esbuild (`npx esbuild --bundle --platform=node
   --format=cjs`) into one file, embed the UI files (as strings or SEA assets), then make the
   .exe with Node SEA (`tools/build-sea-exe.mjs`, or the Node docs: `node --experimental-sea-config`
   + `postject`). Output: `dist/MCWeb Game Porter.exe`.
4. The exe must find the repo. Look for `mcweb` next to the exe or in the usual folder; otherwise
   ask once with a folder picker and remember it in `%APPDATA%\MCWebPorter\settings.json`. Pass
   it to util.mjs (make `ROOT` overridable by env `MCWEB_ROOT`; today ROOT comes from the file's
   own location, which breaks inside a bundled exe, so this change is required).
5. Things the app still needs on the PC (check on start and show a friendly "Install this"
   button/link for each missing one): Node is NOT needed by users of the exe (it's inside), but
   `npx wrangler` (for library/notes/publish) is, so also check Node + npm on PATH; ffmpeg (art);
   Unity Hub only for Unity games. Use `winget` commands as the one-click install suggestion.

Alternatives if SEA bundling gets stuck: Electron or Tauri. Electron is simplest but ~150 MB.
Don't spend days on packaging: a working app first, then the exe.

## 4. The app's screens (simple words)

Main window: a list of the owner's games (read `tools/*/port.json` plus the existing hand-made
ones from `patch-notes.json` games), each with its art icon (`web/launcher/logos/<id>-icon.png`),
and one big button: **Add a new game**.

**Add a new game** (a 4-step wizard):
1. *Pick the game*: "Find my game" lists installed Steam games (util.steamLibraries +
   steamapps/common folders, names from appmanifest files), plus "Choose a folder…". Then it runs
   detect and shows the result as one plain sentence plus a coloured badge:
   - auto → green "Ready: this game can be added automatically."
   - semi → yellow "Mostly automatic: some fixes by hand may be needed (Unity)."
   - manual → orange "Big project: needs a programmer or AI with the porting guide."
   - rebuild / no / empty → red, with the reason, and the wizard stops.
   Show detect's `notes` as a short "Things to know" list.
2. *Details*: Name, Short name (id, auto-filled from the name: lowercase, letters/digits, max 24;
   validate with util.isId), Made by, One-line description, Longer description, Colour (colour
   picker), "I have written permission to share this game's file" (unchecked by default, with a
   one-line explanation), Drive subfolder (optional, under "More options").
3. *Make it*: runs newGame + wire. Shows what was made, then the "Still to do" list from `left`
   as a checklist with "Open file" buttons (open in Notepad/VS Code), and an art preview of the
   6 images with a "Replace image…" button for each (sizes in section 2.3 of the guide; convert
   with ffmpeg as scaffold.art does).
4. *Build*: a Build button with a progress bar + log; for Unity, show the step names
   (Getting tools → Exporting → Preparing → Building → Packing) and on code errors show the
   `error CS` lines plus "Fix these, then press Continue" (re-run with from="build").

**A game's page** (click a game): buttons **Build new file**, **Add patch note**, **Release**,
**Open folder**, plus its patch-note history.
- *Add patch note*: Title, a list of changes (add/remove rows), and a choice:
  "Players need the new file" (true) / "New file offered, not required" (optional) /
  "Recommended update" (recommended) / "Website only, no new file" (false). Calls addNote.
- *Release*: checkboxes, in order, with plain labels:
  - Copy the game file to Google Drive
  - Add to the site's library (first release only; ticked automatically the first time)
  - Send patch notes to the site
  - Put the file on the site's storage (only enabled when the permission box was ticked)
  - Publish the website
  Then a confirmation listing exactly what will happen; then run release() and stream output.

**Settings**: repo folder, Drive folder (`MCWEB_DRIVE`), "Sign in to Cloudflare" button (runs
`npx wrangler login` in a visible window), tool checks (Node/npm, ffmpeg, Unity Hub).

Wording rules from the owner (strict):
- Plain short sentences. No jargon on screen (say "website" not "Pages deploy", "library" not
  "D1 migration", "game file" not "artifact"). Technical detail only in a collapsible "Details/log".
- No "bold title + tagline" bullet lists, no hype, no emoji, no "coming soon".
- Never show free-disk-space numbers or low-space warnings.
- Errors: what went wrong + what to do, in one or two sentences.

Look: chunky, clean, dark theme matching the site (look at `web/launcher/launcher.css` and
`web/launcher/console.css` for colours and the rounded "squircle" corners; the site font is
"Launcher Sans" in `web/launcher/fonts/` if present, otherwise Inter/system). It must not look
like a generic grey admin template. Big readable buttons, cards for games with their art.

## 5. Files you will create or change

Create:
- `tools/porting/app/server.mjs` (API + static files + SSE)
- `tools/porting/app/ui/index.html`, `app.css`, `app.js` (no framework needed; small vanilla JS)
- `tools/porting/app/build-exe.mjs` (bundle + SEA → `dist/MCWeb Game Porter.exe`)
- an app icon (`app/icon.ico`; plain, not AI-drawn art)

Change (small, backwards-compatible):
- `tools/porting/lib/util.mjs`: ROOT overridable by `MCWEB_ROOT`; say/warn also emit events;
  export a helper to list installed Steam games.
- `tools/porting/lib/release.mjs`: `run()` uses `execSync(..., {stdio:"inherit"})`; add an option
  to capture/stream output instead (spawn + line events) so the UI can show it.
- Unity builder (`lib/engines/unity.mjs`) spawns Unity/AssetRipper: make sure their output is
  forwarded through the same event stream.
- `tools/porting/README.md`: add a top section "The easy way: the app" with how to open it, and
  keep the command guide below for when the app can't be used.

Don't change: game pages under `web/games/`, the launcher, `patch-notes.json` format, the
game-file format, `deploy-site.mjs`, `host-files.mjs`, or the engine builders' logic.

## 6. How to check it works (do this before saying it's done)

1. `node tools/porting/port.mjs help` and `detect` still work exactly as before (CLI untouched).
2. Start the app from source (`node tools/porting/app/server.mjs`); detect an installed game
   (Cookie Clicker is installed: `C:\Program Files (x86)\Steam\steamapps\common\Cookie Clicker`).
3. Do a full "Add a new game" with a throwaway id (e.g. `zztest`), build it, add a note. Then undo
   everything it made: `web/games/zztest`, `tools/zztest`, the new `friends/migrate-NN.sql`,
   `web/launcher/art/zztest-*`, `web/launcher/logos/zztest*`, the `zztest` entries in
   `patch-notes.json` and in the files `wire` edits (launcher.js, loading.js, builds.js,
   social/core.js, social/ui.js, games/space.js, site.css, tools/stage-site.mjs). Simplest: back
   those files up before the test and copy them back after. Confirm with a search for `zztest`.
4. Do NOT press Library / Patch notes / Storage / Publish during testing: those change the live
   website. Test the release screen with only "Copy to Google Drive" off too, or point the Drive
   folder setting at a temp folder.
5. Build the exe, copy it somewhere else, double-click it: it should find the repo (or ask), and
   detect should work.
6. Mute anything that plays game audio; stop servers when done.

## 7. Owner rules that apply to you too

- Never deploy/publish the website yourself; the owner presses that button.
- Never upload a game file to the site storage unless the owner has the makers' written permission.
- Don't put passwords, Cloudflare tokens or TURN credentials in files or logs.
- Game files are named `<Name>_<build>.<ext>` and go to `G:\My Drive\Downloads` (handled by
  release.mjs already).
