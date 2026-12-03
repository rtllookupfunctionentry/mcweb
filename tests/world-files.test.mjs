// World .zip import/export (web/dev/world-files.js), the Java Edition <->
// browser file conversions it does, and the site's world staging rules
// (tools/stage-site.mjs worldFiles).
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deflateSync, gunzipSync, gzipSync } from "node:zlib";
import vm from "node:vm";
import { worldFiles, zipNames } from "../tools/stage-site.mjs";
import { lz4Decode, regionChunks } from "../tools/world-info.mjs";

// Both are classic page scripts that publish one global; run them as such.
for (const script of ["resource-packs.js", "world-files.js"]) {
  vm.runInThisContext(readFileSync(new URL(`../web/dev/${script}`, import.meta.url), "utf8"));
}
const { levelIdFor, worldPrefix, writeZip, crc32, xxh32, lz4Stream, toBrowserFile } = globalThis.mcWebWorlds._internal;
const reader = globalThis.mcWebResourcePacks.zip;
const bytes = (text) => new TextEncoder().encode(text);
/** Deterministic bytes that do not compress. */
const noise = (n, seed = 1) => {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
};

test("crc32 matches the standard check value", () => {
  assert.equal(crc32(bytes("123456789")), 0xcbf43926);
});

test("xxHash32 matches the reference values", () => {
  assert.equal(xxh32(bytes(""), 0), 0x02cc5d05);
  assert.equal(xxh32(bytes("a"), 0), 0x550d7456);
  assert.equal(xxh32(bytes("abc"), 0), 0x32d153ff);
  assert.equal(xxh32(bytes("Nobody inspects the spammish repetition"), 0), 0xe2293b2f);
});

test("LZ4 streams decode back exactly, checksums included", () => {
  const nbtLike = new Uint8Array(200000).map((_, i) => (i % 4096 < 3000 ? 0 : (i * 7) & 63));
  for (const data of [new Uint8Array(0), bytes("tiny"), bytes("x".repeat(70000)), noise(70000), nbtLike]) {
    const stream = lz4Stream(data);
    assert.deepEqual(lz4Decode(stream), data);
  }
  assert.ok(lz4Stream(nbtLike).length < nbtLike.length / 4, "repetitive chunk data compresses");
});

function regionFile(chunks) {
  // chunks: [{ index, kind, data }] -> a region file with those payloads.
  let sector = 2;
  const placed = chunks.map((chunk) => {
    const count = Math.ceil((chunk.data.length + 5) / 4096);
    const at = sector;
    sector += count;
    return { ...chunk, at, count };
  });
  const out = new Uint8Array(sector * 4096);
  const view = new DataView(out.buffer);
  for (const chunk of placed) {
    // The sector count is one byte; readers go by the payload's own length.
    view.setUint32(chunk.index * 4, (chunk.at << 8) | Math.min(chunk.count, 255));
    view.setUint32(chunk.at * 4096, chunk.data.length + 1);
    out[chunk.at * 4096 + 4] = chunk.kind;
    out.set(chunk.data, chunk.at * 4096 + 5);
  }
  return out;
}

test("Java Edition region files come in as LZ4 with the same chunk data", async () => {
  const nbt = [bytes("\x0a\x00\x00first chunk\x00"), new Uint8Array(30000).fill(7), noise(5000)];
  const java = regionFile([
    { index: 0, kind: 2, data: deflateSync(nbt[0]) },
    { index: 5, kind: 1, data: gzipSync(nbt[1]) },
    { index: 1023, kind: 2, data: deflateSync(nbt[2]) },
  ]);
  const [converted] = await toBrowserFile("dimensions/minecraft/overworld/region/r.0.0.mca", java);
  const view = new DataView(converted.data.buffer, converted.data.byteOffset);
  for (const index of [0, 5, 1023]) {
    const at = (view.getUint32(index * 4) >>> 8) * 4096;
    assert.equal(converted.data[at + 4], 4, `chunk ${index} is LZ4`);
  }
  assert.deepEqual([...regionChunks(converted.data)], nbt);
  // Already LZ4 (what the browser itself writes): left byte for byte.
  const [again] = await toBrowserFile("region/r.0.0.mca", converted.data);
  assert.equal(again.data, converted.data);
});

test("a chunk too big for its region moves to its own .mcc file", async () => {
  const big = noise(1200000);
  const java = regionFile([{ index: 33, kind: 2, data: deflateSync(big) }]);
  const files = await toBrowserFile("region/r.1.-2.mca", java);
  assert.deepEqual(files.map((file) => file.path), ["region/r.1.-2.mca", "region/c.33.-63.mcc"]);
  const view = new DataView(files[0].data.buffer, files[0].data.byteOffset);
  const at = (view.getUint32(33 * 4) >>> 8) * 4096;
  assert.equal(files[0].data[at + 4], 0x84, "outside chunk, LZ4");
  assert.deepEqual(lz4Decode(files[1].data), big);
  const [mcc] = await toBrowserFile("region/c.33.-63.mcc", deflateSync(big));
  assert.deepEqual(lz4Decode(mcc.data), big);
});

test(".dat files are gunzipped coming in and anything else passes through", async () => {
  const nbt = bytes("\x0a\x00\x00level\x00");
  assert.deepEqual((await toBrowserFile("level.dat", gzipSync(nbt)))[0].data, nbt);
  assert.deepEqual((await toBrowserFile("players/data/x.dat_old", gzipSync(nbt)))[0].data, nbt);
  assert.deepEqual((await toBrowserFile("level.dat", nbt))[0].data, nbt);
  const icon = bytes("\x89PNG not touched");
  assert.equal((await toBrowserFile("icon.png", icon))[0].data, icon);
  assert.equal(gunzipSync(gzipSync(nbt)).length, nbt.length);
});

test("an exported zip reads back byte for byte through the pack reader", async () => {
  const region = new Uint8Array(9000).map((_, i) => (i * 31) & 255);
  for (const deflate of [false, true]) {
    const zip = await writeZip([
      { name: "My World/level.dat", data: bytes("level") },
      { name: "My World/region/r.0.0.mca", data: region },
    ], { deflate });
    const entries = reader.readCentralDirectory(zip);
    assert.deepEqual(entries.map((entry) => entry.name), ["My World/level.dat", "My World/region/r.0.0.mca"]);
    assert.equal(entries[1].method, deflate ? 8 : 0);
    assert.deepEqual(await reader.readEntry(zip, entries[1]), region);
    assert.deepEqual(await reader.readEntry(zip, entries[0]), bytes("level"));
    assert.deepEqual(zipNames(zip), ["My World/level.dat", "My World/region/r.0.0.mca"]);
  }
});

test("the world folder is found at the root or under one wrapper folder", () => {
  assert.equal(worldPrefix(["level.dat", "region/r.0.0.mca"]), "");
  assert.equal(worldPrefix(["w/level.dat", "w/data/x.dat", "w/datapacks/p/level.dat"]), "w/");
  assert.throws(() => worldPrefix(["pack.mcmeta"]), /not a Minecraft world/);
});

test("folder names are safe and never collide with a saved world", () => {
  assert.equal(levelIdFor("Cherry Valley.zip", new Set()), "Cherry Valley");
  assert.equal(levelIdFor("../evil/<name>", new Set()), "_evil__name_");
  assert.equal(levelIdFor("World", new Set(["World", "World (2)"])), "World (3)");
  assert.equal(levelIdFor("", new Set()), "World");
});

function siteWith(worlds, zips) {
  const root = mkdtempSync(join(tmpdir(), "mcweb-worlds-"));
  mkdirSync(join(root, "worlds"));
  for (const [name, data] of Object.entries(zips)) writeFileSync(join(root, "worlds", name), data);
  writeFileSync(join(root, "worlds", "worlds.json"), JSON.stringify({ worlds }));
  return root;
}

test("the site publishes listed world zips and refuses anything that is not a world", async (t) => {
  const good = await writeZip([{ name: "w/level.dat", data: bytes("x") }]);
  const code = await writeZip([{ name: "w/level.dat", data: bytes("x") }, { name: "w/Evil.class", data: bytes("x") }]);
  const none = await writeZip([{ name: "readme.txt", data: bytes("x") }]);
  const root = siteWith([{ file: "good.zip", bytes: good.byteLength }], { "good.zip": good, "stray.zip": good });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const staged = worldFiles(root);
  assert.deepEqual(staged.map((file) => file.to), ["worlds/worlds.json", "worlds/good.bin"]);
  // The hosted copies are .bin; the download link still saves a .zip.
  assert.deepEqual(JSON.parse(staged[0].text).worlds, [{ file: "good.bin", bytes: good.byteLength, download: "good.zip" }]);

  for (const [world, zips, pattern] of [
    [{ file: "code.zip", bytes: code.byteLength }, { "code.zip": code }, /contains w\/Evil\.class/],
    [{ file: "none.zip", bytes: none.byteLength }, { "none.zip": none }, /no level\.dat/],
    [{ file: "../up.zip", bytes: 1 }, {}, /refusing to publish world file/],
    [{ file: "stale.zip", bytes: 1 }, { "stale.zip": good }, /stale size/],
  ]) {
    const bad = siteWith([world], zips);
    try {
      assert.throws(() => worldFiles(bad), pattern);
    } finally {
      rmSync(bad, { recursive: true, force: true });
    }
  }
});

test("a site without a worlds folder publishes no worlds", (t) => {
  const root = mkdtempSync(join(tmpdir(), "mcweb-noworlds-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(worldFiles(root), []);
});
