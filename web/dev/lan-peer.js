"use strict";

// Friends joining a world hosted in another browser tab, with no game server.
//
// The host's tab already runs the integrated server in a Worker. Each friend
// gets a WebRTC data channel to that tab; the page forwards the channel's
// packets to the Worker as a separate connection (Connection.openPeerServer)
// and the friend's game treats the channel as its server socket (mc-net.js,
// host "friend.mcweb"). Packets are the same whole packet bodies the Worker
// uses, split into chunks for the channel.
//
// Finding each other: the host registers a 6-letter world code on PeerJS's
// public signalling server and every friend types that code. The server only
// passes the two connection descriptions (which hold each side's addresses);
// game traffic never goes through it. It is contacted only once the host opens
// the invite panel or a friend presses CONNECT. If a network blocks it, the
// older hand-swapped long codes (invite, then reply) still work without it.
globalThis.mcWebLan = globalThis.mcWebLan || (() => {
  const CODE_PREFIX = "MCW1-";
  const CHUNK = 64 * 1024;
  const HIGH_WATER = 4 * 1024 * 1024;
  // Data-channel label of a joiner that accepts packet batches (see fromServerBatch).
  const BATCH_LABEL = "minecraft-b1";
  const GATHER_TIMEOUT_MS = 6000;
  const JOIN_TIMEOUT_MS = 25000;
  // STUN only tells each browser its own public address; no game data goes
  // through it. Without it, two Chromebooks can only find each other when the
  // network passes local (mDNS) addresses, which school networks often block.
  const RTC_CONFIG = { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }] };
  // When the direct connection hasn't opened this long after the host answers,
  // the friend tries again through the relay (TURN), which strict networks allow.
  const DIRECT_WAIT_MS = 8000;
  // Tests only: mcWebNetTest.noDirect makes every direct attempt fail.
  const directConfig = () => (globalThis.mcWebNetTest?.noDirect ? { iceServers: [], iceTransportPolicy: "relay" } : RTC_CONFIG);
  const newConnectionId = () => "dc_" + randomText(10, "abcdefghijklmnopqrstuvwxyz0123456789");
  // Matchmaking runs on this site's own server first (/api/relay); the public
  // PeerJS server is the fallback when ours can't be reached.
  const OWN_RELAY = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/relay`;
  const RELAY_URL = "wss://0.peerjs.com/peerjs";
  const RELAY_KEY = "peerjs";
  const RELAY_ID_PREFIX = "mcweb-";
  // No 0/O, 1/I/L: the code is read aloud and typed.
  const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const SHORT_LENGTH = 6;

  const randomText = (length, alphabet = ALPHABET) => {
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  };
  const cleanShortCode = (text) => String(text || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const isShortCode = (code) => code.length === SHORT_LENGTH && [...code].every((c) => ALPHABET.includes(c));

  // ---- long codes (no relay) ----

  const toBase64Url = (bytes) => {
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const fromBase64Url = (text) => {
    const clean = text.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(clean + "===".slice((clean.length + 3) % 4));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  };
  const pipe = async (bytes, stream) =>
    new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

  async function encodeCode(kind, description) {
    const json = JSON.stringify({ k: kind, t: description.type, s: description.sdp });
    return CODE_PREFIX + toBase64Url(await pipe(new TextEncoder().encode(json), new CompressionStream("deflate-raw")));
  }

  async function decodeCode(kind, code) {
    const text = String(code || "").replace(/\s+/g, "");
    if (!text.startsWith(CODE_PREFIX)) throw new Error("That isn't an MC-Web code.");
    let value;
    try {
      const json = new TextDecoder().decode(
        await pipe(fromBase64Url(text.slice(CODE_PREFIX.length)), new DecompressionStream("deflate-raw")));
      value = JSON.parse(json);
    } catch {
      throw new Error("That code is incomplete. Copy all of it and try again.");
    }
    if (value.k !== kind) {
      throw new Error(kind === "invite" ? "That's a reply code. You need your friend's invite code."
        : "That's an invite code. You need your friend's reply code.");
    }
    return { type: value.t, sdp: value.s };
  }

  /** Resolves once ICE gathering finishes (or times out), so one description holds every address. */
  const gathered = (pc) => new Promise((resolve) => {
    if (pc.iceGatheringState === "complete") return resolve();
    const timer = setTimeout(resolve, GATHER_TIMEOUT_MS);
    pc.addEventListener("icegatheringstatechange", () => {
      if (pc.iceGatheringState === "complete") { clearTimeout(timer); resolve(); }
    });
  });
  const plainDescription = (d) => ({ type: d.type, sdp: d.sdp });
  // The public PeerJS server silently drops an OFFER or ANSWER that isn't shaped like
  // its own library's (checked 2026-10-22: an offer needs type, connectionId, label and
  // serialization beside the SDP). Our relay passes the payload through untouched.
  const signal = (description, connectionId) => ({
    sdp: plainDescription(description), type: "data", connectionId, label: connectionId, serialization: "binary", reliable: true,
  });

  // ---- the relay (TURN), for when a direct connection is blocked ----

  // Short-lived relay credentials from the site (signed-in accounts, with
  // limits; server/turn.js), reused until shortly before they run out.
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

  // ---- signalling relay (PeerJS server protocol) ----

  /**
   * Opens a relay socket registered as `id`. Resolves once the server accepts
   * the id; rejects with error.code "taken" when someone else holds it.
   */
  function openRelay(id, onMessage, onClose, fallback = false) {
    return new Promise((resolve, reject) => {
      const token = randomText(12, "abcdefghijklmnopqrstuvwxyz0123456789");
      let ws;
      try {
        ws = new WebSocket(fallback
          ? `${RELAY_URL}?key=${RELAY_KEY}&id=${encodeURIComponent(id)}&token=${token}&version=1.5.4`
          : `${OWN_RELAY}?id=${encodeURIComponent(id)}`);
      } catch (e) {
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
          } else if (message.type === "ID-TAKEN") {
            fail("That code is already in use.", "taken");
          } else if (message.type === "ERROR") {
            fail("The matchmaking service refused the connection.", "unreachable");
          }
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

  // ---- framed channel: [1 byte more-follows][payload] ----
  // Header byte 2 is a one-chunk control message, sent only on BATCH_LABEL
  // channels, so peers that predate it never see one.

  function framedChannel(channel, onFrame, onControl = null) {
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = HIGH_WATER / 4;
    const queue = [];
    let parts = [];
    let partBytes = 0;
    const pump = () => {
      while (queue.length && channel.readyState === "open" && channel.bufferedAmount < HIGH_WATER) {
        channel.send(queue.shift());
      }
    };
    channel.addEventListener("bufferedamountlow", pump);
    channel.addEventListener("open", pump);
    channel.addEventListener("message", (event) => {
      if (typeof event.data === "string") return;
      const chunk = new Uint8Array(event.data);
      const body = chunk.subarray(1);
      if (chunk[0] === 2) {
        onControl?.(body);
        return;
      }
      if (chunk[0] === 1) {
        parts.push(body.slice());
        partBytes += body.length;
        return;
      }
      if (parts.length === 0) {
        onFrame(body);
        return;
      }
      const frame = new Uint8Array(partBytes + body.length);
      let offset = 0;
      for (const part of parts) { frame.set(part, offset); offset += part.length; }
      frame.set(body, offset);
      parts = [];
      partBytes = 0;
      onFrame(frame);
    });
    const send = (bytes) => {
      for (let offset = 0; offset < bytes.length || offset === 0; offset += CHUNK) {
        const end = Math.min(bytes.length, offset + CHUNK);
        const chunk = new Uint8Array(1 + end - offset);
        chunk[0] = end < bytes.length ? 1 : 0;
        chunk.set(bytes.subarray(offset, end), 1);
        queue.push(chunk);
        if (end >= bytes.length) break;
      }
      pump();
    };
    send.control = (bytes) => {
      const chunk = new Uint8Array(1 + bytes.length);
      chunk[0] = 2;
      chunk.set(bytes, 1);
      queue.push(chunk);
      pump();
    };
    return send;
  }

  /** Calls onPacket for each [4-byte big-endian length][packet] in a batch. */
  function forEachBatched(blob, onPacket) {
    for (let o = 0; o + 4 <= blob.length;) {
      const n = ((blob[o] << 24) | (blob[o + 1] << 16) | (blob[o + 2] << 8) | blob[o + 3]) >>> 0;
      o += 4;
      if (o + n > blob.length) break;
      onPacket(blob.subarray(o, o + n));
      o += n;
    }
  }

  // ---- host ----

  const friends = new Map(); // id -> {pc, channel, send, state, code?}
  let nextFriendId = 1;
  const listeners = new Set();
  const changed = () => { for (const listener of listeners) { try { listener(); } catch { /* UI only */ } } };
  const hostingWorld = () => globalThis.mcWebServer?.hostingWorld?.() === true;

  let relay = null;
  let worldCode = null;
  let relayState = "off"; // off | connecting | ready | unreachable
  let relayError = "";
  let relayStarting = null;

  function newFriend(pc) {
    const id = nextFriendId++;
    const friend = { id, pc, channel: null, send: null, state: "connecting", code: null };
    friends.set(id, friend);
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "failed" && friend.state !== "playing") {
        friend.state = "could not connect";
        changed();
      } else if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        dropFriend(id, true);
      }
    });
    return friend;
  }

  function attachHostChannel(friend, channel) {
    friend.channel = channel;
    friend.batched = channel.label === BATCH_LABEL;
    friend.send = framedChannel(channel, (bytes) => globalThis.mcWebServer?.sendPeer?.("packet", friend.id, bytes));
    const opened = () => {
      if (friend.state === "playing") return;
      friend.state = "playing";
      // Before the server is told, so it precedes every game packet.
      if (friend.batched) friend.send.control(Uint8Array.of(1));
      globalThis.mcWebServer?.sendPeer?.("open", friend.id);
      changed();
    };
    channel.addEventListener("open", opened);
    channel.addEventListener("close", () => dropFriend(friend.id, true));
    if (channel.readyState === "open") opened();
  }

  /** Registers a world code on the relay; friends join by typing it. */
  function startHosting() {
    if (relay) return Promise.resolve(worldCode);
    if (relayStarting) return relayStarting;
    if (!hostingWorld()) return Promise.reject(new Error("Open a world first."));
    relayState = "connecting";
    relayError = "";
    changed();
    relayStarting = (async () => {
      try {
        for (let attempt = 0; attempt < 5; attempt++) {
          const code = randomText(SHORT_LENGTH);
          try {
            relay = await openRelayAny(RELAY_ID_PREFIX + code, onHostRelayMessage, () => {
              relay = null;
              worldCode = null;
              relayState = hostingWorld() ? "unreachable" : "off";
              relayError = "Lost the connection to the matchmaking service. Friends already playing stay connected.";
              changed();
            });
            worldCode = code;
            relayState = "ready";
            changed();
            return code;
          } catch (e) {
            if (e.code !== "taken") throw e;
          }
        }
        throw new Error("Couldn't get a free world code. Try again.");
      } catch (e) {
        relayState = "unreachable";
        relayError = e.message;
        changed();
        throw e;
      } finally {
        relayStarting = null;
      }
    })();
    return relayStarting;
  }

  function stopHosting() {
    relay?.close();
    relay = null;
    worldCode = null;
    relayState = "off";
    changed();
  }

  async function onHostRelayMessage(message) {
    if (message.type !== "OFFER" || !message.src || !message.payload?.sdp) return;
    if (!hostingWorld()) return;
    // A friend retrying through the relay: use it too, in case this network is the
    // strict one, and drop their direct attempt.
    let config = RTC_CONFIG;
    if (message.payload.relay) {
      for (const f of friends.values()) {
        if (f.connectionId && f.connectionId === message.payload.replaces && f.state !== "playing") dropFriend(f.id, false);
      }
      try {
        config = { iceServers: [...RTC_CONFIG.iceServers, ...(await relayConfig()).iceServers] };
      } catch { /* the friend's side of the relay may be enough */ }
    }
    const pc = new RTCPeerConnection(config);
    const friend = newFriend(pc);
    friend.connectionId = String(message.payload.connectionId || "");
    pc.addEventListener("datachannel", (event) => attachHostChannel(friend, event.channel));
    changed();
    try {
      await pc.setRemoteDescription(message.payload.sdp);
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      relay?.send({ type: "ANSWER", dst: message.src, payload: signal(pc.localDescription, message.payload.connectionId || "dc_mcweb") });
    } catch {
      dropFriend(friend.id, false);
    }
  }

  /** Long-code fallback: an invite that holds the whole connection description. */
  async function createInvite() {
    if (!hostingWorld()) throw new Error("Open a world first.");
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const friend = newFriend(pc);
    friend.state = "waiting for reply";
    attachHostChannel(friend, pc.createDataChannel("minecraft", { ordered: true }));
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    friend.code = await encodeCode("invite", pc.localDescription);
    changed();
    return { id: friend.id, code: friend.code };
  }

  async function acceptReply(id, code) {
    const friend = friends.get(id);
    if (!friend) throw new Error("That invite was cancelled. Make a new one.");
    await friend.pc.setRemoteDescription(await decodeCode("reply", code));
    friend.state = "connecting";
    changed();
  }

  function dropFriend(id, notifyServer) {
    const friend = friends.get(id);
    if (!friend) return;
    friends.delete(id);
    if (notifyServer && friend.state === "playing") globalThis.mcWebServer?.sendPeer?.("close", id);
    try { friend.channel?.close(); } catch { /* already closed */ }
    // Let the channel's close reach the friend before the transport goes away.
    setTimeout(() => { try { friend.pc.close(); } catch { /* already closed */ } }, 500);
    changed();
  }

  /** The host left the world or closed the tab: every friend is disconnected. */
  function closeWorld() {
    for (const id of Array.from(friends.keys())) dropFriend(id, false);
    stopHosting();
  }

  function fromServer(id, bytes) {
    friends.get(id)?.send?.(bytes);
  }

  /** A batch of one friend's packets from the server Worker (server-worker.js). */
  function fromServerBatch(id, blob) {
    const friend = friends.get(id);
    if (!friend?.send) return;
    if (friend.batched) friend.send(blob);
    else forEachBatched(blob, (bytes) => friend.send(bytes));
  }

  function serverClosed(id) {
    dropFriend(id, false);
  }

  let wasHosting = false;
  setInterval(() => {
    const hosting = hostingWorld();
    if (wasHosting && !hosting) closeWorld();
    wasHosting = hosting;
  }, 500);
  addEventListener("pagehide", closeWorld);

  // ---- friend (joiner) ----

  let joinPc = null;
  let joinChannel = null;
  let joinSend = null;
  let joinReceiver = null;
  let joinClosed = null;
  let joinRelay = null;
  let joinState = "idle";
  let joinSession = 0; // bumped by resetJoin: answers for an older join are ignored
  let joinError = "";

  const setJoinState = (state, error = "") => {
    joinState = state;
    joinError = error;
    changed();
  };

  function resetJoin() {
    joinSession++;
    joinRelay?.close();
    joinRelay = null;
    try { joinPc?.close(); } catch { /* replaced */ }
    joinPc = null;
    joinChannel = null;
    joinSend = null;
  }

  function attachJoinChannel(pc, channel) {
    joinChannel = channel;
    // Per packet until the host says it sends batches (never, for an old host).
    let batched = false;
    joinSend = framedChannel(
      channel,
      (bytes) => {
        if (!batched) joinReceiver?.(bytes);
        else forEachBatched(bytes, (packet) => joinReceiver?.(packet));
      },
      (control) => {
        if (channel.label === BATCH_LABEL && control[0] === 1) batched = true;
      },
    );
    const opened = () => {
      if (pc !== joinPc) return;
      joinRelay?.close();
      joinRelay = null;
      setJoinState("connected");
    };
    channel.addEventListener("open", opened);
    channel.addEventListener("close", () => {
      if (pc !== joinPc) return;
      setJoinState("closed");
      joinClosed?.();
    });
    if (channel.readyState === "open") opened();
    // A host whose tab vanished never closes the channel; the transport
    // noticing the silence is the only signal.
    let silentTimer = null;
    pc.addEventListener("connectionstatechange", () => {
      if (pc !== joinPc) return;
      clearTimeout(silentTimer);
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        if (joinState === "connected") { setJoinState("closed"); joinClosed?.(); }
        else if (pc.retryThroughRelay) pc.retryThroughRelay();
        else setJoinState("could not connect", pc.relayed ? "Couldn't connect to your friend, even through the relay. Try again." : "Couldn't connect to your friend. You may need to be on the same network.");
      } else if (pc.connectionState === "disconnected" && joinState === "connected") {
        silentTimer = setTimeout(() => {
          if (pc === joinPc && pc.connectionState !== "connected") {
            try { channel.close(); } catch { /* closing anyway */ }
            setJoinState("closed");
            joinClosed?.();
          }
        }, 5000);
      }
    });
  }

  /**
   * Joins with a world code (6 letters) or, as a fallback, a long invite
   * code. Returns null for a world code, or the reply code to send back for a
   * long one.
   */
  /** Our relay first; the public one only if ours is unreachable. */
  async function openRelayAny(id, onMessage, onClose) {
    try {
      return await openRelay(id, onMessage, onClose);
    } catch (e) {
      if (e.code === "taken") throw e;
      return openRelay(id, onMessage, onClose, true);
    }
  }

  async function join(code, fallback = false) {
    const raw = String(code || "").trim();
    if (raw.replace(/\s+/g, "").startsWith(CODE_PREFIX)) return acceptInvite(raw);
    const short = cleanShortCode(raw);
    if (!isShortCode(short)) throw new Error("World codes are 6 letters and numbers, like K7P2QX.");
    resetJoin();
    const session = joinSession;
    const pc = joinPc = new RTCPeerConnection(directConfig());
    pc.connectionId = newConnectionId();
    attachJoinChannel(pc, pc.createDataChannel(BATCH_LABEL, { ordered: true }));
    setJoinState("finding host");
    let relayForJoin;
    try {
      relayForJoin = await openRelay(RELAY_ID_PREFIX + "f-" + randomText(12), (message) => {
        if (session !== joinSession) return;
        // The host may have registered on the other relay: try that one once.
        if (message.type === "EXPIRE" && !fallback && joinPc === pc) {
          relayForJoin?.close();
          join(code, true).catch(() => {});
          return;
        }
        const current = joinPc;
        // Older hosts don't send the connection id back.
        if (message.type === "ANSWER" && message.payload?.sdp && current
          && (!message.payload.connectionId || message.payload.connectionId === current.connectionId)) {
          current.setRemoteDescription(message.payload.sdp).catch(() =>
            setJoinState("could not connect", "Your friend's answer didn't work. Try again."));
          if (current.retryThroughRelay) {
            setJoinState("connecting");
            setTimeout(() => { if (current === joinPc && joinState === "connecting") current.retryThroughRelay?.(); }, DIRECT_WAIT_MS);
          }
        } else if (message.type === "EXPIRE") {
          setJoinState("could not connect", `No open world has the code ${short}. Check the code and that your friend's world is open.`);
        }
      }, null, fallback);
    } catch (e) {
      if (!fallback && session === joinSession && e.code !== "taken") return join(code, true);
      if (session === joinSession) setJoinState("could not connect", e.message + "");
      throw e;
    }
    if (session !== joinSession) { relayForJoin.close(); return null; }
    joinRelay = relayForJoin;
    pc.retryThroughRelay = () => throughRelay(session, short);
    await sendOffer(session, pc, short);
    return null;
  }

  async function sendOffer(session, pc, short) {
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    if (session !== joinSession || pc !== joinPc) return;
    const payload = signal(pc.localDescription, pc.connectionId);
    // The host uses the relay too, and forgets the direct attempt this replaces.
    if (pc.relayed) Object.assign(payload, { relay: true, replaces: pc.replaces });
    joinRelay?.send({ type: "OFFER", dst: RELAY_ID_PREFIX + short, payload });
    setTimeout(() => {
      if (session !== joinSession || pc !== joinPc || joinState === "connected") return;
      if (pc.retryThroughRelay && joinState === "connecting") { pc.retryThroughRelay(); return; }
      resetJoin();
      setJoinState("could not connect", pc.relayed ? "Couldn't connect to your friend, even through the relay. Try again."
        : "Your friend's world didn't answer. Check the code and try again.");
    }, JOIN_TIMEOUT_MS);
  }

  /** The direct connection didn't open (a strict network): once more through the relay. */
  async function throughRelay(session, short) {
    const old = joinPc;
    if (session !== joinSession || !old?.retryThroughRelay) return;
    old.retryThroughRelay = null;
    setJoinState("relaying");
    let config;
    try {
      config = await relayConfig();
    } catch (e) {
      if (session !== joinSession) return;
      resetJoin();
      setJoinState("could not connect", `Couldn't connect directly (one of your networks blocks it). ${e.message}`);
      return;
    }
    // The direct connection may have opened late after all.
    if (session !== joinSession || joinState === "connected") return;
    const pc = joinPc = new RTCPeerConnection({ iceServers: config.iceServers, iceTransportPolicy: config.policy });
    try { old.close(); } catch { /* replaced */ }
    pc.connectionId = newConnectionId();
    pc.relayed = true;
    pc.replaces = old.connectionId;
    attachJoinChannel(pc, pc.createDataChannel(BATCH_LABEL, { ordered: true }));
    await sendOffer(session, pc, short);
  }

  async function acceptInvite(code) {
    const offer = await decodeCode("invite", code);
    resetJoin();
    const pc = joinPc = new RTCPeerConnection(RTC_CONFIG);
    setJoinState("waiting for host");
    pc.addEventListener("datachannel", (event) => {
      if (pc === joinPc) attachJoinChannel(pc, event.channel);
    });
    await pc.setRemoteDescription(offer);
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    changed();
    return encodeCode("reply", pc.localDescription);
  }

  /** WebSocket-shaped view of the friend channel for mc-net.js. */
  function joinSocket() {
    if (!joinChannel || joinChannel.readyState !== "open") return null;
    const channel = joinChannel;
    let closed = false;
    const socket = {
      binaryType: "arraybuffer",
      onopen: null, onmessage: null, onerror: null, onclose: null,
      send(data) {
        if (typeof data === "string") return; // gateway control frames have no meaning here
        joinSend(data instanceof Uint8Array ? data : new Uint8Array(data));
      },
      close() {
        joinReceiver = null;
        try { channel.close(); } catch { /* already closed */ }
      },
    };
    joinReceiver = (bytes) => socket.onmessage?.({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) });
    joinClosed = () => {
      if (closed) return;
      closed = true;
      joinReceiver = null;
      socket.onclose?.({ code: 1000, reason: "Your friend closed the world" });
    };
    setTimeout(() => socket.onopen?.(), 0);
    return socket;
  }

  /** Joins the friend's world once the game has drawn its first frame. */
  function autoJoinWhenReady() {
    const timer = setInterval(() => {
      if (joinState !== "connected") {
        if (joinState === "closed" || joinState === "could not connect") clearInterval(timer);
        return;
      }
      if (!globalThis.mcWebFirstFrame || !globalThis.mcWebNet?.join) return;
      clearInterval(timer);
      const name = globalThis.mcWebDevProfile?.name || "Player";
      setTimeout(() => globalThis.mcWebNet.join(null, "friend.mcweb", 25565, name), 1500);
    }, 500);
  }

  return {
    startHosting, stopHosting, createInvite, acceptReply, dropFriend, fromServer, fromServerBatch, serverClosed,
    join, acceptInvite, joinSocket, autoJoinWhenReady,
    friends: () => Array.from(friends.values(), ({ id, state, code }) => ({ id, state, code })),
    hosting: () => ({ state: relayState, code: worldCode, error: relayError }),
    joinState: () => joinState,
    joinError: () => joinError,
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
})();
