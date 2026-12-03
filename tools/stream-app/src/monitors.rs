// The PC's monitors, primary first (the same order the old helper used: index 0 = primary).
use windows::Win32::Foundation::{LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFOEXW};
use windows::core::BOOL;

#[derive(Clone, Debug)]
pub struct Monitor { pub left: i32, pub top: i32, pub width: i32, pub height: i32, pub primary: bool, pub name: String }

pub fn list() -> Vec<Monitor> {
    unsafe extern "system" fn each(m: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
        let out = unsafe { &mut *(data.0 as *mut Vec<Monitor>) };
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if unsafe { GetMonitorInfoW(m, &mut info.monitorInfo) }.as_bool() {
            let r = info.monitorInfo.rcMonitor;
            let end = info.szDevice.iter().position(|&c| c == 0).unwrap_or(info.szDevice.len());
            out.push(Monitor { left: r.left, top: r.top, width: r.right - r.left, height: r.bottom - r.top,
                primary: info.monitorInfo.dwFlags & 1 != 0, name: String::from_utf16_lossy(&info.szDevice[..end]) });
        }
        true.into()
    }
    let mut out: Vec<Monitor> = Vec::new();
    unsafe { let _ = EnumDisplayMonitors(None, None, Some(each), LPARAM(&mut out as *mut _ as isize)); }
    out.sort_by_key(|m| !m.primary);
    if out.is_empty() { out.push(Monitor { left: 0, top: 0, width: 1920, height: 1080, primary: true, name: "Screen".into() }); }
    out
}
