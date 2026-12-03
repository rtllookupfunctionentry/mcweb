use std::ffi::OsStr;
use std::io::{BufRead, BufReader};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use anyhow::{Context, Result, bail};
use crossbeam_channel::bounded;

use crate::packets::{VideoFrame, flv_h264};
use crate::wire::{Monitor, Profile};

#[cfg(feature = "desktop")]
mod desktop;
#[cfg(feature = "desktop")]
mod nudge;
#[cfg(feature = "desktop")]
mod mic;
#[cfg(feature = "desktop")]
pub use desktop::{Audio, monitors};
#[cfg(feature = "desktop")]
pub use mic::spawn_mic;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Encoder {
    Mf,
    Nvenc,
    Amf,
    Qsv,
    Software,
}

impl Encoder {
    fn ffmpeg(self) -> &'static str {
        match self {
            Self::Mf => "h264_mf",
            Self::Nvenc => "h264_nvenc",
            Self::Amf => "h264_amf",
            Self::Qsv => "h264_qsv",
            Self::Software => "libx264",
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Mf => "mf",
            Self::Nvenc => "nvenc",
            Self::Amf => "amf",
            Self::Qsv => "qsv",
            Self::Software => "software",
        }
    }

    /// H.264 profile name as each FFmpeg wrapper spells it. h264_mf has no
    /// profile option (FFmpeg 9 rejects "baseline"), AMF calls it
    /// "constrained_baseline".
    fn profile(self) -> Option<&'static str> {
        match self {
            Self::Mf => None,
            Self::Amf => Some("constrained_baseline"),
            Self::Nvenc | Self::Qsv | Self::Software => Some("baseline"),
        }
    }

    /// Encoders that take a BGRA D3D11 texture straight from WGC and do the
    /// colour conversion on the GPU themselves, so no scale_d3d11 step.
    fn takes_d3d11_bgra(self) -> bool {
        matches!(self, Self::Nvenc | Self::Amf)
    }

    fn options(self) -> &'static [&'static str] {
        match self {
            Self::Mf => &[
                "-hw_encoding",
                "1",
                "-scenario",
                "display_remoting",
                "-rate_control",
                "cbr",
            ],
            Self::Nvenc => &[
                "-preset",
                "p2",
                "-tune",
                "ull",
                // Quality-targeted VBR under the same cap, not CBR: moving content gets the
                // same bits as before, but a still screen drops from the full cap to ~0.75
                // Mbps (1080p, cap 5.5 Mbps; PSNR 55 dB, measured 2026-12-01). Saves TURN.
                // (-b:v 0 here overrides the -b:v pushed earlier; -maxrate stays the cap.)
                "-rc",
                "vbr",
                "-cq",
                "19",
                "-b:v",
                "0",
                "-zerolatency",
                "1",
                // Without this NVENC holds frames back. WGC only sends a frame
                // when the screen changes, so on an idle desktop the first
                // keyframe never came out and WGC was given up on.
                "-delay",
                "0",
                "-rc-lookahead",
                "0",
                "-forced-idr",
                "1",
            ],
            Self::Amf => &[
                "-usage",
                "ultralowlatency",
                "-quality",
                "speed",
                "-rc",
                "cbr",
                "-forced_idr",
                "1",
            ],
            Self::Qsv => &[
                "-preset",
                "veryfast",
                "-low_delay_brc",
                "1",
                "-async_depth",
                "1",
                "-forced_idr",
                "1",
            ],
            Self::Software => &[
                "-preset",
                "ultrafast",
                "-tune",
                "zerolatency",
                "-threads",
                "2",
                "-forced-idr",
                "1",
            ],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Capture {
    Wgc,
    Duplication,
    Gdi,
    TestPattern,
}

#[derive(Clone, Copy, Debug)]
struct Candidate(Capture, Encoder);

pub struct Backend {
    ffmpeg: PathBuf,
    encoders: Vec<Encoder>,
    has_wgc: bool,
    has_duplication: bool,
    worked: std::sync::Mutex<Option<Candidate>>,
}

impl Backend {
    pub fn discover() -> Result<Self> {
        let adjacent = std::env::current_exe()?.with_file_name("ffmpeg.exe");
        let ffmpeg = std::env::var_os("LAUNCHER_CAPTURE_FFMPEG")
            .map(PathBuf::from)
            .or_else(|| adjacent.is_file().then_some(adjacent))
            .or_else(|| {
                let root = PathBuf::from(std::env::var_os("ChocolateyInstall")?);
                let binary = root.join("lib/ffmpeg/tools/ffmpeg/bin/ffmpeg.exe");
                binary.is_file().then_some(binary)
            })
            .unwrap_or_else(|| PathBuf::from("ffmpeg.exe"));
        let version = command(&ffmpeg)
            .arg("-version")
            .output()
            .context("FFmpeg is missing; put ffmpeg.exe beside stream-capture.exe or on PATH")?;
        if !version.status.success() {
            bail!("FFmpeg did not start successfully");
        }
        let encoders = listing(&ffmpeg, "-encoders")?;
        let filters = listing(&ffmpeg, "-filters")?;
        let hardware_scale = filters.contains("scale_d3d11");
        // Vendor encoders first: on hybrid laptops MF can land on the iGPU.
        let encoders = [
            Encoder::Nvenc,
            Encoder::Amf,
            Encoder::Qsv,
            Encoder::Mf,
            Encoder::Software,
        ]
        .into_iter()
        .filter(|kind| encoders.contains(kind.ffmpeg()))
        .collect();
        Ok(Self {
            ffmpeg,
            encoders,
            has_wgc: hardware_scale && filters.contains("gfxcapture"),
            has_duplication: hardware_scale && filters.contains("ddagrab"),
            worked: std::sync::Mutex::new(None),
        })
    }

    pub fn ffmpeg(&self) -> &Path {
        &self.ffmpeg
    }

    pub fn encoder_names(&self) -> Vec<String> {
        self.encoders
            .iter()
            .map(|kind| kind.name().into())
            .collect()
    }

    fn candidates(&self, single_monitor: bool, test: bool) -> Vec<Candidate> {
        if test {
            return vec![Candidate(Capture::TestPattern, Encoder::Software)];
        }
        let sources = [
            self.has_wgc.then_some(Capture::Wgc),
            (self.has_duplication && single_monitor).then_some(Capture::Duplication),
            Some(Capture::Gdi),
        ];
        let mut result = Vec::new();
        for capture in sources.into_iter().flatten() {
            result.extend(
                self.encoders
                    .iter()
                    .copied()
                    .filter(|e| *e != Encoder::Software)
                    .map(|encoder| Candidate(capture, encoder)),
            );
        }
        if self.encoders.contains(&Encoder::Software) {
            result.extend(
                sources
                    .into_iter()
                    .flatten()
                    .map(|capture| Candidate(capture, Encoder::Software)),
            );
        }
        result
    }

    pub fn start_video(
        &self,
        profile: Profile,
        monitor: &Monitor,
        single_monitor: bool,
        test: bool,
        send: Arc<dyn Fn(VideoFrame) + Send + Sync>,
    ) -> Result<Video> {
        let mut reason = "No H.264 encoders listed".into();
        let mut candidates = self.candidates(single_monitor, test);
        // (the path that worked last time first: the others can cost seconds each)
        let worked = *self.worked.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(i) = worked.and_then(|w| candidates.iter().position(|c| c.0 == w.0 && c.1 == w.1)) {
            let first = candidates.remove(i);
            candidates.insert(0, first);
        }
        for candidate in candidates {
            let args = video_args(profile, monitor, candidate);
            let nudge_at = (candidate.0 == Capture::Wgc).then_some((monitor.left, monitor.top));
            match Video::start(&self.ffmpeg, &args, nudge_at, Arc::clone(&send)) {
                Ok(video) => {
                    eprintln!(
                        "Capture started: {:?} / {}",
                        candidate.0,
                        candidate.1.name()
                    );
                    *self.worked.lock().unwrap_or_else(|e| e.into_inner()) = Some(candidate);
                    return Ok(video);
                }
                Err(err) => {
                    reason = format!("{:?} / {}: {err:#}", candidate.0, candidate.1.name());
                    eprintln!("{reason}");
                }
            }
        }
        bail!("No capture path started ({reason})")
    }
}

fn command(bin: &Path) -> Command {
    let mut command = Command::new(bin);
    command.creation_flags(0x08000000);
    command
}

fn listing(bin: &Path, flag: &str) -> Result<String> {
    let out = command(bin).args(["-hide_banner", flag]).output()?;
    if !out.status.success() {
        bail!("FFmpeg capability listing failed: {flag}");
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn push(args: &mut Vec<String>, items: impl IntoIterator<Item = impl AsRef<OsStr>>) {
    args.extend(
        items
            .into_iter()
            .map(|x| x.as_ref().to_string_lossy().into_owned()),
    );
}

fn video_args(p: Profile, m: &Monitor, Candidate(capture, enc): Candidate) -> Vec<String> {
    let mut a = Vec::new();
    push(
        &mut a,
        [
            "-hide_banner",
            "-nostdin",
            "-loglevel",
            "error",
            "-filter_threads",
            "1",
        ],
    );
    let size = format!("{}x{}", p.width, p.height);
    let fps = p.fps.to_string();
    let gpu_filter = format!(
        "scale_d3d11={}:{}:nv12{}",
        p.width,
        p.height,
        match enc {
            Encoder::Qsv => ",hwmap=derive_device=qsv,format=qsv",
            Encoder::Software => ",hwdownload,format=nv12",
            _ => "",
        }
    );
    match capture {
        Capture::Wgc => {
            push(
                &mut a,
                [
                    "-f",
                    "lavfi",
                    "-i",
                    &format!(
                        "gfxcapture=hmonitor={}:width={}:height={}:resize_mode=scale_aspect:max_framerate={}:display_border=0:capture_cursor={}",
                        m.handle, p.width, p.height, p.fps, u8::from(!p.client_cursor)
                    ),
                ],
            );
            // WGC already resized; scale_d3d11 fails on WGC frames with
            // FFmpeg 9 ("Could not create the texture 80070057").
            if !enc.takes_d3d11_bgra() {
                push(&mut a, ["-vf", &gpu_filter]);
            }
        }
        Capture::Duplication => push(
            &mut a,
            [
                "-f",
                "lavfi",
                "-i",
                &format!("ddagrab=output_idx=0:framerate={fps}:draw_mouse={}", u8::from(!p.client_cursor)),
                "-vf",
                &gpu_filter,
            ],
        ),
        Capture::Gdi => push(
            &mut a,
            [
                "-f",
                "gdigrab",
                "-draw_mouse",
                if p.client_cursor { "0" } else { "1" },
                "-framerate",
                &fps,
                "-offset_x",
                &m.left.to_string(),
                "-offset_y",
                &m.top.to_string(),
                "-video_size",
                &format!("{}x{}", m.width, m.height),
                "-i",
                "desktop",
                "-vf",
                &format!(
                    "scale={}:{}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad={}:{}:(ow-iw)/2:(oh-ih)/2,format=nv12",
                    p.width, p.height, p.width, p.height
                ),
            ],
        ),
        Capture::TestPattern => push(
            &mut a,
            [
                "-re",
                "-f",
                "lavfi",
                "-i",
                &format!("testsrc2=size={size}:rate={fps}"),
            ],
        ),
    }
    let bitrate = format!("{}k", p.kbps);
    let frame_budget = format!("{}k", (p.kbps / p.fps).max(1));
    let gop = (p.fps * 2).to_string();
    push(
        &mut a,
        [
            "-an",
            "-c:v",
            enc.ffmpeg(),
        ],
    );
    if let Some(profile) = enc.profile() {
        push(&mut a, ["-profile:v", profile]);
    }
    push(
        &mut a,
        [
            "-flags",
            "+low_delay",
            "-bf",
            "0",
            "-b:v",
            &bitrate,
            "-maxrate",
            &bitrate,
            "-bufsize",
            &frame_budget,
            // A keyframe every second by the clock, not every N frames: screen capture
            // only sends frames when something changes, and a viewer that lost a
            // packet or fell behind recovers at the next one without restarting
            // the encoder.
            "-g",
            &gop,
            "-force_key_frames",
            "expr:gte(t,n_forced*1)",
        ],
    );
    push(&mut a, enc.options());
    push(
        &mut a,
        [
            "-fps_mode",
            "passthrough",
            "-flush_packets",
            "1",
            "-f",
            "flv",
            "-flvflags",
            "no_duration_filesize",
            "pipe:1",
        ],
    );
    a
}

struct Process {
    child: Child,
    #[cfg(feature = "desktop")]
    job: Option<desktop::ChildJob>,
    readers: Vec<thread::JoinHandle<()>>,
}

impl Process {
    fn new(child: Child) -> Self {
        Self {
            #[cfg(feature = "desktop")]
            job: desktop::ChildJob::attach(&child)
                .map_err(|err| eprintln!("FFmpeg process tracking: {err}"))
                .ok(),
            child,
            readers: Vec::new(),
        }
    }
    fn log_errors(&mut self) {
        if let Some(stderr) = self.child.stderr.take() {
            self.readers.push(thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    eprintln!("FFmpeg: {line}");
                }
            }));
        }
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        #[cfg(feature = "desktop")]
        drop(self.job.take());
        let _ = self.child.kill();
        let _ = self.child.wait();
        for reader in self.readers.drain(..) {
            let _ = reader.join();
        }
    }
}

pub struct Video {
    process: Option<Process>,
    /// The admin-prompt helper's capture (no FFmpeg of our own): the reader, and its stop.
    pipe: Option<(thread::JoinHandle<()>, Arc<std::sync::atomic::AtomicBool>)>,
    #[cfg(feature = "desktop")]
    _nudge: Option<nudge::Nudge>,
}

impl Drop for Video {
    fn drop(&mut self) {
        if let Some((_, stop)) = &self.pipe { stop.store(true, std::sync::atomic::Ordering::Relaxed); }
    }
}

/// Reads until told to stop (the helper keeps sending frames, so a read never waits long).
struct Stoppable<R> { inner: R, stop: Arc<std::sync::atomic::AtomicBool> }
impl<R: std::io::Read> std::io::Read for Stoppable<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.stop.load(std::sync::atomic::Ordering::Relaxed) {
            return Err(std::io::Error::other("stopped"));
        }
        self.inner.read(buf)
    }
}

/// The pipe of the admin-prompt helper (the Launcher Streaming app's secure.rs).
pub const SECURE_PIPE: &str = r"\\.\pipe\LauncherStreamingSecure";

impl Backend {
    /// The screen while an admin prompt or the lock screen is up, captured by the helper
    /// service (no normal program can see that desktop). Fails when it isn't installed.
    pub fn start_secure(&self, profile: Profile, monitor: &Monitor, send: Arc<dyn Fn(VideoFrame) + Send + Sync>) -> Result<Video> {
        use std::io::Write;
        let mut pipe = std::fs::OpenOptions::new().read(true).write(true).open(SECURE_PIPE)
            .context("The admin-prompt helper isn't installed")?;
        let request = serde_json::json!({
            "t": "video", "w": profile.width, "h": profile.height, "fps": profile.fps.min(20),
            "kbps": profile.kbps.min(4000), "x": monitor.left, "y": monitor.top, "mw": monitor.width, "mh": monitor.height,
        });
        writeln!(pipe, "{request}")?;
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (ready, online) = bounded(1);
        let reading = Stoppable { inner: pipe, stop: Arc::clone(&stop) };
        let reader = thread::spawn(move || {
            let mut started = false;
            if let Err(err) = flv_h264(BufReader::new(reading), |frame| {
                if !started {
                    if !frame.keyframe { return; }
                    let _ = ready.try_send(());
                    started = true;
                }
                send(frame);
            }) {
                eprintln!("Admin-prompt capture ended: {err}");
            }
        });
        let video = Video { process: None, pipe: Some((reader, stop)), #[cfg(feature = "desktop")] _nudge: None };
        online.recv_timeout(Duration::from_secs(6)).context("No picture from the admin-prompt helper")?;
        eprintln!("Capture started: admin-prompt helper");
        Ok(video)
    }
}

/// True while an admin prompt, the lock screen or another secure desktop has the input:
/// a normal program can't open that desktop.
#[cfg(feature = "desktop")]
pub fn secure_desktop_active() -> bool {
    use windows::Win32::System::StationsAndDesktops::{CloseDesktop, DESKTOP_ACCESS_FLAGS, DESKTOP_CONTROL_FLAGS, OpenInputDesktop};
    // (DESKTOP_READOBJECTS)
    match unsafe { OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_ACCESS_FLAGS(0x0001)) } {
        Ok(desk) => { unsafe { let _ = CloseDesktop(desk); } false }
        Err(_) => true,
    }
}

impl Video {
    fn start(
        ffmpeg: &Path,
        args: &[String],
        nudge_at: Option<(i32, i32)>,
        send: Arc<dyn Fn(VideoFrame) + Send + Sync>,
    ) -> Result<Self> {
        let frames = Arc::new(std::sync::atomic::AtomicU64::new(0));
        let child = command(ffmpeg)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let mut process = Process::new(child);
        process.log_errors();
        let out = process
            .child
            .stdout
            .take()
            .context("Missing encoder stdout")?;
        let (ready, online) = bounded(1);
        let seen = Arc::clone(&frames);
        process.readers.push(thread::spawn(move || {
            let mut started = false;
            if let Err(err) = flv_h264(BufReader::new(out), |frame| {
                seen.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                if !started {
                    if !frame.keyframe {
                        return;
                    }
                    let _ = ready.try_send(());
                    started = true;
                }
                send(frame);
            }) {
                eprintln!("H.264 stream ended: {err}");
            }
        }));
        #[cfg(feature = "desktop")]
        let nudge = nudge_at.map(|(x, y)| nudge::Nudge::start(x, y, Arc::clone(&frames)));
        #[cfg(not(feature = "desktop"))]
        let _ = nudge_at;
        // A broken encoder exits within moments. One that's still running only has
        // nothing to show yet: screen capture sends its first frame when the screen
        // next changes, which on an idle desktop took up to ~5 s here.
        let mut waited = online.recv_timeout(Duration::from_secs(3));
        if waited.is_err() && matches!(process.child.try_wait(), Ok(None)) {
            waited = online.recv_timeout(Duration::from_secs(7));
        }
        waited.context("No H.264 keyframe from encoder")?;
        Ok(Self {
            process: Some(process),
            pipe: None,
            #[cfg(feature = "desktop")]
            _nudge: nudge,
        })
    }

    pub fn running(&mut self) -> bool {
        match (&mut self.process, &self.pipe) {
            (Some(p), _) => matches!(p.child.try_wait(), Ok(None)),
            (None, Some((reader, _))) => !reader.is_finished(),
            (None, None) => false,
        }
    }

    /// Whether this is the admin-prompt helper's capture.
    pub fn secure(&self) -> bool {
        self.pipe.is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gpu_path_keeps_textures_on_direct3d_and_software_uses_limited_threads() {
        let p = Profile::default();
        let m = Monitor {
            index: 0,
            name: "test".into(),
            width: 1920,
            height: 1080,
            primary: true,
            handle: 123,
            left: 0,
            top: 0,
        };
        let gpu = video_args(p, &m, Candidate(Capture::Wgc, Encoder::Mf));
        assert!(gpu.contains(&"scale_d3d11=1920:1080:nv12".into()));
        assert!(
            gpu.iter()
                .any(|s| s.starts_with("gfxcapture=hmonitor=123:"))
        );
        assert!(gpu.windows(2).any(|s| s == ["-bf", "0"]));
        assert!(!gpu.iter().any(|s| s == "-profile:v"));
        let nv = video_args(p, &m, Candidate(Capture::Wgc, Encoder::Nvenc));
        assert!(!nv.iter().any(|s| s.contains("scale_d3d11")));
        assert!(nv.windows(2).any(|s| s == ["-profile:v", "baseline"]));
        let amf = video_args(p, &m, Candidate(Capture::Wgc, Encoder::Amf));
        assert!(amf.windows(2).any(|s| s == ["-profile:v", "constrained_baseline"]));
        let cpu = video_args(p, &m, Candidate(Capture::Gdi, Encoder::Software));
        assert!(cpu.windows(2).any(|s| s == ["-threads", "2"]));
    }

    #[test]
    #[ignore = "requires local FFmpeg with libx264"]
    fn local_encoded_test_pattern_emits_a_keyframe_and_frames() -> Result<()> {
        let backend = Backend::discover()?;
        let m = Monitor {
            index: 0,
            name: "synthetic".into(),
            width: 128,
            height: 128,
            primary: true,
            handle: 0,
            left: 0,
            top: 0,
        };
        let p = Profile {
            width: 128,
            height: 128,
            kbps: 500,
            audio: false,
            ..Profile::default()
        };
        let (tx, rx) = bounded(8);
        let video = backend.start_video(
            p,
            &m,
            true,
            true,
            Arc::new(move |frame| {
                let _ = tx.try_send(frame);
            }),
        )?;
        assert!(rx.recv_timeout(Duration::from_secs(3))?.keyframe);
        assert!(!rx.recv_timeout(Duration::from_secs(3))?.keyframe);
        drop(video);
        Ok(())
    }
}
