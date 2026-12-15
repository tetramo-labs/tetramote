use std::ffi::{c_char, c_void, CStr};

extern "C" {
    fn tetra_workspace_new() -> *mut c_void;
    fn tetra_workspace_drop(ptr: *mut c_void);
    fn tetra_apps(ptr: *mut c_void) -> *mut c_char;
    fn tetra_activate(pid: i32) -> bool;
    fn tetra_fit(ptr: *mut c_void, display: u32, width: f64, height: f64, rect: *mut f64) -> bool;
    fn tetra_restore(ptr: *mut c_void);
    fn tetra_media_key(key: u32) -> bool;
}

pub struct Workspace(*mut c_void);

// SAFETY: The host serializes access and the shim dispatches AppKit operations to the main queue.
unsafe impl Send for Workspace {}

impl Default for Workspace {
    fn default() -> Self {
        Self(unsafe { tetra_workspace_new() })
    }
}

impl Workspace {
    pub fn apps(&mut self) -> String {
        unsafe {
            let raw = tetra_apps(self.0);
            let json = CStr::from_ptr(raw).to_string_lossy().into_owned();
            libc::free(raw.cast());
            json
        }
    }

    pub fn activate(&mut self, pid: i32) -> bool {
        pid > 0 && unsafe { tetra_activate(pid) }
    }

    pub fn fit(&mut self, display: u32, width: f64, height: f64) -> Option<[f64; 4]> {
        let mut rect = [0.; 4];
        if !(100.0..=16384.0).contains(&width) || !(60.0..=16384.0).contains(&height) {
            return None;
        }
        unsafe { tetra_fit(self.0, display, width, height, rect.as_mut_ptr()) }.then_some(rect)
    }

    pub fn restore(&mut self) {
        unsafe { tetra_restore(self.0) }
    }

    pub fn media_key(&mut self, action: &str) -> bool {
        let keys = ["quieter", "mute", "louder", "previous", "play", "next"];
        keys.iter()
            .position(|&key| key == action)
            .is_some_and(|i| unsafe { tetra_media_key(i as u32) })
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        unsafe { tetra_workspace_drop(self.0) }
    }
}
