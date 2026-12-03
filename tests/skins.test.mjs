// Skin PNG checks and the offline-mode UUID (server/skins.js).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { png } from "./png-fixture.mjs";

// Workers' Web Crypto has MD5; Node's doesn't, so lend it one for these tests.
const subtleDigest = crypto.subtle.digest.bind(crypto.subtle);
crypto.subtle.digest = async (alg, data) => (alg === "MD5"
  ? new Uint8Array(createHash("md5").update(data).digest()).buffer
  : subtleDigest(alg, data));
const { checkSkinPng, offlineUuid } = await import("../server/skins.js");

test("skin-sized PNGs pass; other sizes, formats and broken files don't", () => {
  assert.deepEqual(checkSkinPng(png(64, 64)), { width: 64, height: 64 });
  assert.deepEqual(checkSkinPng(png(64, 32, { color: 2 })), { width: 64, height: 32 });
  assert.equal(checkSkinPng(png(64, 48)), null);
  assert.equal(checkSkinPng(png(128, 128)), null);
  assert.equal(checkSkinPng(png(64, 64, { color: 0 })), null, "greyscale is refused for stored skins");
  assert.ok(checkSkinPng(png(64, 64, { color: 0 }), false), "but a Mojang file may use it");
  const good = png(64, 64);
  assert.equal(checkSkinPng(good.subarray(0, good.length - 1)), null, "truncated");
  assert.equal(checkSkinPng(new Uint8Array([...good, 0])), null, "trailing bytes");
  const notPng = good.slice();
  notPng[1] = 0;
  assert.equal(checkSkinPng(notPng), null);
  assert.equal(checkSkinPng(new TextEncoder().encode("<svg></svg>")), null);
});

test("the server's offline UUID matches the page's (and so the game's)", async () => {
  const context = vm.createContext({ TextEncoder, localStorage: null });
  vm.runInContext(readFileSync(new URL("../web/dev/offline-profile.js", import.meta.url), "utf8"), context);
  for (const name of ["Fellahead", "Player", "a_b_C9", "Notch"]) {
    assert.equal(await offlineUuid(name), context.mcWebOfflineProfile.offlineUuid(name));
  }
  // Java's UUID.nameUUIDFromBytes("OfflinePlayer:Notch")
  assert.equal(await offlineUuid("Notch"), "b50ad385829d3141a2167e7d7539ba7f");
});
