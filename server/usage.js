// The admin panel's Usage page: what the site has used of the Workers Paid
// plan's monthly allowances this billing cycle, what's left, and roughly what
// going over would cost. Cloudflare's numbers come through the hub
// (rt/usage.js); the allowances and prices are the plan's
// (developers.cloudflare.com/workers/platform/pricing, October 2026).
// Allowances reset on the plan's renewal day, which the head admin sets on the
// page (Cloudflare's dashboard: Manage account > Billing).
import { forecastSize, forecastTotal } from "./forecast.js";
import { countingSince, isoDay, playerDays } from "./meter.js";
import { DAY, avatarUrl, int, setting } from "./util.js";

const M = 1e6, GB = 1e9;
export const PLAN_BASE_USD = 5;
// group, label, included a cycle, unit, price per `per` past it, and the value
// from the hub's numbers (undefined when that query failed). size: a stored
// amount (GB-month), not a running total
const PLAN = [
  { group: "Workers & Pages Functions", label: "Requests", included: 10 * M, unit: "", price: 0.3, per: M, from: ["workers"], of: (u) => u.workers.requests },
  { group: "Workers & Pages Functions", label: "CPU time", included: 30 * M, unit: "ms", price: 0.02, per: M, from: ["workers"], of: (u) => u.workers.cpuTimeUs / 1000 },
  // (incoming WebSocket messages count 20 to a request)
  { group: "Durable Objects (live updates, voice, relay)", label: "Requests", included: 1 * M, unit: "", price: 0.15, per: M, from: ["doRequests", "doTime"], of: (u) => u.doRequests.requests + u.doTime.inboundWebsocketMsgCount / 20 },
  // (128 MB for each second an object is active)
  { group: "Durable Objects (live updates, voice, relay)", label: "Duration", included: 400_000, unit: "GB-s", price: 12.5, per: M, from: ["doTime"], of: (u) => (u.doTime.activeTime / 1e6) * 0.125 },
  { group: "Durable Objects (live updates, voice, relay)", label: "Rows read", included: 25_000 * M, unit: "rows", price: 0.001, per: M, from: ["doRows"], of: (u) => u.doRows.rowsRead },
  { group: "Durable Objects (live updates, voice, relay)", label: "Rows written", included: 50 * M, unit: "rows", price: 1, per: M, from: ["doRows"], of: (u) => u.doRows.rowsWritten },
  { group: "Durable Objects (live updates, voice, relay)", label: "Storage", included: 5 * GB, unit: "bytes", price: 0.2, per: GB, size: true, from: ["doSize"], of: (u) => u.doSize.storedBytes },
  { group: "D1 database (accounts, chat, saves)", label: "Rows read", included: 25_000 * M, unit: "rows", price: 0.001, per: M, from: ["d1"], of: (u) => u.d1.rowsRead },
  { group: "D1 database (accounts, chat, saves)", label: "Rows written", included: 50 * M, unit: "rows", price: 1, per: M, from: ["d1"], of: (u) => u.d1.rowsWritten },
  { group: "D1 database (accounts, chat, saves)", label: "Storage", included: 5 * GB, unit: "bytes", price: 0.75, per: GB, size: true, from: ["d1Size"], of: (u) => u.d1Size.databaseSizeBytes },
  // (free and shared with Realtime SFU, which the site doesn't use; rt/turn.js stops handing out credentials at 950 GB)
  // R2 (the hosted game files). Its free allowance is every account's, on top of
  // Workers Paid. Downloads out of R2 are free; each 8 MB batch a player's
  // INSTALL fetches is a Class B read (and a Functions request).
  { group: "R2 storage (hosted game files)", label: "Writes and lists (Class A)", included: 1 * M, unit: "", price: 4.5, per: M, from: ["r2"], of: (u) => u.r2.classA },
  { group: "R2 storage (hosted game files)", label: "Reads (Class B)", included: 10 * M, unit: "", price: 0.36, per: M, from: ["r2"], of: (u) => u.r2.classB },
  { group: "R2 storage (hosted game files)", label: "Storage", included: 10 * GB, unit: "bytes", price: 0.015, per: GB, size: true, from: ["r2Size"], of: (u) => u.r2Size.storedBytes },
  { group: "Relay (TURN)", label: "Data sent", included: 1000 * GB, unit: "bytes", price: 0.05, per: GB, from: ["turn"], of: (u) => u.turn.egressBytes, note: "The relay stops itself at 950 GB." },
];

/** The billing cycle `now` is in, for a plan that renews on `day` (1-28) of each month (UTC). */
export function cycleOf(now, day) {
  const d = new Date(now);
  const m = d.getUTCMonth() - (d.getUTCDate() < day ? 1 : 0);
  return { start: Date.UTC(d.getUTCFullYear(), m, day), end: Date.UTC(d.getUTCFullYear(), m + 1, day) };
}

export const billingDay = async (db) => Math.min(28, Math.max(1, int(await setting(db, "billing_day")) || 1));

// (every field the hub's per-day records can have, so a day missing one product reads as 0)
const ZERO = { requests: 0, cpuTimeUs: 0, rowsRead: 0, rowsWritten: 0, activeTime: 0, inboundWebsocketMsgCount: 0, egressBytes: 0, classA: 0, classB: 0, storedBytes: 0, databaseSizeBytes: 0 };

// What going past the allowance costs. Cloudflare charges the exact share of a unit (its own
// pricing examples work it out as (used - included) / 1M x price), not whole millions.
const costOf = (p, used) => (used > p.included ? ((used - p.included) / p.per) * p.price : 0);

/** One allowance's numbers per day: [{ date, v }], or null when a product's per-day query failed. */
function seriesOf(p, daily) {
  if (!daily || p.from.some((k) => !Array.isArray(daily[k]))) return null;
  const dates = new Set(p.from.flatMap((k) => daily[k].map((r) => r.date)));
  const at = Object.fromEntries(p.from.map((k) => [k, new Map(daily[k].map((r) => [r.date, r]))]));
  return [...dates].sort().map((date) => ({ date, v: p.of(Object.fromEntries(p.from.map((k) => [k, { ...ZERO, ...at[k].get(date) }]))) }));
}

/** Players who used the site each day (server/meter.js), for "how many players the plan fits". */
async function playersPerDay(db, from) {
  return (await db.prepare("SELECT day, COUNT(*) AS n FROM usage_daily WHERE day >= ? AND requests > 0 GROUP BY day").bind(from).all()).results;
}

/** The Usage page: hub numbers set against the plan, each with a forecast for renewal. */
export async function siteUsage(c, fresh) {
  const day = await billingDay(c.db), { start, end } = cycleOf(c.now, day);
  // (four weeks back, even early in a cycle: the forecast needs days to learn from)
  const history = isoDay(Math.min(start, c.now - 28 * DAY));
  const hub = c.env.RT.get(c.env.RT.idFromName("hub"));
  const [res, perDayPlayers] = await Promise.all([
    hub.fetch("https://hub/usage", { method: "POST", body: JSON.stringify({ from: isoDay(start), to: isoDay(c.now), history, fresh: !!fresh }) }),
    playersPerDay(c.db, history).catch(() => []),
  ]);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return { error: body.error || "Cloudflare's usage numbers aren't available right now." };
  const u = body.usage, daily = u.daily || null, cycleDays = (end - start) / DAY;
  // Daily players over the last 7 full days (the site's own count).
  const today = isoDay(c.now), weekAgo = isoDay(c.now - 7 * DAY);
  const recentPlayers = perDayPlayers.filter((r) => r.day < today && r.day >= weekAgo);
  const players = recentPlayers.length ? recentPlayers.reduce((n, r) => n + r.n, 0) / 7 : 0;
  let extra = 0, projectedExtra = 0, lowExtra = 0, highExtra = 0, per100 = 0, fits = Infinity, fitsLabel = null;
  const rows = PLAN.map((p) => {
    // (a product the hub doesn't send yet: the rt worker is older than this page)
    const failed = p.from.map((k) => (u[k] == null ? "the hub (rt worker) needs its update to read this" : u[k].error)).find(Boolean);
    if (failed) return { group: p.group, label: p.label, unit: p.unit, included: p.included, price: p.price, per: p.per, size: !!p.size, error: failed };
    const used = p.of(u), cost = costOf(p, used);
    extra += cost;
    const series = seriesOf(p, daily);
    const f = series
      ? (p.size ? forecastSize({ current: used, series, now: c.now, end }) : forecastTotal({ used, series, now: c.now, start, end, included: p.included }))
      // (no per-day numbers: the straight line from the cycle's start)
      : forecastTotal({ used, series: [], now: c.now, start, end, included: p.included });
    // (a stored amount is billed on what's kept, so its forecast is the size at renewal)
    const pCost = costOf(p, f.projected), lCost = costOf(p, f.low), hCost = costOf(p, f.high);
    projectedExtra += Math.max(cost, pCost); lowExtra += Math.max(cost, lCost); highExtra += Math.max(cost, hCost);
    // How many daily players the allowance fits, at what each player uses a day now
    // (sizes don't grow with players the same way, so they're left out).
    if (!p.size && players >= 1 && f.perDay > 0) {
      const each = f.perDay / players;
      const cap = p.included / cycleDays / each;
      if (cap < fits) { fits = cap; fitsLabel = `${p.group.replace(/ \(.*/, "")} ${p.label.toLowerCase()}`; }
      per100 += costOf(p, f.projected + 100 * each * cycleDays) - costOf(p, f.projected);
    }
    return {
      group: p.group, label: p.label, unit: p.unit, included: p.included, price: p.price, per: p.per, used, left: Math.max(0, p.included - used), cost, note: p.note || null, size: !!p.size,
      projected: f.projected, low: f.low, high: f.high, projectedCost: Math.max(cost, pCost), perDay: f.perDay, change: f.change, runsOut: f.runsOut ?? null, rough: f.rough,
      // (the last two weeks, for the row's little chart)
      daily: (f.daily || []).slice(-14).map((d) => d.v),
    };
  });
  return {
    plan: "Workers Paid", base: PLAN_BASE_USD, extra, billingDay: day, start, end, at: body.at, rows,
    bill: { projected: PLAN_BASE_USD + projectedExtra, low: PLAN_BASE_USD + lowExtra, high: PLAN_BASE_USD + highExtra },
    crowd: { daily: players, fits: Number.isFinite(fits) ? fits : null, fitsBy: fitsLabel, per100: players >= 1 ? per100 : null },
    perDay: !!daily,
  };
}

// A player's share of what players used: each count weighed by how much of the
// plan's allowance it eats (live messages bill as a Durable Object request per 20).
const WEIGH = { requests: 1 / (10 * M), read: 1 / (25_000 * M), written: 1 / (50 * M), live: 1 / (20 * M) };
const weigh = (u) => u.requests * WEIGH.requests + u.read * WEIGH.read + u.written * WEIGH.written + u.live * WEIGH.live;

/**
 * The players using the most, today, over the last 7 days and this billing
 * cycle so far: requests and database rows (server/meter.js) with live
 * messages (the hub's), and each one's share of the window's total.
 */
export async function playerUsage(c) {
  const { start } = cycleOf(c.now, await billingDay(c.db));
  const today = isoDay(c.now), week = isoDay(c.now - 6 * DAY), cycle = isoDay(start);
  const from = week < cycle ? week : cycle;
  const hub = c.env.RT ? c.env.RT.get(c.env.RT.idFromName("hub")) : null;
  const liveDays = hub
    ? hub.fetch("https://hub/usage/players", { method: "POST", body: JSON.stringify({ from, to: today }) })
      .then((r) => (r.ok ? r.json() : null)).then((b) => b?.days || null).catch(() => null)
    : null;
  const [days, live, since] = await Promise.all([playerDays(c.db, from), liveDays, countingSince(c.db)]);
  const windows = { today: (d) => d === today, week: (d) => d >= week, cycle: (d) => d >= cycle };
  const by = new Map();
  const slot = (uid) => {
    if (!by.has(uid)) by.set(uid, Object.fromEntries(Object.keys(windows).map((w) => [w, { requests: 0, read: 0, written: 0, live: 0 }])));
    return by.get(uid);
  };
  for (const r of days) {
    for (const [w, has] of Object.entries(windows)) {
      if (!has(r.day)) continue;
      const u = slot(r.user_id)[w];
      u.requests += r.requests; u.read += r.rows_read; u.written += r.rows_written;
    }
  }
  for (const [day, counts] of Object.entries(live || {})) {
    for (const [uid, n] of Object.entries(counts)) for (const [w, has] of Object.entries(windows)) if (has(day)) slot(Number(uid))[w].live += Number(n) || 0;
  }
  const ids = [...by.keys()];
  const names = new Map(ids.length ? (await c.db.prepare("SELECT id, name, avatar FROM users WHERE id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(ids)).all()).results.map((u) => [u.id, u]) : []);
  const total = Object.fromEntries(Object.keys(windows).map((w) => [w, ids.reduce((sum, id) => sum + weigh(by.get(id)[w]), 0)]));
  const players = ids.map((id) => {
    const u = names.get(id), out = { id, name: u?.name || "Deleted account", avatar: avatarUrl(u?.name, u?.avatar), gone: !u };
    for (const w of Object.keys(windows)) out[w] = { ...by.get(id)[w], share: total[w] > 0 ? weigh(by.get(id)[w]) / total[w] : 0 };
    return out;
  }).sort((a, b) => b.cycle.share - a.cycle.share).slice(0, 300);
  // (each window's first moment, for the page's a-day rates)
  return { since, liveCounted: !!live, starts: { today: Date.parse(today), week: Date.parse(week), cycle: start }, players };
}

/**
 * The players with the most hours played: today, the last 7 and 30 days
 * (play_daily, per UTC day) and all time (play_stats), each with the game they
 * played most in that window.
 */
export async function playerHours(c) {
  const today = isoDay(c.now), week = isoDay(c.now - 6 * DAY), month = isoDay(c.now - 29 * DAY);
  const [days, all, since] = await c.db.batch([
    c.db.prepare("SELECT day, user_id, game, ms FROM play_daily WHERE day >= ? AND ms > 0").bind(month),
    c.db.prepare("SELECT user_id, game, total_ms AS ms FROM play_stats WHERE total_ms > 0"),
    c.db.prepare("SELECT MIN(day) AS d FROM play_daily"),
  ]);
  const windows = { today: (d) => d >= today, week: (d) => d >= week, month: (d) => d >= month };
  const by = new Map(); // user -> window -> game -> ms
  const add = (uid, w, game, ms) => {
    if (!by.has(uid)) by.set(uid, {});
    const games = (by.get(uid)[w] ||= {});
    games[game] = (games[game] || 0) + ms;
  };
  for (const r of days.results) for (const [w, has] of Object.entries(windows)) if (has(r.day)) add(r.user_id, w, r.game, r.ms);
  for (const r of all.results) add(r.user_id, "all", r.game, r.ms);
  const ids = [...by.keys()];
  // site-wide: everyone's time added up per period (and per game), before the list is cut to 300
  const totals = {};
  for (const w of ["today", "week", "month", "all"]) {
    const t = (totals[w] = { ms: 0, players: 0, by: {}, who: {} });
    for (const id of ids) {
      const games = by.get(id)[w];
      if (!games) continue;
      t.players++;
      for (const [g, ms] of Object.entries(games)) { t.ms += ms; t.by[g] = (t.by[g] || 0) + ms; t.who[g] = (t.who[g] || 0) + 1; }
    }
  }
  const [users, games] = ids.length ? await c.db.batch([
    c.db.prepare("SELECT id, name, avatar FROM users WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)),
    c.db.prepare("SELECT id, name FROM games"),
  ]) : [{ results: [] }, { results: [] }];
  const names = new Map(users.results.map((u) => [u.id, u]));
  const gameName = new Map(games.results.map((g) => [g.id, g.name]));
  const players = ids.map((id) => {
    const u = names.get(id), out = { id, name: u?.name || "Deleted account", avatar: avatarUrl(u?.name, u?.avatar), gone: !u };
    for (const w of ["today", "week", "month", "all"]) {
      const g = Object.entries(by.get(id)[w] || {}).sort((a, b) => b[1] - a[1]);
      // (each game's own time too, for the page's game picker)
      out[w] = { ms: g.reduce((s, [, ms]) => s + ms, 0), top: g[0] ? gameName.get(g[0][0]) || g[0][0] : null, games: g.length, by: Object.fromEntries(g) };
    }
    return out;
  }).sort((a, b) => b.all.ms - a.all.ms).slice(0, 300);
  const played = new Set(Object.keys(totals.all.by));
  return { since: since.results[0]?.d || null, totals, players, games: [...played].map((id) => ({ id, name: gameName.get(id) || id })).sort((a, b) => a.name.localeCompare(b.name)) };
}

// Sign-ups (the admin Usage page's graph): new accounts per day, by the admin's own
// calendar days (tz: their getTimezoneOffset(), in minutes), from users.created.
export async function signups(c, tz) {
  const off = Math.max(-840, Math.min(840, Number(tz) || 0)) * 60_000;
  const { results } = await c.db.prepare(
    "SELECT strftime('%Y-%m-%d', (created - ?) / 1000, 'unixepoch') AS d, COUNT(*) AS n FROM users WHERE created > 0 GROUP BY d ORDER BY d",
  ).bind(off).all();
  return { days: results.map((r) => [r.d, r.n]), total: results.reduce((s, r) => s + r.n, 0) };
}

// Active users per 15 minutes (server/social.js sync fills active_slots), the last 8
// days so the admin's own 7 calendar days are covered in any time zone. Older than 35 days is dropped.
export async function activeSlots(c) {
  const SLOT = 900_000, now = Math.floor(c.now / SLOT);
  try {
    const [, rows, first] = await c.db.batch([
      c.db.prepare("DELETE FROM active_slots WHERE slot < ?").bind(now - 35 * 96),
      c.db.prepare("SELECT slot, n FROM active_slots WHERE slot >= ? ORDER BY slot").bind(now - 8 * 96),
      c.db.prepare("SELECT MIN(slot) AS s FROM active_slots"),
    ]);
    return { slot: SLOT, rows: rows.results.map((r) => [r.slot, r.n]), since: first.results[0]?.s ?? null };
  } catch (e) {
    // (before migrate-59 runs)
    return { slot: SLOT, rows: [], since: null, missing: true };
  }
}

// Looks (the admin Usage page): how many accounts use each colour theme and each layout,
// everyone, those seen in the last 30 days and those seen in the last 7. Accounts that never
// picked one are their own row ("_none"), so the default isn't counted as a choice.
export async function looks(c) {
  const { results } = await c.db.prepare(
    "SELECT COALESCE(json_extract(prefs, '$.palette'), '_none') AS palette, COALESCE(json_extract(prefs, '$.layout'), '_none') AS layout, "
    + "COALESCE(json_extract(prefs, '$.layoutPoll'), '_none') AS layoutPoll, "
    + "COUNT(*) AS n, SUM(CASE WHEN last_seen > ? THEN 1 ELSE 0 END) AS active, SUM(CASE WHEN last_seen > ? THEN 1 ELSE 0 END) AS week "
    + "FROM users WHERE disabled = 0 AND json_valid(COALESCE(prefs, '{}')) GROUP BY palette, layout, layoutPoll",
  ).bind(c.now - 30 * DAY, c.now - 7 * DAY).all();
  const sum = (key) => {
    const out = {};
    for (const r of results) { const o = (out[r[key]] ||= { all: 0, active: 0, week: 0 }); o.all += r.n; o.active += r.active || 0; o.week += r.week || 0; }
    return Object.entries(out).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.active - a.active || b.all - a.all);
  };
  // (layoutPoll: the main layout picked in the layout poll, web/launcher/tour.js poll)
  return { palettes: sum("palette"), layouts: sum("layout"), poll: sum("layoutPoll") };
}
