use super::*;
use crate::input::InputRecord;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::{mpsc as channel, OnceLock, Weak};

#[derive(Debug, Clone, Serialize)]
pub struct Guest {
    pub id: u64,
    pub name: String,
    pub pending: bool,
}

pub enum GuestEvent {
    Changed,
    Keyframe,
    Input(u64, InputRecord),
}

struct Viewer {
    guest: Guest,
    peer: Peer,
    backlog: Arc<AtomicU32>,
    seq: u32,
    listening: bool,
}

pub struct GuestShare {
    secret: String,
    expires: Option<u64>,
    control: bool,
    approval: bool,
    media: OnceLock<(Value, bool)>,
    audio_seq: AtomicU32,
    viewers: Mutex<Option<BTreeMap<u64, Viewer>>>,
    events: channel::SyncSender<GuestEvent>,
}

impl GuestShare {
    pub fn new(
        secret: String,
        expires: Option<u64>,
        control: bool,
        approval: bool,
    ) -> (Arc<Self>, channel::Receiver<GuestEvent>) {
        let (events, rx) = channel::sync_channel(512);
        (
            Arc::new(Self {
                secret,
                expires,
                control,
                approval,
                events,
                media: OnceLock::new(),
                audio_seq: AtomicU32::new(0),
                viewers: Mutex::new(Some(BTreeMap::new())),
            }),
            rx,
        )
    }

    pub fn guests(&self) -> Vec<Guest> {
        self.viewers
            .lock()
            .unwrap()
            .iter()
            .flat_map(|v| v.values())
            .map(|v| v.guest.clone())
            .collect()
    }

    pub fn active(&self) -> bool {
        self.expires.is_none_or(|end| sync::now_ms() < end)
            && self.viewers.lock().unwrap().is_some()
    }

    pub fn can_input(&self, id: u64) -> bool {
        self.control && self.admitted(id)
    }

    fn admitted(&self, id: u64) -> bool {
        self.active()
            && self
                .viewers
                .lock()
                .unwrap()
                .as_ref()
                .and_then(|v| v.get(&id))
                .is_some_and(|v| !v.guest.pending)
    }

    fn notify(&self, event: GuestEvent) {
        let _ = self.events.try_send(event);
    }

    pub fn stop(&self) {
        if let Some(viewers) = self.viewers.lock().unwrap().take() {
            for v in viewers.values() {
                v.peer.conn.close(VarInt::from_u32(4), b"shareEnded");
            }
            self.notify(GuestEvent::Changed);
        }
    }

    fn admit(&self, viewer: &mut Viewer) {
        viewer.guest.pending = false;
        let access = if self.control { "control" } else { "view" };
        let (video, sound) = self.media.get().unwrap();
        for msg in [&json!({"t":"guestAccess","access":access}), video] {
            let _ = viewer.peer.control_tx.send(msg.to_string().into_bytes());
        }
        if *sound {
            let audio =
                json!({"t":"audio","codec":"opus","sampleRate":48000,"channels":2,"frameMs":20});
            let _ = viewer.peer.control_tx.send(audio.to_string().into_bytes());
        }
        self.notify(GuestEvent::Keyframe);
    }

    pub fn decide(&self, id: u64, allow: bool) {
        if !self.active() {
            return;
        }
        let mut guard = self.viewers.lock().unwrap();
        let Some(viewers) = guard.as_mut() else {
            return;
        };
        if allow {
            if let Some(viewer) = viewers.get_mut(&id).filter(|v| v.guest.pending) {
                self.admit(viewer);
            }
        } else if let Some(viewer) = viewers.remove(&id) {
            viewer.peer.conn.close(VarInt::from_u32(4), b"guestDenied");
        }
        self.notify(GuestEvent::Changed);
    }

    pub fn watching(&self) -> bool {
        self.active()
            && self
                .viewers
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|vs| vs.values().any(|v| !v.guest.pending))
    }

    pub fn audio(&self, pts_us: u64, data: &[u8]) {
        if !matches!(self.media.get(), Some((_, true))) || !self.active() {
            return;
        }
        let guard = self.viewers.lock().unwrap();
        let mut datagram = None;
        for viewer in guard
            .iter()
            .flat_map(|vs| vs.values())
            .filter(|v| !v.guest.pending && v.listening)
        {
            let packet = datagram.get_or_insert_with(|| {
                let seq = self.audio_seq.fetch_add(1, Ordering::Relaxed);
                Bytes::from(encode_audio_datagram(seq, pts_us, data))
            });
            let _ = viewer.peer.conn.send_datagram(packet.clone());
        }
    }

    pub fn video(&self, pts_us: u64, key: bool, data: &[u8]) {
        if !self.active() {
            return;
        }
        let mut guard = self.viewers.lock().unwrap();
        let Some(viewers) = guard.as_mut() else {
            return;
        };
        let data = Bytes::copy_from_slice(data);
        for viewer in viewers.values_mut().filter(|v| !v.guest.pending) {
            let seq = viewer.seq;
            viewer.seq = seq.wrapping_add(1);
            if viewer.backlog.load(Ordering::Relaxed) >= MAX_QUEUED_FRAMES {
                continue;
            }
            let frame = Frame {
                seq,
                pts_us,
                flags: if key { FLAG_KEYFRAME } else { 0 },
                data: data.clone(),
            };
            viewer.backlog.fetch_add(1, Ordering::Relaxed);
            if viewer.peer.video_tx.send(frame).is_err() {
                viewer.backlog.fetch_sub(1, Ordering::Relaxed);
            }
        }
    }
}

impl Host {
    pub fn publish_guest(&self, share: &Arc<GuestShare>, video: Value, audio: bool) {
        if share.media.set((video, audio)).is_err() {
            return;
        }
        let mut shares = self.shared.shares.lock().unwrap();
        shares.retain(|s| s.upgrade().is_some_and(|s| s.active()));
        shares.push(Arc::downgrade(share));
        if let Some(end) = share.expires {
            let weak = Arc::downgrade(share);
            net::runtime().spawn(async move {
                tokio::time::sleep(Duration::from_millis(end.saturating_sub(sync::now_ms()))).await;
                if let Some(s) = weak.upgrade() {
                    s.stop()
                }
            });
        }
    }
}

pub(super) fn find(shared: &Shared, secret: &str) -> Option<Arc<GuestShare>> {
    shared
        .shares
        .lock()
        .unwrap()
        .iter()
        .filter_map(Weak::upgrade)
        .find(|s| protocol::constant_time_eq(secret, &s.secret) && s.active())
}

pub(super) async fn serve(
    shared: Arc<Shared>,
    share: Arc<GuestShare>,
    conn: Connection,
    mut send: SendStream,
    mut recv: iroh::endpoint::RecvStream,
    hello: Hello,
) -> Result<(), String> {
    let id = shared.generation.fetch_add(1, Ordering::Relaxed) + 1;
    let welcome = json!({"t":"welcome","v":protocol::PROTOCOL_VERSION,"hostName":shared.host_name,"paired":false,"guestAccess":"pending"});
    write_message(&mut send, welcome.to_string().as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let (control_tx, control_rx) = mpsc::unbounded_channel();
    let (video_tx, video_rx) = mpsc::unbounded_channel();
    let backlog = Arc::new(AtomicU32::new(0));
    let mut viewer = Viewer {
        guest: Guest {
            id,
            name: hello
                .name
                .chars()
                .filter(|c| !c.is_control())
                .take(64)
                .collect(),
            pending: true,
        },
        peer: Peer {
            generation: id,
            id: conn.remote_id().to_string(),
            guest: true,
            conn: conn.clone(),
            control_tx,
            video_tx,
        },
        backlog: backlog.clone(),
        seq: 0,
        listening: false,
    };
    {
        let mut guard = share.viewers.lock().unwrap();
        let Some(viewers) = guard.as_mut() else {
            conn.close(VarInt::from_u32(4), b"shareEnded");
            return Ok(());
        };
        if !share.approval {
            share.admit(&mut viewer)
        }
        viewers.insert(id, viewer);
    }
    share.notify(GuestEvent::Changed);
    tokio::spawn(write_control(send, control_rx));
    tokio::spawn(send_video_frames(conn.clone(), video_rx, backlog));
    let input = async {
        while let Ok(mut stream) = conn.accept_uni().await {
            let mut kind = [0];
            if stream.read_exact(&mut kind).await.is_err() || kind[0] != STREAM_INPUT {
                continue;
            }
            while let Ok(Some(bytes)) = read_input_record(&mut stream).await {
                if share.can_input(id) {
                    if let Some(record) = InputRecord::parse(&bytes) {
                        share.notify(GuestEvent::Input(id, record));
                    }
                }
            }
        }
    };
    let control = async {
        while let Ok(Some(msg)) = read_message(&mut recv).await {
            let Ok(message) = serde_json::from_slice::<Value>(&msg) else {
                continue;
            };
            if !share.admitted(id) {
                continue;
            }
            match message["t"].as_str() {
                Some("keyframe") => share.notify(GuestEvent::Keyframe),
                Some("setAudio") => {
                    if let Some(viewer) = share
                        .viewers
                        .lock()
                        .unwrap()
                        .as_mut()
                        .and_then(|vs| vs.get_mut(&id))
                    {
                        viewer.listening = message["enabled"] == true;
                    }
                }
                _ => {}
            }
        }
    };
    tokio::select! {
        _ = input => {},
        _ = control => {},
        _ = conn.closed() => {},
    }
    conn.close(VarInt::from_u32(0), b"bye");
    if let Some(viewers) = share.viewers.lock().unwrap().as_mut() {
        viewers.remove(&id);
    }
    share.notify(GuestEvent::Changed);
    Ok(())
}
