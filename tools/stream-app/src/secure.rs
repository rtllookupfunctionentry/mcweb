// Admin prompts (UAC) from a remote viewer.
//
// Windows shows admin prompts (and the lock screen) on its secure desktop, which no normal
// program can see or click: the app's clicks are refused and screen capture stops. Remote
// tools get round it with a Windows service running as the system account, which starts a
// helper on the signed-in user's screen. Only such a helper may switch to the secure
// desktop. This is that, installed once from the tray (it needs admin to install):
//
//   LauncherStreaming.exe --secure-service   the service (LocalSystem, session 0). Keeps one
//                                            helper running in the active console session.
//   LauncherStreaming.exe --secure-agent     the helper (system account, user's session). A
//                                            named pipe that takes
//                                              "input": SendInput on whichever desktop has
//                                                       the input (the app forwards what
//                                                       Windows refused it), and
//                                              "video": FFmpeg's screen capture of that
//                                                       desktop as FLV H.264 (stream-capture
//                                                       reads it while a prompt is up).
//   --secure-install <ffmpeg.exe>, --secure-uninstall   run elevated from the tray.
//
// Both live in C:\Program Files\LauncherStreaming (only admins can change them), FFmpeg
// too: a system-account process never runs anything from a folder the user can write to.
// The pipe only takes this machine's interactive user, from the same session, and only
// from the app (input) or the capture sidecar (video).
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::windows::io::FromRawHandle;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use windows::Win32::Foundation::*;
use windows::Win32::Security::Authorization::{ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1};
use windows::Win32::Security::*;
use windows::Win32::Storage::FileSystem::{FILE_FLAGS_AND_ATTRIBUTES, PIPE_ACCESS_DUPLEX};
use windows::Win32::System::JobObjects::*;
use windows::Win32::System::Pipes::*;
use windows::Win32::System::RemoteDesktop::{ProcessIdToSessionId, WTSGetActiveConsoleSessionId};
use windows::Win32::System::Services::*;
use windows::Win32::System::StationsAndDesktops::*;
use windows::Win32::System::Threading::*;
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::core::{HSTRING, PCWSTR, PWSTR, w};

pub const PIPE: &str = r"\\.\pipe\LauncherStreamingSecure";
const SERVICE: PCWSTR = w!("LauncherStreamingSecure");

fn install_dir() -> PathBuf {
    std::env::var_os("ProgramW6432").or_else(|| std::env::var_os("ProgramFiles"))
        .map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Program Files"))
        .join("LauncherStreaming")
}

fn log(line: &str) {
    let dir = PathBuf::from(std::env::var_os("ProgramData").unwrap_or_else(|| r"C:\ProgramData".into())).join("LauncherStreaming");
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("secure.log");
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > 1_000_000) { let _ = std::fs::remove_file(&path); }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let _ = writeln!(f, "[{t}] {line}");
    }
}

fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain([0]).collect() }

// ======================= the app side =======================

/// Whether the helper service is installed (the tray shows install or remove).
pub fn installed() -> bool {
    unsafe {
        let Ok(scm) = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT) else { return false };
        let svc = OpenServiceW(scm, SERVICE, SERVICE_QUERY_STATUS);
        if let Ok(s) = svc { let _ = CloseServiceHandle(s); }
        let _ = CloseServiceHandle(scm);
        svc.is_ok()
    }
}

/// Runs this exe elevated with the given arguments (Windows asks for admin).
pub fn run_elevated(args: &str) -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    let r = unsafe { windows::Win32::UI::Shell::ShellExecuteW(None, w!("runas"), &HSTRING::from(exe.as_os_str()), &HSTRING::from(args), PCWSTR::null(), windows::Win32::UI::WindowsAndMessaging::SW_HIDE) };
    r.0 as usize > 32
}

static CLIENT: Mutex<(Option<File>, Option<Instant>)> = Mutex::new((None, None));

/// Hands an input Windows refused (an admin prompt or the lock screen has the input) to the
/// helper, which can reach that desktop. False when the helper isn't installed or running.
pub fn forward(input: &INPUT) -> bool {
    let line = unsafe {
        if input.r#type == INPUT_MOUSE {
            let m = input.Anonymous.mi;
            json!({"m": [m.dx, m.dy, m.mouseData, m.dwFlags.0]})
        } else if input.r#type == INPUT_KEYBOARD {
            let k = input.Anonymous.ki;
            json!({"k": [k.wVk.0, k.wScan, k.dwFlags.0]})
        } else { return false; }
    };
    let mut guard = CLIENT.lock().unwrap_or_else(|e| e.into_inner());
    for _ in 0..2 {
        if guard.0.is_none() {
            // (not installed: try again now and then, not on every mouse move)
            if guard.1.is_some_and(|at| at.elapsed() < Duration::from_secs(3)) { return false; }
            guard.1 = Some(Instant::now());
            match std::fs::OpenOptions::new().read(true).write(true).open(PIPE) {
                Ok(mut f) => {
                    if f.write_all(b"{\"t\":\"input\"}\n").is_err() { return false; }
                    crate::capture::log("secure helper: connected for input");
                    guard.0 = Some(f);
                }
                Err(_) => return false,
            }
        }
        let f = guard.0.as_mut().expect("client");
        if writeln!(f, "{line}").is_ok() { return true; }
        guard.0 = None;
        guard.1 = None;
    }
    false
}

// ======================= install / remove (elevated) =======================

pub fn install(ffmpeg: Option<&str>) -> Result<(), String> {
    let dir = install_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make {}: {e}", dir.display()))?;
    stop_service();
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let target = dir.join("LauncherStreaming.exe");
    copy_retry(&exe, &target)?;
    let ff = ffmpeg.map(PathBuf::from)
        .or_else(|| std::env::var_os("LOCALAPPDATA").map(|l| PathBuf::from(l).join(r"LauncherStreaming\bin\ffmpeg.exe")))
        .filter(|p| p.is_file())
        .ok_or("FFmpeg wasn't found: open Launcher Streaming and go live once first.")?;
    copy_retry(&ff, &dir.join("ffmpeg.exe"))?;
    unsafe {
        let scm = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_ALL_ACCESS).map_err(|e| format!("Service manager: {e}"))?;
        let bin = HSTRING::from(format!("\"{}\" --secure-service", target.display()));
        let svc = match OpenServiceW(scm, SERVICE, SERVICE_ALL_ACCESS) {
            Ok(s) => {
                let _ = ChangeServiceConfigW(s, SERVICE_WIN32_OWN_PROCESS, SERVICE_AUTO_START, SERVICE_ERROR_NORMAL,
                    &bin, PCWSTR::null(), None, PCWSTR::null(), PCWSTR::null(), PCWSTR::null(), w!("Launcher Streaming admin prompts"));
                s
            }
            Err(_) => CreateServiceW(scm, SERVICE, w!("Launcher Streaming admin prompts"), SERVICE_ALL_ACCESS,
                SERVICE_WIN32_OWN_PROCESS, SERVICE_AUTO_START, SERVICE_ERROR_NORMAL, &bin,
                PCWSTR::null(), None, PCWSTR::null(), PCWSTR::null(), PCWSTR::null())
                .map_err(|e| { let _ = CloseServiceHandle(scm); format!("Couldn't add the service: {e}") })?,
        };
        let started = StartServiceW(svc, None);
        let _ = CloseServiceHandle(svc);
        let _ = CloseServiceHandle(scm);
        if let Err(e) = started && e.code() != ERROR_SERVICE_ALREADY_RUNNING.to_hresult() {
            return Err(format!("The service didn't start: {e}"));
        }
    }
    log("installed");
    Ok(())
}

pub fn uninstall() -> Result<(), String> {
    stop_service();
    unsafe {
        let scm = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_ALL_ACCESS).map_err(|e| format!("Service manager: {e}"))?;
        if let Ok(svc) = OpenServiceW(scm, SERVICE, SERVICE_ALL_ACCESS) {
            let _ = DeleteService(svc);
            let _ = CloseServiceHandle(svc);
        }
        let _ = CloseServiceHandle(scm);
    }
    let dir = install_dir();
    for _ in 0..20 {
        if std::fs::remove_dir_all(&dir).is_ok() || !dir.exists() { break; }
        std::thread::sleep(Duration::from_millis(250));
    }
    log("removed");
    Ok(())
}

fn copy_retry(from: &Path, to: &Path) -> Result<(), String> {
    let mut last = String::new();
    for _ in 0..20 {
        match std::fs::copy(from, to) { Ok(_) => return Ok(()), Err(e) => last = e.to_string() }
        std::thread::sleep(Duration::from_millis(250));
    }
    Err(format!("Couldn't copy {}: {last}", to.display()))
}

fn stop_service() {
    unsafe {
        let Ok(scm) = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT) else { return };
        if let Ok(svc) = OpenServiceW(scm, SERVICE, SERVICE_STOP | SERVICE_QUERY_STATUS) {
            let mut st = SERVICE_STATUS::default();
            let _ = ControlService(svc, SERVICE_CONTROL_STOP, &mut st);
            for _ in 0..40 {
                if QueryServiceStatus(svc, &mut st).is_err() || st.dwCurrentState == SERVICE_STOPPED { break; }
                std::thread::sleep(Duration::from_millis(250));
            }
            let _ = CloseServiceHandle(svc);
        }
        let _ = CloseServiceHandle(scm);
    }
}

// ======================= the service =======================

static STOP: AtomicBool = AtomicBool::new(false);
static STATUS: Mutex<usize> = Mutex::new(0);

fn set_status(state: SERVICE_STATUS_CURRENT_STATE) {
    let handle = SERVICE_STATUS_HANDLE(*STATUS.lock().unwrap_or_else(|e| e.into_inner()) as *mut _);
    let st = SERVICE_STATUS {
        dwServiceType: SERVICE_WIN32_OWN_PROCESS,
        dwCurrentState: state,
        dwControlsAccepted: if state == SERVICE_RUNNING { SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN } else { 0 },
        dwWaitHint: 3000,
        ..Default::default()
    };
    unsafe { let _ = SetServiceStatus(handle, &st); }
}

unsafe extern "system" fn control(ctrl: u32, _: u32, _: *mut core::ffi::c_void, _: *mut core::ffi::c_void) -> u32 {
    if ctrl == SERVICE_CONTROL_STOP || ctrl == SERVICE_CONTROL_SHUTDOWN {
        STOP.store(true, Ordering::SeqCst);
        set_status(SERVICE_STOP_PENDING);
    }
    NO_ERROR.0
}

unsafe extern "system" fn service_main(_: u32, _: *mut PWSTR) {
    let Ok(handle) = (unsafe { RegisterServiceCtrlHandlerExW(SERVICE, Some(control), None) }) else { return };
    *STATUS.lock().unwrap_or_else(|e| e.into_inner()) = handle.0 as usize;
    set_status(SERVICE_RUNNING);
    log("service started");
    supervise();
    log("service stopped");
    set_status(SERVICE_STOPPED);
}

pub fn run_service() {
    let table = [
        SERVICE_TABLE_ENTRYW { lpServiceName: PWSTR(SERVICE.0 as *mut u16), lpServiceProc: Some(service_main) },
        SERVICE_TABLE_ENTRYW::default(),
    ];
    unsafe { let _ = StartServiceCtrlDispatcherW(table.as_ptr()); }
}

/// Keeps one helper running in the session that has the screen and keyboard.
fn supervise() {
    let job = kill_on_close_job();
    let mut agent: Option<(PROCESS_INFORMATION, u32)> = None;
    let mut failed_at: Option<Instant> = None;
    while !STOP.load(Ordering::SeqCst) {
        let session = unsafe { WTSGetActiveConsoleSessionId() };
        let alive = agent.as_ref().is_some_and(|(pi, s)| {
            let mut code = 0;
            *s == session && unsafe { GetExitCodeProcess(pi.hProcess, &mut code) }.is_ok() && code == STILL_ACTIVE.0 as u32
        });
        if !alive {
            if let Some((pi, _)) = agent.take() { end(pi); }
            if session != 0xFFFF_FFFF && failed_at.is_none_or(|t| t.elapsed() >= Duration::from_secs(5)) {
                match spawn_agent(session, job) {
                    Ok(pi) => { log(&format!("helper started in session {session}")); agent = Some((pi, session)); failed_at = None; }
                    Err(e) => { log(&format!("helper didn't start: {e}")); failed_at = Some(Instant::now()); }
                }
            }
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    if let Some((pi, _)) = agent.take() { end(pi); }
}

fn end(pi: PROCESS_INFORMATION) {
    unsafe {
        let _ = TerminateProcess(pi.hProcess, 0);
        let _ = CloseHandle(pi.hProcess);
        let _ = CloseHandle(pi.hThread);
    }
}

fn kill_on_close_job() -> HANDLE {
    unsafe {
        let Ok(job) = CreateJobObjectW(None, PCWSTR::null()) else { return HANDLE::default() };
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let _ = SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const _, std::mem::size_of_val(&info) as u32);
        job
    }
}

fn spawn_agent(session: u32, job: HANDLE) -> Result<PROCESS_INFORMATION, String> {
    unsafe {
        let mut own = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_ALL_ACCESS, &mut own).map_err(|e| format!("token: {e}"))?;
        let mut token = HANDLE::default();
        let dup = DuplicateTokenEx(own, TOKEN_ALL_ACCESS, None, SecurityIdentification, TokenPrimary, &mut token);
        let _ = CloseHandle(own);
        dup.map_err(|e| format!("duplicate token: {e}"))?;
        let set = SetTokenInformation(token, TokenSessionId, &session as *const u32 as *const _, 4);
        if let Err(e) = set { let _ = CloseHandle(token); return Err(format!("session: {e}")); }
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let mut cmd = wide(&format!("\"{}\" --secure-agent", exe.display()));
        let mut desktop = wide("winsta0\\default");
        let si = STARTUPINFOW { cb: std::mem::size_of::<STARTUPINFOW>() as u32, lpDesktop: PWSTR(desktop.as_mut_ptr()), ..Default::default() };
        let mut pi = PROCESS_INFORMATION::default();
        let r = CreateProcessAsUserW(Some(token), &HSTRING::from(exe.as_os_str()), Some(PWSTR(cmd.as_mut_ptr())), None, None, false,
            CREATE_NO_WINDOW, None, PCWSTR::null(), &si, &mut pi);
        let _ = CloseHandle(token);
        r.map_err(|e| format!("start: {e}"))?;
        if !job.is_invalid() { let _ = AssignProcessToJobObject(job, pi.hProcess); }
        Ok(pi)
    }
}

// ======================= the helper =======================

pub fn run_agent() {
    // (one helper per session)
    let _one = unsafe { CreateMutexW(None, true, w!("Local\\LauncherStreamingSecureAgent")) };
    if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS { return; }
    let job = kill_on_close_job();
    let mut sd = PSECURITY_DESCRIPTOR::default();
    // System: everything. Interactive users: read and write. Nobody else, nothing remote.
    if unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(w!("D:P(A;;GA;;;SY)(A;;GRGW;;;IU)"), SDDL_REVISION_1, &mut sd, None) }.is_err() {
        log("helper: no security descriptor");
        return;
    }
    let sa = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: sd.0, bInheritHandle: false.into() };
    let name = HSTRING::from(PIPE);
    let mut session = 0;
    unsafe { let _ = ProcessIdToSessionId(GetCurrentProcessId(), &mut session); }
    log(&format!("helper running in session {session}"));
    loop {
        let pipe = unsafe {
            CreateNamedPipeW(&name, FILE_FLAGS_AND_ATTRIBUTES(PIPE_ACCESS_DUPLEX.0),
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                PIPE_UNLIMITED_INSTANCES, 1 << 16, 1 << 12, 0, Some(&sa))
        };
        if pipe.is_invalid() { log("helper: pipe failed"); std::thread::sleep(Duration::from_secs(2)); continue; }
        let connected = unsafe { ConnectNamedPipe(pipe, None) };
        if connected.is_err() && unsafe { GetLastError() } != ERROR_PIPE_CONNECTED {
            unsafe { let _ = CloseHandle(pipe); }
            continue;
        }
        let pipe_raw = pipe.0 as usize;
        let job_raw = job.0 as usize;
        std::thread::spawn(move || {
            let pipe = HANDLE(pipe_raw as *mut _);
            let client = allowed_client(pipe, session);
            let file = unsafe { File::from_raw_handle(pipe.0) };
            match client {
                Some(kind) => serve(file, kind, HANDLE(job_raw as *mut _)),
                None => drop(file),
            }
        });
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Client { App, Capture }

/// Only the app (input) and the capture sidecar (video), in this session.
fn allowed_client(pipe: HANDLE, session: u32) -> Option<Client> {
    unsafe {
        let mut pid = 0;
        GetNamedPipeClientProcessId(pipe, &mut pid).ok()?;
        let mut theirs = u32::MAX;
        ProcessIdToSessionId(pid, &mut theirs).ok()?;
        if theirs != session { log(&format!("refused a client from session {theirs}")); return None; }
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let named = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(process);
        named.ok()?;
        let path = String::from_utf16_lossy(&buf[..len as usize]);
        let file = path.rsplit('\\').next().unwrap_or_default().to_ascii_lowercase();
        let kind = match file.as_str() {
            "launcherstreaming.exe" | "launcher-streaming.exe" => Some(Client::App),
            "stream-capture.exe" => Some(Client::Capture),
            _ => None,
        };
        if kind.is_none() { log(&format!("refused a client: {path}")); }
        kind
    }
}

fn serve(file: File, kind: Client, job: HANDLE) {
    let mut reader = BufReader::new(file);
    let mut first = String::new();
    if reader.by_ref().take(4096).read_line(&mut first).is_err() { return; }
    let Ok(hello) = serde_json::from_str::<Value>(&first) else { return };
    match (hello["t"].as_str(), kind) {
        (Some("input"), Client::App) => serve_input(reader),
        (Some("video"), Client::Capture) => serve_video(reader.into_inner(), &hello, job),
        _ => {}
    }
}

/// The desktop that has the input now: its name ("Default", "Winlogon", ...).
fn input_desktop() -> Option<(HDESK, String)> {
    unsafe {
        let desk = OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_ACCESS_FLAGS(0x1FF)).ok()?; // (DESKTOP_ALL_ACCESS)
        let mut buf = [0u16; 128];
        let mut need = 0;
        let ok = GetUserObjectInformationW(HANDLE(desk.0), UOI_NAME, Some(buf.as_mut_ptr() as *mut _), (buf.len() * 2) as u32, Some(&mut need));
        let name = if ok.is_ok() { String::from_utf16_lossy(&buf[..buf.iter().position(|&c| c == 0).unwrap_or(0)]) } else { String::new() };
        Some((desk, name))
    }
}

fn serve_input(mut reader: BufReader<File>) {
    log("input client connected");
    let mut current: Option<HDESK> = None;
    let attach = |current: &mut Option<HDESK>| unsafe {
        if let Some((desk, _)) = input_desktop() {
            if SetThreadDesktop(desk).is_ok() {
                if let Some(old) = current.replace(desk) { let _ = CloseDesktop(old); }
            } else {
                let _ = CloseDesktop(desk);
            }
        }
    };
    attach(&mut current);
    let mut line = String::new();
    loop {
        line.clear();
        match reader.by_ref().take(1024).read_line(&mut line) { Ok(0) | Err(_) => break, Ok(_) => {} }
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        let num = |a: &Value, i: usize| a.get(i).and_then(Value::as_i64);
        let input = if let Some(m) = v.get("m") {
            let (Some(dx), Some(dy), Some(data), Some(flags)) = (num(m, 0), num(m, 1), num(m, 2), num(m, 3)) else { continue };
            INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: dx as i32, dy: dy as i32, mouseData: data as u32, dwFlags: MOUSE_EVENT_FLAGS(flags as u32), time: 0, dwExtraInfo: 0 } } }
        } else if let Some(k) = v.get("k") {
            let (Some(vk), Some(scan), Some(flags)) = (num(k, 0), num(k, 1), num(k, 2)) else { continue };
            INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk as u16), wScan: scan as u16, dwFlags: KEYBD_EVENT_FLAGS(flags as u32), time: 0, dwExtraInfo: 0 } } }
        } else { continue };
        let size = std::mem::size_of::<INPUT>() as i32;
        if unsafe { SendInput(&[input], size) } != 1 {
            // (the input desktop changed: follow it and try again)
            attach(&mut current);
            unsafe { SendInput(&[input], size); }
        }
    }
    if let Some(d) = current { unsafe { let _ = CloseDesktop(d); } }
    log("input client left");
}

/// FFmpeg captures the desktop that has the input (the admin prompt) and its FLV goes
/// straight down the pipe. The request is only numbers: the arguments are built here.
fn serve_video(mut out: File, req: &Value, job: HANDLE) {
    let n = |k: &str, lo: i64, hi: i64| req[k].as_i64().filter(|v| (lo..=hi).contains(v));
    let (Some(w), Some(h), Some(fps), Some(kbps), Some(x), Some(y), Some(mw), Some(mh)) = (
        n("w", 160, 7680), n("h", 120, 4320), n("fps", 1, 60), n("kbps", 100, 50_000),
        n("x", -32768, 32768), n("y", -32768, 32768), n("mw", 160, 16384), n("mh", 120, 16384),
    ) else { return };
    let (w, h) = (w / 2 * 2, h / 2 * 2);
    let fps = fps.min(20);
    let Some((desk, name)) = input_desktop() else { log("video: no input desktop"); return };
    unsafe { let _ = CloseDesktop(desk); }
    let ffmpeg = std::env::current_exe().ok().map(|e| e.with_file_name("ffmpeg.exe")).filter(|p| p.is_file());
    let Some(ffmpeg) = ffmpeg else { log("video: ffmpeg.exe missing"); return };
    let args = format!(
        "\"{}\" -hide_banner -nostdin -loglevel error -f gdigrab -draw_mouse 1 -framerate {fps} -offset_x {x} -offset_y {y} -video_size {mw}x{mh} -i desktop \
         -vf scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,format=yuv420p \
         -an -c:v libx264 -profile:v baseline -preset ultrafast -tune zerolatency -threads 2 -flags +low_delay -bf 0 \
         -b:v {kbps}k -maxrate {kbps}k -bufsize {}k -g {} -force_key_frames expr:gte(t,n_forced*1) -forced-idr 1 \
         -fps_mode passthrough -flush_packets 1 -f flv -flvflags no_duration_filesize pipe:1",
        ffmpeg.display(), (kbps / fps).max(1), fps * 2);
    log(&format!("video: capturing desktop {name} at {w}x{h}"));
    unsafe {
        let inherit = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: std::ptr::null_mut(), bInheritHandle: true.into() };
        let (mut read, mut write) = (HANDLE::default(), HANDLE::default());
        if CreatePipe(&mut read, &mut write, Some(&inherit), 1 << 20).is_err() { return; }
        let _ = SetHandleInformation(read, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0));
        let nul = windows::Win32::Storage::FileSystem::CreateFileW(w!("NUL"), 0xC000_0000, windows::Win32::Storage::FileSystem::FILE_SHARE_READ | windows::Win32::Storage::FileSystem::FILE_SHARE_WRITE,
            Some(&inherit), windows::Win32::Storage::FileSystem::OPEN_EXISTING, FILE_FLAGS_AND_ATTRIBUTES(0), None).unwrap_or_default();
        let mut desktop = wide(&format!("winsta0\\{name}"));
        let si = STARTUPINFOW {
            cb: std::mem::size_of::<STARTUPINFOW>() as u32, lpDesktop: PWSTR(desktop.as_mut_ptr()),
            dwFlags: STARTF_USESTDHANDLES, hStdInput: nul, hStdOutput: write, hStdError: nul, ..Default::default()
        };
        let mut cmd = wide(&args);
        let mut pi = PROCESS_INFORMATION::default();
        let started = CreateProcessW(&HSTRING::from(ffmpeg.as_os_str()), Some(PWSTR(cmd.as_mut_ptr())), None, None, true,
            CREATE_NO_WINDOW, None, PCWSTR::null(), &si, &mut pi);
        let _ = CloseHandle(write);
        if !nul.is_invalid() { let _ = CloseHandle(nul); }
        if let Err(e) = started { log(&format!("video: ffmpeg didn't start: {e}")); let _ = CloseHandle(read); return; }
        if !job.is_invalid() { let _ = AssignProcessToJobObject(job, pi.hProcess); }
        let mut flv = File::from_raw_handle(read.0);
        let mut buf = vec![0u8; 1 << 16];
        loop {
            let got = match flv.read(&mut buf) { Ok(0) | Err(_) => break, Ok(n) => n };
            if out.write_all(&buf[..got]).is_err() { break; }
        }
        let _ = TerminateProcess(pi.hProcess, 0);
        let _ = CloseHandle(pi.hProcess);
        let _ = CloseHandle(pi.hThread);
    }
    log("video: ended");
}
