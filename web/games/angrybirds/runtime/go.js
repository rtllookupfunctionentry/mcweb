// Angry Birds Go! (Exient's XGS engine): a NativeActivity game. Its Java side (com.exient.XGS.XGSActivity,
// com.rovio.angrybirdsgo.AngryBirdsGoActivity) is translated here; the rest of the Android side it
// reaches is the NDK's: ANativeActivity callbacks, ALooper, AInputQueue / AMotionEvent / AKeyEvent,
// ASensor, AConfiguration, AAssetManager, OpenSL ES. The game links android_native_app_glue: its
// ANativeActivity_onCreate starts the app thread (android_main), and the activity callbacks hand it
// commands through a pipe it polls with ALooper_pollAll.
//
// Threads: the page's main thread plays Android's UI thread (the activity callbacks); android_main runs
// on a guest thread. Each page frame runs the guest threads until the app thread swaps its buffers
// (eglSwapBuffers ends the slice), so one page frame = one game frame.
//
// Content: Go!'s files are big (230 MB of APK assets + 480 MB of downloaded content), so they are not
// all in memory: the content folder (files/data/...) is in the guest file system by name and size only,
// and each file's bytes come from the host when the game opens it (host.fetch). In the browser a fetch
// can be pending; the thread that asked waits (parks) and asks again.
//
// It reuses Fusion's com.rovio.fusion / skynest / rcs stand-ins (installFusion) for the Rovio libraries
// Go! shares with the Fusion games.
import { JObject } from './jni.js';
import { installFusion } from './fusion.js';
import { installGoInput } from './go-input.js';

export const GO = {
	id: 'go',
	lib: 'lib/armeabi-v7a/libABK.so',
	pkg: 'com.rovio.angrybirdsgo',
	dataDir: '/data/data/com.rovio.angrybirdsgo',
	filesDir: '/data/data/com.rovio.angrybirdsgo/files',
	cacheDir: '/data/data/com.rovio.angrybirdsgo/cache',
	externalDir: '/sdcard/Android/data/com.rovio.angrybirdsgo/files',
	gles: 3,
	native: true,           // NativeActivity: no MyRenderer / NativeApplication natives
	app: 'NativeApplication', input: 'MyInputHandler', // (only for the shared Fusion stand-ins)
	sdk: 19,
	// The game paces itself: CApp::DoPresent sets XGSGraphics_FrameRateDecimator from debug setting 73
	// (30 fps on the device tier it picks for us) or 0 (60 fps), and XGSPresentScene then usleeps the rest
	// of the frame. Here a sleeping thread costs a busy page frame, and the browser already paces frames,
	// so the decimator is always -1 (no limiter): the bl GetDebugBool(73) becomes mvn r0, #0 and the
	// "60 fps" case's movne r3, #0 becomes mvnne r3, #0.
	codePatches: [
		{ off: 0x226918, was: 0xeb009447, now: 0xe3e00000, why: 'own frame limiter off (the page paces frames)' },
		{ off: 0x226958, was: 0x13a03000, now: 0x13e03000, why: 'own frame limiter off (the page paces frames)' },
	],
};

export const PENDING = 'pending'; // host.fetch: the bytes are on their way, ask again

// cpu_t offsets (emu/cpu.h; jit.c checks the layout)
const CPU_T = 88, CPU_HLE_JUMP = 380, CPU_YIELD = 384, CPU_DEPTH = 400, CPU_STEPS = 360;

// AInputEvent / ALooper constants
const AINPUT_EVENT_TYPE_KEY = 1, AINPUT_EVENT_TYPE_MOTION = 2;
const AINPUT_SOURCE_TOUCHSCREEN = 0x1002, AINPUT_SOURCE_KEYBOARD = 0x101;
const ALOOPER_POLL_CALLBACK = -2, ALOOPER_POLL_TIMEOUT = -3;

// host = { fetch(path) -> Uint8Array | null | PENDING   ("assets/..." or "files/..."),
//          list(dir) -> names directly in assets/<dir>, files: [[path, size]] (the files/... entries),
//          audio, openURL, onExit, androidId, locale, version, alert? }
// (readAsset / listAssets / unzipFirst are filled in for the shared Fusion stand-ins.)
export function installGo(emu, jni, host, info = GO) {
	const M = emu.M;
	// The file reader waits for its buffer with 1 ms sleeps (XGSThread::SleepThread(1)): here those are yields,
	// so a read goes as fast as the thread that fills the buffer (which runs meanwhile).
	M._emu_short_sleeps_yield?.(2);
	// The game opens the same files again and again while it loads (each 8 MB texture atlas ~7 times,
	// each WAV up to 20): recently read files stay in a JS cache (at most recentMax bytes, files up to
	// a quarter of that, oldest out first), so reopening one needs no read from the game file.
	const recent = new Map(), recentMax = host.recentMax ?? (96 << 20);
	let recentBytes = 0;
	const fetch = (p) => {
		const hit = recent.get(p);
		if (hit) { recent.delete(p); recent.set(p, hit); st.recentHits++; return hit; }
		const d = host.fetch(p);
		if (d && d !== PENDING && d.length <= recentMax >> 2) {
			recent.set(p, d); recentBytes += d.length;
			for (const [k, b] of recent) { if (recentBytes <= recentMax) break; recent.delete(k); recentBytes -= b.length; }
		}
		return d;
	};
	const readAsset = (name) => { const d = fetch('assets/' + String(name).replace(/^\/+/, '')); return d === PENDING ? null : d; };
	const fusionHost = { ...host, readAsset: host.readAsset || readAsset, listAssets: host.listAssets || host.list, unzipFirst: host.unzipFirst || (() => null) };
	installFusion(emu, jni, fusionHost, info);
	// Fusion's stand-ins say "no pipes"; the glue's command pipe needs real ones (emu/stdio.c)
	emu.register('pipe', (a) => a.ret(emu.M._emu_pipe(a.u(0))));
	// the rest of libc Go! imports that the emulator has no stand-in for
	emu.registerAll({
		sigaltstack: (a) => { if (a.u(1)) { emu.wr32(a.u(1), 0); emu.wr32(a.u(1) + 4, 2); emu.wr32(a.u(1) + 8, 0); } a.ret(0); }, // old stack: SS_DISABLE
		mprotect: (a) => a.ret(0),
		// code written at run time would need the translator's block cache dropped (it never is here: logged)
		cacheflush: (a) => { emu.log(`[go] cacheflush(${a.u(0).toString(16)}..${a.u(1).toString(16)})`); emu.M._emu_jit_flush && emu.M._emu_jit_flush(); a.ret(0); },
		dladdr: (a) => a.ret(0),
		ftruncate: (a) => a.ret(0),
		sched_get_priority_min: (a) => a.ret(1),
		sched_get_priority_max: (a) => a.ret(99),
		gethostbyname: (a) => a.ret(0),
		mktemp: (a) => a.ret(a.u(0)),
	});

	const mainCpu = emu.cpu;
	const canPark = (a) => a.cpu !== mainCpu && emu.i32[(a.cpu + CPU_DEPTH) >> 2] === 0;
	const yieldCpu = (a) => { emu.i32[(a.cpu + CPU_YIELD) >> 2] = 1; };
	// park the calling thread at this stand-in: the call runs again when the thread is next scheduled
	const idxOf = new Map();
	const park = (a, name) => {
		emu.u32[(a.cpu + 60) >> 2] = emu.addr(idxOf.get(name));
		emu.u32[(a.cpu + CPU_T) >> 2] = 0;
		emu.i32[(a.cpu + CPU_HLE_JUMP) >> 2] = 1;
		emu.i32[(a.cpu + CPU_YIELD) >> 2] = 1;
	};
	const reg = (table) => { for (const [k, fn] of Object.entries(table)) idxOf.set(k, emu.register(k, fn)); };
	const log = (s) => emu.log('[go] ' + s);
	const now = () => (globalThis.performance ? performance.now() : Date.now());
	const st = { pending: 0, fetches: 0, fetchBytes: 0, waits: 0, recentHits: 0 };

	// ---------------------------------------------------------------- content (files/...) in the guest file system
	const filesPath = (rel) => info.filesDir + '/' + rel;
	for (const [p, size] of host.files || []) {
		const s = emu.cstr(filesPath(p.slice(6)));
		M._emu_vfs_lazy(s, size);
		emu.free(s);
	}
	// content files are dropped from memory again when the game closes them (fetched again if reopened):
	// the game keeps what it needs in its own memory (sound banks, textures), so a second copy would be waste
	if (M._emu_vfs_evict_min) M._emu_vfs_evict_min(host.evictMin ?? (64 << 10));
	const prefix = info.filesDir + '/';
	emu.onFileMissing = (path) => {
		if (!path.startsWith(prefix)) return 0;
		const d = fetch('files/' + path.slice(prefix.length));
		if (d === PENDING) { st.pending++; return 2; }
		if (!d) return 0;
		st.fetches++; st.fetchBytes += d.length;
		emu.vfsPut(path, d);
		return 1;
	};

	// ---------------------------------------------------------------- AAssetManager (APK assets)
	const assets = new Map(), dirs = new Map(), missing = new Set();
	let nextHandle = 0x100;
	const SEEK = { 0: (x, o) => o, 1: (x, o) => x.pos + o, 2: (x, o) => x.d.length + o };
	const assetOf = (a, i) => assets.get(a.u(i));
	const assetMgr = new JObject(jni.defineClass('android/content/res/AssetManager', {}));
	reg({
		AAssetManager_fromJava: (a) => a.ret(0x4D47),
		AAssetManager_open: (a) => {
			const name = (a.s(1) || '').replace(/^\/+/, '');
			const d = fetch('assets/' + name);
			if (d === PENDING) { if (canPark(a)) { st.waits++; st.pending++; park(a, 'AAssetManager_open'); return; } a.ret(0); return; }
			if (!d) { if (!missing.has(name)) { missing.add(name); log(`AAssetManager_open(${name}): not in the APK`); } a.ret(0); return; }
			st.fetches++; st.fetchBytes += d.length;
			const h = nextHandle++;
			assets.set(h, { d, pos: 0, p: 0, name });
			a.ret(h);
		},
		AAsset_close: (a) => { const x = assetOf(a, 0); if (x) { if (x.p) emu.free(x.p); assets.delete(a.u(0)); } },
		AAsset_getBuffer: (a) => { const x = assetOf(a, 0); if (!x) { a.ret(0); return; } if (!x.p) x.p = emu.put(x.d); a.ret(x.p); },
		AAsset_getLength: (a) => { const x = assetOf(a, 0); a.ret(x ? x.d.length : 0); },
		AAsset_getLength64: (a) => { const x = assetOf(a, 0); a.ret64(x ? x.d.length : 0, 0); },
		AAsset_getRemainingLength: (a) => { const x = assetOf(a, 0); a.ret(x ? x.d.length - x.pos : 0); },
		AAsset_getRemainingLength64: (a) => { const x = assetOf(a, 0); a.ret64(x ? x.d.length - x.pos : 0, 0); },
		AAsset_read: (a) => {
			const x = assetOf(a, 0); if (!x) { a.ret(-1); return; }
			const n = Math.max(0, Math.min(a.u(2), x.d.length - x.pos));
			emu.u8.set(x.d.subarray(x.pos, x.pos + n), a.u(1));
			x.pos += n; a.ret(n);
		},
		AAsset_seek: (a) => {
			const x = assetOf(a, 0), f = SEEK[a.i(2)];
			if (!x || !f) { a.ret(-1); return; }
			const p = f(x, a.i(1)); if (p < 0 || p > x.d.length) { a.ret(-1); return; }
			x.pos = p; a.ret(p);
		},
		AAsset_seek64: (a) => {
			const x = assetOf(a, 0), f = SEEK[a.i(4)];
			if (!x || !f) { a.ret64(-1, -1); return; }
			const p = f(x, a.i(2)); if (p < 0 || p > x.d.length) { a.ret64(-1, -1); return; }
			x.pos = p; a.ret64(p, 0);
		},
		AAsset_isAllocated: (a) => a.ret(0),
		// a file descriptor on the asset: the asset as a file of its own in the guest file system
		AAsset_openFileDescriptor: (a) => {
			const x = assetOf(a, 0); if (!x) { a.ret(-1); return; }
			const path = '/apk/assets/' + x.name;
			emu.vfsPut(path, x.d);
			const s = emu.cstr(path), o = emu.cstr('open');
			const fd = emu.call(emu.addr(M._emu_hle_find(o)), [s, 0], a.cpu) | 0;
			emu.free(s); emu.free(o);
			if (a.u(1)) emu.wr32(a.u(1), 0);
			if (a.u(2)) emu.wr32(a.u(2), x.d.length);
			a.ret(fd);
		},
		AAssetManager_openDir: (a) => {
			const h = nextHandle++;
			const dir = (a.s(1) || '').replace(/^\/+|\/+$/g, '');
			const names = (host.list ? host.list(dir) : []).filter((n) => !(host.isDir && host.isDir('assets/' + (dir ? dir + '/' : '') + n)));
			dirs.set(h, { names, i: 0, cur: 0 });
			a.ret(h);
		},
		AAssetDir_getNextFileName: (a) => {
			const d = dirs.get(a.u(0)); if (!d || d.i >= d.names.length) { a.ret(0); return; }
			if (d.cur) emu.free(d.cur);
			d.cur = emu.cstr(d.names[d.i++]); a.ret(d.cur);
		},
		AAssetDir_rewind: (a) => { const d = dirs.get(a.u(0)); if (d) d.i = 0; },
		AAssetDir_close: (a) => { const d = dirs.get(a.u(0)); if (d) { if (d.cur) emu.free(d.cur); dirs.delete(a.u(0)); } },
	});

	// ---------------------------------------------------------------- AConfiguration
	const lang = String(host.locale || 'en_US').split(/[_-]/);
	reg({
		AConfiguration_new: (a) => a.ret(emu.malloc(16)),
		AConfiguration_delete: (a) => emu.free(a.u(0)),
		AConfiguration_fromAssetManager: () => {},
		AConfiguration_getLanguage: (a) => { const s = (lang[0] || 'en').toLowerCase(); emu.u8[a.u(1)] = s.charCodeAt(0); emu.u8[a.u(1) + 1] = s.charCodeAt(1) || 0; },
		AConfiguration_getCountry: (a) => { const s = (lang[1] || 'US').toUpperCase(); emu.u8[a.u(1)] = s.charCodeAt(0); emu.u8[a.u(1) + 1] = s.charCodeAt(1) || 0; },
		AConfiguration_getOrientation: (a) => a.ret(2), // landscape
		AConfiguration_getDensity: (a) => a.ret(240),
		AConfiguration_getScreenSize: (a) => a.ret(3),
		AConfiguration_getSdkVersion: (a) => a.ret(info.sdk),
		AConfiguration_getTouchscreen: (a) => a.ret(3),
		AConfiguration_getKeyboard: (a) => a.ret(1),
		AConfiguration_getNavigation: (a) => a.ret(1),
	});

	// ---------------------------------------------------------------- ALooper + input queue + sensors
	const loopers = new Map(); // cpu -> looper
	const looperByPtr = new Map();
	const newLooper = (cpu) => { const p = emu.malloc(16); const l = { p, cpu, sources: [], waiting: false, deadline: 0, wake: false }; loopers.set(cpu, l); looperByPtr.set(p, l); return l; };
	const queue = { p: 0, events: [], looper: null, ident: 0, data: 0, cb: 0, inFlight: new Map() };
	const sensors = { queues: new Map(), accel: 0, list: 0 };
	const ready = (s) => {
		if (s.kind === 'fd') return M._emu_fd_avail(s.fd) > 0;
		if (s.kind === 'input') return queue.events.length > 0;
		if (s.kind === 'sensor') { const q = s.q; return q.enabled && now() >= q.next; }
		return false;
	};
	const app = { inPoll: false, polls: 0, cpu: 0 };
	const poll = (a, name) => {
		const l = loopers.get(a.cpu);
		const timeout = a.i(0);
		const outFd = a.u(1), outEvents = a.u(2), outData = a.u(3);
		if (!app.cpu && a.cpu !== mainCpu) app.cpu = a.cpu;
		app.polls++;
		if (l) {
			for (const s of l.sources) {
				if (!ready(s)) continue;
				l.waiting = false; app.inPoll = false;
				if (s.cb) { emu.call(s.cb, [s.fd ?? -1, 1, s.data], a.cpu); a.ret(ALOOPER_POLL_CALLBACK); return; }
				if (outFd) emu.wr32(outFd, s.fd ?? -1);
				if (outEvents) emu.wr32(outEvents, 1);
				if (outData) emu.wr32(outData, s.data);
				a.ret(s.ident);
				return;
			}
			if (l.wake) { l.wake = false; l.waiting = false; a.ret(-1); return; } // ALOOPER_POLL_WAKE
		}
		// inPoll: the app thread is blocked here (not just checking with timeout 0 between its own work)
		// an activity callback waiting: the app thread stops at its next poll, even a timeout-0 one, until it is posted
		const hold = a.cpu === app.cpu && lifecycle.length > 0 && canPark(a);
		if (timeout === 0 && !hold) { a.ret(ALOOPER_POLL_TIMEOUT); return; }
		if (a.cpu === app.cpu) app.inPoll = true;
		if (hold) { park(a, name); return; }
		const t = now();
		if (l && !l.waiting) { l.waiting = true; l.deadline = timeout > 0 ? t + timeout : Infinity; }
		if (l && t >= l.deadline) { l.waiting = false; a.ret(ALOOPER_POLL_TIMEOUT); return; }
		if (canPark(a)) { park(a, name); return; }
		if (l) l.waiting = false;
		a.ret(ALOOPER_POLL_TIMEOUT);
	};
	reg({
		ALooper_prepare: (a) => { const l = loopers.get(a.cpu) || newLooper(a.cpu); a.ret(l.p); },
		ALooper_forThread: (a) => { const l = loopers.get(a.cpu); a.ret(l ? l.p : 0); },
		ALooper_acquire: () => {}, ALooper_release: () => {},
		ALooper_wake: (a) => { const l = looperByPtr.get(a.u(0)); if (l) l.wake = true; },
		// (looper, fd, ident, events, callback, data)
		ALooper_addFd: (a) => {
			const l = looperByPtr.get(a.u(0)); if (!l) { a.ret(-1); return; }
			l.sources = l.sources.filter((s) => !(s.kind === 'fd' && s.fd === a.i(1)));
			l.sources.push({ kind: 'fd', fd: a.i(1), ident: a.i(2), cb: a.u(4), data: a.u(5) });
			a.ret(1);
		},
		ALooper_removeFd: (a) => { const l = looperByPtr.get(a.u(0)); if (l) l.sources = l.sources.filter((s) => !(s.kind === 'fd' && s.fd === a.i(1))); a.ret(1); },
		ALooper_pollAll: (a) => poll(a, 'ALooper_pollAll'),
		ALooper_pollOnce: (a) => poll(a, 'ALooper_pollOnce'),

		// (queue, looper, ident, callback, data)
		AInputQueue_attachLooper: (a) => {
			const l = looperByPtr.get(a.u(1)); if (!l) return;
			l.sources = l.sources.filter((s) => s.kind !== 'input');
			l.sources.push({ kind: 'input', ident: a.i(2), cb: a.u(3), data: a.u(4) });
			queue.looper = l;
		},
		AInputQueue_detachLooper: () => { for (const l of loopers.values()) l.sources = l.sources.filter((s) => s.kind !== 'input'); queue.looper = null; },
		AInputQueue_hasEvents: (a) => a.ret(queue.events.length ? 1 : 0),
		AInputQueue_getEvent: (a) => {
			const ev = queue.events.shift();
			if (!ev) { a.ret(-1); return; }
			const p = emu.malloc(16);
			st.inputs = (st.inputs || 0) + 1;
			queue.inFlight.set(p, ev);
			emu.wr32(a.u(1), p);
			a.ret(0);
		},
		AInputQueue_preDispatchEvent: (a) => a.ret(0),
		AInputQueue_finishEvent: (a) => { if (queue.inFlight.delete(a.u(1))) emu.free(a.u(1)); },

		ASensorManager_getInstance: (a) => a.ret(0x5E50),
		ASensorManager_getSensorList: (a) => {
			if (!sensors.list) { sensors.accel ||= emu.malloc(16); sensors.list = emu.malloc(4); emu.wr32(sensors.list, sensors.accel); }
			if (a.u(1)) emu.wr32(a.u(1), sensors.list);
			a.ret(1);
		},
		ASensorManager_getDefaultSensor: (a) => { if (a.i(1) !== 1) { a.ret(0); return; } sensors.accel ||= emu.malloc(16); a.ret(sensors.accel); },
		ASensor_getType: (a) => a.ret(a.u(0) === sensors.accel ? 1 : 0),
		ASensor_getMinDelay: (a) => a.ret(10000),
		ASensor_getName: (a) => { sensors.name ||= emu.cstr('Accelerometer'); a.ret(sensors.name); },
		ASensor_getVendor: (a) => { sensors.vendor ||= emu.cstr('Web'); a.ret(sensors.vendor); },
		ASensor_getResolution: (a) => a.retf(0.01),
		// (manager, looper, ident, callback, data)
		ASensorManager_createEventQueue: (a) => {
			const p = emu.malloc(16);
			const q = { p, enabled: false, rate: 20000, next: 0 };
			sensors.queues.set(p, q);
			const l = looperByPtr.get(a.u(1));
			if (l) l.sources.push({ kind: 'sensor', q, ident: a.i(2), cb: a.u(3), data: a.u(4) });
			a.ret(p);
		},
		ASensorManager_destroyEventQueue: (a) => { sensors.queues.delete(a.u(1)); for (const l of loopers.values()) l.sources = l.sources.filter((s) => s.kind !== 'sensor' || s.q.p !== a.u(1)); a.ret(0); },
		ASensorEventQueue_enableSensor: (a) => { const q = sensors.queues.get(a.u(0)); if (q) { q.enabled = true; q.next = now(); } a.ret(0); },
		ASensorEventQueue_disableSensor: (a) => { const q = sensors.queues.get(a.u(0)); if (q) q.enabled = false; a.ret(0); },
		ASensorEventQueue_setEventRate: (a) => { const q = sensors.queues.get(a.u(0)); if (q) q.rate = Math.max(5000, a.u(2)); a.ret(0); },
		ASensorEventQueue_hasEvents: (a) => { const q = sensors.queues.get(a.u(0)); a.ret(q && q.enabled && now() >= q.next ? 1 : 0); },
		// ASensorEvent (104 bytes): version, sensor, type, reserved, int64 timestamp, float data[16], ...
		ASensorEventQueue_getEvents: (a) => {
			const q = sensors.queues.get(a.u(0));
			const t = now();
			if (!q || !q.enabled || t < q.next || a.i(2) < 1) { a.ret(0); return; }
			q.next = t + q.rate / 1000;
			const p = a.u(1);
			emu.u8.fill(0, p, p + 104);
			emu.wr32(p, 104); emu.wr32(p + 4, 1); emu.wr32(p + 8, 1);
			const ns = BigInt(Math.round(t * 1e6));
			emu.wr32(p + 16, Number(ns & 0xFFFFFFFFn)); emu.wr32(p + 20, Number(ns >> 32n));
			const g = game.tilt();
			const F = emu.f32, o = (p + 24) >> 2;
			F[o] = g[0]; F[o + 1] = g[1]; F[o + 2] = g[2];
			a.ret(1);
		},
	});

	// AInputEvent / AMotionEvent / AKeyEvent: the event records live in JS (the guest gets a token)
	const evOf = (a) => queue.inFlight.get(a.u(0)) || {};
	const ns64 = (a, ms) => { const ns = BigInt(Math.round((ms || 0) * 1e6)); a.ret64(Number(ns & 0xFFFFFFFFn), Number(ns >> 32n)); };
	const ptr = (ev, a) => (ev.pointers && ev.pointers[a.u(1)]) || { x: 0, y: 0, id: 0 };
	reg({
		AInputEvent_getType: (a) => a.ret(evOf(a).type || 0),
		AInputEvent_getDeviceId: (a) => a.ret(1),
		AInputEvent_getSource: (a) => a.ret(evOf(a).source || 0),
		AKeyEvent_getAction: (a) => a.ret(evOf(a).action || 0),
		AKeyEvent_getKeyCode: (a) => a.ret(evOf(a).code || 0),
		AKeyEvent_getFlags: (a) => a.ret(0), AKeyEvent_getMetaState: (a) => a.ret(0), AKeyEvent_getRepeatCount: (a) => a.ret(0), AKeyEvent_getScanCode: (a) => a.ret(0),
		AKeyEvent_getDownTime: (a) => ns64(a, evOf(a).down), AKeyEvent_getEventTime: (a) => ns64(a, evOf(a).time),
		AMotionEvent_getAction: (a) => a.ret(evOf(a).action || 0),
		AMotionEvent_getFlags: (a) => a.ret(0), AMotionEvent_getMetaState: (a) => a.ret(0), AMotionEvent_getEdgeFlags: (a) => a.ret(0),
		AMotionEvent_getButtonState: (a) => a.ret(0),
		AMotionEvent_getDownTime: (a) => ns64(a, evOf(a).down), AMotionEvent_getEventTime: (a) => ns64(a, evOf(a).time),
		AMotionEvent_getPointerCount: (a) => a.ret((evOf(a).pointers || []).length),
		AMotionEvent_getPointerId: (a) => a.ret(ptr(evOf(a), a).id),
		AMotionEvent_getX: (a) => a.retf(ptr(evOf(a), a).x), AMotionEvent_getY: (a) => a.retf(ptr(evOf(a), a).y),
		AMotionEvent_getRawX: (a) => a.retf(ptr(evOf(a), a).x), AMotionEvent_getRawY: (a) => a.retf(ptr(evOf(a), a).y),
		AMotionEvent_getPressure: (a) => a.retf(1), AMotionEvent_getSize: (a) => a.retf(0.1),
		AMotionEvent_getXPrecision: (a) => a.retf(1), AMotionEvent_getYPrecision: (a) => a.retf(1),
		AMotionEvent_getXOffset: (a) => a.retf(0), AMotionEvent_getYOffset: (a) => a.retf(0),
		AMotionEvent_getOrientation: (a) => a.retf(0),
		AMotionEvent_getToolMajor: (a) => a.retf(8), AMotionEvent_getToolMinor: (a) => a.retf(8),
		AMotionEvent_getTouchMajor: (a) => a.retf(8), AMotionEvent_getTouchMinor: (a) => a.retf(8),
		AMotionEvent_getHistorySize: (a) => a.ret(0),
		// (event, axis, pointerIndex): the game (dlsym'd) reads touches through this: AXIS_X 0, Y 1, PRESSURE 2, SIZE 3
		AMotionEvent_getAxisValue: (a) => {
			const ev = evOf(a), p = (ev.pointers && ev.pointers[a.u(2)]) || { x: 0, y: 0 };
			a.retf([p.x, p.y, 1, 0.1][a.u(1)] ?? 0);
		},
	});

	// ---------------------------------------------------------------- window, bitmaps, finish
	reg({
		ANativeWindow_setBuffersGeometry: (a) => a.ret(0),
		ANativeWindow_getWidth: (a) => a.ret(screen.w), ANativeWindow_getHeight: (a) => a.ret(screen.h),
		ANativeWindow_getFormat: (a) => a.ret(1),
		ANativeWindow_acquire: () => {}, ANativeWindow_release: () => {},
		ANativeActivity_finish: () => { log('ANativeActivity_finish'); alive = false; host.onExit && host.onExit(); },
		ANativeActivity_setWindowFlags: () => {}, ANativeActivity_showSoftInput: () => {}, ANativeActivity_hideSoftInput: () => {},
		AndroidBitmap_getInfo: (a) => a.ret(-1),
		AndroidBitmap_lockPixels: (a) => a.ret(-1),
		AndroidBitmap_unlockPixels: (a) => a.ret(-1),
	});

	// ---------------------------------------------------------------- OpenSL ES (buffer-queue players, mixed here)
	const sl = installOpenSL(emu, reg, host, () => game);

	// ---------------------------------------------------------------- Java: the activity (XGSActivity + AngryBirdsGoActivity)
	const screen = { w: 1280, h: 720 };
	const fusionActivity = jni.classes.get('android/app/Activity');
	const base = fusionActivity ? fusionActivity.impl.methods : {};
	const fileObj = (path) => jni.newObject('java/io/File', { path });
	let keyboardOn = false;
	const activityClass = jni.defineClass('com/rovio/angrybirdsgo/AngryBirdsGoActivity', {
		methods: {
			...base,
			getAssets: () => assetMgr,
			getApplicationContext: (self) => self,
			getFilesDir: () => fileObj(info.filesDir),
			getCacheDir: () => fileObj(info.cacheDir),
			getExternalFilesDir: () => fileObj(info.externalDir),
			getPackageName: () => info.pkg,
			// XGSActivity
			getDeviceWidth: () => screen.w, getDeviceHeight: () => screen.h,
			getRotationIndex: () => 1, getCurrentOrientation: () => 0, xgsGetRequestedOrientation: () => 2,
			setRotationManualLock: () => {}, lockOrientationIfAutoRotationIsOff: () => {},
			getUserID: () => (host.androidId ? btoa(host.androidId) : ''),
			getIntentDataUri: () => '-1: no Intent Found',
			getSharedObjectFilename: () => info.lib.split('/').pop(),
			getSharedObjectPath: () => info.lib,
			getDebugSharedObjectSha1Digest: () => null,
			getExpansionFileName: (self, s) => `/sdcard/Android/obb/${info.pkg}/${s}.0.${info.pkg}.obb`,
			xgsGetFreeInternalDataDiskSpace: () => 2n * 1024n * 1024n * 1024n,
			virtualKeyboardSetVisible: (self, on) => { keyboardOn = !!on; host.textInput && host.textInput(keyboardOn); },
			getVirtualKeyboardView: () => null,
			viewUrl: (self, url) => { host.openURL && host.openURL(String(url)); },
			shouldQueueInputEvent: () => false,
			constructAndDispatchMotionEvent: () => {},
			getCachedViewsBitmap: () => null, getCachedViewsPixels: () => null, getCachedViewsPixelsXYWH: () => null,
			lockCachedViewsPixels: () => {}, unlockCachedViewsPixels: () => {},
			gamepadGetName: () => null, gamepadGetAxisCount: () => 0, gamepadGetAxisIndices: () => null, gamepadGetAxisMinValues: () => null, gamepadGetAxisMaxValues: () => null,
			getCameraInputSurfaceView: () => null,
			throwThrowable: (self, err) => log('throwThrowable ' + (err && err.msg)),
			// AngryBirdsGoActivity: Facebook, Google Play, notifications, AdX, Flurry: unavailable
			getVersionName: () => {
				const v = readAsset('data/version.txt');
				return v ? new TextDecoder().decode(v).trim() : (host.version || '');
			},
			doFacebookLogin: () => {}, doFacebookLogout: () => {}, doFacebookRequest: () => {}, doFacebookShare: () => {},
			startFacebookPhotoUpload: () => {}, getFacebookAccessToken: () => null, getTokensAreValid: () => false,
			doGooglePlaySignIn: () => {}, doGooglePlaySignOut: () => {}, isGooglePlaySignedIn: () => false,
			setGooglePlayAchievementUnlocked: () => {}, showGooglePlayAchievements: () => {},
			doNotificationAddUpdate: () => {}, doNotificationCancel: () => {}, doNotificationCancelAll: () => {},
			doGetDeviceIDForPushNotification: () => null,
			doAdXTrackingEvent: () => {}, logFlurryEvent: () => {}, doLogStuff: () => {},
			registerIntentParameters: () => {},
			getIntentScheme: () => 'com.rovio.angrybirdsgo',
		},
	});
	activityClass.impl.statics = { playSound: () => {} };
	// PackageManager: the package's version and paths (what XGS asks for at start-up)
	const pkgInfo = jni.newObject('android/content/pm/PackageInfo', { versionName: host.version || '1.0', versionCode: 1, packageName: info.pkg });
	const appInfo = jni.newObject('android/content/pm/ApplicationInfo', { sourceDir: `/data/app/${info.pkg}-1.apk`, publicSourceDir: `/data/app/${info.pkg}-1.apk`, dataDir: info.dataDir, nativeLibraryDir: `/data/app-lib/${info.pkg}-1`, packageName: info.pkg, metaData: null });
	pkgInfo.applicationInfo = appInfo;
	const bundle = jni.newObject(jni.defineClass('android/os/Bundle', { methods: { getString: (self, k) => (String(k) === 'android.app.lib_name' ? 'ABK' : null), getInt: () => 0, getBoolean: () => false, containsKey: (self, k) => String(k) === 'android.app.lib_name' } }), {});
	const actInfo = jni.newObject('android/content/pm/ActivityInfo', { metaData: bundle, name: 'com.rovio.angrybirdsgo.AngryBirdsGoActivity' });
	appInfo.metaData = bundle;
	const pm = new JObject(jni.defineClass('android/content/pm/PackageManager', {
		methods: {
			getPackageInfo: () => pkgInfo, getApplicationInfo: () => appInfo, getActivityInfo: () => actInfo,
			hasSystemFeature: (self, n) => /touchscreen/.test(String(n)), getInstallerPackageName: () => null,
		},
	}));
	Object.assign(activityClass.impl.methods, {
		getPackageManager: () => pm, getApplicationInfo: () => appInfo, getPackageCodePath: () => appInfo.sourceDir,
		getComponentName: () => null, getIntent: () => null,
	});
	const activity = new JObject(activityClass);
	const G = jni.classes.get('com/rovio/fusion/Globals');
	// Globals.runGLThreadRunnables: Java work queued for the GL thread (none here: no Java UI)
	if (G) Object.assign(G.impl.statics, { getActivity: () => activity, runGLThreadRunnables: () => {} });
	// com.exient.XGS helpers the engine calls
	const D = (name, impl) => jni.defineClass(name, { methods: {}, statics: {}, ...impl });
	D('com/exient/XGS/XGSAssert', { statics: { showAssert: (msg) => { log('assert: ' + msg); return 0; }, setActivity: () => {} } });
	D('com/exient/XGS/XGSDatePicker', { statics: { show: () => {}, showDatePicker: () => {}, setActivity: () => {}, getResult: () => 0, isFinished: () => true, isShowing: () => false } });
	D('com/exient/XGS/XGSTwoButtonDialog', {
		statics: {
			setActivity: () => {},
			// no dialog of our own: the second ("cancel / later") button
			show: (...args) => { log('two-button dialog: ' + args.filter((x) => typeof x === 'string').join(' | ')); dialog.result = 2; },
			showDialog: (...args) => { log('two-button dialog: ' + args.filter((x) => typeof x === 'string').join(' | ')); dialog.result = 2; },
			getResult: () => dialog.result, isFinished: () => true, isShowing: () => false,
		},
	});
	const dialog = { result: 0 };
	D('com/exient/XGS/XGSCameraInput', { statics: { isAvailable: () => false, start: () => false, stop: () => {} } });
	D('android/view/Surface', { staticFields: { ROTATION_0: 0, ROTATION_90: 1, ROTATION_180: 2, ROTATION_270: 3 } });
	D('java/lang/Runtime', { statics: { getRuntime: () => runtimeObj }, methods: { maxMemory: () => 512n << 20n, totalMemory: () => 256n << 20n, freeMemory: () => 128n << 20n, availableProcessors: () => 1, gc: () => {} } });
	const runtimeObj = new JObject(jni.classes.get('java/lang/Runtime'));

	// ---------------------------------------------------------------- the ANativeActivity and its callbacks
	let act = 0, cbs = 0, alive = true, created = false;
	const window = 0x3A10;  // ANativeWindow*: a token
	const lifecycle = [];   // activity callbacks waiting for the app thread to be at its poll
	const flip = (name, undo) => { const last = lifecycle[lifecycle.length - 1]; if (last && last[0] === undo) lifecycle.pop(); else lifecycle.push([name]); };
	const CB = { onStart: 0, onResume: 4, onSaveInstanceState: 8, onPause: 12, onStop: 16, onDestroy: 20, onWindowFocusChanged: 24,
		onNativeWindowCreated: 28, onNativeWindowResized: 32, onNativeWindowRedrawNeeded: 36, onNativeWindowDestroyed: 40,
		onInputQueueCreated: 44, onInputQueueDestroyed: 48, onContentRectChanged: 52, onConfigurationChanged: 56, onLowMemory: 60 };
	const callback = (name, ...args) => {
		const fn = emu.rd32(cbs + CB[name]);
		if (!fn) return 0;
		if (jni.trace) log('activity ' + name);
		return emu.call(fn, [act, ...args]);
	};
	let swapped = false, frameSteps = 0;
	const readSteps = (cpu) => emu.u32[(cpu + CPU_STEPS) >> 2] + emu.u32[(cpu + CPU_STEPS + 4) >> 2] * 4294967296;
	// one game frame (see game.update)
	const oneFrame = (t0, budgetMs, slice, workMs) => {
		if (lifecycle.length && app.inPoll && !st.pending && !host.busy?.()) { const [n, ...args] = lifecycle.shift(); callback(n, ...args); }
		swapped = false;
		const f0 = now(), s0 = app.cpu ? readSteps(app.cpu) : 0;
		st.pending = 0;
		for (let pass = 0; ; pass++) {
			app.inPoll = false;
			const ran = emu.runThreads(slice);
			if (swapped || !ran || !alive) break;
			if (st.pending && host.onPending) break;  // a fetch is on its way: let the page wait for it
			if (app.inPoll && lifecycle.length) break; // the app thread waits for the next activity callback
			if (now() - f0 > budgetMs) break;
		}
		frameSteps = app.cpu ? readSteps(app.cpu) - s0 : 0;
		// On a phone the worker threads (loading, jobs) run on other cores while the screen waits for the
		// next frame: here they get what is left of a ~workMs page frame, with the render thread held back,
		// for as long as a pass does real work (not only waits that are re-checked).
		if (swapped && alive && app.cpu && M._emu_hold_cpu && workMs > 0) {
			M._emu_hold_cpu(app.cpu);
			try {
				while (now() - t0 < workMs) {
					const s1 = M._emu_all_steps();
					if (!emu.runThreads(500000)) break;
					if (M._emu_all_steps() - s1 < 5000) break;
				}
			} finally { M._emu_hold_cpu(0); }
		}
	};
	const game = {
		info, activity, screen, sl, stats: st, app,
		get textInput() { return keyboardOn; },
		output: null,
		tiltValue: [0, 0, 9.81],
		tilt() { return this.tiltValue; },
		onLoad() { const f = emu.sym('JNI_OnLoad'); if (f) emu.call(f, [jni.vm, 0]); },
		config() { return 0; },
		orientations() { return 2; },
		// ANativeActivity_onCreate (starts android_main), then the rest of the start-up callbacks queued
		init(w, h) {
			screen.w = Math.max(w, h); screen.h = Math.min(w, h);
			cbs = emu.malloc(64); emu.u8.fill(0, cbs, cbs + 64);
			act = emu.malloc(48); emu.u8.fill(0, act, act + 48);
			emu.wr32(act, cbs); emu.wr32(act + 4, jni.vm); emu.wr32(act + 8, jni.env); emu.wr32(act + 12, jni.gref(activity));
			emu.wr32(act + 16, emu.cstr(info.filesDir)); emu.wr32(act + 20, emu.cstr(info.externalDir)); emu.wr32(act + 24, info.sdk);
			emu.wr32(act + 32, 0x4D47); emu.wr32(act + 36, emu.cstr(`/sdcard/Android/obb/${info.pkg}`));
			queue.p = emu.malloc(16);
			const onCreate = emu.sym('ANativeActivity_onCreate');
			if (!onCreate) return false;
			emu.call(onCreate, [act, 0, 0]);
			created = true;
			lifecycle.push(['onStart'], ['onResume'], ['onNativeWindowCreated', window], ['onInputQueueCreated', queue.p], ['onWindowFocusChanged', 1]);
			return true;
		},
		resize(w, h) {
			if (Math.max(w, h) === screen.w && Math.min(w, h) === screen.h) return 1;
			screen.w = Math.max(w, h); screen.h = Math.min(w, h);
			if (created) lifecycle.push(['onNativeWindowResized', window], ['onConfigurationChanged']);
			return 1;
		},
		// One page frame: normally one game frame (lifecycle callbacks the app thread can take now, then the
		// guest threads until the swap). While the game is loading (a frame read files) more game frames
		// follow in the same page frame, up to loadMs: the game moves its loading on one step per frame.
		update(budgetMs = 40, slice = 4000000, workMs = 12, loadMs = 30) {
			if (!alive) return 0;
			const t0 = now();
			for (;;) {
				const reads0 = st.fetches + st.recentHits;
				oneFrame(t0, budgetMs, slice, workMs);
				if (!alive || !swapped || st.pending || st.fetches + st.recentHits === reads0 || now() - t0 > loadMs) break;
			}
			sl.tick();
			return alive ? 1 : 0;
		},
		get swapped() { return swapped; },
		get store() { return host.store; },     // (debugging: the page's LazyAssetStore)
		get lifecycle() { return lifecycle; },
		get inputQueue() { return queue; },
		get frameSteps() { return frameSteps; },
		onSwap() { swapped = true; },
		// pointer: action 0 down, 1 up, 2 move (MotionEvent); several pointers: id per finger
		touches: new Map(),
		input(action, x, y, pointer = 0) {
			const t = now();
			const T = game.touches;
			if (action === 0) T.set(pointer, { id: pointer, x, y, down: t });
			const p = T.get(pointer) || { id: pointer, x, y, down: t };
			p.x = x; p.y = y;
			const list = [...T.values()];
			const index = Math.max(0, list.findIndex((q) => q.id === pointer));
			let code = action;
			if (list.length > 1 && action === 0) code = 5 | (index << 8);       // ACTION_POINTER_DOWN
			else if (list.length > 1 && action === 1) code = 6 | (index << 8);  // ACTION_POINTER_UP
			queue.events.push({ type: AINPUT_EVENT_TYPE_MOTION, source: AINPUT_SOURCE_TOUCHSCREEN, action: code, pointers: list.map((q) => ({ ...q })), down: list[0] ? list[0].down : t, time: t });
			if (action === 1) T.delete(pointer);
		},
		// key: event 1 = down, 0 = up (as the Fusion games' glue passes it)
		key(code, event, ch, source = AINPUT_SOURCE_KEYBOARD) {
			const t = now();
			queue.events.push({ type: AINPUT_EVENT_TYPE_KEY, source, action: event ? 0 : 1, code, down: t, time: t });
		},
		// keyboard steering (go-input.js): arrows / A D as a smoothed tilt + gamepad DPAD keys; main.js calls it
		attachInput(target, canvas) { return installGoInput(game, { target, canvas }); },
		// pause / resume: a pair not yet posted cancels out (a page that flickers hidden / shown queues no backlog)
		pause() { if (created) flip('onPause', 'onResume'); },
		resume() { if (created) flip('onResume', 'onPause'); },
		mix: (frames) => sl.mix(frames),
	};
	// eglSwapBuffers (the GL layer's) ends the app thread's slice: the page frame is done
	{
		const p = emu.cstr('eglSwapBuffers'), i = M._emu_hle_find(p); emu.free(p);
		const prev = i >= 0 && emu.js[i] ? emu.js[i].fn : null;
		emu.register('eglSwapBuffers', (a) => { if (prev) prev(a); else a.ret(1); swapped = true; if (canPark(a)) yieldCpu(a); });
	}
	return game;
}

// ---------------------------------------------------------------- OpenSL ES
// Objects are guest structs whose first word points at a table of stand-in addresses (SLObjectItf etc.).
// Buffer-queue players' PCM is mixed into one output that the page pulls (game.mix -> AudioPump);
// when a queued buffer has been played, the player's callback runs (on the page's thread, as
// OpenSL's own audio thread would), and the game queues the next one.
function installOpenSL(emu, reg, host, getGame) {
	const R_OK = 0, R_FEATURE_UNSUPPORTED = 12;
	const iids = {};
	const NAMES = ['SL_IID_ENGINE', 'SL_IID_PLAY', 'SL_IID_ANDROIDSIMPLEBUFFERQUEUE', 'SL_IID_BUFFERQUEUE', 'SL_IID_VOLUME', 'SL_IID_SEEK', 'SL_IID_PLAYBACKRATE',
		'SL_IID_OUTPUTMIX', 'SL_IID_ENVIRONMENTALREVERB', 'SL_IID_EFFECTSEND', 'SL_IID_PREFETCHSTATUS', 'SL_IID_ANDROIDCONFIGURATION', 'SL_IID_METADATAEXTRACTION', 'SL_IID_MUTESOLO'];
	NAMES.forEach((n, i) => {
		const guid = emu.malloc(16);
		for (let k = 0; k < 16; k++) emu.u8[guid + k] = (i * 37 + k * 11 + 0x5A) & 255;
		emu.wr32(guid, 0x51000000 + i);
		const ref = emu.malloc(4); emu.wr32(ref, guid);
		const p = emu.cstr(n); emu.M._emu_register_data(p, ref); emu.free(p);
		iids[guid] = n;
	});
	const objs = new Map(); // object or interface pointer -> record
	const vt = (names) => {
		const t = emu.malloc(4 * names.length);
		names.forEach((n, i) => emu.wr32(t + 4 * i, emu.addr(idx[n])));
		return t;
	};
	const idx = {};
	const fns = {};
	const def = (name, fn) => { fns[name] = fn; };
	const make = (vtable, rec) => { const p = emu.malloc(8); emu.wr32(p, vtable); objs.set(p, rec); rec.p = p; return p; };
	const players = [];
	const out = { rate: 0, channels: 2, started: false, frameCount: 4096, volume: 1 };

	// SLObjectItf: Realize, Resume, GetState, GetInterface, RegisterCallback, AbortAsyncOperation, Destroy, SetPriority, GetPriority, SetLossOfControlInterfaces
	const OBJ = ['Realize', 'Resume', 'GetState', 'GetInterface', 'RegisterCallback', 'AbortAsyncOperation', 'Destroy', 'SetPriority', 'GetPriority', 'SetLossOfControlInterfaces'].map((n) => 'slObj_' + n);
	def('slObj_Realize', (a) => { const o = objs.get(a.u(0)); if (o) o.state = 2; a.ret(R_OK); });
	def('slObj_Resume', (a) => a.ret(R_OK));
	def('slObj_GetState', (a) => { const o = objs.get(a.u(0)); emu.wr32(a.u(1), o ? o.state || 2 : 2); a.ret(R_OK); });
	def('slObj_GetInterface', (a) => {
		const o = objs.get(a.u(0)); const name = iids[emu.rd32(a.u(1))] || iids[a.u(1)];
		const itf = o && o.itf && name && o.itf(name);
		if (!itf) { emu.wr32(a.u(2), 0); a.ret(R_FEATURE_UNSUPPORTED); return; }
		emu.wr32(a.u(2), itf); a.ret(R_OK);
	});
	def('slObj_RegisterCallback', (a) => a.ret(R_OK));
	def('slObj_AbortAsyncOperation', () => {});
	def('slObj_Destroy', (a) => { const o = objs.get(a.u(0)); if (o && o.player) { o.player.dead = true; const i = players.indexOf(o.player); if (i >= 0) players.splice(i, 1); } });
	def('slObj_SetPriority', (a) => a.ret(R_OK)); def('slObj_GetPriority', (a) => a.ret(R_OK)); def('slObj_SetLossOfControlInterfaces', (a) => a.ret(R_OK));

	// SLEngineItf
	const ENG = ['CreateLEDDevice', 'CreateVibraDevice', 'CreateAudioPlayer', 'CreateAudioRecorder', 'CreateMidiPlayer', 'CreateListener', 'Create3DGroup', 'CreateOutputMix',
		'CreateMetadataExtractor', 'CreateExtensionObject', 'QueryNumSupportedInterfaces', 'QuerySupportedInterfaces', 'QueryNumSupportedExtensions', 'QuerySupportedExtension', 'IsExtensionSupported'].map((n) => 'slEng_' + n);
	for (const n of ENG) def(n, (a) => a.ret(R_FEATURE_UNSUPPORTED));
	def('slEng_QueryNumSupportedExtensions', (a) => { if (a.u(1)) emu.wr32(a.u(1), 0); a.ret(R_OK); });
	def('slEng_CreateOutputMix', (a) => {
		const rec = { state: 1, itf: (n) => (n === 'SL_IID_OUTPUTMIX' ? rec.p : 0) };
		emu.wr32(a.u(1), make(tables.obj, rec)); a.ret(R_OK);
	});
	// (self, pPlayer, pAudioSrc, pAudioSnk, numInterfaces, pInterfaceIds, pInterfaceRequired)
	def('slEng_CreateAudioPlayer', (a) => {
		const src = a.u(2), loc = emu.rd32(src), fmt = emu.rd32(src + 4);
		const locType = emu.rd32(loc) >>> 0;
		const player = { state: 1, play: 1, queue: [], cb: 0, ctx: 0, volume: 1, mute: false, rate: 44100, channels: 2, bits: 16, kind: locType, pos: 0, dead: false, played: 0 };
		if (fmt && emu.rd32(fmt) === 2) { // SL_DATAFORMAT_PCM
			player.channels = emu.rd32(fmt + 4); player.rate = emu.rd32(fmt + 8) / 1000; player.bits = emu.rd32(fmt + 12);
		}
		const isQueue = locType === 0x800007BD || locType === 6;
		if (!isQueue) emu.log(`[go] OpenSL: audio player with data locator 0x${locType.toString(16)} (not a buffer queue): silent`);
		const rec = { state: 1, player };
		rec.itf = (n) => {
			if (n === 'SL_IID_PLAY') return rec.playItf ||= make(tables.play, { player });
			if ((n === 'SL_IID_ANDROIDSIMPLEBUFFERQUEUE' || n === 'SL_IID_BUFFERQUEUE') && isQueue) return rec.bqItf ||= make(tables.bq, { player });
			if (n === 'SL_IID_VOLUME') return rec.volItf ||= make(tables.vol, { player });
			if (n === 'SL_IID_SEEK') return rec.seekItf ||= make(tables.seek, { player });
			if (n === 'SL_IID_PLAYBACKRATE') return rec.rateItf ||= make(tables.rate, { player });
			return 0;
		};
		emu.wr32(a.u(1), make(tables.obj, rec));
		if (isQueue) players.push(player);
		a.ret(R_OK);
	});
	// SLEngine object
	def('slCreateEngine', (a) => {
		const rec = { state: 1, itf: (n) => (n === 'SL_IID_ENGINE' ? (rec.eng ||= make(tables.eng, {})) : 0) };
		emu.wr32(a.u(0), make(tables.obj, rec)); a.ret(R_OK);
	});

	// SLPlayItf
	const PLAY = ['SetPlayState', 'GetPlayState', 'GetDuration', 'GetPosition', 'RegisterCallback', 'SetCallbackEventsMask', 'GetCallbackEventsMask', 'SetMarkerPosition', 'ClearMarkerPosition', 'GetMarkerPosition', 'SetPositionUpdatePeriod', 'GetPositionUpdatePeriod'].map((n) => 'slPlay_' + n);
	const P = (a) => (objs.get(a.u(0)) || {}).player || {};
	for (const n of PLAY) def(n, (a) => a.ret(R_OK));
	def('slPlay_SetPlayState', (a) => {
		const p = P(a); p.play = a.u(1); // 1 stopped, 2 paused, 3 playing
		if (p.play === 1) { p.queue.length = 0; p.pos = 0; }
		if (p.play === 3 && !out.started && p.kind !== undefined && players.includes(p)) startOutput(p);
		a.ret(R_OK);
	});
	def('slPlay_GetPlayState', (a) => { emu.wr32(a.u(1), P(a).play || 1); a.ret(R_OK); });
	def('slPlay_GetDuration', (a) => { emu.wr32(a.u(1), 0xFFFFFFFF); a.ret(R_OK); });
	def('slPlay_GetPosition', (a) => { const p = P(a); emu.wr32(a.u(1), Math.floor((p.played || 0) * 1000 / (p.rate || 44100))); a.ret(R_OK); });
	// SLAndroidSimpleBufferQueueItf: Enqueue, Clear, GetState, RegisterCallback
	const BQ = ['Enqueue', 'Clear', 'GetState', 'RegisterCallback'].map((n) => 'slBq_' + n);
	def('slBq_Enqueue', (a) => { const p = P(a); p.queue.push({ ptr: a.u(1), size: a.u(2) }); a.ret(R_OK); });
	def('slBq_Clear', (a) => { const p = P(a); p.queue.length = 0; p.pos = 0; a.ret(R_OK); });
	def('slBq_GetState', (a) => { const p = P(a); emu.wr32(a.u(1), p.queue.length); emu.wr32(a.u(1) + 4, p.played || 0); a.ret(R_OK); });
	def('slBq_RegisterCallback', (a) => { const p = P(a); p.cb = a.u(1); p.ctx = a.u(2); p.bq = a.u(0); a.ret(R_OK); });
	// SLVolumeItf
	const VOL = ['SetVolumeLevel', 'GetVolumeLevel', 'GetMaxVolumeLevel', 'SetMute', 'GetMute', 'EnableStereoPosition', 'IsEnabledStereoPosition', 'SetStereoPosition', 'GetStereoPosition'].map((n) => 'slVol_' + n);
	for (const n of VOL) def(n, (a) => a.ret(R_OK));
	def('slVol_SetVolumeLevel', (a) => { const mb = (a.u(1) << 16) >> 16; P(a).volume = mb <= -9600 ? 0 : Math.pow(10, mb / 2000); a.ret(R_OK); });
	def('slVol_GetVolumeLevel', (a) => { const v = P(a).volume ?? 1; const mb = v <= 0 ? -32768 : Math.round(2000 * Math.log10(v)); emu.u8[a.u(1)] = mb & 255; emu.u8[a.u(1) + 1] = (mb >> 8) & 255; a.ret(R_OK); });
	def('slVol_GetMaxVolumeLevel', (a) => { emu.u8[a.u(1)] = 0; emu.u8[a.u(1) + 1] = 0; a.ret(R_OK); });
	def('slVol_SetMute', (a) => { P(a).mute = !!a.u(1); a.ret(R_OK); });
	def('slVol_GetMute', (a) => { emu.wr32(a.u(1), P(a).mute ? 1 : 0); a.ret(R_OK); });
	// SLSeekItf / SLPlaybackRateItf: accepted, nothing to do for buffer queues
	const SEEK = ['SetPosition', 'SetLoop', 'GetLoop'].map((n) => 'slSeek_' + n);
	for (const n of SEEK) def(n, (a) => a.ret(R_OK));
	const RATE = ['SetRate', 'GetRate', 'SetPropertyConstraints', 'GetProperties', 'GetCapabilitiesOfRate', 'GetRateRange'].map((n) => 'slRate_' + n);
	for (const n of RATE) def(n, (a) => a.ret(R_OK));
	def('slRate_GetRate', (a) => { emu.u8[a.u(1)] = 1000 & 255; emu.u8[a.u(1) + 1] = 1000 >> 8; a.ret(R_OK); });

	for (const [n, fn] of Object.entries(fns)) idx[n] = emu.register(n, fn);
	const tables = { obj: vt(OBJ), eng: vt(ENG), play: vt(PLAY), bq: vt(BQ), vol: vt(VOL), seek: vt(SEEK), rate: vt(RATE) };
	reg({ slCreateEngine: fns.slCreateEngine });

	function startOutput(p) {
		out.rate = p.rate; out.channels = Math.min(2, p.channels || 2); out.started = true;
		out.frameCount = Math.max(1024, Math.round(out.rate / 10));
		const g = getGame();
		g.output = out;
		if (host.audio) host.audio.start(out);
	}
	// mix `frames` output frames from every playing buffer queue; finished buffers call back into the game
	let mixBuf = new Int16Array(0), acc = new Float32Array(0);
	// the page's AudioPump pulls through game.mix; tick() only fills in when nobody has pulled lately
	let lastPull = 0;
	function pull(frames) { lastPull = globalThis.performance ? performance.now() : Date.now(); return mix(frames); }
	function mix(frames) {
		const ch = out.channels;
		const n = frames * ch;
		if (mixBuf.length < n) { mixBuf = new Int16Array(n); acc = new Float32Array(n); }
		acc.fill(0, 0, n);
		let buf = emu.u8.buffer, H16 = new Int16Array(buf);
		for (const p of players.slice()) {
			if (p.play !== 3 || p.dead) continue;
			const pch = p.channels || 2, step = (p.rate || out.rate) / out.rate, vol = p.mute ? 0 : p.volume ?? 1;
			let f = 0, guard = 0;
			while (f < frames && p.queue.length && p.play === 3 && !p.dead && ++guard < 64) {
				const b = p.queue[0];
				const total = Math.floor(b.size / (2 * pch));
				if (total <= 0) {
					p.queue.shift(); p.pos = 0; p.played++;
					if (p.cb) { try { emu.call(p.cb, [p.bq, p.ctx]); } catch (e) { emu.log('[go] OpenSL callback failed: ' + e.message); p.cb = 0; } }
					if (emu.u8.buffer !== buf) { buf = emu.u8.buffer; H16 = new Int16Array(buf); }
					continue;
				}
				const base = b.ptr >>> 1;
				if (base + total * pch <= H16.length) {
					while (f < frames && p.pos < total) {
						const i = Math.floor(p.pos) * pch;
						for (let c = 0; c < ch; c++) acc[f * ch + c] += H16[base + i + Math.min(c, pch - 1)] * vol;
						p.pos += step; f++;
					}
				} else {
					p.pos = total;
				}
				if (p.pos >= total) {
					p.queue.shift(); p.pos -= total; p.played++;
					if (p.cb) { try { emu.call(p.cb, [p.bq, p.ctx]); } catch (e) { emu.log('[go] OpenSL callback failed: ' + e.message); p.cb = 0; } }
					if (emu.u8.buffer !== buf) { buf = emu.u8.buffer; H16 = new Int16Array(buf); }
				}
			}
		}
		for (let i = 0; i < n; i++) { const v = acc[i]; mixBuf[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v; }
		return mixBuf.subarray(0, n);
	}
	// without a page audio pump (Node, or before the page starts sound): keep the queues moving in real time
	let lastTick = 0;
	function tick() {
		const t = globalThis.performance ? performance.now() : Date.now();
		if (!out.started || t - lastPull < 500) { lastTick = 0; return; }
		if (!lastTick) { lastTick = t; return; }
		const frames = Math.min(Math.floor((t - lastTick) * out.rate / 1000), out.rate);
		if (frames > 0) { lastTick += frames * 1000 / out.rate; mix(frames); }
	}
	return { mix: pull, tick, players, out };
}
