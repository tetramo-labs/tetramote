use serde_json::{json, Value};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tetra_core::Host;

#[derive(Default)]
pub struct SessionTools {
    #[cfg(target_os = "macos")]
    workspace: Option<tetra_media::Workspace>,
    #[cfg(target_os = "macos")]
    apps: String,
    #[cfg(target_os = "linux")]
    _awake: Option<tetra_media::Awake>,
}

impl SessionTools {
    pub fn start(app: &tauri::AppHandle, host: &Host) -> Self {
        let files = app.path().download_dir().is_ok_and(|dir| {
            let handle = app.clone();
            host.serve_files(dir.join("Tetramote"), move || {
                handle
                    .dialog()
                    .file()
                    .set_title("Send a file to the connected device")
                    .blocking_pick_file()?
                    .into_path()
                    .ok()
            })
        });
        let capabilities = json!({"t":"tools", "platform":std::env::consts::OS, "files":files});
        host.send_control(capabilities.to_string().as_bytes());
        Self {
            #[cfg(target_os = "macos")]
            workspace: Some(tetra_media::Workspace::default()),
            #[cfg(target_os = "macos")]
            apps: String::new(),
            #[cfg(target_os = "linux")]
            _awake: tetra_media::Awake::hold()
                .map_err(|e| log::warn!("Couldn't inhibit idle sleep: {e}"))
                .ok(),
        }
    }

    #[cfg(target_os = "macos")]
    pub fn control(&mut self, display: Option<u64>, v: &Value) -> Option<Value> {
        let workspace = self.workspace.as_mut()?;
        let action = v["t"].as_str()?;
        let ok = match action {
            "getApps" => {
                let list = workspace.apps();
                if list == self.apps && v["refresh"] != true {
                    return None;
                }
                let apps: Value = serde_json::from_str(&list).ok()?;
                self.apps = list;
                return Some(json!({"t":"apps","apps":apps}));
            }
            "activateApp" => v["id"]
                .as_i64()
                .and_then(|n| i32::try_from(n).ok())
                .is_some_and(|id| workspace.activate(id)),
            "fitWindow" => {
                if let Some(rect) = display.and_then(|id| {
                    workspace.fit(id as u32, v["width"].as_f64()?, v["height"].as_f64()?)
                }) {
                    return Some(json!({"t":"window","rect":rect,"displayId":display}));
                }
                false
            }
            "restoreWindows" => {
                workspace.restore();
                return Some(json!({"t":"window","rect":null}));
            }
            "mediaKey" => workspace.media_key(v["key"].as_str()?),
            _ => return None,
        };
        (!ok).then(|| json!({"t":"actionFailed","action":action}))
    }

    #[cfg(not(target_os = "macos"))]
    pub fn control(&mut self, _: Option<u64>, _: &Value) -> Option<Value> {
        None
    }
}
