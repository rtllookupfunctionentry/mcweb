(() => {
  const S = globalThis.LauncherSocial;
  const { core } = S;
  const { h, btn } = S.ui.helpers;
  const api = (route, body) => core.api("streaming_" + route, body, { quiet: true });
  const peers = new Map();
  const maxViewers = 8;
  const latencyProbe = new URLSearchParams(location.search).get("stream-latency") === "1";
  const launch = /^#\/streaming\/pair\/([0-9a-f]{64})$/.exec(location.hash);
  let launchKey = launch?.[1];
  if (launchKey) history.replaceState(history.state, "", "#/streaming");
  let capture = null, capturing = false, generation = 0, viewing = null, relay = null;
  let panel = null, video, status, message, startButton, watchButton, grants, grantInput;
  let cursorOverlay, cursorResize;
  let lease = null, refreshing = false;
  let paired = false, pairing = false, stopInput = null, controlButton, pointerButton, pairButton;
  let player, fullscreenButton, resolution, quality;
  // This device's microphone, sent to the PC (the app plays it into a virtual cable).
  let micButton = null, micTrack = null;
  const micSenders = (peer) => (peer?.pc?.getTransceivers?.() || [])
    .filter((t) => t.receiver.track?.kind === "audio" && !t.stopped).map((t) => t.sender);
  function stopMic() {
    micTrack?.stop();
    micTrack = null;
    for (const sender of micSenders(viewing)) sender.replaceTrack(null).catch(() => {});
  }
  async function toggleMic() {
    if (micTrack) { stopMic(); syncButtons(); return; }
    const peer = viewing;
    if (!peer?.control) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't use the microphone.");
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const track = stream.getAudioTracks()[0];
    if (viewing !== peer || !track) { stream.getTracks().forEach((t) => t.stop()); return; }
    const senders = micSenders(peer);
    if (!senders.length) { track.stop(); throw new Error("Reconnect to the stream to use the mic."); }
    micTrack = track;
    track.onended = () => { if (micTrack === track) { micTrack = null; syncButtons(); } };
    await Promise.all(senders.map((sender) => sender.replaceTrack(track)));
    syncButtons();
  }
  // Send independent JPEG frames so a dropped frame never stalls the next one.
  let cameraButton = null, camera = null;
  const cameraFrameLimit = 48 * 1024;
  function stopCamera() {
    const current = camera;
    camera = null;
    if (!current) return;
    clearInterval(current.timer);
    current.track?.stop();
    if (current.video) current.video.srcObject = null;
    if (current.channel.readyState === "open") {
      try { current.channel.send(new Uint8Array([0])); } catch { /* the receiver also expires old frames */ }
    }
  }

  async function toggleCamera() {
    if (camera) { stopCamera(); syncButtons(); return; }
    const peer = viewing;
    const channel = peer?.cameraChannel;
    if (!peer?.control || channel?.readyState !== "open") return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't use the camera.");
    const current = camera = { channel };
    syncButtons();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 15, max: 15 } },
      });
      const track = stream.getVideoTracks()[0];
      if (camera !== current || viewing !== peer || !peer.control || channel.readyState !== "open" || !track) {
        stream.getTracks().forEach((item) => item.stop());
        if (camera === current) stopCamera();
        return;
      }
      current.track = track;
      track.onended = () => {
        if (camera === current) { stopCamera(); syncButtons(); }
      };
      const source = current.video = document.createElement("video");
      source.muted = true;
      source.playsInline = true;
      source.srcObject = stream;
      await source.play();
      if (camera !== current) return;
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("This browser can't prepare camera frames.");
      let sending = false;
      current.timer = setInterval(async () => {
        if (sending || !source.videoWidth || channel.readyState !== "open" || channel.bufferedAmount) return;
        sending = true;
        try {
          const scale = Math.min(1, 640 / source.videoWidth, 480 / source.videoHeight);
          const width = Math.round(source.videoWidth * scale);
          const height = Math.round(source.videoHeight * scale);
          if (canvas.width !== width) canvas.width = width;
          if (canvas.height !== height) canvas.height = height;
          ctx.drawImage(source, 0, 0, width, height);
          let image = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.65));
          if (image?.size > cameraFrameLimit) {
            image = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.4));
          }
          if (!image || image.size > cameraFrameLimit) return;
          const bytes = await image.arrayBuffer();
          if (camera === current && channel.readyState === "open" && !channel.bufferedAmount) channel.send(bytes);
        } catch {
          if (camera === current) { stopCamera(); syncButtons(); note("The camera stopped sending."); }
        } finally {
          sending = false;
        }
      }, 100);
    } catch (error) {
      if (camera !== current) return;
      stopCamera();
      throw error;
    } finally {
      syncButtons();
    }
  }

  let audience, directory, broadcast, directoryTimer, publishing, grantCache = [];
  let requestButton, requests, connectionStats, statsTimer;
  let friendIds = new Set();
  const profiles = {
    "720": { width: 1280, height: 720, bitrate: 6_000_000 },
    "1080": { width: 1920, height: 1080, bitrate: 12_000_000 },
    "1440": { width: 2560, height: 1440, bitrate: 20_000_000 },
    "2160": { width: 3840, height: 2160, bitrate: 32_000_000 },
  };
  const favorsMotion = () => Number(quality.value) <= 1080;
  // H.264 runs on the graphics chip on both ends (Windows encode, Chromebook
  // decode). VP8, the browser default, runs on the CPU, and a game on the
  // host or a slow Chromebook makes frames queue up. Fall back to the rest.
  function preferFastCodec(transceiver) {
    const codecs = RTCRtpReceiver.getCapabilities?.("video")?.codecs;
    if (!codecs?.length || !transceiver.setCodecPreferences) return;
    const rank = (c) => {
      const fmtp = c.sdpFmtpLine || "";
      if (!/h264/i.test(c.mimeType)) return 9;
      if (!/packetization-mode=1/.test(fmtp)) return 3;
      return /profile-level-id=42e0/i.test(fmtp) ? 0 : /profile-level-id=42/i.test(fmtp) ? 1 : 2;
    };
    try { transceiver.setCodecPreferences([...codecs].sort((a, b) => rank(a) - rank(b))); } catch { /* keep the default order */ }
  }
  // Ask the browser to show every frame the moment it decodes.
  function lowLatency(receiver) {
    if ("jitterBufferTarget" in receiver) receiver.jitterBufferTarget = 0;
    if ("playoutDelayHint" in receiver) receiver.playoutDelayHint = 0;
  }
  const native = S.streamInput.host(() => {
    paired = false;
    syncButtons();
    error(new Error("The Windows helper disconnected. Pair it again to enable remote control."));
  });

  const access = () => core.boot?.streaming;
  // In the Windows app: the screen is picked by the app, input is built in, and it can go live by itself.
  const app = S.streamInput.app ? globalThis.launcherHost : null;
  let autoShared = false;
  // In the app, stream-capture.exe can capture and encode on the graphics card and do
  // the WebRTC side itself. This page keeps the signaling and the control rules. If it
  // never says ready, fails to start a capture, or exits, sharing uses this browser.
  const gpu = app?.capture || null;
  let gpuOff = false, gpuWorked = false, gpuFailures = [];
  const gpuReady = () => (gpu && !gpuOff && !gpu.gone() && gpu.ready()) || null;
  // (the app keeps these in capture.log, next to the capture process's own notes)
  const gpuLog = (text) => { try { gpu?.log?.(text); } catch { /* older app */ } };
  const goLiveSoon = () => {
    if (!app?.autoShare || capture || capturing || viewing) return;
    const tryNow = (left) => {
      if (capture || capturing || viewing || !panel) return;
      // (wait for graphics-card capture while it's starting, so it doesn't fall back to the browser)
      const starting = gpu && !gpuOff && !gpu.gone() && !gpu.ready();
      if (core.conn && access()?.owner && (!starting || left <= 0)) act(share);
      else if (left > 0) setTimeout(() => tryNow(left - 1), 1000);
    };
    tryNow(30);
  };
  // A send that can't reach the server (Windows switching networks cancels requests in flight
  // for a moment) is tried again for about 10 s before anyone is told the stream ended.
  // Answers from the server (refused, not found...) are final.
  const signal = async (kind, fields) => {
    for (const wait of [500, 1000, 2000, 3000, 4000, 0]) {
      try { return await api("signal", { kind, conn: core.conn, ...fields }); }
      catch (e) {
        if (e.status !== 0 || !wait || !core.conn) throw e;
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  };
  const error = (e) => { if (message) message.textContent = e.message; };
  const note = (text) => { if (status) status.textContent = text; };
  const liveCount = () => {
    const live = [...peers.values()].filter((p) => p.pc?.connectionState === "connected" || p.state === "connected");
    const fps = Math.max(0, ...live.map((p) => p.stats?.fps || 0));
    note(`Live · ${live.length} viewer${live.length === 1 ? "" : "s"}${capture?.native ? ` · graphics card${fps ? ` · ${fps} fps` : ""}` : ""}`);
  };
  const syncButtons = () => {
    if (!watchButton) return;
    if (startButton) {
      startButton.textContent = capture ? "Stop sharing" : app ? "Go live" : launchKey ? "Start sharing and pair" : "Share entire screen";
      startButton.disabled = capturing || !!viewing;
    }
    watchButton.textContent = viewing ? "Stop watching" : "Refresh streams";
    if (quality) quality.disabled = !!capture || capturing;
    if (pairButton) {
      pairButton.disabled = pairing || paired || !capture;
      pairButton.textContent = paired ? "Windows helper paired" : "Pair Windows helper";
    }
    if (controlButton) {
      const open = viewing?.channel?.readyState === "open";
      controlButton.hidden = !viewing?.control || !open;
      requestButton.hidden = !open || !!viewing?.control;
      requestButton.disabled = !!viewing?.requested;
      requestButton.textContent = viewing?.requested ? "Request sent" : "Request control";
      controlButton.textContent = stopInput ? "Release control" : "Take control";
      pointerButton.hidden = !stopInput;
    }
    if (micButton) {
      micButton.hidden = !viewing?.control || viewing?.channel?.readyState !== "open";
      micButton.textContent = micTrack ? "Mic on" : "Mic off";
      micButton.classList.toggle("grey", !micTrack);
    }
    if (cameraButton) {
      cameraButton.hidden = !viewing?.control || viewing?.channel?.readyState !== "open"
        || viewing?.cameraChannel?.readyState !== "open";
      cameraButton.textContent = camera?.timer ? "Camera on" : camera ? "Cancel camera" : "Camera off";
      cameraButton.classList.toggle("grey", !camera?.timer);
      cameraButton.setAttribute("aria-pressed", String(!!camera?.timer));
    }
    paintJackbox();
    drawCursor();
  };
  document.addEventListener("pointerlockchange", drawCursor);

  function drawCursor() {
    const surface = cursorOverlay?.parentElement;
    if (!surface) return;
    const state = viewing?.cursorState;
    const shape = state?.id && viewing.cursorShapes?.get(state.id);
    const controlling = !!stopInput && !!viewing?.inputActive;
    const locked = document.pointerLockElement === surface;
    const visible = state?.visible && !locked;
    // (the PC hides its cursor while you type, and some apps hide it too: while the mouse
    // isn't locked, keep an arrow so it never just disappears)
    const css = !state || !controlling ? "" : locked ? "none" : !state.visible ? "default"
      : shape ? `url("${shape.url}") ${shape.hx} ${shape.hy}, default` : "default";
    if (surface.style.cursor !== css) surface.style.cursor = css;
    const onVideo = visible && !controlling && Number.isFinite(state.x) && Number.isFinite(state.y);
    cursorOverlay.hidden = !onVideo || !video.videoWidth;
    if (cursorOverlay.hidden) return;
    const w = video.clientWidth, h = video.clientHeight;
    const scale = Math.min(w / video.videoWidth, h / video.videoHeight);
    const width = scale * video.videoWidth, height = scale * video.videoHeight;
    const x = (w - width) / 2 + state.x * width - (shape?.hx || 0);
    const y = (h - height) / 2 + state.y * height - (shape?.hy || 0);
    const url = shape?.url;
    if (url && cursorOverlay.getAttribute("src") !== url) cursorOverlay.src = url;
    if (!url) cursorOverlay.removeAttribute("src");
    cursorOverlay.classList.toggle("fallback", !url);
    cursorOverlay.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }

  function receiveCursor(peer, data) {
    if (viewing !== peer || typeof data !== "string" || data.length > 19_000) return;
    let packet;
    try { packet = JSON.parse(data); } catch { return; }
    if (!Number.isSafeInteger(packet?.id) || packet.id < 0) return;
    if (packet.t === "cursor-shape") {
      if (typeof packet.png !== "string" || !/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(packet.png) ||
          ![packet.hx, packet.hy].every((n) => Number.isInteger(n) && n >= 0 && n < 96)) return;
      const shapes = peer.cursorShapes ||= new Map();
      if (shapes.has(packet.id)) return;
      if (shapes.size >= 8) shapes.delete(shapes.keys().next().value);
      shapes.set(packet.id, { url: "data:image/png;base64," + packet.png, hx: packet.hx, hy: packet.hy });
      if (peer.cursorState?.id === packet.id) drawCursor();
    } else if (packet.t === "cursor-state") {
      const validPosition = [packet.x, packet.y].every((n) => n === null || (Number.isFinite(n) && n >= 0 && n <= 1));
      if (typeof packet.visible !== "boolean" || !validPosition || !Number.isSafeInteger(packet.seq) ||
          packet.seq <= (peer.cursorState?.seq || 0)) return;
      peer.cursorState = packet;
      drawCursor();
    }
  }

  function sampleLatency(peer, element, frame) {
    const probe = peer.probe;
    if (!probe?.pending || document.hidden) return;
    if (performance.now() - probe.pending.at >= 1500) {
      probe.pending = null;
      probe.missed++;
      return;
    }
    const value = targetColor(element, probe);
    if (value === null || value === probe.pending.color) return;
    probe.times.push(Math.max(0, frame.expectedDisplayTime - probe.pending.at));
    probe.pending = null;
    if (probe.times.length === 50) {
      const sorted = [...probe.times].sort((a, b) => a - b);
      const median = Math.round((sorted[24] + sorted[25]) / 2);
      const p95 = Math.round(sorted[47]);
      note(`50 clicks · Median ${median} ms · p95 ${p95} ms · ${probe.missed} missed`);
      if (peer.channel?.readyState === "open") peer.channel.send("viewer-stats:" + JSON.stringify({
        probe: "click-to-display", samples: 50, medianMs: median, p95Ms: p95, missed: probe.missed,
      }));
    } else {
      note(`Latency test · ${probe.times.length}/50 clicks`);
    }
  }

  function targetColor(element, probe) {
    if (!element.videoWidth || !element.videoHeight || !probe.context) return null;
    const ctx = probe.context;
    const y = Math.floor(element.videoHeight / 2);
    try {
      for (const [i, x] of [0.25, 0.5, 0.75].entries()) {
        ctx.drawImage(element, Math.floor(element.videoWidth * x), y, 1, 1, i, 0, 1, 1);
      }
      const p = ctx.getImageData(0, 0, 3, 1).data;
      const marker = (i) => p[i] > 155 && p[i + 1] < 95 && p[i + 2] > 155;
      if (marker(0) && marker(8)) {
        if (p[4] > 190 && p[5] > 190 && p[6] > 190) return true;
        if (p[4] < 55 && p[5] < 55 && p[6] < 55) return false;
      }
    } catch { /* a video frame was not available */ }
    return null;
  }

  function showMedia(stream, muted = false) {
    if (!video) return;
    video.muted = muted;
    video.srcObject = stream;
    video.hidden = !stream;
    player.hidden = !stream;
    drawCursor();
    if (!stream && document.fullscreenElement === player) document.exitFullscreen().catch(() => {});
    if (stream) video.play().catch(() => {});
  }

  async function configuration(privateAddress = false) {
    if (!relay || relay.until < Date.now()) {
      relay = { until: Date.now() + 60_000, pending: core.api("turn", { ttl: 3600 }, { quiet: true })
        .then((r) => {
          relay.until = Date.now() + Math.max(60, (r.ttl || 3600) - 600) * 1000;
          relay.error = null;
          return r.iceServers || [];
        }).catch((e) => { relay.error = e.message; return []; }) };
    }
    const servers = await relay.pending;
    if (privateAddress) {
      if (!servers.some((server) => [server.urls].flat().some((url) => /^turns?:/i.test(url)))) {
        throw new Error("The relay is unavailable for streams shared across accounts.");
      }
      return { iceServers: servers, iceTransportPolicy: "relay" };
    }
    return { iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }, ...servers] };
  }

  // Send a single SDP containing the ICE candidates over the existing launcher socket.
  async function describe(pc, description) {
    await pc.setLocalDescription(description);
    if (pc.iceGatheringState !== "complete") {
      await new Promise((resolve) => {
        const done = () => { clearTimeout(timer); pc.removeEventListener("icegatheringstatechange", check); resolve(); };
        const check = () => { if (pc.iceGatheringState === "complete") done(); };
        const timer = setTimeout(done, 6000);
        pc.addEventListener("icegatheringstatechange", check);
        check();
      });
    }
    return pc.localDescription?.sdp;
  }

  function dropPeer(conn, notify = false, why = "") {
    const peer = peers.get(conn);
    if (!peer) return;
    if (peer.gid) gpuLog(`drop viewer ${peer.gid}${notify ? " (told it the stream ended)" : ""}${why ? ": " + why : ""}`);
    peers.delete(conn);
    renderRequests();
    if (peer.channel) native.release(peer.channel);
    clearTimeout(peer.timer);
    peer.pc?.close();
    if (peer.gid) {
      peer.channel.readyState = "closed";
      gpu.send({ t: "stop-peer", peer: peer.gid });
    }
    if (notify && core.conn) signal("ended", { id: peer.id, to: peer.uid, toConn: conn }).catch(() => {});
    if (capture) liveCount();
  }

  function stopSharing() {
    generation++;
    capturing = false;
    const stream = capture;
    capture = null;
    const current = broadcast;
    broadcast = null;
    if (audience) audience.value = "private";
    clearInterval(lease);
    lease = null;
    for (const conn of peers.keys()) dropPeer(conn, true, "stream stopped on this PC");
    if (current) core.api("streaming_stop", { session: current.session }, { quiet: true, keepalive: true })
      .then(refreshDirectory).catch(() => {});
    native.disconnect();
    paired = false;
    app?.live(false);
    stream?.getTracks().forEach((track) => track.stop());
    if (!viewing) showMedia(null);
    syncButtons();
  }

  function stopWatching(why = "") {
    const peer = viewing;
    viewing = null;
    // (the host writes this in its log: the PC can't see why a viewer left otherwise)
    try { if (peer?.channel?.readyState === "open") peer.channel.send("viewer-bye:" + String(why).slice(0, 120)); } catch { /* closing anyway */ }
    clearInterval(statsTimer);
    statsTimer = null;
    if (connectionStats) connectionStats.textContent = "";
    stopInput?.();
    stopInput = null;
    micTrack?.stop();
    micTrack = null;
    stopCamera();
    clearTimeout(peer?.timer);
    peer?.pc?.close();
    if (peer?.conn && core.conn) signal("leave", { owner: peer.owner, id: peer.id, toConn: peer.conn }).catch(() => {});
    if (!capture) showMedia(null);
    syncButtons();
  }

  async function share() {
    if (capture) { stopSharing(); note("Stream stopped."); return; }
    if (!access()?.owner || !core.conn) throw new Error("Wait for the launcher to connect, then try again.");
    const ready = gpuReady();
    if (!ready && !navigator.mediaDevices?.getDisplayMedia) throw new Error("This browser does not support desktop capture.");
    const attempt = ++generation;
    capturing = true;
    syncButtons();
    let stream, track;
    try {
      const { width, height, bitrate } = profiles[quality.value];
      if (ready) {
        // The screen chosen in the tray menu, by its Windows name.
        const screen = ready.monitors.find((m) => m.name === app.monitor?.name)
          || ready.monitors.find((m) => m.primary) || ready.monitors[0];
        if (!screen) throw new Error("No screen found to share.");
        const even = (n) => Math.max(2, Math.floor(n / 2) * 2);
        const scale = Math.min(1, width / screen.width, height / screen.height);
        gpu.send({ t: "configure", monitor: screen.index, width: even(scale * screen.width),
          height: even(scale * screen.height), fps: 60, kbps: bitrate / 1000, audio: true, clientCursor: !!app.directInput });
        stream = { native: true, height: even(scale * screen.height), getTracks: () => [] };
        gpuWorked = false;
        gpuFailures = [];
      } else {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { displaySurface: "monitor", width: { ideal: width, max: width }, height: { ideal: height, max: height }, frameRate: { ideal: 60, max: 60 } },
          audio: true, systemAudio: "include", surfaceSwitching: "exclude", selfBrowserSurface: "exclude",
        });
      }
      if (attempt !== generation || !access()?.owner || !core.conn) return;
      if (!stream.native) {
        track = stream.getVideoTracks()[0];
        if (track?.getSettings().displaySurface !== "monitor") throw new Error("Select an entire screen in the sharing picker.");
        // "detail" switches the encoder to its screen-share mode, which holds
        // frames to save quality. "motion" sends each frame as soon as it can.
        track.contentHint = "motion";
        track.addEventListener("ended", () => {
          if (capture === stream) { stopSharing(); note("Stream stopped."); }
        });
      }
      const current = { conn: core.conn, session: crypto.randomUUID().replaceAll("-", ""), mode: audience.value };
      await api("live", { ...current, start: true });
      if (attempt !== generation || core.conn !== current.conn || track?.readyState === "ended") {
        await api("stop", { session: current.session });
        return;
      }
      broadcast = current;
      capture = stream;
      refreshDirectory();
      lease = setInterval(() => refresh(true), 15_000);
      // (graphics-card capture has no preview here: the screen is right there)
      if (!stream.native) showMedia(capture, true);
      if (app) {
        try {
          await native.pair("app", () => capture === stream);
          if (capture === stream) paired = true;
        } catch (e) { error(e); }
        app.live(true);
        gpuLog("stream live");
      } else if (launchKey) {
        const secret = launchKey;
        launchKey = null;
        try {
          await native.pair(secret, () => capture === stream);
          if (capture === stream) paired = true;
        } catch (e) { error(e); }
      }
      liveCount();
    } finally {
      if (capture !== stream) stream?.getTracks().forEach((track) => track.stop());
      if (attempt === generation) {
        capturing = false;
        syncButtons();
      }
    }
  }

  async function watch(entry) {
    if (viewing) { stopWatching("Stopped watching."); note("Stopped watching."); }
    if (!entry) { await refreshDirectory(); return; }
    if (capture || capturing) throw new Error("Stop sharing on this device before watching a stream.");
    if (!core.conn) throw new Error("Wait for the launcher to connect, then try again.");
    const peer = { id: crypto.randomUUID().replaceAll("-", ""), owner: entry.id, role: entry.role, control: false, conn: null, pc: null };
    viewing = peer;
    syncButtons();
    note("Connecting to " + entry.name + "...");
    peer.timer = setTimeout(() => {
      if (viewing !== peer) return;
      stopWatching("not connected after 30 s");
      // (no relay is the usual reason a stream never connects: say why there wasn't one)
      note(relay?.error ? "Couldn't connect without the relay. " + relay.error : "No stream connected. The stream may be full or offline.");
    }, 30_000);
    try { await signal("ready", { owner: peer.owner, id: peer.id }); }
    catch (e) { if (viewing === peer) { stopWatching("Couldn’t connect."); note("Couldn’t connect."); } throw e; }
  }

  async function offer(event) {
    if (!capture || event.owner !== core.boot.me.id || event.conn === core.conn) return;
    const isOwner = event.from === core.boot.me.id;
    const others = [...peers.values()].filter((p) => p.uid !== core.boot.me.id).length;
    if (!peers.has(event.conn) && (peers.size >= maxViewers || (!isOwner && others >= maxViewers - 1))) return;
    const stream = capture;
    dropPeer(event.conn, false, "the viewer connected again");
    const peer = { id: event.id, uid: event.from, name: event.name, role: event.role, control: event.role === "control", pc: null, channel: null, cursorSeq: 0 };
    peers.set(event.conn, peer);
    peer.timer = setTimeout(() => dropPeer(event.conn, false, "not connected after 30 s"), 30_000);
    try {
      const config = await configuration(!isOwner);
      if (peers.get(event.conn) !== peer || capture !== stream) return;
      const { bitrate } = profiles[quality.value];
      if (stream.native) {
        // The app makes the offer; it comes back through onGpu and goes out below.
        peer.gid = crypto.randomUUID().replaceAll("-", "");
        peer.channel = {
          readyState: "connecting",
          bufferedAmount: 0,
          send(data) { if (this.readyState === "open") gpu.send({ t: "send", peer: peer.gid, channel: "desktop-input", data: String(data) }); },
        };
        if (app.directInput) {
          peer.directInput = true;
          gpu.send({ t: "control", peer: peer.gid, allowed: peer.control });
        }
        gpu.send({
          t: "start-peer", peer: peer.gid, iceServers: config.iceServers, relayOnly: config.iceTransportPolicy === "relay",
          kbps: (isOwner ? bitrate : Math.min(6_000_000, bitrate)) / 1000, fps: isOwner ? 60 : 30,
          scaleDown: isOwner ? 1 : Math.max(1, (stream.height || 1080) / 1080),
          separateKeys: !!peer.directInput,
          cameraAllowed: isOwner && peer.control,
        });
        return;
      }
      const pc = peer.pc = new RTCPeerConnection(config);
      const channel = peer.channel = pc.createDataChannel("desktop-input");
      const cursorChannel = pc.createDataChannel("desktop-cursor", { ordered: false, maxRetransmits: 0 });
      cursorChannel.onmessage = ({ data }) => onCursor(event.conn, peer, data);
      channel.onmessage = ({ data }) => onInput(event.conn, peer, data);
      channel.onopen = renderRequests;
      channel.onclose = () => { native.release(channel); renderRequests(); };
      for (const track of stream.getTracks()) {
        // Each track gets its own stream id. When audio and video share one,
        // the viewer holds every video frame back to line it up with the
        // audio buffer, which is most of the delay you can feel.
        const transceiver = pc.addTransceiver(track, {
          direction: "sendonly", streams: [new MediaStream([track])],
          sendEncodings: track.kind === "video" ? [{
            maxBitrate: isOwner ? profiles[quality.value].bitrate : Math.min(6_000_000, profiles[quality.value].bitrate),
            maxFramerate: isOwner ? 60 : 30,
            scaleResolutionDownBy: isOwner ? 1 : Math.max(1, (track.getSettings().height || 1080) / 1080),
            priority: isOwner ? "high" : "low",
          }] : [],
        });
        const { sender } = transceiver;
        if (track.kind === "video") {
          preferFastCodec(transceiver);
          const params = sender.getParameters();
          params.degradationPreference = favorsMotion() ? "maintain-framerate" : "balanced";
          await sender.setParameters(params).catch(() => {});
        }
      }
      pc.onconnectionstatechange = () => {
        if (peers.get(event.conn) !== peer) return;
        if (pc.connectionState === "connected") {
          clearTimeout(peer.timer);
          liveCount();
        }
        if (["failed", "closed"].includes(pc.connectionState)) dropPeer(event.conn, true);
      };
      const sdp = await describe(pc, await pc.createOffer());
      if (peers.get(event.conn) === peer && capture === stream) {
        await signal("offer", { id: event.id, to: event.from, toConn: event.conn, sdp });
      }
    } catch (e) {
      if (peers.get(event.conn) === peer) { dropPeer(event.conn, true, "starting the viewer failed: " + e.message); error(e); }
    }
  }

  // Viewer input, from a browser data channel or from the app. Only a viewer with
  // control gets through, at most 200 characters, with stale cursor moves dropped.
  function onCursor(conn, peer, data) {
    if (peers.get(conn) !== peer || !peer.control || typeof data !== "string" || data.length > 200) return;
    let packet;
    try { packet = JSON.parse(data); } catch { return; }
    if (packet?.t !== "move" || !Number.isSafeInteger(packet.seq) || packet.seq <= peer.cursorSeq) return;
    peer.cursorSeq = packet.seq;
    native.receive(peer.channel, data);
  }
  function onInput(conn, peer, data) {
    if (peers.get(conn) !== peer) return;
    if (typeof data === "string" && /^viewer-(stats|bye):/.test(data)) {
      gpuLog(`viewer ${(peer.gid || peer.id || "").slice(0, 8)} ${data.slice(0, 260)}`);
      return;
    }
    if (data === "request-control" && !peer.control) {
      if (peer.requested || Date.now() - (peer.lastRequest || 0) < 5000) {
        if (!peer.requested) peer.channel.send("control-denied");
        return;
      }
      peer.lastRequest = Date.now();
      peer.requested = true;
      renderRequests();
    } else if (peer.control && !peer.directInput) {
      if (typeof data !== "string" || data.length > 200) return;
      let packet;
      try { packet = JSON.parse(data); } catch { return; }
      if (Number.isSafeInteger(packet?.seq)) {
        if (packet.t === "move" && packet.seq <= peer.cursorSeq) return;
        peer.cursorSeq = Math.max(peer.cursorSeq, packet.seq);
      }
      native.receive(peer.channel, data);
    }
  }

  // Lines from the app's capture process (only in the app).
  function onGpu(m) {
    const idle = !capture && !capturing && !viewing;
    if (m.t === "setup") { if (idle) note(`Getting the video encoder ready · ${m.progress}%`); return; }
    if (m.t === "ready") { if (idle) note("Ready"); return; }
    if (m.t === "exit" && m.reason && idle) note("Graphics-card capture isn't available right now, so Go live shares from this window instead.");
    // A failed capture start is retried by the app every few seconds. Give up on it
    // (and share from this window) only if it never worked in this share, keeps
    // failing, or the capture process is gone.
    let giveUp = m.t === "exit";
    if (m.t === "error" && /^Video capture failed/.test(m.message || "")) {
      const now = Date.now();
      gpuFailures = [...gpuFailures.filter((t) => now - t < 60_000), now];
      giveUp = !gpuWorked || gpuFailures.length >= 3;
      gpuLog(`capture failed (${gpuFailures.length} in the last minute)${giveUp ? ", switching to the window's own capture" : ", the app retries"}`);
    }
    if (giveUp) {
      gpuOff = true;
      if (capture?.native) {
        gpuLog("stopping the stream to share from the window instead");
        stopSharing();
        note("Graphics-card capture stopped working, so this PC shares from the window instead.");
        setTimeout(() => act(share), 500);
      }
      return;
    }
    if (m.t === "error" && /^Video capture failed/.test(m.message || "")) return;
    // (a viewer that just left can race a send; that's not worth showing)
    if (m.t === "error") { if (capture?.native && !/^Unknown viewer/.test(m.message || "")) error(new Error(m.message)); return; }
    const found = [...peers].find(([, p]) => p.gid && p.gid === m.peer);
    if (!found) return;
    const [conn, peer] = found;
    if (m.t === "offer" && capture?.native && typeof m.sdp === "string") {
      signal("offer", { id: peer.id, to: peer.uid, toConn: conn, sdp: m.sdp })
        .catch((e) => { if (peers.get(conn) === peer) { dropPeer(conn, true, "sending the offer failed: " + e.message); error(e); } });
    } else if (m.t === "state") {
      if (m.state === "connected") {
        peer.state = "connected";
        peer.channel.readyState = "open";
        clearTimeout(peer.timer);
        liveCount();
        renderRequests();
      } else if (m.state === "failed" || m.state === "closed") dropPeer(conn, true, "connection " + m.state);
    } else if (m.t === "input") {
      if (m.channel === "desktop-cursor") {
        if (!peer.directInput) onCursor(conn, peer, m.data);
      }
      else onInput(conn, peer, m.data);
    } else if (m.t === "stats") {
      peer.stats = m;
      if (m.fps > 0) gpuWorked = true;
      liveCount();
    }
  }
  gpu?.on(onGpu);

  async function answer(event, peer) {
    peer.conn = event.conn;
    const config = await configuration(peer.owner !== core.boot.me.id);
    if (viewing !== peer) return;
    const pc = peer.pc = new RTCPeerConnection(config);
    const controlState = (data) => {
      if (viewing !== peer || !["active", "active-direct", "busy", "unpaired"].includes(data)) return;
      peer.inputActive = data === "active" || data === "active-direct";
      drawCursor();
    };
    pc.ondatachannel = ({ channel }) => {
      if (viewing !== peer) { channel.close(); return; }
      if (channel.label === "desktop-camera" && !peer.cameraChannel) {
        peer.cameraChannel = channel;
        channel.onopen = syncButtons;
        channel.onclose = () => {
          if (viewing === peer) { stopCamera(); syncButtons(); }
        };
        syncButtons();
        return;
      }
      if (channel.label === "desktop-keys" && !peer.keyChannel) {
        peer.keyChannel = channel;
        channel.onmessage = ({ data }) => controlState(data);
        return;
      }
      if (channel.label === "desktop-cursor" && !peer.cursorChannel) {
        peer.cursorChannel = channel;
        channel.onmessage = ({ data }) => receiveCursor(peer, data);
        channel.onclose = () => {
          peer.cursorState = null;
          if (viewing === peer) drawCursor();
        };
        return;
      }
      if (channel.label !== "desktop-input") { channel.close(); return; }
      peer.channel = channel;
      channel.onopen = syncButtons;
      channel.onmessage = ({ data }) => {
        controlState(data);
        if (viewing !== peer || !["control-allowed", "control-denied", "control-revoked"].includes(data)) return;
        peer.requested = false;
        peer.control = data === "control-allowed";
        if (!peer.control) { stopInput?.(); stopInput = null; stopMic(); stopCamera(); }
        note(peer.control ? "Control approved. Select Take control."
          : data === "control-denied" ? "The host declined your request." : "The host took control back.");
        syncButtons();
      };
      channel.onclose = () => {
        if (viewing !== peer) return;
        stopInput?.();
        stopInput = null;
        stopCamera();
        syncButtons();
      };
      syncButtons();
    };
    pc.ontrack = (e) => {
      if (viewing !== peer) return;
      lowLatency(e.receiver);
      if (e.track.kind === "video") preferFastCodec(e.transceiver);
      // Audio and video arrive as separate streams so neither waits for the
      // other. Play both from one element.
      peer.media ||= new MediaStream();
      if (!peer.media.getTracks().includes(e.track)) peer.media.addTrack(e.track);
      if (video.srcObject !== peer.media) showMedia(peer.media);
      if (e.track.kind === "video" && typeof video.requestVideoFrameCallback === "function") {
        const element = video;
        const sample = (_, frame) => {
          if (viewing !== peer || video !== element || element.srcObject !== peer.media) return;
          if (!document.hidden && Number.isFinite(frame.receiveTime) && frame.expectedDisplayTime >= frame.receiveTime) {
            peer.displayMs = (peer.displayMs || 0) + frame.expectedDisplayTime - frame.receiveTime;
            peer.displayFrames = (peer.displayFrames || 0) + 1;
          }
          if (latencyProbe) sampleLatency(peer, element, frame);
          element.requestVideoFrameCallback(sample);
        };
        element.requestVideoFrameCallback(sample);
      }
    };
    pc.onconnectionstatechange = () => {
      if (viewing !== peer) return;
      if (pc.connectionState === "connected") {
        clearTimeout(peer.timer);
        note("Watching live");
        if (!statsTimer) {
          connectionStats.textContent = "Measuring connection…";
          updateStats(peer);
          statsTimer = setInterval(() => updateStats(peer), 2000);
        }
      }
      else if (["failed", "closed"].includes(pc.connectionState)) { stopWatching("Stream disconnected."); note("Stream disconnected."); }
    };
    await pc.setRemoteDescription({ type: "offer", sdp: event.sdp });
    // (the audio line also carries this device's mic back, so the Mic button can switch
    // it on later without renegotiating; nothing is sent until then)
    for (const t of pc.getTransceivers()) {
      if (t.receiver.track?.kind === "audio") { try { t.direction = "sendrecv"; } catch { /* older offer */ } }
    }
    const sdp = await describe(pc, await pc.createAnswer());
    if (viewing === peer) await signal("answer", { owner: peer.owner, id: event.id, toConn: event.conn, sdp });
  }

  async function receive(event) {
    if (event.toConn !== core.conn) return;
    if (event.kind === "ready") return offer(event);
    const sender = peers.get(event.conn);
    if (sender?.id === event.id && sender.uid === event.from) {
      if (event.kind === "leave") dropPeer(event.conn, false, "the viewer left");
      if (event.kind === "answer" && sender.role !== event.role) { dropPeer(event.conn, true, "the viewer's role changed"); return; }
      if (event.kind === "answer" && sender.gid && !sender.answered && typeof event.sdp === "string") {
        sender.answered = true;
        gpu.send({ t: "answer", peer: sender.gid, sdp: event.sdp });
      }
      if (event.kind === "answer" && sender.pc?.signalingState === "have-local-offer") {
        try { await sender.pc.setRemoteDescription({ type: "answer", sdp: event.sdp }); }
        catch (e) { dropPeer(event.conn, true); error(e); }
      }
    }
    const peer = viewing;
    if (peer?.id !== event.id || peer.owner !== event.from) return;
    if (event.kind === "ended" && peer.conn === event.conn) { stopWatching("Stream ended."); note("Stream ended."); }
    if (event.kind === "offer" && !peer.conn) {
      peer.role = event.role;
      peer.control = event.role === "control";
      try { await answer(event, peer); }
      catch (e) { if (viewing === peer) { stopWatching("Couldn’t connect."); note("Couldn’t connect."); error(e); } }
    }
  }

  function renderRequests() {
    if (!requests) return;
    const guests = [...peers.values()].filter((peer) => peer.uid !== core.boot?.me.id &&
      peer.channel?.readyState === "open" && (peer.requested || peer.control));
    requests.hidden = !guests.length;
    requests.replaceChildren(...guests.map((peer) => {
      function decide(result) {
        if (peer.channel.readyState !== "open") return;
        peer.requested = false;
        peer.control = result === "control-allowed";
        if (peer.directInput) gpu.send({ t: "control", peer: peer.gid, allowed: peer.control });
        if (!peer.control) native.release(peer.channel);
        peer.channel.send(result);
        renderRequests();
      }
      return h("div.lx-stream-grant", null, h("strong", { text: peer.name || "Viewer" }),
        peer.requested ? h("div.lx-stream-actions", null,
          btn("ls-btn.small", "Approve control", () => decide("control-allowed")),
          btn("ls-btn.grey.small", "Decline", () => decide("control-denied")))
          : btn("ls-btn.grey.small", "Take back control", () => decide("control-revoked")));
    }));
  }

  async function updateStats(peer) {
    try {
      const stats = await peer.pc.getStats();
      if (viewing !== peer || !connectionStats) return;
      const transport = [...stats.values()].find((item) => item.type === "transport" && item.selectedCandidatePairId);
      const pair = transport && stats.get(transport.selectedCandidatePairId);
      const candidates = pair && [stats.get(pair.localCandidateId), stats.get(pair.remoteCandidateId)];
      const path = candidates?.every(Boolean)
        ? (candidates.some((item) => item.candidateType === "relay") ? "TURN relay" : "Direct") : "Route unknown";
      // A small buffer only when the picture has been stalling: no delay added on a steady
      // connection, up to 60 ms after freezes (bumpy Wi-Fi or relay), easing back after 20 s calm.
      const inboundVideo = [...stats.values()].find((item) => item.type === "inbound-rtp" && item.kind === "video");
      if (inboundVideo) {
        const freezes = inboundVideo.freezeCount || 0;
        const now = Date.now();
        peer.bufferMs ??= 0;
        if (freezes > (peer.seenFreezes ?? freezes)) { peer.bufferMs = Math.min(60, peer.bufferMs + 20); peer.calmSince = now; }
        else if (peer.bufferMs && now - (peer.calmSince || now) > 20_000) { peer.bufferMs -= 10; peer.calmSince = now; }
        peer.calmSince ??= now;
        peer.seenFreezes = freezes;
        for (const receiver of peer.pc.getReceivers()) {
          if (receiver.track?.kind === "video" && "jitterBufferTarget" in receiver && receiver.jitterBufferTarget !== peer.bufferMs) receiver.jitterBufferTarget = peer.bufferMs;
        }
      }
      const ping = Number.isFinite(pair?.currentRoundTripTime) ? `${Math.round(pair.currentRoundTripTime * 1000)} ms RTT` : "";
      const dimensions = video?.videoHeight ? `${video.videoWidth} × ${video.videoHeight}` : "";
      const inbound = [...stats.values()].find((item) => item.type === "inbound-rtp" && item.kind === "video");
      const fps = inbound?.framesPerSecond ? `${Math.round(inbound.framesPerSecond)} fps` : "";
      const codec = inbound?.codecId && stats.get(inbound.codecId)?.mimeType?.replace(/^video\//i, "");
      // Time this device spends on each frame (buffer + decode), measured
      // over the last interval. Half the round trip covers the network.
      let delay = "";
      if (inbound && Number.isFinite(inbound.totalProcessingDelay) && inbound.framesDecoded) {
        const last = peer.lastInbound;
        const frames = inbound.framesDecoded - (last?.framesDecoded || 0);
        const spent = inbound.totalProcessingDelay - (last?.totalProcessingDelay || 0);
        peer.lastInbound = { framesDecoded: inbound.framesDecoded, totalProcessingDelay: inbound.totalProcessingDelay };
        if (frames > 0) {
          const network = Number.isFinite(pair?.currentRoundTripTime) ? pair.currentRoundTripTime / 2 : 0;
          delay = `~${Math.round((spent / frames + network) * 1000)} ms delay`;
        }
      }
      connectionStats.textContent = [path, ping, delay, dimensions, fps, codec].filter(Boolean).join(" · ");
      // (for the host's log)
      peer.statTicks = (peer.statTicks || 0) + 1;
      if (peer.statTicks % 3 === 0 && peer.channel?.readyState === "open" && inbound) {
        const last = peer.lastReportedInbound;
        const delta = (sum, count) => {
          const n = inbound[count] - last?.[count];
          const total = inbound[sum] - last?.[sum];
          return last?.id === inbound.id && n > 0 && Number.isFinite(total) && total >= 0
            ? Math.round(10000 * total / n) / 10 : null;
        };
        const seconds = (inbound.timestamp - last?.timestamp) / 1000;
        peer.channel.send("viewer-stats:" + JSON.stringify({
          fps: last?.id === inbound.id && seconds > 0
            ? Math.max(0, Math.round((inbound.framesDecoded - last.framesDecoded) / seconds)) : null,
          freezes: inbound.freezeCount || 0,
          freezeMs: Math.round((inbound.totalFreezesDuration || 0) * 1000), lost: inbound.packetsLost || 0,
          kf: inbound.keyFramesDecoded || 0, rtt: Number.isFinite(pair?.currentRoundTripTime) ? Math.round(pair.currentRoundTripTime * 1000) : null,
          path: path === "TURN relay" ? "relay" : path === "Direct" ? "direct" : "?", hidden: document.hidden,
          jitterMs: delta("jitterBufferDelay", "jitterBufferEmittedCount"),
          processingMs: delta("totalProcessingDelay", "framesDecoded"),
          decodeMs: delta("totalDecodeTime", "framesDecoded"),
          displayMs: peer.displayFrames ? Math.round(10 * peer.displayMs / peer.displayFrames) / 10 : null,
        }));
        peer.lastReportedInbound = inbound;
        peer.displayMs = peer.displayFrames = 0;
      }
    } catch {
      if (viewing === peer && connectionStats) connectionStats.textContent = "Connection stats unavailable.";
    }
  }

  function displayGrants(list) {
    grantCache = list;
    if (!grants) return;
    grants.replaceChildren(...list.map(({ name, role }) => h("div.lx-stream-grant", null, h("span", { text: name }),
      roleSelect(role, `Access for ${name}`, (e) => act(() => changeGrant(name, e.target.value))),
      btn("ls-btn.grey.small", "Revoke", () => act(() => changeGrant(name, null))))));
  }

  function roleSelect(role, label, onchange) {
    const select = h("select.ls-input", { "aria-label": label, onchange },
      h("option", { value: "watch", text: "Watch" }), h("option", { value: "control", text: "Control" }));
    select.value = role;
    return select;
  }

  function enforceRoles(viewers) {
    const roles = new Map(viewers.map((u) => [u.id, u.active ? u.role : null]));
    for (const [conn, peer] of peers) {
      if (peer.uid === core.boot.me.id) continue;
      const mode = broadcast?.mode;
      const canWatch = mode === "public" || (mode === "friends" && friendIds.has(peer.uid));
      const role = mode === "private" || (mode === "friends" && !canWatch) ? null
        : roles.has(peer.uid) ? roles.get(peer.uid) : canWatch ? "watch" : null;
      if (role !== peer.role) dropPeer(conn, true, "access changed");
    }
  }

  async function changeGrant(name, role) {
    const out = await api("grant", { name, role });
    displayGrants(out.viewers);
    enforceRoles(out.viewers);
  }

  async function refresh(enforce = false) {
    if (!core.boot || !panel || refreshing) return;
    const boot = core.boot;
    const mounted = panel;
    const peer = viewing;
    refreshing = true;
    try {
      if (enforce && broadcast) await publishAudience(broadcast.mode);
      const state = await api("status", { owner: peer?.owner, friends: broadcast?.mode === "friends" });
      if (core.boot !== boot || panel !== mounted) return;
      if (peer && viewing === peer && (!state.watch || (peer.conn && (peer.conn !== state.watch.conn || peer.role !== state.watch.role)))) {
        stopWatching(!state.watch ? "server says the stream isn't live" : "server says the stream or role changed");
        note("Stream ended or your access changed.");
      }
      displayGrants(state.viewers);
      friendIds = new Set(state.friends);
      enforceRoles(state.viewers);
    } catch (e) {
      if (enforce) { stopSharing(); note("Stream stopped because access couldn’t be verified."); }
      error(e);
    } finally {
      refreshing = false;
    }
  }

  async function publishAudience(mode) {
    if (!broadcast || publishing) return;
    const current = broadcast;
    const select = audience;
    publishing = true;
    select.disabled = true;
    try {
      if (mode === "friends" && current.mode !== mode) {
        const state = await api("status", { friends: true });
        if (broadcast !== current) return;
        friendIds = new Set(state.friends);
      }
      await api("live", { ...current, mode });
      if (broadcast !== current) return;
      current.mode = mode;
      enforceRoles(grantCache);
    } catch (e) {
      if (broadcast === current) select.value = current.mode;
      throw e;
    } finally {
      publishing = false;
      if (audience === select) select.disabled = false;
    }
  }

  async function refreshDirectory() {
    const list = directory;
    if (!list) return;
    const { streams } = await api("directory").catch((e) => { error(e); return {}; });
    if (!streams || list !== directory) return;
    const rows = streams.map((entry) => h("div.lx-stream-grant", null,
      h("div", null, h("strong", { text: entry.own ? "My desktop" : entry.name }),
        h("div.ls-sub", { text: entry.own ? `Your stream · ${entry.mode}` : entry.mode === "public" ? "Public stream" : entry.mode === "friends" ? "Friends-only stream" : "Shared with you" })),
      btn("ls-btn.grey.small", entry.role === "control" ? "Connect" : "Watch", () => act(() => watch(entry)))));
    list.replaceChildren(...(rows.length ? rows : [h("p.ls-sub", { text: "No streams are live that you can watch." })]));
  }

  async function act(fn) {
    if (message) message.textContent = "";
    try { await fn(); } catch (e) { error(e); }
  }

  async function downloadStarter() {
    const response = await fetch("/streaming/start-streaming.cmd.txt");
    if (!response.ok) throw new Error("Couldn't download the Windows helper.");
    const lines = (await response.text()).trimEnd().split(/\r?\n/);
    lines[lines.length - 2] = location.origin;
    const url = URL.createObjectURL(new Blob([lines.join("\r\n") + "\r\n"], { type: "application/octet-stream" }));
    h("a", { href: url, download: "Start Streaming.cmd" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  function makePanel() {
    status = h("p.ls-sub", { role: "status", text: "Ready" });
    message = h("p.ls-form-err", { role: "alert" });
    video = h("video.lx-stream-video", { controls: true, playsinline: true, hidden: true });
    cursorOverlay = h("img.lx-stream-cursor", { alt: "", "aria-hidden": "true", hidden: true });
    const surface = h("div.lx-stream-surface", null, video, cursorOverlay);
    cursorResize?.disconnect();
    cursorResize = new ResizeObserver(drawCursor);
    cursorResize.observe(video);
    video.addEventListener("resize", drawCursor);
    const toggleLock = () => act(async () => {
      if (!stopInput) return;
      if (document.pointerLockElement === surface) document.exitPointerLock();
      else {
        surface.focus({ preventScroll: true });
        await surface.requestPointerLock();
      }
    });
    resolution = h("span.ls-sub");
    video.addEventListener("resize", () => {
      resolution.textContent = video.videoHeight ? `${video.videoWidth} × ${video.videoHeight}` : "";
    });
    fullscreenButton = btn("ls-btn.grey", "Fullscreen", () => act(async () => {
      if (document.fullscreenElement === player) await document.exitFullscreen();
      else if (document.fullscreenEnabled) await player.requestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      else throw new Error("Fullscreen is unavailable in this browser.");
    }));
    watchButton = btn("ls-btn.grey.small", "Refresh streams", () => act(() => watch()));
    startButton = access()?.owner ? btn("ls-btn", "Share entire screen", () => act(share)) : null;
    quality = startButton ? h("select.ls-input", { "aria-label": "Stream quality" },
      h("option", { value: "720", text: "720p · Lowest delay" }),
      h("option", { value: "1080", text: "1080p · Lower delay" }),
      h("option", { value: "1440", text: "1440p · Balanced" }),
      h("option", { value: "2160", text: "4K · Maximum detail" })) : null;
    if (quality) quality.value = "720";
    audience = h("select.ls-input", { "aria-label": "Who can watch", onchange: (e) => act(() => publishAudience(e.target.value)) },
      h("option", { value: "private", text: "Private · My account only" }),
      h("option", { value: "invited", text: "Invite only" }),
      h("option", { value: "friends", text: "Friends only" }),
      h("option", { value: "public", text: "Public · All signed-in accounts" }));
    controlButton = btn("ls-btn", "Take control", () => {
      if (stopInput) { stopInput(); stopInput = null; note("Watching live"); }
      else if (viewing?.control && viewing?.channel?.readyState === "open") {
        const peer = viewing;
        if (latencyProbe && !peer.probe) {
          const canvas = document.createElement("canvas");
          canvas.width = 3;
          canvas.height = 1;
          peer.probe = { context: canvas.getContext("2d", { willReadFrequently: true }), times: [], missed: 0 };
        }
        stopInput = S.streamInput.controller(surface, video, peer.channel, note, toggleLock, {
          channel: () => peer.cursorChannel,
          sequence: () => peer.cursorSequence = (peer.cursorSequence || 0) + 1,
          onPrimaryDown: latencyProbe ? (at, time) => {
            const probe = peer.probe;
            if (probe.pending || probe.times.length >= 50 || Math.abs(at.x - 0.5) >= 0.18 ||
                Math.abs(at.y - 0.5) >= 0.22) return;
            const color = targetColor(video, probe);
            if (color !== null) probe.pending = { at: time, color };
          } : undefined,
        }, peer.keyChannel);
      }
      syncButtons();
    });
    requestButton = btn("ls-btn.grey", "Request control", () => {
      if (!viewing || viewing.control || viewing.requested || viewing.channel?.readyState !== "open") return;
      viewing.requested = true;
      viewing.channel.send("request-control");
      note("Waiting for the host to approve control.");
      syncButtons();
    });
    requests = h("div", { hidden: true, "aria-label": "Remote control requests" });
    connectionStats = h("p.ls-sub", { "aria-label": "Connection stats" });
    pointerButton = btn("ls-btn.grey", "Lock mouse (Shift + ↑)", toggleLock);
    micButton = btn("ls-btn.grey", "Mic off", () => act(toggleMic), "Send this device's microphone to the PC");
    cameraButton = btn("ls-btn.grey", "Camera off", () => act(toggleCamera), "Send this device’s camera to the Windows virtual camera");
    cameraButton.setAttribute("aria-pressed", "false");
    pairButton = access()?.owner && !app ? btn("ls-btn.grey", "Pair Windows helper", () => act(async () => {
      const secret = prompt("Paste the pairing key shown by the Windows helper.");
      if (secret == null || !capture) return;
      const stream = capture;
      pairing = true;
      syncButtons();
      try {
        await native.pair(secret.trim(), () => capture === stream);
        if (capture === stream) paired = true;
      } finally { pairing = false; syncButtons(); }
    })) : null;
    player = h("div.lx-stream-player", { hidden: true }, surface,
      h("div.lx-stream-actions.lx-stream-player-actions", null, fullscreenButton,
        btn("ls-btn.grey", "Social", () => globalThis.LauncherStreamSocial?.(), `Social (${S.core.keyLabel(S.core.pref("hotkey"))})`), controlButton, requestButton, pointerButton, micButton, cameraButton, resolution));
    const children = [
      h("h2", { text: "Streaming" }),
      h("section.lx-group.lx-stream-card", null, h("h3", { text: "Share your desktop" }),
        h("div.lx-stream-actions", null, audience, quality, startButton, pairButton)),
      status, message, player, connectionStats, requests,
    ];
    if (access()?.owner) {
      grantInput = h("input.ls-input", { required: true, maxLength: 16, placeholder: "Launcher username", "aria-label": "Launcher username" });
      const role = roleSelect("watch", "Streaming access level");
      grants = h("div");
      children.push(h("section.lx-group.lx-stream-card", null, h("h3", { text: "Sharing permissions" }),
        h("p.ls-sub", { text: "Grant Watch or Control by username. Friends-only streams accept grants for friends." }),
        h("form.lx-stream-actions", { onsubmit: (e) => {
          e.preventDefault();
          act(async () => { await changeGrant(grantInput.value.trim(), role.value); grantInput.value = ""; });
        } }, grantInput, role, h("button.ls-btn.grey", { type: "submit", text: "Grant access" })), grants));
    }
    directory = h("div", null, h("p.ls-sub", { text: "Loading live streams…" }));
    children.push(h("section.lx-group.lx-stream-card", null,
      h("div.lx-stream-heading", null, h("h3", { text: "Live streams" }), watchButton), directory));
    const download = (ext) => h("a.ls-btn.grey.small", {
      href: `/streaming/stream-desktop.${ext}.txt`, download: `stream-desktop.${ext}`, text: `Download .${ext}`,
    });
    const step = (title, ...content) => h("li", null, h("h4", { text: title }), ...content);
    const paragraph = (text) => h("p", { text });
    if (app) children.splice(1, 0, h("details.lx-group.lx-stream-card.lx-stream-guide", { open: true },
      h("summary", { text: "Streaming from this PC" }),
      h("ol", null,
        step("Go live",
          paragraph(app.capture
            ? `Choose Go live. The app shares ${app.monitor?.count > 1 ? `screen ${app.monitor.index + 1}` : "your screen"} with PC sound, captured and encoded on the graphics card, and handles remote control, so there's nothing to pair. Closing this window keeps the stream going from the tray icon.`
            : app.skipPicker
            ? `Choose Go live. The app shares ${app.monitor?.count > 1 ? `screen ${app.monitor.index + 1}` : "your screen"} straight away, without PC sound, and handles remote control, so there's nothing to pair. Closing this window keeps the stream going from the tray icon.`
            : "Choose Go live, pick the screen, and tick Share system audio if you want the PC's sound. The app handles remote control, so there's nothing to pair. Closing this window keeps the stream going from the tray icon.")),
        step("Connect from your Chromebook",
          paragraph("Sign into the same launcher account, open Streaming, and under Live streams choose My desktop, then Connect. Choose Take control, then Fullscreen if you want it. Press Shift + Up Arrow to toggle mouse lock, even in fullscreen. Backtick sends the Windows key and backslash sends Escape.")),
        step("Leave it ready",
          paragraph(app.capture
            ? "Right-click the tray icon to turn on Start with Windows and Go live when the app opens. Then the PC is always ready to watch, with no one at it. The same menu picks which screen to share."
            : "Right-click the tray icon to turn on Start with Windows and Go live when the app opens. Then the PC is always ready to watch, with no one at it, but without PC sound. The same menu picks which screen to share.")))));
    else children.splice(1, 0, h("details.lx-group.lx-stream-card.lx-stream-guide", { open: true },
      h("summary", { text: "Streaming setup" }),
      h("ol", null,
        step("Get the Windows app",
          paragraph("On the Windows PC, download Launcher Streaming and open it, then choose Go live. It captures the screen and PC sound on the graphics card and handles remote control by itself: no Node.js, no helper, no key to paste. The first time it opens, it downloads its video encoder (about 37 MB) from this site."),
          h("div.lx-stream-actions", null,
            h("a.ls-btn.small", { href: "/streaming/LauncherStreaming.exe", download: "LauncherStreaming.exe", text: "Download for Windows" }))),
        step("Or use this browser with the helper",
          paragraph("Install Node.js once on the Windows PC. Download and open Start Streaming.cmd. It starts the helper and opens this page in your browser. Keep the helper window open."),
          h("div.lx-stream-actions", null,
            btn("ls-btn.small", "Download Windows starter", () => act(downloadStarter)),
            h("a.ls-btn.grey.small", { href: "https://nodejs.org/en/download", target: "_blank", rel: "noopener noreferrer", text: "Get Node.js" }),
          )),
        step("Approve screen sharing",
          paragraph("Choose Start sharing and pair, then select the primary monitor in the browser picker. Allow local network access if asked. Keep the Streaming page open on the PC.")),
        step("Connect from your Chromebook",
          paragraph("Sign into the same launcher account, open Streaming, and under Live streams choose My desktop, then Connect. Choose Take control, then Fullscreen if you want it. Press Shift + Up Arrow to toggle mouse lock, even in fullscreen. Backtick sends the Windows key and backslash sends Escape.")),
        step("Choose who else can join",
          paragraph("Private keeps the stream on your account. Invite only uses the usernames you grant access to. Friends only lets launcher friends watch, and Public lets any signed-in account watch. Viewers can request temporary control, which you can approve or take back from the host page."))),
      h("details.lx-stream-help", null,
        h("summary", { text: "Manual setup and other monitors" }),
        paragraph("Save both helper files in the same folder. Open PowerShell there and run the following command. The last number selects the monitor. Use 0 for the primary monitor."),
        h("pre.lx-stream-command", { text: `node .\\stream-desktop.mjs ${location.origin} 0` }),
        paragraph("Share the monitor shown by the helper, select Pair Windows helper, and paste its key."),
        h("div.lx-stream-actions", null, download("mjs"), download("ps1"))),
      h("details.lx-stream-help", null,
        h("summary", { text: "Troubleshooting" }),
        h("ul", null,
          h("li", { text: "PowerShell cannot find stream-desktop.mjs. Check that both files are in Downloads and that the filenames do not end in .txt or contain a duplicate suffix like (1)." }),
          h("li", { text: "PowerShell does not recognize node. Install Node.js, close PowerShell, and open a new window before running the commands again." }),
          h("li", { text: "Pairing fails or the mouse does not respond. Check that the helper is still running, copy just the key, allow local network access, and select Take control on the Chromebook. If you restart the helper, pair again with its new key." }),
          h("li", { text: "My desktop is missing. Confirm the Windows PC is still sharing and both devices use the same launcher account, then choose Refresh streams." }),
          h("li", { text: "Video feels delayed. Stop sharing on the PC, select 1080p · Lower delay, and start sharing again." })))));
    return h("section.lx-stream-panel", null, ...children);
  }

  function reset() {
    clearInterval(directoryTimer);
    directoryTimer = null;
    stopSharing();
    stopWatching("left the streaming page, signed out or the page closed");
    panel = video = status = message = startButton = watchButton = pairButton = controlButton = pointerButton = grants = grantInput = null;
    player = fullscreenButton = resolution = quality = audience = directory = null;
    requestButton = requests = connectionStats = micButton = cameraButton = null;
    jbHost = jbPane = jbFrame = null;
    friendIds = new Set();
    grantCache = [];
  }
  core.on("ev:stream_signal", (event) => { receive(event).catch(error); });
  core.on("ev:stream_access", () => { refresh(); refreshDirectory(); });
  core.on("ev:stream_grants_changed", ({ viewer }) => {
    for (const [conn, peer] of peers) if (peer.uid === viewer) dropPeer(conn, true, "access removed");
    refresh();
  });
  core.on("socket", (up) => {
    // (the app goes live again by itself once the connection is back)
    if (up && app?.autoShare && autoShared) setTimeout(goLiveSoon, 1500);
    if (!up && (capture || capturing || viewing)) {
    stopSharing(); stopWatching("Connection lost. Reconnect to continue."); note("Connection lost. Reconnect to continue.");
  } });
  core.on("signedout", reset);
  core.on("suspended", reset);
  addEventListener("pagehide", reset);
  document.addEventListener("fullscreenchange", () => {
    if (!fullscreenButton) return;
    const full = document.fullscreenElement === player;
    fullscreenButton.textContent = full ? "Exit fullscreen" : "Fullscreen";
    video.controls = !full && !stopInput;
    if (stopInput) video.parentElement.focus();
  });
  // ---- Jackbox sessions (server/jackbox.js) ----
  // The host goes live, starts a Jackbox game and posts its room code. Everyone
  // sees a banner; Watch & play opens this page, watches the host's stream and
  // shows the Jackbox player page beside it, served by the partylobby proxy
  // (jackbox-proxy/), so jackbox.tv never has to load on the viewer's network.
  const JB_PLAYER = "https://partylobby.pages.dev/";
  let jb = null, jbLoading = null, jbWant = false, jbHost = null, jbPane = null, jbFrame = null;
  function loadJackbox() {
    jbLoading = core.api("jackbox_state", {}, { quiet: true }).then((d) => { jb = d; announceJackbox(); core.emit("jackbox"); paintJackbox(); })
      .catch(() => {}).finally(() => { jbLoading = null; });
    return jbLoading;
  }
  const jbSession = () => jb?.session || null;
  const jbMine = () => jbSession()?.host === core.boot?.me?.id;

  /** The banner under the top bar while someone hosts (null when no session, or it's yours). */
  function jackboxBanner() {
    if (!core.boot) return null;
    if (jb === null) { if (!jbLoading) loadJackbox(); return null; }
    const s = jbSession();
    if (!s || jbMine()) return null;
    // (one slim line on every page; its x hides it for the rest of this session only)
    if (sessionStorage.getItem("lx-jb-hide") === `${s.host}:${s.started}`) return null;
    const watching = viewing?.owner === s.host && location.hash.startsWith("#/streaming");
    const bar = h("div.lx-jb-news", { role: "status" }, h("span.lx-jb-dot", { "aria-hidden": "true" }),
      h("span.lx-jb-text", null, h("b", { text: `${s.hostName} is hosting Jackbox` }), h("span.lx-jb-sep", { text: " · " }), "Room ", h("b.lx-jb-code", { text: s.code })),
      watching ? h("span.ls-sub", { text: "You're in" }) : btn("ls-btn.small.lx-jb-btn", "Watch and play", () => joinJackbox()),
      btn("ls-x", S.icon?.("x", 14) || "×", () => { sessionStorage.setItem("lx-jb-hide", `${s.host}:${s.started}`); bar.remove(); }, "Hide until the next session"));
    return bar;
  }

  // A new session (or a new code) pops a toast once, so it's hard to miss even with the banner hidden.
  let jbSeen = null;
  function announceJackbox() {
    const s = jbSession();
    const key = s ? `${s.host}:${s.code}` : null;
    if (key && jbSeen !== null && key !== jbSeen && !jbMine() && !(viewing?.owner === s.host)) {
      S.ui.toast(`${s.hostName} is hosting Jackbox. Room ${s.code}`, false, { label: "Watch and play", run: () => joinJackbox() });
    }
    jbSeen = key ?? "";
  }

  function joinJackbox() {
    jbWant = true;
    if (location.hash !== "#/streaming") location.hash = "#/streaming";
    else autoWatchJackbox();
  }

  async function autoWatchJackbox() {
    const s = jbSession();
    if (!jbWant || !s || !panel || capture || capturing) return;
    if (viewing?.owner === s.host) { jbWant = false; paintJackbox(); return; }
    jbWant = false;
    await act(() => watch({ id: s.host, name: s.hostName, role: "watch" }));
    paintJackbox();
  }

  /** The host's card on this page, and the play pane beside the player for viewers. */
  function paintJackbox() {
    if (!panel) return;
    const s = jbSession();
    // play pane: only while watching the host of the live session
    const show = !!s && !!viewing && viewing.owner === s.host;
    if (jbPane) {
      jbPane.hidden = !show;
      player?.parentElement?.classList.toggle("lx-jb-on", show);
      if (show) {
        jbPane.querySelector(".lx-jb-code").textContent = s.code;
        if (!jbFrame.src) jbFrame.src = JB_PLAYER;
      } else if (jbFrame?.src) jbFrame.removeAttribute("src");
    }
    if (!jbHost) return;
    jbHost.hidden = !jb?.canHost;
    if (!jb?.canHost) return;
    const live = !!broadcast;
    const input = jbHost.querySelector("input");
    const go = jbHost.querySelector(".lx-jb-go"), end = jbHost.querySelector(".lx-jb-end"), say = jbHost.querySelector(".lx-jb-state");
    if (document.activeElement !== input && jbMine()) input.value = s.code;
    go.textContent = jbMine() ? "Change code" : "Start Jackbox session";
    end.hidden = !jbMine();
    say.textContent = jbMine() ? `Live: everyone signed in sees a banner with room ${s.code}. Your stream is public while this runs.`
      : s ? `${s.hostName} is hosting right now.` : live ? "Start a Jackbox game, then enter its room code."
      : "Go live first. Then start a Jackbox game and enter its room code.";
  }

  function makeJackboxHost() {
    const input = h("input.ls-input.lx-jb-input", { maxLength: 4, placeholder: "CODE", "aria-label": "Jackbox room code", autocomplete: "off", spellcheck: false });
    input.addEventListener("input", () => { input.value = input.value.toUpperCase().replace(/[^A-Z]/g, ""); });
    const go = btn("ls-btn.lx-jb-go", "Start Jackbox session", () => act(async () => {
      if (!broadcast) throw new Error("Go live first, so people can see the game.");
      // (everyone signed in can watch while the session runs)
      if (broadcast.mode !== "public") { await publishAudience("public"); if (audience) audience.value = "public"; }
      jb = await core.api("jackbox_start", { code: input.value });
      paintJackbox();
    }));
    const end = btn("ls-btn.grey.lx-jb-end", "End session", () => act(async () => { jb = await core.api("jackbox_end", {}); paintJackbox(); }));
    const form = h("form.lx-stream-actions", { onsubmit: (e) => { e.preventDefault(); go.click(); } }, input, go, end);
    return h("section.lx-group.lx-stream-card.lx-jb-host", { hidden: true }, h("h3", { text: "Host Jackbox" }),
      h("p.ls-sub.lx-jb-state"), form);
  }

  function makeJackboxPane() {
    jbFrame = h("iframe.lx-jb-frame", { title: "Jackbox player", allow: "autoplay; clipboard-write; fullscreen", referrerpolicy: "no-referrer" });
    return h("aside.lx-jb-pane", { hidden: true },
      h("div.lx-jb-head", null, h("span", null, "Room code ", h("b.lx-jb-code")),
        h("a.ls-btn.grey.small", { href: JB_PLAYER, target: "_blank", rel: "noopener noreferrer", text: "Open in a new tab" })),
      jbFrame);
  }

  core.on("ev:jackbox", () => loadJackbox());
  core.on("socket", (up) => { if (up) loadJackbox(); });

  S.streaming = {
    jackboxBanner, joinJackbox,
    mount(slot) {
      if (!slot) { if (panel) reset(); return; }
      if (!panel) {
        panel = makePanel();
        jbHost = makeJackboxHost();
        jbPane = makeJackboxPane();
        // (player and play pane side by side)
        // (row first, then move the player in: building the row around it would pull it out before replaceWith)
        const row = h("div.lx-jb-row");
        player.replaceWith(row);
        row.append(player, jbPane);
        // (right under "Share your desktop")
        panel.insertBefore(jbHost, audience.closest("section")?.nextSibling || null);
        loadJackbox().then(autoWatchJackbox);
        refresh();
        refreshDirectory();
        directoryTimer = setInterval(() => {
          if (document.hidden) return;
          if (!capture && viewing) refresh();
          refreshDirectory();
        }, 15_000);
      }
      if (panel.parentNode !== slot) slot.replaceChildren(panel);
      if (app?.autoShare && !autoShared) { autoShared = true; goLiveSoon(); }
      syncButtons();
    },
  };
})();
