use std::sync::Arc;

pub use tetra_core::input::InputRecord;

pub mod guest;
#[cfg(any(target_os = "windows", target_os = "linux", test))]
mod host;
mod opus;
pub mod playback;
mod pointer;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
pub mod software;
pub mod test_pattern;
#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "linux")]
use linux as platform;
#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(target_os = "windows")]
use windows as platform;

pub use opus::{OpusDecoder, OpusEncoder, OPUS_CHANNELS, OPUS_FRAME_SAMPLES, OPUS_SAMPLE_RATE};
pub use pointer::PointerShape;

#[derive(Debug, thiserror::Error)]
pub enum MediaError {
    #[error("{0}")]
    PermissionDenied(String),
    #[error("{0}")]
    Unsupported(String),
    #[error("{0}")]
    Failed(String),
}

pub type Result<T> = std::result::Result<T, MediaError>;

#[derive(Debug, Clone, PartialEq)]
pub struct DisplayInfo {
    pub id: u64,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub point_width: u32,
    pub point_height: u32,
    pub main: bool,
}

#[derive(Debug, Clone)]
pub struct StreamConfig {
    pub display_id: Option<u64>,
    pub max_long_edge: u32,
    pub fps: u32,
    pub bitrate_bps: u32,
    pub audio: bool,
    pub cursor: bool,
}

impl Default for StreamConfig {
    fn default() -> Self {
        Self {
            display_id: None,
            max_long_edge: 2560,
            fps: 60,
            bitrate_bps: 8_000_000,
            audio: true,
            cursor: true,
        }
    }
}

/// Even sides, as H.264's 4:2:0 subsampling needs.
pub(crate) fn stream_size(width: u32, height: u32, max_long_edge: u32) -> (u32, u32) {
    let long_edge = width.max(height);
    let fit = |side: u32| {
        if long_edge > max_long_edge {
            (u64::from(side) * u64::from(max_long_edge) / u64::from(long_edge)) as u32
        } else {
            side
        }
    };
    let even = |side: u32| (fit(side) & !1).max(2);
    (even(width), even(height))
}

#[derive(Debug, Clone, PartialEq)]
pub struct StreamInfo {
    pub display: DisplayInfo,
    pub width: u32,
    pub height: u32,
    pub encoder: &'static str,
}

/// One H.264 access unit in Annex B form; keyframes carry SPS and PPS in band.
#[derive(Debug, Clone)]
pub struct EncodedFrame {
    pub data: Vec<u8>,
    pub keyframe: bool,
    pub pts_us: u64,
}

/// One 20 ms Opus packet, 48 kHz stereo.
#[derive(Debug, Clone)]
pub struct AudioPacket {
    pub data: Vec<u8>,
    pub pts_us: u64,
}

pub trait StreamSink: Send + Sync {
    /// False drops the captured frame before it is encoded, which keeps the
    /// reference chain intact while the network catches up.
    fn should_encode(&self) -> bool;
    fn on_video(&self, frame: EncodedFrame);
    fn on_audio(&self, packet: AudioPacket);
    fn on_error(&self, error: MediaError);
    /// Called with the pointer's first image and then on each change; never
    /// on a platform that can't read the pointer's image.
    fn on_pointer(&self, _shape: PointerShape) {}
}

/// Dropping it stops capture and encoding.
pub trait ScreenStream: Send {
    fn info(&self) -> &StreamInfo;
    fn request_keyframe(&self);
    fn set_bitrate(&self, bps: u32);
    /// Whether the pointer is drawn into the picture. A platform that can't
    /// change it mid-stream keeps drawing it.
    fn set_cursor(&self, _shown: bool) {}
}

pub fn displays() -> Result<Vec<DisplayInfo>> {
    platform::displays()
}

pub fn start_stream(
    config: StreamConfig,
    sink: Arc<dyn StreamSink>,
) -> Result<Box<dyn ScreenStream>> {
    platform::start_stream(config, sink)
}

pub trait InputInjector: Send {
    fn set_display(&mut self, display: &DisplayInfo);
    fn handle(&mut self, record: &InputRecord) -> Result<()>;
}

pub fn input_injector() -> Result<Box<dyn InputInjector>> {
    platform::input_injector()
}

/// Platforms without these gates report everything granted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Permissions {
    pub screen_recording: bool,
    pub accessibility: bool,
}

pub fn permissions() -> Permissions {
    platform::permissions()
}

pub fn request_screen_recording() {
    platform::request_screen_recording()
}

pub fn request_accessibility() {
    platform::request_accessibility()
}

pub fn mac_key_code(dom_code: &str) -> Option<u16> {
    keymap::mac_key_code(dom_code)
}

pub mod keymap;

#[cfg(target_os = "macos")]
pub use macos::workspace::Workspace;

#[cfg(target_os = "linux")]
pub use linux::awake::Awake;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_displays_that_fit() {
        assert_eq!(stream_size(1920, 1080, 2560), (1920, 1080));
        assert_eq!(stream_size(2560, 1600, 2560), (2560, 1600));
    }

    #[test]
    fn scales_the_long_edge_down() {
        assert_eq!(stream_size(3024, 1964, 2560), (2560, 1662));
        assert_eq!(stream_size(3840, 2160, 2560), (2560, 1440));
        assert_eq!(stream_size(5120, 2880, 2560), (2560, 1440));
        assert_eq!(stream_size(3456, 2234, 2560), (2560, 1654));
        assert_eq!(stream_size(1964, 3024, 2560), (1662, 2560));
        assert_eq!(stream_size(1440, 2560, 1280), (720, 1280));
    }

    #[test]
    fn makes_sides_even() {
        assert_eq!(stream_size(1365, 767, 2560), (1364, 766));
        assert_eq!(stream_size(1, 1, 2560), (2, 2));
    }
}
