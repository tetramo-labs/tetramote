mod account;
mod bitrate;
mod client;
mod clipboard;
mod commands;
mod host;
mod links;
#[cfg(target_os = "macos")]
mod login_window;
mod mesh;
mod pairing;
mod quality;
mod relaunch;
mod store;
mod system;
mod tools;
mod tray;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;

use crate::account::AccountService;
use crate::client::ClientService;
use crate::commands::AppState;
use crate::host::HostService;
use crate::relaunch::Relaunch;
use crate::store::Store;

fn open_links(app: &tauri::AppHandle, urls: impl IntoIterator<Item = String>) {
    let state = app.state::<AppState>();
    for url in urls {
        let Some(link) = url.strip_prefix("tetramote://") else {
            continue;
        };
        if let Err(message) = state.client.connect_link(link) {
            log::warn!("{message}");
        }
    }
}

pub fn run_from_args() {
    let args: Vec<String> = std::env::args().collect();
    #[cfg(target_os = "macos")]
    if let Some(dir) = args
        .iter()
        .position(|a| a == login_window::FLAG)
        .and_then(|i| args.get(i + 1))
    {
        return login_window::run(dir.into());
    }
    let _ = args;
    run()
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            open_links(app, args);
            tray::show(app);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_positioner::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .register_asynchronous_uri_scheme_protocol("thumbnail", |ctx, request, responder| {
            let picker = ctx.app_handle().get_webview_window(commands::PICKER);
            let allowed = ctx.webview_label() == commands::PICKER;
            tauri::async_runtime::spawn_blocking(move || {
                let image = picker
                    .filter(|w| {
                        allowed
                            && w.is_visible().unwrap_or(false)
                            && !w.is_minimized().unwrap_or(true)
                    })
                    .and_then(|_| {
                        host::guests::thumbnail(request.uri().path().trim_start_matches('/'))
                    });
                responder.respond(
                    tauri::http::Response::builder()
                        .status(if image.is_some() { 200 } else { 404 })
                        .header("Content-Type", "image/png")
                        .header("Cache-Control", "no-store")
                        .body(image.unwrap_or_default())
                        .unwrap(),
                );
            });
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let store = Arc::new(Store::open(app.path().app_config_dir()?));
            let relaunch = Relaunch::new(
                app.handle().clone(),
                store.relaunch_path(),
                host::permissions(),
            );
            let handle = app.handle().clone();
            let watch = relaunch.clone();
            let host = HostService::new(
                Some(app.handle().clone()),
                Box::new(move |state| {
                    watch.observe(tetra_media::Permissions {
                        screen_recording: state.screen_recording,
                        accessibility: state.accessibility,
                    });
                    let _ = handle.emit("host-state", state);
                }),
                store.clone(),
            );
            let own = host.clone();
            let client = ClientService::new(Some(app.handle().clone()), store.clone(), move || {
                own.endpoint_id()
            });
            let account = AccountService::new(app.handle().clone(), store.clone(), host.clone());
            let recorder = account.clone();
            client.on_change(Box::new(move |changes| recorder.record(changes)));
            let (listener, viewer) = (account.clone(), client.clone());
            host.on_account(Box::new(move |change| match change {
                host::AccountChange::Synced => {
                    viewer.emit();
                    listener.emit();
                }
                host::AccountChange::Own => listener.sync_now(),
            }));
            host.start();
            client.start();
            let mesh = mesh::Access::default();
            mesh.sync(&host, &store);
            app.manage(AppState {
                mesh,
                host,
                client,
                account,
                store,
                file_dialog: AtomicBool::new(false),
            });
            tray::install(app.handle())?;

            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                open_links(&handle, event.urls().into_iter().map(|u| u.to_string()));
            });
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                open_links(app.handle(), urls.into_iter().map(|u| u.to_string()));
            }
            if let Ok(link) = std::env::var("TETRAMOTE_CONNECT") {
                open_links(app.handle(), [link]);
            }
            if relaunch.relaunched || std::env::var("TETRAMOTE_SHOW_POPOVER").is_ok() {
                tray::show(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| match (window.label(), event) {
            (tray::POPOVER, WindowEvent::Focused(false)) => {
                let dialog_open = window
                    .app_handle()
                    .state::<AppState>()
                    .file_dialog
                    .load(Ordering::SeqCst);
                if !dialog_open && std::env::var("TETRAMOTE_SHOW_POPOVER").is_err() {
                    let _ = window.hide();
                }
            }
            (client::VIEWER, WindowEvent::Destroyed) => {
                window.app_handle().state::<AppState>().client.disconnect();
            }
            (client::VIEWER, WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }) => {
                window
                    .app_handle()
                    .state::<AppState>()
                    .client
                    .viewer_resized();
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            mesh::mesh_status,
            mesh::mesh_allow,
            mesh::mesh_connect,
            commands::host_state,
            commands::open_guest_picker,
            commands::guest_sources,
            commands::guest_create,
            commands::guest_stop,
            commands::guest_decide,
            commands::host_new_link,
            commands::host_remove,
            commands::host_disconnect,
            commands::request_permission,
            commands::settings_get,
            commands::set_relay,
            commands::client_state,
            commands::client_connect_link,
            commands::client_connect_saved,
            commands::client_forget,
            commands::client_export_links,
            commands::client_import_links,
            commands::client_disconnect,
            commands::viewer_attach,
            commands::viewer_input,
            commands::viewer_apps,
            commands::viewer_select_display,
            commands::viewer_set_audio,
            commands::viewer_set_hide_local_pointer,
            commands::viewer_set_keyboard_mode,
            commands::viewer_set_stream_quality,
            commands::viewer_keyframe,
            commands::account_state,
            commands::account_create,
            commands::account_join,
            commands::account_leave,
            commands::account_sync,
            commands::app_quit,
            commands::login_window_get,
            commands::login_window_set,
        ])
        .build(tauri::generate_context!())
        .expect("Tetramote failed to start")
        .run(|_app, event| {
            if let RunEvent::ExitRequested {
                api, code: None, ..
            } = event
            {
                api.prevent_exit();
            }
        });
}
