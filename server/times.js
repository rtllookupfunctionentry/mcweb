// Leaderboards: high scores (Cookie Clicker, the Angry Birds Collection) and fastest times.
// Fastest-times leaderboards. A game page reports a finished run's time; each
// player keeps their best. The name on the board is always the account's
// username (players can't pick one). Times come from the player's own browser,
// so an admin with the "leaderboards" grant can take a bad entry off.
import { gamesFor } from "./games.js";
import { unlock } from "./stats.js";
import { CASINO_GAMES, removeCasino } from "./casino.js";
import { audit, avatarUrl, fail, int, json, userByName } from "./util.js";

// Which games have a board, and the shortest run each accepts.
const TIMED = { gettingoverit: 30_000 };
const MAX_MS = 1000 * 3_600_000;
const TOP = 50;
// Achievements a number of finished runs earns: [runs, id].
const RUN_ACH = { gettingoverit: [[1, "ASCENDED_ONCE"], [2, "ASCENDED_TWICE"], [50, "ASCENDED_LOTS"]] };

async function cookieBoard(c) {
  const [top, mine] = await c.db.batch([
    c.db.prepare("SELECT u.name, u.avatar, t.cookies FROM best_cookie_totals t JOIN users u ON u.id = t.user_id "
      + "WHERE u.disabled = 0 AND u.banned = 0 AND u.test_of IS NULL ORDER BY t.cookies DESC, t.achieved, t.user_id LIMIT ?").bind(TOP),
    c.db.prepare("SELECT t.cookies, (SELECT COUNT(*) FROM best_cookie_totals o JOIN users u ON u.id = o.user_id "
      + "WHERE u.disabled = 0 AND u.banned = 0 AND u.test_of IS NULL AND (o.cookies > t.cookies OR (o.cookies = t.cookies "
      + "AND (o.achieved, o.user_id) < (t.achieved, t.user_id)))) AS ahead "
      + "FROM best_cookie_totals t WHERE t.user_id = ?").bind(c.user.id),
  ]);
  const me = mine.results[0];
  return { top: top.results.map((r, i) => ({ rank: i + 1, name: r.name, avatar: avatarUrl(r.name, r.avatar), cookies: r.cookies })),
    me: me ? { rank: me.ahead + 1, cookies: me.cookies } : null };
}

async function cookieAccess(c) {
  return (await gamesFor(c.db, c.user.id)).some((game) => game.id === "cookieclicker" && game.path);
}

// The Angry Birds Collection's boards: each player's best total, and the most each
// accepts (well above every level at its best; Bad Piggies counts stars).
const SCORED = {
  angrybirds: 200_000_000, angrybirdsspace: 200_000_000, angrybirdsstarwars: 200_000_000,
  angrybirdsstarwars2: 200_000_000, angrybirdsgo: 2_000_000_000, badpiggies: 3000,
};

async function scoreBoard(c, game) {
  const shown = "u.disabled = 0 AND u.banned = 0 AND u.test_of IS NULL";
  const [top, mine] = await c.db.batch([
    c.db.prepare("SELECT u.name, u.avatar, t.score, t.achieved FROM best_scores t JOIN users u ON u.id = t.user_id "
      + `WHERE t.game = ? AND ${shown} ORDER BY t.score DESC, t.achieved, t.user_id LIMIT ?`).bind(game, TOP),
    c.db.prepare("SELECT t.score, t.achieved, (SELECT COUNT(*) FROM best_scores o JOIN users u ON u.id = o.user_id "
      + `WHERE o.game = t.game AND ${shown} AND (o.score > t.score OR (o.score = t.score `
      + "AND (o.achieved, o.user_id) < (t.achieved, t.user_id)))) AS ahead FROM best_scores t WHERE t.game = ? AND t.user_id = ?").bind(game, c.user.id),
  ]);
  const me = mine.results[0];
  return {
    game,
    top: top.results.map((r, i) => ({ rank: i + 1, name: r.name, avatar: avatarUrl(r.name, r.avatar), score: r.score, at: r.achieved })),
    me: me ? { rank: me.ahead + 1, score: me.score, at: me.achieved } : null,
  };
}

async function scoredGame(c, body) {
  const game = String(body.game || "");
  if (!Object.hasOwn(SCORED, game)) return { error: fail("That game has no leaderboard.", 404) };
  const games = await gamesFor(c.db, c.user.id);
  if (!games.some((g) => g.id === game && g.path)) return { error: fail("You can't play that game.", 403) };
  return { game };
}

async function board(c, game) {
  const { db, user } = c;
  const [top, mine] = await db.batch([
    db.prepare("SELECT u.name, u.avatar, t.best_ms, t.achieved, t.runs FROM best_times t JOIN users u ON u.id = t.user_id "
      + "WHERE t.game = ? AND u.disabled = 0 AND u.banned = 0 AND u.test_of IS NULL ORDER BY t.best_ms, t.achieved LIMIT ?").bind(game, TOP),
    db.prepare("SELECT t.best_ms, t.achieved, t.runs, t.last_ms, (SELECT COUNT(*) FROM best_times o JOIN users u ON u.id = o.user_id "
      + "WHERE o.game = t.game AND u.disabled = 0 AND u.banned = 0 AND u.test_of IS NULL AND (o.best_ms < t.best_ms OR (o.best_ms = t.best_ms AND o.achieved < t.achieved))) AS ahead "
      + "FROM best_times t WHERE t.game = ? AND t.user_id = ?").bind(game, user.id),
  ]);
  const me = mine.results[0];
  return {
    game,
    top: top.results.map((r, i) => ({ rank: i + 1, name: r.name, avatar: avatarUrl(r.name, r.avatar), ms: r.best_ms, at: r.achieved, runs: r.runs })),
    me: me ? { rank: me.ahead + 1, ms: me.best_ms, at: me.achieved, runs: me.runs, lastMs: me.last_ms } : null,
  };
}

async function timedGame(c, body) {
  const game = String(body.game || "");
  if (!(game in TIMED)) return { error: fail("That game has no leaderboard.", 404) };
  const games = await gamesFor(c.db, c.user.id);
  if (!games.some((g) => g.id === game && g.path)) return { error: fail("You can't play that game.", 403) };
  return { game };
}

export const timeRoutes = {
  async cookies_board(c) {
    return await cookieAccess(c) ? json(await cookieBoard(c)) : fail("You can't play that game.", 403);
  },

  async cookies_submit(c, body) {
    if (!await cookieAccess(c)) return fail("You can't play that game.", 403);
    const { cookies } = body;
    if (!Number.isFinite(cookies) || !Number.isInteger(cookies) || cookies < 1) return fail("Invalid cookie count.");
    await c.db.prepare("INSERT INTO best_cookie_totals (user_id, cookies, achieved) VALUES (?, ?, ?) "
      + "ON CONFLICT (user_id) DO UPDATE SET cookies = excluded.cookies, achieved = excluded.achieved "
      + "WHERE excluded.cookies > best_cookie_totals.cookies").bind(c.user.id, cookies, c.now).run();
    return json(await cookieBoard(c));
  },

  async scores_board(c, body) {
    const { game, error } = await scoredGame(c, body);
    return error || json(await scoreBoard(c, game));
  },

  async scores_submit(c, body) {
    const { game, error } = await scoredGame(c, body);
    if (error) return error;
    const { score } = body;
    if (!Number.isInteger(score) || score < 1 || score > SCORED[game]) return fail("That score can't be right.");
    await c.db.prepare("INSERT INTO best_scores (game, user_id, score, achieved) VALUES (?, ?, ?, ?) "
      + "ON CONFLICT (game, user_id) DO UPDATE SET score = excluded.score, achieved = excluded.achieved "
      + "WHERE excluded.score > best_scores.score").bind(game, c.user.id, score, c.now).run();
    return json(await scoreBoard(c, game));
  },

  async times_board(c, body) {
    const { game, error } = await timedGame(c, body);
    return error || json(await board(c, game));
  },

  async times_submit(c, body) {
    const { game, error } = await timedGame(c, body);
    if (error) return error;
    const ms = Math.round(Number(body.ms));
    if (!Number.isFinite(ms) || ms < TIMED[game] || ms > MAX_MS) return fail("That time can't be right.");
    const { db, user, now } = c;
    // One finished run per 20 s at most; a repeat (a second tab, a retry) only refreshes the board.
    await db.prepare("INSERT INTO best_times (game, user_id, best_ms, achieved, runs, last_ms, updated) VALUES (?, ?, ?, ?, 1, ?, ?) "
      + "ON CONFLICT (game, user_id) DO UPDATE SET "
      + "achieved = CASE WHEN excluded.best_ms < best_ms THEN excluded.achieved ELSE achieved END, "
      + "best_ms = MIN(best_ms, excluded.best_ms), runs = runs + 1, last_ms = excluded.last_ms, updated = excluded.updated "
      + "WHERE updated < excluded.updated - 20000").bind(game, user.id, ms, now, ms, now).run();
    const runs = (await db.prepare("SELECT runs FROM best_times WHERE game = ? AND user_id = ?").bind(game, user.id).first())?.runs || 0;
    const earned = (RUN_ACH[game] || []).filter(([n]) => runs >= n).map(([, id]) => id);
    const ach = earned.length ? await unlock(c, game, earned) : null;
    return json({ ...(await board(c, game)), ach });
  },
};

/** An admin takes a player's time off a board (admin.js checks the grant). */
export async function removeTime(c, body) {
  const game = String(body.game || "");
  if (CASINO_GAMES.has(game)) return removeCasino(c, body);
  if (game === "cookieclicker") {
    const player = await userByName(c.db, body.name);
    if (!player) return fail("No one has that username.", 404);
    const result = await c.db.prepare("DELETE FROM best_cookie_totals WHERE user_id = ?").bind(player.id).run();
    if (!result.meta?.changes) return fail("They have no score on that board.", 404);
    await audit(c, "admin.cookies_remove", "user", player.id, {});
    return json(await cookieBoard(c));
  }
  if (Object.hasOwn(SCORED, game)) {
    const player = await userByName(c.db, body.name);
    if (!player) return fail("No one has that username.", 404);
    const row = await c.db.prepare("DELETE FROM best_scores WHERE game = ? AND user_id = ? RETURNING score").bind(game, player.id).first();
    if (!row) return fail("They have no score on that board.", 404);
    await audit(c, "admin.score_remove", "user", player.id, { game, score: int(row.score) });
    return json(await scoreBoard(c, game));
  }
  if (!(game in TIMED)) return fail("That game has no leaderboard.", 404);
  const t = await userByName(c.db, body.name);
  if (!t) return fail("No one has that username.", 404);
  const row = await c.db.prepare("SELECT best_ms FROM best_times WHERE game = ? AND user_id = ?").bind(game, t.id).first();
  if (!row) return fail("They have no time on that board.", 404);
  await c.db.prepare("DELETE FROM best_times WHERE game = ? AND user_id = ?").bind(game, t.id).run();
  await audit(c, "admin.time_remove", "user", t.id, { game, ms: int(row.best_ms) });
  return json(await board(c, game));
}
