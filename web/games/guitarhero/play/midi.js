// A MIDI keyboard for Pro Keys, through the browser's Web MIDI. The game polls
// this every frame (yargmidi.jslib) and turns it into a Pro Keys keyboard.
// It's only asked for when the player turned it on in the launcher's Songs
// window, so nobody else gets a permission prompt.

const MAX_WAITING = 512;

export const midiKey = (account) => "mcweb-guitarhero-midi-" + account;

export function startMidi(access) {
	const queue = [];
	const state = { connected: false, queue };
	const heard = (event) => {
		const [status, a = 0, b = 0] = event.data;
		const kind = status & 0xf0;
		// notes on and off, and controllers (the pedals and the mod wheel)
		if (kind !== 0x80 && kind !== 0x90 && kind !== 0xb0) return;
		if (queue.length >= MAX_WAITING) queue.shift();
		queue.push({ message: (kind << 16) | (a << 8) | b, at: event.timeStamp || performance.now() });
	};
	const listen = () => {
		let any = false;
		for (const input of access.inputs.values()) {
			if (input.state === "disconnected") continue;
			any = true;
			input.onmidimessage = heard;
		}
		state.connected = any;
	};
	access.onstatechange = listen;
	listen();
	return state;
}
