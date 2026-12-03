# Player-hosted Minecraft servers (built 2026-11-29, not deployed)

The owner approved the first design with these changes: servers can be made public; the
default name is "<username>'s Server" and renaming is easy; nearly everything is changed
from the site so hosts never edit a file; no ownership of Minecraft is needed to host.
**Vanilla Java only.** Horizon has no player hosting (owner's call): The Sequel is its
server and nothing here touches it. Mojang's files are never in the kit or on the site:
the host's PC downloads `server.jar` from Mojang after the host accepts the EULA.

## Pieces

| Piece | Where |
|---|---|
| Site routes, access rules, tickets, check-ins, admin take-down | `server/hosting.js` |
| Socket routing by address `s<code>.play.mcweb` | `server/mcserver.js` (`mcSocket`) |
| Tables | `friends/migrate-50.sql` |
| Host kit (zipped in the browser with a one-use link) | `web/launcher/hostkit/*.txt` |
| "Server Hosting" page (`#/hosting`) | `web/launcher/hosting.js`, styles in `pages.css` |
| Admin > Hosted servers | `web/launcher/admin-extra.js` |
| Servers in the game's Multiplayer list | `web/dev/runtime-bootstrap.js`, `persistent-storage.js` |

No new game file is needed.

## How it works

- **Kit:** `Start Server.cmd` -> `bootstrap.ps1` (portable Node if needed) -> `host.mjs`.
  It downloads Java 25 (Temurin), `server.jar` (Mojang) and `cloudflared`, each checked
  against its publisher's checksum, into `%LOCALAPPDATA%\LauncherHost`. World, identity and
  backups live there too, so a re-downloaded kit keeps the world.
- **Linking:** the zip holds `link.json` with a one-use code (24 h). The kit makes an ECDSA
  P-256 key pair and trades the code for the link. Check-ins (every 30 s) and ticket
  redemptions are signed with that key (`POST /api/host_call`).
- **Instant changes:** the site calls the PC's tunnel (`POST /control`) with a random token
  made at linking: settings, console commands, console log, kick, backup, new world,
  restart, stop. The check-in carries the settings too, in case a call is missed.
- **Joining:** browser -> `/mcweb/socket?host=s<code>.play.mcweb` -> the site checks the
  account may join -> one-time ticket -> tunnel -> bridge -> `server.jar` on 127.0.0.1.
  The bridge logs the player in under the ticket's account name.
- **Who can join:** picked names, friends, members of one of the host's Social servers, or
  everyone. Picked names get in under any choice. Bans and blocks always win. Anyone not
  allowed gets the same answer as for a server that's off. The tunnel address never reaches
  a browser.
- **Limits:** 2 servers per account, 20 players each, 10 hosted servers online at once
  (setting `hosted.maxOnline` changes the last).

## Cost

Game traffic passes through the Pages Function WebSocket, like the old laptop server's.
Each running server adds about 2,900 check-in requests and as many small D1 writes a day.
Check Admin > Usage after a busy evening.

## Tested, and not

Tested locally (2026-11-29) with the real site code, the real kit and a stand-in program in
place of Mojang's server: linking, EULA prompt, private/friend-by-name/public/ban, joining
under the account's name, rename and settings reaching the PC, console, backup, restart,
take-down, second start. The server-list writer was tested on its own. The kit zip unpacks
on Windows and its scripts parse.

**Also tested with Mojang's real 26.2 `server.jar` (2026-11-29, 40/40):** the kit's download
and checksum, every game setting and game rule arriving, flat world + seed + no structures,
list ping, a protocol-level test client getting all the way into the world through the site
under the account's name, "server's members" with three accounts, operator, live changes,
kick, ban, console, backup, new world, clean stop. 26.2 no longer reads `pvp` or
`enable-command-block` from `server.properties`; the kit sets both as game rules.
The General Server is not offered under "server's members" (it is every account).

**Not tested:** joining from the real browser game, the kit's other downloads (Node, Java,
cloudflared; this PC already had Node and Java 26), and a real tunnel.
