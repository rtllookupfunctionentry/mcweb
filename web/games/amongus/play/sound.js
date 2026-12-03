// The game's sounds (the pack's sounds/*.ogg, by clip name) through Web
// Audio: one-shots, loops, a pitch, and sounds out on the ship that are
// quieter the further away they are (SoundManager.PlayDynamicSound's
// distance falloff). Sound effects and music each have their own volume
// (the settings' SFX and Music sliders), kept in this browser. Browsers start
// audio only after a click or key, so the context wakes on the first one.
const FAR = 8; // world units: past this a sound on the ship isn't heard
const SAVED = "amongus.volume";

export class Sounds {
	constructor(A) {
		this.A = A;
		this.ctx = null;
		this.master = null;
		this.buffers = new Map(); // clip -> Promise<AudioBuffer | null>
		this.playing = new Map(); // clip -> Set of handles
		this.listener = [0, 0];
		this.volume = 1;
		this.levels = { sfx: 1, music: 1 };
		this.buses = {};
		try { Object.assign(this.levels, JSON.parse(localStorage.getItem(SAVED) || "{}")); } catch { }
		const wake = () => this.context()?.resume?.();
		for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, wake, { capture: true });
	}

	context() {
		if (this.ctx) return this.ctx;
		const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
		if (!AC) return null;
		this.ctx = new AC();
		this.master = this.ctx.createGain();
		this.master.gain.value = this.volume;
		this.master.connect(this.ctx.destination);
		for (const k of ["sfx", "music"]) {
			const g = this.buses[k] = this.ctx.createGain();
			g.gain.value = this.levels[k];
			g.connect(this.master);
		}
		return this.ctx;
	}

	buffer(key) {
		if (!this.buffers.has(key)) {
			const file = this.A.manifest.sounds?.[key];
			this.buffers.set(key, !file ? Promise.resolve(null) : fetch(this.A.url(file)).then((r) => r.arrayBuffer()).then((b) => this.context()?.decodeAudioData(b)).catch((e) => { console.warn("sound", key, e); return null; }));
		}
		return this.buffers.get(key);
	}

	// Starts loading every clip (so the first plays aren't late), but not
	// the streamed ones.
	preload(skip = []) { for (const key of Object.keys(this.A.manifest.sounds || {})) if (!skip.includes(key)) this.buffer(key); }

	// A long piece of music played as it loads rather than decoded whole
	// (the lobby's four-minute theme would be about 100 MB decoded). Returns
	// a handle like play's, and ended once it has finished.
	stream(key, { volume = 1, loop = false, music = true } = {}) {
		const ctx = this.context(), file = this.A.manifest.sounds?.[key];
		if (!ctx || !file) return null;
		const el = new Audio(this.A.url(file));
		el.loop = loop;
		const src = ctx.createMediaElementSource(el), gain = ctx.createGain();
		gain.gain.value = volume;
		src.connect(gain);
		gain.connect(this.buses[music ? "music" : "sfx"]);
		const set = this.playing.get(key) || this.playing.set(key, new Set()).get(key);
		let stopped = false;
		const handle = {
			get volume() { return gain.gain.value; },
			set volume(v) { gain.gain.value = Math.max(0, Math.min(1, v)); },
			get ended() { return el.ended; },
			get paused() { return el.paused; },
			stop: () => {
				stopped = true;
				set.delete(handle);
				el.pause();
				el.removeAttribute("src");
				el.load();
				src.disconnect();
				gain.disconnect();
			},
		};
		set.add(handle);
		// Not allowed before the page has had a click or key: then on the next one.
		el.play().catch((e) => {
			if (e.name !== "NotAllowedError") return console.warn("sound", key, e);
			const retry = () => { if (!stopped) el.play().catch(() => { }); };
			for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, retry, { capture: true, once: true });
		});
		return handle;
	}

	// opts: loop, volume (0..1), pitch (playback rate), at ([x, y] on the
	// ship), far (how far off it's still heard) and music (on the music
	// slider, not the SFX one). Returns a handle: { volume (settable), stop() }.
	play(key, { loop = false, volume = 1, pitch = 1, at = null, far = FAR, music = false } = {}) {
		const ctx = this.context();
		if (!key || !ctx) return null;
		const gain = ctx.createGain();
		const fall = at ? Math.max(0, 1 - Math.hypot(at[0] - this.listener[0], at[1] - this.listener[1]) / far) : 1;
		if (fall <= 0) return null; // out of earshot
		gain.gain.value = volume * fall;
		gain.connect(this.buses[music ? "music" : "sfx"]);
		let src = null, stopped = false;
		const set = this.playing.get(key) || this.playing.set(key, new Set()).get(key);
		const handle = {
			get volume() { return gain.gain.value; },
			set volume(v) { gain.gain.value = Math.max(0, Math.min(1, v)) * fall; },
			stop: () => {
				stopped = true;
				set.delete(handle);
				try { src?.stop(); } catch { }
				gain.disconnect();
			},
		};
		set.add(handle);
		this.buffer(key).then((buf) => {
			if (stopped || !buf) { if (!buf) set.delete(handle); return; }
			src = ctx.createBufferSource();
			src.buffer = buf;
			src.loop = loop;
			src.playbackRate.value = pitch;
			src.connect(gain);
			src.onended = () => { if (!loop) handle.stop(); };
			src.start();
		});
		return handle;
	}

	// Stops every playing copy of a clip.
	stop(key) { for (const h of [...(this.playing.get(key) || [])]) h.stop(); }

	stopAll() { for (const key of [...this.playing.keys()]) this.stop(key); }

	// The SFX or Music slider (0..1).
	level(kind, v) {
		this.levels[kind] = Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
		if (this.buses[kind]) this.buses[kind].gain.value = this.levels[kind];
		try { localStorage.setItem(SAVED, JSON.stringify(this.levels)); } catch { }
	}

	setVolume(v) {
		this.volume = v;
		if (this.master) this.master.gain.value = v;
	}
}
