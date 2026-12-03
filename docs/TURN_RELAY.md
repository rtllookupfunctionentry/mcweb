# Relay (TURN) fallback for multiplayer

Friends join a world over a direct WebRTC connection. Some networks block that
(strict school or office Wi-Fi, some mobile carriers, symmetric NAT). When the
direct connection hasn't opened 8 seconds after the host answered, the joining
player tries once more through Cloudflare's TURN relay. The relay runs over TLS
on port 443, which those networks allow. This works for Minecraft
(`web/dev/lan-peer.js`) and Terraria (`web/games/terraria/play/net.js`).

Voice and video calls (`web/social/voice.js`) use the relay too. The TURN key
went in on 2026-10-31, once the site cap could sit at 950 GB, under
Cloudflare's 1,000 GB free allowance. Whenever the direct connection to someone
isn't up (still connecting, dropped, or blocked), voice goes to them through
the site's live socket first: Opus packets the Hub passes on and never keeps
(`va` messages in `rt/index.js`, capped at `VA_PER_DAY`, about 22 cents a month
at most past the plan's allowance). Meanwhile the connection tries an ICE
restart, then the relay (`/api/turn` with `ttl: 3600`, then `setConfiguration`
+ `restartIce`), then a fresh connection, then again every minute.
- Through the relay, camera and screen work too.
- Without it (relay full or off), the tile says "Voice only" and offers Retry.
- Call credentials last 1 hour. Ten minutes before they end, the page gets
  fresh ones and moves the connection over with an ICE restart, so long calls
  don't drop.

## How it fits together

| Piece | File | Job |
|---|---|---|
| Browser | `lan-peer.js`, `terraria/play/net.js`, `social/voice.js` (calls; see above) | Direct attempt first. Then `POST /api/turn`, and a second offer with `relay: true, replaces: <old id>`. The host drops the replaced attempt and adds the relay to its own side. |
| Site API | `server/turn.js` | Signed-in accounts only (it is a `PRIVATE` route). No limit on requests. Passes the page's `ttl` on and asks the Hub Durable Object for credentials. |
| Relay worker | `rt/turn.js`, `rt/index.js` (`/turn/issue`, `alarm()`) | Checks usage, creates credentials with Cloudflare's TURN key API, records who got them, and revokes them past a cap. |

The `mcweb-rt` worker has `workers_dev = false` and no routes. Only the site's
Durable Object binding can reach `/turn/issue`.

## Limits

Cloudflare TURN is free for the first 1,000 GB sent to players each month.
After that it costs $0.05/GB, and **Cloudflare has no spending cap**. So:

- **Credentials last 1 to 4 hours** (`MIN_TTL_S` to `TTL_S`; the page asks with `ttl`). Games take 4 hours and reuse them until 10 minutes before they expire. Calls take 1 hour and renew.
- **No limit on how many credentials an account asks for** (the daily count was removed 2026-12-02: streams ran out of it). The data caps below are what limit the cost.
- **No cap per account** (the 40 GB per-account cap was removed 2026-12-02). Only the site cap below limits use.
- **950 GB site-wide** over the last 31 days (`SITE_CAP_BYTES`). Past it, nobody gets credentials and every live credential is revoked. It comes back as older use drops out of the 31-day window.
- **Usage check every 5 minutes** while any credential is live (the Durable Object's alarm). The check stops when nothing is live. Issuing reuses a reading up to 2 minutes old.
- **Fails closed.** If any of the four secrets is missing, or Cloudflare's analytics can't be read, no credentials are handed out. Players then see "Couldn't connect directly (one of your networks blocks it)…" with the reason.

Usage comes from Cloudflare's GraphQL analytics (`callsTurnUsageAdaptiveGroups`,
`egressBytes` per credential `username`). The 31-day window covers any billing
month. Those analytics are sampled estimates and lagged about 25 minutes in
testing, which is why the site cap leaves 50 GB of headroom.

## Security review

- **Secrets stay in the worker.** The TURN key API token and the analytics token are Worker secrets. They are never sent to browsers, put in URLs, or logged. Errors are logged by message only.
- **What browsers get:** a TURN username and password that last 1 hour (calls) or 4 hours (games). Every TURN service works this way.
  - A signed-in player could copy them and send other traffic through the relay until they expire.
  - A revoke only cuts their live connections every few minutes, and the credential can connect again (tested 2026-10-31). So the real bound is expiry: at most the player's own connection speed for the rest of that credential's life.
  - Ordinary use is nowhere near this, but a deliberate abuser with fast internet could push past the free 1,000 GB before their credentials ran out.
  - Sign-up is open, so the only fuller fix is shorter credentials for games too, which needs renewal code in each game's networking.
- **Overshoot between checks.** Usage can go past the site cap before it acts. The check runs every 5 minutes, the analytics lagged about 25 minutes in testing, and live connections take up to about 5 minutes more to cut. At 100 Mbit/s that is roughly 20 GB, inside the site headroom.
- **When usage can't be read:** no new credentials are issued, but credentials already handed out keep working until they expire (at most 4 hours).
- **Replacing an attempt.** A relayed offer can only drop an attempt that hasn't joined yet, and only by naming its random connection id, which only that player knows. Terraria also checks that the offer comes from the same player. One player can't kick another.
- **Test hook.** Setting `mcWebNetTest.noDirect` or `terrariaNetTest.noDirect` in the console makes that player's direct attempt fail, so the relay path can be tested. It only affects that player's own browser.
- **Cost.** It stays $0 while the caps hold. Durable Object requests (one per credential plus at most 288 alarms a day) stay far under the free plan's 100,000 per day.

## Setup (done by the site owner)

1. **TURN key.** Cloudflare dashboard → **Realtime** → **TURN Server** → create a TURN key. Copy its **Key ID** and **API token**. The token is shown only once.
2. **Analytics token.** Dashboard → **My Profile** → **API Tokens** → **Create Token** → **Custom token**. Give it one permission, **Account → Account Analytics → Read**, limited to this account.
3. **Account ID.** Find it on the dashboard's account home page or under **Workers & Pages** (32 hex characters). `npx wrangler whoami` also shows it.
4. **Worker secrets.** In `mcweb/rt`, run each of these and paste the value when asked. Values never go on the command line.

   ```
   npx wrangler@4.146.0 secret put TURN_KEY_ID
   npx wrangler@4.146.0 secret put TURN_KEY_API_TOKEN
   npx wrangler@4.146.0 secret put CF_ACCOUNT_ID
   npx wrangler@4.146.0 secret put CF_ANALYTICS_TOKEN
   ```

## Deploy order

1. Relay worker: `npx wrangler@4.146.0 deploy` in `mcweb/rt`.
2. Site: `node tools/stage-site.mjs --out dist/site-turn`, then `npx wrangler@4.146.0 pages deploy dist/site-turn --project-name=mcweb --branch=main --commit-dirty=true`.

Either order is safe. Until both are deployed and the secrets are set,
`/api/turn` answers "The relay isn't available right now." (or "…isn't set up
on this site."), and players see the direct-connection error as before.

## Checking it live

- `curl -X POST https://<site>/api/turn -H "x-launcher: 1"` without a session should answer 401.
- Signed in on two devices, on the joining device's console run `mcWebNetTest = { noDirect: true }` (Minecraft) or `terrariaNetTest = { noDirect: true }` (Terraria, on the play page), then join. Minecraft shows "A network is blocking the direct connection. Connecting through the relay…" and then connects.
- Worker logs: `npx wrangler@4.146.0 tail mcweb-rt`. A `turn usage …` error means the analytics query failed, and the relay stays off until it works.

## Tested so far (2026-10-22)

- `tests/turn.test.mjs` runs the issuer against a fake Cloudflare: the 31-day usage query, port-53 filtering, fail-closed, site cap, account cap, revocation, and the alarm stopping. All 6 tests pass.
- Minecraft and Terraria in two browser tabs against the dev server, with `/api/turn` mocked:
  - a direct join still connects;
  - with the direct path forced off, the relay retry connects in about 10 seconds, and the host forgets the replaced attempt;
  - with the relay unavailable, the player gets the right message;
  - Terraria only: when the game gives up on a join (its 45-second wait), the join stops and nothing connects late.
- The relay worker bundles (`wrangler deploy --dry-run`).

## Tested live (2026-10-31, real TURN key, through temporary hub hooks since removed)

- **Credentials and analytics work.** The Hub's real issue path (usage read, caps, Cloudflare's key API) handed out credentials, and the GraphQL query answered with per-username bytes.
- **Relayed traffic works.** Two relay-only connections in one headless page connected over `relay/udp` on both sides, and a data stream went through.
- **A revoke cuts live connections, but not straight away.** The stream kept flowing for about 4½ minutes after the revoke, then the connection failed (Cloudflare checks again when the browser refreshes its TURN permissions, about every 5 minutes).
- **A revoked credential can still open a new connection.** Cloudflare checks credentials without looking up revocations, so the hard stop is the credential's expiry. That is why calls ask for 1 hour.
- **The analytics lag far more than the docs' 30 seconds.** A few minutes after the tests, they showed only the first 3 minutes of traffic, and the site-wide total was about 15% under the per-username sum. About 25 minutes later they had caught up: about 20 MB counted for roughly 21 MB sent. The cap goes by the larger of the two figures.
- **A real call through the relay** (`social/voice.js`, local site, real credentials), 15/15:
  - it connects about 30 s after ringing, with voice through the site covering the wait;
  - video can then go through;
  - credentials said to last 610 s renew after about 50 s, and the connection moves to a new relay address with no drop and no voice through the site.

**Not tested yet:**

- A signed-in end-to-end join or call on the live site between two real distant networks.
- Whether Cloudflare's bill counts the same as its analytics.
