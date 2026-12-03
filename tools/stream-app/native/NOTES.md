# Launcher Streaming Stage 2

The Rust desktop host can start this sidecar as a child process. Its stdin and stdout use the JSON-lines contract in HANDOFF-STAGE2.md. FFmpeg diagnostics stay on stderr. The sidecar forwards the viewer’s raw input payloads to the host and leaves input validation and injection to the host.

## Build

Run `build.ps1` with the Visual Studio C++ tools and a Windows SDK installed. The target is `dist/stream-capture.exe`. After `cargo fetch --locked`, `build.ps1 -Offline` uses the cached crates.

The media code uses the installed FFmpeg build for capture and encoding. Use a recent build with `gfxcapture`, `scale_d3d11`, H.264 encoders and `libopus`. Set `LAUNCHER_CAPTURE_FFMPEG` to the actual executable when needed. A copy beside the sidecar, the Chocolatey installation and PATH are also searched. A single-file distribution that includes these media features is still open.

## Media and transport

- The first capture path is Windows Graphics Capture and a hardware encoder. NVENC and AMF take the BGRA texture straight from WGC; MF and QSV go through Direct3D 11 conversion to NV12. It tries NVENC, AMF, QSV, then Media Foundation. Desktop Duplication is an alternative on single-monitor setups. GDI capture can feed a hardware encoder or x264 on the CPU.
- The capture worker keeps one video pipeline for up to four peers. It uses the lowest requested resolution, bitrate and frame rate when viewers have different limits. Relay-only sessions are limited to 30 fps and 5,500 kbps of encoded video, leaving room for audio and transport overhead within the 6 Mbps target.
- The encoder uses H.264 baseline, zero B-frames, low-delay options and a roughly one-frame bitrate buffer. SPS/PPS are repeated on keyframes. Hardware drivers still need verification for their specific settings and level support.
- The audio worker captures the render endpoint through WASAPI loopback and emits stereo 48 kHz Opus in 10 ms packets. Video and audio use different stream IDs.
- webrtc-rs offers H.264 with packetization mode 1 and creates both data channels. The cursor channel is unordered with zero retransmits. The host waits for ICE gathering before emitting an offer and checks for a relay candidate when relay-only mode is requested.
- A new connected peer, PLI, FIR or an explicit keyframe command requests an IDR by restarting the shared encoder, rate-limited to one restart per 1.25 seconds. A periodic one-second keyframe also bounds recovery time. An in-place keyframe request would avoid the interruption of restarting the encoder.
- The output queue is bounded and the video fans out shared encoded bytes. A viewer that falls behind waits for the next keyframe. The video process remains warm between viewers.
- `stats.fps` and `stats.kbps` come from encoded output. `stats.rttMs` uses the nominated ICE pair when available. `stats.encodeMs` is null until per-frame encoder time is measured.

## Local verification

The independent offline crate tests the JSON format, relay quality selection, H.264 frame boundaries, keyframe headers, Opus packet parsing and encoder arguments. It also has a synthetic FFmpeg test that starts the software encoder and reads the resulting H.264 frames. Windows desktop and audio code can be type-checked with the offline crate’s `desktop` feature.

```powershell
cargo test --offline --manifest-path offline/Cargo.toml --target x86_64-pc-windows-gnu -j 2
$env:LAUNCHER_CAPTURE_FFMPEG = 'C:\path\to\ffmpeg.exe'
cargo test --offline --manifest-path offline/Cargo.toml --target x86_64-pc-windows-gnu -j 2 -- --include-ignored
cargo check --offline --manifest-path offline/Cargo.toml --target x86_64-pc-windows-msvc --features desktop --tests -j 2
```

This workspace ran the synthetic H.264 software test and the protocol/parser tests. A 24-frame GDI sample produced 1920×1080 Constrained Baseline H.264, level 4.2, in 1.02 seconds including startup. Windows Graphics Capture and Desktop Duplication returned access denied. The workspace also denied connections to loopback, so those tests do not establish WebRTC interoperability or GPU performance. No NVIDIA, AMD or Intel hardware encoder result was measured.

## Measure on Windows

1. From this directory run `node harness.mjs`. Open the local address it prints in Chrome, select a monitor and press Start. The page is muted throughout.
2. Confirm the page reports H.264, 1920×1080, two separate track IDs and both data channels. Press Test input and confirm that both packets match exactly. Press Request keyframe and watch the browser's decoded keyframe count.
3. Put the harness clock on the captured monitor. View the stream on a second screen, film both with a phone, then subtract the displayed timestamps across several samples. Repeat while a game loads the GPU and record the FPS and results with the GPU model.
4. For TURN, set `LAUNCHER_TEST_ICE` to a JSON array of TURN server objects with credentials, and run `node harness.mjs --relay-only`. Verify that the selected pair reports relay candidates and repeat the input and keyframe checks. Never commit credentials.

If desktop capture is unavailable, `node harness.mjs --synthetic` exercises the video transport with a test pattern and without audio. It does not establish hardware latency.

## Rust host integration

The parent launcher remains the owner of viewer authorization and signaling. It should forward `offer`, `state` and `stats` to the existing site flow and keep running its own input validation and inactivity watchdog. It can use the sidecar only after it emits `ready`; otherwise the existing browser capture path is the fallback. No site or Rust host files were edited.

Done 2026-11-28 (Claude): `../src/capture.rs` starts `stream-capture.exe` from beside the app (or `native/dist/`, or `LAUNCHER_CAPTURE_EXE`), writes its stderr to `%LOCALAPPDATA%\LauncherStreaming\capture.log`, and carries JSON lines both ways. Page to sidecar allows only configure, start-peer, answer, send, stop-peer and keyframe, at most 256 KB per line. `streaming.js` uses it when `launcherHost.capture.ready()` is set, sends the offer and answer through the existing launcher signaling, runs the same control and sequence checks on `input` lines as on browser data channels, and goes back to browser capture on `Video capture failed` or if the sidecar exits.

## Measured on the user's PC (2026-11-28)

RTX 4070 Laptop GPU + Intel UHD (hybrid laptop), 2560×1440 main screen + 1920×1080 second screen, FFmpeg 9.0.1 (gyan.dev essentials).

- At first every WGC attempt failed and it fell back to GDI + NVENC at 49 fps. There were two causes. `scale_d3d11` cannot create its texture for WGC frames on this FFmpeg ("Could not create the texture (80070057)"), and h264_mf/h264_amf reject `-profile:v baseline`.
- Fixes in `src/media.rs`:
  - NVENC and AMF take WGC's BGRA texture directly (WGC already resizes), with no `scale_d3d11`.
  - Each encoder gets its own profile name: MF has none, AMF uses `constrained_baseline`.
  - Vendor encoders are tried before MF.
  - NVENC gets `-delay 0`. WGC only sends a frame when the screen changes, so without it the first keyframe on an idle desktop never came out and WGC was abandoned.
- After the fixes: **WGC + NVENC, H.264 1920×1080, 60 fps** on the main screen. Separate `desktop-audio` / `desktop-video` stream ids, both data channels with the right reliability, exact input echo, Request keyframe 7 → 18 keyframes, and a clean stop with no leftover processes.
- Cost while streaming 60 fps: stream-capture 51 MB / 1.9% of one core; video FFmpeg 104 MB / 15.6% of one core; Opus FFmpeg 17 MB; NVENC 7% busy, GPU 6%.
- An idle screen sends almost no frames, so a viewer joining sees the first frame on connect and nothing new until something changes. That is fine for the viewer.
- Not measured: glass-to-glass delay (needs the phone-camera test with a Chromebook), behaviour with a game loading the GPU, AMD/Intel encoders, and TURN relay-only (no `LAUNCHER_TEST_ICE`). `encodeMs` is still null.

## Still screens, steady frames (2026-11-28, second test)

- The Chromebook test showed a still picture and then "Stream ended": WGC sends a
  frame only when Windows redraws the screen, so an idle screen gave no first frame,
  the start timed out, the encoder restarted and the page gave up.
- `src/media/nudge.rs`: a 1x1, 1/255-opacity, click-through, top-most window at the
  captured screen's corner. When no frame came for 18 ms it shows or hides itself
  (each is a redraw). A still screen now runs ~60 fps decoded (was 1 frame in 6 s);
  a screen already changing at 60 fps never trips it.
- Video now goes out as RTP with 90 kHz wall-clock timestamps (`VideoOut` in
  transport.rs); new viewers and PLIs get the cached group of pictures since the last
  keyframe (`Gop`, `remember`) instead of restarting the encoder.
- Measured in the app (local site, loopback viewer, 8 s): idle DISPLAY1 485 frames
  decoded, 0 freezes, max gap 55 ms, RTP seconds = arrival seconds; main screen
  471 decoded, 0 freezes. WGC + NVENC starts in ~0.4 s.
- Held keys: the app repeats the last held key with Windows' own delay/speed. Hook
  test (injected A only, swallowed): 500 ms delay, then ~31/s for the whole hold.

## Chromebook test 3 (2026-11-28): stream died ~3 s in

- Real log (C:\Users\matts\AppData\Local\LauncherStreaming\capture.log; Claude's shell sees an
  MSIX-redirected copy, read it via \\localhost\C$\...): sender steady at 60 fps / 6 Mbps,
  connection "failed" exactly 30 s after "connected" = nothing arrived from the viewer after
  a few seconds.
- Cause: the GOP replay. Every PLI re-sent up to a second of cached frames in one burst
  (rate limit 250 ms), which over Wi-Fi caused more loss, more PLIs, and the link drowned.
  Loopback never loses packets, so local tests missed it.
- Fix: replay removed (Gop/remember/seq gone). Joining or a PLI waits for the next keyframe,
  forced every second; the nudge keeps frames (and so keyframes) coming on a still screen.
- Also: the app re-sends the sidecar's "ready"/"exit" when the page reloads (page posts
  "hello"); before, a reloaded page never used the graphics-card path.
- 30 s local test after a page reload: ~58 fps decoded, 0 freezes, max gap 50 ms.

## Chromebook test 4 (2026-11-28): still dropped, cause not visible from the PC

- Real log: try 1 never connected in 30 s (offer took 5 s: TURN gathering); try 2 connected,
  then the Chromebook's page left 18 s later. Sender steady at 60 fps the whole time.
- Lossy relay test (scratchpad lossy.mjs: 13% loss + 300 ms blackouts) stayed connected 40 s
  and recovered, so plain packet loss doesn't kill it.
- Added evidence: sidecar logs ICE/connection states, the selected route, and every 5 s the
  viewer's RTCP (loss, jitter, NACK, PLI); viewers (streaming.js) send "viewer-stats:" every
  6 s and "viewer-bye:<reason>" on leaving over the input channel; the host page logs them.
- A short "disconnected" no longer pauses the video (only failed/closed do).

## THE cause: Windows UDP "connection reset" deafened webrtc-ice (2026-11-28, test 5)

- New logs: ICE connected to the Chromebook on the LAN (192.168.68.61), DTLS stuck
  "connecting", ICE "disconnected" exactly 5 s later = nothing received any more.
- webrtc-ice 0.14 recv_loop returns on ANY recv error. Windows turns an ICMP port-unreachable
  for an earlier send (ICE checks to unreachable viewer addresses) into WSAECONNRESET on the
  next recv, so that socket stopped being read. Single-PC tests never hit it.
- Reproduced with real Chrome + closed-port candidates in the answer (scratchpad
  chrome-viewer.mjs, BOGUS=1): stuck exactly like the Chromebook. Patched copy in
  native/vendor/webrtc-ice ([patch.crates-io]) skips ConnectionReset/Refused; same test then
  connects in ~1 s, ~55 fps. Keep the patch when updating webrtc.
- Also checked: Chrome 158 with PQC DTLS / DTLS-in-ICE field trials connects fine; firewall
  rules allow the sidecar.
- server/streaming.js: start:true now takes over this account's earlier live session (was a
  75 s wait after a closed app: "This account already has a live stream").

## Latency pass (2026-11-28)

### Baseline and loopback

- The previous build's host log contains a 618-second direct session with 104 visible-viewer reports. It averaged 59.5 fps and 7.6 ms RTT, with a maximum RTT of 99 ms. The log has no click-to-display, receive-to-display, or jitter-buffer timings.
- The muted loopback comparison used the old and new sidecars with the same Chrome build, a 1920 × 1080 synthetic source, and an 8-second sample after connection. No OS input was injected. Both channels transported the test messages.

| Loopback metric | Before | After |
|---|---:|---:|
| Decoded frames per second | 59.99 | 59.86 |
| Mean jitter-buffer time | 8.32 ms | 2.14 ms |
| Mean receiving and decoding time | 8.79 ms | 2.65 ms |
| Mean decoding time | 0.44 ms | 0.48 ms |
| Mean receive-to-expected-display time | 16.03 ms | 10.98 ms |
| Packets lost / freezes during sample | 0 / 0 | 0 / 0 |

Receive-to-display uses the browser's expected display time and excludes host input, capture, and physical display response. Windows Graphics Capture was denied in this workspace (0x80070005). The GDI/NVENC fallback connected to Chrome with capture audio disabled and sent cursor shape and position. That sample decoded at 35.87 fps with zero loss or freezes. The average parser-to-first-RTP write was 0.25 ms for the synthetic run and 0.17 ms for GDI/NVENC. WGC throughput and the 8 ms capture-to-RTP target remain unverified.

### Chromebook acceptance check

1. Open `latency-target.html` on the host's shared monitor and press F11. Leave the target visible on that monitor for the whole run.
2. Open the matching Launcher site build at `/?stream-latency=1#/streaming` on the Chromebook. Watch the host stream, mute it, and select **Take control**. Keep the pointer unlocked.
3. Click the center square in the stream 50 times, waiting for the visible color change before each next click. The viewer displays the median, p95, and any missed flips. Use the same preset and Wi-Fi setup in each run.
4. Keep streaming for at least ten minutes. In `%LOCALAPPDATA%\LauncherStreaming\capture.log`, check `viewer-stats:` for route, RTT, fps, jitter, decoding, receive-to-display, loss, and freezes. `input-send` samples sidecar receipt through the actual SendInput call. `parser-to-RTP-write` starts after FFmpeg has produced the frame, so it excludes capture and encoding.
5. Verify the desktop cursor while watching and controlling, pointer-locked game movement, held-key repeat, leave/rejoin, and restarting the broadcast.

The Wi-Fi click-to-display baseline and after results, host receipt-to-SendInput timing, and capture-to-wire timing still need real-device measurements. The encoder retains the one-second recovery keyframe until an in-place IDR mechanism is available. REMB changes the shared encoder bitrate only after sustained feedback, with a 30-second restart cooldown.

