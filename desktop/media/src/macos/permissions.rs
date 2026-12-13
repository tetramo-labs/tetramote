//! The checks never prompt before Tetramote has asked or tried to share. Root (the login-window host) can't see a
//! user's grants through them, so it reports both as on and lets macOS refuse the capture itself.

use std::sync::atomic::{AtomicBool, Ordering};

use objc2_app_kit::NSWorkspace;
use objc2_core_foundation::{CFBoolean, CFDictionary, CFString, CFType};
use objc2_core_graphics::{CGPreflightScreenCaptureAccess, CGRequestScreenCaptureAccess};
use objc2_foundation::{NSString, NSURL};
use screencapturekit::prelude::SCShareableContent;

pub const SCREEN_RECORDING_OFF: &str = "Screen Recording is off for Tetramote. Turn it on in System Settings > Privacy & Security > Screen & System Audio Recording, then share again.";
pub const ACCESSIBILITY_OFF: &str = "Accessibility is off for Tetramote, so it can't control this Mac. Turn it on in System Settings > Privacy & Security > Accessibility.";

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> u8;
    fn AXIsProcessTrustedWithOptions(options: Option<&CFDictionary>) -> u8;
    static kAXTrustedCheckOptionPrompt: &'static CFString;
}

static ASKED: AtomicBool = AtomicBool::new(false);

fn is_root() -> bool {
    unsafe { libc::geteuid() == 0 }
}

/// `CGPreflightScreenCaptureAccess` keeps the answer the process launched with, so after Tetramote has asked, a
/// ScreenCaptureKit listing shows a grant made since. Before then it could show macOS's prompt, so it isn't tried.
pub fn screen_recording() -> bool {
    is_root()
        || CGPreflightScreenCaptureAccess()
        || (ASKED.load(Ordering::Relaxed) && SCShareableContent::get().is_ok())
}

pub fn asked_for_screen_recording() {
    ASKED.store(true, Ordering::Relaxed);
}

pub fn accessibility() -> bool {
    is_root() || unsafe { AXIsProcessTrusted() != 0 }
}

pub fn request_screen_recording() {
    asked_for_screen_recording();
    if !CGRequestScreenCaptureAccess() {
        open_settings("Privacy_ScreenCapture");
    }
}

pub fn request_accessibility() {
    let prompt: &CFType = unsafe { kAXTrustedCheckOptionPrompt };
    let yes: &CFType = CFBoolean::new(true);
    let options = CFDictionary::from_slices(&[prompt], &[yes]);
    if unsafe { AXIsProcessTrustedWithOptions(Some(options.as_opaque())) } == 0 {
        open_settings("Privacy_Accessibility");
    }
}

fn open_settings(anchor: &str) {
    let address = NSString::from_str(&format!(
        "x-apple.systempreferences:com.apple.preference.security?{anchor}"
    ));
    let opened = NSURL::URLWithString(&address)
        .is_some_and(|url| NSWorkspace::sharedWorkspace().openURL(&url));
    if !opened {
        log::warn!("System Settings didn't open at {anchor}. Open System Settings > Privacy & Security by hand.");
    }
}
