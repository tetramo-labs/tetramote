mod audio;
mod capture;
mod display;
pub(crate) mod guest;
mod input;
mod permissions;
mod pointer;
mod video;
pub mod workspace;

use std::sync::Arc;

use crate::{
    DisplayInfo, InputInjector, Permissions, Result, ScreenStream, StreamConfig, StreamSink,
};

pub fn displays() -> Result<Vec<DisplayInfo>> {
    display::displays()
}

pub fn start_stream(
    config: StreamConfig,
    sink: Arc<dyn StreamSink>,
) -> Result<Box<dyn ScreenStream>> {
    capture::start(config, sink)
}

pub fn input_injector() -> Result<Box<dyn InputInjector>> {
    Ok(Box::new(input::MacInjector::new()?))
}

pub fn permissions() -> Permissions {
    Permissions {
        screen_recording: permissions::screen_recording(),
        accessibility: permissions::accessibility(),
    }
}

pub fn request_screen_recording() {
    permissions::request_screen_recording()
}

pub fn request_accessibility() {
    permissions::request_accessibility()
}
