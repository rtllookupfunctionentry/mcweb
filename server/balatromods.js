// Balatro mods players add with one press. The owner keeps each mod's zip in
// Google Drive ("anyone with the link"); the site fetches it with the Drive API
// (secret DRIVE_API_KEY) and passes it to the player's browser. Players only
// ever name a mod on the list, never a Drive file, and only the exact file that
// was approved is passed on (size + SHA-256).
// Setup and limits: docs/BALATRO-MODS.md.
import { inspectMod } from "../web/games/balatro/mods.js";
import { MOD_CATALOG } from "../web/games/balatro/mod-catalog.js";
import { adminPerms } from "./auth.js";
import { gameGate } from "./games.js";
import { audit, fail, int, json, text } from "./util.js";

const MAX_BYTES = 40e6; // (the loader's own limit, web/games/balatro/mods.js)
const MAX_LISTED = 100;
const DRIVE_API = "https://www.googleapis.com/drive/v3/files/";

const canManage = async (c) => {
  const have = await adminPerms(c.db, c.user);
  return have === null || have.includes("game_registry");
};
const denied = () => fail("You don't have permission to do that.", 403);

class DriveError extends Error {}

/** The file id (and resource key, which some older shared files need) from a Drive link or a bare id. */
export function driveRef(link) {
  const s = String(link || "").trim();
  if (/^[A-Za-z0-9_-]{20,100}$/.test(s)) return { id: s, key: "" };
  let url;
  try { url = new URL(s); } catch { return null; }
  if (url.protocol !== "https:" || !["drive.google.com", "drive.usercontent.google.com", "docs.google.com"].includes(url.hostname)) return null;
  const id = /\/file\/d\/([A-Za-z0-9_-]{20,100})(\/|$)/.exec(url.pathname)?.[1] || url.searchParams.get("id") || "";
  const key = url.searchParams.get("resourcekey") || "";
  return /^[A-Za-z0-9_-]{20,100}$/.test(id) && /^[A-Za-z0-9_-]{0,100}$/.test(key) ? { id, key } : null;
}

// (testing only: a stand-in for Google on this same PC, and only when the site itself is on this PC)
function apiBase(c) {
  const stand = c.env.DRIVE_API_BASE;
  const here = new URL(c.request.url).hostname;
  return stand && /^(localhost|127\.0\.0\.1)$/.test(here) && /^http:\/\/127\.0\.0\.1:\d+\//.test(stand) ? stand : DRIVE_API;
}

/** The folder id (and resource key) from a Drive folder link or a bare id. */
export function folderRef(link) {
  const s = String(link || "").trim();
  if (/^[A-Za-z0-9_-]{20,100}$/.test(s)) return { id: s, key: "" };
  let url;
  try { url = new URL(s); } catch { return null; }
  if (url.protocol !== "https:" || url.hostname !== "drive.google.com") return null;
  const id = /\/folders\/([A-Za-z0-9_-]{20,100})(\/|$)/.exec(url.pathname)?.[1] || "";
  const key = url.searchParams.get("resourcekey") || "";
  return id && /^[A-Za-z0-9_-]{0,100}$/.test(key) ? { id, key } : null;
}

// (keyOf: whose resource key to send; for a folder listing that's the folder, not a file)
async function drive(c, ref, params, keyOf = ref) {
  if (!c.env.DRIVE_API_KEY) throw new DriveError("The Google Drive key isn't set up on this site yet.");
  const url = new URL(ref.id ? apiBase(c) + ref.id : apiBase(c).replace(/\/$/, ""));
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers = { "x-goog-api-key": c.env.DRIVE_API_KEY };
  if (keyOf.key) headers["x-goog-drive-resource-keys"] = `${keyOf.id}/${keyOf.key}`;
  let res;
  try { res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) }); }
  catch { throw new DriveError("Google Drive didn't answer. Try again in a minute."); }
  if (res.ok) return res;
  const why = (await res.text().catch(() => "")).slice(0, 2000);
  console.warn("drive", res.status, why.slice(0, 300));
  if (res.status === 404) throw new DriveError("Google Drive has no file there that anyone with the link can see.");
  if (/rateLimit|quota|downloadQuotaExceeded/i.test(why) || res.status === 429) throw new DriveError("Google Drive has limited downloads for now. Try again later.");
  if (/API key not valid|API_KEY_INVALID|accessNotConfigured|SERVICE_DISABLED|has not been used|are blocked/i.test(why)) throw new DriveError("Google refused the site's Drive key. Check the key and that the Drive API is on.");
  throw new DriveError(`Google Drive refused the download (${res.status}).`);
}

/** The bytes, never more than MAX_BYTES of them. */
async function read(res) {
  const parts = [];
  let size = 0;
  for (const reader = res.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) { reader.cancel().catch(() => {}); throw new DriveError("That file is over 40 MB."); }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

const hashOf = async (bytes) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Fetches the file behind a link and checks it's a mod that can run here. Returns what to store. */
async function check(c, ref) {
  const meta = await (await drive(c, ref, { fields: "name,size,trashed", supportsAllDrives: "true" })).json();
  if (meta.trashed) throw new DriveError("That file is in the Drive bin.");
  const name = String(meta.name || "");
  if (!/\.(zip|tar\.gz|tgz)$/i.test(name)) throw new DriveError("The Drive file has to be the mod's .zip (or .tar.gz).");
  if (Number(meta.size) > MAX_BYTES) throw new DriveError("That file is over 40 MB.");
  const bytes = await read(await drive(c, ref, { alt: "media", supportsAllDrives: "true" }));
  let mod;
  try { mod = await inspectMod(name, bytes); }
  catch (e) { throw new DriveError(e.message); }
  if (mod.paths.some((p) => /(^|\/)(game\.love|balatro\.(love|exe))$/i.test(p))) throw new DriveError("That zip has the game itself in it. Only list the mod's own files.");
  // (Lovely mods, Steamodded and its mods, Balamod and its mods all load; inspectMod refuses anything else)
  return { file: name.slice(0, 120), size: bytes.length, sha: await hashOf(bytes), bytes };
}

const problem = (e) => {
  if (e instanceof DriveError) return fail(e.message, 502);
  throw e;
};

const adminList = async (c) => ({
  keySet: !!c.env.DRIVE_API_KEY,
  mods: (await c.db.prepare("SELECT * FROM balatro_mods ORDER BY title COLLATE NOCASE").all()).results.map((m) => ({
    id: m.id, title: m.title, about: m.about, author: m.author, source: m.source, license: m.license,
    link: `https://drive.google.com/file/d/${m.drive_id}/view${m.drive_key ? `?resourcekey=${m.drive_key}` : ""}`,
    file: m.file, size: m.size, listed: !!m.listed, changed: !!m.changed, updated: m.updated,
  })),
});

/** The approved zip, from this site's cache if it passed through lately (kinder to Drive's limits). */
async function approved(c, row) {
  const cache = globalThis.caches?.default;
  const at = cache && new Request(new URL(`/__balatro-mod/${row.sha}`, c.request.url));
  const had = at && (await cache.match(at).catch(() => null));
  if (had) return new Uint8Array(await had.arrayBuffer());
  const bytes = await read(await drive(c, { id: row.drive_id, key: row.drive_key }, { alt: "media", supportsAllDrives: "true" }));
  if (bytes.length !== row.size || (await hashOf(bytes)) !== row.sha) {
    await c.db.prepare("UPDATE balatro_mods SET changed = 1 WHERE id = ?").bind(row.id).run();
    throw new DriveError("This mod's file changed, so it's paused until it has been checked again.");
  }
  if (at) await cache.put(at, new Response(bytes.slice(), { headers: { "content-type": "application/zip", "cache-control": "public, max-age=86400" } })).catch(() => {});
  return bytes;
}

export const balatroModRoutes = {
  /** What a player can add. Nothing about Drive leaves the server. */
  async balatro_mods(c) {
    const gate = await gameGate(c.db, c.user, "/games/balatro/");
    if (!gate.ok) return fail("You don't have this game.", 403);
    const rows = (await c.db.prepare("SELECT id, title, about, author, source, license, file, size, sha FROM balatro_mods WHERE listed = 1 AND changed = 0 ORDER BY title COLLATE NOCASE LIMIT ?").bind(MAX_LISTED).all()).results;
    return json({ mods: rows.map((m) => ({ id: m.id, title: m.title, about: m.about, author: m.author, source: m.source, license: m.license, file: m.file, size: m.size, version: m.sha.slice(0, 16) })) });
  },

  async balatro_mod_file(c, body) {
    const gate = await gameGate(c.db, c.user, "/games/balatro/");
    if (!gate.ok) return fail("You don't have this game.", 403);
    const row = await c.db.prepare("SELECT * FROM balatro_mods WHERE id = ? AND listed = 1 AND changed = 0").bind(int(body.id)).first();
    if (!row) return fail("That mod isn't available any more.", 404);
    try {
      const bytes = await approved(c, row);
      return new Response(bytes, { headers: { "content-type": "application/zip", "content-length": String(bytes.length), "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    } catch (e) { return problem(e); }
  },

  async admin_balatro_mods(c) {
    if (!(await canManage(c))) return denied();
    return json(await adminList(c));
  },

  /** Add a mod, or change one. The Drive file is fetched and checked every time. */
  async admin_balatro_mod_save(c, body) {
    if (!(await canManage(c))) return denied();
    const ref = driveRef(body.link);
    if (!ref) return fail("Paste the file's Google Drive link.");
    const title = text(body.title, 60), about = text(body.about, 200).replace(/\s+/g, " "), author = text(body.author, 80);
    const source = text(body.source, 300), license = text(body.license, 200);
    if (!title || !author) return fail("Give the mod's name and who made it.");
    if (!/^https:\/\/[^\s"'<>]+$/.test(source)) return fail("The source link has to start with https://.");
    if (!license) return fail("Say what lets you share it: its license, or that the author said yes.");
    if (body.allowed !== true) return fail("Tick the box to confirm you're allowed to share it.");
    const id = int(body.id);
    if (!id && (await c.db.prepare("SELECT COUNT(*) AS n FROM balatro_mods").first()).n >= MAX_LISTED) return fail(`The list holds ${MAX_LISTED} mods.`);
    let got;
    try { got = await check(c, ref); } catch (e) { return problem(e); }
    // (two mods from files of the same name would replace each other in a player's browser)
    const stem = (f) => f.replace(/\.(zip|tar\.gz|tgz)$/i, "").replace(/-(main|master)$/i, "").slice(0, 60).toLowerCase();
    const others = (await c.db.prepare("SELECT title, file FROM balatro_mods WHERE id != ?").bind(id).all()).results;
    const twin = others.find((o) => stem(o.file) === stem(got.file));
    if (twin) return fail(`${twin.title} uses a file with the same name. Rename this zip in Drive.`);
    const values = [title, about, author, source, license, ref.id, ref.key, got.file, got.size, got.sha];
    if (id) {
      const done = await c.db.prepare("UPDATE balatro_mods SET title = ?, about = ?, author = ?, source = ?, license = ?, drive_id = ?, drive_key = ?, file = ?, size = ?, sha = ?, changed = 0, updated = ? WHERE id = ?")
        .bind(...values, c.now, id).run();
      if (!done.meta.changes) return fail("That mod is gone.", 404);
    } else {
      await c.db.prepare("INSERT INTO balatro_mods (title, about, author, source, license, drive_id, drive_key, file, size, sha, added, added_by, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(...values, c.now, c.user.id, c.now).run();
    }
    await audit(c, id ? "admin.balatro_mod_edit" : "admin.balatro_mod_add", "balatro_mod", id || "new", { title, license, source });
    return json(await adminList(c));
  },

  /** The mod zips in a shared Drive folder, filled in from mod-catalog.js. Admin then adds each one with admin_balatro_mod_save. */
  async admin_balatro_mod_folder(c, body) {
    if (!(await canManage(c))) return denied();
    const ref = folderRef(body.link);
    if (!ref) return fail("Paste the folder's Google Drive link.");
    const files = [];
    try {
      let page = "";
      do {
        // (files.list is the same endpoint with no file id: ref "" gives .../files?q=...)
        const params = { q: `'${ref.id}' in parents and trashed = false`, fields: "nextPageToken,files(id,name,size,resourceKey,mimeType)", pageSize: "200", supportsAllDrives: "true", includeItemsFromAllDrives: "true" };
        if (page) params.pageToken = page;
        const got = await (await drive(c, { id: "", key: "" }, params, ref)).json();
        files.push(...(got.files || []));
        page = got.nextPageToken || "";
      } while (page && files.length < 500);
    } catch (e) { return problem(e); }
    const listed = new Set((await c.db.prepare("SELECT drive_id FROM balatro_mods").all()).results.map((r) => r.drive_id));
    const mods = files.filter((f) => /\.(zip|tar\.gz|tgz)$/i.test(f.name || ""))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)))
      .map((f) => {
        const known = MOD_CATALOG[f.name] || null;
        return {
          file: f.name, size: Number(f.size) || 0,
          link: `https://drive.google.com/file/d/${f.id}/view${f.resourceKey ? `?resourcekey=${f.resourceKey}` : ""}`,
          onList: listed.has(f.id), known: !!known, ...(known || { title: "", about: "", author: "", source: "", license: "" }),
        };
      });
    return json({ mods });
  },

  /** Hide, show, approve a changed file, or delete. */
  async admin_balatro_mod_act(c, body) {
    if (!(await canManage(c))) return denied();
    const row = await c.db.prepare("SELECT * FROM balatro_mods WHERE id = ?").bind(int(body.id)).first();
    if (!row) return fail("That mod is gone.", 404);
    if (body.action === "hide" || body.action === "show") await c.db.prepare("UPDATE balatro_mods SET listed = ? WHERE id = ?").bind(body.action === "show" ? 1 : 0, row.id).run();
    else if (body.action === "delete") await c.db.prepare("DELETE FROM balatro_mods WHERE id = ?").bind(row.id).run();
    else if (body.action === "approve") {
      let got;
      try { got = await check(c, { id: row.drive_id, key: row.drive_key }); } catch (e) { return problem(e); }
      await c.db.prepare("UPDATE balatro_mods SET file = ?, size = ?, sha = ?, changed = 0, updated = ? WHERE id = ?").bind(got.file, got.size, got.sha, c.now, row.id).run();
    } else return fail("Unknown action.");
    await audit(c, `admin.balatro_mod_${body.action}`, "balatro_mod", row.id, { title: row.title });
    return json(await adminList(c));
  },
};
