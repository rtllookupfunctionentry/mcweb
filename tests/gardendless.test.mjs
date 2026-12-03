// The Gardendless page's file reader (web/games/gardendless/pvzge-file.js)
// against a made-up Windows program laid out like the Tauri download, and the
// frame's per-account save storage (bridge.js).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const web = new URL("../web/games/gardendless/", import.meta.url);
const context = vm.createContext({ TextDecoder, Uint8Array, Uint32Array, DataView, Math, Promise, Error, Set, Array, Object, String, Number });
vm.runInContext(readFileSync(new URL("pvzge-file.js", web), "utf8"), context);
const GF = context.GardendlessFile;

const BASE = 0x140000000;
const RDATA_RVA = 0x1000;
const RDATA_RAW = 0x400;

/**
 * A 64-bit PE whose .rdata holds each file's name next to its bytes, then
 * the (name, bytes) table at `tableAt` (an offset into .rdata), then padding.
 */
function fakeProgram(files, { rdataSize = 1 << 20, tableAt = null, version = "0.14.0.0" } = {}) {
  const rsrcText = Buffer.from(`\0\0VS_VERSION_INFO\0ProductVersion\0${version}\0`, "utf16le");
  const rsrcRaw = RDATA_RAW + rdataSize;
  const out = new Uint8Array(rsrcRaw + rsrcText.length + 16);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0x5a4d, true);
  view.setUint32(0x3c, 0x80, true);
  view.setUint32(0x80, 0x4550, true);
  view.setUint16(0x84, 0x8664, true);
  view.setUint16(0x86, 2, true);
  view.setUint16(0x94, 240, true);
  const opt = 0x98;
  view.setUint16(opt, 0x20b, true);
  view.setUint32(opt + 24, BASE % 2 ** 32, true);
  view.setUint32(opt + 28, Math.floor(BASE / 2 ** 32), true);
  const section = (i, name, rva, size, raw) => {
    const at = opt + 240 + i * 40;
    out.set(Buffer.from(name), at);
    view.setUint32(at + 8, size, true);
    view.setUint32(at + 12, rva, true);
    view.setUint32(at + 16, size, true);
    view.setUint32(at + 20, raw, true);
  };
  section(0, ".rdata", RDATA_RVA, rdataSize, RDATA_RAW);
  section(1, ".rsrc", RDATA_RVA + rdataSize + 0x1000, rsrcText.length, rsrcRaw);
  out.set(rsrcText, rsrcRaw);
  // Names and bytes, interleaved, from the start of .rdata.
  let at = RDATA_RAW + 64;
  const va = (offset) => BASE + RDATA_RVA + (offset - RDATA_RAW);
  const records = [];
  for (const [path, bytes] of files) {
    const name = Buffer.from(path);
    out.set(name, at);
    const keyAt = at;
    at += name.length;
    out.set(bytes, at);
    records.push([va(keyAt), name.length, va(at), bytes.length]);
    at += bytes.length + 3;
  }
  let table = tableAt === null ? at + 64 : RDATA_RAW + tableAt;
  table += (8 - (table % 8)) % 8;
  assert.ok(table > at && table + records.length * 32 < RDATA_RAW + rdataSize, "table fits");
  records.forEach((r, i) => r.forEach((n, j) => view.setBigUint64(table + i * 32 + j * 8, BigInt(n), true)));
  return { bytes: out, table };
}

const blob = (bytes, name = "pvzge-0.14.0.exe") => Object.assign(new Blob([bytes]), { name });
const gameFiles = () => [
  ...GF.REQUIRED.map((p) => [p, Buffer.from(`brotli bytes of ${p}`)]),
  ["/cocos-js/cc.js", Buffer.from("engine")],
  ["/assets/main/config.json", Buffer.from("{}")],
  ...Array.from({ length: 120 }, (_, i) => [`/assets/resources/native/${i}.png`, Buffer.alloc(200 + i, i)]),
];

test("finds every file in the download, with its version", async () => {
  const files = gameFiles();
  const { bytes } = fakeProgram(files);
  const game = await GF.open(blob(bytes));
  assert.equal(game.entries.length, files.length);
  assert.equal(game.version, "0.14.0");
  for (const e of game.entries) {
    const want = files.find(([p]) => p === e.path)[1];
    assert.deepEqual(Buffer.from(bytes.subarray(e.offset, e.offset + e.length)), want, e.path);
  }
  assert.equal(game.bytes, files.reduce((n, [, b]) => n + b.length, 0));
});

test("a table that spans two of the reader's chunks is still found whole", async () => {
  const files = gameFiles();
  const rdataSize = 17 * 1024 * 1024;
  // The reader goes back from the end in 16 MiB chunks: put the table across the boundary.
  const boundary = rdataSize - 16 * 1024 * 1024;
  const { bytes, table } = fakeProgram(files, { rdataSize, tableAt: boundary - 40 * 32 + 16 });
  assert.ok(table < RDATA_RAW + boundary && table + files.length * 32 > RDATA_RAW + boundary);
  const game = await GF.open(blob(bytes));
  assert.equal(game.entries.length, files.length);
});

test("other programs and partial copies are refused with a clear message", async () => {
  await assert.rejects(GF.open(blob(new Uint8Array(2 << 20))), /isn't the Gardendless game/);
  const missing = gameFiles().filter(([p]) => p !== "/src/settings.json");
  await assert.rejects(GF.open(blob(fakeProgram(missing).bytes)), /Couldn't find the game/);
  const unsafe = [...gameFiles(), ["/assets/../../evil.js", Buffer.from("x")]];
  await assert.rejects(GF.open(blob(fakeProgram(unsafe).bytes)), /Couldn't find the game/);
});

test("reads are batched by position, and big files get a read of their own", () => {
  const entries = [
    { path: "/a", offset: 0, length: 10 },
    { path: "/b", offset: 20, length: 10 },
    { path: "/c", offset: 40, length: 100 },
    { path: "/d", offset: 5_000_000, length: 10 },
  ];
  const batches = GF.batches(entries, 64);
  // JSON: the arrays come from another realm.
  assert.deepEqual(JSON.parse(JSON.stringify(batches.map((b) => b.files.map((f) => f.path)))), [["/a", "/b"], ["/c"], ["/d"]]);
  assert.equal(GF.contentType("/x/y.wasm"), "application/wasm");
  assert.equal(GF.packable("/a.json"), true);
  assert.equal(GF.packable("/a.mp3"), false);
});

// ---- bridge.js: one save per account ----

class MemoryStorage {
  #m = new Map();
  get length() { return this.#m.size; }
  key(i) { return [...this.#m.keys()][i] ?? null; }
  getItem(k) { return this.#m.has(k) ? this.#m.get(k) : null; }
  setItem(k, v) { this.#m.set(String(k), String(v)); }
  removeItem(k) { this.#m.delete(k); }
}

function frameWith(storage, prefix, { playerName, navigator } = {}) {
  const parent = { GardendlessHost: prefix ? {
    storagePrefix: prefix, playerName, quit() { parent.quit = true; },
    fullscreen(on) { parent.fullscreen = on; }, isFullscreen: () => !!parent.fullscreen,
  } : undefined };
  const location = { replaced: null, replace(url) { this.replaced = url; } };
  const win = vm.createContext({ location, navigator, TextEncoder, TextDecoder });
  Object.defineProperty(win, "localStorage", { configurable: true, get: () => storage });
  vm.runInContext("var window = globalThis;", win);
  win.parent = parent;
  try { vm.runInContext(readFileSync(new URL("bridge.js", web), "utf8"), win); } catch { /* sent back to the page */ }
  return { win, parent, location };
}

test("each account's save is kept apart in the shared localStorage", () => {
  const storage = new MemoryStorage();
  storage.setItem("launcher-pref", "keep");
  const a = frameWith(storage, "gardendless:1:");
  vm.runInContext("localStorage.setItem('PvZ2_PlayerProperties', '{\"coins\":5}'); localStorage.Other = 'x';", a.win);
  const b = frameWith(storage, "gardendless:2:");
  assert.equal(vm.runInContext("localStorage.getItem('PvZ2_PlayerProperties')", b.win), null);
  vm.runInContext("localStorage.setItem('PvZ2_PlayerProperties', '{\"coins\":9}')", b.win);
  assert.equal(vm.runInContext("localStorage.getItem('PvZ2_PlayerProperties')", a.win), '{"coins":5}');
  assert.equal(vm.runInContext("localStorage.Other", a.win), "x");
  assert.equal(vm.runInContext("localStorage.length", a.win), 2);
  assert.deepEqual(JSON.parse(vm.runInContext("JSON.stringify(Object.keys(localStorage).sort())", a.win)), ["Other", "PvZ2_PlayerProperties"]);
  vm.runInContext("localStorage.clear()", a.win);
  assert.equal(storage.getItem("gardendless:1:PvZ2_PlayerProperties"), null);
  assert.equal(storage.getItem("gardendless:2:PvZ2_PlayerProperties"), '{"coins":9}');
  assert.equal(storage.getItem("launcher-pref"), "keep");
  vm.runInContext("window.close()", a.win);
  assert.equal(a.parent.quit, true);
});

test("the frame opened on its own goes back to the game page", () => {
  const { location } = frameWith(new MemoryStorage(), null);
  assert.equal(location.replaced, "/games/gardendless/");
});

test("players still called New Player take the account's name; renamed ones keep theirs", () => {
  const storage = new MemoryStorage();
  storage.setItem("gardendless:1:PvZ2_PlayerProperties", JSON.stringify([{ name: "New Player", coin: 5 }, { name: "Zomboss" }]));
  const { win } = frameWith(storage, "gardendless:1:", { playerName: "Fellahead" });
  assert.equal(vm.runInContext("GardendlessPlayerName", win), "Fellahead");
  const players = JSON.parse(vm.runInContext("localStorage.getItem('PvZ2_PlayerProperties')", win));
  assert.deepEqual(players.map((p) => p.name), ["Fellahead", "Zomboss"]);
  assert.equal(players[0].coin, 5);
  // Other keys pass through untouched.
  storage.setItem("gardendless:1:PvZ2_Settings", '{"name":"New Player"}');
  assert.equal(vm.runInContext("localStorage.getItem('PvZ2_Settings')", win), '{"name":"New Player"}');
});

test("the game's own fullscreen calls count only after a player's click or key", async () => {
  const activation = { isActive: false };
  const { win, parent } = frameWith(new MemoryStorage(), "gardendless:1:", { navigator: { userActivation: activation } });
  const invoke = (value) => vm.runInContext(`__TAURI_INTERNALS__.invoke("plugin:window|set_fullscreen", { label: "main", value: ${value} })`, win);
  parent.fullscreen = true;
  await invoke(false); // the game applying its saved window mode as it starts
  assert.equal(parent.fullscreen, true);
  activation.isActive = true;
  await invoke(false); // the player switching it off in the game's settings
  assert.equal(parent.fullscreen, false);
  await assert.rejects(vm.runInContext('__TAURI_INTERNALS__.invoke("plugin:shell|execute", {})', win), /isn't available in the browser version/);
});

test("the game's mod files live in the save storage", async () => {
  const storage = new MemoryStorage();
  const { win } = frameWith(storage, "gardendless:1:");
  const call = (cmd, args, options) => vm.runInContext(`__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}, ${JSON.stringify(options)})`, win);
  await call("plugin:fs|mkdir", { path: "gp-next/packs", options: { baseDir: 14, recursive: true } });
  assert.equal(await call("plugin:fs|exists", { path: "gp-next" }), true);
  const bytes = vm.runInContext("new TextEncoder().encode('{\"a\":1}')", win);
  await vm.runInContext("(b) => __TAURI_INTERNALS__.invoke('plugin:fs|write_text_file', b, { headers: { path: encodeURIComponent('gp-next/packs/x.json') } })", win)(bytes);
  const listed = await call("plugin:fs|read_dir", { path: "gp-next/packs" });
  assert.deepEqual(JSON.parse(JSON.stringify(listed)).map((e) => [e.name, e.isFile]), [["x.json", true]]);
  const text = new TextDecoder().decode(await call("plugin:fs|read_text_file", { path: "./gp-next//packs/x.json" }));
  assert.equal(text, '{"a":1}');
  await assert.rejects(call("plugin:fs|read_text_file", { path: "gp-next/missing.json" }), /No such file/);
  await call("plugin:fs|remove", { path: "gp-next", options: { recursive: true } });
  assert.equal(storage.length, 0);
});

// ---- sw.js: what the game frame is served ----

async function serviceWorker(entries, meta) {
  const store = new Map(Object.entries(entries));
  const caches = {
    has: async (name) => name === meta.cache,
    open: async (name) => ({
      match: async (url) => {
        const path = new URL(url, "http://site").pathname;
        if (name === "gardendless-meta") return path === "/games/gardendless/__install.json" ? new Response(JSON.stringify(meta)) : undefined;
        const e = store.get(path);
        return e ? new Response(e.body, { headers: e.headers }) : undefined;
      },
    }),
  };
  const handlers = {};
  const network = [];
  const context = {
    self: { location: { origin: "http://site" }, addEventListener: (t, fn) => { handlers[t] = fn; }, skipWaiting() {}, clients: { claim() {} } },
    caches, fetch: async (request) => { network.push(new URL(request.url).pathname); return new Response("from the site"); },
    Response, Request, Headers, URL, DecompressionStream, Uint8Array, Array, Promise,
  };
  vm.runInNewContext(readFileSync(new URL("sw.js", web), "utf8"), context);
  const get = async (path) => {
    let reply;
    handlers.fetch({ request: new Request(`http://site${path}`), respondWith: (p) => { reply = p; } });
    return reply ? await reply : null;
  };
  return { get, network };
}

test("the service worker serves the unpacked game, with the bridge, the account name and silence for sound", async () => {
  const deflated = Buffer.from(await new Response(new Blob(['console.log("New Player")']).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  const P = "/games/gardendless/play";
  const { get, network } = await serviceWorker({
    [`${P}/index.html`]: { body: "<html><head><title>x</title></head></html>", headers: { "content-type": "text/html" } },
    [`${P}/assets/main/index.js`]: { body: deflated, headers: { "content-type": "text/javascript", "x-gd-enc": "deflate-raw", "x-gd-size": "25" } },
    [`${P}/cocos-js/cc.js`]: { body: "engine", headers: { "content-type": "text/javascript", "x-gd-size": "6" } },
  }, { cache: "gardendless-files-x", skipped: ["/assets/music.zip"] });

  const html = await (await get(`${P}/`)).text();
  assert.match(html, /<head>\s*<script src="\/games\/gardendless\/bridge.js"><\/script>\s*<script>[\s\S]*?self\.GardendlessStepAnimations =[\s\S]*<\/script><title>/);
  assert.equal(await (await get("/assets/main/index.js")).text(), 'console.log((self.GardendlessPlayerName||"New Player"))');
  const engine = await get(`${P}/cocos-js/cc.js?v=2`);
  assert.equal(await engine.text(), "engine");
  assert.equal(engine.headers.get("content-length"), "6");

  const sound = await get("/assets/resources/native/9e/x.mp3");
  assert.equal(sound.headers.get("content-type"), "audio/mpeg");
  const bytes = new Uint8Array(await sound.arrayBuffer());
  assert.equal(bytes.length, 104 * 40);
  assert.deepEqual([...bytes.subarray(0, 4)], [0xff, 0xfb, 0x10, 0xc4]);
  const zip = new Uint8Array(await (await get("/assets/music.zip")).arrayBuffer());
  assert.deepEqual([...zip.subarray(0, 4)], [0x50, 0x4b, 0x05, 0x06]);

  assert.equal((await get(`${P}/assets/not-there.png`)).status, 404);
  assert.equal(await (await get("/site.css")).text(), "from the site");
  assert.equal(await get("/games/gardendless/bridge.js"), null); // the page's own files aren't the worker's
  assert.deepEqual(network, ["/site.css"]);
});

test("the service worker's speed-ups: engine and game patches, no splash wait, smaller render textures", async () => {
  const P = "/games/gardendless/play";
  const engineText = [
    "set:function(t){this._customMaterial=t,this.updateMaterial(),this.markForUpdateRenderData()}",
    "var s=r.spriteFrame.texture,a=s.width,o=s.height,h=r.region;",
    "i.update=function(t){this._dragonBones.advanceTime(t)}",
    "t.emit(e.EVENT_BEFORE_RENDER),this._pipeline.render(i)",
    "this.allowImageBitmap=!1",
    "i._assignImage=function(t,e,i){var n=t.data;if(n&&(this.uploadData(n,e,i),",
  ].join("\n");
  const rt = (w, h) => JSON.stringify([1, ["4abhwx3OhGUqy78UfAU2OF"], ["_textureSource"], ["cc.RenderTexture", "cc.SpriteFrame"], 0, [
    [[{ base: "2,2,0,0,0,0", w, h, n: "Ghost" }], [0], 0, [], [], []],
    [[{ name: "", rect: { x: 0, y: 0, width: w, height: h }, offset: { x: 0, y: 0 }, originalSize: { width: w, height: h }, rotated: false }], [1], 0, [0], [0], [0]],
  ]]);
  const big = rt(2048, 1280) + " ".repeat(5000);
  const text = (body, type = "application/json") => ({ body, headers: { "content-type": type, "x-gd-size": String(Buffer.byteLength(body)) } });
  const { get } = await serviceWorker({
    [`${P}/cocos-js/_virtual_cc-abc123.js`]: text(engineText, "text/javascript"),
    [`${P}/assets/main/index.js`]: text("P(this.screenColor).to(1.33,{a:0}).call((function(){e.loadRes()})).start()", "text/javascript"),
    [`${P}/src/settings.json`]: text(JSON.stringify({ splashScreen: { totalTime: 2000, logo: { type: "none" } }, launch: { launchScene: "x" } })),
    [`${P}/assets/resources/import/01/ghost.json`]: text(rt(2048, 1280)),
    [`${P}/assets/resources/import/0b/shade.json`]: text(rt(1280, 640)),
    [`${P}/assets/resources/import/0c/big.json`]: text(big),
  }, { cache: "gardendless-files-x" });

  const engine = await (await get("/cocos-js/_virtual_cc-abc123.js")).text();
  for (const added of ["self.GardendlessRefreshMaterial(", "r.parent.width===2*a", "self.GardendlessStepAnimations(this._dragonBones,t)",
    "self.GardendlessSkipIdleCameras(i),this._pipeline.render(i)", "this.allowImageBitmap=!0", "self.GardendlessReleaseImage(t,n),"]) {
    assert.ok(engine.includes(added), added);
  }
  assert.equal(await (await get("/assets/main/index.js")).text(), "P(this.screenColor).to(1.33,{a:0}).start(),e.loadRes()");
  assert.equal(JSON.parse(await (await get("/src/settings.json")).text()).splashScreen.totalTime, 0);

  const ghost = JSON.parse(await (await get("/assets/resources/import/01/ghost.json")).text());
  assert.deepEqual([ghost[5][0][0][0].w, ghost[5][0][0][0].h], [1024, 640]);
  assert.deepEqual(ghost[5][1][0][0].rect, { x: 0, y: 0, width: 1024, height: 640 });
  assert.deepEqual(ghost[5][1][0][0].originalSize, { width: 1024, height: 640 });
  assert.equal(await (await get("/assets/resources/import/0b/shade.json")).text(), rt(1280, 640));
  assert.equal(await (await get("/assets/resources/import/0c/big.json")).text(), big); // only small files are read
});

test("the frame's animation stepping goes every other frame only when the game's own work makes frames late", () => {
  const html = readFileSync(new URL("sw.js", web), "utf8").match(/const FRAME_HELPERS = `<script>([\s\S]*?)<\/script>`/)[1];
  let now = 0;
  const listeners = {};
  const director = { getScene: () => "level", on: (name, fn) => { listeners[name] = fn; } };
  const self = { cc: { director, game: { frameTime: 1000 / 60 } } };
  vm.runInNewContext(html, { self, performance: { now: () => now } });
  const run = (frames, gap, work) => {
    let steps = 0;
    const bones = { advanceTime: () => { steps++; } };
    for (let i = 0; i < frames; i++) {
      listeners.director_begin_frame?.();
      now += work;
      self.GardendlessStepAnimations(bones, gap / 1000);
      listeners.director_end_frame?.();
      now += gap - work;
    }
    return steps;
  };
  assert.equal(run(400, 1000 / 60, 10), 400); // keeping up
  assert.equal(run(400, 33.4, 5), 400); // a 30 Hz screen, little work
  assert.ok(run(400, 25, 22) < 230); // the game's work makes frames late
});

test("the music archive (a zip of sound) is recognised from its end, without unpacking it whole", async () => {
  const { brotliCompressSync } = await import("node:zlib");
  const { BrotliDecode } = await import(new URL("brotli-decode.js", web));
  const source = readFileSync(new URL("install-worker.js", web), "utf8").replace(/^import .*$/m, "");
  const worker = vm.createContext({ self: {}, BrotliDecode, TextDecoder, DataView, Uint8Array, Int8Array });
  vm.runInContext(`${source}\n;globalThis.t = { endOf, soundOnly };`, worker);
  const { endOf, soundOnly } = worker.t;
  const zip = (files) => {
    const parts = [], dir = [];
    let at = 0;
    for (const [name, size] of files) {
      const n = Buffer.from(name), local = Buffer.alloc(30), entry = Buffer.alloc(46), data = Buffer.alloc(size, 7);
      local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(n.length, 26);
      entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42);
      parts.push(local, n, data); dir.push(entry, n);
      at += 30 + n.length + size;
    }
    const d = Buffer.concat(dir), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
    return Buffer.concat([...parts, d, end]);
  };
  const music = zip([["music/", 0], ...Array.from({ length: 30 }, (_, i) => [`music/${i}.mp3`, 90000]), ["music/0.mp3.meta", 20]]);
  const mixed = zip([["a.mp3", 90000], ["level.json", 90000]]);
  for (const [bytes, sound] of [[music, true], [mixed, false]]) {
    const input = new Int8Array(brotliCompressSync(bytes));
    const end = endOf(input, 20000);
    assert.ok(end.base > 0);
    assert.deepEqual(Buffer.from(end.bytes), bytes.subarray(end.base));
    assert.equal(soundOnly(end.bytes, end.base), sound);
  }
  const tiny = endOf(new Int8Array(brotliCompressSync(music)), 1);
  assert.equal(soundOnly(tiny.bytes.subarray(tiny.bytes.length - 100), tiny.base + tiny.bytes.length - 100), null); // file list not in what's kept
});
