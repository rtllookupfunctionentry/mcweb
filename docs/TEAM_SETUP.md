# Working on the site: setup for a second developer

What you need to pull, change, test and deploy the whole MC-Web site on your own machine. Secrets are
never in this repo or in chat: the site owner hands them over through a password manager.

## 1. Accounts the owner must grant (the owner does these, not Claude)

| What | Why | How the owner grants it |
|---|---|---|
| GitHub repo `undertaledog15-source/mcweb` (private) | pull, push, branches, PRs | Repo > Settings > Collaborators > Add (Write or Admin) |
| Cloudflare account that owns the Pages projects | deploy, manage D1, R2, secrets, domains | Cloudflare dashboard > Manage Account > Members > Invite (Administrator, or at least Workers/Pages/D1/R2 edit) |
| Google Drive API key (`DRIVE_API_KEY`) | hosted game files, mod library | hand over the key, or create a second key in the same Google Cloud project |
| GIPHY / KLIPY keys | the GIF picker | hand over, or the developer registers his own |
| Web push keys (`VAPID_*`) | notifications | hand over the pair (changing them signs everyone out of push) |
| TURN keys (`TURN_KEY_ID`, `TURN_KEY_API_TOKEN`) | voice calls | hand over; usage is capped, see docs |
| `CF_ACCOUNT_ID`, `CF_ANALYTICS_TOKEN` | Admin > Usage page | hand over |

`ROBLOX_PASS_KEY` is different: it's one random value that must be **identical on all eight Pages projects**
(see "Roblox lobby" below). Anyone with Cloudflare access can rotate it with `docs/` steps; nobody needs to be told it.

## 2. Install

- Node 22 or newer, Git, and a terminal. (Java 21+ and Gradle only if working on the Minecraft build itself: `build.ps1`.)
- `git clone https://github.com/undertaledog15-source/mcweb.git`, then `cd mcweb`
- `npx wrangler login` (opens the browser; sign in with the Cloudflare account that was invited)
- Optional: Claude Code, opened in the `mcweb` folder, reads this repo and does the same things it does for the owner.

PowerShell on Windows blocks `.ps1` scripts by default: use `node ...` and `npx.cmd ...` instead.

## 3. The parts of the project

- `web/`: the launcher site (static files). `server/`: the API (all routes). `functions/`: the Pages entry that mounts `server/`.
- `rt/`: the realtime Durable Object worker (`mcweb-rt`): chat, presence, casino tables. Deployed separately (`rt/wrangler.toml`).
- `friends/`: D1 database migrations (`migrate-N.sql`). Database name `mcweb-friends`.
- `roblox-lobby/`: the Roblox page's own address (Pages project `brickhall`), `jackbox-proxy/`: the Jackbox address.
- `tools/`: staging, deploy, hosting game files, porting. `tests/`: `npm test`.
- `patch-notes.json`: edited by the developer who ships a game build; `tools/patch-notes.mjs` syncs it.
- `docs/` and the `HANDOVER.md` files: notes for each game and system.

## 4. Everyday commands (run from the `mcweb` folder)

```
npm test                         run the tests
node tools/dev-server.mjs        run the site locally
node tools/ship.mjs              put EVERYTHING live: lobby (brickhall) + all seven site projects
node tools/deploy-site.mjs       site only (seven projects)
node tools/host-files.mjs --remote --dir <folder> --only <id>     upload a game's files to the R2 bucket
npx wrangler d1 execute mcweb-friends --remote -y --file friends/migrate-N.sql     run a database migration
```

Always deploy from the `mcweb` root: from a subfolder the `functions/` API is left out and the site's API goes down.
Never wipe the live D1 database. Run a new migration once, on the live database, before deploying code that needs it.

## 5. The seven site projects and the lobby

The site deploys to seven Pages projects that share one database and one realtime worker:
`mcweb`, `backuplauncher`, `gamelauncher`, `studyportal`, `mathworksheets`, `readinghub`, `classarchive`.
(Several addresses exist because some networks block some of them.) `brickhall` is the Roblox lobby.

Each project holds its own secrets. To set one on a project:
`npx wrangler pages secret put NAME --project-name <project>` (it prompts for the value).

## 6. Roblox lobby

The site's Roblox page sends a signed-in player to `https://brickhall.pages.dev/play/` with a 24-hour pass
(`server/roblox-pass.js`). Both sides check the pass with `ROBLOX_PASS_KEY`, so it must be the same value on
`brickhall` and every site project. To rotate: make one random 64-character hex string and `secret put` it on all
eight projects, then run `node tools/ship.mjs`. (A project without the key leaves Roblox on the site.)

## 7. House rules

- Deploy only when the owner says so. Build and test locally first.
- US spelling in site text. The word "achievements", never "trophy". No drawn decorative game art: official logos only.
- Never commit secrets, game files (`.mcweb`, `Game_Build#.ext`), or `dist/`.
