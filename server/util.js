// Shared helpers for the launcher API (Pages Functions on D1).

export const DAY = 86_400_000;
export const NAME_RE = /^[A-Za-z0-9_]{3,16}$/;
// An admin can rename an account to anything, any length (the user, 2026-11-15).
// Minecraft only takes 3-16 letters, numbers or _, so a name outside that plays
// under one made from it: its letters/numbers/_ plus "_<id>" (unique), 16 at most.
// Pages get it as me.gameName (boot and sync).

// Display names (friends/migrate-33): anyone sets their own (social.js display_name)
// and it shows instead of the username across the site; the username stays the
// same and is what sign-in, friends and games still use. Any characters, 32 at most
// (invisible/direction-flipping ones become spaces). Pages get {lowercase name: shown}.
/**
 * @mentions in a message: at each "@", the longest of these usernames written
 * right after it (any case). Usernames can have spaces and any characters
 * (admin renames), so this matches known names instead of a pattern.
 * (simple: also take an unknown 3-16 letters/numbers/_ name; a copy is in web/social/ui.js)
 */
export const findMentions = (text, names, simple = false) => {
  const out = [];
  const body = String(text || "");
  if (!body.includes("@")) return out;
  const low = body.toLowerCase();
  const word = /[A-Za-z0-9_]/;
  const list = [...new Set(names.filter(Boolean))].map((n) => [n, n.toLowerCase()]).sort((a, b) => b[1].length - a[1].length);
  for (let i = low.indexOf("@"); i >= 0; i = low.indexOf("@", i + 1)) {
    if (i > 0 && word.test(body[i - 1])) continue; // (an email address, not a mention)
    let hit = null;
    for (const [n, l] of list) {
      if (!low.startsWith(l, i + 1)) continue;
      const after = body[i + 1 + l.length];
      if (after && word.test(after) && word.test(l[l.length - 1])) continue; // "@Bob" isn't in "@Bobby"
      hit = { at: i, len: l.length + 1, name: n };
      break;
    }
    if (!hit && simple) { const m = /^[A-Za-z0-9_]{3,16}\b/.exec(body.slice(i + 1)); if (m) hit = { at: i, len: m[0].length + 1, name: m[0] }; }
    if (hit) { out.push(hit); i += hit.len - 1; }
  }
  return out;
};

export const DISPLAY_MAX = 32;
export const cleanDisplay = (v) => [...String(v ?? "").replace(/[\x00-\x1f\x7f-\x9f​‌‎‏‪-‮⁠-⁤⁦-⁯﻿￹-￻]/g, " ")
  .replace(/\s+/g, " ").trim()].slice(0, DISPLAY_MAX).join("").trim() || null;
export const displayNamesStep = (db) => db.prepare("SELECT name, display_name FROM users WHERE display_name IS NOT NULL");
export const displayNamesFrom = (rows) => Object.fromEntries(rows.map((r) => [r.name.toLowerCase(), r.display_name]));
export const gameName = (user) => {
  const name = String(user?.name || "");
  if (NAME_RE.test(name)) return name;
  const tail = `_${user?.id ?? 0}`;
  return `${name.replace(/[^A-Za-z0-9_]/g, "").slice(0, 16 - tail.length) || "P"}${tail}`.padEnd(3, "_");
};
export const PW_ITERATIONS = 20_000;
export const HEAD_ADMIN_ID = 1;

export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
});
export const fail = (message, status = 400, extra = {}) => json({ error: message, ...extra }, status);

// A profile picture goes out as a short link (GET /api/av/<name>/<tag>, index.js)
// instead of the picture itself, so friend lists, messages and feeds stay small
// and each browser downloads a picture once. The tag comes from the picture, so
// the link changes when the picture does and can't be guessed without it.
const avatarTags = new Map();
export function avatarTag(data) {
  const mid = data.length >> 1;
  const memo = `${data.length}:${data.slice(mid, mid + 40)}:${data.slice(-40)}`;
  let tag = avatarTags.get(memo);
  if (tag) return tag;
  // cyrb53, twice with different seeds: 106 bits, fast on large strings.
  const hash = (seed) => {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < data.length; i++) {
      const ch = data.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0").slice(-6) + (h1 >>> 0).toString(16).padStart(8, "0");
  };
  tag = hash(1) + hash(2);
  if (avatarTags.size > 2000) avatarTags.clear();
  avatarTags.set(memo, tag);
  return tag;
}
export const avatarUrl = (name, data) => (!data ? null : data.startsWith("data:") && NAME_RE.test(name || "") ? `/api/av/${name}/${avatarTag(data)}` : data);

export const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const sha256 = async (text) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
export const randomKey = () => hex(crypto.getRandomValues(new Uint8Array(32)));

export async function pwHash(password, salt) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: PW_ITERATIONS }, base, 256));
}
export const pwOk = (pw) => typeof pw === "string" && pw.length >= 6 && pw.length <= 200;

/** Compares two hex digests without an early exit. */
export function sameHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const int = (v) => (Number.isSafeInteger(Number(v)) ? Number(v) : 0);
export const text = (v, max) => String(v ?? "").trim().slice(0, max);

/**
 * Fixed-window counter in D1. Returns false once `max` hits land inside
 * `windowMs`. Keys carry their own prefix ("signup:<ip>", "login:<ip>").
 */
export async function limit(c, key, max, windowMs) {
  const row = await c.db.prepare("SELECT n, since FROM limits WHERE k = ?").bind(key).first();
  if (!row || c.now - row.since > windowMs) {
    await c.db.prepare("INSERT OR REPLACE INTO limits (k, n, since) VALUES (?, 1, ?)").bind(key, c.now).run();
    return true;
  }
  if (row.n >= max) return false;
  await c.db.prepare("UPDATE limits SET n = n + 1 WHERE k = ?").bind(key).run();
  return true;
}
/** Whether `limit` would refuse `key` now, without counting this call. */
export async function usedUp(c, key, max, windowMs) {
  const row = await c.db.prepare("SELECT n, since FROM limits WHERE k = ?").bind(key).first();
  return !!row && c.now - row.since <= windowMs && row.n >= max;
}

/** Writes one audit row. `detail` must never hold secrets or message text. */
export async function audit(c, action, targetType = null, targetId = null, detail = null) {
  await c.db.prepare("INSERT INTO audit (at, actor, action, target_type, target_id, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(c.now, c.user?.id ?? null, action, targetType, targetId == null ? null : String(targetId),
      detail == null ? null : JSON.stringify(detail), c.ip || null).run();
}

export async function setting(db, k) {
  return (await db.prepare("SELECT v FROM settings WHERE k = ?").bind(k).first())?.v ?? null;
}
export async function putSetting(c, k, v) {
  if (v == null) await c.db.prepare("DELETE FROM settings WHERE k = ?").bind(k).run();
  else await c.db.prepare("INSERT OR REPLACE INTO settings (k, v, updated, by) VALUES (?, ?, ?, ?)").bind(k, String(v), c.now, c.user?.id ?? null).run();
}

export const userByName = (db, name) => db.prepare("SELECT * FROM users WHERE name = ?").bind(String(name || "").trim()).first();
export const userById = (db, id) => db.prepare("SELECT * FROM users WHERE id = ?").bind(int(id)).first();
