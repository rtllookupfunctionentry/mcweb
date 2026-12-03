# Handoff: features round (44 items) for a fresh session

Written 2026-11-29 by the previous session. You start with no history. Read section 1 (rules)
and section 2 (how the site works) fully, then build the features in section 3. Each one has
where to look and what "done" means. **Always check the code first: some pieces already exist.**

---

## 1. Owner rules (strict; these came from the owner directly)

- **Never deploy the site.** ("dont deploy the site ever"). Build and test locally. When done,
  tell the owner the deploy command: `node tools/deploy-site.mjs`, run from `mcweb/` (it deploys
  to every Pages project: main + backup). Database migrations are applied by the owner too.
- **Plain UI text.** Short plain sentences. No "bold title + tagline" bullet lists (it "screams
  AI"), no hype, no emoji, no "coming soon". Never show free-disk-space numbers or low-space
  warnings.
- **Chromebooks first.** Most players use school Chromebooks (4 GB RAM, weak GPU, 1366×768,
  touchpad). Everything must be light: no heavy libraries, no constant polling, no big images.
- **Tests are quiet.** Mute any page that can play game audio. Stop servers when done. At most
  2 heavy jobs at once (the PC is 16 GB). Don't test game builds in the browser unless asked.
  Never type into the owner's real windows.
- **No secrets** in files or logs (TURN credentials, API keys, Cloudflare tokens).
- **Patch notes** (`patch-notes.json`) are for games only. Never write notes for social features
  (chat, calls, friends, keybinds). This round is site work, so it gets **no** patch notes.
- Be token-efficient. The owner prefers working code over long reports.

## 2. How the site works (briefing)

Project root: `C:\Users\matts\Downloads\Claude\mcweb` (no git: back up files before big
edits). The site is **MC-Web**, a game launcher website (it started as Minecraft in the browser)
with a library of PC games ported to the browser, plus a Discord-style social layer.

Hosting: **Cloudflare Pages** (static files + Pages Functions). Database: **D1** named
`mcweb-friends`. Files: **R2** bucket `mcweb-games`. Real-time: a WebSocket + relay through the
API. Main address and a backup site (`backuplauncher.pages.dev`) share the same D1.

```
web/                       the static site (staged into dist/site by tools/stage-site.mjs)
  index.html               the launcher page (single-page app, hash routes like #/library)
  site.css                 shared site styles
  launcher/launcher.js     the launcher: library, game info, profiles, settings, admin pages (~4000+ lines)
  launcher/console.js/.css console-style home layouts (PS5/Xbox-like), controller-first
  launcher/gamepad.js      controller support on game pages (D-pad/stick navigation, A/B) ← features 2-3
  launcher/builds.js       installed-game checks + update prompts
  launcher/installs.js     installs/hosted files
  launcher/loading.js      the loading cover on game pages
  launcher/touchpad.js     touchpad helpers
  launcher/tour.js         onboarding tour
  launcher/themes.css      15 app-wide themes
  social/core.js           social core: API calls, live socket, presence (what game you're in), prefs (core.pref)
  social/ui.js             the social UI: friends list, DMs, group chats ("parties"), servers/channels, chat cards
  social/manage.js         dialogs: profiles, servers, settings bits
  social/voice.js          voice calls (WebRTC via the site relay + TURN)
  social/achievements.js   achievements UI
  games/<id>/              one folder per game page (see below)
  dev/                     the Minecraft game page's own code (friends.js, mc-social.js, ...)
server/                    the API (bundled into the Pages Function at functions/api/[[path]].js)
  index.js                 router: PUBLIC / PRIVATE route tables, auth, suspension checks
  social.js                friends, DMs, parties, presence (worldCode, game, activity), blocks
  servers.js               Discord-style servers and channels
  stats.js                 play time (play_stats: game, first, last, total_ms, launches; play_daily)
  games.js                 the game catalog (D1 table games)
  admin.js, perms.js       admin pages and permissions
  feedback.js              the Feedback tab + Admin > Feedback
  usage.js, meter.js       usage/allowance pages
  voice.js, turn.js        voice relay + TURN
  auth.js                  accounts, sessions, showcase prefs
friends/schema.sql         the D1 schema; friends/migrate-N.sql = numbered changes (latest ~47; next = N+1)
functions/                 Pages Functions (api/[[path]].js = the API, api/files = R2 game files)
tools/stage-site.mjs       stages web/ → dist/site (a new top-level file must be listed there)
tools/deploy-site.mjs      deploy (OWNER ONLY)
tools/porting/             toolkit for adding games; docs/PORTING-GUIDE.md explains games in depth
patch-notes.json           per-game notes (not for this round)
```

**Game pages** (`web/games/<id>/`): `index.html` + `<id>.js` (the page: install state, PLAY, the
host object the game frame calls) + `play/index.html` + `play/main.js` (the frame that runs the
engine) + `install-worker.js` + `sw.js`. The player loads their own *game file* once; it is
unpacked into Cache Storage. Each page sets `core.game = { id, presence(), inviteCode?, join?,
screenshot?, ... }`:
- `presence()` returns `{ playing, activity, worldCode?, playingWith? }`. `social/core.js` sends it
  to the server (`gameFields()`), and friends see it.
- `join(name, code)` and `inviteCode()` power the Join buttons and chat invites
  (`ui.joinWorld()` in social/ui.js, chat cards `::invite::<code>::<game>`).
- Online games use 4-letter room codes on the site relay: Stick Fight, The Escapists 2, PEAK
  (`play/sf-net.js`, `e2-net.js`, `peak-net.js`). Terraria, Stardew, Horizon and Minecraft have their own.
  The previous session just added room codes + join + invites for Stick Fight, Escapists 2 and
  PEAK (look at `roomCode`/`joinCode` in their `<id>.js` and `pendingCode` in `play/main.js`).

Games on the site (ids): minecraft, terraria, stardew, gettingoverit, amongus, btd6, stickfight,
brotato, balatro, landlord, domekeeper, cookieclicker, henrystickmin, escapists2, peak, horizon,
gardendless, fnaf1..fnafucn (fnafcollection), angrybirds* (collection).

The launcher marks small machines with `html.lx-low` (launcher.js). The game frame can't see it.

**Testing locally** (the site needs sign-in):
1. `node tools/stage-site.mjs`
2. `npx wrangler pages dev dist/site --persist-to <tempdir>`
3. Fill the local D1 with `friends/schema.sql` + every migration (wrangler d1 execute --local
   --persist-to, or node:sqlite on the sqlite file).
4. Insert a user + a session whose token hash is sha256("a"×64); fetch once with
   `Authorization: Bearer <"a"×64>`, then reload. (Headless Chrome won't send the `__Host-lsid`
   cookie on http://127.0.0.1.)
5. Use the built-in browser pane and read the DOM. Mute pages.

Quick checks: `node --check` on every changed file. `npm test` runs `tests/*.test.mjs`.

## 3. The features (build A-J in order; K early; V early; the rest any order)

### A. #20 Admin game health page (do first: helps judge the rest)
Admin page, per game: installs, launches, players (7 / 30 days), average session length,
failed-to-start count, device split (low-end vs normal).
- Data: `play_stats` / `play_daily` (server/stats.js). Failures: game pages call
  `host.failed(msg)`. Add a tiny report (`POST /api/gamefail {game, msg, low}`), rate-limited, into
  a new table (migration). Devices: send `lx-low` with presence or the fail report.
- Where: an Admin page next to Usage/Feedback in launcher.js (search the admin nav), server
  route in admin.js with the admin permission check that the other admin routes use.
- Done: the table renders with real local data and sorts by any column; a game with failures
  stands out.

### B. #5 Auto-quality
Watch FPS for the first ~60 s of play. If the median is under 30, show one plain prompt: "This
game is running slowly. Switch to lower settings?" Remember the answer per device + game
(localStorage).
- FPS: measure `requestAnimationFrame` in the game frame (`play/main.js`) or the page, cheaply
  (1 counter, no per-frame allocation).
- "Lower settings" differs by engine. Unity: resolution scale through `devicePixelRatio` /
  canvas size (Unity WebGL honours `config.devicePixelRatio` / `matchWebGLToCanvasSize`). Godot:
  canvas resolution. Others: canvas scale. Do what each page can do without a new game file; say
  per game what was possible.
- Done: works on at least Unity + Godot pages; prompt appears once.

### C. #4: pause/mute when the social overlay opens
When the social overlay opens over a running game (social/ui.js `ui.show(true)`, mode
"overlay"), mute game audio and pause if possible; resume on close.
- Mute: every engine plays through WebAudio. Suspend the frame's AudioContext(s)
  (hook `AudioContext` creation in `play/main.js` to keep a list) and resume after.
- Pause: Emscripten games: `Module.pauseMainLoop()/resumeMainLoop()` (Escapists 2 already does
  this for hidden tabs; copy that). Skip pausing for online games while in a room (pausing would
  drop them), and only mute those.
- Done: opening chat mid-game silences it, closing restores; online rooms stay connected.

### D. #3 Gamepad everywhere + #2 Controls screen
`web/launcher/gamepad.js` already handles controllers on game pages, and console.js handles the
console home. Check what's missing in the regular launcher layout and social UI (focus
movement, A/B, opening chat), and add a "Controller connected" toast (battery level only if
`gamepad.battery`/vibration data exist; don't fake it).
Controls screen (#2): a "Controls" button on each game page that opens a panel listing that
game's keys and gamepad buttons. Data: a small `controls` list in each game page's `<id>.js`
(write it from each game's own controls; ask the owner if a game's keys are unknown). Remap only
where the page already passes keys through (`hookKeys` / the keydown forwarding in the frame);
save remaps per game in prefs. Note Chromebook-missing keys (F1-F12, Home/End, Delete) and offer
remaps for those first.
- Done: controls panel on every game page; remap works on at least the Unity relay games.

### E. #1 Resume where you left
On the library tile and the game info page: "Last played 2 h ago" + the last `activity` text
(e.g. "Day 14, Spring" / "In Hollow Prison") for *your own* account.
- Data: `play_stats.last` (server/stats.js) + store the last non-empty activity per user/game
  (social.js already receives `activity` with presence: save it on change, throttled, in
  play_stats or a new column via migration).
- Done: the tile/info page show it; nothing shows for games never played.

### F. #14 Library filters / tags
Chips above the library: **Online with friends**, **Co-op**, **Short sessions**, **Runs on any
Chromebook**. (The owner rejected a "Needs X GB" filter: don't add it.)
- Data: the D1 `games` table has a `tag` column (one tag). Add a `tags` text column (comma list)
  via migration, editable in Admin > Game library, plus starting values in the migration for the
  existing games (online: stickfight, escapists2, peak, terraria, stardew, minecraft, amongus,
  btd6, horizon).
- Done: chips filter instantly client-side; works in the console layouts too.

### G. #8 Looking-for-group board
A page/tab where players post "Hosting <game>, need N". Posts are tied to their live room:
they show the game, the host, players/limit, and a Join button (`ui.joinWorld(host, code, game)`),
and disappear when the room closes or after 30 min.
- Simplest source: presence already carries `game` + `worldCode`. A post = a flag "listed" on the
  host's presence plus an optional note. Server: a route that lists listed rooms from users with
  online presence (respect blocks: server/social.js `blocked()`), and a cap of 1 post per user.
- Done: two local accounts: one hosts and lists, the other sees it and joins.

### H. #9 Voice with the room
When you join a friend's game (Join button or invite), and they're in a voice call that you
may join, offer one button: "Join their voice call too?" `social/voice.js` has `voice.join(...)`.
Presence or the friends data may already say who is in which call: check before adding fields.
- Done: one click after joining puts you in the call.

### I. #18 Block and report in one place
Blocks already exist (server/social.js `blocks` table, `blocked()`). Add:
- a **Report** action on profiles/messages (reason list + optional note) into a new `reports`
  table, and an **Admin > Reports** queue (view message context, dismiss, suspend: suspensions
  already exist; see `block` / `WHILE_SUSPENDED` in server/index.js);
- "Block" and "Report" side by side in the profile and message menus, plus "hide this
  person's messages in servers" (a per-user mute list in prefs; servers.js messages render
  through ui.js; hide client-side).
- Done: report → appears in the admin queue; block hides them everywhere.

### J. #17 Account recovery codes
Settings > My Account: "Make backup codes" → 10 one-time codes shown once (download as .txt).
Store only hashes (sha256 + per-user salt) in a new table. The sign-in page gets "Use a backup
code" (name + code), which signs in and asks to set a new password / re-link Google. Rate-limit
attempts. Look at server/auth.js for how sessions and passwords work before writing anything.
- Done: make codes, sign out, sign in with one; the used code stops working.


### K. Discord-style attachments (the owner's own request, do early)
Today a picture or a game screenshot is sent the moment it's picked (social/ui.js
`sendPicture()` ~line 828; the camera button ~line 3032 calls `core.game.screenshot()` then
sends at once; paste/drop ~line 3028 does the same). Make it work like Discord:
- Picked, pasted, dropped or screenshotted files go into an **attachment tray** above the
  message box (thumbnails with an x to remove), up to ~10 at once.
- The player can add more files, take more screenshots, and type a message; Enter (or Send)
  sends the text and all attachments together, as one message. Esc or removing all clears it.
- Several pictures in one message render as a tidy grid (1 big, 2 side by side, 3-4 in a 2×2,
  more in rows), each opening the existing lightbox (`S.manage.lightbox`).
- Non-image files: decide with the owner before allowing them (storage + safety). Images only is
  fine for the first pass; keep the tray general so files can be added later.
- Server side: messages currently carry one picture as `::img::<id>`. Choose a format for several
  (e.g. one message body with `::imgs::<id>,<id>…
<text>`) and keep old messages rendering.
  Check the image upload route (`/api/img/…`, images table) and its size/rate limits; keep the
  per-picture shrink (`shrink`) so Chromebooks don't upload huge files.
- Done: screenshot + 2 pasted pictures + text go as one message; old single-picture messages
  still show.

### L. #4 Screenshot gallery
Each profile gets a Screenshots tab: pictures the player chose to share (a "Share to profile"
option in the tray from K, and on any sent picture of their own). Game + date under each.
New table (migration) of {user, image id, game, created}; reuse the images storage. Owner
can delete; respects blocks/privacy. Done: share, see on own and a friend's profile, delete.

### M. #5 One fullscreen + Esc handling for all game pages
Every game page handles fullscreen/pointer lock its own way. Make one shared helper (next to
`web/launcher/gamepad.js` / `loading.js`, loaded by every game page) with a Fullscreen button,
F11-free shortcut, pointer-lock re-take after menus/overlay close, and Esc behaviour: first Esc
leaves pointer lock / fullscreen, it never quits the game. Replace each page's own code with it
one page at a time. Done: same behaviour on Unity, Godot, LÖVE, Flash and Minecraft pages.

### N. #6 Background preloading
While the player is on a game's page (before PLAY), warm the big engine files from Cache
Storage (`caches.match` + reading the body, or `fetch` with the page's sw.js) during idle time
(`requestIdleCallback`), and for Unity compile the wasm early (`WebAssembly.compileStreaming`
on game.wasm, hand the module to the loader if the engine allows). Skip on `lx-low`-class
devices if memory gets tight. Measure PLAY → first frame before/after on one Unity game and one
Godot game; keep it only where it helps.

### O. #8 Rich presence cards
Hovering (or focusing with a controller) a friend shows a card: game art (web/launcher/art),
activity, time in this session, and buttons Join (when `worldCode`), Message, Profile. Uses
data already in presence; no new server work. Done: works in the friends list, server member
lists and DMs.

### P. #9 Game emote reactions
Message reactions (check whether reactions already exist in ui.js/servers.js; add a small
reactions store if not: {message, user, emoji}) with a picker that has normal emoji plus a row
per game made from that game's icon (`web/launcher/logos/<id>-icon.webp`), so no new art.
Done: react, see counts, remove own reaction, live update over the socket.

### Q. #10 Server game channels
A server admin can link a text channel to a game (channel setting). When a member starts
hosting that game (presence gets a `worldCode` for it), the channel gets an automatic "<name> is
hosting <game> — Join" card that updates the player count and disappears/greys out when the
room closes. Server side in servers.js: react to presence changes (social.js), at most one live
card per host. Done: two local accounts, one hosts, the other sees the card and joins.

### R. #14 "Similar games" row
On each game's info page: up to 6 games sharing tags (from F's `tags`), then by co-play
(players of this game also play…, from play_stats). Done: shows on every game, never shows the
game itself or hidden games.

### S. #17 Announcements banner
Admin > Announcements: write a short plain notice (+ optional link, start/end time). Players see
it once as a slim banner on the launcher; dismiss is remembered (prefs). New table + migration.

### T. #18 Maintenance mode per game
Admin > Game library: a "Being fixed" switch + short note per game. The game stays in the
library, but PLAY shows the note and a "Play anyway" for admins. New column via migration;
game pages read it from boot data. Done: switch on, page blocks normal players, admins still play.

### U. #20 Error log page
Collect browser errors (window `error` + `unhandledrejection`) from the launcher, social and
game pages (outer page; also the frame via the host object), send them batched + deduped (max a
few per minute per user) to a new route + table. Admin > Errors groups by message + file, with
count, last seen, games, and devices. Never collect message text, typed input or tokens. Done:
a thrown test error appears grouped with a count.


### V. Server invite links (the owner's own request)
Discord-style links: `<site>/invite/B73CXD` (random 6 chars) plus free custom ones
(`/invite/AmongUs`). Today servers only have per-person invites (`serverInvites` in ui.js,
servers.js): check that code first and build next to it.
- Create (server admins): Server settings > Invites > "Make invite link": expires after
  (30 min, 1 h, 6 h, 1 day, 7 days, never), max uses (1, 5, 10, 25, 50, 100, no limit),
  optional custom name (3-32 letters/digits, unique site-wide, case-insensitive, no reserved
  words like admin/api/invite, no impersonating other servers; first come first served). List of
  the server's links with uses, expiry, creator, and Revoke.
- Table (migration): {code, server_id, creator, created, expires, max_uses, uses, custom 0/1,
  revoked}. Joining checks all of it in one transaction (uses < max, not expired/revoked, not
  banned from that server, not already a member).
- **Works on every address.** The site runs on several Pages projects (deploy-site.mjs
  `PROJECTS`: mcweb, backuplauncher, ...) sharing one D1, so a code is valid on all of them.
  Links are shown/copied with the address the person is on (`location.origin`). Routing:
  `/invite/<code>` must reach the launcher on every project: add the route in
  tools/stage-site.mjs (it already maps routes such as games/*; look at how ROUTES_UNLISTED / the
  page entries work and how Cloudflare Pages serves `_redirects` or a fallback `index.html`), so
  `/invite/X` serves the launcher, which reads the path and opens the invite. Verify the backup
  site gets the same staged output (it does if it deploys `dist/site`).
- The invite page: server name, icon, member count, online count, "Join server". Signed-out
  visitors see the same card + "Sign in to join"; keep the code through sign-in/sign-up so they
  land in the server after.
- Chat: a pasted invite link renders as a rich card (server, members, Join) in DMs/channels.
- Done: make a 1-use link, join from another account, the link then says it's used up;
  a custom name resolves; an expired link explains it plainly.

### W. #3 Keep the screen awake while playing
`navigator.wakeLock.request("screen")` when a game starts (body[data-game-active]), released
when it stops or the tab hides; re-request on visible. One shared helper (with M). Done: works
on Chrome; no errors where unsupported.

### X. #6 Speedrun timer for Getting Over It
Toggleable overlay timer on the GOI page (start on first movement or a hotkey, stop/split
hotkey), personal bests saved per account (prefs or a small table), optionally posted to the
existing leaderboards if GOI has one. Keep it outside the game frame (page overlay).

### Y. #7 Loading-screen tips
web/launcher/loading.js shows the loading cover: add 5-10 short plain tips per game (write them
from the game's own controls/mechanics; ask the owner when unsure), rotating every ~6 s.

### Z. #8 FPS counter toggle
A small FPS readout in the corner of a running game, toggled in the in-game overlay/settings
(shared with B's FPS measuring). Off by default; remembered.

### AA. #12 Message replies
Reply to a message: quoted preview (author + first line) above the new message, clicking jumps
to the original (load older messages if needed). Message format/table: add `reply_to`
(migration) for DMs, parties and channels; old messages unaffected. Works with K's attachments.

### AB. #23 Server invites as rich cards
Covered by V (pasted links → cards). Also make the existing per-person invites render as the
same card in DMs.

### AC. #35 Players online now (per game)
Game info page: "12 playing now" (+ "3 friends"), from presence counts. Server: a cheap cached
count per game (refresh at most every 60 s), not a scan per request.

### AD. #36 Friends who play
Game info page: avatars of friends who've played it, sorted by hours (play_stats), with "playing
now" first. Respect blocks/privacy.

### AE. #38 Hide games from my library
Right-click/long-press/controller menu on a tile: "Hide from my library". A "Hidden games"
toggle at the end of the library to show/unhide. Stored in prefs; console layouts too.

### AF. #41 Admin player lookup
Admin page: search a player → one view with account info, sessions/devices, play time per game,
reports about them and by them (from I), blocks, suspensions, name history, and actions
(suspend, reset name, sign out everywhere). Read-only by default, actions need confirmation.

### AG. #44 Admin "who's online now"
Live admin view: online players grouped by game, open rooms (game, host, players, code hidden),
voice calls in progress, totals. Uses presence; updates over the socket or polls every 15 s.

### AH. #46 Status page
`/status`: API, relay (rooms), voice/TURN, file hosting, each up/slow/down from cheap health
checks, plus recent incidents the admin writes (reuse S's announcements table). Must work
signed out and on every site address.

### AI. #47 Notification centre
A bell in the launcher with every notification (friend requests, invites, mentions, game
updates, announcements, room cards): unread count, mark read, clear all, click goes to the
thing. Check what notifications/toasts exist today (core.js/ui.js inbox) and fold them in.

### AJ. #48 Push notifications (NO email)
Web Push (works on Chromebooks): opt-in in Settings (never asked on first visit), per-type
switches (friend requests, invites, DMs, mentions, game nights). Needs VAPID keys: tell the
owner how to make them and store them as a Cloudflare secret (`npx wrangler pages secret put`),
never in files. A service worker at the site root handles `push` + `notificationclick`; check
that it doesn't clash with game pages' own sw.js (those are scoped to /games/<id>/).
Push only when the person isn't on the site in another tab.


### AK. Costs + donate page (the owner's own request)
A plain page (launcher route, e.g. `#/support`, linked from the status page AH and Settings):
- "This site costs about $5 a month to run." (the owner's figure: Cloudflare Workers Paid;
  admin-editable so it can change), a progress bar for this month's donations, and a short list
  of what more money would let the site do (more relay/voice bandwidth, cloud saves, more game
  hosting storage, faster game additions). Plain wording, no guilt-tripping, no popups.
- Donations go through an external service the owner sets up (Ko-fi or GitHub Sponsors: ask
  which). The site only links out; never handle card details. The monthly total is entered by
  the owner in an admin field (or fetched from the service's API if it has one: check, and keep
  any key as a Cloudflare secret).
- One quiet mention elsewhere: the status page, and a small line after a player's 10th hour.
  Never a modal.
- Word it as covering hosting, not tied to any game (the site runs ports of commercial games).
- **Donor credits (the owner loves this):** a "Thank you" list on the page (each donor picks
  shown name, first name only, or anonymous). Donors also get a **name tag automatically**
  through the site's existing name tags system (server/nametags.js, Admin > Name tags; tags are
  given by account names). Add a "Supporter" tag (and optionally tiers by total given, e.g.
  Supporter / Big supporter, wording approved by the owner). Link a donation to an account by
  the site name the donor types in the donation message (Ko-fi lets donors leave a message) or a
  code shown on the page; if the service has webhooks (Ko-fi does), add a webhook route that
  verifies the service's token (Cloudflare secret) and gives the tag automatically, otherwise
  an Admin "Give supporter tag" button. Never tie the tag to any gameplay advantage.
- **Goals with visible results (owner approved):** the progress bar shows concrete goals the
  owner sets in admin, e.g. "$5: the site stays up", "$10: relay cap doubles". Plain wording.
- **"Covered through <date>" countdown (owner approved):** "The site is paid for through
  March 14", exact date computed from money in vs the monthly cost, shown on the costs page and
  the status page (AH); updates as donations come in.
- **Effortless (owner approved):** one click from the costs page to the donation page, the tag
  arrives automatically (webhook), no sign-up steps on the site side.
- **Loading-screen thanks (owner approved):** a small line on game loading covers
  (web/launcher/loading.js): "Kept running by A, B, C, D, E +N more" — 5 opted-in donors picked at
  random each time, then "+N more" for the rest. Only donors who opted in; nothing if none.
- **Goal-unlocked features for everyone (owner approved):** when a goal is reached, its feature
  turns on for all players with a small "Funded by supporters" note.
- **Yearly figure (owner approved):** also show "$60 keeps the site up for a year" (from the
  monthly cost × 12).
- **Always-visible support link (owner wants it always visible, but not pushy):** a small
  permanent "Support the site" entry that is always reachable: launcher sidebar/footer and
  Settings > About, plus the console layouts. Small and quiet, never a popup or banner.
- **Monthly option (owner approved):** Ko-fi monthly donations get their own tag tier
  (e.g. "Monthly supporter"), given and removed automatically by the webhook as payments start/stop.
- **Where the money went, automatic (owner approved):** a log on the costs page built
  automatically: each month's donations in, the monthly cost out, and any extra spent (the owner
  enters extra spending in admin once; the rest is computed). No manual monthly writing.
- **Milestone moment (owner approved):** when a goal is hit, a one-day small site-wide
  celebration (a slim banner + light confetti, respects reduced motion and lx-low).
- **Admin donation dashboard (owner approved):** totals per month, recent and top supporters,
  goal progress, tag status, all in one admin page.
- **"Cover one month ($5)" button (owner approved):** the main button wording, with "Any amount"
  as the second option.
- **Founding supporter tag (owner approved):** anyone who donates in the first month after the
  page launches gets a one-time "Founding supporter" name tag, never available again.
- **Cost per player (owner approved):** "About N cents per player per month", computed from the
  monthly cost and active players (play_daily, last 30 days).
- **Top supporters board (owner approved, opt-in):** ranked by total given; each donor chooses
  name or anonymous (amount only); off by default.
- **Pick what it covers (owner approved):** donors choose relay / storage / new games / general;
  the page shows a small bar per bucket (ask the donor in the Ko-fi message or a site field).
- **Embed Ko-fi's own goal (owner approved):** if Ko-fi's public goal widget/data can be shown,
  use it so the bar updates with no owner work (keep the site's own bar as the fallback).
- **Bigger limits for everyone at goals ("kinda" approved):** goals can raise site-wide limits
  (upload size, voice call length, cloud save space) for all players, never only for payers.
- **Tag tiers by total (owner approved):** a donor's tag upgrades automatically as their
  total crosses $5 / $15 / $50 (e.g. Supporter → Big supporter → Legend; wording approved by the
  owner), on top of the Founding and Monthly tags.
- **Round-up line (owner approved):** when the month is close to covered, "$4.20 to go this
  month" on the costs page and status page.
- **Supported-in history on profiles (owner approved):** a small dated strip of the months a
  player supported ("Supported in Nov 2026"), shown on their profile (opt-out in settings).
- Owner rejected: monthly thank-you announcements, a "show your parents" page, ads (for now).
- Also check the admin Usage page: report which limits push the site onto the paid plan, and
  whether capping relay/voice could keep it on the free plan. Report it; don't change caps
  without asking.

### AL. Find portable games (research task, no building)
Adding games has stalled: the owner has run out of ideas and player suggestions are mostly
impossible games. Produce `docs/PORTABLE-GAMES.md`: a ranked list of **30+ real, popular games
people genuinely enjoy** that can come to the site, mainly commercial hits (the owner prefers
major games over open-source ones; a few open-source/freeware favourites like Friday Night
Funkin' are fine to include).
- Use docs/PORTING-GUIDE.md section 4 (engine table) to judge: auto/semi routes first (Godot,
  LÖVE, HTML5/Electron/NW.js, RPG Maker MV/MZ, Flash/AIR, Unity Mono, .NET XNA/FNA/MonoGame,
  Clickteam, GameMaker VM). Skip Unreal, Source, Unity IL2CPP and Godot C# (or mark them rebuild/no).
- Find each game's engine from reliable sources (SteamDB's "technologies" on store entries, PCGamingWiki
  "Engine" field, the developer's own posts). Verify the build type where it matters
  (Unity Mono vs IL2CPP: Mono ships `<Game>_Data/Managed/Assembly-CSharp.dll`; GameMaker VM vs
  YYC). Mark how sure you are. If a game is installed on this PC, confirm with
  `node tools/porting/port.mjs detect "<folder>"`.
- Favour what this site's players play: short sessions, replayable, multiplayer/co-op (the site
  now has rooms, invites and Join), runs on a 4 GB Chromebook (game size + engine), popular with
  teens. Include already-proven categories (roguelites, party games, platformers, farming/sim,
  Five Nights-style).
- Exclude games already on the site (list in section 2) and ones removed before (Plague Inc,
  Ultimate Chicken Horse, CS 1.6).
- Per game: name, engine + build type, route, effort (hours / days / weeks), Chromebook fit
  (good/ok/heavy), multiplayer?, why players would want it, notes (Steam/online services to stub,
  sound middleware, size), and source links.
- End with a top 10 to do next, and a ready-made poll list (15-20 titles) the owner can put in
  front of players instead of free-text suggestions.
- Optional follow-up only if the owner agrees: change the Feedback tab's game suggestions into
  a vote on that list.


### AM. Balatro mods
Balatro is LÖVE (Lua; web/games/balatro, tools/balatro). Add a simple mod manager on the
Balatro page: the player adds mod files/zips (Lua mods made for Balatro's mod loaders, e.g.
Steamodded/Lovely-style mods — check which loader the community uses now and whether its
injection works inside love.js), they're stored per account in the browser (IndexedDB) and loaded
into the game's file system before start, with on/off toggles and a "Disable all mods" safety
switch if the game won't start. No hosting of mods by the site. Done: one popular simple mod
loads and can be turned off.

### AN. "Top this week" row
Library row of the most-played games in the last 7 days (play_daily totals), cached server-side
(refresh at most hourly). Hidden games and maintenance games skipped.

### AO. Game collections page
A page of curated groups ("Party games", "Play with friends", "Under 30 minutes", ...), built
from F's `tags`, editable by admins (name, tag filter or hand-picked list, order). Linked from
the library; works in console layouts.

### AP. Admin weekly digest
Once a week (Cloudflare cron trigger or computed on first admin visit), a notification to admins
(through AI's notification centre): new players, active players, top games, failures (A/U),
donations (AK), new reports (I). Plain numbers with week-over-week change.

### AQ. Admin test-account switcher
Admin only: make up to 3 linked test accounts and switch between them in one click (separate
sessions kept per tab or a quick swap), clearly marked "TEST" everywhere so they're never
confused with real players, excluded from stats, leaderboards and donor lists. For testing
friends, rooms, invites, servers. Check how sessions/cookies work (server/auth.js) first.


### AR. AFTER everything above: player-hosted private Minecraft servers (plan first)
Only start once A-AQ are done. Today the owner hosts Minecraft servers from their own PC
(docs/MCSERVER.md: laptop server through a quick tunnel, signed join tickets; server code in
server/mcserver.js, hzserver.js, the Horizon server docs in docs/SEQUEL.md) and those servers show
up for **everyone**. The goal: let any player host their own server for **only the people they
choose**.
- A player downloads a ready-made server package from the site (the owner provides the files:
  the server build the site's Minecraft client can join, a start script, and the tunnel tool), runs
  it on their own PC, and links it to their account (a one-time code from the site).
- In the site, the host enters a list of player names who may see/join it (add/remove later;
  optionally "all my friends" or "members of this site server"). The server shows up
  **automatically only for those names** in the Minecraft server list/launcher, nobody else; the
  site enforces it server-side (signed join tickets only issued to listed names, like the
  owner's servers already use tickets).
- Show online/offline + player count to the allowed people; the host can rename, change the
  list, or remove the server; limits per account (e.g. 2 servers) and an admin view to take one
  down.
- Work out first, then propose to the owner before building: how the package is built and
  updated (versions must match the site's Minecraft build), how the tunnel works without the
  host opening ports or paying (the owner's PC uses a free quick tunnel), relay/bandwidth cost
  on the site (if traffic goes through the site's relay it costs the owner money: prefer
  direct/tunnel), licensing (don't redistribute anything Mojang's EULA forbids: server software
  from official sources, downloaded by the player's own machine), and safety (only listed names
  can even see it; host can kick/ban).
- Deliverable for this item: a short design doc for the owner's approval, then the build.

## 4. When finished

- `node --check` every changed file; `npm test`.
- List the new migrations (`friends/migrate-N.sql`) and tell the owner to apply them **before**
  deploying: `npx wrangler d1 execute mcweb-friends --remote --file friends/migrate-N.sql`.
- Tell the owner to deploy with `node tools/deploy-site.mjs` (don't run it).
- Update this file's checkboxes:

- [x] A. Game health page
- [x] B. Auto-quality
- [x] C. Pause/mute with overlay
- [x] D. Gamepad + Controls screen
- [x] E. Resume where you left
- [x] F. Library filters
- [x] G. Looking-for-group
- [x] H. Voice with the room
- [x] I. Block + report
- [x] J. Recovery codes
- [x] K. Discord-style attachments
- [x] L. Screenshot gallery
- [x] M. Shared fullscreen/Esc
- [x] N. Background preloading
- [x] O. Rich presence cards
- [x] P. Game emote reactions
- [x] Q. Server game channels
- [x] R. Similar games
- [x] S. Announcements
- [x] T. Maintenance mode
- [x] U. Error log
- [x] V. Server invite links
- [x] W. Screen awake
- [x] X. GOI speedrun timer
- [x] Y. Loading tips
- [x] Z. FPS counter
- [x] AA. Message replies
- [x] AB. Invite cards
- [x] AC. Players online now
- [x] AD. Friends who play
- [x] AE. Hide games
- [x] AF. Player lookup
- [x] AG. Who's online now
- [x] AH. Status page
- [x] AI. Notification centre
- [x] AJ. Push notifications
- [ ] AK. Costs + donate page: built, then REMOVED completely at the owner's request (2026-11-29). Do not re-add.
- [x] AL. Portable games list
- [x] AM. Balatro mods
- [x] AN. Top this week
- [x] AO. Collections page
- [x] AP. Admin weekly digest
- [x] AQ. Test-account switcher
- [x] AR. Player-hosted Minecraft servers: built 2026-11-29 (vanilla Java only; docs/PRIVATE-SERVERS.md). Apply friends/migrate-50.sql before deploying.

## 5. Built 2026-11-29: what to know

Not deployed. Tested locally with two or three test accounts (server routes, launcher pages,
social, and one game page with a stand-in frame). No game builds were run.

### Before deploying, in this order
1. `npx wrangler d1 execute mcweb-friends --remote --file friends/migrate-48.sql` (run once only).
2. Deploy the relay worker, which changed too: `cd rt` then `npx wrangler deploy`.
3. `node tools/deploy-site.mjs`

### Optional secrets
- Push (AJ): make keys with `npx web-push generate-vapid-keys`, then for EVERY Pages project in
  tools/deploy-site.mjs set the same values:
  `npx wrangler pages secret put VAPID_PUBLIC --project-name <p>`, and the same for
  `VAPID_PRIVATE` and `VAPID_SUBJECT` (a mailto: address). Without them the setting says push
  isn't set up.

### Not verified, or short of the item as written
- B: lower settings only changes the frame's devicePixelRatio. Expected to work on the Unity pages
  (stickfight, escapists2, peak, gettingoverit), brotato, domekeeper, terraria, stardew, amongus
  and Angry Birds; not offered for the others. Not tried on a real game.
- C: muting was tested on a stand-in frame. Pausing only works where the engine exposes
  Module.pauseMainLoop; Unity games are muted only.
- D: controller support in the launcher already existed; added the overlay during a game.
  The controls list is in web/launcher/controls.js (one file, not one per game) and was written
  from knowledge of the games: check it. Remaps were tested on a stand-in frame.
- H: the "join their call too" offer was not tested with a real call.
- L: screenshots are a section on the profile, not a separate tab.
- M: pages use the shared fullscreen. Minecraft and Gardendless failure reports and Minecraft's
  own fullscreen code are unchanged.
- N: warms big files while the launcher's game page is open (the game page presses PLAY at once,
  so there is no idle time there). No wasm pre-compile. Speed not measured.
- Y: tips were written from knowledge of the games: check them.
- AJ: no real push was sent (needs keys and a public address).
- AM: Lovely and Steamodded can't run in the browser (native DLL; Steamodded needs LuaJIT FFI).
  The page applies Lovely patch files itself, so only Lovely-only mods can work. Tested on a made-up
  game file (tests/balatro-mods.test.mjs), not with Balatro or a real mod.
- npm test: 10 tests fail both before and after this round's later changes (patch notes missing
  for Angry Birds, Terraria build number, stage-site checks for abemu.wasm, art and fonts, shell
  wrapper tests on Windows).

### Second pass, same day (after the owner tried it live)
- All support and donation features are gone (server, pages, links, tags, webhook, loading line).
  If migrate-48 was already applied, run friends/migrate-49.sql to delete their data and tags.
- The "Runs on any Chromebook" filter and collection are gone.
- Fixed: console home pushed down by notices; Collections stuck loading; filters leaking into the
  console home; notice overlap; row hover and long names.
- Redesigned: notifications menu, Collections, Status, invite page, all new admin pages.
- Row and Tiles have the features natively (filter tabs in the console library, Collections tile,
  Top this week, game page controls, profile Screenshots tab).

### Third pass, same day: console layouts
- Looking for Group is its own app (Row tile, Tiles Apps shelf, Classic sidebar) with a
  room-count badge, a home card while rooms are open, and a redesigned page.
- Console home shows "Being fixed" (not PLAY) to non-admins. Balatro has a Mods button.
  "Site status" is in the account menu.
- Rule: a feature is not done until it can be found from Row and Tiles homes.
