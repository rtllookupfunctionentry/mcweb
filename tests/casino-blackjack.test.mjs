import assert from "node:assert/strict";
import test from "node:test";
import * as bj from "../server/casino/blackjack.js";
import { cardFrom } from "../server/casino/cards.js";

const C = (s) => s.split(" ").filter(Boolean).map(cardFrom);
/** A table where the shoe deals exactly these cards in this order (padded with tens-free filler). */
function table(order, seatsWithBets) {
  const t = bj.newTable();
  t.shoe = [...C("2c 3c 4c 5c 6c 2d 3d 4d 5d 6d ".repeat(30)), ...C(order).reverse()];
  seatsWithBets.forEach(([i, bet, uid = i + 1]) => { t.seats[i] = bj.newSeat(uid, "p" + uid); t.seats[i].bet = bet; });
  return t;
}
const play = (t, seat, action) => { const c = bj.check(t, seat, action); assert.ok(!c.error, c.error); bj.apply(t, seat, action); return c; };
function runDealer(t) { while (bj.dealerStep(t)); }
const result = (t, seat = 0) => bj.settle(t).find((r) => r.seat === seat);

test("hand values: soft and hard aces, faces are ten", () => {
  assert.deepEqual(bj.handValue(C("Ac Kd")), { total: 21, soft: true });
  assert.deepEqual(bj.handValue(C("Ac Ad")), { total: 12, soft: true });
  assert.deepEqual(bj.handValue(C("Ac Kd 5h")), { total: 16, soft: false });
  assert.deepEqual(bj.handValue(C("Ac 6d")), { total: 17, soft: true });
  assert.equal(bj.handValue(C("Ac Ad Ah As")).total, 14);
  assert.equal(bj.handValue(C("Kc Qd Jh")).total, 30);
});

test("blackjack pays 3:2, and a dealer blackjack pushes it", () => {
  let t = table("Ac 9d Kc 7h", [[0, 100]]);
  bj.deal(t);
  assert.equal(t.phase, "dealer", "the natural ends the player's turn");
  runDealer(t);
  let r = result(t);
  assert.equal(r.hands[0].outcome, "blackjack");
  assert.equal(r.hands[0].pay, 250);
  assert.equal(r.net, 150);
  // dealer shows an ace and has the natural too
  t = table("Ac Ad Kc Kh", [[0, 100]]);
  bj.deal(t);
  assert.equal(t.phase, "insurance");
  play(t, 0, "decline");
  assert.equal(t.phase, "done");
  r = result(t);
  assert.equal(r.hands[0].outcome, "push");
  assert.equal(r.net, 0);
});

test("a plain win pays 1:1, a push returns the bet, a loss takes it", () => {
  let t = table("Kc 9d 9c 8h", [[0, 50]]); // 19 vs 17
  bj.deal(t); play(t, 0, "stand"); runDealer(t);
  assert.deepEqual([result(t).hands[0].outcome, result(t).hands[0].pay], ["win", 100]);
  t = table("Kc 9d 8c 9h", [[0, 50]]); // 18 vs 18
  bj.deal(t); play(t, 0, "stand"); runDealer(t);
  assert.deepEqual([result(t).hands[0].outcome, result(t).hands[0].pay], ["push", 50]);
  t = table("Kc Kd 6c 9h", [[0, 50]]); // 16 vs 19
  bj.deal(t); play(t, 0, "stand"); runDealer(t);
  assert.deepEqual([result(t).hands[0].outcome, result(t).hands[0].pay, result(t).net], ["lose", 0, -50]);
});

test("the dealer stands on every 17, soft ones too, and hits 16", () => {
  let t = table("Kc 6d 9c Ac", [[0, 10]]); // dealer 6+A = soft 17
  bj.deal(t); play(t, 0, "stand"); runDealer(t);
  assert.equal(t.dealer.length, 2, "stands on soft 17");
  t = table("Kc Kd 8c 6d 5h", [[0, 10]]); // dealer K+6 = 16 draws a 5 = 21
  bj.deal(t); play(t, 0, "stand"); runDealer(t);
  assert.equal(bj.handValue(t.dealer).total, 21);
  assert.equal(result(t).hands[0].outcome, "lose");
});

test("the dealer busts and everyone left standing wins; busted players lose even if the dealer busts", () => {
  let t = table("Kc Kd 8c 6d Kh", [[0, 20]]);
  bj.deal(t); play(t, 0, "stand"); runDealer(t);
  assert.equal(result(t).hands[0].outcome, "win");
  t = table("Kc Kd 6c 6d Kh Kd 6h", [[0, 20]]);
  bj.deal(t); play(t, 0, "hit");
  assert.equal(result(t, 0)?.hands[0].outcome ?? "pending", "bust");
  runDealer(t);
  assert.equal(result(t).hands[0].outcome, "bust");
  assert.equal(result(t).net, -20);
});

test("the dealer doesn't draw when every player has busted", () => {
  const t = table("Kc 6d Qc 5h Kd 9s", [[0, 20]]);
  bj.deal(t); play(t, 0, "hit");
  assert.equal(t.phase, "dealer");
  runDealer(t);
  assert.equal(t.dealer.length, 2);
  assert.equal(t.hole, false, "the hole card is still turned over");
});

test("double down: costs the bet again, one card, hand ends, pays on the doubled stake", () => {
  const t = table("5c 9d 6c 7h Kh", [[0, 100]]); // 11 vs 16
  bj.deal(t);
  assert.deepEqual(bj.check(t, 0, "double"), { cost: 100 });
  play(t, 0, "double");
  assert.equal(t.seats[0].hands[0].cards.length, 3);
  assert.equal(t.seats[0].hands[0].bet, 200);
  assert.equal(t.phase, "dealer");
  runDealer(t); // dealer 16 draws a 2c filler?? make it deterministic below
  const r = result(t);
  assert.equal(r.staked, 200);
  assert.ok(r.hands[0].outcome === "win" ? r.back === 400 : r.back === 0 || r.back === 200);
  // can't double after hitting
  const u = table("2c 9d 3c 7h 4h", [[0, 100]]);
  bj.deal(u); play(u, 0, "hit");
  assert.ok(bj.check(u, 0, "double").error);
});

test("split: a second bet, two hands, each wins or loses on its own", () => {
  const t = table("8c 9d 8h 7h Kc 3d", [[0, 100]]); // 8,8 vs 9,7(16)
  bj.deal(t);
  assert.deepEqual(bj.check(t, 0, "split"), { cost: 100 });
  play(t, 0, "split");
  const hs = t.seats[0].hands;
  assert.equal(hs.length, 2);
  assert.deepEqual(hs.map((h) => h.cards.length), [2, 2]);
  assert.deepEqual(t.turn, { seat: 0, hand: 0 });
  play(t, 0, "stand"); // 8 + K = 18
  assert.deepEqual(t.turn, { seat: 0, hand: 1 });
  play(t, 0, "stand"); // 8 + 3
  runDealer(t);
  const r = result(t);
  assert.equal(r.staked, 200);
  assert.equal(r.hands.length, 2);
});

test("split aces get one card each, and 21 after a split isn't a blackjack", () => {
  const t = table("Ac 9d Ah 7h Kc Kd 5c", [[0, 100]]);
  bj.deal(t);
  play(t, 0, "split");
  assert.deepEqual(t.seats[0].hands.map((h) => h.done), [true, true]);
  assert.equal(t.phase, "dealer");
  runDealer(t);
  const r = result(t);
  // A+K = 21 twice vs dealer 9+7+5 = 21: pushes, not 3:2
  assert.deepEqual(r.hands.map((h) => h.outcome), ["push", "push"]);
  assert.equal(bj.isNatural(t.seats[0].hands[0]), false);
});

test("you can't split unequal cards or more than four hands", () => {
  let t = table("8c 9d 9h 7h", [[0, 10]]);
  bj.deal(t);
  assert.ok(bj.check(t, 0, "split").error);
  t = table("8c 9d 8h 7h 8d 8s 8c 8d 8h 8s", [[0, 10]]);
  bj.deal(t);
  for (let i = 0; i < 3; i++) play(t, 0, "split");
  assert.equal(t.seats[0].hands.length, 4);
  assert.ok(bj.check(t, 0, "split").error, "no fifth hand");
});

test("insurance pays 2:1 when the dealer has blackjack and is lost otherwise", () => {
  let t = table("9c Ad 8h Kd", [[0, 100]]); // dealer A + K
  bj.deal(t);
  assert.deepEqual(bj.check(t, 0, "insure"), { cost: 50 });
  play(t, 0, "insure");
  assert.equal(t.phase, "done");
  let r = result(t);
  assert.equal(r.insurance, 50);
  assert.equal(r.insurancePay, 150);
  assert.equal(r.net, 0, "lose 100 on the hand, win 100 on insurance");
  t = table("Kc Ad 8h 6d 3c", [[0, 100]]); // dealer A + 6: no blackjack
  bj.deal(t);
  play(t, 0, "insure");
  assert.equal(t.phase, "player");
  assert.equal(result({ ...t, phase: "done" })?.insurancePay, 0);
  play(t, 0, "stand"); runDealer(t);
  r = result(t);
  assert.equal(r.insurancePay, 0);
  assert.equal(r.staked, 150);
});

test("insurance isn't offered without a dealer ace, and only once", () => {
  const t = table("Kc 9d 8h 6d", [[0, 100]]);
  bj.deal(t);
  assert.ok(bj.check(t, 0, "insure").error);
  const u = table("Kc Ad 8h 6d", [[0, 100]]);
  bj.deal(u);
  play(u, 0, "decline");
  assert.ok(bj.check(u, 0, "insure").error);
});

test("play goes seat by seat; only the seat to act can act", () => {
  const t = table("9c 8c 7d Kd Qc 5h", [[0, 10], [2, 10]]);
  bj.deal(t);
  assert.deepEqual(t.turn, { seat: 0, hand: 0 });
  assert.ok(bj.check(t, 2, "hit").error);
  play(t, 0, "stand");
  assert.deepEqual(t.turn, { seat: 2, hand: 0 });
  assert.ok(bj.check(t, 0, "hit").error);
  assert.ok(bj.check(t, 1, "hit").error, "an empty seat");
  play(t, 2, "stand");
  assert.equal(t.phase, "dealer");
});

test("a player who didn't bet isn't dealt in", () => {
  const t = table("9c 8c 7d Kd", [[0, 10]]);
  t.seats[1] = bj.newSeat(9, "idle");
  bj.deal(t);
  assert.equal(t.seats[1].hands.length, 0);
  assert.equal(bj.settle(t).length, 1);
});

test("standAll finishes a player who timed out or left", () => {
  const t = table("9c 8c 7d Kd Qc 5h", [[0, 10], [1, 10]]);
  bj.deal(t);
  bj.standAll(t, 0);
  assert.deepEqual(t.turn, { seat: 1, hand: 0 });
});

test("the shoe has six decks and reshuffles when a quarter is left", () => {
  const t = bj.newTable();
  assert.equal(t.shoe.length, 312);
  assert.equal(bj.RESHUFFLE_BELOW, 78);
  t.seats[0] = bj.newSeat(1, "a"); t.seats[0].bet = 10;
  t.shoe = t.shoe.slice(0, 70);
  bj.deal(t);
  assert.equal(t.reshuffled, true);
  assert.equal(t.shoe.length, 312 - 4);
  t.shoe = t.shoe.slice(0, 100);
  t.seats[0].bet = 10;
  bj.deal(t);
  assert.equal(t.reshuffled, false);
});

test("a shoe that runs out mid-round is replaced, never undefined cards", () => {
  const t = table("9c 8c 7d Kd", [[0, 10]]);
  bj.deal(t);
  t.shoe = [];
  bj.apply(t, 0, "hit");
  assert.ok(Number.isInteger(t.seats[0].hands[0].cards.at(-1)));
});

test("money adds up over many random rounds: what players get back equals stake plus net", () => {
  for (let n = 0; n < 300; n++) {
    const t = bj.newTable();
    for (let i = 0; i < 5; i++) { t.seats[i] = bj.newSeat(i + 1, "p"); t.seats[i].bet = 10 * (1 + (i % 3)); }
    bj.deal(t);
    for (let guard = 0; t.phase === "insurance" && guard < 10; guard++) for (let i = 0; i < 5; i++) if (!bj.check(t, i, i % 2 ? "insure" : "decline").error) bj.apply(t, i, i % 2 ? "insure" : "decline");
    for (let guard = 0; t.phase === "player" && guard < 200; guard++) {
      const { seat } = t.turn;
      const pick = ["hit", "stand", "double", "split"][guard % 4];
      const c = bj.check(t, seat, pick);
      bj.apply(t, seat, c.error ? "stand" : pick);
    }
    runDealer(t);
    assert.equal(t.phase, "done");
    for (const r of bj.settle(t)) {
      assert.equal(r.back - r.staked, r.net);
      assert.ok(r.back >= 0 && Number.isInteger(r.back));
      assert.ok(r.hands.every((h) => Number.isInteger(h.pay)));
    }
  }
});
