use super::{
    Backend, Context, Duration, Path, Process, Result, Stdio, bail, bounded, command, thread,
};
use crate::packets::opus_packets;
use crate::wire::Monitor;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SizedSample, Stream, StreamConfig};
use std::io::Write;
use std::os::windows::io::AsRawHandle;
use std::process::Child;
use std::time::Instant;
use windows::Win32::Foundation::{CloseHandle, HANDLE, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{
    EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFOEXW,
};
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
    SetInformationJobObject,
};
use windows::core::BOOL;

pub(super) struct ChildJob(HANDLE);

impl ChildJob {
    pub(super) fn attach(child: &Child) -> Result<Self> {
        let job = Self(unsafe { CreateJobObjectW(None, windows::core::PCWSTR::null()) }?);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        unsafe {
            SetInformationJobObject(
                job.0,
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of_val(&limits) as u32,
            )?;
            AssignProcessToJobObject(job.0, HANDLE(child.as_raw_handle()))?;
        }
        Ok(job)
    }
}

impl Drop for ChildJob {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

pub fn monitors() -> Vec<Monitor> {
    unsafe extern "system" fn visit(handle: HMONITOR, _: HDC, _: *mut RECT, param: LPARAM) -> BOOL {
        let list = unsafe { &mut *(param.0 as *mut Vec<Monitor>) };
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if unsafe { GetMonitorInfoW(handle, &mut info.monitorInfo) }.as_bool() {
            let r = info.monitorInfo.rcMonitor;
            let len = info
                .szDevice
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(info.szDevice.len());
            list.push(Monitor {
                index: 0,
                name: String::from_utf16_lossy(&info.szDevice[..len]),
                width: (r.right - r.left).max(0) as u32,
                height: (r.bottom - r.top).max(0) as u32,
                primary: info.monitorInfo.dwFlags & 1 != 0,
                handle: handle.0 as usize,
                left: r.left,
                top: r.top,
            });
        }
        BOOL(1)
    }
    let mut list: Vec<Monitor> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(
            None,
            None,
            Some(visit),
            LPARAM(&mut list as *mut Vec<Monitor> as isize),
        );
    }
    list.sort_by_key(|m| (!m.primary, m.left, m.top));
    for (index, monitor) in list.iter_mut().enumerate() {
        monitor.index = index;
    }
    list
}

impl Backend {
    pub fn start_audio(&self, send: impl Fn(Vec<u8>) + Send + 'static) -> Result<Audio> {
        Audio::start(&self.ffmpeg, send)
    }
}

pub struct Audio {
    stream: Stream,
    process: Process,
}

impl Audio {
    fn start(ffmpeg: &Path, send: impl Fn(Vec<u8>) + Send + 'static) -> Result<Self> {
        // In cpal's WASAPI backend an input stream on the render endpoint enables loopback.
        let device = cpal::default_host()
            .default_output_device()
            .context("No default audio output")?;
        let supported = device.default_output_config()?;
        let format = supported.sample_format();
        let config: StreamConfig = supported.into();
        let (tx, rx) = bounded::<Vec<u8>>(4);
        let stream = match format {
            cpal::SampleFormat::F32 => loopback::<f32>(&device, &config, tx)?,
            cpal::SampleFormat::I16 => loopback::<i16>(&device, &config, tx)?,
            cpal::SampleFormat::I32 => loopback::<i32>(&device, &config, tx)?,
            cpal::SampleFormat::U16 => loopback::<u16>(&device, &config, tx)?,
            _ => bail!("Unsupported WASAPI loopback sample format: {format:?}"),
        };
        // FFmpeg's raw-audio reader waits for about a tenth of a second of sound (85 ms at
        // 48 kHz) before it passes any on: measured 92 ms of extra delay on average. Told the rate
        // is ten times lower, it fills that piece ten times faster (about 5 ms of real sound);
        // asetrate then puts the real rate back without touching the samples (pitch and speed are
        // unchanged). Measured 31 ms from audio in to Opus packet out, down from 92.
        let rate = config.sample_rate.0;
        let read_rate = if rate % 10 == 0 { rate / 10 } else { rate };
        let restore = format!("asetrate={rate}");
        let child = command(ffmpeg)
            .args([
                "-hide_banner",
                "-nostdin",
                "-loglevel",
                "error",
                "-f",
                "f32le",
                "-ar",
                &read_rate.to_string(),
                "-ac",
                &config.channels.to_string(),
                "-i",
                "pipe:0",
                "-vn",
                "-af",
                &restore,
                "-c:a",
                "libopus",
                "-application",
                "lowdelay",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-b:a",
                "96k",
                "-frame_duration",
                "10",
                "-page_duration",
                "10000",
                "-flush_packets",
                "1",
                "-f",
                "ogg",
                "pipe:1",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let mut process = Process::new(child);
        process.log_errors();
        let mut input = process
            .child
            .stdin
            .take()
            .context("Missing Opus encoder stdin")?;
        let output = process
            .child
            .stdout
            .take()
            .context("Missing Opus encoder stdout")?;
        process.readers.push(thread::spawn(move || {
            let bytes_per_period =
                (config.sample_rate.0 as usize / 100).max(1) * config.channels as usize * 4;
            let mut silence = vec![0_u8; bytes_per_period];
            let mut next = Instant::now() + Duration::from_millis(10);
            // Silence only fills a real gap (Windows sends nothing while nothing plays). Sound that
            // is merely a few ms late used to get 10 ms of silence put in front of it as well, and
            // every time that happened the stream ran 10 ms further behind.
            let grace = Duration::from_millis(25);
            loop {
                match rx.recv_timeout((next + grace).saturating_duration_since(Instant::now())) {
                    Ok(data) => {
                        if input.write_all(&data).is_err() {
                            break;
                        }
                        let frames = data.len() / (config.channels as usize * 4);
                        let duration =
                            Duration::from_secs_f64(frames as f64 / config.sample_rate.0 as f64);
                        next = next.max(Instant::now()) + duration;
                    }
                    Err(crossbeam_channel::RecvTimeoutError::Timeout) => {
                        // (silence up to now, in 10 ms pieces, so the audio still keeps time)
                        let behind = Instant::now().saturating_duration_since(next);
                        let pieces = 1 + (behind.as_millis() / 10) as u32;
                        let mut failed = false;
                        for _ in 0..pieces {
                            if input.write_all(&silence).is_err() { failed = true; break; }
                        }
                        if failed { break; }
                        next += Duration::from_millis(10) * pieces;
                    }
                    Err(crossbeam_channel::RecvTimeoutError::Disconnected) => break,
                }
            }
            silence.clear();
        }));
        process.readers.push(thread::spawn(move || {
            if let Err(err) = opus_packets(output, send) {
                eprintln!("Opus stream ended: {err}");
            }
        }));
        stream.play()?;
        Ok(Self { stream, process })
    }
}

impl Drop for Audio {
    fn drop(&mut self) {
        let _ = self.stream.pause();
        let _ = self.process.child.kill();
    }
}

fn loopback<T>(
    device: &cpal::Device,
    config: &StreamConfig,
    tx: crossbeam_channel::Sender<Vec<u8>>,
) -> Result<Stream>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    Ok(device.build_input_stream(
        config,
        move |data: &[T], _| {
            if !tx.is_full() {
                let bytes = data
                    .iter()
                    .flat_map(|sample| sample.to_sample::<f32>().to_le_bytes())
                    .collect();
                let _ = tx.try_send(bytes);
            }
        },
        |error| eprintln!("WASAPI loopback: {error}"),
        None,
    )?)
}
