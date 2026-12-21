use std::sync::Arc;

use crate::{
    platform, InputInjector, InputRecord, MediaError, Result, ScreenStream, StreamConfig,
    StreamSink,
};

#[derive(Clone, Debug)]
pub struct Window {
    pub id: u64,
    pub pid: u32,
    pub name: String,
    pub controllable: bool,
}

pub struct Capture {
    pub stream: Box<dyn ScreenStream>,
    pub input: Option<Box<dyn InputInjector>>,
}

pub fn windows() -> Result<Vec<Window>> {
    platform::guest::windows()
}

pub fn thumbnail(display: Option<u64>, window: Option<&Window>) -> Result<Vec<u8>> {
    let (width, height, rgba) = platform::guest::thumbnail(display, window)?;
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    encoder
        .write_header()
        .and_then(|mut w| w.write_image_data(&rgba))
        .map_err(|_| unavailable())?;
    Ok(png)
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn thumbnail_pixels(w: u32, h: u32, pixels: &[u8]) -> Result<(u32, u32, Vec<u8>)> {
    if w < 2 || h < 2 || pixels.len() != w as usize * h as usize * 4 {
        return Err(unavailable());
    }
    let (width, height) = crate::stream_size(w, h, 400);
    let mut rgba = Vec::new();
    crate::host::scale_bgra(
        pixels,
        w as usize,
        h as usize,
        w as usize * 4,
        width as usize,
        height as usize,
        &mut rgba,
    );
    for pixel in rgba.as_chunks_mut::<4>().0 {
        pixel.swap(0, 2);
        pixel[3] = 255;
    }
    Ok((width, height, rgba))
}

pub fn unavailable() -> MediaError {
    MediaError::Failed(
        "The selected source is unavailable. Reopen it and create a new guest link.".into(),
    )
}

pub fn start(
    config: StreamConfig,
    window: Option<&Window>,
    control: bool,
    sink: Arc<dyn StreamSink>,
) -> Result<Capture> {
    if window.is_some_and(|w| control && !w.controllable) {
        return Err(MediaError::Unsupported(
            "This window cannot receive confined input. Share it view-only.".into(),
        ));
    }
    #[cfg(target_os = "linux")]
    if window.is_none_or(|w| w.id == 0) {
        return platform::guest::portal_capture(config, window.is_some(), control, sink);
    }
    if let Some(target) = window {
        return platform::guest::start(config, target, control, sink);
    }
    let id = config.display_id.ok_or_else(unavailable)?;
    let stream = crate::start_stream(config, sink)?;
    if stream.info().display.id != id {
        return Err(unavailable());
    }
    let input = if control {
        let mut injector = crate::input_injector()?;
        injector.set_display(&stream.info().display);
        Some(injector)
    } else {
        None
    };
    Ok(Capture { stream, input })
}

pub(crate) struct Position {
    pub x: f32,
    pub y: f32,
    pub width: u32,
    pub height: u32,
}

impl Position {
    pub fn new(width: u32, height: u32) -> Self {
        Self {
            x: 0.5,
            y: 0.5,
            width,
            height,
        }
    }

    pub fn update(&mut self, event: &InputRecord) {
        let (x, y) = match event {
            InputRecord::MoveTo { x, y } => (*x, *y),
            InputRecord::Move { dx, dy } => (
                self.x + dx / self.width as f32,
                self.y + dy / self.height as f32,
            ),
            _ => return,
        };
        if x.is_finite() && y.is_finite() {
            self.x = x.clamp(0.0, 1.0);
            self.y = y.clamp(0.0, 1.0);
        }
    }

    #[cfg(not(target_os = "macos"))]
    pub fn pixels(&self) -> (i16, i16) {
        (
            (self.x * self.width.saturating_sub(1) as f32) as i16,
            (self.y * self.height.saturating_sub(1) as f32) as i16,
        )
    }
}

#[cfg(not(target_os = "macos"))]
mod software {
    use super::*;
    use crate::{
        host::{now_us, scale_bgra},
        software::SoftwareEncoder,
        stream_size, DisplayInfo, StreamInfo,
    };
    use std::{
        sync::atomic::{AtomicBool, Ordering},
        time::Duration,
    };

    struct Stream {
        info: StreamInfo,
        stop: Arc<AtomicBool>,
        key: Arc<AtomicBool>,
        _audio: Option<platform::audio::AudioCapture>,
    }

    impl ScreenStream for Stream {
        fn info(&self) -> &StreamInfo {
            &self.info
        }
        fn request_keyframe(&self) {
            self.key.store(true, Ordering::Release)
        }
        fn set_bitrate(&self, _: u32) {}
    }

    impl Drop for Stream {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::Release)
        }
    }

    pub fn capture(
        window: &Window,
        size: (u32, u32),
        config: StreamConfig,
        sink: Arc<dyn StreamSink>,
        mut grab: impl FnMut() -> Result<Vec<u8>> + Send + 'static,
    ) -> Result<Box<dyn ScreenStream>> {
        let (w, h) = size;
        if w < 2 || h < 2 || w > 16384 || h > 16384 {
            return Err(unavailable());
        }
        let (width, height) = stream_size(w, h, config.max_long_edge);
        let display = DisplayInfo {
            id: window.id,
            name: window.name.clone(),
            width: w,
            height: h,
            point_width: w,
            point_height: h,
            main: false,
        };
        let info = StreamInfo {
            display,
            width,
            height,
            encoder: "openh264",
        };
        let stop = Arc::new(AtomicBool::new(false));
        let key = Arc::new(AtomicBool::new(true));
        let stream = Stream {
            info,
            stop: stop.clone(),
            key: key.clone(),
            _audio: config
                .audio
                .then(|| platform::audio::start(sink.clone()))
                .transpose()?,
        };
        let fps = config.fps.clamp(1, 30);
        let mut encoder = SoftwareEncoder::new(width, height, config.bitrate_bps, fps)?;
        let mut scaled = Vec::new();
        let mut next = move || {
            let pixels = grab()?;
            if pixels.len() != (w * h * 4) as usize {
                return Err(unavailable());
            }
            scale_bgra(
                &pixels,
                w as usize,
                h as usize,
                w as usize * 4,
                width as usize,
                height as usize,
                &mut scaled,
            );
            encoder.encode_bgra(
                &scaled,
                width as usize * 4,
                now_us(),
                key.swap(false, Ordering::AcqRel),
            )
        };
        std::thread::Builder::new()
            .name("tetra-window".into())
            .spawn(move || {
                while !stop.load(Ordering::Acquire) {
                    if sink.should_encode() {
                        match next() {
                            Ok(Some(frame)) => sink.on_video(frame),
                            Ok(None) => {}
                            Err(e) => {
                                sink.on_error(e);
                                break;
                            }
                        }
                    }
                    std::thread::sleep(Duration::from_millis(1000 / u64::from(fps)));
                }
            })
            .map_err(|_| unavailable())?;
        Ok(Box::new(stream))
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) use software::capture;
