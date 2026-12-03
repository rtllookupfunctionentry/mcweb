// Stick Fight's online play in the browser. The game's Steam calls (lobbies
// and P2P packets) are answered by MCWebSteam (C#), which calls this page
// script through MCWebSteam.jslib. A Steam lobby is a room on the MC-Web
// site's matchmaking relay, found by a 4-letter invite code; packets travel
// between players' pages over WebRTC data channels (TURN through the site
// when a network blocks direct connections), as on the Terraria page.
//
// The lobby owner's page holds the room: friends join it by code, and it
// keeps the lobby (members, names, data) and sends a copy to everyone. The
// game sends packets from every player to every other one, so members link
// to each other too (signalled through the owner); until such a link is up,
// or if it can't be made, the owner passes their packets on. When the owner
// leaves, the next member takes the room over, as Steam would. Each link has
// two data channels: reliable ordered and unreliable unordered. On the wire:
//   [0][channel][data]             a packet from the link's other end
//   [3][to u32][channel][data]     member -> owner: pass on to `to`
//   [4][from u32][channel][data]   owner -> member: passed on from `from`
//   [1][f64] ping, [2][f64] pong, [5][JSON] lobby messages
(function () {
	"use strict";
	const RTC_CONFIG = { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }] };
	const OWN_RELAY = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/relay`;
	const PUBLIC_RELAY = "wss://0.peerjs.com/peerjs?key=peerjs&version=1.5.4";
	// The site's relay only takes ids starting "mcweb-"; "sf-" keeps room codes apart.
	const ID_PREFIX = "mcweb-sf-";
	const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
	// No I, L or O: codes are read aloud.
	const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ";
	const CODE_LENGTH = 4;
	const cleanCode = (code) => String(code || "").toUpperCase().replace(/[^A-Z]/g, "");
	// A room's Steam lobby id is its code as a number (1 + base-23 digits).
	const codeToLobby = (code) => {
		let n = 0;
		for (const ch of code) { const d = CODE_LETTERS.indexOf(ch); if (d < 0) return 0; n = n * CODE_LETTERS.length + d; }
		return code.length === CODE_LENGTH ? n + 1 : 0;
	};
	const lobbyToCode = (lobby) => {
		let n = lobby - 1, code = "";
		for (let i = 0; i < CODE_LENGTH; i++) { code = CODE_LETTERS[n % CODE_LETTERS.length] + code; n = Math.floor(n / CODE_LETTERS.length); }
		return code;
	};
	const JOIN_TIMEOUT_MS = 25000;
	const DIRECT_WAIT_MS = 8000;
	const SILENT_MS = 12000; // a link we hear nothing from this long is gone
	const HIGH_WATER = 2 * 1048576;
	const RELIABLE_LIMIT = 8 * 1048576;
	const MAX_PLAYERS = 8;
	// Steam's LobbyEnter_t responses.
	const ENTER = { OK: 1, NO_ROOM: 2, FULL: 4, ERROR: 5 };

	const randomText = (length, alphabet = ALPHABET) => Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => alphabet[b % alphabet.length]).join("");
	const newConnectionId = () => "dc_" + randomText(10);
	const plain = (d) => ({ type: d.type, sdp: d.sdp });
	// PeerJS's public server drops offers not shaped like its own library's.
	const signal = (sdp, connectionId) => ({ sdp, type: "data", connectionId, label: connectionId, serialization: "binary", reliable: true });
	const gathered = (pc) => new Promise((resolve) => {
		if (pc.iceGatheringState === "complete") return resolve();
		const timer = setTimeout(resolve, 6000);
		pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(timer); resolve(); } });
	});
	const encoder = new TextEncoder(), decoder = new TextDecoder();
	const clean = (s) => String(s ?? "").replace(/[\t\n\r]/g, " ");

	// Short-lived relay (TURN) credentials from the site, for signed-in players.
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
	// Tests only: sfNetTest.noPublic keeps everything on the site's own relay.
	const publicAllowed = () => !globalThis.sfNetTest?.noPublic;
	async function openRelayAny(id, onMessage, onClose) {
		try { return await openRelay(id, onMessage, onClose, false); } catch (e) {
			if (e.code === "taken" || !publicAllowed()) throw e;
			return openRelay(id, onMessage, onClose, true);
		}
	}

	// ---- this player ----
	let me = 0;
	let account = { id: "", name: "" };
	const myName = () => clean(account.name || "Player").slice(0, 32) || "Player";

	// ---- events for the game (MCWebSF_NextEvent) and packets (MCWebSF_Receive) ----
	const events = [];
	let packets = []; // { from, channel, data }, read from packetHead
	let packetHead = 0;
	let packetBytes = 0;
	const PACKETS_MAX = 4096;
	const UNRELIABLE_BACKLOG = 512;
	const CLIENT_INIT = 5;
	let onChange = () => {};
	const changed = () => { try { onChange(state()); } catch (e) { console.error(e); } };
	const emit = (text) => events.push(text);
	// Rounds of the online match, for the game page's status line: each new map is a
	// MapChange message from the host to every friend (P2PPackageHandler: a u32 time, then
	// the message type, MapChange = 18).
	const MAP_CHANGE = 18;
	let rounds = 0, roundsRoom = null, lastMapChange = "";
	function noteRound(bytes) {
		if (bytes.length < 5 || bytes[4] !== MAP_CHANGE) return;
		const key = bytes.subarray(0, Math.min(bytes.length, 16)).join(",");
		if (key === lastMapChange) return; // (the same message, to the next friend)
		lastMapChange = key;
		if (roundsRoom !== room.code) { roundsRoom = room.code; rounds = 0; }
		rounds++;
	}
	function deliver(from, channel, data, unreliable) {
		if (!room || !room.members.includes(from) || data.length < 5) return;
		const type = data[4];
		if (type === MAP_CHANGE && from !== room.owner) return;
		// Unity drains channel 1 before channel 0 in a match. Keep the host's
		// initial map snapshot and the following map change in the same FIFO.
		if (from === room.owner && type === CLIENT_INIT) channel = 1;
		if (unreliable && packets.length - packetHead >= UNRELIABLE_BACKLOG) return;
		while (packets.length - packetHead >= PACKETS_MAX || packetBytes + data.byteLength > RELIABLE_LIMIT) {
			if (unreliable) return;
			const at = packets.findIndex((packet, i) => i >= packetHead && packet?.unreliable);
			if (at < 0) { end("Too many queued game updates. Rejoin the room."); return; }
			packetBytes -= packets[at].data.byteLength;
			packets.splice(at, 1);
		}
		if (!room.owned && from === room.owner) noteRound(data);
		packets.push({ from, channel, data, unreliable });
		packetBytes += data.byteLength;
	}

	// ---- links: one peer connection each, usable once both channels are open ----
	const links = new Map(); // peer id -> link
	function makeLink(peer, pc) {
		const link = { peer, pc, rel: null, unrel: null, open: false, closed: false, heard: performance.now(), rtt: 0, queue: [], queuedBytes: 0, early: [] };
		return link;
	}
	function wire(link, channel) {
		channel.binaryType = "arraybuffer";
		if (channel.label.endsWith("-u")) link.unrel = channel; else link.rel = channel;
		channel.addEventListener("open", () => maybeOpen(link));
		channel.addEventListener("close", () => drop(link));
		channel.addEventListener("bufferedamountlow", () => flush(link));
		channel.bufferedAmountLowThreshold = HIGH_WATER / 4;
		const unreliable = channel.label.endsWith("-u");
		channel.addEventListener("message", (e) => receive(link, e.data, unreliable));
		if (channel.readyState === "open") maybeOpen(link);
	}
	function maybeOpen(link) {
		if (link.open || link.closed || link.rel?.readyState !== "open" || link.unrel?.readyState !== "open") return;
		link.open = true;
		link.heard = performance.now();
		link.onOpen?.();
		for (const [data, unreliable] of link.early.splice(0)) receive(link, data, unreliable);
		changed();
	}
	function receive(link, data, unreliable) {
		if (link.closed || link.retired || !(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > RELIABLE_LIMIT) return;
		link.heard = performance.now();
		if (!link.open) {
			if (link.early.length < 256) link.early.push([data, unreliable]);
			else if (!unreliable) drop(link);
			return;
		}
		const bytes = new Uint8Array(data);
		const kind = bytes[0];
		if (kind === 0 && bytes.length >= 2) {
			if (link.peer) deliver(link.peer, bytes[1], bytes.subarray(2), unreliable);
		} else if (kind === 3 && bytes.length >= 6) {
			// Pass a member's packet on (this page holds the room).
			const to = new DataView(data).getUint32(1, true);
			if (!room?.owned || !link.peer) return;
			if (to === me) { deliver(link.peer, bytes[5], bytes.subarray(6), unreliable); return; }
			const out = new Uint8Array(bytes.length);
			out.set(bytes);
			out[0] = 4;
			new DataView(out.buffer).setUint32(1, link.peer, true);
			sendRaw(links.get(to), out, !unreliable);
		} else if (kind === 4 && bytes.length >= 6) {
			if (!room?.owned && link.peer === room?.owner) deliver(new DataView(data).getUint32(1, true), bytes[5], bytes.subarray(6), unreliable);
		} else if (kind === 1 && bytes.length === 9) {
			bytes[0] = 2;
			try { link.unrel.send(bytes); } catch { }
		} else if (kind === 2 && bytes.length === 9) {
			const rtt = performance.now() - new DataView(data).getFloat64(1, true);
			link.rtt = link.rtt ? link.rtt * 0.8 + rtt * 0.2 : rtt;
		} else if (kind === 5) {
			let message;
			try { message = JSON.parse(decoder.decode(bytes.subarray(1))); } catch { return; }
			link.onMessage?.(message);
		}
	}
	function flush(link) {
		const ch = link.rel;
		while (link.queue.length && ch?.readyState === "open" && ch.bufferedAmount < HIGH_WATER) {
			const packet = link.queue.shift();
			link.queuedBytes -= packet.byteLength;
			try { ch.send(packet); } catch { drop(link); return; }
		}
	}
	function sendRaw(link, packet, reliable) {
		if (!link?.open) return false;
		if (!reliable) {
			// Unreliable: drop it rather than queue behind a congested channel.
			if (link.unrel.bufferedAmount < 64 * 1024) try { link.unrel.send(packet); } catch { }
			return true;
		}
		if (link.queuedBytes + packet.byteLength > RELIABLE_LIMIT) { drop(link); return false; }
		link.queuedBytes += packet.byteLength;
		link.queue.push(packet);
		flush(link);
		return !link.closed;
	}
	const control = (link, message) => sendRaw(link, Uint8Array.of(5, ...encoder.encode(JSON.stringify(message))), true);
	function drop(link) {
		if (link.closed) return;
		link.closed = true;
		link.queue.length = link.early.length = link.queuedBytes = 0;
		if (links.get(link.peer) === link) links.delete(link.peer);
		try { link.pc.close(); } catch { }
		link.onClose?.();
		changed();
	}
	setInterval(() => {
		const now = performance.now();
		const ping = new Uint8Array(9);
		ping[0] = 1;
		new DataView(ping.buffer).setFloat64(1, now, true);
		for (const link of [...links.values()]) {
			if (!link.open) continue;
			if (now - link.heard > SILENT_MS) { drop(link); continue; }
			try { link.unrel.send(ping); } catch { }
		}
	}, 1000);
	// Two channels on a new connection (the side that offers makes them).
	function channels(link) {
		wire(link, link.pc.createDataChannel("sf", { ordered: true }));
		wire(link, link.pc.createDataChannel("sf-u", { ordered: false, maxRetransmits: 0 }));
	}

	// ---- the room ----
	// room: { lobby, code, owned, owner, limit, joinable, members: [id], names: {id: name}, data: {k: v},
	//         relay, state: "registering" | "ready" | "unreachable", error }
	let room = null;
	let lastError = "";

	function snapshot() {
		return { t: "lobby", lobby: room.lobby, owner: room.owner, limit: room.limit, joinable: room.joinable, members: room.members.map((id) => [id, room.names[id] || "Player"]), data: room.data };
	}
	// The game's copy of the lobby, then what changed.
	function emitLobby(...after) {
		if (!room) return;
		let text = `lobby\t${room.lobby}\t${room.owner}\t${room.limit}\t${room.joinable ? 1 : 0}`;
		for (const id of room.members) text += `\nm\t${id}\t${clean(room.names[id] || "Player")}`;
		for (const [k, v] of Object.entries(room.data)) text += `\nd\t${clean(k)}\t${clean(v)}`;
		emit(text);
		for (const line of after) emit(line);
		changed();
	}
	// Owner: everyone gets the new lobby (and what changed).
	function share(change) {
		emitLobby(...(change ? [change] : []));
		const message = { ...snapshot(), change };
		for (const id of room.members) if (id !== me) control(links.get(id), message);
	}

	// ---- owning the room ----
	async function create(max) {
		leave();
		const r = room = { lobby: 0, code: null, owned: true, owner: me, limit: Math.max(1, Math.min(MAX_PLAYERS, max | 0 || MAX_PLAYERS)), joinable: true,
			members: [me], names: { [me]: myName() }, data: {}, relay: null, state: "registering", error: "" };
		changed();
		for (let attempt = 0; attempt < 8 && room === r; attempt++) {
			const code = randomText(CODE_LENGTH, CODE_LETTERS);
			try {
				await hold(r, code);
				if (room !== r) return;
				emit(`created\t${r.lobby}`);
				emitLobby();
				return;
			} catch (e) {
				if (e.code !== "taken") { r.error = e.message; break; }
			}
		}
		if (room !== r) return;
		room = null;
		lastError = r.error || "Couldn't get a room code. Try again.";
		emit(`created\t0\t${clean(lastError)}`);
		changed();
	}
	// Holds a room code on the relay (a new room, or one taken over).
	async function hold(r, code) {
		const relay = await openRelayAny(ID_PREFIX + code, (m) => onOffer(r, m), () => {
			if (room !== r || r.relay !== relay) return;
			r.relay = null;
			r.state = "unreachable";
			r.error = "Lost the matchmaking service. Players already in the room stay connected.";
			changed();
		});
		if (room !== r) { relay.close(); return; }
		r.relay = relay;
		r.code = code;
		r.lobby = codeToLobby(code);
		r.state = "ready";
		r.error = "";
	}
	async function onOffer(r, message) {
		if (message.type !== "OFFER" || !message.src || !message.payload?.sdp || room !== r || !r.owned) return;
		const connectionId = String(message.payload.connectionId || "dc_sf");
		const refuse = (reason) => r.relay?.send({ type: "ANSWER", dst: message.src, payload: { connectionId, refused: reason } });
		if (!r.joinable) return refuse("closed");
		if (r.members.length + pending(r) >= Math.min(r.limit, MAX_PLAYERS)) return refuse("full");
		let config = RTC_CONFIG;
		if (message.payload.relay) {
			// A player retrying through the relay: drop the direct attempt it replaces.
			for (const link of r.joining || []) if (link.src === message.src && link.connectionId === message.payload.replaces && !link.open) drop(link);
			try { config = { iceServers: [...RTC_CONFIG.iceServers, ...(await relayConfig()).iceServers] }; } catch { }
			if (room !== r) return;
		}
		const pc = new RTCPeerConnection(config);
		const link = makeLink(0, pc);
		link.src = message.src;
		link.connectionId = connectionId;
		(r.joining ||= new Set()).add(link);
		link.onClose = () => r.joining.delete(link);
		link.onMessage = (m) => {
			// The joiner says who it is; then it's a member.
			if (m.t !== "hello" || link.peer || room !== r || !r.owned) return;
			const id = m.id >>> 0;
			r.joining.delete(link);
			if (!id || r.members.includes(id) || r.members.length >= Math.min(r.limit, MAX_PLAYERS)) { control(link, { t: "refused", why: "full" }); setTimeout(() => drop(link), 500); return; }
			link.peer = id;
			links.set(id, link);
			r.members.push(id);
			r.names[id] = clean(m.name).slice(0, 32) || "Player";
			link.onMessage = (m2) => ownerMessage(r, link, m2);
			link.onClose = () => memberGone(r, id, link);
			share(`member\tentered\t${id}`);
		};
		pc.addEventListener("datachannel", (e) => wire(link, e.channel));
		pc.addEventListener("connectionstatechange", () => { if (pc.connectionState === "failed") drop(link); });
		setTimeout(() => { if (!link.peer) drop(link); }, JOIN_TIMEOUT_MS + 20000);
		try {
			await pc.setRemoteDescription(message.payload.sdp);
			await pc.setLocalDescription(await pc.createAnswer());
			await gathered(pc);
			r.relay?.send({ type: "ANSWER", dst: message.src, payload: signal(plain(pc.localDescription), connectionId) });
		} catch {
			drop(link);
		}
	}
	const pending = (r) => [...(r.joining || [])].filter((l) => l.open).length;
	// What members ask of the owner: pass signalling on to another member.
	function ownerMessage(r, link, m) {
		if (m.t === "sig" && r.members.includes(m.to >>> 0)) control(links.get(m.to >>> 0), { ...m, from: link.peer });
		else if (m.t === "bye") drop(link);
		else memberMessage(link, m);
	}
	function memberGone(r, id, link) {
		if (room !== r || links.get(id) && links.get(id) !== link) return;
		const at = r.members.indexOf(id);
		if (at < 0) return;
		r.members.splice(at, 1);
		delete r.names[id];
		if (r.owned) share(`member\tleft\t${id}`);
	}

	// ---- joining by code ----
	const REFUSED = {
		full: [ENTER.FULL, "That room is full."],
		closed: [ENTER.ERROR, "That room isn't taking players right now."],
	};
	let joining = null; // { lobby, done }
	function join(lobby) {
		lobby >>>= 0;
		const code = lobbyToCode(lobby);
		leave();
		const attemptState = joining = { lobby, done: false };
		const timers = [];
		let joinRelay = null, current = null;
		const finish = () => { attemptState.done = true; for (const t of timers) clearTimeout(t); joinRelay?.close(); if (joining === attemptState) joining = null; };
		attemptState.cancel = () => { finish(); if (current) drop(current); };
		const fail = (message, response = ENTER.ERROR) => {
			if (attemptState.done) return;
			finish();
			if (current) drop(current);
			lastError = message;
			emit(`entered\t${response}\t${lobby}\t${clean(message)}`);
			changed();
		};
		if (!lobby || codeToLobby(code) !== lobby) { setTimeout(() => fail("A room code is 4 letters.", ENTER.NO_ROOM), 0); return; }
		const attempt = (config, relayed) => {
			const pc = new RTCPeerConnection(config);
			pc.connectionId = newConnectionId();
			pc.relayed = relayed;
			const link = makeLink(0, pc);
			link.onOpen = () => { if (current === link) control(link, { t: "hello", id: me, name: myName() }); };
			link.onMessage = (m) => {
				if (current !== link || attemptState.done) return;
				if (m.t === "refused") return fail((REFUSED[m.why] || REFUSED.full)[1], (REFUSED[m.why] || REFUSED.full)[0]);
				if (m.t !== "lobby" || !m.members?.some(([id]) => id === me)) return;
				// In: this link is the one to the owner.
				finish();
				link.peer = m.owner >>> 0;
				links.set(link.peer, link);
				room = { lobby, code, owned: false, owner: link.peer, limit: m.limit, joinable: m.joinable, members: [], names: {}, data: {}, relay: null, state: "ready", error: "" };
				link.onMessage = (m2) => memberMessage(link, m2);
				link.onClose = () => ownerGone(link);
				emit(`entered\t${ENTER.OK}\t${lobby}`);
				applyLobby(m, true);
			};
			link.onClose = () => { if (current === link && !attemptState.done) fail("Lost the connection to the room."); };
			channels(link);
			pc.addEventListener("connectionstatechange", () => {
				if (pc.connectionState !== "failed") return;
				if (link.open || current !== link || attemptState.done) return drop(link);
				if (!relayed) throughRelay(); else fail("Couldn't reach the room, even through the relay. Try again.");
			});
			return link;
		};
		const offer = async (link, extra) => {
			const pc = link.pc;
			await pc.setLocalDescription(await pc.createOffer());
			await gathered(pc);
			if (attemptState.done || current !== link) return;
			joinRelay.send({ type: "OFFER", dst: ID_PREFIX + code, payload: { ...signal(plain(pc.localDescription), pc.connectionId), ...extra } });
			timers.push(setTimeout(() => {
				if (current !== link || attemptState.done) return;
				if (pc.answered && !pc.relayed) throughRelay();
				else fail(pc.relayed ? "Couldn't reach the room, even through the relay. Try again." : "The room didn't answer. Try again.");
			}, JOIN_TIMEOUT_MS));
		};
		const throughRelay = async () => {
			const old = current;
			if (attemptState.done || old.pc.relayed || old.retrying) return;
			old.retrying = true;
			let config;
			try { config = await relayConfig(); } catch (e) { return fail(`Couldn't connect directly (a network blocks it). ${e.message}`); }
			if (attemptState.done || old !== current) return;
			old.onClose = null;
			current = attempt({ iceServers: config.iceServers, iceTransportPolicy: config.policy }, true);
			drop(old);
			await offer(current, { relay: true, replaces: old.pc.connectionId });
		};
		current = attempt(RTC_CONFIG, false);
		(async () => {
			let usePublic = false;
			const onRelay = (message) => {
				if (attemptState.done) return;
				const link = current;
				if (message.type === "ANSWER" && message.payload?.connectionId === link.pc.connectionId && message.payload.refused) {
					const [response, text] = REFUSED[message.payload.refused] || REFUSED.full;
					fail(text, response);
				} else if (message.type === "ANSWER" && message.payload?.sdp) {
					if (message.payload.connectionId !== link.pc.connectionId || link.pc.answered) return;
					link.pc.answered = true;
					link.pc.setRemoteDescription(message.payload.sdp).catch(() => fail("The room's answer didn't work. Try again."));
					if (!link.pc.relayed) timers.push(setTimeout(() => { if (link === current && !link.open) throughRelay(); }, DIRECT_WAIT_MS));
				} else if (message.type === "EXPIRE") {
					// The room may be on the other matchmaking service.
					if (!usePublic && publicAllowed()) { usePublic = true; joinRelay.close(); connectRelay().then(() => offer(current)).catch((e) => fail(e.message)); }
					else fail(`No open room has the code ${code}.`, ENTER.NO_ROOM);
				}
			};
			const connectRelay = async () => { joinRelay = await openRelay(ID_PREFIX + "j-" + randomText(12), onRelay, null, usePublic); if (attemptState.done) joinRelay.close(); };
			try { await connectRelay(); } catch (e) {
				if (!publicAllowed()) throw e;
				usePublic = true;
				await connectRelay();
			}
			if (!attemptState.done) await offer(current);
		})().catch((e) => fail(String(e?.message || e)));
	}

	// A lobby copy from the owner (or a member taking over).
	function applyLobby(m, first) {
		if (!room || room.owned) return;
		const before = new Set(room.members);
		room.owner = m.owner >>> 0;
		room.limit = m.limit | 0;
		room.joinable = !!m.joinable;
		room.members = m.members.map(([id]) => id >>> 0);
		room.names = Object.fromEntries(m.members.map(([id, name]) => [id >>> 0, clean(name)]));
		room.data = m.data && typeof m.data === "object" ? m.data : {};
		const after = [];
		const [, what, who] = String(m.change || "").split("	");
		const seen = what === "left" ? !before.has(who >>> 0) : what === "entered" ? before.has(who >>> 0) : false;
		if (m.change && !seen) after.push(m.change);
		else if (!m.change && !first) after.push("data");
		emitLobby(...after);
		// Links to the other members: the newer one of each pair offers.
		const mine = room.members.indexOf(me);
		room.members.forEach((id, at) => {
			if (id === me || id === room.owner || links.get(id)) return;
			if (at < mine) meshOffer(id);
		});
		for (const id of before) if (!room.members.includes(id) && id !== room.owner) { const l = links.get(id); if (l) drop(l); }
	}
	// What the owner (or another member, through the owner) says to a member.
	function memberMessage(link, m) {
		if (!room) return;
		if (m.t === "lobby" && link.peer === room.owner) applyLobby(m, false);
		else if (m.t === "closed" && link.peer === room.owner) drop(link);
		else if (m.t === "sig") onSignal(m);
	}

	// ---- links between members (signalled through the owner) ----
	const meshes = new Map(); // peer -> link while connecting
	async function meshOffer(peer, relayed = false) {
		if (!room || meshes.has(peer) && !relayed) return;
		let config = RTC_CONFIG;
		if (relayed) { try { const c = await relayConfig(); config = { iceServers: c.iceServers, iceTransportPolicy: c.policy }; } catch { return; } }
		const pc = new RTCPeerConnection(config);
		const link = makeLink(peer, pc);
		link.connectionId = newConnectionId();
		meshes.set(peer, link);
		meshWire(link, relayed);
		channels(link);
		try {
			await pc.setLocalDescription(await pc.createOffer());
			await gathered(pc);
			viaOwner({ t: "sig", to: peer, kind: "offer", id: link.connectionId, relayed, sdp: plain(pc.localDescription) });
		} catch { drop(link); }
	}
	async function onSignal(m) {
		const peer = m.from >>> 0;
		if (!room || !room.members.includes(peer)) return;
		if (m.kind === "offer") {
			const old = meshes.get(peer);
			if (old && !old.open) drop(old);
			let config = RTC_CONFIG;
			if (m.relayed) { try { config = { iceServers: [...RTC_CONFIG.iceServers, ...(await relayConfig()).iceServers] }; } catch { } }
			const pc = new RTCPeerConnection(config);
			const link = makeLink(peer, pc);
			link.connectionId = m.id;
			meshes.set(peer, link);
			meshWire(link, true);
			pc.addEventListener("datachannel", (e) => wire(link, e.channel));
			try {
				await pc.setRemoteDescription(m.sdp);
				await pc.setLocalDescription(await pc.createAnswer());
				await gathered(pc);
				viaOwner({ t: "sig", to: peer, kind: "answer", id: m.id, sdp: plain(pc.localDescription) });
			} catch { drop(link); }
		} else if (m.kind === "answer") {
			const link = meshes.get(peer);
			if (link?.connectionId === m.id && !link.pc.currentRemoteDescription) link.pc.setRemoteDescription(m.sdp).catch(() => drop(link));
		}
	}
	function meshWire(link, relayed) {
		const peer = link.peer;
		link.onOpen = () => {
			if (meshes.get(peer) === link) meshes.delete(peer);
			const old = links.get(peer);
			if (old && old !== link) drop(old);
			links.set(peer, link);
			link.onMessage = (m) => memberMessage(link, m);
		};
		link.onClose = () => { if (meshes.get(peer) === link) meshes.delete(peer); };
		// Not open in time: once more through the TURN relay; then the owner passes packets on.
		setTimeout(() => {
			if (link.open || link.closed) return;
			drop(link);
			if (!relayed && room?.members.includes(peer) && !links.get(peer)) meshOffer(peer, true);
		}, relayed ? JOIN_TIMEOUT_MS : DIRECT_WAIT_MS + 6000);
		link.pc.addEventListener("connectionstatechange", () => { if (link.pc.connectionState === "failed") drop(link); });
	}
	function viaOwner(message) {
		if (room?.owned) return;
		control(links.get(room?.owner), message);
	}

	// ---- the owner is gone: the next member takes the room over ----
	function ownerGone(link) {
		const r = room;
		if (!r || r.owned || link.peer !== r.owner) return;
		const old = r.owner;
		const next = r.members.find((id) => id !== old);
		if (!next || next !== me && !links.get(next)?.open) {
			// No one to carry on with: out of the room.
			end("The host left.");
			return;
		}
		const left = r.members.filter((id) => id !== old && (id === me || links.get(id)?.open));
		r.members = r.members.filter((id) => left.includes(id));
		delete r.names[old];
		r.owner = next;
		for (const id of r.members) {
			const l = links.get(id);
			if (l && id !== me) { l.onMessage = (m) => (r.owned ? ownerMessage(r, l, m) : memberMessage(l, m)); l.onClose = () => (r.owned ? memberGone(r, id, l) : ownerGone(l)); }
		}
		if (next === me) {
			r.owned = true;
			r.state = "registering";
			share(`member\tleft\t${old}`);
			// The old owner's hold on the code ends with its connection; try for a while.
			(async () => {
				for (let attempt = 0; attempt < 10 && room === r; attempt++) {
					try { await hold(r, r.code); changed(); return; } catch (e) { if (e.code !== "taken") break; }
					await new Promise((res) => setTimeout(res, 3000));
				}
				if (room === r) { r.state = "unreachable"; r.error = "Couldn't keep the room code; friends already in stay connected."; changed(); }
			})();
		} else {
			emitLobby(`member\tleft\t${old}`);
		}
	}
	// Out of the room (the game hears "left").
	function end(why) {
		if (!room) return;
		lastError = why;
		close();
		emit("left");
		changed();
	}
	function close() {
		const r = room;
		room = null;
		packets = [];
		packetHead = 0;
		packetBytes = 0;
		if (!r) return;
		if (r.owned) for (const id of r.members) { if (id !== me) control(links.get(id), { t: "closed" }); }
		else control(links.get(r.owner), { t: "bye" });
		r.relay?.close();
		const all = [...links.values(), ...meshes.values(), ...(r.joining || [])];
		for (const link of all) link.retired = true;
		// Give "closed" a moment to go out.
		setTimeout(() => { for (const link of all) { link.onClose = null; drop(link); } }, 200);
		links.clear();
		meshes.clear();
	}
	function leave() {
		joining?.cancel();
		close();
		changed();
	}

	// ---- the page's join box ----
	let askHandler = null;
	function ask() {
		if (askHandler) askHandler((code) => {
			if (code == null) { emit("cancelled"); return; }
			const lobby = codeToLobby(cleanCode(code));
			if (!lobby) { emit("cancelled"); return; }
			emit(`invite\t${lobby}`);
			emit(`list\t${lobby}`);
		});
		else emit("cancelled");
	}

	// ---- for MCWebSteam (through MCWebSteam.jslib) ----
	function call(op, arg) {
		switch (op) {
			case "create": create(parseInt(arg, 10)); break;
			case "join": join(parseInt(arg, 10)); break;
			case "leave": leave(); break;
			case "limit": if (room?.owned) { room.limit = Math.max(1, Math.min(MAX_PLAYERS, parseInt(arg, 10) || MAX_PLAYERS)); share("data"); } break;
			case "data": if (room?.owned) { const at = arg.indexOf("\t"); room.data[at < 0 ? arg : arg.slice(0, at)] = at < 0 ? "" : arg.slice(at + 1); shareSoon(); } break;
			case "joinable": if (room?.owned) { room.joinable = arg === "1"; shareSoon(); } break;
			case "ask": ask(); break;
			case "achievement": onAchievement(arg); break;
		}
	}
	// The game sets several lobby values at once: one copy for all of them.
	let shareTimer = 0;
	function shareSoon() {
		if (shareTimer) return;
		shareTimer = setTimeout(() => { shareTimer = 0; if (room?.owned) share("data"); }, 0);
	}
	function send(to, reliable, channel, bytes) {
		if (!room || to === me) return false;
		if (room.owned && (bytes[4] === CLIENT_INIT || bytes[4] === MAP_CHANGE)) reliable = true;
		if (room.owned) noteRound(bytes);
		const direct = links.get(to);
		if (direct?.open) {
			const packet = new Uint8Array(bytes.length + 2);
			packet[1] = channel;
			packet.set(bytes, 2);
			return sendRaw(direct, packet, reliable);
		}
		if (room.owned || !room.members.includes(to)) return false;
		// Through the owner.
		const owner = links.get(room.owner);
		if (!owner?.open) return false;
		const packet = new Uint8Array(bytes.length + 6);
		packet[0] = 3;
		new DataView(packet.buffer).setUint32(1, to, true);
		packet[5] = channel;
		packet.set(bytes, 6);
		return sendRaw(owner, packet, reliable);
	}
	function receiveInto(heapU8, buffer, size, heap32, info) {
		const p = packets[packetHead];
		if (!p) { if (packetHead) { packets = []; packetHead = 0; } return -1; }
		if (p.data.length > size) return -(p.data.length + 1);
		packets[packetHead++] = undefined;
		packetBytes -= p.data.byteLength;
		if (packetHead >= 512 && packetHead * 2 >= packets.length) {
			packets = packets.slice(packetHead);
			packetHead = 0;
		}
		heapU8.set(p.data, buffer);
		heap32[info] = p.from;
		heap32[info + 1] = p.channel;
		return p.data.length;
	}
	function linked(peer) {
		const link = links.get(peer);
		if (link?.open) return 1;
		return room && !room.owned && room.members.includes(peer) && links.get(room.owner)?.open ? 2 : 0;
	}
	function state() {
		return {
			hosting: room?.owned ? room.state : "off", code: room?.code || null, error: room?.error || lastError,
			players: room ? room.members.length : 0, joined: room && !room.owned ? room.code : null,
			names: room ? room.members.map((id) => room.names[id] || "Player") : [],
			rounds: room && roundsRoom === room.code ? rounds : 0,
		};
	}
	let onAchievement = () => {};

	window.MCWebSFNet = {
		start: () => { if (!me) me = (crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff) || 1; return me; },
		name: () => myName(),
		call,
		peekEvent: () => (events.length ? events[0] : null),
		shiftEvent: () => { events.shift(); },
		send,
		receiveInto,
		linked,
		state,
		setAccount: (a) => { account = { id: String(a?.id ?? ""), name: String(a?.name ?? "") }; },
		// The page's code box: fn(answer) gets the typed code, or null when closed.
		onAsk: (fn) => { askHandler = fn; },
		onAchievement: (fn) => { onAchievement = fn; },
		onChange: (fn) => { onChange = fn; fn(state()); },
		leave,
		// Tests only.
		_codeToLobby: codeToLobby,
		_lobbyToCode: lobbyToCode,
	};
	addEventListener("pagehide", leave);
})();
