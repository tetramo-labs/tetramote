//! The account this computer syncs saved computers with. The core host answers other devices and keeps the list;
//! this service keeps it in settings, folds it into the saved computers and runs a round on changes and every
//! few minutes.

use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tetra_core::sync::{self, Computer};

use crate::host::HostService;
use crate::store::{now_ms, SavedHost, Settings, Store};

const EVERY: Duration = Duration::from_secs(5 * 60);
const SETTLE: Duration = Duration::from_millis(1500);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountState {
    pub key: Option<String>,
    pub link: Option<String>,
    pub qr_svg: Option<String>,
    pub syncing: bool,
    pub last_sync_at: Option<u64>,
    pub reached: Vec<String>,
    pub tried: usize,
    pub error: Option<String>,
}

#[derive(Default)]
struct Inner {
    syncing: bool,
    last_sync_at: Option<u64>,
    reached: Vec<String>,
    tried: usize,
    error: Option<String>,
}

pub struct AccountService {
    app: AppHandle,
    store: Arc<Store>,
    host: Arc<HostService>,
    inner: Mutex<Inner>,
    kick: mpsc::Sender<()>,
}

impl AccountService {
    pub fn new(app: AppHandle, store: Arc<Store>, host: Arc<HostService>) -> Arc<Self> {
        let (kick, rx) = mpsc::channel();
        let this = Arc::new(Self {
            app,
            store,
            host,
            inner: Mutex::new(Inner::default()),
            kick,
        });
        let worker = this.clone();
        std::thread::Builder::new()
            .name("tetra-account".into())
            .spawn(move || worker.run(rx))
            .expect("account thread");
        this
    }

    pub fn state(&self) -> AccountState {
        let key = self.store.get().account_key;
        let inner = self.inner.lock().unwrap();
        let link = key.as_deref().map(tetra_core::link::make_account);
        AccountState {
            qr_svg: link.as_deref().map(crate::host::qr_svg),
            link,
            key,
            syncing: inner.syncing,
            last_sync_at: inner.last_sync_at,
            reached: inner.reached.clone(),
            tried: inner.tried,
            error: inner.error.clone(),
        }
    }

    pub fn emit(&self) {
        let _ = self.app.emit("account-state", self.state());
    }

    pub fn create(&self) -> Result<(), String> {
        let mut bytes = [0u8; sync::KEY_BYTES];
        getrandom::fill(&mut bytes)
            .map_err(|e| format!("Making a key failed ({e}). Try again."))?;
        self.join(&sync::format_key(&bytes))
    }

    /// Joins with a key or account link; the computers saved here join the account's list.
    pub fn join(&self, text: &str) -> Result<(), String> {
        let key = normalize(text).ok_or(
            "That isn't an account key. Copy it again from a signed-in device.",
        )?;
        let settings = self.store.update(|s| {
            s.computers = sync::merge(&seed(&s.hosts), &[], now_ms());
            s.account_key = Some(key.clone());
        });
        self.host.join_account(Some(&key), &settings.computers);
        *self.inner.lock().unwrap() = Inner::default();
        self.emit();
        self.sync_now();
        Ok(())
    }

    /// Stops syncing here. The computers already saved stay.
    pub fn leave(&self) {
        self.store.update(|s| {
            s.account_key = None;
            s.computers.clear();
        });
        self.host.join_account(None, &[]);
        *self.inner.lock().unwrap() = Inner::default();
        self.emit();
    }

    pub fn sync_now(&self) {
        let _ = self.kick.send(());
    }

    /// Records changes made on this computer and syncs them soon.
    pub fn record(&self, changes: Vec<Computer>) {
        if changes.is_empty() || self.store.get().account_key.is_none() {
            return;
        }
        let merged = self.host.merge_computers(&changes);
        self.store.update(|s| {
            s.computers = sync::merge(
                &s.computers,
                merged.as_deref().unwrap_or(&changes),
                now_ms(),
            );
        });
        self.sync_now();
    }

    fn run(self: Arc<Self>, rx: mpsc::Receiver<()>) {
        loop {
            match rx.recv_timeout(EVERY) {
                Ok(()) => while rx.recv_timeout(SETTLE).is_ok() {},
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
            self.round();
        }
    }

    fn round(&self) {
        if self.store.get().account_key.is_none() {
            return;
        }
        self.inner.lock().unwrap().syncing = true;
        self.emit();
        let round = self.host.sync_round();
        {
            let mut inner = self.inner.lock().unwrap();
            inner.syncing = false;
            match round {
                Some(round) => {
                    let names = self.store.get().computers;
                    inner.reached = round
                        .reached
                        .iter()
                        .map(|id| {
                            names
                                .iter()
                                .find(|c| &c.id == id)
                                .map_or_else(|| "a computer".into(), |c| c.name.clone())
                        })
                        .collect();
                    inner.tried = round.tried;
                    inner.last_sync_at = Some(now_ms());
                    inner.error = None;
                }
                None => {
                    inner.error = Some(
                        "Can't sync until sharing starts. See the status at the top.".into(),
                    );
                }
            }
        }
        self.emit();
    }
}

/// The key from a key or account link, written the standard way.
pub fn normalize(text: &str) -> Option<String> {
    tetra_core::link::parse_account(text)
        .and_then(|k| sync::parse_key(&k))
        .map(|k| sync::format_key(&k))
}

/// The computers saved here as list entries, dated by their last connection so newer changes elsewhere win.
pub fn seed(hosts: &[SavedHost]) -> Vec<Computer> {
    hosts
        .iter()
        .filter_map(|h| {
            Some(Computer {
                id: h.id.clone(),
                name: h.name.clone(),
                secret: Some(h.secret.clone()?),
                updated_at: h.last_connected_at.unwrap_or(0),
                removed: false,
                machine: h.machine.clone(),
            })
        })
        .collect()
}

/// Brings the saved computers in line with the synced list, leaving out this computer itself.
pub fn apply(settings: &mut Settings, own_id: Option<&str>) {
    for c in &settings.computers {
        if own_id == Some(c.id.as_str()) {
            continue;
        }
        if c.removed {
            settings.hosts.retain(|h| h.id != c.id);
            continue;
        }
        match settings.hosts.iter_mut().find(|h| h.id == c.id) {
            Some(h) => {
                h.name = c.name.clone();
                h.secret = c.secret.clone();
                h.machine = c.machine.clone().or(h.machine.take());
            }
            None => settings.hosts.push(SavedHost {
                id: c.id.clone(),
                name: c.name.clone(),
                ticket: String::new(),
                last_connected_at: None,
                secret: c.secret.clone(),
                machine: c.machine.clone(),
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OWN: &str = "1111111111111111111111111111111111111111111111111111111111111111";
    const A: &str = "2222222222222222222222222222222222222222222222222222222222222222";
    const B: &str = "3333333333333333333333333333333333333333333333333333333333333333";
    const C: &str = "4444444444444444444444444444444444444444444444444444444444444444";
    const SECRET: &str = "0123456789abcdef0123456789abcdef";

    fn host(id: &str, name: &str, secret: Option<&str>) -> SavedHost {
        SavedHost {
            id: id.into(),
            name: name.into(),
            ticket: "ticket".into(),
            last_connected_at: Some(5),
            secret: secret.map(Into::into),
            machine: None,
        }
    }

    fn computer(id: &str, name: &str, removed: bool) -> Computer {
        Computer {
            id: id.into(),
            name: name.into(),
            secret: (!removed).then(|| SECRET.into()),
            updated_at: 10,
            removed,
            machine: None,
        }
    }

    #[test]
    fn applies_additions_renames_and_removals_but_not_itself() {
        let mut settings = Settings {
            hosts: vec![host(A, "Old", Some(SECRET)), host(B, "Gone", Some(SECRET))],
            computers: vec![
                computer(OWN, "This Mac", false),
                computer(A, "Renamed", false),
                computer(B, "", true),
                computer(C, "New", false),
            ],
            ..Settings::default()
        };
        apply(&mut settings, Some(OWN));
        let names: Vec<_> = settings
            .hosts
            .iter()
            .map(|h| (h.id.as_str(), h.name.as_str()))
            .collect();
        assert_eq!(names, vec![(A, "Renamed"), (C, "New")]);
        assert_eq!(settings.hosts[0].ticket, "ticket");
    }

    #[test]
    fn seeds_only_computers_with_a_secret() {
        let seeded = seed(&[host(A, "Mac", Some(SECRET)), host(B, "Old", None)]);
        assert_eq!(seeded.len(), 1);
        assert_eq!(seeded[0].id, A);
        assert_eq!(seeded[0].updated_at, 5);
    }

    #[test]
    fn normalizes_keys_and_links() {
        assert_eq!(
            normalize("https://remote.tetramote.com/#account=0012-4567-89ab-cdef-ghjk-mnpq")
                .as_deref(),
            Some("0012-4567-89AB-CDEF-GHJK-MNPQ")
        );
        assert_eq!(
            normalize("0012 4567 89AB CDEF GHJK MNPQ").as_deref(),
            Some("0012-4567-89AB-CDEF-GHJK-MNPQ")
        );
        assert_eq!(normalize("not a key"), None);
    }
}
