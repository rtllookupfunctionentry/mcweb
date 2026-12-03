// Cards for the casino games. A card is an integer 0-51: rank index * 4 + suit.
// Rank index 0 is a two, 12 is an ace. Suits: 0 clubs, 1 diamonds, 2 hearts, 3 spades.
// All shuffling uses crypto randomness (never Math.random).

export const RANKS = "23456789TJQKA";
export const SUITS = "cdhs";
export const rankOf = (card) => card >> 2; // 0..12
export const suitOf = (card) => card & 3;
export const cardName = (card) => RANKS[rankOf(card)] + SUITS[suitOf(card)];
export const cardFrom = (name) => RANKS.indexOf(name[0]) * 4 + SUITS.indexOf(name[1]);

/** A fair integer in [0, n) from crypto randomness (rejection sampling, no modulo bias). */
export function randomInt(n, bytes = (len) => crypto.getRandomValues(new Uint32Array(len))) {
  if (!Number.isInteger(n) || n < 1 || n > 0x1_0000_0000) throw new RangeError("bad range");
  if (n === 1) return 0;
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  for (;;) {
    const x = bytes(1)[0];
    if (x < limit) return x % n;
  }
}

/** Fisher-Yates in place. */
export function shuffle(list, rnd = randomInt) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export const freshDeck = () => Array.from({ length: 52 }, (_, i) => i);
export const shuffledDeck = (rnd = randomInt) => shuffle(freshDeck(), rnd);
