use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};

pub const INPUT: &str = "desktop-input";
pub const KEYS: &str = "desktop-keys";
pub const CURSOR: &str = "desktop-cursor";
pub const MAX_PEERS: usize = 8;
pub const RELAY_VIDEO_KBPS: u32 = 5500;

#[derive(Debug, Deserialize)]
#[serde(tag = "t", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Command {
    Configure {
        monitor: usize,
        width: u32,
        height: u32,
        fps: u32,
        kbps: u32,
        audio: bool,
        #[serde(default)]
        client_cursor: bool,
    },
    StartPeer {
        peer: String,
        ice_servers: Vec<IceServer>,
        relay_only: bool,
        kbps: u32,
        fps: u32,
        scale_down: f64,
        #[serde(default)]
        separate_keys: bool,
        #[serde(default)]
        camera_allowed: bool,
    },
    Answer {
        peer: String,
        sdp: String,
    },
    Send {
        peer: String,
        channel: Channel,
        data: String,
    },
    StopPeer {
        peer: String,
    },
    Keyframe,
    Quit,
}

#[derive(Clone, Debug, Deserialize)]
pub struct IceServer {
    pub urls: Urls,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub credential: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum Urls {
    Single(String),
    Multiple(Vec<String>),
}

impl Urls {
    pub fn into_vec(self) -> Vec<String> {
        match self {
            Self::Single(v) => vec![v],
            Self::Multiple(v) => v,
        }
    }

    pub fn has_turn(&self) -> bool {
        let is_turn = |url: &str| url.starts_with("turn:") || url.starts_with("turns:");
        match self {
            Self::Single(v) => is_turn(v),
            Self::Multiple(v) => v.iter().any(|v| is_turn(v)),
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub enum Channel {
    #[serde(rename = "desktop-input")]
    Input,
    #[serde(rename = "desktop-keys")]
    Keys,
    #[serde(rename = "desktop-cursor")]
    Cursor,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Profile {
    pub monitor: usize,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub kbps: u32,
    pub audio: bool,
    pub client_cursor: bool,
}

impl Default for Profile {
    fn default() -> Self {
        Self {
            monitor: 0,
            width: 1920,
            height: 1080,
            fps: 60,
            kbps: 12000,
            audio: true,
            client_cursor: false,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct PeerLimits {
    pub fps: u32,
    pub kbps: u32,
    pub scale_down: f64,
    pub relay_only: bool,
}

impl Profile {
    pub fn validate(self, monitor_count: usize) -> Result<Self> {
        if self.monitor >= monitor_count
            || !(2..=3840).contains(&self.width)
            || !(2..=2160).contains(&self.height)
            || self.width % 2 != 0
            || self.height % 2 != 0
            || !(1..=60).contains(&self.fps)
            || !(100..=32000).contains(&self.kbps)
        {
            bail!("Invalid monitor or capture profile");
        }
        Ok(self)
    }

    pub fn for_peers(self, peers: impl IntoIterator<Item = PeerLimits>) -> Result<Self> {
        let mut scale = 1.0_f64;
        let mut profile = self;
        for peer in peers {
            if !(1..=60).contains(&peer.fps)
                || !(100..=32000).contains(&peer.kbps)
                || !(1.0..=8.0).contains(&peer.scale_down)
            {
                bail!("Invalid viewer quality settings");
            }
            scale = scale.max(peer.scale_down);
            profile.fps = profile.fps.min(peer.fps);
            profile.kbps = profile.kbps.min(peer.kbps);
            if peer.relay_only {
                profile.fps = profile.fps.min(30);
                profile.kbps = profile.kbps.min(RELAY_VIDEO_KBPS);
            }
        }
        let scaled = |v| (((v as f64 / scale) as u32) & !1).max(2);
        profile.width = scaled(profile.width);
        profile.height = scaled(profile.height);
        Ok(profile)
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Monitor {
    pub index: usize,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
    #[serde(skip)]
    pub handle: usize,
    #[serde(skip)]
    pub left: i32,
    #[serde(skip)]
    pub top: i32,
}

#[derive(Debug, Serialize)]
#[serde(tag = "t", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Event {
    Ready {
        encoders: Vec<String>,
        monitors: Vec<Monitor>,
    },
    Offer {
        peer: String,
        sdp: String,
    },
    State {
        peer: String,
        state: &'static str,
    },
    Input {
        peer: String,
        channel: Channel,
        data: String,
        received_us: Option<u64>,
    },
    Stats {
        peer: String,
        fps: u64,
        kbps: u64,
        encode_ms: Option<f64>,
        rtt_ms: Option<f64>,
    },
    Error {
        message: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_and_preserves_the_stage_one_contract() {
        let start = serde_json::from_str::<Command>(r#"{"t":"start-peer","peer":"p","iceServers":[{"urls":"turn:x","username":"u","credential":"w"}],"relayOnly":true,"kbps":12000,"fps":60,"scaleDown":1.5}"#).unwrap();
        let Command::StartPeer {
            ice_servers,
            relay_only,
            ..
        } = start
        else {
            panic!()
        };
        assert!(relay_only && ice_servers[0].urls.has_turn());
        let original = r#"{  "t": "move", "x": 0.25 }"#;
        let event = Event::Input {
            peer: "id".into(),
            channel: Channel::Cursor,
            data: original.into(),
            received_us: None,
        };
        let json = serde_json::to_value(event).unwrap();
        assert_eq!(json["channel"], "desktop-cursor");
        assert_eq!(json["data"], original);
    }

    #[test]
    fn shared_profile_honors_relay_limits_and_even_dimensions() {
        let actual = Profile::default()
            .for_peers([PeerLimits {
                fps: 60,
                kbps: 12000,
                scale_down: 1.5,
                relay_only: true,
            }])
            .unwrap();
        assert_eq!(
            (actual.width, actual.height, actual.fps, actual.kbps),
            (1280, 720, 30, RELAY_VIDEO_KBPS)
        );
    }
}
