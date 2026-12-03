// Calls: a peer-to-peer WebRTC mesh (everyone in a room connects to everyone
// else, up to 8 people). Signalling goes through the launcher's live socket;
// voice, camera and screen go straight between browsers. While the direct
// path to someone isn't up (it's still connecting, it dropped, or a network
// between you blocks it), voice goes through the site instead ("voice through
// the site", below); the direct connection keeps retrying, and the TURN relay
// is used if the site has one (/api/turn, capped in rt/turn.js). Nothing is
// recorded. The microphone opens when you join, the camera and the screen
// only when you turn them on.
//
// Each connection has three fixed transceivers (voice, camera, screen), so
// turning video on or off is a replaceTrack, not a renegotiation. Offers and
// answers follow the "perfect negotiation" pattern, one message at a time per
// connection, so ICE restarts from both ends can't collide.
(() => {
  const S = (globalThis.LauncherSocial ||= {});
  if (S.voice) return;
  const core = S.core;
  const STUN = [
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  ];
  const SLOTS = ["audio", "cam", "screen"]; // transceivers, in m-line order
  const CONNECT_MS = 15_000; // a connection that isn't up by then gets the next recovery step
  const RETRY_MS = 60_000; // a connection that gave up tries again after this
  const RELAY_TTL_S = 3600; // relay credentials for calls; renewed 10 minutes before they run out
  const RING_MS = 35_000;
  const NO_ANSWER_MS = 60_000;
  const VOL_STORE = "launcher_voice_volumes";
  const DEV_STORE = "launcher_voice_devices";
  const load = (key) => { try { return JSON.parse(localStorage.getItem(key) || "{}") || {}; } catch { return {}; } };
  const save = (key, val) => { try { localStorage.setItem(key, JSON.stringify(val)); } catch {} };
  const volumes = load(VOL_STORE);
  const devices = load(DEV_STORE); // {mic, cam}: device ids picked on this computer

  const v = {
    room: null, // room id while connected
    target: null, // {channel}|{party}|{with}
    label: "",
    server: null,
    members: [],
    peers: new Map(), // conn -> peer (see makePeer)
    speaking: new Set(), // conns (and "me")
    muted: false,
    deaf: false,
    pttDown: false,
    joining: false,
    reconnecting: false, // the socket dropped; rejoining when it's back
    since: 0, // when this tab joined the room
    rang: false, // this tab started the call and rang the others
    cam: false, // sending my camera
    screen: false, // sending my screen
    local: { cam: null, screen: null }, // my own camera / screen streams (previews)
    incoming: null, // {room, from, party, at}: someone is calling
    error: "",
    micError: "",
    camError: "",
    relayError: "",
    needsClick: false, // the browser held back call sound until a click
  };
  S.voice = v;
  const changed = () => core.emit("voice", v);

  let mic = null;
  let localAnalyser = null;
  let audioCtx = null;
  const ctx = () => (audioCtx ||= new AudioContext());
  const sites = new Map(); // conn -> their voice coming through the site (siteIn)

  const me = () => v.members.find((m) => m.conn === core.conn);
  const memberOf = (conn) => v.members.find((m) => m.conn === conn);
  /** Whether my microphone should be sending right now. */
  function micLive() {
    const self = me();
    if (!mic || v.muted || v.deaf || self?.smute || self?.speak === false) return false;
    return core.pref("ptt") ? v.pttDown : true;
  }
  function applyMic() {
    const live = micLive();
    for (const t of mic?.getAudioTracks() || []) t.enabled = live;
  }
  function applyAudio() {
    for (const [conn, p] of v.peers) {
      if (!p.audio) continue;
      p.audio.muted = v.deaf || !!memberOf(conn)?.smute;
      p.audio.volume = Math.max(0, Math.min(1, volumes[p.name] ?? 1));
    }
    for (const [conn, b] of sites) {
      const m = memberOf(conn);
      if (b.gain) b.gain.gain.value = v.deaf || m?.smute ? 0 : Math.max(0, Math.min(1, volumes[m?.name] ?? 1));
    }
  }
  v.volume = (name) => volumes[name] ?? 1;
  v.setVolume = (name, value) => {
    volumes[name] = value;
    save(VOL_STORE, volumes);
    applyAudio();
  };
  /** May I send voice and video here (not server-muted, allowed to speak)? */
  v.canSend = () => {
    const self = me();
    return !!v.room && !self?.smute && self?.speak !== false;
  };
  v.canShare = () => !!navigator.mediaDevices?.getDisplayMedia;
  v.canVideo = () => !!navigator.mediaDevices?.getUserMedia;

  // ---- microphone, camera and screen ----
  function mediaError(e, what) {
    const name = e?.name || "";
    if (name === "NotAllowedError" || name === "SecurityError") {
      return what === "microphone"
        ? "The browser is blocking your microphone. Allow it for this site (the icon at the left of the address bar), then press Try again. You can still listen."
        : "The browser is blocking your camera. Allow it for this site (the icon at the left of the address bar), then try again.";
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") return what === "microphone" ? "No microphone found. You can still listen." : "No camera found.";
    if (name === "NotReadableError" || name === "AbortError") return `Your ${what} is busy (another app or tab may be using it). Close that, then try again.`;
    return `Couldn't open your ${what}.`;
  }
  async function getMic() {
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    if (!devices.mic) return navigator.mediaDevices.getUserMedia({ audio });
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: devices.mic } } });
    } catch (e) {
      if (e?.name !== "OverconstrainedError" && e?.name !== "NotFoundError") throw e;
      delete devices.mic; // that microphone is gone: use the default one
      save(DEV_STORE, devices);
      return navigator.mediaDevices.getUserMedia({ audio });
    }
  }
  let micAsk = null;
  const openMic = () => (micAsk ||= askMic().finally(() => { micAsk = null; }));
  async function askMic() {
    v.micError = "";
    if (mic) return true;
    if (!navigator.mediaDevices?.getUserMedia) { v.micError = "This page can't use a microphone here. You can still listen."; return false; }
    let s;
    try { s = await getMic(); } catch (e) { v.micError = mediaError(e, "microphone"); return false; }
    if (!v.room && !v.joining && !v.reconnecting) { for (const t of s.getTracks()) t.stop(); return false; }
    mic = s;
    localAnalyser = analyse(s);
    const track = s.getAudioTracks()[0];
    track.onended = () => { if (mic === s) swapMic(); }; // unplugged
    applyMic();
    sendTrack("audio", track);
    startTap();
    return true;
  }
  async function swapMic() {
    const old = mic;
    mic = null;
    localAnalyser = null;
    stopTap();
    for (const t of old?.getTracks() || []) t.stop();
    sendTrack("audio", null);
    if (v.room) await openMic();
    changed();
  }
  v.retryMic = async () => { await openMic(); changed(); };

  function camConstraints() {
    const c = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } };
    if (devices.cam) c.deviceId = { ideal: devices.cam };
    return c;
  }
  function setLocal(slot, stream) {
    const track = stream.getVideoTracks()[0];
    // (a camera keeps moving and goes blurrier on a slow line or a busy CPU, instead of dropping to a
    // few frames a second; a screen keeps its detail)
    track.contentHint = slot === "screen" ? "detail" : "motion";
    // The browser's own "Stop sharing" button, or an unplugged camera.
    track.onended = () => { if (v.local[slot] === stream) stopLocal(slot); };
    for (const t of v.local[slot]?.getTracks() || []) t.stop();
    v.local[slot] = stream;
    v[slot] = true;
    sendTrack(slot, track);
    announceMedia();
    changed();
  }
  function stopLocal(slot) {
    const s = v.local[slot];
    v.local[slot] = null;
    v[slot] = false;
    for (const t of s?.getTracks() || []) t.stop();
    sendTrack(slot, null);
    announceMedia();
    changed();
  }
  v.toggleCam = async () => {
    if (v.cam) { stopLocal("cam"); return; }
    if (!v.canSend() || !v.canVideo()) return;
    v.camError = "";
    changed();
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: camConstraints() });
      if (!v.room) { for (const t of s.getTracks()) t.stop(); return; }
      setLocal("cam", s);
    } catch (e) { v.camError = mediaError(e, "camera"); changed(); }
  };
  v.toggleScreen = async () => {
    if (v.screen) { stopLocal("screen"); return; }
    if (!v.canSend()) return;
    if (!v.canShare()) { v.camError = "This browser can't share its screen."; changed(); return; }
    v.camError = "";
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 30 }, width: { max: 1920 }, height: { max: 1080 } },
        audio: false, selfBrowserSurface: "include", surfaceSwitching: "include",
      });
      if (!v.room) { for (const t of s.getTracks()) t.stop(); return; }
      setLocal("screen", s);
    } catch (e) {
      // Cancelling the browser's picker is not an error.
      if (e?.name !== "NotAllowedError" && e?.name !== "AbortError") { v.camError = "Couldn't share your screen."; changed(); }
    }
  };

  v.listDevices = async () => {
    try { return await navigator.mediaDevices.enumerateDevices(); } catch { return []; }
  };
  v.device = (kind) => devices[kind] || "";
  v.setDevice = async (kind, id) => {
    if (id) devices[kind] = id; else delete devices[kind];
    save(DEV_STORE, devices);
    if (kind === "mic" && mic) await swapMic();
    if (kind === "cam" && v.cam) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: camConstraints() });
        if (v.cam && v.room) setLocal("cam", s); else for (const t of s.getTracks()) t.stop();
      } catch (e) { v.camError = mediaError(e, "camera"); changed(); }
    }
  };

  function analyse(s) {
    try {
      const a = ctx().createAnalyser();
      a.fftSize = 512;
      ctx().createMediaStreamSource(s).connect(a);
      return a;
    } catch { return null; }
  }
  const buf = new Uint8Array(512);
  function level(a) {
    if (!a) return 0;
    a.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) { const x = (buf[i] - 128) / 128; sum += x * x; }
    return Math.sqrt(sum / buf.length);
  }
  // Speaking rings change often, so they get their own event: the UI updates
  // them in place instead of redrawing everything.
  setInterval(() => {
    if (!v.room) return;
    const next = new Set();
    if (micLive() && level(localAnalyser) > 0.04) next.add("me");
    for (const [conn, p] of v.peers) if (!v.deaf && level(p.analyser) > 0.03) next.add(conn);
    for (const [conn, b] of sites) if (!v.deaf && b.analyser && level(b.analyser) > 0.03) next.add(conn);
    if (next.size !== v.speaking.size || [...next].some((x) => !v.speaking.has(x))) { v.speaking = next; core.emit("voice-speaking", v); }
  }, 120);

  // ---- the relay ----
  let relay = null; // {iceServers, until}
  let relayAsk = null;
  let relayNoUntil = 0;
  function getRelay() {
    if (relay && relay.until > Date.now()) return Promise.resolve(relay);
    if (Date.now() < relayNoUntil) return Promise.resolve(null);
    relayAsk ||= core.api("turn", { ttl: RELAY_TTL_S }).then((out) => {
      relay = { iceServers: out.iceServers || [], until: Date.now() + Math.max(60, (out.ttl || 3600) - 600) * 1000 };
      v.relayError = "";
      return relay;
    }).catch((e) => {
      v.relayError = e.message;
      relayNoUntil = Date.now() + 10 * 60_000; // don't ask again for every person in the call
      return null;
    }).finally(() => { relayAsk = null; });
    return relayAsk;
  }
  const rtcConfig = () => ({ iceServers: relay && relay.until > Date.now() ? [...STUN, ...relay.iceServers] : STUN });

  // ---- voice through the site ----
  // While the direct connection to someone isn't up, my voice goes to them
  // through the live socket: Opus packets that the Hub (rt/index.js) passes on
  // as they come and never keeps. Only voice, only while I'm talking, and only
  // to the people who need it; camera and screen need the direct connection.
  // Each message costs the site a twentieth of a Durable Object request, and
  // the Hub stops passing them on past a daily cap. Needs WebCodecs.
  const SITE_BATCH = 3; // 20 ms packets a message
  const SITE_AHEAD = 0.1; // seconds buffered when a stretch of speech starts
  const SITE_HANG_MS = 700; // keep sending this long after my voice drops
  const SITE_SEEN_MS = 10_000; // someone reaches me through the site if I heard from them this recently
  const SITE_KEEP_MS = 4000; // "still here" while I'm quiet
  const siteVoice = typeof AudioEncoder === "function" && typeof AudioDecoder === "function" && typeof AudioData === "function" && typeof AudioWorkletNode === "function";
  // Hands the microphone over in ~21 ms blocks from the audio thread.
  const TAP = `registerProcessor("launcher-voice-tap", class extends AudioWorkletProcessor {
    constructor() { super(); this.buf = new Float32Array(1024); this.n = 0; }
    process(inputs) {
      const ch = inputs[0] && inputs[0][0];
      if (ch) for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf, [this.buf.buffer]); this.buf = new Float32Array(1024); this.n = 0; }
      }
      return true;
    }
  });`;
  const tapModules = new WeakMap(); // audio context -> the tap's module loading
  let tapCtx = null; // a 48 kHz context, for an encoder that won't take the page's rate
  let tap = null; // {stream, enc, src, node, rate, t, loudUntil, talking, pre, out, sentAt}

  /** Who my voice should reach through the site: the others in the call, not deafened, with no direct connection up. */
  function siteTargets() {
    if (!v.room || v.siteOff) return [];
    return v.members.filter((m) => m.conn !== core.conn && !m.deaf && v.peers.get(m.conn)?.state !== "connected").map((m) => m.conn);
  }
  async function startTap() {
    if (tap || !siteVoice || !mic) return;
    const t = (tap = { stream: mic, enc: null, src: null, node: null, rate: 0, t: 0, loudUntil: 0, talking: false, pre: [], out: [], sentAt: 0 });
    try {
      const conf = (rate) => ({ codec: "opus", sampleRate: rate, numberOfChannels: 1, bitrate: 24_000 });
      let c = ctx();
      if (!(await AudioEncoder.isConfigSupported(conf(c.sampleRate))).supported) {
        if (!(await AudioEncoder.isConfigSupported(conf(48_000))).supported) throw new Error("no Opus encoder");
        c = tapCtx ||= new AudioContext({ sampleRate: 48_000 });
        c.resume?.();
      }
      if (!tapModules.has(c)) tapModules.set(c, c.audioWorklet.addModule(URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }))));
      await tapModules.get(c);
      if (tap !== t) return; // stopped meanwhile
      t.rate = c.sampleRate;
      t.enc = new AudioEncoder({ output: (chunk) => onPacket(t, chunk), error: (e) => { console.warn("[voice] site voice", e); if (tap === t) stopTap(); } });
      t.enc.configure(conf(c.sampleRate));
      t.src = c.createMediaStreamSource(t.stream);
      t.node = new AudioWorkletNode(c, "launcher-voice-tap", { numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
      t.node.port.onmessage = (e) => onPcm(t, e.data);
      t.src.connect(t.node);
      t.node.connect(c.destination); // (silent: the tap only listens, but a node runs only while connected)
    } catch (e) {
      console.warn("[voice] no voice through the site", e);
      if (tap === t) stopTap();
    }
  }
  function stopTap() {
    const t = tap;
    tap = null;
    if (!t) return;
    if (t.node) t.node.port.onmessage = null;
    try { t.src?.disconnect(); t.node?.disconnect(); } catch {}
    try { if (t.enc && t.enc.state !== "closed") t.enc.close(); } catch {}
  }
  function onPcm(t, pcm) {
    if (tap !== t || t.enc?.state !== "configured") return;
    const dur = Math.round((pcm.length / t.rate) * 1e6);
    if (!micLive() || !siteTargets().length) {
      t.t += dur;
      t.talking = false;
      t.pre = [];
      t.out = [];
      return;
    }
    let sum = 0;
    for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
    const now = performance.now();
    if (Math.sqrt(sum / pcm.length) > 0.008) t.loudUntil = now + SITE_HANG_MS;
    t.talking = now < t.loudUntil;
    const data = new AudioData({ format: "f32-planar", sampleRate: t.rate, numberOfFrames: pcm.length, numberOfChannels: 1, timestamp: t.t, data: pcm });
    t.t += dur;
    try { t.enc.encode(data); } finally { data.close(); }
  }
  function onPacket(t, chunk) {
    if (tap !== t) return;
    const bytes = new Uint8Array(chunk.byteLength);
    chunk.copyTo(bytes);
    if (!t.talking) {
      // (the last two are kept, so the start of the next word isn't cut off)
      t.pre.push(bytes);
      if (t.pre.length > 2) t.pre.shift();
      flushSite(t);
      return;
    }
    t.out.push(...t.pre, bytes);
    t.pre = [];
    if (t.out.length >= SITE_BATCH) flushSite(t);
  }
  function flushSite(t) {
    if (!t.out.length) return;
    const to = siteTargets();
    if (to.length) { core.send({ t: "va", to, d: pack(t.out) }); t.sentAt = Date.now(); }
    t.out = [];
  }
  // Packets as 2-byte lengths and bytes, in base64.
  function pack(packets) {
    let s = "";
    for (const b of packets) {
      s += String.fromCharCode(b.length >> 8, b.length & 255);
      for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    }
    return btoa(s);
  }

  // Their voice through the site: decoded and played back to back, a tenth of
  // a second behind, so a late message doesn't make a gap.
  function siteIn(conn) {
    let b = sites.get(conn);
    if (!b) sites.set(conn, (b = { seen: 0, shown: false, dec: null, bus: null, gain: null, analyser: null, next: 0, ts: 0 }));
    return b;
  }
  function siteDecoder(b) {
    if (b.dec && b.dec.state !== "closed") return b.dec;
    const c = ctx();
    if (!b.bus) {
      b.bus = c.createGain();
      b.gain = c.createGain();
      b.analyser = c.createAnalyser();
      b.analyser.fftSize = 512;
      b.bus.connect(b.analyser);
      b.bus.connect(b.gain);
      b.gain.connect(c.destination);
      applyAudio();
    }
    b.dec = new AudioDecoder({ output: (ad) => playSite(b, ad), error: (e) => console.warn("[voice] site voice", e) });
    b.dec.configure({ codec: "opus", sampleRate: 48_000, numberOfChannels: 1 });
    return b.dec;
  }
  function playSite(b, ad) {
    try {
      if (!b.bus) return;
      const c = ctx();
      const buf = c.createBuffer(1, ad.numberOfFrames, ad.sampleRate);
      const chan = buf.getChannelData(0);
      if (ad.format === "f32-planar" || (ad.format === "f32" && ad.numberOfChannels === 1)) ad.copyTo(chan, { planeIndex: 0 });
      else ad.copyTo(chan, { planeIndex: 0, format: "f32-planar" });
      const now = c.currentTime;
      // A new stretch of speech (or a message that came late), or fallen too far behind.
      if (b.next < now + 0.02 || b.next > now + 0.5) b.next = now + SITE_AHEAD;
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(b.bus);
      src.start(b.next);
      b.next += buf.duration;
      if (c.state === "suspended" && !v.needsClick) { v.needsClick = true; changed(); }
    } catch {} finally {
      ad.close();
    }
  }
  function closeSite(b) {
    try { if (b.dec && b.dec.state !== "closed") b.dec.close(); } catch {}
    try { b.gain?.disconnect(); b.bus?.disconnect(); } catch {}
    b.bus = b.gain = b.analyser = b.dec = null;
  }
  core.on("ev:va", (ev) => {
    if (!v.room || typeof ev.d !== "string" || !memberOf(ev.from)) return;
    const b = siteIn(ev.from);
    b.seen = Date.now();
    if (!b.shown && v.voiceOnly(ev.from)) { b.shown = true; changed(); }
    if (!ev.d || !siteVoice || v.deaf || v.peers.get(ev.from)?.state === "connected") return;
    let raw;
    try { raw = atob(ev.d); } catch { return; }
    const dec = siteDecoder(b);
    for (let i = 0; i + 2 <= raw.length;) {
      const n = (raw.charCodeAt(i) << 8) | raw.charCodeAt(i + 1);
      i += 2;
      if (!n || i + n > raw.length) break;
      const data = new Uint8Array(n);
      for (let k = 0; k < n; k++) data[k] = raw.charCodeAt(i + k);
      i += n;
      try { dec.decode(new EncodedAudioChunk({ type: "key", timestamp: b.ts, data })); } catch { return; }
      b.ts += 20_000;
    }
  });
  // The Hub's daily cap for voice through the site is used up.
  core.on("ev:va-off", () => { if (!v.siteOff) { v.siteOff = true; changed(); } });
  /** Whether that person's voice reaches me through the site (they sent something lately). */
  const viaSite = (conn) => Date.now() - (sites.get(conn)?.seen || 0) < SITE_SEEN_MS;
  /**
   * Whether the call with that person is voice through the site only: the
   * direct connection is down or retrying (not merely starting) and their
   * voice still comes through.
   */
  v.voiceOnly = (conn) => {
    const p = v.peers.get(conn);
    return !!p && p.state !== "connected" && (p.state !== "connecting" || p.tries > 0) && viaSite(conn);
  };

  // ---- peers ----
  const randomGen = () => Math.random().toString(36).slice(2, 10);
  function signalTo(conn, data) { return core.send({ t: "rtc", to: conn, data }); }
  function signal(p, data) { return signalTo(p.conn, p.gen ? { ...data, gen: p.gen } : data); }
  /** The person who joined later starts each connection. */
  function iStart(m) {
    const mine = me();
    return !!mine && !!m && (mine.since > m.since || (mine.since === m.since && core.conn > m.conn));
  }

  function makePeer(member, initiator, gen) {
    const pc = new RTCPeerConnection(rtcConfig());
    const p = {
      pc, conn: member.conn, name: member.name, uid: member.uid, gen: gen || null,
      polite: core.conn < member.conn, makingOffer: false, ignoreOffer: false, chain: Promise.resolve(),
      state: "connecting", tries: 0, busy: false, relayed: false, rtt: null, born: Date.now(), timer: null,
      tx: {}, remote: { audio: null, cam: null, screen: null }, media: { cam: false, screen: false },
      audio: null, analyser: null,
    };
    v.peers.set(member.conn, p);
    pc.onnegotiationneeded = () => negotiate(p);
    pc.onicecandidate = (e) => { if (e.candidate) signal(p, { candidate: e.candidate.toJSON() }); };
    pc.ontrack = (e) => onTrack(p, e);
    pc.onconnectionstatechange = () => onState(p);
    pc.onsignalingstatechange = () => { if (pc.signalingState === "stable") tune(p); };
    if (initiator) {
      p.gen = randomGen();
      p.tx.audio = pc.addTransceiver("audio", { direction: "sendrecv" });
      p.tx.cam = pc.addTransceiver("video", { direction: "sendrecv" });
      p.tx.screen = pc.addTransceiver("video", { direction: "sendrecv" });
      attach(p);
    }
    watch(p, CONNECT_MS);
    return p;
  }
  function closePeer(p) {
    clearTimeout(p.timer);
    const pc = p.pc;
    pc.onnegotiationneeded = pc.onicecandidate = pc.ontrack = pc.onconnectionstatechange = pc.onsignalingstatechange = null;
    try { pc.close(); } catch {}
    if (p.audio) { p.audio.srcObject = null; p.audio.remove(); }
    p.closed = true;
  }
  /** Puts my current tracks on a connection's senders. */
  function attach(p) {
    const tracks = { audio: mic?.getAudioTracks()[0] || null, cam: v.local.cam?.getVideoTracks()[0] || null, screen: v.local.screen?.getVideoTracks()[0] || null };
    for (const slot of SLOTS) {
      const t = p.tx[slot];
      if (t && t.sender.track !== tracks[slot]) t.sender.replaceTrack(tracks[slot]).catch(() => {});
    }
  }
  function sendTrack(slot, track) {
    for (const p of v.peers.values()) {
      const t = p.tx[slot];
      if (t && !p.closed) t.sender.replaceTrack(track).then(() => tune(p)).catch(() => {});
    }
  }
  function announceMedia() {
    for (const p of v.peers.values()) signal(p, { media: { cam: v.cam, screen: v.screen } });
    sendState();
  }
  const sendState = () => core.send({ t: "vset", muted: v.muted || v.deaf, deaf: v.deaf, video: v.cam, screen: v.screen });

  /** The answering side adopts the offer's transceivers: voice, camera, screen. */
  function adopt(p) {
    if (p.tx.audio) return;
    const list = p.pc.getTransceivers();
    const videos = list.filter((t) => t.receiver.track.kind === "video");
    p.tx = { audio: list.find((t) => t.receiver.track.kind === "audio"), cam: videos[0], screen: videos[1] };
    for (const slot of SLOTS) if (p.tx[slot]) p.tx[slot].direction = "sendrecv";
    attach(p);
  }
  function slotOf(p, tr) {
    for (const s of SLOTS) if (p.tx[s] === tr) return s;
    if (tr.receiver.track.kind === "audio") return "audio";
    return p.pc.getTransceivers().filter((t) => t.receiver.track.kind === "video").indexOf(tr) === 1 ? "screen" : "cam";
  }
  function onTrack(p, e) {
    const slot = slotOf(p, e.transceiver);
    const stream = new MediaStream([e.track]);
    p.remote[slot] = stream;
    if (slot === "audio") {
      if (!p.audio) {
        p.audio = document.createElement("audio");
        p.audio.autoplay = true;
        p.audio.hidden = true;
        document.body.append(p.audio);
      }
      p.audio.srcObject = stream;
      play(p.audio);
      p.analyser = analyse(stream);
      applyAudio();
    } else {
      e.track.onmute = e.track.onunmute = () => changed();
    }
    changed();
  }
  function play(el) {
    el.play?.()?.catch((e) => { if (e?.name === "NotAllowedError" && !v.needsClick) { v.needsClick = true; changed(); } });
  }
  v.unblock = () => {
    if (!v.needsClick) return;
    v.needsClick = false;
    ctx().resume?.();
    tapCtx?.resume?.();
    for (const p of v.peers.values()) if (p.audio) play(p.audio);
    changed();
  };
  addEventListener("pointerdown", () => v.unblock(), true);
  addEventListener("keydown", () => v.unblock(), true);

  /** Shown video for a person in the call: their camera or screen stream, or null. */
  v.video = (conn, slot) => {
    if (conn === core.conn) return v[slot] ? v.local[slot] : null;
    const p = v.peers.get(conn);
    const s = p?.media[slot] && p.state !== "failed" && !p.frozen?.[slot] ? p.remote[slot] : null;
    const track = s?.getVideoTracks()[0];
    return track && track.readyState === "live" && !track.muted ? s : null;
  };
  /** Whether that person's video stopped moving and is being fixed (see the freeze watch). */
  v.videoFrozen = (conn, slot) => !!v.peers.get(conn)?.frozen?.[slot];
  /** Whether that person says they're sending video we haven't got yet. */
  v.videoPending = (conn, slot) => {
    const p = v.peers.get(conn);
    return !!p?.media[slot] && !v.video(conn, slot);
  };

  async function negotiate(p) {
    // The answering side has nothing to offer until it has adopted the first offer.
    if (p.closed || !p.tx.audio) return;
    try {
      p.makingOffer = true;
      await p.pc.setLocalDescription();
      signal(p, { sdp: p.pc.localDescription });
    } catch (e) {
      console.warn("[voice] offer failed", e);
    } finally {
      p.makingOffer = false;
    }
  }
  async function handle(p, data) {
    const pc = p.pc;
    if (p.closed) return;
    if (data.sdp) {
      const d = data.sdp;
      const collision = d.type === "offer" && (p.makingOffer || pc.signalingState !== "stable");
      p.ignoreOffer = !p.polite && collision;
      if (p.ignoreOffer) return;
      await pc.setRemoteDescription(d); // rolls back my own offer if we collided
      if (d.type === "offer") {
        adopt(p);
        await pc.setLocalDescription();
        signal(p, { sdp: pc.localDescription });
      }
    } else if (data.candidate) {
      try { await pc.addIceCandidate(data.candidate); } catch (e) { if (!p.ignoreOffer && pc.remoteDescription) throw e; }
    }
  }

  function onState(p) {
    if (p.closed) return;
    const st = p.pc.connectionState;
    if (st === "connected") {
      clearTimeout(p.timer);
      p.timer = null;
      p.state = "connected";
      p.tries = 0;
      signal(p, { media: { cam: v.cam, screen: v.screen } });
      stats(p);
    } else if (st === "disconnected") {
      p.state = "reconnecting";
      watch(p, 5000); // give it a few seconds to come back by itself
    } else if (st === "failed") {
      recover(p);
    }
    changed();
  }
  function watch(p, ms) {
    clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      if (v.peers.get(p.conn) === p && p.pc.connectionState !== "connected") recover(p);
    }, ms);
  }
  /**
   * The next step for a connection that failed or isn't up in time: an ICE
   * restart, then the relay (if the site has one), then a fresh connection,
   * then give up for a minute (the UI offers Retry; voice goes through the
   * site meanwhile).
   */
  async function recover(p) {
    if (v.peers.get(p.conn) !== p || p.busy) return;
    p.busy = true;
    try {
      p.tries++;
      const m = memberOf(p.conn);
      const started = !!p.pc.remoteDescription;
      if (p.tries === 2 && started) {
        const r = await getRelay();
        if (v.peers.get(p.conn) !== p) return;
        if (r) {
          p.state = "relay";
          p.pc.setConfiguration(rtcConfig());
          p.pc.restartIce();
          watch(p, CONNECT_MS);
          changed();
          return;
        }
        p.tries = 3; // no relay on this site: straight to a fresh connection
      }
      if (p.tries >= 4) { p.state = "failed"; p.failedAt = Date.now(); changed(); return; }
      if (p.tries === 3 || !started) {
        // A fresh connection: the side that starts it rebuilds; the other side asks.
        if (iStart(m)) { rebuild(p.conn, p.tries); return; }
        signal(p, { reset: true });
        p.state = "connecting";
        watch(p, CONNECT_MS);
        changed();
        return;
      }
      p.state = "reconnecting";
      p.pc.restartIce();
      watch(p, CONNECT_MS);
      changed();
    } finally {
      p.busy = false;
    }
  }
  function rebuild(conn, tries) {
    const old = v.peers.get(conn);
    if (old) { closePeer(old); v.peers.delete(conn); }
    const m = memberOf(conn);
    if (!m) return;
    const p = makePeer(m, true);
    p.tries = tries;
    if (old) p.media = old.media;
    changed();
  }
  /** "Retry" or "Reconnect" on someone: a fresh connection now. */
  v.retryPeer = (conn) => {
    const m = memberOf(conn);
    if (!m) return;
    if (relayNoUntil && !relay) relayNoUntil = 0; // ask the relay again
    if (iStart(m)) { rebuild(conn, 1); return; }
    // The other side rebuilds; its new offer replaces this connection.
    const p = v.peers.get(conn);
    if (p) {
      p.tries = 1;
      if (p.state === "failed") { p.state = "connecting"; watch(p, CONNECT_MS); }
    }
    signalTo(conn, { reset: true, now: true, ...(p?.gen ? { gen: p.gen } : {}) });
    changed();
  };

  // Connection quality, and a safety net for a first offer that never came.
  async function stats(p) {
    try {
      const report = await p.pc.getStats();
      const byId = new Map();
      report.forEach((s) => byId.set(s.id, s));
      let pair = null;
      report.forEach((s) => { if (s.type === "transport" && s.selectedCandidatePairId) pair = byId.get(s.selectedCandidatePairId); });
      if (!pair) report.forEach((s) => { if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") pair = s; });
      if (!pair) return;
      const rtt = pair.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null;
      p.myRelay = byId.get(pair.localCandidateId)?.candidateType === "relay"; // on my credentials
      const relayed = p.myRelay || byId.get(pair.remoteCandidateId)?.candidateType === "relay";
      const bucket = (x) => (x == null ? 0 : x < 150 ? 3 : x < 300 ? 2 : 1);
      const moved = bucket(rtt) !== bucket(p.rtt) || relayed !== p.relayed;
      p.rtt = rtt;
      p.relayed = relayed;
      if (moved) { tune(p); changed(); }
    } catch {}
  }
  setInterval(() => {
    if (!v.room) return;
    for (const p of v.peers.values()) if (p.state === "connected") stats(p);
    const now = Date.now();
    // My relay credentials are about to run out: fresh ones, and an ICE
    // restart moves the connections using them over before the old ones end.
    if (relay && relay.until <= now && !relayAsk) {
      const using = [...v.peers.values()].filter((p) => p.state === "connected" && p.myRelay);
      if (using.length) {
        relay = null;
        getRelay().then((r) => {
          if (!r) return; // none to be had: those connections drop when the old ones end, and voice goes through the site
          for (const p of using) if (v.peers.get(p.conn) === p && !p.closed) { p.pc.setConfiguration(rtcConfig()); p.pc.restartIce(); }
        });
      }
    }
    // Gave up a minute ago: networks change, so try a fresh connection again.
    for (const p of [...v.peers.values()]) {
      if (p.state === "failed" && now - (p.failedAt || 0) > RETRY_MS && iStart(memberOf(p.conn))) rebuild(p.conn, 1);
    }
    if (tap?.enc && now - tap.sentAt > SITE_KEEP_MS) {
      const to = siteTargets();
      if (to.length) { core.send({ t: "va", to, d: "" }); tap.sentAt = now; }
    }
    let flipped = false;
    for (const [conn, b] of sites) {
      const shown = v.voiceOnly(conn);
      if (shown !== b.shown) { b.shown = shown; flipped = true; }
    }
    if (flipped) changed();
    for (const m of v.members) {
      if (m.conn === core.conn || v.peers.has(m.conn) || iStart(m)) continue;
      // They should have called us by now: ask them for a connection.
      if (now - (seenAt.get(m.conn) || now) > 8000 && now - (askedAt.get(m.conn) || 0) > 8000) {
        askedAt.set(m.conn, now);
        signalTo(m.conn, { reset: true });
      }
    }
  }, 4000);
  // ---- frozen camera video ----
  // A camera sends frames all the time, so a camera that stops moving on our side while its owner
  // says it's on is stuck (a lost key frame after packet loss, or a lost "camera off"). After 1.5 s
  // we ask them for a fresh frame (and their camera state again); after 5 s the tile drops the stuck
  // picture and the connection is rebuilt (at most once every 20 s per person). Screens are left
  // out: a still screen sends no frames, and that's fine. Each freeze is reported (core.reportError,
  // Admin > Errors) with how the call was connected, so the cause can be found.
  const FREEZE_ASK_MS = 1500, FREEZE_FIX_MS = 5000, REBUILD_GAP_MS = 20_000;
  const rebuiltAt = new Map(); // conn -> when a freeze last rebuilt its connection
  async function freezeWatch(p) {
    const now = Date.now();
    const w = (p.fw ||= { frames: -1, at: now, asked: false });
    const mid = p.tx.cam?.mid;
    const trackId = p.remote.cam?.getVideoTracks()[0]?.id;
    if (p.state !== "connected" || !p.media.cam || (mid == null && !trackId)) {
      Object.assign(w, { frames: -1, at: now, asked: false });
      if (p.frozen?.cam) { p.frozen.cam = false; changed(); }
      return;
    }
    let report, inbound = null;
    try {
      report = await p.pc.getStats();
      report.forEach((s) => { if (s.type === "inbound-rtp" && s.kind === "video" && (s.mid != null ? s.mid === mid : s.trackIdentifier === trackId)) inbound = s; });
    } catch { return; }
    const frames = inbound?.framesDecoded;
    if (frames == null || p.closed) return;
    if (frames !== w.frames) {
      Object.assign(w, { frames, at: now, asked: false });
      if (p.frozen?.cam) { p.frozen.cam = false; changed(); }
      return;
    }
    const still = now - w.at;
    if (still >= FREEZE_ASK_MS && !w.asked) { w.asked = true; signal(p, { kf: "cam" }); }
    if (still >= FREEZE_FIX_MS && !p.frozen?.cam) {
      (p.frozen ||= {}).cam = true;
      changed();
      reportVideo("Call camera froze", report, inbound);
      if (now - (rebuiltAt.get(p.conn) || 0) > REBUILD_GAP_MS) {
        rebuiltAt.set(p.conn, now);
        console.warn("[voice] camera video froze; reconnecting", p.name);
        v.retryPeer(p.conn);
      }
    }
  }

  // My own camera: a webcam (or its driver) can stop handing over frames while the camera stays
  // "on", which freezes me for everyone. After 3 s without a frame it's opened again (at most once
  // every 20 s). Also reports a camera that the browser keeps sending very slowly (CPU or network).
  const camWatch = { frames: -1, at: 0, reopenedAt: 0, slowSince: 0, slowSent: false };
  async function ownCamWatch() {
    const track = v.local.cam?.getVideoTracks()[0];
    const p = [...v.peers.values()].find((x) => x.state === "connected" && !x.closed && x.tx.cam?.sender.track === track);
    const now = Date.now();
    if (!v.cam || !track || track.readyState !== "live" || !p) { camWatch.frames = -1; camWatch.at = now; camWatch.slowSince = 0; return; }
    let report, source = null, outbound = null;
    try {
      report = await p.pc.getStats();
      report.forEach((s) => {
        if (s.type === "media-source" && s.kind === "video" && s.trackIdentifier === track.id) source = s;
        if (s.type === "outbound-rtp" && s.kind === "video" && s.mid === p.tx.cam.mid) outbound = s;
      });
    } catch { return; }
    const frames = source?.frames;
    if (frames != null) {
      if (frames !== camWatch.frames) { camWatch.frames = frames; camWatch.at = now; }
      else if (now - camWatch.at >= 3000 && now - camWatch.reopenedAt > 20_000 && v.local.cam?.getVideoTracks()[0] === track) {
        camWatch.reopenedAt = now;
        reportVideo("Own camera stopped giving frames; reopened it", report, null);
        try {
          const s = await navigator.mediaDevices.getUserMedia({ video: camConstraints() });
          if (v.cam && v.room && v.local.cam?.getVideoTracks()[0] === track) setLocal("cam", s); else for (const t of s.getTracks()) t.stop();
        } catch (e) { console.warn("[voice] couldn't reopen the camera", e); }
      }
    }
    // (sending under 8 fps because of the CPU or the network, for 10 s: reported once per call)
    const slow = outbound && (outbound.framesPerSecond ?? 99) < 8 && /cpu|bandwidth/.test(outbound.qualityLimitationReason || "");
    if (!slow) camWatch.slowSince = 0;
    else if (!camWatch.slowSince) camWatch.slowSince = now;
    else if (now - camWatch.slowSince > 10_000 && !camWatch.slowSent) {
      camWatch.slowSent = true;
      reportVideo(`Camera sending slowly (${outbound.qualityLimitationReason})`, report, null, outbound);
    }
  }
  setInterval(() => {
    if (!v.room) { camWatch.slowSent = false; return; }
    for (const p of v.peers.values()) if (!p.closed) freezeWatch(p);
    ownCamWatch();
  }, 1000);

  /** One line for Admin > Errors: what happened and how the call was connected (no names). */
  function reportVideo(what, report, inbound, outbound) {
    try {
      const byId = new Map();
      report.forEach((s) => byId.set(s.id, s));
      let pair = null;
      report.forEach((s) => { if (s.type === "transport" && s.selectedCandidatePairId) pair = byId.get(s.selectedCandidatePairId); });
      const local = pair && byId.get(pair.localCandidateId), remote = pair && byId.get(pair.remoteCandidateId);
      const route = !pair ? "no route" : local?.candidateType === "relay" ? `my relay over ${local.relayProtocol || "?"}`
        : remote?.candidateType === "relay" ? "their relay" : "direct";
      const rtt = pair?.currentRoundTripTime != null ? pair.currentRoundTripTime * 1000 : null;
      const rttB = rtt == null ? "rtt ?" : rtt < 100 ? "rtt <100" : rtt < 250 ? "rtt 100-250" : "rtt 250+";
      const bits = [route, rttB];
      if (inbound) {
        const lost = inbound.packetsLost || 0, got = inbound.packetsReceived || 0;
        const pct = got + lost ? (100 * lost) / (got + lost) : 0;
        bits.push(`loss ${pct < 1 ? "<1" : pct < 5 ? "1-5" : pct < 20 ? "5-20" : "20+"}%`);
        bits.push(`${(byId.get(inbound.codecId)?.mimeType || "?").replace("video/", "")} ${inbound.decoderImplementation || ""}`.trim());
      }
      if (outbound) bits.push(`${(byId.get(outbound.codecId)?.mimeType || "?").replace("video/", "")} ${outbound.encoderImplementation || ""}`.trim());
      const line = `${what}: ${bits.join(", ")}`;
      console.warn("[voice]", line);
      core.reportError?.(line, location.origin + "/social/voice.js", 0, "calls");
    } catch {}
  }
  /** They asked: my camera (or screen) state again, and a fresh key frame (the encoder restarts). */
  async function freshFrame(p, slot) {
    signal(p, { media: { cam: v.cam, screen: v.screen } });
    const sender = p.tx[slot]?.sender;
    if (!sender?.track || p.closed) return;
    try {
      const params = sender.getParameters();
      if (!params.encodings?.[0]) return;
      params.encodings[0].active = false;
      await sender.setParameters(params);
      const again = sender.getParameters();
      again.encodings[0].active = true;
      await sender.setParameters(again);
    } catch (e) { console.warn("[voice] fresh frame failed", e); }
  }

  /** Video bit rates: lower with more people, and lower through the relay. */
  function tune(p) {
    if (p.closed) return;
    const n = Math.max(1, v.peers.size);
    const k = p.relayed ? 0.6 : 1;
    setRate(p.tx.cam?.sender, (n <= 2 ? 600 : n <= 4 ? 350 : 200) * k, 24, "maintain-framerate");
    setRate(p.tx.screen?.sender, (n <= 2 ? 1500 : n <= 4 ? 900 : 500) * k, 15, "maintain-resolution");
  }
  function setRate(sender, kbps, fps, prefer) {
    if (!sender?.track) return;
    try {
      const params = sender.getParameters();
      const enc = params.encodings?.[0];
      if (!enc) return; // not negotiated yet
      const want = Math.round(kbps * 1000);
      // (browsers that don't know degradationPreference just ignore it; once set, it reads back the same)
      if (enc.maxBitrate === want && enc.maxFramerate === fps && (params.degradationPreference === prefer || sender.prefTried === prefer)) return;
      enc.maxBitrate = want;
      enc.maxFramerate = fps;
      params.degradationPreference = prefer;
      sender.prefTried = prefer;
      sender.setParameters(params).catch(() => {});
    } catch {}
  }

  // The first connection in a page pays for WebRTC's start-up (about 2 s in
  // a fresh browser). Pay it while the microphone prompt and the join request
  // are under way, or while a call rings.
  let warmed = false;
  v.warmUp = () => {
    if (warmed || typeof RTCPeerConnection !== "function") return;
    warmed = true;
    try {
      const pc = new RTCPeerConnection();
      pc.addTransceiver("audio");
      pc.addTransceiver("video");
      pc.setLocalDescription().catch(() => {}).finally(() => pc.close());
    } catch {}
  };

  // ---- joining and leaving ----
  let joinSeq = 0;
  let pendingRtc = []; // signalling that came before the room update
  let rejoinOff = null;
  let staleSince = null; // my "since" in the room this tab last left
  const seenAt = new Map(); // conn -> when they showed up in my room (local clock)
  const askedAt = new Map();
  function waitConn(ms) {
    return new Promise((resolve, reject) => {
      const off = core.on("conn", () => { clearTimeout(timer); off(); resolve(); });
      const timer = setTimeout(() => { off(); reject(new Error("Not connected to the launcher. Check your connection.")); }, ms);
    });
  }
  v.join = async (target, label, server = null, opts = {}) => {
    if (v.joining) return;
    if (v.room || v.reconnecting) v.leave(true, opts.keepMedia);
    const seq = ++joinSeq;
    v.joining = true;
    v.error = v.micError = v.camError = v.relayError = "";
    v.siteOff = false;
    v.target = target;
    v.label = label;
    v.server = server;
    v.rang = false;
    if (v.incoming && sameCall(v.incoming, target)) stopRing();
    changed();
    try {
      // The microphone opens alongside the join: it goes on every connection
      // as soon as it's ready (or when the browser's prompt is answered).
      openMic().then(() => changed());
      if (!core.conn) await waitConn(8000);
      if (seq !== joinSeq) return;
      const asked = core.api("voice_join", { ...target, conn: core.conn, ring: opts.ring !== false });
      v.warmUp(); // while the request (and their phone) rings
      const out = await asked;
      if (seq !== joinSeq) { core.send({ t: "vleave", room: out.room }); return; } // left while joining
      enter(out.room);
      v.rang = !!out.rang && v.members.length <= 1;
      v.joining = false;
      changed();
      if (opts.video) v.toggleCam();
    } catch (e) {
      if (seq !== joinSeq) return;
      const wasIn = v.room;
      v.error = e.message;
      cleanup();
      if (wasIn) core.send({ t: "vleave", room: wasIn });
    } finally {
      if (seq === joinSeq) { v.joining = false; changed(); }
    }
  };
  /**
   * In the room. The Hub's room update often arrives over the socket before
   * the join request answers, so this runs from whichever comes first.
   */
  function enter(room) {
    if (v.room === room) return;
    v.room = room;
    v.since = Date.now();
    v.reconnecting = false;
    ctx().resume?.();
    tapCtx?.resume?.();
    applyMic();
    if (v.muted || v.deaf || v.cam || v.screen) sendState();
    core.beep("join");
  }
  v.leave = (quiet, keepMedia) => {
    if (!v.room && !v.joining && !v.reconnecting) return;
    const room = v.room;
    staleSince = me()?.since ?? staleSince;
    joinSeq++;
    v.joining = false;
    v.reconnecting = false;
    rejoinOff?.();
    rejoinOff = null;
    // The room goes with it: this can reach the Hub after the next join (which goes by HTTP).
    if (room && !core.send({ t: "vleave", room })) core.api("voice_leave", { conn: core.conn, room }).catch(() => {});
    cleanup(keepMedia);
    if (!quiet) core.beep("leave");
    changed();
  };
  function cleanup(keepMedia = false) {
    for (const p of v.peers.values()) closePeer(p);
    v.peers.clear();
    v.room = null;
    v.members = [];
    v.speaking = new Set();
    v.since = 0;
    v.rang = false;
    v.needsClick = false;
    pendingRtc = [];
    seenAt.clear();
    askedAt.clear();
    for (const b of sites.values()) closeSite(b);
    sites.clear();
    if (keepMedia) return;
    stopTap();
    for (const t of mic?.getTracks() || []) t.stop();
    mic = null;
    localAnalyser = null;
    for (const slot of ["cam", "screen"]) {
      for (const t of v.local[slot]?.getTracks() || []) t.stop();
      v.local[slot] = null;
      v[slot] = false;
    }
  }
  v.toggleMute = () => {
    v.muted = !v.muted;
    if (!v.muted && v.deaf) v.deaf = false;
    applyMic();
    applyAudio();
    sendState();
    changed();
  };
  v.toggleDeaf = () => {
    v.deaf = !v.deaf;
    applyMic();
    applyAudio();
    sendState();
    changed();
  };
  /** Ring the people who aren't in the call again. */
  v.ring = () => {
    if (!v.room || !v.target || v.target.channel != null) return;
    core.api("voice_ring", v.target).then(() => { v.rang = true; v.since = Date.now(); changed(); }).catch((e) => { v.error = e.message; changed(); });
  };

  // Push-to-talk.
  const editable = (t) => t instanceof Element && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  addEventListener("keydown", (e) => {
    if (!v.room || !core.pref("ptt") || e.code !== core.pref("pttKey") || e.repeat || editable(e.target)) return;
    v.pttDown = true;
    applyMic();
    changed();
  }, true);
  addEventListener("keyup", (e) => {
    if (!v.pttDown || e.code !== core.pref("pttKey")) return;
    v.pttDown = false;
    applyMic();
    changed();
  }, true);
  addEventListener("blur", () => { if (v.pttDown) { v.pttDown = false; applyMic(); changed(); } });
  core.on("prefs", () => { applyMic(); });

  // ---- the Hub's room updates and signalling ----
  core.on("ev:vroom", (ev) => {
    if (!ev.room) {
      if (v.room && !v.joining) { cleanup(); v.error = "You left voice (you joined from another tab)."; changed(); }
      return;
    }
    const mine = ev.members?.find((m) => m.conn === core.conn);
    // Not in it, or an update sent before this tab left that room.
    if (!mine || (staleSince != null && mine.since === staleSince)) return;
    if (ev.room !== v.room) {
      if (v.joining) enter(ev.room);
      else { core.send({ t: "vleave", room: ev.room }); return; } // a room this tab already left
    }
    const before = new Set(v.members.map((m) => m.conn));
    v.members = ev.members;
    const now = Date.now();
    for (const m of ev.members) {
      if (m.conn === core.conn) continue;
      if (!seenAt.has(m.conn)) seenAt.set(m.conn, now);
      const p = v.peers.get(m.conn);
      if (p) { p.name = m.name; continue; }
      if (iStart(m)) makePeer(m, true);
      if (before.size && !before.has(m.conn)) core.beep("join");
    }
    for (const [conn, p] of v.peers) {
      if (!ev.members.some((m) => m.conn === conn)) { closePeer(p); v.peers.delete(conn); core.beep("leave"); }
    }
    for (const [conn, b] of sites) if (!ev.members.some((m) => m.conn === conn)) { closeSite(b); sites.delete(conn); }
    if (ev.members.length > 1) v.rang = false; // answered
    for (const p of v.peers.values()) tune(p);
    applyMic();
    applyAudio();
    const early = pendingRtc;
    pendingRtc = [];
    for (const e of early) onRtc(e);
    changed();
  });

  function onRtc(ev) {
    const data = ev.data;
    const member = memberOf(ev.from) || { conn: ev.from, name: "…", uid: 0, since: Infinity };
    let p = v.peers.get(ev.from);
    if (data.reset) {
      // They want a fresh connection. Only the side that starts connections
      // rebuilds; an automatic ask right after a rebuild is one we've answered.
      if (iStart(member) && (!p || data.now || Date.now() - p.born > 4000)) rebuild(ev.from, data.now ? 1 : p?.tries ?? 0);
      return;
    }
    if (data.gen && p?.gen && data.gen !== p.gen) {
      if (data.sdp?.type !== "offer" || iStart(member)) return; // from a connection that's been replaced
      const old = p;
      closePeer(old);
      v.peers.delete(ev.from);
      p = makePeer(member, false, data.gen);
      p.tries = old.tries;
      p.media = old.media;
    }
    if (data.media) {
      if (p) { p.media = { cam: !!data.media.cam, screen: !!data.media.screen }; changed(); }
      return;
    }
    if (data.kf) { if (p && SLOTS.includes(data.kf)) freshFrame(p, data.kf); return; }
    if (!p) {
      if (data.sdp?.type !== "offer") return;
      p = makePeer(member, false, data.gen);
    } else if (!p.gen && data.gen && data.sdp?.type === "offer") p.gen = data.gen;
    p.chain = p.chain.then(() => handle(p, data)).catch((e) => console.warn("[voice] signalling failed", e));
  }
  core.on("ev:rtc", (ev) => {
    if (!ev.from || !ev.data) return;
    if (!v.room || !me()) { if (v.joining || v.room) pendingRtc.push(ev); return; }
    onRtc(ev);
  });

  // The socket dropped: the Hub already took us out of the room. Rejoin, with
  // the same microphone, camera and screen, once the new socket is up.
  core.on("socket", (up) => {
    if (up || (!v.room && !v.joining)) return;
    const again = { target: v.target, label: v.label, server: v.server };
    joinSeq++;
    v.joining = false;
    cleanup(true);
    v.reconnecting = true;
    v.error = "";
    changed();
    rejoinOff?.();
    rejoinOff = core.on("conn", () => {
      rejoinOff?.();
      rejoinOff = null;
      if (v.reconnecting) { v.reconnecting = false; v.join(again.target, again.label, again.server, { ring: false, keepMedia: true }); }
    });
  });
  core.on("signedout", () => { rejoinOff?.(); rejoinOff = null; v.reconnecting = false; cleanup(); stopRing(); changed(); });

  // ---- ringing ----
  const sameCall = (c, target) => (c.party != null ? target?.party === c.party : target?.with === c.from);
  let ringTimer = null;
  function stopRing() {
    clearInterval(ringTimer);
    ringTimer = null;
    if (v.incoming) { v.incoming = null; changed(); }
  }
  core.on("ev:call", (ev) => {
    if (!ev.room || v.room === ev.room || ev.from === core.data?.me?.name) return;
    v.incoming = { room: ev.room, from: ev.from, party: ev.party ?? null, at: Date.now() };
    v.warmUp();
    clearInterval(ringTimer);
    const tick = () => {
      if (!v.incoming || Date.now() - v.incoming.at > RING_MS) { stopRing(); return; }
      if (core.myStatus() !== "dnd") core.beep("call");
    };
    tick();
    ringTimer = setInterval(tick, 2600);
    changed();
  });
  // The call they rang us for is over.
  core.on("ev:voice", (ev) => { if (v.incoming?.room === ev.room && !ev.count) stopRing(); });
  v.callName = (c) => (c.party != null ? core.data?.parties?.find((p) => p.id === c.party)?.name || "Group call" : c.from);
  v.accept = (video) => {
    const c = v.incoming;
    if (!c) return;
    stopRing();
    v.join(c.party != null ? { party: c.party } : { with: c.from }, v.callName(c), null, { ring: false, video: !!video });
  };
  v.decline = () => {
    const c = v.incoming;
    if (!c) return;
    stopRing();
    if (c.party == null) core.api("voice_decline", { with: c.from }).catch(() => {});
  };
  const alone = () => !!v.room && v.members.length <= 1;
  /** I rang someone in a DM and nobody's picked up yet. */
  v.calling = () => !!(v.rang && alone() && v.target?.with);
  core.on("ev:calldecline", (ev) => {
    if (!(v.room && v.target?.with === ev.from && alone())) return;
    v.leave(true);
    core.beep("leave");
    core.notify(`${ev.from} declined the call.`, { sound: false });
  });
  // Ringback while calling; a DM call nobody answers ends after a minute.
  setInterval(() => {
    if (!v.calling()) return;
    if (Date.now() - v.since > NO_ANSWER_MS) {
      const who = v.target.with;
      v.leave(true);
      core.notify(`${who} didn't answer.`, { sound: false });
      return;
    }
    if (core.myStatus() !== "dnd") core.beep("ringback");
  }, 3000);

  v.peerState = (conn) => v.peers.get(conn)?.state || (conn === core.conn ? "connected" : "connecting");
  v.anyFailed = () => [...v.peers.values()].some((p) => p.state === "failed");
  /** Worst connection in the call: 3 good, 2 fair (or voice through the site), 1 poor, 0 not connected yet. */
  v.quality = () => {
    let q = 3;
    for (const p of v.peers.values()) {
      if (p.state !== "connected") {
        if (!v.voiceOnly(p.conn)) return 0;
        q = Math.min(q, 2);
        continue;
      }
      q = Math.min(q, p.rtt == null ? 3 : p.rtt < 150 ? 3 : p.rtt < 300 ? 2 : 1);
    }
    return q;
  };
})();
