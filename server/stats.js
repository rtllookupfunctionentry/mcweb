// Play time and achievements. Play time comes from the presence heartbeat
// (social.js sync); achievements are reported by the game pages, which read
// them from each game's own saves in the player's browser. Rarity works like
// Steam's: the share of everyone who has launched the game that unlocked it.
import { presence } from "./social.js";
import { avatarUrl, fail, json, limit, text, userByName } from "./util.js";

const MAX_REPORT = 300;
const FEED_DAYS = 30;
const FEED_MAX = 80;

const pct = (n, players) => (players ? Math.min(100, Math.round((n / players) * 1000) / 10) : 0);
// The rarity the grades go by ("rp"; "% of players" stays the real share): the real share
// blended with a guess worth RP_WEIGHT players, so a game few people have played yet doesn't
// make an easy achievement Gold just because nobody did it so far. The guess: Minecraft's own
// frame (task, goal, challenge), else a middling share. With more players the real share wins.
const RP_WEIGHT = 25;
const RP_GUESS = { "mc:task": 60, "mc:goal": 30, "mc:challenge": 8 };
const rp = (n, players, icon) => Math.round(((n + (RP_WEIGHT * (RP_GUESS[icon] ?? 35)) / 100) / (players + RP_WEIGHT)) * 1000) / 10;

// Every achievement of a game with how rare it is, in the game's own order:
// the queries, which each route puts in its own batch (one round trip, not
// two), and achFrom reading their results.
const achSteps = (db, game) => [
  db.prepare("SELECT id, name, descr, icon, hidden FROM achievements WHERE game = ? ORDER BY sort, id").bind(game),
  db.prepare("SELECT ach, COUNT(*) AS n FROM unlocks WHERE game = ? GROUP BY ach").bind(game),
  db.prepare("SELECT COUNT(*) AS n FROM play_stats WHERE game = ?").bind(game),
];
function achFrom([defs, counts, players]) {
  const p = players.results[0]?.n || 0;
  const by = new Map(counts.results.map((r) => [r.ach, r.n]));
  return { players: p, list: defs.results.map((a) => ({ ...a, hidden: !!a.hidden, pct: pct(by.get(a.id) || 0, p), rp: rp(by.get(a.id) || 0, p, a.icon) })) };
}

/**
 * Rarity of achievements across games, for feeds and profiles: the two
 * queries for the games a subquery picks (`games`: SQL giving one game per
 * row, `args` its values), so they go in the same batch as the rows they're
 * for instead of a second round trip after them. rarityFrom gives
 * "game\u0000id" -> pct.
 */
const raritySteps = (db, games, args) => [
  db.prepare(`SELECT game, ach, COUNT(*) AS n FROM unlocks WHERE game IN (${games}) GROUP BY game, ach`).bind(...args),
  db.prepare(`SELECT game, COUNT(*) AS n FROM play_stats WHERE game IN (${games}) GROUP BY game`).bind(...args),
];
function rarityFrom([counts, players]) {
  const p = new Map(players.results.map((r) => [r.game, r.n]));
  return new Map(counts.results.map((r) => [`${r.game}\u0000${r.ach}`, { n: r.n, p: p.get(r.game) || 0 }]));
}

const achOut = (r, rare) => {
  const c = rare.get(`${r.game}\u0000${r.ach}`) || { n: 0, p: 0 };
  return { game: r.game, id: r.ach, name: r.name, descr: r.descr, icon: r.icon || null, pct: pct(c.n, c.p), rp: rp(c.n, c.p, r.icon), at: r.at };
};

/** Unlocks achievements for the signed-in player; returns the new ones with their rarity. */
export async function unlock(c, game, ids) {
  const { db, user, now } = c;
  const want = [...new Set(ids.map((x) => text(x, 80)).filter(Boolean))].slice(0, MAX_REPORT);
  if (!want.length) return { fresh: [], first: false };
  const [known, had] = await db.batch([
    db.prepare("SELECT id FROM achievements WHERE game = ? AND id IN (SELECT value FROM json_each(?))").bind(game, JSON.stringify(want)),
    db.prepare("SELECT ach FROM unlocks WHERE user_id = ? AND game = ?").bind(user.id, game),
  ]);
  const have = new Set(had.results.map((r) => r.ach));
  const accepted = known.results.map((r) => r.id);
  const fresh = accepted.filter((id) => !have.has(id));
  if (!fresh.length) return { fresh: [], first: false, accepted };
  // A player with unlocks but no launch yet (saves read before the game ran here) still counts as a player.
  // The new rarities are read in the same batch, after the writes.
  const done = await db.batch([
    db.prepare("INSERT OR IGNORE INTO play_stats (user_id, game, first, last, total_ms, launches) VALUES (?, ?, ?, ?, 0, 0)").bind(user.id, game, now, now),
    ...fresh.map((id) => db.prepare("INSERT OR IGNORE INTO unlocks (user_id, game, ach, at) VALUES (?, ?, ?, ?)").bind(user.id, game, id, now)),
    ...achSteps(db, game),
  ]);
  const all = achFrom(done.slice(-3));
  const set = new Set(fresh);
  return {
    // The first report for a game is usually old progress read from saves: pages show one summary, not a pop-up each.
    first: have.size === 0 && fresh.length > 1,
    accepted,
    total: all.list.length,
    mine: have.size + fresh.length,
    fresh: all.list.filter((a) => set.has(a.id)).map((a) => ({ id: a.id, name: a.name, descr: a.descr, icon: a.icon, pct: a.pct, rp: a.rp })),
  };
}

/**
 * A player's games, play time and achievement progress, for profiles: the
 * queries (the rarity ones included), which go in the profile route's single
 * batch, and profileFrom reading their results.
 */
export const profileSteps = (db, userId) => [
  db.prepare("SELECT p.game, p.first, p.last, p.total_ms, p.launches FROM play_stats p JOIN games g ON g.id = p.game WHERE p.user_id = ? ORDER BY p.last DESC").bind(userId),
  db.prepare("SELECT game, COUNT(*) AS n FROM unlocks WHERE user_id = ? GROUP BY game").bind(userId),
  db.prepare("SELECT u.game, u.ach, u.at, a.name, a.descr, a.icon FROM unlocks u JOIN achievements a ON a.game = u.game AND a.id = u.ach WHERE u.user_id = ? ORDER BY u.at DESC").bind(userId),
  // (only this player's games: counting every game's achievements read all 1,700 each time)
  db.prepare("SELECT game, COUNT(*) AS n FROM achievements WHERE game IN (SELECT game FROM play_stats WHERE user_id = ?) GROUP BY game").bind(userId),
  ...raritySteps(db, "SELECT DISTINCT game FROM unlocks WHERE user_id = ?", [userId]),
];
export function profileFrom([games, counts, recent, totals, ...rarity]) {
  const mine = new Map(counts.results.map((r) => [r.game, r.n]));
  const of = new Map(totals.results.map((r) => [r.game, r.n]));
  const rare = rarityFrom(rarity);
  const all = recent.results.map((r) => achOut(r, rare));
  return {
    games: games.results.map((g) => ({ game: g.game, first: g.first, last: g.last, ms: g.total_ms, launches: g.launches, ach: mine.get(g.game) || 0, achTotal: of.get(g.game) || 0 })),
    achCount: all.length,
    // (every unlock counted by rarity tier, and the games with every achievement: the trophy grades, level and points, achievements.js summary)
    tiers: all.reduce((t, a) => { t[a.rp <= 5 ? "ultra" : a.rp <= 15 ? "rare" : a.rp <= 40 ? "uncommon" : "common"]++; return t; }, { ultra: 0, rare: 0, uncommon: 0, common: 0 }),
    completed: games.results.filter((g) => (of.get(g.game) || 0) > 0 && (mine.get(g.game) || 0) >= of.get(g.game)).length,
    recentAch: all.slice(0, 8),
    rarest: [...all].sort((a, b) => a.rp - b.rp || b.at - a.at).slice(0, 6),
  };
}

// Games whose achievements are another game's: Minecraft: Horizon's are Minecraft's, so
// one set unlocks from either edition (web/social/achievements.js files them there too).
const ACH_OF = { horizon: "minecraft" };
const achGame = (game) => ACH_OF[game] || game;

export const statRoutes = {
  /** My play time per game, for the library list and "recently played". */
  async play_stats(c) {
    const rows = (await c.db.prepare("SELECT game, first, last, total_ms, launches, activity FROM play_stats WHERE user_id = ? ORDER BY last DESC").bind(c.user.id).all()).results;
    return json({ games: rows.map((r) => ({ game: r.game, first: r.first, last: r.last, ms: r.total_ms, launches: r.launches, activity: r.activity || null })) });
  },

  /** One game's page: my time, friends who've played it, and its achievements. */
  async game_stats(c, body) {
    const { db, user } = c;
    const game = text(body.game, 32);
    // (the game's achievements and their rarity come in the same batch: one round trip)
    const [mine, friends, unlocked, ...achRows] = await db.batch([
      db.prepare("SELECT first, last, total_ms, launches, activity FROM play_stats WHERE user_id = ? AND game = ?").bind(user.id, game),
      db.prepare("SELECT u.*, p.total_ms, p.last AS played FROM friends f JOIN play_stats p ON p.user_id = f.b AND p.game = ? JOIN users u ON u.id = f.b "
        + "WHERE f.a = ? AND u.disabled = 0 AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.a = f.a AND b.b = f.b) OR (b.a = f.b AND b.b = f.a)) ORDER BY p.total_ms DESC LIMIT 200").bind(game, user.id),
      db.prepare("SELECT ach, at FROM unlocks WHERE user_id = ? AND game = ?").bind(user.id, achGame(game)),
      ...achSteps(db, achGame(game)),
    ]);
    const ach = achFrom(achRows);
    const at = new Map(unlocked.results.map((r) => [r.ach, r.at]));
    const m = mine.results[0];
    return json({
      me: m ? { first: m.first, last: m.last, ms: m.total_ms, launches: m.launches, activity: m.activity || null } : null,
      friends: friends.results.map((u) => ({ ...presence(u, c.now), ms: u.total_ms, played: u.played })),
      players: ach.players,
      achievements: ach.list.map((a) => ({ ...a, at: at.get(a.id) || null })),
    });
  },

  /** A game page reports achievements it found in the player's saves. */
  async ach_report(c, body) {
    const game = text(body.game, 32);
    if (!(await c.db.prepare("SELECT 1 FROM games WHERE id = ?").bind(game).first())) return fail("No such game.", 404);
    if (!Array.isArray(body.ids)) return fail("Send a list of achievements.");
    return json(await unlock(c, game, body.ids));
  },

  /** Friends' recent achievements and first plays (and mine), newest first. */
  async feed(c) {
    const { db, user, now } = c;
    const since = now - FEED_DAYS * 86_400_000;
    // The rarities go in the same batch, for every game with an unlock in the feed's window (one round trip).
    const [ach, plays, ...rarity] = await db.batch([
      db.prepare("SELECT u.game, u.ach, u.at, a.name, a.descr, a.icon, x.name AS who, x.avatar FROM unlocks u "
        + "JOIN achievements a ON a.game = u.game AND a.id = u.ach JOIN users x ON x.id = u.user_id "
        + "WHERE u.at > ? AND (u.user_id = ? OR u.user_id IN (SELECT b FROM friends WHERE a = ?)) ORDER BY u.at DESC LIMIT ?").bind(since, user.id, user.id, FEED_MAX * 3),
      db.prepare("SELECT p.game, p.first, x.name AS who, x.avatar FROM play_stats p JOIN users x ON x.id = p.user_id "
        + "WHERE p.launches > 0 AND p.first > ? AND (p.user_id = ? OR p.user_id IN (SELECT b FROM friends WHERE a = ?)) ORDER BY p.first DESC LIMIT ?").bind(since, user.id, user.id, FEED_MAX),
      ...raritySteps(db, "SELECT DISTINCT game FROM unlocks WHERE at > ? AND (user_id = ? OR user_id IN (SELECT b FROM friends WHERE a = ?))", [since, user.id, user.id]),
    ]);
    const rare = rarityFrom(rarity);
    // One player's burst of unlocks in one game (old saves read at once) becomes one item.
    const items = [];
    for (const r of ach.results) {
      const last = items[items.length - 1];
      const a = achOut(r, rare);
      if (last?.kind === "ach" && last.who === r.who && last.game === r.game && last.at - r.at < 120_000) last.list.push(a);
      else items.push({ kind: "ach", who: r.who, avatar: avatarUrl(r.who, r.avatar), game: r.game, at: r.at, list: [a] });
    }
    for (const p of plays.results) items.push({ kind: "play", who: p.who, avatar: avatarUrl(p.who, p.avatar), game: p.game, at: p.first });
    items.sort((a, b) => b.at - a.at);
    return json({ items: items.slice(0, FEED_MAX) });
  },

  /** Another player's achievements in one game, beside mine (the profile's compare view). */
  async ach_compare(c, body) {
    const { db, user } = c;
    const other = await userByName(db, body.name);
    if (!other || other.disabled) return fail("No one has that username.", 404);
    const game = text(body.game, 32);
    const [theirs, mine, ...achRows] = await db.batch([
      db.prepare("SELECT ach, at FROM unlocks WHERE user_id = ? AND game = ?").bind(other.id, achGame(game)),
      db.prepare("SELECT ach, at FROM unlocks WHERE user_id = ? AND game = ?").bind(user.id, achGame(game)),
      ...achSteps(db, achGame(game)),
    ]);
    const ach = achFrom(achRows);
    const t = new Map(theirs.results.map((r) => [r.ach, r.at]));
    const m = new Map(mine.results.map((r) => [r.ach, r.at]));
    return json({ players: ach.players, achievements: ach.list.map((a) => ({ ...a, theirs: t.get(a.id) || null, mine: m.get(a.id) || null })) });
  },

  /**
   * How a game's start-up went on a player's device (the .NET games' frames send it
   * when a step is slow, when it fails, and when the game is up): which step, how
   * long, the device, the last console lines. Read with wrangler, to find start-ups
   * that hang on devices nobody here has. Kept small: the newest 40 per player.
   */
  async boot_report(c, body) {
    const { db, user, now } = c;
    const game = text(body.game, 32);
    // (horizon: crashes too: the frame's last heartbeat, web/games/horizon/horizon.js)
    // (launcher: the launcher page itself, when it sticks on its loading outline or breaks: launcher.js reportProblem)
    if (!["stardew", "terraria", "horizon", "launcher"].includes(game)) return fail("Unknown game.", 400);
    if (!(await limit(c, `boot:${user.id}`, 30, 3_600_000))) return json({ ok: false });
    const info = JSON.stringify(body.report ?? null).slice(0, 12000);
    await db.batch([
      db.prepare("INSERT INTO boot_reports (user_id, game, at, kind, step, info) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(user.id, game, now, text(body.report?.kind, 16), text(body.report?.step, 80), info),
      db.prepare("DELETE FROM boot_reports WHERE user_id = ? AND id NOT IN (SELECT id FROM boot_reports WHERE user_id = ? ORDER BY id DESC LIMIT 40)")
        .bind(user.id, user.id),
    ]);
    return json({ ok: true });
  },
};
