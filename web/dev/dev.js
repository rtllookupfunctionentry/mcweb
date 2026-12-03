"use strict";

// Local development launcher bridge. There is no account sign-in: the player
// picks a name and plays single-player with a local offline profile
// (offline-profile.js). No credentials or tokens are read, stored, or sent.
const BUILD_CACHE = "mcweb-dev-build-v1";
const BUILD_URL_PREFIX = "/dev/graal/";
const BUILD_POINTER_URL = `${BUILD_URL_PREFIX}current.json`;
const BUILD_STATUS_URL = "/mcweb/build/status";
const BUILD_START_URL = "/mcweb/build/start";
const AUDIO_CACHE = "mcweb-dev-audio-v1";
const AUDIO_URL_PREFIX = "/mcweb-audio/";
const STREAMING_LOADER_VERSION = "instantiate-streaming-v1";
const MAX_RUNTIME_BYTES = Object.freeze({
  "minecraft-client.js": 2 * 1024 * 1024,
  "minecraft-client.js.wasm": 220 * 1024 * 1024,
});

// Cache Storage entries bigger than this are written in parts of this size.
const CACHE_PART = 32 << 20;

// The 140 MB Wasm image is stored in 32 MB parts (<url>.part0, .part1, ...)
// since 2026-11-09: one Cache Storage entry that big fails on some devices
// with a quota error even when there is room. Installs from before keep one
// whole entry. Either way this gives one Response (runtime-bootstrap.js has the same).
async function cachedFile(cache, url) {
  const whole = await cache.match(url);
  if (whole) return whole;
  const parts = [];
  for (let n = 0; ; n++) {
    const part = await cache.match(`${url}.part${n}`);
    if (!part) break;
    parts.push(part);
  }
  if (!parts.length) return undefined;
  const size = parts.reduce((sum, part) => sum + Number(part.headers.get("content-length") || 0), 0);
  let at = 0;
  let reader = null;
  const body = new ReadableStream({
    async pull(controller) {
      for (;;) {
        reader ||= at < parts.length ? parts[at].body.getReader() : null;
        if (!reader) { controller.close(); return; }
        const { value, done } = await reader.read();
        if (!done) { controller.enqueue(value); return; }
        reader = null;
        at++;
      }
    },
    cancel() { reader?.cancel().catch(() => {}); },
  });
  const type = String(url).endsWith(".wasm") ? "application/wasm" : "text/javascript; charset=utf-8";
  return new Response(body, { headers: { "Content-Type": type, "Content-Length": String(size) } });
}

let serverReady = false;
let verifiedRuntime = null;
let runtimeAvailable = false;
let installStarted = false;
let buildState = { status: "idle", message: "" };

const markPhase = (phase, detail = "") => globalThis.mcWebDevDiagnostics?.mark?.(phase, detail);

function currentPlayerName() {
  return String(document.getElementById("player-name")?.value || "").trim();
}

function updatePlayerStatus() {
  const name = currentPlayerName();
  const valid = globalThis.mcWebOfflineProfile.validName(name);
  setStatus("dev-status", valid
    ? `Player: ${name} (offline, single-player).`
    : "Player: names are 3-16 letters, digits, or underscores.", valid ? "accepted" : "locked");
  return valid;
}

function setStatus(id, message, state = "") {
  const element = document.getElementById(id);
  if (!element) return;
  element.textContent = String(message);
  element.dataset.state = state;
}

function validManifest(manifest) {
  if (manifest?.version !== 1 || manifest.loader !== STREAMING_LOADER_VERSION
      || !Array.isArray(manifest.files) || manifest.files.length !== 2) return false;
  const names = new Set(manifest.files.map((entry) => entry?.name));
  return names.size === 2 && names.has("minecraft-client.js") && names.has("minecraft-client.js.wasm")
    && manifest.files.every((entry) => MAX_RUNTIME_BYTES[entry.name]
      && Number.isSafeInteger(entry.bytes) && entry.bytes > 0 && entry.bytes <= MAX_RUNTIME_BYTES[entry.name]
      && /^[0-9a-f]{64}$/i.test(entry.sha256));
}

async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (value) => value.toString(16).padStart(2, "0")).join("");
}

async function fetchJson(path) {
  const response = await fetch(path, { cache: "no-store", credentials: "same-origin" });
  // The hosted site answers unknown paths with its launcher page, not JSON: no
  // local server there. (Taking that for one polled these every 2 s all game.)
  const isJson = /application\/json/i.test(response.headers.get("content-type") || "");
  const body = isJson ? await response.json().catch(() => ({})) : {};
  if (!response.ok) throw new Error(body.error || `${path} returned HTTP ${response.status}`);
  if (!isJson) throw new Error(`${path} isn't served here`);
  return body;
}

async function refreshLocalServer() {
  try {
    await fetchJson("/mcweb/config.json");
    serverReady = true;
    setStatus("receiver-status", "Local server: connected.", "accepted");
  } catch (error) {
    serverReady = false;
    setStatus("receiver-status",
      "Local server: none on this device. Load a game file exported on your PC, or start the server and reload.", "");
  }
  updateRuntimeUi(Boolean(verifiedRuntime));
  updateInstallAvailability();
  return serverReady;
}

function updateRuntimeUi(installed) {
  const install = document.getElementById("install-locally");
  const remove = document.getElementById("delete-local-install");
  const play = document.getElementById("dev-play-button");
  if (install) {
    install.hidden = installed || !serverReady;
    install.disabled = installed;
    install.textContent = "INSTALL IN THIS BROWSER";
  }
  const exportLink = document.getElementById("export-game-file");
  if (exportLink) exportLink.hidden = !serverReady || !runtimeAvailable;
  if (remove) { remove.hidden = !installed; remove.disabled = !installed; }
  if (play) {
    play.disabled = !installed || !globalThis.mcWebOfflineProfile?.validName(currentPlayerName());
    play.textContent = "PLAY MINECRAFT";
  }
}

function updateInstallAvailability() {
  const button = document.getElementById("install-locally");
  if (button) button.disabled = !runtimeAvailable || installStarted || Boolean(verifiedRuntime);
  const buildButton = document.getElementById("build-locally");
  if (buildButton) {
    const unavailable = buildState.status === "unavailable" || !serverReady;
    buildButton.hidden = unavailable;
    buildButton.disabled = unavailable || !serverReady || installStarted || buildState.status === "running";
  }
}

function updateBuildUi() {
  const button = document.getElementById("build-locally");
  const progress = document.getElementById("build-progress");
  const bar = document.getElementById("build-progress-bar");
  const label = document.getElementById("build-progress-label");
  const help = document.getElementById("build-help");
  const status = document.getElementById("build-status");
  const running = buildState.status === "running";
  if (!serverReady) {
    if (progress) progress.hidden = true;
    if (label) label.hidden = true;
    if (help) help.hidden = true;
    if (button) button.hidden = true;
    setStatus("build-status", "Build: games are built on a PC. Export the game file there, then load it here.", "");
    updateInstallAvailability();
    return;
  }
  if (progress) progress.hidden = !running;
  if (bar) bar.style.width = running ? "72%" : buildState.status === "succeeded" ? "100%" : "0%";
  if (label) {
    label.hidden = !running && buildState.status !== "failed";
    label.textContent = buildState.message || "";
  }
  if (help) help.hidden = buildState.status === "unavailable"
    || (runtimeAvailable && buildState.status !== "failed");
  if (button) {
    button.hidden = buildState.status === "unavailable";
    button.textContent = running ? "BUILDING GAME…"
      : buildState.status === "failed" ? "RETRY BUILD"
        : runtimeAvailable ? "REBUILD GAME" : "BUILD GAME FOR BROWSER";
  }
  if (status) {
    if (buildState.status === "unavailable") {
      setStatus("build-status", `Build: ${buildState.message || "the build button is unavailable. Build from the terminal, then restart the server."}`, "accepted");
    } else if (running) setStatus("build-status", `Build: ${buildState.message || "building the game for this browser."}`, "reading");
    else if (buildState.status === "failed") setStatus("build-status", `Build: ${buildState.message}`, "locked");
    else if (runtimeAvailable) setStatus("build-status", "Build: ready to install in this browser.", "accepted");
    else setStatus("build-status", "Build: none found. Click Build game for browser.", "locked");
  }
  updateInstallAvailability();
}

async function refreshBuildStatus() {
  try {
    buildState = await fetchJson(BUILD_STATUS_URL);
    const manifestResponse = await fetch("/mcweb/runtime-manifest", {
      cache: "no-store", credentials: "same-origin",
    });
    runtimeAvailable = manifestResponse.ok;
    if (runtimeAvailable && buildState.status === "failed") buildState = { ...buildState, status: "succeeded" };
  } catch (error) {
    runtimeAvailable = false;
    buildState = { status: "failed", message: String(error?.message || "the local build status is unavailable") };
  }
  updateBuildUi();
  return runtimeAvailable;
}

async function startLocalBuild() {
  if (!serverReady) throw new Error("The local server is not connected.");
  if (buildState.status === "running") return;
  const button = document.getElementById("build-locally");
  if (button) button.disabled = true;
  buildState = { status: "running", message: "preparing the local Minecraft installation" };
  updateBuildUi();
  markPhase("local-build-requested");
  try {
    const response = await fetch(BUILD_START_URL, {
      method: "POST", cache: "no-store", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `local build request returned HTTP ${response.status}`);
    buildState = body;
    updateBuildUi();
    markPhase("local-build-started");
  } catch (error) {
    buildState = { status: "failed", message: String(error?.message || error) };
    updateBuildUi();
    throw error;
  }
}

// `build`: the game file's build number (newer files carry it); the launcher
// compares it with the newest build that needs a new file (launcher/builds.js).
async function cacheRuntime(manifest, artifacts, source = "local-node", build = null) {
  const cache = await caches.open(BUILD_CACHE);
  const version = `v-${manifest.files.map((entry) => entry.sha256.slice(0, 12)).join("-")}`;
  for (const entry of manifest.files) {
    const bytes = artifacts.get(entry.name);
    const contentType = entry.name.endsWith(".wasm") ? "application/wasm" : "text/javascript; charset=utf-8";
    const url = new URL(`${BUILD_URL_PREFIX}${entry.name}`, location.origin).href;
    // Out with this file's old copy, whole or in parts, before the new one goes in.
    await cache.delete(url);
    for (let n = 0; await cache.delete(`${url}.part${n}`); n++);
    if (bytes.length <= CACHE_PART) {
      await cache.put(url, new Response(bytes, {
        headers: { "Content-Type": contentType, "Content-Length": String(entry.bytes), "Cache-Control": "no-store" },
      }));
      continue;
    }
    for (let at = 0, n = 0; at < bytes.length; at += CACHE_PART, n++) {
      const part = bytes.subarray(at, Math.min(bytes.length, at + CACHE_PART));
      await cache.put(`${url}.part${n}`, new Response(new Blob([part]), {
        headers: { "Content-Type": "application/octet-stream", "Content-Length": String(part.length), "Cache-Control": "no-store" },
      }));
    }
  }
  const pointer = { version, manifest, ...(Number.isSafeInteger(build) && build > 0 ? { build } : {}) };
  await cache.put(new URL(BUILD_POINTER_URL, location.origin), new Response(JSON.stringify(pointer), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  }));
  return { version, manifest, source };
}

async function readCachedRuntime() {
  try {
    const cache = await caches.open(BUILD_CACHE);
    const response = await cache.match(new URL(BUILD_POINTER_URL, location.origin));
    if (!response) return null;
    const pointer = await response.json();
    if (!/^v-[0-9a-f-]{20,80}$/i.test(String(pointer?.version || "")) || !validManifest(pointer.manifest)) return null;
    for (const entry of pointer.manifest.files) {
      const cached = await cachedFile(cache, new URL(`${BUILD_URL_PREFIX}${entry.name}`, location.origin));
      if (!cached || Number(cached.headers.get("content-length")) !== entry.bytes) return null;
    }
    return { version: pointer.version, manifest: pointer.manifest, source: "cache" };
  } catch { return null; }
}

function markRuntimeInstalled(runtime, message = null) {
  verifiedRuntime = runtime;
  installStarted = true;
  globalThis.mcWebDevRuntime = Object.freeze({ version: runtime.version, manifest: runtime.manifest });
  globalThis.mcWebDevRuntimeReady = true;
  // The page's other steps show as soon as the game is there (site.css).
  document.documentElement.classList.remove("mcweb-locked");
  markPhase("build-verified", runtime.source || "local-node");
  updateRuntimeUi(true);
  setStatus("runtime-status", message || `Browser: installed ${runtime.version}.`, "accepted");
  const note = document.getElementById("dev-play-note");
  if (note) note.textContent = "This browser verified and stored the two build files. The files did not leave this computer.";
  globalThis.McWebBuilds?.paint("minecraft");
}

async function installLocally() {
  if (!serverReady) throw new Error("The local server is not connected.");
  if (!runtimeAvailable) throw new Error("Build the game for the browser first.");
  const button = document.getElementById("install-locally");
  installStarted = true;
  updateInstallAvailability();
  if (button) button.textContent = "INSTALLING IN BROWSER…";
  markPhase("local-build-install-requested");
  setStatus("runtime-status", "Browser: reading the local build details.", "reading");
  try {
    const manifest = await fetchJson("/mcweb/runtime-manifest");
    if (!validManifest(manifest)) throw new Error("local Node returned a non-allowlisted build manifest");
    const artifacts = new Map();
    for (const entry of manifest.files) {
      const response = await fetch(`/graal/${encodeURIComponent(entry.name)}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`could not read ${entry.name} from the local Node process`);
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength !== entry.bytes || await sha256(bytes) !== entry.sha256.toLowerCase()) throw new Error(`${entry.name} failed local hash verification`);
      artifacts.set(entry.name, bytes);
      markPhase("local-build-artifact-verified", entry.name);
    }
    markRuntimeInstalled(await cacheRuntime(manifest, artifacts), "Browser: build installed and verified.");
    markPhase("local-build-committed");
  } finally {
    installStarted = false;
    updateInstallAvailability();
    if (button && !verifiedRuntime) button.textContent = "INSTALL IN THIS BROWSER";
  }
}

function showImportProgress(done, total) {
  const progress = document.getElementById("runtime-progress");
  const bar = document.getElementById("runtime-progress-bar");
  const label = document.getElementById("runtime-progress-label");
  const visible = total > 0;
  if (progress) progress.hidden = !visible;
  if (label) label.hidden = !visible;
  if (bar) bar.style.width = visible ? `${Math.min(100, (done / total) * 100).toFixed(1)}%` : "0%";
  if (label && visible) label.textContent = `Reading the game file: ${megabytes(done)} of ${megabytes(total)}.`;
}

// ---- space ----
const SPACE_GB = (n) => `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;
// The other games this browser holds for the site (their pages' installs), by name.
const OTHER_GAMES = { badpiggies: "Bad Piggies", terraria: "Terraria", stardew: "Stardew Valley", brotato: "Brotato", balatro: "Balatro", escapists2: "The Escapists 2", peak: "PEAK", fnaf1: "Five Nights at Freddy's", fnaf2: "Five Nights at Freddy's 2", fnaf3: "Five Nights at Freddy's 3", fnaf4: "Five Nights at Freddy's 4", fnaf4he: "FNaF 4: Halloween Edition", fnafworld: "FNaF World", fnafsl: "Sister Location", fnafucn: "Ultimate Custom Night", angrybirds: "Angry Birds", angrybirdsspace: "Angry Birds Space", angrybirdsstarwars: "Angry Birds Star Wars", angrybirdsstarwars2: "Angry Birds Star Wars II", angrybirdsgo: "Angry Birds Go!", horizon: "Minecraft: Horizon", gettingoverit: "Getting Over It", amongus: "Among Us", stickfight: "Stick Fight", btd6: "Bloons TD 6", gardendless: "Gardendless" };
async function otherGamesHere() {
  const names = await caches.keys().catch(() => []);
  return Object.keys(OTHER_GAMES).filter((id) => names.some((n) => ["build", "files", "framework"].some((kind) => n.startsWith(`${id}-${kind}-`)))).map((id) => OTHER_GAMES[id]);
}
// What to say when this browser won't give the site enough room. Clearing the
// site's data doesn't help when the device itself is short of space: Chrome
// lets a site use only part of the disk's free space, and Incognito or Guest
// windows get very little.
async function spaceAdvice(needed) {
  const estimate = await navigator.storage?.estimate?.().catch(() => null);
  const room = estimate ? Math.max(0, estimate.quota - estimate.usage) : null;
  const others = await otherGamesHere();
  return [
    room !== null ? `Minecraft needs about ${SPACE_GB(needed)}, and this browser only lets this site use ${SPACE_GB(room)} more right now.` : `Minecraft needs about ${SPACE_GB(needed)} of space in this browser.`,
    "Chrome lets a website use only part of the device's free disk space, so clearing this site's data doesn't help if the device itself is nearly full.",
    "Free up space on the device (in the Files app: Downloads, old videos, Android apps; you can delete the .mcweb file once it's loaded), and don't use an Incognito or Guest window.",
    others.length ? `Other games loaded on this site also use space here: ${others.join(", ")}. Remove one on its page (More, then REMOVE FROM THIS BROWSER) if you don't need it.` : "",
    "Then load the game file again.",
  ].filter(Boolean).join(" ");
}
const isQuota = (error) => error?.name === "QuotaExceededError" || /quota|no space|not enough space|disk full/i.test(String(error?.message || error));

/**
 * Installs the game from a file exported on a PC (tools/game-file.mjs). The
 * runtime is committed once both of its files verify; staged sounds follow
 * into the same cache the audio host reads, one verified file at a time.
 */
async function importGameFile(file) {
  const button = document.getElementById("load-game-file");
  if (button) button.disabled = true;
  const artifacts = new Map();
  let header = null;
  let runtimeCommitted = false;
  let audioCache = null;
  let sounds = 0;
  let needed = file.size;
  markPhase("game-file-import-started", file.name);
  setStatus("runtime-status", "Browser: reading the game file.", "reading");
  try {
    await globalThis.mcWebGameFile.read(file, {
      async onHeader(value) {
        if (!validManifest(value.runtime)) throw new Error("the game file holds a build this page cannot run");
        header = value;
        // Ask the browser to keep the site's data, and stop early (before writing
        // anything) when it plainly can't hold the game.
        await navigator.storage?.persist?.().catch(() => false);
        needed = value.entries.reduce((sum, entry) => sum + (entry.bytes || 0), 0);
        const estimate = await navigator.storage?.estimate?.().catch(() => null);
        // The old install's files get replaced, so they count as room.
        const replacing = verifiedRuntime?.manifest?.files?.reduce((sum, f) => sum + (f.bytes || 0), 0) || 0;
        // Only a note: some browsers (Brave) report far less room than they really give, so
        // this never stops a load; one that really runs out fails with the browser's own error.
        if (estimate && estimate.quota - estimate.usage + replacing < needed + 64e6) console.warn("storage estimate says too little room; trying anyway");
      },
      async onEntry(entry, bytes) {
        if (entry.area === "runtime") {
          artifacts.set(entry.path, bytes);
          if (artifacts.size === 2) {
            markRuntimeInstalled(await cacheRuntime(header.runtime, artifacts, "game-file", header.build),
              header.entries.length > 2
                ? "Browser: game installed. Sounds are still loading; you can press PLAY now."
                : "Browser: game installed from the file.");
            artifacts.clear();
            runtimeCommitted = true;
          }
          return;
        }
        audioCache ??= await caches.open(AUDIO_CACHE);
        await audioCache.put(new URL(`${AUDIO_URL_PREFIX}${entry.path}`, location.origin), new Response(bytes, {
          headers: {
            "Content-Type": entry.path.endsWith(".json") ? "application/json; charset=utf-8" : "audio/ogg",
            "Content-Length": String(entry.bytes),
          },
        }));
        sounds += 1;
      },
      onProgress: showImportProgress,
    });
    setStatus("runtime-status", sounds
      ? `Browser: game and ${sounds} sound files installed from the file.`
      : "Browser: game installed from the file (it has no sounds, so the game will be silent).", "accepted");
    markPhase("game-file-import-committed", String(sounds));
  } catch (error) {
    let message = String(error?.message || error);
    markPhase("game-file-import-failed", message);
    if (isQuota(error)) {
      // A half-written game only takes space: out with it (worlds and settings are elsewhere).
      if (!runtimeCommitted) {
        await caches.delete(BUILD_CACHE).catch(() => {});
        verifiedRuntime = null;
        updateRuntimeUi(false);
      }
      message = await spaceAdvice(needed);
      setStatus("runtime-status", runtimeCommitted
        ? `Browser: the game installed, but sounds stopped after ${sounds} files: the browser is out of space. ${message}`
        : `Browser: not enough space to install Minecraft. ${message}`, "locked");
      return;
    }
    setStatus("runtime-status", runtimeCommitted
      ? `Browser: the game installed, but sounds stopped after ${sounds} files: ${message}`
      : `Browser: could not install the game file: ${message}`, "locked");
  } finally {
    showImportProgress(0, 0);
    if (button) button.disabled = false;
  }
}

async function deleteLocalInstall() {
  if (typeof globalThis.confirm !== "function" || !globalThis.confirm("Remove the installed build from this browser?")) return;
  await caches.delete(BUILD_CACHE);
  await caches.delete(AUDIO_CACHE);
  verifiedRuntime = null;
  installStarted = false;
  globalThis.mcWebDevRuntime = null;
  globalThis.mcWebDevRuntimeReady = false;
  document.documentElement.classList.add("mcweb-locked");
  markPhase("build-deleted");
  updateRuntimeUi(false);
  updateInstallAvailability();
  setStatus("runtime-status", "Browser: installed build removed.", "locked");
}

const packToggle = document.getElementById("pack-toggle");
const packBody = document.getElementById("pack-body");
const packDrop = document.getElementById("pack-drop");
const packList = document.getElementById("pack-list");
const packStatus = document.getElementById("pack-status");
const packFileInput = document.getElementById("pack-file-input");
const packDirInput = document.getElementById("pack-dir-input");
let packModule = null;

async function packs() {
  if (!packModule) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/dev/resource-packs.js?v=20260823-local-packs";
      script.onload = resolve;
      script.onerror = () => reject(new Error("Could not load the pack manager"));
      document.body.append(script);
    });
    packModule = globalThis.mcWebResourcePacks;
  }
  return packModule;
}

const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

async function refreshPackList() {
  const installed = await (await packs()).list();
  packList.replaceChildren(...installed.map((pack) => {
    const row = document.createElement("li");
    const label = document.createElement("strong");
    label.textContent = pack.name;
    const detail = document.createElement("span");
    detail.textContent = `${pack.files} files · ${megabytes(pack.bytes)}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "pack-remove";
    remove.textContent = "REMOVE";
    remove.addEventListener("click", () => packTask(async () => {
      await (await packs()).remove(pack.name);
      packStatus.textContent = `Removed ${pack.name}.`;
    }));
    row.append(label, detail, remove);
    return row;
  }));
}

async function packTask(work) {
  for (const button of packBody.querySelectorAll("button")) button.disabled = true;
  try {
    await work();
  } catch (error) {
    packStatus.textContent = error?.message || String(error);
  } finally {
    for (const button of packBody.querySelectorAll("button")) button.disabled = false;
    await refreshPackList().catch(() => {});
  }
}

function reportInstalled(result) {
  packStatus.textContent =
    `Installed ${result.name}: ${result.files} files, ${megabytes(result.bytes)}.`;
}

function installOne(file) {
  return packTask(async () => {
    const api = await packs();
    reportInstalled(await api.install(file, (progress) => {
      if (progress.stage === "unpacking" && progress.total) {
        packStatus.textContent = `Unpacking ${progress.done || 0}/${progress.total}…`;
      } else if (progress.stage) {
        packStatus.textContent = `${progress.stage}…`;
      }
    }));
  });
}

async function readDroppedDirectory(entry, prefix, out) {
  const reader = entry.createReader();
  for (;;) {
    const batch = await new Promise((resolve, reject) =>
      reader.readEntries(resolve, reject));
    if (batch.length === 0) return out;
    for (const child of batch) {
      const path = `${prefix}${child.name}`;
      if (child.isDirectory) await readDroppedDirectory(child, `${path}/`, out);
      else {
        const file = await new Promise((resolve, reject) => child.file(resolve, reject));
        Object.defineProperty(file, "webkitRelativePath", { value: path });
        out.push(file);
      }
    }
  }
}

// ---- ready-made worlds (worlds/worlds.json) and world .zip import/export ----

let worldModule = null;
let playRequested = false;

async function worldFiles() {
  if (!worldModule) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/dev/world-files.js?v=20261017-worlds3";
      script.onload = resolve;
      script.onerror = () => reject(new Error("Could not load the world manager"));
      document.body.append(script);
    });
    worldModule = globalThis.mcWebWorlds;
  }
  return worldModule;
}

function worldStatus(text) {
  const status = document.getElementById("world-status");
  if (status) status.textContent = text;
}

/** The game reads its world list once, when it boots. */
function worldAddedText(levelId) {
  return playRequested
    ? `Added "${levelId}". Reload this page and it will be in Singleplayer.`
    : `Added "${levelId}". Press PLAY: it is in Singleplayer.`;
}

function worldProgress(prefix) {
  return (progress) => {
    if (progress.stage === "unpacking" && progress.total) {
      worldStatus(`${prefix}: unpacking ${progress.done || 0}/${progress.total}…`);
    } else if (progress.stage) {
      worldStatus(`${prefix}: ${progress.stage}…`);
    }
  };
}

async function worldTask(work) {
  const buttons = document.querySelectorAll(".step-worlds button");
  for (const button of buttons) button.disabled = true;
  try {
    await work();
  } catch (error) {
    worldStatus(error?.message || String(error));
  } finally {
    for (const button of buttons) button.disabled = false;
    await refreshWorldList().catch(() => {});
  }
}

async function refreshWorldList() {
  const list = document.getElementById("world-list");
  if (!list) return;
  const saved = await (await worldFiles()).list();
  list.replaceChildren(...saved.map((world) => {
    const row = document.createElement("li");
    const label = document.createElement("strong");
    label.textContent = world.levelId;
    const detail = document.createElement("span");
    detail.textContent = megabytes(world.bytes);
    const exportButton = document.createElement("button");
    exportButton.type = "button";
    exportButton.className = "pack-remove world-export";
    exportButton.textContent = "EXPORT .ZIP";
    exportButton.addEventListener("click", () => worldTask(async () => {
      worldStatus(`Packing ${world.levelId}…`);
      const bytes = await (await worldFiles()).exportZip(world.levelId);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
      link.download = `${world.levelId}.zip`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      worldStatus(`Exported ${world.levelId}.zip (${megabytes(bytes.byteLength)}).`);
    }));
    row.append(label, detail, exportButton);
    return row;
  }));
}

function worldCard(world) {
  const item = document.createElement("li");
  item.className = "world-card";
  const head = document.createElement("div");
  head.className = "world-head";
  const name = document.createElement("strong");
  name.textContent = world.name;
  const meta = document.createElement("span");
  meta.className = "world-meta";
  meta.textContent = [world.seed ? `Seed ${world.seed}` : "", megabytes(world.bytes)]
    .filter(Boolean).join(" · ");
  head.append(name, meta);
  const text = document.createElement("p");
  text.className = "world-desc";
  text.textContent = world.description;
  const buttons = document.createElement("div");
  buttons.className = "world-buttons";
  const add = document.createElement("button");
  add.type = "button";
  add.className = "mc-button mc-button-small";
  add.textContent = "ADD TO MY WORLDS";
  add.addEventListener("click", () => worldTask(async () => {
    const api = await worldFiles();
    const result = await api.importUrl(`worlds/${world.file}`, world.name, worldProgress(world.name));
    worldStatus(worldAddedText(result.levelId));
  }));
  const download = document.createElement("a");
  download.className = "world-download";
  download.href = `worlds/${world.file}`;
  // The site stores worlds as .bin (see tools/stage-site.mjs); save them as .zip.
  download.download = world.download || world.file;
  download.textContent = "download .zip";
  buttons.append(add, download);
  item.append(head, text, buttons);
  return item;
}

async function loadWorldCatalog() {
  const catalog = document.getElementById("world-catalog");
  if (!catalog) return;
  let worlds = [];
  try {
    const response = await fetch("worlds/worlds.json", { cache: "no-cache" });
    if (response.ok) worlds = (await response.json()).worlds || [];
  } catch { /* a site without the worlds folder */ }
  catalog.replaceChildren(...worlds.map(worldCard));
  if (worlds.length === 0) worldStatus("No ready-made worlds on this site. You can still import a world .zip.");
}

if (typeof document !== "undefined") {
  globalThis.mcWebDevProfile = null;
  globalThis.mcWebDevRuntimeReady = false;
  const nameInput = document.getElementById("player-name");
  if (nameInput) {
    nameInput.value = globalThis.mcWebOfflineProfile.savedName();
    nameInput.addEventListener("input", () => {
      if (updatePlayerStatus()) globalThis.mcWebOfflineProfile.saveName(currentPlayerName());
      updateRuntimeUi(Boolean(verifiedRuntime));
    });
  }
  updatePlayerStatus();
  markPhase("dev-shell-ready");
  updateRuntimeUi(false);

  document.getElementById("install-locally")?.addEventListener("click", () => installLocally().catch((error) => {
    installStarted = false;
    updateInstallAvailability();
    setStatus("runtime-status", `Browser: ${String(error?.message || error)}`, "locked");
  }));
  document.getElementById("build-locally")?.addEventListener("click", () => startLocalBuild().catch((error) => {
    setStatus("build-status", `Build: ${String(error?.message || error)}`, "locked");
  }));
  document.getElementById("delete-local-install")?.addEventListener("click", deleteLocalInstall);
  const gameFileInput = document.getElementById("game-file-input");
  document.getElementById("load-game-file")?.addEventListener("click", () => gameFileInput?.click());
  gameFileInput?.addEventListener("change", async () => {
    const [file] = gameFileInput.files;
    gameFileInput.value = "";
    if (file) await importGameFile(file);
  });
  document.getElementById("clear-runtime-diagnostics")?.addEventListener("click", async () => {
    await globalThis.mcWebDevDiagnostics?.clear?.();
  });
  packToggle?.addEventListener("click", async () => {
    const open = packBody.hidden;
    packBody.hidden = !open;
    packToggle.setAttribute("aria-expanded", String(open));
    if (open) await packTask(refreshPackList);
  });

  packDrop?.addEventListener("dragover", (event) => {
    event.preventDefault();
    packDrop.classList.add("pack-drop-active");
  });
  packDrop?.addEventListener("dragleave", () => packDrop.classList.remove("pack-drop-active"));
  packDrop?.addEventListener("drop", async (event) => {
    event.preventDefault();
    packDrop.classList.remove("pack-drop-active");
    const entries = [...event.dataTransfer.items]
      .map((item) => item.webkitGetAsEntry?.())
      .filter(Boolean);
    for (const entry of entries) {
      if (entry.isDirectory) {
        await packTask(async () => {
          const files = await readDroppedDirectory(entry, `${entry.name}/`, []);
          reportInstalled(await (await packs()).installDirectory(files));
        });
      } else {
        await installOne(await new Promise((resolve, reject) => entry.file(resolve, reject)));
      }
    }
  });

  packFileInput?.addEventListener("change", async () => {
    for (const file of packFileInput.files) await installOne(file);
    packFileInput.value = "";
  });
  packDirInput?.addEventListener("change", async () => {
    const picked = packDirInput.files;
    if (picked.length > 0) {
      await packTask(async () => {
        reportInstalled(await (await packs()).installDirectory(picked));
      });
    }
    packDirInput.value = "";
  });
  document.getElementById("pack-pick-file")?.addEventListener("click", () => packFileInput.click());
  document.getElementById("pack-pick-dir")?.addEventListener("click", () => packDirInput.click());
  for (const button of document.querySelectorAll(".dev-copy")) {
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy || "");
        button.textContent = "COPIED";
        setTimeout(() => { button.textContent = "COPY"; }, 1200);
      } catch { button.textContent = "SELECT"; }
    });
  }
  // Touchpad mode: webgpu-host.js reads mcWebTouchpadMode on every click, so
  // the box can change between sessions without a reload. Remembered per browser.
  const touchpadBox = document.getElementById("touchpad-mode");
  if (touchpadBox) {
    let saved = null;
    try { saved = localStorage.getItem("mcweb.touchpadMode"); } catch {}
    // A Chromebook with no choice made yet starts with it on. (Same test as launcher/touchpad.js:
    // the user agent, or the client hints when a school extension changed the user agent text.)
    const chromebook = /\bCrOS\b/.test(navigator.userAgent || "") || /chrome ?os/i.test(navigator.userAgentData?.platform || "");
    const auto = saved === null && chromebook;
    touchpadBox.checked = saved === "1" || auto;
    if (auto) try { localStorage.setItem("mcweb.touchpadMode", "1"); } catch {}
    globalThis.mcWebTouchpadMode = touchpadBox.checked;
    const hint = document.getElementById("touchpad-hint");
    if (hint && auto) { hint.textContent = "Turned on because this is a Chromebook. Turn it off if you play with a mouse."; hint.hidden = false; }
    touchpadBox.addEventListener("change", () => {
      globalThis.mcWebTouchpadMode = touchpadBox.checked;
      if (hint) hint.hidden = true;
      try { localStorage.setItem("mcweb.touchpadMode", touchpadBox.checked ? "1" : "0"); } catch {}
    });
  }
  // The game is played fullscreen: there, Keyboard Lock (webgpu-host.js)
  // gives it Ctrl+W and the other keys Chrome keeps for itself in a window.
  // Leaving fullscreen mid-game shows an overlay offering the way back.
  const fullscreenReturn = document.getElementById("fullscreen-return");
  let windowedByChoice = false;
  const enterFullscreen = () => {
    if (document.fullscreenElement || !document.documentElement.requestFullscreen) return Promise.resolve();
    return document.documentElement.requestFullscreen({ navigationUI: "hide" })
      .catch((error) => markPhase("fullscreen-refused", String(error?.message || error)));
  };
  document.addEventListener("fullscreenchange", () => {
    if (!fullscreenReturn) return;
    const inGame = document.body.dataset.gameActive === "true";
    fullscreenReturn.hidden = Boolean(document.fullscreenElement) || !inGame || windowedByChoice;
  });
  document.getElementById("fullscreen-return-button")?.addEventListener("click", () => {
    void enterFullscreen().then(() => {
      document.getElementById("minecraft-canvas")?.focus({ preventScroll: true });
    });
  });
  document.getElementById("fullscreen-return-dismiss")?.addEventListener("click", () => {
    windowedByChoice = true;
    if (fullscreenReturn) fullscreenReturn.hidden = true;
    document.getElementById("minecraft-canvas")?.focus({ preventScroll: true });
  });
  // Build 24: begin compiling the game image while the pointer or focus is on
  // PLAY (runtime-bootstrap.js mcWebWasmShare.prewarm). Play reuses that
  // compile; a build installed in between is compiled again.
  for (const type of ["pointerenter", "focus", "touchstart"]) {
    document.getElementById("dev-play-button")?.addEventListener(type, (event) => {
      if (globalThis.mcWebDevRuntimeReady && !event.currentTarget.disabled) {
        void globalThis.mcWebWasmShare?.prewarm?.();
      }
    }, { passive: true });
  }
  document.getElementById("dev-play-button")?.addEventListener("click", async (event) => {
    if (!globalThis.mcWebDevRuntimeReady || !updatePlayerStatus()) return;
    // Must run before the first await: browsers only allow fullscreen from
    // inside the click itself.
    enterFullscreen();
    const button = event.currentTarget;
    await globalThis.mcWebDevDiagnostics?.ready?.();
    globalThis.mcWebDevProfile = globalThis.mcWebOfflineProfile.profileFor(currentPlayerName());
    if (nameInput) nameInput.disabled = true;
    button.disabled = true;
    button.textContent = "STARTING…";
    playRequested = true;
    markPhase("play-requested");
    markPhase("boot-attempt-started");
    setStatus("runtime-status", "Browser: starting Minecraft.", "reading");
    try {
      await globalThis.mcWebRuntime?.start?.();
      markPhase("boot-healthy");
    } catch (error) {
      markPhase("boot-failed", String(error?.message || error));
      setStatus("runtime-status", `Browser: ${String(error?.message || error)}`, "locked");
      button.disabled = false;
      button.textContent = "PLAY MINECRAFT";
      if (nameInput) nameInput.disabled = false;
    }
  });

  void loadWorldCatalog();
  const worldFileInput = document.getElementById("world-file-input");
  document.getElementById("world-import")?.addEventListener("click", () => worldFileInput?.click());
  worldFileInput?.addEventListener("change", () => {
    const file = worldFileInput.files?.[0];
    worldFileInput.value = "";
    if (!file) return;
    void worldTask(async () => {
      const result = await (await worldFiles()).importFile(file, worldProgress(file.name));
      worldStatus(worldAddedText(result.levelId));
    });
  });
  document.querySelector(".world-yours")?.addEventListener("toggle", (event) => {
    if (event.target.open) void refreshWorldList().catch((error) => worldStatus(error?.message || String(error)));
  });

  (async () => {
    verifiedRuntime = await readCachedRuntime();
    if (verifiedRuntime) markRuntimeInstalled(verifiedRuntime, "Browser: installed build restored and verified.");
    await globalThis.mcWebDevDiagnostics?.ready?.();
  })().catch(() => {});
  // A device with no local server (a Chromebook loading a game file) is
  // checked once; a PC page keeps polling for build progress.
  const poll = async () => {
    await refreshLocalServer();
    if (serverReady) await refreshBuildStatus();
    else updateBuildUi();
    updateRuntimeUi(Boolean(verifiedRuntime));
  };
  void poll().then(() => {
    if (serverReady) setInterval(() => void poll(), 2000);
  });
}
