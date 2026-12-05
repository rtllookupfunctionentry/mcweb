# AGENTS.md: handoff for Codex (and any coding agent)

This is the owner's game launcher website, MC-Web. It used to be maintained with Claude Code; this file
is the handoff. Read it first, then `docs/TEAM_SETUP.md` (accounts, install, everyday commands).
Per-game and per-system notes are in `docs/` and the `HANDOVER.md` / `HANDOFF-*.md` files.

The owner is "Fellahead" on the site. They're casual and direct, and want things done without
much back-and-forth. Write to them in plain short sentences.

## What the site is

A launcher site for browser games. It has accounts, friends, DMs, voice calls, a social panel,
achievements, a casino, admin pages, patch notes, game hosting and a streaming feature. Most games
are browser ports the owner built from their own legally obtained game files: the player loads
their own game file (`Game_Build#.ext`) and the page runs it. Some games' files are hosted in R2
(only where allowed, see `docs/PORTABLE-GAMES.md` and `tools/host-files.mjs`). Minecraft Java runs
in the browser through a GraalVM/wasm build (`src/graal`, `build.gradle`, `build.ps1`).

## Architecture

- **Hosting.** Cloudflare Pages, deployed to SEVEN projects that share one backend:
  `mcweb` (main, mcweb-8ek.pages.dev), `backuplauncher`, `gamelauncher`, `studyportal`,
  `mathworksheets`, `readinghub`, `classarchive`. Several addresses exist because some networks
  block some of them.
- **Database.** D1 `mcweb-friends`. The schema is in `friends/schema.sql` plus migrations
  `friends/migrate-N.sql`; the latest is 61. A new migration is run ONCE, on the live database,
  BEFORE deploying code that needs it.
- **Realtime.** Durable Object worker `mcweb-rt` (class `Hub`) in `rt/`. It handles chat,
  presence, notices, voice relay and casino tables, and deploys separately (`rt/wrangler.toml`).
- **Files.** R2 bucket `mcweb-games`, bound as `FILES` and served by `functions/api/files/`.
- **API.**
  - `functions/api/[[path]].js` mounts `server/index.js`, which collects route tables from
    `server/*.js` (for example `...jackboxRoutes`).
  - Routes take a context `c` with `c.db`, `c.user`, `c.env` and `c.now`. They push live events
    through `c.notes`.
  - Notices (the bell, plus web push) are in `server/notices.js` (`addNotice`, `PUSH_KINDS`).
- **Front end.** Static files in `web/`, with no framework and no bundler.
  - `web/launcher/launcher.js` is the main app: routes, library, admin, settings.
  - `features.js` handles feature rounds, top banners and activity lines.
  - `console.js` has the PS5/Xbox-style layouts; `streaming.js` is the Streaming page and Jackbox.
  - `web/social/core.js` holds the API client, prefs, events (`core.on`) and notifications.
  - `web/social/ui.js` (social panel, DMs), `extras.js` (Notifications bell, news, voice offers)
    and `manage.js` (popovers, social settings) round out the social side.
  - Helpers: `h("tag.class", props, ...children)` builds DOM, `ic(name, size)` gives icons,
    `toast(msg, isError)` shows messages, and `S` is the shared namespace.
- **Build and deploy.** `tools/stage-site.mjs` stages `web/` into `dist/site` and minifies it.
  `tools/deploy-site.mjs` checks, stages and deploys all seven projects. `tools/ship.mjs` also
  deploys the Roblox lobby (`brickhall`).
- **Other Pages projects.**
  - `roblox-lobby/` (brickhall): signed 24 h pass, `ROBLOX_PASS_KEY` identical on all eight projects.
  - `jackbox-proxy/` (partylobby.pages.dev):
    - `_worker.js` proxies jackbox.tv and rewrites its hosts to `/_h/<host>/…`, including
      the `ecast.jackboxgames.com` WebSocket.
    - The site side is `server/jackbox.js` plus the Jackbox parts of `streaming.js`. Admins
      start a session with a room code while their stream is live.
    - Viewers get a banner, then the stream plus the controller iframe (8 viewers max).
- **Streaming app (Windows, Rust).** In `tools/stream-app/`, a wry/WebView2 shell plus a native
  capture helper in `native/` that's embedded with `include_bytes!`.
  - Build: `cargo +stable-x86_64-pc-windows-msvc build --release --locked --target x86_64-pc-windows-msvc`
    (build the native helper first).
  - Installed to `C:\Program Files\LauncherStreaming`, with service `LauncherStreamingSecure`.
  - Settings live in `%APPDATA%\LauncherStreaming\settings.json` (`site, monitor, auto_share, skip_picker`),
    and the log in `%LOCALAPPDATA%\LauncherStreaming\capture.log`.
  - The stream counts as "live" through a 75 s lease, setting `stream-live:<userId>`.
  - `MAX_PEERS` is 8 (`native/src/wire.rs`). See `HANDOFF-LATENCY.md` and `HANDOFF-STAGE2.md` there.
- **Laptop Minecraft server.** `laptop-server/` (`config.json` holds a secret key and is gitignored).

## Commands

```
npm test                                   tests (node --test tests/*.test.mjs)
node tools/dev-server.mjs                  local site
node tools/deploy-site.mjs                 deploy the seven site projects (only when the owner says)
node tools/ship.mjs                        site + Roblox lobby
node tools/patch-notes.mjs sync            after editing patch-notes.json
npx wrangler d1 execute mcweb-friends --remote -y --file friends/migrate-N.sql
```

Windows notes:
- PowerShell blocks `.ps1` by default, so use `powershell -ExecutionPolicy Bypass -File x.ps1`
  or `node`/`npx.cmd`.
- Windows PowerShell 5.1's `Get-Content -Raw` plus `WriteAllText` garbles UTF-8. Edit files with
  real editors or Node.

Git:
- Remote `mine` is the owner's private repo `undertaledog15-source/mcweb` (`main` tracks it).
- `origin` is an old upstream (vano04). Never push there.
- No git identity is set globally. Commit as `undertaledog15-source <undertaledog15-source@users.noreply.github.com>`.
- A friend of the owner may send branches or PRs: review, merge, test locally, deploy only on the owner's word.

## House rules (the owner set these; follow them)

**Deploying and data**
- **Deploy only when the owner says so.** Build and test locally first. Always deploy from the
  `mcweb` root: from a subfolder the API (`functions/`) is left out and the site breaks.
- **Never wipe or reset the live D1 database.** No save wipes. `mcweb-backups/` holds D1 exports
  (password hashes, private messages): never commit or upload them.
- **Never commit secrets, game files** (`*.mcweb`, `Game_Build#.ext`), `dist/`, the stream-app
  `.exe`/`target/`, or `.wrangler/`.

**Wording**
- US spelling in site text (color, center, gray). Code names stay as they are.
- Always "achievements", never "trophy".
- UI copy is plain short sentences, with no tagline bullets.
- Never show free space or room left, only usage.

**Look**
- No ring UI (no circular rings, no light mode). Use squircle corners. The Mods border and the
  art gloss stay.
- No drawn or AI-made game art: use official logos and icons. Bump `ART_V` when icons change.
- Keep the Classic, Row and Tiles layouts (and the console layouts) at parity when adding features.
- Site tour (`tour.js`): only add to it, don't remove steps.
- No donations.

**Patch notes and testing**
- Patch notes are the agent's job for game builds: add an entry to `patch-notes.json` and sync.
  Don't post patch notes to social.
- Don't play-test game builds unless asked. Mute any page you open. Don't run GPU-heavy tests
  while the owner is streaming (check `capture.log` for a connected viewer). At most two heavy
  jobs at once.
- Ship sooner: quick checks, not long QA chains.
- Game build files are named `Game_Build#.ext`. New ones go to `G:\My Drive\Downloads`. Keep
  the current build and one back, and delete old ones.

## Where things stood (2026-12-04)

- **Done and live:**
  - Admin active-users graph (migrate-59).
  - "Last time:" activity lines.
  - Jackbox sessions plus the partylobby proxy.
  - 8 stream viewers.
  - Streaming app auto-go-live on open (HKCU Run `--hidden`).
  - New-DM notices hidden from the Notifications bell only (`web/social/extras.js`, `items()`);
    push and pop-ups are unchanged.
- **Open: Minecraft resource packs never load.**
  - The pipeline: `web/dev/resource-packs.js` unzips the pack into IndexedDB, then
    `BrowserPersistentStorage.restoreStartup` copies it to `/tmp/mcgame/resourcepacks`, then
    vanilla's folder scan runs (`src/graal/java/dev/mcweb/graal/BrowserMinecraftMain.java`).
  - No bug was found by reading the code. The next step is the boot diagnostics' `packs:available`
    line with a pack installed. If the pack is missing there, it's the scan or the `pack.mcmeta`
    format for 26.2; if it's listed, it's selection or apply.
- **Open:**
  - BTD6 build 16 game file is ready but not uploaded to R2 (waiting for the owner's go).
  - The Jackbox flow hasn't been tested end-to-end with real players.
  - VB-CABLE is downloaded but not installed.
