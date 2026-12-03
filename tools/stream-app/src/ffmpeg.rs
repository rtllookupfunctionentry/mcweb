// FFmpeg for graphics-card capture. It's 98 MB, too big to ship inside the app or as
// one file on the site, so the app fetches it once from the launcher's own site
// (<site>/streaming/ffmpeg/, made by pack-ffmpeg.mjs): gzip parts, each checked against
// the manifest's SHA-256, then the unpacked exe checked again. It's kept in
// %LOCALAPPDATA%\LauncherStreaming\bin and only fetched again when the manifest changes.

use flate2::read::GzDecoder;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use windows::Win32::Networking::WinHttp::*;
use windows::core::{HSTRING, PCWSTR, w};

const MAX_EXE: u64 = 300 * 1024 * 1024;
const MAX_PACKED: u64 = 200 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest { size: u64, sha256: String, packed_size: u64, parts: Vec<Part> }
#[derive(Deserialize)]
struct Part { file: String, size: u64, sha256: String }

fn hex(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

/// GET `path` from `origin` ("https://host[:port]"), at most `limit` bytes. `chunk` sees each
/// piece as it arrives (for progress).
fn get(origin: &str, path: &str, limit: u64, mut chunk: impl FnMut(usize)) -> Result<Vec<u8>, String> {
    let (scheme, host) = origin.split_once("://").ok_or("bad address")?;
    let https = scheme == "https";
    let (name, port) = match host.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().map_err(|_| "bad port")?),
        None => (host, if https { 443 } else { 80 }),
    };
    unsafe {
        let session = WinHttpOpen(w!("LauncherStreaming"), WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, PCWSTR::null(), PCWSTR::null(), 0);
        if session.is_null() { return Err("network unavailable".into()); }
        let _ = WinHttpSetTimeouts(session, 15_000, 15_000, 30_000, 60_000);
        let conn = WinHttpConnect(session, &HSTRING::from(name), port, 0);
        let req = if conn.is_null() { std::ptr::null_mut() } else {
            WinHttpOpenRequest(conn, w!("GET"), &HSTRING::from(path), PCWSTR::null(), PCWSTR::null(), std::ptr::null(),
                if https { WINHTTP_FLAG_SECURE } else { WINHTTP_OPEN_REQUEST_FLAGS(0) })
        };
        let result = (|| {
            if req.is_null() { return Err("couldn't reach the launcher".to_string()); }
            WinHttpSendRequest(req, None, None, 0, 0, 0).map_err(|e| e.message())?;
            WinHttpReceiveResponse(req, std::ptr::null_mut()).map_err(|e| e.message())?;
            let mut status = 0u32;
            let mut len = 4u32;
            WinHttpQueryHeaders(req, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, PCWSTR::null(),
                Some(&mut status as *mut u32 as *mut _), &mut len, std::ptr::null_mut()).map_err(|e| e.message())?;
            if status != 200 { return Err(format!("{path}: HTTP {status}")); }
            let mut body = Vec::new();
            let mut buf = vec![0u8; 256 * 1024];
            loop {
                let mut read = 0u32;
                WinHttpReadData(req, buf.as_mut_ptr() as *mut _, buf.len() as u32, &mut read).map_err(|e| e.message())?;
                if read == 0 { break; }
                body.extend_from_slice(&buf[..read as usize]);
                if body.len() as u64 > limit { return Err(format!("{path}: too large")); }
                chunk(read as usize);
            }
            Ok(body)
        })();
        for h in [req, conn, session] { if !h.is_null() { let _ = WinHttpCloseHandle(h); } }
        result
    }
}

/// Where FFmpeg is, fetching it first if needed. `progress` gets 0-100 while downloading.
pub fn ensure(origin: &str, bin: &Path, mut progress: impl FnMut(u32)) -> Result<PathBuf, String> {
    // (for testing: a given FFmpeg, or one next to the app)
    if let Some(p) = std::env::var_os("LAUNCHER_CAPTURE_FFMPEG").map(PathBuf::from) {
        if p.is_file() { return Ok(p); }
    }
    if let Some(p) = std::env::current_exe().ok().and_then(|e| Some(e.parent()?.join("ffmpeg.exe"))) {
        if p.is_file() { return Ok(p); }
    }
    let exe = bin.join("ffmpeg.exe");
    let stamp = bin.join("ffmpeg.sha256");
    let have = exe.is_file().then(|| std::fs::read_to_string(&stamp).unwrap_or_default());
    let manifest = match get(origin, "/streaming/ffmpeg/manifest.json", 64 * 1024, |_| {})
        .and_then(|b| serde_json::from_slice::<Manifest>(&b).map_err(|e| e.to_string()))
    {
        Ok(m) => m,
        // (offline: keep using the copy we have)
        Err(e) => return if have.is_some() { Ok(exe) } else { Err(e) },
    };
    if have.as_deref().map(str::trim) == Some(manifest.sha256.as_str()) { return Ok(exe); }
    if manifest.size > MAX_EXE || manifest.packed_size > MAX_PACKED || manifest.parts.is_empty()
        || manifest.parts.iter().any(|p| p.file.contains(['/', '\\']) || p.file.starts_with('.'))
    {
        return Err("bad FFmpeg manifest".into());
    }

    progress(0);
    let mut packed = Vec::with_capacity(manifest.packed_size as usize);
    let total = manifest.packed_size.max(1);
    let mut done = 0u64;
    let mut last = 0;
    for part in &manifest.parts {
        let base = packed.len();
        let body = get(origin, &format!("/streaming/ffmpeg/parts/{}", part.file), part.size, |n| {
            done += n as u64;
            let pct = (done * 100 / total).min(99) as u32;
            if pct != last { last = pct; progress(pct); }
        })?;
        if body.len() as u64 != part.size || hex(&body) != part.sha256 {
            return Err(format!("{} didn't match its checksum", part.file));
        }
        packed.extend_from_slice(&body);
        debug_assert_eq!(packed.len() - base, body.len());
    }
    let mut unpacked = Vec::with_capacity(manifest.size as usize);
    GzDecoder::new(&packed[..]).take(MAX_EXE + 1).read_to_end(&mut unpacked).map_err(|e| format!("unpacking FFmpeg: {e}"))?;
    if unpacked.len() as u64 != manifest.size || hex(&unpacked) != manifest.sha256 {
        return Err("FFmpeg didn't match its checksum".into());
    }
    std::fs::create_dir_all(bin).map_err(|e| e.to_string())?;
    let temp = bin.join("ffmpeg.exe.part");
    std::fs::write(&temp, &unpacked).map_err(|e| e.to_string())?;
    std::fs::rename(&temp, &exe).map_err(|e| e.to_string())?;
    let _ = std::fs::write(&stamp, &manifest.sha256);
    progress(100);
    Ok(exe)
}
