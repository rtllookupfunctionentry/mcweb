// Site usage for the admin panel (server/usage.js): what the account used over
// a stretch of days, from Cloudflare's GraphQL analytics with the same
// CF_ACCOUNT_ID and CF_ANALYTICS_TOKEN the relay uses (turn.js). Each product is
// its own query, so one that fails (a field Cloudflare renamed, say) doesn't
// sink the rest. The analytics are sampled estimates, a few minutes behind.

const GRAPHQL = "https://api.cloudflare.com/client/v4/graphql";
const DAY_MS = 86_400_000;
const FRESH_MS = 5 * 60_000;
const isoDay = (t) => new Date(t).toISOString().slice(0, 10);

// totals over the days asked, in week-long pieces (long ranges are sampled more
// coarsely): [dataset, fields, filter kind]
const SUMS = {
	workers: ["workersInvocationsAdaptive", "requests cpuTimeUs", "datetime"],
	d1: ["d1AnalyticsAdaptiveGroups", "rowsRead rowsWritten", "date"],
	doRequests: ["durableObjectsInvocationsAdaptiveGroups", "requests", "date"],
	doTime: ["durableObjectsPeriodicGroups", "activeTime inboundWebsocketMsgCount", "date"],
	doRows: ["durableObjectsPeriodicGroups", "rowsRead rowsWritten", "date"],
	turn: ["callsTurnUsageAdaptiveGroups", "egressBytes", "date"],
};
// sizes on the latest day with data (the site has one database and one Durable
// Object class, so the day's max is the whole)
const SIZES = {
	d1Size: ["d1StorageAdaptiveGroups", "databaseSizeBytes"],
	doSize: ["durableObjectsStorageGroups", "storedBytes"],
};

// R2 (the hosted game files): operations by kind and the bucket's size, per day.
// Cloudflare bills writes and lists as Class A, reads as Class B; deletes are free.
const R2_FREE = /^(Delete|AbortMultipartUpload)/;
const R2_B = /^(Get|Head|UsageSummary)/;

async function ask(env, inner, fetchFn) {
	const query = `{ viewer { accounts(filter: { accountTag: "${env.CF_ACCOUNT_ID}" }) { ${inner} } } }`;
	const res = await fetchFn(GRAPHQL, {
		method: "POST",
		headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, "content-type": "application/json" },
		body: JSON.stringify({ query }),
	});
	const body = await res.json().catch(() => null);
	if (!res.ok || !body || body.errors?.length) throw new Error(body?.errors?.[0]?.message || `HTTP ${res.status}`);
	const account = body.data?.viewer?.accounts?.[0];
	if (!account) throw new Error("no account in the answer");
	return account;
}

/**
 * { [product]: { field: number } | { error } } for the days from..to (ISO dates, both included),
 * plus `daily`: { [product]: [{ date, ...fields }] | { error } } from `history` (an earlier day,
 * for the page's forecast) to `to`, one entry per day that has data.
 */
export async function readSiteUsage(env, from, to, fetchFn = fetch, history = from) {
	if (!env.CF_ANALYTICS_TOKEN || !/^[0-9a-f]{32}$/i.test(env.CF_ACCOUNT_ID || "")) {
		return { error: "The rt worker needs its CF_ACCOUNT_ID and CF_ANALYTICS_TOKEN secrets (Account Analytics: Read)." };
	}
	const t0 = Date.parse(from), t1 = Date.parse(to), pieces = [];
	for (let t = t0; t <= t1; t += 7 * DAY_MS) pieces.push([isoDay(t), isoDay(Math.min(t + 6 * DAY_MS, t1))]);
	const filterOf = (kind, [a, b]) => (kind === "datetime" ? `{ datetime_geq: "${a}T00:00:00Z", datetime_leq: "${b}T23:59:59Z" }` : `{ date_geq: "${a}", date_leq: "${b}" }`);
	const out = {};
	const sums = Object.entries(SUMS).map(async ([key, [set, fields, kind]]) => {
		try {
			const acc = await ask(env, pieces.map((p, i) => `p${i}: ${set}(limit: 1, filter: ${filterOf(kind, p)}) { sum { ${fields} } }`).join("\n"), fetchFn);
			const total = Object.fromEntries(fields.split(" ").map((f) => [f, 0]));
			for (let i = 0; i < pieces.length; i++) for (const f in total) total[f] += Number(acc[`p${i}`]?.[0]?.sum?.[f]) || 0;
			out[key] = total;
		} catch (e) { out[key] = { error: String(e.message || e).slice(0, 200) }; }
	});
	const sizes = Object.entries(SIZES).map(async ([key, [set, field]]) => {
		try {
			const acc = await ask(env, `s: ${set}(limit: 1, filter: { date_geq: "${isoDay(t1 - 6 * DAY_MS)}", date_leq: "${to}" }, orderBy: [date_DESC]) { max { ${field} } dimensions { date } }`, fetchFn);
			out[key] = { [field]: Number(acc.s?.[0]?.max?.[field]) || 0 };
		} catch (e) { out[key] = { error: String(e.message || e).slice(0, 200) }; }
	});
	// Per day (for the forecast): sums for the running totals, the day's max for sizes.
	const daily = {};
	const dayFilter = (kind) => (kind === "datetime" ? `{ datetime_geq: "${history}T00:00:00Z", datetime_leq: "${to}T23:59:59Z" }` : `{ date_geq: "${history}", date_leq: "${to}" }`);
	const perDay = [
		...Object.entries(SUMS).map(([key, [set, fields, kind]]) => [key, `d: ${set}(limit: 100, filter: ${dayFilter(kind)}, orderBy: [date_ASC]) { sum { ${fields} } dimensions { date } }`, "sum", fields]),
		...Object.entries(SIZES).map(([key, [set, field]]) => [key, `d: ${set}(limit: 100, filter: ${dayFilter("date")}, orderBy: [date_ASC]) { max { ${field} } dimensions { date } }`, "max", field]),
	].map(async ([key, inner, agg, fields]) => {
		try {
			const acc = await ask(env, inner, fetchFn);
			daily[key] = (acc.d || []).map((r) => ({ date: r.dimensions?.date, ...Object.fromEntries(fields.split(" ").map((f) => [f, Number(r[agg]?.[f]) || 0])) })).filter((r) => r.date);
		} catch (e) { daily[key] = { error: String(e.message || e).slice(0, 200) }; }
	});
	// R2: operations (by class) and storage, per day; the cycle's totals are summed from them.
	const r2 = (async () => {
		try {
			const acc = await ask(env, `ops: r2OperationsAdaptiveGroups(limit: 2000, filter: ${dayFilter("date")}) { sum { requests } dimensions { date actionType } }
				size: r2StorageAdaptiveGroups(limit: 200, filter: ${dayFilter("date")}, orderBy: [date_ASC]) { max { payloadSize metadataSize } dimensions { date } }`, fetchFn);
			const ops = new Map();
			for (const r of acc.ops || []) {
				const date = r.dimensions?.date, type = r.dimensions?.actionType || "";
				if (!date || R2_FREE.test(type)) continue;
				if (!ops.has(date)) ops.set(date, { date, classA: 0, classB: 0 });
				ops.get(date)[R2_B.test(type) ? "classB" : "classA"] += Number(r.sum?.requests) || 0;
			}
			// (one bucket's max per day is the account's; with more buckets this undercounts a little)
			const size = new Map();
			for (const r of acc.size || []) if (r.dimensions?.date) size.set(r.dimensions.date, Math.max(size.get(r.dimensions.date) || 0, (Number(r.max?.payloadSize) || 0) + (Number(r.max?.metadataSize) || 0)));
			daily.r2 = [...ops.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
			daily.r2Size = [...size].map(([date, storedBytes]) => ({ date, storedBytes })).sort((a, b) => (a.date < b.date ? -1 : 1));
			const inCycle = daily.r2.filter((r) => r.date >= from);
			out.r2 = { classA: inCycle.reduce((n, r) => n + r.classA, 0), classB: inCycle.reduce((n, r) => n + r.classB, 0) };
			out.r2Size = { storedBytes: daily.r2Size.at(-1)?.storedBytes || 0 };
		} catch (e) {
			const error = String(e.message || e).slice(0, 200);
			out.r2 = out.r2Size = daily.r2 = daily.r2Size = { error };
		}
	})();
	await Promise.all([...sums, ...sizes, ...perDay, r2]);
	out.daily = daily;
	return out;
}

/** The hub's /usage: answers kept for a few minutes, as admins reopen the page. */
export class SiteUsage {
	constructor(env, fetchFn = fetch) {
		this.env = env;
		this.fetch = fetchFn;
		this.last = null; // { key, at, usage }
	}

	async read(from, to, now, fresh, history = from) {
		const key = `${history}/${from}/${to}`;
		if (this.last?.key === key && now - this.last.at < (fresh ? 30_000 : FRESH_MS)) return { at: this.last.at, usage: this.last.usage };
		const usage = await readSiteUsage(this.env, from, to, this.fetch, history);
		if (!usage.error) this.last = { key, at: now, usage };
		return { at: now, usage };
	}
}

// Messages each player's tabs send on the live connection, per UTC day, for the
// Usage page's player list (the API counts requests and database rows itself:
// server/meter.js). Kept in memory and saved at most every 30 s, so the last
// few seconds before the hub sleeps can be lost: close estimates. Days older
// than about two billing cycles are dropped.
const SAVE_MS = 30_000;
const KEEP_DAYS = 70;

export class LiveCounts {
	constructor(storage) {
		this.storage = storage;
		this.pending = new Map(); // day -> Map(uid -> count)
		this.saved = 0;
	}

	add(uid, now) {
		if (!uid) return;
		const day = isoDay(now);
		if (!this.pending.has(day)) this.pending.set(day, new Map());
		const m = this.pending.get(day);
		m.set(uid, (m.get(uid) || 0) + 1);
		if (now - this.saved >= SAVE_MS) return this.save(now);
	}

	async save(now) {
		this.saved = now;
		const days = [...this.pending];
		this.pending.clear();
		for (const [day, m] of days) {
			const key = "live:" + day;
			const old = (await this.storage.get(key)) || {};
			for (const [uid, n] of m) old[uid] = (old[uid] || 0) + n;
			await this.storage.put(key, old);
		}
		if (days.length) {
			const old = await this.storage.list({ prefix: "live:", end: "live:" + isoDay(now - KEEP_DAYS * DAY_MS) });
			if (old.size) await this.storage.delete([...old.keys()]);
		}
	}

	/** { day: { uid: count } } for the days from..to (ISO dates, both included). */
	async read(from, to, now) {
		if (this.pending.size) await this.save(now);
		const out = {};
		for (const [key, counts] of await this.storage.list({ start: "live:" + from, end: "live:" + to + "~" })) out[key.slice(5)] = counts;
		return out;
	}
}
