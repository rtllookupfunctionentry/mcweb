// The viewer's microphone, played into a virtual audio cable on this PC so apps (Discord,
// games) can pick it as their microphone. Windows has no way to make a new microphone
// without a driver, so this needs VB-CABLE (or VoiceMeeter) installed: the sound goes to
// its "CABLE Input" playback side and apps record from "CABLE Output".
//
// The viewer's Opus RTP is handed to FFmpeg over a loopback UDP port (FFmpeg does the
// reordering and decoding) and the PCM it prints is played with cpal.
use std::collections::VecDeque;
use std::io::Read;
use std::net::UdpSocket;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, Stream, StreamConfig};
use crossbeam_channel::{Receiver, RecvTimeoutError, Sender, bounded};

use super::{Process, command};

/// Names of the playback side of the virtual cables this works with.
const CABLES: [&str; 3] = ["CABLE Input", "VoiceMeeter Input", "VoiceMeeter AUX Input"];

/// Starts the mic thread. Send it the viewer's RTP packets (Opus); it starts playing on
/// the first one and stops after 3 s without any.
pub fn spawn_mic(ffmpeg: PathBuf) -> Sender<Vec<u8>> {
    let (tx, rx) = bounded::<Vec<u8>>(200);
    thread::Builder::new()
        .name("mic".into())
        .spawn(move || run(&ffmpeg, rx))
        .ok();
    tx
}

fn run(ffmpeg: &Path, rx: Receiver<Vec<u8>>) {
    let mut player: Option<Player> = None;
    let mut warned = false;
    let mut retry_at = Instant::now();
    loop {
        match rx.recv_timeout(Duration::from_secs(3)) {
            Ok(packet) => {
                if player.as_ref().is_some_and(Player::dead) {
                    player = None;
                }
                if player.is_none() && Instant::now() >= retry_at {
                    match Player::start(ffmpeg) {
                        Ok(p) => {
                            eprintln!("Mic: playing the viewer's microphone into {}", p.device);
                            player = Some(p);
                            warned = false;
                        }
                        Err(err) => {
                            if !warned {
                                eprintln!("Mic: {err:#}");
                                warned = true;
                            }
                            retry_at = Instant::now() + Duration::from_secs(10);
                        }
                    }
                }
                if let Some(p) = &player {
                    let _ = p.socket.send_to(&packet, ("127.0.0.1", p.port));
                }
            }
            Err(RecvTimeoutError::Timeout) => {
                if player.take().is_some() {
                    eprintln!("Mic: stopped (no audio from the viewer)");
                }
            }
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
}

struct Player {
    device: String,
    socket: UdpSocket,
    port: u16,
    stream: Stream,
    process: Process,
    sdp: PathBuf,
}

impl Player {
    fn start(ffmpeg: &Path) -> Result<Self> {
        let host = cpal::default_host();
        let device = host
            .output_devices()?
            .find(|d| d.name().is_ok_and(|n| CABLES.iter().any(|c| n.starts_with(c))))
            .context("no virtual cable found (install VB-CABLE so apps can use the viewer's microphone)")?;
        let name = device.name().unwrap_or_default();
        let supported = device.default_output_config()?;
        let format = supported.sample_format();
        let config: StreamConfig = supported.into();
        let (rate, channels) = (config.sample_rate.0, config.channels as usize);

        // An even port with the next one free too (FFmpeg takes port+1 for RTCP).
        let port = (0..50)
            .find_map(|_| {
                let probe = UdpSocket::bind("127.0.0.1:0").ok()?;
                let p = probe.local_addr().ok()?.port() & !1;
                drop(probe);
                (p >= 1024 && p < 65534
                    && UdpSocket::bind(("127.0.0.1", p)).is_ok()
                    && UdpSocket::bind(("127.0.0.1", p + 1)).is_ok())
                .then_some(p)
            })
            .context("no free local port")?;
        let sdp = std::env::temp_dir().join(format!("launcher-mic-{}.sdp", std::process::id()));
        std::fs::write(
            &sdp,
            format!(
                "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=mic\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\n\
                 m=audio {port} RTP/AVP 111\r\na=rtpmap:111 opus/48000/2\r\n"
            ),
        )?;
        let child = command(ffmpeg)
            .args(["-hide_banner", "-nostdin", "-loglevel", "error",
                "-protocol_whitelist", "file,udp,rtp",
                "-fflags", "nobuffer", "-flags", "low_delay",
                "-probesize", "32", "-analyzeduration", "0", "-reorder_queue_size", "8",
                "-i"])
            .arg(&sdp)
            .args(["-vn", "-f", "f32le", "-ar", &rate.to_string(), "-ac", &channels.to_string(), "pipe:1"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let mut process = Process::new(child);
        process.log_errors();
        let mut output = process.child.stdout.take().context("missing mic decoder output")?;

        // What's waiting to be played. Kept short: talking should feel live, so a
        // backlog over 150 ms is dropped down to 60 ms.
        let buffer = Arc::new(Mutex::new(VecDeque::<f32>::new()));
        let (high, low) = (rate as usize * channels * 15 / 100, rate as usize * channels * 6 / 100);
        let fill = Arc::clone(&buffer);
        process.readers.push(thread::spawn(move || {
            let mut bytes = [0_u8; 4096];
            let mut carry = Vec::new();
            loop {
                let n = match output.read(&mut bytes) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => n,
                };
                carry.extend_from_slice(&bytes[..n]);
                let whole = carry.len() / 4 * 4;
                let mut q = fill.lock().unwrap_or_else(|e| e.into_inner());
                q.extend(carry[..whole].chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])));
                carry.drain(..whole);
                if q.len() > high {
                    let extra = q.len() - low;
                    q.drain(..extra);
                }
            }
        }));
        let error = |e| eprintln!("Mic playback: {e}");
        let take = Arc::clone(&buffer);
        let stream = match format {
            SampleFormat::F32 => device.build_output_stream(
                &config,
                move |out: &mut [f32], _| {
                    let mut q = take.lock().unwrap_or_else(|e| e.into_inner());
                    for s in out.iter_mut() { *s = q.pop_front().unwrap_or(0.0); }
                },
                error,
                None,
            )?,
            SampleFormat::I16 => device.build_output_stream(
                &config,
                move |out: &mut [i16], _| {
                    let mut q = take.lock().unwrap_or_else(|e| e.into_inner());
                    for s in out.iter_mut() {
                        *s = (q.pop_front().unwrap_or(0.0).clamp(-1.0, 1.0) * 32767.0) as i16;
                    }
                },
                error,
                None,
            )?,
            other => bail!("unsupported playback format on {name}: {other:?}"),
        };
        stream.play()?;
        Ok(Self { device: name, socket: UdpSocket::bind("127.0.0.1:0")?, port, stream, process, sdp })
    }

    fn dead(&self) -> bool {
        self.process.readers.iter().all(|r| r.is_finished())
    }
}

impl Drop for Player {
    fn drop(&mut self) {
        let _ = self.stream.pause();
        let _ = self.process.child.kill();
        let _ = std::fs::remove_file(&self.sdp);
    }
}
