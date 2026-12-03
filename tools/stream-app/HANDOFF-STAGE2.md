# Handoff: Launcher Streaming, stage 2 (graphics-card capture + hardware encoding)

You're picking up the hard part of the Windows streaming app. Claude is building stage 1 in the same
folder at the same time, so read "Where you work" before touching anything.

## What exists today

The launcher site (`mcweb/web`) has a Streaming page. One PC shares its screen and a Chromebook
watches it in a normal browser tab. **The Chromebook can't install anything**, so the viewer is
always the site in Chrome, and the viewer side must keep working unchanged.

- **Viewer** (Chromebook, `web/launcher/streaming.js` + `web/launcher/stream-input.js`): a browser
  `RTCPeerConnection`. It receives one video track and one audio track, each with its own stream id.
  It sets `jitterBufferTarget = 0` and `playoutDelayHint = 0`, and sends input over two data channels
  the host creates: `desktop-input` (reliable) and `desktop-cursor` (unordered, `maxRetransmits: 0`).
  The packets are JSON (`{t:"key"|"button"|"move"|"relative"|"wheel"|"pad"|"keep"|"release", ...}`).
- **Signaling**: through the launcher's own WebSocket (`streaming_signal` API, `ev:stream_signal`
  events). The viewer sends `ready`, the **host** makes the offer, and the viewer answers. A single
  SDP carries all ICE candidates, so there's no trickle. ICE servers are STUN
  `stun:stun.cloudflare.com:3478`, plus TURN from the `turn` API (relay-only for streams shared
  across accounts). TURN has a hard bandwidth cap, so don't add extra relay traffic.
- **Host today**: `getDisplayMedia` in a browser tab, H.264 preferred (constrained baseline
  42e01f, packetization-mode=1), contentHint `motion`, 720p/1080p/1440p/4K profiles at
  6/12/20/32 Mbps, 60 fps max.
- **Input on the host**: `tools/stream-desktop.ps1` is compiled C# using `SendInput`, plus a virtual
  pad. It reads one short line per event over stdin: `R`, `K`, `k <code> <0|1>`,
  `b <btn> <0|1> [x y]`, `m x y`, `r dx dy`, `w dy`, `p s0..s6`. Its first stdout line describes the
  monitor.

## Stage 1 (Claude, now)

`mcweb/tools/stream-app/` is a **Rust** app (one portable .exe, no Electron, no Node). It uses
`tao` + `wry` (WebView2, the browser engine built into Windows) + `tray-icon`:
- **`src/main.rs`**: tray menu and settings. It opens the site's Streaming page in WebView2 and
  picks the monitor through Chromium's `--auto-select-desktop-capture-source` (no picker). It
  injects `window.launcherHost` (`isApp`, `input(events)`, `live(on)`, `autoShare`, `monitor`) and
  takes the page's IPC (`window.ipc.postMessage`) only from the launcher's origin.
- **`src/input.rs`**: the C# input helper ported to Rust. It does SendInput, the ViGEm pad, and the
  8 s keep-alive watchdog. **There's no stdin line protocol any more:** input arrives as the
  page's JSON packets over an `mpsc` channel (`input::Msg::Events`).
- **`src/loader.rs`**: `WebView2Loader.dll` embedded in the exe.
- **`vendor/tao`**: tao with its pre-main `.CRT$XCU` constructor removed.

The site detects `launcherHost` and skips pairing. Video is still WebView2's `getDisplayMedia`
encoder, so stage 1 doesn't make streaming faster. Stage 2 is where the delay goes down.

**Toolchain warning:** this PC had no working Windows linker for Rust. MSVC Build Tools weren't
installed, and the rustup GNU toolchain has no `as`, so `dlltool` fails. The `llvm-dlltool`
stand-in links, but the program crashes before `main`. Check `native/NOTES.md` and the top of
`README` for what was installed afterwards, and use the same toolchain. Don't fight this again.

## Your job: stage 2

Replace the browser capture and encoder with native code inside the Rust app.
It captures the screen on the GPU, encodes in hardware, and **speaks WebRTC itself**, so the
Chromebook's stock browser viewer can watch it with no changes.

### Goals, in order
1. **Glass-to-glass delay**: about 40–70 ms on the same network at 1080p60. Today it's well over
   100 ms. Measure it, don't guess: show a millisecond clock on the PC, film both screens with a
   phone, or stamp a frame counter.
2. **Steady 60 fps** while a game is pegging the GPU. Encoding must not stall the game.
3. **Works on NVIDIA, AMD and Intel**, with a fallback when no hardware encoder exists.
4. **Low memory and CPU.** The user games on this PC, and earlier work crashed it from RAM pressure.

### Recommended stack (change it if you have a strong reason)
- **Capture**: Windows.Graphics.Capture (WGC). It works with borderless and fullscreen games, gives
  you a D3D11 texture, and lets you drop the yellow border (`IsBorderRequired = false` on Win11).
  Fall back to DXGI Desktop Duplication on older builds. Keep frames on the GPU: texture → encoder,
  with no CPU copy.
- **Encode**: H.264 **constrained baseline, packetization-mode=1**. The viewer already prefers this,
  and Chromebooks decode it in hardware. Use Media Foundation's hardware H.264 MFT (it covers
  NVENC/AMF/QSV in one API), or NVENC/AMF directly if MF adds latency. Use ultra-low-latency
  settings: no B-frames, CBR or capped VBR, a VBV of about one frame, infinite GOP with
  **intra-refresh** (or an IDR only when the viewer sends a PLI/FIR), and one slice per frame or a
  few. Convert BGRA→NV12 on the GPU (VideoProcessor or a shader).
- **Audio**: WASAPI loopback → Opus 48 kHz, 10 ms frames, on its own stream id.
- **WebRTC**: a native stack that can send already-encoded H.264 samples. Pion (Go) is the most
  proven at this. webrtc-rs (Rust) or libdatachannel (C++) also work. Avoid building libwebrtc.
  You need: DTLS-SRTP, ICE with STUN/TURN (a single SDP with all candidates is fine), RTCP
  PLI/FIR/NACK handling (answer PLI with a keyframe or intra-refresh), REMB/TWCC for bitrate (or a
  fixed bitrate at first), and **SCTP data channels** named `desktop-input` (reliable) and
  `desktop-cursor` (unordered, 0 retransmits).
- **Language: Rust.** The user wants Rust, and the host app is Rust, so stage 2 is a **library
  crate** that `src/main.rs` links in. It isn't a second exe. Suggested crates: `windows` (WGC,
  D3D11, Media Foundation, WASAPI), `webrtc` (webrtc-rs) or `str0m` for WebRTC (str0m is sans-IO
  and easy to drive at low latency), and `opus` or `audiopus` for audio. Everything has to end up
  inside the one exe, with no runtime installs.

### The contract with the app (keep to this so the two halves fit)
The crate is `stream_capture` (in `native/`). It exposes
`pub fn start(events: std::sync::mpsc::Sender<Out>) -> Handle`, plus `Handle::send(In)`. `In` and
`Out` are serde enums tagged by `"t"`, so they serialize exactly like the JSON below. The app
forwards some of them to and from the page as JSON. Keep the field names.

`Out` (capture → app):
- `{"t":"ready","encoders":["nvenc"|"amf"|"qsv"|"mf"|"software"],"monitors":[{"index":0,"name":"...","width":2560,"height":1440,"primary":true}]}`
- `{"t":"offer","peer":"<id>","sdp":"..."}` answers a `start-peer`.
- `{"t":"state","peer":"<id>","state":"connected"|"failed"|"closed"}`
- `{"t":"input","peer":"<id>","channel":"desktop-input"|"desktop-cursor","data":"<raw json string>"}`
  passes viewer input through **untouched**. The app's existing code validates it and sends it to
  `stream-desktop.ps1`, so don't inject input yourself.
- `{"t":"stats","peer":"<id>","fps":60,"kbps":11800,"encodeMs":3.1,"rttMs":8}` about once a second.
- `{"t":"error","message":"..."}`

`In` (app → capture):
- `{"t":"configure","monitor":0,"width":1920,"height":1080,"fps":60,"kbps":12000,"audio":true}`
- `{"t":"start-peer","peer":"<id>","iceServers":[...],"relayOnly":false,"kbps":12000,"fps":60,"scaleDown":1}`
  You make the offer, with every ICE candidate in the SDP, because the viewer expects the host to
  offer.
- `{"t":"answer","peer":"<id>","sdp":"..."}`
- `{"t":"send","peer":"<id>","channel":"desktop-input","data":"active"}` lets the page send its
  control strings (`active`, `busy`, `unpaired`, `control-denied`, etc.) to a viewer.
- `{"t":"stop-peer","peer":"<id>"}`, `{"t":"keyframe"}`, `{"t":"quit"}`

Rules: up to 4 peers share **one** capture and encode where their settings match. A guest gets 30
fps and at most 6 Mbps, so either run a second encoder session at that rate or encode once at the
lower setting when guests are watching. Keep the encoder session alive between peers so a new viewer
starts fast, and send a keyframe on every new peer.

Claude will wire this contract into `main.js` and `streaming.js` when your exe works. Until then,
test it on its own (see below).

## Where you work
- **Only in `mcweb/tools/stream-app/native/`** (its own Cargo crate). Claude is editing
  `src/*.rs`, `Cargo.toml`, `vendor/` and `web/launcher/*`. Don't touch them. If you need a change
  there, write it in `native/NOTES.md`.
- Add a test binary in `native/` (`src/bin/harness.rs`) that does two things. It drives the
  `In`/`Out` contract, and it serves a local HTML page using the same viewer settings as
  `web/launcher/streaming.js` (separate stream ids, jitterBufferTarget 0, H.264 preferred). That
  gives you a full loop on one PC without the launcher.

## The user's rules (important)
- **Never deploy the site.** No `wrangler pages deploy`, no `tools/deploy-site.mjs`. Build and test
  locally only.
- **Mute test pages.** No audio playing out loud on the user's PC during tests.
- **Mind RAM.** At most 2 heavy jobs at once. Close test browsers and processes when you're done.
- **Ship sooner.** Get a working end-to-end loop first (capture → encode → WebRTC → browser shows
  video), then tune. Don't spend days on the perfect encoder before anything plays.
- Plain words in anything user-facing.

## Done looks like
1. The `stream_capture` crate plus the harness: a local browser tab shows the PC's screen at 1080p60
   with H.264 negotiated, `{"t":"stats"}` reports encodeMs under 5, and the delay is measured and
   written down.
2. Input packets from the harness page come out as `{"t":"input"}` lines exactly as sent.
3. It works through a TURN relay with `relayOnly: true`, and a PLI gets a keyframe.
4. `native/NOTES.md` covers what you chose, the measured numbers, which GPUs you tested and what's
   left.
