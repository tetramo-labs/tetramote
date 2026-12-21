use crate::guest::{unavailable, Capture, Position, Window};
use crate::{DisplayInfo, InputInjector, InputRecord, Result, StreamConfig, StreamSink};
use screencapturekit::prelude::{SCContentFilter, SCShareableContent};
use std::sync::Arc;

extern "C" {
    fn tetra_window_action(
        pid: i32,
        id: u32,
        x: f32,
        y: f32,
        text: *const u8,
        length: usize,
        action: i32,
    ) -> bool;
}

pub fn windows() -> Result<Vec<Window>> {
    let content = SCShareableContent::get().map_err(|_| unavailable())?;
    Ok(content
        .windows()
        .iter()
        .filter_map(|window| {
            let owner = window.owning_application()?;
            let pid = owner.process_id() as u32;
            if pid == std::process::id()
                || !window.is_on_screen()
                || window.window_layer() != 0
                || window.frame().size.width < 2.
                || window.frame().size.height < 2.
            {
                return None;
            }
            let app = owner.application_name();
            let name = match window.title().filter(|s| !s.is_empty()) {
                Some(title) => format!("{app} — {title}"),
                None => app,
            };
            Some(Window {
                id: window.window_id().into(),
                pid,
                name,
                controllable: true,
            })
        })
        .collect())
}

pub fn thumbnail(display: Option<u64>, window: Option<&Window>) -> Result<(u32, u32, Vec<u8>)> {
    use screencapturekit::prelude::SCStreamConfiguration;
    use screencapturekit::screenshot_manager::{CGImageExt, SCScreenshotManager};
    let content = SCShareableContent::get().map_err(|_| unavailable())?;
    let (filter, w, h) = if let Some(target) = window {
        let win = content
            .windows()
            .into_iter()
            .find(|w| {
                u64::from(w.window_id()) == target.id
                    && w.owning_application()
                        .is_some_and(|app| app.process_id() as u32 == target.pid)
            })
            .ok_or_else(unavailable)?;
        let size = win.frame().size;
        (
            SCContentFilter::create().with_window(&win).build(),
            size.width as u32,
            size.height as u32,
        )
    } else {
        let screen = content
            .displays()
            .into_iter()
            .find(|d| Some(u64::from(d.display_id())) == display)
            .ok_or_else(unavailable)?;
        let exclude: Vec<_> = content
            .windows()
            .into_iter()
            .filter(|w| {
                w.owning_application()
                    .is_some_and(|app| app.process_id() as u32 == std::process::id())
            })
            .collect();
        (
            SCContentFilter::create()
                .with_display(&screen)
                .with_excluding_windows(&exclude.iter().collect::<Vec<_>>())
                .build(),
            screen.width(),
            screen.height(),
        )
    };
    let (width, height) = crate::stream_size(w, h, 400);
    let config = SCStreamConfiguration::new()
        .with_width(width)
        .with_height(height)
        .with_shows_cursor(false)
        .with_ignores_shadows_single_window(true)
        .map_err(|_| unavailable())?;
    let image = SCScreenshotManager::capture_image(&filter.map_err(|_| unavailable())?, &config)
        .map_err(|_| unavailable())?;
    Ok((
        image.width() as u32,
        image.height() as u32,
        image.rgba_data().map_err(|_| unavailable())?,
    ))
}

pub fn start(
    config: StreamConfig,
    target: &Window,
    control: bool,
    sink: Arc<dyn StreamSink>,
) -> Result<Capture> {
    let content = SCShareableContent::get().map_err(|_| unavailable())?;
    let window = content
        .windows()
        .into_iter()
        .find(|w| {
            u64::from(w.window_id()) == target.id
                && w.owning_application()
                    .is_some_and(|a| a.process_id() as u32 == target.pid)
        })
        .ok_or_else(unavailable)?;
    let filter = SCContentFilter::create()
        .with_window(&window)
        .build()
        .map_err(|_| unavailable())?;
    let frame = window.frame().size;
    let scale = f64::from(filter.point_pixel_scale()).max(1.);
    let info = DisplayInfo {
        id: target.id,
        name: target.name.clone(),
        width: (frame.width * scale) as u32,
        height: (frame.height * scale) as u32,
        point_width: frame.width as u32,
        point_height: frame.height as u32,
        main: false,
    };
    let mut input = None;
    if control {
        let injector = WindowInput {
            pid: target.pid as i32,
            id: window.window_id(),
            position: Position::new(info.point_width, info.point_height),
        };
        if !injector.action(0, "") {
            return Err(crate::MediaError::Unsupported("This window doesn’t support confined controls. Allow Accessibility or share it view-only.".into()));
        }
        input = Some(Box::new(injector) as Box<dyn InputInjector>);
    }
    Ok(Capture {
        stream: super::capture::start_filter(config, sink, info, filter, true)?,
        input,
    })
}

struct WindowInput {
    pid: i32,
    id: u32,
    position: Position,
}

impl WindowInput {
    fn action(&self, action: i32, text: &str) -> bool {
        unsafe {
            tetra_window_action(
                self.pid,
                self.id,
                self.position.x,
                self.position.y,
                text.as_ptr(),
                text.len(),
                action,
            )
        }
    }
}

impl InputInjector for WindowInput {
    fn set_display(&mut self, _: &DisplayInfo) {}
    fn handle(&mut self, record: &InputRecord) -> Result<()> {
        self.position.update(record);
        match record {
            InputRecord::Button {
                button: 0,
                down: true,
                ..
            } => {
                self.action(1, "");
            }
            InputRecord::Text(text) => {
                self.action(2, text);
            }
            InputRecord::Key {
                key_code,
                down: true,
                flags,
            } => {
                if let Some(ch) = crate::keymap::printable(*key_code, *flags) {
                    self.action(2, &ch.to_string());
                } else if *key_code == 0x33 {
                    self.action(3, "");
                }
            }
            InputRecord::Scroll { dy, .. } if *dy != 0. => {
                self.action(if *dy > 0. { 4 } else { 5 }, "");
            }
            _ => {}
        }
        Ok(())
    }
}
