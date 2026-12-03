// Runs first inside the Gardendless frame (sw.js adds it to the game's
// index.html). It keeps each account's save apart (the game's localStorage is
// this site's localStorage under a per-account prefix the page hands over) and
// answers the calls the download's code makes to the desktop app.
// The frame only runs inside /games/gardendless/; opened on its own, it goes there.
(() => {
  let host = null;
  try { host = window.parent !== window ? window.parent.GardendlessHost : null; } catch { host = null; }
  if (!host?.storagePrefix) {
    location.replace("/games/gardendless/");
    throw new Error("Gardendless runs from its game page.");
  }
  // The page's social hotkey, ahead of the game's key listeners.
  host.hookKeys?.(window);

  const real = window.localStorage;
  const prefix = host.storagePrefix;
  // New players get the account's name (sw.js), and saves from before that
  // still called "New Player" take it as they load.
  const PLAYERS = "PvZ2_PlayerProperties";
  if (host.playerName) window.GardendlessPlayerName = String(host.playerName);
  const named = (value) => {
    if (!window.GardendlessPlayerName || !value?.includes('"New Player"')) return value;
    try {
      const players = JSON.parse(value);
      if (!Array.isArray(players)) return value;
      for (const p of players) if (p?.name === "New Player") p.name = window.GardendlessPlayerName;
      return JSON.stringify(players);
    } catch {
      return value;
    }
  };
  const own = () => {
    const keys = [];
    for (let i = 0; i < real.length; i++) {
      const key = real.key(i);
      if (key !== null && key.startsWith(prefix)) keys.push(key.slice(prefix.length));
    }
    return keys;
  };
  const storage = {
    getItem: (key) => (String(key) === PLAYERS ? named(real.getItem(prefix + PLAYERS)) : real.getItem(prefix + String(key))),
    setItem: (key, value) => real.setItem(prefix + String(key), String(value)),
    removeItem: (key) => real.removeItem(prefix + String(key)),
    clear: () => { for (const key of own()) real.removeItem(prefix + key); },
    key: (index) => own()[index] ?? null,
    get length() { return own().length; },
  };
  // Property access (localStorage.foo, Object.keys(localStorage)) works too.
  const view = new Proxy(storage, {
    get: (target, prop) => (prop in target || typeof prop === "symbol" ? target[prop] : storage.getItem(prop) ?? undefined),
    set: (target, prop, value) => {
      if (typeof prop === "symbol" || prop in target) return false;
      storage.setItem(prop, value);
      return true;
    },
    has: (target, prop) => prop in target || (typeof prop === "string" && real.getItem(prefix + prop) !== null),
    deleteProperty: (target, prop) => { if (typeof prop === "string") storage.removeItem(prop); return true; },
    ownKeys: () => own(),
    getOwnPropertyDescriptor: (target, prop) => {
      const value = typeof prop === "string" && !(prop in target) ? real.getItem(prefix + prop) : null;
      return value === null ? undefined : { value, writable: true, enumerable: true, configurable: true };
    },
  });
  Object.defineProperty(window, "localStorage", { configurable: true, enumerable: true, get: () => view });

  // The desktop app's "quit" closes its window; here it returns to the game page.
  window.close = () => host.quit();

  // ---- The desktop app's side (Tauri) ----
  // The download's wrapper code expects the desktop app to answer its calls
  // and reads __TAURI_INTERNALS__ as it loads, so the page answers them:
  // window calls map onto the page's fullscreen, links open in a new tab,
  // exports download, and the mod framework's files ("GP Next" settings and
  // packs) live in the save storage above. Discord status, deep links and
  // native stats don't exist here and say so.
  const FS = "fs:";
  const DIR = "dir:";
  const ROOT = "/appdata";
  const norm = (path) => {
    const parts = [];
    for (const part of String(path).replace(/\\/g, "/").split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") parts.pop(); else parts.push(part);
    }
    return `/${parts.join("/")}`;
  };
  const missing = (path) => Promise.reject(new Error(`No such file or directory (os error 2): ${path}`));
  const files = {
    exists: (p) => storage.getItem(FS + p) !== null || storage.getItem(DIR + p) !== null || own().some((k) => k.startsWith(`${FS}${p}/`)),
    mkdir(p, recursive) {
      for (let at = recursive ? p.indexOf("/", 1) : -1; at > 0; at = p.indexOf("/", at + 1)) storage.setItem(DIR + p.slice(0, at), "1");
      storage.setItem(DIR + p, "1");
    },
    list(p) {
      const seen = new Map();
      for (const key of own()) {
        const kind = key.startsWith(FS) ? FS : key.startsWith(DIR) ? DIR : null;
        const rest = kind && key.slice(kind.length);
        if (!rest?.startsWith(`${p}/`)) continue;
        const [name, ...deeper] = rest.slice(p.length + 1).split("/");
        const dir = kind === DIR || deeper.length > 0;
        seen.set(name, { name, isDirectory: dir || !!seen.get(name)?.isDirectory, isFile: !dir, isSymlink: false });
      }
      return [...seen.values()];
    },
    remove(p) {
      for (const key of own()) {
        const rest = key.startsWith(FS) ? key.slice(FS.length) : key.startsWith(DIR) ? key.slice(DIR.length) : null;
        if (rest === p || rest?.startsWith(`${p}/`)) storage.removeItem(key);
      }
    },
  };
  const download = (name, text) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name.split(/[\\/]/).pop() || "export.json";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  const size = () => ({ width: Math.round(innerWidth * devicePixelRatio), height: Math.round(innerHeight * devicePixelRatio) });
  const windowCalls = {
    // The game applies its saved window mode as it starts, which would drop
    // the page out of fullscreen; only a player's own click or key changes it.
    set_fullscreen: (a) => (navigator.userActivation?.isActive === false ? null : host.fullscreen(!!a?.value)),
    is_fullscreen: () => host.isFullscreen(),
    is_maximized: () => false, is_minimized: () => false, is_visible: () => true, is_focused: () => document.hasFocus(),
    is_decorated: () => true, is_resizable: () => true, is_closable: () => true, is_minimizable: () => false, is_maximizable: () => false,
    inner_size: size, outer_size: size,
    inner_position: () => ({ x: 0, y: 0 }), outer_position: () => ({ x: 0, y: 0 }),
    scale_factor: () => devicePixelRatio,
    title: () => document.title, theme: () => "dark",
    current_monitor: () => ({ name: "Browser", size: { width: Math.round(screen.width * devicePixelRatio), height: Math.round(screen.height * devicePixelRatio) }, position: { x: 0, y: 0 }, scaleFactor: devicePixelRatio }),
    get_all_windows: () => ["main"],
    close: () => host.quit(), destroy: () => host.quit(),
  };
  windowCalls.primary_monitor = windowCalls.current_monitor;
  let nextId = 1;
  const calls = {
    "plugin:path|resolve_directory": (a) => (a?.directory === 14 ? ROOT : `${ROOT}/dir-${Number(a?.directory) || 0}`),
    "plugin:fs|exists": (a) => files.exists(norm(a.path)),
    "plugin:fs|mkdir": (a) => { files.mkdir(norm(a.path), !!a.options?.recursive); return null; },
    "plugin:fs|read_dir": (a) => (files.exists(norm(a.path)) ? files.list(norm(a.path)) : missing(a.path)),
    "plugin:fs|read_text_file": (a) => {
      const text = storage.getItem(FS + norm(a.path));
      return text === null ? missing(a.path) : new TextEncoder().encode(text).buffer;
    },
    "plugin:fs|remove": (a) => { files.remove(norm(a.path)); return null; },
    "plugin:fs|write_text_file": (bytes, options) => {
      const path = decodeURIComponent(options?.headers?.path || "");
      const text = new TextDecoder().decode(bytes);
      if (path.startsWith("download:")) download(path.slice(9), text);
      else storage.setItem(FS + norm(path), text);
      return null;
    },
    // "Save as" becomes a download: the chosen name goes to write_text_file above.
    "plugin:dialog|save": (a) => `download:${a?.options?.defaultPath || "export.json"}`,
    "plugin:opener|open_url": (a) => {
      if (/^https?:\/\//i.test(String(a?.url || ""))) window.open(a.url, "_blank", "noopener,noreferrer");
      return null;
    },
    "plugin:event|listen": () => nextId++,
    "plugin:event|unlisten": () => null, "plugin:event|emit": () => null, "plugin:event|emit_to": () => null,
    "plugin:deep-link|get_current": () => null, "plugin:deep-link|is_registered": () => false,
    "plugin:deep-link|register": () => null, "plugin:deep-link|unregister": () => null,
    "plugin:drpc|is_running": () => false, "plugin:drpc|spawn_thread": () => null,
    "plugin:drpc|set_activity": () => null, "plugin:drpc|destroy_thread": () => null,
    "plugin:resources|close": () => null,
    update_macos_menu: () => null,
    open_devtools: () => null,
  };
  calls["plugin:fs|read_file"] = calls["plugin:fs|read_text_file"];
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    plugins: { path: { sep: "/", delimiter: ":" } },
    convertFileSrc: (path) => String(path),
    transformCallback(callback, once = false) {
      const id = nextId++;
      Object.defineProperty(window, `_${id}`, {
        configurable: true, writable: false,
        value: (result) => { if (once) delete window[`_${id}`]; return callback?.(result); },
      });
      return id;
    },
    async invoke(cmd, args = {}, options) {
      const name = String(cmd);
      const call = calls[name] || (name.startsWith("plugin:window|") ? windowCalls[name.slice(14)] || (() => null) : null);
      if (!call) throw new Error(`${name} isn't available in the browser version`);
      return call(args, options);
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
})();
