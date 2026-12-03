// The resources table: every read-only file the game reads at start, in shared memory,
// so each game thread answers OPEN / STAT / PREAD / FSTAT / CLOSE for them itself
// (hzweb-imports.js `io`) instead of queueing behind the one I/O worker. A cold start
// made about 400,000 such calls; through io-worker.js they took most of a minute.
//
// What it holds: the resources pack's files and folders (/horizon/resources/**, from
// /horizon/resources.idx, which the game page's install-worker.js writes) and the links
// into it (io-worker.js `OP.LINK`, /horizon/links.json): path -> where the bytes are in
// /horizon/resources.pack. page.js builds it before the game starts; afterwards only the
// I/O worker changes it (links added and removed), so it has one writer. A path it does
// not hold (or holds as removed) goes to the I/O worker as before, which stays the
// authority: a hit here is always right, a miss is only slower.
//
// Layout, one SharedArrayBuffer:
//   header  i32[0] entries used, [1] entry capacity, [2] path bytes used, [3] slots (a power
//           of two); f64[2] the pack's mtime
//   slots   i32 per slot: entry index + 1 (0 empty), open addressing on the path's hash
//   entries f64 at, f64 size, i32 path offset, i32 path length, i32 kind (1 file, 2 folder,
//           0 removed), i32 pad: 32 bytes each
//   paths   the paths' UTF-8 bytes
const HEADER = 32;
const ENTRY = 32;

export const FD_BASE = 0x40000000; // a table fd: FD_BASE + entry index (no state to close)

export function create(capacity = 1 << 17, pathBytes = 24 << 20) {
  let slots = 1;
  while (slots < capacity * 2) slots <<= 1;
  const sab = new SharedArrayBuffer(HEADER + slots * 4 + capacity * ENTRY + pathBytes);
  const t = view(sab);
  t.head[1] = capacity;
  t.head[3] = slots;
  t.layout();
  return t;
}

export function view(sab) {
  const head = new Int32Array(sab, 0, 8);
  const t = { sab, head, headF64: new Float64Array(sab, 0, 4) };
  t.layout = () => {
    const n = head[3];
    const cap = head[1];
    const slotsAt = HEADER;
    const entriesAt = slotsAt + n * 4;
    const pathsAt = entriesAt + cap * ENTRY;
    t.slots = new Int32Array(sab, slotsAt, n);
    t.f64 = new Float64Array(sab, entriesAt, cap * (ENTRY / 8));
    t.i32 = new Int32Array(sab, entriesAt, cap * (ENTRY / 4));
    t.paths = new Uint8Array(sab, pathsAt);
    t.mask = n - 1;
  };
  if (head[3]) t.layout();
  return t;
}

/** FNV-1a over `bytes[from, from + len)`. */
function hash(bytes, from, len) {
  let h = 0x811c9dc5;
  for (let i = from; i < from + len; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return h >>> 0;
}

/**
 * The live entry for the path in `bytes[from, from + len)`, or -1. Safe from any thread
 * while the I/O worker writes: an entry is published (its slot set) after it is filled.
 */
export function find(t, bytes, from, len) {
  let i = hash(bytes, from, len) & t.mask;
  for (;;) {
    const e = Atomics.load(t.slots, i) - 1;
    if (e < 0) return -1;
    const b = e * (ENTRY / 4);
    if (t.i32[b + 5] === len && Atomics.load(t.i32, b + 6) !== 0) {
      const at = t.i32[b + 4];
      let same = true;
      for (let k = 0; k < len; k++) {
        if (t.paths[at + k] !== bytes[from + k]) {
          same = false;
          break;
        }
      }
      if (same) return e;
    }
    i = (i + 1) & t.mask;
  }
}

const enc = new TextEncoder();

/** Adds a path (`kind` 1 file, 2 folder); false when the table is full. The writer only. */
export function add(t, path, kind, at = 0, size = 0) {
  const bytes = enc.encode(path);
  const live = find(t, bytes, 0, bytes.length);
  if (live >= 0) {
    const b = live * (ENTRY / 8);
    if (t.f64[b] === at && t.f64[b + 1] === size && t.i32[live * (ENTRY / 4) + 6] === kind) return true;
    remove(t, path);
  }
  const e = t.head[0];
  if (e >= t.head[1] || t.head[2] + bytes.length > t.paths.length || (e + 1) * 2 > t.slots.length) return false;
  t.paths.set(bytes, t.head[2]);
  const b8 = e * (ENTRY / 8);
  const b4 = e * (ENTRY / 4);
  t.f64[b8] = at;
  t.f64[b8 + 1] = size;
  t.i32[b4 + 4] = t.head[2];
  t.i32[b4 + 5] = bytes.length;
  Atomics.store(t.i32, b4 + 6, kind);
  t.head[2] += bytes.length;
  t.head[0] = e + 1;
  let i = hash(bytes, 0, bytes.length) & t.mask;
  while (t.slots[i] !== 0) i = (i + 1) & t.mask;
  Atomics.store(t.slots, i, e + 1);
  return true;
}

/** Marks the path removed (its slot stays, for probing). The writer only. */
export function remove(t, path) {
  const bytes = enc.encode(path);
  const e = find(t, bytes, 0, bytes.length);
  if (e >= 0) Atomics.store(t.i32, e * (ENTRY / 4) + 6, 0);
}

/** Entry `e`'s { at, size, kind } (kind 0 once removed; its bytes stay readable). */
export function entry(t, e) {
  const b8 = e * (ENTRY / 8);
  return { at: t.f64[b8], size: t.f64[b8 + 1], kind: Atomics.load(t.i32, e * (ENTRY / 4) + 6) };
}

export const mtime = (t) => t.headF64[2];

const ROOT = "/horizon/resources";

/**
 * The table for a pack's index `idx` (resources.idx: { files: [[path, at, size]], dirs: [path] },
 * paths relative to /horizon/resources), the pack's mtime, and the saved links
 * ([[path, at, size]], already checked to be for this pack). `missed(rel, at, size)` hears each
 * of the pack's files the table had no room for.
 */
export function fromIndex(idx, packMtime, links = [], missed = null) {
  const files = idx.files.length + links.length;
  const t = create(Math.max(1 << 16, (files + (idx.dirs?.length || 0)) * 2 + 4096));
  t.headF64[2] = packMtime;
  const dirs = new Set([""]);
  const dirOf = (rel) => {
    while (rel && !dirs.has(rel)) {
      dirs.add(rel);
      const cut = rel.lastIndexOf("/");
      rel = cut < 0 ? "" : rel.slice(0, cut);
    }
  };
  for (const rel of idx.dirs || []) dirOf(rel);
  for (const [rel, at, size] of idx.files) {
    const cut = rel.lastIndexOf("/");
    dirOf(cut < 0 ? "" : rel.slice(0, cut));
    if (!add(t, `${ROOT}/${rel}`, 1, at, size)) missed?.(rel, at, size);
  }
  for (const rel of dirs) add(t, rel ? `${ROOT}/${rel}` : ROOT, 2);
  for (const [path, at, size] of links) add(t, path, 1, at, size);
  return t;
}

/**
 * The pack's folders as the I/O worker's READDIR answers them: relative path ("" for
 * /horizon/resources itself) -> the UTF-8 bytes of `<kind><name>\0` for each entry (kind "f"
 * or "d"), in the index's order. One string per folder, not a Map per folder of ~86,000
 * names in all.
 */
export function listings(idx) {
  const dirs = new Map([["", new Map()]]);
  const dirOf = (rel) => {
    let d = dirs.get(rel);
    if (!d) {
      const cut = rel.lastIndexOf("/");
      dirOf(cut < 0 ? "" : rel.slice(0, cut)).set(rel.slice(cut + 1), "d");
      dirs.set(rel, (d = new Map()));
    }
    return d;
  };
  for (const rel of idx.dirs || []) dirOf(rel);
  for (const [rel] of idx.files) {
    const cut = rel.lastIndexOf("/");
    dirOf(cut < 0 ? "" : rel.slice(0, cut)).set(rel.slice(cut + 1), "f");
  }
  const out = new Map();
  for (const [rel, kids] of dirs) {
    let list = "";
    for (const [name, kind] of kids) list += kind + name + "\0";
    out.set(rel, enc.encode(list));
  }
  return out;
}

/** The live file entry at `path` as { at, size }, or null (a folder, removed, or not held). */
export function fileAt(t, path) {
  const bytes = enc.encode(path);
  const e = find(t, bytes, 0, bytes.length);
  if (e < 0) return null;
  const { at, size, kind } = entry(t, e);
  return kind === 1 ? { at, size } : null;
}

/**
 * Builds the table from OPFS: the pack's index and the saved links (when they are for this
 * pack). null without a pack (an older install: every call goes to the I/O worker).
 * (The I/O worker builds it, io-worker.js `loadPack`, reading the index once for both; this is
 * page.js's fallback.)
 */
export async function build() {
  try {
    const horizon = await (await navigator.storage.getDirectory()).getDirectoryHandle("horizon");
    const idx = JSON.parse(await (await (await horizon.getFileHandle("resources.idx")).getFile()).text());
    const packFile = await (await horizon.getFileHandle("resources.pack")).getFile();
    let links = [];
    try {
      const saved = JSON.parse(await (await (await horizon.getFileHandle("links.json")).getFile()).text());
      if (saved.pack === packFile.lastModified) links = saved.links;
    } catch {}
    return fromIndex(idx, packFile.lastModified, links).sab;
  } catch (e) {
    if (e?.name !== "NotFoundError") console.warn("resources table", e);
    return null;
  }
}
