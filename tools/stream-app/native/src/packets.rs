use std::io::{self, Read};

const MAX_FRAME: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct VideoFrame {
    pub data: Vec<u8>,
    pub keyframe: bool,
}

#[derive(Default)]
struct AccessUnit {
    frame: Vec<u8>,
    sps: Vec<u8>,
    pps: Vec<u8>,
    keyframe: bool,
}

impl AccessUnit {
    fn add_nal(&mut self, nal: &[u8]) {
        let Some(header) = nal.first() else { return };
        match header & 31 {
            7 => {
                self.sps = nal.to_vec();
                return;
            }
            8 => {
                self.pps = nal.to_vec();
                return;
            }
            9 => return,
            5 => self.keyframe = true,
            _ => {}
        }
        self.frame.extend([0, 0, 0, 1]);
        self.frame.extend_from_slice(nal);
    }

    fn emit(&mut self, send: &mut impl FnMut(VideoFrame)) {
        let mut data = Vec::new();
        if self.keyframe {
            for header in [&self.sps, &self.pps] {
                if !header.is_empty() {
                    data.extend([0, 0, 0, 1]);
                    data.extend_from_slice(header);
                }
            }
        }
        data.append(&mut self.frame);
        send(VideoFrame {
            data,
            keyframe: self.keyframe,
        });
        self.keyframe = false;
    }
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

// The video-only FLV pipe flushes each AVC packet independently. In particular,
// the first frame does not wait for a second desktop change or a cluster flush.
pub fn flv_h264(mut input: impl Read, mut send: impl FnMut(VideoFrame)) -> io::Result<()> {
    let mut header = [0; 13];
    input.read_exact(&mut header)?;
    if &header[..4] != b"FLV\x01" || header[5..13] != [0, 0, 0, 9, 0, 0, 0, 0] {
        return Err(invalid("Invalid FLV header"));
    }

    let mut codec = AccessUnit::default();
    let mut nal_length = 0;
    let mut tag = Vec::new();
    loop {
        let mut header = [0; 11];
        if input.read(&mut header[..1])? == 0 {
            return Ok(());
        }
        input.read_exact(&mut header[1..])?;
        let size = usize::from(header[1]) << 16 | usize::from(header[2]) << 8 | usize::from(header[3]);
        if size > MAX_FRAME {
            return Err(invalid("FLV tag exceeds limit"));
        }
        tag.resize(size, 0);
        input.read_exact(&mut tag)?;
        let mut trailer = [0; 4];
        input.read_exact(&mut trailer)?;
        if u32::from_be_bytes(trailer) as usize != size + header.len() {
            return Err(invalid("FLV tag length mismatch"));
        }
        if header[0] != 9 {
            continue;
        }
        let Some((&format, payload)) = tag.split_first() else {
            return Err(invalid("Empty FLV video tag"));
        };
        if format & 15 != 7 || payload.len() < 4 {
            return Err(invalid("Expected AVC in FLV video tag"));
        }
        let packet_type = payload[0];
        let mut units = &payload[4..];
        match packet_type {
            0 => {
                if units.len() < 7 || units[0] != 1 {
                    return Err(invalid("Invalid AVC configuration"));
                }
                nal_length = usize::from(units[4] & 3) + 1;
                let sps = usize::from(units[5] & 31);
                units = &units[6..];
                take_nals(&mut units, 2, sps, &mut codec)?;
                let (&pps, mut rest) = units.split_first().ok_or_else(|| invalid("Missing AVC PPS count"))?;
                take_nals(&mut rest, 2, usize::from(pps), &mut codec)?;
            }
            1 if nal_length > 0 => {
                while !units.is_empty() {
                    take_nals(&mut units, nal_length, 1, &mut codec)?;
                }
                if !codec.frame.is_empty() {
                    codec.emit(&mut send);
                }
            }
            2 => return Ok(()),
            _ => return Err(invalid("Unexpected FLV AVC packet type")),
        }
    }
}
fn take_nals(units: &mut &[u8], length_bytes: usize, count: usize, codec: &mut AccessUnit) -> io::Result<()> {
    for _ in 0..count {
        let (length, tail) = units.split_at_checked(length_bytes).ok_or_else(|| invalid("Missing AVC NAL length"))?;
        let length = length.iter().fold(0usize, |n, b| (n << 8) | usize::from(*b));
        let (nal, tail) = tail.split_at_checked(length).ok_or_else(|| invalid("Truncated AVC NAL"))?;
        if nal.is_empty() || codec.frame.len() + nal.len() + 4 > MAX_FRAME {
            return Err(invalid("Invalid AVC access unit"));
        }
        codec.add_nal(nal);
        *units = tail;
    }
    Ok(())
}

/// FFmpeg emits one Ogg Opus stream. Lacing handles packets spanning pages.
pub fn opus_packets(mut input: impl Read, mut send: impl FnMut(Vec<u8>)) -> io::Result<()> {
    let mut packet = Vec::new();
    loop {
        let mut header = [0_u8; 27];
        if input.read(&mut header[..1])? == 0 {
            return Ok(());
        }
        input.read_exact(&mut header[1..])?;
        if &header[..5] != b"OggS\0" {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Invalid Ogg page",
            ));
        }
        let count = header[26] as usize;
        let mut lacing = [0_u8; 255];
        input.read_exact(&mut lacing[..count])?;
        for &size in &lacing[..count] {
            let at = packet.len();
            if at > MAX_FRAME {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Opus packet exceeds limit",
                ));
            }
            packet.resize(at + size as usize, 0);
            input.read_exact(&mut packet[at..])?;
            if size != 255 {
                if packet.is_empty()
                    || packet.starts_with(b"OpusHead")
                    || packet.starts_with(b"OpusTags")
                {
                    packet.clear();
                } else {
                    send(std::mem::take(&mut packet));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flv_emits_complete_frames_before_the_next_read_and_repeats_sps_pps() {
        use std::cell::Cell;

        fn tag(bytes: &mut Vec<u8>, body: &[u8]) {
            bytes.extend([9, 0, 0, body.len() as u8, 0, 0, 0, 0, 0, 0, 0]);
            bytes.extend(body);
            bytes.extend((body.len() as u32 + 11).to_be_bytes());
        }
        let mut bytes = b"FLV\x01\x01\x00\x00\x00\x09\x00\x00\x00\x00".to_vec();
        tag(&mut bytes, &[0x17, 0, 0, 0, 0, 1, 0x42, 0xe0, 0x1f, 0xff, 0xe1,
            0, 4, 0x67, 0x42, 0xe0, 0x1f, 1, 0, 2, 0x68, 0xab]);
        tag(&mut bytes, &[0x17, 1, 0, 0, 0, 0, 0, 0, 2, 0x65, 0x02]);
        tag(&mut bytes, &[0x27, 1, 0, 0, 0, 0, 0, 0, 2, 0x41, 0x02]);
        tag(&mut bytes, &[0x17, 1, 0, 0, 0, 0, 0, 0, 2, 0x65, 0x04]);
        let emitted = Cell::new(0);
        struct OneByte<'a> { bytes: &'a [u8], emitted: &'a Cell<usize> }
        impl Read for OneByte<'_> {
            fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
                if self.bytes.is_empty() { assert_eq!(self.emitted.get(), 3); }
                self.bytes.read(&mut out[..1])
            }
        }
        let mut frames = Vec::new();
        flv_h264(OneByte { bytes: &bytes, emitted: &emitted }, |frame| {
            frames.push(frame);
            emitted.set(frames.len());
        }).unwrap();
        assert_eq!(frames.iter().map(|f| f.keyframe).collect::<Vec<_>>(), [true, false, true]);
        assert_eq!(&frames[2].data, &[0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f,
            0, 0, 0, 1, 0x68, 0xab, 0, 0, 0, 1, 0x65, 0x04]);
    }

    #[test]
    fn ogg_discards_headers_and_reassembles_payload() {
        fn page(lace: &[u8], payload: &[u8]) -> Vec<u8> {
            let mut page = vec![0; 27];
            page[..4].copy_from_slice(b"OggS");
            page[26] = lace.len() as u8;
            page.extend(lace);
            page.extend(payload);
            page
        }
        let mut input = page(&[8, 255], &[b"OpusHead".as_slice(), &[7; 255]].concat());
        input.extend(page(&[3, 2], &[8, 8, 8, 9, 9]));
        let mut packets = Vec::new();
        opus_packets(&input[..], |packet| packets.push(packet)).unwrap();
        assert_eq!(packets, [[&[7; 255][..], &[8, 8, 8]].concat(), vec![9, 9]]);
    }
}
