// One-time setup for the MC-Web laptop server (safe to run again):
//   - checks for Node 20+, Java 25 and cloudflared;
//   - downloads the official Minecraft 26.2 server from Mojang and checks it
//     against the SHA-1 Mojang publishes;
//   - writes server.properties with the settings the bridge relies on
//     (offline mode, listening on 127.0.0.1 only) and keeps your other edits;
//   - creates eula.txt for you to read and accept yourself.
//
//   node setup.mjs        (setup.bat / setup.sh do this)
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL(".", import.meta.url));
const VERSION = "26.2";
const MANIFEST = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const log = (message) => console.log(`[setup] ${message}`);

/** Settings the bridge needs; setup puts them back if they were changed. */
const REQUIRED = {
  "online-mode": "false",
  "server-ip": "127.0.0.1",
  "server-port": "25565",
  "enforce-secure-profile": "false",
  "enable-rcon": "false",
  "enable-query": "false",
};
/** Starting values for a new server.properties only. */
const DEFAULTS = {
  motd: "MC-Web Server",
  "max-players": "20",
  // Players' render distance is capped at the server's view distance: 3 keeps
  // frame rates up on Chromebooks (the owner's call, 2026-10-22).
  "view-distance": "3",
  "simulation-distance": "3",
};

function version(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true });
  return result.error ? null : `${result.stdout || ""}${result.stderr || ""}`;
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function serverJar() {
  const manifest = JSON.parse((await download(MANIFEST)).toString("utf8"));
  const entry = manifest.versions?.find((v) => v.id === VERSION);
  if (!entry) throw new Error(`Mojang's version list has no ${VERSION}`);
  const server = JSON.parse((await download(entry.url)).toString("utf8")).downloads?.server;
  if (!server?.url || !/^[0-9a-f]{40}$/.test(server.sha1 || "")) throw new Error(`no server download listed for ${VERSION}`);
  const path = join(DIR, "server.jar");
  const sha1 = (bytes) => createHash("sha1").update(bytes).digest("hex");
  if (existsSync(path) && sha1(readFileSync(path)) === server.sha1) {
    log(`server.jar is the official ${VERSION} server already.`);
    return;
  }
  log(`Downloading the official Minecraft ${VERSION} server from Mojang...`);
  const bytes = await download(server.url);
  if (sha1(bytes) !== server.sha1) throw new Error("the download didn't match Mojang's checksum; run setup again");
  writeFileSync(path, bytes);
  log(`Saved server.jar (${(bytes.length / 1048576).toFixed(1)} MB, checksum OK).`);
}

function writeProperties() {
  const path = join(DIR, "server.properties");
  const fresh = !existsSync(path);
  const lines = fresh ? [] : readFileSync(path, "utf8").split(/\r?\n/);
  const wanted = fresh ? { ...DEFAULTS, ...REQUIRED } : { ...REQUIRED };
  const seen = new Set();
  const out = lines.map((line) => {
    const m = /^\s*([^#!=\s][^=]*?)\s*=/.exec(line);
    if (!m || !(m[1] in wanted)) return line;
    seen.add(m[1]);
    return `${m[1]}=${wanted[m[1]]}`;
  });
  for (const [key, value] of Object.entries(wanted)) if (!seen.has(key)) out.push(`${key}=${value}`);
  while (out.length && out[out.length - 1] === "") out.pop();
  writeFileSync(path, `${out.join("\n")}\n`);
  log(fresh ? "Wrote server.properties." : "Checked server.properties (the bridge's settings are in place).");
}

async function main() {
  let ready = true;
  const node = Number(process.versions.node.split(".")[0]);
  if (node < 20) {
    log(`Node ${process.versions.node} is too old: install Node 20 or newer (see README.txt).`);
    process.exit(1);
  }
  const java = version("java", ["-version"]);
  const javaMajor = Number(/version "(\d+)/.exec(java || "")?.[1] || 0);
  if (javaMajor >= 25) {
    log(`Java ${javaMajor} found.`);
  } else {
    ready = false;
    log(java ? `Java ${javaMajor || "?"} found, but Minecraft ${VERSION} needs Java 25 or newer (see README.txt).`
      : "Java isn't installed (or not on PATH yet): install Java 25 (see README.txt), then open a NEW window.");
  }
  const cloudflared = version("cloudflared", ["--version"]);
  if (cloudflared) {
    log(`cloudflared found (${cloudflared.trim().split(/\r?\n/)[0]}).`);
  } else {
    ready = false;
    log("cloudflared isn't installed (or not on PATH yet): install it (see README.txt), then open a NEW window.");
  }
  if (!existsSync(join(DIR, "config.json"))) {
    ready = false;
    log("config.json is missing: copy the whole laptop-server folder from the PC again.");
  }
  await serverJar();
  writeProperties();
  const eulaPath = join(DIR, "eula.txt");
  if (!existsSync(eulaPath)) {
    writeFileSync(eulaPath, "#By changing the setting below to TRUE you are indicating your agreement to our EULA (https://aka.ms/MinecraftEULA).\neula=false\n");
  }
  if (!/^\s*eula\s*=\s*true\s*$/m.test(readFileSync(eulaPath, "utf8"))) {
    ready = false;
    log("Last step: open eula.txt, read Mojang's EULA (https://aka.ms/MinecraftEULA), and change eula=false to eula=true.");
  }
  log(ready ? "All set. Start the server with start-server.bat (or ./start-server.sh)." : "Fix the items above, then run setup again.");
}

main().catch((error) => {
  log(`Setup failed: ${error?.message || error}`);
  process.exit(1);
});
