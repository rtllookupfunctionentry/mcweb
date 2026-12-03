# Handoff: console-style game pages (Row = PS5, Tiles = Xbox)

You are working on MC-Web, a browser game launcher (plain JS + CSS, no framework, no build step for these files). The launcher has three layouts, chosen in Settings › Appearance and stored in `core.pref("layout")`:

- `classic`: Steam-like. **Leave it exactly as it is.**
- `row`: PS5-inspired. `html` has class `lx-cx`.
- `tiles`: Xbox-inspired. `html` has classes `lx-cx lx-cx-tiles`.

Your job: when a console layout is on, a game's page (`#/library/<gameId>`) must look and work like a PS5 game hub (Row) or an Xbox game page (Tiles). Today it shows the Classic page (big banner, INSTALL button, "About" card, "Friends who play" card, "Patch notes" card) dropped onto the console background, which looks wrong.

## Hard rules

1. **Never deploy.** No `deploy-site.mjs`, no `wrangler deploy`, nothing against the remote database or storage. Local only. The owner publishes by hand.
2. **Keep every feature.** Install / Update / Play / Load game file / the game picker for collections (e.g. the Space dropdown), last played, play time, achievements, leaderboard, friends who play, about text, the "not official" line, patch notes with Add / Edit for admins, Manage / options. Re-arrange and restyle them. Don't drop anything.
3. **No marketing copy.** No "icon + bold title + catchy tagline" lists, no slogans. Plain, short labels and sentences. The owner hates text that "screams AI".
4. **Corners:**
   - Every radius is written `calc(Npx * var(--sq, 1))`; the site turns these into Apple-style squircles.
   - Circles and pills use `border-radius: 999px` or `50%` plus `corner-shape: round`.
   - Nested corners are concentric: inner radius = outer radius − the gap between them.
   - Any ring or outline drawn over a scaled element is scaled by the same amount.
5. **Controller first.** Everything must be reachable with the D-pad. A opens / presses, B goes back, LT / RT switch tabs. Tab sets must use `role="tablist"` / `role="tab"` (console.js `stepTabs` already picks those up). The focus look must be obvious: white ring + slight scale on Row, accent glow on Tiles.
6. **One screen at the top.** Above the fold, the page is a hero: art, logo, title and the main button. Everything else goes below it, in sections you scroll or tab to.
7. **Performance:**
   - Transforms and opacity only for animation.
   - Under `html.lx-low` (Chromebooks), no `backdrop-filter`, near-solid panels, no looping effects.
   - Respect `prefers-reduced-motion`.
8. **Images inside `.cx`:**
   - `.cx img` starts at `opacity: 0` until it gets class `in`. Use the existing art helpers (`artFor`, `L.artImg`), which add it.
   - Plain `<img>` tags you add yourself must be exempted the way `.ach-ic img` and `.ls-gicon img` are (console.css, line ~9). Otherwise they stay invisible.
9. **Colours:** `--t-color-*` tokens only exist if listed in `web/launcher/themes.css`. Use a fallback, `var(--t-color-x, rgba(...))`, or plain rgba.
10. **Check it locally:**
    - Stage with `node tools/stage-site.mjs --out <dir> --no-minify`.
    - Serve with `wrangler pages dev <dir> --port 8831` (local only).
    - Look at Row, Tiles and Classic at 1355×770 and at a phone width, signed in.
    - Mute any game audio.

## Where the code is

- `web/launcher/launcher.js`:
  - `gameView(game, stats, grp)` (~line 1633) builds the game page today.
  - `friendsWhoPlay` (~2040), `patchNotes(game)` and `optionsSheet` are its other parts.
  - `consoleOn()` says whether a console layout is on.
  - Follow the pattern of `profileView` → `consoleProfile`: build the shared pieces once, then `if (consoleOn()) return consoleGame({...pieces})`. Classic keeps its own markup.
- `web/launcher/console.js`: the console top bar `top()`, `pageBack()`, `gameInfo()` (the Row home's PLAY / choices / cards for a picked game), controller code `move()` / `stepTabs()`, and `hold()` / `cxRefresh` repaint rules.
- `web/launcher/console.css`:
  - All console styles. The `.cxp-*` block (console profiles) is the closest example of what you're building: a cover fixed at the top with a fade mask, content over it, and role=tab sections.
  - Put new styles in a new block, prefixed `.cxg-` (console game).
- `web/launcher/gamepage-console.css`: styles for the in-game pages (the game running), not this launcher page. Leave it unless you need a token from it.
- Shared helpers come in through `L` / launcher scope:
  - Art: `artFor(game, "hero" | "banner" | "icon")`, `gameLogo(game)`, `heroSrc(art)`.
  - Players and time: `avatar(user, size, status)`, `hours(ms)`, `core.ago(ms)`.
  - Achievements: `S.ach.icon / tier / pctText / grade / cup / summary`, `achProgress(have, total)`.
  - Install state: `installed`, `updateNeeded`, `startInstall`, `playGame`, `installHref`, `jobOf` / `jobLine` / `jobBox`.
  - Data loaders: `boardOf`, `peekBoard`, `gameStats`.

## Row (PS5) design

Base it on the PS5 game hub, the screen you get when you press down on a game on the PS5 home.

**Hero, full width, about 62vh:**
- The game's hero art fills the page behind everything, fixed, with a bottom fade to the page background. Same technique as `.cxp-cover`.
- Hide `lx-art-logo` / `lx-art-title` inside the art, and draw the game's logo once, bottom-left, about 340px wide max.
- Under the logo, in one row:
  - **The main button:** a big white capsule, 56px tall, about 240px wide, black text. It reads PLAY, INSTALL (with progress inside it while downloading), or UPDATE.
  - **A round "…" button:** 56px, same see-through dark style as the PS5. It opens Manage: options, Load game file, remove, and the collection picker if not shown elsewhere.
  - **For a collection,** the game picker as capsule chips beside them. Not a native `<select>`.
- One quiet line of facts under that, in light 15px text with no labels in caps: "Last played 3 days ago · 12 h played · 35 MB".

**Below the hero:** a row of PS5-style tabs, using the same 26px look as the Row top bar tabs (`.cx-tab`): Overview, Achievements, Leaderboard, Patch notes. The Overview tab holds these, in order:
1. **Progress card** (only if the game has achievements): a ring with the %, "12 of 40", and the four trophy grade cups with counts for this game (`S.ach.grade` on each unlock).
2. **Friends who play:** round avatars with names and hours, horizontal. If there are none, a single line: "None of your friends have played this yet."
3. **About:** the one-line summary in larger text, then the long description, then the "not official" line, small and dim. No card heading with an icon. A plain section title is enough.

**Achievements tab:** a grid of square tiles (icon, name, rarity %, grade cup in the corner), unlocked first, locked dimmed with a lock. Like `.cxp-ach` on the console profile.

**Leaderboard tab:** a clean ranked list, your row highlighted.

**Patch notes tab:** the existing `patchNotes(game)` content, restyled. Builds as an expandable list on dark see-through panels, with the admin Add / Edit buttons kept as capsules.

**Style details:**
- Panels are `rgba(14,18,28,0.8)` with a 1px inner white 6% line, radius `calc(16px * var(--sq,1))`, and a backdrop blur of 18px (none under `lx-low`).
- Type is white. Secondary text is white at 65%.
- Focused items scale 1.03 with a 3px white ring.

## Tiles (Xbox) design

Base it on the Xbox Series X|S game page.

**Hero, about 55vh:**
- The art fills the page, slightly dimmed, with a left-to-right dark gradient so the text column reads.
- The left column, about 520px wide, has:
  - The logo, or the title in 44px bold.
  - A small line: genre-ish tag / "Testing" tag if any, and "Not installed" or "Installed · 35 MB".
  - **Buttons in a row:**
    - The main one is accent-coloured (`var(--ls-accent)`), 48px tall, radius `calc(10px * var(--sq,1))`. It reads Play / Install / Update.
    - Then square 48px see-through buttons for Manage (…), Load game file and Achievements.
  - **Under the buttons,** the stats as small chips: "Last played Never", "Play time —", and the achievement points for this game (use 10 / 20 / 40 / 80 per tier, as `S.ach.summary` does).

**Below the hero:** Xbox "pivot" tabs, plain text with an accent underline on the open one: Overview, Achievements, Friends, Patch notes.
- **Overview:** a 3-column grid of tiles with a name strip along the bottom, like the Tiles home's `.cx-wide` cards: About, Progress, Friends who play, Latest patch note. Each opens its tab or a sheet.
- **Achievements:** a list with a points column, Xbox style.
- **Friends:** square avatar tiles with name strips.
- **Patch notes:** the same content as Row, with Tiles corners (10/12/16).

**Style details:**
- Tiles tokens: radii 8 / 12 / 16 / 20, tiles 10, all times `--sq`.
- Focus: 3px accent ring plus an accent glow, scale 1.04.
- Panels are near-opaque `rgba(22,24,28,0.94)`; Xbox doesn't blur much.

## Both layouts

- Keep the console top bar (`CON.top(...)`) and `pageBack()`. B goes back to the home, and focus returns to the same game tile.
- When the page opens, focus lands on the main button (set `root.cxStart`, as the homes do).
- An install in progress shows inside the main button (fill from left to right, plus "34%"), and in the facts line. It is never a separate box.
- Collections (Angry Birds Collection, FNAF Collection) need the picker clearly visible near the main button. Changing it repaints only the hero, not the whole page.
- Repaints from late data (stats, leaderboard) must not replay entrance animations. Remove the entrance class before a redraw; see `paintInfo` in console.js, which had exactly this bug.
- **Phone width:**
  - The hero stacks: logo, then buttons at full width.
  - Tabs scroll sideways.
  - Grids drop to 2 columns, then 1.
- Light theme (`html.ls-light`) only needs to stay readable. The console layouts are dark-first.

## Done when

- Row and Tiles each have a clearly different, console-faithful game page.
- Classic is unchanged.
- Every feature listed in Hard rule 2 still works, with a mouse and with a controller (D-pad, A, B, LT / RT).
- No console errors.
- There are no invisible images.
- `lx-low` turns off blur.
- Nothing is deployed.
