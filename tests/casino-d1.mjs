// A tiny D1 look-alike over node:sqlite, with migrate-60 applied, for the casino tests.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function testDb() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE games (id TEXT PRIMARY KEY, name TEXT NOT NULL, tagline TEXT NOT NULL DEFAULT '', path TEXT, art TEXT,
      state TEXT NOT NULL DEFAULT 'live', open_to_all INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, tag TEXT);
    CREATE TABLE achievements (game TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, descr TEXT NOT NULL DEFAULT '', icon TEXT, hidden INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, id));
    CREATE TABLE unlocks (user_id INTEGER NOT NULL, game TEXT NOT NULL, ach TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, game, ach));
    CREATE TABLE play_stats (user_id INTEGER NOT NULL, game TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL, total_ms INTEGER NOT NULL DEFAULT 0, launches INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (user_id, game));
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, avatar TEXT, disabled INTEGER DEFAULT 0, banned INTEGER DEFAULT 0, test_of INTEGER);
  `);
  sql.exec(readFileSync(new URL("../friends/migrate-60.sql", import.meta.url), "utf8"));
  const stmt = (text, args = []) => ({
    bind: (...a) => stmt(text, a),
    async run() { const r = sql.prepare(text).run(...args); return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    async first() { return sql.prepare(text).get(...args) ?? null; },
    async all() { const rows = sql.prepare(text).all(...args); return { results: rows, meta: { changes: 0 } }; },
    _exec() {
      if (/^\s*(select|with)/i.test(text)) return { results: sql.prepare(text).all(...args), meta: { changes: 0 } };
      const r = sql.prepare(text).run(...args);
      return { results: [], meta: { changes: Number(r.changes) } };
    },
  });
  return {
    raw: sql,
    prepare: (text) => stmt(text),
    async batch(list) {
      sql.exec("BEGIN");
      try { const out = list.map((s) => s._exec()); sql.exec("COMMIT"); return out; } catch (e) { sql.exec("ROLLBACK"); throw e; }
    },
  };
}
