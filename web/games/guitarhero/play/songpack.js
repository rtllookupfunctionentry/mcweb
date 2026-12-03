// Turns a song download into the files the game reads. A .zip (one song or a
// whole pack) is unpacked, and a .sng (Clone Hero's container) becomes an
// ordinary song folder, so its audio stays in the browser's database instead of
// filling the game's memory. Used by the launcher's Songs window and play page.

const WANTED = /\.(chart|mid|ini|ogg|opus|mp3|wav|mogg|dta|png|jpe?g|png_xbox|png_ps3|milo_xbox|milo_ps3|dtxml)$/i;
const CHART = /(^|\/)(notes\.mid|[^/]+\.chart|songs\.dta)$/i;
const MAX_UNPACKED = 2e9;

const utf8 = new TextDecoder();
const starts = (bytes, text) => [...text].every((c, i) => bytes[i] === c.charCodeAt(0));
const isSng = (b) => starts(b, "SNGPKG");
const isZip = (b) => starts(b, "PK\u0003\u0004");
// Rock Band packages have no file ending.
const isPackage = (b) => starts(b, "CON ") || starts(b, "LIVE");

/** A path with nothing that could climb out of the song's own folder. */
const clean = (path) => String(path).replace(/\\/g, "/").split("/").map((p) => p.trim()).filter((p) => p && p !== "." && p !== "..").join("/");

export function readSng(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (!isSng(bytes) || view.getUint32(6, true) !== 1) throw new Error("That .sng file is a kind this can't read.");
	const mask = bytes.subarray(10, 26);
	let at = 26;
	const u64 = () => { const n = Number(view.getBigUint64(at, true)); at += 8; return n; };
	const string = (length) => { const s = utf8.decode(bytes.subarray(at, at + length)); at += length; return s; };
	const int = () => { const n = view.getInt32(at, true); at += 4; return n; };

	const metaEnd = u64() + at; // (read before adding: u64 moves `at`)
	const ini = ["[song]"];
	for (let n = u64(); n > 0; n--) {
		const key = string(int()), value = string(int());
		ini.push(`${key} = ${value.replace(/[\r\n]+/g, " ")}`);
	}
	at = metaEnd;
	const indexLength = u64();
	const indexEnd = at + indexLength;
	const files = [];
	for (let n = u64(); n > 0; n--) {
		const name = clean(string(bytes[at++]));
		const size = u64(), offset = u64();
		if (!name || offset + size > bytes.length) throw new Error("That .sng file is damaged.");
		files.push({ name, size, offset });
	}
	at = indexEnd;
	const out = files.map(({ name, size, offset }) => {
		const data = new Uint8Array(size);
		for (let i = 0; i < size; i++) data[i] = bytes[offset + i] ^ mask[i % 16] ^ (i & 0xff);
		return { path: name, bytes: data };
	});
	if (!out.some((f) => f.path.toLowerCase() === "song.ini")) out.push({ path: "song.ini", bytes: new TextEncoder().encode(ini.join("\n") + "\n") });
	return out;
}

const u16 = (b, at) => b[at] | (b[at + 1] << 8);
const u32 = (b, at) => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;

async function readZip(bytes) {
	let end = -1;
	for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--) if (u32(bytes, at) === 0x06054b50) { end = at; break; }
	if (end < 0) throw new Error("That zip is damaged.");
	const out = [];
	let at = u32(bytes, end + 16), total = 0;
	for (let n = u16(bytes, end + 10); n > 0 && u32(bytes, at) === 0x02014b50; n--) {
		const method = u16(bytes, at + 10), packed = u32(bytes, at + 20), size = u32(bytes, at + 24);
		const nameLen = u16(bytes, at + 28), local = u32(bytes, at + 42);
		const path = clean(utf8.decode(bytes.subarray(at + 46, at + 46 + nameLen)));
		const isFolder = bytes[at + 46 + nameLen - 1] === 47;
		const encrypted = u16(bytes, at + 8) & 1;
		at += 46 + nameLen + u16(bytes, at + 30) + u16(bytes, at + 32);
		if (!path || isFolder || /(^|\/)(__MACOSX|\.[^/]*)(\/|$)/.test(path)) continue;
		if (encrypted) throw new Error("That zip has a password.");
		if (method !== 0 && method !== 8) throw new Error("That zip is packed in a way this can't read.");
		total += size;
		if (total > MAX_UNPACKED) throw new Error("That zip is too big to unpack in a browser.");
		const data = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
		const raw = bytes.subarray(data, data + packed);
		out.push({
			path,
			read: async () => method === 0 ? raw : new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()),
		});
	}
	return out;
}

const folderOf = (name) => clean(name.replace(/\.(zip|sng|ch)$/i, "")) || "song";

/**
 * What one download or picked file holds: [{path, bytes}], by what's inside it
 * (not by its ending). `name` is its file name. Throws if there's no song in it.
 */
export async function unpackSong(name, bytes) {
	let files;
	if (isSng(bytes)) {
		files = readSng(bytes).map((f) => ({ path: `${folderOf(name)}/${f.path}`, bytes: f.bytes }));
	} else if (isZip(bytes)) {
		files = [];
		for (const entry of await readZip(bytes)) {
			const sng = /\.sng$/i.test(entry.path);
			const bare = !/\.[a-z0-9_]{1,10}$/i.test(entry.path);
			if (!sng && !bare && !WANTED.test(entry.path)) continue;
			const data = await entry.read();
			// (a zip with its files loose gets a folder of its own)
			const path = entry.path.includes("/") ? entry.path : `${folderOf(name)}/${entry.path}`;
			if (sng) {
				const dir = path.replace(/\.sng$/i, "");
				for (const f of readSng(data)) files.push({ path: `${dir}/${f.path}`, bytes: f.bytes });
			} else if (!bare || isPackage(data)) files.push({ path, bytes: data });
		}
	} else if (isPackage(bytes)) {
		files = [{ path: clean(name), bytes }];
	} else {
		throw new Error("That isn't a song this can read. Use a .zip or .sng file.");
	}
	if (!files.some((f) => CHART.test(f.path) || isPackage(f.bytes))) throw new Error("There's no song chart in that file.");
	return files;
}
