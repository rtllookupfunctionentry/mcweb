// Dev server for the BTD6 rebuild: serves the site's game page
// (web/games/btd6) and, at /games/btd6/play/files/, the unpacked pack
// (build-pack.mjs output) instead of the browser's installed copy.
// /dev-gamefile/BTD6_<n>.btd6game is that game file from Downloads, to try
// LOAD GAME FILE without a file picker. It also stands in for the site's
// matchmaking relay (/api/relay, as tools/amongus/dev.mjs does) for co-op tabs.
//   node tools/btd6/dev.mjs [port] [packDir]
import http from "node:http";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../../web");
const port = Number(process.argv[2] || 8850);
const pack = resolve(process.argv[3] || join(process.env.USERPROFILE || ".", ".mcweb", "btd6", "pack"));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".ogg": "audio/ogg", ".bin": "application/octet-stream" };
const FILES = "/games/btd6/play/files/";
const GAME_FILE = /^\/dev-gamefile\/(BTD6_\d+\.btd6game)$/;

const server = http.createServer((req, res) => {
	const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
	if (url === "/api/turn") { res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: "No TURN relay on the dev server." })); return; }
	const gameFile = url.match(GAME_FILE)?.[1];
	if (gameFile) {
		const file = join(process.env.USERPROFILE || ".", "Downloads", gameFile);
		if (!existsSync(file)) { res.writeHead(404).end("not found"); return; }
		res.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(file).size, "cache-control": "no-store" });
		createReadStream(file).pipe(res);
		return;
	}
	const inPack = url.startsWith(FILES);
	let file = inPack ? join(pack, normalize(url.slice(FILES.length))) : join(ROOT, normalize(url));
	if (!file.startsWith(inPack ? pack : ROOT)) { res.writeHead(403).end(); return; }
	if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
	if (!existsSync(file)) { console.log("404", url); res.writeHead(404).end("not found"); return; }
	res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
	createReadStream(file).pipe(res);
});

// ---- the relay: register an id, forward {type, dst, payload} to its holder ----
const holders = new Map(); // id -> socket
server.on("upgrade", (req, socket) => {
	const u = new URL(req.url, "http://x");
	const key = req.headers["sec-websocket-key"];
	if (u.pathname !== "/api/relay" || !key) { socket.destroy(); return; }
	socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
		`Sec-WebSocket-Accept: ${createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")}\r\n\r\n`);
	const id = u.searchParams.get("id") || "";
	const send = (sock, msg) => { if (!sock.destroyed) sock.write(frame(JSON.stringify(msg))); };
	if (!id.startsWith("mcweb-") || holders.has(id)) { send(socket, { type: holders.has(id) ? "ID-TAKEN" : "ERROR" }); socket.end(); return; }
	holders.set(id, socket);
	send(socket, { type: "OPEN" });
	let buf = Buffer.alloc(0);
	socket.on("data", (chunk) => {
		buf = Buffer.concat([buf, chunk]);
		for (let f; (f = unframe(buf));) {
			buf = buf.subarray(f.size);
			if (f.op === 8) { socket.end(); return; }
			if (f.op === 9) { socket.write(frame(f.data, 10)); continue; }
			if (f.op !== 1) continue;
			let m;
			try { m = JSON.parse(f.data.toString("utf8")); } catch { continue; }
			if (m.type === "HEARTBEAT") { send(socket, { type: "PONG" }); continue; }
			if (typeof m.dst !== "string") continue;
			const to = holders.get(m.dst);
			if (!to) send(socket, { type: "EXPIRE", src: m.dst });
			else send(to, { type: String(m.type), src: id, dst: m.dst, payload: m.payload });
		}
	});
	const gone = () => { if (holders.get(id) === socket) holders.delete(id); };
	socket.on("close", gone);
	socket.on("error", gone);
});

// One unmasked server frame (text by default).
function frame(data, op = 1) {
	const body = Buffer.isBuffer(data) ? data : Buffer.from(data);
	const n = body.length;
	const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
	return Buffer.concat([head, body]);
}

// The next whole frame from a client (masked), or null.
function unframe(buf) {
	if (buf.length < 2) return null;
	const op = buf[0] & 15, masked = buf[1] & 128;
	let n = buf[1] & 127, at = 2;
	if (n === 126) { if (buf.length < 4) return null; n = buf.readUInt16BE(2); at = 4; }
	else if (n === 127) { if (buf.length < 10) return null; n = Number(buf.readBigUInt64BE(2)); at = 10; }
	const maskAt = at;
	if (masked) at += 4;
	if (buf.length < at + n) return null;
	const data = Buffer.from(buf.subarray(at, at + n));
	if (masked) for (let i = 0; i < n; i++) data[i] ^= buf[maskAt + (i & 3)];
	return { op, data, size: at + n };
}

server.listen(port, "127.0.0.1", () => console.log(`btd6 dev: http://127.0.0.1:${port}/games/btd6/play/  (pack ${pack})`));
