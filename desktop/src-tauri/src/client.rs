use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tetra_core::protocol::{EVENT_AUDIO, EVENT_CONTROL, EVENT_STATE, EVENT_VIDEO};
use tetra_core::{Client, ConnectRequest, EndpointConfig, Events};
use tetra_media::playback::AudioPlayer;
use tetra_media::InputRecord;

use tetra_core::sync::Computer;

use crate::store::{now_ms, KeyboardMode, SavedHost, Store, StreamQuality, N0_PUBLIC_RELAYS};
use crate::{clipboard, system};

pub const VIEWER: &str = "viewer";
const AUDIO_HEADER: usize = 12;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ClientStatus {
    Idle,
    Connecting {
        name: String,
    },
    Connected {
        name: String,
        path: Option<String>,
        #[serde(rename = "rttMs")]
        rtt_ms: Option<u64>,
    },
    Failed {
        name: String,
        message: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RemotePointer {
    pub png: String,
    pub width: f64,
    pub height: f64,
    pub hot_x: f64,
    pub hot_y: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientState {
    pub guest_access: Option<String>,
    pub guest_sound: bool,
    pub status: ClientStatus,
    pub hosts: Vec<SavedHost>,
    pub apps: Option<Vec<Value>>,
    pub displays: Vec<Value>,
    pub active_display: Option<u64>,
    pub video: Option<Value>,
    pub remote_status: Option<Value>,
    pub play_audio: bool,
    pub hide_local_pointer: bool,
    pub keyboard_mode: KeyboardMode,
    pub stream_quality: StreamQuality,
    pub pointer: Option<RemotePointer>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ViewerInput {
    MoveTo {
        x: f32,
        y: f32,
    },
    Button {
        button: u8,
        down: bool,
        clicks: u8,
    },
    Scroll {
        dx: f32,
        dy: f32,
    },
    Key {
        code: String,
        down: bool,
        flags: u32,
    },
    Text {
        text: String,
    },
}

impl ViewerInput {
    pub fn record(&self) -> Option<InputRecord> {
        Some(match self {
            Self::MoveTo { x, y } => InputRecord::MoveTo {
                x: x.clamp(0.0, 1.0),
                y: y.clamp(0.0, 1.0),
            },
            Self::Button {
                button,
                down,
                clicks,
            } => InputRecord::Button {
                button: *button,
                down: *down,
                clicks: (*clicks).clamp(1, 3),
            },
            Self::Scroll { dx, dy } => InputRecord::Scroll {
                dx: *dx,
                dy: *dy,
                phase: tetra_core::input::SCROLL_NONE,
            },
            Self::Key { code, down, flags } => InputRecord::Key {
                key_code: tetra_media::mac_key_code(code)?,
                down: *down,
                flags: *flags,
            },
            Self::Text { text } if !text.is_empty() => InputRecord::Text(text.clone()),
            Self::Text { .. } => return None,
        })
    }
}

struct Target {
    mesh: bool,
    guest_sound: bool,
    guest_access: Option<String>,
    id: Option<String>,
    name: String,
    ticket: String,
    secret: Option<String>,
    machine: Option<String>,
}

const RESIZE_SETTLE: Duration = Duration::from_millis(600);

fn resized_enough(sent: Option<u32>, now: Option<u32>) -> bool {
    match (sent, now) {
        (Some(sent), Some(now)) => now.abs_diff(sent) * 20 > sent,
        (None, Some(_)) => true,
        _ => false,
    }
}

struct Inner {
    attempt: u64,
    client: Option<Arc<Client>>,
    status: ClientStatus,
    target: Option<Target>,
    apps: Option<Vec<Value>>,
    displays: Vec<Value>,
    active_display: Option<u64>,
    video: Option<Value>,
    remote_status: Option<Value>,
    pointer: Option<RemotePointer>,
    sent_long_edge: Option<u32>,
    resizes: u64,
    frames: Option<Channel<InvokeResponseBody>>,
    audio: Option<AudioPlayer>,
}

pub type Recorder = Box<dyn Fn(Vec<Computer>) + Send + Sync>;

fn entry(id: &str, name: &str, secret: Option<String>, machine: Option<String>) -> Computer {
    Computer {
        id: id.into(),
        name: name.into(),
        removed: secret.is_none(),
        secret,
        updated_at: now_ms(),
        machine,
    }
}

fn drop_twins(hosts: &mut Vec<SavedHost>, id: &str, machine: Option<&str>) -> Vec<String> {
    let Some(machine) = machine else {
        return Vec::new();
    };
    let twins: Vec<String> = hosts
        .iter()
        .filter(|h| h.id != id && h.machine.as_deref() == Some(machine))
        .map(|h| h.id.clone())
        .collect();
    hosts.retain(|h| !twins.contains(&h.id));
    twins
}

pub struct ClientService {
    app: Option<AppHandle>,
    store: Arc<Store>,
    own_endpoint: Box<dyn Fn() -> Option<String> + Send + Sync>,
    record: Mutex<Option<Recorder>>,
    inner: Mutex<Inner>,
    clipboard: Mutex<clipboard::Watcher>,
}

impl ClientService {
    pub fn new(
        app: Option<AppHandle>,
        store: Arc<Store>,
        own_endpoint: impl Fn() -> Option<String> + Send + Sync + 'static,
    ) -> Arc<Self> {
        Arc::new(Self {
            app,
            store,
            own_endpoint: Box::new(own_endpoint),
            record: Mutex::new(None),
            inner: Mutex::new(Inner {
                attempt: 0,
                client: None,
                status: ClientStatus::Idle,
                target: None,
                apps: None,
                displays: Vec::new(),
                active_display: None,
                video: None,
                remote_status: None,
                pointer: None,
                sent_long_edge: None,
                resizes: 0,
                frames: None,
                audio: None,
            }),
            clipboard: Mutex::new(clipboard::Watcher::new()),
        })
    }

    pub fn start(self: &Arc<Self>) {
        let this = self.clone();
        std::thread::Builder::new()
            .name("tetra-client-tick".into())
            .spawn(move || loop {
                std::thread::sleep(Duration::from_secs(1));
                this.tick();
            })
            .expect("client tick thread");
    }

    fn viewer(&self) -> Option<WebviewWindow> {
        self.app.as_ref()?.get_webview_window(VIEWER)
    }

    pub fn state(&self) -> ClientState {
        let inner = self.inner.lock().unwrap();
        let settings = self.store.get();
        ClientState {
            guest_sound: inner.target.as_ref().is_some_and(|t| t.guest_sound),
            guest_access: inner.target.as_ref().and_then(|t| t.guest_access.clone()),
            status: inner.status.clone(),
            hosts: settings.hosts,
            apps: inner.apps.clone(),
            displays: inner.displays.clone(),
            active_display: inner.active_display,
            video: inner.video.clone(),
            remote_status: inner.remote_status.clone(),
            play_audio: settings.play_audio,
            hide_local_pointer: settings.hide_local_pointer,
            keyboard_mode: settings.keyboard_mode,
            stream_quality: settings.stream_quality,
            pointer: inner.pointer.clone(),
        }
    }

    pub fn emit(&self) {
        if let Some(app) = &self.app {
            let _ = app.emit("client-state", self.state());
        }
    }

    pub fn on_change(&self, record: Recorder) {
        *self.record.lock().unwrap() = Some(record);
    }

    fn changed(&self, changes: Vec<Computer>) {
        if let Some(record) = self.record.lock().unwrap().as_ref() {
            record(changes);
        }
    }

    pub fn connect_link(self: &Arc<Self>, link: &str) -> Result<(), String> {
        let link = tetra_core::link::parse(link).ok_or(
            "That isn't a Tetramote link. Copy it again from Tetramote on the other computer.",
        )?;
        let id = link.endpoint_id;
        if (self.own_endpoint)().as_deref() == Some(id.as_str()) {
            return Err("That's this computer's own link. Open it on the computer you want to control from.".into());
        }
        self.spawn_begin(Target {
            mesh: false,
            guest_sound: false,
            guest_access: link.secret.starts_with("guest-").then(|| "pending".into()),
            id: Some(id),
            name: link.name,
            ticket: String::new(),
            secret: Some(link.secret),
            machine: link.machine,
        });
        Ok(())
    }

    pub fn connect_mesh(self: &Arc<Self>, id: String, name: String) {
        self.spawn_begin(Target {
            mesh: true,
            guest_sound: false,
            guest_access: None,
            id: Some(id),
            name,
            ticket: String::new(),
            secret: None,
            machine: None,
        });
    }

    pub fn connect_saved(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let host = self
            .store
            .get()
            .hosts
            .into_iter()
            .find(|h| h.id == id)
            .ok_or("That computer isn't paired anymore. Pair it again with its link.")?;
        self.spawn_begin(Target {
            mesh: false,
            guest_sound: false,
            guest_access: None,
            id: Some(host.id),
            name: host.name,
            ticket: host.ticket,
            secret: host.secret,
            machine: host.machine,
        });
        Ok(())
    }

    pub fn import(&self, links: Vec<tetra_core::link::Link>) -> usize {
        let own = (self.own_endpoint)();
        let links: Vec<_> = links
            .into_iter()
            .filter(|l| {
                !l.secret.starts_with("guest-") && own.as_deref() != Some(l.endpoint_id.as_str())
            })
            .collect();
        let count = links.len();
        let mut changes: Vec<Computer> = links
            .iter()
            .map(|l| {
                entry(
                    &l.endpoint_id,
                    &l.name,
                    Some(l.secret.clone()),
                    l.machine.clone(),
                )
            })
            .collect();
        self.store.update(|s| {
            for link in links {
                for twin in drop_twins(&mut s.hosts, &link.endpoint_id, link.machine.as_deref()) {
                    changes.push(entry(&twin, "", None, None));
                }
                match s.hosts.iter_mut().find(|h| h.id == link.endpoint_id) {
                    Some(saved) => {
                        saved.secret = Some(link.secret);
                        saved.machine = link.machine.or(saved.machine.take());
                    }
                    None => s.hosts.push(SavedHost {
                        id: link.endpoint_id,
                        name: link.name,
                        ticket: String::new(),
                        last_connected_at: None,
                        secret: Some(link.secret),
                        machine: link.machine,
                    }),
                }
            }
        });
        self.changed(changes);
        self.emit();
        count
    }

    pub fn forget(&self, id: &str) {
        self.store.update(|s| s.hosts.retain(|h| h.id != id));
        self.changed(vec![entry(id, "", None, None)]);
        self.emit();
    }

    pub fn disconnect(&self) {
        let client = {
            let mut inner = self.inner.lock().unwrap();
            inner.status = ClientStatus::Idle;
            inner.attempt += 1;
            inner.target = None;
            inner.audio = None;
            inner.frames = None;
            inner.apps = None;
            inner.displays.clear();
            inner.video = None;
            inner.pointer = None;
            inner.client.clone()
        };
        if let Some(client) = client {
            client.disconnect();
        }
        if let Some(window) = self.viewer() {
            let _ = window.close();
        }
        self.emit();
    }

    pub fn restart(&self) {
        self.disconnect();
        let old = self.inner.lock().unwrap().client.take();
        if let Some(client) = old {
            tetra_core::net::runtime().block_on(client.close());
        }
    }

    pub fn attach(&self, frames: Channel<InvokeResponseBody>) {
        self.inner.lock().unwrap().frames = Some(frames);
        self.send_control(&json!({"t": "keyframe"}));
    }

    fn guest_access(&self) -> Option<String> {
        self.inner
            .lock()
            .unwrap()
            .target
            .as_ref()
            .and_then(|t| t.guest_access.clone())
    }

    pub fn input(&self, events: &[ViewerInput]) {
        if self.guest_access().is_some_and(|a| a != "control") {
            return;
        }
        let bytes: Vec<u8> = events
            .iter()
            .filter_map(ViewerInput::record)
            .flat_map(|r| r.encode())
            .collect();
        if bytes.is_empty() {
            return;
        }
        if let Some(client) = self.inner.lock().unwrap().client.clone() {
            client.send_input(&bytes);
        }
    }

    pub fn send_control(&self, message: &Value) {
        if self.guest_access().is_some()
            && !matches!(message["t"].as_str(), Some("keyframe" | "setAudio"))
        {
            return;
        }
        if let Some(client) = self.inner.lock().unwrap().client.clone() {
            client.send_control(message.to_string().as_bytes());
        }
    }

    pub fn set_audio(&self, enabled: bool) {
        self.store.update(|s| s.play_audio = enabled);
        {
            let mut inner = self.inner.lock().unwrap();
            if !enabled {
                inner.audio = None;
            }
        }
        self.send_control(&json!({"t": "setAudio", "enabled": enabled}));
        self.emit();
    }

    pub fn set_pointer_drawn_by_host(&self, drawn: bool) {
        self.store.update(|s| s.hide_local_pointer = drawn);
        self.send_cursor();
        self.emit();
    }

    pub fn set_keyboard_mode(&self, mode: KeyboardMode) {
        self.store.update(|s| s.keyboard_mode = mode);
        self.emit();
    }

    pub fn set_stream_quality(&self, quality: StreamQuality) {
        self.store.update(|s| s.stream_quality = quality);
        if self.connected() {
            self.send_stream();
        }
        self.emit();
    }

    pub fn viewer_resized(self: &Arc<Self>) {
        let resize = {
            let mut inner = self.inner.lock().unwrap();
            inner.resizes += 1;
            inner.resizes
        };
        let this = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(RESIZE_SETTLE);
            let sent = {
                let inner = this.inner.lock().unwrap();
                if inner.resizes != resize {
                    return;
                }
                inner.sent_long_edge
            };
            if !this.connected() || this.store.get().stream_quality.long_edge.is_some() {
                return;
            }
            if resized_enough(sent, this.viewer_long_edge()) {
                this.send_stream();
            }
        });
    }

    fn connected(&self) -> bool {
        matches!(
            self.inner.lock().unwrap().status,
            ClientStatus::Connected { .. }
        )
    }

    fn send_stream(&self) {
        let mut message = self.stream_prefs();
        message["t"] = "stream".into();
        self.send_control(&message);
    }

    fn viewer_long_edge(&self) -> Option<u32> {
        self.viewer()
            .and_then(|w| w.inner_size().ok())
            .map(|size| size.width.max(size.height))
    }

    fn stream_prefs(&self) -> Value {
        let settings = self.store.get();
        let max_long_edge = self.viewer_long_edge();
        self.inner.lock().unwrap().sent_long_edge = max_long_edge;
        settings
            .stream_quality
            .wire_stream_prefs(max_long_edge, settings.hide_local_pointer)
    }

    fn send_cursor(&self) {
        let shown = self.store.get().hide_local_pointer;
        self.send_control(&json!({"t": "cursor", "shown": shown}));
    }

    // external(Tauri): windows must not be created inside a synchronous command, and binding the endpoint blocks,
    // so connecting runs on its own thread.
    fn spawn_begin(self: &Arc<Self>, target: Target) {
        let attempt = {
            let mut inner = self.inner.lock().unwrap();
            inner.attempt += 1;
            inner.attempt
        };
        let this = self.clone();
        std::thread::spawn(move || {
            let name = target.name.clone();
            if let Err(message) = this.begin(target, attempt) {
                let mut inner = this.inner.lock().unwrap();
                if inner.attempt != attempt {
                    return;
                }
                inner.status = ClientStatus::Failed { name, message };
                drop(inner);
                this.emit();
            }
        });
    }

    fn begin(self: &Arc<Self>, target: Target, attempt: u64) -> Result<(), String> {
        let client = self.ensure_client()?;
        let mesh = target.mesh;
        let mut request = ConnectRequest {
            ticket: Some(target.ticket.clone()),
            endpoint_id: target.id.clone().unwrap_or_default(),
            pairing_secret: target.secret.clone(),
            device_name: system::computer_name(),
            guest: target.guest_access.is_some(),
            stream: None,
            timeout_ms: 15_000,
        };
        {
            let mut inner = self.inner.lock().unwrap();
            if inner.attempt != attempt {
                return Ok(());
            }
            if mesh {
                client.disconnect();
            }
            inner.status = ClientStatus::Connecting {
                name: target.name.clone(),
            };
            inner.target = Some(target);
            inner.apps = None;
            inner.displays.clear();
            inner.video = None;
            inner.remote_status = None;
            inner.pointer = None;
        }
        self.open_viewer();
        request.stream = Some(self.stream_prefs());
        if mesh {
            #[cfg(unix)]
            {
                let rt = tetra_core::net::runtime();
                let socket = rt.block_on(crate::mesh::dial(&request.endpoint_id))?;
                let inner = self.inner.lock().unwrap();
                if inner.attempt != attempt {
                    return Ok(());
                }
                let _guard = rt.enter();
                client.connect_mesh(request, socket);
            }
            #[cfg(not(unix))]
            return Err("Tetra Mesh needs macOS or Linux. Use a pairing link instead.".into());
        } else {
            let inner = self.inner.lock().unwrap();
            if inner.attempt != attempt {
                return Ok(());
            }
            let _guard = tetra_core::net::runtime().enter();
            client.connect(request);
        }
        self.emit();
        Ok(())
    }

    fn ensure_client(self: &Arc<Self>) -> Result<Arc<Client>, String> {
        if let Some(client) = self.inner.lock().unwrap().client.clone() {
            return Ok(client);
        }
        let key = self.store.client_key()?;
        let relay = self.store.get().relay_url;
        let (events, rx) = Events::channel();
        let config = EndpointConfig {
            secret_key: key,
            relay_url: Some(relay).filter(|r| r.trim() != N0_PUBLIC_RELAYS),
            local_only: false,
        };
        let client = Arc::new(
            tetra_core::net::runtime()
                .block_on(Client::start(config, events))
                .map_err(|e| format!("Connecting couldn't start: {e}"))?,
        );
        self.inner.lock().unwrap().client = Some(client.clone());
        let this = self.clone();
        std::thread::Builder::new()
            .name("tetra-client".into())
            .spawn(move || this.pump(rx))
            .map_err(|e| format!("Connecting couldn't start: {e}"))?;
        Ok(client)
    }

    fn open_viewer(&self) {
        let title = match &self.inner.lock().unwrap().target {
            Some(t) => format!("{} — Tetramote", t.name),
            None => "Tetramote".into(),
        };
        if let Some(window) = self.viewer() {
            let _ = window.set_title(&title);
            let _ = window.show();
            let _ = window.set_focus();
            return;
        }
        let Some(app) = &self.app else {
            return;
        };
        let builder = WebviewWindowBuilder::new(app, VIEWER, WebviewUrl::App("viewer.html".into()))
            .title(title)
            .inner_size(1280.0, 840.0)
            .min_inner_size(480.0, 320.0)
            .resizable(true)
            .focused(true);
        #[cfg(target_os = "macos")]
        let built = builder.visible(false).build().and_then(|window| {
            window.with_webview(|webview| {
                use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};

                let window = unsafe { &*webview.ns_window().cast::<NSWindow>() };
                window.setCollectionBehavior(
                    window.collectionBehavior() | NSWindowCollectionBehavior::FullScreenPrimary,
                );
            })?;
            window.show()
        });
        #[cfg(not(target_os = "macos"))]
        let built = builder.build();
        if let Err(e) = built {
            log::warn!("viewer window failed to open: {e}");
        }
    }

    fn pump(self: Arc<Self>, rx: mpsc::Receiver<Vec<u8>>) {
        while let Ok(event) = rx.recv() {
            let Some((&kind, body)) = event.split_first() else {
                continue;
            };
            match kind {
                EVENT_STATE => {
                    if let Ok(v) = serde_json::from_slice::<Value>(body) {
                        self.on_state(&v);
                    }
                }
                EVENT_CONTROL => {
                    if let Ok(v) = serde_json::from_slice::<Value>(body) {
                        self.on_control(&v);
                    }
                }
                EVENT_VIDEO => {
                    let frames = self.inner.lock().unwrap().frames.clone();
                    if let Some(frames) = frames {
                        let _ = frames.send(InvokeResponseBody::Raw(body.to_vec()));
                    }
                }
                EVENT_AUDIO if body.len() > AUDIO_HEADER => {
                    self.play(&body[AUDIO_HEADER..]);
                }
                _ => {}
            }
        }
    }

    fn play(&self, packet: &[u8]) {
        let mut inner = self.inner.lock().unwrap();
        if !matches!(inner.status, ClientStatus::Connected { .. }) || !self.store.get().play_audio {
            return;
        }
        if inner.audio.is_none() {
            inner.audio = AudioPlayer::start().ok();
        }
        if let Some(audio) = inner.audio.as_ref() {
            audio.push(packet);
        }
    }

    fn on_state(&self, v: &Value) {
        if v["type"] == "connected" {
            self.clipboard.lock().unwrap().reset();
        }
        {
            let mut inner = self.inner.lock().unwrap();
            let name = inner
                .target
                .as_ref()
                .map(|t| t.name.clone())
                .unwrap_or_default();
            match v["type"].as_str() {
                Some("connected") => {
                    let host_name = if inner.target.as_ref().is_some_and(|t| t.mesh) {
                        name.clone()
                    } else {
                        v["hostName"].as_str().unwrap_or(&name).to_string()
                    };
                    let id = v["endpointId"].as_str().unwrap_or_default().to_string();
                    if let Some(target) = inner
                        .target
                        .as_mut()
                        .filter(|t| !t.mesh && t.guest_access.is_none())
                    {
                        let offered = target.secret.take();
                        target.name = host_name.clone();
                        let ticket = target.ticket.clone();
                        let offered_machine = target.machine.clone();
                        let mut changes = Vec::new();
                        self.store.update(|s| {
                            let before = s.hosts.iter().find(|h| h.id == id);
                            let kept = before.and_then(|h| h.secret.clone());
                            let kept_machine = before.and_then(|h| h.machine.clone());
                            let renamed = before.is_none_or(|h| h.name != host_name);
                            let secret = offered.clone().or(kept.clone());
                            let machine = offered_machine.or(kept_machine.clone());
                            if secret.is_some()
                                && (renamed || secret != kept || machine != kept_machine)
                            {
                                changes.push(entry(
                                    &id,
                                    &host_name,
                                    secret.clone(),
                                    machine.clone(),
                                ));
                            }
                            for twin in drop_twins(&mut s.hosts, &id, machine.as_deref()) {
                                changes.push(entry(&twin, "", None, None));
                            }
                            s.hosts.retain(|h| h.id != id);
                            s.hosts.insert(
                                0,
                                SavedHost {
                                    id: id.clone(),
                                    name: host_name.clone(),
                                    ticket,
                                    last_connected_at: Some(now_ms()),
                                    secret,
                                    machine,
                                },
                            );
                        });
                        if !changes.is_empty() {
                            self.changed(changes);
                        }
                    }
                    inner.status = ClientStatus::Connected {
                        name: host_name,
                        path: v["path"].as_str().map(String::from),
                        rtt_ms: v["rttMs"].as_u64(),
                    };
                }
                Some("path") => {
                    if let ClientStatus::Connected { name, .. } = &inner.status {
                        inner.status = ClientStatus::Connected {
                            name: name.clone(),
                            path: v["path"].as_str().map(String::from),
                            rtt_ms: v["rttMs"].as_u64(),
                        };
                    }
                }
                Some("rejected") => {
                    inner.status = ClientStatus::Failed {
                        name,
                        message: rejection(v["reason"].as_str()),
                    };
                    inner.audio = None;
                }
                Some("disconnected") => {
                    if inner.target.is_some() && v["reason"] != "local" {
                        let message = if inner
                            .target
                            .as_ref()
                            .is_some_and(|t| t.guest_access.is_some())
                        {
                            "Guest access ended. Ask the host to let you in or send a new link."
                                .into()
                        } else {
                            let reason = v["reason"].as_str().unwrap_or("unknown reason");
                            format!("The connection ended ({reason}). Check that Tetramote is running on the other computer, then try again.")
                        };
                        inner.status = ClientStatus::Failed { name, message };
                    }
                    inner.audio = None;
                }
                _ => return,
            }
        }
        if v["type"] == "connected" {
            self.send_cursor();
        }
        self.emit();
    }

    fn on_control(&self, v: &Value) {
        {
            let mut inner = self.inner.lock().unwrap();
            match v["t"].as_str() {
                Some("audio") if v["codec"] == "opus" => {
                    let Some(target) = inner
                        .target
                        .as_mut()
                        .filter(|t| matches!(t.guest_access.as_deref(), Some("control" | "view")))
                    else {
                        return;
                    };
                    target.guest_sound = true;
                    drop(inner);
                    self.send_control(
                        &json!({"t":"setAudio","enabled":self.store.get().play_audio}),
                    );
                    self.emit();
                    return;
                }
                Some("guestAccess") => {
                    if let Some(target) = inner.target.as_mut().filter(|t| t.guest_access.is_some())
                    {
                        target.guest_access = Some(
                            if v["access"] == "control" {
                                "control"
                            } else {
                                "view"
                            }
                            .into(),
                        );
                    }
                }
                _ if inner
                    .target
                    .as_ref()
                    .is_some_and(|t| t.guest_access.is_some())
                    && v["t"] != "video" =>
                {
                    return
                }
                Some("tools") if v["platform"] == "macos" => inner.apps = Some(Vec::new()),
                Some("apps") => {
                    inner.apps = v["apps"].as_array().map(|apps| {
                        apps.iter().map(|app| {
                            json!({"id":app["id"],"name":app["name"],"active":app["active"]})
                        }).collect()
                    });
                }
                Some("displays") => {
                    inner.displays = v["displays"].as_array().cloned().unwrap_or_default();
                    inner.active_display = v["active"].as_u64();
                }
                Some("video") => {
                    inner.active_display = v["displayId"].as_u64();
                    inner.video = Some(v.clone());
                }
                Some("status") => inner.remote_status = Some(v.clone()),
                Some("pointer") => inner.pointer = serde_json::from_value(v.clone()).ok(),
                Some("clipboard") => {
                    drop(inner);
                    if let Some(text) = v["text"].as_str() {
                        self.clipboard.lock().unwrap().write(text);
                    }
                    return;
                }
                _ => return,
            }
        }
        self.emit();
    }

    fn tick(&self) {
        let connected = matches!(
            self.inner.lock().unwrap().status,
            ClientStatus::Connected { .. }
        );
        if !connected || self.guest_access().is_some() {
            return;
        }
        let changed = self.clipboard.lock().unwrap().changed();
        if let Some(text) = changed {
            self.send_control(&json!({"t": "clipboard", "text": text}));
        }
    }
}

fn rejection(reason: Option<&str>) -> String {
    match reason {
        Some("shareEnded") => "This guest link has ended. Ask the host for a new link.".into(),
        Some("notPaired") => {
            "That computer doesn't know this one. Copy a new link from it and connect again.".into()
        }
        Some("badSecret") => {
            "That link was already used. Copy a new link from the other computer.".into()
        }
        Some("version") => {
            "The other computer runs a different Tetramote version. Update both.".into()
        }
        _ => {
            "The other computer turned this one away. Copy a new link from it and try again.".into()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn service() -> Arc<ClientService> {
        let dir = std::env::temp_dir().join(format!("tetramote-client-{}", std::process::id()));
        ClientService::new(None, Arc::new(Store::open(dir)), || None)
    }

    fn connected() -> ClientStatus {
        ClientStatus::Connected {
            name: "Studio".into(),
            path: None,
            rtt_ms: None,
        }
    }

    fn target(guest_access: Option<&str>) -> Target {
        Target {
            mesh: true,
            guest_sound: false,
            guest_access: guest_access.map(Into::into),
            id: None,
            name: "Studio".into(),
            ticket: String::new(),
            secret: None,
            machine: None,
        }
    }

    #[test]
    fn a_remote_clipboard_is_written_with_the_session_unlocked() {
        let service = service();
        let (wrote, writes) = mpsc::channel();
        let session = service.clone();
        *service.clipboard.lock().unwrap() = clipboard::Watcher::with(
            Box::new(|| None),
            Box::new(move |text| {
                let unlocked = session.inner.try_lock().is_ok();
                wrote.send((text.to_string(), unlocked)).is_ok()
            }),
        );
        let message = json!({"t": "clipboard", "text": "from the host"});

        service.inner.lock().unwrap().target = Some(target(Some("control")));
        service.on_control(&message);
        assert_eq!(writes.try_recv().ok(), None);

        service.inner.lock().unwrap().target = Some(target(None));
        service.on_control(&message);
        assert_eq!(writes.try_recv(), Ok(("from the host".into(), true)));
    }

    #[test]
    fn connecting_skips_the_clipboard_already_there_before_the_session_shows_connected() {
        let service = service();
        let (read, reads) = mpsc::channel();
        let session = service.clone();
        *service.clipboard.lock().unwrap() = clipboard::Watcher::with(
            Box::new(move || {
                let status = session.inner.try_lock().ok().map(|i| i.status.clone());
                read.send(status).ok()?;
                Some("copied before connecting".into())
            }),
            Box::new(|_| true),
        );
        service.inner.lock().unwrap().target = Some(target(None));

        service.on_state(&json!({"type": "connected", "hostName": "Studio"}));

        assert_eq!(reads.try_recv(), Ok(Some(ClientStatus::Idle)));
        assert_eq!(service.state().status, connected());
        assert_eq!(service.clipboard.lock().unwrap().changed(), None);
    }

    #[test]
    fn a_local_clipboard_change_is_sent_with_the_clipboard_unlocked() {
        let service = service();
        service.inner.lock().unwrap().status = connected();
        let (outcome, outcomes) = mpsc::channel();
        let session = service.clone();
        *service.clipboard.lock().unwrap() = clipboard::Watcher::with(
            Box::new(move || {
                let (session, outcome) = (session.clone(), outcome.clone());
                let (locked, ready) = mpsc::channel();
                std::thread::spawn(move || {
                    let _inner = session.inner.lock().unwrap();
                    locked.send(()).unwrap();
                    let deadline = Instant::now() + Duration::from_secs(5);
                    let mut unlocked = false;
                    while !unlocked && Instant::now() < deadline {
                        unlocked = session.clipboard.try_lock().is_ok();
                        std::thread::yield_now();
                    }
                    outcome.send(unlocked).unwrap();
                });
                ready.recv().unwrap();
                Some("copied here".into())
            }),
            Box::new(|_| true),
        );

        service.tick();

        assert_eq!(outcomes.recv(), Ok(true));
    }

    #[test]
    fn drops_only_older_keys_on_the_same_machine() {
        let host = |id: &str, machine: Option<&str>| SavedHost {
            id: id.into(),
            name: "kevin".into(),
            ticket: String::new(),
            last_connected_at: None,
            secret: None,
            machine: machine.map(Into::into),
        };
        let mut hosts = vec![
            host("old", Some("0f1e2d3c4b5a6978")),
            host("other", Some("1111111111111111")),
            host("unknown", None),
            host("new", Some("0f1e2d3c4b5a6978")),
        ];
        assert_eq!(
            drop_twins(&mut hosts, "new", Some("0f1e2d3c4b5a6978")),
            vec!["old".to_string()]
        );
        let ids: Vec<_> = hosts.iter().map(|h| h.id.as_str()).collect();
        assert_eq!(ids, vec!["other", "unknown", "new"]);
        assert!(drop_twins(&mut hosts, "unknown", None).is_empty());
    }

    #[test]
    fn restarts_the_stream_only_for_a_real_resize() {
        assert!(!resized_enough(Some(1280), Some(1300)));
        assert!(!resized_enough(Some(1280), Some(1344)));
        assert!(resized_enough(Some(1280), Some(1345)));
        assert!(resized_enough(Some(2560), Some(1280)));
        assert!(resized_enough(None, Some(1280)));
        assert!(!resized_enough(Some(1280), None));
    }

    #[test]
    fn reads_the_pointer_message() {
        let message = json!({"t": "pointer", "png": "iVBORw==", "width": 28.0, "height": 40, "hotX": 5, "hotY": 5.5});
        assert_eq!(
            serde_json::from_value::<RemotePointer>(message).ok(),
            Some(RemotePointer {
                png: "iVBORw==".into(),
                width: 28.0,
                height: 40.0,
                hot_x: 5.0,
                hot_y: 5.5
            })
        );
        assert_eq!(
            serde_json::from_value::<RemotePointer>(json!({"t": "pointer", "png": "iVBORw=="}))
                .ok(),
            None
        );
    }

    #[test]
    fn maps_viewer_input_to_records() {
        assert_eq!(
            ViewerInput::Key {
                code: "KeyC".into(),
                down: true,
                flags: 0x100000
            }
            .record(),
            Some(InputRecord::Key {
                key_code: 0x08,
                down: true,
                flags: 0x100000
            })
        );
        assert_eq!(
            ViewerInput::Key {
                code: "Unidentified".into(),
                down: true,
                flags: 0
            }
            .record(),
            None
        );
        assert_eq!(
            ViewerInput::Text { text: "é".into() }.record(),
            Some(InputRecord::Text("é".into()))
        );
        assert_eq!(ViewerInput::Text { text: "".into() }.record(), None);
        assert_eq!(
            ViewerInput::MoveTo { x: 1.4, y: -0.2 }.record(),
            Some(InputRecord::MoveTo { x: 1.0, y: 0.0 })
        );
        assert_eq!(
            ViewerInput::Button {
                button: 1,
                down: false,
                clicks: 7
            }
            .record(),
            Some(InputRecord::Button {
                button: 1,
                down: false,
                clicks: 3
            })
        );
    }
}
