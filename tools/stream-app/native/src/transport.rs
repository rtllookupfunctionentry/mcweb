use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU32, Ordering},
    },
    time::Duration,
};

use crate::camera::{self, Camera};
use anyhow::{Context, Result, bail};
use bytes::Bytes;
use stream_capture::wire::{
    CURSOR, Channel, Event, INPUT, KEYS, IceServer, PeerLimits, RELAY_VIDEO_KBPS,
};
use tokio::sync::{broadcast, mpsc, watch};
use webrtc::api::{
    API, APIBuilder, interceptor_registry::{configure_nack, configure_rtcp_reports}, media_engine::MediaEngine,
};
use webrtc::data_channel::{RTCDataChannel, data_channel_init::RTCDataChannelInit};
use webrtc::data_channel::data_channel_state::RTCDataChannelState;
use webrtc::ice_transport::ice_server::RTCIceServer;
use webrtc::peer_connection::policy::ice_transport_policy::RTCIceTransportPolicy;
use webrtc::interceptor::registry::Registry;
use webrtc::media::Sample;
use webrtc::peer_connection::{
    RTCPeerConnection, configuration::RTCConfiguration,
    peer_connection_state::RTCPeerConnectionState, sdp::session_description::RTCSessionDescription,
};
use webrtc::rtp_transceiver::{
    RTCPFeedback,
    rtp_codec::{RTCRtpCodecCapability, RTCRtpCodecParameters, RTCRtpHeaderExtensionCapability, RTPCodecType},
};
use webrtc::rtp::{codecs::h264::H264Payloader, extension::{HeaderExtension, abs_send_time_extension::AbsSendTimeExtension, playout_delay_extension::PlayoutDelayExtension}, header::Header, packet::Packet, packetizer::Payloader};
use webrtc::track::track_local::{
    TrackLocal, track_local_static_rtp::TrackLocalStaticRTP,
    track_local_static_sample::TrackLocalStaticSample,
};
use crate::cursor::CursorPacket;

/// RTP payload room per packet (webrtc-rs's own 1200-byte outbound MTU minus the header).
const RTP_PAYLOAD_MTU: usize = 1200 - 28;
const PLAYOUT_DELAY: &str = "http://www.webrtc.org/experiments/rtp-hdrext/playout-delay";

/// Something different per call, for starting sequence numbers and timestamps.
fn random_u32() -> u32 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    h.finish() as u32
}

pub const H264: &str = "video/H264";
pub const OPUS: &str = "audio/opus";

#[derive(Clone)]
pub struct EncodedVideo {
    pub data: Bytes,
    pub keyframe: bool,
    pub fps: u32,
    pub kbps: u32,
    pub epoch: u64,
    /// When the encoder handed the frame over: the RTP timestamp follows it.
    pub at: std::time::Instant,
}

/// Turns encoded frames into RTP for one viewer. The timestamp is a 90 kHz clock from
/// when each frame was encoded (written here rather than as samples, whose timestamp
/// only moves by a fixed duration per frame: screen capture sends frames only when the
/// screen changes, so that clock fell far behind real time).
struct VideoOut {
    payloader: H264Payloader,
    sequence: u16,
    base: u32,
    start: std::time::Instant,
    last_ts: Option<u32>,
    errors: u32,
    frame_count: u64,
    first_rtp_us: u128,
    last_rtp_us: u128,
    last_log: std::time::Instant,
}

impl VideoOut {
    fn new() -> Self {
        Self {
            payloader: H264Payloader::default(),
            sequence: random_u32() as u16,
            base: random_u32(),
            start: std::time::Instant::now(),
            last_ts: None,
            errors: 0,
            frame_count: 0,
            first_rtp_us: 0,
            last_rtp_us: 0,
            last_log: std::time::Instant::now(),
        }
    }

    async fn send(&mut self, track: &TrackLocalStaticRTP, frame: &EncodedVideo, peer: &str) {
        let elapsed = frame.at.saturating_duration_since(self.start).as_secs_f64();
        let mut ts = self.base.wrapping_add((elapsed * 90_000.0) as u64 as u32);
        // (never backwards or repeated: replayed frames from before this viewer joined
        // all sit at its start, one tick apart)
        if let Some(prev) = self.last_ts {
            let step = ts.wrapping_sub(prev);
            if step == 0 || step > u32::MAX / 2 {
                ts = prev.wrapping_add(1);
            }
        }
        self.last_ts = Some(ts);
        let payloads = match self.payloader.payload(RTP_PAYLOAD_MTU, &frame.data) {
            Ok(p) => p,
            Err(error) => {
                eprintln!("Video packetizing failed: {error}");
                return;
            }
        };
        let count = payloads.len();
        if count == 0 { return; }
        let started = std::time::Instant::now();
        // Let the first packets go immediately. Spread large bursts over at
        // most 4 ms and only yield when there is a meaningful gap.
        let pace = Duration::from_micros(
            (count.saturating_sub(8) as u64 * 150).min(4_000)
        );
        for (i, payload) in payloads.into_iter().enumerate() {
            if i > 0 && i % 8 == 0 && !pace.is_zero() {
                let due = started + pace.mul_f64(i as f64 / count as f64);
                if due.saturating_duration_since(std::time::Instant::now()) >= Duration::from_millis(1) {
                    tokio::time::sleep_until(tokio::time::Instant::from_std(due)).await;
                }
            }
            let rtp = Packet {
                header: Header {
                    version: 2,
                    marker: i + 1 == count,
                    sequence_number: self.sequence,
                    timestamp: ts,
                    ..Default::default()
                },
                payload,
            };
            self.sequence = self.sequence.wrapping_add(1);
            // (one failed write isn't the end of the stream: keep sending, the viewer
            // asks again for what it missed)
            let extensions = [
                HeaderExtension::PlayoutDelay(PlayoutDelayExtension::default()),
                HeaderExtension::AbsSendTime(AbsSendTimeExtension::new(std::time::SystemTime::now())),
            ];
            match track.write_rtp_with_extensions(&rtp, &extensions).await {
                Ok(_) => {}
                Err(error) => {
                    self.errors += 1;
                    if self.errors <= 5 || self.errors % 500 == 0 {
                        eprintln!("Video send failed ({}): {error}", self.errors);
                    }
                }
            }
            if i == 0 { self.first_rtp_us += frame.at.elapsed().as_micros(); }
            if i + 1 == count { self.last_rtp_us += frame.at.elapsed().as_micros(); }
        }
        self.frame_count += 1;
        if self.last_log.elapsed() >= Duration::from_secs(6) {
            let frames = u128::from(self.frame_count);
            eprintln!("Viewer {peer}: parser-to-RTP-write firstUs={} lastUs={} ({frames} frames)",
                self.first_rtp_us / frames, self.last_rtp_us / frames);
            self.frame_count = 0;
            self.first_rtp_us = 0;
            self.last_rtp_us = 0;
            self.last_log = std::time::Instant::now();
        }
    }
}

// The encoder must restart when its rate changes. A couple of isolated reports
// should not interrupt a healthy stream, and recovery should be more gradual.
struct Bandwidth {
    ceiling: u32,
    cap: u32,
    streak: Option<(bool, std::time::Instant, u32)>,
    changed: Option<std::time::Instant>,
    /// When the last step up happened, and how long headroom must last before the next one
    /// (doubles, up to 10 min, each time a step up has to be undone within 2 min).
    raised: Option<std::time::Instant>,
    up_wait: u64,
}

impl Bandwidth {
    fn new(ceiling: u32) -> Self {
        Self { ceiling, cap: ceiling, streak: None, changed: None, raised: None, up_wait: 45 }
    }

    fn observe(&mut self, bps: f32, now: std::time::Instant) -> Option<u32> {
        if !bps.is_finite() || bps <= 0.0 { return None; }
        let kbps = (bps / 1000.0) as u32;
        let down = kbps < self.cap * 3 / 4;
        let up = kbps > self.cap * 7 / 5 && self.cap < self.ceiling;
        if !(down || up) {
            self.streak = None;
            return None;
        }
        let (start, count) = match self.streak {
            Some((prior, start, count)) if prior == down => (start, count.saturating_add(1)),
            _ => (now, 1),
        };
        self.streak = Some((down, start, count));
        // Every change restarts capture (a 1-2 s freeze), so: down at once when the link is
        // struggling, and back up in ONE step to the full rate after 45 s of headroom (not 25%
        // every 30 s, which was five restarts per dip).
        let threshold = if down { 3 } else { self.up_wait };
        if count < 3 || now.duration_since(start) < Duration::from_secs(threshold) ||
            self.changed.is_some_and(|at| now.duration_since(at) < Duration::from_secs(if down { 30 } else { 60 }))
        {
            return None;
        }
        let next = if down { kbps * 9 / 10 } else { self.ceiling }
            .clamp((self.ceiling / 3).max(100), self.ceiling);
        if next == self.cap { return None; }
        if down && self.raised.is_some_and(|at| now.duration_since(at) < Duration::from_secs(120)) {
            self.up_wait = (self.up_wait * 2).min(600);
        }
        if !down { self.raised = Some(now); }
        self.cap = next;
        self.changed = Some(now);
        self.streak = None;
        Some(next)
    }
}

#[derive(Clone)]
pub struct Transport {
    api: Arc<API>,
    events: mpsc::Sender<Event>,
    video: broadcast::Sender<EncodedVideo>,
    audio: broadcast::Sender<Bytes>,
    cursor: watch::Receiver<Option<CursorPacket>>,
    /// The viewer's microphone (Opus RTP), played into a virtual cable here.
    mic: Option<crossbeam_channel::Sender<Vec<u8>>>,
    camera: Option<Camera>,
}

pub struct Peer {
    pub limits: PeerLimits,
    pc: Arc<RTCPeerConnection>,
    input: Arc<RTCDataChannel>,
    keys: Option<Arc<RTCDataChannel>>,
    cursor: Arc<RTCDataChannel>,
    bitrate_cap: Arc<AtomicU32>,
    tasks: Vec<tokio::task::JoinHandle<()>>,
}

fn video_codec() -> RTCRtpCodecCapability {
    RTCRtpCodecCapability {
        mime_type: H264.into(),
        clock_rate: 90_000,
        channels: 0,
        sdp_fmtp_line: "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f"
            .into(),
        rtcp_feedback: [
            ("ccm", "fir"),
            ("goog-remb", ""),
        ]
        .into_iter()
        .map(|(typ, parameter)| RTCPFeedback {
            typ: typ.into(),
            parameter: parameter.into(),
        })
        .collect(),
    }
}

fn audio_codec() -> RTCRtpCodecCapability {
    RTCRtpCodecCapability {
        mime_type: OPUS.into(),
        clock_rate: 48_000,
        channels: 2,
        sdp_fmtp_line: "minptime=10;useinbandfec=1".into(),
        rtcp_feedback: vec![],
    }
}

impl Transport {
    pub fn new(
        events: mpsc::Sender<Event>,
        video: broadcast::Sender<EncodedVideo>,
        audio: broadcast::Sender<Bytes>,
        cursor: watch::Receiver<Option<CursorPacket>>,
        mic: Option<crossbeam_channel::Sender<Vec<u8>>>,
        camera: Option<Camera>,
    ) -> Result<Self> {
        let mut media = MediaEngine::default();
        media.register_codec(
            RTCRtpCodecParameters {
                capability: video_codec(),
                payload_type: 102,
                ..Default::default()
            },
            RTPCodecType::Video,
        )?;
        media.register_codec(
            RTCRtpCodecParameters {
                capability: audio_codec(),
                payload_type: 111,
                ..Default::default()
            },
            RTPCodecType::Audio,
        )?;
        // Use receiver bitrate estimates. The default receiver-only TWCC
        // interceptor negotiates TWCC without adding a sender estimator here.
        let registry = configure_rtcp_reports(configure_nack(Registry::new(), &mut media));
        media.register_header_extension(
            RTCRtpHeaderExtensionCapability { uri: PLAYOUT_DELAY.into() },
            RTPCodecType::Video,
            None,
        )?;
        media.register_header_extension(
            RTCRtpHeaderExtensionCapability {
                uri: HeaderExtension::AbsSendTime(Default::default()).uri().into_owned(),
            },
            RTPCodecType::Video,
            None,
        )?;
        let api = APIBuilder::new()
            .with_media_engine(media)
            .with_interceptor_registry(registry)
            .build();
        Ok(Self {
            api: Arc::new(api),
            events,
            video,
            audio,
            cursor,
            mic,
            camera,
        })
    }

    pub async fn peer(
        &self,
        id: String,
        limits: PeerLimits,
        ice: Vec<IceServer>,
        audio_on: bool,
        separate_keys: bool,
        camera_allowed: bool,
    ) -> Result<Peer> {
        if limits.relay_only && !ice.iter().any(|server| server.urls.has_turn()) {
            bail!("Relay-only mode requires a TURN server");
        }
        let config = RTCConfiguration {
            ice_servers: ice
                .into_iter()
                .map(|server| RTCIceServer {
                    urls: server.urls.into_vec(),
                    username: server.username,
                    credential: server.credential,
                    ..Default::default()
                })
                .collect(),
            ice_transport_policy: if limits.relay_only {
                RTCIceTransportPolicy::Relay
            } else {
                RTCIceTransportPolicy::All
            },
            ..Default::default()
        };
        let pc = Arc::new(self.api.new_peer_connection(config).await?);
        let setup = self.bind_peer(Arc::clone(&pc), id, limits, audio_on, separate_keys, camera_allowed).await;
        if setup.is_err() {
            let _ = pc.close().await;
        }
        setup
    }

    async fn bind_peer(
        &self,
        pc: Arc<RTCPeerConnection>,
        id: String,
        limits: PeerLimits,
        audio_on: bool,
        separate_keys: bool,
        camera_allowed: bool,
    ) -> Result<Peer> {
        // (RTP written here, not as samples: a sample's timestamp only moves by the duration
        // given with the frame before it, and screen capture sends frames only when the
        // screen changes, so fixed 1/60 s durations left the video clock far behind real time)
        let video = Arc::new(TrackLocalStaticRTP::new(
            video_codec(),
            "desktop-video".into(),
            "desktop-video".into(),
        ));
        let video_sender = pc
            .add_track(Arc::clone(&video) as Arc<dyn TrackLocal + Send + Sync>)
            .await?;
        let audio = if audio_on {
            let track = Arc::new(TrackLocalStaticSample::new(
                audio_codec(),
                "desktop-audio".into(),
                "desktop-audio".into(),
            ));
            let sender = pc
                .add_track(Arc::clone(&track) as Arc<dyn TrackLocal + Send + Sync>)
                .await?;
            Some((track, sender))
        } else {
            // (still an audio line in the offer, so the viewer's microphone can come in)
            use webrtc::rtp_transceiver::{RTCRtpTransceiverInit, rtp_transceiver_direction::RTCRtpTransceiverDirection};
            pc.add_transceiver_from_kind(RTPCodecType::Audio, Some(RTCRtpTransceiverInit {
                direction: RTCRtpTransceiverDirection::Recvonly,
                send_encodings: vec![],
            })).await?;
            None
        };
        // The viewer's microphone: its packets go to the mic player as they come.
        if let Some(mic) = self.mic.clone() {
            let mic_id = id.chars().take(8).collect::<String>();
            pc.on_track(Box::new(move |track, _, _| {
                let mic = mic.clone();
                let mic_id = mic_id.clone();
                Box::pin(async move {
                    if track.kind() != RTPCodecType::Audio { return; }
                    eprintln!("Viewer {mic_id}: microphone track");
                    tokio::spawn(async move {
                        use webrtc::util::Marshal;
                        while let Ok((mut packet, _)) = track.read_rtp().await {
                            if packet.payload.is_empty() { continue; }
                            packet.header.extension = false;
                            packet.header.extensions.clear();
                            packet.header.padding = false;
                            packet.header.payload_type = 111;
                            if let Ok(bytes) = packet.marshal() {
                                let _ = mic.try_send(bytes.to_vec());
                            }
                        }
                    });
                })
            }));
        }
        // Only the stream owner's viewer is granted a camera channel by the host.
        if let Some(camera) = self.camera.clone().filter(|_| camera_allowed) {
            let channel = pc.create_data_channel(
                camera::CHANNEL,
                Some(RTCDataChannelInit { max_retransmits: Some(0), ..Default::default() }),
            ).await?;
            let source = id.clone();
            let frames = camera.clone();
            channel.on_message(Box::new(move |message| {
                if !message.is_string {
                    frames.receive(&source, message.data);
                }
                Box::pin(async {})
            }));
            let source = id.clone();
            channel.on_close(Box::new(move || {
                camera.clear(&source);
                Box::pin(async {})
            }));
        }
        let input = pc.create_data_channel(INPUT, None).await?;
        let keys = if separate_keys {
            let channel = pc.create_data_channel(KEYS, None).await?;
            self.bind_input(&channel, id.clone(), Channel::Keys);
            Some(channel)
        } else {
            None
        };
        let cursor = pc
            .create_data_channel(
                CURSOR,
                Some(RTCDataChannelInit {
                    ordered: Some(false),
                    max_retransmits: Some(0),
                    ..Default::default()
                }),
            )
            .await?;
        self.bind_input(&input, id.clone(), Channel::Input);
        self.bind_input(&cursor, id.clone(), Channel::Cursor);

        let connected = Arc::new(AtomicBool::new(false));
        let ready = Arc::clone(&connected);
        let events = self.events.clone();
        let short = id.chars().take(8).collect::<String>();
        {
            let ice_id = short.clone();
            pc.on_ice_connection_state_change(Box::new(move |state| {
                eprintln!("Viewer {ice_id}: ICE {state}");
                Box::pin(async {})
            }));
            let pair_id = short.clone();
            pc.sctp().transport().ice_transport().on_selected_candidate_pair_change(Box::new(move |pair| {
                eprintln!("Viewer {pair_id}: route {pair}");
                Box::pin(async {})
            }));
        }
        let log_id = short.clone();
        pc.on_peer_connection_state_change(Box::new(move |state| {
            let (events, id) = (events.clone(), id.clone());
            eprintln!("Viewer {log_id}: connection {state}");
            // (a short "disconnected" keeps the video going: it usually comes back by itself)
            match state {
                RTCPeerConnectionState::Connected => ready.store(true, Ordering::Relaxed),
                RTCPeerConnectionState::Failed | RTCPeerConnectionState::Closed => {
                    ready.store(false, Ordering::Relaxed)
                }
                _ => {}
            }
            Box::pin(async move {
                let state = match state {
                    RTCPeerConnectionState::Connected => "connected",
                    RTCPeerConnectionState::Failed => "failed",
                    RTCPeerConnectionState::Closed => "closed",
                    _ => return,
                };
                let _ = events.send(Event::State { peer: id, state }).await;
            })
        }));

        // A viewer that lost a picture (PLI/FIR) recovers at the next keyframe, which the
        // encoder makes every second by the clock. Nothing is resent or restarted for it:
        // re-sending a burst of cached frames on every loss report flooded Wi-Fi viewers
        // until the connection died (Chromebook test, 2026-11-28).
        let mut tasks = Vec::new();
        let bitrate_cap = Arc::new(AtomicU32::new(0));
        let report_cap = Arc::clone(&bitrate_cap);
        let video_peer = short.clone();
        let mut updates = self.cursor.clone();
        let cursor_sender = Arc::clone(&cursor);
        tasks.push(tokio::spawn(async move {
            let mut shape_sent = None;
            while updates.changed().await.is_ok() {
                let packet = updates.borrow_and_update().clone();
                let Some(packet) = packet else { continue; };
                if cursor_sender.ready_state() != RTCDataChannelState::Open || cursor_sender.buffered_amount().await > 8192 {
                    continue;
                }
                // Retry the image occasionally because this channel has no
                // retransmits. Position packets do not carry a copy of it.
                if let Some(shape) = packet.shape
                    && shape_sent.is_none_or(|(id, at): (u32, std::time::Instant)| {
                        id != packet.shape_id || at.elapsed() >= Duration::from_secs(2)
                    })
                    && cursor_sender.send_text(shape.as_str()).await.is_ok()
                {
                    shape_sent = Some((packet.shape_id, std::time::Instant::now()));
                }
                let _ = cursor_sender.send_text(packet.state).await;
            }
        }));
        tasks.push(tokio::spawn(async move {
            // What the viewer reports back, summed up in the log every 5 s.
            use webrtc::rtcp::receiver_report::ReceiverReport;
            use webrtc::rtcp::payload_feedbacks::picture_loss_indication::PictureLossIndication;
            use webrtc::rtcp::payload_feedbacks::receiver_estimated_maximum_bitrate::ReceiverEstimatedMaximumBitrate;
            use webrtc::rtcp::transport_feedbacks::transport_layer_nack::TransportLayerNack;
            let mut buf = [0; 2048];
            let (mut nacks, mut plis, mut reports) = (0_u32, 0_u32, 0_u32);
            let (mut lost_pct, mut total_lost, mut jitter_ms) = (0_f64, 0_u32, 0_f64);
            let mut since = std::time::Instant::now();
            let mut quiet_since = std::time::Instant::now();
            let mut bandwidth = Bandwidth::new(if limits.relay_only {
                limits.kbps.min(RELAY_VIDEO_KBPS)
            } else {
                limits.kbps
            });
            while let Ok((packets, _)) = video_sender.read(&mut buf).await {
                quiet_since = std::time::Instant::now();
                for p in &packets {
                    let any = p.as_any();
                    if let Some(rr) = any.downcast_ref::<ReceiverReport>() {
                        for r in &rr.reports {
                            reports += 1;
                            lost_pct = r.fraction_lost as f64 * 100.0 / 256.0;
                            total_lost = r.total_lost;
                            jitter_ms = r.jitter as f64 / 90.0;
                        }
                    } else if let Some(n) = any.downcast_ref::<TransportLayerNack>() {
                        nacks += n.nacks.len() as u32;
                    } else if any.is::<PictureLossIndication>() {
                        plis += 1;
                    } else if let Some(remb) = any.downcast_ref::<ReceiverEstimatedMaximumBitrate>() {
                        if let Some(cap) = bandwidth.observe(remb.bitrate, std::time::Instant::now()) {
                            report_cap.store(cap, Ordering::Relaxed);
                            eprintln!("Viewer {short}: REMB video cap {cap} kbps");
                        }
                    }
                }
                if since.elapsed() >= Duration::from_secs(5) {
                    eprintln!(
                        "Viewer {short}: reports {reports}, loss {lost_pct:.1}% (total {total_lost}), jitter {jitter_ms:.0} ms, NACKs {nacks}, picture-loss {plis}"
                    );
                    (nacks, plis, reports) = (0, 0, 0);
                    since = std::time::Instant::now();
                }
            }
            eprintln!("Viewer {short}: reports stopped ({:.0} s after the last one)", quiet_since.elapsed().as_secs_f64());
        }));

        let mut incoming = self.video.subscribe();
        let live = Arc::clone(&connected);
        tasks.push(tokio::spawn(async move {
            let mut out = VideoOut::new();
            let mut wait_for_idr = true;
            let mut epoch = None;
            let fits = |p: &EncodedVideo| {
                !(p.fps > limits.fps
                    || p.kbps > limits.kbps
                    || (limits.relay_only && (p.fps > 30 || p.kbps > RELAY_VIDEO_KBPS)))
            };
            loop {
                match incoming.recv().await {
                    Ok(packet) => {
                        if !fits(&packet) || !live.load(Ordering::Relaxed) {
                            wait_for_idr = true;
                            continue;
                        }
                        if epoch != Some(packet.epoch) {
                            wait_for_idr = true;
                        }
                        epoch = Some(packet.epoch);
                        if packet.at.elapsed() > Duration::from_millis(100) {
                            wait_for_idr = true;
                            continue;
                        }
                        if wait_for_idr && !packet.keyframe {
                            continue;
                        }
                        wait_for_idr = false;
                        out.send(&video, &packet, &video_peer).await;
                    }
                    // (fell behind: pick up again at the next keyframe)
                    Err(broadcast::error::RecvError::Lagged(_)) => wait_for_idr = true,
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
        }));
        if let Some((audio, sender)) = audio {
            tasks.push(tokio::spawn(async move {
                let mut buf = [0; 2048];
                while sender.read(&mut buf).await.is_ok() {}
            }));
            let mut incoming = self.audio.subscribe();
            tasks.push(tokio::spawn(async move {
                let mut audio_errors = 0_u32;
                loop {
                    match incoming.recv().await {
                        Ok(data) if connected.load(Ordering::Relaxed) => {
                            if let Err(error) = audio
                                .write_sample(&Sample {
                                    data,
                                    duration: Duration::from_millis(10),
                                    ..Default::default()
                                })
                                .await
                            {
                                audio_errors += 1;
                                if audio_errors <= 5 || audio_errors % 1000 == 0 {
                                    eprintln!("Audio send failed ({audio_errors}): {error}");
                                }
                            }
                        }
                        Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => {}
                        Err(broadcast::error::RecvError::Closed) => break,
                    }
                }
            }));
        }
        Ok(Peer {
            pc,
            input,
            keys,
            cursor,
            bitrate_cap,
            limits,
            tasks,
        })
    }

    fn bind_input(&self, channel: &RTCDataChannel, id: String, kind: Channel) {
        let events = self.events.clone();
        channel.on_message(Box::new(move |message| {
            let (events, id) = (events.clone(), id.clone());
            Box::pin(async move {
                if !message.is_string || message.data.len() > 16_384 {
                    return;
                }
                let Ok(data) = std::str::from_utf8(&message.data) else {
                    return;
                };
                let event = Event::Input {
                    peer: id,
                    channel: kind,
                    data: data.to_owned(),
                    received_us: std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
                        .ok().and_then(|d| u64::try_from(d.as_micros()).ok()),
                };
                match kind {
                    Channel::Input | Channel::Keys => {
                        let _ = events.send(event).await;
                    }
                    Channel::Cursor => {
                        let _ = events.try_send(event);
                    }
                }
            })
        }));
    }
}

impl Peer {
    pub fn capture_limits(&self) -> PeerLimits {
        let cap = self.bitrate_cap.load(Ordering::Relaxed);
        PeerLimits { kbps: if cap == 0 { self.limits.kbps } else { cap }, ..self.limits }
    }
    pub async fn offer(&self) -> Result<String> {
        let mut complete = self.pc.gathering_complete_promise().await;
        let offer = self.pc.create_offer(None).await?;
        self.pc.set_local_description(offer).await?;
        tokio::time::timeout(Duration::from_secs(18), complete.recv())
            .await
            .context("ICE gathering timed out")?;
        let result = self
            .pc
            .local_description()
            .await
            .context("Missing local SDP")?
            .sdp;
        if self.limits.relay_only
            && !result
                .lines()
                .any(|line| line.starts_with("a=candidate:") && line.contains(" typ relay"))
        {
            bail!("TURN did not provide a relay candidate");
        }
        Ok(result)
    }

    pub async fn answer(&self, sdp: String) -> Result<()> {
        self.pc
            .set_remote_description(RTCSessionDescription::answer(sdp)?)
            .await?;
        Ok(())
    }

    pub async fn send(&self, channel: Channel, data: String) -> Result<()> {
        let dc = match channel {
            Channel::Input => &self.input,
            Channel::Keys => self.keys.as_ref().context("Keyboard channel unavailable")?,
            Channel::Cursor => &self.cursor,
        };
        dc.send_text(data).await?;
        Ok(())
    }

    pub async fn close(self) {
        for task in self.tasks {
            task.abort();
        }
        let _ = self.pc.close().await;
    }

    pub fn finished(&self) -> bool {
        matches!(
            self.pc.connection_state(),
            RTCPeerConnectionState::Failed | RTCPeerConnectionState::Closed
        )
    }

    pub async fn rtt_ms(&self) -> Option<f64> {
        use webrtc::stats::StatsReportType;
        let stats = tokio::time::timeout(Duration::from_millis(150), self.pc.get_stats())
            .await
            .ok()?;
        stats.reports.values().find_map(|report| match report {
            StatsReportType::CandidatePair(pair)
                if pair.nominated
                    && pair.current_round_trip_time.is_finite()
                    && pair.current_round_trip_time > 0.0 =>
            {
                Some(pair.current_round_trip_time * 1000.0)
            }
            _ => None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn sustained_remb_reduces_rate_with_a_restart_cooldown() {
        let mut rate = Bandwidth::new(12_000);
        let start = Instant::now();
        let at = |seconds| start + Duration::from_secs(seconds);
        assert_eq!(rate.observe(6_000_000.0, at(0)), None);
        assert_eq!(rate.observe(6_000_000.0, at(1)), None);
        assert_eq!(rate.observe(6_000_000.0, at(3)), Some(5_400));
        assert_eq!(rate.observe(2_000_000.0, at(4)), None);
        assert_eq!(rate.observe(2_000_000.0, at(6)), None);
        assert_eq!(rate.observe(2_000_000.0, at(9)), None);
        // Back up: one step straight to the full rate, after 45 s of headroom and 60 s since the drop.
        assert_eq!(rate.observe(15_000_000.0, at(30)), None);
        assert_eq!(rate.observe(15_000_000.0, at(35)), None);
        assert_eq!(rate.observe(15_000_000.0, at(41)), None);
        assert_eq!(rate.observe(15_000_000.0, at(75)), Some(12_000));
        // A drop within 2 min of that step up doubles the wait before the next one (90 s).
        assert_eq!(rate.observe(5_000_000.0, at(110)), None);
        assert_eq!(rate.observe(5_000_000.0, at(111)), None);
        assert_eq!(rate.observe(5_000_000.0, at(113)), Some(4_500));
        assert_eq!(rate.observe(15_000_000.0, at(200)), None);
        assert_eq!(rate.observe(15_000_000.0, at(201)), None);
        assert_eq!(rate.observe(15_000_000.0, at(260)), None);
        assert_eq!(rate.observe(15_000_000.0, at(290)), Some(12_000));
    }
}
