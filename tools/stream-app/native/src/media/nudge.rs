//! Screen capture through Windows Graphics Capture only sends a frame when Windows
//! redraws that screen. On a still screen that means no first picture for seconds
//! (or ever), so the stream looks frozen and starting it times out.
//!
//! `Nudge` keeps a 1x1, almost transparent, click-through, top-most window at the
//! screen's corner and shows/hides it whenever the screen stops changing: showing
//! or hiding a window makes Windows redraw, and the redraw is a new frame (~45 fps). While the
//! screen changes on its own the window stays hidden, so a full-screen game keeps
//! its fast path.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::thread;
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, LWA_ALPHA, MSG,
    PM_REMOVE, PeekMessageW, RegisterClassW, SW_HIDE, SW_SHOWNOACTIVATE, SWP_NOACTIVATE,
    SetLayeredWindowAttributes, SetWindowPos, ShowWindow, TranslateMessage, WNDCLASSW,
    WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
    WS_POPUP, HWND_TOPMOST, SWP_NOSIZE, SWP_NOMOVE,
};
use windows::core::w;

/// Redraw when no frame came for this long (and no more often than this).
const QUIET: Duration = Duration::from_millis(18);

pub struct Nudge {
    stop: Arc<AtomicBool>,
    thread: Option<thread::JoinHandle<()>>,
}

impl Nudge {
    /// `frames` counts the frames the encoder has put out.
    pub fn start(left: i32, top: i32, frames: Arc<AtomicU64>) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let quit = Arc::clone(&stop);
        let thread = thread::Builder::new()
            .name("capture-nudge".into())
            .spawn(move || run(left, top, frames, quit))
            .map_err(|err| eprintln!("Capture nudge: {err}"))
            .ok();
        Self { stop, thread }
    }
}

impl Drop for Nudge {
    fn drop(&mut self) {
        self.stop.store(true, Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

unsafe extern "system" fn proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe { DefWindowProcW(hwnd, msg, w, l) }
}

fn run(left: i32, top: i32, frames: Arc<AtomicU64>, stop: Arc<AtomicBool>) {
    let hwnd = unsafe {
        let instance = GetModuleHandleW(None).unwrap_or_default();
        let class = WNDCLASSW {
            lpfnWndProc: Some(proc),
            hInstance: instance.into(),
            lpszClassName: w!("LauncherCaptureNudge"),
            ..Default::default()
        };
        // (a second register fails harmlessly: the class already exists)
        RegisterClassW(&class);
        match CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST,
            w!("LauncherCaptureNudge"),
            w!(""),
            WS_POPUP,
            left,
            top,
            1,
            1,
            None,
            None,
            Some(instance.into()),
            None,
        ) {
            Ok(h) => h,
            Err(err) => {
                eprintln!("Capture nudge window: {err}");
                return;
            }
        }
    };
    // 1/255 opacity: invisible in practice, but still a redraw.
    let _ = unsafe { SetLayeredWindowAttributes(hwnd, COLORREF(0), 1, LWA_ALPHA) };
    // Each show or hide is one redraw. Whenever no frame came for QUIET the window
    // toggles, so a still screen keeps a steady ~45 fps like the browser's own
    // capture, while a screen that changes by itself (a game, a video) at 60 fps
    // never goes that long without a frame and never sees the window.
    let mut shown = false;
    let mut nudges = 0_u64;
    let mut last_nudge = Instant::now() - QUIET;
    let mut seen = frames.load(Relaxed);
    let mut last_frame = Instant::now() - QUIET;
    while !stop.load(Relaxed) {
        unsafe {
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        let count = frames.load(Relaxed);
        if count != seen {
            (seen, last_frame) = (count, Instant::now());
        }
        if last_frame.elapsed() >= QUIET && last_nudge.elapsed() >= QUIET {
            unsafe {
                if shown {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                } else {
                    // (back on top: another top-most window may have covered the pixel)
                    let _ = SetWindowPos(
                        hwnd,
                        Some(HWND_TOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                }
            }
            shown = !shown;
            last_nudge = Instant::now();
            nudges += 1;
        }
        thread::sleep(Duration::from_millis(1));
    }
    if nudges > 0 {
        eprintln!("Capture nudge: redrew a still screen {nudges} times");
    }
    unsafe {
        let _ = DestroyWindow(hwnd);
    }
}
