# Casino art and licenses

- **Playing card faces** (`cards/*.svg`): "Vector Playing Cards" by Byron Knoll, released into the public domain
  (https://code.google.com/p/vector-playing-cards/). Taken from the `hayeah/playing-cards-assets` mirror
  (https://github.com/hayeah/playing-cards-assets, the mirror's own tooling is MIT; the card art is public domain).
  Pip cards and aces use the full set; jack, queen and king use the set's "simple" courts, because the
  detailed courts are about 1 MB each. Only whitespace, comments and extra decimals were stripped from the SVG text.
  Card backs, chips, the felt and the roulette wheel and cloth are made with CSS and SVG shapes in `casino.css` and the
  page scripts (plain interface drawing, no third-party art).

## Launcher icons (`web/launcher/logos/blackjack-icon.*`, `holdem-icon.*`, `roulette-icon.*`)

- **Blackjack and Hold'em icons**: the public-domain card faces above, on a plain felt-colored gradient.
- **Roulette icon**: a crop of "Roulette wheel" by Håkan Dahlström from Malmö, Sweden,
  CC BY 2.0 (https://creativecommons.org/licenses/by/2.0/), via Wikimedia Commons
  (https://commons.wikimedia.org/wiki/File:Roulette_wheel_(5276348473).jpg). Cropped and resized to 256 px.
