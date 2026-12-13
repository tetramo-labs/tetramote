//! Relaunches the app when Screen Recording or Accessibility comes on while it runs, since macOS applies a Screen
//! Recording grant to a process only when it launches.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::AppHandle;
use tetra_media::Permissions;

const SETTLE: Duration = Duration::from_secs(2);

pub fn should_relaunch(at_launch: Permissions, now: Permissions, unchanged_for: Duration) -> bool {
    let granted = (now.screen_recording && !at_launch.screen_recording)
        || (now.accessibility && !at_launch.accessibility);
    granted && unchanged_for >= SETTLE
}

pub struct Relaunch {
    app: AppHandle,
    marker: PathBuf,
    at_launch: Permissions,
    latest: Mutex<(Permissions, Instant)>,
    started: AtomicBool,
    pub relaunched: bool,
}

impl Relaunch {
    pub fn new(app: AppHandle, marker: PathBuf, now: Permissions) -> Arc<Self> {
        let relaunched_with = take_relaunched_with(&marker);
        Arc::new(Self {
            app,
            marker,
            at_launch: at_launch_or_relaunched_with(now, relaunched_with),
            latest: Mutex::new((now, Instant::now())),
            started: AtomicBool::new(false),
            relaunched: relaunched_with.is_some(),
        })
    }

    pub fn observe(self: &Arc<Self>, now: Permissions) {
        {
            let mut latest = self.latest.lock().unwrap();
            if latest.0 == now {
                return;
            }
            *latest = (now, Instant::now());
        }
        let this = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(SETTLE);
            this.check();
        });
    }

    fn check(&self) {
        let (now, since) = *self.latest.lock().unwrap();
        if !should_relaunch(self.at_launch, now, since.elapsed())
            || self.started.swap(true, Ordering::SeqCst)
        {
            return;
        }
        if let Err(e) = write_relaunched_with(&self.marker, now) {
            log::warn!("Tetramote didn't relaunch for the new permission because it couldn't save them ({e}). Quit and reopen it.");
            return;
        }
        log::info!("Relaunching so macOS applies the new permission");
        self.app.request_restart();
    }
}

fn write_relaunched_with(path: &Path, now: Permissions) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let marker =
        json!({"screenRecording": now.screen_recording, "accessibility": now.accessibility});
    std::fs::write(path, marker.to_string())
}

fn at_launch_or_relaunched_with(
    now: Permissions,
    relaunched_with: Option<Permissions>,
) -> Permissions {
    relaunched_with.map_or(now, |p| Permissions {
        screen_recording: now.screen_recording || p.screen_recording,
        accessibility: now.accessibility || p.accessibility,
    })
}

fn take_relaunched_with(path: &Path) -> Option<Permissions> {
    let text = std::fs::read_to_string(path).ok()?;
    let _ = std::fs::remove_file(path);
    let v: Value = serde_json::from_str(&text).unwrap_or_default();
    Some(Permissions {
        screen_recording: v["screenRecording"].as_bool().unwrap_or(false),
        accessibility: v["accessibility"].as_bool().unwrap_or(false),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const OFF: Permissions = Permissions {
        screen_recording: false,
        accessibility: false,
    };
    const SCREEN: Permissions = Permissions {
        screen_recording: true,
        accessibility: false,
    };
    const INPUT: Permissions = Permissions {
        screen_recording: false,
        accessibility: true,
    };
    const BOTH: Permissions = Permissions {
        screen_recording: true,
        accessibility: true,
    };

    #[test]
    fn relaunches_two_seconds_after_a_permission_comes_on() {
        assert!(should_relaunch(OFF, SCREEN, Duration::from_secs(2)));
        assert!(should_relaunch(OFF, INPUT, Duration::from_secs(5)));
        assert!(should_relaunch(SCREEN, BOTH, Duration::from_secs(2)));
        assert!(should_relaunch(OFF, BOTH, Duration::from_secs(2)));
    }

    #[test]
    fn waits_while_the_permissions_are_still_changing() {
        assert!(!should_relaunch(OFF, SCREEN, Duration::ZERO));
        assert!(!should_relaunch(OFF, SCREEN, Duration::from_millis(1999)));
    }

    #[test]
    fn never_relaunches_for_a_revoke_or_what_was_on_at_launch() {
        assert!(!should_relaunch(BOTH, SCREEN, Duration::from_secs(60)));
        assert!(!should_relaunch(BOTH, OFF, Duration::from_secs(60)));
        assert!(!should_relaunch(SCREEN, SCREEN, Duration::from_secs(60)));
        assert!(!should_relaunch(SCREEN, OFF, Duration::from_secs(60)));
        assert!(!should_relaunch(OFF, OFF, Duration::from_secs(60)));
    }

    #[test]
    fn a_relaunched_app_never_relaunches_again_for_the_same_grant() {
        assert!(!should_relaunch(
            at_launch_or_relaunched_with(OFF, Some(SCREEN)),
            SCREEN,
            Duration::from_secs(60)
        ));
        assert!(should_relaunch(
            at_launch_or_relaunched_with(OFF, Some(SCREEN)),
            BOTH,
            Duration::from_secs(2)
        ));
        assert_eq!(at_launch_or_relaunched_with(INPUT, None), INPUT);
    }

    #[test]
    fn the_marker_is_written_into_a_missing_config_dir_and_read_once() {
        let dir = std::env::temp_dir().join(format!("tetramote-relaunch-{}", std::process::id()));
        let path = dir.join("settings.relaunch.json");
        write_relaunched_with(&path, SCREEN).unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            r#"{"accessibility":false,"screenRecording":true}"#
        );
        assert_eq!(take_relaunched_with(&path), Some(SCREEN));
        assert_eq!(take_relaunched_with(&path), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
