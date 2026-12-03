// The tables each game offers. Shared by the server (limits are enforced there) and the pages (to list them).
export const TABLES = {
  blackjack: [
    { n: 1, name: "Green Felt", min: 10, max: 500, step: 10 },
    { n: 2, name: "Oak Room", min: 100, max: 5_000, step: 100 },
    { n: 3, name: "High Limit", min: 1_000, max: 50_000, step: 1_000 },
  ],
  holdem: [
    { n: 1, name: "Rookie", sb: 5, bb: 10, minBuy: 400, maxBuy: 2_000 },
    { n: 2, name: "Regular", sb: 25, bb: 50, minBuy: 2_000, maxBuy: 10_000 },
    { n: 3, name: "High Stakes", sb: 100, bb: 200, minBuy: 8_000, maxBuy: 40_000 },
  ],
  roulette: [
    { n: 1, name: "European", min: 10, max: 2_500, step: 10, totalMax: 25_000 },
    { n: 2, name: "High Roller", min: 500, max: 50_000, step: 500, totalMax: 500_000 },
  ],
};
export const tableOf = (game, n) => (TABLES[game] || []).find((t) => t.n === n) || null;
