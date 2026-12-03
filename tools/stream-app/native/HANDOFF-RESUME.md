# Resume Launcher Streaming Stage 2

Stage 1 is the **Rust** desktop app. Stage 2 is a separate Rust process using the JSON-lines contract in `../HANDOFF-STAGE2.md`. Work in `tools/stream-app/native/`. Keep the existing browser viewer working and never deploy the site. Keep playback muted during tests and limit the build to two jobs.

## Where Codex stopped

- The Rust dependencies have been fetched into the user’s Cargo cache. Preserve `Cargo.lock`.
- Visual Studio 2022 Build Tools and Windows SDK 10.0.26100.0 became visible. Codex started an offline **release build** after loading `VsDevCmd.bat`. It passed the native `ring` compiler blocker and was still compiling Rust dependencies when this handoff was written. Check for a running build or a fresh `dist/stream-capture.exe` before launching another build. The final executable and WebRTC run had yet to be verified.
- All six offline tests passed, including real FFmpeg software H.264 encode, H.264/Opus framing, JSON input preservation and relay quality limits. The Windows capture, process cleanup and WASAPI code passed a separate MSVC type check. The Node harness and browser script passed syntax checks.
- A short GDI test produced 1920×1080 Constrained Baseline H.264. This Work sandbox denied WGC, Desktop Duplication and loopback connections. Use the normal Windows desktop for the browser and hardware tests. No hardware encoder speed, glass-to-glass latency or TURN result was measured.

## First commands

Run in normal PowerShell. `build.ps1` loads the Microsoft C++ environment automatically when necessary.

```powershell
Set-Location 'C:\Users\matts\Downloads\Claude\mcweb\tools\stream-app\native'
.\build.ps1 -Offline
node .\harness.mjs --synthetic
```

If Visual Studio Installer is still finishing, use the x64 Developer PowerShell after it completes. The build output is `dist/stream-capture.exe`. If the process resolves to the Chocolatey FFmpeg shim or the harness cannot find FFmpeg, set this before running the harness:

```powershell
$env:LAUNCHER_CAPTURE_FFMPEG = 'C:\ProgramData\chocolatey\lib\ffmpeg\tools\ffmpeg\bin\ffmpeg.exe'
```

## Finish in this order

1. Finish compiling the release. Fix any Rust diagnostics, then run the synthetic harness in Chrome at the address it prints. Check H.264 video, both data channels, exact input echo and clean shutdown. The scratch release check in `dist/check-release.mjs`, if present, checks ready, invalid configure and quit from the mcweb root.
2. Run `node .\harness.mjs` on the normal desktop. Verify actual WGC hardware capture, 1080p60, the video and audio stream IDs, and muted playback. Measure latency on the target PC and Chromebook, with the GPU under load as well. Use the harness clock and the procedure in `NOTES.md`.
3. Run the relay-only test using valid TURN credentials in `LAUNCHER_TEST_ICE`. Verify relay candidates and PLI recovery. Keep credentials out of files and logs. Confirm the Rust parent sends offers and answers through the existing site signaling, validates input itself and falls back to browser capture if the sidecar is unavailable.
4. Report measured results and unresolved items plainly. `encodeMs` remains null pending instrumentation. PLI currently asks the shared encoder to restart, with a rate limit and periodic IDRs as backup. Media uses an existing FFmpeg executable, so packaging without that dependency remains open.

## Files

- `src/main.rs` handles commands and owns the shared media worker.
- `src/media.rs` and `src/media/desktop.rs` handle capture, FFmpeg, process cleanup and loopback audio.
- `src/transport.rs` handles WebRTC, SCTP, ICE, feedback and RTT.
- `src/wire.rs` and `src/packets.rs` define wire messages, quality limits and media parsing.
- `harness.mjs`, `viewer.html` and `NOTES.md` cover testing and integration.

Codex touched only `native/` and did not deploy.
