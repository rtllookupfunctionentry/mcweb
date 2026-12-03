// The fast-terrain mesher (web/dev/webgl2-host.js ftAddModel/ftMesh) runs on a
// Worker from its own source text, so it is tested the same way: extracted
// from the file and evaluated alone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../web/dev/webgl2-host.js", import.meta.url), "utf8");
const extract = (name) => {
  const start = source.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, `${name} not found`);
  const end = source.indexOf("\n  }\n", start);
  return source.slice(start, end + 4);
};
const { ftAddModel, ftMesh } = new Function(
  `${extract("ftAddModel")}\n${extract("ftMesh")}\nreturn { ftAddModel, ftMesh };`)();

const UNIT = 1024;
const floatBits = (value) => new Int32Array(new Float32Array([value]).buffer)[0];

/** A model message: lists[l] = [{ flags, corners: [[x, y, z, u, v] x4] }]. */
function modelMessage(index, lists) {
  const counts = lists.map((list) => list.length);
  const faces = counts.slice(0, 6).reduce((mask, n, f) => (n ? mask | (1 << f) : mask), 0);
  const words = [2, index, faces, counts.reduce((a, b) => a + b, 0), ...counts];
  for (const list of lists) {
    for (const quad of list) {
      words.push(quad.flags);
      for (const [x, y, z, u, v] of quad.corners) {
        words.push(Math.round(x * UNIT), Math.round(y * UNIT), Math.round(z * UNIT), floatBits(u), floatBits(v));
      }
    }
  }
  return Int32Array.from(words);
}

function sectionMessage(records) {
  const ints = records.flat();
  return Int32Array.from([1, 0, 0, 0, records.length, ints.length,
    10, 20, 30, 40, 50, 60, 200, ...ints]);
}

function vertices(result) {
  const view = new DataView(result.buf);
  const out = [];
  for (let i = 0; i < result.quads * 4; i++) {
    const b = i * 20;
    out.push({
      x: (view.getUint16(b, true) - 16384) / UNIT,
      y: (view.getUint16(b + 2, true) - 16384) / UNIT,
      z: (view.getUint16(b + 4, true) - 16384) / UNIT,
      light: view.getUint16(b + 6, true) & 255,
      cutout: view.getUint16(b + 6, true) >> 8,
      u: view.getFloat32(b + 8, true),
      v: view.getFloat32(b + 12, true),
      rgba: [view.getUint8(b + 16), view.getUint8(b + 17), view.getUint8(b + 18), view.getUint8(b + 19)],
    });
  }
  return out;
}

const UP = 1;
const corners = (points) => points.map(([x, y, z], i) => [x, y, z, i * 0.25, 0.5]);

test("a culled cube face lands on the block's cell with its face light and shade", () => {
  const models = [];
  const top = { flags: (1 << 13) | (UP << 20), corners: corners([[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]]) };
  ftAddModel(models, modelMessage(0, [[], [top], [], [], [], [], []]));
  const cell = (3 << 8) | (2 << 4) | 1; // x 1, z 2, y 3
  const light = 0xA7 << 8; // face 1 (UP) in the low word
  const result = ftMesh(models, sectionMessage([[cell | (1 << UP << 12), 0, light, 0, -1]]));
  assert.equal(result.quads, 1);
  const [first, , third] = vertices(result);
  assert.deepEqual([first.x, first.y, first.z], [1, 4, 2]);
  assert.deepEqual([third.x, third.y, third.z], [2, 4, 3]);
  assert.equal(first.light, 0xA7);
  assert.equal(first.cutout, 0);
  assert.deepEqual(first.rgba, [20, 20, 20, 255]); // shade of UP (index 1)
  assert.equal(third.u, 0.5);
});

test("a hidden culled face is skipped", () => {
  const models = [];
  const top = { flags: (UP << 20), corners: corners([[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]]) };
  ftAddModel(models, modelMessage(0, [[], [top], [], [], [], [], []]));
  assert.equal(ftMesh(models, sectionMessage([[0, 0, 0, 0, -1]])).quads, 0);
});

test("an offset cross plant uses its own light, the tint, cutout and fractional positions", () => {
  const models = [];
  // One diagonal quad of a cross model: not flat, so light mode 0 (own cell).
  const diagonal = {
    flags: (1 << 12) | (1 << 14) | (2 << 20), // tinted, cutout, NORTH, no shade
    corners: corners([[0.05, 0, 0.05], [0.05, 1, 0.05], [0.95, 1, 0.95], [0.95, 0, 0.95]]),
  };
  ftAddModel(models, modelMessage(0, [[], [], [], [], [], [], [diagonal]]));
  const cell = (0 << 8) | (5 << 4) | 4;
  const offset = (-128 & 1023) | ((-64 & 1023) << 10) | ((200 & 1023) << 20);
  const tint = (0xFF << 24) | (0x80 << 16) | (0xC0 << 8) | 0x40;
  const result = ftMesh(models, sectionMessage([[cell | (1 << 18), 0, 0, 0, tint, 0x5E, offset]]));
  assert.equal(result.quads, 1);
  const [first, , third] = vertices(result);
  assert.ok(Math.abs(first.x - (4 + 0.05 - 0.125)) < 1 / UNIT);
  assert.ok(Math.abs(first.y - (-0.0625)) < 1 / UNIT);
  assert.ok(Math.abs(third.z - (5 + 0.95 + 200 / UNIT)) < 1 / UNIT);
  assert.equal(first.light, 0x5E);
  assert.equal(first.cutout, 1);
  // Unshaded gray (200) times the tint.
  assert.deepEqual(first.rgba, [(200 * 0x80 / 255) | 0, (200 * 0xC0 / 255) | 0, (200 * 0x40 / 255) | 0, 255]);
});

test("a flat unculled quad inside the block lights from the neighbour only with a full collision shape", () => {
  const models = [];
  // A bottom slab's top face: flat at y = 0.5, facing UP, light mode 2.
  const slabTop = { flags: (1 << 13) | (UP << 20) | (2 << 24), corners: corners([[0, 0.5, 0], [0, 0.5, 1], [1, 0.5, 1], [1, 0.5, 0]]) };
  ftAddModel(models, modelMessage(0, [[], [], [], [], [], [], [slabTop]]));
  const aboveLight = 0x33 << 8; // UP face light
  const partial = vertices(ftMesh(models, sectionMessage([[1 << 18, 0, aboveLight, 0, -1, 0x11, 0]])));
  const full = vertices(ftMesh(models, sectionMessage([[1 << 18, 0, aboveLight, 0, -1, 0x11 | (1 << 8), 0]])));
  assert.equal(partial[0].light, 0x11);
  assert.equal(full[0].light, 0x33);
  assert.equal(partial[0].y, 0.5);
});

test("records of mixed length are walked in order", () => {
  const models = [];
  const top = { flags: (UP << 20), corners: corners([[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]]) };
  ftAddModel(models, modelMessage(0, [[], [top], [], [], [], [], []]));
  ftAddModel(models, modelMessage(1, [[], [], [], [], [], [], [top]]));
  const result = ftMesh(models, sectionMessage([
    [0 | (1 << UP << 12), 0, 0, 0, -1],
    [1 | (1 << 18), 1, 0, 0, -1, 0, 0],
    [2 | (1 << UP << 12), 0, 0, 0, -1],
  ]));
  assert.equal(result.quads, 3);
  assert.deepEqual(vertices(result).filter((_, i) => i % 4 === 0).map((vertex) => vertex.x), [0, 1, 2]);
});
