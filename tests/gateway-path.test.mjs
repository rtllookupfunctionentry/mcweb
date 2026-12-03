import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BOOTSTRAP = await readFile(`${ROOT}/web/dev/runtime-bootstrap.js`, "utf8");

function runtimeContext(pageOrigin, socketUrl) {
  const page = new URL(`${pageOrigin}/`);
  const phases = [];
  const elements = new Map();
  const element = (id) => elements.get(id) || elements.set(id, {
    hidden: false,
    textContent: "",
    dataset: {},
    focus: () => {},
    removeAttribute: () => {},
  }).get(id);
  const pointer = {
    version: `v-${"a".repeat(20)}`,
    manifest: {
      version: 1,
      loader: "instantiate-streaming-v1",
      files: [
        { name: "minecraft-client.js", bytes: 1, sha256: "a".repeat(64) },
        { name: "minecraft-client.js.wasm", bytes: 2, sha256: "b".repeat(64) },
      ],
    },
  };
  const cache = {
    match: async (url) => String(url).endsWith("current.json")
      ? { json: async () => pointer }
      : { headers: { get: (name) => name.toLowerCase() === "content-length"
        ? String(String(url).endsWith(".wasm") ? 2 : 1) : null },
        blob: async () => new Blob([String(url).endsWith(".wasm") ? "ww" : "l"]) },
  };
  const context = {
    URL,
    URLSearchParams,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    location: {
      href: page.href,
      origin: page.origin,
      protocol: page.protocol,
      hostname: page.hostname,
      port: page.port,
    },
    navigator: {},
    caches: { open: async () => cache },
    document: {
      body: {
        append: (script) => queueMicrotask(() => script.onload?.()),
        dataset: {},
        style: {},
      },
      createElement: () => ({}),
      getElementById: element,
    },
    mcWebDevProfile: { id: "player", name: "Player" },
    mcWebDevGateway: {
      ready: true,
      provider: "node",
      localNode: true,
      allowAnyTarget: true,
      allowedTargets: ["*"],
      profile: { id: "player", name: "Player" },
      socketUrl,
    },
    mcWebDevRuntimeReady: true,
    mcWebDevDiagnostics: { mark: (phase) => phases.push(phase) },
  };
  runInNewContext(BOOTSTRAP, context, { filename: "runtime-bootstrap.js" });
  return { context, phases };
}

async function start(pageOrigin, socketUrl) {
  const value = runtimeContext(pageOrigin, socketUrl);
  await value.context.mcWebRuntime.start();
  return value;
}

test("an offline profile boots with the gateway open to the MC-Web server only", async () => {
  const { context } = await start("http://127.0.0.1:4199", "ws://127.0.0.1:4199/mcweb/socket");
  assert.equal(context.mcWebConfig.auth.mode, "offline");
  assert.equal(context.mcWebConfig.auth.online, false);
  assert.equal(context.mcWebConfig.gateway.socketPath, "/mcweb/socket");
  assert.equal(context.mcWebConfig.gateway.allowAnyTarget, false);
  assert.deepEqual([...context.mcWebConfig.gateway.allowedTargets], ["play.mcweb:25565"]);
  const session = context.mcWebAuthGate.session();
  assert.equal(session.authenticated, false);
  assert.equal(session.profile.name, "Player");
});

test("Play refuses to boot without a chosen player profile", async () => {
  const value = runtimeContext("http://127.0.0.1:4199", "ws://127.0.0.1:4199/mcweb/socket");
  value.context.mcWebDevProfile = null;
  await assert.rejects(value.context.mcWebRuntime.start(), /choose a player name/);
});
