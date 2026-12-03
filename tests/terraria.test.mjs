import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { deflateRawSync, gunzipSync } from "node:zlib";
import { planGameFile, writeGameFile } from "../tools/terraria/scripts/game-file.mjs";

await import("../web/games/terraria/zip.js");
const Zip = globalThis.TerrariaZip;

test("save backups: a zip written by the page reads back the same", async () => {
  const files = [
    { path: "Players/Ann.plr", bytes: new Uint8Array([1, 2, 3, 250]) },
    { path: "Worlds/Big Island.wld", bytes: new Uint8Array(70000).map((_, i) => i % 251) },
    { path: "Players/Ann/12345.map", bytes: new Uint8Array(0) },
  ];
  const back = await Zip.read(Zip.write(files));
  assert.deepEqual(back.map((f) => f.path), files.map((f) => f.path));
  for (let i = 0; i < files.length; i++) assert.deepEqual(back[i].bytes, files[i].bytes);
});

test("save backups: deflated entries (Windows' compressed folders) read too", async () => {
  // Turn a stored zip into a deflated one: same layout, compressed data.
  const plain = new Uint8Array(new TextEncoder().encode("terraria ".repeat(500)));
  const stored = new Uint8Array(await Zip.write([{ path: "Terraria/Worlds/A.wld", bytes: plain }]).arrayBuffer());
  const packed = deflateRawSync(plain);
  const name = 21; // "Terraria/Worlds/A.wld"
  const out = new Uint8Array(stored.length - plain.length + packed.length);
  out.set(stored.subarray(0, 30 + name));
  out.set(packed, 30 + name);
  out.set(stored.subarray(30 + name + plain.length), 30 + name + packed.length);
  const view = new DataView(out.buffer);
  view.setUint16(8, 8, true);
  view.setUint32(18, packed.length, true);
  const central = 30 + name + packed.length;
  view.setUint16(central + 10, 8, true);
  view.setUint32(central + 20, packed.length, true);
  view.setUint32(out.length - 22 + 16, central, true);
  const [entry] = await Zip.read(new Blob([out]));
  assert.equal(entry.path, "Terraria/Worlds/A.wld");
  assert.deepEqual(entry.bytes, plain);
});

test("game file: only the files dotnet.js names, then Content; gzip of TERRAGF1 + header + bytes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tgame-"));
  try {
    const fw = join(dir, "_framework");
    const content = join(dir, "Content");
    mkdirSync(fw);
    mkdirSync(join(content, "Images"), { recursive: true });
    writeFileSync(join(fw, "dotnet.js"), 'x={"a":"dotnet.runtime.abc.js","b":"dotnet.native.def.js","c":"dotnet.native.ghi.wasm"}');
    for (const name of ["dotnet.runtime.abc.js", "dotnet.native.def.js", "dotnet.native.ghi.wasm"]) writeFileSync(join(fw, name), name);
    writeFileSync(join(fw, "dotnet.native.old.wasm"), "left over from an earlier build");
    writeFileSync(join(content, "Wave Bank.xwb"), "music");
    writeFileSync(join(content, "Images", "Item_1.xnb"), "pick");
    const options = { framework: fw, content, version: "1.4.5.8" };
    const { header } = planGameFile(options);
    assert.deepEqual(header.entries.map((e) => `${e.area}:${e.path}`), [
      "framework:dotnet.js", "framework:dotnet.native.def.js", "framework:dotnet.native.ghi.wasm", "framework:dotnet.runtime.abc.js",
      "content:Images/Item_1.xnb", "content:Wave Bank.xwb",
    ]);
    const out = join(dir, "game.tgame");
    await writeGameFile(options, createWriteStream(out));
    const raw = gunzipSync(readFileSync(out));
    assert.equal(raw.subarray(0, 8).toString("latin1"), "TERRAGF1");
    const length = raw.readUInt32LE(8);
    const parsed = JSON.parse(raw.subarray(12, 12 + length).toString());
    assert.equal(parsed.game, "terraria");
    assert.equal(parsed.id, header.id);
    const total = parsed.entries.reduce((n, e) => n + e.bytes, 0);
    assert.equal(raw.length, 12 + length + total);
    assert.equal(raw.subarray(raw.length - 5).toString(), "music");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
