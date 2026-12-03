// Angry Birds (Classic): the game's Java glue (com.rovio.ka3d, com.rovio.angrybirds) translated to JS.
// Ads, analytics and the web view report "unavailable" by doing nothing.
import { JNI, JObject } from './jni.js';

export const CLASSIC = {
	id: 'classic',
	lib: 'lib/armeabi-v7a/libangrybirds.so',
	pkg: 'com.rovio.angrybirds',
	filesDir: '/data/data/com.rovio.angrybirds/files',
	prefix: 'Java_com_rovio_ka3d_MyRenderer_',
};

// host = { readAsset(name) -> Uint8Array|null, unzipFirst(bytes) -> Uint8Array|null,
//          audio: { start(out), stop(out), volume(out, v) }, openURL(url), androidId, locale }
export function installClassic(emu, jni, host) {
	jni.locale = host.locale || 'en_US';
	const app = new JObject(jni.defineClass('com/rovio/ka3d/App', {
		statics: { 'getInstance()Lcom/rovio/ka3d/App;': () => app },
		methods: { runOnGLThread: () => {}, finish: () => { host.onExit && host.onExit(); } },
	}));

	const androidId = host.androidId || '';
	const rendererCls = jni.defineClass('com/rovio/ka3d/MyRenderer', {
		methods: {
			// MyRenderer.readFile: try "<name>.zip" (a zip holding one entry), then the plain file
			'readFile(Ljava/lang/String;)[B': (self, filename) => {
				const zname = filename.endsWith('.zip') ? filename : filename + '.zip';
				const z = host.readAsset(zname);
				if (z) { const d = host.unzipFirst(z); if (d) return jni.byteArray(d); }
				const raw = host.readAsset(filename);
				return raw ? jni.byteArray(raw) : null;
			},
			openURL: (self, url) => { host.openURL && host.openURL(url); },
			'isSilentProfile()Z': () => false,
			showAlert: (self, dialog, listener, type, title, message, b1, b2, b3) => {
				emu.log(`[alert] ${title}: ${message} [${[b1, b2, b3].filter(Boolean).join(' / ')}]`);
			},
			'getUniqueId()Ljava/lang/String;': () => androidId,
			'getUniqueIdHash()Ljava/lang/String;': () => (androidId.length === 0 ? 'empty' : host.hmacId ? host.hmacId(androidId) : 'null'),
		},
	});
	const renderer = new JObject(rendererCls);

	// AudioOutput(long nativeHandle, int rate, int channels, int bits, int bufferSize)
	jni.defineClass('com/rovio/ka3d/AudioOutput', {
		ctor: (self, handle, rate, channels, bits, bufsize) => {
			const frameSize = (bits / 8) * channels;
			Object.assign(self, { handle, rate, channels, bits, bufsize, frameSize, frameCount: bufsize / frameSize, volume: 1, playing: false });
			self.data = jni.byteArray(new Uint8Array(bufsize));
			self.data.pinned = true; // the mixer's buffer lives as long as the output
			game.output = self;
		},
		methods: {
			'startOutput()V': (self) => { self.playing = true; host.audio && host.audio.start(self); },
			'stopOutput()V': (self) => { self.playing = false; host.audio && host.audio.stop(self); },
			setMasterVolume: (self, v) => { self.volume = v; host.audio && host.audio.volume && host.audio.volume(self, v); },
		},
	});

	const none = { ctor: () => {}, methods: {}, statics: {} };
	jni.defineClass('com/flurry/android/FlurryAgent', { statics: { onEvent: () => {}, onStartSession: () => {}, onEndSession: () => {}, setReportLocation: () => {}, setContinueSessionMillis: () => {} } });
	jni.defineClass('com/rovio/angrybirds/AdViewWrapper', { ...none, methods: { show: () => {}, hide: () => {}, setVisible: () => {}, requestAd: () => {} } });
	jni.defineClass('com/rovio/angrybirds/InterstitialAdWrapper', { ...none, methods: { show: () => {}, requestAd: () => {} } });
	jni.defineClass('com/rovio/ka3d/WebViewWrapper', { ...none, methods: { loadUrl: () => {}, reload: () => {}, setVisible: () => {}, close: () => {} } });

	const N = (name, ...args) => jni.native(CLASSIC.prefix + name, renderer, ...args);
	const game = {
		app, renderer,
		init: (w, h) => N('nativeInit', w, h, CLASSIC.filesDir) & 0xFF,
		resize: (w, h) => N('nativeResize', w, h) & 0xFF,
		update: () => N('nativeUpdate') & 0xFF,
		// action: 0 down, 1 up, 2 move (Android MotionEvent codes)
		input: (action, x, y, pointer = 0) => N('nativeInput', action, { f32: x }, { f32: y }, pointer),
		key: (code, action) => N('nativeKeyInput', code, action),
		pause: () => N('nativePause'),
		resume: () => N('nativeResume'),
		// AudioOutput.nativeMixData(long handle, byte[] buffer, int size): fills `frames` frames and
		// returns them as 16-bit PCM (a view into guest memory, valid until the next call)
		mix(frames) {
			const out = game.output;
			if (!out) return null;
			const size = Math.min(frames * out.frameSize, out.bufsize);
			jni.native('Java_com_rovio_ka3d_AudioOutput_nativeMixData', out, { i64: out.handle }, out.data, size);
			return new Int16Array(emu.u8.buffer, out.data.ptr, size >> 1);
		},
		output: null,
	};
	return game;
}
