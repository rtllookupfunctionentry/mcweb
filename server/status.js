// AH: the public status page. Cheap health checks (kept 30 s), and the recent
// problems an admin wrote (announcements of kind 'incident').
import { json } from "./util.js";

const DAY = 86_400_000;

// ---- AH: status ----
let statusMemo = null;
async function timed(fn) {
  const t = Date.now();
  try {
    await Promise.race([fn(), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 6000))]);
    return { state: Date.now() - t > 2000 ? "slow" : "up", ms: Date.now() - t };
  } catch { return { state: "down", ms: null }; }
}
async function statusNow(env) {
  if (statusMemo && Date.now() - statusMemo.at < 60_000) return statusMemo.value;
  const hubGet = async () => {
    const res = await env.RT.get(env.RT.idFromName("hub")).fetch("https://hub/health", { method: "POST", body: "{}" });
    if (!res.ok) throw new Error("hub");
    return res.json();
  };
  let turn = false;
  const [api, relay, files] = await Promise.all([
    timed(() => env.DB.prepare("SELECT 1 FROM settings LIMIT 1").first()),
    timed(async () => { turn = !!(await hubGet()).turn; }),
    timed(async () => { if (!env.FILES) throw new Error("no bucket"); await env.FILES.list({ limit: 1 }); }),
  ]);
  const value = {
    checked: Date.now(),
    parts: [
      { name: "Site and accounts", ...api },
      { name: "Online rooms and chat", ...relay },
      { name: "Voice calls", ...(relay.state === "down" ? relay : { state: turn ? relay.state : "slow", ms: relay.ms }), note: relay.state !== "down" && !turn ? "The backup call relay is off" : null },
      { name: "Game file downloads", ...files },
    ],
  };
  statusMemo = { at: Date.now(), value };
  return value;
}

export const publicStatusRoutes = {
  async status(c) {
    const status = await statusNow(c.env);
    let incidents = [];
    try {
      incidents = (await c.db.prepare("SELECT body, starts, ends FROM announcements WHERE kind = 'incident' AND starts <= ? AND (ends IS NULL OR ends > ?) ORDER BY starts DESC LIMIT 20")
        .bind(c.now, c.now - 14 * DAY).all()).results.map((r) => ({ text: r.body, starts: r.starts, ends: r.ends && r.ends <= c.now ? r.ends : null }));
    } catch (e) { console.warn("status incidents", e?.message || e); }
    return json({ ...status, incidents });
  },
};
