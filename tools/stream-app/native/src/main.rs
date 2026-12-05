mod camera;
mod cursor;
mod transport;

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, BufWriter, Read, Write};
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use bytes::Bytes;
use stream_capture::{
    media::{self, Audio, Backend, Video},
    wire::{Command, Event, MAX_PEERS, Monitor, PeerLimits, Profile},
};
use tokio::sync::{broadcast, mpsc, watch};
use transport::{EncodedVideo, Peer, Transport};

const MAX_LINE: u64 = 131_072;

fn events_writer(mut events: mpsc::Receiver<Event>) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let mut out = BufWriter::new(io::stdout().lock());
        while let Some(event) = events.blocking_recv() {
            if serde_json::to_writer(&mut out, &event).is_err()
                || writeln!(out).and_then(|_| out.flush()).is_err()
            {
                break;
            }
        }
    })
}

fn commands_reader(commands: mpsc::Sender<Result<Command>>) {
    thread::spawn(move || {
        let mut input = BufReader::new(io::stdin().lock());
        loop {
            let mut line = Vec::new();
            match (&mut input).take(MAX_LINE + 1).read_until(b'\n', &mut line) {
                Ok(0) => break,
                Ok(n) if n as u64 > MAX_LINE => {
                    let _ = commands
                        .blocking_send(Err(anyhow::anyhow!("Control line exceeded size limit")));
                    break;
                }
                Ok(_) => {
                    if line.iter().all(|b| b.is_ascii_whitespace()) {
                        continue;
                    }
                    let cmd = serde_json::from_slice(&line).context("Invalid control message");
                    let quit = matches!(cmd, Ok(Command::Quit));
                    if commands.blocking_send(cmd).is_err() || quit {
                        break;
                    }
                }
                Err(error) => {
                    let _ = commands.blocking_send(Err(error.into()));
                    break;
                }
            }
        }
    });
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
struct CaptureState {
    profile: Option<Profile>,
    viewers: bool,
}

#[derive(Default)]
struct Totals {
    frames: AtomicU64,
    bytes: AtomicU64,
}

struct MediaThread {
    backend: Backend,
    monitors: Vec<Monitor>,
    synthetic: bool,
    video: broadcast::Sender<EncodedVideo>,
    audio: broadcast::Sender<Bytes>,
    keyframe: Arc<AtomicBool>,
    totals: Arc<Totals>,
    events: mpsc::Sender<Event>,
}

impl MediaThread {
    fn spawn(self, mut settings: watch::Receiver<CaptureState>) -> thread::JoinHandle<()> {
        thread::spawn(move || {
            let mut video: Option<Video> = None;
            let mut audio: Option<Audio> = None;
            let mut profile = None;
            let mut audio_tried = false;
            let mut epoch = 0_u64;
            let mut next_retry = Instant::now();
            let mut last_restart: Option<Instant> = None;
            let mut frames_seen = 0_u64;
            let mut last_frame = Instant::now();
            // An admin prompt or the lock screen: the admin-prompt helper captures it, when
            // it's installed (checked twice a second; after a failed try, again in 15 s).
            let mut secure_checked = Instant::now();
            let mut secure_now = false;
            let mut secure_retry = Instant::now();
            loop {
                if settings.has_changed().is_err() {
                    break;
                }
                let state = *settings.borrow_and_update();
                if let Some(quality) = state.profile {
                    let now = Instant::now();
                    let changed = profile != Some(quality);
                    // A keyframe request (new viewer, PLI/FIR) only restarts the encoder
                    // when the screen is idle. While frames flow, the once-a-second
                    // forced keyframe answers it without freezing everyone else.
                    let frames = self.totals.frames.load(Relaxed);
                    if frames != frames_seen {
                        frames_seen = frames;
                        last_frame = now;
                    }
                    if video.is_some()
                        && now.duration_since(last_frame) < Duration::from_millis(900)
                        && self.keyframe.load(Relaxed)
                    {
                        self.keyframe.store(false, Relaxed);
                    }
                    let requested = state.viewers
                        && now >= next_retry
                        && self.keyframe.load(Relaxed)
                        && last_restart
                            .is_none_or(|at| at.elapsed() >= Duration::from_millis(1250));
                    let lost = video.as_mut().is_some_and(|proc| !proc.running());
                    if lost {
                        video = None;
                    }
                    // Capture that stopped giving frames (the nudge keeps even a still screen
                    // flowing) died, e.g. while Windows showed an admin prompt on its secure
                    // desktop: start it again instead of streaming black forever.
                    let stalled = video.is_some()
                        && state.viewers
                        && now.duration_since(last_frame) >= Duration::from_secs(4)
                        && last_restart.is_none_or(|at| at.elapsed() >= Duration::from_secs(8));
                    if stalled {
                        eprintln!("Capture gave no frames for 4 s; restarting it");
                        last_frame = now;
                    }
                    if now.duration_since(secure_checked) >= Duration::from_millis(500) {
                        secure_checked = now;
                        let was = secure_now;
                        secure_now = !self.synthetic && media::secure_desktop_active();
                        if secure_now != was {
                            eprintln!("{}", if secure_now { "An admin prompt or the lock screen is up" } else { "Back on the normal desktop" });
                            secure_retry = now;
                        }
                    }
                    let want_secure = secure_now && now >= secure_retry;
                    let switch = state.viewers
                        && video.as_ref().is_some_and(|v| v.secure() != want_secure)
                        && last_restart.is_none_or(|at| at.elapsed() >= Duration::from_secs(2));
                    if changed
                        || requested
                        || stalled
                        || switch
                        || (video.is_none() && state.viewers && now >= next_retry)
                    {
                        if settings.has_changed().is_err() {
                            break;
                        }
                        self.keyframe.store(false, Relaxed);
                        video = None;
                        epoch += 1;
                        let (bus, totals) = (self.video.clone(), Arc::clone(&self.totals));
                        let send: Arc<dyn Fn(stream_capture::packets::VideoFrame) + Send + Sync> = Arc::new(move |frame: stream_capture::packets::VideoFrame| {
                            totals.frames.fetch_add(1, Relaxed);
                            totals.bytes.fetch_add(frame.data.len() as u64, Relaxed);
                            let encoded = EncodedVideo {
                                data: Bytes::from(frame.data),
                                keyframe: frame.keyframe,
                                fps: quality.fps,
                                kbps: quality.kbps,
                                epoch,
                                at: Instant::now(),
                            };
                            let _ = bus.send(encoded);
                        });
                        let secure = if want_secure {
                            match self.backend.start_secure(quality, &self.monitors[quality.monitor], Arc::clone(&send)) {
                                Ok(v) => Some(v),
                                Err(error) => {
                                    eprintln!("{error:#}");
                                    secure_retry = Instant::now() + Duration::from_secs(15);
                                    None
                                }
                            }
                        } else {
                            None
                        };
                        let started = match secure {
                            Some(v) => Ok(v),
                            None => self.backend.start_video(
                                quality,
                                &self.monitors[quality.monitor],
                                self.monitors.len() == 1,
                                self.synthetic,
                                send,
                            ),
                        };
                        match started {
                            Ok(process) => {
                                video = Some(process);
                                next_retry = Instant::now();
                            }
                            Err(error) => {
                                next_retry = Instant::now() + Duration::from_secs(4);
                                let _ = self.events.try_send(Event::Error {
                                    message: format!("Video capture failed: {error:#}"),
                                });
                            }
                        }
                        profile = Some(quality);
                        last_restart = Some(Instant::now());
                    }
                    if quality.audio && !self.synthetic && !audio_tried {
                        audio_tried = true;
                        let bus = self.audio.clone();
                        match self.backend.start_audio(move |data| {
                            let _ = bus.send(Bytes::from(data));
                        }) {
                            Ok(process) => audio = Some(process),
                            Err(error) => {
                                let _ = self.events.try_send(Event::Error {
                                    message: format!("Desktop audio unavailable: {error:#}"),
                                });
                            }
                        }
                    }
                    if !quality.audio {
                        audio = None;
                        audio_tried = false;
                    }
                }
                thread::sleep(Duration::from_millis(20));
            }
            drop(audio);
            drop(video);
        })
    }
}

fn capture_profile(
    base: Profile,
    peers: &HashMap<String, Peer>,
    previous: Option<Profile>,
) -> Result<CaptureState> {
    if peers.is_empty() {
        return Ok(CaptureState {
            profile: previous,
            viewers: false,
        });
    }
    Ok(CaptureState {
        profile: Some(base.for_peers(peers.values().map(Peer::capture_limits))?),
        viewers: true,
    })
}

fn synthetic_monitor() -> Monitor {
    Monitor {
        index: 0,
        name: "Synthetic test pattern".into(),
        width: 1920,
        height: 1080,
        primary: true,
        handle: 0,
        left: 0,
        top: 0,
    }
}

#[tokio::main(worker_threads = 2)]
async fn main() -> std::process::ExitCode {
    if let Err(err) = run().await {
        let _ = serde_json::to_writer(
            io::stdout(),
            &Event::Error {
                message: format!("{err:#}"),
            },
        );
        let _ = writeln!(io::stdout());
        return std::process::ExitCode::FAILURE;
    }
    std::process::ExitCode::SUCCESS
}

async fn run() -> Result<()> {
    let synthetic = match std::env::args().skip(1).collect::<Vec<_>>().as_slice() {
        [] => false,
        [arg] if arg == "--synthetic" => true,
        _ => bail!("Usage: stream-capture.exe [--synthetic]"),
    };
    let monitors = if synthetic {
        vec![synthetic_monitor()]
    } else {
        media::monitors()
    };
    if monitors.is_empty() {
        bail!("No desktop monitor is accessible");
    }
    let backend = Backend::discover()?;
    let encoders = backend.encoder_names();
    let (events, out) = mpsc::channel(512);
    let (commands, mut input) = mpsc::channel(32);
    // (a second of frames: a viewer whose send stalls briefly catches up instead of
    // dropping to "wait for the next keyframe")
    let (video, _) = broadcast::channel(64);
    let (audio, _) = broadcast::channel(20);
    let (cursor_updates, cursor_rx) = watch::channel(None);
    let (settings, config) = watch::channel(CaptureState::default());
    let keyframe = Arc::new(AtomicBool::new(false));
    let totals = Arc::new(Totals::default());
    let mic = (!synthetic).then(|| media::spawn_mic(backend.ffmpeg().to_path_buf()));
    let camera = if synthetic {
        None
    } else {
        camera::Camera::start()
            .inspect_err(|error| eprintln!("Camera unavailable: {error:#}"))
            .ok()
    };
    let transport = Transport::new(
        events.clone(),
        video.clone(),
        audio.clone(),
        cursor_rx,
        mic,
        camera,
    )?;
    let worker = MediaThread {
        backend,
        monitors: monitors.clone(),
        synthetic,
        video,
        audio,
        keyframe: Arc::clone(&keyframe),
        totals: Arc::clone(&totals),
        events: events.clone(),
    }
    .spawn(config);
    let writer = events_writer(out);
    commands_reader(commands);
    let mut profile = Profile {
        audio: !synthetic,
        ..Profile::default()
    };
    let monitor_count = monitors.len();
    let mut peers = HashMap::<String, Peer>::new();
    let mut second = tokio::time::interval(Duration::from_secs(1));
    let mut previous = None;
    let mut sample_time = Instant::now();
    let mut last_frames = 0;
    let mut last_bytes = 0;
    let _ = events.send(Event::Ready { encoders, monitors: monitors.clone() }).await;
    let mut cursor_tick = tokio::time::interval(Duration::from_millis(16));
    cursor_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut cursor = cursor::CursorSource::default();
    loop {
        tokio::select! {
            message = input.recv() => {
                let Some(message) = message else { break };
                if matches!(message, Ok(Command::Quit)) { break; }
                let result: Result<()> = async {
                    match message? {
                        Command::Configure { monitor, width, height, fps, kbps, audio, client_cursor } => {
                            let requested = Profile { monitor, width, height, fps, kbps, audio: audio && !synthetic, client_cursor: client_cursor && !synthetic }.validate(monitor_count)?;
                            if !peers.is_empty() && requested.audio != profile.audio {
                                bail!("Stop active viewers before changing the audio setting");
                            }
                            profile = requested;
                            if !profile.client_cursor { cursor_updates.send_replace(None); }
                            if peers.is_empty() && previous.is_some() { previous = Some(profile); }
                        }
                        Command::StartPeer { peer, ice_servers, relay_only, kbps, fps, scale_down, separate_keys, camera_allowed } => {
                            if peer.is_empty() || peer.len() > 128 || peers.contains_key(&peer) || peers.len() >= MAX_PEERS {
                                bail!("Invalid viewer ID or four-viewer limit reached");
                            }
                            let limits = PeerLimits { fps, kbps, scale_down, relay_only };
                            profile.for_peers([limits])?;
                            let connection = transport.peer(peer.clone(), limits, ice_servers, profile.audio, separate_keys, camera_allowed).await?;
                            let answer = connection.offer().await;
                            let sdp = match answer {
                                Ok(sdp) => sdp,
                                Err(error) => {
                                    connection.close().await;
                                    let _ = events.send(Event::State { peer, state: "failed" }).await;
                                    return Err(error)
                                }
                            };
                            peers.insert(peer.clone(), connection);
                            let state = capture_profile(profile, &peers, previous)?;
                            previous = state.profile;
                            settings.send_replace(state);
                            let _ = events.send(Event::Offer { peer, sdp }).await;
                        }
                        Command::Answer { peer, sdp } => peers.get(&peer).context("Unknown viewer")?.answer(sdp).await?,
                        Command::Send { peer, channel, data } => peers.get(&peer).context("Unknown viewer")?.send(channel, data).await?,
                        Command::StopPeer { peer } => {
                            if let Some(connection) = peers.remove(&peer) { connection.close().await; }
                        }
                        Command::Keyframe => keyframe.store(true, Relaxed),
                        Command::Quit => unreachable!(),
                    };
                    Ok(())
                }.await;
                if let Err(error) = result {
                    let _ = events.send(Event::Error { message: format!("{error:#}") }).await;
                }
                let state = capture_profile(profile, &peers, previous)?;
                if *settings.borrow() != state {
                    settings.send_replace(state);
                }
                previous = state.profile;
            }
            _ = cursor_tick.tick(), if profile.client_cursor && !peers.is_empty() => {
                if let Some(packet) = cursor.sample(&monitors[profile.monitor]) {
                    cursor_updates.send_replace(Some(packet));
                }
            }
            _ = second.tick() => {
                let finished: Vec<_> = peers.iter().filter(|(_, p)| p.finished()).map(|(id, _)| id.clone()).collect();
                for id in finished {
                    if let Some(connection) = peers.remove(&id) { connection.close().await; }
                }
                let state = capture_profile(profile, &peers, previous)?;
                if *settings.borrow() != state {
                    settings.send_replace(state);
                    previous = state.profile;
                }
                let frame_count = totals.frames.load(Relaxed);
                let byte_count = totals.bytes.load(Relaxed);
                let elapsed = sample_time.elapsed().as_secs_f64();
                if elapsed >= 0.5 {
                    let fps = ((frame_count - last_frames) as f64 / elapsed).round() as u64;
                    let kbps = (((byte_count - last_bytes) * 8) as f64 / 1000.0 / elapsed).round() as u64;
                    for (peer, connection) in &peers {
                        let rtt_ms = connection.rtt_ms().await;
                        let _ = events.try_send(Event::Stats { peer: peer.clone(), fps, kbps, encode_ms: None, rtt_ms });
                    }
                }
                last_frames = frame_count;
                last_bytes = byte_count;
                sample_time = Instant::now();
            }
        }
    }
    for (_, peer) in peers {
        peer.close().await;
    }
    drop(settings);
    let _ = worker.join();
    drop(transport);
    drop(events);
    let _ = writer.join();
    Ok(())
}
