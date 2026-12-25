pub(crate) mod audio;
pub mod awake;
mod capture;
pub(crate) mod guest;
mod input;
mod portal;

use std::sync::Arc;

use crate::{
    DisplayInfo, InputInjector, Permissions, Result, ScreenStream, StreamConfig, StreamSink,
};

// external(Linux): the portal names its screens only once a session is approved, so until then this lists a
// placeholder.
pub fn displays() -> Result<Vec<DisplayInfo>> {
    Ok(portal::displays())
}

pub fn start_stream(
    config: StreamConfig,
    sink: Arc<dyn StreamSink>,
) -> Result<Box<dyn ScreenStream>> {
    capture::start(config, sink)
}

pub fn input_injector() -> Result<Box<dyn InputInjector>> {
    Ok(Box::new(input::Injector::new()?))
}

pub fn permissions() -> Permissions {
    Permissions {
        screen_recording: true,
        accessibility: true,
    }
}

pub fn request_screen_recording() {}

pub fn request_accessibility() {}
