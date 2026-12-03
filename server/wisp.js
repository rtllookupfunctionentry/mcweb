// The Roblox page's tunnel: a Wisp v1 server (github.com/MercuryWorkshop/wisp-protocol)
// on one WebSocket. TLS runs in the player's browser (epoxy-tls, web/games/roblox/), so
// this only moves encrypted bytes: it never sees a Roblox password or cookie.
// It only connects to Roblox's own hosts, by name, on 443/80, so it isn't an open proxy.
// The game connection itself (WebTransport, UDP) doesn't come through here: it goes
// straight from the browser to the game server's address.

const CONNECT = 0x01, DATA = 0x02, CONTINUE = 0x03, CLOSE = 0x04;
const TCP = 0x01;
// Close reasons (Wisp v1): voluntary, network error, invalid info, unreachable, host blocked.
const VOLUNTARY = 0x02, NETWORK = 0x03, INVALID = 0x41, UNREACHABLE = 0x42, BLOCKED = 0x48;
// Packets a stream may have in flight before it waits for a CONTINUE.
const BUFFER = 128;
// Workers keep at most 6 outbound connections open per request; past that a new one waits
// for one to close. Browsers keep idle HTTPS connections open, so the stalest idle one goes.
const MAX_OPEN = 6;
const IDLE_MS = 3000;

// Roblox's site, APIs and CDNs, and the bot checks its sign-in uses (Arkose, HUMAN/PerimeterX).
// Names only, never addresses. (Sentry, its error reports, stays out.)
const HOSTS = /^([a-z0-9-]+\.)*(roblox\.com|rbxcdn\.com|rbx\.com|robloxlabs\.com|arkoselabs\.com|funcaptcha\.com|px-cloud\.net|px-cdn\.net|perimeterx\.net)$/;
export const allowedHost = (host, port) => (port === 443 || port === 80) && host.length <= 253 && HOSTS.test(host);

const u32 = (n) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};

export async function wispSocket() {
  // (loaded here, so tests can import allowedHost in Node)
  const { connect } = await import("cloudflare:sockets");
  const [client, ws] = Object.values(new WebSocketPair());
  ws.accept();
  const streams = new Map(); // id -> { socket, writer, received, written, last, chain }

  const send = (type, id, payload) => {
    const b = new Uint8Array(5 + (payload ? payload.byteLength : 0));
    b[0] = type;
    new DataView(b.buffer).setUint32(1, id, true);
    if (payload) b.set(payload, 5);
    try { ws.send(b); } catch {}
  };
  const end = (id, s, reason, tell = true) => {
    if (streams.get(id) !== s) return;
    streams.delete(id);
    try { s.socket.close(); } catch {}
    if (tell) send(CLOSE, id, new Uint8Array([reason]));
  };

  function evictIdle() {
    if (streams.size < MAX_OPEN) return;
    const now = Date.now();
    let oldest = null;
    for (const [id, s] of streams) if (now - s.last > IDLE_MS && (!oldest || s.last < oldest[1].last)) oldest = [id, s];
    if (oldest) end(oldest[0], oldest[1], VOLUNTARY);
  }

  function open(id, p) {
    if (streams.has(id) || p.length < 4 || p[0] !== TCP) return send(CLOSE, id, new Uint8Array([INVALID]));
    const port = p[1] | (p[2] << 8);
    const host = new TextDecoder().decode(p.subarray(3)).toLowerCase();
    if (!allowedHost(host, port)) {
      // (the host name only, so the list can grow when Roblox adds one)
      console.warn("wisp: blocked", JSON.stringify(host.slice(0, 80)), port);
      return send(CLOSE, id, new Uint8Array([BLOCKED]));
    }
    evictIdle();
    let socket;
    try { socket = connect({ hostname: host, port }); } catch { return send(CLOSE, id, new Uint8Array([UNREACHABLE])); }
    const s = { socket, writer: socket.writable.getWriter(), received: 0, written: 0, last: Date.now(), chain: Promise.resolve() };
    streams.set(id, s);
    socket.opened.catch(() => end(id, s, UNREACHABLE));
    (async () => {
      const reader = socket.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done || streams.get(id) !== s) break;
          s.last = Date.now();
          send(DATA, id, value);
        }
        end(id, s, VOLUNTARY);
      } catch {
        end(id, s, NETWORK);
      }
    })();
  }

  function write(id, data) {
    const s = streams.get(id);
    if (!s) return;
    s.received++;
    s.last = Date.now();
    s.chain = s.chain.then(() => s.writer.write(data)).then(() => {
      s.written++;
      // Every half buffer, tell the client how much room it has again.
      if (s.written % (BUFFER / 2) === 0 && streams.get(id) === s) send(CONTINUE, id, u32(BUFFER - (s.received - s.written)));
    }, () => end(id, s, NETWORK));
  }

  function packet(b) {
    if (b.length < 5) return;
    const type = b[0], id = new DataView(b.buffer, b.byteOffset).getUint32(1, true), p = b.subarray(5);
    if (id === 0) return;
    if (type === CONNECT) open(id, p);
    else if (type === DATA) write(id, p.slice());
    else if (type === CLOSE) { const s = streams.get(id); if (s) end(id, s, 0, false); }
  }
  // Binary messages come as ArrayBuffer or (in local dev) Blob; a queue keeps them in order.
  let inbox = Promise.resolve();
  ws.addEventListener("message", (ev) => {
    if (typeof ev.data === "string") return;
    if (ev.data instanceof ArrayBuffer) inbox = inbox.then(() => packet(new Uint8Array(ev.data)));
    else inbox = inbox.then(() => ev.data.arrayBuffer()).then((buf) => packet(new Uint8Array(buf)));
    inbox = inbox.catch(() => {});
  });
  const closeAll = () => { for (const [id, s] of [...streams]) end(id, s, 0, false); };
  ws.addEventListener("close", closeAll);
  ws.addEventListener("error", closeAll);

  // Stream 0's CONTINUE: the buffer every new stream starts with.
  send(CONTINUE, 0, u32(BUFFER));
  return new Response(null, { status: 101, webSocket: client });
}
