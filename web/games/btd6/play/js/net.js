// Co-op for the BTD6 rebuild: friends only, by match code (the game's Join
// Match). The host's page runs the lobby and stamps every player's action
// with the tick it happens on; each friend's page links to it over WebRTC data
// channels, found by code through the MC-Web site's matchmaking relay (TURN
// through the site when a network blocks direct connections). The link is the
// Among Us rebuild's (web/games/amongus/play/net.js).
//
// Messages are JSON. Each link has a reliable ordered channel (game events)
// and an unreliable one (pings).

const RTC_CONFIG = { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }] };
const OWN_RELAY = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/relay`;
const PUBLIC_RELAY = "wss://0.peerjs.com/peerjs?key=peerjs&version=1.5.4";
const ID_PREFIX = "mcweb-btd6-"; // the site's relay only takes ids starting "mcweb-"
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
// Match codes are 6 letters like the game's; no I, L or O (read aloud).
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 6;
export const MAX_PLAYERS = 4; // (the game's four player slots)
export const cleanCode = (code) => String(code || "").toUpperCase().replace(/[^A-Z]/g, "");
const JOIN_TIMEOUT_MS = 25000;
const DIRECT_WAIT_MS = 8000;
const SILENT_MS = 12000;
const HIGH_WATER = 2 * 1048576;

const randomText = (n, abc = ALPHABET) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => abc[b % abc.length]).join("");
const plain = (d) => ({ type: d.type, sdp: d.sdp });
// PeerJS's public server drops offers not shaped like its own library's.
const signal = (sdp, connectionId) => ({ sdp, type: "data", connectionId, label: connectionId, serialization: "binary", reliable: true });
const gathered = (pc) => new Promise((resolve) => {
	if (pc.iceGatheringState === "complete") return resolve();
	const timer = setTimeout(resolve, 6000);
	pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(timer); resolve(); } });
});

let relayServers = null;
async function relayConfig() {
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

function openRelay(id, onMessage, onClose, usePublic) {
	return new Promise((resolve, reject) => {
		let ws;
		try {
			ws = new WebSocket(usePublic ? `${PUBLIC_RELAY}&id=${encodeURIComponent(id)}&token=${randomText(12)}` : `${OWN_RELAY}?id=${encodeURIComponent(id)}`);
		} catch {
			return reject(Object.assign(new Error("Couldn't reach the matchmaking service."), { code: "unreachable" }));
		}
		let opened = false, heartbeat = null;
		const fail = (message, code) => {
			if (opened) return;
			clearTimeout(timer);
			try { ws.close(); } catch { }
			reject(Object.assign(new Error(message), { code }));
		};
		const timer = setTimeout(() => fail("The matchmaking service didn't answer.", "unreachable"), 10000);
		const relay = {
			send(message) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message)); },
			close() { clearInterval(heartbeat); try { ws.close(); } catch { } },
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
		ws.onclose = () => { clearInterval(heartbeat); if (!opened) fail("Couldn't reach the matchmaking service.", "unreachable"); else onClose?.(); };
	});
}
const publicAllowed = () => !globalThis.btd6NetTest?.noPublic;
async function openRelayAny(id, onMessage, onClose) {
	try { return await openRelay(id, onMessage, onClose, false); } catch (e) {
		if (e.code === "taken" || !publicAllowed()) throw e;
		return openRelay(id, onMessage, onClose, true);
	}
}

// One peer connection with its two channels.
class Link {
	constructor(pc, id, room) {
		this.pc = pc; this.id = id; this.room = room;
		this.rel = null; this.unrel = null; this.open = false; this.closed = false;
		this.heard = performance.now(); this.rtt = 0; this.queue = [];
	}
	wire(ch) {
		ch.binaryType = "arraybuffer";
		if (ch.label.endsWith("-u")) this.unrel = ch; else this.rel = ch;
		ch.addEventListener("open", () => this.maybeOpen());
		ch.addEventListener("close", () => this.drop());
		ch.addEventListener("bufferedamountlow", () => this.flush());
		ch.bufferedAmountLowThreshold = HIGH_WATER / 4;
		ch.addEventListener("message", (e) => this.receive(e.data));
		if (ch.readyState === "open") this.maybeOpen();
	}
	maybeOpen() {
		if (this.open || this.closed || this.rel?.readyState !== "open" || this.unrel?.readyState !== "open") return;
		this.open = true;
		this.heard = performance.now();
		this.onOpen?.();
	}
	receive(data) {
		if (this.closed || typeof data !== "string") return;
		this.heard = performance.now();
		if (data.startsWith("\u0001")) { try { this.unrel.send("\u0002" + data.slice(1)); } catch { } return; }
		if (data.startsWith("\u0002")) {
			const rtt = performance.now() - Number(data.slice(1));
			this.rtt = this.rtt ? this.rtt * 0.8 + rtt * 0.2 : rtt;
			return;
		}
		let msg;
		try { msg = JSON.parse(data); } catch { return; }
		if (this.open) this.room.emit({ type: "msg", peer: this.id, data: msg });
	}
	send(msg, reliable = true) {
		if (!this.open) return;
		const text = typeof msg === "string" ? msg : JSON.stringify(msg);
		if (!reliable) {
			if (this.unrel.bufferedAmount < HIGH_WATER) try { this.unrel.send(text); } catch { }
			return;
		}
		this.queue.push(text);
		this.flush();
	}
	flush() {
		while (this.queue.length && this.rel?.readyState === "open" && this.rel.bufferedAmount < HIGH_WATER) this.rel.send(this.queue.shift());
	}
	drop(quiet) {
		if (this.closed) return;
		this.closed = true;
		try { this.pc.close(); } catch { }
		this.onClose?.(quiet);
	}
	ping() {
		try { this.unrel.send("\u0001" + performance.now()); } catch { }
	}
}

// A room: host() opens one with a new code, join(code) links to one.
// Events: { type: "join" | "leave", peer } on the host, { type: "msg", peer,
// data } on both (peer 0 = the host, on a joined page), { type: "lost" } when
// a joined page loses the host.
export class Room {
	constructor(onEvent) {
		this.onEvent = onEvent;
		this.links = new Map();
		this.code = null;
		this.isHost = false;
		this.closed = false;
		this.timer = setInterval(() => {
			const now = performance.now();
			for (const link of [...this.links.values()]) {
				if (!link.open) continue;
				if (now - link.heard > SILENT_MS) link.drop();
				else link.ping();
			}
		}, 1000);
		this.onHide = () => this.close();
		addEventListener("pagehide", this.onHide);
	}
	emit(e) { try { this.onEvent(e); } catch (err) { console.error(err); } }

	static async host(onEvent) {
		const room = new Room(onEvent);
		room.isHost = true;
		room.full = false;
		room.nextPeer = 1;
		for (let attempt = 0; attempt < 8; attempt++) {
			const code = randomText(CODE_LENGTH, CODE_LETTERS);
			try {
				room.relay = await openRelayAny(ID_PREFIX + code, (m) => room.onOffer(m), () => { room.relay = null; room.emit({ type: "relay-lost" }); });
				room.code = code;
				return room;
			} catch (e) {
				if (e.code !== "taken") { room.close(); throw e; }
			}
		}
		room.close();
		throw new Error("Couldn't get an invite code. Try again.");
	}

	async onOffer(message) {
		if (message.type !== "OFFER" || !message.src || !message.payload?.sdp || this.closed) return;
		const connectionId = String(message.payload.connectionId || "dc_btd6");
		const refuse = (reason) => this.relay?.send({ type: "ANSWER", dst: message.src, payload: { connectionId, refused: reason } });
		if (this.playing) return refuse("playing");
		if (this.links.size + 1 >= MAX_PLAYERS) return refuse("full");
		let config = RTC_CONFIG;
		if (message.payload.relay) {
			for (const old of this.links.values()) if (old.src === message.src && old.connectionId === message.payload.replaces && !old.open) old.drop(true);
			try { config = { iceServers: [...RTC_CONFIG.iceServers, ...(await relayConfig()).iceServers] }; } catch { }
			if (this.closed) return;
		}
		const pc = new RTCPeerConnection(config);
		const link = new Link(pc, this.nextPeer++, this);
		link.src = message.src;
		link.connectionId = connectionId;
		this.links.set(link.id, link);
		link.onOpen = () => this.emit({ type: "join", peer: link.id });
		link.onClose = (quiet) => {
			this.links.delete(link.id);
			if (link.open && !quiet) this.emit({ type: "leave", peer: link.id });
		};
		pc.addEventListener("datachannel", (e) => link.wire(e.channel));
		pc.addEventListener("connectionstatechange", () => { if (pc.connectionState === "failed") link.drop(); });
		setTimeout(() => { if (!link.open) link.drop(true); }, JOIN_TIMEOUT_MS + 20000);
		try {
			await pc.setRemoteDescription(message.payload.sdp);
			await pc.setLocalDescription(await pc.createAnswer());
			await gathered(pc);
			this.relay?.send({ type: "ANSWER", dst: message.src, payload: signal(plain(pc.localDescription), connectionId) });
		} catch {
			link.drop(true);
		}
	}

	static join(code, onEvent) {
		code = cleanCode(code);
		const room = new Room(onEvent);
		room.code = code;
		return new Promise((resolve, reject) => {
			if (code.length !== CODE_LENGTH) return reject(new Error(`An invite code is ${CODE_LENGTH} letters.`));
			let done = false, joinRelay = null, current = null;
			const timers = [];
			const fail = (message) => {
				if (done) return;
				done = true;
				for (const t of timers) clearTimeout(t);
				joinRelay?.close();
				current?.drop(true);
				room.close();
				reject(new Error(message));
			};
			const attempt = (config, relayed) => {
				const pc = new RTCPeerConnection(config);
				pc.connectionId = "dc_" + randomText(10);
				pc.relayed = relayed;
				const link = new Link(pc, 0, room);
				link.onOpen = () => {
					if (current !== link) return;
					done = true;
					for (const t of timers) clearTimeout(t);
					joinRelay?.close();
					room.links.set(0, link);
					resolve(room);
				};
				link.onClose = () => {
					if (room.links.get(0) === link) { room.links.delete(0); if (!room.closed) room.emit({ type: "lost" }); }
				};
				link.wire(pc.createDataChannel("btd6", { ordered: true }));
				link.wire(pc.createDataChannel("btd6-u", { ordered: false, maxRetransmits: 0 }));
				pc.addEventListener("connectionstatechange", () => {
					if (pc.connectionState !== "failed") return;
					if (link.open) return link.drop();
					if (current !== link || done) return;
					if (!relayed) throughRelay(); else fail("Couldn't reach the lobby, even through the relay. Try again.");
				});
				return link;
			};
			const offer = async (link, extra) => {
				const pc = link.pc;
				await pc.setLocalDescription(await pc.createOffer());
				await gathered(pc);
				if (done || current !== link) return;
				joinRelay.send({ type: "OFFER", dst: ID_PREFIX + code, payload: { ...signal(plain(pc.localDescription), pc.connectionId), ...extra } });
				timers.push(setTimeout(() => {
					if (current !== link || done) return;
					if (pc.answered && !pc.relayed) throughRelay();
					else fail(pc.relayed ? "Couldn't reach the lobby, even through the relay. Try again." : "The lobby didn't answer. Try again.");
				}, JOIN_TIMEOUT_MS));
			};
			const throughRelay = async () => {
				const old = current;
				if (done || old.pc.relayed || old.retrying) return;
				old.retrying = true;
				let config;
				try { config = await relayConfig(); } catch (e) { return fail(`Couldn't connect directly (a network blocks it). ${e.message}`); }
				if (done || old !== current) return;
				old.closed = true;
				current = attempt({ iceServers: config.iceServers, iceTransportPolicy: config.policy }, true);
				try { old.pc.close(); } catch { }
				await offer(current, { relay: true, replaces: old.pc.connectionId });
			};
			const start = async (usePublic) => {
				current = attempt(RTC_CONFIG, false);
				try {
					joinRelay = await openRelay(ID_PREFIX + "j-" + randomText(12), (message) => {
						if (done) return;
						const link = current;
						if (message.type === "ANSWER" && message.payload?.connectionId === link.pc.connectionId && message.payload.refused) {
							fail(message.payload.refused === "playing" ? "That lobby is in a game right now. Try again when it's back in the lobby." : "That lobby is full.");
						} else if (message.type === "ANSWER" && message.payload?.sdp) {
							if (message.payload.connectionId !== link.pc.connectionId || link.pc.answered) return;
							link.pc.answered = true;
							link.pc.setRemoteDescription(message.payload.sdp).catch(() => fail("The lobby's answer didn't work. Try again."));
							if (!link.pc.relayed) timers.push(setTimeout(() => { if (link === current && !link.open) throughRelay(); }, DIRECT_WAIT_MS));
						} else if (message.type === "EXPIRE") {
							if (!usePublic && publicAllowed()) { joinRelay.close(); current.drop(true); start(true); }
							else fail(`No open lobby has the code ${code}.`);
						}
					}, null, usePublic);
				} catch (e) {
					if (done) return;
					if (!usePublic && publicAllowed()) { current.drop(true); return start(true); }
					return fail(e.message);
				}
				if (done) { joinRelay.close(); return; }
				await offer(current);
			};
			start(false).catch((e) => fail(String(e?.message || e)));
		});
	}

	// To one peer (a joined page sends to the host as peer 0).
	send(peer, msg, reliable = true) { this.links.get(peer)?.send(msg, reliable); }
	// To every linked peer but one (host only).
	broadcast(msg, reliable = true, except = -1) {
		const text = JSON.stringify(msg);
		for (const link of this.links.values()) if (link.id !== except) link.send(text, reliable);
	}
	kick(peer) { this.links.get(peer)?.drop(); }
	rtt(peer = 0) { return Math.round(this.links.get(peer)?.rtt || 0); }
	close() {
		if (this.closed) return;
		this.closed = true;
		clearInterval(this.timer);
		removeEventListener("pagehide", this.onHide);
		this.relay?.close();
		for (const link of [...this.links.values()]) link.drop(true);
		this.links.clear();
	}
}
