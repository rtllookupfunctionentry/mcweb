# MC-Web Server (laptop-hosted, 2026-10-22)

A real, always-on Minecraft 26.2 server that appears as **MC-Web Server**
(`play.mcweb`) at the top of every player's Multiplayer list. It runs on the
owner's spare laptop; nothing about it is hosted on Cloudflare except a
WebSocket pass-through and two small check-in endpoints.

The owner approved going public without a test run (2026-10-22: "don't even
bother testing it just go public instantly"). This document is the security
review the project's rules require before exposing a relay.

## How a connection flows

```
browser game ──wss──▶ /mcweb/socket (Pages Function, same origin)
                          │  checks the session cookie, stores a one-time ticket,
                          │  passes the socket through (no per-packet work)
                          ▼
              https://<random>.trycloudflare.com  (Cloudflare quick tunnel)
                          ▼
laptop: run.mjs bridge on 127.0.0.1:25580 ──tcp──▶ vanilla server.jar on 127.0.0.1:25565
```

- **Client side** (no game rebuild): `web/dev/runtime-bootstrap.js` allows the
  one gateway target `play.mcweb:25565`; `web/dev/persistent-storage.js`
  splices the entry into `servers.dat` on every boot. Joining and server-list
  pings already went through `mc-net.js` and the Java gateway transport.
- **Site** (`server/mcserver.js`, `functions/mcweb/*.js`, routes `/mcweb/*`):
  - `GET /mcweb/socket`: WebSocket only, same-origin only. Answers 503 when the
    laptop hasn't checked in for 3 minutes. For a signed-in, unblocked account
    it stores `sha256(nonce) → name` in `mc_tickets` for 60 s and sends the
    nonce in `X-MCWeb-Ticket`. The session cookie is never forwarded.
  - `POST /mcweb/register`: the laptop's check-in every 60 s with the tunnel
    address (or `null` on shutdown), stored in `settings`
    (`mcserver.url`, `mcserver.seen`).
  - `POST /mcweb/redeem`: the laptop trades a nonce for the account name. The
    row is deleted in the same statement, so each ticket works once.
  - `POST /mcweb/advancements` (2026-10-24): `{name, ids}`, a player's finished
    advancements from the world folder (`world/players/advancements/` or
    `world/advancements/<offline uuid>.json`, players from `usercache.json` and
    this run's logins). The site adds them as Minecraft achievements (recipes
    and unknown ids are dropped; repeats do nothing). The bridge sends each
    changed file every 2 minutes, 30 s after start, and once after the server
    stops. Body limit 32 KB.
- **Laptop** (`laptop-server/`): `run.mjs` (bridge + server + tunnel),
  `setup.mjs` (official server.jar from Mojang's manifest, SHA-1 checked;
  server.properties), `README.txt` (owner's steps).

## Bridge protocol (matches `web/dev/mc-net.js`)

- Page → bridge: one binary message per uncompressed packet body. The bridge
  adds VarInt framing, and once the server enables compression, compresses
  bodies at or over the threshold (zlib) exactly like vanilla.
- Bridge → page: packet bodies until the server's Set Compression (login 0x03),
  which is forwarded, followed by the text frame `{"compression": N}`; after
  that, the server's own frames (size VarInt + body) for the page to inflate.
- Login: handshake intent 1 (status) is forwarded for anyone. Intent 2 needs a
  ticket; the bridge redeems it, then replaces the login Hello's name and UUID
  with the account name and its offline UUID (`OfflinePlayer:<name>`, v3).
  Intent 3 (transfer) is refused. An Encryption Request (online-mode server)
  closes the connection with a message.
- Keep-alives: the page publishes the phase's keep-alive ids
  (`{"keepAlive": {...}}`). A server keep-alive the page hasn't answered in
  10 s is answered by the bridge, and the page's late answer is dropped (a
  second answer would kick the player). This covers background tabs.

## Security review

**Exposure.** The laptop opens no inbound ports. The bridge and the server
listen on 127.0.0.1 only (setup enforces `server-ip=127.0.0.1`, and run.mjs
refuses to start otherwise), so nothing on the home network can reach the
offline-mode server around the bridge. The tunnel address is random, is only
stored server-side, and is not sent to browsers.

**Not an open relay.** The bridge connects only to 127.0.0.1:25565. The
`host`/`port` query the page sends is ignored. The Function only ever fetches
`https://<name>.trycloudflare.com/mcweb/socket` from its stored setting, and
the register endpoint only accepts addresses matching that pattern.

**Identity.** Offline mode trusts whatever name a client sends; the bridge
never lets the client choose. Names come only from redeemed tickets:
- tickets are 256-bit random nonces, stored hashed, one-time, 60 s;
- they are issued only for a valid session cookie on a same-origin WebSocket
  (blocks cross-site WebSocket hijacking), and never for banned, suspended or
  disabled accounts;
- the laptop's requests (register, redeem, advancements) are signed with its
  ECDSA P-256 private key (only in `laptop-server/config.json`); the site
  holds only the public key, so there is no shared secret on Cloudflare. A
  5-minute timestamp window limits replays (a replayed register only re-sets
  the same address; a replayed redeem finds the ticket gone; a replayed
  advancements report adds nothing new).

**What's still trusted / residual risks.**
- `config.json` on the laptop: whoever has it can register their own tunnel,
  redeem tickets and report Minecraft achievements for any account. Rotate by generating a new key pair, updating
  `LAPTOP_KEY` in `server/mcserver.js`, redeploying, and copying the new
  config.json.
- Account renames: player data and op status follow the *name* (vanilla
  offline UUIDs). If an admin renames an account, the old name becomes free;
  whoever registers it later inherits that player's inventory and op status on
  this server. Check `ops.json` after renames.
- Denial of service: the bridge caps itself at 64 sockets and 2 MiB messages;
  anyone can open server-list pings (status) up to that cap. Cloudflare sits in
  front of both the site and the tunnel.
- Cloudflare quick tunnels have no uptime guarantee; the address changes on
  every restart (the bridge re-registers within a minute).
- The vanilla server's own attack surface (it is the official, unmodified
  jar; keep it at 26.2, which is the only version the game speaks).

**Not logged anywhere:** session cookies, nonces, keys. The bridge logs player
names joining and leaving.

**Costs ($0).** One Pages Function request and two D1 writes per socket
(joins and server-list pings), one per redeem, ~1,440 check-ins a day. Tunnel
traffic is free.

## Status

Built 2026-10-22 and deployed without an end-to-end run, at the owner's
request. Verified offline only: syntax checks, and a laptop-key signature
checked with WebCrypto the way the site checks it. Not yet seen working with a
real player.

## The End lock (2026-10-25)

The owner wants the Ender Dragon fight to be a server event, held when the
most people can be on. So the End stays locked until an operator opens it.
There's no timer and no game build change: the server is authoritative.

- **Data pack** `laptop-server/datapack/` (format 107, MC 26.2). `run.mjs`
  replaces `world/datapacks/mcweb/` with it on every start. State lives in
  the scoreboard as `#end mcweb.end` (1 = open).
  - `/function mcweb:end/open` announces the opening with a title, a chat
    line and a growl.
  - `/function mcweb:end/lock` locks it again.
  - While the End is locked, every tick: a player in the_end goes to their
    own spawn point (`respawn.pos`/`dimension` via a macro tp). Next tick,
    once the chunk is loaded, `end/land` stands them on the bed (+0.5625) or
    anchor (+1). If the block is gone and the spawn wasn't set with
    `/spawnpoint` (`forced`), they go to the world spawn instead.
  - Players with no spawn point go to the world spawn:
    `end/world_spawn`, which `run.mjs` writes from `level.dat` `Data.spawn.pos`
    (spreadplayers range 16, else an exact tp).
  - Each join while locked gets a chat note (tag `mcweb.told`, plus the
    `leave_game` stat for returning players).
- **run.mjs** reports to the site with a signed `POST /mcweb/end {open}`:
  - at start and after stop, from the saved scoreboard
    (`world/data/minecraft/scoreboard.dat`, read by a small NBT reader);
  - live, from `logs/latest.log`, polled every 3 s. The line it looks for is
    the server's own feedback, "[Op: Executed N command(s) from function
    'mcweb:end/open']", anchored at the start of the line so chat can't fake
    it. This needs the default `log_admin_commands`; if that's off, the next
    stop or start corrects the site.
  - If the report fails, the minute check-in retries it.
  - At start, if the End is locked, it also warns when players' advancements
    show someone already entered the End or killed the dragon.
- **Site**: `server/mcserver.js` `mcEnd` stores `settings` key `mcserver.end`
  ("locked" or "open:<ms>"), with no migration. Boot sends it as
  `site.mcEnd`. A purple banner shows on the launcher's Minecraft page
  (`endBanner`) and on the game page (`#end-banner`, `mc-social.js`
  `paintEnd`). "Open" is shown for 3 days, and no banner shows until the
  laptop first reports.
- **Tested**:
  - Offline: the `mcEnd` route against a copy of D1 (signatures, kept open
    time), and run.mjs's End section against a fake world (NBT spawn and
    scoreboard, pack install, heads-up, retries, log spoofs, split lines,
    rotation).
  - Field names were checked in the 26.2 jar.
  - The data pack itself has NOT been run: the owner declined a local test
    server. Any function that fails to parse shows in the laptop's log at
    start.

### The Horizon Server's End lock (2026-11-10)

The Horizon Server (HorizonWeb `web/server/horizon-server/`) has the same
lock, with its own state:

- The same data pack (`mcweb:end/*`, format 121 for 26.3), plus Horizon's
  admin helpers (`hz:*`), copied into `world/datapacks/horizon-server/` by
  its `run.mjs` at every start.
- Its `run.mjs` reads the real score (`scoreboard players get #end
  mcweb.end`) over Horizon's control endpoint, not log lines: at start,
  after `!endopen`/`!endlock`, when the output mentions an `mcweb:end`
  function, and every 10 minutes. It reports with a signed
  `POST /horizon/end {open}` (`functions/horizon/end.js` → `hzEnd` in
  `server/hzserver.js`, Horizon key), stored as `hzserver.end` in the same
  "locked" / "open:<ms>" form. Boot sends it as `site.hzEnd`.
- Banners: the launcher's Horizon page (`endBanner("horizon")`) and
  `web/games/horizon` (`#end-banner`, `horizon.js` `paintEnd`), worded
  "on the Horizon Server". The Java banners are unchanged.

### The Sequel (2026-11-11)

The Horizon Server's season, its two signed routes (`/horizon/sequel/sync`, `/horizon/sequel/feedback`), the config and the pages are in [SEQUEL.md](SEQUEL.md).
