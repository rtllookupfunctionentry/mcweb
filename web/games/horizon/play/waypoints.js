// Waypoints across devices (on the site only). The game keeps a server's waypoints in
// `game/horizon-map/mp_<server>/waypoints.json` (crates/horizon-client-render/src/map_waypoints.rs),
// read when the player joins and rewritten on every change. Before the game starts, the
// account's copies come down from the site (/api/hz_waypoints_get); every save the I/O worker
// sees goes back up (/api/hz_waypoints_put). Singleplayer worlds (sp_*) stay on their device:
// the same world name on another device is another world.
//
// What was last synced, per account and server, is remembered in this browser, so each side
// can tell who changed: only this device -> send it; only the site -> take it; both -> both
// lists merged. Off the site (no /api) none of this runs.

const KEY = /^mp_[A-Za-z0-9_.-]{1,80}$/;
const MAX = 64 * 1024;
let me = null; // the account id from the site (null: not syncing)
const sending = new Map(); // key -> timer

const baseKey = (k) => `hzwp:${me}:${k}`;
function base(k) {
  try {
    return localStorage.getItem(baseKey(k));
  } catch {
    return null;
  }
}
function setBase(k, text) {
  try {
    localStorage.setItem(baseKey(k), text);
  } catch {}
}

async function api(route, body, keepalive = false) {
  const res = await fetch(`/api/${route}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-launcher": "1" },
    body: JSON.stringify(body || {}),
    credentials: "same-origin",
    keepalive,
  });
  if (!res.ok) throw new Error(`${route}: ${res.status}`);
  return res.json();
}

function list(text) {
  try {
    const l = JSON.parse(text)?.waypoints;
    return Array.isArray(l) ? l : [];
  } catch {
    return [];
  }
}
const id = (w) => `${w.name}|${w.x}|${w.y}|${w.z}|${w.dim}`;

/** Both lists, this device's order first; a waypoint on both sides once. */
function merge(local, remote) {
  const out = list(local);
  const seen = new Set(out.map(id));
  for (const w of list(remote)) if (!seen.has(id(w))) out.push(w), seen.add(id(w));
  return JSON.stringify({ waypoints: out });
}

async function put(k, text, keepalive = false) {
  await api("hz_waypoints_put", { k, v: text }, keepalive);
  setBase(k, text);
}

/**
 * Before the game starts. `read(path)` / `write(path, bytes)` are page.js's private-storage
 * helpers, `dir` the game folder. Never throws, and gives up after a few seconds so a slow
 * network doesn't hold the game back.
 */
export async function pull({ dir, read, write, folderNames }) {
  const work = (async () => {
    const got = await api("hz_waypoints_get");
    if (!got?.me) return;
    me = got.me;
    const remote = new Map((got.files || []).map((f) => [f.k, f.v]));
    const keys = new Set([...remote.keys(), ...(await folderNames(`${dir}/horizon-map`)).filter((k) => KEY.test(k))]);
    for (const k of keys) {
      try {
        const path = `${dir}/horizon-map/${k}/waypoints.json`;
        const local = await read(path);
        const server = remote.get(k) ?? null;
        const was = base(k);
        if (local === server) {
          if (local !== null) setBase(k, local);
        } else if (server === null) {
          if (local && list(local).length) await put(k, local); // from before the sync, or new here
        } else if (local === null || local === was) {
          await write(path, new TextEncoder().encode(server));
          setBase(k, server);
        } else if (server === was) {
          await put(k, local);
        } else {
          const both = merge(local, server);
          await write(path, new TextEncoder().encode(both));
          await put(k, both);
        }
      } catch (e) {
        console.warn("waypoints sync:", k, e);
      }
    }
  })().catch((e) => console.warn("waypoints sync off:", e?.message || e));
  await Promise.race([work, new Promise((r) => setTimeout(r, 4000))]);
}

/** The I/O worker saw the game save a server's waypoints. */
export function saved(k, text) {
  if (me === null || !KEY.test(k) || typeof text !== "string" || text.length > MAX) return;
  if (text === base(k)) return;
  // A few saves in a row (adding, renaming, recolouring) go up as one.
  const send = (keepalive) => {
    clearTimeout(sending.get(k)?.timer);
    sending.delete(k);
    return put(k, text, keepalive).catch((e) => console.warn("waypoints not sent:", e?.message || e));
  };
  clearTimeout(sending.get(k)?.timer);
  sending.set(k, { timer: setTimeout(() => send(false), 1500), send });
}

// Closing the tab right after a change still sends it.
addEventListener("pagehide", () => {
  for (const { send } of [...sending.values()]) send(true);
});
