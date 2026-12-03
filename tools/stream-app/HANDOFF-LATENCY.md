# Handoff: cut Launcher Streaming latency

For: ChatGPT (or any agent picking this up). Written 2026-11-28 by Claude after the
connection problems were fixed. The stream now connects and stays up, but the owner says
latency did not improve at all. The mouse moves late and games feel delayed. That is the
whole job here: make it feel close to local play on a home network.

## The setup you are working on

- Host: a Windows 11 gaming laptop (RTX 4070 Laptop GPU, 2560×1440 main screen), wired
  Ethernet. Viewer: a Chromebook on Wi-Fi in the same house (same LAN, 192.168.68.x).
- The viewer is the launcher website in Chrome on the Chromebook
  (`web/launcher/streaming.js` + `web/launcher/stream-input.js`).
- The host is the Rust app `tools/stream-app` (tao + wry/WebView2). It loads the same
  website, starts the sidecar `native/` (`stream-capture.exe`) and injects input with
  SendInput (`src/input.rs`).
- Video path today:
  1. FFmpeg `gfxcapture` (Windows Graphics Capture) at max 60 fps.
  2. `h264_nvenc` (`-preset p2 -tune ull -rc cbr -zerolatency 1 -delay 0`, baseline, no B-frames, `-g 120` plus a forced IDR every 1 s, VBV about one frame).
  3. Raw H.264 on stdout with `-flush_packets 1`.
  4. The sidecar parses access units (`native/src/packets.rs`).
  5. The sidecar sends RTP through webrtc-rs 0.14 (`native/src/transport.rs`, `VideoOut`).
  6. Chrome on the Chromebook decodes and shows it in a `<video>`.
- Input path today (viewer to PC):
  1. Chrome `pointermove` (throttled to one every 8 ms, `stream-input.js` line ~194) goes out on a WebRTC data channel (moves: unordered, 0 retransmits; everything else: reliable).
  2. The sidecar prints a JSON line on stdout.
  3. The Rust app (`src/capture.rs`) turns it into a tao user event and calls `webview.evaluate_script(...)`.
  4. The page JS (`streaming.js` `onGpu` → `onInput`/`onCursor` → `stream-input.js` `host().receive`) validates it and coalesces moves with a 4 ms `setTimeout`.
  5. `launcherHost.input()` → `window.ipc.postMessage` → the Rust IPC handler → an mpsc channel to the input thread → SendInput.
- The mouse cursor is drawn into the video by WGC (`capture_cursor` is left at its
  default, on). So the cursor the viewer sees has the full round-trip delay: input path,
  then capture, encode, network, decode and display.

## The key clue

The old path (Chrome `getDisplayMedia` on the PC, Chrome's own encoder) and the new path
(WGC + NVENC + webrtc-rs) feel **equally late**. The capture and encoder swap changed
nothing you can feel. So the big delays are most likely in the parts both paths share:

1. The cursor is part of the video (full round trip before the pointer moves).
2. The viewer's playout: Chrome's jitter buffer and render queue. `jitterBufferTarget = 0`
   and `playoutDelayHint = 0` are set (`streaming.js` `lowLatency()`), but nothing on the
   sender side asks Chrome for zero playout delay.
3. The input relay through the WebView page and back (the evaluate_script / JS / IPC hop,
   plus the 8 ms and 4 ms throttles).
4. Wi-Fi queueing: the sender has no congestion control. It sends a fixed bitrate with no
   pacing, and a large IDR burst every second.

Measure before and after each change. Do not guess, because the earlier rounds guessed.

## Targets

On the same LAN, Chromebook on normal home Wi-Fi, 720p or 1080p at 60 fps:

| What | Target |
|---|---|
| Cursor motion on the viewer while controlling (not pointer-locked) | Feels instant: drawn locally, under one display frame |
| Click-to-photon (viewer click until the viewer shows the PC's reaction) | median ≤ 60 ms, p95 ≤ 90 ms |
| PC side: input arrives at sidecar → SendInput | ≤ 2 ms (today it goes through the WebView, unknown) |
| PC side: frame captured → first RTP packet sent | ≤ 8 ms (today at least one frame interval is added, see below) |
| Viewer: packet received → frame on screen | ≤ 20 ms |
| Frame rate | Steady 60 fps (never below 30), no growing delay over a 10-minute session |

## Step 1: build the measurement first

Add one test that measures the whole loop with a single clock, on the viewer:

- On the PC, a small test window (or a page in the app) changes a large square from black
  to white when it gets a mouse click, and back on the next.
- The viewer test script sends a click through the normal control path at time `t0`
  (`performance.now()`). It watches the video with `requestVideoFrameCallback`, reading
  the square's pixel through a canvas `drawImage`, until it changes, at `t1`.
- `t1 - t0` is click-to-photon. Repeat 50 times. Report median and p95. No phone camera or
  clock sync needed.
- Also log the per-stage times, so each stage's share is known:
  - Sidecar: input line received, and frame emitted by the parser.
  - App: SendInput called.
  - Viewer: `receiveTime` and `expectedDisplayTime` from `requestVideoFrameCallback`.
- The viewer already sends a `viewer-stats:` line to the host log every 6 s (fps, freezes,
  loss, rtt, route). Extend it with the playout numbers:
  - `jitterBufferDelay / jitterBufferEmittedCount`
  - `totalProcessingDelay / framesDecoded`
  - `totalDecodeTime / framesDecoded`
- Record a baseline before changing anything. Put the numbers in `native/NOTES.md`.

Testing rules:
- The real test is the Chromebook on Wi-Fi. A viewer on the same PC hides network
  problems; that is how a Windows-only bug stayed hidden for three test rounds.
- For a second Chrome on the PC, use the scratch approach: Google Chrome headless with
  its own `--user-data-dir`, driven over CDP. Add closed-port ICE candidates to the
  answer to imitate a real network (see notes, test 5).
- Mute every test page.
- Never send test input into the owner's real windows. Use a hook that swallows only the
  injected test keys or clicks, or the test window above.

## Step 2: do these, in this order, measuring each

### 2.1 Draw the cursor on the viewer (largest felt improvement)

- Capture without the cursor: add `:capture_cursor=0` to the `gfxcapture=...` filter in
  `native/src/media.rs` `video_args()`. Do the same for the GDI fallback with
  `-draw_mouse 0`.
- The PC sends cursor information over the existing unordered `desktop-cursor` channel.
  The sidecar sends cursor *out* on it; today only moves come *in*. Send:
  - the cursor shape only when it changes (`GetCursorInfo` + `GetIconInfo`/`DrawIconEx`
    into a small RGBA → PNG/base64, with the hotspot)
  - whether it is visible
  - its position (for when the PC moves the cursor by itself)
- The viewer draws it:
  - While controlling and **not** pointer-locked: set the shape as the CSS `cursor` of the
    video surface (`url(data:...) hx hy`). The OS draws it at the real pointer position
    with zero delay. Hide it when the PC says it's hidden.
  - While pointer-locked (games): draw nothing locally. Games draw their own crosshair,
    which stays in the video.
  - While only watching: draw the PC's cursor at the PC's position as an overlay. Don't
    use the CSS cursor.

### 2.2 Ask Chrome for zero playout delay (sender side)

- Negotiate the RTP header extension `http://www.webrtc.org/experiments/rtp-hdrext/playout-delay`
  for video: `MediaEngine::register_header_extension` in `transport.rs` `Transport::new`.
- In `VideoOut::send`, write it on every packet with min = 0 and max = 0. That is 3 bytes:
  12-bit min and 12-bit max, in 10 ms units. With max 0, Chrome uses its low-latency
  render path and renders each frame as soon as it is decoded.
- Check on the viewer that `jitterBufferDelay / jitterBufferEmittedCount` drops toward 0
  and that rVFC `expectedDisplayTime - receiveTime` shrinks.
- Also add `abs-capture-time` if you want exact capture-to-display numbers.

### 2.3 Stop the PC adding whole frames of delay

These both need checking. They add delay that never shows in "fps":

- **Parser holds a frame until the next one starts.** `packets.rs` `H264::push` only emits
  a frame when the *next* access-unit delimiter arrives. Every frame waits one frame
  interval (16.7 ms at 60 fps) before it is sent. Fix this by making the frame's end known
  as soon as it is written:
  - an output format with packet sizes (for example `-f nut`, or Matroska with
    `-live 1 -cluster_time_limit 0`, parsed in Rust), or
  - another reliable end-of-frame signal.

  Don't rely on stdout read boundaries.
- **FFmpeg may be holding frames for constant frame rate.** The raw `h264` muxer has no
  timestamps, so FFmpeg's automatic `-fps_mode` can choose CFR. With a source that only
  sends frames when the screen changes (WGC), CFR has to see the next frame before it
  decides to duplicate or drop. That is another frame of delay.
  - Add `-fps_mode passthrough` (and `-fflags nobuffer`, `-flags low_delay` on the
    input side).
  - Then measure the output frame rate. The nudge window (`native/src/media/nudge.rs`)
    already keeps a still screen at ~60 fps, so CFR is not needed for smoothness.
- Check that NVENC really produces a frame per input with no lookahead (`-rc-lookahead 0`,
  `-delay 0` is already set). Fill in `stats.encodeMs` (today it's null) by timing
  frame-in to packet-out, if FFmpeg can report it. Otherwise measure capture time to
  parser emit, using the WGC frame's timestamp.
- If FFmpeg-as-a-process can't get under ~8 ms from capture to wire, the bigger step is:
  WGC capture plus NVENC (or Media Foundation) inside the sidecar, using the `windows`
  crate and the NVENC API, with no pipe at all. Do this only if the measurements say the
  pipe is the problem.

### 2.4 Input straight to SendInput (no WebView round trip)

Today every mouse move goes sidecar → app → `evaluate_script` → page JS (4 ms timer) →
`postMessage` → app → SendInput. Make it go **sidecar → app → input thread** in Rust:

- The page stays in charge of *who* may control. It tells the app with a new allowed
  page→sidecar/app command, for example `{t:"control", peer, allowed:true|false}`, sent
  when control is approved, revoked, or the viewer leaves. Add it to `ALLOWED` in
  `src/capture.rs`.
- `src/capture.rs` handles sidecar `input` lines for allowed peers itself: the same checks
  as `stream-input.js` `clean()`/`position()`, sequence numbers for moves, length limits,
  and the 8 s keep-alive rule. It sends them straight to `input::Msg::Events`. It still
  forwards `request-control`, `viewer-stats:` and `viewer-bye:` lines to the page.
- Remove the 4 ms coalescing on this path. On the viewer, drop the 8 ms `pointermove`
  throttle and send each event. Use `getCoalescedEvents()` / `pointerrawupdate` where
  available, and keep the `bufferedAmount` guards.
- Mouse moves: SendInput with `MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK`
  (already in `input.rs`). Relative moves for games already use `MOUSEEVENTF_MOVE`.
- Keep the key-repeat logic in `input.rs`. It was tested: 500 ms delay, then ~31/s.

### 2.5 Keep Wi-Fi queues empty

There is no congestion control and no pacing today. On Wi-Fi a fixed 6–12 Mbps plus a big
IDR every second can build queues, which shows up as delay growing over time.

- Pace packets: spread each frame's RTP packets over a few ms instead of one burst,
  especially IDRs.
- Replace the 1-second forced IDR with NVENC **intra refresh** (`-intra-refresh 1` with a
  suitable `-g` or refresh period), so no frame is huge. After that, answer PLI with an
  in-place forced IDR, if you can do it without restarting the encoder (today PLI is
  ignored and recovery waits for the next 1 s IDR; see notes test 3: never burst-resend
  cached frames).
- Bandwidth adaptation:
  - Negotiate `goog-remb` (or TWCC with a send-side estimate) and read REMB in the RTCP
    loop that already exists in `transport.rs` (it logs loss/jitter/NACK/PLI every 5 s).
  - When the estimate drops well below the encoder bitrate, lower the bitrate. NVENC
    bitrate changes in FFmpeg need an encoder restart. Do it rarely, with hysteresis, or
    pick the bitrate at start from the measured RTT/loss.
- Watch RTT in `viewer-stats:` over a 10-minute session. It must not climb.

## Constraints (read these)

- **Never deploy the site.** The owner deploys. Build and test locally only.
- Build from PowerShell with MSVC, offline:
  - Sidecar: `cd tools/stream-app/native; cargo +stable-x86_64-pc-windows-msvc build --release --offline --target x86_64-pc-windows-msvc --target-dir target -j 2`,
    then copy `target\x86_64-pc-windows-msvc\release\stream-capture.exe` to `dist\stream-capture.exe`.
    The app embeds `native/dist/stream-capture.exe`, so copy it before building the app.
  - App: `cd tools/stream-app; cargo +stable-x86_64-pc-windows-msvc build --release --offline --target x86_64-pc-windows-msvc -j 2`,
    then copy `target\x86_64-pc-windows-msvc\release\launcher-streaming.exe` to `LauncherStreaming.exe`.
  - At most 2 heavy jobs at once (`-j 2`). The PC has crashed before.
- **Keep `native/vendor/webrtc-ice`** (the `[patch.crates-io]` in `native/Cargo.toml`).
  Without it, viewers on a real network can't connect: Windows WSAECONNRESET killed
  webrtc-ice's receive loop. If you upgrade webrtc-rs, port the patch.
- The local site preview: `node tools\stage-site.mjs --out <folder> --no-minify` and serve
  it. Run the app against it with
  `LauncherStreaming.exe --site http://localhost:8831 --debug-port 9333 --hidden`
  (CDP on 9333 drives the page). The preview has no realtime socket, so viewer↔host
  signaling must be done by hand in tests (see the scratch scripts in notes).
- The real log is `%LOCALAPPDATA%\LauncherStreaming\capture.log`. Keep the existing lines
  (ICE states, route, viewer RTCP, viewer-stats, viewer-bye). They are how the last bugs
  were found.
- Never put TURN credentials in files or logs. Keep UI text plain and short.
- Don't remove the still-screen nudge (`nudge.rs`). Without it an idle screen sends no
  frames and viewers see a frozen picture.

## Done means

1. Baseline and after numbers for click-to-photon (median/p95), per-stage times, and
   viewer playout delay, recorded in `native/NOTES.md`.
2. The cursor feels instant on the Chromebook while controlling.
3. Click-to-photon median ≤ 60 ms on the LAN, steady over 10 minutes, 60 fps.
4. Nothing from the earlier rounds broken: connects on a real second device, still screen
   keeps frames coming, held keys repeat, a viewer leaving/rejoining works, going live
   again takes over the old session.
