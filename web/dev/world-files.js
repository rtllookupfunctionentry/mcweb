"use strict";

/**
 * Worlds in and out of the browser as ordinary Java Edition .zip files.
 *
 * The game keeps each world as one IndexedDB row of the page's storage layer
 * (`mcWebStorage.storeWorldSnapshot`, the same call the Worker's save on exit
 * goes through), and `BrowserPersistentStorage` restores it into
 * `saves/<levelId>/` before Minecraft boots. Importing a zip writes that row;
 * exporting reads it back out. The world list is read once at boot, so a world
 * added after PLAY appears after a page reload.
 *
 * The zip reader is the resource-pack one (STORED and DEFLATE, Zip64,
 * path checks). Zips going in and out are in Java Edition's own form, so a
 * world moves between this page and the real game unchanged; see "Java
 * Edition files <-> browser files" for the two differences the browser build
 * needs bridged.
 */
globalThis.mcWebWorlds = globalThis.mcWebWorlds || (() => {
  /** Guards IndexedDB (and the tab) against a pathological archive. */
  const MAX_WORLD_BYTES = 512 * 1024 * 1024;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `/dev/${src}`;
      script.async = false;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Could not load ${src}`));
      document.body.append(script);
    });
  }

  async function storage() {
    if (!globalThis.mcWebStorage) await loadScript("persistent-storage.js?v=20261021-worlds2");
    if (!(await globalThis.mcWebStorage.ready())) {
      throw new Error("This browser is not letting the page save data (private window?)");
    }
    return globalThis.mcWebStorage;
  }

  async function zipReader() {
    if (!globalThis.mcWebResourcePacks) await loadScript("resource-packs.js?v=20260823-local-packs");
    return globalThis.mcWebResourcePacks.zip;
  }

  // ---------------------------------------------------------------------------
  // Java Edition files <-> browser files
  //
  // The browser build has no native zlib (BrowserNbtIoCompat.java). It keeps
  // .dat files as plain NBT where Java Edition gzips them, and it reads chunks
  // only in Minecraft's LZ4 and uncompressed region formats, where Java
  // Edition writes zlib. Imports gunzip the .dat files and re-encode zlib or
  // gzip chunks as LZ4; exports gzip the .dat files again. LZ4 chunks need no
  // change on the way out: Java Edition reads region format 4 as it is.
  // ---------------------------------------------------------------------------

  async function pipe(bytes, transform) {
    const stream = new Blob([bytes]).stream().pipeThrough(transform);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const isGzip = (bytes) => bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const isNbtFile = (path) => /\.dat(_old)?$/.test(path);

  function concat(parts) {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.byteLength;
    }
    return out;
  }

  /** xxHash32: lz4-java's per-block checksum. */
  function xxh32(bytes, seed) {
    const P1 = 0x9e3779b1, P2 = 0x85ebca77, P3 = 0xc2b2ae3d, P4 = 0x27d4eb2f, P5 = 0x165667b1;
    const rotl = (x, r) => ((x << r) | (x >>> (32 - r))) >>> 0;
    const word = (p) => (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0;
    const round = (acc, input) => Math.imul(rotl((acc + Math.imul(input, P2)) >>> 0, 13), P1) >>> 0;
    const n = bytes.length;
    let i = 0;
    let h;
    if (n >= 16) {
      let v1 = (seed + P1 + P2) >>> 0, v2 = (seed + P2) >>> 0, v3 = seed >>> 0, v4 = (seed - P1) >>> 0;
      for (; i <= n - 16; i += 16) {
        v1 = round(v1, word(i));
        v2 = round(v2, word(i + 4));
        v3 = round(v3, word(i + 8));
        v4 = round(v4, word(i + 12));
      }
      h = (rotl(v1, 1) + rotl(v2, 7) + rotl(v3, 12) + rotl(v4, 18)) >>> 0;
    } else {
      h = (seed + P5) >>> 0;
    }
    h = (h + n) >>> 0;
    for (; i <= n - 4; i += 4) h = Math.imul(rotl((h + Math.imul(word(i), P3)) >>> 0, 17), P4) >>> 0;
    for (; i < n; i++) h = Math.imul(rotl((h + Math.imul(bytes[i], P5)) >>> 0, 11), P1) >>> 0;
    h = Math.imul(h ^ (h >>> 15), P2);
    h = Math.imul(h ^ (h >>> 13), P3);
    return (h ^ (h >>> 16)) >>> 0;
  }

  /**
   * One block in LZ4's raw block format (greedy, one hash probe per
   * position), or null when it does not come out smaller. Keeps the format's
   * end rules: the last match starts 12 or more bytes before the end and the
   * last 5 bytes are literals.
   */
  function lz4Block(src, table) {
    const n = src.length;
    if (n < 13) return null;
    table.fill(-1);
    const out = new Uint8Array(n + Math.ceil(n / 255) + 16);
    const read32 = (p) => src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24);
    const length = (value) => {
      for (; value >= 255; value -= 255) out[op++] = 255;
      out[op++] = value;
    };
    const mfLimit = n - 12;
    const matchLimit = n - 5;
    let ip = 0, anchor = 0, op = 0, misses = 0;
    while (ip < mfLimit) {
      const sequence = read32(ip);
      const slot = Math.imul(sequence, 0x9e3779b1) >>> 16;
      const ref = table[slot];
      table[slot] = ip;
      if (ref < 0 || ip - ref > 0xffff || read32(ref) !== sequence) {
        ip += 1 + (misses++ >> 6); // skip faster through data that does not repeat
        continue;
      }
      misses = 0;
      let end = ip + 4;
      while (end < matchLimit && src[end] === src[ref + end - ip]) end++;
      const literals = ip - anchor;
      const extra = end - ip - 4;
      out[op++] = (Math.min(literals, 15) << 4) | Math.min(extra, 15);
      if (literals >= 15) length(literals - 15);
      out.set(src.subarray(anchor, ip), op);
      op += literals;
      out[op++] = (ip - ref) & 0xff;
      out[op++] = (ip - ref) >> 8;
      if (extra >= 15) length(extra - 15);
      ip = anchor = end;
    }
    const literals = n - anchor;
    out[op++] = Math.min(literals, 15) << 4;
    if (literals >= 15) length(literals - 15);
    out.set(src.subarray(anchor), op);
    op += literals;
    return op < n ? out.subarray(0, op) : null;
  }

  /**
   * `data` in lz4-java's LZ4Block stream framing, which region format 4 is
   * (LZ4BlockOutputStream defaults): 64 KiB blocks behind 21-byte headers
   * carrying a masked xxHash32, then an empty end block.
   */
  function lz4Stream(data) {
    const table = new Int32Array(1 << 16);
    const header = (method, compressed, original, check) => {
      const bytes = new Uint8Array(21);
      bytes.set([0x4c, 0x5a, 0x34, 0x42, 0x6c, 0x6f, 0x63, 0x6b]); // "LZ4Block"
      bytes[8] = method | 6; // compression level 6 = 64 KiB blocks
      const view = new DataView(bytes.buffer);
      view.setInt32(9, compressed, true);
      view.setInt32(13, original, true);
      view.setInt32(17, check, true);
      return bytes;
    };
    const parts = [];
    for (let at = 0; at < data.length; at += 1 << 16) {
      const block = data.subarray(at, Math.min(data.length, at + (1 << 16)));
      const packed = lz4Block(block, table);
      const check = xxh32(block, 0x9747b28c) & 0x0fffffff;
      parts.push(header(packed ? 0x20 : 0x10, (packed || block).length, block.length, check), packed || block);
    }
    parts.push(header(0x10, 0, 0, 0));
    return concat(parts);
  }

  /** A zlib or gzip stream (format 1 or 2, or a .mcc file) inflated. */
  const inflateChunk = (data, kind) => pipe(data, new DecompressionStream(kind === 1 ? "gzip" : "deflate"));

  /**
   * A region file (.mca) with its zlib and gzip chunks re-encoded as LZ4.
   * Chunks too big for the 255-sector limit move to their own c.X.Z.mcc
   * files, as Minecraft itself stores them. Unchanged when nothing needs it.
   */
  async function regionToLz4(bytes, path) {
    const unchanged = { data: bytes, external: [] };
    if (bytes.length < 8192) return unchanged;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const chunks = [];
    for (let i = 0; i < 1024; i++) {
      const location = view.getUint32(i * 4);
      const at = (location >>> 8) * 4096;
      if (location === 0 || at + 5 > bytes.length) continue;
      const length = view.getUint32(at);
      if (length < 1 || at + 4 + length > bytes.length) continue;
      chunks.push({ i, kind: bytes[at + 4], data: bytes.subarray(at + 5, at + 4 + length),
        time: view.getUint32(4096 + i * 4) });
    }
    if (!chunks.some((chunk) => (chunk.kind & 0x7f) === 1 || (chunk.kind & 0x7f) === 2)) return unchanged;
    const name = /^(.*?)r\.(-?\d+)\.(-?\d+)\.mca$/.exec(path);
    const external = [];
    let sectors = 2;
    for (const chunk of chunks) {
      const outside = chunk.kind & 0x80;
      let kind = chunk.kind & 0x7f;
      if (kind === 1 || kind === 2) {
        // An outside chunk's data is in its .mcc file, converted on its own.
        if (!outside) chunk.data = lz4Stream(await inflateChunk(chunk.data, kind));
        kind = 4;
      }
      chunk.kind = outside | kind;
      if (!outside && Math.ceil((chunk.data.length + 5) / 4096) > 255 && name) {
        const x = Number(name[2]) * 32 + (chunk.i & 31);
        const z = Number(name[3]) * 32 + (chunk.i >> 5);
        external.push({ path: `${name[1]}c.${x}.${z}.mcc`, data: chunk.data });
        chunk.kind |= 0x80;
        chunk.data = new Uint8Array(0);
      }
      chunk.sector = sectors;
      chunk.count = Math.ceil((chunk.data.length + 5) / 4096);
      sectors += chunk.count;
    }
    const out = new Uint8Array(sectors * 4096);
    const write = new DataView(out.buffer);
    for (const chunk of chunks) {
      write.setUint32(chunk.i * 4, (chunk.sector << 8) | chunk.count);
      write.setUint32(4096 + chunk.i * 4, chunk.time);
      write.setUint32(chunk.sector * 4096, chunk.data.length + 1);
      out[chunk.sector * 4096 + 4] = chunk.kind;
      out.set(chunk.data, chunk.sector * 4096 + 5);
    }
    return { data: out, external };
  }

  /** An oversized chunk's own file, re-encoded like the region entry naming it. */
  async function mccToLz4(bytes) {
    if (isGzip(bytes)) return lz4Stream(await inflateChunk(bytes, 1));
    if (bytes[0] === 0x78) return lz4Stream(await inflateChunk(bytes, 2)); // zlib header
    return bytes;
  }

  /** One file of a Java Edition world in the form the browser build reads. */
  async function toBrowserFile(path, data) {
    if (isNbtFile(path) && isGzip(data)) return [{ path, data: await pipe(data, new DecompressionStream("gzip")) }];
    if (path.endsWith(".mca")) {
      const region = await regionToLz4(data, path);
      return [{ path, data: region.data }, ...region.external];
    }
    if (path.endsWith(".mcc")) return [{ path, data: await mccToLz4(data) }];
    return [{ path, data }];
  }

  /** A folder name that survives both the IndexedDB key rules and Java's Path. */
  function levelIdFor(raw, taken) {
    const base = String(raw ?? "")
      .replace(/\.zip$/i, "")
      .replace(/[^A-Za-z0-9 ._-]/g, "_")
      .replace(/^[.\s]+|[.\s]+$/g, "")
      .slice(0, 60) || "World";
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base} (${n})`;
    return id;
  }

  /**
   * The world folder inside an archive: the shallowest level.dat decides it,
   * so both "level.dat at the root" and "one wrapper folder" zips work.
   */
  function worldPrefix(names) {
    const candidates = names
      .filter((name) => name === "level.dat" || name.endsWith("/level.dat"))
      .sort((a, b) => a.split("/").length - b.split("/").length);
    if (candidates.length === 0) {
      throw new Error("No level.dat in that archive, so it is not a Minecraft world");
    }
    return candidates[0].slice(0, candidates[0].length - "level.dat".length);
  }

  /** `bytes` is the whole archive; `name` suggests the folder name. */
  async function importZip(bytes, name, onProgress) {
    if (bytes.byteLength > MAX_WORLD_BYTES) {
      throw new Error(`That world is over the ${MAX_WORLD_BYTES / 1024 / 1024} MB limit`);
    }
    const zip = await zipReader();
    const store = await storage();
    const entries = zip.readCentralDirectory(bytes);
    const prefix = worldPrefix(entries.map((entry) => entry.name));
    const files = [];
    let total = 0;
    let done = 0;
    for (const entry of entries) {
      const relative = zip.relativePath(entry.name, prefix);
      if (relative === null || relative === "session.lock") continue;
      for (const file of await toBrowserFile(relative, await zip.readEntry(bytes, entry))) {
        total += file.data.byteLength;
        if (total > MAX_WORLD_BYTES) {
          throw new Error(`That world is over the ${MAX_WORLD_BYTES / 1024 / 1024} MB limit`);
        }
        files.push({ path: file.path, data: zip.bytesToBase64(file.data) });
      }
      onProgress?.({ stage: "unpacking", done: ++done, total: entries.length });
    }
    const levelId = levelIdFor(name, new Set(JSON.parse(store.worldIds())));
    onProgress?.({ stage: "storing" });
    const errorBefore = store.info().lastError;
    if (!store.storeImportedWorld(JSON.stringify({ levelId, files }))) {
      throw new Error("The browser refused to store that world");
    }
    await store.flush();
    const error = store.info().lastError;
    if (error && error !== errorBefore) throw new Error(`Saving the world failed: ${error}`);
    return { levelId, files: files.length, bytes: total };
  }

  async function importFile(file, onProgress) {
    onProgress?.({ stage: "reading" });
    return importZip(new Uint8Array(await file.arrayBuffer()), file.name, onProgress);
  }

  async function importUrl(url, name, onProgress) {
    onProgress?.({ stage: "downloading" });
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Download failed (${response.status})`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    return importZip(bytes, name, onProgress);
  }

  /** The worlds saved in this browser: folder name and stored size. */
  async function list() {
    const store = await storage();
    return JSON.parse(store.worldIds()).map((levelId) => ({
      levelId,
      bytes: store.worldBytes ? store.worldBytes(levelId) : Math.floor((store.worldSnapshot(levelId).length * 3) / 4),
    })).sort((a, b) => a.levelId.localeCompare(b.levelId));
  }

  // ---------------------------------------------------------------------------
  // Zip writing (STORED, or DEFLATE where it saves space)
  // ---------------------------------------------------------------------------

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  /**
   * `files`: [{ name, data: Uint8Array }]. Returns the archive's bytes. With
   * `deflate`, an entry is stored compressed when that makes it smaller
   * (region files shrink by their sector padding).
   */
  async function writeZip(files, { deflate = false } = {}) {
    const encoder = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    // 2026-10-17 12:00 in DOS form; the archive's own dates carry no meaning.
    const dosTime = 12 << 11;
    const dosDate = ((2026 - 1980) << 9) | (10 << 5) | 17;
    for (const file of files) {
      const name = encoder.encode(file.name);
      const crc = crc32(file.data);
      const packed = deflate && file.data.byteLength > 64
        ? await pipe(file.data, new CompressionStream("deflate-raw")) : null;
      const method = packed && packed.byteLength < file.data.byteLength ? 8 : 0;
      const body = method === 8 ? packed : file.data;
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // UTF-8 names
      local.setUint16(8, method, true);
      local.setUint16(10, dosTime, true);
      local.setUint16(12, dosDate, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, body.byteLength, true);
      local.setUint32(22, file.data.byteLength, true);
      local.setUint16(26, name.length, true);
      parts.push(new Uint8Array(local.buffer), name, body);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x0800, true);
      entry.setUint16(10, method, true);
      entry.setUint16(12, dosTime, true);
      entry.setUint16(14, dosDate, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, body.byteLength, true);
      entry.setUint32(24, file.data.byteLength, true);
      entry.setUint16(28, name.length, true);
      entry.setUint32(42, offset, true);
      central.push(new Uint8Array(entry.buffer), name);
      offset += 30 + name.length + body.byteLength;
    }
    const centralBytes = central.reduce((sum, part) => sum + part.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralBytes, true);
    end.setUint32(16, offset, true);
    return concat([...parts, ...central, new Uint8Array(end.buffer)]);
  }

  function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  /**
   * The stored world as a zip with one top folder, as Java Edition saves are
   * shared, with its .dat files gzipped as Java Edition reads them.
   */
  async function exportZip(levelId) {
    const store = await storage();
    // Bytes straight from the store; older stores only offer the base64 snapshot.
    const stored = store.worldFiles ? store.worldFiles(levelId)
      : JSON.parse(store.worldSnapshot(levelId) || "null")?.files?.map((f) => ({ path: f?.path, data: typeof f?.data === "string" ? base64ToBytes(f.data) : null }));
    if (!stored) throw new Error(`No saved world called ${levelId}`);
    const files = [];
    for (const file of stored) {
      if (!file?.path || file.path === "session.lock" || !(file.data instanceof Uint8Array)) continue;
      let data = file.data;
      if (isNbtFile(file.path) && !isGzip(data)) data = await pipe(data, new CompressionStream("gzip"));
      files.push({ name: `${levelId}/${file.path}`, data });
    }
    return writeZip(files, { deflate: true });
  }

  return {
    importFile, importUrl, importZip, list, exportZip,
    _internal: { levelIdFor, worldPrefix, writeZip, crc32, xxh32, lz4Stream, regionToLz4, toBrowserFile },
  };
})();
