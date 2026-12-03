import { createHash } from "node:crypto";
import { airFileTag } from "./air-files.mjs";

const fromHex = (bytes) => Buffer.from(bytes.replaceAll(" ", ""), "hex");
const pad = (bytes, at, length, replacement) => {
	if (replacement.length > length) throw Error("Henry patch is longer than the original instructions");
	bytes.fill(2, at, at + length);
	Buffer.from(replacement).copy(bytes, at);
};

// Offsets refer to the validated original Main ABC. Keep every method length
// fixed so the ABC and all jump and exception offsets stay intact.
export function selectChapter(abc, chapter) {
	const trace = fromHex("5d 2b 2c 42 46 2b 01 29");
	const loadingLog = abc.indexOf(trace, 9840);
	const loadingLabel = abc.indexOf("loading ftc");
	if (loadingLog < 9840 || loadingLog >= 10501 || loadingLabel < 0) throw Error("Unrecognized Henry loading status");
	pad(abc, loadingLog, trace.length, []);
	abc.write("MCWEB READY", loadingLabel, "ascii");
	const needed = chapter === "menu" ? [] : chapter === "ftc" ? [0x2f] : [0x3c, 0x3d];
	for (const loader of [0x2f, 0x3c, 0x3d]) {
		const load = Buffer.from([0xd0, 0x66, loader, 0x62, 5, 0x5d, 0x38, 0x27, 0x5d, 0x39,
			0x66, 0x39, 0x66, 0x3a, 0x20, 0x4a, 0x38, 3, 0x46, 0x3b, 2, 0x29]);
		if (needed.includes(loader)) continue;
		const at = abc.indexOf(load, 9840);
		if (at < 9840 || at >= 10501) throw Error("Unrecognized Henry chapter loader");
		// The menu has no asynchronous loaders to call the completion handler.
		pad(abc, at, load.length, chapter === "menu" && loader === 0x3d ? fromHex("d0 20 46 33 01 29") : []);
	}

	const start = {
		menu: fromHex("5d 02 66 02 5d 43 4a 43 00 46 44 01 29"),
		ftc: fromHex("d0 27 46 21 01 29"),
		ctm: fromHex("d0 46 22 00 29"),
	}[chapter];
	const action = Buffer.concat([start, fromHex("5d 2b 2c 42 4f 2b 01")]);
	const callback = [0xd0, 0x30];
	for (const [i, loader] of needed.entries()) {
		callback.push(0xd0, 0x66, loader, 0x66, 0x42, 0x12, action.length + 9 * (needed.length - i - 1), 0, 0);
	}
	pad(abc, 10548, 65, [...callback, ...action, 0x47]);

	// The original chapter menu calls these methods only when the selected
	// chapter is unlocked. Route through the player before switching SWFs.
	for (const [name, at, length, stringId] of [["ftc", 13563, 129, 0x35], ["ctm", 13700, 114, 0x36]]) {
		if (name !== chapter) pad(abc, at, length, [0xd0, 0x30, 0x5d, 0x2b, 0x2c, stringId, 0x4f, 0x2b, 1, 0x47]);
	}
}

const FILES = Buffer.from("flash.filesystem");
const BROWSER_FILES = Buffer.from("mcweb.filesystem");
const SCENE_HASH = "81090700f551be8233bfb51254f5f94846b01c62d22331f5cdafb31b56e10b39";

export function patchAirFiles(body, chapter, resources) {
	const header = Math.ceil((5 + 4 * (body[0] >> 3)) / 8) + 4;
	let firstAbc = -1;
	let sawScene = false;
	for (let offset = header; offset + 2 <= body.length;) {
		const start = offset;
		const h = body.readUInt16LE(offset);
		offset += 2;
		let size = h & 63;
		if (size === 63) { size = body.readUInt32LE(offset); offset += 4; }
		const end = offset + size;
		if (end > body.length) throw Error("Truncated Henry Stickmin SWF tag");
		if ((h >> 6) === 82) {
			if (firstAbc < 0) firstAbc = start;
			const endOfName = body.indexOf(0, offset + 4);
			const name = body.toString("ascii", offset + 4, endOfName);
			const abc = body.subarray(endOfName + 1, end);
			if (resources && name === "com/innersloth/henry/MainScene") {
				sawScene = true;
				if (chapter !== "menu") {
					if (createHash("sha256").update(abc).digest("hex") !== SCENE_HASH) throw Error("Unsupported Henry chapter menu");
					// MainScene.Show() is called by the episode's return action.
					pad(abc, 5045, 18, fromHex("d0 30 5d 60 2c 35 4f 60 01 47"));
				}
			}
			for (let pos = abc.indexOf(FILES); pos >= 0; pos = abc.indexOf(FILES, pos + FILES.length)) {
				BROWSER_FILES.copy(abc, pos);
			}
		}
		offset = end;
	}
	if (resources) {
		if (!sawScene || firstAbc < 0) throw Error("Henry's chapter menu is missing");
		return Buffer.concat([body.subarray(0, firstAbc), airFileTag(resources), body.subarray(firstAbc)]);
	}
	return body;
}
