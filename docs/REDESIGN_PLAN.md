# Launcher redesign: audit, plan, open questions (rev 2, 2026-10-21)

Replaces the earlier Classroom-based draft. Google / Classroom, the Classroom look and cloud saves are all out.
Status: plan written. The only change made so far is backups. Waiting on the answers in section 7.

## 1. Audit: what exists today

| Area | Today |
|---|---|
| Hosting | Pages project `mcweb` → `mcweb-8ek.pages.dev`. Pages Functions `functions/api/[[path]].js`, mirrored in `friends/api-next.js`. Worker `mcweb-rt` holds the Durable Object `Hub` (live push and the matchmaking relay). D1 `mcweb-friends`. |
| Live data | 12 users, 12 sessions, 52 friend rows, 168 messages, 1 party, 20 images. `Fellahead` = id **1**. |
| Backups | `mcweb-backups/d1-20261021-2030/`: D1 export plus a copy of all server and site code. The folder is now in `.gitignore`, because it contains password hashes and DMs. |
| Auth | PBKDF2-SHA256, 20k iterations. Login rate limit: 8 failures per 10 min. The session key sits in `localStorage` and is sent as a Bearer header; the WebSocket sends it in the subprotocol. No cookies, so no CSRF risk, but any script on the page can read the key. |
| Social | `friends.js` side panel: friends, requests, blocks, DMs, parties, reactions, images, edits/deletes, typing, seen, invites, "ask to join", kick, profiles. |
| Game | Minecraft is served at `/` itself (`web/index.html` + `web/dev/*.js`). |
| Game storage (origin-bound) | Worlds: IndexedDB `mcweb-player-data`. Files: IndexedDB `mcweb-dev-local-v1`. Game file: Cache `mcweb-dev-build-v1`. Settings: `localStorage` `mcweb.*`. |
| Path assumptions | Mostly relative: `dev.js` fetches `worlds/worlds.json`, which is a leftover that now 404s. `runtime-bootstrap.js` rewrites `location.href`. The API and the WebSocket use absolute `/api/…`. |
| Missing | Admin tools, audit log, account flags, recovery, registry, banner, preferences, servers/roles, voice, reports, tests for the API. |

**Must keep working:**
- every account, password, friendship, DM and image
- worlds and game files on every device
- the P hotkey
- invite / join / kick, and the relay
- the save guard
- zip import/export

## 2. Hosting: $0, stay on Cloudflare (Architecture A)

Free-tier numbers are in rev 1 and still hold:
- Workers + Pages Functions: 100k requests/day, shared.
- D1: 5M reads / 100k writes per day.
- Durable Objects: Free, SQLite-backed.

Supabase pauses after a week of inactivity, and Firebase Spark has no server functions, so neither is a better choice.
Cloudflare Realtime (SFU/TURN) needs a card, so **voice is peer-to-peer WebRTC**:
- free STUN
- signalling over the existing `Hub` Durable Object
- about 8 people per voice channel
- no recordings

Networks that block peer-to-peer (strict NAT, some school Wi-Fi) will fail to connect voice. There is no free TURN to fix that, and the UI will say so rather than hiding it.

**Where Minecraft goes:** `mcweb-8ek.pages.dev/games/minecraft/`, on the **same origin**.
- Worlds, game files and settings are origin-bound, so a same-origin path keeps every save with zero migration.
- A subdomain (`minecraft.mcweb-8ek.pages.dev`) would need a copy-across bridge on every device, with a real risk of losing worlds. That doesn't pass "only if safe".
- `/` becomes the launcher. Old bookmarks and `/?join=…` links redirect.

## 3. Target architecture

- **Sessions:**
  - `HttpOnly; Secure; SameSite=Lax` cookie.
  - A write is accepted only with a matching `Origin` header plus an `X-Launcher: 1` header (CSRF).
  - On first load, the existing `localStorage` key is swapped for a cookie, then wiped. Nobody gets logged out.
  - The WebSocket authenticates with the cookie.
  - No tokens in URLs, ever.
- **Roles:**
  - Head admin = users.id 1, checked by id, never by name.
  - Website admins hold a per-permission grant set: `admin_grants(user_id, perm)`. Only id 1 can grant or revoke.
  - Social server roles are completely separate, and site permissions never leak into servers.
- **Audit log:** every admin and security action, with actor, target, action, a details JSON, time and an IP hash.
- **Recovery:**
  - An admin generates a single-use token for a user: random, stored as a SHA-256 hash, 30 min expiry, shown once.
  - The user enters it on the recovery page along with a new password.
  - All of the user's sessions are revoked and the action is logged.
- **Game registry:**
  - `games(id, name, path, art, enabled, sort)` plus `game_access(user_id, game_id, allowed)` for per-user overrides.
  - Launching is by id only, and paths must be same-origin and start with `/games/`, so there are no open redirects.
- **Banner:** a site setting that only the head admin edits. Plain text, rendered with `textContent`.
- **Preferences:** a `prefs` JSON per user, synced. It covers theme (dark default, light optional), hotkeys, notification and voice settings.
- **Social core:** one module, `social-core.js`, holding the API, the socket and state. It powers both the full-page launcher social view and the in-game popup.
  - Contract for other games: include the script and call `LauncherSocial.mount(el, {gameId})`. The game gets presence, invites and chat.

## 4. Phases

Each phase is deployed only once its tests pass. Pages keeps every deployment, so rollback is one click.

1. **Identity core:**
   - Cookie sessions plus the key swap, CSRF
   - Flags: suspended, banned, disabled
   - Admin grants, audit log, recovery tokens, session list and revoke
   - Banner and prefs tables
   - Additive SQL migration only; nothing is dropped
2. **Launcher shell:**
   - Steam-like library grid, sign-in page, account and settings pages, banner, light/dark themes, responsive layout
   - Minecraft moves to `/games/minecraft/`
3. **Social v2:**
   - Servers, categories, channels, roles, permission overwrites, invites, reports
   - DMs and group DMs (the existing party becomes a group DM)
   - Notifications and mentions
4. **Voice:** P2P mesh voice channels, mute/deafen, speaking indicator, push-to-talk option, mic permission only on join.
5. **In-game popup** built on social-core (Minecraft first).
6. **Admin dashboard:** accounts, games and access, sessions, recovery, servers, reports, admins (head only), audit log.
7. **Hardening:** `node --test` suite run against `wrangler dev` on localhost only, covering authz/IDOR, CSRF, escaping, redirects, rate limits, recovery tokens and voice signalling. A written acceptance checklist.

## 5. Site-admin permissions

- **Grantable permissions:**
  - view_accounts
  - suspend
  - ban
  - revoke_sessions
  - recovery_tokens
  - rename
  - disable / restore
  - game_access
  - game_registry
  - moderate_servers
  - handle_reports
  - view_audit
- **Head admin only:** admin grants and the banner.
- **Protections:** nobody can act on id 1, and admins cannot act on other admins.

## 6. Not built

- **Cloud saves:** spec.
- **Google / Classroom:** spec.
- **The hidden "downloads" shortcut:** removed; a visible DOWNLOADS link shows in the top bar when an admin sets a Google Drive URL.
- **Invite links and reports:** not wanted (user, 2026-10-21).

## 7. Decisions (user, 2026-10-21)

1. **Sign-up:** the page is visible, but making an account needs a secret phrase. The head admin sets it in Admin → Site. It is stored hashed (PBKDF2) and compared case-insensitively. With no phrase set, sign-up is closed. Limits: 10 attempts per hour and 3 new accounts per day per IP.
2. **No invite links. No reports.**
3. **Servers:** anyone can create one; cap of 1 owned server per person.
4. **Games:** Minecraft plus admin-added placeholders ("Coming soon" cards).
5. **Minecraft** lives at `/games/minecraft/` on the same origin. Saves keep working because all storage paths are absolute.
6. **Downloads:** visible link, admin-set Drive URL.

## 8. Status (2026-10-21)

- **Built:** phases 1-7 above, minus invites and reports.
  - Code: `server/*.js`, `functions/api/[[path]].js`, `functions/games/_middleware.js`, `rt/index.js`, `web/social/*`, `web/launcher/*`, `web/games/minecraft/index.html`, `web/dev/mc-social.js`.
  - Migration: `friends/migrate-3.sql` (additive).
- **Tested locally:** `tests/launcher-api.local.mjs` passes 10/10 against wrangler dev on localhost, using a copy of the live DB. It covers:
  - Existing accounts signing in after the migration
  - CSRF and origin refusals; a legacy Bearer key moved into the cookie
  - Secret-phrase sign-up
  - Admin delegation and protections, suspension, single-use recovery codes
  - The server cap, private channels, friend-only invites
  - Voice admission with a live socket id, and the game-page gate
- **Checked in the browser:** every launcher page renders with no script errors, old DMs load, and the in-game overlay connects.
- **Not tested:** real two-person voice audio (needs two devices with microphones), and anything on production.
- **Deployed 2026-10-21 ~21:35:** backup `mcweb-backups/d1-20261021-2131` (verified it restores: 12 users, 52 friends, 168 messages) → `migrate-3.sql` applied remotely (counts unchanged) → `rt` version cdd5eb55 → Pages deployment 8d24e338. Live checks passed signed-out (new pages served, CSRF/origin refusals, sign-up closed, game page redirects). Signed-in use on production not yet checked: no test login on the live site.
- **Restore note:** `wrangler d1 execute --file` cannot replay the backup dump, because the images exceed SQLite's statement size limit. A restore goes through `node:sqlite` into a fresh DB, or D1 Time Travel.
- **Obsolete:** `friends/api-next.js` and `web/dev/friends.js` (not staged).
- **Known stale test:** `tests/local-source-audit.test.mjs` "the local distribution is the dev launcher" asserts text the page lost before this redesign (e.g. "BUILD GAME FOR BROWSER"). It was already failing. `tests/input-policy.test.mjs` test 9 fails on Windows paths and is unrelated.
- **Polish round (2026-10-21), deployed ~22:50 as Pages ba8b6099 (no DB or rt change). Live signed-out checks passed; signed-in use not checked on production:**
  - Admin → Accounts: clicking a player now selects that player (the list's click handler shared one variable), and narrow screens scroll to the details.
  - The announcement banner is a grantable admin permission (`banner`); it shows on the launcher and the game page.
  - Social: SVG icons instead of emoji glyphs, Twemoji pictures, any emoji as a reaction (up to 20 kinds a message), hover a reaction to see who reacted, an emoji picker, and Discord-style `:shortcodes:` with autocomplete. Message spacing evened out.
  - Look: Inter font, refined colours, plain colour game tiles with the official game logos and app icons (`web/launcher/logos/`, hosted by the user's choice 2026-10-22; the drawn art was removed), redesigned game page. Minecraft's own textures are not used: they only exist inside the private game file.
  - `tests/launcher-api.local.mjs` now also checks reactions; 10/10 pass locally.
- **Site polish round (2026-10-31), deployed as Pages 7388bab7 (site files only: no DB, rt, Functions or patch-note change):**
  - Library pictures that "didn't load": Among Us and Gardendless had no cover or banner art, Minecraft achievements were grey trophy placeholders, and a library repaint (presence, stats, every 15-45 s) threw away `<img>` elements mid-download so slow connections showed blank tiles. Fixes:
    - Official art in `web/launcher/art/`: Among Us from its Steam library art, Gardendless cropped from PvZ2's title art inside the game's own `pvzge` exe.
    - Minecraft achievements show the Minecraft app icon in their frame.
    - `launcher.js` loads every picture once into a blob URL (`loadPic`/`artImg`). Repaints reuse it with no refetch and no blank frame. A failed download, or the launcher page Pages sends for a missing file, falls back to the logo or the name, and is retried after 15 s.
  - Font: Inter is now self-hosted in `web/fonts/` (OFL, licence file included), instead of loaded from jsDelivr. `stage-site.mjs` serves `.woff2` with a 30-day cache.
  - Launcher look:
    - Shared tokens and "face on a lip" buttons; spring popovers, modals and toasts; focus rings.
    - Sticky top bar with an animated tab underline; cover hover lift; pages rise in only when opened (`.lx-fresh`), not on repaints.
    - A skeleton of the launcher while it boots, for players who were signed in last time (`lx-signed-in` in localStorage).
    - Under 900 px wide, a horizontal game strip; reduced-motion support.
  - Game pages (`site.css`): every hero shows the game's banner art (`--hero-art`) under a scrim, with a pill back button, lifted buttons, and a staggered rise-in.
  - Checked in the browser on a local copy of the DB: library, game page, achievements, profile, social, settings, admin, tutorial, sign-in, all 8 game pages, phone width (375, no sideways scroll), and the light theme. On live, the new files return 200 with the right types and the sign-in page renders. Signed-in pages were not checked on production.
- **Polish round 2 (2026-10-31), deployed as Pages fe4598a9.** Site files plus `server/social.js` (in the Functions bundle). No DB migration, no rt change, no patch notes.
  - **Game pages:** the tag pills under the title (`hero-chips`) are removed, at the user's request.
    - One shared layout: the hero is sized to the banner art, and the blurred art glows behind the page.
    - LOAD GAME FILE, the status and the progress bar sit on one bar right under "Get the game". The button is big and green until a file is loaded.
    - Numbered steps, a chevron on "More", and a medals leaderboard on Getting Over It.
    - The pre-load styles in `site.css` list each page's `*-locked` class: add new game pages there.
  - **Chat speed:**
    - Your own message shows at once (optimistic, about 3 ms locally). Failed sends stay with Retry/Delete.
    - `send` returns the new message plus `prev`, so the sender needs no refetch.
    - D1 round trips per send went from 11-14 (send + refetch) to 3-6. `messages` does the page, reactions, replies and read marks in one batch.
    - Checked on a real local D1 (wrangler `getPlatformProxy`): DM, group and channel; replies; reactions; read/seen marks; the rate limit; blocks.
  - **Social UI:**
    - The site's own confirm dialogs replace the browser's.
    - Typing dots, "Jump to latest", a send button, and reused message rows (no image reloads).
    - The phone drawer fix.
  - **Launcher:**
    - Shared header, card and empty-state building blocks; password show/hide and a Caps Lock warning.
    - Keyboard support: the user menu, "/" to search, and focus kept across repaints.
    - A theme picker with previews, and admin tables with status chips.
    - Repaints are skipped when nothing shown changed, wait while typing or a menu is open, and pause while the tab is hidden.
    - Route changes cross-fade via View Transitions.
  - **Not checked on production:** signed-in pages and a live send. The new SQL ran on workerd's D1 locally.
- **Tutorial and consistency round (2026-10-31), deployed as Pages be36d109.** Site files only: no DB, rt, Functions or patch-note change.
  - **Tutorial (`#/tutorial`) rewritten.** It is still one guide for every game.
    - Parts: a hero with three quick steps, then "Before you start" (the don't-open-the-file warning and the game-file types), five step cards with tips, "Updating a game", six "Good to know" cards, troubleshooting questions, and a closing "Ready to play?".
    - A sticky "On this page" list follows scrolling (a rAF-throttled scroll listener) and is hidden under 1000 px.
  - **New screenshots** of the current UI, taken with a real Among Us file load in headless Chrome. Each game's own how-to text is hidden in the shots, so the guide stays general.
    - Image URLs carry `?v=SHOTS_V`, because `/launcher/tutorial/*` is cached for a day. Change `SHOTS_V` whenever the pictures are retaken.
  - **One design system everywhere.** Game pages (`site.css`) now use the launcher's `--ls-*` tokens, buttons, cards, inputs, switches, keys and scrollbars.
    - Game pages follow the light theme. `core.js` remembers the last theme in localStorage (`ls-light`), so pages don't flash dark before boot.
  - **Social (`social.css`):** a keyboard focus ring, face-on-lip buttons for Add Friend, Retry/Delete and the call buttons, drawn tick boxes, `color-scheme`, and thin scrollbars.
    - The Friends header scrolls sideways when it doesn't fit. Under about 900 px, Blocked and Add Friend used to be cut off.
  - **Launcher:** tags are small uppercase chips like the sidebar's, the tutorial uses the shared colour tokens, and duplicated switch and menu rules are gone.
  - **Tests:** `tests/stage-site.test.mjs` now checks the self-hosted Inter link instead of jsDelivr. It passes 4/4.
  - **Not checked on production:** signed-in pages. The sign-in page and all the new files return 200.
- **Usage page: players using the most (2026-10-31), deployed as Pages e6b5d4ea and rt version 3ab69743.** D1 migration `friends/migrate-20.sql` (table `usage_daily`), backup `mcweb-backups/d1-20261031-1745`. No patch notes.
  - Cloudflare's analytics only cover the whole account, so the site counts each signed-in player's use itself:
    - **Requests:** API calls, the live socket connect and game-page loads.
    - **Database rows read and written:** `server/meter.js` wraps the D1 binding per request and adds up each result's `meta.rows_read` / `rows_written`. Its `first()` runs as `all()`, since only `all()`, `run()` and `batch()` report rows.
    - **Live messages:** each tab's messages on the live connection, counted by the hub (`rt/usage.js` `LiveCounts`, DO storage keys `live:<day>`).
  - **Batching:** counts collect in memory and are saved at most every 20 s (API) or 30 s (hub), so counting costs almost nothing. A restart can lose those few seconds, which is why the page calls these close estimates. Days older than 70 are dropped.
  - **The list:** a card under the plan rows, with periods Today, Last 7 days and This cycle. Each player shows a rank, picture, share bar, and requests (with a per-day rate), rows read, rows written and live messages. The top 10 show, with "Show all". Names link to the account page.
    - Share = each count weighed by how much of the plan's allowance it uses (`playerUsage` in `server/usage.js`).
    - The list still shows when Cloudflare's numbers fail: `admin_usage` returns `cfError` with the players instead of a 503.
  - **Tested:**
    - On a real local D1: the metered binding answers like D1's, and both players' requests and rows are counted. The route lists them with shares that add to 100%.
    - The chat route test still passes, and so do 19 project tests.
    - The hub counter has its own test.
    - On live, a player was counted within a minute of the deploy.
  - **Not checked on production:** live messages and the page itself (no admin sign-in in the pane).
- **Calls across networks: voice through the site (2026-10-31), deployed as rt version b69c3976 and then Pages 8483a6c1.** No D1 migration and no patch notes.
  - **Why:** calls worked on the same Wi-Fi but not between distant networks. The site has no TURN relay key, and the owner decided not to add one, because TURN needs a payment method and bills past 1,000 GB.
  - **What it does:** while the direct connection to someone isn't up (still connecting, dropped, or blocked), voice goes to them through the live socket instead.
    - The sender encodes Opus with WebCodecs, captured with an AudioWorklet tap. It sends 3 × 20 ms packets per `va` message, only while talking (with a 700 ms hangover and two packets of pre-roll), and only to people who have no direct connection and aren't deafened.
    - The Hub passes `va` messages on within the room and never keeps them. Sockets are now tagged `c<conn>` for the lookup. Server-muted people and listeners send only keep-alives. The cap is `VA_PER_DAY` = 1,000,000 messages a day; past it the Hub answers `va-off` and the call says so. At the cap, a month costs about 22 cents past the plan's allowance.
    - The receiver decodes each packet and plays it about 0.1 s behind, back to back, through a gain node, so per-person volume, deafen and server mute apply. Packets are dropped once the direct connection is up.
  - **Recovery:** ICE restart, then the relay only if the site has one (no waiting on a missing relay), then a fresh connection, then "failed". A failed connection now retries on its own every minute. Retry still works.
  - **UI (`web/social/ui.js`):**
    - A tile shows a "Voice only" chip (with Retry once it gives up), and the route reads "Voice through the site".
    - Someone reached through the site counts as connected for the call status and quality bars.
    - Notes: "…so voice goes through the site. Video and screen sharing can't reach…". The old "the relay isn't available" text is gone.
  - Camera and screen still need the direct connection. Video through the site would be a separate piece of work.
  - **Tested** in a local two-account call (one headless Chrome, `wrangler dev` hub with a fresh local D1 built from the live schema): 23/23.
    - A normal call connects directly and sends nothing through the site.
    - With the direct path blocked (the test forces ICE to relay-only with no relay), each side hears the other within about 0.6 s, and the speaking ring works.
    - The call reads "In Call", with the tile showing "Voice only".
    - Mute and deafen stop the sound.
    - After about 40 s it gives up on the direct connection, shows the note and Retry, and voice keeps playing.
    - No page errors.
  - **Caught by the test:** exporting a constant from `rt/index.js` (a Worker's main module) stops the runtime from starting. Keep it unexported.
  - **Not checked:** two real separate networks, or a Chromebook.
- **TURN relay on, capped at 950 GB (2026-10-31, later), Pages 0874b085 plus a hub deploy.** The owner added the TURN key once the cap could sit at 950 GB. No patch notes.
  - Details are in `docs/TURN_RELAY.md`: 5-minute checks, 1-hour call credentials renewed in place, the cap going by the larger of Cloudflare's two estimates, and 24 requests per account a day.
  - Live-tested with the real key: relayed connections work; a revoke cuts live ones only after about 4½ minutes, and the credential can reconnect; Cloudflare's analytics lagged about 25 minutes, then caught up.
  - A real call through the relay renewed its credentials without dropping (15/15).
- **Polish round 4 and the home-page fix (2026-10-31, late), Pages 55c4ae1a.** Site files only: no DB, rt, Functions or patch-note change.
  - **Bug:** on a bare `mcweb-8ek.pages.dev/` (no `#/library`), Continue playing never loaded. `route()` split an empty hash into `[""]`, which a default parameter doesn't replace, so the page name was `""`. It now falls back with `page || "library"`. Separately, `quietRender` no longer waits on a hovered link while the page is still a skeleton.
  - **Four agents, one area each** (before/after shots in the session scratchpad `polish4/`):
    - *Launcher main pages:* loading skeletons shaped like the real pages, "Not installed" on its own line, an empty search state, icons and a count on the game page's cards, tidier profile achievements, and a sign-in subtitle. The playbar and profile-header blurs are gone.
    - *Settings, admin, tutorial:* skeletons and "Try again" error cards on every admin tab, count pills, readable dates, and a sticky account card. The Players card no longer shows a stray "null".
    - *Social:* skeletons instead of "Loading…", keyboard access to every clickable row, a tick on the current status, a count pill on Pending, menus that drop down under their buttons, and pins with a header and empty state. Call tiles keep 16:9 and stack on phones, and the game overlay's blur is gone.
    - *Game pages (`site.css` and per-game CSS):* the update box laid out on two lines, a grey busy button, a thinner progress bar, balanced footer lines, and placeholders on the Getting Over It board. The fullscreen-return dialog's blur is gone.
  - **Left for later:** `.ls-modal-back` still blurs the whole screen (it's shared, so it was left alone). On game pages at 1366x768, PLAY sits below the fold once a game is installed, "not installed" flashes briefly, and the right column doesn't stay in view. The tutorial screenshots now look slightly dated.
  - **Not checked:** signed-in pages on production (the Browser pane isn't signed in), and a real Chromebook.
- **Polish round 5, the near-overhaul (2026-11-01), Pages bc6a8774 (site + Functions; no DB or rt change; no patch notes).** The backup to revert to is `mcweb-backups/site-20261031-55c4ae1a/` (see its REVERT.md, or roll back to 55c4ae1a in the dashboard).
  - **Brand:** new "Bracket" logo (an L holding a play triangle) in `S.logo` and `mcweb-icon.svg`. The name stays LAUNCHER.
  - **Design system v2** (`social.css` tokens and base components) and a new shell: top bar, sign-in screens, page-enter motion.
  - **Pages:**
    - Library: a cinematic Continue playing hero, covers, game detail.
    - Profile and achievements, settings and admin redone.
    - Social: DM filter, NEW line, error states, title bar on the in-game window.
    - Game pages: a sticky action card with PLAY above the fold at 1366x768, and the "not installed" flash fixed. The last confirmed state is kept in localStorage `gp-page:<game>` and confirmed by `GamePage.settle()`.
  - **Speed:**
    - `boot` takes 2 D1 trips instead of 6-7; profile, feed, game_stats and patch notes also take fewer.
    - Identical reads share one request (`core.js`).
    - Home is ~613 → 350 ms at a 40 ms round trip.
    - The old and new server answers were checked equal on Miniflare D1.
  - **Java skin copy fixed:** Mojang answers 403 to every request from Cloudflare, so `server/skins.js` looks names up through PlayerDB. The PNG still comes from textures.minecraft.net. Tested on Cloudflare's edge.
  - **Not done:** the final QA pass was stopped early. Not checked: signed-in production pages, and a real Chromebook.
- **Most hours, status rework, animation round (2026-11-15), deployed as Pages 2ba9197d, then 62fe3f6a (Seen redesign as a mini avatar, no sideways scroll on send, third animation pass, library A to Z, Sequel page no longer waits on a resting pointer: quietRender treats aria-busy/data-loading as placeholders and caps the hover wait at 6 s).** D1 backup `mcweb-backups/d1-20261115-1915`, then `friends/migrate-31.sql` (`play_daily`: play time per UTC day, written by the sync heartbeat, pruned at 70 days) and `migrate-32.sql` (`users.note`, `note_until`: custom status) applied remotely. Usage page: "Most hours" card (Today / 7 days / 30 days / All time, game picker; `server/usage.js playerHours`). Statuses: presence pushes carry the `presence()` object and clients patch it in (no full sync per push); shaped status dots, live ticking play timers, rich presence on profiles and Active Now, new status picker, custom status (60 chars, clear-after). Site-wide animation polish (launcher, social, game pages, Sequel), low-end/ChromeOS devices get no always-running effects. Checked on a local `wrangler pages dev` copy with a seeded local D1 (pages load, status picker, custom status save, Most hours + game filter); real pushes from the RT hub and multi-user live use not checked. No patch notes.

## 2026-11-15 late: alive + phone round (Pages cc523538)
- Social: members list / DM profile slide in and out (desktop); under 900px a right drawer, under 640px the rail + channel list is a left drawer; bottom sheets for dialogs/pickers on phones; tap shows message tools on touch.
- Launcher: bottom tab bar on phones (MORE menu past 5 tabs), compact top bar on tablets, scroll-in rises, gliding segment highlights, menus close with a fade.
- Game pages (site.css): staggered arrivals, scroll reveal, 40px touch targets, 16px inputs.
- Fix: a channel/group message shown straight from a push no longer moves st.lastId (ui.js ev:msg), so the catch-up load fetches it and marks the channel read (it used to stay unread forever).
- Fix: Admin > Name tags add box splits on commas/new lines only (names may have spaces); server accepts names up to 256 chars.

## 2026-11-16: side-by-side cards end level (Pages fdda24f0) -- REVERTED same night (Pages f017c369): the user found the stretched cards ugly; cards keep their own heights, tops already line up
- core.js `S.evenCols(a, b, opts)`: two side-by-side stacks; where a card in one ends near a card in the other, the shorter card gets a min-height so the bottoms meet (gap limit max(160, min(h/2, 320)) px, or opts.maxGrow). Re-runs on resize (ResizeObserver), waits out arrival animations, does nothing when the stacks are stacked (phones).
- Used on: profile (Rarest achievements / Most played, last cards of both columns; the Most played picture grows), game page (Friends who play stretches to the first left card, maxGrow 420), Home (Activity ends with Your progress), the game play pages (.gp-layout, hooked in core.js).
- sequel.css `.sq-gear` stretch (admin Horizon gear boxes all one height).
- Audit: an in-page script measured every pair of side-by-side panels on all launcher/admin/settings/social/game pages at 1600 px; remaining differences are nav vs content columns and full-height panes (meant to differ).
