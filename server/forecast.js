// The Usage page's forecasts: where a running total (requests, rows, CPU time…)
// will be at the end of the billing cycle, from how it went day by day.
//
// A straight line from the cycle's start (used × cycle length ÷ time so far) swings
// wildly early in a cycle and ignores that usage changes, so instead:
//   - the daily level is a weighted average of recent full days (newer days count
//     more: weight halves every HALF_LIFE days),
//   - a weekday pattern, once there are two weeks to see it in (shrunk toward flat,
//     so one odd Saturday doesn't move every Saturday),
//   - a trend (least squares over the last two weeks), damped so it fades instead
//     of running away, and never below zero,
//   - a likely range (10th to 90th percentile) from how far days scatter around
//     the fitted level, widened for streaky days and for the trend's own doubt.
// With fewer than MIN_DAYS full days it falls back to the straight line, marked rough.
const DAY = 86_400_000;
const HALF_LIFE = 4; // days
const WINDOW = 28; // days of history it looks at
const TREND_DAYS = 14;
const DAMP = 0.92; // how much of the trend carries into each next day
const MIN_DAYS = 3;
const Z90 = 1.2816; // 10th/90th percentile of a normal

export const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/**
 * Full days before today, oldest first, with missing days as 0 (from the first
 * day Cloudflare had anything, so days before the site existed don't count).
 * series: [{ date, v }] (any order, today's partial day allowed).
 */
export function fullDays(series, now) {
  const today = isoDay(now);
  const have = new Map(series.filter((r) => r.date < today).map((r) => [r.date, r.v]));
  if (!have.size) return [];
  const first = [...have.keys()].sort()[0];
  const start = Math.max(Date.parse(first), Date.parse(today) - WINDOW * DAY);
  const out = [];
  for (let t = start; isoDay(t) < today; t += DAY) out.push({ date: isoDay(t), v: Math.max(0, have.get(isoDay(t)) || 0) });
  return out;
}

/** Least-squares slope (per day) and its standard error over ys (one per day). */
function slopeOf(ys) {
  const n = ys.length;
  if (n < 4) return { slope: 0, se: 0 };
  const mx = (n - 1) / 2, my = mean(ys);
  let sxx = 0, sxy = 0;
  ys.forEach((y, x) => { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my); });
  const slope = sxy / sxx;
  const resid = ys.reduce((s, y, x) => s + (y - (my + slope * (x - mx))) ** 2, 0);
  return { slope, se: Math.sqrt(resid / Math.max(1, n - 2) / sxx) };
}

/** The fitted model: level, weekday factors, damped trend, scatter. null with too little history. */
export function fit(days) {
  if (days.length < MIN_DAYS) return null;
  const ws = days.map((_, i) => 0.5 ** ((days.length - 1 - i) / HALF_LIFE));
  const wsum = ws.reduce((a, b) => a + b, 0);
  // weekday factors (UTC weekdays: the day boundaries are UTC too)
  const wd = Array(7).fill(1);
  const overall = mean(days.map((d) => d.v));
  if (days.length >= 14 && overall > 0) {
    for (let k = 0; k < 7; k++) {
      const vs = days.filter((d) => new Date(d.date).getUTCDay() === k).map((d) => d.v);
      if (!vs.length) continue;
      const raw = mean(vs) / overall;
      // shrink toward 1: two sightings of a weekday move it a third of the way, four two-thirds
      wd[k] = 1 + (raw - 1) * Math.min(1, vs.length / 6);
    }
    const m = mean(wd);
    for (let k = 0; k < 7; k++) wd[k] /= m;
  }
  const factor = (date) => wd[new Date(date).getUTCDay()] || 1;
  // level: the weighted mean of the days with their weekday taken out
  const level = days.reduce((s, d, i) => s + ws[i] * (d.v / factor(d.date)), 0) / wsum;
  const recent = days.slice(-TREND_DAYS).map((d) => d.v / factor(d.date));
  const { slope, se } = slopeOf(recent);
  // scatter: how far days land from the level × weekday (weighted the same way)
  const resid = days.map((d) => d.v - level * factor(d.date));
  const sd = Math.sqrt(resid.reduce((s, r, i) => s + ws[i] * r * r, 0) / wsum);
  // streaky days (one busy day tends to follow another) widen the range: lag-1 autocorrelation
  let num = 0, den = 0;
  for (let i = 1; i < resid.length; i++) num += resid[i] * resid[i - 1];
  for (const r of resid) den += r * r;
  const rho = den > 0 ? Math.max(0, Math.min(0.9, num / den)) : 0;
  // (how many days' worth of information the weighted level holds)
  const neff = wsum * wsum / ws.reduce((a, w) => a + w * w, 0);
  return { level, slope, se, sd, rho, neff, factor, weekdays: days.length >= 14 };
}

/**
 * Where a running total ends up at `end`:
 *   used   what it's at now (this cycle),
 *   series [{ date, v }] per day (history before the cycle helps),
 *   included the allowance (for the date it runs out).
 * Returns { projected, low, high, perDay, change, runsOut, rough, days }.
 */
export function forecastTotal({ used, series, now, start, end, included }) {
  const days = fullDays(series, now);
  const model = fit(days);
  const elapsed = Math.max(0, now - start), length = end - start;
  if (!model) {
    // Too little history: the straight line, but never from less than a day.
    const pace = length / Math.max(DAY, elapsed);
    const projected = used * pace;
    return { projected, low: used + (projected - used) * 0.5, high: used + (projected - used) * 1.8, perDay: used / Math.max(1, elapsed / DAY), change: null, runsOut: runOut(used, (projected - used) / Math.max(1, (end - now) / DAY), now, end, included), rough: true, days: days.length, daily: days };
  }
  const { level, slope, se, sd, rho, neff, factor } = model;
  // today's rest: today's expected total minus what today has already used isn't known
  // separately, so take the fraction of today left at the expected rate
  const today0 = Date.parse(isoDay(now));
  const todayLeft = Math.max(0, Math.min(1, (today0 + DAY - Math.max(now, start)) / DAY));
  let add = level * factor(isoDay(now)) * todayLeft;
  let trendSum = 0, carry = 0, n = todayLeft;
  const steps = [];
  for (let t = today0 + DAY; t < end; t += DAY) {
    const k = (t - today0) / DAY;
    carry += DAMP ** k;
    const v = Math.max(0, (level + slope * carry) * factor(isoDay(t)));
    add += v; trendSum += carry; n += 1;
    steps.push({ t, v });
  }
  const projected = used + add;
  // the spread of a sum of n streaky days, plus the doubt in the level itself (it's
  // learned from only so many days), the trend's own doubt, and a floor of 10% of
  // what's still to come (sites change: a new game, a busy weekend, a quiet week)
  const streak = Math.sqrt((1 + rho) / (1 - rho));
  const spread = Math.sqrt(n * sd * sd * streak * streak + (n * sd / Math.sqrt(neff)) ** 2 + (se * trendSum) ** 2 + (0.1 * add) ** 2);
  const low = Math.max(used, projected - Z90 * spread), high = projected + Z90 * spread;
  // the last 7 full days against the 7 before them
  const last = days.slice(-7), prev = days.slice(-14, -7);
  const avg = (ds) => mean(ds.map((d) => d.v));
  const change = prev.length === 7 && avg(prev) > 0 ? avg(last) / avg(prev) - 1 : null;
  // the day the allowance runs out at the expected pace
  let runsOut = null;
  if (included != null && used < included && projected > included) {
    let total = used + level * factor(isoDay(now)) * todayLeft;
    if (total >= included) runsOut = now;
    else for (const s of steps) { total += s.v; if (total >= included) { runsOut = s.t; break; } }
  }
  return { projected, low, high, perDay: avg(last), change, runsOut, rough: false, days: days.length, daily: days };
}

function runOut(used, perDay, now, end, included) {
  if (included == null || used >= included || perDay <= 0) return null;
  const t = now + ((included - used) / perDay) * DAY;
  return t < end ? t : null;
}

/** A stored amount (database size…) at `end`: today's, moved by its recent daily growth. */
export function forecastSize({ current, series, now, end }) {
  const days = fullDays(series, now).filter((d) => d.v > 0);
  const { slope, se } = slopeOf(days.slice(-TREND_DAYS).map((d) => d.v));
  const ahead = Math.max(0, (end - now) / DAY);
  const projected = Math.max(0, current + slope * ahead);
  // (the slope's doubt, and a floor of 5% of today's size)
  const spread = Math.sqrt((se * ahead) ** 2 + (0.05 * current) ** 2);
  return { projected, low: Math.max(0, projected - Z90 * spread), high: projected + Z90 * spread, perDay: slope, change: null, rough: days.length < 4, days: days.length, daily: days };
}
