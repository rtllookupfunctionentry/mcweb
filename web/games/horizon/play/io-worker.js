// The I/O worker: files in the Origin Private File System and TCP streams over the
// relay's WebSockets, for every game thread. Each thread has a channel (a small
// SharedArrayBuffer) that it fills and then blocks on (hzweb-imports.js `io`); this
// worker serves channels concurrently and reads arguments straight from the game's
// shared memory.
//
// Channel: i32[0] state (0 idle, 1 request, 2 reply), i32[1] op, i32[2] args pointer
// (eight u64), i32[3] out pointer, i32[4] out capacity, f64[3] the result.
// Operations and errors match web/std/overlay/std/src/sys/hzweb.rs.
import * as fastfs from "./fastfs.js";

const OP = {
  OPEN: 1, CLOSE: 2, PREAD: 3, PWRITE: 4, TRUNCATE: 6, FLUSH: 7, STAT: 8, MKDIR: 9,
  RMDIR: 10, UNLINK: 11, RENAME: 12, READDIR: 13, FSTAT: 14, LINK: 15,
  CONNECT: 20, RECV: 21, SEND: 22, SHUTDOWN: 23, CLOSE_SOCKET: 24,
  LISTEN: 30, ACCEPT: 31, CLOSE_LISTENER: 32,
};
const F = { READ: 1, WRITE: 2, APPEND: 4, TRUNCATE: 8, CREATE: 16, CREATE_NEW: 32 };
const E = {
  NOT_FOUND: 1, PERMISSION_DENIED: 2, ALREADY_EXISTS: 3, WOULD_BLOCK: 4, TIMED_OUT: 5,
  INVALID_INPUT: 6, NOT_A_DIRECTORY: 7, IS_A_DIRECTORY: 8, DIRECTORY_NOT_EMPTY: 9,
  CONNECTION_REFUSED: 10, CONNECTION_RESET: 11, BROKEN_PIPE: 12, UNSUPPORTED: 13,
  STORAGE_FULL: 15, NOT_CONNECTED: 16, HOST_UNREACHABLE: 17,
};
const U64_MAX = 0xffffffffffffffffn;

class Fail extends Error {
  constructor(code) {
    super(`errno ${code}`);
    this.code = code;
  }
}
const fail = (code) => {
  throw new Fail(code);
};

let memory = null;
let relay = "";
const waiting = []; // channels that arrived before the memory
const enc = new TextEncoder();
const dec = new TextDecoder();

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === "memory") {
    memory = m.memory;
    relay = m.relay || relay;
    if (m.table) table = fastfs.view(m.table);
    while (waiting.length) serve(waiting.shift());
  } else if (m.type === "table") {
    // page.js, before the game starts: the resources table, built here (`loadPack`).
    packed().then(
      () => m.port.postMessage({ table: table?.sab ?? null }),
      () => m.port.postMessage({ table: null }),
    );
  } else if (m.type === "channel") {
    if (memory) serve(m.channel);
    else waiting.push(m.channel);
  } else if (m.type === "put-files") {
    // page.js: files the player picked (an Open ... Folder button) or dropped on the page.
    putFiles(m.dir, Array.from(m.files || [])).then(
      () => self.postMessage({ type: "put-files-done", dir: m.dir, count: (m.files || []).length }),
      (error) => self.postMessage({ type: "put-files-done", dir: m.dir, error: String(error?.message || error) }),
    );
  } else if (typeof m.type === "string" && m.type.startsWith("fr-")) {
    fromFriends(m);
  }
};

const u8 = () => new Uint8Array(memory.buffer);
const text = (p, n) => dec.decode(u8().slice(p, p + n));

async function serve(sab) {
  const ch = new Int32Array(sab);
  const f64 = new Float64Array(sab);
  for (;;) {
    const w = Atomics.waitAsync(ch, 0, 0);
    if (w.async) await w.value;
    if (Atomics.load(ch, 0) !== 1) continue;
    let result;
    try {
      const args = Array.from(new BigUint64Array(memory.buffer, ch[2] >>> 0, 8));
      result = await handle(ch[1], args, ch[3] >>> 0, ch[4] >>> 0);
    } catch (err) {
      result = -errno(err);
      // (a missing file is an answer, not a problem: the game asks for many)
      if (result === -14) console.warn("io", ch[1], err);
    }
    f64[3] = Number(result);
    Atomics.store(ch, 0, 2);
    Atomics.notify(ch, 0);
  }
}

function errno(err) {
  if (err instanceof Fail) return err.code;
  switch (err && err.name) {
    case "NotFoundError": return E.NOT_FOUND;
    case "TypeMismatchError": return E.NOT_A_DIRECTORY;
    case "InvalidModificationError": return E.DIRECTORY_NOT_EMPTY;
    case "NoModificationAllowedError": return E.PERMISSION_DENIED;
    case "NotAllowedError": return E.PERMISSION_DENIED;
    case "QuotaExceededError": return E.STORAGE_FULL;
    case "TypeError": return E.INVALID_INPUT;
    default: return 14; // Other
  }
}

// --- Files ---

let rootDir = null;
const root = async () => (rootDir ??= await navigator.storage.getDirectory());

function split(path) {
  return path.split("/").filter((p) => p && p !== ".");
}

// --- Folders ---
// Each folder's handle and, once asked, its real entries (links are apart: linkKids).
// The game asks after thousands of paths that are not there (a texture's .mcmeta, a
// pack's optional files) in its resource overlay, /horizon/game/.horizon-cache/
// resourcepacks/<id>, ~13 folders deep: walking OPFS for each took 2-9 ms, every one on
// this worker, ~15 s of each start. This worker is the only writer while the game runs
// (page.js writes before it starts), and each change it makes goes through `noteKid`.
const folders = new Map(); // normalized path -> { handle, kids: Map<name, "f" | "d"> | null, gen }

/** [parent, name] of a normalized path. */
function parentOf(path) {
  const cut = path.lastIndexOf("/");
  return [cut <= 0 ? "/" : path.slice(0, cut), path.slice(cut + 1)];
}

/** The folder at normalized `path`; fails NOT_FOUND / NOT_A_DIRECTORY. */
async function folder(path) {
  const known = folders.get(path);
  if (known) return known;
  let handle;
  if (path === "/") handle = await root();
  else {
    const [up, name] = parentOf(path);
    const parent = await folder(up);
    const kind = (await kidsOf(parent)).get(name);
    if (kind === undefined) fail(E.NOT_FOUND);
    if (kind !== "d") fail(E.NOT_A_DIRECTORY);
    handle = await parent.handle.getDirectoryHandle(name);
  }
  // (another request may have added it while this one waited)
  if (!folders.has(path)) folders.set(path, { handle, kids: null, gen: 0 });
  return folders.get(path);
}

/** A folder's real entries, listed once. */
async function kidsOf(f) {
  while (!f.kids) {
    const gen = f.gen;
    const kids = new Map();
    for await (const [name, h] of f.handle.entries()) kids.set(name, h.kind === "directory" ? "d" : "f");
    // A change made while listing may or may not be in it: list again.
    if (f.gen === gen && !f.kids) f.kids = kids;
  }
  return f.kids;
}

/** Records a change this worker made: `name` in folder `dir` is now `kind` (null: gone). */
function noteKid(dir, name, kind) {
  const f = folders.get(dir);
  if (!f) return;
  f.gen++;
  if (!f.kids) return;
  if (kind) f.kids.set(name, kind);
  else f.kids.delete(name);
}

/** Forgets a folder and everything under it (removed or moved). */
function dropFolders(path) {
  for (const key of folders.keys()) if (key === path || key.startsWith(path + "/")) folders.delete(key);
}

async function dirAt(parts) {
  return (await folder("/" + parts.join("/"))).handle;
}

/** The handle at `path`: { dir, name, handle, kind }. */
async function lookup(path) {
  path = norm(path);
  if (path === "/") return { dir: null, name: "", handle: await root(), kind: "directory" };
  const [up, name] = parentOf(path);
  const parent = await folder(up);
  const kind = (await kidsOf(parent)).get(name);
  if (kind === undefined) fail(E.NOT_FOUND);
  if (kind === "d") return { dir: parent.handle, name, handle: (await folder(path)).handle, kind: "directory" };
  return { dir: parent.handle, name, handle: await parent.handle.getFileHandle(name), kind: "file" };
}

// One sync access handle per open path, shared by its fds.
const open = new Map(); // path -> { access, refs, mtime }
const fds = new Map(); // fd -> { path, entry }
let nextFd = 3;

async function openPath(path, flags) {
  if (path === "/") fail(E.IS_A_DIRECTORY);
  const [up, name] = parentOf(path);
  const parent = await folder(up);
  const kind = (await kidsOf(parent)).get(name);
  if (kind === "d") fail(E.IS_A_DIRECTORY);
  const exists = kind === "f";
  if (exists && flags & F.CREATE_NEW) fail(E.ALREADY_EXISTS);
  if (!exists && !(flags & (F.CREATE | F.CREATE_NEW))) fail(E.NOT_FOUND);
  const fh = await parent.handle.getFileHandle(name, { create: !exists });
  if (!exists) noteKid(up, name, "f");
  let entry = open.get(path);
  if (!entry) {
    const access = await fh.createSyncAccessHandle({ mode: "readwrite-unsafe" });
    const file = exists ? await fh.getFile().catch(() => null) : null;
    entry = { access, refs: 0, mtime: file ? file.lastModified : Date.now() };
    open.set(path, entry);
  }
  entry.refs++;
  if (flags & F.TRUNCATE && flags & F.WRITE) {
    entry.access.truncate(0);
    entry.mtime = Date.now();
  }
  const fd = nextFd++;
  fds.set(fd, { path, entry });
  return fd;
}

function closeEntry(path) {
  const entry = open.get(path);
  if (!entry) return;
  entry.access.flush();
  entry.access.close();
  open.delete(path);
  for (const [fd, f] of fds) if (f.path === path) fds.delete(fd);
}

// A server's waypoints saved by the game (map_waypoints.rs): page.js sends them to the site
// (waypoints.js), so they follow the account to other devices.
const WAYPOINTS = /\/game\/horizon-map\/(mp_[A-Za-z0-9_.-]{1,80})\/waypoints\.json$/;
function noteSaved(path, access) {
  const k = WAYPOINTS.exec(path)?.[1];
  if (!k) return;
  try {
    const size = access.getSize();
    if (size > 64 * 1024) return;
    const bytes = new Uint8Array(size);
    access.read(bytes, { at: 0 });
    self.postMessage({ type: "waypoints-saved", k, text: dec.decode(bytes) });
  } catch {}
}

function fdEntry(fd) {
  const f = fds.get(Number(fd));
  if (!f) fail(E.INVALID_INPUT);
  if (f.packed) fail(E.PERMISSION_DENIED); // (the pack is read-only)
  return f.entry;
}

function writeStat(out, cap, kind, size, mtime) {
  if (cap < 24) fail(E.INVALID_INPUT);
  const b = new DataView(memory.buffer, out, 24);
  b.setUint8(0, kind);
  b.setBigUint64(8, BigInt(size), true);
  b.setFloat64(16, mtime, true);
}

/** `path` without a trailing component, normalized. */
const norm = (path) => "/" + split(path).join("/");

// --- The resources pack ---
// The game page's install-worker.js stores the game file's resources as one file,
// /horizon/resources.pack, with an index, /horizon/resources.idx ({ files: [[path,
// offset, size]], dirs: [path] }, paths relative to /horizon/resources). Read-only paths
// under /horizon/resources are served from it; anything it doesn't hold (the .installed
// mark, an install from before the pack) is a real OPFS file as before.
const PACKED = "/horizon/resources";
// What the worker keeps of the pack: its handle and mtime, each folder's listing (fastfs.js
// `listings`), and the few files the resources table had no room for. The files themselves are
// looked up in the table (`fastfs.fileAt`), which every game thread reads too: a Map of its
// own, 82,836 entries for build 18, plus a Map per folder of the same names, was kept here
// as well: 11.0 MB of this worker's heap, now 2.7 MB.
let pack; // undefined: not looked for yet; null: none
let packing = null;
const packed = () => (packing ??= loadPack());
/**
 * Reads the pack's index and the saved links once, for the table and this worker both: page.js
 * asks for the table (a "table" message) and passes it to every game thread. A table the page
 * built itself (an I/O worker that didn't answer in time) is checked file by file instead.
 */
async function loadPack() {
  pack = null;
  try {
    const horizon = await (await root()).getDirectoryHandle("horizon");
    const idx = JSON.parse(await (await (await horizon.getFileHandle("resources.idx")).getFile()).text());
    const fh = await horizon.getFileHandle("resources.pack");
    let access;
    try {
      access = await fh.createSyncAccessHandle({ mode: "read-only" });
    } catch {
      access = await fh.createSyncAccessHandle();
    }
    const mtime = (await fh.getFile()).lastModified;
    let saved = [];
    try {
      const s = JSON.parse(await (await (await horizon.getFileHandle("links.json")).getFile()).text());
      if (s.pack === mtime) saved = s.links;
    } catch (e) {
      if (e.name !== "NotFoundError") console.warn("links", e);
    }
    const fallback = new Map(); // rel -> { at, size }: the pack's files the table lacks
    const check = (t) => {
      fallback.clear();
      for (const [rel, at, size] of idx.files) if (!fastfs.add(t, `${PACKED}/${rel}`, 1, at, size)) fallback.set(rel, { at, size });
    };
    if (table) check(table);
    else {
      const own = fastfs.fromIndex(idx, mtime, saved, (rel, at, size) => fallback.set(rel, { at, size }));
      // (the page's table came while this one was built: that one is the threads')
      if (table) check(table);
      else table = own;
    }
    pack = { access, mtime, listing: fastfs.listings(idx), fallback };
    // (the saved links are in the table already: fromIndex, or the page's fastfs.build)
    links = new Map();
    for (const [path, at, size] of saved) addLink(path, { at, size }, false);
  } catch (e) {
    if (e.name !== "NotFoundError") console.warn("resources pack", e);
  }
  return pack;
}
// --- Hard links to the pack's files ---
// The game's resource-pack overlay (horizon-client-render packs.rs `build_overlay`) is
// vanilla with the packs' files on top, made by hard-linking every vanilla file no pack
// changes (std fs::hard_link -> OP.LINK). OPFS has no links, and copying ~23,000 files
// one by one held the first start on a black screen for minutes, so a link to a file in
// the pack is only a record: its path -> its place in the pack, kept in
// /horizon/links.json (dropped when another pack is installed). Linked files read like
// the pack's; opening one to write turns it into a real file first.
let links; // path -> { at, size }
let table = null; // the resources table (fastfs.js): links are mirrored into it
const linkKids = new Map(); // directory path -> Set of linked names in it
function addLink(path, e, mirror = true) {
  links.set(path, e);
  if (table && mirror) fastfs.add(table, path, 1, e.at, e.size);
  const cut = path.lastIndexOf("/");
  const dir = path.slice(0, cut);
  if (!linkKids.has(dir)) linkKids.set(dir, new Set());
  linkKids.get(dir).add(path.slice(cut + 1));
}
function dropLink(path) {
  if (!links.delete(path)) return false;
  if (table) fastfs.remove(table, path);
  const cut = path.lastIndexOf("/");
  const kids = linkKids.get(path.slice(0, cut));
  kids?.delete(path.slice(cut + 1));
  if (kids && !kids.size) linkKids.delete(path.slice(0, cut));
  return true;
}
/** The links, once the pack is looked at (`loadPack` reads them with its index). */
async function linkMap() {
  await packed();
  links ??= new Map();
  return links;
}
let saveTimer = 0;
let dirty = false;
let saving = Promise.resolve();
function writeLinks() {
  clearTimeout(saveTimer);
  if (!dirty) return saving;
  dirty = false;
  const data = enc.encode(JSON.stringify({ pack: pack?.mtime ?? 0, links: [...links].map(([p, e]) => [p, e.at, e.size]) }));
  saving = saving.then(async () => {
    try {
      const horizon = await (await root()).getDirectoryHandle("horizon", { create: true });
      const access = await (await horizon.getFileHandle("links.json", { create: true })).createSyncAccessHandle();
      noteKid("/horizon", "links.json", "f");
      try {
        access.truncate(0);
        access.write(data, { at: 0 });
        access.flush();
      } finally {
        access.close();
      }
    } catch (e) {
      console.warn("links save", e);
    }
  });
  return saving;
}
function saveLinks() {
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeLinks, 300);
}
// Before any other write: the links are on disk first, so a file the game writes after
// them (the overlay's cache marker) never outlives them.
const flushLinks = () => (dirty ? writeLinks() : saving);
/** Whether `path` is inside a resource overlay (packs.rs `resource_root`: .horizon-cache/resourcepacks/<id>/...). */
const inOverlay = (path) => /\/\.horizon-cache\/resourcepacks\/[^/]+\//.test(path);
/** A linked file at `path` becomes a real file with its bytes (before a write to it). */
async function materialize(path, keepBytes) {
  const e = links.get(path);
  const parts = split(path);
  const name = parts.pop();
  const dir = await dirAt(parts);
  const access = await (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle();
  noteKid("/" + parts.join("/"), name, "f");
  try {
    access.truncate(0);
    if (keepBytes && e.size) {
      const buf = new Uint8Array(e.size);
      pack.access.read(buf, { at: e.at });
      access.write(buf, { at: 0 });
    }
    access.flush();
  } finally {
    access.close();
  }
  dropLink(path);
  saveLinks();
}

/** What the pack holds at normalized `path`: { file } or { dir }, or null. */
async function inPack(path) {
  if (path !== PACKED && !path.startsWith(PACKED + "/")) return null;
  const p = await packed();
  if (!p) return null;
  const rel = path.slice(PACKED.length + 1);
  // (a link the game made or moved under this folder is in the table too, but isn't the pack's)
  const file = p.fallback.get(rel) ?? (links.has(path) || !table ? null : fastfs.fileAt(table, path));
  if (file) return { file };
  // (a folder's entries: its READDIR answer, ready)
  const dir = p.listing.get(rel);
  return dir ? { dir } : null;
}

async function handle(op, a, out, cap) {
  const n = (i) => Number(a[i]);
  // A table fd (fastfs.js) from a worker without the table's handle: read here.
  if ((op === OP.PREAD || op === OP.FSTAT || op === OP.CLOSE) && n(0) >= fastfs.FD_BASE && table) {
    await packed();
    const e = fastfs.entry(table, n(0) - fastfs.FD_BASE);
    if (op === OP.CLOSE) return 0;
    if (op === OP.FSTAT) {
      writeStat(out, cap, 1, e.size, pack.mtime);
      return 0;
    }
    const at = Math.min(n(3), e.size);
    const len = Math.min(n(2), e.size - at);
    return len <= 0 ? 0 : pack.access.read(new Uint8Array(memory.buffer, n(1), len), { at: e.at + at });
  }
  switch (op) {
    case OP.OPEN: {
      const path = norm(text(n(0), n(1)));
      const hit = await inPack(path);
      if (hit) {
        if (hit.dir) fail(E.IS_A_DIRECTORY);
        if (n(2) & (F.WRITE | F.APPEND | F.TRUNCATE | F.CREATE_NEW)) fail(E.PERMISSION_DENIED);
        const fd = nextFd++;
        fds.set(fd, { path, packed: hit.file });
        return fd;
      }
      const ln = (await linkMap()).get(path);
      if (ln) {
        const flags = n(2);
        if (flags & F.CREATE_NEW) fail(E.ALREADY_EXISTS);
        if (!(flags & (F.WRITE | F.APPEND | F.TRUNCATE))) {
          const fd = nextFd++;
          fds.set(fd, { path, packed: ln });
          return fd;
        }
        await materialize(path, !(flags & F.TRUNCATE));
      }
      // (Not for the files inside a resource overlay being built: it writes hundreds among its
      // tens of thousands of links, and saving every link each time made a pack's first load
      // crawl. Its cache marker, beside the overlay, and any rename still wait for them.)
      if (n(2) & (F.WRITE | F.APPEND | F.TRUNCATE | F.CREATE | F.CREATE_NEW) && !inOverlay(path)) await flushLinks();
      return openPath(path, n(2));
    }
    case OP.CLOSE: {
      const f = fds.get(n(0));
      if (!f) return 0;
      fds.delete(n(0));
      if (f.packed) return 0;
      if (--f.entry.refs === 0) {
        f.entry.access.flush();
        if (f.entry.wrote) noteSaved(f.path, f.entry.access);
        f.entry.access.close();
        open.delete(f.path);
      }
      return 0;
    }
    case OP.PREAD: {
      const pf = fds.get(n(0))?.packed;
      if (pf) {
        const at = Math.min(n(3), pf.size);
        const len = Math.min(n(2), pf.size - at);
        if (len <= 0) return 0;
        return pack.access.read(new Uint8Array(memory.buffer, n(1), len), { at: pf.at + at });
      }
      const e = fdEntry(a[0]);
      return e.access.read(new Uint8Array(memory.buffer, n(1), n(2)), { at: n(3) });
    }
    case OP.PWRITE: {
      const e = fdEntry(a[0]);
      const at = a[3] === U64_MAX ? e.access.getSize() : n(3);
      e.mtime = Date.now();
      e.wrote = true;
      return e.access.write(new Uint8Array(memory.buffer, n(1), n(2)), { at });
    }
    case OP.TRUNCATE: {
      const e = fdEntry(a[0]);
      e.access.truncate(n(1));
      e.mtime = Date.now();
      e.wrote = true;
      return 0;
    }
    case OP.FLUSH:
      fdEntry(a[0]).access.flush();
      return 0;
    case OP.FSTAT: {
      const pf = fds.get(n(0))?.packed;
      if (pf) {
        writeStat(out, cap, 1, pf.size, pack.mtime);
        return 0;
      }
      const e = fdEntry(a[0]);
      writeStat(out, cap, 1, e.access.getSize(), e.mtime);
      return 0;
    }
    case OP.STAT: {
      const path = norm(text(n(0), n(1)));
      const hit = await inPack(path);
      if (hit) {
        writeStat(out, cap, hit.dir ? 2 : 1, hit.dir ? 0 : hit.file.size, hit.dir ? 0 : pack.mtime);
        return 0;
      }
      const ln = (await linkMap()).get(path);
      if (ln) {
        writeStat(out, cap, 1, ln.size, pack.mtime);
        return 0;
      }
      const entry = open.get(path);
      if (entry) {
        writeStat(out, cap, 1, entry.access.getSize(), entry.mtime);
        return 0;
      }
      const found = await lookup(path);
      if (found.kind === "directory") {
        writeStat(out, cap, 2, 0, 0);
      } else {
        const file = await found.handle.getFile();
        writeStat(out, cap, 1, file.size, file.lastModified);
      }
      return 0;
    }
    case OP.MKDIR: {
      if (await inPack(norm(text(n(0), n(1))))) fail(E.ALREADY_EXISTS);
      if ((await linkMap()).has(norm(text(n(0), n(1))))) fail(E.ALREADY_EXISTS);
      const path = norm(text(n(0), n(1)));
      if (path === "/") fail(E.ALREADY_EXISTS);
      const [up, name] = parentOf(path);
      const parent = await folder(up);
      if ((await kidsOf(parent)).has(name)) fail(E.ALREADY_EXISTS);
      await parent.handle.getDirectoryHandle(name, { create: true });
      noteKid(up, name, "d");
      return 0;
    }
    case OP.RMDIR: {
      if (await inPack(norm(text(n(0), n(1))))) fail(E.PERMISSION_DENIED);
      await linkMap();
      if (linkKids.get(norm(text(n(0), n(1))))?.size) fail(E.DIRECTORY_NOT_EMPTY);
      const found = await lookup(text(n(0), n(1)));
      if (found.kind !== "directory") fail(E.NOT_A_DIRECTORY);
      if (!found.dir) fail(E.PERMISSION_DENIED);
      await found.dir.removeEntry(found.name);
      const gone = norm(text(n(0), n(1)));
      noteKid(parentOf(gone)[0], found.name, null);
      dropFolders(gone);
      return 0;
    }
    case OP.UNLINK: {
      if (await inPack(norm(text(n(0), n(1))))) fail(E.PERMISSION_DENIED);
      const path = norm(text(n(0), n(1)));
      await linkMap();
      if (dropLink(path)) {
        saveLinks();
        return 0;
      }
      const found = await lookup(path);
      if (found.kind !== "file") fail(E.IS_A_DIRECTORY);
      closeEntry(path);
      await found.dir.removeEntry(found.name);
      noteKid(parentOf(path)[0], found.name, null);
      return 0;
    }
    case OP.RENAME: {
      const from = norm(text(n(0), n(1)));
      const to = norm(text(n(2), n(3)));
      if (from === to) return 0;
      if ((await inPack(from)) || (await inPack(to))) fail(E.PERMISSION_DENIED);
      await linkMap();
      const fromLink = links.get(from);
      if (fromLink) {
        // A linked file moves as a record; a file in the way goes, as POSIX rename does.
        if (!dropLink(to)) {
          const toParts = split(to);
          const toName = toParts.pop();
          const toDir = await dirAt(toParts);
          closeEntry(to);
          await toDir.removeEntry(toName).catch((e) => {
            if (e.name !== "NotFoundError") throw e;
          });
          noteKid(parentOf(to)[0], toName, null);
        }
        dropLink(from);
        addLink(to, fromLink);
        saveLinks();
        return 0;
      }
      if (dropLink(to)) saveLinks();
      await flushLinks();
      const src = await lookup(from);
      const toParts = split(to);
      const toName = toParts.pop();
      const toDir = await dirAt(toParts);
      closeEntry(from);
      closeEntry(to);
      // Replace a file in the way, as POSIX rename does.
      try {
        const old = await toDir.getFileHandle(toName);
        if (old && src.kind === "file") await toDir.removeEntry(toName);
      } catch (e) {
        if (e.name !== "NotFoundError" && e.name !== "TypeMismatchError") throw e;
      }
      await src.handle.move(toDir, toName);
      noteKid(parentOf(from)[0], src.name, null);
      noteKid(parentOf(to)[0], toName, src.kind === "directory" ? "d" : "f");
      if (src.kind === "directory") {
        dropFolders(from);
        dropFolders(to);
      }
      if (src.kind === "directory") {
        // The links inside move with it.
        const moved = [...links].filter(([p]) => p.startsWith(from + "/"));
        for (const [p, e] of moved) {
          dropLink(p);
          addLink(to + p.slice(from.length), e);
        }
        if (moved.length) saveLinks();
      }
      return 0;
    }
    case OP.LINK: {
      const from = norm(text(n(0), n(1)));
      const to = norm(text(n(2), n(3)));
      await linkMap();
      // Only the pack's files (and links to them): anything else is copied by the caller.
      const src = (await inPack(from))?.file ?? links.get(from);
      if (!src) fail(E.UNSUPPORTED);
      if (links.has(to) || (await inPack(to))) fail(E.ALREADY_EXISTS);
      // (no look in OPFS for a real file of that name: walking the folders took ~1.7 ms a
      // link, 40 s of the first start. The game links into folders it just made.)
      addLink(to, src);
      saveLinks();
      return 0;
    }
    case OP.READDIR: {
      const hit = await inPack(norm(text(n(0), n(1))));
      if (hit) {
        if (!hit.dir) fail(E.NOT_A_DIRECTORY);
        const bytes = hit.dir;
        if (bytes.length <= cap) u8().set(bytes, out);
        return bytes.length;
      }
      const where = norm(text(n(0), n(1)));
      let list = "";
      for (const [name, kind] of await kidsOf(await folder(where))) list += kind + name + "\0";
      for (const name of (await linkMap(), linkKids.get(norm(text(n(0), n(1))))) ?? []) list += "f" + name + "\0";
      const bytes = enc.encode(list);
      if (bytes.length <= cap) u8().set(bytes, out);
      return bytes.length;
    }
    case OP.CONNECT:
      return connect(text(n(0), n(1)), n(2), n(3));
    case OP.RECV:
      return recv(n(0), n(1), n(2), a[3], n(4) !== 0);
    case OP.SEND:
      return send(n(0), n(1), n(2));
    case OP.SHUTDOWN: {
      const s = sockets.get(n(0));
      if (!s) fail(E.NOT_CONNECTED);
      if (n(1) !== 0) s.ws.close();
      return 0;
    }
    case OP.CLOSE_SOCKET: {
      const s = sockets.get(n(0));
      if (s) {
        s.ws.close();
        sockets.delete(n(0));
      }
      return 0;
    }
    case OP.LISTEN:
      return listen();
    case OP.ACCEPT:
      return accept(n(0), a[1], out, cap);
    case OP.CLOSE_LISTENER:
      closeListener(n(0));
      return 0;
    default:
      fail(E.UNSUPPORTED);
  }
}

// --- Sockets: one WebSocket to the relay per stream (web/relay) ---

const sockets = new Map();
let nextSocket = 1;

/**
 * `skins.mcweb`: the site's account skins, answered here instead of dialed. The game's
 * HTTP client asks `GET /u/<32 hex offline uuid>`; the answer is the skin's PNG with its
 * arm model in `X-Skin-Model`, from the site's own skin API (same origin, the page's
 * sign-in), or 404.
 */
const SKIN_HOST = "skins.mcweb";
function skinSocket() {
  const s = { ws: null, chunks: [], closed: false, waiter: null };
  const answer = (status, headers, body) => {
    const head = `HTTP/1.1 ${status}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n${headers}\r\n`;
    s.chunks.push(new TextEncoder().encode(head), body);
    s.closed = true;
    wake(s);
  };
  const none = () => answer("404 Not Found", "", new Uint8Array(0));
  let request = "";
  let asked = false;
  s.ws = {
    readyState: WebSocket.OPEN,
    close() {
      s.closed = true;
      wake(s);
    },
    send(bytes) {
      request += new TextDecoder().decode(bytes);
      if (asked || !request.includes("\r\n\r\n")) return;
      asked = true;
      const uuid = /^GET \/u\/([0-9a-f]{32}) /.exec(request)?.[1];
      if (!uuid) return none();
      (async () => {
        const who = await fetch(`/api/skin/u/${uuid}`);
        if (!who.ok) return none();
        const { model, hash } = await who.json();
        if (!/^[0-9a-f]{64}$/.test(hash || "")) return none();
        const png = await fetch(`/api/skin/t/${hash}`);
        if (!png.ok) return none();
        const body = new Uint8Array(await png.arrayBuffer());
        answer("200 OK", `Content-Type: image/png\r\nX-Skin-Model: ${model === "slim" ? "slim" : "classic"}\r\n`, body);
      })().catch(none);
    },
  };
  const id = nextSocket++;
  sockets.set(id, s);
  return id;
}

/** A fake socket that answers one HTTP request itself; `respond(request, answer)` runs once the head is in. */
function answerSocket(respond) {
  const s = { ws: null, chunks: [], closed: false, waiter: null };
  const answer = (status, headers, body) => {
    const head = `HTTP/1.1 ${status}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n${headers}\r\n`;
    s.chunks.push(new TextEncoder().encode(head), body);
    s.closed = true;
    wake(s);
  };
  let request = "";
  let asked = false;
  s.ws = {
    readyState: WebSocket.OPEN,
    close() {
      s.closed = true;
      wake(s);
    },
    send(bytes) {
      request += new TextDecoder().decode(bytes);
      if (asked || !request.includes("\r\n\r\n")) return;
      asked = true;
      Promise.resolve()
        .then(() => respond(request, answer))
        .catch(() => answer("502 Bad Gateway", "", new Uint8Array(0)));
    },
  };
  const id = nextSocket++;
  sockets.set(id, s);
  return id;
}

/**
 * `modrinth.mcweb`: the resource pack browser's requests (Modrinth's API, its project icons and pack files),
 * fetched by the browser itself. On the site the game's sockets reach only the Horizon server, and the game
 * can't speak TLS through this worker, so `https://api.modrinth.com/v2/...` is asked here as
 * `http://modrinth.mcweb/api.modrinth.com/v2/...` (horizon-client-render pack_browser.rs). Modrinth's hosts only.
 */
const MODRINTH_HOST = "modrinth.mcweb";
const MODRINTH_TARGETS = /^GET \/((?:api|cdn|cdn-raw)\.modrinth\.com\/\S*) HTTP\/1\.[01]\r\n/;
function modrinthSocket() {
  return answerSocket(async (request, answer) => {
    const target = MODRINTH_TARGETS.exec(request)?.[1];
    if (!target) return answer("404 Not Found", "", new Uint8Array(0));
    const r = await fetch(`https://${target}`, { credentials: "omit", referrerPolicy: "no-referrer" });
    const body = new Uint8Array(await r.arrayBuffer());
    const type = r.headers.get("Content-Type");
    answer(`${r.status} ${r.statusText || "OK"}`, type ? `Content-Type: ${type}\r\n` : "", body);
  });
}

/**
 * `files.mcweb`: a browser can't show the game's folders in a file manager, so "Open Pack Folder" (and the
 * other Open ... Folder buttons) dial this with the folder in an `X-Dir` header; the page then lets the
 * player pick files from their computer (page.js `pickFiles`), which come back here as "put-files": this
 * worker is the only writer while the game runs. Only folders inside the game folder.
 */
const FILES_HOST = "files.mcweb";
const GAME_DIR = "/horizon/game";
function filesSocket() {
  return answerSocket((request, answer) => {
    const dir = norm(/^X-Dir: ([^\r\n]+)\r$/im.exec(request)?.[1] || "");
    if (dir.startsWith(GAME_DIR + "/")) self.postMessage({ type: "pick-files", dir });
    answer("204 No Content", "", new Uint8Array(0));
  });
}

/** Files the player picked or dropped, into `dir` (inside the game folder): whole files, never paths. */
async function putFiles(dir, files) {
  const path = norm(dir);
  if (!path.startsWith(GAME_DIR + "/")) return;
  let f;
  try {
    f = await folder(path);
  } catch {
    const [up, name] = parentOf(path);
    await (await folder(up)).handle.getDirectoryHandle(name, { create: true });
    noteKid(up, name, "d");
    f = await folder(path);
  }
  for (const file of files) {
    const name = String(file?.name || "").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^\.+/, "").slice(0, 120)
      // The game lists packs ending in .zip, as vanilla does: "Pack.ZIP" would never show up.
      .replace(/\.zip$/i, ".zip");
    if (!name) continue;
    const w = await (await f.handle.getFileHandle(name, { create: true })).createWritable();
    await w.write(file);
    await w.close();
    noteKid(path, name, "f");
  }
}

function connect(host, port, timeoutMs) {
  if (host === SKIN_HOST) return skinSocket();
  if (host === MODRINTH_HOST) return modrinthSocket();
  if (host === FILES_HOST) return filesSocket();
  const friend = FRIEND_HOST.exec(host);
  if (friend) return friendConnect(friend[1].toUpperCase(), timeoutMs);
  if (!relay) fail(E.HOST_UNREACHABLE);
  return new Promise((resolve, reject) => {
    const url = `${relay}${relay.includes("?") ? "&" : "?"}host=${encodeURIComponent(host)}&port=${port}`;
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    const s = { ws, chunks: [], closed: false, waiter: null };
    let settled = false;
    const timer = timeoutMs > 0 ? setTimeout(() => settle(new Fail(E.TIMED_OUT)), timeoutMs) : 0;
    function settle(err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        ws.close();
        reject(err);
      } else {
        const id = nextSocket++;
        sockets.set(id, s);
        resolve(id);
      }
    }
    ws.onopen = () => settle(null);
    ws.onerror = () => settle(new Fail(E.CONNECTION_REFUSED));
    ws.onmessage = (e) => {
      if (typeof e.data === "string") return; // relay notices
      s.chunks.push(new Uint8Array(e.data));
      wake(s);
    };
    ws.onclose = () => {
      s.closed = true;
      settle(new Fail(E.CONNECTION_REFUSED));
      wake(s);
    };
  });
}

function wake(s) {
  const w = s.waiter;
  s.waiter = null;
  if (w) w();
}

async function recv(id, buf, len, timeout, peek) {
  const s = sockets.get(id);
  if (!s) fail(E.NOT_CONNECTED);
  if (!s.chunks.length && !s.closed) {
    if (timeout === 0n) fail(E.WOULD_BLOCK);
    const ms = timeout === U64_MAX ? -1 : Number(timeout);
    // (the timeout's timer goes once data comes: a read per packet with a long timeout
    // could keep thousands of timers waiting, each holding its promise)
    let timer = 0;
    const got = await new Promise((resolve) => {
      s.waiter = () => resolve(true);
      if (ms >= 0) timer = setTimeout(() => resolve(false), ms);
    });
    clearTimeout(timer);
    s.waiter = null;
    if (!got && !s.chunks.length && !s.closed) fail(E.WOULD_BLOCK);
  }
  const mem = new Uint8Array(memory.buffer, buf, len);
  let done = 0;
  let i = 0;
  while (done < len && i < s.chunks.length) {
    const c = s.chunks[i];
    const n = Math.min(c.length, len - done);
    mem.set(c.subarray(0, n), done);
    done += n;
    if (peek) {
      i++;
    } else if (n === c.length) {
      s.chunks.shift();
    } else {
      s.chunks[i] = c.subarray(n);
    }
  }
  return done; // 0 at the end of the stream
}

function send(id, buf, len) {
  const s = sockets.get(id);
  if (!s) fail(E.NOT_CONNECTED);
  if (s.closed || s.ws.readyState !== WebSocket.OPEN) fail(E.BROKEN_PIPE);
  s.ws.send(new Uint8Array(memory.buffer, buf, len).slice());
  return len;
}

// --- Friends' worlds: streams between browsers ---
// The page (friends.js) links this browser to a friend's over WebRTC; here each stream
// of such a link is a socket like the others (its `ws` passes bytes to the page).
// A game that hosts has a listener: friends' streams wait in its backlog for `accept`.
// A game that joins dials `<code>.friends.horizon`, which never goes to the relay.
// Messages, this worker -> page: fr-listen {on}, fr-connect {k, code}, fr-data {k, data},
// fr-close {k}; page -> this worker: fr-open {k, ok, why}, fr-in {k, peer}, fr-data,
// fr-close. `k` names a stream on both sides.
const FRIEND_HOST = /^([a-z0-9]{6})\.friends\.horizon$/i;
const BACKLOG = 16;
/** Chunks (32 KiB at most each) a stream may hold unread before it is closed: a game that stopped reading. */
const UNREAD_MAX = 2048;
const friendStreams = new Map(); // k -> socket
const opening = new Map(); // k -> (ok, errno) of a connect that waits for the host
let listener = null; // { id, backlog: [{ id, peer }], waiter }

function friendSocket(k) {
  const s = { ws: null, chunks: [], closed: false, waiter: null };
  s.ws = {
    readyState: WebSocket.OPEN,
    close() {
      if (friendStreams.get(k) === s) {
        friendStreams.delete(k);
        self.postMessage({ type: "fr-close", k });
      }
      s.closed = true;
      wake(s);
    },
    send(bytes) {
      self.postMessage({ type: "fr-data", k, data: bytes.buffer }, [bytes.buffer]);
    },
  };
  friendStreams.set(k, s);
  return s;
}

function friendConnect(code, timeoutMs) {
  return new Promise((resolve, reject) => {
    const id = nextSocket++;
    const k = `o${id}`;
    const s = friendSocket(k);
    const timer = timeoutMs > 0 ? setTimeout(() => settle(false, E.TIMED_OUT), timeoutMs) : 0;
    function settle(ok, errno) {
      if (!opening.delete(k)) return;
      clearTimeout(timer);
      if (ok) {
        sockets.set(id, s);
        resolve(id);
      } else {
        s.ws.close();
        reject(new Fail(errno));
      }
    }
    opening.set(k, settle);
    self.postMessage({ type: "fr-connect", k, code });
  });
}

function fromFriends(m) {
  if (m.type === "fr-open") {
    opening.get(m.k)?.(m.ok === true, m.why === "unreachable" ? E.HOST_UNREACHABLE : E.CONNECTION_REFUSED);
  } else if (m.type === "fr-in") {
    // A friend's stream for the listener; with none, or a full backlog, it is refused.
    if (!listener || listener.backlog.length >= BACKLOG || friendStreams.has(m.k)) {
      self.postMessage({ type: "fr-close", k: m.k });
      return;
    }
    const id = nextSocket++;
    sockets.set(id, friendSocket(m.k));
    listener.backlog.push({ id, peer: m.peer >>> 0 });
    wake(listener);
  } else if (m.type === "fr-data") {
    const s = friendStreams.get(m.k);
    if (!s || s.closed || !(m.data instanceof ArrayBuffer) || !m.data.byteLength) return;
    if (s.chunks.length >= UNREAD_MAX) return s.ws.close();
    s.chunks.push(new Uint8Array(m.data));
    wake(s);
  } else if (m.type === "fr-close") {
    const s = friendStreams.get(m.k);
    if (!s) return;
    friendStreams.delete(m.k);
    s.closed = true;
    wake(s);
    opening.get(m.k)?.(false, E.CONNECTION_REFUSED);
  }
}

function listen() {
  if (listener) fail(E.ALREADY_EXISTS);
  listener = { id: nextSocket++, backlog: [], waiter: null };
  self.postMessage({ type: "fr-listen", on: true });
  return listener.id;
}

async function accept(id, timeout, out, cap) {
  const l = listener;
  if (!l || l.id !== id) fail(E.INVALID_INPUT);
  if (!l.backlog.length) {
    if (timeout === 0n) fail(E.WOULD_BLOCK);
    const ms = timeout === U64_MAX ? -1 : Number(timeout);
    let timer = 0;
    await new Promise((resolve) => {
      l.waiter = resolve;
      if (ms >= 0) timer = setTimeout(resolve, ms);
    });
    clearTimeout(timer);
    l.waiter = null;
    if (listener !== l) fail(E.CONNECTION_RESET);
    if (!l.backlog.length) fail(E.WOULD_BLOCK);
  }
  const next = l.backlog.shift();
  if (cap >= 4) new DataView(memory.buffer, out, 4).setUint32(0, next.peer, true);
  return next.id;
}

function closeListener(id) {
  const l = listener;
  if (!l || l.id !== id) return;
  listener = null;
  // Streams nobody accepted go; the ones the game has stay until it closes them.
  for (const { id: socket } of l.backlog) {
    sockets.get(socket)?.ws.close();
    sockets.delete(socket);
  }
  wake(l);
  self.postMessage({ type: "fr-listen", on: false });
}
