use super::*;
use serde::Deserialize;
use std::collections::HashMap;
use tetra_core::host::guests::{Guest, GuestEvent, GuestShare};
use tetra_media::guest::{self, Capture, Window};

#[derive(Serialize)]
pub struct Source {
    id: String,
    name: String,
    window: bool,
    controllable: bool,
    #[serde(skip)]
    target: Option<Window>,
    #[serde(skip)]
    display: Option<u64>,
}

pub fn sources() -> Result<Vec<Source>, String> {
    if !permissions().screen_recording {
        return Err("Screen recording is off. Allow it in Settings and try again.".into());
    }
    let mut list: Vec<_> = displays()
        .into_iter()
        .map(|d| Source {
            id: format!("display-{}", d.id),
            name: d.name,
            window: false,
            controllable: true,
            target: None,
            display: Some(d.id),
        })
        .collect();
    if !test_pattern() {
        if cfg!(target_os = "linux") {
            list = vec![Source {
                id: "portal".into(),
                name: "Choose a screen in the system dialog".into(),
                window: false,
                controllable: true,
                target: None,
                display: None,
            }];
        }
        let windows = guest::windows().map_err(|e| e.to_string())?;
        list.extend(windows.into_iter().map(|w| Source {
            id: format!("window-{}-{}", w.pid, w.id),
            name: w.name.clone(),
            window: true,
            controllable: w.controllable,
            target: Some(w),
            display: None,
        }));
    }
    Ok(list)
}

#[derive(Deserialize)]
pub struct Options {
    source: String,
    minutes: Option<u32>,
    control: bool,
    approval: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkState {
    pub id: String,
    pub url: String,
    pub name: String,
    pub control: bool,
    pub approval: bool,
    pub expires_at: Option<u64>,
    pub guests: Vec<Guest>,
}

pub(super) struct Link {
    state: LinkState,
    share: Arc<GuestShare>,
}

impl Link {
    pub(super) fn state(&self) -> LinkState {
        LinkState {
            guests: self.share.guests(),
            ..self.state.clone()
        }
    }
}

#[derive(Default)]
struct Held {
    releases: HashMap<(u64, u32), InputRecord>,
}

impl Held {
    fn record(&mut self, id: u64, record: &InputRecord) {
        let (code, down, release) = match *record {
            InputRecord::Button { button, down, .. } => (
                u32::from(button),
                down,
                InputRecord::Button {
                    button,
                    down: false,
                    clicks: 1,
                },
            ),
            InputRecord::Key { key_code, down, .. } => (
                256 + u32::from(key_code),
                down,
                InputRecord::Key {
                    key_code,
                    down: false,
                    flags: 0,
                },
            ),
            _ => return,
        };
        if down {
            self.releases.insert((id, code), release);
        } else {
            self.releases.remove(&(id, code));
        }
    }

    fn release(&mut self, guests: &[Guest], input: &mut dyn InputInjector) {
        let released = self
            .releases
            .extract_if(|(id, _), _| !guests.iter().any(|g| g.id == *id))
            .map(|((_, code), event)| (code, event))
            .collect::<HashMap<_, _>>();
        for (code, event) in released {
            if !self.releases.keys().any(|&(_, held)| held == code) {
                let _ = input.handle(&event);
            }
        }
    }
}

struct GuestSink {
    share: Arc<GuestShare>,
    error: Mutex<Option<String>>,
}

impl StreamSink for GuestSink {
    fn should_encode(&self) -> bool {
        self.share.watching()
    }
    fn on_video(&self, frame: EncodedFrame) {
        self.share.video(frame.pts_us, frame.keyframe, &frame.data)
    }
    fn on_audio(&self, _: AudioPacket) {}
    fn on_error(&self, error: MediaError) {
        *self.error.lock().unwrap() = Some(error.to_string());
        self.share.stop();
    }
}

impl HostService {
    pub fn create_guest(self: &Arc<Self>, options: Options) -> Result<String, String> {
        let host = self
            .running()
            .ok_or("Sharing hasn't started. Wait for Tetramote to be ready and try again.")?;
        let source = sources()?
            .into_iter()
            .find(|s| s.id == options.source)
            .ok_or("The source is gone. Refresh the list and select another.")?;
        if options.control && (!source.controllable || !permissions().accessibility) {
            return Err(
                "Control is unavailable. Check Accessibility or create a view-only link.".into(),
            );
        }
        if options.minutes == Some(0) {
            return Err("The duration is too short. Choose at least one minute.".into());
        }
        let expires_at = options.minutes.map(|m| now_ms() + u64::from(m) * 60_000);
        let secret = format!("guest-{}", pairing::new_secret());
        let url = tetra_core::link::make(
            &host.endpoint().id().to_string(),
            &secret,
            &system::computer_name(),
            None,
        );
        let (share, rx) = GuestShare::new(secret, expires_at, options.control, options.approval);
        let sink = Arc::new(GuestSink {
            share: share.clone(),
            error: Mutex::default(),
        });
        let config = StreamConfig {
            display_id: source.display,
            audio: false,
            cursor: !source.window,
            fps: 30,
            max_long_edge: 1920,
            bitrate_bps: 4_000_000,
        };
        let mut capture = if test_pattern() {
            Capture {
                stream: tetra_media::test_pattern::start(config, sink.clone())
                    .map_err(|e| e.to_string())?,
                input: if options.control {
                    input_injector()
                } else {
                    None
                },
            }
        } else {
            guest::start(
                config,
                source.target.as_ref(),
                options.control,
                sink.clone(),
            )
            .map_err(|e| e.to_string())?
        };
        let info = capture.stream.info();
        let video = json!({"t":"video","codec":"h264","width":info.width,"height":info.height,"pointWidth":info.display.point_width,"pointHeight":info.display.point_height,"displayId":info.display.id});
        let id = pairing::new_secret();
        let state = LinkState {
            id: id.clone(),
            url: url.clone(),
            name: source.name,
            control: options.control,
            approval: options.approval,
            expires_at,
            guests: Vec::new(),
        };
        {
            let mut inner = self.inner.lock().unwrap();
            if !inner.host.as_ref().is_some_and(|h| Arc::ptr_eq(h, &host)) || !share.active() {
                return Err(
                    "Sharing stopped before the link was ready. Create another link.".into(),
                );
            }
            host.publish_guest(&share, video);
            inner.links.push(Link {
                state,
                share: share.clone(),
            });
            inner.guest_error = None;
        }
        let service = self.clone();
        let worker_id = id.clone();
        let started = std::thread::Builder::new()
            .name("tetra-guests".into())
            .spawn(move || {
                let mut waiting = Vec::new();
                let mut held = Held::default();
                while share.active() {
                    match rx.recv_timeout(Duration::from_millis(250)) {
                        Ok(GuestEvent::Changed) => {
                            let guests = share.guests();
                            if let Some(input) = capture.input.as_deref_mut() {
                                held.release(&guests, input)
                            }
                            let pending: Vec<_> = guests
                                .into_iter()
                                .filter(|g| g.pending)
                                .map(|g| g.id)
                                .collect();
                            if pending.iter().any(|id| !waiting.contains(id)) {
                                if let Some(app) = &service.app {
                                    crate::tray::show(app)
                                }
                            }
                            waiting = pending;
                            service.emit();
                        }
                        Ok(GuestEvent::Keyframe) => capture.stream.request_keyframe(),
                        Ok(GuestEvent::Input(id, record)) if share.can_input(id) => {
                            if let Some(input) = capture.input.as_mut() {
                                held.record(id, &record);
                                if let Err(e) = input.handle(&record) {
                                    sink.on_error(e)
                                }
                            }
                        }
                        _ => {}
                    }
                }
                share.stop();
                if let Some(input) = capture.input.as_deref_mut() {
                    held.release(&[], input)
                }
                drop(capture);
                let mut inner = service.inner.lock().unwrap();
                inner.links.retain(|l| l.state.id != worker_id);
                if let Some(error) = sink.error.lock().unwrap().take() {
                    inner.guest_error = Some(error)
                }
                drop(inner);
                service.emit();
            });
        if started.is_err() {
            self.stop_guest(&id);
            return Err("The guest session couldn’t start. Create the link again.".into());
        }
        self.emit();
        Ok(url)
    }

    pub fn stop_guest(&self, id: &str) {
        let mut inner = self.inner.lock().unwrap();
        if let Some(i) = inner.links.iter().position(|l| l.state.id == id) {
            inner.links.remove(i).share.stop();
        }
        drop(inner);
        self.emit();
    }

    pub fn decide_guest(&self, id: &str, guest: u64, allow: bool) {
        if let Some(link) = self
            .inner
            .lock()
            .unwrap()
            .links
            .iter()
            .find(|l| l.state.id == id)
        {
            link.share.decide(guest, allow);
        }
        self.emit();
    }
}
