// The game frame: starts the Unity web build of Getting Over It (from the
// player's own game file; ../sw.js serves it from Cache Storage). The game
// calls window.goiPage (Plugins/WebGL/mcweb.jslib in the build) when a run
// reaches the top and when its scene changes; those go to the game page
// around this frame (window.GoiHost, gettingoverit.js), which keeps the
// leaderboard.
const host = parent !== self ? parent.GoiHost : null;
// The page's social hotkey, ahead of the game's own key listeners.
host?.hookKeys?.(self);

const BUILD = "/games/gettingoverit/play/Build/";
const status = document.getElementById("status");
const bar = document.getElementById("bar");
const say = (text) => { status.textContent = text; if (text) console.log("[gettingoverit]", text); };
const fail = (error) => {
	const message = String(error?.message || error);
	say("Error: " + message);
	console.error("[gettingoverit]", message);
	host?.failed?.(message);
};

self.goiPage = {
	finished: (seconds) => host?.finished?.(seconds),
	scene: (name) => host?.scene?.(name),
	quit: () => host?.quit?.(),
};

function loadScript(src) {
	return new Promise((resolve, reject) => {
		const script = document.createElement("script");
		script.src = src;
		script.onload = resolve;
		script.onerror = () => reject(new Error("The game files aren't in this browser any more. Load your game file again on the game page."));
		document.head.append(script);
	});
}

// The canvas draws at the frame's size times the screen's pixel ratio, capped
// so a high-density screen doesn't make a slow device draw 4x the pixels.
const pixelRatio = Math.min(devicePixelRatio || 1, 1.5);

const PREFS_HEADER = Uint8Array.of(85, 110, 105, 116, 121, 80, 114, 102, 0, 0, 1, 0, 0, 0, 16, 0);
const QUALITY_KEYS = ["Quality", "UnityGraphicsQuality"];
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Unity 2020 WebGL persists both the game's preset and the engine's quality
// level in a UnityPrf file. Only these two integer preferences need changing.
function worstQualityPrefs(bytes) {
	if (!PREFS_HEADER.every((byte, i) => bytes[i] === byte)) throw new Error("Unknown PlayerPrefs format");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const offsets = new Map();
	let at = PREFS_HEADER.length;
	while (at < bytes.length) {
		const length = bytes[at++];
		const key = decoder.decode(bytes.subarray(at, at + length));
		at += length;
		const type = bytes[at++];
		if (QUALITY_KEYS.includes(key)) {
			if (type !== 0xfe) throw new Error("Unexpected graphics preference type");
			offsets.set(key, at);
		}
		if (type === 0xfd || type === 0xfe) at += 4;
		else if (type < 0x80) at += type;
		else if (type === 0x80) {
			const size = view.getUint32(at, true);
			at += 4 + size;
		} else throw new Error("Unknown PlayerPrefs record");
		if (at > bytes.length) throw new Error("Truncated PlayerPrefs record");
	}

	const missing = QUALITY_KEYS.filter((key) => !offsets.has(key)).map((key) => encoder.encode(key));
	const result = new Uint8Array(bytes.length + missing.reduce((sum, key) => sum + key.length + 6, 0));
	result.set(bytes);
	for (const offset of offsets.values()) result.fill(0, offset, offset + 4);
	at = bytes.length;
	for (const key of missing) {
		result[at++] = key.length;
		result.set(key, at);
		at += key.length;
		result[at++] = 0xfe;
		at += 4;
	}
	return result;
}

function prepareQuality(fs) {
	const lookup = fs.lookupPath;
	fs.lookupPath = function (path, ...args) {
		// Let Unity pick the account's existing save path. Intercept only the
		// first lookup of its settings file, after the IndexedDB mount.
		if (/^\/idbfs\/[\da-f]{32}\/PlayerPrefs$/.test(path)) {
			fs.lookupPath = lookup;
			try {
				const existing = fs.analyzePath(path).exists ? fs.readFile(path) : PREFS_HEADER;
				const next = worstQualityPrefs(existing);
				if (next.length !== existing.length || next.some((byte, i) => existing[i] !== byte)) {
					fs.mkdirTree(path.slice(0, path.lastIndexOf("/")));
					fs.writeFile(path, next);
				}
			} catch (error) {
				console.warn("[gettingoverit] Could not set the startup graphics preset:", error);
			}
		}
		return lookup.call(this, path, ...args);
	};
}

try {
	say("Loading Getting Over It…");
	await loadScript(BUILD + "loader.js");
	const canvas = document.getElementById("canvas");
	const instance = await createUnityInstance(canvas, {
		dataUrl: BUILD + "game.data",
		frameworkUrl: BUILD + "framework.js",
		codeUrl: BUILD + "game.wasm",
		streamingAssetsUrl: "StreamingAssets",
		companyName: "Bennett Foddy",
		productName: "Getting Over It",
		productVersion: host?.version || "1",
		devicePixelRatio: pixelRatio,
		mcwebPrepareQuality: prepareQuality,
		// Unity's own error pop-ups would cover the game; errors show in the status line.
		showBanner: (message, type) => { if (type === "error") fail(message); else console.warn("[gettingoverit]", message); },
	}, (progress) => {
		bar.firstElementChild.style.width = `${Math.round(progress * 100)}%`;
		say(progress < 0.9 ? `Loading Getting Over It… ${Math.floor(progress * 100)}%` : "Starting the game…");
	});
	self.goiInstance = instance;
	bar.remove();
	say("");
	host?.started?.(instance);
	canvas.focus();
} catch (error) {
	fail(error);
}
