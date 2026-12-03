"use strict";

// Reads an MC-Web game file (tools/game-file.mjs) in the browser, so a device
// with no local server (a Chromebook) can install the game from a file the
// player built on their PC. Every entry is size- and SHA-256-checked before it
// is handed on; nothing is uploaded anywhere.
globalThis.mcWebGameFile = (() => {
  const MAGIC = "MCWEBGF1";
  const MAX_HEADER_BYTES = 4 * 1024 * 1024;
  const MAX_ENTRIES = 20000;
  const RUNTIME_LIMITS = Object.freeze({
    "minecraft-client.js": 2 * 1024 * 1024,
    "minecraft-client.js.wasm": 220 * 1024 * 1024,
  });
  const MAX_AUDIO_FILE_BYTES = 64 * 1024 * 1024;
  const MAX_AUDIO_TOTAL_BYTES = 1024 * 1024 * 1024;
  const AUDIO_PATH = /^minecraft\/(?:sounds\.json|sounds\/[a-z0-9_./-]+\.ogg)$/;
  const SHA256 = /^[0-9a-f]{64}$/;

  function byteReader(stream) {
    const reader = stream.getReader();
    let chunk = new Uint8Array(0);
    let offset = 0;
    async function fill() {
      const { value, done } = await reader.read();
      if (done) return false;
      chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      offset = 0;
      return true;
    }
    return {
      async read(length) {
        const target = new Uint8Array(length);
        let filled = 0;
        while (filled < length) {
          if (offset >= chunk.length && !(await fill())) throw new Error("the game file is incomplete");
          const count = Math.min(length - filled, chunk.length - offset);
          target.set(chunk.subarray(offset, offset + count), filled);
          offset += count;
          filled += count;
        }
        return target;
      },
      async atEnd() {
        while (offset >= chunk.length) if (!(await fill())) return true;
        return false;
      },
      cancel: () => reader.cancel().catch(() => {}),
    };
  }

  async function sha256(bytes) {
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (value) => value.toString(16).padStart(2, "0")).join("");
  }

  function validEntry(entry, runtime) {
    if (!entry || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || !SHA256.test(String(entry.sha256))) return false;
    if (entry.area === "runtime") {
      const known = runtime.files.find((file) => file.name === entry.path);
      return Boolean(RUNTIME_LIMITS[entry.path]) && entry.bytes > 0 && entry.bytes <= RUNTIME_LIMITS[entry.path]
        && known?.bytes === entry.bytes && known.sha256.toLowerCase() === entry.sha256;
    }
    return entry.area === "audio" && AUDIO_PATH.test(String(entry.path)) && !entry.path.includes("..")
      && !entry.path.includes("//") && entry.bytes <= MAX_AUDIO_FILE_BYTES;
  }

  function validHeader(header) {
    const runtime = header?.runtime;
    if (header?.format !== 1 || runtime?.version !== 1 || !Array.isArray(runtime.files)
        || runtime.files.length !== 2 || !Array.isArray(header.entries)
        || header.entries.length < 2 || header.entries.length > MAX_ENTRIES) return false;
    if (!runtime.files.every((file) => RUNTIME_LIMITS[file?.name] && SHA256.test(String(file.sha256)))) return false;
    if (!header.entries.every((entry) => validEntry(entry, runtime))) return false;
    const paths = new Set(header.entries.map((entry) => `${entry.area}:${entry.path}`));
    const runtimeEntries = header.entries.filter((entry) => entry.area === "runtime");
    const audioBytes = header.entries.filter((entry) => entry.area === "audio")
      .reduce((sum, entry) => sum + entry.bytes, 0);
    return paths.size === header.entries.length && runtimeEntries.length === 2 && audioBytes <= MAX_AUDIO_TOTAL_BYTES;
  }

  /**
   * Streams `file` (a Blob) and calls `onEntry(entry, bytes)` for each verified
   * entry, in file order. Resolves with the header once the whole file has been
   * read and nothing trails the last entry.
   */
  async function read(file, { onHeader, onEntry, onProgress } = {}) {
    if (typeof DecompressionStream !== "function") throw new Error("this browser cannot unpack game files");
    let readBytes = 0;
    const counted = file.stream().pipeThrough(new TransformStream({
      transform(chunk, controller) {
        readBytes += chunk.byteLength;
        onProgress?.(readBytes, file.size);
        controller.enqueue(chunk);
      },
    }));
    const input = byteReader(counted.pipeThrough(new DecompressionStream("gzip")));
    try {
      let magic;
      try {
        magic = new TextDecoder("latin1").decode(await input.read(MAGIC.length));
      } catch {
        throw new Error("this is not an MC-Web game file");
      }
      if (magic !== MAGIC) throw new Error("this is not an MC-Web game file");
      const length = new DataView((await input.read(4)).buffer).getUint32(0, true);
      if (length < 2 || length > MAX_HEADER_BYTES) throw new Error("the game file header is invalid");
      let header;
      try {
        header = JSON.parse(new TextDecoder().decode(await input.read(length)));
      } catch {
        throw new Error("the game file header is invalid");
      }
      if (!validHeader(header)) throw new Error("the game file header is invalid");
      await onHeader?.(header);
      // Hashing and storing run alongside reading the next entries: with
      // ~4900 small sound files, waiting for each Cache Storage write before
      // reading on made the import several times slower than the disk.
      const inFlight = [];
      const settle = async () => inFlight.shift()();
      for (const entry of header.entries) {
        const bytes = await input.read(entry.bytes);
        const work = (async () => {
          if (await sha256(bytes) !== entry.sha256) throw new Error(`${entry.path} failed its hash check`);
          await onEntry?.(entry, bytes);
        })();
        work.catch(() => {});
        inFlight.push(() => work);
        if (inFlight.length >= 12) await settle();
      }
      while (inFlight.length) await settle();
      if (!(await input.atEnd())) throw new Error("the game file has unexpected data at the end");
      return header;
    } finally {
      input.cancel();
    }
  }

  return Object.freeze({ read, validHeader });
})();
