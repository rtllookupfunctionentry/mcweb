// The score for the launcher's leaderboard, read from what each game saves.
// - Classic, Space and both Star Wars games write highscores.lua: Lua tables, one
//   per level, AES-256-CBC (zero IV) with the game's own save-file key (the same
//   for every copy of that game). The total is every level's `score`.
// - Go! has no per-level scores, but its library keeps its own total
//   (CPlayerInfo::GetGameTotalScore): that's asked of the running game after it saves.
const KEYS = {
	angrybirds: '44iUY5aTrlaYoet9lapRlaK1Ehlec5i0',
	angrybirdsspace: 'TpeczKQL07HVdPbVUhAr6FjUsmRctyc5',
	angrybirdsstarwars: 'e83Tph0R3aZ2jGK6eS91uLvQpL33vzNi',
	angrybirdsstarwars2: 'taT3vigDoNlqd44yiPbt21biCpVma6nb',
};

/** The sum of every level's `score` in a decrypted highscores.lua (not lowScore, powerUpScore). */
export function luaTotal(text) {
	let total = 0;
	// (strings are matched first, so nothing inside one counts)
	for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"|\b([A-Za-z_]\w*)\s*=\s*(\d+(?:\.\d+)?)/g)) {
		if (m[1] === 'score') total += Math.floor(Number(m[2]));
	}
	return total;
}

/** A game's highscores.lua as saved -> its total. Throws if it isn't one. */
export async function highscoresTotal(game, bytes) {
	const raw = new TextEncoder().encode(KEYS[game]);
	const key = await crypto.subtle.importKey('raw', raw, 'AES-CBC', false, ['decrypt']);
	const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: new Uint8Array(16) }, key, bytes.slice());
	return luaTotal(new TextDecoder('utf-8', { fatal: true }).decode(plain));
}

// Go!: addresses in the library the game file's builder takes (lib/armeabi-v7a/libABK.so);
// the function's first words are checked, so another version is left alone.
const GO_APP = 0xa4a16c; // g_pApplication
const GO_TOTAL = 0x169d64; // CPlayerInfo::GetGameTotalScore()
const GO_WORDS = [0xe59f3128, 0xe59f2128, 0xe08f3003, 0xe92d4ff0];

/** Go!'s own total, or null. Call between frames, never from inside a guest call. */
export function goTotal(emu) {
	if (!emu.M._emu_base) return null;
	const base = emu.M._emu_base(emu.mod) >>> 0;
	if (GO_WORDS.some((w, i) => emu.rd32(base + GO_TOTAL + 4 * i) !== w)) return null;
	const app = emu.rd32(base + GO_APP);
	const state = app && emu.rd32(app + 0xc);
	const player = state && emu.rd32(state + 0x58);
	return player ? emu.call(base + GO_TOTAL, [player]) | 0 : null;
}

/** Sends a total a moment after it last changed, and only when it has gone up. */
export function scorePoster(send, delay = 3000) {
	let best = 0, sent = 0, timer = null;
	const flush = () => {
		clearTimeout(timer);
		timer = null;
		if (best <= sent) return;
		const score = best, before = sent;
		sent = score;
		const failed = () => { if (sent === score) sent = before; }; // (the next save tries again)
		try { Promise.resolve(send(score)).catch(failed); } catch { failed(); }
	};
	return {
		offer(total) {
			if (Number.isSafeInteger(total) && total > best) best = total;
			if (best > sent) { clearTimeout(timer); timer = setTimeout(flush, delay); }
		},
		flush,
	};
}

/**
 * What the play page needs: saved(path, bytes) for every file the game loads or saves,
 * frame() after each game frame, flush() when the game ends. send(total) posts it.
 */
export function watchScore(game, emu, send) {
	const poster = scorePoster(send);
	let goDue = false, goTries = 0;
	return {
		saved(path, bytes) {
			if (!bytes) return;
			if (game === 'angrybirdsgo') {
				if (path.endsWith('/save_guest.dat')) { goDue = true; goTries = 0; }
			} else if (KEYS[game] && /(^|\/)highscores\.lua$/.test(path)) {
				highscoresTotal(game, bytes).then(poster.offer, (e) => console.warn('[angrybirds] score not read', e));
			}
		},
		frame() {
			if (!goDue) return;
			try {
				const total = goTotal(emu);
				// (not ready yet at start-up: ask again over the next frames)
				if (total === null && ++goTries < 600) return;
				poster.offer(total);
			} catch (e) { console.warn('[angrybirds] score not read', e); }
			goDue = false;
		},
		flush: poster.flush,
	};
}
