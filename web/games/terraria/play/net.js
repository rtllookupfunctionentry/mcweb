// Terraria's network in the browser. The game's sockets (NetBridge in C#) send their
// bytes here, and this page carries them:
//  - "local": to the dedicated server running in a hidden frame on this page (Host & Play);
//  - "code:XXXXXX": over a WebRTC data channel to a friend's page, found by world code;
//  - the server frame's connections: from this page's own game, or from friends.
// Records crossing the C# boundary: [kind:u8][connection:i32][length:i32][payload].
// Stardew Valley's page (../../stardew/play/net.js) uses the matchmaking and data
// channels here too.

const OUT = { DATA: 1, CONNECT: 2, CLOSE: 4, LISTEN: 8, UNLISTEN: 9, SERVER_START: 10, SERVER_STOP: 11, SERVER_EXITED: 12 };
const IN = { DATA: 1, OPENED: 2, FAILED: 3, CLOSED: 4, ACCEPT: 5, SERVER_EXITED: 6, CLIPBOARD: 7 };

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

export function parseBatch(text) {
	const bytes = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
	return parseBytes(bytes);
}

export function parseBytes(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const records = [];
	for (let at = 0; at + 9 <= bytes.length;) {
		const kind = bytes[at];
		const id = view.getInt32(at + 1, true);
		const length = view.getInt32(at + 5, true);
		at += 9;
		records.push({ kind, id, payload: bytes.subarray(at, at + length) });
		at += length;
	}
	return records;
}

export function encode(records) {
	let size = 0;
	for (const r of records) size += 9 + r.payload.length;
	const out = new Uint8Array(size);
	const view = new DataView(out.buffer);
	let at = 0;
	for (const r of records) {
		out[at] = r.kind;
		view.setInt32(at + 1, r.id, true);
		view.setInt32(at + 5, r.payload.length, true);
		out.set(r.payload, at + 9);
		at += 9 + r.payload.length;
	}
	return out;
}

const text = (s) => utf8.encode(String(s));
const EMPTY = new Uint8Array(0);

// Collects records for one runtime and hands them over in one call per task.
export function deliverer(send) {
	let queue = [];
	let scheduled = false;
	return (kind, id, payload = EMPTY) => {
		queue.push({ kind, id, payload });
		if (scheduled) return;
		scheduled = true;
		setTimeout(() => {
			scheduled = false;
			const batch = encode(queue);
			queue = [];
			send(batch);
		}, 0);
	};
}

// Reads a runtime's outgoing records for as long as it lives.
export async function pump(netBridge, onRecord) {
	for (;;) {
		const batch = await netBridge.NetWait();
		if (!batch) continue;
		for (const record of parseBatch(batch)) {
			try { onRecord(record); } catch (e) { console.error("[net]", e); }
		}
	}
}

// ---- WebRTC to friends (the same matchmaking as MC-Web: our relay, then PeerJS's) ----

export const RTC_CONFIG = { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }] };
const OWN_RELAY = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/relay`;
const PUBLIC_RELAY = "wss://0.peerjs.com/peerjs?key=peerjs&version=1.5.4";
// The site's relay only takes ids starting "mcweb-" (server/index.js); "terraria-" keeps
// world codes apart from Minecraft's.
const ID_PREFIX = "mcweb-terraria-";
// No 0/O, 1/I/L: codes are read aloud and typed.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CHUNK = 64 * 1024;
const HIGH_WATER = 4 * 1024 * 1024;
export const JOIN_TIMEOUT_MS = 25000;
// A direct connection still not open this long after the host answered is likely
// blocked (strict school or office networks): the friend tries again through the
// relay (TURN), which those networks allow.
export const DIRECT_WAIT_MS = 8000;
// Tests only: terrariaNetTest.noDirect makes every direct attempt fail.
export const directConfig = () => (globalThis.terrariaNetTest?.noDirect ? { iceServers: [], iceTransportPolicy: "relay" } : RTC_CONFIG);

export const randomText = (length, alphabet = ALPHABET) =>
	Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => alphabet[b % alphabet.length]).join("");
export const newConnectionId = () => "dc_" + randomText(10, "abcdefghijklmnopqrstuvwxyz0123456789");

// Short-lived relay credentials from the site (signed-in accounts, with limits;
// server/turn.js), reused until shortly before they run out.
let relayServers = null;
export async function relayConfig() {
	if (relayServers && relayServers.until > Date.now()) return relayServers;
	let res, body = {};
	try {
		res = await fetch("/api/turn", { method: "POST", headers: { "content-type": "application/json", "x-launcher": "1" }, body: "{}", credentials: "same-origin" });
		body = await res.json().catch(() => ({}));
	} catch {
		throw new Error("The site couldn't be reached.");
	}
	if (!res.ok || !Array.isArray(body.iceServers)) throw new Error(body.error || "The relay isn't available right now.");
	relayServers = { iceServers: body.iceServers, policy: body.policy || "relay", until: Date.now() + Math.max(60, (body.ttl || 0) - 600) * 1000 };
	return relayServers;
}

// PeerJS's public server silently drops an offer or answer that isn't shaped like its
// own library's (checked 2026-10-22: an offer needs type, connectionId, label and
// serialization beside the SDP). Our relay ignores the extra fields.
export const signal = (sdp, connectionId) => ({ sdp, type: "data", connectionId, label: connectionId, serialization: "binary", reliable: true });

export function openRelay(id, onMessage, onClose, usePublic) {
	return new Promise((resolve, reject) => {
		let ws;
		try {
			ws = new WebSocket(usePublic
				? `${PUBLIC_RELAY}&id=${encodeURIComponent(id)}&token=${randomText(12, "abcdefghijklmnopqrstuvwxyz0123456789")}`
				: `${OWN_RELAY}?id=${encodeURIComponent(id)}`);
		} catch {
			reject(Object.assign(new Error("Couldn't reach the matchmaking service."), { code: "unreachable" }));
			return;
		}
		let opened = false;
		let heartbeat = null;
		const fail = (message, code) => {
			if (opened) return;
			clearTimeout(timer);
			try { ws.close(); } catch { /* closing anyway */ }
			reject(Object.assign(new Error(message), { code }));
		};
		const timer = setTimeout(() => fail("The matchmaking service didn't answer.", "unreachable"), 10000);
		const relay = {
			send(message) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message)); },
			close() { clearInterval(heartbeat); try { ws.close(); } catch { /* already closed */ } },
		};
		ws.onmessage = (event) => {
			let message;
			try { message = JSON.parse(event.data); } catch { return; }
			if (!opened) {
				if (message.type === "OPEN") {
					opened = true;
					clearTimeout(timer);
					heartbeat = setInterval(() => relay.send({ type: "HEARTBEAT" }), 5000);
					resolve(relay);
				} else if (message.type === "ID-TAKEN") fail("That code is already in use.", "taken");
				else if (message.type === "ERROR") fail("The matchmaking service refused the connection.", "unreachable");
				return;
			}
			onMessage(message);
		};
		ws.onerror = () => fail("Couldn't reach the matchmaking service.", "unreachable");
		ws.onclose = () => {
			clearInterval(heartbeat);
			if (!opened) fail("Couldn't reach the matchmaking service.", "unreachable");
			else onClose?.();
		};
	});
}

export async function openRelayAny(id, onMessage, onClose) {
	try {
		return await openRelay(id, onMessage, onClose, false);
	} catch (e) {
		if (e.code === "taken") throw e;
		return openRelay(id, onMessage, onClose, true);
	}
}

export const gathered = (pc) => new Promise((resolve) => {
	if (pc.iceGatheringState === "complete") return resolve();
	const timer = setTimeout(resolve, 6000);
	pc.addEventListener("icegatheringstatechange", () => {
		if (pc.iceGatheringState === "complete") { clearTimeout(timer); resolve(); }
	});
});
export const plain = (d) => ({ type: d.type, sdp: d.sdp });

// A data channel as a byte stream: game data is a TCP-style stream, so chunks need no
// framing, only order (the channel is reliable and ordered).
export function streamChannel(channel, onBytes, onClose) {
	channel.binaryType = "arraybuffer";
	channel.bufferedAmountLowThreshold = HIGH_WATER / 4;
	const queue = [];
	const flush = () => {
		while (queue.length && channel.readyState === "open" && channel.bufferedAmount < HIGH_WATER) channel.send(queue.shift());
	};
	channel.addEventListener("bufferedamountlow", flush);
	channel.addEventListener("open", flush);
	channel.addEventListener("message", (event) => { if (typeof event.data !== "string") onBytes(new Uint8Array(event.data)); });
	channel.addEventListener("close", () => onClose());
	return {
		send(bytes) {
			for (let at = 0; at < bytes.length; at += CHUNK) queue.push(bytes.slice(at, Math.min(bytes.length, at + CHUNK)));
			flush();
		},
		close() { try { channel.close(); } catch { /* already closed */ } },
	};
}

// ---- the page's router ----

export function createNetwork({ game, serverUrl = "server.html", onChange = () => {} }) {
	const toGame = deliverer((batch) => game.NetDeliver(batch).catch((e) => console.error("[net] game", e?.message || String(e))));
	const clientLinks = new Map(); // game connection id -> { send(bytes), close() }
	const joining = new Map(); // game connection id -> cancels a join still in progress

	// The dedicated server frame (Host & Play).
	let server = null; // { frame, listening, toServer(kind,id,payload), links: Map(sid -> {send, close}) }
	let nextServerId = 1;

	// Friends' links into our server, found through the relay by our world code.
	let relay = null;
	let worldCode = null;
	let hostState = "off"; // off | registering | ready | unreachable
	let hostError = "";
	let friendCount = 0;
	const peers = new Set();
	// For the launcher's "played together" history: the hosted world's name (its
	// file name, from Host & Play's "-world" argument) and the code of the
	// friend's world we're in.
	let worldName = null;
	let joinedCode = null;

	const state = () => ({ hosting: hostState, code: worldCode, error: hostError, friends: friendCount, serverRunning: !!server, world: server ? worldName : null, joined: joinedCode });
	const changed = () => { try { onChange(state()); } catch (e) { console.error(e); } };

	function startServer(args) {
		stopServer(false);
		const path = (String(args).match(/-world\s+"([^"]+)"/) || [])[1];
		worldName = path ? path.split(/[\\/]/).pop().replace(/\.wld$/i, "") : null;
		const frame = document.createElement("iframe");
		frame.src = serverUrl;
		frame.title = "Terraria server";
		frame.style.cssText = "position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none";
		const s = { frame, listening: false, links: new Map(), started: false };
		s.toServer = deliverer((batch) => frame.contentWindow?.postMessage({ type: "net", batch }, location.origin, [batch.buffer]));
		server = s;
		const onMessage = (event) => {
			if (event.source !== frame.contentWindow || server !== s) return;
			const m = event.data || {};
			if (m.type === "ready" && !s.started) {
				s.started = true;
				frame.contentWindow.postMessage({ type: "start", args }, location.origin);
			} else if (m.type === "net") {
				for (const r of parseBytes(new Uint8Array(m.batch))) fromServer(r);
			} else if (m.type === "error") {
				console.error("[server]", m.message);
				stopServer(true);
			}
		};
		s.onMessage = onMessage;
		addEventListener("message", onMessage);
		document.body.appendChild(frame);
		changed();
	}

	function stopServer(tellGame) {
		const s = server;
		if (!s) return;
		server = null;
		removeEventListener("message", s.onMessage);
		for (const link of s.links.values()) link.closeFromServer();
		s.links.clear();
		s.frame.remove();
		stopHosting();
		if (tellGame) toGame(IN.SERVER_EXITED, 0);
		changed();
	}

	// Our game (or a friend) opens a connection into the server frame.
	function acceptIntoServer(name, link) {
		const sid = nextServerId++;
		server.links.set(sid, link);
		server.toServer(IN.ACCEPT, sid, text(name));
		return {
			send: (bytes) => server?.links.get(sid) === link && server.toServer(IN.DATA, sid, bytes),
			close: () => {
				if (server?.links.get(sid) !== link) return;
				server.links.delete(sid);
				server.toServer(IN.CLOSED, sid);
			},
		};
	}

	function fromServer({ kind, id, payload }) {
		const s = server;
		if (!s) return;
		if (kind === OUT.DATA) s.links.get(id)?.receive(payload.slice());
		else if (kind === OUT.CLOSE) {
			const link = s.links.get(id);
			s.links.delete(id);
			link?.closeFromServer();
		} else if (kind === OUT.LISTEN) {
			s.listening = true;
			startHosting();
		} else if (kind === OUT.UNLISTEN) {
			s.listening = false;
			stopHosting();
		} else if (kind === OUT.SERVER_EXITED) stopServer(true);
	}

	function fromGame({ kind, id, payload }) {
		if (kind === OUT.CONNECT) connect(id, fromUtf8.decode(payload));
		else if (kind === OUT.DATA) clientLinks.get(id)?.send(payload.slice());
		else if (kind === OUT.CLOSE) {
			// The game gave up waiting (45 s): stop joining so a late link doesn't linger.
			joining.get(id)?.();
			const link = clientLinks.get(id);
			clientLinks.delete(id);
			link?.close();
		} else if (kind === OUT.SERVER_START) startServer(fromUtf8.decode(payload));
		else if (kind === OUT.SERVER_STOP) stopServer(true);
	}

	function connect(id, target) {
		if (target === "local") {
			if (!server?.listening) {
				toGame(IN.FAILED, id, text("The world is still starting."));
				return;
			}
			const link = {
				receive: (bytes) => toGame(IN.DATA, id, bytes),
				closeFromServer: () => { if (clientLinks.delete(id)) toGame(IN.CLOSED, id); },
			};
			const into = acceptIntoServer("local", link);
			clientLinks.set(id, into);
			toGame(IN.OPENED, id, text("local"));
		} else if (target.startsWith("code:")) {
			joinFriend(id, target.slice(5));
		} else {
			toGame(IN.FAILED, id, text("Browsers can't connect to IP addresses. Ask your friend for their world code."));
		}
	}

	// ---- hosting: register our world code and let friends in ----

	async function startHosting() {
		if (relay || hostState === "registering") return;
		hostState = "registering";
		hostError = "";
		changed();
		for (let attempt = 0; attempt < 5 && server?.listening; attempt++) {
			const code = randomText(6);
			try {
				relay = await openRelayAny(ID_PREFIX + code, onRelayMessage, () => {
					relay = null;
					worldCode = null;
					hostState = server?.listening ? "unreachable" : "off";
					hostError = "Lost the matchmaking service. Friends already playing stay connected.";
					changed();
				});
				if (!server?.listening) { relay.close(); relay = null; break; }
				worldCode = code;
				hostState = "ready";
				changed();
				return;
			} catch (e) {
				if (e.code !== "taken") { hostError = e.message; break; }
			}
		}
		if (!relay) {
			hostState = server?.listening ? "unreachable" : "off";
			changed();
		}
	}

	function stopHosting() {
		relay?.close();
		relay = null;
		worldCode = null;
		hostState = "off";
		for (const pc of peers) { try { pc.close(); } catch { /* closed */ } }
		peers.clear();
		friendCount = 0;
		changed();
	}

	async function onRelayMessage(message) {
		if (message.type !== "OFFER" || !message.src || !message.payload?.sdp || !server?.listening) return;
		let config = RTC_CONFIG;
		let friendNumber = 0;
		// A friend retrying through the relay: forget the direct attempt it replaces,
		// and use the relay too, in case this network is the one blocking.
		if (message.payload.relay) {
			for (const old of peers) {
				if (old.src !== message.src || old.connectionId !== message.payload.replaces || old.joined) continue;
				friendNumber = old.friendNumber;
				peers.delete(old);
				try { old.close(); } catch { /* closed */ }
			}
			try {
				config = { iceServers: [...RTC_CONFIG.iceServers, ...(await relayConfig()).iceServers] };
			} catch { /* the friend's side of the relay may be enough */ }
			if (!server?.listening) return;
		}
		const pc = new RTCPeerConnection(config);
		pc.src = message.src;
		pc.connectionId = String(message.payload.connectionId || "dc_terraria");
		pc.friendNumber = friendNumber || ++friendCount;
		peers.add(pc);
		pc.addEventListener("datachannel", (event) => {
			let into = null;
			const stream = streamChannel(event.channel, (bytes) => into?.send(bytes), () => {
				into?.close();
				into = null;
				peers.delete(pc);
				try { pc.close(); } catch { /* closed */ }
			});
			const opened = () => {
				if (into || !server?.listening) return;
				pc.joined = true;
				into = acceptIntoServer(`friend ${pc.friendNumber}`, {
					receive: (bytes) => stream.send(bytes),
					closeFromServer: () => { into = null; stream.close(); },
				});
			};
			event.channel.addEventListener("open", opened);
			if (event.channel.readyState === "open") opened();
		});
		pc.addEventListener("connectionstatechange", () => {
			if (pc.connectionState === "failed" || pc.connectionState === "closed") peers.delete(pc);
		});
		try {
			await pc.setRemoteDescription(message.payload.sdp);
			await pc.setLocalDescription(await pc.createAnswer());
			await gathered(pc);
			relay?.send({ type: "ANSWER", dst: message.src, payload: signal(plain(pc.localDescription), pc.connectionId) });
		} catch {
			peers.delete(pc);
			try { pc.close(); } catch { /* closed */ }
		}
	}

	// ---- joining a friend's world by code ----

	async function joinFriend(id, code, usePublic = false) {
		let done = false;
		let joinRelay = null;
		let pc = null; // the current attempt: direct first, then through the relay
		const timers = [];
		// Ends the join: undefined when it worked, null to give up quietly, or the
		// message the game shows.
		const finish = (message) => {
			if (done) return;
			done = true;
			for (const t of timers) clearTimeout(t);
			joinRelay?.close();
			if (joining.get(id) === cancel) joining.delete(id);
			if (message === undefined) return;
			try { pc?.close(); } catch { /* closed */ }
			if (message !== null) toGame(IN.FAILED, id, text(message));
		};
		const fail = (message) => finish(message);
		const cancel = () => finish(null);
		const startOver = () => { cancel(); joinFriend(id, code, true); };
		joining.set(id, cancel);

		// One attempt: a peer connection whose data channel becomes the game's link.
		const attempt = (config) => {
			const next = new RTCPeerConnection(config);
			next.connectionId = newConnectionId();
			const channel = next.createDataChannel("terraria", { ordered: true });
			let linked = false;
			const left = () => { if (linked && joinedCode === code) { joinedCode = null; changed(); } };
			const stream = streamChannel(channel, (bytes) => toGame(IN.DATA, id, bytes), () => {
				if (linked && clientLinks.delete(id)) toGame(IN.CLOSED, id);
				left();
				try { next.close(); } catch { /* closed */ }
			});
			channel.addEventListener("open", () => {
				if (done || next !== pc) return;
				finish();
				linked = true;
				clientLinks.set(id, { send: (bytes) => stream.send(bytes), close: () => { stream.close(); left(); try { next.close(); } catch { /* closed */ } } });
				toGame(IN.OPENED, id, text(code));
				joinedCode = code;
				changed();
			});
			next.addEventListener("connectionstatechange", () => {
				if (next !== pc || next.connectionState !== "failed") return;
				if (!next.relayed) throughRelay();
				else fail("Couldn't reach your friend's world, even through the relay. Try again.");
			});
			return next;
		};

		const offer = async (attemptPc, extra) => {
			await attemptPc.setLocalDescription(await attemptPc.createOffer());
			await gathered(attemptPc);
			if (done || attemptPc !== pc) return;
			const payload = { ...signal(plain(attemptPc.localDescription), attemptPc.connectionId), ...extra };
			joinRelay.send({ type: "OFFER", dst: ID_PREFIX + code, payload });
			timers.push(setTimeout(() => {
				if (attemptPc !== pc) return;
				if (attemptPc.answered && !attemptPc.relayed) throughRelay();
				else fail(attemptPc.relayed ? "Couldn't reach your friend's world, even through the relay. Try again."
					: "Your friend's world didn't answer. Check the code and try again.");
			}, JOIN_TIMEOUT_MS));
		};

		// The direct connection didn't open (a strict network): once more through the relay.
		const throughRelay = async () => {
			const old = pc;
			if (done || old.relayed || old.retrying) return;
			old.retrying = true;
			let config;
			try {
				config = await relayConfig();
			} catch (e) {
				return fail(`Couldn't connect directly (one of your networks blocks it). ${e.message}`);
			}
			// The direct connection may have opened late after all.
			if (done || old !== pc) return;
			pc = attempt({ iceServers: config.iceServers, iceTransportPolicy: config.policy });
			pc.relayed = true;
			try { old.close(); } catch { /* replaced */ }
			await offer(pc, { relay: true, replaces: old.connectionId });
		};

		pc = attempt(directConfig());
		try {
			joinRelay = await openRelay(ID_PREFIX + "j-" + randomText(12), (message) => {
				if (done) return;
				const current = pc;
				if (message.type === "ANSWER" && message.payload?.sdp) {
					if (message.payload.connectionId !== current.connectionId || current.answered) return;
					current.answered = true;
					current.setRemoteDescription(message.payload.sdp).catch(() => fail("Your friend's answer didn't work. Try again."));
					if (!current.relayed) timers.push(setTimeout(() => { if (current === pc) throughRelay(); }, DIRECT_WAIT_MS));
				} else if (message.type === "EXPIRE") {
					// The host may be registered on the other relay.
					if (!usePublic) startOver();
					else fail(`No open world has the code ${code}.`);
				}
			}, null, usePublic);
		} catch (e) {
			if (done) return;
			if (!usePublic) return startOver();
			return fail(e.message);
		}
		if (done) { joinRelay.close(); return; }
		await offer(pc);
	}

	addEventListener("pagehide", () => stopServer(false));
	pump(game, fromGame);

	return {
		state,
		pasteText: (value) => toGame(IN.CLIPBOARD, 0, text(value)),
	};
}

// ---- inside the server frame ----

export function serveFrame(netBridge) {
	const toServer = (batch) => netBridge.NetDeliver(batch).catch((e) => console.error("[server net]", e?.message || String(e)));
	addEventListener("message", (event) => {
		if (event.source !== parent || event.data?.type !== "net") return;
		toServer(new Uint8Array(event.data.batch));
	});
	(async () => {
		for (;;) {
			const batch = await netBridge.NetWait();
			if (!batch) continue;
			const bytes = new Uint8Array(batch.length);
			for (let i = 0; i < batch.length; i++) bytes[i] = batch.charCodeAt(i);
			parent.postMessage({ type: "net", batch: bytes.buffer }, location.origin, [bytes.buffer]);
		}
	})();
}
