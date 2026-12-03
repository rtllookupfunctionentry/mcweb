// Reads PvZ2 Gardendless out of the player's own Windows download
// (pvzge-<version>.exe). That file is a Tauri app: the game's web files sit
// inside it, brotli-compressed, behind a table of (path, bytes) records. This
// finds the table and lists the files; install-worker.js unpacks them. Nothing
// here runs the .exe, and nothing from it is sent anywhere.
(() => {
  if (globalThis.GardendlessFile) return;

  const PLAY = "/games/gardendless/play/";
  const CHUNK = 16 * 1024 * 1024;
  // Files the game cannot start without; a download missing any isn't Gardendless.
  const REQUIRED = ["/index.html", "/index.js", "/application.js", "/src/settings.json", "/src/system.bundle.js"];
  const REQUIRED_PREFIXES = ["/cocos-js/", "/assets/main/"];

  const TYPES = {
    html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
    css: "text/css; charset=utf-8", json: "application/json", txt: "text/plain; charset=utf-8", xml: "application/xml",
    wasm: "application/wasm", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
    svg: "image/svg+xml", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4", mp4: "video/mp4",
    ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2", zip: "application/zip",
  };
  // Types worth re-compressing in storage (the browser serves them back
  // inflated); pictures, sound and archives are compressed already.
  const PACKABLE = new Set(["html", "js", "mjs", "css", "json", "txt", "xml", "wasm", "ttf", "otf", "pvr", "pkm", "astc", "bin", "cconb", "plist", "atlas", "fnt"]);
  // The game plays muted here, so its sound isn't unpacked at all (sw.js
  // answers with silence), and big pictures are stored as WebP.
  const AUDIO = new Set(["mp3", "ogg", "wav", "m4a", "aac", "opus"]);

  const ext = (path) => (path.match(/\.([a-z0-9]+)$/i) || ["", ""])[1].toLowerCase();
  const contentType = (path) => TYPES[ext(path)] || "application/octet-stream";
  const packable = (path) => PACKABLE.has(ext(path));
  const isAudio = (path) => AUDIO.has(ext(path));
  const picture = (path) => ext(path) === "png";

  function fail(message) {
    const error = new Error(message);
    error.friendly = true;
    return error;
  }

  /** Section table of a 64-bit Windows program, from its first 4 KiB. */
  function parsePE(head) {
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const notGame = "That file isn't the Gardendless game. Pick pvzge-<version>.exe from the Windows download.";
    if (head.byteLength < 512 || view.getUint16(0, true) !== 0x5a4d) throw fail(notGame);
    const pe = view.getUint32(0x3c, true);
    if (pe + 24 > head.byteLength || view.getUint32(pe, true) !== 0x4550) throw fail(notGame);
    const machine = view.getUint16(pe + 4, true);
    const count = view.getUint16(pe + 6, true);
    const optional = pe + 24;
    const optionalSize = view.getUint16(pe + 20, true);
    if (view.getUint16(optional, true) !== 0x20b || (machine !== 0x8664 && machine !== 0xaa64)) {
      throw fail("That's a 32-bit program, so it isn't the Gardendless game. Pick pvzge-<version>.exe from the 64-bit Windows download.");
    }
    const imageBase = view.getUint32(optional + 24, true) + view.getUint32(optional + 28, true) * 2 ** 32;
    const sections = [];
    for (let i = 0; i < count; i++) {
      const at = optional + optionalSize + i * 40;
      if (at + 40 > head.byteLength) throw fail(notGame);
      const name = new TextDecoder().decode(head.subarray(at, at + 8)).replace(/\0+$/, "");
      sections.push({
        name, virtualSize: view.getUint32(at + 8, true), rva: view.getUint32(at + 12, true),
        rawSize: view.getUint32(at + 16, true), raw: view.getUint32(at + 20, true),
      });
    }
    const rdata = sections.find((s) => s.name === ".rdata");
    if (!rdata || rdata.rawSize < 1024) throw fail(notGame);
    return { imageBase, sections, rdata, rsrc: sections.find((s) => s.name === ".rsrc") || null };
  }

  /** File offset of a pointer into one of the program's sections, or -1. */
  function fileOffset(pe, va, length = 0) {
    const rva = va - pe.imageBase;
    for (const s of pe.sections) {
      const size = Math.min(s.rawSize, s.virtualSize || s.rawSize);
      if (rva >= s.rva && rva + length <= s.rva + size) return s.raw + (rva - s.rva);
    }
    return -1;
  }

  /**
   * Finds runs of 32-byte (key pointer, key length, value pointer, value
   * length) records in .rdata, last chunk first (the table sits near the
   * end), and returns the first one `accept` takes. Records are 8-aligned.
   */
  async function findAssetTable(read, pe, accept, onProgress) {
    const rd = pe.rdata;
    const lo = pe.imageBase + rd.rva;
    const hi = lo + Math.min(rd.rawSize, rd.virtualSize || rd.rawSize);
    const inRange = (vaLo, vaHi, length) => {
      const va = vaHi * 2 ** 32 + vaLo;
      return va >= lo && va + length <= hi;
    };
    const valid = (w, u32) => u32[w + 3] === 0 && u32[w + 7] === 0
      && u32[w + 2] > 0 && u32[w + 2] <= 512 && u32[w + 6] > 0
      && inRange(u32[w], u32[w + 1], u32[w + 2]) && inRange(u32[w + 4], u32[w + 5], u32[w + 6]);
    const start0 = rd.raw;
    const end0 = rd.raw + rd.rawSize;
    // Runs that begin right at the start of the chunk scanned last: they may
    // really begin in this chunk, so this chunk's read goes on past their end.
    let deferred = [];
    for (let end = end0, step = 0; end > start0; end -= CHUNK, step++) {
      const start = Math.max(start0, end - CHUNK);
      const readEnd = Math.min(end0, Math.max(end + 32, ...deferred.map((r) => r.end + 32)));
      const bytes = await read(start, readEnd - start);
      const u32 = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2);
      const size = u32.length * 4;
      const runs = [];
      // One pass per 8-byte phase: a scan that steps 8 bytes can lock onto
      // records shifted by 16 when value lengths are small, so each phase is
      // its own candidate and `accept` (which reads the names) picks the real one.
      for (let phase = 0; phase < 32; phase += 8) {
        let from = -1;
        for (let p = phase; ; p += 32) {
          const inChunk = p < end - start;
          if (p + 32 <= size && (inChunk || from >= 0) && valid(p >> 2, u32)) {
            if (from < 0) from = p;
            continue;
          }
          if (from >= 0) runs.push({ offset: start + from, end: start + p });
          from = -1;
          if (!inChunk) break;
        }
      }
      // A deferred run is covered once a run here reaches it in the same phase.
      for (const d of deferred) {
        if (!runs.some((r) => r.end >= d.offset && r.offset <= d.offset && (d.offset - r.offset) % 32 === 0)) runs.push(d);
      }
      deferred = start > start0 ? runs.filter((r) => r.offset < start + 32) : [];
      const ready = runs.filter((r) => !deferred.includes(r)).sort((a, b) => b.end - b.offset - (a.end - a.offset));
      for (const run of ready) {
        const count = (run.end - run.offset) / 32;
        if (count >= 64 && await accept({ offset: run.offset, count })) return { offset: run.offset, count };
      }
      onProgress?.(Math.min(1, (step + 1) * CHUNK / rd.rawSize));
    }
    throw fail("Couldn't find the game inside that file. Pick pvzge-<version>.exe itself, not an installer or a shortcut.");
  }

  const SAFE_PATH = /^\/(?!.*\/\/)(?!.*(^|\/)\.\.?(\/|$))[^\0-\x1f\\?#]+$/;

  /** The table's files: {path, offset, length} sorted by where they sit in the file. */
  async function listEntries(read, pe, table) {
    const raw = await read(table.offset, table.count * 32);
    const u32 = new Uint32Array(raw.buffer, raw.byteOffset, raw.byteLength >> 2);
    const records = [];
    for (let i = 0; i < table.count; i++) {
      const w = i * 8;
      const keyAt = fileOffset(pe, u32[w + 1] * 2 ** 32 + u32[w], u32[w + 2]);
      const valueAt = fileOffset(pe, u32[w + 5] * 2 ** 32 + u32[w + 4], u32[w + 6]);
      if (keyAt < 0 || valueAt < 0) return null;
      records.push({ keyAt, keyLength: u32[w + 2], offset: valueAt, length: u32[w + 6] });
    }
    // A few names first, so a run that isn't the table is turned down after a handful of reads.
    for (const r of records.slice(0, 4)) {
      const name = await read(r.keyAt, r.keyLength);
      if (name[0] !== 0x2f || name.some((b) => b < 0x20)) return null;
    }
    // Each name sits next to its file, all through the program, so the names
    // are read in small groups (neighbours within 16 KiB share a read), 32 at a time.
    const byKey = [...records].sort((a, b) => a.keyAt - b.keyAt);
    const groups = [];
    for (const r of byKey) {
      const g = groups[groups.length - 1];
      if (g && r.keyAt + r.keyLength - g.start <= 16 * 1024) { g.end = Math.max(g.end, r.keyAt + r.keyLength); g.records.push(r); }
      else groups.push({ start: r.keyAt, end: r.keyAt + r.keyLength, records: [r] });
    }
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let next = 0;
    let bad = false;
    const worker = async () => {
      while (next < groups.length && !bad) {
        const g = groups[next++];
        const bytes = await read(g.start, g.end - g.start);
        for (const r of g.records) {
          try { r.path = decoder.decode(bytes.subarray(r.keyAt - g.start, r.keyAt - g.start + r.keyLength)); } catch { bad = true; }
        }
      }
    };
    await Promise.all(Array.from({ length: 32 }, worker));
    if (bad) return null;
    const seen = new Set();
    for (const r of records) {
      if (!SAFE_PATH.test(r.path) || seen.has(r.path)) return null;
      seen.add(r.path);
    }
    return records.map((r) => ({ path: r.path, offset: r.offset, length: r.length })).sort((a, b) => a.offset - b.offset);
  }

  /** Whether a file list is the Gardendless web build. */
  function isGame(entries) {
    if (!entries) return false;
    const paths = new Set(entries.map((e) => e.path));
    return REQUIRED.every((p) => paths.has(p))
      && REQUIRED_PREFIXES.every((prefix) => entries.some((e) => e.path.startsWith(prefix)));
  }

  /** The program's ProductVersion, e.g. "0.14.0", or null. */
  async function readVersion(read, pe) {
    const rsrc = pe.rsrc;
    if (!rsrc || rsrc.rawSize > 8 * 1024 * 1024) return null;
    const text = new TextDecoder("utf-16le").decode(await read(rsrc.raw, rsrc.rawSize & ~1));
    const match = text.match(/ProductVersion\0+([0-9]+(?:\.[0-9]+){1,3})/) || text.match(/FileVersion\0+([0-9]+(?:\.[0-9]+){1,3})/);
    // Windows versions have four parts; the game's own has three ("0.14.0.0" is 0.14.0).
    return match ? match[1].replace(/^(\d+\.\d+\.\d+)\.0$/, "$1") : null;
  }

  /** Groups files into reads of about `size` bytes (a big file gets a read of its own). */
  function batches(entries, size = 24 * 1024 * 1024) {
    const out = [];
    let cur = null;
    for (const e of entries) {
      if (cur && e.offset >= cur.end && e.offset - cur.end < 1024 * 1024 && e.offset + e.length - cur.start <= size) {
        cur.files.push(e);
        cur.end = e.offset + e.length;
      } else {
        cur = { start: e.offset, end: e.offset + e.length, files: [e] };
        out.push(cur);
      }
    }
    return out;
  }

  /** Reads a downloaded pvzge .exe (a File or Blob) and lists the game inside it. */
  async function open(file, onProgress) {
    const read = async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
    if (file.size < 1024 * 1024) throw fail("That file is too small to be the Gardendless game. Pick pvzge-<version>.exe.");
    const pe = parsePE(await read(0, 4096));
    let entries = null;
    await findAssetTable(read, pe, async (table) => {
      const listed = await listEntries(read, pe, table);
      if (!isGame(listed)) return false;
      entries = listed;
      return true;
    }, onProgress);
    const named = String(file.name || "").match(/(\d+\.\d+\.\d+)/);
    const version = (await readVersion(read, pe).catch(() => null)) || (named ? named[1] : null);
    const bytes = entries.reduce((sum, e) => sum + e.length, 0);
    return { pe, entries, version, bytes, read };
  }

  globalThis.GardendlessFile = Object.freeze({
    PLAY, REQUIRED, parsePE, fileOffset, findAssetTable, listEntries, isGame, readVersion, batches, open, contentType, packable, isAudio, picture,
  });
})();
