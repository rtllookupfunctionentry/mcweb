import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

// web/games/roblox/sw.js with a stand-in for Scramjet that answers from `answers`.
function worker(answers, { open = true } = {}) {
  const seen = [];
  let onFetch;
  const ctx = {
    URL, Response, Headers, setTimeout, Math, Date, Number, Promise, Map, decodeURIComponent,
    importScripts() {
      ctx.$scramjetController = {
        shouldRoute: () => true,
        route: async (e) => { seen.push(e.request); return answers.shift() || new Response("ok"); },
      };
    },
    clients: { get: async () => (open ? {} : undefined) },
  };
  ctx.self = { location: { origin: "http://site" }, addEventListener: (type, fn) => { if (type === "fetch") onFetch = fn; }, clients: ctx.clients };
  runInNewContext(readFileSync(new URL("../web/games/roblox/sw.js", import.meta.url), "utf8"), ctx);
  const fetch = (request) => new Promise((resolve) => onFetch({ request, clientId: "c1", respondWith: resolve }));
  return { fetch, seen };
}
const limited = () => new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
const proxied = "http://site/games/roblox/~/sj/a/b/" + encodeURIComponent("https://apis.roblox.com/x");

test("a rate-limited request goes again until it gets a real answer", async () => {
  const w = worker([limited(), limited(), new Response("done", { status: 200 })]);
  const res = await w.fetch(new Request(proxied));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "done");
  assert.equal(w.seen.length, 3);
});

test("a POST body is sent again in full on every try", async () => {
  const w = worker([limited(), new Response("done")]);
  await w.fetch(new Request(proxied, { method: "POST", body: "hello" }));
  assert.equal(w.seen.length, 2);
  for (const r of w.seen) assert.equal(new TextDecoder().decode(r.body), "hello");
});

test("other errors come straight back, and a closed page stops the retries", async () => {
  const w = worker([new Response("broken", { status: 500 })]);
  assert.equal((await w.fetch(new Request(proxied))).status, 500);
  const gone = worker([limited(), limited()], { open: false });
  assert.equal((await gone.fetch(new Request(proxied))).status, 429);
  assert.equal(gone.seen.length, 1);
});
