// Pull-model audio, as the games' Java AudioOutput did it on Android: the page asks the game's
// own mixer for small chunks and keeps a short queue playing in an AudioWorklet.
export const WORKLET = `
class ABOut extends AudioWorkletProcessor {
	constructor() {
		super();
		this.q = []; this.off = 0; this.played = 0; this.blocks = 0; this.ratio = 1; this.frac = 0; this.last = 0;
		this.port.onmessage = (e) => { if (e.data.ratio) this.ratio = e.data.ratio; if (e.data.pcm) this.q.push(e.data.pcm); if (e.data.flush) { this.q = []; this.off = 0; } };
	}
	next() {
		while (this.q.length && this.off >= this.q[0].length) { this.q.shift(); this.off = 0; }
		if (!this.q.length) return null;
		this.played++;
		return this.q[0][this.off++];
	}
	process(inputs, outputs) {
		const out = outputs[0][0];
		for (let i = 0; i < out.length; i++) {
			// step through the source at its own rate (linear interpolation when rates differ)
			this.frac += this.ratio;
			while (this.frac >= 1) { this.frac -= 1; const v = this.next(); this.prev = this.last; this.last = v === null ? 0 : v; }
			out[i] = this.ratio === 1 ? this.last : (this.prev || 0) + ((this.last - (this.prev || 0)) * this.frac);
		}
		for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
		if (++this.blocks % 4 === 0) this.port.postMessage({ played: this.played });
		return true;
	}
}
registerProcessor('ab-out', ABOut);
`;

export class AudioPump {
	// mix(frames) -> Int16Array | null (mono or interleaved stereo; stereo is mixed down)
	constructor({ mix, rate, channels = 1, chunk = 512, ahead = 2048, muted = false }) {
		this.mix = mix; this.rate = rate; this.channels = channels; this.chunk = chunk; this.ahead = ahead;
		this.written = 0; this.played = 0; this.ready = false; this.running = false;
		this.muted = muted; this.volume = 1;
		this.stats = { mixMs: 0, chunks: 0 };
	}
	async start() {
		if (this.ctx) return;
		let ctx;
		try { ctx = new AudioContext({ sampleRate: this.rate, latencyHint: 'interactive' }); } catch { ctx = new AudioContext({ latencyHint: 'interactive' }); }
		this.ctx = ctx;
		const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
		await ctx.audioWorklet.addModule(url);
		URL.revokeObjectURL(url);
		this.node = new AudioWorkletNode(ctx, 'ab-out', { numberOfInputs: 0, outputChannelCount: [2] });
		this.node.port.postMessage({ ratio: this.rate / ctx.sampleRate });
		this.node.port.onmessage = (e) => { if (e.data.played !== undefined) this.played = e.data.played; };
		this.gain = ctx.createGain();
		this.gain.gain.value = this.muted ? 0 : this.volume;
		this.node.connect(this.gain).connect(ctx.destination);
		this.ready = true; this.running = true;
		this.timer = setInterval(() => this.pump(), 25);
	}
	// browsers start audio only after a click or key press
	resumeOnGesture(target = window) {
		const go = () => { this.start().then(() => this.ctx.resume()); };
		for (const ev of ['pointerdown', 'keydown', 'touchend']) target.addEventListener(ev, go, { capture: true });
	}
	setVolume(v) { this.volume = v; if (this.gain) this.gain.gain.value = this.muted ? 0 : v; }
	setMuted(m) { this.muted = m; this.setVolume(this.volume); }
	pause() { this.running = false; if (this.ctx) this.ctx.suspend(); }
	resume() { this.running = true; if (this.ctx) this.ctx.resume(); }
	stop() { clearInterval(this.timer); if (this.ctx) this.ctx.close(); this.ctx = null; this.ready = false; }
	// keep `ahead` frames queued; called from the frame loop and a timer
	pump() {
		if (!this.ready || !this.running || this.ctx.state !== 'running') return;
		let guard = 16;
		while (this.written - this.played < this.ahead && guard-- > 0) {
			const t = performance.now();
			const pcm = this.mix(this.chunk);
			this.stats.mixMs += performance.now() - t; this.stats.chunks++;
			if (!pcm) return;
			const n = this.channels === 2 ? pcm.length >> 1 : pcm.length;
			const f = new Float32Array(n);
			if (this.channels === 2) for (let i = 0; i < n; i++) f[i] = (pcm[2 * i] + pcm[2 * i + 1]) / 65536;
			else for (let i = 0; i < n; i++) f[i] = pcm[i] / 32768;
			this.node.port.postMessage({ pcm: f }, [f.buffer]);
			this.written += n;
		}
	}
}
