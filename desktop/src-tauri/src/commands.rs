use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::Serialize;
use serde_json::json;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::account::{AccountService, AccountState};
use crate::client::{ClientService, ClientState, ViewerInput};
use crate::host::{HostService, HostState};
use crate::store::{KeyboardMode, Store, StreamQuality, N0_PUBLIC_RELAYS};

pub struct AppState {
    pub mesh: crate::mesh::Access,
    pub host: Arc<HostService>,
    pub client: Arc<ClientService>,
    pub account: Arc<AccountService>,
    pub store: Arc<Store>,
    pub file_dialog: AtomicBool,
}

struct PopoverFocusGuard<'a> {
    app: &'a AppHandle,
    open: &'a AtomicBool,
}

impl<'a> PopoverFocusGuard<'a> {
    fn acquire(app: &'a AppHandle, state: &'a AppState) -> Self {
        state.file_dialog.store(true, Ordering::SeqCst);
        if let Some(window) = app.get_webview_window(crate::tray::POPOVER) {
            let _ = window.set_focus();
        }
        Self {
            app,
            open: &state.file_dialog,
        }
    }
}

impl Drop for PopoverFocusGuard<'_> {
    fn drop(&mut self) {
        self.open.store(false, Ordering::SeqCst);
        if let Some(window) = self.app.get_webview_window(crate::tray::POPOVER) {
            let _ = window.set_focus();
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    computer_name: String,
    relay_url: String,
    version: String,
    os: &'static str,
}

#[tauri::command]
pub fn host_state(state: State<AppState>) -> HostState {
    state.host.state()
}

pub const PICKER: &str = "share";

#[tauri::command]
pub async fn open_guest_picker(app: AppHandle) -> Result<(), String> {
    let window = match app.get_webview_window(PICKER) {
        Some(window) => window,
        None => tauri::WebviewWindowBuilder::new(
            &app,
            PICKER,
            tauri::WebviewUrl::App("share.html".into()),
        )
        .title("Create guest link")
        .inner_size(660., 600.)
        .min_inner_size(480., 460.)
        .center()
        .build()
        .map_err(|e| format!("Couldn’t open the sharing window ({e}). Try again."))?,
    };
    if let Some(popover) = app.get_webview_window(crate::tray::POPOVER) {
        let _ = popover.hide();
    }
    let _ = window.unminimize();
    window
        .show()
        .and_then(|_| window.set_focus())
        .map_err(|e| format!("Couldn’t show the sharing window ({e}). Try again."))
}

#[tauri::command]
pub async fn guest_sources() -> Result<Vec<crate::host::guests::Source>, String> {
    tauri::async_runtime::spawn_blocking(crate::host::guests::sources)
        .await
        .map_err(|_| "Couldn’t list windows. Refresh and try again.".to_string())?
}

#[tauri::command]
pub async fn guest_create(
    state: State<'_, AppState>,
    options: crate::host::guests::Options,
) -> Result<String, String> {
    let host = state.host.clone();
    tauri::async_runtime::spawn_blocking(move || host.create_guest(options))
        .await
        .map_err(|_| "Couldn’t start sharing. Create the link again.".to_string())?
}

#[tauri::command]
pub fn guest_stop(state: State<AppState>, id: String) {
    state.host.stop_guest(&id)
}

#[tauri::command]
pub fn guest_decide(state: State<AppState>, id: String, guest: u64, allow: bool) {
    state.host.decide_guest(&id, guest, allow)
}

#[tauri::command]
pub fn host_new_link(state: State<AppState>) -> Result<(), String> {
    state.host.new_link()
}

#[tauri::command]
pub fn host_remove(state: State<AppState>, id: String) {
    state.host.remove(&id);
}

#[tauri::command]
pub fn host_disconnect(state: State<AppState>) {
    state.host.disconnect();
}

#[tauri::command]
pub fn request_permission(kind: String) {
    match kind.as_str() {
        "screenRecording" => tetra_media::request_screen_recording(),
        "accessibility" => tetra_media::request_accessibility(),
        _ => {}
    }
}

#[tauri::command]
pub fn settings_get(app: AppHandle, state: State<AppState>) -> SettingsView {
    SettingsView {
        computer_name: crate::system::computer_name(),
        relay_url: state.store.get().relay_url,
        version: app.package_info().version.to_string(),
        os: std::env::consts::OS,
    }
}

pub fn valid_relay(url: &str) -> bool {
    let url = url.trim();
    if url == N0_PUBLIC_RELAYS {
        return true;
    }
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"));
    rest.is_some_and(|r| !r.is_empty() && !r.starts_with('/') && !r.contains(char::is_whitespace))
}

#[tauri::command]
pub fn set_relay(state: State<AppState>, url: String) -> Result<(), String> {
    if !valid_relay(&url) {
        return Err("Enter a full https:// URL, or leave it empty for the public relays.".into());
    }
    state.store.update(|s| s.relay_url = url.trim().to_string());
    let host = state.host.clone();
    let client = state.client.clone();
    std::thread::spawn(move || {
        client.restart();
        host.restart();
    });
    Ok(())
}

#[tauri::command]
pub fn client_state(state: State<AppState>) -> ClientState {
    state.client.state()
}

#[tauri::command]
pub fn client_connect_link(state: State<AppState>, link: String) -> Result<(), String> {
    state.client.connect_link(&link)
}

#[tauri::command]
pub fn client_connect_saved(state: State<AppState>, id: String) -> Result<(), String> {
    state.client.connect_saved(&id)
}

#[tauri::command]
pub async fn client_export_links(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<usize>, String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let (json, count) = crate::links::links_json(&state.store.get().hosts, now);
    if count == 0 {
        return Ok(Some(0));
    }
    let focus = PopoverFocusGuard::acquire(&app, &state);
    let picked = app
        .dialog()
        .file()
        .add_filter("Tetramote links", &["json"])
        .set_file_name("Tetramote links.json")
        .blocking_save_file();
    drop(focus);
    let Some(path) = picked else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("Saving the links failed ({e})."))?;
    Ok(Some(count))
}

#[tauri::command]
pub async fn client_import_links(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<usize>, String> {
    let focus = PopoverFocusGuard::acquire(&app, &state);
    let picked = app
        .dialog()
        .file()
        .add_filter("Tetramote links", &["json", "txt"])
        .blocking_pick_file();
    drop(focus);
    let Some(path) = picked else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    let text =
        std::fs::read_to_string(&path).map_err(|e| format!("Reading the file failed ({e})."))?;
    Ok(Some(
        state.client.import(crate::links::parse_links_json(&text)),
    ))
}

#[tauri::command]
pub fn client_forget(state: State<AppState>, id: String) {
    state.client.forget(&id);
}

#[tauri::command]
pub fn client_disconnect(state: State<AppState>) {
    state.client.disconnect();
}

#[tauri::command]
pub fn viewer_attach(state: State<AppState>, frames: Channel<InvokeResponseBody>) {
    state.client.attach(frames);
}

#[tauri::command]
pub fn viewer_input(state: State<AppState>, events: Vec<ViewerInput>) {
    state.client.input(&events);
}

#[tauri::command]
pub fn viewer_apps(state: State<AppState>, id: Option<u32>) {
    let message = match id {
        Some(id) => json!({"t":"activateApp","id":id}),
        None => json!({"t":"getApps"}),
    };
    state.client.send_control(&message);
}

#[tauri::command]
pub fn viewer_select_display(state: State<AppState>, id: u64) {
    state
        .client
        .send_control(&json!({"t": "selectDisplay", "id": id}));
}

#[tauri::command]
pub fn viewer_set_audio(state: State<AppState>, enabled: bool) {
    state.client.set_audio(enabled);
}

#[tauri::command]
pub fn viewer_set_hide_local_pointer(state: State<AppState>, hide: bool) {
    state.client.set_pointer_drawn_by_host(hide);
}

#[tauri::command]
pub fn viewer_set_keyboard_mode(state: State<AppState>, mode: KeyboardMode) {
    state.client.set_keyboard_mode(mode);
}

#[tauri::command]
pub fn viewer_set_stream_quality(state: State<AppState>, quality: StreamQuality) {
    state.client.set_stream_quality(quality);
}

#[tauri::command]
pub fn viewer_keyframe(state: State<AppState>) {
    state.client.send_control(&json!({"t": "keyframe"}));
}

#[tauri::command]
pub fn account_state(state: State<AppState>) -> AccountState {
    state.account.state()
}

#[tauri::command(async)]
pub fn account_create(state: State<AppState>) -> Result<(), String> {
    state.account.create()
}

#[tauri::command(async)]
pub fn account_join(state: State<AppState>, key: String) -> Result<(), String> {
    state.account.join(&key)
}

#[tauri::command(async)]
pub fn account_leave(state: State<AppState>) {
    state.account.leave();
    state.client.emit();
}

#[tauri::command]
pub fn account_sync(state: State<AppState>) {
    state.account.sync_now();
}

#[tauri::command]
pub fn app_quit(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::valid_relay;

    #[test]
    fn accepts_empty_and_http_urls_only() {
        assert!(valid_relay(""));
        assert!(valid_relay("https://relay.example.com"));
        assert!(valid_relay("http://10.0.0.2:3340/"));
        assert!(!valid_relay("relay.example.com"));
        assert!(!valid_relay("https://"));
        assert!(!valid_relay("ftp://relay"));
    }
}

#[tauri::command]
pub fn login_window_get(state: State<AppState>) -> bool {
    #[cfg(target_os = "macos")]
    return crate::login_window::enabled(&state.store);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = state;
        false
    }
}

// external(macOS): its password prompt blocks until it is answered, so this stays off the main thread.
#[tauri::command(async)]
pub fn login_window_set(state: State<AppState>, enabled: bool) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        if enabled {
            crate::login_window::enable(&state.store)?;
        } else {
            crate::login_window::disable(&state.store)?;
        }
        Ok(crate::login_window::enabled(&state.store))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (state, enabled);
        Err("Open at boot is only available on macOS so far.".into())
    }
}
