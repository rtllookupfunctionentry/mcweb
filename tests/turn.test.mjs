// The relay (TURN) credential issuer in rt/turn.js, against a fake Cloudflare:
// its analytics (usage per credential username) and TURN key API.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CHECK_EVERY_MS, MIN_TTL_S, SITE_CAP_BYTES, TTL_S, TurnRelay, iceServersFrom, readUsage } from "../rt/turn.js";

const ENV = { TURN_KEY_ID: "key1", TURN_KEY_API_TOKEN: "tok", CF_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", CF_ANALYTICS_TOKEN: "ana" };
const NOW = Date.UTC(2026, 9, 22, 12);

function memoryStorage() {
	const map = new Map();
	return {
		map,
		async list({ prefix }) { return new Map([...map].filter(([k]) => k.startsWith(prefix))); },
		async put(k, v) { map.set(k, structuredClone(v)); },
		async delete(k) { map.delete(k); },
	};
}

/** Fake Cloudflare. usage: { username: bytes per week-long query }; the total is their sum. */
function fakeCloudflare({ usage = {}, failUsage = false, port53 = false } = {}) {
	const calls = { graphql: [], issued: [], revoked: [] };
	let n = 0;
	const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
	const fetchFn = async (url, init) => {
		if (url === "https://api.cloudflare.com/client/v4/graphql") {
			calls.graphql.push(JSON.parse(init.body).query);
			if (failUsage) return reply(200, { data: null, errors: [{ message: "not authorized" }] });
			const rows = Object.entries(usage).map(([username, bytes]) => ({ dimensions: { username }, sum: { egressBytes: bytes } }));
			const total = rows.reduce((s, r) => s + r.sum.egressBytes, 0);
			return reply(200, { data: { viewer: { accounts: [{ total: [{ sum: { egressBytes: total } }], users: rows }] } }, errors: null });
		}
		if (url.endsWith("/credentials/generate-ice-servers")) {
			assert.equal(init.headers.authorization, "Bearer tok");
			const ttl = JSON.parse(init.body).ttl;
			assert.ok(ttl >= MIN_TTL_S && ttl <= TTL_S);
			const username = "user" + ++n;
			calls.issued.push(username);
			const urls = ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"];
			if (port53) urls.push("turn:turn.cloudflare.com:53?transport=udp");
			return reply(201, { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }, { urls, username, credential: "secret" + n }] });
		}
		const revoke = url.match(/\/credentials\/([^/]+)\/revoke$/);
		if (revoke) { calls.revoked.push(revoke[1]); return reply(204, null); }
		throw new Error("unexpected fetch " + url);
	};
	return { fetchFn, calls };
}

test("usage covers the last 31 days in week-long queries and adds them up", async () => {
	const cf = fakeCloudflare({ usage: { a: 10, b: 5 } });
	const usage = await readUsage(ENV, NOW, cf.fetchFn);
	assert.equal(cf.calls.graphql.length, 5);
	assert.match(cf.calls.graphql[0], /date_geq: "2026-10-16", date_leq: "2026-10-22"/);
	assert.match(cf.calls.graphql[4], /date_geq: "2026-09-22", date_leq: "2026-09-24"/);
	assert.match(cf.calls.graphql[0], /accountTag: "0123456789abcdef0123456789abcdef"/);
	assert.equal(usage.total, 75);
	assert.deepEqual(usage.byUser, { a: 50, b: 25 });
	await assert.rejects(readUsage({ ...ENV, CF_ACCOUNT_ID: "x\" } }" }, NOW, cf.fetchFn), /account id/);
});

test("credentials: relay servers only, no port 53, recorded for the account", async () => {
	const cf = fakeCloudflare({ port53: true });
	const storage = memoryStorage();
	const relay = new TurnRelay(storage, ENV, cf.fetchFn);
	const out = await relay.issue(7, NOW);
	assert.equal(out.policy, "relay");
	assert.equal(out.ttl, TTL_S);
	const turn = out.iceServers.find((s) => s.username);
	assert.equal(turn.username, "user1");
	assert.ok(turn.urls.includes("turns:turn.cloudflare.com:443?transport=tcp"));
	assert.ok(!turn.urls.some((u) => u.includes(":53?")));
	assert.deepEqual(storage.map.get("turnc:user1"), { uid: 7, exp: NOW + TTL_S * 1000, revoked: false });
	assert.deepEqual(iceServersFrom({ iceServers: { urls: ["turn:x:3478"], username: "u", credential: "c" } }).username, "u");
	assert.throws(() => iceServersFrom({ iceServers: [{ urls: ["stun:x"] }] }), /no relay/);
});

test("a call's shorter credentials: 1 to 4 hours, whatever the page asks", async () => {
	const storage = memoryStorage();
	const relay = new TurnRelay(storage, ENV, fakeCloudflare().fetchFn);
	assert.equal((await relay.issue(7, NOW, 3600)).ttl, 3600);
	assert.equal(storage.map.get("turnc:user1").exp, NOW + 3600 * 1000);
	assert.equal((await relay.issue(7, NOW, 5)).ttl, MIN_TTL_S);
	assert.equal((await relay.issue(7, NOW, 1e9)).ttl, TTL_S);
	assert.equal((await relay.issue(7, NOW, "junk")).ttl, TTL_S);
});

test("off without every secret, and off when usage can't be read", async () => {
	const cf = fakeCloudflare();
	const missing = await new TurnRelay(memoryStorage(), { ...ENV, CF_ANALYTICS_TOKEN: "" }, cf.fetchFn).issue(1, NOW);
	assert.equal(missing.status, 503);
	const blind = await new TurnRelay(memoryStorage(), ENV, fakeCloudflare({ failUsage: true }).fetchFn).issue(1, NOW);
	assert.equal(blind.status, 503);
	assert.match(blind.error, /can't check its usage/);
	assert.equal(cf.calls.issued.length, 0);
});

test("past the site cap: no new credentials and the live ones are revoked", async () => {
	const storage = memoryStorage();
	const quiet = fakeCloudflare();
	const relay = new TurnRelay(storage, ENV, quiet.fetchFn);
	await relay.issue(1, NOW);
	await relay.issue(2, NOW);
	// Five week-long queries of 195 GB each: 975 GB over the window.
	const busy = fakeCloudflare({ usage: { user1: 1e9, other: 194e9 } });
	relay.fetch = busy.fetchFn;
	assert.ok(5 * 195e9 >= SITE_CAP_BYTES && SITE_CAP_BYTES < 1000e9);
	const next = await relay.check(NOW + 60_000);
	assert.equal(next, NOW + 60_000 + CHECK_EVERY_MS);
	assert.deepEqual(busy.calls.revoked.sort(), ["user1", "user2"]);
	assert.equal(storage.map.get("turnc:user1").revoked, true);
	const refused = await relay.issue(3, NOW + 120_000);
	assert.equal(refused.status, 503);
	assert.match(refused.error, /free allowance/);
	assert.equal(busy.calls.issued.length, 0);
});

test("no cap per account: one heavy account keeps the relay while the site is under its cap", async () => {
	const storage = memoryStorage();
	const relay = new TurnRelay(storage, ENV, fakeCloudflare().fetchFn);
	await relay.issue(1, NOW);
	await relay.issue(2, NOW);
	// (100 GB a week for one account: 500 GB over the window, still under the site cap)
	const cf = fakeCloudflare({ usage: { user1: 100e9 } });
	relay.fetch = cf.fetchFn;
	await relay.check(NOW + 60_000);
	assert.deepEqual(cf.calls.revoked, []);
	assert.ok((await relay.issue(1, NOW + 120_000)).iceServers);
	assert.ok((await relay.issue(2, NOW + 120_000)).iceServers);
});

test("checks stop once nothing is live, and old records are forgotten", async () => {
	const storage = memoryStorage();
	const relay = new TurnRelay(storage, ENV, fakeCloudflare().fetchFn);
	await relay.issue(1, NOW);
	assert.equal(await relay.check(NOW + TTL_S * 1000 + 1), null);
	assert.ok(storage.map.has("turnc:user1"));
	assert.equal(await relay.check(NOW + 40 * 86_400_000), null);
	assert.ok(!storage.map.has("turnc:user1"));
});
