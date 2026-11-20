// PEAK's online play and voice chat in the browser. The game's Photon client
// (PUN 2) talks to MCWebNet (C#), which stands in for Photon's servers, and
// the game's Steam lobby code runs on a room on the MC-Web site's matchmaking
// relay, found by a 4-letter code (as The Escapists 2's, e2-net.js). The
// host's game runs the room. Photon's messages travel between the host's page
// and each friend's page over WebRTC data channels (TURN through the site
// when a network blocks direct connections). MCWebNet calls this script
// through MCWebPeakNet.jslib.
//
// The host's page holds the room: friends join it by code, and it keeps the
// member list and sends a copy to everyone. Everything goes through the host
// (Photon's rooms work that way), so members don't link to each other, and
// when the host leaves the room ends. Each link has two data channels:
// reliable ordered and unreliable unordered. On the wire:
//   [0][channel][data]             a packet from the link's other end
//   [3][u32 to][channel][data]     member -> host: pass this on to member `to`
//   [4][u32 from][channel][data]   host -> member: a packet from member `from`
//   [1][f64] ping, [2][f64] pong, [5][JSON] lobby messages
//
// Voice chat: each link also carries WebRTC audio. Friends send their
// microphone to the host; the host sends its own and passes each friend's on
// to the others (it offers the link again over the data channel when that
// changes: {t: "sdp"}), and says whose voice each audio stream is
// ({t: "voicemap"}). The game says, every frame, how loud and where each
// voice is (CharacterVoiceHandler -> MCWebVoice); this page plays it so
// (gain, stereo pan, the game's muffle filters) and says how loud it is now.
// The microphone is asked for only when hosting or joining a room.
(function () {
	"use strict";
	const RTC_CONFIG = { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }] };
	const OWN_RELAY = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/relay`;
	const PUBLIC_RELAY = "wss://0.peerjs.com/peerjs?key=peerjs&version=1.5.4";
	// The site's relay only takes ids starting "mcweb-"; "peak-" keeps room codes apart.
	const ID_PREFIX = "mcweb-peak-";
	const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
	// No I, L or O: codes are read aloud.
	const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ";
	const CODE_LENGTH = 4;
	const cleanCode = (code) => String(code || "").toUpperCase().replace(/[^A-Z]/g, "");
	// A room's lobby id is its code as a number (1 + base-23 digits); MCWebNet.LobbyToCode is the same.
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
	const MAX_PLAYERS = 4;
	// How a join ended (as Steam's LobbyEnter_t).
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
	// Tests only: peakNetTest.noPublic keeps everything on the site's own relay.
	const publicAllowed = () => !globalThis.peakNetTest?.noPublic;
	async function openRelayAny(id, onMessage, onClose) {
		try { return await openRelay(id, onMessage, onClose, false); } catch (e) {
			if (e.code === "taken" || !publicAllowed()) throw e;
			return openRelay(id, onMessage, onClose, true);
		}
	}

	// ---- this player ----
	let me = 0;
	let account = { id: "", name: "" };
	let myUid = ""; // Photon's UserId for this player (MCWebNet "me"): voices are matched by it
	const myName = () => clean(account.name || "Scout").slice(0, 32) || "Scout";

	// ---- events for the game (MCWebPeakNet_NextEvent) and packets (MCWebPeakNet_Receive) ----
	const events = [];
	let packets = []; // { from, channel, data }, read from packetHead
	let packetHead = 0;
	const PACKETS_MAX = 8192;
	let onChange = () => {};
	const changed = () => { try { onChange(state()); } catch (e) { console.error(e); } };
	const emit = (text) => events.push(text);
	function deliver(from, channel, data) {
		if (!room) return;
		if (packets.length - packetHead >= PACKETS_MAX) packetHead++;
		packets.push({ from, channel, data });
	}

	// ---- voice: the microphone, and the voices this page plays ----
	let audioCtx = null;
	const audio = () => {
		if (!audioCtx) {
			try { audioCtx = new AudioContext({ latencyHint: "interactive" }); } catch { return null; }
		}
		if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
		return audioCtx;
	};
	for (const type of ["pointerdown", "keydown"]) addEventListener(type, () => { if (audioCtx?.state === "suspended") audioCtx.resume().catch(() => {}); }, true);
	// mic: { stream, track, analyser, buf } | null; voiceState: "off" | "asking" | "on" | "denied" | "none"
	let mic = null, micAsk = null, voiceState = "off";
	async function ensureMic() {
		if (mic) return mic;
		if (micAsk) return micAsk;
		if (!navigator.mediaDevices?.getUserMedia) { voiceState = "none"; changed(); return null; }
		voiceState = "asking";
		changed();
		micAsk = (async () => {
			try {
				const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
				const track = stream.getAudioTracks()[0];
				if (!track) throw new Error("no track");
				track.enabled = false; // on while the game transmits (push to talk etc.)
				mic = { stream, track, analyser: null, buf: new Float32Array(256) };
				const c = audio();
				if (c) {
					mic.analyser = c.createAnalyser();
					mic.analyser.fftSize = 256;
					c.createMediaStreamSource(stream).connect(mic.analyser);
				}
				voiceState = "on";
			} catch (e) {
				voiceState = e?.name === "NotAllowedError" || e?.name === "SecurityError" ? "denied" : "none";
			}
			micAsk = null;
			changed();
			return mic;
		})();
		return micAsk;
	}
	function releaseMic() {
		if (mic) for (const t of mic.stream.getTracks()) t.stop();
		mic = null;
		voiceState = "off";
	}
	const peakOf = (analyser, buf) => {
		analyser.getFloatTimeDomainData(buf);
		let peak = 0;
		for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > peak) peak = v; }
		return peak;
	};

	// speakers: member id -> { stream, el, src, hp, lp, gain, pan, analyser, buf, level, at, used }
	const speakers = new Map();
	// Audio streams heard on links: stream id -> MediaStream (members: from the host).
	const heardStreams = new Map();
	let voiceMap = {}; // members: stream id -> member id (from the host)
	function dropSpeaker(id) {
		const s = speakers.get(id);
		if (!s) return;
		speakers.delete(id);
		try { s.src.disconnect(); s.pan.disconnect(); } catch { }
		try { s.el.srcObject = null; } catch { }
	}
	function speakerFor(id, stream) {
		let s = speakers.get(id);
		if (s && s.stream === stream) return s;
		if (s) dropSpeaker(id);
		const c = audio();
		if (!c || !stream?.getAudioTracks().length) return null;
		// Chrome plays a WebRTC stream through Web Audio only while a media element holds it too.
		const el = new Audio();
		el.muted = true;
		el.srcObject = stream;
		el.play?.().catch(() => {});
		const src = c.createMediaStreamSource(stream);
		const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 10;
		const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 22000;
		const gain = c.createGain(); gain.gain.value = 0;
		const pan = c.createStereoPanner();
		const analyser = c.createAnalyser(); analyser.fftSize = 256;
		src.connect(analyser);
		src.connect(hp).connect(lp).connect(gain).connect(pan).connect(c.destination);
		s = { stream, el, src, hp, lp, gain, pan, analyser, buf: new Float32Array(256), level: 0, at: 0, used: 0 };
		speakers.set(id, s);
		return s;
	}
	// The stream a member's voice comes in on, on this page.
	function streamOf(id) {
		if (!room) return null;
		if (room.owned) return links.get(id)?.voice || null;
		for (const [streamId, member] of Object.entries(voiceMap)) if (member === id && heardStreams.has(streamId)) return heardStreams.get(streamId);
		return null;
	}
	function memberByUid(uid) {
		if (!room || !uid) return 0;
		for (const id of room.members) if (id !== me && room.uids[id] === uid) return id;
		return 0;
	}
	// A friend's voice as the game would play it now; returns how loud it is (0..1).
	function voice(uid, volume, pan, lowpass, highpass) {
		const id = memberByUid(uid);
		if (!id) return 0;
		const stream = streamOf(id);
		const s = stream && speakerFor(id, stream);
		if (!s) return 0;
		const c = audioCtx, t = c.currentTime;
		const v = Number.isFinite(volume) ? Math.max(0, Math.min(2, volume)) : 0;
		s.gain.gain.setTargetAtTime(v, t, 0.03);
		s.pan.pan.setTargetAtTime(Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0, t, 0.03);
		s.lp.frequency.setTargetAtTime(Math.max(20, Math.min(22000, lowpass || 22000)), t, 0.03);
		s.hp.frequency.setTargetAtTime(Math.max(10, Math.min(22000, highpass || 10)), t, 0.03);
		const now = performance.now();
		s.used = now;
		if (now - s.at > 12) { s.at = now; s.level = peakOf(s.analyser, s.buf); }
		return s.level * Math.min(1, v);
	}
	// This player's microphone, on while transmitting; returns its level (0..1).
	function voiceSelf(transmit) {
		if (!mic) return 0;
		if (mic.track.enabled !== !!transmit) mic.track.enabled = !!transmit;
		return transmit && mic.analyser ? peakOf(mic.analyser, mic.buf) : 0;
	}
	// Voices the game stopped asking about (that player isn't in the game now) go quiet.
	setInterval(() => {
		const now = performance.now();
		for (const s of speakers.values()) if (now - s.used > 1000 && audioCtx) s.gain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.05);
	}, 500);

	// ---- links: one peer connection each, usable once both channels are open ----
	const links = new Map(); // peer id -> link
	function makeLink(peer, pc) {
		const link = { peer, pc, rel: null, unrel: null, open: false, closed: false, heard: performance.now(), rtt: 0, queue: [], early: [], voice: null, forwards: new Map() };
		pc.addEventListener("track", (e) => onTrack(link, e));
		pc.addEventListener("negotiationneeded", () => renegotiate(link));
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
		if (link.closed || !(data instanceof ArrayBuffer) || !data.byteLength) return;
		link.heard = performance.now();
		if (!link.open) { if (link.early.length < 256) link.early.push([data, unreliable]); return; }
		const bytes = new Uint8Array(data);
		const kind = bytes[0];
		if (kind === 0 && bytes.length >= 2) {
			if (link.peer) deliver(link.peer, bytes[1], bytes.subarray(2));
		} else if (kind === 3 && bytes.length >= 6) {
			// Pass a member's packet on (this page holds the room).
			const to = new DataView(data).getUint32(1, true);
			if (!room?.owned || !link.peer) return;
			if (to === me) { deliver(link.peer, bytes[5], bytes.subarray(6)); return; }
			const out = new Uint8Array(bytes.length);
			out.set(bytes);
			out[0] = 4;
			new DataView(out.buffer).setUint32(1, link.peer, true);
			sendRaw(links.get(to), out, !unreliable);
		} else if (kind === 4 && bytes.length >= 6) {
			deliver(new DataView(data).getUint32(1, true), bytes[5], bytes.subarray(6));
		} else if (kind === 1 && bytes.length === 9) {
			bytes[0] = 2;
			try { link.unrel.send(bytes); } catch { }
		} else if (kind === 2 && bytes.length === 9) {
			const rtt = performance.now() - new DataView(data).getFloat64(1, true);
			link.rtt = link.rtt ? link.rtt * 0.8 + rtt * 0.2 : rtt;
		} else if (kind === 5) {
			let message;
			try { message = JSON.parse(decoder.decode(bytes.subarray(1))); } catch { return; }
			if (message.t === "sdp") return onSdp(link, message);
			link.onMessage?.(message);
		}
	}
	function flush(link) {
		const ch = link.rel;
		while (link.queue.length && ch?.readyState === "open" && ch.bufferedAmount < HIGH_WATER) ch.send(link.queue.shift());
	}
	function sendRaw(link, packet, reliable) {
		if (!link?.open) return false;
		if (!reliable) {
			// Unreliable: drop it rather than queue behind a congested channel.
			if (link.unrel.bufferedAmount < HIGH_WATER) try { link.unrel.send(packet); } catch { }
			return true;
		}
		link.queue.push(packet);
		flush(link);
		return true;
	}
	const control = (link, message) => sendRaw(link, Uint8Array.of(5, ...encoder.encode(JSON.stringify(message))), true);
	function drop(link) {
		if (link.closed) return;
		link.closed = true;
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
		wire(link, link.pc.createDataChannel("peak", { ordered: true }));
		wire(link, link.pc.createDataChannel("peak-u", { ordered: false, maxRetransmits: 0 }));
	}

	// ---- voice on the links ----
	function onTrack(link, e) {
		if (e.track.kind !== "audio") return;
		const stream = e.streams?.[0] || new MediaStream([e.track]);
		if (room?.owned) {
			// A member's microphone: played here, and passed on to the others.
			link.voice = stream;
			if (link.peer) forwardVoices();
		} else {
			heardStreams.set(stream.id, stream);
			e.track.addEventListener("ended", () => { if (heardStreams.get(stream.id) === stream) heardStreams.delete(stream.id); });
		}
	}
	// Host: every member gets every other member's voice (and the host's, from the start).
	function forwardVoices() {
		if (!room?.owned) return;
		for (const [to, link] of links) {
			if (!link.open || !link.peer) continue;
			for (const [from, sender] of [...link.forwards]) {
				const source = links.get(from);
				if (!source?.voice || !room.members.includes(from)) {
					try { link.pc.removeTrack(sender); } catch { }
					link.forwards.delete(from);
				}
			}
			for (const [from, source] of links) {
				if (from === to || !source.voice || link.forwards.has(from) || !room.members.includes(from)) continue;
				const track = source.voice.getAudioTracks()[0];
				if (!track) continue;
				try { link.forwards.set(from, link.pc.addTrack(track, source.voice)); } catch { }
			}
		}
		sendVoiceMap();
	}
	function sendVoiceMap() {
		if (!room?.owned) return;
		const map = {};
		if (mic) map[mic.stream.id] = me;
		for (const [id, link] of links) if (link.voice && room.members.includes(id)) map[link.voice.id] = id;
		for (const id of room.members) if (id !== me) control(links.get(id), { t: "voicemap", map });
	}
	// Host: the link's audio changed: offer it again over the data channel (the member answers).
	async function renegotiate(link) {
		if (!room?.owned || !link.open || !link.peer || link.closed) return;
		if (link.negotiating) { link.again = true; return; }
		if (link.pc.signalingState !== "stable") { link.again = true; return; }
		link.negotiating = true;
		try {
			await link.pc.setLocalDescription(await link.pc.createOffer());
			control(link, { t: "sdp", sdp: plain(link.pc.localDescription) });
		} catch {
			link.negotiating = false;
		}
	}
	async function onSdp(link, m) {
		if (!m.sdp?.type || link.closed) return;
		try {
			if (m.sdp.type === "offer") {
				if (room?.owned) return; // only the host offers again
				await link.pc.setRemoteDescription(m.sdp);
				await link.pc.setLocalDescription(await link.pc.createAnswer());
				control(link, { t: "sdp", sdp: plain(link.pc.localDescription) });
			} else if (m.sdp.type === "answer" && link.negotiating) {
				await link.pc.setRemoteDescription(m.sdp);
				link.negotiating = false;
				if (link.again) { link.again = false; renegotiate(link); }
			}
		} catch {
			link.negotiating = false;
		}
	}

	// ---- the room ----
	// room: { lobby, code, owned, owner, limit, joinable, members: [id], names: {id: name}, uids: {id: uid}, data: {k: v},
	//         relay, state: "registering" | "ready" | "unreachable", error }
	let room = null;
	let lastError = "";

	function snapshot() {
		return { t: "lobby", lobby: room.lobby, owner: room.owner, limit: room.limit, joinable: room.joinable,
			members: room.members.map((id) => [id, room.names[id] || "Scout", room.uids[id] || ""]), data: room.data };
	}
	// The game's copy of the lobby, then what changed.
	function emitLobby(...after) {
		if (!room) return;
		let text = `lobby\t${room.lobby}\t${room.owner}\t${room.limit}\t${room.joinable ? 1 : 0}`;
		for (const id of room.members) text += `\nm\t${id}\t${clean(room.names[id] || "Scout")}`;
		for (const [k, v] of Object.entries(room.data)) text += `\nd\t${clean(k)}\t${clean(v)}`;
		emit(text);
		for (const line of after) emit(line);
		changed();
	}
	// Host: everyone gets the new lobby (and what changed).
	function share(change) {
		emitLobby(...(change ? [change] : []));
		const message = { ...snapshot(), change };
		for (const id of room.members) if (id !== me) control(links.get(id), message);
	}

	// ---- owning the room ----
	async function create(max) {
		leave();
		const r = room = { lobby: 0, code: null, owned: true, owner: me, limit: Math.max(1, Math.min(MAX_PLAYERS, max | 0 || MAX_PLAYERS)), joinable: true,
			members: [me], names: { [me]: myName() }, uids: { [me]: myUid }, data: {}, relay: null, state: "registering", error: "" };
		changed();
		await ensureMic();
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
		releaseMic();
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
		const connectionId = String(message.payload.connectionId || "dc_peak");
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
			r.names[id] = clean(m.name).slice(0, 32) || "Scout";
			r.uids[id] = clean(m.uid).slice(0, 64);
			link.onMessage = (m2) => ownerMessage(r, link, m2);
			link.onClose = () => memberGone(r, id, link);
			share(`member\tentered\t${id}`);
			forwardVoices();
		};
		pc.addEventListener("datachannel", (e) => wire(link, e.channel));
		pc.addEventListener("connectionstatechange", () => { if (pc.connectionState === "failed") drop(link); });
		setTimeout(() => { if (!link.peer) drop(link); }, JOIN_TIMEOUT_MS + 20000);
		try {
			await pc.setRemoteDescription(message.payload.sdp);
			// The host's voice goes back on the audio line the joiner offered.
			if (mic) try { pc.addTrack(mic.track, mic.stream); } catch { }
			await pc.setLocalDescription(await pc.createAnswer());
			await gathered(pc);
			r.relay?.send({ type: "ANSWER", dst: message.src, payload: signal(plain(pc.localDescription), connectionId) });
		} catch {
			drop(link);
		}
	}
	const pending = (r) => [...(r.joining || [])].filter((l) => l.open).length;
	// What members tell the owner.
	function ownerMessage(r, link, m) {
		if (m.t === "bye") drop(link);
		else memberMessage(link, m);
	}
	function memberGone(r, id, link) {
		if (room !== r || links.get(id) && links.get(id) !== link) return;
		const at = r.members.indexOf(id);
		if (at < 0) return;
		r.members.splice(at, 1);
		delete r.names[id];
		delete r.uids[id];
		dropSpeaker(id);
		if (r.owned) { share(`member\tleft\t${id}`); forwardVoices(); }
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
		const fail = (message, response = ENTER.ERROR) => {
			if (attemptState.done) return;
			finish();
			if (current) drop(current);
			releaseMic();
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
			// The joiner's microphone (or an audio line to hear the others on).
			if (mic) pc.addTrack(mic.track, mic.stream);
			else pc.addTransceiver("audio", { direction: "recvonly" });
			link.onOpen = () => { if (current === link) control(link, { t: "hello", id: me, name: myName(), uid: myUid }); };
			link.onMessage = (m) => {
				if (current !== link || attemptState.done) return;
				if (m.t === "refused") return fail((REFUSED[m.why] || REFUSED.full)[1], (REFUSED[m.why] || REFUSED.full)[0]);
				if (m.t !== "lobby" || !m.members?.some(([id]) => id === me)) return;
				// In: this link is the one to the owner.
				finish();
				link.peer = m.owner >>> 0;
				links.set(link.peer, link);
				room = { lobby, code, owned: false, owner: link.peer, limit: m.limit, joinable: m.joinable, members: [], names: {}, uids: {}, data: {}, relay: null, state: "ready", error: "" };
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
		(async () => {
			await ensureMic();
			if (attemptState.done) return;
			current = attempt(RTC_CONFIG, false);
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

	// A lobby copy from the owner.
	function applyLobby(m, first) {
		if (!room || room.owned) return;
		const before = new Set(room.members);
		room.owner = m.owner >>> 0;
		room.limit = m.limit | 0;
		room.joinable = !!m.joinable;
		room.members = m.members.map(([id]) => id >>> 0);
		room.names = Object.fromEntries(m.members.map(([id, name]) => [id >>> 0, clean(name)]));
		room.uids = Object.fromEntries(m.members.map(([id, , uid]) => [id >>> 0, clean(uid)]));
		room.data = m.data && typeof m.data === "object" ? m.data : {};
		for (const id of [...speakers.keys()]) if (!room.members.includes(id)) dropSpeaker(id);
		const after = [];
		const [, what, who] = String(m.change || "").split("\t");
		const seen = what === "left" ? !before.has(who >>> 0) : what === "entered" ? before.has(who >>> 0) : false;
		if (m.change && !seen) after.push(m.change);
		else if (!m.change && !first) after.push("data");
		emitLobby(...after);
	}
	// What the owner says to a member.
	function memberMessage(link, m) {
		if (!room) return;
		if (m.t === "lobby" && link.peer === room.owner) applyLobby(m, false);
		else if (m.t === "voicemap" && link.peer === room.owner && m.map && typeof m.map === "object") voiceMap = Object.fromEntries(Object.entries(m.map).map(([k, v]) => [k, v >>> 0]));
		else if (m.t === "closed" && link.peer === room.owner) drop(link);
	}

	// ---- the host is gone: the room ends (the host's game was running it) ----
	function ownerGone(link) {
		if (!room || room.owned || link.peer !== room.owner) return;
		end("The host left.");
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
		for (const id of [...speakers.keys()]) dropSpeaker(id);
		heardStreams.clear();
		voiceMap = {};
		releaseMic();
		if (!r) return;
		if (r.owned) for (const id of r.members) { if (id !== me) control(links.get(id), { t: "closed" }); }
		else control(links.get(r.owner), { t: "bye" });
		r.relay?.close();
		const all = [...links.values(), ...(r.joining || [])];
		// Give "closed" a moment to go out.
		setTimeout(() => { for (const link of all) { link.onClose = null; drop(link); } }, 200);
		links.clear();
	}
	function leave() {
		if (joining) { joining.done = true; joining = null; }
		close();
		changed();
	}

	// ---- the page's code box (the game's Join) ----
	let askHandler = null;
	// The game wants a room to join: the player types its code (or closes the
	// box). The game then joins it as it would a Steam invite ("invite").
	function ask() {
		if (askHandler) askHandler((code) => {
			const lobby = code == null ? 0 : codeToLobby(cleanCode(code));
			emit(lobby ? `invite\t${lobby}` : "cancelled");
		});
		else emit("cancelled");
	}
	// The game's "copy code" / "invite friends": the page shows the code (and copies it).
	let codeHandler = null;
	function showCode(copy) {
		const code = room?.code || (room ? lobbyToCode(room.lobby) : "");
		if (code) codeHandler?.(code, copy);
	}

	// ---- for MCWebNet (through MCWebPeakNet.jslib) ----
	function call(op, arg) {
		switch (op) {
			case "me": myUid = clean(arg).slice(0, 64); if (room) room.uids[me] = myUid; break;
			case "create": create(parseInt(arg, 10)); break;
			case "join": join(parseInt(arg, 10)); break;
			case "leave": leave(); break;
			case "limit": if (room?.owned) { room.limit = Math.max(1, Math.min(MAX_PLAYERS, parseInt(arg, 10) || MAX_PLAYERS)); share("data"); } break;
			case "data": if (room?.owned) { const at = arg.indexOf("\t"); room.data[at < 0 ? arg : arg.slice(0, at)] = at < 0 ? "" : arg.slice(at + 1); shareSoon(); } break;
			case "joinable": if (room?.owned) { room.joinable = arg === "1"; shareSoon(); } break;
			case "ask": ask(); break;
			case "showcode": showCode(arg === "1"); break;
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
		heapU8.set(p.data, buffer);
		heap32[info] = p.from;
		heap32[info + 1] = p.channel;
		return p.data.length;
	}
	function state() {
		return {
			hosting: room?.owned ? room.state : "off", code: room?.code || null, error: room?.error || lastError,
			players: room ? room.members.length : 0, joined: room && !room.owned ? room.code : null,
			names: room ? room.members.map((id) => room.names[id] || "Scout") : [],
			voice: voiceState,
		};
	}
	window.MCWebPeakNet = {
		start: () => { if (!me) me = (crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff) || 1; return me; },
		name: () => myName(),
		call,
		peekEvent: () => (events.length ? events[0] : null),
		shiftEvent: () => { events.shift(); },
		send,
		receiveInto,
		voice,
		voiceSelf,
		state,
		setAccount: (a) => { account = { id: String(a?.id ?? ""), name: String(a?.shown || a?.name || "") }; },
		// The page's code box: fn(answer) gets the typed code, or null when closed.
		onAsk: (fn) => { askHandler = fn; },
		// fn(code, copy): the game asked to show (and copy) the room's code.
		onShowCode: (fn) => { codeHandler = fn; },
		onChange: (fn) => { onChange = fn; fn(state()); },
		leave,
		// Tests only.
		_codeToLobby: codeToLobby,
		_lobbyToCode: lobbyToCode,
	};
	addEventListener("pagehide", leave);
})();
