import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const args = new Set(process.argv.slice(2));
const relayOnly = args.has("--relay-only");
const synthetic = args.has("--synthetic");
const audio = !synthetic && !args.has("--no-audio");
const clientCursor = !synthetic && args.has("--client-cursor");
const separateKeys = args.has("--separate-keys");
const iceServers = JSON.parse(process.env.LAUNCHER_TEST_ICE || "[]");
if (!Array.isArray(iceServers)) throw new Error("LAUNCHER_TEST_ICE must be a JSON array");
if (relayOnly && !iceServers.some(({ urls }) => [urls].flat().some(url => /^turns?:/.test(url)))) {
  throw new Error("Relay mode requires TURN credentials in LAUNCHER_TEST_ICE.");
}

const port = Number(process.env.LAUNCHER_TEST_PORT || 8877);
const origin = "http://127.0.0.1:" + port;
const path = process.env.LAUNCHER_CAPTURE_EXE || fileURLToPath(new URL("./dist/stream-capture.exe", import.meta.url));
if (!existsSync(path)) throw new Error("Sidecar executable is missing: " + path);
const html = readFileSync(new URL("./viewer.html", import.meta.url));
const peer = "local-viewer";
const queue = [];
let child = null;
let ready = null;
let error = null;

function send(event) {
  if (!child?.stdin.writable) throw new Error(error || "Start the sidecar first.");
  child.stdin.write(JSON.stringify(event) + "\n");
}

function json(res, value, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

async function readJson(req) {
  const parts = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 131072) throw new Error("Request body is too large");
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

const server = createServer(async (req, res) => {
  try {
    if (req.headers.host !== "127.0.0.1:" + port) return json(res, { error: "Loopback only." }, 403);
    if (req.method === "GET" && req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=UTF-8", "Cache-Control": "no-store" });
      return res.end(html);
    }
    if (req.method === "GET" && req.url === "/config") {
      return json(res, { iceServers, relayOnly, ready, error, synthetic, separateKeys });
    }
    if (req.method === "GET" && req.url === "/events") return json(res, queue.splice(0));
    if (req.method !== "POST" || req.headers.origin !== origin || !/^application\/json\b/.test(req.headers["content-type"] || "")) {
      return json(res, { error: "Request unavailable." }, 403);
    }
    const request = await readJson(req);
    switch (req.url) {
      case "/start": {
        if (!ready) throw new Error(error || "The sidecar has not announced readiness.");
        if (!ready.monitors.some(m => m.index === request.monitor)) throw new Error("Unknown monitor.");
        send({ t: "stop-peer", peer });
        queue.length = 0;
        const monitor = ready.monitors.find(m => m.index === request.monitor);
        const scale = Math.min(1, 1920 / monitor.width, 1080 / monitor.height);
        const even = value => Math.max(2, Math.floor(value / 2) * 2);
        send({ t: "configure", monitor: request.monitor, width: even(monitor.width * scale),
          height: even(monitor.height * scale), fps: 60, kbps: 12000, audio, clientCursor });
        send({ t: "start-peer", peer, iceServers, relayOnly, fps: 60, kbps: 12000, scaleDown: 1, separateKeys });
        break;
      }
      case "/answer":
        if (typeof request.sdp !== "string") throw new Error("Expected an SDP answer.");
        send({ t: "answer", peer, sdp: request.sdp });
        break;
      case "/keyframe": send({ t: "keyframe" }); break;
      case "/control": send({ t: "send", peer, channel: "desktop-input", data: "active" }); break;
      case "/stop": send({ t: "stop-peer", peer }); break;
      default: return json(res, { error: "Unknown endpoint." }, 404);
    }
    return json(res, { ok: true });
  } catch (err) {
    if (!res.destroyed) json(res, { error: err.message }, 400);
  }
});

try {
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
} catch (err) {
  console.error("Cannot start loopback harness:", err.message);
  process.exit(1);
}

child = spawn(path, synthetic ? ["--synthetic"] : [], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
child.on("error", err => { error = err.message; console.error(error); server.close(); });
child.stdin.on("error", err => { error = err.message; });
child.on("exit", (code) => { ready = null; error = "Sidecar exited with code " + code; });
createInterface({ input: child.stdout }).on("line", line => {
  try {
    const event = JSON.parse(line);
    if (event.t === "ready") ready = event;
    if (event.t === "input") console.log(line);
    if (queue.length === 256) queue.shift();
    queue.push(event);
  } catch {
    console.error("The sidecar wrote a non-JSON line to stdout.");
  }
});

function close() {
  if (child?.stdin.writable) {
    send({ t: "quit" });
    child.stdin.end();
  }
  setTimeout(() => child?.kill(), 18000).unref();
  server.close();
}
process.once("SIGINT", close);
process.once("SIGTERM", close);
console.log("Open " + origin + " in Chrome. The viewer is muted.");
