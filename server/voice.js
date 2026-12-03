// Voice and video calls: the API checks who may join which room, then admits
// that browser tab (its socket's "conn" id) in the Hub, which relays WebRTC
// signalling inside the room. Voice, camera and screen go peer to peer (no
// media server, no recording); /api/turn is the relay fallback.
// Rooms: "c<channel>" server voice channels, "p<group>" group calls,
// "d<a>-<b>" one-to-one calls.
import { P, channelPerms, topOf } from "./perms.js";
import { loadServer } from "./servers.js";
import { chatOf } from "./social.js";
import { DAY, fail, int, json, limit, userByName } from "./util.js";

export const VOICE_CAP = 8;
export const RINGS_PER_DAY = 200;
const CONN_RE = /^[0-9a-f]{18}$/;
const ROOM_RE = /^(c\d+|p\d+|d\d+-\d+)$/;
const hub = (env) => env.RT.get(env.RT.idFromName("hub"));
const hubPost = async (c, path, body) => {
  const res = await hub(c.env).fetch("https://hub" + path, { method: "POST", body: JSON.stringify(body) });
  return { ok: res.ok, status: res.status, body: await res.json() };
};

/** Room name, audience and speak right for {channel} | {party} | {with}. */
async function roomOf(c, body) {
  if (body.channel != null) {
    const row = await c.db.prepare("SELECT server_id FROM channels WHERE id = ? AND kind = 'voice'").bind(int(body.channel)).first();
    if (!row) return { error: fail("That voice channel is gone.", 404) };
    const ctx = await loadServer(c.db, row.server_id, false);
    if (!ctx?.memberIds.has(c.user.id)) return { error: fail("You're not in that server.", 404) };
    const ch = ctx.channels.find((x) => x.id === int(body.channel));
    const perms = channelPerms(ctx, c.user.id, ch);
    if (!(perms & P.CONNECT)) return { error: fail("You can't join this voice channel.", 403) };
    return { room: "c" + ch.id, audience: [...ctx.memberIds], speak: !!(perms & P.SPEAK), ctx, ch, label: ch.name };
  }
  const chat = await chatOf(c, body.party != null ? { party: body.party } : { with: body.with });
  if (chat.error) return { error: chat.error };
  if (chat.party != null) return { room: "p" + chat.party, audience: [c.user.id, ...chat.others], speak: true, ring: chat.others, party: chat.party };
  const [a, b] = [c.user.id, chat.other.id].sort((x, y) => x - y);
  return { room: `d${a}-${b}`, audience: [a, b], speak: true, ring: [chat.other.id], dm: chat.other.name };
}

const callEvent = (c, r) => ({ t: "call", from: c.user.name, room: r.room, party: r.party ?? null, dm: r.party == null ? c.user.name : null });

export const voiceRoutes = {
  async voice_join(c, body) {
    if (!c.env.RT) return fail("Voice isn't set up on this server.", 503);
    if (!CONN_RE.test(String(body.conn || ""))) return fail("This tab isn't connected yet. Try again in a moment.", 409);
    const r = await roomOf(c, body);
    if (r.error) return r.error;
    const res = await hubPost(c, "/voice/join", {
      uid: c.user.id, conn: body.conn, name: c.user.name, room: r.room, speak: r.speak, audience: r.audience, cap: VOICE_CAP,
    });
    if (!res.ok) return fail(res.body.error || "Couldn't join voice.", res.status);
    // Ring when this join starts the call (nobody else was in it), and only
    // the people who aren't in it. An older Hub doesn't say who was there.
    const before = Array.isArray(res.body.before) ? new Set(res.body.before) : null;
    const starts = !before || [...before].every((id) => id === c.user.id);
    const ring = (r.ring || []).filter((id) => !before?.has(id));
    const rang = starts && ring.length > 0 && body.ring !== false;
    if (rang) c.notes.push({ ids: ring, event: callEvent(c, r) });
    return json({ room: r.room, speak: r.speak, rang });
  },

  /** Rings the people in a DM or group who aren't in its call (the caller must be in it). */
  async voice_ring(c, body) {
    if (!c.env.RT) return fail("Voice isn't set up on this server.", 503);
    if (body.channel != null) return fail("Voice channels don't ring.", 400);
    const r = await roomOf(c, body);
    if (r.error) return r.error;
    const res = await hubPost(c, "/voice/rooms", { rooms: [r.room] });
    const here = new Set((res.body.rooms?.[r.room] || []).map((m) => m.uid));
    if (!here.has(c.user.id)) return fail("Join the call first.", 409);
    if (!(await limit(c, "ring:" + c.user.id, RINGS_PER_DAY, DAY))) return fail("You've rung people a lot today. Try again tomorrow.", 429);
    const ring = r.ring.filter((id) => !here.has(id));
    if (ring.length) c.notes.push({ ids: ring, event: callEvent(c, r) });
    return json({ ok: true, rang: ring.length });
  },

  /** Says no to a one-to-one call: the caller's call stops ringing. */
  async voice_decline(c, body) {
    if (body.with == null) return fail("Only one-to-one calls can be declined.", 400);
    const chat = await chatOf(c, { with: body.with });
    if (chat.error) return chat.error;
    c.notes.push({ ids: [chat.other.id], event: { t: "calldecline", from: c.user.name } });
    return json({ ok: true });
  },

  async voice_leave(c, body) {
    if (!c.env.RT) return json({ ok: true });
    await hubPost(c, "/voice/leave", {
      uid: c.user.id, conn: CONN_RE.test(String(body.conn || "")) ? body.conn : null, room: ROOM_RE.test(String(body.room || "")) ? body.room : null,
    });
    return json({ ok: true });
  },

  /** Who is in the voice rooms the caller can see: a server's channels, or a call. */
  async voice_rooms(c, body) {
    if (!c.env.RT) return json({ rooms: {} });
    let rooms = [];
    if (body.server != null) {
      const ctx = await loadServer(c.db, body.server, false);
      if (!ctx?.memberIds.has(c.user.id)) return fail("You're not in that server.", 404);
      rooms = ctx.channels.filter((ch) => ch.kind === "voice" && channelPerms(ctx, c.user.id, ch) & P.VIEW_CHANNEL).map((ch) => "c" + ch.id);
    } else {
      const r = await roomOf(c, body);
      if (r.error) return r.error;
      rooms = [r.room];
    }
    const res = await hubPost(c, "/voice/rooms", { rooms });
    return json(res.body);
  },

  /** Server mute: everyone else's browser stops playing that person. */
  async voice_mute(c, body) {
    const r = await roomOf(c, { channel: body.channel });
    if (r.error) return r.error;
    const target = await userByName(c.db, body.name);
    if (!target || !r.ctx.memberIds.has(target.id)) return fail("They aren't in this server.", 404);
    const perms = channelPerms(r.ctx, c.user.id, r.ch);
    if (!(perms & P.MUTE_MEMBERS) || (target.id !== c.user.id && topOf(r.ctx, c.user.id) <= topOf(r.ctx, target.id))) {
      return fail("You can't server-mute them.", 403);
    }
    await hubPost(c, "/voice/smute", { room: r.room, uid: target.id, muted: body.muted !== false });
    return json({ ok: true });
  },
};
