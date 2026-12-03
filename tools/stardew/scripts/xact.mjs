// Reads the parts of Stardew Valley's XACT files (FarmerSounds.xgs, Sound Bank.xsb)
// that say which wave bank entries belong to which sound category, following the
// layout the game's own engine reads (its SoundBank, XactSoundBankSound, XactClip
// and AudioEngine classes).
import fs from "node:fs";

function strings(buf, at, count) {
	const out = [];
	for (let i = 0; i < count; i++) {
		const end = buf.indexOf(0, at);
		out.push(buf.toString("utf8", at, end));
		at = end + 1;
	}
	return out;
}

// Category names in index order.
export function readCategories(xgs) {
	if (xgs.readUInt32LE(0) !== 0x46534758) throw new Error("FarmerSounds.xgs: not an XACT settings file");
	const count = xgs.readUInt16LE(19);
	const names = xgs.readUInt32LE(57);
	return strings(xgs, names, count);
}

// Every cue with the sounds it can play: { name, sounds: [{ category, waves: [[bank, track], ...] }] }.
export function readCues(xsb) {
	if (xsb.readUInt32LE(0) !== 0x4b424453) throw new Error("Sound Bank.xsb: not an XACT sound bank");
	const simple = xsb.readUInt16LE(19), complex = xsb.readUInt16LE(21);
	const banks = xsb.readUInt8(27), nameBytes = xsb.readUInt16LE(30);
	const simpleAt = xsb.readUInt32LE(34), complexAt = xsb.readUInt32LE(38), namesAt = xsb.readUInt32LE(42);
	const banksAt = xsb.readUInt32LE(58);
	const bankNames = [];
	for (let i = 0; i < banks; i++) bankNames.push(xsb.toString("utf8", banksAt + i * 64, banksAt + i * 64 + 64).replace(/\0+$/, ""));
	const names = xsb.toString("utf8", namesAt, namesAt + nameBytes).split("\0");

	const sound = (at) => {
		const flags = xsb.readUInt8(at);
		const isComplex = (flags & 1) !== 0, hasRpc = (flags & 0xe) !== 0, hasDsp = (flags & 0x10) !== 0;
		const category = xsb.readUInt16LE(at + 1);
		let p = at + 9;
		const waves = [];
		let clips = 0;
		if (isComplex) clips = xsb.readUInt8(p++);
		else { waves.push([xsb.readUInt8(p + 2), xsb.readUInt16LE(p)]); p += 3; }
		if (hasRpc) p += xsb.readUInt16LE(p);
		if (hasDsp) p += 7;
		for (let c = 0; c < clips; c++, p += 9) {
			let e = xsb.readUInt32LE(p + 1);
			const events = xsb.readUInt8(e++);
			for (let i = 0; i < events; i++) {
				const type = xsb.readUInt32LE(e) & 0x1f;
				e += 6;
				if (type === 1) { waves.push([xsb.readUInt8(e + 4), xsb.readUInt16LE(e + 2)]); e += 10; }
				else if (type === 4) { waves.push([xsb.readUInt8(e + 4), xsb.readUInt16LE(e + 2)]); e += 34; }
				else if (type === 3 || type === 6) {
					if (type === 6) e += 23; // pitch, volume and filter variation
					const count = xsb.readUInt16LE(e + 7);
					e += 15;
					for (let j = 0; j < count; j++, e += 5) waves.push([xsb.readUInt8(e + 2), xsb.readUInt16LE(e)]);
				} else if (type === 8) e += 16;
				else throw new Error(`Sound Bank.xsb: event type ${type} the game's engine doesn't read either`);
			}
		}
		return { category, waves };
	};

	const cues = [];
	for (let i = 0; i < simple; i++) cues.push({ name: names[i], sounds: [sound(xsb.readUInt32LE(simpleAt + i * 5 + 1))] });
	for (let k = 0; k < complex; k++) {
		const at = complexAt + k * 15;
		const flags = xsb.readUInt8(at), ptr = xsb.readUInt32LE(at + 1);
		const cue = { name: names[simple + k], sounds: [] };
		if ((flags >> 2) & 1) cue.sounds.push(sound(ptr));
		else {
			const count = xsb.readUInt16LE(ptr), kind = (xsb.readUInt16LE(ptr + 2) >>> 3) & 7;
			let p = ptr + 8;
			for (let l = 0; l < count; l++) {
				// Wave entries in a variation table have no sound of their own; the engine plays them in category 0.
				if (kind === 0) { cue.sounds.push({ category: 0, waves: [[xsb.readUInt8(p + 2), xsb.readUInt16LE(p)]] }); p += 5; }
				else if (kind === 4) { cue.sounds.push({ category: 0, waves: [[xsb.readUInt8(p + 2), xsb.readUInt16LE(p)]] }); p += 3; }
				else if (kind === 1) { cue.sounds.push(sound(xsb.readUInt32LE(p))); p += 6; }
				else if (kind === 3) { cue.sounds.push(sound(xsb.readUInt32LE(p))); p += 16; }
				else throw new Error(`Sound Bank.xsb: variation table type ${kind}`);
			}
		}
		cues.push(cue);
	}
	return { bankNames, cues };
}

// Entries of each wave bank that only Music-category sounds play: { "Wave Bank": Set<track>, ... }.
export function musicOnlyWaves(xgs, xsb) {
	const categories = readCategories(xgs);
	const music = categories.indexOf("Music");
	if (music < 0) throw new Error("FarmerSounds.xgs has no Music category");
	const { bankNames, cues } = readCues(xsb);
	const used = new Map(), other = new Set();
	for (const cue of cues) {
		for (const s of cue.sounds) {
			for (const [bank, track] of s.waves) {
				const key = `${bank}:${track}`;
				if (s.category === music) used.set(key, [bankNames[bank], track]);
				else other.add(key);
			}
		}
	}
	const out = {};
	for (const [key, [bank, track]] of used) if (!other.has(key)) (out[bank] ||= new Set()).add(track);
	return out;
}
