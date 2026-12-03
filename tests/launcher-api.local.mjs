// End-to-end checks for the launcher API against a LOCAL wrangler dev server
// (never production). Start `wrangler dev` in rt/ and `wrangler pages dev
// dist/site` first, with a local D1 that has schema + migrations and a test
// password on accounts 1 and 2. Then:
//   LAUNCHER_BASE=http://127.0.0.1:8800 LAUNCHER_PW=... node --test tests/launcher-api.local.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { png } from "./png-fixture.mjs";

const BASE = process.env.LAUNCHER_BASE || "http://127.0.0.1:8800";
const PW = process.env.LAUNCHER_PW;
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) throw new Error("these tests only run against a local server");
const PHRASE = "local test phrase " + Date.now().toString(36);
const NEWBIE = "Tst" + Date.now().toString(36).slice(-8);

function client() {
  const jar = { key: null };
  async function call(route, body = {}, opts = {}) {
    const headers = { "content-type": "application/json", origin: BASE, "x-launcher": "1", ...(opts.headers || {}) };
    if (opts.noLauncher) delete headers["x-launcher"];
    if (jar.key && !opts.noCookie) headers.cookie = `__Host-lsid=${jar.key}`;
    const res = await fetch(`${BASE}/api/${route}`, { method: "POST", headers, body: JSON.stringify(body), redirect: "manual" });
    for (const c of res.headers.getSetCookie()) {
      const m = c.match(/^__Host-lsid=([^;]*)/);
      if (m) jar.key = m[1] || null;
    }
    let out = {};
    try { out = await res.json(); } catch {}
    // The HTTP status wins over a "status" field in the reply (sync and state carry the user's own).
    return { ...out, status: res.status };
  }
  return { jar, call };
}
const ok = (r) => { assert.ok(r.status < 300, `expected success, got ${r.status} ${r.error || ""}`); return r; };
const no = (r, status) => { assert.equal(r.status, status, `expected ${status}, got ${r.status} ${r.error || ""}`); return r; };

const head = client();
const silas = client();
const newbie = client();
let newbieId;

test("sign-up is closed until the head admin sets a phrase; existing accounts still sign in", async () => {
  assert.ok(PW, "set LAUNCHER_PW");
  const site = ok(await head.call("site"));
  // A phrase may be left over from an earlier local run; close it first.
  ok(await head.call("login", { name: "Fellahead", password: PW }));
  assert.ok(head.jar.key, "login sets the session cookie");
  ok(await head.call("admin_settings_save", { phrase: "" }));
  assert.equal((await head.call("site")).signupOpen, false);
  no(await newbie.call("register", { name: NEWBIE, password: "secret12", phrase: "anything" }), 403);
  const boot = ok(await head.call("boot"));
  assert.equal(boot.head, true);
  assert.equal(boot.admin, "all");
  assert.ok(boot.games.some((g) => g.id === "minecraft" && g.path === "/games/minecraft/"));
  const state = ok(await head.call("state"));
  assert.ok(state.friends.length > 0, "existing friends survived the migration");
  void site;
});

test("requests from other sites are refused", async () => {
  no(await head.call("boot", {}, { noLauncher: true }), 403);
  no(await head.call("boot", {}, { headers: { origin: "https://evil.example" } }), 403);
  no(await head.call("boot", {}, { headers: { "sec-fetch-site": "cross-site" } }), 403);
  no(await head.call("boot", {}, { noCookie: true }), 401);
});

test("a session key works as a legacy Bearer once and is moved into the cookie", async () => {
  const legacy = client();
  const r = await legacy.call("boot", {}, { noLauncher: true, headers: { authorization: `Bearer ${head.jar.key}` } });
  ok(r);
  assert.equal(legacy.jar.key, head.jar.key, "the server set the cookie for the same session");
});

test("the secret phrase gates sign-up", async () => {
  ok(await head.call("admin_settings_save", { phrase: PHRASE }));
  assert.equal((await head.call("site")).signupOpen, true);
  no(await newbie.call("register", { name: NEWBIE, password: "secret12", phrase: "wrong phrase" }), 403);
  ok(await newbie.call("register", { name: NEWBIE, password: "secret12", phrase: PHRASE.toUpperCase() + "  " }));
  const boot = ok(await newbie.call("boot"));
  assert.equal(boot.head, false);
  assert.deepEqual(boot.admin, []);
  newbieId = boot.me.id;
  no(await newbie.call("register", { name: "fellahead", password: "secret12", phrase: PHRASE }), 409);
});

test("non-admins can't reach admin routes; delegated admins only get what was granted", async () => {
  no(await newbie.call("admin_overview"), 404);
  no(await newbie.call("admin_users"), 404);
  ok(await silas.call("login", { name: "SilasJRots", password: PW }));
  ok(await head.call("admin_grants", { id: 2, perms: ["view_accounts", "suspend"] }));
  const ov = ok(await silas.call("admin_overview"));
  assert.deepEqual(ov.perms.sort(), ["suspend", "view_accounts"]);
  no(await silas.call("admin_suspend", { id: 1, days: 1 }), 403);
  no(await silas.call("admin_ban", { id: newbieId }), 403);
  no(await silas.call("admin_grants", { id: newbieId, perms: ["ban"] }), 403);
  no(await silas.call("admin_settings_save", { banner: "hi" }), 403);
  ok(await silas.call("admin_suspend", { id: newbieId, days: 1, reason: "test" }));
  const blocked = no(await newbie.call("boot"), 403);
  assert.ok(blocked.suspended);
  no(await newbie.call("state"), 403);
  ok(await silas.call("admin_suspend", { id: newbieId, lift: true }));
  ok(await newbie.call("boot"));
  // An admin can't act on another admin unless they are the head admin.
  ok(await head.call("admin_grants", { id: newbieId, perms: ["view_accounts"] }));
  no(await silas.call("admin_suspend", { id: newbieId, days: 1 }), 403);
  ok(await head.call("admin_grants", { id: newbieId, perms: [] }));
  ok(await head.call("admin_grants", { id: 2, perms: [] }));
  no(await silas.call("admin_overview"), 404);
});

test("recovery codes work once and sign out every other device", async () => {
  const code = ok(await head.call("admin_recovery", { id: newbieId })).code;
  assert.match(code, /^[A-Z0-9]{4}(-[A-Z0-9]{4}){4}$/);
  const other = client();
  ok(await other.call("recover", { name: NEWBIE, token: code.toLowerCase(), password: "newsecret1" }));
  no(await newbie.call("boot"), 401);
  no(await client().call("recover", { name: NEWBIE, token: code, password: "again1234" }), 403);
  ok(await newbie.call("login", { name: NEWBIE, password: "newsecret1" }));
});

test("servers: one per person, private channels, invites only between friends", async () => {
  const made = ok(await newbie.call("server_create", { name: "Test Server" }));
  const sid = made.server;
  assert.ok(sid, "server id returned");
  no(await newbie.call("server_create", { name: "Second" }), 409);
  no(await newbie.call("server_invite", { id: sid, name: "SilasJRots" }), 404);
  ok(await newbie.call("request", { name: "SilasJRots" }));
  ok(await silas.call("respond", { name: NEWBIE, accept: true }));
  ok(await newbie.call("server_invite", { id: sid, name: "SilasJRots" }));
  ok(await silas.call("server_invite_respond", { id: sid, accept: true }));
  const srv = ok(await silas.call("server_get", { id: sid }));
  const general = srv.channels.find((c) => c.name === "general");
  ok(await silas.call("send", { channel: general.id, body: "hello from a test" }));
  // Reactions: any real emoji, never plain text, and readers see who reacted.
  const sent = ok(await silas.call("messages", { channel: general.id })).messages.find((m) => m.body === "hello from a test");
  ok(await newbie.call("react", { id: sent.id, emoji: "🦄" }));
  ok(await silas.call("react", { id: sent.id, emoji: "🇺🇸" }));
  ok(await silas.call("react", { id: sent.id, emoji: "👍🏽" }));
  no(await newbie.call("react", { id: sent.id, emoji: "hello" }), 400);
  no(await newbie.call("react", { id: sent.id, emoji: "<b>" }), 400);
  const reacted = ok(await silas.call("messages", { channel: general.id })).messages.find((m) => m.id === sent.id);
  assert.deepEqual(reacted.reactions.map((r) => r.emoji), ["🦄", "🇺🇸", "👍🏽"]);
  assert.deepEqual(reacted.reactions[0].names, [NEWBIE]);
  assert.ok(!reacted.reactions[0].mine && reacted.reactions[1].mine);
  const priv = ok(await newbie.call("channel_create", { id: sid, kind: "text", name: "secret", private: true }));
  const secret = (priv.channels || (await newbie.call("server_get", { id: sid })).channels).find((c) => c.name === "secret");
  no(await silas.call("send", { channel: secret.id, body: "can I?" }), 403);
  no(await silas.call("messages", { channel: secret.id }), 403);
  const seen = ok(await silas.call("server_get", { id: sid }));
  assert.ok(!seen.channels.some((c) => c.name === "secret"), "hidden channel isn't listed");
  no(await silas.call("channel_delete", { id: sid, channel: general.id }), 403);
  ok(await newbie.call("server_delete", { id: sid }));
  ok(await silas.call("remove", { name: NEWBIE }));
});

test("voice: joining needs a live socket id and channel permission", async () => {
  no(await head.call("voice_join", { with: "SilasJRots", conn: "nope" }), 409);
  const ws = new WebSocket(`${BASE.replace("http", "ws")}/api/ws`, { headers: { cookie: `__Host-lsid=${head.jar.key}`, origin: BASE } });
  const hello = await new Promise((resolve, reject) => {
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === "hello") resolve(m); };
    ws.onerror = () => reject(new Error("socket failed"));
    setTimeout(() => reject(new Error("no hello")), 8000);
  });
  assert.match(hello.conn, /^[0-9a-f]{18}$/);
  const room = ok(await head.call("voice_join", { with: "SilasJRots", conn: hello.conn, ring: false }));
  assert.match(room.room, /^d\d+-\d+$/);
  ok(await head.call("voice_leave", { conn: hello.conn }));
  ws.close();
});

test("game pages need a session", async () => {
  const anon = await fetch(`${BASE}/games/minecraft/`, { redirect: "manual" });
  assert.equal(anon.status, 302);
  const signed = await fetch(`${BASE}/games/minecraft/`, { redirect: "manual", headers: { cookie: `__Host-lsid=${head.jar.key}` } });
  assert.equal(signed.status, 200);
  assert.match(await signed.text(), /mc-social\.js/);
});

test("skins: save, look up by player UUID, fetch the PNG, copy a Java skin, remove", async () => {
  const uuid = (name) => {
    const h = createHash("md5").update(`OfflinePlayer:${name}`).digest();
    h[6] = (h[6] & 0x0f) | 0x30;
    h[8] = (h[8] & 0x3f) | 0x80;
    return h.toString("hex");
  };
  const get = (path, key) => fetch(`${BASE}/api/${path}`, { headers: key ? { cookie: `__Host-lsid=${key}` } : {} });
  const skin = Buffer.from(png(64, 64)).toString("base64");
  no(await head.call("skin-set", { png: skin, model: "wide" }), 400);
  no(await head.call("skin-set", { png: Buffer.from(png(32, 32)).toString("base64"), model: "slim" }), 400);
  no(await head.call("skin-set", { png: "not base64!", model: "slim" }), 400);
  const saved = ok(await head.call("skin-set", { png: skin, model: "slim" })).skin;
  assert.equal(saved.model, "slim");
  assert.deepEqual(ok(await head.call("skin")).skin, saved);
  // An old 64x32 skin is always Classic.
  assert.equal(ok(await silas.call("skin-set", { png: Buffer.from(png(64, 32)).toString("base64"), model: "slim" })).skin.model, "classic");

  // Another signed-in player's game asks by Fellahead's offline UUID.
  assert.equal((await get(`skin/u/${uuid("Fellahead")}`)).status, 401);
  const found = await get(`skin/u/${uuid("Fellahead")}`, silas.jar.key);
  assert.equal(found.status, 200);
  assert.deepEqual(await found.json(), { model: "slim", hash: saved.hash });
  assert.equal((await get(`skin/u/${uuid("fellahead")}`, silas.jar.key)).status, 404);
  const pngRes = await get(`skin/t/${saved.hash}`);
  assert.equal(pngRes.headers.get("content-type"), "image/png");
  assert.equal(Buffer.from(await pngRes.arrayBuffer()).toString("base64"), skin);

  no(await head.call("skin-java", { name: "no spaces" }), 400);
  const java = ok(await head.call("skin-java", { name: "jeb_" }));
  assert.equal(java.name, "jeb_");
  assert.ok(["classic", "slim"].includes(java.model));
  assert.match(Buffer.from(java.png, "base64").subarray(1, 4).toString("latin1"), /^PNG$/);

  ok(await head.call("skin-clear"));
  ok(await silas.call("skin-clear"));
  assert.equal((await get(`skin/u/${uuid("Fellahead")}`, silas.jar.key)).status, 404);
  assert.equal(ok(await head.call("skin")).skin, null);
});

test("played together: the host's page names the world, a guest's heartbeats time the stay", async () => {
  const world = "Test Peak " + Date.now().toString(36);
  // Leaving ends any stay an earlier run left open.
  ok(await silas.call("sync", { leaving: true }));
  ok(await head.call("sync", { game: "minecraft", worldName: world + "\u0007" }));
  ok(await silas.call("sync", { game: "minecraft", playingWith: "Fellahead" }));
  ok(await silas.call("sync", { game: "minecraft", playingWith: "Fellahead" }));
  const seen = ok(await silas.call("profile", { name: "Fellahead" })).together.filter((w) => w.world === world);
  assert.equal(seen.length, 1, "one entry for the world, with control characters stripped from its name");
  assert.equal(seen[0].host, "Fellahead");
  assert.equal(seen[0].game, "minecraft");
  assert.equal(seen[0].sessions, 1, "the second heartbeat extends the same stay");
  assert.ok(seen[0].ms >= 0 && seen[0].last >= seen[0].first);
  assert.ok(ok(await head.call("profile", { name: "SilasJRots" })).together.some((w) => w.world === world), "both friends see it");
  ok(await silas.call("sync", { leaving: true }));
  ok(await head.call("sync", { leaving: true }));
});

test("fastest times: usernames only, each player's best, removable with the leaderboards grant", async () => {
  no(await newbie.call("times_board", { game: "minecraft" }), 404);
  assert.equal(ok(await newbie.call("times_board", { game: "gettingoverit" })).me, null);
  no(await newbie.call("times_submit", { game: "gettingoverit", ms: 5000 }), 400);
  no(await newbie.call("times_submit", { game: "gettingoverit", ms: "fast" }), 400);
  const first = ok(await newbie.call("times_submit", { game: "gettingoverit", ms: 3_000_000, name: "Someone Else" }));
  assert.deepEqual([first.me.ms, first.me.runs], [3_000_000, 1]);
  assert.equal(first.top.find((r) => r.ms === 3_000_000 && r.name === NEWBIE)?.name, NEWBIE, "the board shows the account's username");
  // A second report within 20 s (another tab, a retry) doesn't count.
  assert.equal(ok(await newbie.call("times_submit", { game: "gettingoverit", ms: 2_000_000 })).me.ms, 3_000_000);
  no(await silas.call("admin_times_remove", { game: "gettingoverit", name: NEWBIE }), 404);
  ok(await head.call("admin_grants", { id: 2, perms: ["view_accounts"] }));
  no(await silas.call("admin_times_remove", { game: "gettingoverit", name: NEWBIE }), 403);
  ok(await head.call("admin_grants", { id: 2, perms: [] }));
  const after = ok(await head.call("admin_times_remove", { game: "gettingoverit", name: NEWBIE }));
  assert.ok(!after.top.some((r) => r.name === NEWBIE));
  assert.equal(ok(await newbie.call("times_board", { game: "gettingoverit" })).me, null);
  no(await head.call("admin_times_remove", { game: "gettingoverit", name: NEWBIE }), 404);
});

test("clean up: close sign-up again", async () => {
  ok(await head.call("admin_settings_save", { phrase: "" }));
  ok(await head.call("logout"));
  no(await head.call("boot"), 401);
});
