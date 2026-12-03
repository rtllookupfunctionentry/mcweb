// Casino API: the chip wallet, table lists and leaderboards for Blackjack, Texas Hold'em and Roulette.
// The games themselves run in the table rooms (rt/tables.js); chips: server/chips.js.
import { gamesFor } from "./games.js";
import { BOARDS, GAMES, wallet } from "./chips.js";
import { TABLES } from "./casino/tables.js";
import { audit, avatarUrl, fail, json, userByName } from "./util.js";

const TOP = 50;
const SHOWN = "u.disabled = 0 AND u.banned = 0 AND u.test_of IS NULL";

/** Whether this player may open that casino game (the game library decides, like every game). */
async function mayPlay(c, game) {
  if (!GAMES.includes(game)) return false;
  return (await gamesFor(c.db, c.user.id)).some((g) => g.id === game && g.path);
}

async function board(c, game, by) {
  const spec = BOARDS[by];
  if (by === "chips") {
    const [top, mine] = await c.db.batch([
      c.db.prepare(`SELECT u.name, u.avatar, b.chips AS score FROM chip_balances b JOIN users u ON u.id = b.user_id WHERE ${SHOWN} ORDER BY b.chips DESC, b.user_id LIMIT ?`).bind(TOP),
      c.db.prepare(`SELECT b.chips AS score, (SELECT COUNT(*) FROM chip_balances o JOIN users u ON u.id = o.user_id WHERE ${SHOWN} AND (o.chips > b.chips OR (o.chips = b.chips AND o.user_id < b.user_id))) AS ahead FROM chip_balances b WHERE b.user_id = ?`).bind(c.user.id),
    ]);
    const me = mine.results[0];
    return { game, by, label: spec.label, top: top.results.map((r, i) => ({ rank: i + 1, name: r.name, avatar: avatarUrl(r.name, r.avatar), score: r.score })),
      me: me ? { rank: me.ahead + 1, score: me.score } : null };
  }
  const col = spec.col;
  const order = `s.${col} DESC, s.best_at, s.user_id`;
  const [top, mine] = await c.db.batch([
    c.db.prepare(`SELECT u.name, u.avatar, s.${col} AS score, s.best_at AS at, s.hands FROM casino_stats s JOIN users u ON u.id = s.user_id WHERE s.game = ? AND s.hands > 0 AND ${SHOWN} ORDER BY ${order} LIMIT ?`).bind(game, TOP),
    c.db.prepare(`SELECT s.${col} AS score, s.best_at AS at, s.hands, (SELECT COUNT(*) FROM casino_stats o JOIN users u ON u.id = o.user_id WHERE o.game = s.game AND o.hands > 0 AND ${SHOWN} AND (o.${col} > s.${col} OR (o.${col} = s.${col} AND (o.best_at, o.user_id) < (s.best_at, s.user_id)))) AS ahead FROM casino_stats s WHERE s.game = ? AND s.user_id = ?`).bind(game, c.user.id),
  ]);
  const me = mine.results[0];
  return { game, by, label: spec.label, top: top.results.map((r, i) => ({ rank: i + 1, name: r.name, avatar: avatarUrl(r.name, r.avatar), score: r.score, at: r.at || null, hands: r.hands })),
    me: me && me.hands > 0 ? { rank: me.ahead + 1, score: me.score, at: me.at || null, hands: me.hands } : null };
}

export const casinoRoutes = {
  async casino_wallet(c, body) {
    if (body.game && !(await mayPlay(c, String(body.game)))) return fail("You can't play that game.", 403);
    return json({ wallet: await wallet(c.db, c.user.id, c.now) });
  },

  /** The tables of a game and how many people are seated at each. */
  async casino_tables(c, body) {
    const game = String(body.game || "");
    if (!(await mayPlay(c, game))) return fail("You can't play that game.", 403);
    const hub = c.env.RT.get(c.env.RT.idFromName("hub"));
    const tables = await Promise.all(TABLES[game].map(async (t) => {
      let seated = null;
      try { seated = (await (await hub.fetch(`https://hub/table/${game}/${t.n}/info`)).json()).seated; } catch { /* the room is asleep or new */ }
      return { ...t, seated };
    }));
    return json({ game, tables, wallet: await wallet(c.db, c.user.id, c.now) });
  },

  async casino_board(c, body) {
    const game = String(body.game || "");
    const by = Object.hasOwn(BOARDS, body.by) ? body.by : "net";
    if (!(await mayPlay(c, game))) return fail("You can't play that game.", 403);
    return json(await board(c, game, by));
  },
};

export const CASINO_GAMES = new Set(GAMES);

/** An admin takes a player's results off a casino board (admin.js checks the grant). */
export async function removeCasino(c, body) {
  const game = String(body.game || "");
  const player = await userByName(c.db, body.name);
  if (!player) return fail("No one has that username.", 404);
  const row = await c.db.prepare("DELETE FROM casino_stats WHERE game = ? AND user_id = ? RETURNING net").bind(game, player.id).first();
  if (!row) return fail("They have no result on that board.", 404);
  await audit(c, "admin.casino_remove", "user", player.id, { game, net: row.net });
  return json(await board(c, game, "net"));
}
