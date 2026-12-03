"use strict";

// Local offline player profile. No account, token, or network request is
// involved: the UUID is vanilla's offline-mode UUID,
// UUID.nameUUIDFromBytes("OfflinePlayer:" + name), so saves keyed by player
// UUID stay stable for a given name and match what offline-mode servers assign.
(() => {
  const NAME_KEY = "mcweb.offlinePlayerName";
  const DEFAULT_NAME = "Player";
  const VALID_NAME = /^[A-Za-z0-9_]{3,16}$/;

  // RFC 1321 MD5 over bytes; returns 16 bytes. Only used for the UUID above.
  function md5(bytes) {
    const s = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const k = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
    const padded = new Uint8Array(((bytes.length + 8) >> 6) * 64 + 64);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, (bytes.length * 8) >>> 0, true);
    view.setUint32(padded.length - 4, Math.floor(bytes.length / 0x20000000), true);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (let off = 0; off < padded.length; off += 64) {
      let a = a0, b = b0, c = c0, d = d0;
      for (let i = 0; i < 64; i++) {
        let f, g;
        if (i < 16) { f = (b & c) | (~b & d); g = i; }
        else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
        else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
        else { f = c ^ (b | ~d); g = (7 * i) % 16; }
        const sum = (a + f + k[i] + view.getUint32(off + g * 4, true)) >>> 0;
        const shift = s[(i >> 4) * 4 + (i % 4)];
        a = d; d = c; c = b;
        b = (b + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0;
      }
      a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
    }
    const out = new Uint8Array(16);
    const outView = new DataView(out.buffer);
    [a0, b0, c0, d0].forEach((word, i) => outView.setUint32(i * 4, word, true));
    return out;
  }

  function offlineUuid(name) {
    const hash = md5(new TextEncoder().encode(`OfflinePlayer:${name}`));
    hash[6] = (hash[6] & 0x0f) | 0x30; // version 3
    hash[8] = (hash[8] & 0x3f) | 0x80; // IETF variant
    return Array.from(hash, (value) => value.toString(16).padStart(2, "0")).join("");
  }

  function validName(name) { return VALID_NAME.test(String(name || "")); }

  function savedName() {
    try {
      const value = localStorage.getItem(NAME_KEY);
      if (validName(value)) return value;
    } catch {}
    return DEFAULT_NAME;
  }

  function saveName(name) {
    try { localStorage.setItem(NAME_KEY, name); } catch {}
  }

  function profileFor(name) {
    if (!validName(name)) throw new Error("player names are 3-16 letters, digits, or underscores");
    return Object.freeze({ id: offlineUuid(name), name });
  }

  globalThis.mcWebOfflineProfile = Object.freeze({ validName, savedName, saveName, profileFor, offlineUuid });
})();
