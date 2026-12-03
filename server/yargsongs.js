// YARG's song library: the song files and song folders in one Google Drive
// folder ("anyone with the link"), subfolders included. A big folder takes too
// many Drive requests to read when a player opens Songs, so an admin builds the
// list first (Admin > Site): a few requests per call, saved in the R2 bucket
// (binding FILES, under yarg-songs/, which no route hands out). The site then
// passes a file on to a player who may play YARG. Players only ever name a file
// in that listing; the folder, links and key never leave the server.
// The folder's link is set in Admin (setting yarg_songs_folder; the old secret
// YARG_SONGS_FOLDER is used while that's empty). The key is the secret
// DRIVE_API_KEY, shared with Balatro's mods.
// Setup: docs/YARG-SONGS.md.
import { folderRef } from "./balatromods.js";
import { adminPerms } from "./auth.js";
import { gameGate } from "./games.js";
import { fail, json, setting, text } from "./util.js";

const DRIVE_API = "https://www.googleapis.com/drive/v3/files";
const SONG = /\.(zip|sng|ch)$/i;
const FOLDER = "application/vnd.google-apps.folder";
const MAX_BYTES = 500e6;
const MAX_SONGS = 60000;
// A folder with a chart in it is one song, made of these files.
const CHART = /^(notes\.mid|.+\.chart)$/i;
const PART = /\.(chart|mid|ini|ogg|opus|mp3|wav|png|jpe?g)$/i;
const MAX_PARTS = 60;
const PARENTS_PER_CALL = 40;
const AT_ONCE = 3; // (gently: Google blocks bursts)
const STEP_CALLS = 45;
const STEP_MS = 20_000;
const TRIES = 4;
const FRESH_MS = 60_000;
const INDEX = "yarg-songs/index.json";
const SCAN = "yarg-songs/scan.json";
const SHORTCUT = "application/vnd.google-apps.shortcut";
const ID = /^[A-Za-z0-9_-]{10,100}$/;
// (a folder inside that isn't shared with everyone)
const PRIVATE = /insufficientFilePermissions/;

class DriveError extends Error {
  constructor(message, { again = false, why = "", status = 0 } = {}) { super(message); this.again = again; this.why = why; this.status = status; }
}

// (testing only: a stand-in for Google on this same PC, and only when the site itself is on this PC)
function apiBase(c) {
  const stand = c.env.DRIVE_API_BASE;
  const here = new URL(c.request.url).hostname;
  return stand && /^(localhost|127\.0\.0\.1)$/.test(here) && /^http:\/\/127\.0\.0\.1:\d+\//.test(stand) ? stand.replace(/\/$/, "") : DRIVE_API;
}

async function drive(c, path, params, resource, wait = 30_000) {
  const url = new URL(apiBase(c) + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers = { "x-goog-api-key": c.env.DRIVE_API_KEY };
  // (one {id, key}, or several)
  const keys = [resource].flat().filter((r) => r?.key).map((r) => `${r.id}/${r.key}`);
  if (keys.length) headers["x-goog-drive-resource-keys"] = keys.join(",");
  // (the wait covers only the answer's start: a big song may take longer to arrive)
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), wait);
  let res;
  try { res = await fetch(url, { headers, signal: stop.signal }); }
  catch { throw new DriveError("Google Drive didn't answer. Try again in a minute.", { again: true }); }
  finally { clearTimeout(timer); }
  if (res.ok) return res;
  const body = (await res.text().catch(() => "")).slice(0, 4000);
  console.warn("drive", res.status, body.slice(0, 300));
  const why = reasonIn(body);
  const status = res.status;
  const again = !PRIVATE.test(why) && (status === 403 || status === 429 || status >= 500);
  if (status === 404) throw new DriveError("Google Drive has nothing there that anyone with the link can see.", { why, status });
  if (/rateLimit|quota/i.test(body) || status === 429) throw new DriveError("Google Drive has limited downloads for now. Try again later.", { again, why, status });
  if (PRIVATE.test(why)) throw new DriveError("Google Drive says that isn't shared with everyone. Set it to Anyone with the link, Viewer.", { why, status });
  throw new DriveError(`Google Drive refused (${status}). Check the site's Drive key and the folder's sharing.`, { again, why, status });
}

/** Google's own words for a refusal, for the admin, with anything like a key taken out. */
function reasonIn(body) {
  let said = "";
  try { const e = JSON.parse(body).error; said = [e.errors?.[0]?.reason, e.message].filter(Boolean).join(": "); }
  catch { said = /automated queries/i.test(body) ? "Google blocked the site for sending too many requests at once." : body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "); }
  return said.replace(/AIza[0-9A-Za-z_-]+/g, "(key)").trim().slice(0, 300);
}

// ---- building the list ----

const load = async (c, key) => (await c.env.FILES.get(key))?.json() ?? null;
const store = (c, key, value) => c.env.FILES.put(key, JSON.stringify(value), { httpMetadata: { contentType: "application/json" } });

async function patiently(c, work) {
  const pause = Number(c.env.YARG_RETRY_MS ?? 1000);
  for (let n = 1; ; n++) {
    try { return await work(); }
    catch (e) {
      if (!e.again || n >= TRIES) throw e;
      await new Promise((done) => setTimeout(done, pause * 2 ** (n - 1)));
    }
  }
}

/** A new scan, after checking the folder itself can be seen (a private one just lists as empty). */
async function begin(c, root) {
  const meta = await patiently(c, async () => (await drive(c, `/${root.id}`, { fields: "name,mimeType,trashed", supportsAllDrives: "true" }, root)).json());
  if (meta.mimeType !== FOLDER || meta.trashed) throw new DriveError("That link isn't a folder anyone with the link can see.");
  return {
    root: root.id, calls: 0, waiting: [root.id], more: [],  files: [],
    folders: { [root.id]: { name: String(meta.name || "Songs"), under: "", path: "", key: root.key || "", parts: {} } },
    skipped: { private: 0, archives: 0, shortcuts: 0, big: 0 },
  };
}

function take(scan, f) {
  const parentId = (f.parents || []).find((p) => Object.hasOwn(scan.folders, p));
  if (!parentId) return;
  const parent = scan.folders[parentId];
  const name = String(f.name || "");
  const isShortcut = f.mimeType === SHORTCUT;
  const target = isShortcut ? f.shortcutDetails || {} : null;
  if (f.mimeType === FOLDER || target?.targetMimeType === FOLDER) {
    const id = target ? target.targetId : f.id;
    if (!ID.test(id || "") || Object.hasOwn(scan.folders, id)) return;
    scan.folders[id] = { name, under: parent.path, path: parent.path ? `${parent.path}/${name}` : name, key: (target ? target.targetResourceKey : f.resourceKey) || "", parts: {} };
    scan.waiting.push(id);
    return;
  }
  // (a shortcut to a file doesn't say how big it is)
  if (isShortcut) { scan.skipped.shortcuts++; return; }
  if (/\.(rar|7z)$/i.test(name)) { scan.skipped.archives++; return; }
  const size = Number(f.size);
  if (!(size > 0)) return;
  if (!SONG.test(name) && !(PART.test(name) && !/[\\/]/.test(name))) return;
  if (size > MAX_BYTES) { scan.skipped.big++; return; }
  const file = { id: f.id, size, key: f.resourceKey || "" };
  if (SONG.test(name)) scan.files.push({ ...file, name: name.slice(0, 200), folder: parent.path.slice(0, 200) });
  else parent.parts[`~${name.toLowerCase()}`] = { ...file, name };
}

/** One Drive request: some folders, or the next page of some. Nothing changes unless it works. */
async function unit(c, scan, job) {
  const params = {
    q: `(${job.parents.map((id) => `'${id}' in parents`).join(" or ")}) and trashed = false`,
    fields: "nextPageToken,files(id,name,size,mimeType,parents,resourceKey,shortcutDetails)",
    pageSize: "1000", supportsAllDrives: "true", includeItemsFromAllDrives: "true",
  };
  if (job.page) params.pageToken = job.page;
  const keys = job.parents.map((id) => ({ id, key: scan.folders[id].key }));
  let got;
  try { got = await patiently(c, async () => (await drive(c, "", params, keys)).json()); }
  catch (e) {
    // One private folder gets the whole request refused: halve it until that
    // folder is on its own, then leave it out.
    const hidden = PRIVATE.test(e.why || "") || e.status === 404;
    if (!hidden || job.page || (job.parents.length === 1 && job.parents[0] === scan.root)) throw e;
    scan.calls++;
    if (job.parents.length === 1) scan.skipped.private++;
    else {
      const half = Math.ceil(job.parents.length / 2);
      scan.more.push({ parents: job.parents.slice(0, half) }, { parents: job.parents.slice(half) });
    }
    return;
  }
  scan.calls++;
  for (const f of got.files || []) take(scan, f);
  if (got.nextPageToken) scan.more.push({ parents: job.parents, page: got.nextPageToken });
}

/** Works on the scan for a while. Returns why it stopped early, if Google refused. */
async function advance(c, scan) {
  const until = Date.now() + STEP_MS;
  let used = 0, refused = null;
  const going = new Set();
  const next = () => scan.more.shift() || (scan.waiting.length ? { parents: scan.waiting.splice(0, PARENTS_PER_CALL) } : null);
  for (;;) {
    while (!refused && going.size < AT_ONCE && used < STEP_CALLS && Date.now() < until) {
      const job = next();
      if (!job) break;
      used++;
      const one = unit(c, scan, job)
        .catch((e) => { scan.more.push(job); refused ||= e; })
        .finally(() => going.delete(one));
      going.add(one);
    }
    if (!going.size) break;
    await Promise.race(going);
  }
  if (refused && !(refused instanceof DriveError)) throw refused;
  return refused;
}

function listOf(scan) {
  const songs = [...scan.files];
  for (const [id, f] of Object.entries(scan.folders)) {
    const parts = Object.values(f.parts);
    if (!parts.some((p) => CHART.test(p.name)) || parts.length > MAX_PARTS) continue;
    const size = parts.reduce((n, p) => n + p.size, 0);
    if (size <= MAX_BYTES) songs.push({ id, name: f.name.slice(0, 200), folder: f.under.slice(0, 200), size, parts });
  }
  songs.sort((x, y) => x.name.localeCompare(y.name));
  return songs;
}

async function rootOf(c) {
  const link = (await setting(c.db, "yarg_songs_folder")) || c.env.YARG_SONGS_FOLDER;
  if (!c.env.DRIVE_API_KEY || !link) return null;
  const root = folderRef(link);
  if (!root) throw new DriveError("The site's song folder setting isn't a Drive folder link.");
  return root;
}

let memory = null; // { at, files, list }

/** The built list for the folder that's set now, or null if there isn't one yet. */
async function listing(c, root) {
  if (!memory || memory.files !== c.env.FILES || memory.list.root !== root.id || c.now - memory.at >= FRESH_MS) {
    const list = await load(c, INDEX);
    if (list?.root !== root.id) return null;
    memory = { at: c.now, files: c.env.FILES, list };
  }
  return memory.list;
}

const allowed = async (c) => (await gameGate(c.db, c.user, "/games/guitarhero/")).ok;
const problem = (e) => {
  if (e instanceof DriveError) return fail(e.message, 502);
  throw e;
};

export const yargSongRoutes = {
  async yarg_songs(c) {
    if (!(await allowed(c))) return fail("You don't have this game.", 403);
    try {
      const root = await rootOf(c);
      if (!root) return json({ ready: false, songs: [] });
      const list = await listing(c, root);
      if (!list) return json({ ready: false, unbuilt: true, songs: [] });
      // (a song folder also names its files: the player fetches them one by one)
      return json({ ready: true, cut: list.songs.length > MAX_SONGS, songs: list.songs.slice(0, MAX_SONGS).map(({ id, name, folder, size, parts }) => ({ id, name, folder, size, parts: parts?.map((p) => p.name) })) });
    } catch (e) { return problem(e); }
  },

  async yarg_song_file(c, body) {
    if (!(await allowed(c))) return fail("You don't have this game.", 403);
    try {
      const root = await rootOf(c);
      const id = text(body.id, 100);
      const song = root && (await listing(c, root))?.songs.find((s) => s.id === id);
      // (for a song folder, which of its files)
      const file = song?.parts ? song.parts.find((p) => p.name === text(body.part, 300)) : song;
      if (!file) return fail("That song isn't in the library any more.", 404);
      const res = await drive(c, `/${file.id}`, { alt: "media", supportsAllDrives: "true" }, { id: file.id, key: file.key });
      // (passed straight through; the player's browser checks what's inside)
      return new Response(res.body, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    } catch (e) { return problem(e); }
  },

  /**
   * Admin: builds the song list, a step per call. {restart: true} starts over;
   * {peek: true} only says where things stand. Call again until done.
   */
  async admin_yarg_scan(c, body) {
    const perms = await adminPerms(c.db, c.user);
    if (perms !== null && !perms.includes("site_settings")) return fail("You don't have permission to do that.", 403);
    try {
      const root = await rootOf(c);
      if (!root) return fail("Save the songs folder link first (and the site needs its Drive key).");
      const built = await load(c, INDEX);
      const have = built?.root === root.id ? { songs: built.songs.length, at: built.at, skipped: built.skipped } : null;
      let scan = await load(c, SCAN);
      if (scan?.root !== root.id) scan = null;
      const state = (more) => json({ have, scanning: !!scan, folders: scan ? Object.keys(scan.folders).length : 0, waiting: scan ? scan.waiting.length : 0, found: scan ? listOf(scan).length : 0, skipped: scan?.skipped, ...more });
      if (body.peek === true) return state({ done: false });
      if (!scan || body.restart === true) scan = await begin(c, root);
      const refused = await advance(c, scan);
      if (!refused && !scan.waiting.length && !scan.more.length) {
        const list = { root: root.id, at: c.now, skipped: scan.skipped, songs: listOf(scan) };
        await store(c, INDEX, list);
        await c.env.FILES.delete(SCAN);
        memory = null;
        return json({ done: true, scanning: false, have: { songs: list.songs.length, at: list.at, skipped: list.skipped } });
      }
      await store(c, SCAN, scan);
      return state({ done: false, paused: refused ? [refused.message, refused.why].filter(Boolean).join(" Google said: ") : "" });
    } catch (e) {
      if (e instanceof DriveError) return fail([e.message, e.why].filter(Boolean).join(" Google said: "), 502);
      throw e;
    }
  },
};
