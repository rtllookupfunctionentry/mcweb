# The Sequel: the site side (2026-11-11)

"The Sequel" is the Horizon Server's season: one shared world with a border that
grows when players give tribute at an altar. The game server (HorizonWeb,
`web/server/horizon-server/`) runs it; the site holds the **config** (source of
truth, edited in Admin > Horizon), mirrors the server's **state**, and shows both
to players.

## Files

| File | What |
| --- | --- |
| `server/sequel.js` | The two signed routes, the launcher's API routes, the settings keys |
| `server/sequel-default.json` | The default config: a byte-for-byte copy of HorizonWeb's `sequel-default.json` |
| `web/launcher/sequel-config.js` | The config's rules (`validateConfig`, `publicConfig`). ONE file for both sides: the server imports it for its side effect (`globalThis.SequelConfig`), the launcher page loads it as a script |
| `functions/horizon/sequel/sync.js`, `feedback.js` | The Pages Functions (`/horizon/*` is already in `_routes.json`) |
| `web/launcher/sequel.js`, `sequel.css` | The Horizon panel's card, the page, Admin > Horizon |
| `web/launcher/mcui.js`, `mcui.css` | Minecraft-style inventory slots and tooltips (reusable: `McUI`) |

Nothing new in `tools/stage-site.mjs`: the `launcher` folder is published whole,
and `web/index.html` (already listed) loads the new scripts and styles.

## Signed routes (from the Horizon server PC)

Signed exactly like `POST /horizon/end` (`server/hzserver.js` `serverRequest`):
header `X-MCWeb-Host: <ms>.<signature>` over `<kind>\n<ms>\n<body>`, where the
kind is the path after `/horizon/`, as `run.mjs`'s `siteRequest(kind, ...)` signs
it: exactly **`sequel/sync`** and **`sequel/feedback`**.

- `POST /horizon/sequel/sync` `{ rev, state, chronicle: [...new entries] }` →
  `{ rev, config? }`. Stores the state, adds the chronicle entries (one per `id`,
  newest 300 kept), and returns `config` only when the site's `rev` is not the
  `rev` sent. Limits: body 128 KB, state 64 KB (413), 50 entries a call (400);
  every text and list in the state is capped and anything outside the agreed
  shape is dropped (`cleanState`).
- `POST /horizon/sequel/feedback` `{ name, text }` → `{ ok }`. Files the text in
  the site's Feedback (kind "other", title `[Horizon] <first line>`, the body
  starts "Sent from Minecraft: Horizon (in-game !feedback on the Horizon
  Server)") under that MC-Web account, so the player sees it and the admins'
  answer in their Feedback tab. A name with no account is filed under user id 0,
  which Admin > Feedback shows as "Horizon Server", with the name in the text.
  6 an hour per name (429). No migration: the `feedback` table is used as it is.

State shape: `{ at, tier, border, center:{x,z}|null, altar:{x,y,z}|null,
progress:[{item,have,need}], contributors:[{name,points,share,capped}], cap,
active, smiths:[names], unlockedForAll:[group ids], endReady, endOpen,
buffs:[{id,until}], event:{type,name,x,z,until}|null,
history:[{tier,name,at,top:[{name,share}],smiths:[names]}], owner }`.
Chronicle entry: `{ id, at, type, title, text }`.

## Settings keys (table `settings`; no tables of its own)

| Key | Holds |
| --- | --- |
| `hzsequel.config` | The config JSON. Absent = the default file, rev 1 |
| `hzsequel.history` | The 10 configs before the current one, newest first: `[{ at, by, config }]` (Undo) |
| `hzsequel.state` | The last reported state (the row's `updated` is when it came) |
| `hzsequel.chronicle` | The newest 300 chronicle entries, newest first |
| `hzsequel.tags` | `{ owner, smiths }`: who wears the Owner / Smith tag on profiles (written on sync and on a config save) |

## Launcher API

- `sequel` (any signed-in player) → `{ config, state, stateAt, chronicle, now }`:
  the public config (`publicConfig`: name, lore, owner, tiers with tribute already
  scaled by the quota multiplier, rewards, unlocks and buff names, the cap rule,
  the locked groups, event names), the state (null before the first report) and
  the newest 100 chronicle entries.
- Admin, permission **`horizon`** (Admin > Admins; the head admin has it):
  `sequel_admin_get`, `sequel_admin_set { config, base }` (checked strictly, rev
  + 1, the replaced config kept for Undo; `base` is the rev the editor loaded, a
  stale one is refused with 409), `sequel_admin_reset` (the default file),
  `sequel_admin_undo` (the config before the last save, as a new rev),
  `sequel_admin_clear_chronicle`. Each is written to the audit log.
- `profile` gained `sequel: ["owner"] | ["smith"] | both | []` (one more
  statement in its existing batch).

## Config schema (what `validateConfig` accepts)

Ids are lowercase letters, numbers and `_` (at most 24); item ids are
`namespace:path`. A setting the site doesn't know is the game server's own and
is **kept untouched** at every level (the server reads some optional ones with
defaults: `border.countdown`, `border.fireworks`, `events.ground`, `seedScan`,
...); the whole config may be 96 KB at most. Optional ones the site does check
when present: `smithsMax` (0-100, in the editor), `backups.keep`, `forge.range`,
`feedback.everySeconds`, `feedback.maxLength`, `events.minGapMinutes`,
`buffs.<id>.loot` (items), `buffs.<id>.tickSpeed`. Players never see them
(`publicConfig` picks what it sends).

- `name` (1-40), `lore` (0-200), `owner` (a username)
- `border`: `start`, `nether` (16+), `expandSeconds` (0-3600), `warning` (0-1000)
- `altar.range` (1-64)
- `cap`: `floor` (0.01-1), `factor` (0.1-20), `activeDays` (1-60), `minActive` (1-100)
- `quotaMultiplier` (0.1-5)
- `blockEquivalents`: `{ blockId: [itemId, 1-64] }`
- `locked`: `groups: { id: [itemIds] }`, `rewardOnly: [itemId or enchantment name]`,
  `exclusiveLevels?: { enchantId: 1-10 }` (that level and up are reward-only; reward
  books with one go on with in-game `!apply`; `SequelConfig.exclusiveIn` finds them)
- `tiers` (1-24), each `{ id (unique), name, border (wider than the one before,
  and the first wider than border.start), buff? (a key of buffs), unlockAll?
  (group ids), endReady?, smiths?: { count 1-20, group }, quota: [{ item, count }]
  (1-16, no item twice), rewards: [{ who: "any" | "share" (+ min 0.001-1) | "top"
  (+ rank 1-50, andAbove?), items: [{ id, count?, enchants?: { name: level },
  potion? }] }] }`
- `buffs`: `{ id: { name, minutes (0-10080), radius? } }`
- `events`: `enabled`, `minOnline`, `types: { id: { name, everyHours, minutes,
  holdSeconds?, loot?: [items] } }`
- `rewardGear?`: `enabled`, `name` (1-60, `{player}` / `{item}`), `lockName`,
  `effects: { kind: [{ effect: "ns:id", level 1-5 }] (at most 4) }`, kinds from
  `gearKind(id)`: head chest legs feet elytra (worn) / sword axe pickaxe shovel hoe
  bow crossbow trident mace (held in the main hand). `publicConfig` sends it whole,
  plus `border.nether`, `altar.range`, `smithsMax`, buff radius and event timings
  (the page's "Detailed information").

## Pages

- **Library > Minecraft: Horizon**: a "The Sequel" card (lore, border now → next,
  the tier's progress, top contributors with Owner / Smith tags, the event and
  buffs).
- **`#/library/horizon/sequel`** (`#/sequel` goes there; the Horizon game page
  links it): the header, the current tier's tribute with progress, every tier as
  a timeline with tribute and rewards, the leaderboard (this tier / all time),
  Smiths and what they forge, how it works, the Chronicle. With no state yet it
  is the announcement. Data: `cached("sequel")`, a minute, refreshed by the
  launcher's ordinary repaints.
- **Admin > Horizon**: the whole config as a form, checked as you type with the
  server's own rules, a "what changed" list before Save, Undo last save, Reset
  to default, the live state (read-only), an unsaved-changes guard.

## Item slots and tooltips (`McUI`)

No Minecraft file is in this repository or on the site. Icons and the font come
from the player's own Horizon install in this browser's private storage (OPFS):
`horizon/resources.idx` lists `[path, offset, size]` into `horizon/resources.pack`
(`games/horizon/install-worker.js` writes both); `mcui.js` reads
`<version>/assets/minecraft/textures/item/*.png`, `.../block/*.png` (drawn as a
CSS cube) and `.../font/ascii.png` (text is drawn on a canvas), once a session.
Without an install (or for a missing texture) slots are site-style tiles with
the item's initials and tooltips use the site's font.
