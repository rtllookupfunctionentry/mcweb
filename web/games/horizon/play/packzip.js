// Resource pack .zip files as the game takes them. The game (like Java Edition) only lists a
// pack whose `pack.mcmeta` is at the top of the archive, but many downloads keep the pack in
// a folder inside the zip ("MyPack/pack.mcmeta"). Such a zip is rewritten with that folder
// taken off the names; the entries' bytes are copied as they are (nothing is unpacked or
// packed again). Used by page.js (packs added in the game) and the site's Horizon page
// (games/horizon/packs.js).

/** A pack name accepted by OPFS and discoverable by Horizon's case-sensitive scan. */
export function packFileName(raw) {
  const stem = String(raw || "pack.zip").split(/[\\/]/).pop()
    .replace(/\.zip$/i, "").replace(/[\x00-\x1f<>:"|?*]/g, "_")
    .trim().replace(/^\.+/, "").trimStart().slice(0, 116).trimEnd();
  return `${stem || "pack"}.zip`;
}

/** The central directory: [{ name, at (its central entry), local (its local header) }]. */
async function entries(file) {
  const size = file.size;
  const tailLen = Math.min(size, 65557);
  const tail = new Uint8Array(await file.slice(size - tailLen).arrayBuffer());
  const tv = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = tv.getUint16(eocd + 10, true);
  const cdSize = tv.getUint32(eocd + 12, true);
  const cdAt = tv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdAt === 0xffffffff || cdAt + cdSize > size) return { zip64: true, list: [] };
  const cd = new Uint8Array(await file.slice(cdAt, cdAt + cdSize).arrayBuffer());
  const v = new DataView(cd.buffer);
  const dec = new TextDecoder();
  const list = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.length && v.getUint32(p, true) === 0x02014b50; n++) {
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    list.push({
      name: dec.decode(cd.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, "/"),
      head: cd.subarray(p, p + 46),
      local: v.getUint32(p + 42, true),
      packed: v.getUint32(p + 20, true),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return { zip64: false, list };
}

/**
 * What a pack zip needs: { ok: true } (pack.mcmeta at the top), { prefix } (in that folder),
 * or { problem } (a sentence for the player).
 */
export async function inspect(file) {
  const z = await entries(file).catch(() => null);
  if (!z) return { problem: "isn't a .zip archive" };
  if (z.zip64) return { problem: "is too big to check here (over 4 GB)" };
  const metas = z.list.map((e) => e.name).filter((n) => n === "pack.mcmeta" || n.endsWith("/pack.mcmeta"));
  if (metas.includes("pack.mcmeta")) return { ok: true };
  if (!metas.length) {
    const shaders = z.list.some((e) => /^([^/]+\/)?shaders\//.test(e.name));
    return { problem: shaders ? "is a shader pack, not a resource pack" : "has no pack.mcmeta inside, so it isn't a resource pack (a mod or a world?)" };
  }
  metas.sort((a, b) => a.split("/").length - b.split("/").length);
  return { prefix: metas[0].slice(0, -"pack.mcmeta".length) };
}

/** The zip with `prefix` taken off every name inside it (entries outside it are left out). */
async function strip(file, prefix) {
  const z = await entries(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  let count = 0;
  for (const e of z.list) {
    if (!e.name.startsWith(prefix) || e.name.length === prefix.length) continue;
    const name = enc.encode(e.name.slice(prefix.length));
    const at = e.local;
    if (view.getUint32(at, true) !== 0x04034b50) throw new Error("the archive is damaged");
    const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
    const body = bytes.subarray(start, start + e.packed);
    // The central entry has the real CRC and sizes (a local header may leave them to a data
    // descriptor): both new headers take them, without the descriptor flag.
    const c = new DataView(e.head.slice().buffer);
    const flags = c.getUint16(8, true) & ~0x0008;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, c.getUint16(6, true), true); // version needed
    local.setUint16(6, flags, true);
    local.setUint16(8, c.getUint16(10, true), true); // method
    local.setUint16(10, c.getUint16(12, true), true); // time
    local.setUint16(12, c.getUint16(14, true), true); // date
    local.setUint32(14, c.getUint32(16, true), true); // crc
    local.setUint32(18, c.getUint32(20, true), true); // packed size
    local.setUint32(22, c.getUint32(24, true), true); // size
    local.setUint16(26, name.length, true);
    parts.push(local.buffer, name, body);
    c.setUint16(8, flags, true);
    c.setUint16(28, name.length, true);
    c.setUint16(30, 0, true); // no extra field
    c.setUint16(32, 0, true); // no comment
    c.setUint32(42, offset, true);
    central.push(c.buffer, name);
    offset += 30 + name.length + body.byteLength;
    count++;
  }
  const cdSize = central.reduce((s, p) => s + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
}

/**
 * A pack ready for the resourcepacks folder: { file } (the same file, or a fixed copy with the
 * same name) or { problem }.
 */
export async function prepare(file) {
  const info = await inspect(file);
  if (info.problem) return { problem: info.problem };
  const name = packFileName(file.name);
  if (info.ok && name === file.name) return { file };
  const archive = info.ok ? file : await strip(file, info.prefix);
  return { file: new File([archive], name, { type: "application/zip" }) };
}
