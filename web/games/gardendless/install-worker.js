// Unpacks one batch of Gardendless files (brotli, from the player's own
// download) into this browser's Cache Storage, where sw.js serves them to the
// game. Text-like files are stored deflated (sw.js inflates them on the way
// out), big pictures as WebP, and the rest as they are. Sound never gets here
// (the page leaves it out), and a .zip holding nothing but sound (the game's
// music archive) is left out too. Runs as a module worker.
// It also reads the game's import files for its animation sheets (see
// atlasesIn), and stores those sheets at half size when the page asks; a batch
// can come from the cache instead of the download, to do that to an install
// made before.
import { BrotliDecode } from "./brotli-decode.js";

const PLAY = "/games/gardendless/play/";
const AUDIO = /\.(mp3|ogg|wav|m4a|aac|opus)$/i;
// Smaller pictures stay as they are: they add up to little, and some may be
// data rather than art.
const WEBP_FROM = 256 * 1024;

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(body) {
  return new Uint8Array(await new Response(body.pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
}

// The decoded picture is handed to the canvas, not copied into it: a
// 4096x2048 sheet is 32 MB once decoded, and small devices run several at once.
async function encode(bitmap) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  try {
    const shown = canvas.getContext("bitmaprenderer");
    if (shown) shown.transferFromImageBitmap(bitmap);
    else canvas.getContext("2d").drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
    // A browser that can't write WebP hands back a PNG.
    return blob.type === "image/webp" ? new Uint8Array(await blob.arrayBuffer()) : null;
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
}

// About an eighth of the PNG's size at quality 0.9. The game can't tell:
// browsers go by a picture's bytes, not its file name.
async function webp(bytes) {
  return encode(await createImageBitmap(new Blob([bytes]), { premultiplyAlpha: "none", colorSpaceConversion: "none" }));
}

// An animation sheet the game draws at about half its size or less (at
// 1366x768, half a screen pixel per sheet pixel), stored at half its width and
// height: a quarter of the memory once the game loads it. Only a sheet whose
// picture is the size its sheet data gives (and even both ways): sw.js has the
// engine go by that size when the picture is exactly half of it. Shrunk with
// premultiplied alpha, so see-through edges don't darken; the game's sheets use
// straight alpha. Null when there's nothing to do (or the browser can't resize).
async function halve(bytes, [width, height]) {
  const full = await createImageBitmap(new Blob([bytes]), { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" });
  let half = null;
  try {
    if (full.width !== width || full.height !== height || width % 2 || height % 2) return null;
    half = await createImageBitmap(full, { resizeWidth: width / 2, resizeHeight: height / 2, resizeQuality: "high" });
  } finally {
    full.close();
  }
  if (half.width !== width / 2 || half.height !== height / 2) { half.close(); return null; }
  return encode(half);
}

// The game's DragonBones animation sheets, from one Cocos import file (a pack
// of several assets, or one): picture path without its extension
// ("/assets/<bundle>/native/d3/d3b1a43c-...") -> [width, height] from the
// sheet's own data. Cocos's compiled format: [version, uuids, strings,
// classes, masks, sections]; each instance starts with its mask, whose first
// number is its class; a section's last three lists say which instance links
// to which asset through which property (here, a sheet's "_texture").
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function decodeUuid(id) {
  const [short, sub] = id.split("@");
  if (short.length !== 22) return id;
  let hex = short.slice(0, 2);
  for (let i = 2; i < 22; i += 2) {
    const l = B64.indexOf(short[i]), r = B64.indexOf(short[i + 1]);
    hex += (l >> 2).toString(16) + (((l & 3) << 2) | (r >> 4)).toString(16) + (r & 15).toString(16);
  }
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return sub ? `${uuid}@${sub}` : uuid;
}
function atlasesIn(path, text) {
  const found = {};
  const bundle = /^\/assets\/([^/]+)\/import\//.exec(path)?.[1];
  if (!bundle || !text.includes("dragonBones.DragonBonesAtlasAsset")) return found;
  let file;
  try { file = JSON.parse(text); } catch { return found; }
  if (!Array.isArray(file)) return found;
  const [, uuids, strings, classes, masks] = file;
  const sheetClass = (classes || []).findIndex((c) => (Array.isArray(c) ? c[0] : c) === "dragonBones.DragonBonesAtlasAsset");
  if (sheetClass < 0) return found;
  const packed = file.length === 6 && Array.isArray(file[5]) && file[5].every((s) => Array.isArray(s) && s.length === 6);
  for (const [instances, , , objects, keys, ids] of packed ? file[5] : [file.slice(5, 11)]) {
    if (!Array.isArray(instances) || !Array.isArray(objects)) continue;
    instances.forEach((instance, index) => {
      if (!Array.isArray(instance) || masks?.[instance[0]]?.[0] !== sheetClass) return;
      let size = null;
      try { size = JSON.parse(instance.find((v) => typeof v === "string" && v.includes("SubTexture"))); } catch { return; }
      if (!(size?.width > 0 && size?.height > 0)) return;
      objects.forEach((object, j) => {
        const key = typeof keys[j] === "number" ? strings[keys[j]] : keys[j];
        const id = typeof ids[j] === "number" ? uuids[ids[j]] : ids[j];
        if (object !== index || key !== "_texture" || typeof id !== "string") return;
        const image = decodeUuid(id).split("@")[0];
        found[`/assets/${bundle}/native/${image.slice(0, 2)}/${image}`] = [size.width, size.height];
      });
    });
  }
  return found;
}

// True for a zip whose files are all sound (plus folders and Cocos .meta notes).
// `bytes` can be just the zip's end, starting `base` bytes in: null when its
// file list starts before that.
function soundOnly(bytes, base = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const names = new TextDecoder();
  for (let end = bytes.length - 22; end >= Math.max(0, bytes.length - 65557); end--) {
    if (view.getUint32(end, true) !== 0x06054b50) continue;
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true) - base;
    if (at < 0) return null;
    for (let i = 0; i < count; i++) {
      if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) return false;
      const length = view.getUint16(at + 28, true);
      const name = names.decode(bytes.subarray(at + 46, at + 46 + length));
      if (!(name.endsWith("/") || name.endsWith(".meta") || AUDIO.test(name))) return false;
      at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    return count > 0;
  }
  return false;
}

// The last MB of a brotli-compressed file, and where it starts: read through
// without keeping the rest. The game's music archive is a 110 MB zip, all
// sound, that's left out; unpacked whole just to find that out, it took about
// three times its size at once.
function endOf(input, keep = 1024 * 1024) {
  const last = [];
  let total = 0;
  let kept = 0;
  BrotliDecode.chunks(input, (chunk, used) => {
    last.push(chunk.subarray(0, used));
    total += used;
    kept += used;
    while (kept - last[0].length >= keep) kept -= last.shift().length;
  });
  const bytes = new Uint8Array(kept);
  let at = 0;
  for (const c of last) { bytes.set(new Uint8Array(c.buffer, c.byteOffset, c.length), at); at += c.length; }
  return { bytes, base: total - kept };
}

let cacheName = null;
let cache = null;

// A file already in the cache, as the game gets it, and the space it takes
// there. Null for a sheet asked for at half size that's stored that way
// already (x-gd-half): nothing to do, so it isn't read.
async function fromCache(path, half) {
  const res = await cache.match(PLAY + path.slice(1));
  if (!res || (half && res.headers.get("x-gd-half"))) return null;
  const stored = Number(res.headers.get("x-gd-stored") || res.headers.get("x-gd-size") || 0);
  return { raw: res.headers.get("x-gd-enc") ? await inflate(res.body) : new Uint8Array(await res.arrayBuffer()), stored };
}

// Each file: {path, type, offset, length (in the download), pack, picture,
// scan (read it for animation sheets), store (false: only read it),
// half ([width, height]: an animation sheet to store at half size)}.
// From the cache (data.fromCache), only a file that changes is stored again.
self.onmessage = async ({ data }) => {
  const { id, buffer, base, files } = data;
  try {
    if (data.cacheName !== cacheName) { cacheName = data.cacheName; cache = await caches.open(cacheName); }
    let out = 0;
    let before = 0; // what the files stored again took before
    const skipped = [];
    const atlases = {};
    for (const f of files) {
      let raw;
      let stored = 0;
      if (data.fromCache) {
        const hit = await fromCache(f.path, f.half);
        if (!hit) continue;
        ({ raw, stored } = hit);
      } else {
        const input = new Int8Array(buffer, f.offset - base, f.length);
        if (/\.zip$/i.test(f.path) && f.store !== false) {
          const end = endOf(input);
          let sound = soundOnly(end.bytes, end.base);
          if (sound === null) sound = soundOnly(raw = BrotliDecode(input));
          if (sound) { skipped.push(f.path); continue; }
        }
        raw ||= BrotliDecode(input);
      }
      if (f.scan) Object.assign(atlases, atlasesIn(f.path, new TextDecoder().decode(raw)));
      if (f.store === false) continue;
      if (/\.zip$/i.test(f.path) && data.fromCache && soundOnly(raw)) { skipped.push(f.path); continue; }
      const headers = { "content-type": f.type };
      let body = raw;
      const half = f.picture && f.half ? await halve(raw, f.half).catch(() => null) : null;
      if (half) {
        body = half;
        headers["content-type"] = "image/webp";
        headers["x-gd-half"] = "1";
      } else if (data.fromCache) {
        continue;
      } else if (f.picture && raw.length >= WEBP_FROM) {
        const small = await webp(raw).catch(() => null);
        if (small && small.length < raw.length * 0.8) { body = small; headers["content-type"] = "image/webp"; }
      } else if (f.pack && raw.length >= 1024) {
        const packed = await deflate(raw);
        if (packed.length < raw.length * 0.9) { body = packed; headers["x-gd-enc"] = "deflate-raw"; }
      }
      // What the game gets: for deflated files, the size once inflated.
      headers["x-gd-size"] = String(headers["x-gd-enc"] ? raw.length : body.length);
      headers["x-gd-stored"] = String(body.length);
      await cache.put(new Request(PLAY + f.path.slice(1)), new Response(body, { headers }));
      out += body.length;
      before += stored;
    }
    self.postMessage({ id, ok: true, out, before, skipped, atlases });
  } catch (error) {
    const quota = error?.name === "QuotaExceededError";
    self.postMessage({ id, ok: false, quota, error: quota ? "This browser ran out of storage space." : `Unpacking failed: ${error?.message || error}` });
  }
};
