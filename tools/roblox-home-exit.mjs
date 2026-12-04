// The Roblox lobby's tunnel (server/wisp.js), run on your own computer, so Roblox sees your
// home connection instead of Cloudflare's. Roblox's sign-in check challenges Cloudflare's
// addresses; from home it doesn't. Only for signing in: once signed in, the page reloads
// without it (game.js, leaveHomeExit) and goes through the lobby's tunnel again.
//
//   node tools/roblox-home-exit.mjs        (leave it running while you sign in)
//   then open the lobby with ?exit=local, e.g. https://brickhall.pages.dev/play/?exit=local
//
// Listens on 127.0.0.1 only, reaches only the tunnel's hosts (allowedHost), and only answers
// the lobby's pages (ORIGINS), so other websites you visit can't use it. Like the tunnel, it
// only moves encrypted bytes: TLS runs in the browser.
import { createServer } from "node:http";
import { connect as tcp } from "node:net";
import { Duplex } from "node:stream";
import { createHash } from "node:crypto";
import { serveWisp } from "../server/wisp.js";

export const PORT = 4500;
const ORIGINS = /^(https:\/\/([a-z0-9-]+\.)?brickhall\.pages\.dev|http:\/\/(localhost|127\.0\.0\.1):\d+)$/;

// cloudflare:sockets' connect(), on Node's net.
function connect({ hostname, port }) {
  const socket = tcp({ host: hostname, port });
  const opened = new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
  opened.catch(() => {});
  const { readable, writable } = Duplex.toWeb(socket);
  return { readable, writable, opened, close: () => socket.destroy() };
}

// A WebSocket server connection, as much of one as serveWisp uses: binary messages, close.
function wsConnection(socket) {
  const on = { message: [], close: [], error: [] };
  const emit = (type, ev) => on[type].forEach((fn) => fn(ev));
  const frame = (op, payload = new Uint8Array(0)) => {
    const n = payload.length;
    const head = n < 126 ? Buffer.from([0x80 | op, n])
      : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255])
      : Buffer.concat([Buffer.from([0x80 | op, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
    if (!socket.destroyed) socket.write(Buffer.concat([head, payload]));
  };
  let buf = Buffer.alloc(0), parts = [], closed = false;
  const shut = () => { if (closed) return; closed = true; socket.destroy(); emit("close", {}); };
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = buf[0] & 0x80, op = buf[0] & 15, masked = buf[1] & 0x80;
      let len = buf[1] & 127, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (!masked || len > 16 << 20) return shut(); // (clients must mask; nothing here is that big)
      if (buf.length < at + 4 + len) return;
      const mask = buf.subarray(at, at + 4);
      const data = Buffer.from(buf.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + len);
      if (op === 8) { frame(8); return shut(); }
      if (op === 9) { frame(10, data); continue; }
      if (op === 10) continue;
      parts.push(data);
      if (!fin) continue;
      const whole = Buffer.concat(parts);
      parts = [];
      const ab = whole.buffer.slice(whole.byteOffset, whole.byteOffset + whole.length);
      emit("message", { data: op === 1 ? whole.toString() : ab });
    }
  });
  socket.on("close", shut);
  socket.on("error", (e) => { emit("error", e); shut(); });
  return {
    addEventListener: (type, fn) => on[type]?.push(fn),
    send: (bytes) => frame(2, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)),
    close: () => { frame(8); shut(); },
  };
}

const server = createServer((req, res) => { res.writeHead(426).end("WebSocket only.\n"); });
server.on("upgrade", (req, socket) => {
  const key = req.headers["sec-websocket-key"];
  if (!key || req.headers.upgrade?.toLowerCase() !== "websocket" || !ORIGINS.test(req.headers.origin || "")) {
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    return;
  }
  const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  serveWisp(wsConnection(socket), connect);
});

if (import.meta.url === `file://${process.argv[1]}`) {
  server.listen(PORT, "127.0.0.1", () => console.log(`Roblox home exit on ws://127.0.0.1:${PORT}/. Open the lobby with ?exit=local. Ctrl+C to stop.`));
}
export { server };
