// Minecraft: Horizon's worlds as .zip files: export one saved in this browser, or import a
// Java Edition world. The game keeps each world as plain files in the browser's private
// storage (OPFS horizon/game/saves/<folder>), in Java Edition's own format, so nothing is
// converted either way. Only while the game is not running (it owns those files then).
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const list = $("hz-world-list");
  const input = $("hz-world-file");
  const note = $("hz-world-status");
  if (!list || !input || !navigator.storage?.getDirectory) return;
  const say = (text, bad = false) => {
    note.textContent = text;
    note.classList.toggle("bad", bad);
  };
  const running = () => document.body.dataset.gameActive === "true";

  async function savesDir(create = false) {
    let dir = await navigator.storage.getDirectory();
    for (const part of ["horizon", "game", "saves"]) dir = await dir.getDirectoryHandle(part, { create });
    return dir;
  }
  /** Every file under `dir` as { name: "a/b.dat", handle }. */
  async function walk(dir, prefix = "", out = []) {
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === "directory") await walk(handle, `${prefix}${name}/`, out);
      else out.push({ name: prefix + name, handle });
    }
    return out;
  }

  // --- zip (stored and deflate entries, no zip64: worlds here stay far under 4 GB) ---
  const CRC = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = CRC[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  async function pipe(bytes, transform) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());
  }
  /** `files`: [{ name, data }] -> a Blob of the archive. */
  async function writeZip(files) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    for (const file of files) {
      const name = enc.encode(file.name);
      const crc = crc32(file.data);
      const packed = file.data.byteLength > 64 ? await pipe(file.data, new CompressionStream("deflate-raw")) : null;
      const method = packed && packed.byteLength < file.data.byteLength ? 8 : 0;
      const body = method === 8 ? packed : file.data;
      const head = (size, sig) => {
        const v = new DataView(new ArrayBuffer(size));
        v.setUint32(0, sig, true);
        return v;
      };
      const local = head(30, 0x04034b50);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint16(8, method, true);
      local.setUint16(12, 0x5b51, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, body.byteLength, true);
      local.setUint32(22, file.data.byteLength, true);
      local.setUint16(26, name.length, true);
      parts.push(local.buffer, name, body);
      const entry = head(46, 0x02014b50);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x0800, true);
      entry.setUint16(10, method, true);
      entry.setUint16(14, 0x5b51, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, body.byteLength, true);
      entry.setUint32(24, file.data.byteLength, true);
      entry.setUint16(28, name.length, true);
      entry.setUint32(42, offset, true);
      central.push(entry.buffer, name);
      offset += 30 + name.length + body.byteLength;
    }
    const centralSize = central.reduce((sum, p) => sum + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
  }
  /** The archive's files as [{ name, read() }] from its central directory. */
  function readZip(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("That file is not a .zip archive");
    const count = view.getUint16(eocd + 10, true);
    let at = view.getUint32(eocd + 16, true);
    if (count === 0xffff || at === 0xffffffff) throw new Error("That archive is too big to import here (over 4 GB)");
    const dec = new TextDecoder();
    const out = [];
    for (let n = 0; n < count && view.getUint32(at, true) === 0x02014b50; n++) {
      const method = view.getUint16(at + 10, true);
      const packed = view.getUint32(at + 20, true);
      const nameLen = view.getUint16(at + 28, true);
      const skip = view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      const local = view.getUint32(at + 42, true);
      const name = dec.decode(bytes.subarray(at + 46, at + 46 + nameLen)).replace(/\\/g, "/");
      at += 46 + nameLen + skip;
      if (name.endsWith("/")) continue;
      out.push({
        name,
        read: async () => {
          const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
          const body = bytes.subarray(start, start + packed);
          if (method === 0) return body;
          if (method === 8) return pipe(body, new DecompressionStream("deflate-raw"));
          throw new Error(`${name} uses a compression this page can't read`);
        },
      });
    }
    return out;
  }

  // --- export / import / list ---
  async function exportWorld(folder) {
    if (running()) return say("Quit the game first, then export.", true);
    say(`Packing ${folder}…`);
    const dir = await (await savesDir()).getDirectoryHandle(folder);
    const files = [];
    for (const f of await walk(dir)) {
      if (f.name === "session.lock") continue;
      files.push({ name: `${folder}/${f.name}`, data: new Uint8Array(await (await f.handle.getFile()).arrayBuffer()) });
    }
    const url = URL.createObjectURL(await writeZip(files));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${folder}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    say(`Exported ${folder}.zip (${files.length} files).`);
  }
  async function importWorld(file) {
    if (running()) return say("Quit the game first, then import.", true);
    say(`Reading ${file.name}…`);
    const entries = readZip(new Uint8Array(await file.arrayBuffer()));
    // The shallowest level.dat decides the world folder inside the archive.
    const level = entries
      .map((e) => e.name)
      .filter((n) => n === "level.dat" || n.endsWith("/level.dat"))
      .sort((a, b) => a.split("/").length - b.split("/").length)[0];
    if (level === undefined) throw new Error("No level.dat in that archive, so it is not a Minecraft world");
    const prefix = level.slice(0, level.length - "level.dat".length);
    const saves = await savesDir(true);
    const taken = new Set();
    for await (const name of saves.keys()) taken.add(name);
    const base = (prefix.split("/").filter(Boolean).pop() || file.name.replace(/\.zip$/i, "") || "World").replace(/[^\w .()-]/g, "_").trim() || "World";
    let folder = base;
    for (let n = 2; taken.has(folder); n++) folder = `${base} (${n})`;
    const world = await saves.getDirectoryHandle(folder, { create: true });
    const mine = entries.filter((e) => e.name.startsWith(prefix) && !e.name.endsWith("session.lock"));
    let done = 0;
    for (const entry of mine) {
      const parts = entry.name.slice(prefix.length).split("/").filter((p) => p && p !== "." && p !== "..");
      let dir = world;
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
      const out = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
      await out.write(await entry.read());
      await out.close();
      if (++done % 25 === 0) say(`Importing ${folder}: ${done} of ${mine.length} files…`);
    }
    say(`Imported "${folder}". It is in Singleplayer the next time you play.`);
    await paint();
  }
  async function removeWorld(folder) {
    if (running()) return say("Quit the game first.", true);
    if (!confirm(`Delete the world "${folder}" from this browser? This can't be undone. Export it first if you want a copy.`)) return;
    await (await savesDir()).removeEntry(folder, { recursive: true });
    say(`Deleted "${folder}".`);
    await paint();
  }
  async function paint() {
    list.textContent = "";
    let saves;
    try { saves = await savesDir(); } catch { return; }
    const names = [];
    for await (const [name, handle] of saves.entries()) if (handle.kind === "directory") names.push(name);
    names.sort((a, b) => a.localeCompare(b));
    for (const name of names) {
      const row = document.createElement("li");
      const label = document.createElement("strong");
      label.textContent = name;
      // (rows as on the Minecraft page: the name takes the room, then text buttons)
      const button = (text, run, cls) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = cls;
        b.textContent = text;
        b.addEventListener("click", () => run(name).catch((e) => say(e.message, true)));
        return b;
      };
      row.append(label, button("EXPORT .ZIP", exportWorld, "pack-remove world-export"), button("DELETE", removeWorld, "pack-remove"));
      list.append(row);
    }
    if (!names.length) say("No worlds saved in this browser yet.");
  }

  $("hz-world-import")?.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.value = "";
    if (file) importWorld(file).catch((e) => say(e.message, true));
  });
  $("hz-worlds")?.addEventListener("toggle", (e) => { if (e.target.open) paint(); });
  paint();
})();
