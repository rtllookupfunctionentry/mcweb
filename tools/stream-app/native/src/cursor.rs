use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::json;
use std::sync::Arc;
use std::time::{Duration, Instant};
use stream_capture::wire::Monitor;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::WindowsAndMessaging::*;

#[derive(Clone)]
pub struct CursorPacket {
    pub state: String,
    pub shape: Option<Arc<String>>,
    pub shape_id: u32,
}

#[derive(Default)]
pub struct CursorSource {
    handle: Option<usize>,
    shape: Option<Arc<String>>,
    shape_id: u32,
    sequence: u32,
    last: Option<(bool, i32, i32, usize, u32)>,
    sent: Option<Instant>,
}

impl CursorSource {
    pub fn sample(&mut self, monitor: &Monitor) -> Option<CursorPacket> {
        let mut info = CURSORINFO { cbSize: size_of::<CURSORINFO>() as u32, ..Default::default() };
        let visible = unsafe { GetCursorInfo(&mut info) }.is_ok()
            && info.flags == CURSOR_SHOWING;
        if visible && self.handle != Some(info.hCursor.0 as usize) {
            self.handle = Some(info.hCursor.0 as usize);
            self.shape_id = self.shape_id.wrapping_add(1);
            self.shape = cursor_image(HICON(info.hCursor.0)).map(|(png, hx, hy)| Arc::new(
                json!({"t": "cursor-shape", "id": self.shape_id, "png": png, "hx": hx, "hy": hy}).to_string()
            ));
        }
        let x = info.ptScreenPos.x.saturating_sub(monitor.left);
        let y = info.ptScreenPos.y.saturating_sub(monitor.top);
        let current = (visible, x, y, monitor.index, self.shape_id);
        if self.last == Some(current) && self.sent.is_some_and(|t| t.elapsed() < Duration::from_millis(500)) {
            return None;
        }
        self.last = Some(current);
        self.sent = Some(Instant::now());
        self.sequence = self.sequence.wrapping_add(1);
        let on_screen = visible && x >= 0 && y >= 0 && x < monitor.width as i32 && y < monitor.height as i32;
        let state = json!({
            "t": "cursor-state", "seq": self.sequence, "visible": visible,
            "id": if self.shape.is_some() { self.shape_id } else { 0 },
            "x": on_screen.then(|| (f64::from(x) + 0.5) / f64::from(monitor.width)),
            "y": on_screen.then(|| (f64::from(y) + 0.5) / f64::from(monitor.height)),
        }).to_string();
        Some(CursorPacket { state, shape: self.shape.clone(), shape_id: self.shape_id })
    }
}

fn cursor_image(icon: HICON) -> Option<(String, u32, u32)> {
    let mut info = ICONINFO::default();
    unsafe { GetIconInfo(icon, &mut info) }.ok()?;
    let monochrome = info.hbmColor.is_invalid();
    let bmp = if monochrome { info.hbmMask } else { info.hbmColor };
    let mut size = BITMAP::default();
    let read = unsafe {
        let read = GetObjectW(HGDIOBJ(bmp.0), size_of::<BITMAP>() as i32, Some((&mut size as *mut BITMAP).cast()));
        for bitmap in [info.hbmMask, info.hbmColor] {
            if !bitmap.is_invalid() { let _ = DeleteObject(HGDIOBJ(bitmap.0)); }
        }
        read
    };
    let width = size.bmWidth;
    let height = size.bmHeight / if monochrome { 2 } else { 1 };
    if read == 0 || !(1..=96).contains(&width) || !(1..=96).contains(&height) {
        return None;
    }
    let rgba = render(icon, width, height)?;
    let mut png = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png, width as u32, height as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.write_header().ok()?.write_image_data(&rgba).ok()?;
    }
    if png.len() > 14_000 { return None; }
    Some((STANDARD.encode(png), info.xHotspot.min(width as u32 - 1), info.yHotspot.min(height as u32 - 1)))
}

fn render(icon: HICON, width: i32, height: i32) -> Option<Vec<u8>> {
    let mut dib = BITMAPINFO::default();
    dib.bmiHeader = BITMAPINFOHEADER {
        biSize: size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: width, biHeight: -height, biPlanes: 1, biBitCount: 32, ..Default::default()
    };
    let mut bits = std::ptr::null_mut();
    unsafe {
        let bitmap = CreateDIBSection(None, &dib, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        let dc = CreateCompatibleDC(None);
        let draw = || {
            if dc.is_invalid() || bits.is_null() { return None; }
            let old = SelectObject(dc, HGDIOBJ(bitmap.0));
            if old.is_invalid() { return None; }
            let pixels = std::slice::from_raw_parts_mut(bits.cast::<u8>(), (width * height * 4) as usize);
            let passes = (|| {
                pixels.fill(0);
                DrawIconEx(dc, 0, 0, icon, width, height, 0, None, DI_NORMAL).ok()?;
                let _ = GdiFlush();
                let black = pixels.to_vec();
                pixels.fill(255);
                DrawIconEx(dc, 0, 0, icon, width, height, 0, None, DI_NORMAL).ok()?;
                let _ = GdiFlush();
                // The difference between drawing onto black and white gives
                // coverage for both modern alpha and legacy masked cursors.
                Some(black.chunks_exact(4).zip(pixels.chunks_exact(4)).flat_map(|(b, w)| {
                    let alpha = 255 - w[1].saturating_sub(b[1]);
                    let component = |i: usize| {
                        (u16::from(b[i]) * 255).checked_div(u16::from(alpha))
                            .unwrap_or(0).min(255) as u8
                    };
                    [component(2), component(1), component(0), alpha]
                }).collect())
            })();
            let _ = SelectObject(dc, old);
            passes
        };
        let rgba = draw();
        if !dc.is_invalid() { let _ = DeleteDC(dc); }
        let _ = DeleteObject(HGDIOBJ(bitmap.0));
        rgba
    }
}
