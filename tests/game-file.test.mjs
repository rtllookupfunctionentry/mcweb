import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createConnection } from "node:net";
import { PassThrough } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInThisContext } from "node:vm";
import { gunzipSync, gzipSync } from "node:zlib";
import { planGameFile, writeGameFile } from "../tools/game-file.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
runInThisContext(readFileSync(join(ROOT, "web/dev/game-file.js"), "utf8"));
const reader = globalThis.mcWebGameFile;

function fixtureRoot(t, { audio = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "mcweb-game-file-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "graal"));
  writeFileSync(join(root, "graal", "minecraft-client.js"), "export const loader = 1;\n");
  writeFileSync(join(root, "graal", "minecraft-client.js.wasm"), Buffer.alloc(70000, 3));
  if (audio) {
    mkdirSync(join(root, "mcweb-audio", "minecraft", "sounds", "block"), { recursive: true });
    writeFileSync(join(root, "mcweb-audio", "minecraft", "sounds.json"), "{}");
    writeFileSync(join(root, "mcweb-audio", "minecraft", "sounds", "block", "stone1.ogg"), Buffer.alloc(900, 9));
    writeFileSync(join(root, "mcweb-audio", ".staged-32"), "marker");
    writeFileSync(join(root, "mcweb-audio", "minecraft", "sounds", "notes.txt"), "not audio");
  }
  return root;
}

async function exportBytes(root, options) {
  const sink = new PassThrough();
  const chunks = [];
  sink.on("data", (chunk) => chunks.push(chunk));
  await writeGameFile(root, sink, options);
  return Buffer.concat(chunks);
}

async function readAll(bytes) {
  const entries = [];
  const header = await reader.read(new Blob([bytes]), {
    onEntry: (entry, data) => entries.push([entry.area, entry.path, Buffer.from(data)]),
  });
  return { header, entries };
}

/** Rewrites the uncompressed container: `edit(container)` returns new bytes. */
const regzip = (bytes, edit) => gzipSync(edit(gunzipSync(bytes)));

test("an exported game file round-trips through the browser reader, sounds included", async (t) => {
  const root = fixtureRoot(t);
  const { header, entries } = await readAll(await exportBytes(root));
  assert.deepEqual(entries.map(([area, path]) => `${area}:${path}`), [
    "runtime:minecraft-client.js", "runtime:minecraft-client.js.wasm",
    "audio:minecraft/sounds.json", "audio:minecraft/sounds/block/stone1.ogg",
  ], "only allowlisted audio paths are packed");
  assert.deepEqual(entries[1][2], readFileSync(join(root, "graal", "minecraft-client.js.wasm")));
  assert.equal(header.runtime.loader, "instantiate-streaming-v1");
});

test("--no-audio exports just the runtime pair", async (t) => {
  const root = fixtureRoot(t);
  const { entries } = await readAll(await exportBytes(root, { audio: false }));
  assert.deepEqual(entries.map(([area]) => area), ["runtime", "runtime"]);
});

test("a tampered entry fails its hash check", async (t) => {
  const bytes = regzip(await exportBytes(fixtureRoot(t)), (container) => {
    container[container.length - 1] ^= 0xff; // last byte of the last sound
    return container;
  });
  await assert.rejects(readAll(bytes), /stone1\.ogg failed its hash check/);
});

test("truncated files, trailing data, and other files are refused", async (t) => {
  const good = await exportBytes(fixtureRoot(t));
  await assert.rejects(readAll(regzip(good, (c) => c.subarray(0, c.length - 10))), /incomplete/);
  await assert.rejects(readAll(regzip(good, (c) => Buffer.concat([c, Buffer.from("extra")]))), /unexpected data/);
  await assert.rejects(readAll(gzipSync(Buffer.from("PK\u0003\u0004 not a game file"))), /not an MC-Web game file/);
  await assert.rejects(readAll(Buffer.from("plain text, not gzip at all")), /not an MC-Web game file|incorrect header|gzip/i);
});

test("headers with unsafe paths or a mismatched runtime are refused", (t) => {
  const { header } = planGameFile(fixtureRoot(t));
  assert.equal(reader.validHeader(header), true);
  assert.equal(header.build, undefined);
  const stamped = planGameFile(fixtureRoot(t), { build: 25 }).header;
  assert.equal(stamped.build, 25, "the build number rides in the header");
  assert.equal(reader.validHeader(stamped), true);
  const clone = () => JSON.parse(JSON.stringify(header));
  for (const path of ["minecraft/sounds/../../dev/dev.js", "minecraft/sounds//a.ogg", "dev/dev.js",
    "minecraft/sounds/a.js", "/minecraft/sounds/a.ogg"]) {
    const bad = clone();
    bad.entries[2].path = path;
    assert.equal(reader.validHeader(bad), false, path);
  }
  const wrongHash = clone();
  wrongHash.entries[1].sha256 = "0".repeat(64);
  assert.equal(reader.validHeader(wrongHash), false, "runtime entry must match the runtime manifest");
  const extraRuntime = clone();
  extraRuntime.entries.push({ ...extraRuntime.entries[0] });
  assert.equal(reader.validHeader(extraRuntime), false, "duplicate entries");
  const renamed = clone();
  renamed.entries[0].path = "evil.js";
  assert.equal(reader.validHeader(renamed), false);
});

test("the local server exports the game file only to loopback host names", async (t) => {
  const root = fixtureRoot(t);
  const child = spawn(process.execPath, ["tools/dev-server.mjs"], {
    cwd: ROOT,
    env: { ...process.env, MC_WEB_ROOT: relative(ROOT, root), MC_WEB_PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => child.kill("SIGTERM"));
  const port = await new Promise((resolve, reject) => {
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/port checkpoint: http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) resolve(Number(match[1]));
    });
    child.once("exit", (code) => reject(new Error(`server exited ${code}: ${output}`)));
  });
  const response = await fetch(`http://127.0.0.1:${port}/mcweb/game-file`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-disposition"), /^attachment; filename="Minecraft_\d+\.mcweb"$/);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  const { entries } = await readAll(Buffer.from(await response.arrayBuffer()));
  assert.equal(entries.length, 4);

  const rebound = await new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port }, () => socket.write(
      "GET /mcweb/game-file HTTP/1.1\r\nHost: evil.example:80\r\nConnection: close\r\n\r\n"));
    let text = "";
    socket.on("data", (chunk) => { text += chunk; });
    socket.on("end", () => resolve(text));
    socket.on("error", reject);
  });
  assert.match(rebound, /^HTTP\/1\.1 403 /);
});

