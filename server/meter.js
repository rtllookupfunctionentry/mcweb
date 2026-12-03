// Who uses the site how much, for the Usage page's player list: each signed-in
// player's requests to the site's server and the database rows they read and
// write, per UTC day (table usage_daily). Cloudflare's own numbers are for the
// whole account and can't say who used what. The live connection's messages
// are counted by the hub (rt/usage.js).
//
// Counts collect in this server instance's memory and go to D1 in one batch at
// most every 20 s, so counting costs almost nothing. An instance that's shut
// down before its next batch loses those few seconds: these are close estimates.
import { DAY } from "./util.js";

// (2 minutes: these counts were the site's most frequent database write)
const FLUSH_MS = 120_000;
const pending = new Map(); // "day|uid" -> { day, uid, requests, read, written }
let lastFlush = 0;

export const isoDay = (t) => new Date(t).toISOString().slice(0, 10);

/**
 * The D1 binding, adding up the rows each query reads and writes into `tally`
 * ({ read, written }). first() runs as all(), since only all(), run() and
 * batch() report rows; it answers the same.
 */
export function meteredDb(db, tally) {
  const add = (meta) => {
    tally.read += Number(meta?.rows_read) || 0;
    tally.written += Number(meta?.rows_written) || 0;
  };
  const wrap = (stmt) => ({
    stmt,
    bind: (...args) => wrap(stmt.bind(...args)),
    all: async () => { const r = await stmt.all(); add(r.meta); return r; },
    run: async () => { const r = await stmt.run(); add(r.meta); return r; },
    first: async (col) => {
      const r = await stmt.all();
      add(r.meta);
      const row = r.results?.[0];
      return row == null ? null : col == null ? row : row[col] ?? null;
    },
    raw: (...args) => stmt.raw(...args),
  });
  return {
    prepare: (sql) => wrap(db.prepare(sql)),
    batch: async (list) => {
      const out = await db.batch(list.map((s) => s.stmt || s));
      for (const r of out) add(r.meta);
      return out;
    },
    exec: (sql) => db.exec(sql),
  };
}

/** Counts one request by `uid` with the rows it used; returns a promise to hand to waitUntil when a batch is due, else null. */
export function meter(db, uid, now, tally) {
  if (!uid || !db) return null;
  const day = isoDay(now), key = `${day}|${uid}`;
  const p = pending.get(key) || { day, uid, requests: 0, read: 0, written: 0 };
  p.requests++;
  p.read += tally?.read || 0;
  p.written += tally?.written || 0;
  pending.set(key, p);
  if (now - lastFlush < FLUSH_MS) return null;
  lastFlush = now;
  const rows = [...pending.values()];
  pending.clear();
  return db.batch(rows.map((r) => db.prepare(
    "INSERT INTO usage_daily (day, user_id, requests, rows_read, rows_written) VALUES (?, ?, ?, ?, ?) "
    + "ON CONFLICT (day, user_id) DO UPDATE SET requests = requests + excluded.requests, rows_read = rows_read + excluded.rows_read, rows_written = rows_written + excluded.rows_written",
  ).bind(r.day, r.uid, r.requests, r.read, r.written))).catch((e) => console.error("usage counts not saved", e?.message || e));
}

/** Each player's counts per day from `from` (an ISO day) on, oldest first. */
export async function playerDays(db, from) {
  return (await db.prepare("SELECT day, user_id, requests, rows_read, rows_written FROM usage_daily WHERE day >= ? ORDER BY day").bind(from).all()).results;
}

/** The first day anything was counted, or null. */
export const countingSince = async (db) => (await db.prepare("SELECT MIN(day) AS d FROM usage_daily").first())?.d || null;

/** Drops days older than the two cycles the page can show (run now and then). */
// (and the Usage page's play time per day: Most hours reads the last 30)
export const pruneUsage = (db, now) => db.batch([db.prepare("DELETE FROM usage_daily WHERE day < ?").bind(isoDay(now - 70 * DAY)),
  db.prepare("DELETE FROM play_daily WHERE day < ?").bind(isoDay(now - 70 * DAY))]);
