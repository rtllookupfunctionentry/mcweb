// One scripted game session in a throwaway Chrome (cdp.mjs) against the
// local dev server, for tools that need the real game to do something:
// world-pregen.mjs (pre-generated worlds) and world-import-check.mjs.
//
// The game runs windowed: an Escape sent to the page would leave fullscreen
// instead of reaching the game. Click positions are for the 1264x765 page in
// the window cdp.mjs opens. Screens are followed through their "[MC-INIT]
// screen:" console markers (__mcWebLastStage is overwritten by later
// progress markers). A wait that runs out saves a screenshot and fails.
import { join } from "node:path";
import { tmpdir } from "node:os";

const SCREEN = "screen:net.minecraft.client.gui.screens.";
const AT = {
  continueOnboarding: [632, 721],
  singleplayer: [632, 344],
  createWorldFromList: [842, 652],
  firstWorldInList: [632, 183],
  playSelectedWorld: [421, 652],
  createNewWorld: [421, 721],
  saveAndQuit: [632, 495],
};

// `base` is the launcher's origin: the dev server, or any 127.0.0.1 static copy of dist/site.
export async function openSession({ query = "", shots = tmpdir(), log = console.log, base = "http://127.0.0.1:4199" } = {}) {
  // cdp.mjs reads its profile folder once, when it is first imported.
  process.env.MCWEB_CDP_PROFILE ||= join(tmpdir(), `mcweb-session-${Date.now()}`);
  const cdpTools = await import("./cdp.mjs");
  const { sleep } = cdpTools;
  log(await cdpTools.launch(`${base}/?mcweb_gl=webgl2&mcweb_lowend=1${query}`));
  const cdp = await cdpTools.connect();
  const seen = { snapshots: [], errors: [], screen: "" };
  cdp.on((message) => {
    if (message.method === "Inspector.targetCrashed") {
      seen.crashed = true;
      log("the game tab crashed");
    }
    if (message.method !== "Runtime.consoleAPICalled") return;
    const text = message.params.args.map((arg) => String(arg.value ?? arg.description ?? "")).join(" ");
    const screen = /\[MC-INIT\] (screen:\S+)/.exec(text);
    if (screen) seen.screen = screen[1];
    const snapshot = /\[mcweb-server\] world snapshot (\d+) chars/.exec(text);
    if (snapshot) seen.snapshots.push(Number(snapshot[1]));
    if (message.params.type === "error" && seen.errors.length < 30) seen.errors.push(text.slice(0, 300));
  });
  await cdp.send("Runtime.enable");
  await cdp.send("Inspector.enable");

  /** Runs in the page; a page that never answers fails the run instead of hanging it. */
  const page = (expression, seconds = 60) => Promise.race([
    cdpTools.evaluate(cdp, expression),
    sleep(seconds * 1000).then(() => { throw new Error(`the page did not answer: ${expression.slice(0, 80)}`); }),
  ]);
  const click = (point) => cdpTools.click(cdp, ...point);
  async function shot(label) {
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    const file = join(shots, `session-${label}.png`);
    (await import("node:fs")).writeFileSync(file, Buffer.from(data, "base64"));
    return file;
  }
  async function waitFor(what, test, seconds) {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      if (await test()) return;
      await sleep(500);
    }
    throw new Error(`timed out waiting for ${what}; screenshot ${await shot("stuck")}`);
  }
  const onScreen = (name) => seen.screen === (name === "<none>" ? "screen:<none>" : SCREEN + name);
  const waitScreen = (name, seconds = 60) => waitFor(name, async () => onScreen(name), seconds);

  const keyInput = (type, params) => cdp.send("Input.dispatchKeyEvent", { type, ...params });
  async function press(code, keyName, vk, modifiers = 0) {
    await keyInput("keyDown", { code, key: keyName, windowsVirtualKeyCode: vk, modifiers });
    await sleep(40);
    await keyInput("keyUp", { code, key: keyName, windowsVirtualKeyCode: vk, modifiers });
    await sleep(60);
  }
  // The game takes text from keydown's `key` (webgpu-host.js charInput), so
  // each character is a key press, not an insertText.
  const PUNCTUATION = { " ": ["Space", 32], "/": ["Slash", 191], "-": ["Minus", 189], "~": ["Backquote", 192],
    "_": ["Minus", 189], ".": ["Period", 190], ":": ["Semicolon", 186], "@": ["Digit2", 50], "'": ["Quote", 222],
    "#": ["Digit3", 51], "[": ["BracketLeft", 219], "]": ["BracketRight", 221], "=": ["Equal", 187], ",": ["Comma", 188] };
  async function type(text) {
    for (const ch of text) {
      const upper = ch.toUpperCase();
      const [code, vk] = /[a-z]/i.test(ch) ? [`Key${upper}`, upper.charCodeAt(0)]
        : /[0-9]/.test(ch) ? [`Digit${ch}`, ch.charCodeAt(0)] : PUNCTUATION[ch] || ["", 0];
      await keyInput("keyDown", { code, key: ch, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: vk });
      await sleep(12);
      await keyInput("keyUp", { code, key: ch, windowsVirtualKeyCode: vk });
      await sleep(18);
    }
  }
  const selectAll = () => press("KeyA", "a", 65, 2);

  /** Types a chat command and sends it (in the world, no screen open). */
  async function command(text) {
    if (text.length > 255) throw new Error(`command over the chat limit: ${text}`);
    await press("KeyT", "t", 84);
    await waitScreen("ChatScreen", 10);
    await selectAll();
    await type(text);
    await press("Enter", "Enter", 13);
    await waitScreen("<none>", 10);
    await sleep(150);
  }

  /**
   * Counts the pling sounds the client plays: sounds leave Java through
   * mcWebAudio.playInstance (BrowserAudio.java), looked up on every call.
   */
  const countPlings = () => page(`(() => {
    const audio = globalThis.mcWebAudio;
    if (!audio.__sessionCounted) {
      const play = audio.playInstance;
      globalThis.__sessionPlings = 0;
      audio.playInstance = function (name, ...rest) {
        if (String(name).endsWith("block.note_block.pling")) globalThis.__sessionPlings++;
        return play.call(this, name, ...rest);
      };
      audio.__sessionCounted = true;
    }
    return globalThis.__sessionPlings; })()`);

  /** Asks the game: `conditions` are /execute subcommands ("if loaded ...", "if block ..."). */
  async function holds(conditions) {
    const before = await countPlings();
    await command(`/execute ${conditions} run playsound minecraft:block.note_block.pling master @s`);
    for (let i = 0; i < 8; i++) {
      if ((await countPlings()) > before) return true;
      await sleep(250);
    }
    return false;
  }

  /** Server busy share over the trailing window, from the Worker's pump timings. */
  async function serverBusy(windowMs = 3000) {
    // server-worker.js samples are [duration, gap since the previous pump's
    // start], so a pump's duration pairs with the next sample's gap.
    return page(`(() => {
      const rows = globalThis.mcWebServer?.info?.().pumpStats || [];
      let busy = 0, span = 0;
      for (let i = rows.length - 1; i > 0 && span < ${windowMs}; i--) { busy += rows[i - 1][0]; span += rows[i][1]; }
      return span ? busy / span : 1;
    })()`);
  }

  async function centerOf(id) {
    return page(`(() => { const b = document.getElementById(${JSON.stringify(id)});
      b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect();
      return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })()`);
  }

  /** Install (if needed), PLAY, and on to the title screen. */
  async function boot() {
    await waitFor("the launcher page", async () => {
      try {
        return await page(`document.readyState === "complete" && !!document.getElementById("install-locally")`, 5);
      } catch {
        return false; // still navigating
      }
    }, 60);
    await sleep(2000);
    // "build installed and verified" after an install, "installed build
    // restored and verified" when the profile already had it.
    const installed = () => page("/installed.*verified|game installed/.test(document.body.innerText.match(/Browser:[^\\n]*/)?.[0] || '')");
    if (!(await installed())) {
      await click(await centerOf("install-locally"));
      await waitFor("the install", installed, 180);
    }
    const play = await centerOf("dev-play-button");
    await page("document.documentElement.requestFullscreen = undefined; true");
    await click(play);
    log("installed; booting");
    // A fresh profile is a first launch: vanilla's accessibility onboarding
    // screen comes before the title screen.
    await waitFor("the menu", async () => onScreen("TitleScreen") || onScreen("AccessibilityOnboardingScreen"), 240);
    await sleep(3000);
    if (onScreen("AccessibilityOnboardingScreen")) {
      await click(AT.continueOnboarding);
      await waitScreen("TitleScreen", 20);
    }
    await sleep(1000);
  }

  async function enterWorld() {
    await waitFor("the loading screen", async () => /LevelLoadingScreen/.test(seen.screen), 120);
    await waitScreen("<none>", 300);
    await sleep(3000);
  }

  /** From the title screen: a new world called `name` (seed, mode and commands come from the query). */
  async function createWorld(name) {
    await click(AT.singleplayer);
    await waitFor("the world screens", async () => onScreen("worldselection.CreateWorldScreen")
      || onScreen("worldselection.SelectWorldScreen"), 30);
    if (onScreen("worldselection.SelectWorldScreen")) {
      await sleep(1000);
      await click(AT.createWorldFromList);
      await waitScreen("worldselection.CreateWorldScreen", 30);
    }
    await sleep(1500);
    await selectAll();
    await type(name);
    await sleep(300);
    await click(AT.createNewWorld);
    await enterWorld();
  }

  /** From the title screen: plays the top world in the list. */
  async function playFirstWorld() {
    await click(AT.singleplayer);
    await waitScreen("worldselection.SelectWorldScreen", 30);
    await sleep(1500);
    await click(AT.firstWorldInList);
    await sleep(500);
    await click(AT.playSelectedWorld);
    await enterWorld();
  }

  /** Pause, Save and Quit to Title, and wait until the page has stored the world. */
  async function saveAndQuit() {
    const before = seen.snapshots.length;
    await press("Escape", "Escape", 27);
    await waitScreen("PauseScreen", 10);
    await sleep(500);
    await click(AT.saveAndQuit);
    await waitFor("the saved world", async () => seen.snapshots.slice(before).some((n) => n > 0), 300);
    await waitScreen("TitleScreen", 120);
    await page("globalThis.mcWebStorage.flush().then(() => true)");
    return seen.snapshots.at(-1);
  }

  const worldIds = async () => JSON.parse(await page("globalThis.mcWebStorage.worldIds()"));
  const loadWorldFiles = () => page(`(async () => {
    if (!globalThis.mcWebWorlds) await new Promise((done, fail) => { const s = document.createElement("script");
      s.src = "/dev/world-files.js?v=20261017-worlds3"; s.onload = done; s.onerror = fail; document.body.append(s); });
    return true; })()`);

  /** The stored world as the page exports it (Java Edition form). */
  async function exportWorld(levelId) {
    await loadWorldFiles();
    const size = await page(`globalThis.mcWebWorlds.exportZip(${JSON.stringify(levelId)})
      .then((zip) => { globalThis.__sessionZip = zip; return zip.byteLength; })`, 180);
    const parts = [];
    for (let at = 0; at < size; at += 3 << 20) {
      parts.push(Buffer.from(await page(`(() => { const part = globalThis.__sessionZip.subarray(${at}, ${at + (3 << 20)});
        let s = ""; for (let i = 0; i < part.length; i += 0x8000) s += String.fromCharCode.apply(null, part.subarray(i, i + 0x8000));
        return btoa(s); })()`), "base64"));
    }
    await page("delete globalThis.__sessionZip; true");
    const zip = new Uint8Array(Buffer.concat(parts));
    if (zip.byteLength !== size) throw new Error(`zip transfer lost bytes: ${zip.byteLength} of ${size}`);
    return zip;
  }

  /** Imports a zip the way the page's import button does; returns its result. */
  async function importWorld(bytes, name) {
    await loadWorldFiles();
    await page("globalThis.__sessionParts = []; true");
    const text = Buffer.from(bytes).toString("base64");
    for (let at = 0; at < text.length; at += 4 << 20) {
      await page(`globalThis.__sessionParts.push(${JSON.stringify(text.slice(at, at + (4 << 20)))}); true`);
    }
    return page(`(() => {
      const binary = atob(globalThis.__sessionParts.join("")); delete globalThis.__sessionParts;
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return globalThis.mcWebWorlds.importZip(bytes, ${JSON.stringify(name)});
    })()`, 180);
  }

  async function reload() {
    seen.screen = "";
    await cdp.send("Page.reload", { ignoreCache: false });
    await sleep(1000);
    await boot();
  }

  /** The launcher again with another query (another seed, say), booted to the title screen. */
  async function navigate(nextQuery) {
    seen.screen = "";
    await cdp.send("Page.navigate", { url: `${base}/?mcweb_gl=webgl2&mcweb_lowend=1${nextQuery}` });
    await sleep(1000);
    await boot();
  }

  async function close() {
    cdp.close();
    await cdpTools.closeBrowser();
  }

  return {
    cdp, page, sleep, click, shot, waitFor, waitScreen, onScreen, seen,
    press, type, selectAll, command, holds, serverBusy,
    boot, createWorld, playFirstWorld, saveAndQuit, worldIds, exportWorld, importWorld, reload, navigate, close,
  };
}
