// The page's world/file store (web/dev/persistent-storage.js), run without
// IndexedDB so it works from memory only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../web/dev/persistent-storage.js", import.meta.url), "utf8");
/** A fresh copy of the store, as a page that has just loaded would have; `clock` drives Date.now(). */
const freshStore = (clock = { now: Date.now() }) => {
  const context = vm.createContext({ console: { log() {}, warn() {}, error() {} }, atob, btoa });
  vm.runInContext("Date.now = () => clock.now;", Object.assign(context, { clock }));
  vm.runInContext(source, context);
  return context.mcWebStorage;
};
const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const world = (levelId, files = [{ path: "level.dat", data: "AA==" }]) => JSON.stringify({ levelId, files });
/** A minute later: the delete guard for just-saved worlds has passed. */
const later = (clock) => { clock.now += 61_000; };

test("a world imported while the game runs survives the game's deleted-world sync", () => {
  const clock = { now: 1e12 };
  const store = freshStore(clock);
  store.storeWorldSnapshot(world("Old"));
  later(clock);
  // The game boots and lists its saves.
  assert.deepEqual(JSON.parse(store.startupWorldMetadata()).map((w) => w.levelId), ["Old"]);
  assert.equal(store.storeImportedWorld(world("Imported")), true);
  later(clock);
  // The game has no folder for it yet, so its sync asks to delete it.
  assert.equal(store.deleteWorld("Imported"), false);
  assert.deepEqual(JSON.parse(store.worldIds()), ["Old", "Imported"]);
  // A world the game did list can still be deleted.
  assert.equal(store.deleteWorld("Old"), true);
  assert.deepEqual(JSON.parse(store.worldIds()), ["Imported"]);
});

test("an import made before the game lists its saves is an ordinary world", () => {
  const clock = { now: 1e12 };
  const store = freshStore(clock);
  assert.equal(store.storeImportedWorld(world("Early")), true);
  assert.deepEqual(JSON.parse(store.startupWorldMetadata()).map((w) => w.levelId), ["Early"]);
  later(clock);
  assert.equal(store.deleteWorld("Early"), true);
  assert.deepEqual(JSON.parse(store.worldIds()), []);
});

test("a world saved moments ago is never deleted by the game's sync", () => {
  const store = freshStore();
  store.storeWorldSnapshot(world("Fresh"));
  assert.equal(store.deleteWorld("Fresh"), false);
});

test("an invalid import is refused and not protected", () => {
  const store = freshStore();
  store.startupWorldMetadata();
  assert.equal(store.storeImportedWorld("not json"), false);
  assert.equal(store.storeImportedWorld(JSON.stringify({ levelId: "../x", files: [] })), false);
  assert.equal(store.storeImportedWorld(world("Bad", [{ path: "level.dat", data: "not base64!" }])), false);
  assert.deepEqual(JSON.parse(store.worldIds()), []);
});

test("snapshots merge: a metadata-only save keeps the region files, and bytes come back unchanged", () => {
  const store = freshStore();
  const region = regionFile([[0, 3000], [5, 9000]]);
  store.storeWorldSnapshot(world("W", [{ path: "level.dat", data: b64([1, 2, 3]) }, { path: "region/r.0.0.mca", data: b64(region) }]));
  store.storeWorldSnapshot(world("W", [{ path: "level.dat", data: b64([4, 5]) }]));
  const files = Object.fromEntries(JSON.parse(store.worldSnapshot("W")).files.map((f) => [f.path, Buffer.from(f.data, "base64")]));
  assert.deepEqual([...files["level.dat"]], [4, 5]);
  assert.deepEqual(chunkPayloads(files["region/r.0.0.mca"]), chunkPayloads(region));
  assert.deepEqual(JSON.parse(store.startupWorldMetadata())[0].files.map((f) => f.path), ["level.dat"]);
  assert.equal(store.worldBytes("W"), 2 + files["region/r.0.0.mca"].length);
  assert.deepEqual([...store.worldFiles("W").map((f) => f.path)].sort(), ["level.dat", "region/r.0.0.mca"]);
});

// ---- region compaction ----

/** A region file whose chunks sit at scattered sectors with stale gaps between them. */
function regionFile(chunks) {
  const placed = [];
  let sector = 4; // leave two stale sectors after the header
  for (const [index, length] of chunks) {
    const sectors = Math.ceil((4 + length) / 4096);
    placed.push({ index, length, sector, sectors: sectors + 1 }); // over-allocated, as after a shrink
    sector += sectors + 2;
  }
  const out = new Uint8Array(sector * 4096);
  const view = new DataView(out.buffer);
  out.fill(0xee, 8192, 4 * 4096); // stale bytes the compactor must drop
  for (const p of placed) {
    view.setUint32(p.index * 4, (p.sector << 8) | p.sectors);
    view.setUint32(4096 + p.index * 4, 1000 + p.index); // timestamp
    const at = p.sector * 4096;
    view.setUint32(at, p.length);
    out[at + 4] = 4; // LZ4
    for (let i = 1; i < p.length; i++) out[at + 4 + i] = (i * 7 + p.index) & 0xff;
  }
  return out;
}
/** index -> payload bytes, plus the timestamp table. */
function chunkPayloads(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = { times: [...bytes.subarray(4096, 8192)] };
  for (let i = 0; i < 1024; i++) {
    const loc = view.getUint32(i * 4);
    if (!loc) continue;
    const at = (loc >>> 8) * 4096;
    out[i] = [...bytes.subarray(at, at + 4 + view.getUint32(at))];
  }
  return out;
}

test("compacting a region drops stale sectors and keeps every chunk", () => {
  const { compactRegion } = freshStore()._internal;
  const region = regionFile([[0, 100], [7, 5000], [1023, 4092], [512, 20000]]);
  const compact = compactRegion(region);
  assert.ok(compact.length < region.length);
  assert.equal(compact.length % 4096, 0);
  assert.deepEqual(chunkPayloads(compact), chunkPayloads(region));
  // Canonical: compacting again changes nothing, so unchanged files compare equal.
  assert.deepEqual([...compactRegion(compact)], [...compact]);
});

test("a region that does not parse is stored as it is", () => {
  const { compactRegion } = freshStore()._internal;
  assert.equal(compactRegion(new Uint8Array(100)), null);
  const broken = regionFile([[3, 6000]]);
  new DataView(broken.buffer).setUint32(3 * 4, (999 << 8) | 2); // points past the end
  assert.equal(compactRegion(broken), null);
  const tooLong = regionFile([[3, 6000]]);
  const at = (new DataView(tooLong.buffer).getUint32(12) >>> 8) * 4096;
  new DataView(tooLong.buffer).setUint32(at, 1 << 30);
  assert.equal(compactRegion(tooLong), null);
});

test("raw world files merge like a JSON snapshot, and metadata snapshots leave chunk files out", () => {
  const context = vm.createContext({ console: { log() {}, warn() {}, error() {} }, atob, btoa });
  vm.runInContext(source, context);
  const store = context.mcWebStorage;
  // The page builds these in its own realm (webgpu-host.js), so make them there.
  const bytes = (values) => vm.runInContext(`new Uint8Array(${JSON.stringify(values)})`, context);
  assert.equal(store.hasWorld("Raw"), false);
  assert.equal(store.storeWorldFiles("Raw", [
    { path: "level.dat", data: bytes([1, 2, 3]) },
    { path: "entities/r.0.0.mca", data: bytes([4, 5]) },
    { path: "session.lock", data: bytes([9]) },
    { path: "../escape", data: bytes([9]) },
  ]), true);
  assert.equal(store.hasWorld("Raw"), true);
  assert.equal(store.storeWorldFiles("../bad", []), false);
  const all = JSON.parse(store.worldSnapshot("Raw"));
  assert.deepEqual(all.files.map((f) => f.path).sort(), ["entities/r.0.0.mca", "level.dat"]);
  const meta = JSON.parse(store.worldSnapshot("Raw", true));
  assert.deepEqual(meta.files, [{ path: "level.dat", data: "AQID" }]);
  // A later JSON snapshot merges over the raw one, file by file.
  assert.equal(store.storeWorldSnapshot(world("Raw", [{ path: "level.dat", data: "Bw==" }])), true);
  const files = store.worldFiles("Raw");
  assert.deepEqual(JSON.parse(JSON.stringify(files.map((f) => [f.path, [...f.data]]).sort())), [["entities/r.0.0.mca", [4, 5]], ["level.dat", [7]]]);
});
