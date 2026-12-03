// MC-Web laptop server. This one window runs three things:
//   1. the official Minecraft 26.2 server (server.jar), listening on
//      127.0.0.1 only, so nothing on your network can reach it directly;
//   2. a WebSocket bridge that the MC-Web site's game connects through
//      (a browser can't open Minecraft's own TCP connection);
//   3. a Cloudflare quick tunnel, which gives the bridge a public address
//      without opening any router ports, and tells the site that address
//      every minute.
//
//   node run.mjs        (start-server.bat / start-server.sh do this)
//
// Type server commands (op, kick, ban, whitelist, stop...) into this window
// as usual. "stop" saves the world and shuts everything down.
//
// The server runs in offline mode because MC-Web players have no Microsoft
// login. What stands in for it: the site hands each signed-in player's socket
// a one-time ticket, the bridge trades it with the site for the player's
// MC-Web account name, and logs them in under exactly that name. Without a
// ticket the bridge answers server-list pings and nothing else. Requests to
// the site are signed with this laptop's private key (config.json); keep that
// file private.
//
// The End is locked until an operator opens it in-game with
//   /function mcweb:end/open
// (see datapack/, which this installs into the world on every start).
import { spawn } from "node:child_process";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { closeSync, cpSync, existsSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, gunzipSync } from "node:zlib";

const DIR = fileURLToPath(new URL(".", import.meta.url));
const BRIDGE_PORT = 25580;
const SERVER_PORT = 25565;
const MAX_SOCKETS = 64;
/** Page to bridge: one packet body. Vanilla clients never send close to this. */
const MAX_MESSAGE = 2 << 20;
/** Server to bridge: one Minecraft frame (vanilla's own limit is 8 MiB). */
const MAX_FRAME = 8 << 20;
/** A keep-alive the page hasn't answered in this long is answered for it. */
const KEEPALIVE_GRACE_MS = 10_000;
const NAME_RE = /^[A-Za-z0-9_]{3,16}$/;
const ZERO = Buffer.from([0]);

const log = (message) => console.log(`[MC-Web] ${message}`);

// ---- config and preflight ----

function readText(name) {
  try {
    return readFileSync(join(DIR, name), "utf8");
  } catch {
    return null;
  }
}

function properties(text) {
  const out = {};
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = /^\s*([^#!=\s][^=]*?)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

let config;
try {
  config = JSON.parse(readText("config.json") || "null");
} catch {
  config = null;
}
const SITE = String(config?.site || "").replace(/\/+$/, "");
const MEMORY = /^\d+[MG]$/.test(config?.memory || "") ? config.memory : "3G";
let KEY = null;
try {
  KEY = createPrivateKey(String(config?.key || ""));
} catch {
  KEY = null;
}

const problems = [];
if (!/^https:\/\/[a-z0-9.-]+$/.test(SITE) || !KEY) {
  problems.push("config.json is missing or damaged. Copy it again from the PC that set this server up.");
}
if (!existsSync(join(DIR, "server.jar"))) problems.push("server.jar is missing. Run setup first (setup.bat or setup.sh).");
if (!/^\s*eula\s*=\s*true\s*$/m.test(readText("eula.txt") || "")) {
  problems.push("Open eula.txt, read Mojang's EULA (https://aka.ms/MinecraftEULA), and change eula=false to eula=true.");
}
const props = properties(readText("server.properties"));
if (props["online-mode"] !== "false" || props["server-ip"] !== "127.0.0.1"
    || String(props["server-port"] || SERVER_PORT) !== String(SERVER_PORT)) {
  problems.push("server.properties needs online-mode=false, server-ip=127.0.0.1 and server-port=25565. Run setup again to fix it.");
}
if (problems.length) {
  for (const problem of problems) log(problem);
  process.exit(1);
}

// ---- Minecraft framing ----

function varInt(valueIn) {
  const out = [];
  let value = valueIn >>> 0;
  do {
    let byte = value & 0x7f;
    value >>>= 7;
    if (value !== 0) byte |= 0x80;
    out.push(byte);
  } while (value !== 0);
  return Buffer.from(out);
}

/** {value, next}, or null when the buffer ends first. Throws on a malformed VarInt. */
function readVarInt(buf, start) {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    if (start + i >= buf.length) return null;
    const byte = buf[start + i];
    value |= (byte & 0x7f) << (7 * i);
    if ((byte & 0x80) === 0) return { value: value >>> 0, next: start + i + 1 };
  }
  throw new Error("malformed VarInt");
}

function readString(buf, start, max) {
  const length = readVarInt(buf, start);
  if (!length || length.value > max * 3 || length.next + length.value > buf.length) throw new Error("bad string");
  return { value: buf.toString("utf8", length.next, length.next + length.value), next: length.next + length.value };
}

function mcString(text) {
  const bytes = Buffer.from(text, "utf8");
  return Buffer.concat([varInt(bytes.length), bytes]);
}

/** The UUID an offline-mode server gives a name: a v3 UUID of "OfflinePlayer:<name>". */
function offlineUuid(name) {
  const bytes = createHash("md5").update(`OfflinePlayer:${name}`, "utf8").digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x30;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes;
}

// ---- the site ----

/** POSTs to the site, signed: header "<ms>.<ECDSA P-256 r||s>" over "<kind>\n<ms>\n<body>". */
function siteRequest(kind, payload) {
  const body = JSON.stringify(payload);
  const stamp = String(Date.now());
  const signature = sign("sha256", Buffer.from(`${kind}\n${stamp}\n${body}`), { key: KEY, dsaEncoding: "ieee-p1363" }).toString("hex");
  return fetch(`${SITE}/mcweb/${kind}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-mcweb-host": `${stamp}.${signature}` },
    body,
    signal: AbortSignal.timeout(15_000),
  });
}

/** The MC-Web account a join ticket was issued to, or null. Each ticket works once. */
async function redeem(ticket) {
  try {
    const response = await siteRequest("redeem", { nonce: ticket });
    const name = response.ok ? (await response.json())?.name : null;
    return NAME_RE.test(name || "") ? name : null;
  } catch {
    return null;
  }
}

// ---- advancements ----
// Each player's finished advancements count as Minecraft achievements on the
// site. The server saves them in the world folder (every few minutes, when a
// player leaves, and on stop); the bridge sends the site each file that
// changed, every two minutes and once more after the server stops.

/** Players seen on this server: its user cache plus this run's logins. */
const seenNames = new Set();
/** Advancement file -> the modified time already sent. */
const sentAdvancements = new Map();
let sendingAdvancements = false;

function uuidText(bytes) {
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function sendAdvancements() {
  if (sendingAdvancements) return;
  sendingAdvancements = true;
  try {
    const world = join(DIR, props["level-name"] || "world");
    const names = new Set(seenNames);
    try {
      for (const entry of JSON.parse(readText("usercache.json") || "[]")) if (NAME_RE.test(entry?.name || "")) names.add(entry.name);
    } catch { /* no cache yet */ }
    for (const name of names) {
      const uuid = uuidText(offlineUuid(name));
      for (const folder of ["players/advancements", "advancements"]) {
        const file = join(world, folder, `${uuid}.json`);
        let modified;
        try { modified = statSync(file).mtimeMs; } catch { continue; }
        if (sentAdvancements.get(file) === modified) continue;
        let ids;
        try {
          ids = Object.entries(JSON.parse(readFileSync(file, "utf8")))
            .filter(([id, progress]) => progress?.done === true && !id.startsWith("minecraft:recipes/")).map(([id]) => id);
        } catch { continue; } // being written: next time
        try {
          const response = await siteRequest("advancements", { name, ids });
          if (response.ok) sentAdvancements.set(file, modified);
          else log(`The site didn't take ${name}'s advancements (${response.status}). Trying again later.`);
        } catch { /* offline: next time */ }
      }
    }
  } finally {
    sendingAdvancements = false;
  }
}

// ---- the End lock ----
// The Ender Dragon fight is a server event, for when the most people can be
// on, so the End stays shut until an operator runs /function mcweb:end/open.
// The data pack (datapack/) does the locking: anyone who gets into the End
// early is sent back to their spawn point (bed or anchor, else the world
// spawn). This side installs the pack, writes the world spawn into it, and
// tells the site whether the End is open, so the Minecraft page can say so:
// from the server log the moment it changes, and from the saved scoreboard
// at every start and stop.

const WORLD = join(DIR, props["level-name"] || "world");
const END_PACK = join(WORLD, "datapacks", "mcweb");
/**
 * The server's own line for an operator's /function mcweb:end/open or lock:
 * "[Op: Executed 3 command(s) from function 'mcweb:end/open']" (no "[Op: "
 * when typed in this window). Anchored at the start of the line: chat lines
 * begin "<Name>", so players can't fake it.
 */
const END_COMMAND_RE = /^\[[\d:]+\] \[Server thread\/INFO\]: (?:\[\w{1,16}: )?Executed \d+ command\(s\) from function 'mcweb:end\/(open|lock)'/;

/** A gzipped NBT file as plain objects and arrays (longs and long arrays come out as 0/null), or null. */
function readNbt(file) {
  let buf;
  try {
    buf = gunzipSync(readFileSync(file));
  } catch {
    return null;
  }
  let at = 0;
  const int = () => (at += 4, buf.readInt32BE(at - 4));
  const text = () => {
    const length = buf.readUInt16BE(at);
    at += 2 + length;
    return buf.toString("utf8", at - length, at);
  };
  const value = (type) => {
    switch (type) {
      case 1: return buf.readInt8(at++);
      case 2: return (at += 2, buf.readInt16BE(at - 2));
      case 3: return int();
      case 4: return (at += 8, 0);
      case 5: return (at += 4, buf.readFloatBE(at - 4));
      case 6: return (at += 8, buf.readDoubleBE(at - 8));
      case 7: return (at += int(), null);
      case 8: return text();
      case 9: {
        const item = buf[at++];
        return Array.from({ length: int() }, () => value(item));
      }
      case 10: {
        const out = {};
        for (let item; (item = buf[at++]) !== 0;) out[text()] = value(item);
        return out;
      }
      case 11: return Array.from({ length: int() }, int);
      case 12: return (at += 8 * int(), null);
      default: throw new Error("bad NBT");
    }
  };
  try {
    const type = buf[at++];
    text();
    return value(type);
  } catch {
    return null;
  }
}

/** Puts a fresh copy of the data pack in the world, with this world's spawn in it (for players with no bed or anchor). */
function installEndLock() {
  if (!existsSync(join(DIR, "datapack", "pack.mcmeta"))) {
    log("The datapack folder is missing next to run.mjs, so the End lock wasn't updated. Copy the whole laptop-server folder again.");
    return;
  }
  try {
    rmSync(END_PACK, { recursive: true, force: true });
    cpSync(join(DIR, "datapack"), END_PACK, { recursive: true });
    const level = readNbt(join(WORLD, "level.dat"))?.Data;
    const pos = level?.spawn?.pos ?? [level?.SpawnX, level?.SpawnY, level?.SpawnZ];
    if (pos?.length === 3 && pos.every(Number.isInteger)) {
      const [x, y, z] = pos;
      // spreadplayers finds the ground near spawn even if someone built over it.
      writeFileSync(join(END_PACK, "data/mcweb/function/end/world_spawn.mcfunction"),
        "# Written by run.mjs: sends the player to the world spawn.\n"
        + `execute in minecraft:overworld run spreadplayers ${x} ${z} 0 16 false @s\n`
        + `execute at @s if dimension minecraft:the_end in minecraft:overworld run tp @s ${x} ${y} ${z}\n`);
    }
  } catch (error) {
    log(`Couldn't install the End lock (${error?.message || error}).`);
  }
}

/** Whether the saved scoreboard has the End open. A world that never saved one is locked. */
function savedEndOpen() {
  for (const file of [join(WORLD, "data", "minecraft", "scoreboard.dat"), join(WORLD, "data", "scoreboard.dat")]) {
    const scores = readNbt(file)?.data?.PlayerScores;
    if (Array.isArray(scores)) return scores.some((s) => s?.Name === "#end" && s?.Objective === "mcweb.end" && s?.Score === 1);
  }
  return false;
}

/** On a locked world: who already went to the End (or killed the dragon) before the lock, from their advancements. */
function endHeadsUp() {
  const names = new Map();
  try {
    for (const entry of JSON.parse(readText("usercache.json") || "[]")) names.set(entry?.uuid, entry?.name);
  } catch { /* no cache yet */ }
  const visited = new Set();
  const killed = new Set();
  for (const folder of ["players/advancements", "advancements"]) {
    let files;
    try { files = readdirSync(join(WORLD, folder)); } catch { continue; }
    for (const file of files.filter((f) => f.endsWith(".json"))) {
      let done;
      try { done = JSON.parse(readFileSync(join(WORLD, folder, file), "utf8")); } catch { continue; }
      const name = names.get(file.slice(0, -5)) || "someone";
      if (done?.["minecraft:story/enter_the_end"]?.done) visited.add(name);
      if (done?.["minecraft:end/kill_dragon"]?.done) killed.add(name);
    }
  }
  if (killed.size) {
    log(`Heads-up: the Ender Dragon on this world is already dead (killed by ${[...killed].join(", ")}). For a new one at the event, `
      + "open the End and put four End crystals on the exit portal, one on each side.");
  } else if (visited.size) {
    log(`Heads-up: ${[...visited].join(", ")} went to the End on this world before it was locked. The dragon is still alive.`);
  }
}

/** What the site last accepted, and what it should show. */
let endShown = null;
let endOpen = false;

async function reportEnd(open) {
  endOpen = open;
  try {
    const response = await siteRequest("end", { open });
    if (!response.ok) throw new Error(String(response.status));
    if (endShown !== open) log(open ? "The End is open: the site says so now." : "The End is locked: the site says so now.");
    endShown = open;
  } catch {
    // Offline or refused: the check-in every minute tries again.
  }
}

/** The server log since the last look: an operator opening or locking the End. */
let logId = null;
let logAt = 0;
function watchEndLog() {
  const file = join(DIR, "logs", "latest.log");
  let info;
  try { info = statSync(file); } catch { return; }
  // A new latest.log (the old one is archived at every start) is read from the top.
  if (String(info.ino) !== logId || info.size < logAt) {
    logId = String(info.ino);
    logAt = 0;
  }
  if (info.size <= logAt) return;
  const chunk = Buffer.alloc(Math.min(info.size - logAt, 1 << 20));
  const fd = openSync(file, "r");
  try { readSync(fd, chunk, 0, chunk.length, logAt); } finally { closeSync(fd); }
  const end = chunk.lastIndexOf(10) + 1;
  logAt += end;
  for (const line of chunk.toString("utf8", 0, end).split("\n")) {
    const m = END_COMMAND_RE.exec(line);
    if (m) reportEnd(m[1] === "open");
  }
}

// ---- one player's connection ----

const sessions = new Set();

class Session {
  constructor(socket, head, ticket) {
    this.ws = socket;
    this.ticket = ticket;
    this.name = null;
    /** Messages that arrive while a ticket is being redeemed, replayed after. */
    this.waiting = null;
    this.wsBuf = Buffer.alloc(0);
    this.parts = null;
    this.partsOp = 0;
    this.partsLength = 0;
    this.phase = "handshake";
    this.helloSeen = false;
    this.threshold = -1;
    this.tcp = null;
    this.tcpQueue = [];
    this.tcpBuf = Buffer.alloc(0);
    this.closed = false;
    /** Keep-alive packet ids for the page's current phase, from its control frame. */
    this.keepAlive = null;
    this.pending = new Map();
    this.answered = new Set();
    sessions.add(this);
    socket.setNoDelay(true);
    socket.on("data", (chunk) => this.guard(() => this.onWsData(chunk)));
    socket.on("drain", () => this.tcp?.resume());
    socket.on("close", () => this.close());
    socket.on("error", () => this.close());
    this.timer = setInterval(() => this.guard(() => this.answerKeepAlives()), 2000);
    if (head?.length) this.guard(() => this.onWsData(head));
  }

  guard(work) {
    try {
      work();
    } catch (error) {
      this.close(1002, "Bad data from the game.");
      log(`Dropped a connection: ${error?.message || error}`);
    }
  }

  // WebSocket frames from the page (RFC 6455; browsers always mask).
  onWsData(chunk) {
    let buf = this.wsBuf.length ? Buffer.concat([this.wsBuf, chunk]) : chunk;
    while (!this.closed && buf.length >= 2) {
      const fin = (buf[0] & 0x80) !== 0;
      const op = buf[0] & 0x0f;
      if ((buf[1] & 0x80) === 0) return this.close(1002, "Unmasked frame.");
      let length = buf[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buf.length < 4) break;
        length = buf.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buf.length < 10) break;
        if (buf.readUInt32BE(2) !== 0) return this.close(1009, "Message too big.");
        length = buf.readUInt32BE(6);
        offset = 10;
      }
      if (length > MAX_MESSAGE) return this.close(1009, "Message too big.");
      if (buf.length < offset + 4 + length) break;
      const mask = buf.subarray(offset, offset + 4);
      const payload = Buffer.from(buf.subarray(offset + 4, offset + 4 + length));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      buf = buf.subarray(offset + 4 + length);
      this.onFrame(fin, op, payload);
    }
    this.wsBuf = buf;
  }

  onFrame(fin, op, payload) {
    if (op === 0x8) return this.close(1000);
    if (op === 0x9) return void this.sendWs(0xa, payload);
    if (op === 0xa) return;
    if (op === 0x1 || op === 0x2) {
      if (this.parts) return this.close(1002, "Interleaved message.");
      if (fin) return this.onMessage(op, payload);
      this.parts = [payload];
      this.partsOp = op;
      this.partsLength = payload.length;
      return;
    }
    if (op === 0x0 && this.parts) {
      this.parts.push(payload);
      this.partsLength += payload.length;
      if (this.partsLength > MAX_MESSAGE) return this.close(1009, "Message too big.");
      if (fin) {
        const whole = Buffer.concat(this.parts);
        this.parts = null;
        this.onMessage(this.partsOp, whole);
      }
      return;
    }
    this.close(1002, "Bad frame.");
  }

  sendWs(op, payload) {
    if (this.closed) return true;
    const length = payload.length;
    let header;
    if (length < 126) {
      header = Buffer.from([0x80 | op, length]);
    } else if (length < 65536) {
      header = Buffer.from([0x80 | op, 126, length >> 8, length & 0xff]);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | op;
      header[1] = 127;
      header.writeUInt32BE(length, 6);
    }
    this.ws.cork();
    this.ws.write(header);
    const flowing = this.ws.write(payload);
    this.ws.uncork();
    return flowing;
  }

  // One whole message from the page: a packet body, or the keep-alive control frame.
  onMessage(op, data) {
    if (op === 0x1) {
      try {
        const keepAlive = JSON.parse(data.toString("utf8"))?.keepAlive;
        if (keepAlive && Number.isInteger(keepAlive.clientbound) && Number.isInteger(keepAlive.serverbound)
            && keepAlive.length === 9) {
          this.keepAlive = { clientbound: keepAlive.clientbound, serverbound: keepAlive.serverbound };
        }
      } catch {
        // Not a control frame we know; ignore it.
      }
      return;
    }
    if (this.waiting) return void this.waiting.push(data);
    if (this.phase === "handshake") return this.onHandshake(data);
    if (this.phase === "login" && !this.helloSeen) return this.onHello(data);
    if (this.keepAlive && data.length === 9 && data[0] === this.keepAlive.serverbound) {
      const key = data.toString("hex", 1);
      this.pending.delete(key);
      // Already answered on the page's behalf: a second answer would kick it.
      if (this.answered.delete(key)) return;
    }
    this.toServer(data);
  }

  onHandshake(data) {
    const id = readVarInt(data, 0);
    if (!id || id.value !== 0) return this.close(1002, "Expected a handshake.");
    const protocol = readVarInt(data, id.next);
    if (!protocol) throw new Error("short handshake");
    const host = readString(data, protocol.next, 255);
    const intent = readVarInt(data, host.next + 2);
    if (!intent) throw new Error("short handshake");
    if (intent.value === 1) {
      this.phase = "status";
      this.openServer();
      this.toServer(data);
    } else if (intent.value === 2) {
      if (!this.ticket) return this.refuse("Sign in to MC-Web to play on this server.");
      this.phase = "login";
      this.waiting = [];
      const ticket = this.ticket;
      this.ticket = null;
      redeem(ticket).then((name) => this.guard(() => {
        if (this.closed) return;
        if (!name) return this.refuse("Your MC-Web sign-in couldn't be checked. Try joining again.");
        this.name = name;
        seenNames.add(name);
        this.openServer();
        this.toServer(data);
        const waiting = this.waiting;
        this.waiting = null;
        for (const message of waiting) this.onMessage(0x2, message);
      }));
    } else {
      this.close(1008, "Transfers aren't supported here.");
    }
  }

  // The login hello names the player. Whatever the game sent, the server
  // hears the MC-Web account from the ticket, with its offline-mode UUID.
  onHello(data) {
    const id = readVarInt(data, 0);
    if (!id || id.value !== 0) return this.close(1002, "Expected a login.");
    this.helloSeen = true;
    log(`${this.name} is joining.`);
    this.toServer(Buffer.concat([varInt(0), mcString(this.name), offlineUuid(this.name)]));
  }

  refuse(reason) {
    this.sendWs(0x2, Buffer.concat([varInt(0), mcString(JSON.stringify({ text: reason }))]));
    this.close(4000, reason);
  }

  openServer() {
    this.tcp = connect({ host: "127.0.0.1", port: SERVER_PORT });
    this.tcp.setNoDelay(true);
    this.tcp.on("connect", () => {
      for (const frame of this.tcpQueue || []) this.tcp.write(frame);
      this.tcpQueue = null;
    });
    this.tcp.on("data", (chunk) => this.guard(() => this.onServerData(chunk)));
    this.tcp.on("error", (error) => this.close(1011, error?.code === "ECONNREFUSED"
      ? "The server is still starting. Try again in a minute." : "Lost the connection to the server."));
    this.tcp.on("close", () => this.close(1000));
  }

  toServer(body) {
    let frame;
    if (this.threshold < 0) {
      frame = Buffer.concat([varInt(body.length), body]);
    } else if (body.length >= this.threshold) {
      const size = varInt(body.length);
      const packed = deflateSync(body);
      frame = Buffer.concat([varInt(size.length + packed.length), size, packed]);
    } else {
      frame = Buffer.concat([varInt(body.length + 1), ZERO, body]);
    }
    if (this.tcpQueue) this.tcpQueue.push(frame);
    else this.tcp?.write(frame);
  }

  onServerData(chunk) {
    let buf = this.tcpBuf.length ? Buffer.concat([this.tcpBuf, chunk]) : chunk;
    while (!this.closed) {
      const length = readVarInt(buf, 0);
      if (!length) break;
      if (length.value > MAX_FRAME) return this.close(1011, "The server sent a frame that was too large.");
      if (buf.length < length.next + length.value) break;
      const frame = buf.subarray(length.next, length.next + length.value);
      buf = buf.subarray(length.next + length.value);
      this.onServerFrame(frame);
    }
    this.tcpBuf = buf;
  }

  // Before compression the page gets packet bodies; after it, the server's
  // own frames (size VarInt + body), which the page inflates itself.
  onServerFrame(frame) {
    if (this.threshold < 0 && this.phase === "login") {
      if (frame[0] === 0x01) return this.close(1011, "The server is in online mode. Run setup again.");
      if (frame[0] === 0x02) this.phase = "play";
      if (frame[0] === 0x03) {
        this.sendWs(0x2, frame);
        this.threshold = readVarInt(frame, 1).value;
        this.sendWs(0x1, Buffer.from(JSON.stringify({ compression: this.threshold })));
        return;
      }
    }
    const body = this.threshold < 0 ? frame : frame[0] === 0 ? frame.subarray(1) : null;
    if (body && this.keepAlive && body.length === 9 && body[0] === this.keepAlive.clientbound && this.pending.size < 16) {
      this.pending.set(body.toString("hex", 1), { at: Date.now(), reply: this.keepAlive.serverbound });
    }
    if (!this.sendWs(0x2, frame)) this.tcp?.pause();
  }

  // A tab in the background stops answering keep-alives, and the server kicks
  // after 15-30 s. The bridge answers any the page has left for 10 s.
  answerKeepAlives() {
    const now = Date.now();
    for (const [key, entry] of this.pending) {
      if (now - entry.at < KEEPALIVE_GRACE_MS) continue;
      this.pending.delete(key);
      this.answered.add(key);
      if (this.answered.size > 16) this.answered.delete(this.answered.values().next().value);
      this.toServer(Buffer.concat([Buffer.from([entry.reply]), Buffer.from(key, "hex")]));
    }
  }

  close(code = 1000, reason = "") {
    if (this.closed) return;
    // Close frames go out before `closed` is set, so sendWs still writes this one.
    try {
      const text = Buffer.from(String(reason).slice(0, 120), "utf8");
      const payload = Buffer.alloc(2 + text.length);
      payload.writeUInt16BE(code, 0);
      text.copy(payload, 2);
      this.sendWs(0x8, payload);
    } catch {
      // The socket is already gone.
    }
    this.closed = true;
    clearInterval(this.timer);
    sessions.delete(this);
    if (this.helloSeen) log(`${this.name} left.`);
    this.ws.end();
    setTimeout(() => this.ws.destroy(), 2000).unref();
    this.tcp?.destroy();
  }
}

// ---- the bridge's HTTP side (only cloudflared talks to it) ----

const bridge = createServer((request, response) => {
  response.writeHead(404, { "content-type": "text/plain" });
  response.end("MC-Web server bridge\n");
});

bridge.on("upgrade", (request, socket, head) => {
  socket.on("error", () => {});
  const key = String(request.headers["sec-websocket-key"] || "");
  const path = String(request.url || "").split("?")[0];
  if (path !== "/mcweb/socket" || String(request.headers.upgrade || "").toLowerCase() !== "websocket"
      || !/^[A-Za-z0-9+/]{22}==$/.test(key) || request.headers["sec-websocket-version"] !== "13") {
    socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    return;
  }
  if (sessions.size >= MAX_SOCKETS) {
    socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
    return;
  }
  const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
    + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const ticket = String(request.headers["x-mcweb-ticket"] || "");
  new Session(socket, head, /^[0-9a-f]{64}$/.test(ticket) ? ticket : null);
});

// ---- tunnel and check-in ----

let tunnelUrl = null;
let tunnel = null;
let stopping = false;
let lastCheckIn = "";

function serverUp() {
  return new Promise((resolve) => {
    const probe = connect({ host: "127.0.0.1", port: SERVER_PORT });
    const done = (up) => {
      probe.destroy();
      resolve(up);
    };
    probe.setTimeout(3000, () => done(false));
    probe.on("connect", () => done(true));
    probe.on("error", () => done(false));
  });
}

/** Tells the site the tunnel's address (or null: offline). */
async function checkIn(url) {
  if (url && !(await serverUp())) return;
  let outcome;
  try {
    const response = await siteRequest("register", { url });
    outcome = response.ok ? (url ? "ok" : "off")
      : `The site refused the check-in (${response.status}: ${(await response.text()).slice(0, 160)})`;
  } catch (error) {
    outcome = `Couldn't reach ${SITE} (${error?.cause?.code || error?.message || error})`;
  }
  if (outcome !== lastCheckIn) {
    lastCheckIn = outcome;
    log(outcome === "ok" ? "Online: the server is in everyone's Multiplayer list."
      : outcome === "off" ? "The site now shows the server as offline." : outcome);
  }
}

function startTunnel() {
  let output = "";
  tunnel = spawn(config.cloudflared || "cloudflared",
    ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${BRIDGE_PORT}`],
    { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const scan = (chunk) => {
    output = (output + chunk.toString()).slice(-8192);
    const m = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(output);
    if (m && m[0] !== tunnelUrl) {
      tunnelUrl = m[0];
      log("Tunnel is up.");
      checkIn(tunnelUrl);
    }
  };
  tunnel.stdout.on("data", scan);
  tunnel.stderr.on("data", scan);
  tunnel.on("error", (error) => {
    log(`Couldn't start cloudflared (${error?.code || error?.message}). Install it and run this again (see README.txt).`);
  });
  tunnel.on("exit", () => {
    tunnel = null;
    tunnelUrl = null;
    if (!stopping) {
      log("The tunnel stopped. Restarting it in 10 seconds.");
      setTimeout(startTunnel, 10_000);
    }
  });
}

setInterval(() => {
  if (tunnelUrl && !stopping) checkIn(tunnelUrl);
  if (endShown !== endOpen && !stopping) reportEnd(endOpen);
}, 60_000);

// ---- start ----

process.on("uncaughtException", (error) => log(`Bridge error (still running): ${error?.stack || error}`));

bridge.on("error", (error) => {
  log(error?.code === "EADDRINUSE" ? `Port ${BRIDGE_PORT} is busy. Is the server already running in another window?`
    : `Bridge error: ${error?.message || error}`);
  process.exit(1);
});

bridge.listen(BRIDGE_PORT, "127.0.0.1", () => {
  installEndLock();
  const open = savedEndOpen();
  log(open ? "The End is open." : "The End is locked. Open it for everyone with: /function mcweb:end/open");
  if (!open) endHeadsUp();
  reportEnd(open);
  // The last run's log is skipped: only commands from now on count.
  try {
    const info = statSync(join(DIR, "logs", "latest.log"));
    logId = String(info.ino);
    logAt = info.size;
  } catch { /* first start */ }
  setInterval(watchEndLog, 3000);
  log(`Starting Minecraft ${MEMORY === "3G" ? "" : `(${MEMORY}) `}and the tunnel. Type "stop" here to shut down.`);
  const java = spawn(config.java || "java", [`-Xms1G`, `-Xmx${MEMORY}`, "-jar", "server.jar", "nogui"],
    { cwd: DIR, stdio: "inherit" });
  java.on("error", (error) => {
    log(`Couldn't start Java (${error?.code || error?.message}). Install Java 25 and run this again (see README.txt).`);
    process.exit(1);
  });
  java.on("exit", async (code) => {
    stopping = true;
    log("Minecraft stopped. Taking the server off the list...");
    for (const session of sessions) session.close(1001, "The server is shutting down.");
    await sendAdvancements();
    await reportEnd(savedEndOpen());
    await checkIn(null);
    tunnel?.kill();
    bridge.close();
    process.exit(code ?? 0);
  });
  // Ctrl+C reaches Java too (same console), which saves and exits; the
  // handler above then finishes. This only keeps Node alive until it does.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      if (stopping) return;
      log("Stopping: saving the world...");
      setTimeout(() => java.kill(), 60_000).unref();
    });
  }
  startTunnel();
  // Advancements: everything already saved soon after start, then changes.
  setTimeout(sendAdvancements, 30_000);
  setInterval(sendAdvancements, 120_000);
});
