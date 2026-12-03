# Launcher themes

Drafted 2026-11-25. Build when usage resets. Local only — never deploy (user deploys).

## Cleanup pass and handoff

The default palette is in `web/launcher/themes.css`. It uses the existing UI colours.
The values in the theme table below are design drafts for the theme work.
The palette is imported by `web/social/social.css`, so it is shared by the launcher,
game pages, and the options iframe. The relative import also resolves from the
versioned copies produced by `tools/stage-site.mjs`.

- Start with the named roles at the top of `themes.css`. The Classic and social
  `--ls-*` variables bridge to those roles, and component roles preserve the
  different shades already used by the console, loading cover, options, and podium.
  The `--t-color-*` values preserve exact shades for existing visual details.
  Map a component to a named role where its colour should respond to theme selection.
- `appearanceSettings()` in `web/launcher/launcher.js` is the picker entry point.
  `theme` currently holds `dark`, `light`, or `system`. Its defaults and cached
  `ls-light` class are in `web/social/core.js`, and `PREF_SHAPE` in
  `server/auth.js` validates it. A separate palette preference can preserve those
  choices. If reusing `theme`, handle legacy values and the `html.ls-light` overrides.
- Apply the saved palette to the document root before the launcher or game-page
  cover paints. The options sheet runs in its own document, so apply the palette
  there too. Keep the fallbacks in the injected cover CSS for its first paint.
- `backdrop(e, still)` in `web/launcher/console.js` owns the backdrop layers.
  The Home branch already renders the waves, orbs, and sheen, and is where the theme
  class belongs. Game-specific art uses the other branch.
- Run `node tools/check-theme-contrast.mjs` after adding each static palette.
  Use root selectors such as `:root[data-theme="aurora"]` with hex values.
  The checker covers normal and dim text, accents on the surface, and accent button
  text. Check generated Accent Match and Time of Day colours where they are resolved.

## What a theme is
One set of colour variables + one animated backdrop. Picking a theme swaps the set on
`<html data-theme="…">`. It takes effect instantly with no reload, and is saved to the account like `layout`.
Applies to Classic, Rows and Tiles, game pages' launcher/loading cover, and the options sheet.

### Colour variables (every theme fills all of them)
| var | used for |
|---|---|
| `--t-bg` | page base colour (behind everything) |
| `--t-surface` | panels, cards, sidebar, menus |
| `--t-surface-2` | raised: inputs, hovered rows, pickers |
| `--t-border` | hairlines, panel outlines |
| `--t-text` | main text |
| `--t-text-dim` | secondary / faded text |
| `--t-accent` | buttons, active tab underline, focus ring, links, progress bars |
| `--t-accent-text` | text on accent buttons |
| `--t-play` | PLAY / INSTALL / ready (stays green-family) |
| `--t-danger` | Uninstall / Cancel / errors (stays red-family) |
| `--t-glow-1`, `--t-glow-2` | backdrop glows, `--cx-tint` default, "now playing" glow |
| `--t-podium` | leaderboard 1st (2nd/3rd stay silver/bronze) |

### Rules
- Never recolour game art, hero pictures or logos.
- PLAY stays green and danger stays red in every theme; only the shade shifts.
- Text and accents must pass WCAG AA (4.5:1 for body text, 3:1 for big text and accents) on `--t-surface`. Check each theme with a script.
- Every backdrop: CSS only (gradients + blurred layers, `transform`/`opacity` animation only),
  no hard-edged stripes (that was the seam bug), `prefers-reduced-motion` = still frame,
  plus a global "Background motion" toggle.
- Backdrop markup = `backdrop({home:true})` in console.js; it gets `.cx-bg-home.th-<id>`.

## Build order
1. **Cleanup pass (complete).** The launcher, console, game-page console, social,
   settings, loading cover, and options styles use the shared palette. Before/after
   Chrome fixtures check the default appearance.
2. **Picker:** Settings → Appearance → "Theme". A grid of live swatches (a mini backdrop and an accent chip);
   hovering previews it behind the page, clicking saves it (`core.setPrefs({theme})`). It sits next to the layout picker.
3. **Themes in batches:** A = 1–4, B = 5–10, C = 11–15.

## The 15 themes

Rough hex values; tune them once they're on screen.

| # | Theme | bg | surface | surface-2 | border | text | text-dim | accent | accent-text | play | danger | glow-1 | glow-2 | podium |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Deep Blue (default) | #050914 | #121a2b | #1a2438 | #26324a | #f2f5fb | #9aa7bf | #3b82f6 | #ffffff | #22a447 | #e5484d | #4678ff | #8c5aff | #f5c542 |
| 2 | Aurora | #03080c | #0e1a1d | #152629 | #1f3a3a | #eefaf6 | #8fb3aa | #2dd4a7 | #04140f | #22c55e | #f0506e | #2ee6a6 | #b45cff | #f5d76e |
| 3 | Midnight | #020305 | #0d0f14 | #15181f | #1f232c | #eceef2 | #8a909c | #8aa4ff | #0a0d14 | #22a447 | #e5484d | #1c2b55 | #151a2e | #e8c35a |
| 4 | Sunset | #12060f | #24101d | #311626 | #45203a | #fff3ee | #c9a3ab | #ff8a3d | #1e0b05 | #2eb85c | #ff4d6a | #ff7a45 | #c2418f | #ffd166 |
| 5 | Ocean Depths | #020c12 | #0b1d26 | #112a35 | #1a3a48 | #eaf8fb | #8cb1bd | #22b8cf | #031318 | #20b26a | #ef5a5a | #1aa6c9 | #1d4f9e | #f3cf63 |
| 6 | Ember | #0c0505 | #1c0f0d | #281513 | #3a1f1a | #fbefea | #b99a90 | #ff5a2a | #1a0602 | #3cb45a | #ff3b3b | #ff4b1f | #ffb020 | #ffc23d |
| 7 | Forest | #040a06 | #0f1c13 | #16281b | #213a28 | #eef7ef | #93ad98 | #4caf50 | #061208 | #38c172 | #e5534b | #3f9d52 | #b6c94a | #e9c85b |
| 8 | Rose Quartz | #120b14 | #221827 | #2d2133 | #3e2e46 | #fbf1f8 | #bba3bf | #f472b6 | #1e0814 | #34b36a | #f04461 | #f59ac8 | #a98bff | #ffd27a |
| 9 | Monochrome | #08080a | #161618 | #1f1f22 | #2c2c30 | #f4f4f5 | #9b9ba1 | #f4f4f5 | #0b0b0c | #2aa452 | #e5484d | #6b6b70 | #3a3a3e | #d9d9d9 |
| 10 | Accent Match | (Deep Blue values) | | | | | | **player's colour** | auto black/white | #22a447 | #e5484d | = accent | accent rotated 40° | #f5c542 |
| 11 | Starfield | #02030a | #0d1020 | #141830 | #20264a | #eef0ff | #969cc0 | #7c8cff | #070a1c | #22a447 | #e5484d | #2a3570 | #4a2a70 | #f5d36a |
| 12 | Nebula | #07030f | #170e26 | #211433 | #331f4a | #f7f0ff | #ad9cc6 | #b06cff | #12061f | #2fb565 | #f0476b | #b04cff | #ff5fa8 | #ffcf5c |
| 13 | Grid Horizon | #07020f | #150a24 | #1f0f33 | #3a1a5c | #fdf0ff | #b896c8 | #ff3ea5 | #ffffff | #25c26e | #ff4d4d | #ff3ea5 | #29d3ff | #ffe14d |
| 14 | Bokeh | #070910 | #141824 | #1c2131 | #2a3044 | #f3f4f8 | #9fa6b8 | #ffb547 | #1b1004 | #2bad5c | #e5484d | #ffb547 | #5aa0ff | #ffd166 |
| 15 | Time of Day | switches between: morning = Sunset (lighter), day = Deep Blue (brighter glows), evening = Sunset, night = Starfield; crossfade over 2 s on the hour change | | | | | | | | | | | | |

### Backdrops (what each one looks like)
1. **Deep Blue:** today's version: blue/violet linear base, two drifting blurred orbs, soft
   ribbons and a corner vignette.
2. **Aurora:** near-black sky, about 40 tiny static stars (box-shadow dots). Three tall blurred
   curtains (green #2ee6a6, teal #19c3c3, magenta #b45cff edge) in the top 60%, each
   `skewX` + `scaleY` wave on 18 / 26 / 34 s loops. Faint green haze on the horizon.
3. **Midnight:** flat near-black; one very faint navy glow bottom-right that breathes slowly (opacity
   0.6–0.9 over 20 s). Maximum calm.
4. **Sunset:** vertical gradient #ff8a3d → #e2557a → #5b2a86 → #12060f. A blurred "sun" disc low on
   the left that rises and sinks 6% over 60 s, and a thin warm haze line at the horizon (blurred, so no seam).
5. **Ocean Depths:** teal → deep navy top to bottom. Four blurred light shafts from the top that sway
   ±4° on staggered loops, and a few slow rising specks.
6. **Ember:** charcoal with a red glow at the bottom. About 25 small orange specks that rise and fade (each on its own
   delay); a heat shimmer = a slow scale wobble on the bottom glow.
7. **Forest:** dark green; 6–8 big soft yellow-green "dapple" blobs that drift and fade in and out
   like sunlight through leaves.
8. **Rose Quartz:** pink/lavender blurred orbs over a plum base, plus a frosted noise overlay (tiny inline
   SVG noise at 4% opacity).
9. **Monochrome:** graphite gradient; one wide soft white light sweep crossing every 30 s.
10. **Accent Match:** Deep Blue's layout, glows = the accent and the accent rotated 40°.
11. **Starfield:** 3 layers of dots (sizes 1/1.5/2 px) drifting left at 3 speeds for parallax; a
    shooting star every 20–40 s (a short blurred streak, quick fade).
12. **Nebula:** layered blurred clouds (purple, pink, blue) rotating very slowly around the
    centre (120 s), a sprinkle of stars on top.
13. **Grid Horizon:** top half a gradient sky with a soft pink sun (blurred bands, not hard lines);
    bottom half a perspective grid (`rotateX(70deg)`), lines 1 px at 35% opacity and blurred 0.5 px,
    scrolling toward the viewer. Fade the grid out near the horizon so there's no hard edge.
14. **Bokeh:** about 14 large soft circles (amber, blue, white) in a few sizes, floating up and sideways and
    pulsing in opacity, plus a light blur on the whole layer.
15. **Time of Day:** reuses 1, 4 and 11 with per-hour glow tweaks; the clock is checked once a minute.

## Where things live (for the build)
- Variables + backdrops: new `web/launcher/themes.css` (loaded on launcher and game-page cover).
- Theme list (id, name, swatch colours) shared by the picker and Time of Day: `web/launcher/themes.js`.
- Pref: `core.setPrefs({ theme })`, default `deepblue`; apply `data-theme` in boot before first paint
  (read from cached prefs) so there's no flash.
- Patch notes: launcher-only change, no game build. Ask the user whether it gets a site note.

## Status (2026-11-25)
- Step 2 (picker) and **Batch A** (Deep Blue, Aurora, Midnight, Sunset) are built and tested locally. Nothing is deployed.
  - Prefs: `palette` (separate from `theme` dark/light/system) and `bgMotion` (bool). Both are validated in
    `server/auth.js` PREF_SHAPE; add new ids to the `palette` list for each batch.
  - First paint: `ls-palette` / `lx-still` in localStorage are applied by an inline script in `web/index.html`
    and at the top of `web/launcher/loading.js` (game cover + options panel). `core.applyTheme()` keeps them current.
  - Picker: `appearanceSettings()` "Colour theme" (swatches in launcher.css `.lx-pal-prev[data-theme]`),
    hover/focus previews via `core.previewPalette`, and a "Background motion" switch.
  - Palettes: `:root[data-theme="…"]` blocks in themes.css (roles + console home + cover + options).
    The `html[data-theme]:not([data-theme="deepblue"]):not(.ls-light)` rule derives the other
    `--ls-*` shades and the main button gradient from the roles. Light mode keeps its own page colours.
  - Backdrops: `html[data-theme="…"] .cx-bg-home …` in console.css restyle the existing
    waves / orbs / sheen. `html.lx-still` and reduced motion stop them.
- For each later theme: add the palette block, the backdrop CSS, the swatch CSS and the PREF_SHAPE id,
  add it to `PALETTES` in launcher.js, then run `node tools/check-theme-contrast.mjs`.
- Batch B: Ocean Depths, Ember, Forest, Rose Quartz, Monochrome, Accent Match.
  Accent Match needs a colour pref, a picker and runtime-generated roles, and its contrast is checked in JS.
- Batch C: Starfield, Nebula, Grid Horizon, Bokeh, Time of Day. Time of Day needs a once-a-minute clock
  that swaps `data-theme` with a crossfade, and resolves to the Batch A themes for checks.
- Still on fixed colours, for a later pass if wanted: the console tiles and pills, the Classic page glows,
  the leaderboard podium, and the `.ls-btn` glow shadow.

## Status update: Batches B and C (2026-11-25)
- All 15 themes are built locally and pass `check-theme-contrast.mjs`. Nothing is deployed.
  - Theme ids: `ocean`, `ember`, `forest`, `rose`, `mono`, `accent`, `starfield`, `nebula`, `horizon`, `bokeh`, `timeofday`.
    They're in PREF_SHAPE, together with the `accent` colour pref (#rrggbb).
  - B and C set the roles in hex. Their console home, cover and options colours are derived from those roles in the
    `:root:is([data-theme=…])` block in themes.css. Monochrome gets a grey main-button override.
  - Accent Match: `core.accentVars()` in social/core.js lightens the colour until it reaches 3:1 on the panels,
    picks black or white button text, and turns the second glow 40 degrees round the colour wheel. The result is set
    inline on `<html>` and cached as `ls-accent-vars` for the next first paint. The picker shows a colour input when Accent Match is picked.
  - Time of Day resolves to sunset (05-08, 17-20), deepblue (08-17) or starfield (night), in core and in the
    early scripts. A once-a-minute check crossfades the change over 2 s (view transition, `html.lx-tod-swap`).
- Not checked live: the B and C themes inside a game's options panel (they use the same derived variables
  the Batch A test covered) and the Time of Day crossfade at an hour change.
