// The stars for the launcher's leaderboard. Bad Piggies has no points: a level is
// worth up to 3 stars (sandbox levels more), and the total is every level's
// "<level>_stars", as the game's own GameProgress.GetAllStars() counts them.
// The progress file is read as the game saves it (Unity keeps its files in
// IndexedDB), with the game's own file format (SettingsData.cs, CryptoUtility.cs):
// SHA-1 of the rest, then AES-256-CBC XML, key and IV from PBKDF2.
const SALT = new Uint8Array([82, 166, 66, 87, 146, 51, 179, 108, 242, 110, 98, 237, 124]);

/** The password GameProgress uses for a progress file's name. */
function passwordFor(name) {
	const player = /^Progress_(.+)\.dat$/.exec(name)?.[1];
	return player ? `${player}z9dD2wS2,h` : "56SA%FG42Dv5#4aG67f2";
}

export function xmlStars(xml) {
	let total = 0;
	for (const m of xml.matchAll(/<Int32 key="[^"]*_stars" value="(\d+)"/g)) total += Math.min(Number(m[1]), 100);
	return total;
}

/** A Progress.dat as saved -> its total stars. Throws if it isn't one. */
export async function progressStars(name, bytes) {
	const body = bytes.slice(20);
	const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", body));
	if (hash.some((v, i) => v !== bytes[i])) throw new Error("damaged progress file");
	const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passwordFor(name)), "PBKDF2", false, ["deriveBits"]);
	const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: SALT, iterations: 1000, hash: "SHA-1" }, base, 48 * 8));
	const key = await crypto.subtle.importKey("raw", bits.slice(0, 32), "AES-CBC", false, ["decrypt"]);
	const plain = await crypto.subtle.decrypt({ name: "AES-CBC", iv: bits.slice(32) }, key, body);
	return xmlStars(new TextDecoder().decode(plain));
}

/**
 * Watches this frame's IndexedDB writes for the progress file (only this account's
 * changes are written from here). Sends a moment after the total last went up.
 */
export function watchStars(send, delay = 3000) {
	let best = 0, sent = 0, timer = null;
	const flush = () => {
		clearTimeout(timer);
		if (best <= sent) return;
		const score = best, before = sent;
		sent = score;
		const failed = () => { if (sent === score) sent = before; }; // (the next save tries again)
		try { Promise.resolve(send(score)).catch(failed); } catch { failed(); }
	};
	const offer = (total) => {
		if (total > best) best = total;
		if (best > sent) { clearTimeout(timer); timer = setTimeout(flush, delay); }
	};
	if (globalThis.IDBObjectStore) {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			const name = this.name === "FILE_DATA" && typeof key === "string" && /\/(Progress(_[^/]*)?\.dat)$/.exec(key)?.[1];
			if (name && value?.contents) progressStars(name, new Uint8Array(value.contents)).then(offer, (e) => console.warn("[badpiggies] score not read", e));
			return put.apply(this, arguments);
		};
	}
	return { flush };
}
