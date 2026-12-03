import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createConnection } from "node:net";
import test from "node:test";
import { runInNewContext } from "node:vm";
import {
  sameOriginRequest,
  trustedLauncherUploadPeer,
} from "../tools/dev-server-policy.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function startServer(allow = "*", extraEnv = {}) {
  const child = spawn(process.execPath, ["tools/dev-server.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      MC_WEB_ROOT: "web",
      MC_WEB_PORT: "0",
      MCWEB_LAUNCHER_ACCOUNTS: "/private/tmp/mcweb-local-route-test-no-account.json",
      MC_RELAY_ALLOW: allow,
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return new Promise((resolve, reject) => {
    let output = "";
    const onData = (chunk) => {
      output += chunk;
      const match = output.match(/port checkpoint: http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        child.stdout.off("data", onData);
        resolve({ child, port: Number(match[1]), get output() { return output; } });
      }
    };
    child.stdout.on("data", onData);
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code !== null && code !== 0) reject(new Error(`server exited ${code}: ${output}`));
    });
  });
}

test("launcher uploads require a loopback peer and same-origin request", () => {
  const loopback = {
    socket: { remoteAddress: "127.0.0.1" },
    headers: {
      host: "127.0.0.1:4199",
      origin: "http://127.0.0.1:4199",
    },
  };
  assert.equal(trustedLauncherUploadPeer(loopback), true);
  assert.equal(sameOriginRequest(loopback), true);
  assert.equal(trustedLauncherUploadPeer({
    ...loopback,
    socket: { remoteAddress: "::1" },
    headers: { host: "localhost:4199", origin: "http://localhost:4199" },
  }), true);

  assert.equal(trustedLauncherUploadPeer({
    ...loopback,
    socket: { remoteAddress: "172.18.0.2" },
  }), false);
  assert.equal(trustedLauncherUploadPeer({
    ...loopback,
    headers: { ...loopback.headers, host: "192.168.1.20:4199", origin: "http://192.168.1.20:4199" },
  }), false);
  assert.equal(sameOriginRequest({
    ...loopback,
    headers: { ...loopback.headers, origin: "http://evil.example" },
  }), false);
  assert.equal(trustedLauncherUploadPeer({
    ...loopback,
    socket: { remoteAddress: "8.8.8.8" },
  }), false);
  assert.equal(trustedLauncherUploadPeer({
    ...loopback,
    socket: { remoteAddress: "127.0.0.1" },
    headers: { host: "public.example:4199", origin: "http://public.example:4199" },
  }), false);
});

test("the local Node process serves the dev shell with no account sign-in", async (t) => {
  const running = await startServer();
  t.after(() => running.child.kill("SIGTERM"));
  assert.match(running.output, /port checkpoint: http:\/\/127\.0\.0\.1:\d+/);
  const base = `http://localhost:${running.port}`;

  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /MC-Web launcher/);
  assert.match(html, /<input id="player-name"/);
  assert.doesNotMatch(html, /launcher_accounts|accounts\.json|Sign in with Microsoft|microsoft-auth\.js/i);
  assert.match(html, /offline-profile\.js/);
  assert.match(html, /INSTALL IN THIS BROWSER/);
  assert.match(html, /PLAY MINECRAFT/);

  const config = await fetch(`${base}/mcweb/config.json`).then((response) => response.json());
  assert.deepEqual(config.auth, { mode: "offline", required: false, interactive: false });
  assert.equal(config.gateway.transport, "none");
  assert.equal(config.gateway.relayConfigured, false);
  assert.deepEqual(config.gateway.allowedTargets, []);
  assert.equal(config.gateway.allowAnyTarget, false);

  const health = await fetch(`${base}/healthz`);
  assert.equal(health.status, 503);
  assert.deepEqual(await health.json(), { status: "degraded", runtime: "missing", relay: "none" });

  const manifest = await fetch(`${base}/mcweb/runtime-manifest`);
  assert.equal(manifest.status, 404);

  const buildStatus = await fetch(`${base}/mcweb/build/status`);
  assert.equal(buildStatus.status, 200);
  assert.equal((await buildStatus.json()).status, "idle");

  const refusedBuild = await fetch(`${base}/mcweb/build/start`, {
    method: "POST",
    headers: { Origin: "http://evil.example", "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(refusedBuild.status, 403);
});

test("account sign-in routes are gone even when the old auth environment is set", async (t) => {
  const running = await startServer(undefined, {
    MCWEB_MS_CLIENT_ID: "00000000-0000-0000-0000-000000000000",
    MCWEB_BROWSER_AUTH_PROXY: "1",
  });
  t.after(() => running.child.kill("SIGTERM"));
  const base = `http://localhost:${running.port}`;
  const config = await fetch(`${base}/mcweb/config.json`).then((response) => response.json());
  assert.equal(config.auth.interactive, false);
  assert.equal("microsoftClientId" in config.auth, false);
  for (const [method, path] of [
    ["GET", "/mcweb/auth/session"],
    ["POST", "/mcweb/auth/launcher-accounts"],
    ["POST", "/mcweb/auth/microsoft/complete"],
    ["POST", "/mcweb/auth/minecraft-session"],
    ["GET", "/mcweb/identity"],
    ["GET", "/auth/callback.html"],
  ]) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { Origin: base, "Content-Type": "application/json" },
      body: method === "POST" ? "{}" : undefined,
    });
    assert.ok(response.status === 404 || response.status === 405, `${method} ${path} -> ${response.status}`);
    assert.doesNotMatch(await response.text(), /accessToken|authenticated/);
  }
});

test("the local runtime boots verified cache artifacts without a service worker", async (t) => {
  const running = await startServer();
  t.after(() => running.child.kill("SIGTERM"));
  const base = `http://127.0.0.1:${running.port}`;

  const worker = await fetch(`${base}/dev/runtime-sw.js`);
  assert.equal(worker.status, 404);

  const bootstrapResponse = await fetch(`${base}/dev/runtime-bootstrap.js`);
  assert.equal(bootstrapResponse.status, 200);
  const bootstrap = await bootstrapResponse.text();
  assert.doesNotMatch(bootstrap, /serviceWorker\.register|did not take control/);
  assert.match(bootstrap, /URL\.createObjectURL\(await loader\.blob\(\)\)/);
  assert.match(bootstrap, /URL\.createObjectURL\(await wasm\.blob\(\)\)/);
  const [host, serverWorker] = await Promise.all([
    fetch(`${base}/dev/webgpu-host.js`).then((response) => response.text()),
    fetch(`${base}/dev/server-worker.js`).then((response) => response.text()),
  ]);
  assert.match(host, /localRuntimeUrls\?\.wasm/);
  assert.match(host, /const loaderPath\s*=\s*localRuntimeUrls\?\.loader/);
  assert.match(host, /script\.src\s*=\s*localRuntimeUrls\.loader/);
  assert.match(serverWorker, /loaderPath\s*\|\|\s*wasmPath\.replace/);

  const manifest = {
    version: 1,
    loader: "instantiate-streaming-v1",
    files: [
      { name: "minecraft-client.js", bytes: 1, sha256: "a".repeat(64) },
      { name: "minecraft-client.js.wasm", bytes: 2, sha256: "b".repeat(64) },
    ],
  };
  const pointer = { version: `v-${"a".repeat(20)}`, manifest };
  const cachedResponse = (value) => ({
    headers: { get: (name) => name.toLowerCase() === "content-length" ? String(value) : null },
    json: async () => pointer,
    blob: async () => new Blob([new Uint8Array(value)]),
  });
  const cache = {
    match: async (url) => String(url).endsWith("current.json")
      ? cachedResponse(0) : cachedResponse(String(url).endsWith(".wasm") ? 2 : 1),
  };
  let legacyWorkerRemoved = false;
  const serviceWorker = {
    getRegistrations: async () => [{
      active: { scriptURL: `${base}/dev/runtime-sw.js` },
      unregister: async () => { legacyWorkerRemoved = true; },
    }],
  };
  const elements = new Map();
  const element = (id) => elements.get(id) || elements.set(id, {
    hidden: false, textContent: "", dataset: {}, focus: () => {}, removeAttribute: () => {},
  }).get(id);
  const body = {
    append: (script) => queueMicrotask(() => script.onload?.()),
    dataset: {},
    style: {},
  };
  const context = {
    URL,
    URLSearchParams,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    location: { origin: base },
    navigator: { serviceWorker },
    caches: { open: async () => cache },
    document: {
      body,
      createElement: () => ({}),
      getElementById: element,
    },
    mcWebDevAuthAccepted: true,
    mcWebDevProfile: { id: "player", name: "Player" },
    mcWebDevGateway: {
      ready: true,
      provider: "node",
      localNode: true,
      allowAnyTarget: true,
      allowedTargets: ["*"],
      profile: { id: "player", name: "Player" },
      socketUrl: `${base.replace("http", "ws")}/mcweb/socket`,
    },
    mcWebDevRuntimeReady: true,
    mcWebDevDiagnostics: { mark: (phase) => phases.push(phase) },
  };
  const phases = [];
  runInNewContext(bootstrap, context, { filename: "runtime-bootstrap.js" });
  const result = await Promise.race([
    context.mcWebRuntime.start().then(() => "resolved", (error) => `error:${error.message}`),
    new Promise((resolve) => setTimeout(() => resolve("timeout"), 1000)),
  ]);
  assert.equal(result, "resolved");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(legacyWorkerRemoved, true);
  assert.match(context.mcWebDevRuntimeUrls.loader, /^blob:/);
  assert.match(context.mcWebDevRuntimeUrls.wasm, /^blob:/);
  assert.deepEqual(phases, ["play-requested", "build-activation-started", "build-cache-activated", "host-modules-loaded"]);
});

test("the game canvas uses the full safe viewport without a fixed aspect ratio", async (t) => {
  const running = await startServer();
  t.after(() => running.child.kill("SIGTERM"));
  const base = `http://127.0.0.1:${running.port}`;
  const [css, html] = await Promise.all([
    fetch(`${base}/site.css`).then((response) => response.text()),
    fetch(`${base}/`).then((response) => response.text()),
  ]);
  assert.match(css, /#minecraft-canvas[\s\S]*width:\s*var\(--mc-safe-width\)/);
  assert.match(css, /#minecraft-canvas[\s\S]*height:\s*var\(--mc-safe-height\)/);
  assert.doesNotMatch(css, /mc-canvas-aspect|aspect-ratio:\s*16\s*\/\s*9|1\.7777778/);
  assert.doesNotMatch(html, /data-default-aspect|data-game-viewport/);
});

function rawUpgrade(port, path, origin) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    let body = "";
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("timed out waiting for upgrade response"));
    }, 2000);
    socket.on("connect", () => socket.write(
      `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n`
      + "Connection: Upgrade\r\nUpgrade: websocket\r\n"
      + (origin ? `Origin: ${origin}\r\n` : "")
      + "Sec-WebSocket-Key: dGVzdC1rZXk=\r\nSec-WebSocket-Version: 13\r\n\r\n",
    ));
    socket.on("data", (chunk) => {
      body += chunk.toString("latin1");
      if (body.includes("\r\n\r\n")) { clearTimeout(timer); socket.destroy(); resolve(body); }
    });
    socket.on("error", reject);
  });
}

test("the server refuses every WebSocket upgrade, including same-origin /mcweb/socket", async (t) => {
  const running = await startServer();
  t.after(() => running.child.kill("SIGTERM"));
  const own = `http://127.0.0.1:${running.port}`;
  for (const [path, origin] of [["/mcweb/socket?host=192.168.1.9&port=25565", own],
    ["/mcweb/socket", null], ["/elsewhere", own]]) {
    assert.match(await rawUpgrade(running.port, path, origin), /^HTTP\/1\.1 404 Not Found/, path);
  }
});

test("the local server can disable in-page rebuilds", async (t) => {
  const running = await startServer(undefined, { MCWEB_DISABLE_LOCAL_BUILD: "1" });
  t.after(() => running.child.kill("SIGTERM"));
  const base = `http://127.0.0.1:${running.port}`;

  const status = await fetch(`${base}/mcweb/build/status`);
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), {
    status: "unavailable",
    message: "Local in-page builds are disabled; build from the terminal and restart the server.",
    startedAt: null,
    finishedAt: null,
  });

  const rebuild = await fetch(`${base}/mcweb/build/start`, {
    method: "POST",
    headers: { Origin: base, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(rebuild.status, 503);
  assert.equal((await rebuild.json()).status, "unavailable");
});
