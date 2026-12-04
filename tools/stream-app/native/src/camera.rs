use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    path::Path,
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

use anyhow::{Context, Result, ensure};
use bytes::Bytes;

pub const CHANNEL: &str = "desktop-camera";
const PORT: u16 = 28746;
const MAX_FRAME: usize = 48 * 1024;
const FRAME_TTL: Duration = Duration::from_secs(2);
const BROWSER_SOURCE: &str = r#"<!doctype html>
<html><head><meta charset="utf-8"><title>Launcher Streaming Camera</title>
<style>html,body,img{width:100%;height:100%;margin:0;background:#000}img{object-fit:contain}</style>
</head><body><img hidden alt=""><script>
const image = document.querySelector("img");
let url;
async function update() {
  try {
    const response = await fetch(location.pathname + "/frame", {signal:AbortSignal.timeout(750)});
    if (response.status !== 200) throw new Error();
    const next = URL.createObjectURL(await response.blob());
    image.src = next;
    image.hidden = false;
    if (url) URL.revokeObjectURL(url);
    url = next;
  } catch {
    image.hidden = true;
    image.removeAttribute("src");
    if (url) URL.revokeObjectURL(url);
    url = undefined;
  }
  setTimeout(update, 90);
}
update();
</script></body></html>"#;

#[derive(Clone, Default)]
pub struct Camera(Arc<Mutex<Option<Frame>>>);

struct Frame {
    peer: String,
    bytes: Bytes,
    received: Instant,
}

impl Camera {
    pub fn start() -> Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, PORT))
            .context("could not listen for OBS on localhost")?;
        let directory = std::env::var_os("LOCALAPPDATA").context("missing LOCALAPPDATA")?;
        let directory = Path::new(&directory).join("LauncherStreaming");
        fs::create_dir_all(&directory)?;
        let token_file = directory.join("camera-url.txt");
        let prefix = format!("http://127.0.0.1:{PORT}/camera/");
        let token = match fs::read_to_string(&token_file) {
            Ok(url) => {
                let token = url
                    .trim()
                    .strip_prefix(&prefix)
                    .context("invalid camera URL")?;
                ensure!(
                    token.len() == 32 && token.bytes().all(|b| b.is_ascii_hexdigit()),
                    "invalid camera key"
                );
                token.to_owned()
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let mut random = [0u8; 16];
                getrandom::fill(&mut random).map_err(|e| anyhow::anyhow!("{e}"))?;
                let token = random
                    .iter()
                    .map(|b| format!("{b:02x}"))
                    .collect::<String>();
                fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&token_file)?
                    .write_all(format!("{prefix}{token}\r\n").as_bytes())?;
                token
            }
            Err(error) => return Err(error.into()),
        };
        let camera = Self::default();
        let frames = camera.clone();
        let route = format!("/camera/{token}");
        thread::Builder::new()
            .name("obs-camera".into())
            .spawn(move || {
                let frame_route = format!("{route}/frame");
                for mut stream in listener.incoming().flatten() {
                    let _ = serve(&mut stream, &route, &frame_route, &frames);
                }
            })?;
        eprintln!("Camera: OBS source URL saved in {}", token_file.display());
        Ok(camera)
    }

    pub fn receive(&self, peer: &str, bytes: Bytes) {
        if bytes.as_ref() == [0] {
            self.clear(peer);
            return;
        }
        if bytes.len() > MAX_FRAME
            || !bytes.starts_with(&[0xff, 0xd8])
            || !bytes.ends_with(&[0xff, 0xd9])
        {
            return;
        }
        *self.0.lock().unwrap() = Some(Frame {
            peer: peer.to_owned(),
            bytes,
            received: Instant::now(),
        });
    }

    pub fn clear(&self, peer: &str) {
        let mut frame = self.0.lock().unwrap();
        if frame.as_ref().is_some_and(|f| f.peer == peer) {
            *frame = None;
        }
    }

    fn latest(&self) -> Option<Bytes> {
        let mut frame = self.0.lock().unwrap();
        if frame
            .as_ref()
            .is_some_and(|f| f.received.elapsed() >= FRAME_TTL)
        {
            *frame = None;
        }
        frame.as_ref().map(|f| f.bytes.clone())
    }
}

fn serve(
    stream: &mut TcpStream,
    route: &str,
    frame_route: &str,
    camera: &Camera,
) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_millis(300)))?;
    stream.set_write_timeout(Some(Duration::from_millis(300)))?;
    let mut line = String::new();
    let mut request = BufReader::new(&mut *stream).take(8192);
    request.read_line(&mut line)?;
    let mut header = String::new();
    loop {
        if request.read_line(&mut header)? == 0 || header == "\r\n" {
            break;
        }
        header.clear();
    }
    let mut parts = line.split_ascii_whitespace();
    let (status, content_type, body) = match (parts.next(), parts.next()) {
        (Some("GET"), Some(path)) if path == route => (
            "200 OK",
            "text/html; charset=utf-8",
            Bytes::from_static(BROWSER_SOURCE.as_bytes()),
        ),
        (Some("GET"), Some(path)) if path == frame_route => match camera.latest() {
            Some(frame) => ("200 OK", "image/jpeg", frame),
            None => ("204 No Content", "image/jpeg", Bytes::new()),
        },
        _ => ("404 Not Found", "text/plain", Bytes::new()),
    };
    write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nCross-Origin-Resource-Policy: same-origin\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        body.len()
    )?;
    stream.write_all(&body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_current_sender_can_clear_the_frame() {
        let camera = Camera::default();
        let jpeg = Bytes::from_static(&[0xff, 0xd8, 0x01, 0xff, 0xd9]);
        camera.receive("first", jpeg.clone());
        camera.receive("second", jpeg.clone());
        camera.clear("first");
        assert_eq!(camera.latest(), Some(jpeg));
        camera.receive("second", Bytes::from_static(&[0]));
        assert_eq!(camera.latest(), None);
    }

    #[test]
    fn serves_frames_only_at_the_private_url() {
        use std::io::Read;

        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let camera = Camera::default();
        let jpeg = Bytes::from_static(&[0xff, 0xd8, 0xff, 0xd9]);
        camera.receive("viewer", jpeg.clone());
        let server = thread::spawn(move || {
            for _ in 0..3 {
                let (mut client, _) = listener.accept().unwrap();
                serve(&mut client, "/camera/key", "/camera/key/frame", &camera).unwrap();
            }
        });
        let get = |path| {
            let mut client = TcpStream::connect(address).unwrap();
            write!(client, "GET {path} HTTP/1.1\r\nHost: {address}\r\n\r\n").unwrap();
            let mut response = Vec::new();
            client.read_to_end(&mut response).unwrap();
            response
        };
        assert!(get("/camera/key").starts_with(b"HTTP/1.1 200"));
        assert!(get("/camera/other/frame").starts_with(b"HTTP/1.1 404"));
        let response = get("/camera/key/frame");
        assert!(response.starts_with(b"HTTP/1.1 200"));
        assert!(response.ends_with(&jpeg));
        server.join().unwrap();
    }

    #[test]
    fn rejects_invalid_frames_and_expires_stale_frames() {
        let camera = Camera::default();
        camera.receive("viewer", Bytes::from_static(b"not a JPEG"));
        assert_eq!(camera.latest(), None);
        let jpeg = Bytes::from_static(&[0xff, 0xd8, 0xff, 0xd9]);
        camera.receive("viewer", jpeg);
        camera.0.lock().unwrap().as_mut().unwrap().received -= FRAME_TTL;
        assert_eq!(camera.latest(), None);
    }
}
