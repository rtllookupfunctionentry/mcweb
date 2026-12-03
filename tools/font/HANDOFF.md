# Launcher Sans: handoff

You're taking over the custom font for **Launcher**, a game launcher website: deep blue "aurora" backgrounds, squircle cards, console-style home screens and big PLAY buttons. The font is called **Launcher Sans**. It's already used across the whole site, but right now it still reads as "Inter with rounded corners". Your job is to make it **more creative, more identifiable, more its own**. Someone should see a screenshot and know it's Launcher from the type alone.

The owner will react to what you make and tell you what they like and don't like. They want bold moves, not polite tweaks. They also have strong taste and have already rejected several things (listed below), so read that list first.

## Where things are

All paths are relative to the `mcweb/` folder.

| What | Path |
|---|---|
| The build tool (Python + fontTools) | `tools/font/build-launcher-sans.py` |
| Source font it starts from (Inter, OFL) | `web/fonts/inter-latin-wght-normal.woff2`, `web/fonts/inter-latin-ext-wght-normal.woff2` |
| Output (what the site uses) | `web/fonts/launcher-sans-latin-wght-normal.woff2`, `web/fonts/launcher-sans-latin-ext-wght-normal.woff2` |
| Specimen page (showcase in the site's style, weight slider, mock launcher screen) | `tools/font/specimen.html` |
| Outline viewer: draws glyph outlines big into `outlines.svg` | `tools/font/outlines.py "text" 400,900 [--compare]` |
| Where the site picks the font up | `web/social/social.css` (`@font-face "Launcher Sans"` and `--ls-font`) |
| License shipped with the font | `web/fonts/LauncherSans-LICENSE.txt` (SIL OFL; Launcher Sans is a modified Inter) |

Build: `python tools/font/build-launcher-sans.py` (the default style is `soft`, the current one). Preview: serve the `mcweb/` folder (for example `python -m http.server 8735`), open `/tools/font/specimen.html`, and bump the `?v=` on the font URLs so the browser doesn't use a cached copy.

**Never deploy the website.** Build and look at it locally only. The owner deploys.

## How the font is built today (the "Soft" base)

Inter is a variable font with one axis, `wght` 100–900, UPM 2048, and three masters: 100, 400 and 900. The gvar regions are (-1,-1,0) and (0,1,1) around 400. The tool:

1. Instances each master (`instantiateVariableFont`).
2. Applies **redraws** (`redraws()`), letters drawn differently from Inter:
   - single-storey **a** (built from d)
   - **l** with a tail (a mirrored dotless j)
   - **t** and **f** with the crossbar only on the right of the stem
   - **dots** (i, j, period, !, ?, dieresis…) as small rounded squares, 1.08× Inter's size
3. Makes every glyph **7% wider** (`WIDE = 1.07`): outlines, advances, composite offsets and spaces. GPOS kerning is not scaled.
4. **Squarifies** the curves toward squircles (`square` 0.7), so bowls look like the site's squircle corners.
5. **Rounds every corner**: radius = 0.5 × the stem width at outer corners (fully round stroke ends) and 0.24 × at inner corners.
6. Writes the 400 master into `glyf` and rebuilds `gvar` directly from the 100 and 900 masters (deltas = master − default, plus the phantom-point advance delta, then `tv.optimize`).

Hard rule of the pipeline: **every master must keep the same point structure** (same contours, same number of points, same on/off-curve flags), or the font stops being variable. Anything you do has to run identically on all three masters. A redraw has to be drawn three times, once per weight, with matching points. A pointwise transform (any function of x, y) is automatically safe.

Other notes:
- The subset has **no** cv/ss alternates, so you can't switch on Inter's alternates. New letter shapes must be drawn or built from other glyphs, as `redraws()` does.
- `skia-pathops` is **not** installed, so boolean ops (union/cut) aren't available unless you install it.
- Composites (accented letters) are rebuilt from components: if you change a base letter's width or move it, update the composite offsets the way the tool already does (`marks`, `grow`).
- The style switch `--style soft|block|racer|tech` already exists (`STYLES` dict with WIDE, SLANT, CHAMFER, FACETS, SUPER). Add your own styles there so the owner can compare against Soft.

## What the owner has said (follow this)

They liked:
- **Soft**: round ends, squircle curves, a bit wide. It's the base they picked.
- Wanting it to feel like it **belongs to the site**: rounded console, squircles, friendly, confident.

They rejected (do **not** bring these back):
- **Dotted or slashed zero.** "Oh hell no no dotted zeros."
- **Big dots** on i, j, !, ?. Keep dots near Inter's size.
- A **u-shaped y with a curled j-style tail**: "fucking HIDEOUS do not do that style at all". Keep a straight-tail y unless you have something genuinely different, and say so when you show it.
- **Raised-middle M / dropped-middle W.** Ugly, and "changing two letters isn't being bold."
- **One-letter tweaks presented as "bold".** They want a whole-font idea with a clear personality.
- **Gimmick warps**: letters that bounce and tilt like a ransom note, jelly wobble, megaphone flare. "You just made some bullshit." Absurd for its own sake is not what they mean by creative.
- Subtle variations that look nearly identical to Soft (an earlier "Block" and "Tech" were too close).

What they want, in their words: "MORE STYLIZED, MORE STAND OUT, MORE ITS OWN, MORE UNIQUE", "make it our own, personalize it, make it fit the theme of the site, make it beautiful", "just be creative".

## Directions worth trying

Treat these as starting points; pick a few, push them hard, and show them side by side with Soft.

- **A real system, not a few letters.** Pick one design rule and apply it everywhere. For example: every terminal is cut at the same angle; or every bowl has a flat, squircle side facing the stem; or every curve-to-stem join has a soft notch (an ink trap). That consistency is what makes a typeface identifiable.
- **Signature joins.** Shoulders of n, m, h, u and the bowls of b, d, p, q can meet the stem with a distinctive joint (squared-off, notched, or overshooting) instead of Inter's smooth branch.
- **Distinct capitals.** Wider, more geometric caps (squircle O/C/G/Q, a flat-topped A, a G without a spur), so headings like "LAUNCHER" and "PLAY" look like a logo.
- **Contrast.** Slightly thinner horizontals than verticals, or a gentle stroke swell, to move away from Inter's monoline feel while staying readable at UI sizes.
- **Proportions.** A larger x-height, tighter apertures (c, e, s) for a compact console feel, and shorter descenders.
- **Numerals.** Figures with their own character (squircle 0 with NO dot or slash, a flat-topped 3, a squircle-bowl 6/9), since game pages show a lot of numbers (hours played, scores, points).
- **Display vs text.** If something is too wild for body text, it can live in a heavy-weight-only treatment (for example from 700 up), as long as every master stays compatible.

## Constraints

- It must stay a variable font (100–900) with compatible masters, and stay readable at 11–15 px UI sizes. Check the specimen at small sizes and thin weights, not only big headlines.
- Keep the family name **Launcher Sans** and the files at the same paths, so the site picks up your work without other changes.
- Keep the OFL license file. Never use the name "Inter" for the output.
- Show your work: rebuild, update `tools/font/specimen.html` (and its description copy) so it shows off the new letters, and describe each change in plain words: what you changed and why it makes the font more its own.
- Don't deploy anything.
