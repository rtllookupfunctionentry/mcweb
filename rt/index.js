// Launcher live updates: one Durable Object holding every signed-in tab's
// WebSocket, tagged by user id. The Pages Function authenticates sockets and
// posts here; nothing else reaches it (no public route).
//
// It also does four relay jobs:
//  - pushes: {ids, event} batches from the API go to those users' tabs;
//  - world matchmaking: the PeerJS-style /relay sockets lan-peer.js speaks;
//  - voice signalling: the API admits a tab ("conn") to a voice room after
//    checking permissions; tabs in the same room swap WebRTC offers, answers
//    and ICE candidates through here. Voice, camera and screen go peer to peer;
//    only while that direct connection isn't up does voice come through here
//    ("va" messages, passed on and never kept, within a daily cap). Nothing is
//    recorded;
//  - relay (TURN) credentials for friends whose networks block direct
//    connections, within usage caps (turn.js);
//  - the admin panel's site usage numbers, and each player's live messages (usage.js).
import { DurableObject } from "cloudflare:workers";
import { CHECK_EVERY_MS, TurnRelay } from "./turn.js";
import { LiveCounts, SiteUsage } from "./usage.js";
import { Table } from "./tables.js";
// (the casino tables: one Table Durable Object each, see tables.js; the hub only passes sockets on)
export { Table };

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
// Voice through the site (web/social/voice.js): at most this many messages a
// day, site-wide. Each counts as a twentieth of a Durable Object request, so a
// day at the cap is 50,000 requests: about 22 cents a month past the plan's
// allowance even if every day hit it. (Not exported: a Worker's main module
// may only export handlers and classes.)
const VA_PER_DAY = 1_000_000;
const randomConn = () => [...crypto.getRandomValues(new Uint8Array(9))].map((b) => b.toString(16).padStart(2, "0")).join("");

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Matchmaking sockets heartbeat every 5 s, and launcher tabs send the same text to keep
    // their connection open (web/social/core.js); answer those without waking up, so they
    // cost no request. (Only one auto-response pair is allowed, so both use this one.)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"HEARTBEAT"}', '{"type":"PONG"}'));
    this.turn = new TurnRelay(ctx.storage, env);
    this.usage = new SiteUsage(env);
    this.live = new LiveCounts(ctx.storage);
    this.va = null; // { day, n, saved }: voice-through-the-site messages today
    this.vaTold = new WeakSet(); // sockets told the cap is used up
  }

  userSockets() {
    return this.ctx.getWebSockets().filter((ws) => this.ctx.getTags(ws).some((t) => t.startsWith("u")));
  }
  info(ws) {
    try { return ws.deserializeAttachment() || {}; } catch { return {}; }
  }
  setInfo(ws, info) { ws.serializeAttachment(info); }
  send(ws, msg) { try { ws.send(typeof msg === "string" ? msg : JSON.stringify(msg)); } catch { /* closing */ } }

  roomMembers(room) {
    return this.userSockets().filter((ws) => this.info(ws).room === room);
  }
  /** The tab `conn` if it's in `room` (sockets are tagged "c<conn>"). */
  inRoom(room, conn) {
    const ws = this.ctx.getWebSockets("c" + conn)[0];
    return ws && this.info(ws).room === room ? ws : null;
  }
  /** Counts one voice-through-the-site message; false once today's cap is used up. */
  async vaAllowed(now) {
    const day = isoDay(now);
    if (this.va?.day !== day) {
      if (this.va) await this.ctx.storage.delete("va:" + this.va.day);
      const n = (await this.ctx.storage.get("va:" + day)) || 0;
      this.va = { day, n, saved: n };
    }
    if (this.va.n >= VA_PER_DAY) return false;
    if (++this.va.n - this.va.saved >= 2000) {
      this.va.saved = this.va.n;
      await this.ctx.storage.put("va:" + day, this.va.n);
    }
    return true;
  }
  roomState(room) {
    return this.roomMembers(room).map((ws) => {
      const i = this.info(ws);
      return {
        conn: i.conn, uid: i.uid, name: i.name, muted: !!i.muted, deaf: !!i.deaf, smute: !!i.smute, speak: i.speak !== false, since: i.since,
        video: !!i.video, screen: !!i.screen,
      };
    });
  }
  async announce(room) {
    const members = this.roomState(room);
    for (const ws of this.roomMembers(room)) this.send(ws, { t: "vroom", room, members });
    const audience = (await this.ctx.storage.get("aud:" + room)) || [];
    const msg = JSON.stringify({ t: "voice", room, count: members.length });
    for (const uid of new Set(audience)) for (const ws of this.ctx.getWebSockets("u" + uid)) this.send(ws, msg);
    if (!members.length) await this.ctx.storage.delete("aud:" + room);
  }
  async leave(ws) {
    const info = this.info(ws);
    if (!info.room) return;
    const room = info.room;
    this.setInfo(ws, { uid: info.uid, conn: info.conn });
    this.send(ws, { t: "vroom", room: null, members: [] });
    await this.announce(room);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/ws") {
      const pair = new WebSocketPair();
      const uid = request.headers.get("x-uid");
      const conn = randomConn();
      this.ctx.acceptWebSocket(pair[1], ["u" + uid, "c" + conn]);
      this.setInfo(pair[1], { uid: Number(uid), conn });
      pair[1].send(JSON.stringify({ t: "hello", conn }));
      const proto = request.headers.get("sec-websocket-protocol");
      return new Response(null, { status: 101, webSocket: pair[0], headers: proto ? { "sec-websocket-protocol": proto.split(",")[0].trim() } : {} });
    }
    if (url.pathname.startsWith("/table/")) {
      // Casino tables: /table/<game>/<n>/ws (a player's socket) or /info (who is seated).
      const m = url.pathname.match(/^\/table\/(blackjack|holdem|roulette)\/(\d{1,2})\//);
      if (!m || !this.env.TABLE) return new Response("not found", { status: 404 });
      return this.env.TABLE.get(this.env.TABLE.idFromName(`${m[1]}:${Number(m[2])}`)).fetch(request);
    }
    if (url.pathname === "/relay") {
      // World-code matchmaking (the PeerJS server protocol lan-peer.js speaks):
      // register an id, then forward {type, dst, payload} to whoever holds dst.
      const tag = "r" + url.searchParams.get("id");
      const taken = this.ctx.getWebSockets(tag).length > 0;
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], [tag]);
      pair[1].send(JSON.stringify({ type: taken ? "ID-TAKEN" : "OPEN" }));
      if (taken) pair[1].close(1000, "taken");
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (request.method !== "POST") return new Response("not found", { status: 404 });
    const body = await request.json();

    if (url.pathname === "/notify") {
      for (const { ids, event } of body) {
        const text = JSON.stringify(event);
        const targets = ids === "all" ? this.userSockets() : [...new Set(ids)].flatMap((id) => this.ctx.getWebSockets("u" + id));
        for (const ws of targets) this.send(ws, text);
      }
      return new Response("ok");
    }
    if (url.pathname === "/voice/join") {
      const { uid, conn, name, room, speak, audience, cap } = body;
      const ws = this.ctx.getWebSockets("u" + uid).find((s) => this.info(s).conn === conn);
      if (!ws) return json({ error: "This tab isn't connected. Reload and try again." }, 404);
      const here = this.roomMembers(room);
      if (!here.includes(ws) && here.length >= cap) return json({ error: `That voice channel is full (${cap} people).` }, 409);
      // Who was already in the call (the API rings only when a call starts).
      const already = [...new Set(here.filter((s) => s !== ws).map((s) => this.info(s).uid))];
      // One voice room per person: joining here leaves any other tab's room.
      for (const other of this.ctx.getWebSockets("u" + uid)) {
        if (other !== ws && this.info(other).room) await this.leave(other);
      }
      const before = this.info(ws).room;
      if (before && before !== room) await this.leave(ws);
      const smuted = (await this.ctx.storage.get("smute:" + room)) || [];
      this.setInfo(ws, { uid, conn, name, room, speak, muted: false, deaf: false, smute: smuted.includes(uid), since: Date.now() });
      const old = (await this.ctx.storage.get("aud:" + room)) || [];
      await this.ctx.storage.put("aud:" + room, [...new Set([...old, ...audience])].slice(0, 400));
      await this.announce(room);
      return json({ ok: true, before: already });
    }
    if (url.pathname === "/voice/leave") {
      // With a room, only if the tab is still in that room (a late leave
      // mustn't take it out of the call it moved to).
      for (const ws of this.ctx.getWebSockets("u" + body.uid)) {
        const info = this.info(ws);
        if ((!body.conn || info.conn === body.conn) && (!body.room || info.room === body.room)) await this.leave(ws);
      }
      return json({ ok: true });
    }
    if (url.pathname === "/turn/issue") {
      // The API has checked the account and its daily limit; ttl is what the page asked for.
      const now = Date.now();
      const out = await this.turn.issue(Number(body.uid), now, body.ttl);
      if (!out.error && !(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(now + CHECK_EVERY_MS);
      return json(out.error ? { error: out.error } : out, out.status || 200);
    }
    if (url.pathname === "/usage") {
      // The API has checked the admin; from/to are the billing cycle's days so far.
      const DAY = /^\d{4}-\d\d-\d\d$/;
      if (!DAY.test(body.from) || !DAY.test(body.to)) return json({ error: "bad days" }, 400);
      // (history: an earlier first day for the per-day numbers the page forecasts from)
      const history = DAY.test(body.history || "") && body.history < body.from ? body.history : body.from;
      const out = await this.usage.read(body.from, body.to, Date.now(), !!body.fresh, history);
      return json(out.usage.error ? { error: out.usage.error } : out, out.usage.error ? 503 : 200);
    }
    if (url.pathname === "/usage/players") {
      // The API has checked the admin: each player's live messages a day.
      const DAY = /^\d{4}-\d\d-\d\d$/;
      if (!DAY.test(body.from) || !DAY.test(body.to)) return json({ error: "bad days" }, 400);
      return json({ days: await this.live.read(body.from, body.to, Date.now()) });
    }
    if (url.pathname === "/voice/rooms") {
      return json({ rooms: Object.fromEntries(body.rooms.map((r) => [r, this.roomState(r)])) });
    }
    if (url.pathname === "/health") {
      // The status page: the hub answers, and whether the TURN relay is set up.
      return json({ ok: true, turn: !!(this.env.TURN_KEY_ID && this.env.TURN_KEY_API_TOKEN) });
    }
    if (url.pathname === "/voice/all") {
      // Every call going on right now (admin "who's online", and "join their call too").
      const rooms = {};
      for (const ws of this.userSockets()) {
        const room = this.info(ws).room;
        if (room && !rooms[room]) rooms[room] = this.roomState(room);
      }
      return json({ rooms });
    }
    if (url.pathname === "/voice/smute") {
      const list = new Set((await this.ctx.storage.get("smute:" + body.room)) || []);
      if (body.muted) list.add(body.uid); else list.delete(body.uid);
      if (list.size) await this.ctx.storage.put("smute:" + body.room, [...list]);
      else await this.ctx.storage.delete("smute:" + body.room);
      for (const ws of this.roomMembers(body.room)) {
        const info = this.info(ws);
        if (info.uid === body.uid) this.setInfo(ws, { ...info, smute: !!body.muted });
      }
      await this.announce(body.room);
      return json({ ok: true });
    }
    return new Response("not found", { status: 404 });
  }

  async webSocketMessage(ws, message) {
    const tags = this.ctx.getTags(ws);
    const userTag = tags.find((t) => t.startsWith("u"));
    if (userTag) await this.live.add(Number(userTag.slice(1)), Date.now());
    if (message === "ping") { this.send(ws, "pong"); return; }
    if (typeof message !== "string" || message.length > 65536) return;
    let m;
    try { m = JSON.parse(message); } catch { return; }
    if (!m || typeof m !== "object") return;

    const relayTag = tags.find((t) => t.startsWith("r"));
    if (relayTag) {
      if (typeof m.dst !== "string" || m.type === "HEARTBEAT") return;
      const peers = this.ctx.getWebSockets("r" + m.dst);
      if (!peers.length) { this.send(ws, { type: "EXPIRE", src: m.dst }); return; }
      const out = JSON.stringify({ type: String(m.type), src: relayTag.slice(1), dst: m.dst, payload: m.payload });
      for (const peer of peers) this.send(peer, out);
      return;
    }

    // Voice signalling, and voice through the site, between tabs in the same room only.
    const me = this.info(ws);
    if (m.t === "va" && me.room && Array.isArray(m.to) && typeof m.d === "string" && m.d.length <= 4096) {
      if (!(await this.vaAllowed(Date.now()))) {
        if (!this.vaTold.has(ws)) { this.vaTold.add(ws); this.send(ws, { t: "va-off" }); }
        return;
      }
      // (an empty one says "still here"; server-muted people and listeners send no sound)
      const d = me.smute || me.speak === false ? "" : m.d;
      const out = JSON.stringify({ t: "va", from: me.conn, d });
      for (const conn of m.to.slice(0, 8)) {
        const peer = typeof conn === "string" && conn !== me.conn ? this.inRoom(me.room, conn) : null;
        if (peer) this.send(peer, out);
      }
    } else if (m.t === "rtc" && me.room && typeof m.to === "string") {
      const peer = this.inRoom(me.room, m.to) || this.roomMembers(me.room).find((s) => this.info(s).conn === m.to);
      if (peer) this.send(peer, { t: "rtc", from: me.conn, data: m.data });
    } else if (m.t === "vset" && me.room) {
      this.setInfo(ws, { ...me, muted: !!m.muted, deaf: !!m.deaf, video: !!m.video, screen: !!m.screen });
      await this.announce(me.room);
    } else if (m.t === "vleave") {
      // With a room, only that one: a leave that arrives after the tab's next join mustn't undo it.
      if (!m.room || m.room === me.room) await this.leave(ws);
    }
  }
  // Relay usage checks, every 15 minutes while any relay credential is live.
  async alarm() {
    const next = await this.turn.check(Date.now());
    if (next) await this.ctx.storage.setAlarm(next);
  }

  async webSocketClose(ws, code) {
    await this.leave(ws);
    try { ws.close(code === 1005 ? 1000 : code, "bye"); } catch { /* closed */ }
  }
  async webSocketError(ws) {
    await this.leave(ws);
    try { ws.close(1011, "error"); } catch { /* closed */ }
  }
}

export default { fetch: () => new Response("not found", { status: 404 }) };
