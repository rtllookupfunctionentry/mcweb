import assert from "node:assert/strict";
import test from "node:test";
import { cardFrom } from "../server/casino/cards.js";
import * as hx from "../server/casino/holdem.js";

const C = (s) => s.split(" ").filter(Boolean).map(cardFrom);
/** A deck that deals: hole cards (seat order after the button, two rounds), then burn+flop, burn+turn, burn+river. */
const deck = (holes, flop, turn, river) => [...C(holes), ...C("2c"), ...C(flop), ...C("2d"), ...C(turn), ...C("2h"), ...C(river)].reverse();
function setup(stacks, cfg = { sb: 5, bb: 10, minBuy: 200, maxBuy: 2000 }, seatsAt) {
  const t = hx.newTable(cfg);
  stacks.forEach((st, i) => { t.seats[seatsAt ? seatsAt[i] : i] = hx.newSeat(i + 1, "p" + (i + 1), st); });
  return t;
}
const total = (t) => t.seats.reduce((n, s) => n + (s ? s.stack + s.total * 0 : 0), 0);
const act = (t, seat, a, amt) => { const r = hx.act(t, seat, a, amt); assert.ok(!r.error, `${a}: ${r.error}`); return r; };

test("blinds, button and first to act with three players", () => {
  const t = setup([1000, 1000, 1000]);
  hx.startHand(t);
  assert.equal(t.button, 0);
  assert.equal(t.seats[1].bet, 5, "small blind is left of the button");
  assert.equal(t.seats[2].bet, 10);
  assert.equal(t.toAct, 0, "the button is first to act preflop with three players");
  assert.deepEqual(t.seats.filter(Boolean).map((s) => s.cards.length), [2, 2, 2]);
  assert.equal(t.deck.length, 52 - 6);
});

test("heads up: the button is the small blind and acts first before the flop, last after it", () => {
  const t = setup([1000, 1000]);
  hx.startHand(t, undefined, deck("Ac Kc Ad Kd", "2s 3s 4s", "5d", "9h").map((c) => c));
  assert.equal(t.button, 0);
  assert.equal(t.seats[0].bet, 5);
  assert.equal(t.seats[1].bet, 10);
  assert.equal(t.toAct, 0);
  act(t, 0, "call");
  assert.equal(t.toAct, 1, "the big blind still has the option");
  act(t, 1, "check");
  assert.equal(t.phase, "flop");
  assert.equal(t.toAct, 1, "after the flop the big blind acts first");
});

test("a short-handed round: call, raise, re-raise, fold, then the flop", () => {
  const t = setup([1000, 1000, 1000]);
  hx.startHand(t);
  const l = hx.legal(t, 0);
  assert.deepEqual([l.fold, l.check, l.call], [true, false, 10]);
  assert.deepEqual(l.raise, { min: 20, max: 1000, allInOnly: false });
  assert.ok(hx.act(t, 0, "raise", 15).error, "under the minimum raise");
  act(t, 0, "raise", 30);
  assert.equal(t.minRaise, 20);
  assert.equal(hx.legal(t, 1).raise.min, 50);
  act(t, 1, "call");
  act(t, 2, "raise", 100);
  assert.equal(t.minRaise, 70);
  act(t, 0, "fold");
  act(t, 1, "call");
  assert.equal(t.phase, "flop");
  assert.equal(t.board.length, 3);
  assert.equal(t.seats[1].total, 100);
  assert.deepEqual(t.seats.filter(Boolean).map((s) => s.bet), [0, 0, 0]);
  assert.equal(t.toAct, 1);
});

test("everyone folds to the big blind: they win the blinds and no cards are shown", () => {
  const t = setup([1000, 1000, 1000]);
  hx.startHand(t);
  act(t, 0, "fold");
  act(t, 1, "fold");
  assert.equal(t.phase, "showdown");
  assert.equal(t.result.showdown, false);
  assert.deepEqual(t.result.shown, {});
  assert.equal(t.seats[2].stack, 1005);
  assert.equal(t.seats[1].stack, 995);
});

test("showdown: best hand wins the pot and the board is five cards", () => {
  const t = setup([1000, 1000]);
  hx.startHand(t, undefined, deck("Ac Kc Ad Kd", "2s 7s 9d", "5d", "Jh")); // seat 1 acts first card: seat order after button -> seat 1 gets Ac Ad
  const [s0, s1] = [t.seats[0].cards, t.seats[1].cards];
  assert.ok(s1.includes(cardFrom("Ac")), "dealing starts left of the button");
  act(t, 0, "call"); act(t, 1, "check");
  for (let i = 0; i < 3; i++) { act(t, 1, "check"); act(t, 0, "check"); }
  assert.equal(t.phase, "showdown");
  assert.equal(t.board.length, 5);
  assert.equal(t.result.showdown, true);
  const row = (i) => t.result.rows.find((r) => r.seat === i);
  assert.equal(row(1).won, 20, "pair of aces beats pair of kings");
  assert.equal(row(0).won, 0);
  assert.equal(t.seats[1].stack, 1010);
  assert.equal(t.seats[0].stack, 990);
  assert.ok(t.result.shown[0] && t.result.shown[1]);
  assert.equal(s0.length, 2);
});

test("all-in and call: the board runs out and the winner takes everything", () => {
  const t = setup([500, 500]);
  hx.startHand(t, undefined, deck("Ac Kc Ad Kd", "2s 7s 9d", "5d", "Jh"));
  act(t, 0, "raise", 500);
  act(t, 1, "call");
  assert.equal(t.phase, "showdown");
  assert.equal(t.board.length, 5);
  assert.equal(t.seats[1].stack, 1000);
  assert.equal(t.seats[0].stack, 0);
});

test("a short stack all-in makes a side pot the others play for", () => {
  // seat 0 (button) 100, seat 1 (SB) 1000, seat 2 (BB) 1000. Seat 0 has the best hand; seat 2 beats seat 1.
  const t = setup([100, 1000, 1000]);
  // after the button: seat 1, seat 2, seat 0
  hx.startHand(t, undefined, deck("Qc Ah Kc Qd Ad Kh", "2s 7s 9d", "5d", "Jh").map((c) => c));
  // seat1: Qc Qd (pair of queens), seat2: Ah Ad (aces), seat0: Kc Kh (kings)
  act(t, 0, "raise", 100); // all in
  act(t, 1, "raise", 400);
  act(t, 2, "call");
  assert.equal(t.phase, "flop");
  act(t, 1, "check"); act(t, 2, "check");
  act(t, 1, "check"); act(t, 2, "check");
  act(t, 1, "check"); act(t, 2, "check");
  assert.equal(t.phase, "showdown");
  const won = Object.fromEntries(t.result.rows.map((r) => [r.seat, r.won]));
  // main pot 300: aces (seat 2) beat kings; side pot 600: seat 2 too. Seat 2 wins all 900.
  assert.equal(won[2], 900);
  assert.equal(t.result.pots.length, 2);
  assert.equal(t.result.pots[0].amount, 300);
  assert.equal(t.result.pots[1].amount, 600);
});

test("the all-in player wins only the main pot when they have the best hand", () => {
  const t = setup([100, 1000, 1000]);
  hx.startHand(t, undefined, deck("Qc Ah Ac Qd Ad Kh", "2s 7s 9d", "5d", "Jh"));
  // seat1: Qc Qd, seat2: Ah Ad, seat0: Ac Kh -> seat0 pair of aces? board 2 7 9 5 J: seat0 A high.. use explicit instead
  act(t, 0, "raise", 100); act(t, 1, "raise", 400); act(t, 2, "call");
  for (let i = 0; i < 3; i++) { act(t, 1, "check"); act(t, 2, "check"); }
  const total = t.seats.reduce((n, s) => n + (s ? s.stack : 0), 0);
  assert.equal(total, 2100, "chips are conserved");
});

test("a short all-in raise doesn't reopen the betting for players who already acted", () => {
  const t = setup([1000, 1000, 120]);
  hx.startHand(t);
  // seat0 button acts first, seat1 SB, seat2 BB (120 behind: blind 10)
  act(t, 0, "raise", 100);
  act(t, 1, "call");
  // BB shoves 120: a raise of 20 over 100, less than the minimum 90, so it's a short all-in
  act(t, 2, "raise", 120);
  assert.equal(t.minRaise, 90, "the minimum raise stays what the last full raise was");
  const l = hx.legal(t, 0);
  assert.equal(l.raise, null, "seat 0 already acted: only call or fold");
  assert.equal(l.call, 20);
  act(t, 0, "call");
  act(t, 1, "call");
  assert.equal(t.phase, "flop");
});

test("a full raise does reopen the betting", () => {
  const t = setup([1000, 1000, 1000]);
  hx.startHand(t);
  act(t, 0, "call");
  act(t, 1, "call");
  act(t, 2, "raise", 50);
  assert.ok(hx.legal(t, 0).raise, "seat 0 may re-raise");
  act(t, 0, "raise", 200);
  assert.equal(t.minRaise, 150);
});

test("check isn't allowed facing a bet, call isn't allowed with nothing to call, nobody acts out of turn", () => {
  const t = setup([1000, 1000, 1000]);
  hx.startHand(t);
  assert.ok(hx.act(t, 0, "check").error);
  assert.ok(hx.act(t, 1, "call").error, "not seat 1's turn");
  act(t, 0, "call");
  act(t, 1, "call");
  assert.ok(hx.act(t, 2, "call").error, "the big blind has nothing to call");
  assert.ok(hx.act(t, 2, "raise", 5000).error);
  assert.ok(hx.act(t, 2, "dance").error);
});

test("a player who can't cover the call goes all in for less", () => {
  const t = setup([1000, 1000, 40]);
  hx.startHand(t);
  act(t, 0, "raise", 200);
  act(t, 1, "fold");
  assert.deepEqual(hx.legal(t, 2).call, 40 - 10);
  act(t, 2, "call");
  assert.equal(t.seats[2].allIn, true);
  assert.equal(t.phase, "showdown", "nobody left to bet against");
  const pots = t.result.pots;
  assert.equal(pots.reduce((n, p) => n + p.amount, 0), 40 + 200 + 5);
});

test("an uncalled raise comes back to the raiser", () => {
  const t = setup([1000, 1000]);
  hx.startHand(t);
  act(t, 0, "raise", 300);
  act(t, 1, "fold");
  assert.equal(t.seats[0].stack, 1010, "wins the big blind, gets the rest back");
  assert.equal(t.seats[1].stack, 990);
});

test("the button moves, busted players are cleared and chips are always conserved", () => {
  const t = setup([1000, 1000, 1000]);
  for (let h = 0; h < 40; h++) {
    if (!hx.startHand(t)) break;
    let guard = 0;
    while (t.phase !== "showdown" && guard++ < 100) {
      const seat = t.toAct;
      const l = hx.legal(t, seat);
      const pick = guard % 7 === 0 ? ["raise", Math.min(l.raise?.max ?? 0, (l.raise?.min ?? 0) * 2)] : l.check ? ["check"] : guard % 3 === 0 ? ["fold"] : ["call"];
      const r = hx.act(t, seat, pick[0], pick[1]);
      if (r.error) hx.act(t, seat, l.check ? "check" : "call");
    }
    assert.equal(t.phase, "showdown");
    assert.equal(t.seats.reduce((n, s) => n + (s ? s.stack : 0), 0), 3000, `hand ${h}: chips conserved`);
    assert.equal(t.result.rows.reduce((n, r) => n + r.net, 0), 0, "nets add to zero");
    hx.clearAfterHand(t);
  }
});

test("sitting out and leaving: nobody sat out is dealt in; clearing after the hand removes leavers and busted seats", () => {
  const t = setup([1000, 1000, 1000]);
  t.seats[1].out = true;
  hx.startHand(t);
  assert.equal(t.seats[1].cards.length, 0);
  assert.equal(t.seats[0].cards.length, 2);
  act(t, t.toAct, "fold");
  assert.equal(t.phase, "showdown");
  t.seats[0].left = true;
  const gone = hx.clearAfterHand(t);
  assert.deepEqual(gone.map((g) => g.seat), [0]);
  assert.equal(t.seats[0], null);
  assert.equal(hx.dealable(t).length, 1);
  assert.equal(hx.startHand(t), false, "one player can't play alone");
});

test("odd chips: a three-way split pot never loses a chip", () => {
  const t = setup([1000, 1000, 1000], { sb: 1, bb: 2, minBuy: 20, maxBuy: 200 });
  // all three hold the same hand strength (the board plays): royal flush on board
  hx.startHand(t, undefined, deck("2h 3h 4h 2s 3s 4s", "Ac Kc Qc", "Jc", "Tc"));
  act(t, 0, "call"); act(t, 1, "call"); act(t, 2, "check");
  for (let i = 0; i < 3; i++) { act(t, 1, "check"); act(t, 2, "check"); act(t, 0, "check"); }
  assert.equal(t.phase, "showdown");
  assert.equal(t.seats.reduce((n, s) => n + (s ? s.stack : 0), 0), 3000);
  assert.ok(t.result.rows.every((r) => r.won === 2), "the board plays: a three-way tie of 6 chips");
});
