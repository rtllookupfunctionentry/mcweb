// Game files the site hosts itself (R2 bucket bound as FILES), for games whose makers allow it.
//   GET /api/files/index.json            which games have a hosted file: { games: { <id>: { name, size, etag } } }
//   GET /api/files/<game>/<file name>     the file (Range requests too, so a broken download carries on)
// Signed-in accounts only, and only for a game the account may play (the same check as its page).
// tools/host-files.mjs uploads the files: each in parts of at most 256 MiB (wrangler's upload cap),
// plus index.json, which also lists each file's parts. Stitched back together here.
import { accountBlock, authed } from "../../../server/auth.js";
import { gameGate } from "../../../server/games.js";
import { meter, meteredDb } from "../../../server/meter.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
const fail = (status, message) => json({ error: message }, status);

export async function onRequest({ request, env, waitUntil }) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  if (!env.DB) return fail(503, "Not available.");
  const tally = { read: 0, written: 0 };
  const c = { db: meteredDb(env.DB, tally), env, request, now: Date.now(), cookies: [] };
  const auth = await authed(c);
  if (!auth || accountBlock(auth.user, c.now)) return fail(401, "Sign in first.");
  const due = meter(env.DB, auth.user.id, c.now, tally);
  if (due) waitUntil(due);

  // (no bucket bound, or nothing uploaded yet: no game is hosted)
  const index = env.FILES ? await env.FILES.get("index.json").then((o) => (o ? o.json() : null)).catch(() => null) : null;
  const games = index?.games || {};
  const path = new URL(request.url).pathname.replace(/^\/api\/files\/?/, "");
  if (path === "index.json") {
    return json({ games: Object.fromEntries(Object.entries(games).map(([id, f]) => [id, { name: f.name, size: f.size, etag: f.etag }])) });
  }
  const m = path.match(/^([a-z0-9-]{2,32})\/([^/]+)$/);
  if (!m) return fail(404, "No such file.");
  const [, id, rawName] = m;
  const file = games[id];
  if (!file || file.name !== decodeURIComponent(rawName)) return fail(404, "That game isn't hosted here.");
  const gate = await gameGate(c.db, auth.user, `/games/${id}/`);
  if (!gate.ok) return fail(403, "Your account can't play this game.");

  const etag = `"${file.etag}"`;
  const headers = { "content-type": "application/octet-stream", "accept-ranges": "bytes", etag, "cache-control": "private, no-store" };
  // A range (one span), unless If-Range names another version: then the whole file.
  let start = 0, end = file.size - 1, partial = false;
  const range = request.headers.get("range");
  const ifRange = request.headers.get("if-range");
  if (range && (!ifRange || ifRange === etag)) {
    const r = range.match(/^bytes=(\d*)-(\d*)$/);
    if (!r || (!r[1] && !r[2])) return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.size}` } });
    if (r[1]) { start = Number(r[1]); if (r[2]) end = Math.min(end, Number(r[2])); }
    else start = Math.max(0, file.size - Number(r[2]));
    if (start > end || start >= file.size) return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.size}` } });
    partial = true;
    headers["content-range"] = `bytes ${start}-${end}/${file.size}`;
  }
  headers["content-length"] = String(end - start + 1);
  if (request.method === "HEAD") return new Response(null, { status: partial ? 206 : 200, headers });

  // The parts that hold [start, end], read one after another into one stream.
  const { readable, writable } = new TransformStream();
  const pump = (async () => {
    let at = 0;
    for (const part of file.parts) {
      const from = Math.max(start, at), to = Math.min(end, at + part.size - 1);
      if (from <= to) {
        const obj = await env.FILES.get(part.key, { range: { offset: from - at, length: to - from + 1 } });
        if (!obj) throw new Error(`missing part ${part.key}`);
        await obj.body.pipeTo(writable, { preventClose: true });
      }
      at += part.size;
      if (at > end) break;
    }
    await writable.close();
  })().catch((e) => writable.abort(e).catch(() => {}));
  waitUntil(pump);
  return new Response(readable, { status: partial ? 206 : 200, headers });
}
