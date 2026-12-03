// The game's sound output: plays the ring of stereo samples the game's audio thread
// (web/crates/horizon-web/src/audio.rs) keeps filled in the shared wasm memory.
// page.js sends the memory's buffer and where the ring and its two frame counters are.
// A ring that has run dry plays silence until the game catches up.
class HorizonAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ring = null;
    this.port.onmessage = (e) => {
      const m = e.data;
      // Views made on this buffer stay good when the memory grows: the ring never moves.
      this.ring = new Float32Array(m.buffer, m.ring, m.frames * 2);
      this.words = new Uint32Array(m.buffer);
      this.read = m.read >>> 2;
      this.write = m.write >>> 2;
      this.mask = m.frames - 1;
    };
  }

  process(_inputs, outputs) {
    const ring = this.ring;
    const out = outputs[0];
    if (!ring || !out || !out.length) return true;
    const left = out[0];
    const right = out.length > 1 ? out[1] : null;
    const r = Atomics.load(this.words, this.read);
    const ready = (Atomics.load(this.words, this.write) - r) >>> 0;
    // (more than a whole ring ready cannot be: a game that stopped mid-write; play nothing)
    const n = ready > this.mask + 1 ? 0 : Math.min(ready, left.length);
    let at = (r & this.mask) * 2;
    for (let i = 0; i < n; i++) {
      if (right) {
        left[i] = ring[at];
        right[i] = ring[at + 1];
      } else {
        left[i] = (ring[at] + ring[at + 1]) * 0.5;
      }
      at += 2;
      if (at === ring.length) at = 0;
    }
    Atomics.store(this.words, this.read, (r + n) >>> 0);
    return true;
  }
}

registerProcessor("horizon-audio", HorizonAudio);
