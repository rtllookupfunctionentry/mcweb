# Secret hunt plan (Konami code)

Status: planned, not built. Local only until the owner says deploy. Needs a DB migration (owner applies).

## Trigger
- Keyboard: Up Up Down Down Left Right Left Right B A, anywhere on the site.
- Phones: swipes for the arrows, then tap the logo for B and A.
- Signed-in only. Progress saves to the account.
- Screen glitches, launcher "crashes" into a maintenance console. `exit` leaves; the code reopens it where you left off.

## Story (quiet, no talking AI)
The builder of the launcher's first version made a 3D version (a room of game cabinets), pulled it before release, and sealed it behind locks instead of deleting it. Each lock unlocks one short, dry log entry. Together the logs explain why it was pulled and whether anyone was meant to find it. The final log sits on a cabinet inside the room.

## Rules
- Answers are checked on the server (hashed, rate-limited). Nothing in page code gives them away.
- Nothing needs dev tools, outside tools, or time windows.
- Per-player changes on the site only show for accounts at that lock.
- `hint` in the console: one hint per week. Hints used are recorded.

## The 16 locks
1. First note - the first patch note in the archive is an acrostic.
2. Inbox fragment - `lx-maint` messages the player's real Social inbox (no replies). Half-garbled notes; the builder's name is inside.
3. The tour - replaying the tour shows one extra line (this player only) confirming the name.
4. A page that shouldn't exist - a log names an old address. That path shows the 404 page to everyone else, and a page of the builder's notes to this player.
5. Four themes - a poem describes four existing themes without naming them. The player switches to them in order; the server sees the pref changes. After the fourth, the launcher briefly shows the unreleased version's colors.
6. `build0.exe` - a new library tile (this player only). Opens a corrupted changelog; readable words form a riddle whose answer is a real game on the site.
7. The test game - a log describes the game the builder "tested everything on." The player plays it for a few minutes; presence ("Playing X") confirms it. A new log appears.
8. Legacy mode - a hidden "Legacy mode" toggle appears in Settings (this player only). Turning it on swaps the whole launcher back to the original MC-Web launcher page (plain dark single column: "1. Choose a player name", "2. Get the game", "Ready-made worlds"). It is fully usable. The builder's notes are tucked into it (an extra ready-made world entry, a line under a step), carrying the next lead. Turning the toggle off returns to the current launcher.
9. Your achievements - the "???" achievement lists four of the player's earned achievements with one word bolded in each. Sorted by earn date, they form the phrase. Different for every player.
10. Out of place - in the Tiles layout one tile sits crooked (this player only). Clicking it flips it to show a note on the back. (Classic and Row get an equivalent out-of-place item so all three layouts work.)
11. Feedback - the player sends a given phrase through the real Feedback tab. A reply signed with the builder's initials lands in the bell.
12. Your status - the reply asks to "say it where people can see." The player sets their custom status to a phrase from the logs; the server checks it.
13. Two halves - the log is split. Swap shard codes with a friend at the same lock, or `solo` for a harder sliding-tile puzzle.
14. Timeline - logs are dated by build number, some out of order. Reorder them using the patch notes; first letters spell the answer.
15. Three questions - what the room was called, what it was meant to do, why it was pulled. Only answerable from the logs.
16. The command - the word the builder kept coming back to, typed as the final command. The console drops and the launcher rebuilds into the 3D room.

## Red herrings (every trap hit is recorded)
- Decoy acrostic in a second patch note -> `ACCESS DENIED. Close.`
- Bait files: `passwords.txt` (ten wrong passwords), `backup.zip` (password never exists), `do_not_open.log` (real but useless).
- `lx-backup` account sends a confident wrong answer around lock 6. Later logs show it was a forgotten test account.
- Fake ending: one bait command boots a grey, empty 3D room that crashes after 10 seconds with `nice try.` No progress lost.
- Theme poem has a fifth stanza for a theme that doesn't exist.
- Lock 6 riddle fits two games; only one is right.
- A second crooked tile flips to `not this one.`
- A second old address leads to a real-looking page about a room that was never built.

## Hints on the site (for people who haven't started)
- 404 page: a faint row of arrows for one frame; later a counter "Opened N times."
- Rare loading tip: "Some codes are older than this site."
- Achievements: a "???" card reading "Locked. Sixteen times."
- The first patch note's acrostic is visible to anyone who reads closely.

## Payoff (changed 2026-11-30: no 3D room)
- Finishing adds the Guitar Hero-style game (game id `guitarhero`) to the player's library via game_access. It's the only way to get it; nobody else sees it (server/games.js SECRET_GAMES). Its games row is added when the port is ready, with open_to_all = 0.
- Red glowing finish badge by your name (#1, #2...). Every finisher gets one. No announcements.
- End record line and admin list (Admin > Usage > Secret hunt).

## Build order
1. Console, trigger, server checks, migration (progress, traps, hints, finishers, rhythm scores).
2. Locks 1-16 and the per-player site changes.
3. Red herrings.
4. Site hints.
5. 3D room, friends, toggle.
6. Rewards and admin list.
7. Full local run of all 16 locks. Owner runs the migration, then `node tools/deploy-site.mjs` from `mcweb/`.

## Live-site changes
- Everyone: first patch note rewritten as the acrostic, a second decoy acrostic note, site hints.
- Per player only: everything else.
