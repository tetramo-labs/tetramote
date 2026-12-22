pub mod guests;
use std::collections::HashSet;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bytes::Bytes;
use std::str::FromStr;

use iroh::address_lookup::{EndpointData, PkarrPublisher, UserData};
use iroh::endpoint::{Connection, Incoming, SendStream, VarInt};
use iroh::{Endpoint, SecretKey};
use n0_watcher::Watcher;
use serde::Deserialize;
use tokio::sync::{mpsc, watch};

use crate::net::{self, EndpointConfig, Events};
use crate::protocol::{
    self, authorize, encode_audio_datagram, read_input_record, read_message, write_message, Auth,
    Hello, VideoHeader, ALPN, EVENT_CONTROL, EVENT_INPUT, FLAG_KEYFRAME, STREAM_INPUT,
    STREAM_VIDEO,
};
use crate::sync::{self, AccountKeys, Computer, SYNC_ALPN};
use crate::sync_net::{self, Round};

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_QUEUED_FRAMES: u32 = 30;

pub const SEND_OK: i32 = 0;
pub const SEND_DROPPED: i32 = 1;
pub const SEND_NO_PEER: i32 = -2;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostConfig {
    #[serde(flatten)]
    pub endpoint: EndpointConfig,
    pub host_name: String,
    #[serde(default)]
    pub trusted: Vec<String>,
    #[serde(default)]
    pub pairing_secret: Option<String>,
    #[serde(default)]
    pub account_key: Option<String>,
    #[serde(default)]
    pub computers: Vec<Computer>,
}

#[derive(Default)]
struct SyncState {
    keys: Option<AccountKeys>,
    computers: Vec<Computer>,
    reached: Vec<String>,
    publisher: Option<PkarrPublisher>,
}

struct Frame {
    seq: u32,
    pts_us: u64,
    flags: u8,
    data: Bytes,
}

struct Peer {
    generation: u64,
    id: String,
    guest: bool,
    conn: Connection,
    control_tx: mpsc::UnboundedSender<Vec<u8>>,
    video_tx: mpsc::UnboundedSender<Frame>,
}

struct Shared {
    endpoint: Endpoint,
    events: Events,
    host_name: String,
    trusted: Mutex<HashSet<String>>,
    pairing_secret: Mutex<Option<String>>,
    active: Mutex<Option<Arc<Peer>>>,
    shares: Mutex<Vec<std::sync::Weak<guests::GuestShare>>>,
    generation: AtomicU64,
    in_flight: Arc<AtomicU32>,
    video_seq: AtomicU32,
    audio_seq: AtomicU32,
    sync: Mutex<SyncState>,
}

pub struct Host {
    shared: Arc<Shared>,
}

impl Host {
    pub async fn start(config: HostConfig, events: Events) -> Result<Self, String> {
        let endpoint =
            net::bind_with(&config.endpoint, vec![ALPN.to_vec(), SYNC_ALPN.to_vec()]).await?;
        let shared = Arc::new(Shared {
            endpoint: endpoint.clone(),
            events,
            host_name: config.host_name,
            trusted: Mutex::new(config.trusted.into_iter().collect()),
            pairing_secret: Mutex::new(config.pairing_secret.filter(|s| !s.is_empty())),
            active: Mutex::new(None),
            shares: Mutex::default(),
            generation: AtomicU64::new(0),
            in_flight: Arc::new(AtomicU32::new(0)),
            video_seq: AtomicU32::new(0),
            audio_seq: AtomicU32::new(0),
            sync: Mutex::new(SyncState::default()),
        });
        let host = Self { shared };
        host.set_account(config.account_key.as_deref(), &config.computers);
        tokio::spawn(accept_loop(host.shared.clone()));
        tokio::spawn(publish_tickets(host.shared.clone()));
        Ok(host)
    }

    /// Joins the account `key` names with this computer's copy of its list, or leaves it with `None`. While in
    /// one, this computer answers other devices' sync and keeps the account's discovery record listing it.
    pub fn set_account(&self, key: Option<&str>, computers: &[Computer]) {
        let keys = key.and_then(AccountKeys::from_text);
        let _runtime = net::runtime().enter();
        let mut state = self.shared.sync.lock().unwrap();
        state.publisher = keys.as_ref().and_then(|k| self.publisher(k));
        state.computers = match keys {
            Some(_) => sync::merge(computers, &[], sync::now_ms()),
            None => Vec::new(),
        };
        state.keys = keys;
        state.reached.clear();
        publish_discovery(&self.shared.endpoint, &state);
    }

    fn publisher(&self, keys: &AccountKeys) -> Option<PkarrPublisher> {
        let endpoint = &self.shared.endpoint;
        let resolver = endpoint.dns_resolver().ok()?.clone();
        Some(PkarrPublisher::n0_dns().dns_resolver(resolver).build(
            SecretKey::from_bytes(&keys.discovery),
            endpoint.tls_config().clone(),
        ))
    }

    pub fn computers(&self) -> Vec<Computer> {
        self.shared.sync.lock().unwrap().computers.clone()
    }

    /// Folds this computer's own changes into the synced list and returns the result.
    pub fn merge_computers(&self, changes: &[Computer]) -> Vec<Computer> {
        let mut state = self.shared.sync.lock().unwrap();
        state.computers = sync::merge(&state.computers, changes, sync::now_ms());
        state.computers.clone()
    }

    /// Syncs with every computer it can reach and reports the result as a `sync` state event. `None` outside an
    /// account.
    pub async fn sync_round(&self) -> Option<Round> {
        let (keys, local) = {
            let state = self.shared.sync.lock().unwrap();
            (state.keys.clone()?, state.computers.clone())
        };
        let round = sync_net::round(&self.shared.endpoint, &keys, local, sync::now_ms).await;
        let computers = {
            let mut state = self.shared.sync.lock().unwrap();
            if state.keys.as_ref().map(|k| &k.account) != Some(&keys.account) {
                return None;
            }
            state.computers = sync::merge(&state.computers, &round.computers, sync::now_ms());
            state.reached = round.reached.clone();
            publish_discovery(&self.shared.endpoint, &state);
            state.computers.clone()
        };
        self.shared.events.json(serde_json::json!({
            "type": "sync",
            "computers": computers,
            "reached": round.reached,
            "tried": round.tried,
        }));
        Some(Round { computers, ..round })
    }

    pub fn ticket(&self) -> String {
        net::ticket_for(&self.shared.endpoint)
    }

    pub fn endpoint(&self) -> &Endpoint {
        &self.shared.endpoint
    }

    pub async fn serve_mesh(
        &self,
        socket: impl crate::mesh::Channel,
        id: String,
        name: String,
    ) -> Result<(), String> {
        let tunnel = crate::mesh::open(socket, true).await?;
        if self.shared.endpoint.is_closed() {
            return Err("Sharing stopped. Start Tetramote again.".into());
        }
        let session = tokio::spawn(handle_session(
            self.shared.clone(),
            tunnel.conn.clone(),
            Some((id, name)),
        ));
        session.await.map_err(|e| e.to_string())?
    }

    pub fn set_trusted(&self, ids: Vec<String>) {
        let ids: HashSet<String> = ids.into_iter().collect();
        let revoked = {
            let active = self.shared.active.lock().unwrap();
            active
                .as_ref()
                .filter(|p| !p.id.starts_with("mesh:") && !ids.contains(&p.id))
                .cloned()
        };
        *self.shared.trusted.lock().unwrap() = ids;
        if let Some(peer) = revoked {
            peer.conn.close(VarInt::from_u32(3), b"revoked");
        }
    }

    /// A new secret retires the old link: the guest it let in, if any, is disconnected.
    pub fn set_pairing_secret(&self, secret: Option<String>) {
        let secret = secret.filter(|s| !s.is_empty());
        let changed = {
            let mut current = self.shared.pairing_secret.lock().unwrap();
            let changed = *current != secret;
            *current = secret;
            changed
        };
        if !changed {
            return;
        }
        if let Some(peer) = self.active().filter(|p| p.guest) {
            peer.conn.close(VarInt::from_u32(4), b"linkChanged");
        }
    }

    pub fn send_control(&self, json: &[u8]) -> i32 {
        match self.active() {
            Some(peer) if peer.control_tx.send(json.to_vec()).is_ok() => SEND_OK,
            _ => SEND_NO_PEER,
        }
    }

    /// A frame is dropped (and its sequence number still spent, so the phone
    /// sees the gap) when too many are queued; the caller then forces a keyframe.
    pub fn send_video(&self, pts_us: u64, flags: u8, data: &[u8]) -> i32 {
        let Some(peer) = self.active() else {
            return SEND_NO_PEER;
        };
        let seq = self.shared.video_seq.fetch_add(1, Ordering::Relaxed);
        let key = flags & FLAG_KEYFRAME != 0;
        if !key && self.backlog() >= MAX_QUEUED_FRAMES {
            return SEND_DROPPED;
        }
        self.shared.in_flight.fetch_add(1, Ordering::Relaxed);
        let frame = Frame {
            seq,
            pts_us,
            flags,
            data: Bytes::copy_from_slice(data),
        };
        if peer.video_tx.send(frame).is_err() {
            self.shared.in_flight.fetch_sub(1, Ordering::Relaxed);
            return SEND_NO_PEER;
        }
        SEND_OK
    }

    pub fn send_audio(&self, pts_us: u64, data: &[u8]) -> i32 {
        let Some(peer) = self.active() else {
            return SEND_NO_PEER;
        };
        let seq = self.shared.audio_seq.fetch_add(1, Ordering::Relaxed);
        let datagram = encode_audio_datagram(seq, pts_us, data);
        match peer.conn.send_datagram(Bytes::from(datagram)) {
            Ok(()) => SEND_OK,
            Err(_) => SEND_DROPPED,
        }
    }

    pub fn backlog(&self) -> u32 {
        self.shared.in_flight.load(Ordering::Relaxed)
    }

    pub fn disconnect_peer(&self) {
        if let Some(peer) = self.active() {
            peer.conn.close(VarInt::from_u32(0), b"host");
        }
    }

    pub async fn close(&self) {
        for share in self
            .shared
            .shares
            .lock()
            .unwrap()
            .drain(..)
            .filter_map(|s| s.upgrade())
        {
            share.stop();
        }
        self.disconnect_peer();
        self.shared.endpoint.close().await;
    }

    pub fn serve_files(
        &self,
        directory: std::path::PathBuf,
        pick: impl Fn() -> Option<std::path::PathBuf> + Send + Sync + 'static,
    ) -> bool {
        let Some(peer) = self.active().filter(|p| !p.guest) else {
            return false;
        };
        net::runtime().spawn(crate::files::serve(
            peer.conn.clone(),
            directory,
            Arc::new(pick),
        ));
        true
    }

    fn active(&self) -> Option<Arc<Peer>> {
        self.shared.active.lock().unwrap().clone()
    }
}

fn publish_discovery(endpoint: &Endpoint, state: &SyncState) {
    let Some(publisher) = &state.publisher else {
        return;
    };
    let data = sync::discovery_data(&endpoint.id().to_string(), &state.reached);
    if let Ok(data) = UserData::from_str(&data) {
        publisher.update_endpoint_data(&EndpointData::new(Vec::new()).with_user_data(data));
    }
}

async fn handle_sync(shared: Arc<Shared>, conn: Connection) {
    let keys = shared.sync.lock().unwrap().keys.clone();
    let own = shared.endpoint.id().to_string();
    let current = || shared.sync.lock().unwrap().computers.clone();
    let Ok(theirs) = sync_net::answer(&conn, &own, keys.as_ref(), current).await else {
        return;
    };
    let changed = {
        let mut state = shared.sync.lock().unwrap();
        if state.keys.as_ref().map(|k| &k.account) != keys.as_ref().map(|k| &k.account) {
            return;
        }
        let merged = sync::merge(&state.computers, &theirs, sync::now_ms());
        let changed = merged != state.computers;
        state.computers = merged;
        changed.then(|| state.computers.clone())
    };
    if let Some(computers) = changed {
        shared.events.json(serde_json::json!({
            "type": "sync",
            "computers": computers,
            "from": conn.remote_id().to_string(),
        }));
    }
}

async fn publish_tickets(shared: Arc<Shared>) {
    let mut watcher = shared.endpoint.watch_addr();
    loop {
        let ticket = net::ticket_for(&shared.endpoint);
        shared.events.json(serde_json::json!({
            "type": "ticket",
            "ticket": ticket,
            "endpointId": shared.endpoint.id().to_string(),
        }));
        if watcher.updated().await.is_err() {
            return;
        }
    }
}

async fn accept_loop(shared: Arc<Shared>) {
    while let Some(incoming) = shared.endpoint.accept().await {
        let shared = shared.clone();
        tokio::spawn(async move {
            if let Err(error) = handle_incoming(shared.clone(), incoming).await {
                shared
                    .events
                    .json(serde_json::json!({"type": "handshakeFailed", "error": error}));
            }
        });
    }
}

async fn handle_incoming(shared: Arc<Shared>, incoming: Incoming) -> Result<(), String> {
    let accepting = incoming
        .accept()
        .map_err(|e| format!("accept failed: {e}"))?;
    let conn = accepting
        .await
        .map_err(|e| format!("handshake failed: {e}"))?;
    if conn.alpn() == SYNC_ALPN {
        handle_sync(shared, conn).await;
        return Ok(());
    }
    handle_session(shared, conn, None).await
}

async fn handle_session(
    shared: Arc<Shared>,
    conn: Connection,
    mesh: Option<(String, String)>,
) -> Result<(), String> {
    let remote = mesh
        .as_ref()
        .map(|(id, _)| format!("mesh:{id}"))
        .unwrap_or_else(|| conn.remote_id().to_string());
    let (mut send, mut recv) = tokio::time::timeout(HANDSHAKE_TIMEOUT, conn.accept_bi())
        .await
        .map_err(|_| "phone opened no control stream".to_string())?
        .map_err(|e| format!("control stream failed: {e}"))?;
    let hello = tokio::time::timeout(HANDSHAKE_TIMEOUT, read_message(&mut recv))
        .await
        .map_err(|_| "phone sent no hello".to_string())?
        .map_err(|e| format!("reading hello failed: {e}"))?
        .ok_or("control stream closed before hello")?;
    let mut hello: Hello =
        serde_json::from_slice(&hello).map_err(|e| format!("hello is not valid JSON: {e}"))?;

    let auth = if let Some((_, name)) = &mesh {
        hello.name.clone_from(name);
        authorize(&remote, &hello, &HashSet::from([remote.clone()]), None)
    } else if let Some(secret) = hello.secret.as_deref().filter(|s| s.starts_with("guest-")) {
        if hello.t != "hello" {
            Auth::Rejected("badHello")
        } else if hello.v != protocol::PROTOCOL_VERSION {
            Auth::Rejected("version")
        } else if let Some(share) = guests::find(&shared, secret) {
            return guests::serve(shared, share, conn, send, recv, hello).await;
        } else {
            Auth::Rejected("shareEnded")
        }
    } else {
        let trusted = shared.trusted.lock().unwrap();
        let secret = shared.pairing_secret.lock().unwrap();
        authorize(&remote, &hello, &trusted, secret.as_deref())
    };
    let (paired, guest) = match auth {
        Auth::Rejected(reason) => {
            let msg = serde_json::json!({"t": "rejected", "reason": reason}).to_string();
            let _ = write_message(&mut send, msg.as_bytes()).await;
            let _ = send.finish();
            let _ = tokio::time::timeout(Duration::from_secs(2), conn.closed()).await;
            conn.close(VarInt::from_u32(1), reason.as_bytes());
            shared.events.json(serde_json::json!({
                "type": "rejected", "id": remote, "name": hello.name, "reason": reason,
            }));
            return Ok(());
        }
        Auth::Paired => {
            shared.trusted.lock().unwrap().insert(remote.clone());
            shared
                .events
                .json(serde_json::json!({"type": "paired", "id": remote, "name": hello.name}));
            (true, false)
        }
        Auth::Guest => (false, true),
        Auth::Trusted => (false, false),
    };

    let welcome = serde_json::json!({
        "t": "welcome",
        "v": protocol::PROTOCOL_VERSION,
        "hostName": shared.host_name,
        "paired": paired,
    })
    .to_string();
    write_message(&mut send, welcome.as_bytes())
        .await
        .map_err(|e| format!("writing welcome failed: {e}"))?;

    if mesh.is_some() && (conn.close_reason().is_some() || shared.endpoint.is_closed()) {
        return Ok(());
    }
    let generation = shared.generation.fetch_add(1, Ordering::Relaxed) + 1;
    let (control_tx, control_rx) = mpsc::unbounded_channel();
    let (video_tx, video_rx) = mpsc::unbounded_channel();
    let peer = Arc::new(Peer {
        generation,
        id: remote.clone(),
        guest,
        conn: conn.clone(),
        control_tx,
        video_tx,
    });
    let previous = shared.active.lock().unwrap().replace(peer.clone());
    if let Some(previous) = previous {
        previous.conn.close(VarInt::from_u32(2), b"replaced");
    }
    shared.in_flight.store(0, Ordering::Relaxed);

    tokio::spawn(write_control(send, control_rx));
    tokio::spawn(send_video_frames(
        conn.clone(),
        video_rx,
        shared.in_flight.clone(),
    ));
    tokio::spawn(read_input(conn.clone(), shared.events.clone()));
    if mesh.is_none() {
        tokio::spawn(net::watch_path(
            conn.clone(),
            shared.events.clone(),
            serde_json::json!({"id": remote}),
        ));
    }
    let path = net::selected_path(&conn);
    shared.events.json(serde_json::json!({
        "type": "peerConnected",
        "id": remote,
        "name": hello.name,
        "paired": paired,
        "guest": guest,
        "stream": hello.stream,
        "path": if mesh.is_some() {Some("mesh")} else {path.as_ref().map(|p| p.kind)},
        "rttMs": path.as_ref().map(|p| p.rtt_ms),
    }));

    let events = shared.events.clone();
    let reader = async {
        while let Ok(Some(msg)) = read_message(&mut recv).await {
            events.emit(EVENT_CONTROL, &msg);
        }
    };
    tokio::select! {
        _ = reader => {}
        _ = conn.closed() => {}
    }
    let reason = conn
        .close_reason()
        .map(|r| r.to_string())
        .unwrap_or_else(|| "control stream closed".into());
    conn.close(VarInt::from_u32(0), b"bye");

    let was_active = {
        let mut active = shared.active.lock().unwrap();
        if active.as_ref().is_some_and(|p| p.generation == generation) {
            *active = None;
            true
        } else {
            false
        }
    };
    if was_active {
        shared.events.json(serde_json::json!({
            "type": "peerDisconnected", "id": remote, "reason": reason,
        }));
    }
    Ok(())
}

async fn write_control(mut send: SendStream, mut rx: mpsc::UnboundedReceiver<Vec<u8>>) {
    while let Some(msg) = rx.recv().await {
        if write_message(&mut send, &msg).await.is_err() {
            return;
        }
    }
    let _ = send.finish();
}

/// Each frame rides its own uni stream so a lost packet only stalls that frame.
/// A keyframe makes every older frame useless, so their streams are reset.
async fn send_video_frames(
    conn: Connection,
    mut rx: mpsc::UnboundedReceiver<Frame>,
    in_flight: Arc<AtomicU32>,
) {
    let (cancel_tx, _) = watch::channel(0u64);
    let mut sent: u64 = 0;
    while let Some(frame) = rx.recv().await {
        sent += 1;
        let order = sent;
        if frame.flags & FLAG_KEYFRAME != 0 {
            cancel_tx.send_replace(order);
        }
        let mut stream = match conn.open_uni().await {
            Ok(s) => s,
            Err(_) => {
                in_flight.fetch_sub(1, Ordering::Relaxed);
                break;
            }
        };
        let mut cancel_rx = cancel_tx.subscribe();
        let in_flight = in_flight.clone();
        tokio::spawn(async move {
            let header = VideoHeader {
                seq: frame.seq,
                pts_us: frame.pts_us,
                flags: frame.flags,
            }
            .encode();
            let cancelled = tokio::select! {
                _ = write_frame(&mut stream, &header, &frame.data) => false,
                _ = cancel_rx.wait_for(|&newest_key| newest_key > order) => true,
            };
            if cancelled {
                let _ = stream.reset(VarInt::from_u32(0));
            }
            let _ =
                in_flight.try_update(Ordering::Relaxed, Ordering::Relaxed, |n| n.checked_sub(1));
        });
    }
    while rx.try_recv().is_ok() {
        let _ = in_flight.try_update(Ordering::Relaxed, Ordering::Relaxed, |n| n.checked_sub(1));
    }
}

async fn write_frame(stream: &mut SendStream, header: &[u8], data: &[u8]) -> Result<(), String> {
    stream
        .write_all(&[STREAM_VIDEO])
        .await
        .map_err(|e| e.to_string())?;
    stream.write_all(header).await.map_err(|e| e.to_string())?;
    stream.write_all(data).await.map_err(|e| e.to_string())?;
    stream.finish().map_err(|e| e.to_string())?;
    let _ = stream.stopped().await;
    Ok(())
}

async fn read_input(conn: Connection, events: Events) {
    while let Ok(mut recv) = conn.accept_uni().await {
        let mut kind = [0u8; 1];
        if recv.read_exact(&mut kind).await.is_err() || kind[0] != STREAM_INPUT {
            continue;
        }
        let events = events.clone();
        tokio::spawn(async move {
            while let Ok(Some(record)) = read_input_record(&mut recv).await {
                events.emit(EVENT_INPUT, &record);
            }
        });
    }
}
