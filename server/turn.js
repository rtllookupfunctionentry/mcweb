// Relay (TURN) credentials for a friend's world, a call or a stream when the direct
// connection is blocked. Signed-in accounts only, as often as they're needed: what
// limits the cost is the data caps in rt/turn.js (per account and for the whole site).
// A game reuses its credentials for 4 hours, and calls ask for 1 hour and renew.
import { fail, json } from "./util.js";

const hub = (env) => env.RT.get(env.RT.idFromName("hub"));

export const turnRoutes = {
  async turn(c, ask) {
    if (!c.env.RT) return fail("The relay isn't set up on this site.", 503);
    const ttl = Number(ask?.ttl) || undefined; // seconds; the hub keeps it between 1 and 4 hours
    const res = await hub(c.env).fetch("https://hub/turn/issue", { method: "POST", body: JSON.stringify({ uid: c.user.id, ttl }) });
    const body = await res.json().catch(() => ({}));
    return res.ok ? json(body) : fail(body.error || "The relay isn't available right now.", res.status);
  },
};
