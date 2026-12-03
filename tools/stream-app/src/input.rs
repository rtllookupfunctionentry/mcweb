// Remote input: the Rust port of tools/stream-desktop.ps1 (the compiled C# part).
// The page sends the same JSON packets it used to POST to the helper. They are checked
// again here, turned into SendInput calls (and a ViGEm pad when one is installed), and
// held keys/buttons are let go when the viewer goes quiet for 8 seconds.
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, atomic::{AtomicBool, Ordering}, mpsc::{Receiver, RecvTimeoutError}};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HMODULE, POINT};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SetCursorPos, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN};
use windows::core::{HSTRING, s};

use crate::monitors::Monitor;

const PAD_LIMITS: [i64; 7] = [65535, 255, 255, 32767, 32767, 32767, 32767];

pub enum Msg {
    Events(Vec<Value>),
    Direct { event: Value, received_us: Option<u64>, queued: Instant, lease: Arc<AtomicBool> },
    Monitor(Monitor),
}

/// Windows' own key repeat delay and interval (Control Panel > Keyboard).
fn repeat_timing() -> (Duration, Duration) {
    use windows::Win32::UI::WindowsAndMessaging::{SystemParametersInfoW, SPI_GETKEYBOARDDELAY, SPI_GETKEYBOARDSPEED, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS};
    let (mut delay, mut speed) = (1u32, 31u32);
    unsafe {
        let _ = SystemParametersInfoW(SPI_GETKEYBOARDDELAY, 0, Some(&mut delay as *mut u32 as *mut _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0));
        let _ = SystemParametersInfoW(SPI_GETKEYBOARDSPEED, 0, Some(&mut speed as *mut u32 as *mut _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0));
    }
    // (delay 0-3 = 250-1000 ms; speed 0-31 = about 2.5-30 repeats a second)
    let per_second = 2.5 + speed.min(31) as f64 * (27.5 / 31.0);
    (Duration::from_millis(250 * (delay.min(3) as u64 + 1)), Duration::from_secs_f64(1.0 / per_second))
}

/// Runs on its own thread until the channel closes.
pub fn run(rx: Receiver<Msg>, mut monitor: Monitor) {
    let mut st = State::default();
    let mut last_keep: Option<Instant> = None;
    let mut last_timing = Instant::now();
    let mut last_key_timing = last_timing;
    let (repeat_delay, repeat_every) = repeat_timing();
    loop {
        // (wake up in time for the next key repeat)
        let wait = st.repeat.as_ref().map_or(Duration::from_millis(250), |(_, due)| {
            due.saturating_duration_since(Instant::now()).min(Duration::from_millis(250))
        });
        match rx.recv_timeout(wait) {
            Ok(Msg::Monitor(m)) => { st.release(); monitor = m; }
            Ok(Msg::Direct { event, received_us, queued, lease }) => {
                let t = event["t"].as_str().unwrap_or_default();
                let delay = queued.elapsed();
                if lease.load(Ordering::Acquire) && last_keep.is_some_and(|k| k.elapsed() < Duration::from_secs(8))
                    && (t != "move" || delay < Duration::from_millis(100))
                {
                    let keyboard = t == "key";
                    let last_sample = if keyboard { &mut last_key_timing } else { &mut last_timing };
                    let sampling = t != "pad" && (t != "button" || event["down"] == true)
                        && last_sample.elapsed() >= Duration::from_secs(6);
                    if sampling {
                        INPUT_SAMPLE.with(|sample| sample.set(Some((received_us, delay, keyboard))));
                    }
                    st.apply(t, &event, &monitor, repeat_delay);
                    if sampling {
                        INPUT_SAMPLE.with(|sample| {
                            if sample.take().is_none() { *last_sample = Instant::now(); }
                        });
                    }
                }
            }
            Ok(Msg::Events(events)) => {
                for e in events.iter().take(64) {
                    let t = e.get("t").and_then(Value::as_str).unwrap_or("");
                    match t {
                        "release" => { st.release(); last_keep = None; continue; }
                        "keep" => { last_keep = Some(Instant::now()); continue; }
                        _ => {}
                    }
                    // (nothing goes through unless the viewer said it's still there lately)
                    if !last_keep.is_some_and(|k| k.elapsed() < Duration::from_secs(8)) { continue; }
                    st.apply(t, e, &monitor, repeat_delay);
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        // A held key repeats like it does on a real keyboard (Windows only does that
        // itself for real key presses, not for SendInput).
        if let Some((code, due)) = st.repeat.clone() && Instant::now() >= due {
            if st.keys.contains(&code) && last_keep.is_some_and(|k| k.elapsed() < Duration::from_secs(8)) {
                st.send_key(&code, true);
                // (if this thread fell behind, carry on from now instead of a burst)
                let next = (due + repeat_every).max(Instant::now() + repeat_every / 2);
                st.repeat = Some((code, next));
            } else {
                st.repeat = None;
            }
        }
        if last_keep.is_some_and(|k| k.elapsed() > Duration::from_secs(8)) {
            last_keep = None;
            st.release();
        }
    }
    st.release();
    st.pad.close();
}

fn unit(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64).filter(|x| x.is_finite() && (0.0..=1.0).contains(x))
}
fn int(v: Option<&Value>, lo: i64, hi: i64) -> Option<i64> {
    let n = v?;
    let x = n.as_i64().or_else(|| n.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64))?;
    (lo..=hi).contains(&x).then_some(x)
}

pub fn valid_event(t: &str, e: &Value) -> bool {
    match t {
        "keep" | "release" => true,
        "key" => e["code"].as_str().and_then(vk_of).is_some() && e["down"].is_boolean(),
        "button" => int(e.get("b"), 0, 2).is_some() && e["down"].is_boolean(),
        "move" => unit(e.get("x")).zip(unit(e.get("y"))).is_some(),
        "relative" => int(e.get("x"), -2048, 2048).zip(int(e.get("y"), -2048, 2048)).is_some(),
        "wheel" => int(e.get("y"), -480, 480).is_some(),
        "pad" => e["s"].as_array().is_some_and(|a| a.len() == PAD_LIMITS.len() &&
            a.iter().zip(PAD_LIMITS).enumerate().all(|(i, (v, max))|
                int(Some(v), if i < 3 { 0 } else { -max }, max).is_some())),
        _ => false,
    }
}

#[derive(Default)]
struct State {
    keys: HashSet<String>,
    buttons: HashMap<u8, Instant>,
    pad: Pad,
    /// The last key pressed (not a modifier) and when it next repeats.
    repeat: Option<(String, Instant)>,
    /// The viewer sends its own key repeats (newer pages mark every key event with v 3).
    viewer_repeats: bool,
}

const MODIFIERS: [&str; 9] = ["ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight", "CapsLock"];

impl State {
    fn apply(&mut self, t: &str, e: &Value, m: &Monitor, repeat_delay: Duration) {
        let at = |fx: f64, fy: f64| (m.left + ((fx * (m.width - 1) as f64).round() as i32), m.top + ((fy * (m.height - 1) as f64).round() as i32));
        match t {
            "key" => {
                let (Some(code), Some(down)) = (e.get("code").and_then(Value::as_str), e.get("down").and_then(Value::as_bool)) else { return };
                if code.len() <= 20 && code.chars().all(|c| c.is_ascii_alphanumeric()) {
                    let was_down = self.keys.contains(code);
                    // A viewer that sends its own keyboard's repeats ("r") is the only source
                    // of repeats: a key-up that comes late over a slow relay can't make the
                    // key run on here ("keeeeeeeeys"). Older pages still get the timer.
                    let repeat = e.get("r").and_then(Value::as_bool) == Some(true);
                    if repeat || e.get("v").and_then(Value::as_u64) == Some(3) { self.viewer_repeats = true; }
                    if down && was_down && repeat {
                        if !MODIFIERS.contains(&code) { self.send_key(code, true); }
                        return;
                    }
                    self.key(code, down);
                    if down && !was_down && self.keys.contains(code) && !MODIFIERS.contains(&code) && !self.viewer_repeats {
                        self.repeat = Some((code.to_owned(), Instant::now() + repeat_delay));
                    } else if !down && self.repeat.as_ref().is_some_and(|(c, _)| c == code) {
                        self.repeat = None;
                    }
                }
            }
            "button" => {
                let (Some(b), Some(down)) = (int(e.get("b"), 0, 2), e.get("down").and_then(Value::as_bool)) else { return };
                let pos = unit(e.get("x")).zip(unit(e.get("y"))).map(|(x, y)| at(x, y));
                self.button(b as u8, down, pos);
            }
            "move" => {
                if let (Some(x), Some(y)) = (unit(e.get("x")), unit(e.get("y"))) { let (x, y) = at(x, y); absolute_move(x, y).map(send); }
            }
            "relative" => {
                if let (Some(x), Some(y)) = (int(e.get("x"), -2048, 2048), int(e.get("y"), -2048, 2048)) { send(mouse(x as i32, y as i32, 0, MOUSEEVENTF_MOVE)); }
            }
            "wheel" => {
                if let Some(y) = int(e.get("y"), -480, 480) { send(mouse(0, 0, y as i32, MOUSEEVENTF_WHEEL)); }
            }
            "pad" => {
                let Some(arr) = e.get("s").and_then(Value::as_array).filter(|a| a.len() == 7) else { return };
                let mut s = [0i64; 7];
                for i in 0..7 {
                    match int(arr.get(i), if i < 3 { 0 } else { -PAD_LIMITS[i] }, PAD_LIMITS[i]) { Some(v) => s[i] = v, None => return }
                }
                self.pad.update(&s);
            }
            _ => {}
        }
    }

    fn key(&mut self, code: &str, down: bool) {
        if !down && !self.keys.contains(code) { return; }
        if down && self.keys.contains(code) { return; } // (held: repeats come from the repeat timer)
        let sent = self.send_key(code, down);
        // (a release always counts, so a refused key-up can't block that key for good)
        if !down { self.keys.remove(code); } else if sent { self.keys.insert(code.to_owned()); }
    }

    /// One key press or release through SendInput (also used for repeats).
    fn send_key(&self, code: &str, down: bool) -> bool {
        let Some(vk) = vk_of(code) else { return false };
        let mut flags = if down { KEYBD_EVENT_FLAGS(0) } else { KEYEVENTF_KEYUP };
        if EXTENDED.contains(&code) { flags |= KEYEVENTF_EXTENDEDKEY; }
        let mapped = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC_EX) };
        let scan = (mapped & 0xff) as u16;
        if scan != 0 {
            if mapped & 0xff00 == 0xe000 { flags |= KEYEVENTF_EXTENDEDKEY; }
            flags |= KEYEVENTF_SCANCODE;
        }
        let input = INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT {
            wVk: VIRTUAL_KEY(if scan == 0 { vk } else { 0 }), wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } } };
        send(input)
    }

    fn button(&mut self, b: u8, down: bool, pos: Option<(i32, i32)>) {
        if !down && !self.buttons.contains_key(&b) { return; }
        // A press while we think it's still held means a release got lost (Windows refused it, or
        // the viewer missed it): let go first, then press. Before, every later click was ignored.
        if down && self.buttons.contains_key(&b) { self.button(b, false, None); }
        if !down {
            // (a click shorter than a frame gets lost by some games)
            let held = self.buttons[&b].elapsed();
            if held < Duration::from_millis(17) { std::thread::sleep(Duration::from_millis(17) - held); }
        }
        let flags = match (b, down) {
            (0, true) => MOUSEEVENTF_LEFTDOWN, (0, false) => MOUSEEVENTF_LEFTUP,
            (1, true) => MOUSEEVENTF_MIDDLEDOWN, (1, false) => MOUSEEVENTF_MIDDLEUP,
            (_, true) => MOUSEEVENTF_RIGHTDOWN, (_, false) => MOUSEEVENTF_RIGHTUP,
        };
        if down && let Some((x, y)) = pos && absolute_move(x, y).is_some() { unsafe { let _ = SetCursorPos(x, y); } }
        let sent = send(mouse(0, 0, 0, flags));
        if !sent { crate::capture::log(&format!("input-refused button={b} down={down} (an admin window or a Windows prompt has focus?)")); }
        // (a release always counts, even a refused one, so the button can't get stuck)
        if !down { self.buttons.remove(&b); } else if sent { self.buttons.insert(b, Instant::now()); }
    }

    fn release(&mut self) {
        self.repeat = None;
        self.viewer_repeats = false;
        for k in self.keys.clone() { self.key(&k, false); }
        for b in self.buttons.keys().copied().collect::<Vec<_>>() { self.button(b, false, None); }
        self.pad.reset();
    }
}

thread_local! {
    static INPUT_SAMPLE: std::cell::Cell<Option<(Option<u64>, Duration, bool)>> = const { std::cell::Cell::new(None) };
}

fn send(input: INPUT) -> bool {
    let sample = INPUT_SAMPLE.with(|sample| sample.take());
    let now = sample.map(|_| std::time::SystemTime::now());
    let mut sent = unsafe { SendInput(&[input], std::mem::size_of::<INPUT>() as i32) == 1 };
    // (refused: an admin prompt or the lock screen has the input. The admin-prompt helper,
    // when it's installed, can reach it: secure.rs)
    if !sent { sent = crate::secure::forward(&input); }
    if let (Some((received_us, queue, keyboard)), Some(now)) = (sample, now) {
        let receive_to_send = now.duration_since(std::time::UNIX_EPOCH).ok()
            .and_then(|d| u64::try_from(d.as_micros()).ok())
            .zip(received_us).and_then(|(a, b)| a.checked_sub(b));
        let kind = if keyboard { "key" } else { "pointer" };
        crate::capture::log(&format!("input-send queueUs={} receiveToSendUs={receive_to_send:?} sent={sent} kind={kind}", queue.as_micros()));
    }
    sent
}
fn mouse(x: i32, y: i32, data: i32, flags: MOUSE_EVENT_FLAGS) -> INPUT {
    INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: x, dy: y, mouseData: data as u32, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
}
/// A move to a point on the whole virtual desktop (every monitor).
fn absolute_move(x: i32, y: i32) -> Option<INPUT> {
    let (left, top, w, h) = unsafe { (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN), GetSystemMetrics(SM_CXVIRTUALSCREEN), GetSystemMetrics(SM_CYVIRTUALSCREEN)) };
    if w <= 0 || h <= 0 || x < left || x >= left + w || y < top || y >= top + h { return None; }
    let nx = ((x - left) as f64 + 0.5) * 65536.0 / w as f64;
    let ny = ((y - top) as f64 + 0.5) * 65536.0 / h as f64;
    Some(mouse(nx as i32, ny as i32, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK | MOUSEEVENTF_MOVE_NOCOALESCE))
}
#[allow(dead_code)]
fn _point() -> POINT { POINT::default() }

const EXTENDED: [&str; 16] = ["PageUp", "PageDown", "End", "Home", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "Insert", "Delete",
    "MetaLeft", "MetaRight", "ControlRight", "AltRight", "NumpadDivide", "NumpadEnter"];

fn vk_of(code: &str) -> Option<u16> {
    let fixed = match code {
        "Backspace" => 0x08, "Tab" => 0x09, "Enter" | "NumpadEnter" => 0x0D, "CapsLock" => 0x14, "Escape" => 0x1B, "Space" => 0x20,
        "PageUp" => 0x21, "PageDown" => 0x22, "End" => 0x23, "Home" => 0x24, "ArrowLeft" => 0x25, "ArrowUp" => 0x26,
        "ArrowRight" => 0x27, "ArrowDown" => 0x28, "Insert" => 0x2D, "Delete" => 0x2E, "MetaLeft" => 0x5B, "MetaRight" => 0x5C,
        "NumpadMultiply" => 0x6A, "NumpadAdd" => 0x6B, "NumpadSubtract" => 0x6D, "NumpadDecimal" => 0x6E, "NumpadDivide" => 0x6F,
        "ShiftLeft" => 0xA0, "ShiftRight" => 0xA1, "ControlLeft" => 0xA2, "ControlRight" => 0xA3, "AltLeft" => 0xA4, "AltRight" => 0xA5,
        "Semicolon" => 0xBA, "Equal" => 0xBB, "Comma" => 0xBC, "Minus" => 0xBD, "Period" => 0xBE, "Slash" => 0xBF,
        "Backquote" => 0xC0, "BracketLeft" => 0xDB, "Backslash" => 0xDC, "BracketRight" => 0xDD, "Quote" => 0xDE,
        _ => 0,
    };
    if fixed != 0 { return Some(fixed); }
    let b = code.as_bytes();
    if let Some(c) = code.strip_prefix("Key").filter(|r| r.len() == 1 && b[3].is_ascii_uppercase()) { return Some(c.as_bytes()[0] as u16); }
    if code.len() == 6 && code.starts_with("Digit") && b[5].is_ascii_digit() { return Some(b[5] as u16); }
    if code.len() == 7 && code.starts_with("Numpad") && b[6].is_ascii_digit() { return Some(0x60 + (b[6] - b'0') as u16); }
    if code.len() <= 3 && code.starts_with('F') && let Ok(n) = code[1..].parse::<u16>() && (1..=12).contains(&n) { return Some(0x6F + n); }
    None
}

// ---- the controller: an Xbox 360 pad through ViGEmBus, when MCWEB_VIGEM_CLIENT points at ViGEmClient.dll ----
#[repr(C)]
#[derive(Default, Clone, Copy)]
struct PadReport { buttons: u16, lt: u8, rt: u8, lx: i16, ly: i16, rx: i16, ry: i16 }
type Alloc = unsafe extern "C" fn() -> *mut std::ffi::c_void;
type Connect = unsafe extern "C" fn(*mut std::ffi::c_void) -> u32;
type Add = unsafe extern "C" fn(*mut std::ffi::c_void, *mut std::ffi::c_void) -> u32;
type Update = unsafe extern "C" fn(*mut std::ffi::c_void, *mut std::ffi::c_void, PadReport) -> u32;
type Free = unsafe extern "C" fn(*mut std::ffi::c_void);

#[derive(Default)]
struct Pad { tried: bool, client: usize, target: usize, update: Option<Update>, disconnect: Option<Free>, free: Option<Free>, target_free: Option<Free> }

impl Pad {
    fn open(&mut self) -> Option<()> {
        let path = std::env::var("MCWEB_VIGEM_CLIENT").ok().filter(|p| std::path::Path::new(p).is_absolute())?;
        unsafe {
            let lib: HMODULE = LoadLibraryW(&HSTRING::from(path)).ok()?;
            let get = |name| GetProcAddress(lib, name);
            let alloc: Alloc = std::mem::transmute(get(s!("vigem_alloc"))?);
            let connect: Connect = std::mem::transmute(get(s!("vigem_connect"))?);
            let x360: Alloc = std::mem::transmute(get(s!("vigem_target_x360_alloc"))?);
            let add: Add = std::mem::transmute(get(s!("vigem_target_add"))?);
            self.update = Some(std::mem::transmute(get(s!("vigem_target_x360_update"))?));
            self.disconnect = Some(std::mem::transmute(get(s!("vigem_disconnect"))?));
            self.free = Some(std::mem::transmute(get(s!("vigem_free"))?));
            self.target_free = Some(std::mem::transmute(get(s!("vigem_target_free"))?));
            let client = alloc();
            if client.is_null() { return None; }
            self.client = client as usize;
            if connect(client) != 0x2000_0000 { return None; }
            let target = x360();
            if target.is_null() { return None; }
            self.target = target as usize;
            (add(client, target) == 0x2000_0000).then_some(())
        }
    }
    fn update(&mut self, s: &[i64; 7]) {
        if !self.tried {
            self.tried = true;
            if self.open().is_none() { self.close(); eprintln!("Controller unavailable. Install ViGEmBus and set MCWEB_VIGEM_CLIENT."); }
        }
        if self.target == 0 { return; }
        let r = PadReport { buttons: s[0] as u16, lt: s[1] as u8, rt: s[2] as u8, lx: s[3] as i16, ly: s[4] as i16, rx: s[5] as i16, ry: s[6] as i16 };
        if let Some(u) = self.update { unsafe { u(self.client as _, self.target as _, r); } }
    }
    fn reset(&mut self) {
        if self.target != 0 && let Some(u) = self.update { unsafe { u(self.client as _, self.target as _, PadReport::default()); } }
    }
    fn close(&mut self) {
        unsafe {
            if self.client != 0 && let Some(d) = self.disconnect { d(self.client as _); }
            if self.target != 0 && let Some(f) = self.target_free { f(self.target as _); }
            if self.client != 0 && let Some(f) = self.free { f(self.client as _); }
        }
        self.client = 0;
        self.target = 0;
    }
}
