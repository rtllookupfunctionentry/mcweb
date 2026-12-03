import assert from "node:assert/strict";
import test from "node:test";
import { BETS, REDS, WHEEL, colorOf, payout, settle, spin } from "../server/casino/roulette.js";

test("a European wheel: 37 pockets, one zero, reds and blacks balanced", () => {
  assert.equal(WHEEL.length, 37);
  assert.deepEqual([...WHEEL].sort((a, b) => a - b), Array.from({ length: 37 }, (_, i) => i));
  assert.equal(REDS.size, 18);
  assert.equal(colorOf(0), "green");
  assert.equal(colorOf(1), "red");
  assert.equal(colorOf(2), "black");
  assert.equal(colorOf(36), "red");
  assert.equal(colorOf(35), "black");
  // The famous neighbours on the wheel
  assert.equal(WHEEL[0], 0);
  assert.deepEqual(WHEEL.slice(0, 4), [0, 32, 15, 19]);
});

test("the payout table: 35, 17, 11, 8, 5, 2 and 1 to one", () => {
  const pays = (k) => BETS.get(k).pays;
  assert.equal(pays("s:17"), 35);
  assert.equal(pays("sp:17-20"), 17);
  assert.equal(pays("sp:0-2"), 17);
  assert.equal(pays("st:13-14-15"), 11);
  assert.equal(pays("tr:0-1-2"), 11);
  assert.equal(pays("c:1-2-4-5"), 8);
  assert.equal(pays("fr:0-1-2-3"), 8);
  assert.equal(pays("sl:1-2-3-4-5-6"), 5);
  for (const k of ["col:1", "col:2", "col:3", "doz:1", "doz:2", "doz:3"]) assert.equal(pays(k), 2);
  for (const k of ["red", "black", "even", "odd", "low", "high"]) assert.equal(pays(k), 1);
});

test("stake back plus winnings on a hit, nothing on a miss", () => {
  assert.equal(payout("s:17", 10, 17), 360);
  assert.equal(payout("s:17", 10, 18), 0);
  assert.equal(payout("red", 100, 1), 200);
  assert.equal(payout("red", 100, 2), 0);
  assert.equal(payout("doz:2", 100, 13), 300);
  assert.equal(payout("col:3", 100, 36), 300);
  assert.equal(payout("sp:17-20", 10, 20), 180);
  assert.equal(payout("c:1-2-4-5", 10, 5), 90);
  assert.equal(payout("nope", 10, 5), 0);
});

test("zero loses every outside bet (no la partage) and wins its own bets", () => {
  for (const k of ["red", "black", "even", "odd", "low", "high", "col:1", "col:2", "col:3", "doz:1", "doz:2", "doz:3"]) assert.equal(payout(k, 10, 0), 0, k);
  assert.equal(payout("s:0", 10, 0), 360);
  assert.equal(payout("sp:0-1", 10, 0), 180);
  assert.equal(payout("tr:0-2-3", 10, 0), 120);
  assert.equal(payout("fr:0-1-2-3", 10, 3), 90);
});

test("every outside bet covers the right numbers", () => {
  const nums = (k) => BETS.get(k).nums;
  assert.equal(nums("red").length, 18);
  assert.equal(nums("black").length, 18);
  assert.equal(nums("even").length, 18);
  assert.equal(nums("odd").length, 18);
  assert.deepEqual(nums("low"), Array.from({ length: 18 }, (_, i) => i + 1));
  assert.deepEqual(nums("high"), Array.from({ length: 18 }, (_, i) => i + 19));
  assert.deepEqual(nums("col:1"), [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34]);
  assert.deepEqual(nums("col:3"), [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36]);
  assert.deepEqual(nums("doz:3"), Array.from({ length: 12 }, (_, i) => i + 25));
  assert.ok(!nums("red").includes(0) && !nums("even").includes(0));
});

test("inside bets only exist where the cloth has them", () => {
  assert.ok(BETS.has("sp:1-4"), "vertical split");
  assert.ok(BETS.has("sp:1-2"), "horizontal split");
  assert.ok(!BETS.has("sp:3-4"), "3 and 4 aren't neighbours on the cloth");
  assert.ok(!BETS.has("sp:1-5"));
  assert.ok(BETS.has("c:2-3-5-6"));
  assert.ok(!BETS.has("c:3-4-6-7"));
  assert.ok(BETS.has("sl:31-32-33-34-35-36"));
  assert.ok(!BETS.has("sl:34-35-36-37-38-39"));
  assert.ok(!BETS.has("s:37") && !BETS.has("s:-1"));
  // 37 straight, 60 splits, 22 corners, 12 streets, 11 six lines, 2 trios, 1 first four, 3 + 3 + 6 outside
  assert.equal(BETS.size, 157);
  for (const b of BETS.values()) assert.ok(b.nums.every((n) => n >= 0 && n <= 36));
});

test("every bet type's chance matches its payout (house edge is exactly 1/37 on each)", () => {
  for (const b of BETS.values()) {
    const returnPerStake = (b.nums.length * (1 + b.pays)) / 37;
    assert.ok(Math.abs(returnPerStake - 36 / 37) < 1e-9, b.key);
  }
});

test("settling a whole table of bets", () => {
  const bets = [{ key: "s:7", stake: 10 }, { key: "red", stake: 50 }, { key: "doz:1", stake: 30 }, { key: "black", stake: 20 }];
  const r = settle(bets, 7); // red, 7 is in the first dozen
  assert.equal(r.staked, 110);
  assert.equal(r.back, 360 + 100 + 90);
  assert.equal(r.net, 550 - 110);
  assert.equal(r.wins, 3);
  assert.deepEqual(settle(bets, 0), { staked: 110, back: 0, net: -110, wins: 0 });
});

test("the spin lands on every pocket about equally", () => {
  const counts = new Map();
  for (let i = 0; i < 74_000; i++) { const n = spin(); counts.set(n, (counts.get(n) || 0) + 1); }
  assert.equal(counts.size, 37);
  for (const n of counts.values()) assert.ok(n > 1700 && n < 2300, `count ${n}`);
});
