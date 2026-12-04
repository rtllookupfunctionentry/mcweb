import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { saveDonationsVenmo } from "../server/donations.js";
import { intelligenceRoutes } from "../server/intelligence.js";

function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec([
    "CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL, by INTEGER);",
    "CREATE TABLE name_tags (tag_id TEXT, user_id INTEGER, PRIMARY KEY(tag_id, user_id));",
    "CREATE TABLE audit (at INTEGER, actor INTEGER, action TEXT, target_type TEXT, target_id TEXT, detail TEXT, ip TEXT);",
    "INSERT INTO name_tags VALUES ('xyz', 2), ('lookalike', 3), ('removed', 4);",
  ].join("\n"));
  sqlite.prepare("INSERT INTO settings VALUES ('nametags', ?, 0, 1)").run(JSON.stringify([
    { id: "xyz", text: "Donor" },
    { id: "lookalike", text: "Former Donor" },
  ]));
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const bind = (...args) => ({
        first: async () => statement.get(...args),
        all: async () => ({ results: statement.all(...args) }),
        run: async () => ({ meta: statement.run(...args) }),
      });
      return { bind, ...bind() };
    },
    batch: async (statements) => Promise.all(statements.map((statement) => statement.all())),
  };
  const now = Date.UTC(2026, 11, 4, 18);
  const calls = [];
  const mockResponse = { text: 'data: {"choices":[{"delta":{"content":"Hello back"}}]}\n\ndata: [DONE]\n\n', status: 200, type: "text/event-stream" };
  t.mock.method(globalThis, "fetch", async (url, request) => {
    calls.push({ url, request, input: JSON.parse(request.body) });
    return new Response(mockResponse.text, { status: mockResponse.status, headers: { "content-type": mockResponse.type } });
  });
  const context = (id) => ({
    db, now, user: { id }, notes: [], env: {
      INTELLIGENCE_ORIGIN: "https://qwen.example.com",
      INTELLIGENCE_API_KEY: "test-origin-key-only-1234567890",
    },
  });
  return { sqlite, context, calls, mockResponse };
}

test("Intelligence requires the assigned Donor name tag and checks revocation on each request", async (t) => {
  const { sqlite, context, calls } = fixture(t);
  const request = { messages: [{ role: "user", content: "Hello" }] };
  for (const id of [1, 3, 4]) assert.equal((await intelligenceRoutes.intelligence_chat(context(id), request)).status, 403);
  assert.equal((await intelligenceRoutes.intelligence_chat(context(2), {
    messages: [{ role: "system", content: "Invalid role" }],
  })).status, 400);
  assert.equal((await intelligenceRoutes.intelligence_chat(context(2), {
    messages: [{ role: "user", content: "🙂".repeat(1300) }],
  })).status, 400);
  assert.equal(calls.length, 0);
  const result = await intelligenceRoutes.intelligence_chat(context(2), request);
  assert.match(await result.text(), /Hello back[\s\S]+\[DONE\]/);
  assert.equal(calls[0].input.model, "qwen4-35b-a3b");
  sqlite.prepare("DELETE FROM name_tags WHERE user_id = 2").run();
  assert.equal((await intelligenceRoutes.intelligence_chat(context(2), request)).status, 403);
  assert.equal(calls.length, 1);
});

test("Intelligence streams without the old daily quotas and keeps tunnel credentials server-side", async (t) => {
  const { context, calls, mockResponse } = fixture(t);
  const request = { messages: [{ role: "user", content: "Hello" }] };
  const donor = context(2);
  donor.env.INTELLIGENCE_ACCESS_CLIENT_ID = "test-client-id";
  assert.equal((await intelligenceRoutes.intelligence_chat(donor, request)).status, 503);
  assert.equal(calls.length, 0);
  donor.env.INTELLIGENCE_ACCESS_CLIENT_SECRET = "test-client-secret";

  for (let i = 0; i < 20; i++) {
    const response = await intelligenceRoutes.intelligence_chat(donor, request);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/event-stream/);
    await response.text();
  }
  assert.equal(calls.length, 20);
  const [call] = calls;
  assert.equal(call.url.href, "https://qwen.example.com/v1/chat/completions");
  assert.equal(call.request.headers.authorization, "Bearer " + donor.env.INTELLIGENCE_API_KEY);
  assert.equal(call.request.headers["CF-Access-Client-Id"], "test-client-id");
  assert.equal(call.request.headers["CF-Access-Client-Secret"], "test-client-secret");
  assert.equal(call.request.redirect, "error");
  assert.equal(call.input.stream, true);
  assert.equal(call.input.max_tokens, 768);
  assert.equal(call.input.messages.at(-1).content, "Hello");

  mockResponse.type = "text/html";
  mockResponse.text = "Private upstream error";
  const error = await intelligenceRoutes.intelligence_chat(donor, request);
  assert.equal(error.status, 503);
  assert.doesNotMatch(await error.text(), /Private upstream error|test-client-secret/);
});

test("only the head admin can save or clear a valid Venmo username", async (t) => {
  const { sqlite, context } = fixture(t);
  const save = saveDonationsVenmo;
  assert.equal((await save(context(3), "@test-recipient")).status, 403);
  assert.equal((await save(context(1), "https://another.example/")).status, 400);
  assert.equal((await save(context(1), "@")).status, 400);
  const head = context(1);
  assert.equal(await save(head, " @test-recipient "), null);
  const stored = sqlite.prepare("SELECT v FROM settings WHERE k = 'donations_venmo'");
  assert.equal(stored.get().v, "test-recipient");
  assert.ok(head.notes.some((notice) => notice.event.t === "site"));
  assert.equal(await save(context(1), ""), null);
  assert.equal(stored.get(), undefined);
});

