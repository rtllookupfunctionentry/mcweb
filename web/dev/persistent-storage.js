"use strict";

/**
 * Durable backing store for Minecraft's otherwise in-memory Web Image files.
 *
 * IndexedDB is deliberately owned by the page, not by Minecraft.  The Java
 * image restores a synchronous snapshot before constructing Minecraft and
 * publishes later file changes back here as base64.  World snapshots already
 * cross the server-Worker boundary as one JSON value, so they are stored at
 * that existing seam instead of recapturing region files on the render thread.
 *
 * Worlds are kept as one IndexedDB row per file in their own database
 * ("mcweb-worlds"), as bytes rather than base64, compressed with deflate-raw
 * when that helps, and region files are compacted (stale sectors dropped)
 * before they are stored. A save only rewrites the files that changed. The
 * game still sees the same base64 JSON snapshots; they are rebuilt on demand.
 *
 * Older pages kept a whole world as one JSON row in "mcweb-player-data"
 * ("worlds"). Such a row is moved across on load and deleted only after the
 * new copy has been read back and compared. If an old-format row exists next
 * to new rows, an older page wrote it later, so it wins.
 */
globalThis.mcWebStorage = globalThis.mcWebStorage || (() => {
  const DB_NAME = "mcweb-player-data";
  const DB_VERSION = 1;
  const FILE_STORE = "files";
  const WORLD_STORE = "worlds";
  const WORLD_DB_NAME = "mcweb-worlds";
  const WORLD_DB_VERSION = 1;
  const WORLD_FILE_STORE = "files";
  const files = new Map();
  /** levelId -> Map(path -> Uint8Array). The arrays are never mutated. */
  const worlds = new Map();
  /** Worlds whose every file is in the new store, so a save may write only changes. */
  const complete = new Set();
  /** Worlds that still have an old-format row to delete. */
  const legacyRows = new Set();
  let database = null;
  let worldDatabase = null;
  let available = typeof indexedDB !== "undefined";
  let lastError = null;
  // Keep write failures separate from the queue: the queue must remain usable,
  // but flush() must never mistake a failed IndexedDB transaction for a save.
  let lastWriteError = null;
  let writes = Promise.resolve();
  // Worlds the page added (an import) after the game had listed its saves.
  // The game only reads its world list at boot, and its file sync deletes
  // every stored world it has no folder for (BrowserPersistentStorage
  // .syncDeletedWorlds), so without this an import made while the game runs
  // was deleted again before the reload that would show it.
  let gameListedWorlds = false;
  const addedSinceBoot = new Set();
  // Worlds saved moments ago. The game's file sync deletes stored worlds it has
  // no folder for, and a fresh snapshot lands here a tick before the game
  // writes that folder; never let that window delete the save just made.
  const savedAt = new Map();
  const stats = { saves: 0, filesWritten: 0, bytesWritten: 0, migrated: 0 };

  const requestValue = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
  });

  const transactionDone = (transaction) => new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction aborted"));
    transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed"));
  });

  // ---- the MC-Web server in every server list ----

  // The old laptop server's entry now points players to The Sequel on
  // Minecraft: Horizon Edition. Its name shows in the list even when the
  // server is offline.
  const MCWEB_SERVER_NAME = "Find The Sequel in Minecraft: Horizon Edition";

  // A player-hosted server's address (server/hosting.js on the site).
  const HOSTED_IP = /^s[a-z0-9]{8}\.play\.mcweb$/;

  /**
   * Keeps the site's own entries in servers.dat right:
   * - "play.mcweb" is at the top when it is missing, and is named MCWEB_SERVER_NAME;
   * - the player-hosted servers this account can join (globalThis.mcWebHostedServers,
   *   asked from the site before the game starts) are in the list under their current
   *   names, and ones it can't join any more are taken out. When the site couldn't be
   *   asked (no list), hosted entries are left as they are.
   * Vanilla's ServerList writes one root compound holding the list "servers"; every
   * other entry is kept byte for byte. Runs on every boot. A file in any other shape
   * is left alone.
   */
  function addMcWebServer() {
    try {
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      const nbtString = (value) => {
        const bytes = encoder.encode(value);
        return [bytes.length >> 8, bytes.length & 0xff, ...bytes];
      };
      // (Java reads NBT strings as "modified UTF-8", which has no 4-byte characters)
      const plain = (name) => String(name || "").replace(/[^\u0020-\ud7ff\ue000-\ufffd]/g, "").trim().slice(0, 40) || "Server";
      const entry = (name, ip) => [8, ...nbtString("name"), ...nbtString(name), 8, ...nbtString("ip"), ...nbtString(ip), 0];
      const hosted = Array.isArray(globalThis.mcWebHostedServers)
        ? new Map(globalThis.mcWebHostedServers.filter((h) => HOSTED_IP.test(h?.host)).map((h) => [h.host, plain(h.name)])) : null;
      const head = [10, 0, 0, 9, ...nbtString("servers")];
      const stored = files.get("servers.dat");
      const old = stored ? base64ToBytes(stored) : new Uint8Array(0);
      const entries = []; // each one's bytes, in order
      let tail = Uint8Array.of(0); // what follows the list: the root compound's end
      let changed = old.length === 0;
      let main = false;
      const kept = new Set();
      if (old.length) {
        const at = head.length + 5;
        if (old.length < at + 1 || head.some((byte, i) => old[i] !== byte)) return;
        const view = new DataView(old.buffer, old.byteOffset, old.byteLength);
        const type = old[head.length];
        const count = view.getInt32(head.length + 1);
        if (!(type === 10 || (type === 0 && count === 0)) || count < 0) return;

        // Walk the list's compounds: where each one's "name" string sits, and its ip.
        let p = at;
        const u16 = () => { const v = view.getUint16(p); p += 2; return v; };
        const i32 = () => { const v = view.getInt32(p); p += 4; return v; };
        const skip = (tag) => {
          switch (tag) {
            case 1: p += 1; break;
            case 2: p += 2; break;
            case 3: case 5: p += 4; break;
            case 4: case 6: p += 8; break;
            case 7: { const n = i32(); p += n; break; }
            case 8: { const n = u16(); p += n; break; }
            case 9: { const t = old[p++]; const n = i32(); for (let k = 0; k < n; k++) skip(t); break; }
            case 10: for (;;) { const t = old[p++]; if (t === 0) break; const n = u16(); p += n; skip(t); } break;
            case 11: { const n = i32(); p += 4 * n; break; }
            case 12: { const n = i32(); p += 8 * n; break; }
            default: throw new Error(`unknown NBT tag ${tag}`);
          }
          if (p > old.length) throw new Error("servers.dat ends early");
        };
        for (let k = 0; k < count; k++) {
          const from = p;
          let name = null;
          let ip = null;
          for (;;) {
            const t = old[p++];
            if (t === 0) break;
            const key = decoder.decode(old.subarray(p + 2, p + 2 + view.getUint16(p)));
            p += 2 + view.getUint16(p);
            if (t === 8 && (key === "name" || key === "ip")) {
              const start = p;
              const text = decoder.decode(old.subarray(p + 2, p + 2 + view.getUint16(p)));
              p += 2 + view.getUint16(p);
              if (key === "name") name = { start, end: p, text };
              else ip = text;
            } else skip(t);
            if (p > old.length) throw new Error("servers.dat ends early");
          }
          let bytes = old.subarray(from, p);
          let want = null;
          if (ip === "play.mcweb") { main = true; want = MCWEB_SERVER_NAME; }
          else if (hosted && HOSTED_IP.test(ip || "")) {
            if (!hosted.has(ip) || kept.has(ip)) { changed = true; continue; }
            kept.add(ip);
            want = hosted.get(ip);
          }
          if (want !== null && name && name.text !== want) {
            bytes = Uint8Array.from([...old.subarray(from, name.start), ...nbtString(want), ...old.subarray(name.end, p)]);
            changed = true;
          }
          entries.push(bytes);
        }
        tail = old.subarray(p);
      }
      // What's missing goes at the top: hosted servers, then the MC-Web entry above them.
      const missing = hosted ? [...hosted].filter(([ip]) => !kept.has(ip)).map(([ip, name]) => Uint8Array.from(entry(name, ip))) : [];
      if (missing.length) changed = true;
      entries.unshift(...missing);
      if (!main) { entries.unshift(Uint8Array.from(entry(MCWEB_SERVER_NAME, "play.mcweb"))); changed = true; }
      if (!changed) return;
      const size = head.length + 5 + entries.reduce((n, e) => n + e.length, 0) + tail.length;
      const out = new Uint8Array(size);
      out.set(head);
      out[head.length] = 10;
      new DataView(out.buffer).setInt32(head.length + 1, entries.length);
      let to = head.length + 5;
      for (const bytes of [...entries, tail]) { out.set(bytes, to); to += bytes.length; }
      files.set("servers.dat", bytesToBase64(out));
    } catch (error) {
      console.warn("[mcweb-storage] could not add the MC-Web server to the list", error);
    }
  }

  // ---- GUI Scale 2 by default ----

  // Vanilla's default is Auto (guiScale:0), which picks the biggest scale that fits: on most
  // screens that's 3 or 4, far too big. Once per browser, before the game reads options.txt:
  // a new options.txt starts at 2, and Auto in an existing one becomes 2. A scale the player
  // picked (1-6) is kept. (Horizon does the same with 3: games/horizon/play/page.js GUI_OPTIONS.)
  const GUI_SCALE_MARK = "mcweb.guiScale2";
  function defaultGuiScale() {
    try {
      if (localStorage.getItem(GUI_SCALE_MARK)) return;
      const stored = files.get("options.txt");
      const text = stored ? new TextDecoder().decode(base64ToBytes(stored)) : "";
      let next = text;
      if (!/^guiScale:/m.test(text)) next = text + (text && !text.endsWith("\n") ? "\n" : "") + "guiScale:2\n";
      else next = text.replace(/^guiScale:0\s*$/m, "guiScale:2");
      if (next !== text) files.set("options.txt", bytesToBase64(new TextEncoder().encode(next)));
      localStorage.setItem(GUI_SCALE_MARK, "1");
    } catch (error) {
      console.warn("[mcweb-storage] could not set the default GUI scale", error);
    }
  }

  // ---- bytes ----

  function bytesToBase64(bytes) {
    if (typeof bytes.toBase64 === "function") return bytes.toBase64();
    let out = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(out);
  }

  function base64ToBytes(text) {
    if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(text);
    const binary = atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  function sameBytes(a, b) {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    let i = 0;
    if (a.byteOffset % 4 === 0 && b.byteOffset % 4 === 0) {
      const words = a.length >>> 2;
      const a32 = new Uint32Array(a.buffer, a.byteOffset, words);
      const b32 = new Uint32Array(b.buffer, b.byteOffset, words);
      for (; i < words; i++) if (a32[i] !== b32[i]) return false;
      i = words << 2;
    }
    for (; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  async function transform(bytes, stream) {
    const piped = new Blob([bytes]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(piped).arrayBuffer());
  }
  const canCompress = typeof CompressionStream === "function" && typeof DecompressionStream === "function";

  /** The stored form of a file: deflate-raw when that saves at least 3%. */
  async function pack(bytes) {
    if (canCompress && bytes.length >= 256) {
      try {
        const packed = await transform(bytes, new CompressionStream("deflate-raw"));
        if (packed.length < bytes.length * 0.97) return { enc: "deflate-raw", data: packed };
      } catch { /* fall back to storing it as it is */ }
    }
    return { enc: "raw", data: bytes.byteOffset || bytes.byteLength !== bytes.buffer.byteLength ? bytes.slice() : bytes };
  }

  async function unpack(row) {
    const data = row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data);
    if (row.enc === "deflate-raw") return transform(data, new DecompressionStream("deflate-raw"));
    if (row.enc === "raw") return data;
    throw new Error(`unknown stored encoding ${row.enc}`);
  }

  // ---- region files ----

  /** Region, entity and POI files: 4 KiB sectors behind an 8 KiB header. */
  function isRegionPath(path) {
    return path.endsWith(".mca") && isBulkWorldPath(path);
  }

  /** The chunks of a region file, or null if it does not parse cleanly. */
  function regionChunks(src) {
    if (src.length < 8192) return null;
    const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
    const chunks = [];
    for (let index = 0; index < 1024; index++) {
      const location = view.getUint32(index * 4);
      if (location === 0) continue;
      const offset = location >>> 8;
      const count = location & 0xff;
      const start = offset * 4096;
      if (offset < 2 || count === 0 || start + 5 > src.length) return null;
      const length = view.getUint32(start);
      const size = 4 + length;
      if (length < 1 || size > count * 4096 || start + size > src.length) return null;
      chunks.push({ index, start, size });
    }
    return chunks;
  }

  /**
   * The same region with its chunks packed into consecutive sectors, in chunk
   * order, dropping sectors Minecraft abandoned when chunks moved or shrank.
   * Every chunk's bytes are checked against the original afterwards; null
   * means "store the original".
   */
  function compactRegion(src) {
    const chunks = regionChunks(src);
    if (!chunks) return null;
    let sectors = 2;
    for (const chunk of chunks) sectors += Math.ceil(chunk.size / 4096);
    const out = new Uint8Array(sectors * 4096);
    out.set(src.subarray(4096, 8192), 4096); // timestamps
    const view = new DataView(out.buffer);
    let at = 2;
    for (const chunk of chunks) {
      const used = Math.ceil(chunk.size / 4096);
      out.set(src.subarray(chunk.start, chunk.start + chunk.size), at * 4096);
      view.setUint32(chunk.index * 4, (at << 8) | used);
      at += used;
    }
    const check = regionChunks(out);
    if (!check || check.length !== chunks.length) return null;
    for (let i = 0; i < chunks.length; i++) {
      const a = chunks[i];
      const b = check[i];
      if (a.index !== b.index || a.size !== b.size
          || !sameBytes(src.subarray(a.start, a.start + a.size), out.subarray(b.start, b.start + b.size))) return null;
    }
    if (!sameBytes(src.subarray(4096, 8192), out.subarray(4096, 8192))) return null;
    return out;
  }

  /** A file as the store keeps it: region files compacted when that is safe. */
  function canonical(path, bytes) {
    if (!isRegionPath(path)) return bytes;
    return compactRegion(bytes) || bytes;
  }

  // ---- loading ----

  function openDatabase(name, version, upgrade) {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => upgrade(request.result);
    return requestValue(request).then((db) => {
      // Never hold up a newer page that needs to upgrade the schema.
      db.onversionchange = () => db.close();
      return db;
    });
  }

  const readyPromise = (async () => {
    if (!available) return false;
    try {
      database = await openDatabase(DB_NAME, DB_VERSION, (db) => {
        if (!db.objectStoreNames.contains(FILE_STORE)) db.createObjectStore(FILE_STORE, { keyPath: "path" });
        if (!db.objectStoreNames.contains(WORLD_STORE)) db.createObjectStore(WORLD_STORE, { keyPath: "levelId" });
      });
      worldDatabase = await openDatabase(WORLD_DB_NAME, WORLD_DB_VERSION, (db) => {
        if (!db.objectStoreNames.contains(WORLD_FILE_STORE)) {
          db.createObjectStore(WORLD_FILE_STORE, { keyPath: ["levelId", "path"] });
        }
      });
      const transaction = database.transaction([FILE_STORE, WORLD_STORE], "readonly");
      // Install completion handlers before awaiting either request. IndexedDB
      // may complete a read-only transaction in the same task as the final
      // request; attaching oncomplete afterwards can leave boot waiting forever.
      const done = transactionDone(transaction);
      const fileRows = await requestValue(transaction.objectStore(FILE_STORE).getAll());
      const legacyWorldRows = await requestValue(transaction.objectStore(WORLD_STORE).getAll());
      await done;
      const worldTransaction = worldDatabase.transaction(WORLD_FILE_STORE, "readonly");
      const worldDone = transactionDone(worldTransaction);
      const worldFileRows = await requestValue(worldTransaction.objectStore(WORLD_FILE_STORE).getAll());
      await worldDone;

      for (const row of fileRows || []) {
        if (validPath(row?.path) && typeof row?.data === "string") {
          files.set(row.path, row.data);
        }
      }
      addMcWebServer();
      defaultGuiScale();
      // New-format worlds first, then old-format rows replace them (see above).
      const unpacked = await Promise.all((worldFileRows || []).map(async (row) => {
        if (!validLevelId(row?.levelId) || !validPath(row?.path)) return null;
        try {
          return [row.levelId, row.path, await unpack(row)];
        } catch (error) {
          lastError = `unreadable saved file ${row.levelId}/${row.path}: ${error?.message || error}`;
          return null;
        }
      }));
      for (const entry of unpacked) {
        if (!entry) continue;
        const [levelId, path, bytes] = entry;
        if (!worlds.has(levelId)) worlds.set(levelId, new Map());
        worlds.get(levelId).set(path, bytes);
      }
      for (const levelId of worlds.keys()) complete.add(levelId);
      for (const row of legacyWorldRows || []) {
        if (!validLevelId(row?.levelId) || typeof row?.json !== "string") continue;
        const restored = legacyFiles(row.json);
        if (!restored) {
          lastError = `invalid saved world ${row.levelId}`;
          continue;
        }
        worlds.set(row.levelId, restored);
        complete.delete(row.levelId);
        legacyRows.add(row.levelId);
      }
      console.log(`[mcweb-storage] restored ${files.size} files and ${worlds.size} worlds`
        + (legacyRows.size ? ` (${legacyRows.size} to move to the compact format)` : ""));
      return true;
    } catch (error) {
      available = false;
      lastError = String(error?.message || error);
      console.warn("[mcweb-storage] IndexedDB unavailable; using tab-local files", error);
      addMcWebServer();
      defaultGuiScale();
      return false;
    }
  })();
  // Move old-format worlds across once the store is up (writes are queued).
  readyPromise.then((ok) => { if (ok) for (const levelId of legacyRows) enqueueWorldWrite(levelId, null); });

  /** An old-format world row as a file map, or null when it is unreadable. */
  function legacyFiles(json) {
    try {
      const snapshot = JSON.parse(json);
      const out = new Map();
      for (const file of Array.isArray(snapshot?.files) ? snapshot.files : []) {
        if (validPath(file?.path) && file.path !== "session.lock" && typeof file?.data === "string") {
          out.set(file.path, base64ToBytes(file.data));
        }
      }
      return out;
    } catch {
      return null;
    }
  }

  function validPath(value) {
    const path = String(value ?? "");
    return path.length > 0 && path.length <= 1024
      && !path.startsWith("/") && !path.includes("\\")
      && !path.includes("\0")
      && path.split("/").every((part) => part && part !== "." && part !== "..");
  }

  function validLevelId(value) {
    const id = String(value ?? "");
    return id.length > 0 && id.length <= 255
      && !id.includes("/") && !id.includes("\\")
      && id !== "." && id !== ".." && !id.includes("\0");
  }

  function enqueue(write) {
    // Attach a catch to keep later writes runnable, but remember the failure so
    // flush() can report it instead of silently allowing Save and Quit to reload.
    writes = writes.then(async () => {
      if (!(await readyPromise) || !database || !worldDatabase) {
        throw new Error(lastError || "IndexedDB is unavailable; data is only in memory");
      }
      await write(database, worldDatabase);
    }).catch((error) => {
      lastWriteError = String(error?.message || error);
      lastError = lastWriteError;
      console.error("[mcweb-storage] persistent write failed", error);
    });
    return writes;
  }

  const levelRange = (levelId) => IDBKeyRange.bound([levelId], [levelId, []]);

  /**
   * Writes a world's files. `changed` lists the paths to write; null writes the
   * whole world, replacing whatever the new store held for it, then reads it
   * back to check it before the old-format row (if any) is deleted.
   */
  function enqueueWorldWrite(levelId, changed) {
    enqueue(async (_db, worldDb) => {
      const current = worlds.get(levelId);
      if (!current) return;
      const full = changed === null || !complete.has(levelId);
      // Taken now: later saves replace map entries, they never edit them.
      const wanted = full ? new Map(current) : new Map(changed.filter((p) => current.has(p)).map((p) => [p, current.get(p)]));
      const rows = [];
      for (const [path, bytes] of wanted) rows.push({ levelId, path, size: bytes.length, ...(await pack(bytes)) });
      const transaction = worldDb.transaction(WORLD_FILE_STORE, "readwrite");
      const done = transactionDone(transaction);
      const store = transaction.objectStore(WORLD_FILE_STORE);
      if (full) store.delete(levelRange(levelId));
      for (const row of rows) store.put(row);
      await done;
      stats.filesWritten += rows.length;
      stats.bytesWritten += rows.reduce((sum, row) => sum + row.data.length, 0);
      if (full) {
        await verifyWorld(worldDb, levelId, wanted);
        complete.add(levelId);
        if (legacyRows.has(levelId)) stats.migrated++;
      }
      if (legacyRows.has(levelId)) await deleteLegacyRow(levelId);
    });
  }

  /** Reads a whole world back from the new store and compares every file. */
  async function verifyWorld(worldDb, levelId, wanted) {
    const transaction = worldDb.transaction(WORLD_FILE_STORE, "readonly");
    const done = transactionDone(transaction);
    const rows = await requestValue(transaction.objectStore(WORLD_FILE_STORE).getAll(levelRange(levelId)));
    await done;
    if (rows.length !== wanted.size) throw new Error(`saved ${levelId} has ${rows.length} files, expected ${wanted.size}`);
    for (const row of rows) {
      if (!sameBytes(await unpack(row), wanted.get(row.path))) throw new Error(`saved ${levelId}/${row.path} did not read back the same`);
    }
  }

  async function deleteLegacyRow(levelId) {
    const transaction = database.transaction(WORLD_STORE, "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore(WORLD_STORE).delete(levelId);
    await done;
    legacyRows.delete(levelId);
  }

  // ---- what the game and the page call ----

  function startupFiles() {
    return JSON.stringify([...files].map(([path, data]) => ({ path, data })));
  }

  /**
   * Paths only. The pack manager needs to know what is installed and how big
   * it is; materialising every base64 payload to answer that would copy the
   * whole resource-pack store on every launcher render.
   */
  function fileNames(prefix = "") {
    const wanted = String(prefix);
    return [...files]
      .filter(([path]) => path.startsWith(wanted))
      // base64 carries 3 bytes per 4 characters, minus the padding.
      .map(([path, data]) => ({
        path,
        bytes: Math.floor((data.length * 3) / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0),
      }));
  }

  function isBulkWorldPath(path) {
    return String(path).split("/").some((part) =>
      part === "region" || part === "entities" || part === "poi");
  }

  /** Metadata needed by Minecraft's world list; bulk chunks restore on open. */
  function startupWorldMetadata() {
    gameListedWorlds = true;
    const restored = [];
    for (const [levelId, map] of worlds) {
      const metadata = [];
      for (const [path, bytes] of map) {
        if (!isBulkWorldPath(path)) metadata.push({ path, data: bytesToBase64(bytes) });
      }
      restored.push({ levelId, files: metadata });
    }
    return JSON.stringify(restored);
  }

  /**
   * One stored file, base64. Pulling a restored tree one entry at a time keeps
   * a 100 MB resource pack from having to exist as a single JSON string on
   * both sides of the Wasm boundary at once.
   */
  function fileData(path) {
    return files.get(String(path ?? "")) || "";
  }

  /**
   * The whole world as the game's JSON snapshot, built when asked for. With
   * metadataOnly (build 24) the chunk files are left out: the page sends those
   * to the server Worker itself as raw bytes (webgpu-host.js startWorld).
   */
  function worldSnapshot(levelIdIn, metadataOnly = false) {
    const levelId = String(levelIdIn ?? "");
    const map = worlds.get(levelId);
    if (!map) return "";
    const files = [];
    for (const [path, bytes] of map) {
      if (!metadataOnly || !isBulkWorldPath(path)) files.push({ path, data: bytesToBase64(bytes) });
    }
    return JSON.stringify({ levelId, files });
  }

  function hasWorld(levelIdIn) {
    return worlds.has(String(levelIdIn ?? ""));
  }

  /** The world's files as bytes, for export (no base64 round trip). */
  function worldFiles(levelIdIn) {
    const map = worlds.get(String(levelIdIn ?? ""));
    return map ? [...map].map(([path, data]) => ({ path, data })) : null;
  }

  /** Total bytes of a world's files. */
  function worldBytes(levelIdIn) {
    let total = 0;
    for (const bytes of worlds.get(String(levelIdIn ?? ""))?.values() || []) total += bytes.length;
    return total;
  }

  function worldIds() {
    return JSON.stringify([...worlds.keys()]);
  }

  function deleteWorld(levelIdIn) {
    const levelId = String(levelIdIn ?? "");
    if (!validLevelId(levelId)) return false;
    // The running game never saw this world, so it cannot be the one deleting it.
    if (addedSinceBoot.has(levelId)) return false;
    if (Date.now() - (savedAt.get(levelId) || 0) < 60_000) return false;
    worlds.delete(levelId);
    complete.delete(levelId);
    enqueue(async (db, worldDb) => {
      const transaction = worldDb.transaction(WORLD_FILE_STORE, "readwrite");
      const done = transactionDone(transaction);
      transaction.objectStore(WORLD_FILE_STORE).delete(levelRange(levelId));
      await done;
      const legacy = db.transaction(WORLD_STORE, "readwrite");
      const legacyDone = transactionDone(legacy);
      legacy.objectStore(WORLD_STORE).delete(levelId);
      await legacyDone;
      legacyRows.delete(levelId);
    });
    return true;
  }

  function storeFiles(json) {
    let rows;
    try {
      rows = JSON.parse(String(json || "[]"));
    } catch (error) {
      lastError = `invalid file batch: ${error?.message || error}`;
      return false;
    }
    if (!Array.isArray(rows)) return false;
    const accepted = [];
    for (const row of rows) {
      if (!validPath(row?.path) || typeof row?.data !== "string") continue;
      files.set(row.path, row.data);
      accepted.push({ path: row.path, data: row.data });
    }
    if (accepted.length > 0) {
      enqueue(async (db) => {
        const transaction = db.transaction(FILE_STORE, "readwrite");
        const done = transactionDone(transaction);
        const store = transaction.objectStore(FILE_STORE);
        for (const row of accepted) store.put(row);
        await done;
      });
    }
    return true;
  }

  function deleteFiles(json) {
    let paths;
    try {
      paths = JSON.parse(String(json || "[]"));
    } catch (error) {
      lastError = `invalid delete batch: ${error?.message || error}`;
      return false;
    }
    if (!Array.isArray(paths)) return false;
    const accepted = paths.map(String).filter(validPath);
    for (const path of accepted) files.delete(path);
    if (accepted.length > 0) {
      enqueue(async (db) => {
        const transaction = db.transaction(FILE_STORE, "readwrite");
        const done = transactionDone(transaction);
        const store = transaction.objectStore(FILE_STORE);
        for (const path of accepted) store.delete(path);
        await done;
      });
    }
    return true;
  }

  /**
   * Merge rather than replace: an early metadata-only snapshot must not erase
   * region files from the previous complete save before the new exit snapshot.
   * Only files whose bytes differ from the stored copy are written.
   */
  function storeWorldSnapshot(json) {
    let incoming;
    try {
      incoming = JSON.parse(String(json || ""));
    } catch (error) {
      lastError = `invalid world snapshot: ${error?.message || error}`;
      return false;
    }
    const levelId = String(incoming?.levelId ?? "");
    if (!validLevelId(levelId) || !Array.isArray(incoming?.files)) return false;

    const decoded = [];
    for (const file of incoming.files) {
      if (!validPath(file?.path) || file.path === "session.lock" || typeof file?.data !== "string") continue;
      let bytes;
      try {
        bytes = base64ToBytes(file.data);
      } catch {
        lastError = `invalid world snapshot: ${file.path} is not base64`;
        return false;
      }
      decoded.push([file.path, canonical(file.path, bytes)]);
    }
    return mergeWorldFiles(levelId, decoded);
  }

  /**
   * Build 24: a snapshot the Worker sent as raw file entries ({path, data}
   * with data a Uint8Array): the same merge as storeWorldSnapshot without the
   * JSON parse and Base64 decode.
   */
  function storeWorldFiles(levelIdIn, files) {
    const levelId = String(levelIdIn ?? "");
    if (!validLevelId(levelId) || !Array.isArray(files)) return false;
    const decoded = [];
    for (const file of files) {
      if (!validPath(file?.path) || file.path === "session.lock" || !(file?.data instanceof Uint8Array)) continue;
      decoded.push([file.path, canonical(file.path, file.data)]);
    }
    return mergeWorldFiles(levelId, decoded);
  }

  function mergeWorldFiles(levelId, decoded) {
    const map = new Map(worlds.get(levelId) || []);
    const changed = [];
    for (const [path, bytes] of decoded) {
      if (!sameBytes(map.get(path), bytes)) {
        map.set(path, bytes);
        changed.push(path);
      }
    }
    worlds.set(levelId, map);
    savedAt.set(levelId, Date.now());
    stats.saves++;
    if (changed.length || !complete.has(levelId)) enqueueWorldWrite(levelId, changed);
    return true;
  }

  /** A world the page imports; kept even if a running game has not seen it yet. */
  function storeImportedWorld(json) {
    if (!storeWorldSnapshot(json)) return false;
    if (gameListedWorlds) addedSinceBoot.add(String(JSON.parse(String(json)).levelId));
    return true;
  }

  /** How much the worlds take in IndexedDB versus their plain size. */
  async function worldStorageReport() {
    if (!(await readyPromise) || !worldDatabase) return null;
    await writes;
    const transaction = worldDatabase.transaction(WORLD_FILE_STORE, "readonly");
    const done = transactionDone(transaction);
    const rows = await requestValue(transaction.objectStore(WORLD_FILE_STORE).getAll());
    await done;
    const report = {};
    for (const row of rows) {
      const entry = (report[row.levelId] ||= { files: 0, bytes: 0, stored: 0 });
      entry.files++;
      entry.bytes += row.size || 0;
      entry.stored += row.data?.byteLength || 0;
    }
    return report;
  }

  return {
    ready: () => readyPromise,
    flush: async () => {
      const ready = await readyPromise;
      await writes;
      if (!ready || !database) {
        throw new Error(lastError || "IndexedDB is unavailable; world data cannot be saved persistently");
      }
      if (lastWriteError) {
        throw new Error(`A persistent write failed: ${lastWriteError}`);
      }
      return true;
    },
    startupFiles,
    fileNames,
    fileData,
    startupWorldMetadata,
    worldSnapshot,
    hasWorld,
    worldFiles,
    worldBytes,
    worldIds,
    deleteWorld,
    storeFiles,
    deleteFiles,
    storeWorldSnapshot,
    storeWorldFiles,
    storeImportedWorld,
    worldStorageReport,
    info: () => ({
      available,
      ready: database !== null,
      files: files.size,
      worlds: worlds.size,
      lastError,
      lastWriteError,
      ...stats,
    }),
    _internal: { compactRegion, regionChunks, sameBytes, bytesToBase64, base64ToBytes },
  };
})();
