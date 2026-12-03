// Launcher Streaming: shares this PC's screen on the launcher's Streaming page, with
// remote mouse, keyboard and controller input built in. No Node, no PowerShell helper,
// no pairing key.
//
// Stage 1: the page runs in WebView2 (the browser engine already in Windows) and does
// the WebRTC side as before; this app picks the screen for it, keeps it running from the
// tray (never throttled in the background), and does the input natively (input.rs).
// Stage 2 (capture.rs + native/) swaps the page's capture and encoder for native
// graphics-card capture and hardware encoding when stream-capture.exe is beside the app.
#![windows_subsystem = "windows"]

mod capture;
mod ffmpeg;
mod input;
#[cfg(target_env = "gnu")]
mod loader;
mod monitors;
mod secure;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::mpsc;
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::window::{Icon, WindowBuilder};
use tray_icon::menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tray_icon::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use windows::Win32::Foundation::{ERROR_ALREADY_EXISTS, GetLastError, HANDLE, WAIT_OBJECT_0};
use windows::Win32::System::Registry::*;
use windows::Win32::System::Threading::*;
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::{HSTRING, PCWSTR, w};
use wry::{NewWindowResponse, WebContext, WebViewBuilder, WebViewBuilderExtWindows};

const MAIN_SITE: &str = "https://mcweb-8ek.pages.dev";
const BACKUP_SITE: &str = "https://backuplauncher.pages.dev";
const ICON_SVG: &[u8] = include_bytes!("../icon.svg");
const RUN_KEY: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
const RUN_NAME: PCWSTR = w!("LauncherStreaming");

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
struct Settings { site: String, monitor: usize, auto_share: bool, skip_picker: bool }
impl Default for Settings {
    fn default() -> Self { Self { site: MAIN_SITE.into(), monitor: 0, auto_share: false, skip_picker: false } }
}
fn app_dir(local: bool) -> PathBuf {
    let base = std::env::var_os(if local { "LOCALAPPDATA" } else { "APPDATA" }).map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    base.join("LauncherStreaming")
}
fn load_settings() -> Settings {
    std::fs::read_to_string(app_dir(false).join("settings.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}
fn save_settings(s: &Settings) {
    let dir = app_dir(false);
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(dir.join("settings.json"), serde_json::to_string_pretty(s).unwrap_or_default());
}

/// Only the launcher's own HTTPS sites, or a local copy of it for testing.
fn site_origin(s: &str) -> Option<String> {
    let s = s.trim().trim_end_matches('/');
    let (scheme, rest) = s.split_once("://")?;
    let host = rest.split('/').next()?;
    if host.is_empty() || rest.contains('/') { return None; }
    let local = host.starts_with("localhost:") || host == "localhost" || host.starts_with("127.0.0.1");
    (scheme == "https" || (scheme == "http" && local)).then(|| format!("{scheme}://{host}"))
}
fn same_origin(url: &str, origin: &str) -> bool {
    url == origin || url.starts_with(&format!("{origin}/")) || url.starts_with(&format!("{origin}#")) || url.starts_with(&format!("{origin}?"))
}

fn start_with_windows() -> bool {
    unsafe { RegGetValueW(HKEY_CURRENT_USER, RUN_KEY, RUN_NAME, RRF_RT_REG_SZ, None, None, None).is_ok() }
}
fn set_start_with_windows(on: bool) {
    unsafe {
        let mut key = HKEY::default();
        if RegCreateKeyW(HKEY_CURRENT_USER, RUN_KEY, &mut key).is_err() { return; }
        if on {
            let exe = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_default();
            let value: Vec<u16> = format!("\"{exe}\" --hidden").encode_utf16().chain([0]).collect();
            let bytes = std::slice::from_raw_parts(value.as_ptr() as *const u8, value.len() * 2);
            let _ = RegSetValueExW(key, RUN_NAME, None, REG_SZ, Some(bytes));
        } else {
            let _ = RegDeleteValueW(key, RUN_NAME);
        }
        let _ = RegCloseKey(key);
    }
}

fn icon_rgba(size: u32) -> Vec<u8> {
    let tree = resvg::usvg::Tree::from_data(ICON_SVG, &resvg::usvg::Options::default()).expect("icon");
    let mut pix = resvg::tiny_skia::Pixmap::new(size, size).expect("pixmap");
    let s = size as f32 / tree.size().width().max(tree.size().height());
    resvg::render(&tree, resvg::tiny_skia::Transform::from_scale(s, s), &mut pix.as_mut());
    // (tiny-skia keeps premultiplied alpha; icons want it straight)
    let mut data = pix.take();
    for px in data.chunks_exact_mut(4) {
        let a = px[3] as u32;
        if a > 0 && a < 255 { for c in &mut px[..3] { *c = ((*c as u32 * 255 + a / 2) / a).min(255) as u8; } }
    }
    data
}

/// What Chromium's screen picker calls the chosen monitor ("Entire screen" with one,
/// "Screen N" in display-device order with more). The picker takes it without asking.
fn picker_title(list: &[monitors::Monitor], index: usize) -> String {
    if list.len() <= 1 { return "Entire screen".into(); }
    let mut by_device: Vec<&monitors::Monitor> = list.iter().collect();
    let num = |m: &monitors::Monitor| m.name.trim_start_matches("\\\\.\\DISPLAY").parse::<u32>().unwrap_or(99);
    by_device.sort_by_key(|m| num(m));
    let chosen = &list[index.min(list.len() - 1)];
    let n = by_device.iter().position(|m| m.name == chosen.name).unwrap_or(0) + 1;
    format!("Screen {n}")
}

enum UserEvent { Menu(MenuEvent), Tray(TrayIconEvent), Show, Live(bool), Capture(String), PageLoaded }

fn restart(extra: &[&str]) {
    if let Ok(exe) = std::env::current_exe() {
        let mut args: Vec<String> = std::env::args().skip(1).filter(|a| a != "--hidden" && a != "--restarted").collect();
        args.extend(extra.iter().map(|s| s.to_string()));
        args.push("--restarted".into());
        let _ = std::process::Command::new(exe).args(args).spawn();
    }
}

fn main() {
    // (a windowed app has no console: problems go to crash.log next to the settings)
    std::panic::set_hook(Box::new(|info| {
        let dir = app_dir(true);
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join("crash.log"), format!("{info}
{}", std::backtrace::Backtrace::force_capture()));
    }));
    let args: Vec<String> = std::env::args().collect();
    let arg = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let hidden = args.iter().any(|a| a == "--hidden");

    // The admin-prompt helper's own modes (secure.rs): no window, no tray.
    if args.iter().any(|a| a == "--secure-service") { secure::run_service(); return; }
    if args.iter().any(|a| a == "--secure-agent") { secure::run_agent(); return; }
    let elevated = if args.iter().any(|a| a == "--secure-install") { Some(secure::install(arg("--secure-install").as_deref())) }
        else if args.iter().any(|a| a == "--secure-uninstall") { Some(secure::uninstall()) } else { None };
    if let Some(result) = elevated {
        let text = match &result {
            Ok(()) if args.iter().any(|a| a == "--secure-install") => "Done. From now on you can click admin prompts and see the lock screen from your stream.".to_owned(),
            Ok(()) => "The admin-prompt helper is removed.".to_owned(),
            Err(e) => e.clone(),
        };
        unsafe { windows::Win32::UI::WindowsAndMessaging::MessageBoxW(None, &HSTRING::from(text), w!("Launcher Streaming"), Default::default()); }
        return;
    }

    // One copy at a time. Opening it again shows the running one.
    let show_event = unsafe { CreateEventW(None, false, false, w!("Local\\LauncherStreamingShow")) }.unwrap_or_default();
    let mut tries = 0;
    let _mutex = loop {
        let m = unsafe { CreateMutexW(None, true, w!("Local\\LauncherStreamingHost")) };
        if unsafe { GetLastError() } != ERROR_ALREADY_EXISTS { break m; }
        if !args.iter().any(|a| a == "--restarted") || tries > 30 {
            unsafe { let _ = SetEvent(show_event); }
            return;
        }
        if let Ok(h) = m { unsafe { let _ = windows::Win32::Foundation::CloseHandle(h); } }
        tries += 1;
        std::thread::sleep(std::time::Duration::from_millis(100));
    };
    // A game can take every core: input and the page run ahead of it.
    unsafe { let _ = SetPriorityClass(GetCurrentProcess(), ABOVE_NORMAL_PRIORITY_CLASS); }
    unsafe { let _ = windows::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(windows::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2); }

    let mut settings = load_settings();
    let origin = arg("--site").and_then(|s| site_origin(&s)).or_else(|| site_origin(&settings.site)).unwrap_or_else(|| MAIN_SITE.into());
    let screens = monitors::list();
    if settings.monitor >= screens.len() { settings.monitor = 0; }
    let monitor = screens[settings.monitor].clone();

    let (input_tx, input_rx) = mpsc::channel::<input::Msg>();
    std::thread::Builder::new().name("input".into()).spawn(move || input::run(input_rx, monitor)).expect("input thread");

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    { let p = proxy.clone(); MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |e| { let _ = p.send_event(UserEvent::Menu(e)); }))); }
    { let p = proxy.clone(); TrayIconEvent::set_event_handler(Some(move |e| { let _ = p.send_event(UserEvent::Tray(e)); })); }
    {
        let p = proxy.clone();
        let ev = show_event.0 as usize;
        std::thread::spawn(move || loop {
            if unsafe { WaitForSingleObject(HANDLE(ev as _), INFINITE) } == WAIT_OBJECT_0 { let _ = p.send_event(UserEvent::Show); } else { break; }
        });
    }

    // Graphics-card capture (stage 2). FFmpeg comes from the launcher site on first run;
    // until the sidecar says "ready" (or if it can't), the page shares from the browser.
    let sidecar: std::sync::Arc<std::sync::Mutex<Option<capture::Sidecar>>> = Default::default();
    {
        let p = proxy.clone();
        let slot = sidecar.clone();
        let site = origin.clone();
        let dispatch = input_tx.clone();
        let _ = std::thread::Builder::new().name("capture-setup".into()).spawn(move || {
            let send = |line: String| { let _ = p.send_event(UserEvent::Capture(line)); };
            let dir = app_dir(true);
            capture::open_log(&dir);
            capture::log(&format!("site {site}"));
            let ff = ffmpeg::ensure(&site, &dir.join("bin"), |pct| send(json!({ "t": "setup", "progress": pct }).to_string()));
            if let Err(e) = &ff { capture::log(&format!("FFmpeg unavailable: {e}")); }
            let started = ff.as_ref().map_err(String::clone).and_then(|ff| {
                let p = p.clone();
                capture::Sidecar::spawn(&dir, ff, dispatch, move |line| { let _ = p.send_event(UserEvent::Capture(line)); })
                    .ok_or_else(|| "couldn't start graphics-card capture".to_string())
            });
            match started {
                Ok(sc) => *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(sc),
                Err(reason) => send(json!({ "t": "exit", "reason": reason }).to_string()),
            }
        });
    }

    let window = WindowBuilder::new()
        .with_title("Launcher Streaming")
        .with_inner_size(tao::dpi::LogicalSize::new(1180.0, 780.0))
        .with_min_inner_size(tao::dpi::LogicalSize::new(560.0, 420.0))
        .with_window_icon(Icon::from_rgba(icon_rgba(64), 64, 64).ok())
        .with_visible(!hidden)
        .build(&event_loop)
        .expect("window");

    // What the page sees: window.launcherHost (only on the launcher's own origin).
    let host = json!({
        "isApp": true,
        "version": env!("CARGO_PKG_VERSION"),
        "autoShare": settings.auto_share,
        "skipPicker": settings.skip_picker || settings.auto_share,
        "monitor": { "index": settings.monitor, "name": screens[settings.monitor].name, "width": screens[settings.monitor].width, "height": screens[settings.monitor].height, "count": screens.len() },
        "capture": true,
        "directInput": true,
    });
    let init = format!(r#"(() => {{
  if (location.origin !== {origin:?} || window.top !== window) return;
  const info = {host};
  const post = (m) => window.ipc.postMessage(JSON.stringify(m));
  // Lines from stream-capture.exe arrive here; "ready" is kept for pages that ask later.
  const listeners = new Set();
  let ready = null, gone = !info.capture;
  Object.defineProperty(window, "__launcherCapture", {{ value: (m) => {{
    if (m.t === "ready") ready = m;
    if (m.t === "exit") {{ gone = true; ready = null; }}
    for (const f of listeners) {{ try {{ f(m); }} catch (e) {{ console.error(e); }} }}
  }} }});
  window.launcherHost = Object.freeze({{
    ...info,
    input: (events) => {{ post({{ t: "input", events }}); return true; }},
    live: (on) => post({{ t: "live", on: !!on }}),
    capture: info.capture ? Object.freeze({{
      ready: () => ready,
      gone: () => gone,
      on: (f) => {{ listeners.add(f); return () => listeners.delete(f); }},
      send: (m) => post({{ t: "capture", msg: m }}),
      log: (text) => post({{ t: "log", text: String(text) }}),
    }}) : null,
  }});
  // (a reloaded page asks for "ready" again: the app only sends it once)
  if (info.capture) post({{ t: "hello" }});
}})();"#);

    let mut context = WebContext::new(Some(app_dir(true).join("WebView2")));
    let ipc_origin = origin.clone();
    let ipc_proxy = proxy.clone();
    let ipc_tx = input_tx.clone();
    let ipc_sidecar = sidecar.clone();
    let nav_origin = origin.clone();
    let title = picker_title(&screens, settings.monitor);
    let browser_args = format!(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required \
         --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows \
         {pick}",
        // (skipping Chromium's picker also skips its "share system audio" box, so it's a choice;
        // going live by itself needs it)
        pick = if settings.skip_picker || settings.auto_share { format!("--auto-select-desktop-capture-source=\"{title}\"") } else { String::new() });
    // (for testing only: lets a local tool drive the page)
    let browser_args = match arg("--debug-port").and_then(|p| p.parse::<u16>().ok()) {
        Some(port) => format!("{browser_args} --remote-debugging-port={port}"),
        None => browser_args,
    };
    let start_url = format!("{origin}/#/streaming");
    let webview = WebViewBuilder::new_with_web_context(&mut context)
        .with_url(start_url.clone())
        .with_initialization_script(init)
        .with_additional_browser_args(browser_args)
        .with_devtools(args.iter().any(|a| a == "--devtools"))
        .with_navigation_handler(move |url| same_origin(&url, &nav_origin) || url.starts_with("about:"))
        .with_new_window_req_handler(|url, _| {
            // (links open in the normal browser)
            if url.starts_with("https://") || url.starts_with("http://") {
                unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), None, None, SW_SHOWNORMAL); }
            }
            NewWindowResponse::Deny
        })
        .with_ipc_handler(move |req| {
            if !same_origin(&req.uri().to_string(), &ipc_origin) { return; }
            let Ok(msg) = serde_json::from_str::<Value>(req.body()) else { return };
            match msg.get("t").and_then(Value::as_str) {
                Some("input") => if let Some(ev) = msg.get("events").and_then(Value::as_array) {
                    if ev.len() <= 64 { let _ = ipc_tx.send(input::Msg::Events(ev.clone())); }
                },
                Some("capture") => if let (Some(sc), Some(m)) = (ipc_sidecar.lock().unwrap_or_else(|e| e.into_inner()).as_ref(), msg.get("msg")) { sc.send(m); },
                // (the page's own notes for the log: why a viewer was dropped, fallbacks)
                Some("log") => if let Some(s) = msg.get("text").and_then(Value::as_str) {
                    capture::log(&format!("page: {}", s.chars().take(300).collect::<String>()));
                },
                Some("live") => { let _ = ipc_proxy.send_event(UserEvent::Live(msg.get("on").and_then(Value::as_bool).unwrap_or(false))); }
                Some("hello") => {
                    if let Some(sc) = ipc_sidecar.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
                        sc.reset_controls();
                    }
                    let _ = ipc_proxy.send_event(UserEvent::PageLoaded);
                }
                _ => {}
            }
        })
        .build(&window)
        .expect("webview");

    // ---- the tray ----
    let open = MenuItem::new("Open Launcher Streaming", true, None);
    let auto = CheckMenuItem::new("Go live when the app opens", true, settings.auto_share, None);
    let skip = CheckMenuItem::new("Skip the screen picker when sharing from the window (no PC sound)", !settings.auto_share, settings.skip_picker || settings.auto_share, None);
    let boot = CheckMenuItem::new("Start with Windows", true, start_with_windows(), None);
    let screen_items: Vec<CheckMenuItem> = screens.iter().enumerate().map(|(i, m)| CheckMenuItem::new(
        format!("{}{} × {}{}", if screens.len() > 1 { format!("Screen {} · ", i + 1) } else { String::new() }, m.width, m.height, if m.primary { " (main)" } else { "" }),
        true, i == settings.monitor, None)).collect();
    let screen_menu = Submenu::new("Screen to share", true);
    for it in &screen_items { let _ = screen_menu.append(it); }
    let site_main = CheckMenuItem::new("Main address", true, origin == MAIN_SITE, None);
    let site_backup = CheckMenuItem::new("Backup address", true, origin == BACKUP_SITE, None);
    let site_menu = Submenu::with_items("Launcher address", true, &[&site_main, &site_backup]).expect("menu");
    let quit = MenuItem::new("Quit", true, None);
    let admin_text = |on: bool| if on { "Remove the admin-prompt helper" } else { "Let the stream click admin prompts (asks for admin once)" };
    let admin = MenuItem::new(admin_text(secure::installed()), true, None);
    let menu = Menu::with_items(&[&open, &PredefinedMenuItem::separator(), &auto, &skip, &boot, &screen_menu, &site_menu, &admin, &PredefinedMenuItem::separator(), &quit]).expect("menu");
    let tray = TrayIconBuilder::new()
        .with_menu(Box::new(menu))
        .with_menu_on_left_click(false)
        .with_tooltip("Launcher Streaming")
        .with_icon(tray_icon::Icon::from_rgba(icon_rgba(32), 32, 32).expect("tray icon"))
        .build()
        .expect("tray");

    let show = |w: &tao::window::Window| { w.set_visible(true); w.set_minimized(false); w.set_focus(); };
    // The sidecar's "ready" (or "exit"), sent again to a page that loads after it.
    let mut capture_state: Option<String> = None;
    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        let _ = (&webview, &context);
        match event {
            Event::NewEvents(StartCause::Init) => {}
            // Closing the window keeps it streaming from the tray.
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => window.set_visible(false),
            Event::UserEvent(UserEvent::Show) => show(&window),
            Event::UserEvent(UserEvent::Capture(line)) => {
                let kind = serde_json::from_str::<Value>(&line).ok().and_then(|v| v.get("t").and_then(Value::as_str).map(str::to_owned));
                if matches!(kind.as_deref(), Some("ready" | "exit")) { capture_state = Some(line.clone()); }
                let _ = webview.evaluate_script(&format!("window.__launcherCapture && window.__launcherCapture({line})"));
            }
            Event::UserEvent(UserEvent::PageLoaded) => if let Some(line) = &capture_state {
                let _ = webview.evaluate_script(&format!("window.__launcherCapture && window.__launcherCapture({line})"));
            },
            Event::LoopDestroyed => if let Some(sc) = sidecar.lock().unwrap_or_else(|e| e.into_inner()).take() { sc.quit(); },
            Event::UserEvent(UserEvent::Live(on)) => {
                let _ = tray.set_tooltip(Some(if on { "Launcher Streaming · Live" } else { "Launcher Streaming" }));
            }
            Event::UserEvent(UserEvent::Tray(TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }))
            | Event::UserEvent(UserEvent::Tray(TrayIconEvent::DoubleClick { .. })) => show(&window),
            Event::UserEvent(UserEvent::Tray(TrayIconEvent::Click { .. } | TrayIconEvent::Enter { .. })) => admin.set_text(admin_text(secure::installed())),
            Event::UserEvent(UserEvent::Menu(e)) => {
                if e.id == open.id() { show(&window); }
                else if e.id == quit.id() { *flow = ControlFlow::Exit; }
                else if e.id == auto.id() || e.id == skip.id() {
                    settings.auto_share = auto.is_checked();
                    settings.skip_picker = skip.is_checked();
                    save_settings(&settings);
                    // (the picker setting is fixed when the browser engine starts, so start again)
                    restart(&[]);
                    *flow = ControlFlow::Exit;
                }
                else if e.id == admin.id() {
                    let ffmpeg = app_dir(true).join("bin").join("ffmpeg.exe");
                    let args = if secure::installed() { "--secure-uninstall".to_owned() } else { format!("--secure-install \"{}\"", ffmpeg.display()) };
                    // (Windows asks first; the menu reads it again whenever the tray icon is touched)
                    secure::run_elevated(&args);
                }
                else if e.id == boot.id() { set_start_with_windows(boot.is_checked()); boot.set_checked(start_with_windows()); }
                else if let Some(i) = screen_items.iter().position(|it| it.id() == &e.id) {
                    for (j, it) in screen_items.iter().enumerate() { it.set_checked(j == i); }
                    if i != settings.monitor {
                        settings.monitor = i;
                        save_settings(&settings);
                        let _ = input_tx.send(input::Msg::Monitor(screens[i].clone()));
                        // (the screen picker is set when the browser engine starts, so start again)
                        restart(&[]);
                        *flow = ControlFlow::Exit;
                    }
                } else if e.id == site_main.id() || e.id == site_backup.id() {
                    let pick = if e.id == site_main.id() { MAIN_SITE } else { BACKUP_SITE };
                    site_main.set_checked(pick == MAIN_SITE);
                    site_backup.set_checked(pick == BACKUP_SITE);
                    if pick != origin {
                        settings.site = pick.into();
                        save_settings(&settings);
                        restart(&[]);
                        *flow = ControlFlow::Exit;
                    }
                }
            }
            _ => {}
        }
    });
}
