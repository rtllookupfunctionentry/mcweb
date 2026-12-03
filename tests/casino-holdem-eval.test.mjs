import assert from "node:assert/strict";
import test from "node:test";
import { cardFrom, randomInt, shuffle, shuffledDeck } from "../server/casino/cards.js";
import { awardPots, bestScore, buildPots, categoryOf, describe, score5 } from "../server/casino/holdem-eval.js";

const hand = (s) => s.split(" ").map(cardFrom);
const s5 = (s) => score5(hand(s));
const best = (s) => bestScore(hand(s));

test("every category ranks above the one below it", () => {
  const ladder = ["2c 4d 6h 8s Tc", "2c 2d 6h 8s Tc", "2c 2d 6h 6s Tc", "2c 2d 2h 8s Tc", "2c 3d 4h 5s 6c", "2c 4c 6c 8c Tc", "2c 2d 2h 8s 8c", "2c 2d 2h 2s Tc", "2c 3c 4c 5c 6c"];
  for (let i = 0; i < ladder.length; i++) assert.equal(categoryOf(s5(ladder[i])), i);
  for (let i = 1; i < ladder.length; i++) assert.ok(s5(ladder[i]) > s5(ladder[i - 1]), ladder[i]);
});

test("the wheel (A-2-3-4-5) is the lowest straight; ace-high is the highest", () => {
  assert.equal(categoryOf(s5("Ac 2d 3h 4s 5c")), 4);
  assert.ok(s5("2c 3d 4h 5s 6c") > s5("Ac 2d 3h 4s 5c"));
  assert.ok(s5("Tc Jd Qh Ks Ac") > s5("9c Td Jh Qs Kc"));
  assert.equal(categoryOf(s5("Ac 2c 3c 4c 5c")), 8);
  assert.ok(s5("Tc Jc Qc Kc Ac") > s5("9c Tc Jc Qc Kc"), "royal flush beats a king-high straight flush");
});

test("kickers decide between equal categories", () => {
  assert.ok(s5("Ac Ad 5h 4s 3c") > s5("Kc Kd Qh Js Tc"), "pair of aces beats pair of kings");
  assert.ok(s5("Ac Ad Kh 4s 3c") > s5("Ac Ad Qh Js Tc"), "same pair, higher kicker");
  assert.ok(s5("Ac Ad Kh Ks 3c") > s5("Ac Ad Kh Ks 2c"), "two pair, kicker");
  assert.ok(s5("Ac Ad Qh Qs 3c") < s5("Ac Ad Kh Ks 2c"), "two pair, second pair");
  assert.ok(s5("3c 3d 3h As Kc") > s5("3c 3d 3h Qs Kc"));
  assert.ok(s5("Kc Kd Kh 2s 2c") > s5("Qc Qd Qh As Ac"), "full house: trips rank first");
  assert.ok(s5("Ac Kc 9c 5c 3c") > s5("Ac Kc 9c 5c 2c"), "flushes compare card by card");
  assert.ok(s5("Jc Jd Jh Js 2c") > s5("Tc Td Th Ts Ac"), "quads rank first");
  assert.ok(s5("Jc Jd Jh Js Ac") > s5("Jc Jd Jh Js Kc"), "quad kicker");
});

test("equal hands tie exactly, whatever the suits", () => {
  assert.equal(s5("Ac Kd Qh Js 9c"), s5("As Kc Qd Jh 9d"));
  assert.equal(s5("2c 3c 4c 5c 7c"), s5("2d 3d 4d 5d 7d"));
});

test("best five of seven", () => {
  // The board plays: a straight on the table beats both players' pairs
  assert.equal(best("2c 2d 5h 6s 7c 8d 9h"), s5("5h 6s 7c 8d 9h"));
  // A flush hiding in seven cards, and a full house chosen over trips
  assert.equal(categoryOf(best("2h 5h 9h Jh Kh 3c 3d")), 5);
  assert.equal(categoryOf(best("Ac Ad As Kc Kd 2h 3s")), 6);
  assert.equal(describe(best("Ac Ad As Kc Kd 2h 3s")), "Full house");
  // Two three-of-a-kinds make a full house, with the higher trips on top
  assert.equal(best("Kc Kd Ks 2c 2d 2h 9s"), s5("Kc Kd Ks 2c 2d"));
  // Three pairs: the best two pairs and the best kicker out of the third pair
  assert.equal(best("Ac Ad Kc Kd 5h 5s 4c"), s5("Ac Ad Kc Kd 5h"));
  assert.equal(best("Ac Kd 9c 5h 3s 2d 7h"), s5("Ac Kd 9c 7h 5h"));
  assert.throws(() => bestScore(hand("Ac Kd 9c 5h")), RangeError);
});

test("a straight flush isn't confused with a flush plus a straight", () => {
  assert.equal(categoryOf(best("5c 6c 7c 8c 9d Tc 2h")), 5, "flush only");
  assert.equal(categoryOf(best("5c 6c 7c 8c 9c Td 2h")), 8);
});

test("side pots: one short all-in", () => {
  // A all-in for 100, B and C each in for 300.
  const pots = buildPots([{ id: "A", total: 100 }, { id: "B", total: 300 }, { id: "C", total: 300 }]);
  assert.deepEqual(pots, [{ amount: 300, eligible: ["A", "B", "C"] }, { amount: 400, eligible: ["B", "C"] }]);
});

test("side pots: three different all-ins and a folder", () => {
  const pots = buildPots([
    { id: "A", total: 50 }, { id: "B", total: 150 }, { id: "C", total: 400 }, { id: "D", total: 400 }, { id: "F", total: 80, folded: true },
  ]);
  assert.deepEqual(pots, [
    { amount: 50 * 4 + 50, eligible: ["A", "B", "C", "D"] }, // everyone's first 50 (the folder's too)
    { amount: 30 + 100 * 3, eligible: ["B", "C", "D"] }, // folder's last 30, then 100 each from B, C, D
    { amount: 500, eligible: ["C", "D"] },
  ]);
  assert.equal(pots.reduce((n, p) => n + p.amount, 0), 50 + 150 + 400 + 400 + 80, "no chips lost");
});

test("an uncalled bet comes back as a pot only its owner can win", () => {
  const pots = buildPots([{ id: "A", total: 200 }, { id: "B", total: 500 }]);
  assert.deepEqual(pots, [{ amount: 400, eligible: ["A", "B"] }, { amount: 300, eligible: ["B"] }]);
  const { won } = awardPots(pots, { A: 5, B: 1 }, ["A", "B"]);
  assert.deepEqual(won, { A: 400, B: 300 });
});

test("awarding: the short stack wins the main pot, the side pot goes to the best of the rest", () => {
  const pots = buildPots([{ id: "A", total: 100 }, { id: "B", total: 300 }, { id: "C", total: 300 }]);
  const { won } = awardPots(pots, { A: 900, B: 100, C: 500 }, ["B", "C", "A"]);
  assert.deepEqual(won, { A: 300, C: 400 });
});

test("split pots share evenly and the odd chip goes to the first seat after the button", () => {
  const pots = [{ amount: 101, eligible: ["A", "B", "C"] }];
  const { won } = awardPots(pots, { A: 7, B: 7, C: 3 }, ["B", "C", "A"]);
  assert.deepEqual(won, { B: 51, A: 50 });
  assert.equal(won.B + won.A, 101);
  const three = awardPots([{ amount: 100, eligible: ["A", "B", "C"] }], { A: 7, B: 7, C: 7 }, ["C", "A", "B"]);
  assert.deepEqual(three.won, { C: 34, A: 33, B: 33 });
});

test("a folded player's chips stay in the pot but can't win it", () => {
  const pots = buildPots([{ id: "A", total: 100, folded: true }, { id: "B", total: 100 }, { id: "C", total: 100 }]);
  assert.deepEqual(pots, [{ amount: 300, eligible: ["B", "C"] }]);
});

test("the shuffle is a permutation and unbiased enough", () => {
  const d = shuffledDeck();
  assert.equal(new Set(d).size, 52);
  // The first card is each of the 52 about equally often.
  const counts = new Array(52).fill(0);
  for (let i = 0; i < 52_000; i++) counts[shuffledDeck()[0]]++;
  for (const n of counts) assert.ok(n > 700 && n < 1300, `card count ${n}`);
  assert.deepEqual(shuffle([1], randomInt), [1]);
  assert.throws(() => randomInt(0), RangeError);
});

import { handInfo } from "../server/casino/holdem-eval.js";
test("handInfo reads a hand in plain words", () => {
  const h = (s) => handInfo(s.split(" ").map(cardFrom));
  assert.equal(h("Ks Kd").name, "Pocket Kings");
  assert.equal(h("As Ks").name, "Ace-King suited");
  assert.equal(h("7c 2d").label, "Weak");
  assert.equal(h("As Ad Ac Kd Ks").name, "Full house, Aces over Kings");
  assert.equal(h("9s 9d 4c 4d Ah 2c 3h").name, "Two pair, Nines and Fours");
  assert.equal(h("As 2d 3c 4d 5h").name, "Straight, Five high");
  assert.equal(h("As Ks Qs Js Ts").name, "Royal flush");
  assert.equal(h("2c 5d 9h Jc Kd 3s 7h").name, "King high");
});
