// The browser stand-in for the Lovely mod loader (web/games/balatro/mods.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { applyMods, parseToml, readZip, writeZip } from "../web/games/balatro/mods.js";

const enc = new TextEncoder();
const runtime = Object.fromEntries(["runtime", "nativefs", "balalib"].map((n) => [n, readFileSync(new URL(`../web/games/balatro/lovely-web/${n}.lua`, import.meta.url), "utf8")]));
const love = () => writeZip([["game.lua", "function Game:init()\n    self.SPEEDFACTOR = 1\n    self.name = 'x'\nend\n"], ["main.lua", "-- main\n"]]
  .map(([name, text]) => { const raw = enc.encode(text); let c = 0; return { name, method: 0, crc: c, size: raw.length, raw }; }));

const TOML = String.raw`[manifest]
version = "1.0.0"
priority = 0

[[patches]]
[patches.pattern]
target = "game.lua"
pattern = "self.SPEEDFACTOR = 1"
position = "at"
payload = '''
self.SPEEDFACTOR = 4
self.fast = true
'''
match_indent = true

[[patches]]
[patches.regex]
target = "game.lua"
pattern = '''(?<indent>[ ]*)self\.name = '(?<n>\w+)'\n'''
position = "after"
payload = "extra = '$n'\n"
line_prepend = '$indent'

[[patches]]
[patches.copy]
target = "main.lua"
position = "append"
sources = ["more.lua"]

[[patches]]
[patches.pattern]
target = "game.lua"
pattern = "this line is not there"
position = "after"
payload = "nope()"
`;

test("reads the TOML Lovely patch files use", () => {
  const t = parseToml(TOML);
  assert.equal(t.manifest.version, "1.0.0");
  assert.equal(t.patches.length, 4);
  assert.equal(t.patches[0].pattern.match_indent, true);
  assert.deepEqual(t.patches[2].copy.sources, ["more.lua"]);
});

test("applies pattern, regex and copy patches to the game's own Lua", async () => {
  const mod = { name: "Fast", enabled: true, files: { "lovely.toml": enc.encode(TOML), "more.lua": enc.encode("print('mod')") } };
  const out = await applyMods(love(), [mod], { runtime });
  const files = Object.fromEntries(readZip(out.bytes).map((e) => [e.name, new TextDecoder().decode(e.raw)]));
  assert.match(files["game.lua"], /\n    self\.SPEEDFACTOR = 4\n    self\.fast = true\n/);
  assert.match(files["game.lua"], /self\.name = 'x'\n    extra = 'x'/);
  assert.match(files["main.lua"], /-- main\n\nprint\('mod'\)/);
  assert.ok(files["Mods/Fast/lovely.toml"]);
  // a pattern that matches nothing is a quiet note (Lovely only logs it), not a problem
  assert.equal(out.problems.length, 0);
  assert.equal(out.misses.length, 1);
  // the Lovely stand-in boots first, and its runtime files are in the archive
  assert.match(files["main.lua"], /require\("lovely-web\.runtime"\)\.boot\(\)/);
  assert.ok(files["lovely-web/runtime.lua"] && files["lovely-web/nativefs.lua"] && files["lovely-web/meta.lua"]);
});

test("Lovely's wildcard pattern treats * in the game text as text, and ? as one character", async () => {
  const { wildMatch } = await import("../web/games/balatro/lovely.js");
  assert.equal(wildMatch("x = a * b", "x = a * b"), true);
  assert.equal(wildMatch("x = *", "x = a * b"), true);
  assert.equal(wildMatch("x = ?", "x = ab"), false);
  assert.equal(wildMatch("*noise_fac*", "float noise_fac = 1.;"), true);
});

test("Lua 5.3 syntax in mods is rewritten for the browser's Lua 5.1", async () => {
  const { toLua51 } = await import("../web/games/balatro/lovely.js");
  const r = toLua51("for i = 1, 3 do\n  if i == 2 then goto continue end\n  print('\\x41', 0x10LL)\n  ::continue::\nend\n");
  assert.equal(r.error, undefined);
  assert.doesNotMatch(r.text, /goto|::continue::|\\x41|LL/);
});

test("a switched-off mod leaves the game file as it was", async () => {
  const bytes = love();
  const out = await applyMods(bytes, [{ name: "Off", enabled: false, files: {} }]);
  assert.equal(out.bytes, bytes);
});
