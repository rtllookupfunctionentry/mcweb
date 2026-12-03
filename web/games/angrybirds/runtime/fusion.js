// Rovio's "Fusion" engine (Angry Birds Space, Star Wars, Star Wars II): the game's Java glue
// (com.rovio.fusion) translated to JS. Ads, analytics, store, cloud (skynest), video,
// notifications and location report "unavailable" by doing nothing.
import { JArray, JObject } from './jni.js';

export const SPACE = {
	id: 'space',
	lib: 'lib/armeabi-v7a/libAngryBirdsSpace.so',
	pkg: 'com.rovio.angrybirdsspace.ads',
	filesDir: '/data/data/com.rovio.angrybirdsspace.ads/files',
	cacheDir: '/data/data/com.rovio.angrybirdsspace.ads/cache',
	gles: 2,
	app: 'MyRenderer',     // the class with the engine's natives (older Fusion: MyRenderer has all of them)
	input: 'MyRenderer',   // the class with nativeInput / nativeKeyInput
};

// Star Wars I / II: newer Fusion (NativeApplication + MyInputHandler, AlertDialogWrapper). Their APKs
// keep the 32-bit library in lib/arm64-v8a next to a 64-bit one.
const newer = (id, lib, pkg, mpg123) => ({
	id, lib, pkg,
	filesDir: `/data/data/${pkg}/files`,
	cacheDir: `/data/data/${pkg}/cache`,
	gles: 2,
	app: 'NativeApplication',
	input: 'MyInputHandler',
	mpg123,
});
// Their own mpg123 is linked in statically and stripped, so the loader can't swap it for the
// native one by name. These are the entries the game's MP3 reader calls (found by matching it
// against Space's named copy). Each entry's first words are checked before it is patched.
const MPG123_SIG = {
	init: [0xe92d4010, 0xe59f4028, 0xe08f4004, 0xe5943000], new: [0xe59f3084, 0xe92d4070, 0xe08f3003, 0xe1a06000],
	open_feed: [0xe92d4010, 0xe2504000, 0x0a000013, 0xe3063c3c], feed: [0xe92d4010, 0xe2504000, 0x0a00000e, 0xe3520000],
	decode: [0xe92d4ff0, 0xe24dd024, 0xe1a07003, 0xe1a0a000], getformat: [0xe92d4010, 0xe2504000, 0xe24dd010, 0x0a00001f],
	tell: [0xe92d4038, 0xe2504000, 0x0a00003f, 0xe3043c24], feedseek: [0xe92d41f0, 0xe2504000, 0xe24dd008, 0xe1a07001],
	delete: [0xe92d4010, 0xe2504000, 0x08bd8010, 0xe3063c3c],
};
export const STARWARS = newer('starwars', 'lib/arm64-v8a/libabsw_arm32.so', 'com.rovio.angrybirdsstarwarshd.premium.iap', {
	init: 0x51df8c, new: 0x51dfc8, open_feed: 0x51ec80, feed: 0x51fb5c, decode: 0x51fbc0, getformat: 0x520200,
	tell: 0x5202fc, feedseek: 0x520c98, delete: 0x521b3c,
});
export const STARWARS2 = newer('starwars2', 'lib/arm64-v8a/libabsw2_arm32.so', 'com.rovio.angrybirdsstarwarsii.ads', {
	init: 0x598c98, new: 0x598cd4, open_feed: 0x599988, feed: 0x59a864, decode: 0x59a8c8, getformat: 0x59af08,
	tell: 0x59b004, feedseek: 0x59b9a0, delete: 0x59c844,
});

// Small fixes to a game's own code: [{ off, was, now, why }] (library offsets, ARM words). All or
// nothing: if any word isn't what we expect (another version of the game), none is changed.
function patchCode(emu, patches) {
	const base = emu.M._emu_base(emu.mod);
	const bad = patches.find((p) => emu.rd32(base + p.off) !== p.was);
	if (bad) { emu.onLog?.(`[patch] ${bad.why}: code not as expected, nothing patched`); return false; }
	for (const p of patches) emu.wr32(base + p.off, p.now);
	emu.onLog?.(`[patch] ${[...new Set(patches.map((p) => p.why))].join('; ')}`);
	return true;
}

// Point each of the game's mpg123 entries at the native stand-in (ARM: ldr pc, [pc, #-4]; .word stand-in).
// All or nothing: if any entry doesn't look as expected (another version of the game), none is patched.
function patchMpg123(emu, table) {
	const base = emu.M._emu_base(emu.mod);
	const plan = [];
	for (const [name, off] of Object.entries(table)) {
		const a = base + off, sig = MPG123_SIG[name];
		if (sig.some((w, i) => emu.rd32(a + 4 * i) !== w)) { emu.onLog?.(`[mp3] mpg123_${name} not where expected: the game's own decoder is kept`); return false; }
		const n = emu.cstr('mpg123_' + name), idx = emu.M._emu_hle_find(n); emu.free(n);
		if (idx < 0) { emu.onLog?.(`[mp3] no stand-in for mpg123_${name}: the game's own decoder is kept`); return false; }
		plan.push([a, emu.M._emu_hle_addr(idx) >>> 0]);
	}
	for (const [a, to] of plan) { emu.wr32(a, 0xE51FF004); emu.wr32(a + 4, to); }
	emu.onLog?.(`[mp3] the game's mpg123 now runs natively (${plan.length} entries)`);
	return true;
}

// Paint + Canvas text, the way SystemFontRenderer used it: getTextBounds-sized bitmaps, ARGB pixels.
function makeFontRenderer() {
	const OC = globalThis.OffscreenCanvas;
	const ctx = OC ? new OC(4, 4).getContext('2d', { willReadFrequently: true }) : null;
	const family = (name) => (/mono/i.test(name) ? 'monospace' : /^serif$/i.test(name) ? 'serif' : 'sans-serif');
	return (name, size, color, style) => {
		const font = `${style & 2 ? 'italic ' : ''}${style & 1 ? 'bold ' : ''}${size}px ${family(name || '')}`;
		const css = `rgba(${(color >>> 16) & 255},${(color >>> 8) & 255},${color & 255},${((color >>> 24) & 255) / 255})`;
		const bounds = (s) => {
			if (!ctx) { const w = Math.ceil(s.length * size * 0.55); return { left: 0, top: -Math.ceil(size * 0.75), right: w, bottom: Math.ceil(size * 0.2) }; }
			ctx.font = font;
			const m = ctx.measureText(s);
			return {
				left: Math.floor(-m.actualBoundingBoxLeft), right: Math.ceil(m.actualBoundingBoxRight),
				top: Math.floor(-m.actualBoundingBoxAscent), bottom: Math.ceil(m.actualBoundingBoxDescent),
			};
		};
		let metrics = null;
		const fm = () => {
			if (metrics) return metrics;
			if (!ctx) return (metrics = { ascent: Math.round(size * 0.93), descent: Math.round(size * 0.24), leading: 0 });
			ctx.font = font;
			const m = ctx.measureText('Hg');
			return (metrics = { ascent: Math.ceil(m.fontBoundingBoxAscent ?? size * 0.93), descent: Math.ceil(m.fontBoundingBoxDescent ?? size * 0.24), leading: 0 });
		};
		return {
			bounds,
			metrics: fm,
			// non-premultiplied ARGB, like Bitmap.getPixels
			draw(s) {
				const b = bounds(s), w = Math.max(0, b.right - b.left), h = Math.max(0, b.bottom - b.top);
				const out = new Int32Array(w * h);
				if (!ctx || !w || !h) return { w, h, px: out };
				const cv = new OC(w, h), c2 = cv.getContext('2d', { willReadFrequently: true });
				c2.font = font; c2.fillStyle = css; c2.textBaseline = 'alphabetic';
				c2.fillText(s, -b.left, -b.top);
				const d = c2.getImageData(0, 0, w, h).data;
				for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = (d[j + 3] << 24) | (d[j] << 16) | (d[j + 1] << 8) | d[j + 2];
				return { w, h, px: out };
			},
		};
	};
}

// host = { readAsset(name) -> bytes | {zip} | null, unzipFirst, listAssets(dir) -> names,
//          audio: { start(out), stop(out), volume(out, v) }, openURL(url), onExit(), androidId, locale,
//          version, alert?(title, message, buttons) -> Promise<index 0..2 | -1>, textInput?(on) }
export function installFusion(emu, jni, host, info = SPACE) {
	{ // patch right after the library loads, before any of it runs
		const load = emu.load.bind(emu);
		emu.load = (bytes, name) => {
			const r = load(bytes, name);
			if (info.mpg123 && !globalThis.AB_KEEP_MPG123) patchMpg123(emu, info.mpg123);
			if (info.codePatches && !globalThis.AB_NO_CODE_PATCHES) patchCode(emu, info.codePatches);
			// libwebp asks VP8GetCPUInfo (a function pointer) whether to use its NEON code. NEON runs
			// in the slow interpreter here, so it gets no answer and uses the plain code the translator handles.
			const cpu = globalThis.AB_WEBP_NEON ? 0 : emu.sym('VP8GetCPUInfo');
			if (cpu) { emu.wr32(cpu, 0); emu.onLog?.('[webp] NEON code paths off'); }
			return r;
		};
	}
	jni.locale = host.locale || 'en_US';
	const glQueue = [];   // Globals.runOnGLThread
	const none = { methods: {}, statics: {} };
	const D = (name, impl) => jni.defineClass(name, { ...none, ...impl });

	// ---- Activity / Globals
	const classLoader = new JObject(D('java/lang/ClassLoader', {
		methods: {
			// ClassLoader.findClass("com.rovio.fusion.X") -> the translated class (or an empty stand-in)
			findClass: (self, name) => {
				const n = String(name).replace(/\./g, '/');
				return jni.classes.get(n) || (jni.warn('class:' + n, `JNI: findClass(${n}) - not translated, using an empty stand-in`), jni.defineClass(n, {}));
			},
			loadClass: (self, name) => jni.classes.get(String(name).replace(/\./g, '/')) || null,
		},
	}));
	const fileObj = (path) => jni.newObject('java/io/File', { path });
	D('java/io/File', { methods: { getAbsolutePath: (self) => self.path, getPath: (self) => self.path, toString: (self) => self.path } });
	const activity = new JObject(D('android/app/Activity', {
		methods: {
			getClassLoader: () => classLoader,
			getPackageName: () => info.pkg,
			getFilesDir: () => fileObj(info.filesDir),
			getCacheDir: () => fileObj(info.cacheDir),
			finish: () => host.onExit && host.onExit(),
			runOnUiThread: (self, r) => r && r.run && r.run(),
			allowSleep: () => {}, isSilentProfile: () => false,
		},
	}));
	D('com/rovio/fusion/Globals', {
		statics: {
			getActivity: () => activity,
			getPathToFileCacheDirectory: () => info.cacheDir,
			getLibraryName: () => info.lib.split('/').pop().replace(/^lib|\.so$/g, ''),
			runOnGLThread: (r) => { glQueue.push(r); },
			runOnAppThread: (r) => { glQueue.push(r); },
			runAppThreadRunnables: () => runQueue(),
			getAPILevel: () => 16,
			isSilentProfile: () => false,
			allowSleep: () => {},
		},
	});
	D('com/rovio/fusion/App', { methods: { finish: () => host.onExit && host.onExit(), isSilentProfile: () => false, allowSleep: () => {} } });

	// ---- assets (FileReader)
	const list = (dir) => (host.listAssets ? host.listAssets(dir) : []);
	const strArray = (items) => { const a = new JArray(jni, 'L', items.length); a.items = items.slice(); return a; };
	D('com/rovio/fusion/FileReader', {
		statics: {
			// readFile: "<name>.zip" (one entry) first, then the plain file
			readFile: (name) => {
				const z = host.readAsset(name + '.zip');
				if (z) { const d = host.unzipFirst(z); if (d) return jni.byteArray(d); }
				const raw = host.readAsset(name);
				return raw && !raw.zip ? jni.byteArray(raw) : null;
			},
			enumerate: (dir) => strArray(list(dir)),
			exists: (name) => !!host.readAsset(name) || list(name).length > 0,
			isFile: (name) => !!host.readAsset(name),
			isDirectory: (name) => list(name).length > 0,
		},
	});
	// ---- assets (NDK AAssetManager, the newer Fusion): Context.getAssets() -> one manager; each AAsset
	// is the whole file in guest memory (AAsset_getBuffer hands that out) plus a read position
	const assetMgr = new JObject(D('android/content/res/AssetManager', {}));
	D('android/content/Context', { methods: { getAssets: () => assetMgr } });
	activity.__class.impl.methods.getAssets = () => assetMgr;
	const assets = new Map(), dirs = new Map();
	let nextAsset = 1;
	const SEEK = { 0: (a, o) => o, 1: (a, o) => a.pos + o, 2: (a, o) => a.len + o };
	const assetOf = (a, i) => assets.get(a.u(i));
	emu.registerAll({
		AAssetManager_fromJava: (a) => a.ret(0x4D47), // any non-zero handle
		AAssetManager_open: (a) => {
			const name = a.s(1).replace(/^\/+/, '');
			const d = host.readAsset(name);
			if (!d || d.zip) { a.ret(0); return; }
			const h = nextAsset++;
			assets.set(h, { p: emu.put(d), len: d.length, pos: 0 });
			a.ret(h);
		},
		AAsset_close: (a) => { const x = assetOf(a, 0); if (x) { emu.free(x.p); assets.delete(a.u(0)); } },
		AAsset_getBuffer: (a) => { const x = assetOf(a, 0); a.ret(x ? x.p : 0); },
		AAsset_getLength: (a) => { const x = assetOf(a, 0); a.ret(x ? x.len : 0); },
		AAsset_getLength64: (a) => { const x = assetOf(a, 0); a.ret64(x ? x.len : 0, 0); },
		AAsset_getRemainingLength: (a) => { const x = assetOf(a, 0); a.ret(x ? x.len - x.pos : 0); },
		AAsset_getRemainingLength64: (a) => { const x = assetOf(a, 0); a.ret64(x ? x.len - x.pos : 0, 0); },
		AAsset_read: (a) => {
			const x = assetOf(a, 0); if (!x) { a.ret(-1); return; }
			const n = Math.min(a.u(2), x.len - x.pos);
			emu.u8.copyWithin(a.u(1), x.p + x.pos, x.p + x.pos + n);
			x.pos += n; a.ret(n);
		},
		AAsset_seek: (a) => {
			const x = assetOf(a, 0); const f = SEEK[a.i(2)];
			if (!x || !f) { a.ret(-1); return; }
			const p = f(x, a.i(1)); if (p < 0 || p > x.len) { a.ret(-1); return; }
			x.pos = p; a.ret(p);
		},
		AAsset_seek64: (a) => {
			// (asset, off64 in r2:r3, whence on the stack)
			const x = assetOf(a, 0); const f = SEEK[a.i(4)];
			if (!x || !f) { a.ret64(-1, -1); return; }
			const p = f(x, a.i(2)); if (p < 0 || p > x.len) { a.ret64(-1, -1); return; }
			x.pos = p; a.ret64(p, 0);
		},
		AAsset_isAllocated: (a) => a.ret(0),
		AAsset_openFileDescriptor: (a) => a.ret(-1),
		AAsset_openFileDescriptor64: (a) => a.ret(-1),
		AAssetManager_openDir: (a) => {
			const h = nextAsset++;
			const dir = a.s(1).replace(/^\/+|\/+$/g, '');
			dirs.set(h, { names: list(dir).filter((n) => host.readAsset(dir ? dir + '/' + n : n)), i: 0, cur: 0 });
			a.ret(h);
		},
		AAssetDir_getNextFileName: (a) => {
			const d = dirs.get(a.u(0)); if (!d || d.i >= d.names.length) { a.ret(0); return; }
			if (d.cur) emu.free(d.cur);
			d.cur = emu.cstr(d.names[d.i++]); a.ret(d.cur);
		},
		AAssetDir_rewind: (a) => { const d = dirs.get(a.u(0)); if (d) d.i = 0; },
		AAssetDir_close: (a) => { const d = dirs.get(a.u(0)); if (d) { if (d.cur) emu.free(d.cur); dirs.delete(a.u(0)); } },
		// the rest of what Star Wars imports: no pipes / duplicated fds / IPv4 parsing here
		pipe: (a) => a.ret(-1),
		dup: (a) => a.ret(-1),
		pathconf: (a) => a.ret(255),
		inet_addr: (a) => a.ret(-1),
		// Star Wars II: no temp files; uname = an ARMv7 Linux phone (struct utsname: 6 x 65 chars)
		mkstemp: (a) => a.ret(-1),
		ftruncate: (a) => a.ret(-1),
		uname: (a) => {
			const p = a.u(0);
			['Linux', 'localhost', '3.4.0', '#1 SMP PREEMPT', 'armv7l', '(none)'].forEach((s, i) => {
				emu.u8.fill(0, p + 65 * i, p + 65 * (i + 1));
				emu.u8.set(new TextEncoder().encode(s), p + 65 * i);
			});
			a.ret(0);
		},
	});
	{ // __page_size (a data symbol)
		const p = emu.malloc(4); emu.u32[p >>> 2] = 4096;
		const n = emu.cstr('__page_size'); emu.M._emu_register_data(n, p); emu.free(n);
	}

	// ---- device
	const screen = { w: 1280, h: 720 };
	D('com/rovio/fusion/DeviceInfoWrapper', {
		statics: {
			getDisplayWidth: () => screen.w, getDisplayHeight: () => screen.h,
			getDisplayDensityGroup: () => 240,           // hdpi
			getDisplayConfigurationGroup: () => 3,       // SCREENLAYOUT_SIZE_LARGE
			// an 8-inch-wide tablet whatever the canvas size (the games size their UI by physical size)
			getPPI: () => Math.max(120, Math.min(320, Math.round(screen.w / 8))),
			hasSystemFeature: (name) => /touchscreen/.test(String(name)) && !/multitouch\.jazzhand/.test(String(name)),
		},
	});
	D('android/os/Build', { staticFields: { MODEL: 'Browser', MANUFACTURER: 'Web', PRODUCT: 'web', HARDWARE: 'wasm', CPU_ABI: 'armeabi-v7a', BRAND: 'web', DEVICE: 'web' } });
	D('android/os/Build$VERSION', { staticFields: { SDK_INT: 16, RELEASE: '4.1.2' } });
	D('com/rovio/fusion/DeviceIDCreator', { statics: { getUniqueId: () => host.androidId || '', createDeviceID: () => {} } });
	D('com/rovio/fusion/ApplicationVersion', { statics: { getApplicationVersionString: () => host.version || '' } });
	D('java/util/UUID', {
		statics: { randomUUID: () => jni.newObject('java/util/UUID', { s: crypto.randomUUID ? crypto.randomUUID() : '00000000-0000-4000-8000-000000000000' }) },
		methods: { toString: (self) => self.s },
	});

	// ---- text
	const fontFor = makeFontRenderer();
	D('com/rovio/fusion/SystemFontRenderer', {
		ctor: (self, name, size, color, style) => { self.f = fontFor(name, size, color, style); },
		methods: {
			drawString: (self, s) => {
				const { px } = self.f.draw(String(s));
				const arr = new JArray(jni, 'I', px.length);
				new Int32Array(emu.u8.buffer, arr.ptr, px.length).set(px);
				return arr;
			},
			getWidth: (self, s) => { const b = self.f.bounds(String(s)); return b.right - b.left; },
			getHeight: (self, s) => { const b = self.f.bounds(String(s)); return b.bottom - b.top; },
			getLeft: (self, s) => self.f.bounds(String(s)).left,
			getTop: (self, s) => self.f.bounds(String(s)).top,
			getAscender: (self) => self.f.metrics().ascent,
			getDescender: (self) => self.f.metrics().descent,
			getLeading: (self) => self.f.metrics().leading,
		},
	});
	let textOn = false;
	D('com/rovio/fusion/TextInput', { statics: { enableTextInput: (on) => { textOn = !!on; host.textInput && host.textInput(textOn); } } });

	// ---- alerts: ShowAlertRunnable -> (dismissed) ShowAlertResultRunnable.showAlertResultCallback on the GL thread
	D('com/rovio/fusion/ShowAlertRunnable', {
		statics: {
			showAlert: (h1, h2, type, title, message, b1, b2, b3) => {
				const buttons = [b1, b2, b3];
				emu.log(`[alert] ${title}: ${message} [${buttons.filter(Boolean).join(' / ')}]`);
				const answer = (i) => glQueue.push({ run: () => jni.native('Java_com_rovio_fusion_ShowAlertResultRunnable_showAlertResultCallback', resultObj, { i64: h1 }, { i64: h2 }, type, i) });
				// without a dialog of our own: the "negative" (last) button, the usual "later / no thanks"
				const fallback = b3 != null ? 2 : b2 != null ? 1 : b1 != null ? 0 : -1;
				if (host.alert) Promise.resolve(host.alert(title, message, buttons)).then((i) => answer(i ?? fallback), () => answer(fallback));
				else answer(fallback);
			},
		},
	});
	const resultObj = new JObject(D('com/rovio/fusion/ShowAlertResultRunnable', {}));
	D('com/rovio/fusion/AlertDialogWrapper', {
		ctor: (self, h1, h2, type, title, message, b1, b2, b3) => Object.assign(self, { h1, h2, type, title, message, buttons: [b1, b2, b3] }),
		methods: {
			show: (self) => {
				const { title, message, buttons } = self;
				emu.log(`[alert] ${title}: ${message} [${buttons.filter(Boolean).join(' / ')}]`);
				const answer = (i) => glQueue.push({ run: () => { if (self.h2 !== 0n && self.h2 !== 0) jni.native('Java_com_rovio_fusion_AlertDialogWrapper_showAlertResultCallback', self, { i64: self.h1 }, { i64: self.h2 }, self.type, i); } });
				const fallback = buttons[2] != null ? 2 : buttons[1] != null ? 1 : buttons[0] != null ? 0 : -1;
				if (host.alert) Promise.resolve(host.alert(title, message, buttons)).then((i) => answer(i ?? fallback), () => answer(fallback));
				else answer(fallback);
			},
			dismiss: (self) => { self.h2 = 0; },
		},
	});
	// EGLWrapper (render-thread contexts): one context here
	D('com/rovio/fusion/EGLWrapper', { statics: { getCurrentContext: () => 1, createSharedContext: () => 0, destroySharedContext: () => {}, registerThread: () => {}, makeCurrent: () => true, unregisterThread: () => {} } });

	// ---- launcher: links open in a new tab; email / other apps / stores are unavailable
	D('com/rovio/fusion/Launcher', {
		statics: {
			canOpenProgram: () => false, openProgram: () => false, canOpenEmail: () => false, openEmail: () => false,
			openURL: (url) => { host.openURL && host.openURL(String(url)); return true; },
			openUrl: (url) => { host.openURL && host.openURL(String(url)); return true; },
		},
	});
	D('com/rovio/fusion/AppStoreLauncher', { statics: { isSupported_Amazon: () => false, isSupported_GooglePlay: () => false, launch_Amazon: () => false, launch_GooglePlay: () => false } });

	// ---- sound: AudioOutput(long handle, int rate, int channels, int bits, int bufferSize), pulled like Classic's
	D('com/rovio/fusion/AudioOutput', {
		ctor: (self, handle, rate, channels, bits, bufsize) => {
			const frameSize = (bits / 8) * channels;
			Object.assign(self, { handle, rate, channels, bits, bufsize, frameSize, frameCount: bufsize / frameSize, volume: 1, playing: false });
			self.data = jni.byteArray(new Uint8Array(bufsize));
			self.data.pinned = true;
			game.output = self;
			emu.log(`[audio] AudioOutput ${rate} Hz ${channels} ch ${bits} bit, buffer ${bufsize}, handle ${handle}`);
		},
		methods: {
			// newer Fusion checks the result (false = try again next frame)
			startOutput: (self) => { if (!self.playing) { self.playing = true; host.audio && host.audio.start(self); } return true; },
			stopOutput: (self) => { if (self.playing) { self.playing = false; host.audio && host.audio.stop(self); } },
			requestExclusiveAudio: () => {},
		},
	});

	// ---- everything online: unavailable
	const quiet = (name, methods = {}, statics = {}) => D(name, { ctor: () => {}, methods, statics });
	quiet('com/flurry/android/FlurryAgent', {}, { onStartSession: () => {}, onEndSession: () => {}, onEvent: () => {}, setUseHttps: () => {}, setLocationCriteria: () => {}, getAgentVersion: () => 0, setReportLocation: () => {}, setContinueSessionMillis: () => {}, logEvent: () => {} });
	quiet('android/location/Criteria', { setAccuracy: () => {} }, {});
	for (const n of ['BannerAdWrapper', 'InterstitialAdWrapper', 'ExpandableAdWrapper', 'WebViewWrapper', 'VideoPlayerBridge', 'AdsUtils', 'LocalNotificationsWrapper', 'RemoteNotificationsClientWrapper', 'payment/amazon/AmazonPaymentProvider'])
		quiet('com/rovio/fusion/' + n, { request: () => {}, show: () => {}, hide: () => {}, setVisible: () => {}, setTargetingParams: () => {}, destroy: () => {}, loadUrl: () => {}, loadHtml: () => {}, reload: () => {}, setGeometry: () => {}, enableLog: () => {}, notifyAfter: () => {}, cancelAll: () => {}, setEnabled: () => {}, areSettingsProvidedByThePlatform: () => false, isPaused: () => false, pause: () => {}, playWithPath: () => {}, addExtraButton: () => {}, addExtraLayer: () => {}, close: () => {}, resume: () => {}, play: () => {}, stop: () => {} },
			{ enableLog: () => {}, notifyAfter: () => {}, cancelAll: () => {}, setEnabled: () => {}, areSettingsProvidedByThePlatform: () => false });
	for (const pre of ['com/rovio/skynest/', 'com/rovio/rcs/'])
		for (const n of ['AdsSdk', 'IdentityLoginUI', 'Skynest', 'Utils', 'VASTParser', 'VideoPlayerBridge', 'WebViewWrapper', 'socialnetwork/SocialManagerWrapper', 'socialnetwork/SocialSharingViewWrapper', 'ads/AdsSdk', 'ads/Utils', 'ads/VASTParser', 'ads/VideoPlayerBridge', 'ads/WebViewWrapper', 'core/Utils', 'InstallReferrerReceiver', 'payment/google/GooglePlayPaymentProvider'])
			quiet(pre + n, { setUIMode: () => {}, setGeometry: () => {}, setUIProperties: () => {}, setRichMediaStandard: () => {}, loadUrl: () => {}, loadHtml: () => {}, reload: () => {}, asyncExecuteJavaScript: () => {}, show: () => {}, hide: () => {}, init: () => {}, initialize: () => {} },
				{ parse: () => null, isNetworkAvailable: () => false, isNetworkConnected: () => false,
					getViewWidth: () => screen.w, getViewHeight: () => screen.h, networkType: () => 'none', userAgentString: () => 'Mozilla/5.0 (Linux; Android 4.1.2)', test3rdPartyAdsActivities: () => {} });
	quiet('com/rovio/rcs/payment/google/ReceiptHelper', {}, { verifyPurchase: () => false });
	jni.classes.get('com/flurry/android/FlurryAgent').impl.statics.init = () => {};
	jni.classes.get('com/flurry/android/FlurryAgent').impl.statics.setCaptureUncaughtExceptions = () => {};

	// ---- the engine's natives, called the way onSurfaceChanged / onDrawFrame did
	// (older Fusion: MyRenderer; newer: NativeApplication + MyInputHandler)
	const app = new JObject(D('com/rovio/fusion/' + info.app, {}));
	const inputObj = info.input === info.app ? app : new JObject(D('com/rovio/fusion/' + info.input, {}));
	const N = (name, ...args) => jni.native(`Java_com_rovio_fusion_${info.app}_${name}`, app, ...args);
	const NI = (name, ...args) => jni.native(`Java_com_rovio_fusion_${info.input}_${name}`, inputObj, ...args);
	const runQueue = () => { while (glQueue.length) { const r = glQueue.shift(); r.run ? r.run() : r(); } };
	let initialized = false, resumed = false, renderThread = false;
	const game = {
		renderer: app, activity, screen, output: null, glQueue,
		get textInput() { return textOn; },
		onLoad() { if (emu.sym('JNI_OnLoad')) emu.call(emu.sym('JNI_OnLoad'), [jni.vm, 0]); },
		config: () => N('nativeConfig', info.filesDir) & 0xFF,
		orientations: () => N('nativeGetPossibleOrientations') | 0,
		init(w, h) {
			screen.w = Math.max(w, h); screen.h = Math.min(w, h);
			if (info.app === 'NativeApplication') {
				// newer Fusion: nativeInit returns nothing; a separate render step when it asks for a render thread
				renderThread = !!(N('nativeRenderThread') & 0xFF);
				N('nativeInit', w, h);
			} else if (!(N('nativeInit', w, h) & 0xFF)) return false;
			initialized = true;
			N('nativeResize', w, h);
			return true;
		},
		resize: (w, h) => { screen.w = Math.max(w, h); screen.h = Math.min(w, h); return initialized ? N('nativeResize', w, h) & 0xFF : 0; },
		update() {
			if (!resumed) { resumed = true; N('nativeResume'); }
			runQueue();
			const alive = N('nativeUpdate') & 0xFF;
			// MultiThreadWrapper's two threads, one after the other here: the update, then the GL frame
			if (alive && renderThread) N('nativeRender');
			return alive;
		},
		// action: 0 down, 1 up, 2 move (MotionEvent); pointer = pointer id
		input: (action, x, y, pointer = 0) => NI('nativeInput', action, { f32: x }, { f32: y }, pointer),
		// key: event 1 = down, 0 = up (App.onKeyDown/onKeyUp); Enter/Backspace carry 10/8 as the character
		key: (code, event, unicode = 0) => NI('nativeKeyInput', code, event, code === 66 ? 10 : code === 67 ? 8 : unicode, 0),
		pause() { if (resumed) { resumed = false; N('nativePause'); } },
		resume() { /* nativeResume runs before the next frame (onDrawFrame) */ },
		mix(frames) {
			const out = game.output;
			if (!out) return null;
			const size = Math.min(frames * out.frameSize, out.bufsize);
			jni.native('Java_com_rovio_fusion_AudioOutput_nativeMixData', out, { i64: out.handle }, out.data, size);
			return new Int16Array(emu.u8.buffer, out.data.ptr, size >> 1);
		},
	};
	return game;
}
