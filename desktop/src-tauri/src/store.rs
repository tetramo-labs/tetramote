use std::collections::HashMap;
use std::fs;
use std::io::Write;
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

const KEY_SERVICE: &str = "com.tetramo.tetramote.host";
const HOST_KEY: Secret = Secret {
    account: "endpoint-secret-key",
    name: "this computer's key",
    is_valid: is_key,
    create: tetra_core::net::generate_secret_key,
};
const CLIENT_KEY: Secret = Secret {
    account: "client-secret-key",
    name: "this computer's key",
    is_valid: is_key,
    create: tetra_core::net::generate_secret_key,
};
const LINK_SECRET: Secret = Secret {
    account: "link-secret",
    name: "this computer's link",
    is_valid: is_link_secret,
    create: crate::pairing::new_secret,
};
const STAGED_SERVICE: &str = "com.tetramo.tetramote.host.staged";
const LOGIN_WINDOW_FILE: &str = "login-window.json";

struct Secret {
    account: &'static str,
    name: &'static str,
    is_valid: fn(&str) -> bool,
    create: fn() -> String,
}

/// What the login-window host needs and can't read from the locked login keychain. The app writes it, readable
/// only by this user and root, while Open at boot is on.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct LoginWindowSecrets {
    host_key: String,
    link_secret: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PairedDevice {
    pub id: String,
    pub name: String,
    pub paired_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedHost {
    pub id: String,
    pub name: String,
    pub ticket: String,
    pub last_connected_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum KeyboardMode {
    Raw,
    #[default]
    Translated,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct StreamQuality {
    #[serde(rename = "resolution")]
    pub long_edge: Option<u32>,
    pub fps: u32,
    pub bitrate_auto: bool,
    pub bitrate_mbps: u32,
}

impl Default for StreamQuality {
    fn default() -> Self {
        Self {
            long_edge: None,
            fps: 60,
            bitrate_auto: true,
            bitrate_mbps: 8,
        }
    }
}

impl StreamQuality {
    pub fn wire_stream_prefs(&self, max_long_edge: Option<u32>, cursor: bool) -> serde_json::Value {
        let mut prefs = serde_json::json!({"fps": self.fps, "cursor": cursor});
        if let Some(px) = max_long_edge {
            prefs["maxLongEdge"] = px.into();
        }
        if let Some(px) = self.long_edge {
            prefs["resolution"] = px.into();
        }
        if !self.bitrate_auto {
            prefs["bitrate"] = (u64::from(self.bitrate_mbps) * 1_000_000).into();
        }
        prefs
    }
}

pub const N0_PUBLIC_RELAYS: &str = "";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub relay_url: String,
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub mesh_grants: std::collections::BTreeMap<String, String>,
    pub trusted: Vec<PairedDevice>,
    pub hosts: Vec<SavedHost>,
    pub play_audio: bool,
    pub hide_local_pointer: bool,
    pub keyboard_mode: KeyboardMode,
    pub stream_quality: StreamQuality,
    pub reowned_secrets: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_key: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub computers: Vec<tetra_core::sync::Computer>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            relay_url: N0_PUBLIC_RELAYS.into(),
            mesh_grants: Default::default(),
            trusted: Vec::new(),
            hosts: Vec::new(),
            play_audio: true,
            hide_local_pointer: false,
            keyboard_mode: KeyboardMode::Translated,
            stream_quality: StreamQuality::default(),
            reowned_secrets: Vec::new(),
            account_key: None,
            computers: Vec::new(),
        }
    }
}

trait Keychain: Send + Sync {
    fn get(&self, service: &str, account: &str) -> keyring::Result<String>;
    fn set(&self, service: &str, account: &str, secret: &str) -> keyring::Result<()>;
    fn delete_without_reading(&self, service: &str, account: &str) -> keyring::Result<()>;
}

pub struct Store {
    path: PathBuf,
    settings: Mutex<Settings>,
    profile: Option<String>,
    keychain: Option<Box<dyn Keychain>>,
    secrets: Mutex<HashMap<&'static str, String>>,
}

impl Store {
    pub fn open(dir: PathBuf) -> Self {
        let profile = std::env::var("TETRAMOTE_PROFILE")
            .ok()
            .filter(|p| !p.is_empty());
        let file = profile.as_ref().map_or("settings.json".to_string(), |p| {
            format!("settings.{p}.json")
        });
        Self::load(
            dir.join(file),
            profile,
            Some(Box::new(SystemKeychain)),
            HashMap::new(),
        )
    }

    pub fn open_login_window(dir: PathBuf) -> Option<Self> {
        let secrets = fs::read(dir.join(LOGIN_WINDOW_FILE))
            .ok()
            .and_then(|b| serde_json::from_slice::<LoginWindowSecrets>(&b).ok())?;
        Some(Self::load(
            dir.join("settings.json"),
            None,
            None,
            HashMap::from([
                (HOST_KEY.account, secrets.host_key),
                (LINK_SECRET.account, secrets.link_secret),
            ]),
        ))
    }

    fn load(
        path: PathBuf,
        profile: Option<String>,
        keychain: Option<Box<dyn Keychain>>,
        secrets: HashMap<&'static str, String>,
    ) -> Self {
        let settings = fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self {
            path,
            settings: Mutex::new(settings),
            profile,
            keychain,
            secrets: Mutex::new(secrets),
        }
    }

    pub fn relaunch_path(&self) -> PathBuf {
        self.path.with_extension("relaunch.json")
    }

    pub fn dir(&self) -> PathBuf {
        self.path.parent().map(PathBuf::from).unwrap_or_default()
    }

    fn login_window_path(&self) -> PathBuf {
        self.path.with_file_name(
            self.profile
                .as_ref()
                .map_or(LOGIN_WINDOW_FILE.to_string(), |p| {
                    format!("login-window.{p}.json")
                }),
        )
    }

    pub fn login_window_enabled(&self) -> bool {
        self.login_window_path().exists()
    }

    pub fn write_login_window_secrets(&self) -> Result<(), String> {
        let secrets = LoginWindowSecrets {
            host_key: self.host_key()?,
            link_secret: self.link_secret()?,
        };
        let json = serde_json::to_vec(&secrets).map_err(|e| e.to_string())?;
        let path = self.login_window_path();
        if let Some(dir) = path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let _ = fs::remove_file(&path);
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        options.mode(0o600);
        options
            .open(&path)
            .and_then(|mut file| file.write_all(&json))
            .map_err(|e| {
                format!("Saving this computer's key for the login screen failed ({e}). Turn Open at boot on again.")
            })
    }

    pub fn remove_login_window_secrets(&self) {
        let _ = fs::remove_file(self.login_window_path());
    }

    pub fn get(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }

    pub fn update(&self, f: impl FnOnce(&mut Settings)) -> Settings {
        let mut settings = self.settings.lock().unwrap();
        f(&mut settings);
        if let Some(dir) = self.path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_vec_pretty(&*settings) {
            let _ = fs::write(&self.path, json);
        }
        settings.clone()
    }

    pub fn save_mesh_grant(&self, id: String, name: Option<String>) -> Result<(), String> {
        let mut settings = self.settings.lock().unwrap();
        let mut next = settings.clone();
        if let Some(name) = name {
            next.mesh_grants.insert(id, name);
        } else {
            next.mesh_grants.remove(&id);
        }
        let save = || -> std::io::Result<()> {
            if let Some(parent) = self.path.parent() {
                fs::create_dir_all(parent)?;
            }
            let suffix =
                getrandom::u64().map_err(|_| std::io::Error::other("randomness unavailable"))?;
            let tmp = self.path.with_extension(format!("{suffix}.tmp"));
            let mut options = fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            options.mode(0o600);
            let mut file = options.open(&tmp)?;
            let result = file
                .write_all(&serde_json::to_vec_pretty(&next)?)
                .and_then(|_| file.sync_all())
                .and_then(|_| fs::rename(&tmp, &self.path));
            if result.is_err() {
                let _ = fs::remove_file(tmp);
            }
            result
        };
        save().map_err(|e| {
            format!("Could not save Mesh access ({e}). Check file permissions and try again.")
        })?;
        *settings = next;
        Ok(())
    }

    pub fn host_key(&self) -> Result<String, String> {
        self.secret(&HOST_KEY)
    }

    pub fn client_key(&self) -> Result<String, String> {
        self.secret(&CLIENT_KEY)
    }

    pub fn link_secret(&self) -> Result<String, String> {
        self.secret(&LINK_SECRET)
    }

    pub fn set_link_secret(&self, secret: &str) -> Result<(), String> {
        let Some(keychain) = &self.keychain else {
            self.secrets
                .lock()
                .unwrap()
                .insert(LINK_SECRET.account, secret.to_string());
            return Ok(());
        };
        keychain
            .set(KEY_SERVICE, &self.account(LINK_SECRET.account), secret)
            .map_err(|e| {
                format!("Saving this computer's link to the keychain failed ({e}). Unlock the keychain, then make a new link again.")
            })?;
        self.secrets
            .lock()
            .unwrap()
            .insert(LINK_SECRET.account, secret.to_string());
        if self.login_window_enabled() {
            self.write_login_window_secrets()?;
        }
        Ok(())
    }

    fn secret(&self, secret: &Secret) -> Result<String, String> {
        let mut secrets = self.secrets.lock().unwrap();
        if let Some(value) = secrets.get(secret.account) {
            return Ok(value.clone());
        }
        let Some(keychain) = &self.keychain else {
            return Err(format!(
                "Tetramote can't read {} at the login screen. Log in to use it.",
                secret.name
            ));
        };
        let keychain = keychain.as_ref();
        let account = self.account(secret.account);
        let value = match read(keychain, &account) {
            Ok(Some(value)) if (secret.is_valid)(&value) => {
                if cfg!(target_os = "macos") && !self.reowned(secret) {
                    self.reown(keychain, secret, &account, &value);
                }
                value
            }
            Ok(_) | Err(keyring::Error::BadEncoding(_)) => {
                let created = (secret.create)();
                keychain
                    .set(KEY_SERVICE, &account, &created)
                    .map_err(|e| {
                        format!(
                            "Saving {} to the keychain failed ({e}). Unlock the keychain and restart Tetramote.",
                            secret.name
                        )
                    })?;
                self.mark_reowned(secret);
                created
            }
            Err(e) => {
                return Err(format!(
                    "Reading {} from the keychain failed ({e}). Restart Tetramote and allow it to use the keychain when asked.",
                    secret.name
                ))
            }
        };
        secrets.insert(secret.account, value.clone());
        Ok(value)
    }

    fn reowned(&self, secret: &Secret) -> bool {
        self.settings
            .lock()
            .unwrap()
            .reowned_secrets
            .iter()
            .any(|a| a == secret.account)
    }

    fn mark_reowned(&self, secret: &Secret) {
        if !self.reowned(secret) {
            self.update(|s| s.reowned_secrets.push(secret.account.to_string()));
        }
    }

    fn reown(&self, keychain: &dyn Keychain, secret: &Secret, account: &str, value: &str) {
        let result = keychain
            .set(STAGED_SERVICE, account, value)
            .and_then(|()| keychain.delete_without_reading(KEY_SERVICE, account))
            .and_then(|()| keychain.set(KEY_SERVICE, account, value))
            .and_then(|()| keychain.delete_without_reading(STAGED_SERVICE, account));
        match result {
            Ok(()) => self.mark_reowned(secret),
            Err(e) => log::warn!(
                "Saving {account} again in the keychain failed ({e}); trying again next launch."
            ),
        }
    }

    fn account(&self, base: &str) -> String {
        self.profile
            .as_ref()
            .map_or(base.to_string(), |p| format!("{base}.{p}"))
    }
}

fn read(keychain: &dyn Keychain, account: &str) -> keyring::Result<Option<String>> {
    match keychain.get(KEY_SERVICE, account) {
        Err(keyring::Error::NoEntry) => {}
        found => return found.map(Some),
    }
    match keychain.get(STAGED_SERVICE, account) {
        Ok(staged) => {
            if keychain.set(KEY_SERVICE, account, &staged).is_ok() {
                let _ = keychain.delete_without_reading(STAGED_SERVICE, account);
            }
            Ok(Some(staged))
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e),
    }
}

fn is_key(s: &str) -> bool {
    s.len() == 64
}

fn is_link_secret(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

struct SystemKeychain;

impl Keychain for SystemKeychain {
    fn get(&self, service: &str, account: &str) -> keyring::Result<String> {
        keyring::Entry::new(service, account)?.get_password()
    }

    fn set(&self, service: &str, account: &str, secret: &str) -> keyring::Result<()> {
        keyring::Entry::new(service, account)?.set_password(secret)
    }

    #[cfg(target_os = "macos")]
    fn delete_without_reading(&self, service: &str, account: &str) -> keyring::Result<()> {
        use core_foundation::base::TCFType;
        use keyring::macos::decode_error;
        use security_framework::item::{ItemClass, ItemSearchOptions, Reference, SearchResult};
        use security_framework::os::macos::keychain::{SecKeychain, SecPreferencesDomain};

        let keychain =
            SecKeychain::default_for_domain(SecPreferencesDomain::User).map_err(decode_error)?;
        let found = ItemSearchOptions::new()
            .class(ItemClass::generic_password())
            .keychains(&[keychain])
            .service(service)
            .account(account)
            .load_refs(true)
            .search()
            .map_err(decode_error)?;
        let Some(SearchResult::Ref(Reference::KeychainItem(item))) = found.into_iter().next()
        else {
            return Err(keyring::Error::NoEntry);
        };
        let status = unsafe {
            security_framework_sys::keychain_item::SecKeychainItemDelete(item.as_concrete_TypeRef())
        };
        if status == 0 {
            Ok(())
        } else {
            Err(decode_error(security_framework::base::Error::from_code(
                status,
            )))
        }
    }

    #[cfg(not(target_os = "macos"))]
    fn delete_without_reading(&self, service: &str, account: &str) -> keyring::Result<()> {
        keyring::Entry::new(service, account)?.delete_credential()
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::sync::Arc;

    const OLD_APP: &str = "an older Tetramote";
    const THIS_APP: &str = "this Tetramote";
    const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const LINK: &str = "fedcba9876543210fedcba9876543210";
    const HOST_ACCOUNT: &str = "endpoint-secret-key.test";
    const LINK_ACCOUNT: &str = "link-secret.test";

    #[derive(Default)]
    struct Items {
        items: HashMap<(String, String), (String, &'static str)>,
        reads: Vec<String>,
        deletes: Vec<String>,
        deny_reads: bool,
        refuse: HashSet<String>,
    }

    #[test]
    fn keeps_the_keychain_names_that_hold_this_computers_identity() {
        assert_eq!(KEY_SERVICE, "com.tetramo.tetramote.host");
        assert_eq!(STAGED_SERVICE, "com.tetramo.tetramote.host.staged");
        assert_eq!(HOST_KEY.account, "endpoint-secret-key");
        assert_eq!(CLIENT_KEY.account, "client-secret-key");
        assert_eq!(LINK_SECRET.account, "link-secret");
    }

    #[derive(Clone, Default)]
    struct FakeKeychain(Arc<Mutex<Items>>);

    impl FakeKeychain {
        fn holding(service: &str, account: &str, secret: &str, owner: &'static str) -> Self {
            let keychain = Self::default();
            keychain.put(service, account, secret, owner);
            keychain
        }

        fn put(&self, service: &str, account: &str, secret: &str, owner: &'static str) {
            self.0.lock().unwrap().items.insert(
                (service.to_string(), account.to_string()),
                (secret.to_string(), owner),
            );
        }

        fn item(&self, service: &str, account: &str) -> Option<(String, &'static str)> {
            self.0
                .lock()
                .unwrap()
                .items
                .get(&(service.to_string(), account.to_string()))
                .cloned()
        }

        fn reads(&self) -> Vec<String> {
            self.0.lock().unwrap().reads.clone()
        }

        fn deletes(&self) -> Vec<String> {
            self.0.lock().unwrap().deletes.clone()
        }
    }

    impl Keychain for FakeKeychain {
        fn get(&self, service: &str, account: &str) -> keyring::Result<String> {
            let mut items = self.0.lock().unwrap();
            items.reads.push(format!("{service} {account}"));
            if items.deny_reads {
                return Err(keyring::Error::PlatformFailure(
                    "User canceled the operation.".into(),
                ));
            }
            items
                .items
                .get(&(service.to_string(), account.to_string()))
                .map(|(secret, _)| secret.clone())
                .ok_or(keyring::Error::NoEntry)
        }

        fn set(&self, service: &str, account: &str, secret: &str) -> keyring::Result<()> {
            let mut items = self.0.lock().unwrap();
            if items.refuse.contains(&format!("set {service}")) {
                return Err(keyring::Error::PlatformFailure("The disk is full.".into()));
            }
            let key = (service.to_string(), account.to_string());
            let owner = items.items.get(&key).map_or(THIS_APP, |(_, owner)| *owner);
            items.items.insert(key, (secret.to_string(), owner));
            Ok(())
        }

        fn delete_without_reading(&self, service: &str, account: &str) -> keyring::Result<()> {
            let mut items = self.0.lock().unwrap();
            if items.refuse.contains(&format!("delete {service}")) {
                return Err(keyring::Error::PlatformFailure(
                    "Invalid attempt to change the owner of this item.".into(),
                ));
            }
            items.deletes.push(format!("{service} {account}"));
            items
                .items
                .remove(&(service.to_string(), account.to_string()))
                .map(|_| ())
                .ok_or(keyring::Error::NoEntry)
        }
    }

    struct Launch {
        dir: PathBuf,
    }

    impl Launch {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("tetramote-store-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            Self { dir }
        }

        fn store(&self, keychain: &FakeKeychain) -> Store {
            Store::load(
                self.dir.join("settings.test.json"),
                Some("test".to_string()),
                Some(Box::new(keychain.clone())),
                HashMap::new(),
            )
        }
    }

    impl Drop for Launch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn mesh_grants_survive_relaunch_without_pairing() {
        let launch = Launch::new("mesh");
        let keychain = FakeKeychain::default();
        let id = "a".repeat(64);
        let store = launch.store(&keychain);
        assert!(store.get().mesh_grants.is_empty());
        store
            .save_mesh_grant(id.clone(), Some("Laptop".into()))
            .unwrap();
        let reopened = launch.store(&keychain);
        assert_eq!(reopened.get().mesh_grants[&id], "Laptop");
        assert!(reopened.get().trusted.is_empty());
        reopened.save_mesh_grant(id, None).unwrap();
        assert!(launch.store(&keychain).get().mesh_grants.is_empty());
    }

    #[test]
    fn a_missing_key_is_created_and_saved_once() {
        let launch = Launch::new("missing");
        let keychain = FakeKeychain::default();
        let store = launch.store(&keychain);
        let key = store.host_key().unwrap();
        assert_eq!(key.len(), 64);
        assert_eq!(store.host_key().unwrap(), key);
        assert_eq!(
            keychain.item(KEY_SERVICE, HOST_ACCOUNT),
            Some((key.clone(), THIS_APP))
        );
        assert_eq!(launch.store(&keychain).host_key().unwrap(), key);
        assert!(keychain.deletes().is_empty());
    }

    #[test]
    fn a_failed_read_is_an_error_and_keeps_the_saved_secrets() {
        let launch = Launch::new("denied");
        let keychain = FakeKeychain::holding(KEY_SERVICE, HOST_ACCOUNT, KEY, OLD_APP);
        keychain.put(KEY_SERVICE, LINK_ACCOUNT, LINK, OLD_APP);
        keychain.0.lock().unwrap().deny_reads = true;
        let store = launch.store(&keychain);
        assert_eq!(
            store.host_key().unwrap_err(),
            "Reading this computer's key from the keychain failed (Platform secure storage failure: User canceled the operation.). Restart Tetramote and allow it to use the keychain when asked."
        );
        assert_eq!(
            store.link_secret().unwrap_err(),
            "Reading this computer's link from the keychain failed (Platform secure storage failure: User canceled the operation.). Restart Tetramote and allow it to use the keychain when asked."
        );
        assert_eq!(
            keychain.item(KEY_SERVICE, HOST_ACCOUNT),
            Some((KEY.to_string(), OLD_APP))
        );
        assert_eq!(
            keychain.item(KEY_SERVICE, LINK_ACCOUNT),
            Some((LINK.to_string(), OLD_APP))
        );
        assert!(keychain.deletes().is_empty());

        keychain.0.lock().unwrap().deny_reads = false;
        assert_eq!(store.host_key().unwrap(), KEY);
    }

    #[test]
    fn each_secret_is_read_from_the_keychain_once() {
        let launch = Launch::new("cached");
        let keychain = FakeKeychain::holding(KEY_SERVICE, HOST_ACCOUNT, KEY, THIS_APP);
        keychain.put(KEY_SERVICE, LINK_ACCOUNT, LINK, THIS_APP);
        let store = launch.store(&keychain);
        for _ in 0..3 {
            assert_eq!(store.host_key().unwrap(), KEY);
            assert_eq!(store.link_secret().unwrap(), LINK);
        }
        store.write_login_window_secrets().unwrap();
        assert_eq!(
            keychain.reads(),
            [
                format!("{KEY_SERVICE} {HOST_ACCOUNT}"),
                format!("{KEY_SERVICE} {LINK_ACCOUNT}"),
            ]
        );
    }

    #[test]
    fn a_new_link_is_saved_and_read_back_without_the_keychain() {
        let launch = Launch::new("new-link");
        let keychain = FakeKeychain::holding(KEY_SERVICE, LINK_ACCOUNT, LINK, THIS_APP);
        let store = launch.store(&keychain);
        assert_eq!(store.link_secret().unwrap(), LINK);
        store
            .set_link_secret("00112233445566778899aabbccddeeff")
            .unwrap();
        assert_eq!(
            store.link_secret().unwrap(),
            "00112233445566778899aabbccddeeff"
        );
        assert_eq!(
            keychain.item(KEY_SERVICE, LINK_ACCOUNT).unwrap().0,
            "00112233445566778899aabbccddeeff"
        );
        assert_eq!(keychain.reads().len(), 1);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn an_older_apps_item_is_saved_again_once_so_this_app_owns_it() {
        let launch = Launch::new("reown");
        let keychain = FakeKeychain::holding(KEY_SERVICE, HOST_ACCOUNT, KEY, OLD_APP);
        assert_eq!(launch.store(&keychain).host_key().unwrap(), KEY);
        assert_eq!(
            keychain.item(KEY_SERVICE, HOST_ACCOUNT),
            Some((KEY.to_string(), THIS_APP))
        );
        assert_eq!(keychain.item(STAGED_SERVICE, HOST_ACCOUNT), None);
        assert_eq!(
            keychain.deletes(),
            [
                format!("{KEY_SERVICE} {HOST_ACCOUNT}"),
                format!("{STAGED_SERVICE} {HOST_ACCOUNT}"),
            ]
        );

        assert_eq!(launch.store(&keychain).host_key().unwrap(), KEY);
        assert_eq!(keychain.deletes().len(), 2);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_failed_resave_keeps_the_old_item_and_tries_again_next_launch() {
        let launch = Launch::new("reown-fails");
        let keychain = FakeKeychain::holding(KEY_SERVICE, HOST_ACCOUNT, KEY, OLD_APP);
        keychain
            .0
            .lock()
            .unwrap()
            .refuse
            .insert(format!("delete {KEY_SERVICE}"));
        assert_eq!(launch.store(&keychain).host_key().unwrap(), KEY);
        assert_eq!(
            keychain.item(KEY_SERVICE, HOST_ACCOUNT),
            Some((KEY.to_string(), OLD_APP))
        );

        keychain.0.lock().unwrap().refuse.clear();
        assert_eq!(launch.store(&keychain).host_key().unwrap(), KEY);
        assert_eq!(
            keychain.item(KEY_SERVICE, HOST_ACCOUNT),
            Some((KEY.to_string(), THIS_APP))
        );
        assert_eq!(keychain.item(STAGED_SERVICE, HOST_ACCOUNT), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_resave_that_cannot_add_the_item_back_keeps_the_secret_staged() {
        let launch = Launch::new("reown-add-fails");
        let keychain = FakeKeychain::holding(KEY_SERVICE, HOST_ACCOUNT, KEY, OLD_APP);
        keychain
            .0
            .lock()
            .unwrap()
            .refuse
            .insert(format!("set {KEY_SERVICE}"));
        assert_eq!(launch.store(&keychain).host_key().unwrap(), KEY);
        assert_eq!(keychain.item(KEY_SERVICE, HOST_ACCOUNT), None);
        assert_eq!(
            keychain.item(STAGED_SERVICE, HOST_ACCOUNT),
            Some((KEY.to_string(), THIS_APP))
        );

        keychain.0.lock().unwrap().refuse.clear();
        assert_eq!(launch.store(&keychain).host_key().unwrap(), KEY);
        assert_eq!(
            keychain.item(KEY_SERVICE, HOST_ACCOUNT),
            Some((KEY.to_string(), THIS_APP))
        );
        assert_eq!(keychain.item(STAGED_SERVICE, HOST_ACCOUNT), None);
    }

    #[test]
    fn a_resave_that_stopped_halfway_is_finished_from_the_staged_copy() {
        let launch = Launch::new("staged");
        let keychain = FakeKeychain::holding(STAGED_SERVICE, HOST_ACCOUNT, KEY, THIS_APP);
        assert_eq!(launch.store(&keychain).host_key().unwrap(), KEY);
        assert_eq!(
            keychain.item(KEY_SERVICE, HOST_ACCOUNT),
            Some((KEY.to_string(), THIS_APP))
        );
        assert_eq!(keychain.item(STAGED_SERVICE, HOST_ACCOUNT), None);
    }

    #[test]
    fn the_login_window_store_never_reaches_the_keychain() {
        let launch = Launch::new("login-window");
        fs::create_dir_all(&launch.dir).unwrap();
        fs::write(
            launch.dir.join(LOGIN_WINDOW_FILE),
            format!(r#"{{"hostKey":"{KEY}","linkSecret":"{LINK}"}}"#),
        )
        .unwrap();
        let store = Store::open_login_window(launch.dir.clone()).unwrap();
        assert_eq!(store.host_key().unwrap(), KEY);
        assert_eq!(store.link_secret().unwrap(), LINK);
        assert!(store.client_key().is_err());
    }

    #[test]
    fn keyboard_mode_defaults_to_translated() {
        let old: Settings =
            serde_json::from_str(r#"{"playAudio":false,"hideLocalPointer":true}"#).unwrap();
        assert_eq!(old.keyboard_mode, KeyboardMode::Translated);
        let raw: Settings = serde_json::from_str(r#"{"keyboardMode":"raw"}"#).unwrap();
        assert_eq!(raw.keyboard_mode, KeyboardMode::Raw);
        assert_eq!(
            serde_json::to_value(Settings::default()).unwrap()["keyboardMode"],
            "translated"
        );
    }

    #[test]
    fn stream_quality_defaults_to_the_phones_and_builds_its_prefs() {
        let old: Settings = serde_json::from_str(r#"{"playAudio":true}"#).unwrap();
        assert_eq!(
            serde_json::to_value(old.stream_quality).unwrap(),
            serde_json::json!({"resolution": null, "fps": 60, "bitrateAuto": true, "bitrateMbps": 8})
        );
        assert_eq!(
            old.stream_quality.wire_stream_prefs(Some(2560), false),
            serde_json::json!({"maxLongEdge": 2560, "fps": 60, "cursor": false})
        );
        let fixed = StreamQuality {
            long_edge: Some(1280),
            fps: 30,
            bitrate_auto: false,
            bitrate_mbps: 12,
        };
        assert_eq!(
            fixed.wire_stream_prefs(None, true),
            serde_json::json!({"resolution": 1280, "fps": 30, "cursor": true, "bitrate": 12_000_000})
        );
    }
}
