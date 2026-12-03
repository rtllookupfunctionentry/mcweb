// Friends' worlds: the game's TCP streams between two browsers, with no server program.
//
// A game that opens its world (Open to LAN) binds a listener (io-worker.js `listen`);
// this page then holds a room on the MC-Web site's matchmaking (mcweb
// server/hzfriends.js: signed-in accounts only) under a 6-letter world code. A friend's
// game dials `<code>.friends.horizon` (`?server=`, from the site's Join button); its page
// finds the room by the code and the two pages link up over one WebRTC data channel
// (reliable, ordered; through the site's TURN relay when a network blocks the direct
// way). The site only passes the two connection descriptions.
//
// A link carries any number of streams, each an ordered byte stream both ways that
// either end can close, and only the friend opens them: every one lands in the host
// game's listener, nowhere else. On the wire (one message each, 32 KiB of data at most):
//   [1][u32 stream] open (friend)      [2][u32 stream] accepted (host)
//   [3][u32 stream][bytes] data        [4][u32 stream] closed
//   [5] ping                           [6] pong
// The I/O worker's side of it (fr-* messages) is described in io-worker.js.
const FRIEND_HOST = /^([a-z0-9]{6})\.friends\.horizon(?::\d{1,5})?$/i;
const ID = "mcweb-hz-";
const JOINER = /^mcweb-hz-j-([A-Za-z0-9_]{3,16})-[a-z0-9]{12}$/;
const RTC_CONFIG = { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }] };
// No 0/O, 1/I/L: the code is read aloud and typed.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const LOWER = "abcdefghijklmnopqrstuvwxyz0123456789";
const K = { OPEN: 1, ACCEPT: 2, DATA: 3, CLOSE: 4, PING: 5, PONG: 6 };
const MAX_GUESTS = 8;
const MAX_STREAMS = 8; // a friend's streams at once (the game uses one, two with a server ping)
const CHUNK = 32768;
const HIGH_WATER = 1 << 20;
const QUEUE_MAX = 64 << 20; // bytes waiting for a slow link before it is dropped
const MAX_SDP = 20000;
const JOIN_TIMEOUT_MS = 25000;
const DIRECT_WAIT_MS = 8000;
const ACCEPT_WAIT_MS = 15000;
const SILENT_MS = 25000; // a link we hear nothing from this long is gone
const IDLE_MS = 300000; // a link with no stream this long is closed (a joining game may still be loading)
const LISTEN_SETTLE_MS = 400; // (the game binds and drops a listener to pick a port)

const randomText = (length, alphabet) =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => alphabet[b % alphabet.length]).join("");
const plain = (d) => ({ type: d.type, sdp: d.sdp });
const gathered = (pc) =>
  new Promise((resolve) => {
    if (pc.iceGatheringState === "complete") return resolve();
    const timer = setTimeout(resolve, 6000);
    pc.addEventListener("icegatheringstatechange", () => {
      if (pc.iceGatheringState === "complete") {
        clearTimeout(timer);
        resolve();
      }
    });
  });

/** The page's side of friends' worlds: `fromIo` takes the I/O worker's fr-* messages. */
export function start({ host, params }) {
  let io = null;
  const now = () => performance.now();

  // ---- the site's matchmaking socket ----
  function openRelay(query, onMessage, onClose) {
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/horizon/friends?${query}`);
      } catch {
        return reject(new Error("Couldn't reach the site's matchmaking."));
      }
      let opened = false;
      let heartbeat = 0;
      const fail = (message, code) => {
        if (opened) return;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {}
        reject(Object.assign(new Error(message), { code }));
      };
      const timer = setTimeout(() => fail("The site's matchmaking didn't answer."), 10000);
      const relay = {
        send(message) {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
        },
        close() {
          clearInterval(heartbeat);
          try {
            ws.close();
          } catch {}
        },
      };
      ws.onmessage = (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!message || typeof message !== "object") return;
        if (!opened) {
          if (message.type === "OPEN") {
            opened = true;
            clearTimeout(timer);
            heartbeat = setInterval(() => relay.send({ type: "HEARTBEAT" }), 5000);
            resolve(relay);
          } else if (message.type === "ID-TAKEN") fail("That code is already in use.", "taken");
          return;
        }
        onMessage(message);
      };
      ws.onerror = () => fail("Couldn't reach the site's matchmaking. Are you signed in?");
      ws.onclose = () => {
        clearInterval(heartbeat);
        if (!opened) fail("Couldn't reach the site's matchmaking. Are you signed in?");
        else onClose?.();
      };
    });
  }

  // Short-lived relay (TURN) credentials from the site, for signed-in players.
  let turnServers = null;
  async function turn() {
    if (turnServers && turnServers.until > Date.now()) return turnServers;
    let res;
    let body = {};
    try {
      res = await fetch("/api/turn", {
        method: "POST",
        headers: { "content-type": "application/json", "x-launcher": "1" },
        body: "{}",
        credentials: "same-origin",
      });
      body = await res.json().catch(() => ({}));
    } catch {
      throw new Error("The site couldn't be reached.");
    }
    if (!res.ok || !Array.isArray(body.iceServers)) throw new Error(body.error || "The relay isn't available right now.");
    turnServers = {
      iceServers: body.iceServers,
      policy: body.policy || "relay",
      until: Date.now() + Math.max(60, (body.ttl || 0) - 600) * 1000,
    };
    return turnServers;
  }

  // ---- links (one peer connection and data channel each) and their streams ----
  const links = new Set();
  const streams = new Map(); // k (the I/O worker's name for a stream) -> { link, sid, pending, timer }
  let inSeq = 0;

  function makeLink(pc, hosting) {
    const link = {
      pc, hosting, dc: null, open: false, closed: false, n: 0, name: "", src: "",
      streams: new Map(), // stream id on the wire -> k
      nextSid: 1, queue: [], queued: 0, heard: now(), idleSince: now(), onOpen: null, onClose: null,
    };
    links.add(link);
    return link;
  }
  function wire(link, dc) {
    link.dc = dc;
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = HIGH_WATER / 4;
    const opened = () => {
      if (link.open || link.closed) return;
      link.open = true;
      link.heard = link.idleSince = now();
      link.onOpen?.();
    };
    dc.addEventListener("open", opened);
    dc.addEventListener("close", () => drop(link));
    dc.addEventListener("bufferedamountlow", () => flush(link));
    dc.addEventListener("message", (e) => receive(link, e.data));
    if (dc.readyState === "open") opened();
  }
  function flush(link) {
    const dc = link.dc;
    while (link.queue.length && dc?.readyState === "open" && dc.bufferedAmount < HIGH_WATER) {
      const packet = link.queue.shift();
      link.queued -= packet.length;
      try {
        dc.send(packet);
      } catch {
        return drop(link);
      }
    }
  }
  function enqueue(link, packet) {
    if (link.closed) return;
    link.queue.push(packet);
    link.queued += packet.length;
    if (link.queued > QUEUE_MAX) return drop(link);
    flush(link);
  }
  function control(link, kind, sid) {
    const packet = new Uint8Array(5);
    packet[0] = kind;
    new DataView(packet.buffer).setUint32(1, sid, true);
    enqueue(link, packet);
  }
  function endStream(k, tell) {
    const st = streams.get(k);
    if (!st) return;
    streams.delete(k);
    clearTimeout(st.timer);
    st.link.streams.delete(st.sid);
    if (tell) control(st.link, K.CLOSE, st.sid);
    if (!st.link.streams.size) {
      st.link.idleSince = now();
      if (!st.link.hosting) report(); // (out of the friend's world)
    }
  }
  function drop(link) {
    if (link.closed) return;
    link.closed = true;
    links.delete(link);
    for (const k of link.streams.values()) {
      clearTimeout(streams.get(k)?.timer);
      streams.delete(k);
      io?.postMessage({ type: "fr-close", k });
    }
    link.streams.clear();
    link.queue = [];
    try {
      link.pc.close();
    } catch {}
    link.onClose?.();
    report();
  }
  function receive(link, data) {
    if (link.closed) return;
    // Anything that isn't this protocol ends the link.
    if (!(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > CHUNK + 5) return drop(link);
    link.heard = now();
    const kind = new Uint8Array(data)[0];
    if (kind === K.PING) return enqueue(link, Uint8Array.of(K.PONG));
    if (kind === K.PONG) return;
    if (data.byteLength < 5) return drop(link);
    const sid = new DataView(data).getUint32(1, true);
    if (kind === K.OPEN) {
      // Only a friend opens streams, and only into the game's listener.
      if (!link.hosting) return drop(link);
      if (!listening || !io || link.streams.has(sid) || link.streams.size >= MAX_STREAMS) return control(link, K.CLOSE, sid);
      const k = `i${++inSeq}`;
      link.streams.set(sid, k);
      streams.set(k, { link, sid, pending: false, timer: 0 });
      control(link, K.ACCEPT, sid);
      io.postMessage({ type: "fr-in", k, peer: link.n });
      return;
    }
    const k = link.streams.get(sid);
    const st = k && streams.get(k);
    if (!st) return; // (a stream this end already closed)
    if (kind === K.ACCEPT) {
      if (link.hosting || !st.pending) return;
      st.pending = false;
      clearTimeout(st.timer);
      io?.postMessage({ type: "fr-open", k, ok: true });
      report();
    } else if (kind === K.DATA) {
      if (st.pending || data.byteLength === 5) return;
      const bytes = data.slice(5);
      io?.postMessage({ type: "fr-data", k, data: bytes }, [bytes]);
    } else if (kind === K.CLOSE) {
      endStream(k, false);
      io?.postMessage({ type: "fr-close", k });
    }
  }
  const sweep = setInterval(() => {
    const t = now();
    for (const link of [...links]) {
      if (!link.open) continue;
      if (t - link.heard > SILENT_MS) drop(link);
      else if (!link.streams.size && ((link.hosting && !listening) || t - link.idleSince > IDLE_MS)) drop(link);
      else enqueue(link, Uint8Array.of(K.PING));
    }
  }, 5000);

  // ---- hosting: the game has a listener ----
  let listening = false;
  let listenTimer = 0;
  let room = null; // { code, relay, state: "starting" | "ready" | "failed", error }
  let guestSeq = 0;
  const guests = () => [...links].filter((l) => l.hosting);

  function setListening(on) {
    listening = on;
    clearTimeout(listenTimer);
    listenTimer = setTimeout(() => {
      if (listening && !room) openRoom();
      else if (!listening && room) closeRoom();
    }, LISTEN_SETTLE_MS);
  }
  async function hold(r, code) {
    const relay = await openRelay(`host=${code}`, (m) => onOffer(r, m), () => {
      if (room !== r || r.relay !== relay) return;
      // Friends already in stay connected; the code comes back when the site does.
      r.relay = null;
      r.state = "failed";
      r.error = "Lost the site's matchmaking. Friends already in your world stay connected.";
      report();
      setTimeout(() => rehold(r), 5000);
    });
    if (room !== r) return relay.close();
    r.relay = relay;
    r.code = code;
    r.state = "ready";
    r.error = "";
    report();
  }
  async function rehold(r) {
    if (room !== r || r.relay) return;
    try {
      await hold(r, r.code);
    } catch {
      if (room === r && !r.relay) setTimeout(() => rehold(r), 15000);
    }
  }
  async function openRoom() {
    // Off the site there is no matchmaking: the world stays this browser's alone.
    if (!host?.account) return;
    const r = (room = { code: null, relay: null, state: "starting", error: "" });
    report();
    for (let attempt = 0; attempt < 6 && room === r; attempt++) {
      try {
        await hold(r, randomText(6, ALPHABET));
        return;
      } catch (e) {
        if (e.code !== "taken") {
          r.error = e.message;
          break;
        }
      }
    }
    if (room !== r) return;
    r.state = "failed";
    r.error ||= "Couldn't get a world code. Close the world to friends and open it again.";
    report();
  }
  function closeRoom() {
    const r = room;
    room = null;
    r?.relay?.close();
    report();
  }
  async function onOffer(r, message) {
    if (message.type !== "OFFER" || room !== r || !listening) return;
    // The site names each joiner's socket after its signed-in account; nothing else gets in.
    const src = String(message.src || "");
    const who = JOINER.exec(src);
    const p = message.payload;
    if (!who || !p || p.sdp?.type !== "offer" || typeof p.sdp.sdp !== "string" || p.sdp.sdp.length > MAX_SDP) return;
    const connectionId = String(p.connectionId || "").slice(0, 40);
    const refuse = (why) => r.relay?.send({ type: "ANSWER", dst: src, payload: { connectionId, refused: why } });
    // A joiner trying again (through the relay) replaces its first attempt.
    for (const link of guests()) if (link.src === src && !link.open) drop(link);
    if (guests().length >= MAX_GUESTS) return refuse("full");
    let config = RTC_CONFIG;
    if (p.relay) {
      try {
        config = { iceServers: [...RTC_CONFIG.iceServers, ...(await turn()).iceServers] };
      } catch {}
      if (room !== r) return;
    }
    const pc = new RTCPeerConnection(config);
    const link = makeLink(pc, true);
    link.src = src;
    link.name = who[1];
    link.n = guestSeq = (guestSeq % 65535) + 1;
    link.onOpen = report;
    pc.addEventListener("datachannel", (e) => {
      if (!link.dc && e.channel.label === "hz") wire(link, e.channel);
      else e.channel.close();
    });
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "failed") drop(link);
    });
    setTimeout(() => {
      if (!link.open) drop(link);
    }, JOIN_TIMEOUT_MS + 15000);
    try {
      await pc.setRemoteDescription({ type: "offer", sdp: p.sdp.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      r.relay?.send({ type: "ANSWER", dst: src, payload: { sdp: plain(pc.localDescription), connectionId } });
    } catch {
      drop(link);
    }
  }

  // ---- joining: the game dials <code>.friends.horizon ----
  const hostLinks = new Map(); // code -> { promise, link }
  const wanted = new Set(); // streams the game still waits for
  let joined = null;
  let joinError = "";

  function linkTo(code) {
    let entry = hostLinks.get(code);
    if (!entry) {
      entry = { promise: null, link: null };
      entry.promise = dial(code, entry);
      hostLinks.set(code, entry);
      entry.promise.catch(() => {
        if (hostLinks.get(code) === entry) hostLinks.delete(code);
      });
    }
    return entry.promise;
  }
  function dial(code, entry) {
    return new Promise((resolve, reject) => {
      const dst = ID + code;
      const timers = [];
      let done = false;
      let relay = null;
      let current = null;
      joinError = "";
      const finish = () => {
        done = true;
        for (const t of timers) clearTimeout(t);
        relay?.close();
      };
      const fail = (message) => {
        if (done) return;
        finish();
        if (current) {
          current.onClose = null;
          drop(current);
        }
        joinError = message;
        report();
        reject(new Error(message));
      };
      const attempt = (config, relayed) => {
        const pc = new RTCPeerConnection(config);
        const link = makeLink(pc, false);
        link.connectionId = `dc_${randomText(10, LOWER)}`;
        link.relayed = relayed;
        link.onOpen = () => {
          if (done || current !== link) return;
          finish();
          entry.link = link;
          joined = code;
          link.onClose = () => {
            if (hostLinks.get(code) === entry) hostLinks.delete(code);
            if (joined === code) joined = null;
          };
          report();
          resolve(link);
        };
        link.onClose = () => {
          if (current === link && !done) fail("Lost the connection to the world.");
        };
        wire(link, pc.createDataChannel("hz", { ordered: true }));
        pc.addEventListener("connectionstatechange", () => {
          if (pc.connectionState !== "failed") return;
          if (link.open || current !== link || done) return drop(link);
          if (!relayed) throughRelay();
          else fail("Couldn't reach the world, even through the relay. Try again.");
        });
        return link;
      };
      const offer = async (link, extra) => {
        const pc = link.pc;
        await pc.setLocalDescription(await pc.createOffer());
        await gathered(pc);
        if (done || current !== link) return;
        relay.send({ type: "OFFER", dst, payload: { sdp: plain(pc.localDescription), connectionId: link.connectionId, ...extra } });
        timers.push(
          setTimeout(() => {
            if (current !== link || done) return;
            if (link.answered && !link.relayed) throughRelay();
            else fail(link.relayed ? "Couldn't reach the world, even through the relay. Try again." : "The world didn't answer. Try again.");
          }, JOIN_TIMEOUT_MS),
        );
      };
      const throughRelay = async () => {
        const old = current;
        if (done || old.relayed || old.retrying) return;
        old.retrying = true;
        let config;
        try {
          config = await turn();
        } catch (e) {
          return fail(`Couldn't connect directly (a network blocks it). ${e.message}`);
        }
        if (done || old !== current) return;
        old.onClose = null;
        current = attempt({ iceServers: config.iceServers, iceTransportPolicy: config.policy }, true);
        drop(old);
        await offer(current, { relay: true });
      };
      const onRelay = (m) => {
        // Only the room's own socket answers.
        if (done || m.src !== dst) return;
        const link = current;
        if (m.type === "EXPIRE") return fail(`No open world has the code ${code}.`);
        if (m.type !== "ANSWER" || m.payload?.connectionId !== link.connectionId) return;
        if (m.payload.refused) return fail(m.payload.refused === "full" ? "That world is full." : "That world isn't taking players right now.");
        const sdp = m.payload.sdp;
        if (link.answered || sdp?.type !== "answer" || typeof sdp.sdp !== "string" || sdp.sdp.length > MAX_SDP) return;
        link.answered = true;
        link.pc.setRemoteDescription({ type: "answer", sdp: sdp.sdp }).catch(() => fail("The world's answer didn't work. Try again."));
        if (!link.relayed) {
          timers.push(
            setTimeout(() => {
              if (link === current && !link.open) throughRelay();
            }, DIRECT_WAIT_MS),
          );
        }
      };
      current = attempt(RTC_CONFIG, false);
      (async () => {
        relay = await openRelay("join=1", onRelay, null);
        if (done) return relay.close();
        await offer(current);
      })().catch((e) => fail(String(e?.message || e)));
    });
  }
  async function connectStream(k, code) {
    wanted.add(k);
    let link = null;
    try {
      link = await linkTo(code);
    } catch {}
    if (!wanted.delete(k)) return; // (the game gave up meanwhile)
    if (!link || link.closed) {
      io?.postMessage({ type: "fr-open", k, ok: false, why: "unreachable" });
      return;
    }
    const sid = link.nextSid++;
    const st = { link, sid, pending: true, timer: 0 };
    st.timer = setTimeout(() => {
      if (streams.get(k) !== st || !st.pending) return;
      endStream(k, true);
      io?.postMessage({ type: "fr-open", k, ok: false, why: "refused" });
    }, ACCEPT_WAIT_MS);
    streams.set(k, st);
    link.streams.set(sid, k);
    control(link, K.OPEN, sid);
  }

  // ---- what the game's page shows (mcweb web/games/horizon/horizon.js) ----
  function report() {
    try {
      host?.friends?.({
        hosting: room ? room.state : "off",
        code: room?.state === "ready" ? room.code : null,
        error: room?.error || "",
        guests: guests().filter((l) => l.open).map((l) => l.name),
        joined,
        // In the friend's world: the game has a stream to it (not just the link).
        inWorld: [...links].some((l) => !l.hosting && l.open && l.streams.size > 0),
        joinError,
      });
    } catch (e) {
      console.error(e);
    }
  }

  function fromIo(m, worker) {
    io = worker;
    if (!m || typeof m.type !== "string") return;
    if (m.type === "fr-listen") setListening(m.on === true);
    else if (m.type === "fr-connect") {
      if (typeof m.k === "string" && /^[A-Z0-9]{6}$/.test(m.code || "")) connectStream(m.k, m.code);
    } else if (m.type === "fr-data") {
      const st = streams.get(m.k);
      if (!st || st.pending || !(m.data instanceof ArrayBuffer)) return;
      const bytes = new Uint8Array(m.data);
      for (let at = 0; at < bytes.length; at += CHUNK) {
        const part = bytes.subarray(at, at + CHUNK);
        const packet = new Uint8Array(part.length + 5);
        packet[0] = K.DATA;
        new DataView(packet.buffer).setUint32(1, st.sid, true);
        packet.set(part, 5);
        enqueue(st.link, packet);
      }
    } else if (m.type === "fr-close") {
      wanted.delete(m.k);
      endStream(m.k, true);
    }
  }
  function stop() {
    clearInterval(sweep);
    clearTimeout(listenTimer);
    listening = false;
    if (room) closeRoom();
    for (const link of [...links]) {
      link.onClose = null;
      drop(link);
    }
  }
  addEventListener("pagehide", stop);

  // Joining from the site's Join button: link up while the game still loads.
  const ahead = FRIEND_HOST.exec(params.get("server") || "");
  if (ahead && host?.account) linkTo(ahead[1].toUpperCase()).catch(() => {});

  return { fromIo, stop };
}
