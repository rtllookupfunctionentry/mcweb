// "The Sequel": the Horizon Server's community world border. Players give tribute
// at an altar; when a tier's quota is filled the border grows, rewards go out and
// the top contributors of some tiers become Smiths. docs/SEQUEL.md has the whole
// picture.
//
// The site is the source of truth for the CONFIG (tiers, quotas, rewards, buffs,
// events: Admin > Horizon edits it) and a mirror of the server's STATE:
//
//   POST /horizon/sequel/sync      the Horizon server PC (signed like /horizon/end):
//                                  { rev, state, chronicle } -> { rev, config? }
//   POST /horizon/sequel/feedback  in-game !feedback: { name, text } -> { ok }
//   /api/sequel                    signed-in players: the public config, the state, the chronicle
//   /api/sequel_admin_*            admins with the "horizon" permission: the editor
//
// Everything lives in the settings table (no tables of its own):
//   hzsequel.config     the config JSON (absent: the default file, rev 1)
//   hzsequel.history    the 10 configs before the current one, newest first (Undo): [{ at, by, config }], when and by whom each was replaced
//   hzsequel.state      the state the server last reported (the row's `updated` is when)
//   hzsequel.chronicle  the newest 600 chronicle entries, newest first
//   hzsequel.tags       { owner, smiths }: who wears the Owner / Smith tag on profiles
import DEFAULT_CONFIG from "./sequel-default.json";
import "../web/launcher/sequel-config.js";
import { adminPerms } from "./auth.js";
import { plain, serverRequest } from "./hzserver.js";
import { HEAD_ADMIN_ID, audit, fail, json, limit, userByName } from "./util.js";

const { validateConfig, publicConfig } = globalThis.SequelConfig;

export const SEQUEL_CONFIG_KEY = "hzsequel.config";
export const SEQUEL_HISTORY_KEY = "hzsequel.history";
export const SEQUEL_STATE_KEY = "hzsequel.state";
export const SEQUEL_CHRONICLE_KEY = "hzsequel.chronicle";
export const SEQUEL_TAGS_KEY = "hzsequel.tags";
const STATE_MAX = 64 * 1024;
const SYNC_MAX = 128 * 1024;
const ENTRIES_PER_SYNC = 50;
const CHRONICLE_KEPT = 600;
const CHRONICLE_SHOWN = 600;
const CHRONICLE_ON_PAGE = 6;
const HISTORY_KEPT = 10;
const FEEDBACK_MAX = 2000;
const HOUR = 3_600_000;
/** The site's own account id for feedback from a player with no MC-Web account ("Horizon Server"). */
export const HORIZON_FEEDBACK_USER = 0;

// ---- reading ----
const parse = (text) => { try { return text == null ? null : JSON.parse(text); } catch { return null; } };
async function rows(db, keys) {
  const out = (await db.prepare(`SELECT k, v, updated FROM settings WHERE k IN (${keys.map(() => "?").join(", ")})`).bind(...keys).all()).results;
  return Object.fromEntries(out.map((r) => [r.k, r]));
}
/** The stored config, or the default (rev 1) when none was ever saved or the row can't be read. */
function configFrom(row) {
  const c = parse(row?.v);
  return c && typeof c === "object" && Number.isSafeInteger(c.rev) && Array.isArray(c.tiers) ? c : DEFAULT_CONFIG;
}
const put = (db, k, v, now, by = null) => db.prepare("INSERT OR REPLACE INTO settings (k, v, updated, by) VALUES (?, ?, ?, ?)").bind(k, v, now, by);

// ---- what the server reports ----
const cut = (v, max) => (typeof v === "string" ? v : v == null ? "" : String(v)).slice(0, max);
const n = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const share = (v) => Math.min(1, Math.max(0, n(v)));
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : null);
const names = (v, max) => arr(v, max).map((x) => cut(x, 16)).filter(Boolean);
const spot = (v, withY) => {
  const p = obj(v);
  if (!p || typeof p.x !== "number" || typeof p.z !== "number") return null;
  return { x: Math.round(n(p.x)), ...(withY ? { y: Math.round(n(p.y)) } : {}), z: Math.round(n(p.z)) };
};

/** The reported state in its agreed shape, every text and list capped; null when it isn't one. */
export function cleanState(input) {
  const s = obj(input);
  if (!s) return null;
  const event = obj(s.event);
  return {
    at: n(s.at),
    tier: Math.max(0, Math.round(n(s.tier))),
    border: Math.max(0, n(s.border)),
    center: spot(s.center, false),
    altar: spot(s.altar, true),
    progress: arr(s.progress, 32).map(obj).filter(Boolean).map((p) => ({ item: cut(p.item, 121), have: Math.max(0, n(p.have)), need: Math.max(0, n(p.need)) })),
    contributors: arr(s.contributors, 200).map(obj).filter((p) => p && cut(p.name, 16))
      .map((p) => ({ name: cut(p.name, 16), points: Math.max(0, n(p.points)), share: share(p.share), capped: p.capped === true })),
    cap: share(s.cap),
    active: Math.max(0, Math.round(n(s.active))),
    smiths: names(s.smiths, 50),
    unlockedForAll: arr(s.unlockedForAll, 32).map((x) => cut(x, 24)).filter(Boolean),
    endReady: s.endReady === true,
    endOpen: s.endOpen === true,
    buffs: arr(s.buffs, 32).map(obj).filter((b) => b && cut(b.id, 24)).map((b) => ({ id: cut(b.id, 24), until: n(b.until) })),
    event: event ? { type: cut(event.type, 24), name: cut(event.name, 60), x: Math.round(n(event.x)), z: Math.round(n(event.z)), until: n(event.until) } : null,
    history: arr(s.history, 64).map(obj).filter(Boolean).map((t) => ({
      tier: cut(t.tier, 24), name: cut(t.name, 60), at: n(t.at),
      top: arr(t.top, 10).map(obj).filter((p) => p && cut(p.name, 16)).map((p) => ({ name: cut(p.name, 16), share: share(p.share) })),
      smiths: names(t.smiths, 20),
    })),
    owner: cut(s.owner, 16),
  };
}

/** New chronicle entries merged into the kept ones: one per id, newest first, the newest 600. */
export function mergeChronicle(kept, incoming) {
  const byId = new Map((Array.isArray(kept) ? kept : []).map((e) => [e.id, e]));
  let added = 0;
  for (const raw of incoming) {
    const e = obj(raw);
    const id = e ? cut(e.id, 64) : "";
    if (!id || byId.has(id)) continue;
    byId.set(id, { id, at: n(e.at), type: cut(e.type, 24), title: cut(e.title, 120), text: cut(e.text, 600) });
    added++;
  }
  return { added, list: [...byId.values()].sort((a, b) => b.at - a.at).slice(0, CHRONICLE_KEPT) };
}

/** Who wears a tag on the site: the owner (the state's, else the config's) and the Smiths. */
const tagsOf = (config, state) => JSON.stringify({ owner: state?.owner || config.owner || "", smiths: state?.smiths || [] });

/**
 * The Sequel tags a profile shows by the name: ["owner"], ["smith"], both or none,
 * from the hzsequel.tags row (`text`; the profile route reads it in its own batch).
 */
export function sequelTags(text, name) {
  const t = parse(text);
  if (!t || !name) return [];
  const is = (other) => typeof other === "string" && other.toLowerCase() === name.toLowerCase();
  return [is(t.owner) ? "owner" : null, Array.isArray(t.smiths) && t.smiths.some(is) ? "smith" : null].filter(Boolean);
}

/**
 * POST /horizon/sequel/sync { rev, state, chronicle: [...new entries] } -> { rev, config? }.
 * The server sends what it has; the answer carries the config only when the
 * site's is another revision than the one the server says it runs.
 */
export async function hzSequelSync({ request, env }) {
  if (!env.DB) return plain("The Horizon server isn't set up.", 503);
  const { body, error } = await serverRequest(request, "sequel/sync", SYNC_MAX);
  if (error) return error;
  const entries = body.chronicle === undefined ? [] : body.chronicle;
  if (!Array.isArray(entries) || entries.length > ENTRIES_PER_SYNC) return plain(`Send at most ${ENTRIES_PER_SYNC} chronicle entries at a time.`, 400);
  const state = cleanState(body.state);
  if (!state) return plain("Bad state.", 400);
  if (JSON.stringify(body.state).length > STATE_MAX) return plain("The state is too big.", 413);
  const now = Date.now();
  const set = await rows(env.DB, [SEQUEL_CONFIG_KEY, SEQUEL_CHRONICLE_KEY, SEQUEL_TAGS_KEY]);
  const config = configFrom(set[SEQUEL_CONFIG_KEY]);
  const steps = [put(env.DB, SEQUEL_STATE_KEY, JSON.stringify(state), now)];
  const { added, list } = mergeChronicle(parse(set[SEQUEL_CHRONICLE_KEY]?.v), entries);
  if (added) steps.push(put(env.DB, SEQUEL_CHRONICLE_KEY, JSON.stringify(list), now));
  const tags = tagsOf(config, state);
  if (tags !== set[SEQUEL_TAGS_KEY]?.v) steps.push(put(env.DB, SEQUEL_TAGS_KEY, tags, now));
  await env.DB.batch(steps);
  return json({ rev: config.rev, ...(config.rev !== body.rev ? { config } : {}) });
}

/**
 * POST /horizon/sequel/feedback { name, text } -> { ok }: a player's in-game
 * `!feedback`, filed in the site's Feedback (server/feedback.js) under that
 * player's MC-Web account, so they see it and an admin's answer in their
 * Feedback tab. A name with no account here is filed under "Horizon Server"
 * (user id 0, which no account has) with the name in the text.
 */
export async function hzSequelFeedback({ request, env }) {
  if (!env.DB) return plain("The Horizon server isn't set up.", 503);
  const { body, error } = await serverRequest(request, "sequel/feedback", 8192);
  if (error) return error;
  const name = cut(body.name, 16).trim();
  const said = cut(body.text, FEEDBACK_MAX).trim();
  if (!name || said.length < 2) return plain("Bad feedback.", 400);
  const now = Date.now();
  const db = env.DB;
  if (!(await limit({ db, now }, `hzfeedback:${name.toLowerCase()}`, 6, HOUR))) return plain("Too much feedback from this player this hour.", 429);
  const user = await userByName(db, name);
  const known = user && !user.disabled;
  const first = said.split("\n")[0];
  const title = `[Horizon] ${first.length > 80 ? `${first.slice(0, 79)}…` : first}`;
  const text = `Sent from Minecraft: Horizon (in-game !feedback on the Horizon Server)${known ? "" : ` by ${name}, who has no MC-Web account under that name`}.\n\n${said}`;
  const row = await db.prepare("INSERT INTO feedback (user_id, kind, title, body, created, updated) VALUES (?, 'other', ?, ?, ?, ?) RETURNING id")
    .bind(known ? user.id : HORIZON_FEEDBACK_USER, title, text, now, now).first();
  // The admins who read feedback get the same live note as for one sent on the site.
  if (env.RT) {
    const staff = (await db.prepare("SELECT user_id FROM admin_grants WHERE perm = 'feedback'").all()).results.map((r) => r.user_id);
    const note = [{ ids: [...new Set([HEAD_ADMIN_ID, ...staff])], event: { t: "feedback_new", id: row.id, from: known ? user.name : "Horizon Server", title } }];
    await env.RT.get(env.RT.idFromName("hub")).fetch("https://hub/notify", { method: "POST", body: JSON.stringify(note) }).catch(() => {});
  }
  return json({ ok: true });
}

// ---- the launcher's routes ----
const canEdit = async (c) => {
  const perms = await adminPerms(c.db, c.user);
  return perms === null || perms.includes("horizon");
};
const DENIED = () => fail("You don't have permission to do that.", 403);
// (the same settings whatever order their keys were written in; the revision aside)
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const sameConfig = (a, b) => JSON.stringify(sorted({ ...a, rev: 0 })) === JSON.stringify(sorted({ ...b, rev: 0 }));

/** What the editor shows: the config, whether it is the default, what Undo would bring back, and the live state. */
async function adminView(c) {
  const set = await rows(c.db, [SEQUEL_CONFIG_KEY, SEQUEL_HISTORY_KEY, SEQUEL_STATE_KEY, SEQUEL_CHRONICLE_KEY]);
  const config = configFrom(set[SEQUEL_CONFIG_KEY]);
  const history = parse(set[SEQUEL_HISTORY_KEY]?.v) || [];
  return json({
    config, isDefault: sameConfig(config, DEFAULT_CONFIG),
    saved: set[SEQUEL_CONFIG_KEY] ? { at: set[SEQUEL_CONFIG_KEY].updated } : null,
    history: history.map((x) => ({ rev: x.config.rev, at: x.at, by: x.by })),
    state: parse(set[SEQUEL_STATE_KEY]?.v), stateAt: set[SEQUEL_STATE_KEY]?.updated || null,
    chronicle: (parse(set[SEQUEL_CHRONICLE_KEY]?.v) || []).length,
    now: c.now,
  });
}

/** Stores `next` as the config (one revision on), keeping the one it replaces for Undo when `keep`. */
async function store(c, next, keep, action) {
  const set = await rows(c.db, [SEQUEL_CONFIG_KEY, SEQUEL_HISTORY_KEY, SEQUEL_STATE_KEY]);
  const current = configFrom(set[SEQUEL_CONFIG_KEY]);
  let history = parse(set[SEQUEL_HISTORY_KEY]?.v) || [];
  if (keep) history = [{ at: c.now, by: c.user.name, config: current }, ...history].slice(0, HISTORY_KEPT);
  const config = { ...next, rev: current.rev + 1 };
  await c.db.batch([
    put(c.db, SEQUEL_CONFIG_KEY, JSON.stringify(config), c.now, c.user.id),
    put(c.db, SEQUEL_HISTORY_KEY, JSON.stringify(history), c.now, c.user.id),
    put(c.db, SEQUEL_TAGS_KEY, tagsOf(config, parse(set[SEQUEL_STATE_KEY]?.v)), c.now, c.user.id),
  ]);
  await audit(c, action, "sequel", config.rev, { rev: config.rev, from: current.rev });
  return adminView(c);
}

export const sequelRoutes = {
  /** The Sequel for players: the public config, the state the server last reported (null before launch) and the chronicle. */
  async sequel(c) {
    const set = await rows(c.db, [SEQUEL_CONFIG_KEY, SEQUEL_STATE_KEY, SEQUEL_CHRONICLE_KEY]);
    return json({
      config: publicConfig(configFrom(set[SEQUEL_CONFIG_KEY])),
      state: parse(set[SEQUEL_STATE_KEY]?.v), stateAt: set[SEQUEL_STATE_KEY]?.updated || null,
      // (the newest few: the whole chronicle is its own page, sequel_chronicle)
      ...(() => { const all = parse(set[SEQUEL_CHRONICLE_KEY]?.v) || []; return { chronicle: all.slice(0, CHRONICLE_ON_PAGE), chronicleCount: all.length }; })(),
      now: c.now,
    });
  },

  /** The whole chronicle (the newest 600), for its own page. */
  async sequel_chronicle(c) {
    const set = await rows(c.db, [SEQUEL_CHRONICLE_KEY]);
    return json({ chronicle: (parse(set[SEQUEL_CHRONICLE_KEY]?.v) || []).slice(0, CHRONICLE_SHOWN), now: c.now });
  },

  async sequel_admin_get(c) {
    if (!(await canEdit(c))) return DENIED();
    return adminView(c);
  },

  /** Saves the whole config. Checked strictly (web/launcher/sequel-config.js); the revision goes up by one. */
  async sequel_admin_set(c, body) {
    if (!(await canEdit(c))) return DENIED();
    const checked = validateConfig(body.config);
    if (!checked.ok) return fail(`${checked.errors[0].where}: ${checked.errors[0].message}.`, 400, { errors: checked.errors.slice(0, 20) });
    // (someone else saved since this editor loaded: don't write over their work unseen)
    const current = configFrom((await rows(c.db, [SEQUEL_CONFIG_KEY]))[SEQUEL_CONFIG_KEY]);
    if (Number.isSafeInteger(body.base) && body.base !== current.rev) return fail("Someone else saved the config since you opened it. Reload the page to see their version, then make your changes again.", 409, { stale: true });
    if (sameConfig(checked.config, current)) return fail("Nothing has changed.", 400);
    return store(c, checked.config, true, "admin.sequel_save");
  },

  /** Back to the default file's config (the current one is kept for Undo). */
  async sequel_admin_reset(c) {
    if (!(await canEdit(c))) return DENIED();
    const current = configFrom((await rows(c.db, [SEQUEL_CONFIG_KEY]))[SEQUEL_CONFIG_KEY]);
    if (sameConfig(current, DEFAULT_CONFIG)) return fail("The config is already the default.", 400);
    return store(c, DEFAULT_CONFIG, true, "admin.sequel_reset");
  },

  /** Brings back the config from before the last save (and drops it from the Undo list). */
  async sequel_admin_undo(c) {
    if (!(await canEdit(c))) return DENIED();
    const set = await rows(c.db, [SEQUEL_HISTORY_KEY]);
    const history = parse(set[SEQUEL_HISTORY_KEY]?.v) || [];
    if (!history.length) return fail("There's no earlier version to go back to.", 400);
    const [last, ...rest] = history;
    await put(c.db, SEQUEL_HISTORY_KEY, JSON.stringify(rest), c.now, c.user.id).run();
    return store(c, last.config, false, "admin.sequel_undo");
  },

  /** Empties the site's copy of the chronicle (the server only ever sends new entries). */
  async sequel_admin_clear_chronicle(c) {
    if (!(await canEdit(c))) return DENIED();
    await c.db.prepare("DELETE FROM settings WHERE k = ?").bind(SEQUEL_CHRONICLE_KEY).run();
    await audit(c, "admin.sequel_clear_chronicle", "sequel", null, null);
    return adminView(c);
  },
};
