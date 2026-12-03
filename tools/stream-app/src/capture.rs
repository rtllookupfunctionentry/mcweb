// Stage 2: graphics-card capture + hardware encoding in a separate process
// (native/, stream-capture.exe). It speaks WebRTC itself; the page still does the
// signaling over the launcher socket and decides who may control the PC.
//
// The app only carries JSON lines between the two: page -> sidecar stdin (only the
// commands the page needs, size-limited), sidecar stdout -> the page. When it can't
// start (no FFmpeg yet, no network on first run), the page gets {"t":"exit"} instead of
// "ready" and keeps using browser capture.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}, mpsc::Sender};
use std::time::{Duration, Instant};

use crate::input::Msg;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// SDP with every candidate is a few KB; the sidecar's own limit is larger.
const MAX_LINE: u64 = 256 * 1024;
const ALLOWED: [&str; 6] = ["configure", "start-peer", "answer", "send", "stop-peer", "keyframe"];

pub struct Sidecar {
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    child: Mutex<Child>,
    controls: Arc<Mutex<Controls>>,
    input: Sender<Msg>,
}

#[derive(Default)]
struct Controls {
    grants: HashMap<String, (bool, u64)>,
    active: Option<ActiveControl>,
}

struct ActiveControl {
    peer: String,
    last_keep: Instant,
    lease: Arc<AtomicBool>,
}

impl Controls {
    fn release(&mut self, input: &Sender<Msg>) {
        if let Some(active) = self.active.take() {
            active.lease.store(false, Ordering::Release);
            let _ = input.send(Msg::Events(vec![json!({"t": "release"})]));
        }
    }

    fn revoke(&mut self, peer: &str, input: &Sender<Msg>) {
        if self.active.as_ref().is_some_and(|active| active.peer == peer) {
            self.release(input);
        }
    }

    /// Returns whether the packet was handled here and any reliable reply.
    fn handle(&mut self, message: &Value, input: &Sender<Msg>) -> (bool, Option<&'static str>) {
        let (Some(peer), Some(data)) = (message["peer"].as_str(), message["data"].as_str()) else {
            return (false, None);
        };
        let keys = message["channel"] == "desktop-keys";
        let Some(&(allowed, last_sequence)) = self.grants.get(peer) else { return (keys, None); };
        if data == "request-control" || data.starts_with("viewer-stats:") || data.starts_with("viewer-bye:") {
            return (keys, None);
        }
        if !allowed || data.len() > 200 {
            return (true, None);
        }
        let Ok(event) = serde_json::from_str::<Value>(data) else { return (true, None); };
        let Some(t) = event["t"].as_str() else { return (true, None); };
        let fast = message["channel"] == "desktop-cursor";
        if !crate::input::valid_event(t, &event) || (fast && t != "move")
            || (keys && !matches!(t, "key" | "keep" | "release"))
        {
            return (true, None);
        }
        if self.active.as_ref().is_some_and(|active| active.last_keep.elapsed() >= Duration::from_secs(8)) {
            self.release(input);
        }
        if t == "keep" {
            if self.active.as_ref().is_some_and(|active| active.peer != peer) {
                return (true, Some("busy"));
            }
            let first = self.active.is_none();
            let active = self.active.get_or_insert_with(|| ActiveControl {
                peer: peer.to_owned(), last_keep: Instant::now(), lease: Arc::new(AtomicBool::new(true)),
            });
            active.last_keep = Instant::now();
            let reply = if event["v"] == 2 { "active-direct" } else { "active" };
            let _ = input.send(Msg::Events(vec![event]));
            return (true, first.then_some(reply));
        }
        let Some(active) = self.active.as_ref().filter(|active| active.peer == peer) else {
            return (true, None);
        };
        let sequence = event["seq"].as_u64().filter(|s| *s <= 9_007_199_254_740_991);
        if (fast && sequence.is_none()) || (t == "move" && sequence.is_some_and(|s| s <= last_sequence)) {
            return (true, None);
        }
        if let Some(s) = sequence {
            self.grants.insert(peer.to_owned(), (true, s.max(last_sequence)));
        }
        if t == "release" {
            self.release(input);
        } else {
            let _ = input.send(Msg::Direct {
                event,
                received_us: message["receivedUs"].as_u64(),
                queued: Instant::now(),
                lease: Arc::clone(&active.lease),
            });
        }
        (true, None)
    }
}

fn write_command(stdin: &Mutex<Option<ChildStdin>>, msg: &Value) {
    let Ok(mut line) = serde_json::to_string(msg) else { return };
    if line.len() as u64 > MAX_LINE { return; }
    line.push('\n');
    let mut guard = stdin.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(stdin) = guard.as_mut() {
        if stdin.write_all(line.as_bytes()).and_then(|_| stdin.flush()).is_err() { *guard = None; }
    }
}

// ---- %LOCALAPPDATA%\LauncherStreaming\capture.log: what happened, with times ----
static LOG: Mutex<Option<std::fs::File>> = Mutex::new(None);
static STARTED: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();

/// Starts a new section in the log (kept under ~2 MB; the previous one goes to capture.old.log).
pub fn open_log(dir: &Path) {
    let path = dir.join("capture.log");
    let _ = std::fs::create_dir_all(dir);
    if std::fs::metadata(&path).map(|m| m.len() > 2 * 1024 * 1024).unwrap_or(false) {
        let _ = std::fs::rename(&path, dir.join("capture.old.log"));
    }
    let file = std::fs::OpenOptions::new().create(true).append(true).open(&path).ok();
    *LOG.lock().unwrap_or_else(|e| e.into_inner()) = file;
    STARTED.get_or_init(std::time::Instant::now);
    let unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    log(&format!("==== app {} started (unix time {unix})", env!("CARGO_PKG_VERSION")));
}

pub fn log(line: &str) {
    let t = STARTED.get().map(|s| s.elapsed().as_secs_f64()).unwrap_or(0.0);
    if let Some(file) = LOG.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        let _ = writeln!(file, "[{t:9.3}] {}", line.chars().take(2000).collect::<String>());
    }
}

/// Everything from the sidecar except the chatty ones (input, stats, SDP bodies).
fn log_event(v: &Value) {
    match v.get("t").and_then(Value::as_str) {
        Some("input") => {}
        Some("stats") => {
            // (once every 10 s is enough to see the frame rate)
            static LAST: Mutex<Option<std::time::Instant>> = Mutex::new(None);
            let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
            if last.is_none_or(|t| t.elapsed().as_secs() >= 10) {
                *last = Some(std::time::Instant::now());
                log(&format!("stats {v}"));
            }
        }
        Some("offer") => log(&format!("offer for {}", v.get("peer").and_then(Value::as_str).unwrap_or("?"))),
        Some("ready") => log(&format!("ready encoders={}", v.get("encoders").map(Value::to_string).unwrap_or_default())),
        _ => log(&format!("event {v}")),
    }
}

// The sidecar travels inside this exe (one download) and is unpacked on first run.
const EMBEDDED: &[u8] = include_bytes!("../native/dist/stream-capture.exe");

/// stream-capture.exe: a given one for testing, else the embedded copy in `bin`.
fn find_exe(bin: &Path) -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("LAUNCHER_CAPTURE_EXE").map(PathBuf::from) {
        return p.is_file().then_some(p);
    }
    let exe = bin.join("stream-capture.exe");
    let current = std::fs::read(&exe).map(|b| b == EMBEDDED).unwrap_or(false);
    if !current {
        std::fs::create_dir_all(bin).ok()?;
        let temp = bin.join("stream-capture.exe.part");
        std::fs::write(&temp, EMBEDDED).ok()?;
        std::fs::rename(&temp, &exe).ok()?;
    }
    Some(exe)
}

impl Sidecar {
    /// Starts stream-capture.exe with the given FFmpeg. `deliver` gets each line it
    /// prints, already checked to be a JSON object and re-serialized (safe to put in a script).
    pub fn spawn(dir: &Path, ffmpeg: &Path, input: Sender<Msg>, deliver: impl Fn(String) + Send + 'static) -> Option<Self> {
        let exe = find_exe(&dir.join("bin"))?;
        let mut cmd = Command::new(&exe);
        cmd.env("LAUNCHER_CAPTURE_FFMPEG", ffmpeg)
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn().ok()?;
        log(&format!("capture started (pid {}, FFmpeg {})", child.id(), ffmpeg.display()));
        let stdin = Arc::new(Mutex::new(child.stdin.take()));
        let controls = Arc::new(Mutex::new(Controls::default()));
        let pipe = Arc::clone(&stdin);
        let grants = Arc::clone(&controls);
        let dispatch = input.clone();
        let stdout = child.stdout.take()?;
        if let Some(stderr) = child.stderr.take() {
            let _ = std::thread::Builder::new().name("capture-err".into()).spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) { log(&line); }
            });
        }
        std::thread::Builder::new()
            .name("capture-out".into())
            .spawn(move || {
                let mut reader = BufReader::new(stdout);
                loop {
                    let mut line = Vec::new();
                    match (&mut reader).take(MAX_LINE + 1).read_until(b'\n', &mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(n) if n as u64 > MAX_LINE => break,
                        Ok(_) => {}
                    }
                    let Ok(value) = serde_json::from_slice::<Value>(&line) else { continue };
                    if !value.is_object() { continue; }
                    let kind = value["t"].as_str();
                    if kind == Some("input") {
                        let (handled, reply) = grants.lock().unwrap_or_else(|e| e.into_inner()).handle(&value, &dispatch);
                        if let Some(data) = reply {
                            write_command(&pipe, &json!({"t": "send", "peer": value["peer"],
                                "channel": value["channel"], "data": data}));
                        }
                        if handled { continue; }
                    }
                    if kind == Some("state") && matches!(value["state"].as_str(), Some("closed" | "failed")) {
                        if let Some(peer) = value["peer"].as_str() {
                            let mut controls = grants.lock().unwrap_or_else(|e| e.into_inner());
                            controls.revoke(peer, &dispatch);
                            if let Some(grant) = controls.grants.get_mut(peer) { grant.0 = false; }
                        }
                    }
                    log_event(&value);
                    if let Ok(text) = serde_json::to_string(&value) { deliver(text); }
                }
                grants.lock().unwrap_or_else(|e| e.into_inner()).release(&dispatch);
                log("capture exited");
                deliver(r#"{"t":"exit"}"#.into());
            })
            .ok()?;
        Some(Self { stdin, child: Mutex::new(child), controls, input })
    }

    /// One command from the page. Anything else (quit included) is dropped.
    pub fn send(&self, msg: &Value) {
        let Some(t) = msg.get("t").and_then(Value::as_str) else { return };
        if t == "control" {
            let (Some(peer), Some(allowed)) = (msg["peer"].as_str(), msg["allowed"].as_bool()) else { return };
            if peer.len() != 32 || !peer.bytes().all(|b| b.is_ascii_hexdigit()) { return; }
            let mut controls = self.controls.lock().unwrap_or_else(|e| e.into_inner());
            if !controls.grants.contains_key(peer) && controls.grants.len() >= 4 { return; }
            controls.grants.entry(peer.to_owned()).or_insert((false, 0)).0 = allowed;
            if !allowed { controls.revoke(peer, &self.input); }
            return;
        }
        if !ALLOWED.contains(&t) { return; }
        if t == "stop-peer" {
            if let Some(peer) = msg["peer"].as_str() {
                let mut controls = self.controls.lock().unwrap_or_else(|e| e.into_inner());
                controls.revoke(peer, &self.input);
                controls.grants.remove(peer);
            }
        }
        match t {
            "send" | "answer" => {}
            "start-peer" => log(&format!("page: start-peer {} relayOnly={} kbps={} fps={}", msg["peer"], msg["relayOnly"], msg["kbps"], msg["fps"])),
            _ => log(&format!("page: {msg}")),
        }
        write_command(&self.stdin, msg);
    }

    pub fn reset_controls(&self) {
        let mut controls = self.controls.lock().unwrap_or_else(|e| e.into_inner());
        controls.release(&self.input);
        controls.grants.clear();
    }

    pub fn quit(&self) {
        self.reset_controls();
        if let Some(mut stdin) = self.stdin.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = stdin.write_all(b"{\"t\":\"quit\"}\n");
            let _ = stdin.flush();
        }
        let mut child = self.child.lock().unwrap_or_else(|e| e.into_inner());
        for _ in 0..30 {
            if matches!(child.try_wait(), Ok(Some(_))) { return; }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let _ = child.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keyboard_channel_requires_the_ordered_heartbeat_and_rejects_motion() {
        let (input, events) = std::sync::mpsc::channel();
        let mut controls = Controls::default();
        let packet = |data: &str| json!({ "peer": "viewer", "channel": "desktop-keys", "data": data });
        let keep = packet(r#"{"t":"keep","v":2}"#);
        let down = packet(r#"{"t":"key","code":"KeyA","down":true}"#);
        let up = packet(r#"{"t":"key","code":"KeyA","down":false}"#);
        assert_eq!(controls.handle(&keep, &input), (true, None));
        controls.grants.insert("viewer".into(), (true, 0));
        controls.handle(&down, &input);
        assert!(events.try_recv().is_err());
        assert_eq!(controls.handle(&keep, &input), (true, Some("active-direct")));
        assert!(matches!(events.try_recv().unwrap(), Msg::Events(_)));
        controls.handle(&packet(r#"{"t":"relative","x":1,"y":0}"#), &input);
        controls.handle(&down, &input);
        controls.handle(&up, &input);
        for expected in [true, false] {
            let Msg::Direct { event, .. } = events.try_recv().unwrap() else { panic!("missing key"); };
            assert_eq!(event["down"], expected);
        }
        assert!(events.try_recv().is_err());
    }

    #[test]
    fn control_requires_a_grant_and_heartbeat_and_drops_stale_motion() {
        let (input, events) = std::sync::mpsc::channel();
        let mut controls = Controls::default();
        let msg = |channel: &str, data: &str| json!({ "peer": "a", "channel": channel, "data": data });
        let reliable = |data| msg("desktop-input", data);
        let keep = reliable(r#"{"t":"keep","v":2}"#);
        let click = reliable(r#"{"t":"button","b":0,"down":true,"seq":5}"#);
        let stale_move = msg("desktop-cursor", r#"{"t":"move","x":0.5,"y":0.5,"seq":4}"#);
        controls.grants.insert("a".into(), (false, 0));
        assert_eq!(controls.handle(&keep, &input), (true, None));
        assert_eq!(controls.handle(&reliable("request-control"), &input), (false, None));
        assert!(events.try_recv().is_err());

        controls.grants.get_mut("a").unwrap().0 = true;
        assert_eq!(controls.handle(&click, &input), (true, None));
        assert!(events.try_recv().is_err());
        assert_eq!(controls.handle(&keep, &input), (true, Some("active-direct")));
        assert!(matches!(events.try_recv().unwrap(), Msg::Events(_)));
        controls.handle(&click, &input);
        assert!(matches!(events.try_recv().unwrap(), Msg::Direct { .. }));
        controls.handle(&stale_move, &input);
        assert!(events.try_recv().is_err());

        controls.revoke("a", &input);
        let Msg::Events(release) = events.try_recv().unwrap() else { panic!("missing release"); };
        assert_eq!(release[0]["t"], "release");
        controls.handle(&click, &input);
        assert!(events.try_recv().is_err());
    }
}
