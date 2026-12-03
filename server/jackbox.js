// Jackbox sessions: the host (an admin) streams a Jackbox game from the Launcher
// Streaming app and posts its room code here. Everyone signed in then sees a
// banner, watches the host's stream, and plays from the Jackbox player page
// served by the partylobby proxy (jackbox-proxy/), so jackbox.tv itself never
// has to load on their network.
//
// One session at a time, in settings "jackbox-session": { host, code, started }.
// It only counts while the host's stream is live (streaming.js lease), so a
// closed app or a stopped stream ends it without anyone pressing End.
import { adminPerms } from "./auth.js";
import { fail, json, putSetting, setting, userById } from "./util.js";

const KEY = "jackbox-session";
const CODE_RE = /^[A-Z]{4}$/;
const LIVE_MS = 75_000; // (streaming.js leaseMs)

async function liveStream(c, userId) {
  const row = await c.db.prepare("SELECT v FROM settings WHERE k = ? AND updated > ?").bind(`stream-live:${userId}`, c.now - LIVE_MS).first();
  return row ? JSON.parse(row.v) : null;
}

async function current(c) {
  const raw = await setting(c.db, KEY);
  if (!raw) return null;
  const s = JSON.parse(raw);
  const live = await liveStream(c, s.host);
  if (!live) return null;
  const host = await userById(c.db, s.host);
  if (!host) return null;
  return { host: host.id, hostName: host.display_name || host.name, code: s.code, started: s.started, mode: live.mode };
}

const canHost = async (c) => {
  const perms = await adminPerms(c.db, c.user);
  return perms === null || perms.length > 0;
};

const announce = (c) => c.notes.push({ ids: "all", event: { t: "jackbox" } });

export const jackboxRoutes = {
  async jackbox_state(c) {
    return json({ session: await current(c), canHost: await canHost(c) });
  },

  // body.code: the 4-letter room code on the host's screen. Starts a session or changes its code.
  async jackbox_start(c, body) {
    if (!(await canHost(c))) return fail("Only admins can host Jackbox.", 403);
    const code = String(body.code || "").trim().toUpperCase();
    if (!CODE_RE.test(code)) return fail("Enter the 4-letter room code from the game.");
    if (!(await liveStream(c, c.user.id))) return fail("Go live on Streaming first, so people can see the game.");
    const old = await current(c);
    if (old && old.host !== c.user.id) return fail(`${old.hostName} is already hosting Jackbox.`, 409);
    await putSetting(c, KEY, JSON.stringify({ host: c.user.id, code, started: old?.started || c.now }));
    announce(c);
    return json({ session: await current(c), canHost: true });
  },

  async jackbox_end(c) {
    const raw = await setting(c.db, KEY);
    if (raw && JSON.parse(raw).host !== c.user.id && (await adminPerms(c.db, c.user)) !== null) return fail("Only the host can end it.", 403);
    await putSetting(c, KEY, null);
    announce(c);
    return json({ session: null, canHost: await canHost(c) });
  },
};
