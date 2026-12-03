// Stardew Valley's network in the browser. The game's co-op server and client
// (tools/stardew/project/Shims/BrowserNet.cs) send their messages here, and this page
// carries them:
//  - our farm: while it's open to co-op, the site's matchmaking has it under a
//    6-letter code; friends' pages reach it over WebRTC data channels, and each one
//    comes into the game as a connection;
//  - a friend's farm: found by its code (the game's Join → Enter Invite Code, or the
//    launcher's Join button), over a data channel.
// Channels connect directly where networks allow it, else through the site's relay.
// The matchmaking and channels are Terraria's (../../terraria/play/net.js).
// Records crossing the C# boundary: [kind:u8][connection:i32][length:i32][payload].
import {
	pump, deliverer, RTC_CONFIG, JOIN_TIMEOUT_MS, DIRECT_WAIT_MS, directConfig, randomText, newConnectionId,
	relayConfig, signal, openRelay, openRelayAny, gathered, plain, streamChannel,
} from "../../terraria/play/net.js";

const OUT = { DATA: 1, CONNECT: 2, CLOSE: 4, LISTEN: 8, UNLISTEN: 9, INVITE: 20, SCREENSHOT: 21, SCREENSHOTS: 22 };
const IN = { DATA: 1, OPENED: 2, FAILED: 3, CLOSED: 4, ACCEPT: 5, CODE: 8, JOIN: 9 };
// The site's relay only takes ids starting "mcweb-"; "stardew-" keeps farm codes
// apart from other games' codes.
const ID_PREFIX = "mcweb-stardew-";
// A farm that lost the matchmaking (or never reached it) tries again this often.
const RETRY_MS = 30000;

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();
const text = (s) => utf8.encode(String(s));
// What another page says about itself: one short line.
const line = (s, max = 40) => String(s ?? "").replace(/[\r\n]+/g, " ").slice(0, max);

export function createNetwork({ game, me = {}, onChange = () => {}, onInvite, onScreenshot, onScreenshots }) {
	const toGame = deliverer((batch) => game.NetDeliver(batch).catch((e) => console.error("[net] game", e?.message || String(e))));
	const clientLinks = new Map(); // the game's connection id (> 0) -> { send(bytes), close() }
	const joining = new Map(); // the game's connection id -> cancels a join still in progress
	const friendLinks = new Map(); // a friend's connection into our farm (id < 0) -> { send, close }
	let nextFriendId = -1;

	// Our farm, found through the matchmaking by its code.
	let listening = false;
	let relay = null;
	let farmCode = null;
	let hostState = "off"; // off | registering | ready | unreachable
	let hostError = "";
	let retry = null;
	const peers = new Set();
	// For the launcher's "played together": the code of the friend's farm we're on.
	let joinedCode = null;

	const state = () => ({ hosting: hostState, code: farmCode, error: hostError, friends: friendLinks.size, joined: joinedCode });
	const changed = () => { try { onChange(state()); } catch (e) { console.error(e); } };

	function fromGame({ kind, id, payload }) {
		if (kind === OUT.DATA) (id < 0 ? friendLinks : clientLinks).get(id)?.send(payload);
		else if (kind === OUT.CONNECT) connect(id, fromUtf8.decode(payload));
		else if (kind === OUT.CLOSE) {
			if (id < 0) {
				const link = friendLinks.get(id);
				friendLinks.delete(id);
				link?.close();
				changed();
				return;
			}
			// The game gave up waiting: stop joining so a late link doesn't linger.
			joining.get(id)?.();
			const link = clientLinks.get(id);
			clientLinks.delete(id);
			link?.close();
		} else if (kind === OUT.LISTEN) {
			listening = true;
			startHosting();
		} else if (kind === OUT.UNLISTEN) {
			listening = false;
			stopHosting();
		} else if (kind === OUT.INVITE) onInvite?.(farmCode);
		else if (kind === OUT.SCREENSHOT) onScreenshot?.(fromUtf8.decode(payload));
		else if (kind === OUT.SCREENSHOTS) onScreenshots?.();
	}

	function connect(id, target) {
		if (target.startsWith("code:")) joinFriend(id, target.slice(5));
		else toGame(IN.FAILED, id, text("Join with your friend's farm code."));
	}

	// ---- hosting: register our farm's code and let friends in ----

	async function startHosting() {
		clearTimeout(retry);
		if (relay || hostState === "registering" || !listening) return;
		hostState = "registering";
		hostError = "";
		changed();
		for (let attempt = 0; attempt < 5 && listening; attempt++) {
			const code = randomText(6);
			try {
				const opened = await openRelayAny(ID_PREFIX + code, onRelayMessage, () => {
					if (relay !== opened) return;
					relay = null;
					farmCode = null;
					hostState = listening ? "unreachable" : "off";
					hostError = "Lost the matchmaking service. Friends already on the farm stay connected.";
					toGame(IN.CODE, 0);
					changed();
					if (listening) retry = setTimeout(startHosting, RETRY_MS);
				});
				if (!listening) { opened.close(); break; }
				relay = opened;
				farmCode = code;
				hostState = "ready";
				toGame(IN.CODE, 0, text(code));
				changed();
				return;
			} catch (e) {
				if (e.code !== "taken") { hostError = e.message; break; }
			}
		}
		hostState = listening ? "unreachable" : "off";
		changed();
		if (listening) retry = setTimeout(startHosting, RETRY_MS);
	}

	function stopHosting() {
		clearTimeout(retry);
		const old = relay;
		relay = null;
		old?.close();
		farmCode = null;
		hostState = "off";
		hostError = "";
		for (const pc of peers) { try { pc.close(); } catch { /* closed */ } }
		peers.clear();
		// The game has let go of these already (its server stopped).
		for (const link of friendLinks.values()) link.close();
		friendLinks.clear();
		toGame(IN.CODE, 0);
		changed();
	}

	async function onRelayMessage(message) {
		if (message.type !== "OFFER" || !message.src || !message.payload?.sdp || !listening) return;
		let config = RTC_CONFIG;
		// A friend retrying through the relay: forget the direct attempt it replaces,
		// and use the relay too, in case this network is the one blocking.
		if (message.payload.relay) {
			for (const old of peers) {
				if (old.src !== message.src || old.connectionId !== message.payload.replaces || old.joined) continue;
				peers.delete(old);
				try { old.close(); } catch { /* closed */ }
			}
			try {
				config = { iceServers: [...RTC_CONFIG.iceServers, ...(await relayConfig()).iceServers] };
			} catch { /* the friend's side of the relay may be enough */ }
			if (!listening) return;
		}
		const pc = new RTCPeerConnection(config);
		pc.src = message.src;
		pc.connectionId = String(message.payload.connectionId || "dc_stardew");
		// Who it is (their site account and name), for the game's player list and bans.
		const who = `${line(message.payload.user, 64)}\n${line(message.payload.name)}`;
		peers.add(pc);
		pc.addEventListener("datachannel", (event) => {
			let id = 0;
			const stream = streamChannel(event.channel, (bytes) => { if (id) toGame(IN.DATA, id, bytes); }, () => {
				if (id && friendLinks.delete(id)) {
					toGame(IN.CLOSED, id);
					changed();
				}
				id = 0;
				peers.delete(pc);
				try { pc.close(); } catch { /* closed */ }
			});
			const opened = () => {
				if (id || !listening) return;
				pc.joined = true;
				id = nextFriendId--;
				friendLinks.set(id, {
					send: (bytes) => stream.send(bytes),
					close: () => {
						id = 0;
						stream.close();
						peers.delete(pc);
						try { pc.close(); } catch { /* closed */ }
					},
				});
				toGame(IN.ACCEPT, id, text(who));
				changed();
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
			relay?.send({ type: "ANSWER", dst: message.src, payload: { ...signal(plain(pc.localDescription), pc.connectionId), name: line(me.name) } });
		} catch {
			peers.delete(pc);
			try { pc.close(); } catch { /* closed */ }
		}
	}

	// ---- joining a friend's farm by code ----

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
			const channel = next.createDataChannel("stardew", { ordered: true });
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
				toGame(IN.OPENED, id, text(next.hostName || ""));
				joinedCode = code;
				changed();
			});
			next.addEventListener("connectionstatechange", () => {
				if (next !== pc || next.connectionState !== "failed") return;
				if (!next.relayed) throughRelay();
				else fail("Couldn't reach your friend's farm, even through the relay. Try again.");
			});
			return next;
		};

		const offer = async (attemptPc, extra) => {
			await attemptPc.setLocalDescription(await attemptPc.createOffer());
			await gathered(attemptPc);
			if (done || attemptPc !== pc) return;
			const payload = { ...signal(plain(attemptPc.localDescription), attemptPc.connectionId), user: line(me.id, 64), name: line(me.name), ...extra };
			joinRelay.send({ type: "OFFER", dst: ID_PREFIX + code, payload });
			timers.push(setTimeout(() => {
				if (attemptPc !== pc) return;
				if (attemptPc.answered && !attemptPc.relayed) throughRelay();
				else fail(attemptPc.relayed ? "Couldn't reach your friend's farm, even through the relay. Try again."
					: "Your friend's farm didn't answer. Check the code and try again.");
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
			pc.hostName = old.hostName;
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
					current.hostName = line(message.payload.name);
					current.setRemoteDescription(message.payload.sdp).catch(() => fail("Your friend's answer didn't work. Try again."));
					if (!current.relayed) timers.push(setTimeout(() => { if (current === pc) throughRelay(); }, DIRECT_WAIT_MS));
				} else if (message.type === "EXPIRE") {
					// The farm may be registered on the other matchmaking service.
					if (!usePublic) startOver();
					else fail(`No open farm has the code ${code}.`);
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

	addEventListener("pagehide", () => { listening = false; stopHosting(); });
	pump(game, fromGame);

	return {
		state,
		// The launcher's Join button: the game joins from its title screen.
		join: (code) => toGame(IN.JOIN, 0, text(code)),
	};
}
