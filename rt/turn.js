// Relay (TURN) credentials for friends whose networks block direct connections
// (strict school or office networks). Cloudflare's TURN service carries the game
// traffic then. It's free for the first 1,000 GB sent to players each month and
// billed after that, and Cloudflare has no spending cap. So:
//  - the API hands out credentials only to signed-in accounts; each one lasts
//    1 to 4 hours (calls ask for 1 and renew, games keep theirs for 4);
//  - usage comes from Cloudflare's analytics over the last 31 days, so any
//    billing month is covered. Past the site cap, no new credentials, and the
//    live ones are revoked. (There's no cap per account: only the site's.)
//  - while any credential is live, usage is checked every 15 minutes.
// The analytics are sampled estimates, hence 50 GB spare under 1,000 GB. If
// usage can't be read, no credentials are handed out.
//
// Worker secrets (in rt/: npx wrangler secret put NAME): TURN_KEY_ID,
// TURN_KEY_API_TOKEN, CF_ACCOUNT_ID, CF_ANALYTICS_TOKEN (Account Analytics: Read).
// Without all four the relay is off.

export const TTL_S = 4 * 3600;
export const MIN_TTL_S = 3600;
export const SITE_CAP_BYTES = 950e9;
// (each check is an alarm, which counts as a Durable Object request: 15 min is 96 a day)
export const CHECK_EVERY_MS = 15 * 60_000;
const USAGE_FRESH_MS = 2 * 60_000;
const WINDOW_DAYS = 31;
const DAY_MS = 86_400_000;
const TURN_API = "https://rtc.live.cloudflare.com/v1/turn/keys/";
const GRAPHQL = "https://api.cloudflare.com/client/v4/graphql";
const KEEP = "turnc:"; // turnc:<username> -> { uid, exp, revoked } for 31 days

export const turnConfigured = (env) =>
	!!(env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN && env.CF_ACCOUNT_ID && env.CF_ANALYTICS_TOKEN);

const isoDay = (t) => new Date(t).toISOString().slice(0, 10);

/**
 * Bytes Cloudflare's TURN servers sent to players over the last 31 days: the
 * total and per credential username. Asked in week-long pieces, as long ranges
 * get sampled more coarsely.
 */
export async function readUsage(env, now, fetchFn = fetch) {
	if (!/^[0-9a-f]{32}$/i.test(env.CF_ACCOUNT_ID)) throw new Error("CF_ACCOUNT_ID isn't an account id");
	let total = 0;
	const byUser = {};
	for (let back = 0; back < WINDOW_DAYS; back += 7) {
		const to = isoDay(now - back * DAY_MS), from = isoDay(now - Math.min(back + 6, WINDOW_DAYS - 1) * DAY_MS);
		const filter = `{ date_geq: "${from}", date_leq: "${to}" }`;
		const query = `{ viewer { accounts(filter: { accountTag: "${env.CF_ACCOUNT_ID}" }) {
			total: callsTurnUsageAdaptiveGroups(limit: 1, filter: ${filter}) { sum { egressBytes } }
			users: callsTurnUsageAdaptiveGroups(limit: 10000, filter: ${filter}) { dimensions { username } sum { egressBytes } }
		} } }`;
		const res = await fetchFn(GRAPHQL, {
			method: "POST",
			headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, "content-type": "application/json" },
			body: JSON.stringify({ query }),
		});
		const body = await res.json().catch(() => null);
		if (!res.ok || !body || body.errors?.length) throw new Error(`usage query failed (${res.status}): ${body?.errors?.[0]?.message || "no data"}`);
		const account = body.data?.viewer?.accounts?.[0];
		if (!account) throw new Error("usage query returned no account");
		total += Number(account.total?.[0]?.sum?.egressBytes) || 0;
		for (const row of account.users || []) {
			const name = row.dimensions?.username;
			if (name) byUser[name] = (byUser[name] || 0) + (Number(row.sum?.egressBytes) || 0);
		}
	}
	return { at: now, total, byUser };
}

/** Cloudflare's answer, cut to what a browser needs (and without port 53, which browsers block). */
export function iceServersFrom(body) {
	const list = Array.isArray(body?.iceServers) ? body.iceServers : body?.iceServers ? [body.iceServers] : [];
	const out = [];
	for (const server of list) {
		const urls = (Array.isArray(server.urls) ? server.urls : [server.urls]).filter((u) => typeof u === "string" && !/:53(\?|$)/.test(u));
		if (!urls.length) continue;
		out.push(server.username ? { urls, username: String(server.username), credential: String(server.credential) } : { urls });
	}
	const turn = out.find((s) => s.username && s.urls.some((u) => u.startsWith("turn")));
	if (!turn) throw new Error("Cloudflare sent no relay servers");
	return { iceServers: out, username: turn.username };
}

/**
 * The relay's state in the Durable Object: storage (the DO's ctx.storage),
 * env (the secrets), and fetch (swappable for tests).
 */
export class TurnRelay {
	constructor(storage, env, fetchFn = (...a) => fetch(...a)) {
		this.storage = storage;
		this.env = env;
		this.fetch = fetchFn;
		this.usage = null;
	}

	async records() {
		return [...(await this.storage.list({ prefix: KEEP })).entries()].map(([k, v]) => ({ username: k.slice(KEEP.length), ...v }));
	}

	async freshUsage(now, force = false) {
		if (!force && this.usage && now - this.usage.at < USAGE_FRESH_MS) return this.usage;
		this.usage = await readUsage(this.env, now, this.fetch);
		return this.usage;
	}

	async revoke(record) {
		const url = `${TURN_API}${encodeURIComponent(this.env.TURN_KEY_ID)}/credentials/${encodeURIComponent(record.username)}/revoke`;
		const res = await this.fetch(url, { method: "POST", headers: { authorization: `Bearer ${this.env.TURN_KEY_API_TOKEN}` } });
		if (!res.ok && res.status !== 404) throw new Error(`revoke failed (${res.status})`);
		await this.storage.put(KEEP + record.username, { uid: record.uid, exp: record.exp, revoked: true });
	}

	/** Past the site cap, revokes every live credential. Returns whether the site is over. */
	async enforce(now) {
		// (the total and the per-credential figures are separate estimates: go by the larger)
		const perUser = Object.values(this.usage.byUser).reduce((a, b) => a + b, 0);
		const siteOver = Math.max(this.usage.total, perUser) >= SITE_CAP_BYTES;
		if (siteOver) {
			for (const r of await this.records()) if (!r.revoked && r.exp > now) await this.revoke(r);
		}
		return { siteOver };
	}

	/** New credentials for account `uid` lasting `ttl` seconds (1 to 4 hours), or { status, error }. */
	async issue(uid, now, ttl = TTL_S) {
		const life = Math.min(TTL_S, Math.max(MIN_TTL_S, Math.round(Number(ttl)) || TTL_S));
		if (!turnConfigured(this.env)) return { status: 503, error: "The relay isn't set up on this site." };
		try {
			await this.freshUsage(now);
		} catch (e) {
			console.error("turn usage", e?.message || e);
			return { status: 503, error: "The relay can't check its usage right now, so it's off. Try again later." };
		}
		const { siteOver } = await this.enforce(now);
		if (siteOver) return { status: 503, error: "The relay has used up this month's free allowance. It comes back as older use drops out of the last 31 days." };
		const res = await this.fetch(`${TURN_API}${encodeURIComponent(this.env.TURN_KEY_ID)}/credentials/generate-ice-servers`, {
			method: "POST",
			headers: { authorization: `Bearer ${this.env.TURN_KEY_API_TOKEN}`, "content-type": "application/json" },
			body: JSON.stringify({ ttl: life }),
		});
		let made;
		try {
			if (!res.ok) throw new Error(`Cloudflare answered ${res.status}`);
			made = iceServersFrom(await res.json());
		} catch (e) {
			console.error("turn issue", e?.message || e);
			return { status: 502, error: "The relay didn't hand out a connection. Try again later." };
		}
		await this.storage.put(KEEP + made.username, { uid, exp: now + life * 1000, revoked: false });
		return { iceServers: made.iceServers, ttl: life, policy: "relay" };
	}

	/**
	 * The periodic check (the DO's alarm). Forgets records older than the usage
	 * window, enforces the caps, and returns when to check again (null: nothing live).
	 */
	async check(now) {
		const records = await this.records();
		for (const r of records) if (r.exp < now - WINDOW_DAYS * DAY_MS) await this.storage.delete(KEEP + r.username);
		const live = records.some((r) => !r.revoked && r.exp > now);
		if (!live) return null;
		if (turnConfigured(this.env)) {
			try {
				await this.freshUsage(now, true);
				await this.enforce(now);
			} catch (e) {
				console.error("turn check", e?.message || e);
			}
		}
		return now + CHECK_EVERY_MS;
	}
}
