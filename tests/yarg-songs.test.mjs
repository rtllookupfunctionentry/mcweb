// YARG's song library: unpacking downloads (web/games/guitarhero/play/songpack.js)
// and the Drive routes (server/yargsongs.js) against a stand-in for Google.
import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { unpackSong } from "../web/games/guitarhero/play/songpack.js";

const enc = new TextEncoder();
const dec = new TextDecoder();

// A zip with deflated entries (the readers don't check CRCs).
export function zip(entries) {
  const local = [], central = [];
  let at = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name), packed = deflateRawSync(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42);
    local.push(head, n, packed); central.push(dir, n);
    at += 30 + n.length + packed.length;
  }
  const dirs = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dirs.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...local, dirs, end]));
}

// Clone Hero's .sng, version 1.
export function sng(metadata, files) {
  const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  const str = (s) => { const b = Buffer.from(s), n = Buffer.alloc(4); n.writeInt32LE(b.length); return Buffer.concat([n, b]); };
  const mask = Buffer.from(Array.from({ length: 16 }, (_, i) => (i * 37 + 11) & 255));
  const meta = Buffer.concat([u64(Object.keys(metadata).length), ...Object.entries(metadata).flatMap(([k, v]) => [str(k), str(v)])]);
  const indexLength = 8 + files.reduce((n, [name]) => n + 1 + Buffer.byteLength(name) + 16, 0);
  const dataStart = 26 + 8 + meta.length + 8 + indexLength + 8;
  const index = [u64(files.length)], blobs = [];
  let offset = dataStart;
  for (const [name, data] of files) {
    index.push(Buffer.from([Buffer.byteLength(name)]), Buffer.from(name), u64(data.length), u64(offset));
    blobs.push(Buffer.from(data.map((b, i) => b ^ mask[i % 16] ^ (i & 255))));
    offset += data.length;
  }
  const version = Buffer.alloc(4); version.writeUInt32LE(1);
  const body = Buffer.concat(blobs);
  return new Uint8Array(Buffer.concat([Buffer.from("SNGPKG"), version, mask, u64(meta.length), meta, u64(indexLength), ...index, u64(body.length), body]));
}

const chart = Buffer.from("[Song]\n{\n}\n");

test("a zip keeps its song folder; loose files get one; junk is left out", async () => {
  const out = await unpackSong("Pack.zip", zip([["A/notes.chart", chart], ["A/song.ogg", Buffer.from([1, 2, 3])], ["__MACOSX/A/notes.chart", chart], ["A/run.exe", chart]]));
  assert.deepEqual(out.map((f) => f.path), ["A/notes.chart", "A/song.ogg"]);
  assert.deepEqual([...out[1].bytes], [1, 2, 3]);
  const loose = await unpackSong("My Song.zip", zip([["notes.chart", chart]]));
  assert.deepEqual(loose.map((f) => f.path), ["My Song/notes.chart"]);
});

test("paths can't climb out of the song's folder", async () => {
  const out = await unpackSong("x.zip", zip([["../../etc/notes.chart", chart]]));
  assert.deepEqual(out.map((f) => f.path), ["etc/notes.chart"]);
});

test("a .sng becomes a song folder with a song.ini, whatever its ending, also inside a zip", async () => {
  const file = sng({ name: "T", artist: "Me" }, [["notes.chart", chart], ["song.opus", Buffer.from(Array.from({ length: 600 }, (_, i) => i & 255))]]);
  for (const [name, bytes] of [["T.sng", file], ["T.ch", file], ["pack.zip", zip([["T.sng", Buffer.from(file)]])]]) {
    const out = await unpackSong(name, bytes);
    const by = Object.fromEntries(out.map((f) => [f.path.split("/").pop(), f.bytes]));
    assert.equal(dec.decode(by["notes.chart"]), String(chart));
    assert.equal(by["song.opus"][599], 599 & 255);
    assert.match(dec.decode(by["song.ini"]), /^\[song\]\nname = T\nartist = Me\n/);
  }
});

test("files with no song in them are refused", async () => {
  await assert.rejects(unpackSong("a.zip", zip([["readme.txt", chart]])), /no song chart/);
  await assert.rejects(unpackSong("a.ch", enc.encode("hello")), /isn't a song/);
});

// A stand-in Drive in memory, for the routes themselves.
async function withDrive(items, work, opts = {}) {
  // (the server imports a JSON file the way the Cloudflare bundler allows)
  const { register } = await import("node:module");
  register("data:text/javascript,export const load = (url, context, next) => next(url, url.endsWith('.json') ? { ...context, importAttributes: { type: 'json' } } : context);");
  const { yargSongRoutes } = await import("../server/yargsongs.js");
  const real = globalThis.fetch;
  const seen = { calls: 0, most: 0, now: 0 };
  const refuse = (reason) => Response.json({ error: { code: 403, message: "no", errors: [{ reason }] } }, { status: 403 });
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    const id = u.pathname.split("/")[4];
    if (id) {
      if (u.searchParams.get("alt") === "media") return new Response("bytes of " + id);
      return opts.privateRoot ? refuse("insufficientFilePermissions") : Response.json({ name: "Root", mimeType: FOLDER });
    }
    seen.calls++; seen.most = Math.max(seen.most, ++seen.now);
    await new Promise((r) => setTimeout(r, 1));
    seen.now--;
    const parents = new Set([...u.searchParams.get("q").matchAll(/'([^']+)' in parents/g)].map((m) => m[1]));
    if (opts.blocked?.(seen)) return refuse("automatedQueries");
    if ([...parents].some((p) => opts.hidden?.has(p))) return refuse("insufficientFilePermissions");
    const match = items.filter((f) => parents.has(f.parents[0]));
    const from = Number(u.searchParams.get("pageToken") || 0);
    return Response.json({ files: match.slice(from, from + 1000), nextPageToken: match.length > from + 1000 ? String(from + 1000) : undefined });
  };
  const db = { prepare: () => ({ bind: () => ({ first: async () => ({ id: "guitarhero", state: "live", open_to_all: 1 }) }) }) };
  const saved = new Map();
  const FILES = {
    get: async (k) => (saved.has(k) ? { json: async () => JSON.parse(saved.get(k)) } : null),
    put: async (k, v) => { saved.set(k, v); },
    delete: async (k) => { saved.delete(k); },
  };
  // (user 1 is the head admin)
  const context = (root) => ({ db, user: { id: 1 }, now: Date.now(), request: new Request("https://site.test/api/x"), env: { FILES, DRIVE_API_KEY: "k", YARG_SONGS_FOLDER: root, YARG_RETRY_MS: "0" } });
  try { await work(yargSongRoutes, context, seen); } finally { globalThis.fetch = real; }
}
const FOLDER = "application/vnd.google-apps.folder";
/** Presses Build song list until it's done or paused. */
async function build(routes, context) {
  const steps = [];
  for (let i = 0; i < 100; i++) {
    const res = await routes.admin_yarg_scan(context(), {});
    const r = await res.json();
    assert.equal(res.status, 200, r.error);
    steps.push(r);
    if (r.done || r.paused) return steps;
  }
  throw new Error("the scan never finished");
}
const dir = (id, name, parent) => ({ id, name, mimeType: FOLDER, parents: [parent] });
const file = (id, name, parent, size = 10) => ({ id, name, parents: [parent], size: String(size) });

test("a Drive folder with a chart is one song, and only its own files can be fetched", async () => {
  const root = "rootAAAAAAAAAAAAAAAAAAAA";
  const items = [
    dir("packAAAAAAAAAAAA", "Pack", root), dir("songAAAAAAAAAAAA", "Artist - Song", "packAAAAAAAAAAAA"),
    file("f-chart", "notes.mid", "songAAAAAAAAAAAA"), file("f-audio", "song.ogg", "songAAAAAAAAAAAA", 20), file("f-video", "video.mp4", "songAAAAAAAAAAAA"),
    dir("nochartAAAAAAAAA", "Art only", root), file("f-art", "album.png", "nochartAAAAAAAAA"),
    file("f-zip", "Loose.zip", root), file("f-readme", "readme.txt", root),
  ];
  await withDrive(items, async (routes, context) => {
    assert.equal((await (await routes.yarg_songs(context(root))).json()).unbuilt, true);
    await build(routes, () => context(root));
    const list = await (await routes.yarg_songs(context(root))).json();
    assert.deepEqual(list.songs.map((s) => [s.name, s.folder, s.size, s.parts]), [
      ["Artist - Song", "Pack", 30, ["notes.mid", "song.ogg"]],
      ["Loose.zip", "", 10, undefined],
    ]);
    const get = (body) => routes.yarg_song_file(context(root), body);
    assert.equal(await (await get({ id: "songAAAAAAAAAAAA", part: "song.ogg" })).text(), "bytes of f-audio");
    assert.equal((await get({ id: "songAAAAAAAAAAAA", part: "video.mp4" })).status, 404);
    assert.equal((await get({ id: "songAAAAAAAAAAAA" })).status, 404);
    assert.equal(await (await get({ id: "f-zip" })).text(), "bytes of f-zip");
  });
});

test("thousands of song folders are all listed, a few requests at a time", async () => {
  const root = "rootBBBBBBBBBBBBBBBBBBBB";
  const items = [];
  for (let i = 0; i < 5000; i++) {
    const id = "song" + String(i).padStart(12, "0");
    items.push(dir(id, "Song " + i, root), ...["notes.chart", "song.ini", "song.opus", "guitar.opus", "album.jpg"].map((n) => file(id + n, n, id)));
  }
  await withDrive(items, async (routes, context, seen) => {
    const steps = await build(routes, () => context(root));
    assert.ok(steps.length > 1, "a big folder takes several steps");
    const list = await (await routes.yarg_songs(context(root))).json();
    assert.equal(list.songs.length, 5000);
    assert.equal(list.cut, false);
    assert.ok(list.songs.every((s) => s.parts.length === 5));
    assert.ok(seen.calls < 300 && seen.most <= 3, JSON.stringify(seen));
  });
});

test("the folder set in Admin wins over the old secret, and only a folder link is saved", async () => {
  const chosen = "rootCCCCCCCCCCCCCCCCCCCC";
  await withDrive([file("f-new", "New.zip", chosen)], async (routes, context) => {
    const c = context("rootOLDOLDOLDOLDOLDOLDOLD");
    c.db = { prepare: (sql) => ({ bind: () => ({ first: async () => (/FROM settings/.test(sql) ? { v: "https://drive.google.com/drive/folders/" + chosen + "?usp=sharing" } : { id: "guitarhero", state: "live", open_to_all: 1 }) }) }) };
    await build(routes, () => ({ ...context("x"), db: c.db }));
    const list = await (await routes.yarg_songs(c)).json();
    assert.deepEqual(list.songs.map((s) => s.name), ["New.zip"]);
  });
  const { adminRoutes } = await import("../server/admin.js");
  const db = { prepare: () => ({ bind: () => ({ first: async () => null, all: async () => ({ results: [] }), run: async () => ({}) }) }) };
  const refused = await adminRoutes.admin_settings_save({ db, user: { id: 1 }, now: Date.now(), notes: [] }, { songsFolder: "https://example.com/folders/" + chosen });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /Drive folder link/);
});

test("folders that aren't shared are left out and counted, and the rest is listed", async () => {
  const root = "rootDDDDDDDDDDDDDDDDDDDD";
  const items = [];
  const hidden = new Set();
  for (let i = 0; i < 100; i++) {
    const id = "song" + String(i).padStart(12, "0");
    items.push(dir(id, "Song " + i, root), file(id + "c", "notes.chart", id));
    if (i === 7 || i === 63) hidden.add(id);
  }
  await withDrive(items, async (routes, context) => {
    const last = (await build(routes, () => context(root))).at(-1);
    assert.equal(last.have.songs, 98);
    assert.equal(last.have.skipped.private, 2);
  }, { hidden });
});

test("when Google blocks the scan it pauses with the reason, then carries on", async () => {
  const root = "rootEEEEEEEEEEEEEEEEEEEE";
  const items = [];
  for (let i = 0; i < 600; i++) {
    const id = "song" + String(i).padStart(12, "0");
    items.push(dir(id, "Song " + i, root), file(id + "c", "notes.chart", id));
  }
  let block = true;
  await withDrive(items, async (routes, context) => {
    const paused = (await build(routes, () => context(root))).at(-1);
    assert.match(paused.paused, /automatedQueries/);
    assert.ok(paused.scanning && paused.waiting > 0);
    block = false;
    const last = (await build(routes, () => context(root))).at(-1);
    assert.equal(last.have.songs, 600);
  }, { blocked: (seen) => block && seen.calls > 5 });
});

test("a main folder that isn't shared says so", async () => {
  await withDrive([], async (routes, context) => {
    const res = await routes.admin_yarg_scan(context("rootFFFFFFFFFFFFFFFFFFFF"), {});
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /isn't shared with everyone.*insufficientFilePermissions/);
  }, { privateRoot: true });
});
