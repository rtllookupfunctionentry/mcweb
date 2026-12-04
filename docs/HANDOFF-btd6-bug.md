# Handoff: fix a Bloons TD 6 bug

For Codex (or any agent). First read `AGENTS.md` at the repo root (site rules), then the top of
`docs/BTD6_REBUILD.md` and its "Build 14" through "To do next" sections (around line 860 onward).

## The error

> **Owner: paste the error here before starting the agent.** Include the exact message or a
> screenshot, plus where it happened: the menu, which map, mode and round, what you clicked, and
> solo or co-op. Also copy any red lines from the browser console (F12 > Console).

```
(paste here)
```

## What BTD6 is on this site

It isn't a port: BTD6 is IL2CPP, so there's no C# to translate. It's a from-scratch browser
rebuild that plays like the real game.
- Everything else comes from the player's own Steam copy, packed into a private game file
  (`BTD6_<build>.btd6game`) that they load on the game page: art, maps, models and the game's own
  numbers (`sim_model.bytes`, the full GameModel). Nothing of the game is hosted. The R2 upload was
  declined because there's no confirmed Ninja Kiwi permission, so don't upload it.
- The owner's decisions:
  - 1:1 with the real game: all towers and modes, heroes, Monkey Knowledge, co-op for 2-4 players.
  - NO sound or music at all. Don't add any.
  - Super optimized.
  - Nothing invisible or missing.
  - The Powers backdrop is fully opaque blue.

## Where the code is

- **Game page:** `web/games/btd6/` (`index.html`, `btd6.js` loader/installer, `sw.js`,
  `install-worker.js`).
- **The game:** `web/games/btd6/play/js/`
  - `main.js` (game loop, rounds, rank-ups), `sim.js` (simulation: bloons, towers, projectiles,
    behaviors), `towers.js`, `powers.js`.
  - `model.js` (reads the GameModel from the pack), `pack.js` (the game file).
  - `menus.js` (every menu screen), `hud.js` / `ui.js` (in-game UI), `profile.js` (saves, XP,
    Monkey Money).
  - `scene.js`, `gl.js`, `mat.js`, `shaders.js`, `anim.js`, `particles.js`, `bloondraw.js`,
    `dxt.js` (WebGL drawing).
  - `coop.js`, `coophud.js`, `coopmenus.js`, `net.js` (co-op lockstep).
  - `geraldo.js` (Geraldo's shop).
- **Game-file builder:** `tools/btd6/` (`build.mjs` with `GAME_FILE_BUILD`, `build-pack.mjs`,
  `repack-maps.mjs`; readers for Unity bundles and IL2CPP in `scripts/`).
- **Tests:** `tools/btd6/simtest.mjs` and `simsuite.mjs` (needs `--pack ~/.mcweb/btd6/pack18` or
  newer).
- **Dev server:** `tools/btd6/dev.mjs`. Dev console handles: `btd6.model.tower("DartlingGunner", "004")`
  (tiers are a string) and `btd6.place(def, x, y)`. Monkey Meadow's internal map id is `"Tutorial"`.

## Current state (2026-12-04)

- **Live on the site:** build 15 (monkey ability projectiles, tag filters).
- **Build 16 is built but not deployed.** It has map path fixes (41 of 88) and in-game rank-up
  popups.
  - The game file `BTD6_16.btd6game` is in `G:\My Drive\Downloads`. Patch note 16 is written in
    `patch-notes.json` but not synced. Sync it only after the site deploy.
- **Known problems:**
  - Steam updated BTD6 on 2026-12-01, and a full pack build now fails with
    `unknown op Create_Model_Records` in `tools/btd6/scripts/simmodel.mjs`. The decoder needs that
    op added.
  - The Spillway map is reported broken, cause unknown.
  - Not done yet: the stun-resistance ramp, projectiles bursting on blockers, Power effect visuals.
- If the error mentions game-file loading or a pack/model read, it may be the 12-01 Steam update
  or a game-file/site build mismatch. A game-file build number lower than the patch-notes build
  shows "Update Needed".

## How to work

1. **Reproduce first.** Use the dev server or read the code path named in the error. Don't
   play-test longer than needed, and keep the page muted.
2. **Fix it at the cause, matching the real game's rules.** `docs/BTD6_REBUILD.md` lists the rules
   read from the game's code. If behavior is unclear, `tools/btd6/scripts/rzdec.mjs` decompiles
   the player's game methods.
3. **Keep line endings.** `menus.js` and `model.js` are CRLF; the rest are LF. Edit them with
   Node or a real editor, never `sed -i`.
4. **Two kinds of change:**
   - A site-only change (`play/js`) needs no new game file.
   - A pack change needs a game-file build: bump `GAME_FILE_BUILD` in `tools/btd6/build.mjs`, add a
     patch note, and name the file `BTD6_<build>.btd6game`. Keep the current file and one back.
5. **Tell the owner** what broke and what you changed, in plain short sentences. Deploy only when
   the owner says to, from the `mcweb` root: `node tools/deploy-site.mjs`. Then sync patch notes
   with `node tools/patch-notes.mjs sync`.
