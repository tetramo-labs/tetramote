//! Account sync: devices holding the same account key keep one list of computers, exchanged directly between
//! them over iroh with ALPN `tetramote/sync/1`. `PROTOCOL.md` describes the exchange; nothing is stored anywhere
//! but on the devices.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncWrite};

use crate::protocol::{hex_encode, read_message, write_message};

pub const SYNC_ALPN: &[u8] = b"tetramote/sync/1";
pub const SYNC_VERSION: u32 = 1;
pub const KEY_BYTES: usize = 15;
pub const MAX_COMPUTERS: usize = 500;
const MAX_NAME: usize = 200;
const TOMBSTONE_MS: u64 = 90 * 24 * 60 * 60 * 1000;
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// One saved computer. `removed` entries are kept for 90 days so a removal reaches every device instead of the
/// computer coming back from one that still has it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Computer {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret: Option<String>,
    pub updated_at: u64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub removed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

impl Computer {
    fn valid(&self) -> bool {
        is_hex(&self.id, 64)
            && self.name.chars().count() <= MAX_NAME
            && self.machine.as_deref().is_none_or(|m| is_hex(m, 16))
            && match &self.secret {
                Some(s) => is_hex(s, 32),
                None => self.removed,
            }
    }

    fn outranks(&self, other: &Computer) -> bool {
        (self.updated_at, self.removed, &self.name, &self.secret)
            > (other.updated_at, other.removed, &other.name, &other.secret)
    }
}

pub fn now_ms() -> u64 {
    web_time::SystemTime::now()
        .duration_since(web_time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Per computer, the newest change wins; equal times resolve the same way on every device. Of two computers with
/// the same machine id (one computer that got a new key), only the newest stays; the other is removed. Invalid
/// entries and removals older than 90 days are dropped. The result is sorted by id.
pub fn merge(local: &[Computer], incoming: &[Computer], now_ms: u64) -> Vec<Computer> {
    let mut by_id: BTreeMap<&str, &Computer> = BTreeMap::new();
    for c in local.iter().chain(incoming).filter(|c| c.valid()) {
        match by_id.get(c.id.as_str()) {
            Some(kept) if !c.outranks(kept) => {}
            _ => {
                by_id.insert(&c.id, c);
            }
        }
    }
    let mut newest: BTreeMap<&str, &Computer> = BTreeMap::new();
    for c in by_id.values().filter(|c| !c.removed) {
        if let Some(machine) = c.machine.as_deref() {
            match newest.get(machine) {
                Some(kept) if (kept.updated_at, &kept.id) >= (c.updated_at, &c.id) => {}
                _ => {
                    newest.insert(machine, c);
                }
            }
        }
    }
    by_id
        .into_values()
        .map(|c| match c.machine.as_deref().and_then(|m| newest.get(m)) {
            Some(winner) if !c.removed && winner.id != c.id => Computer {
                id: c.id.clone(),
                name: String::new(),
                secret: None,
                updated_at: winner.updated_at,
                removed: true,
                machine: None,
            },
            _ => c.clone(),
        })
        .filter(|c| !(c.removed && c.updated_at.saturating_add(TOMBSTONE_MS) < now_ms))
        .take(MAX_COMPUTERS)
        .collect()
}

/// A computer's machine id: 16 hex characters derived one way from the OS's own id for the machine, so links and
/// lists can tell a computer that got a new key from a different one without carrying the hardware id itself.
pub fn machine_id(os_id: &str) -> Option<String> {
    let os_id = os_id.trim();
    (!os_id.is_empty())
        .then(|| hex_encode(&blake3::derive_key("tetramote machine id v1", os_id.as_bytes())[..8]))
}

/// An account key: 15 random bytes, written as 24 Crockford base32 characters in groups of four.
pub fn format_key(bytes: &[u8; KEY_BYTES]) -> String {
    let mut bits = 0u32;
    let mut count = 0;
    let mut chars = Vec::with_capacity(24);
    for &b in bytes {
        bits = (bits << 8) | u32::from(b);
        count += 8;
        while count >= 5 {
            count -= 5;
            chars.push(ALPHABET[((bits >> count) & 31) as usize]);
        }
    }
    chars
        .chunks(4)
        .map(|c| std::str::from_utf8(c).unwrap_or_default())
        .collect::<Vec<_>>()
        .join("-")
}

/// Reads a key typed loosely: any case, with or without dashes or spaces, O for 0 and I or L for 1.
pub fn parse_key(text: &str) -> Option<[u8; KEY_BYTES]> {
    let mut out = [0u8; KEY_BYTES];
    let mut bits = 0u32;
    let mut count = 0;
    let mut index = 0;
    let mut digits = 0;
    for c in text.trim().chars() {
        let c = match c.to_ascii_uppercase() {
            '-' | ' ' => continue,
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        };
        let value = ALPHABET.iter().position(|&a| a as char == c)? as u32;
        digits += 1;
        if digits > 24 {
            return None;
        }
        bits = (bits << 5) | value;
        count += 5;
        if count >= 8 {
            count -= 8;
            out[index] = (bits >> count) as u8;
            index += 1;
        }
    }
    (digits == 24).then_some(out)
}

/// What a key unlocks. `account` names the account in a hello without revealing the key; `discovery` is the
/// iroh secret key whose pkarr record lists computers in the account.
#[derive(Clone)]
pub struct AccountKeys {
    pub account: String,
    auth: [u8; 32],
    pub discovery: [u8; 32],
}

impl AccountKeys {
    pub fn new(key: &[u8; KEY_BYTES]) -> Self {
        Self {
            account: hex_encode(&blake3::derive_key("tetramote account id v1", key)[..8]),
            auth: blake3::derive_key("tetramote sync auth v1", key),
            discovery: blake3::derive_key("tetramote discovery v1", key),
        }
    }

    pub fn from_text(text: &str) -> Option<Self> {
        parse_key(text).map(|k| Self::new(&k))
    }

    /// Ties a proof to both endpoint ids, which iroh authenticates, so it can't be replayed on another connection.
    fn proof(&self, role: &str, from: &str, to: &str) -> blake3::Hash {
        blake3::keyed_hash(&self.auth, format!("{role}\n{from}\n{to}").as_bytes())
    }

    fn check(&self, role: &str, from: &str, to: &str, proof: &str) -> bool {
        blake3::Hash::from_hex(proof).is_ok_and(|p| p == self.proof(role, from, to))
    }
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "t")]
enum Message {
    #[serde(rename = "syncHello", rename_all = "camelCase")]
    Hello {
        v: u32,
        account: String,
        proof: String,
    },
    #[serde(rename = "syncList", rename_all = "camelCase")]
    List {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        proof: Option<String>,
        computers: Vec<Computer>,
    },
    #[serde(rename = "syncRejected", rename_all = "camelCase")]
    Rejected { reason: String },
}

/// Why an exchange ended without a list: `account` when the other side isn't in this account.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExchangeError {
    NotInAccount,
    Failed(String),
}

impl std::fmt::Display for ExchangeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotInAccount => f.write_str("not in this account"),
            Self::Failed(e) => f.write_str(e),
        }
    }
}

async fn send<W: AsyncWrite + Unpin>(w: &mut W, m: &Message) -> Result<(), ExchangeError> {
    let body = serde_json::to_vec(m).map_err(|e| ExchangeError::Failed(e.to_string()))?;
    write_message(w, &body)
        .await
        .map_err(|e| ExchangeError::Failed(format!("sending failed: {e}")))
}

async fn receive<R: AsyncRead + Unpin>(r: &mut R) -> Result<Message, ExchangeError> {
    let body = read_message(r)
        .await
        .map_err(|e| ExchangeError::Failed(format!("reading failed: {e}")))?
        .ok_or_else(|| ExchangeError::Failed("the other device closed the stream".into()))?;
    serde_json::from_slice(&body).map_err(|e| ExchangeError::Failed(format!("bad message: {e}")))
}

/// The dialing side: proves the key, checks the other side's proof, merges its list into `local` and sends the
/// result back. Returns the merged list.
pub async fn dial<W, R>(
    w: &mut W,
    r: &mut R,
    keys: &AccountKeys,
    own_id: &str,
    peer_id: &str,
    local: &[Computer],
    now_ms: u64,
) -> Result<Vec<Computer>, ExchangeError>
where
    W: AsyncWrite + Unpin,
    R: AsyncRead + Unpin,
{
    let hello = Message::Hello {
        v: SYNC_VERSION,
        account: keys.account.clone(),
        proof: keys.proof("dial", own_id, peer_id).to_hex().to_string(),
    };
    send(w, &hello).await?;
    let computers = match receive(r).await? {
        Message::List {
            proof: Some(proof),
            computers,
        } if keys.check("accept", peer_id, own_id, &proof) => computers,
        Message::Rejected { .. } => return Err(ExchangeError::NotInAccount),
        _ => return Err(ExchangeError::NotInAccount),
    };
    let merged = merge(local, &computers, now_ms);
    send(
        w,
        &Message::List {
            proof: None,
            computers: merged.clone(),
        },
    )
    .await?;
    Ok(merged)
}

/// The accepting side. `keys` is `None` when this device isn't in an account. `current` reads the device's list;
/// the dialer's list comes back for the caller to merge and keep.
pub async fn accept<W, R>(
    w: &mut W,
    r: &mut R,
    keys: Option<&AccountKeys>,
    own_id: &str,
    peer_id: &str,
    current: impl FnOnce() -> Vec<Computer>,
) -> Result<Vec<Computer>, ExchangeError>
where
    W: AsyncWrite + Unpin,
    R: AsyncRead + Unpin,
{
    let admitted = match (receive(r).await?, keys) {
        (
            Message::Hello {
                v: SYNC_VERSION,
                account,
                proof,
            },
            Some(keys),
        ) if account == keys.account && keys.check("dial", peer_id, own_id, &proof) => keys,
        _ => {
            send(
                w,
                &Message::Rejected {
                    reason: "account".into(),
                },
            )
            .await?;
            return Err(ExchangeError::NotInAccount);
        }
    };
    let reply = Message::List {
        proof: Some(
            admitted
                .proof("accept", own_id, peer_id)
                .to_hex()
                .to_string(),
        ),
        computers: current(),
    };
    send(w, &reply).await?;
    match receive(r).await? {
        Message::List { computers, .. } => Ok(computers),
        _ => Err(ExchangeError::Failed("expected the dialer's list".into())),
    }
}

/// The discovery record's user data: up to three computer ids, the publisher first.
pub fn discovery_data(own_id: &str, others: &[String]) -> String {
    std::iter::once(own_id)
        .chain(others.iter().map(String::as_str).filter(|id| *id != own_id))
        .filter(|id| is_hex(id, 64))
        .take(3)
        .collect::<Vec<_>>()
        .join(",")
}

pub fn parse_discovery_data(data: &str) -> Vec<String> {
    data.split(',')
        .map(str::trim)
        .filter(|id| is_hex(id, 64))
        .map(String::from)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "20335dac186d6285c52b0dbe2f7b91a73dadbea6abe08d6e9aa777fe2bfe99e5";
    const B: &str = "8f1c4ad0b5c3e1f2a7d6c9b8e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3";
    const C: &str = "c3a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f";
    const SECRET: &str = "0123456789abcdef0123456789abcdef";
    const DAY: u64 = 24 * 60 * 60 * 1000;

    fn computer(id: &str, name: &str, at: u64) -> Computer {
        Computer {
            id: id.into(),
            name: name.into(),
            secret: Some(SECRET.into()),
            updated_at: at,
            removed: false,
            machine: None,
        }
    }

    fn removed(id: &str, at: u64) -> Computer {
        Computer {
            id: id.into(),
            name: String::new(),
            secret: None,
            updated_at: at,
            removed: true,
            machine: None,
        }
    }

    fn on(machine: &str, c: Computer) -> Computer {
        Computer {
            machine: Some(machine.into()),
            ..c
        }
    }

    #[test]
    fn formats_and_parses_keys() {
        let bytes = [
            0x00, 0x02, 0x22, 0x14, 0xc7, 0x42, 0x54, 0xb6, 0x35, 0xcf, 0x84, 0x65, 0x3a, 0x56,
            0xd7,
        ];
        assert_eq!(format_key(&bytes), "0012-4567-89AB-CDEF-GHJK-MNPQ");
        assert_eq!(parse_key("0012-4567-89AB-CDEF-GHJK-MNPQ"), Some(bytes));
        assert_eq!(parse_key(" oo12 4567 89ab cdef ghjk mnpq "), Some(bytes));
        assert_eq!(parse_key("0012-4567-89AB-CDEF-GHJK-MNP"), None);
        assert_eq!(parse_key("0012-4567-89AB-CDEF-GHJK-MNPQR"), None);
        assert_eq!(parse_key("0012-4567-89AB-CDEF-GHJK-MNPU"), None);
    }

    #[test]
    fn newest_change_wins_and_removals_spread() {
        let local = vec![computer(A, "Old name", 100), computer(B, "Book", 100)];
        let incoming = vec![computer(A, "New name", 200), removed(B, 150)];
        assert_eq!(
            merge(&local, &incoming, 1_000),
            vec![computer(A, "New name", 200), removed(B, 150)]
        );
        assert_eq!(
            merge(&incoming, &local, 1_000),
            vec![computer(A, "New name", 200), removed(B, 150)]
        );
    }

    #[test]
    fn ties_resolve_the_same_on_both_sides() {
        let one = vec![computer(A, "Alpha", 100)];
        let two = vec![computer(A, "Beta", 100)];
        assert_eq!(merge(&one, &two, 0), merge(&two, &one, 0));
        assert_eq!(merge(&one, &[removed(A, 100)], 0), vec![removed(A, 100)]);
    }

    #[test]
    fn drops_invalid_entries_and_old_removals() {
        let mut no_secret = computer(A, "Mac", 100);
        no_secret.secret = None;
        let mut bad_id = computer(B, "Mac", 100);
        bad_id.id = "xyz".into();
        assert_eq!(merge(&[no_secret, bad_id], &[], 0), vec![]);
        assert_eq!(merge(&[removed(A, DAY)], &[], 92 * DAY), vec![]);
        assert_eq!(
            merge(&[removed(A, DAY)], &[], 30 * DAY),
            vec![removed(A, DAY)]
        );
    }

    #[test]
    fn a_computer_with_a_new_key_replaces_its_old_entry() {
        const M: &str = "0f1e2d3c4b5a6978";
        let old = on(M, computer(A, "kevin", 100));
        let new = on(M, computer(B, "kevin", 200));
        let other = on("1111111111111111", computer(C, "kevin", 50));
        let replaced = Computer {
            updated_at: 200,
            ..removed(A, 0)
        };
        assert_eq!(
            merge(
                &[old.clone(), other.clone()],
                std::slice::from_ref(&new),
                1_000
            ),
            vec![replaced.clone(), new.clone(), other.clone()]
        );
        assert_eq!(
            merge(std::slice::from_ref(&new), &[old, other.clone()], 1_000),
            vec![replaced, new, other]
        );
    }

    #[test]
    fn hashes_machine_ids() {
        assert_eq!(machine_id("  "), None);
        let id = machine_id("4C4C4544-0042-3510-8051-B4C04F4E4B31").unwrap();
        assert_eq!(id.len(), 16);
        assert!(!id.contains("4C4C"));
        assert_eq!(
            machine_id("4C4C4544-0042-3510-8051-B4C04F4E4B31\n"),
            Some(id)
        );
    }

    #[test]
    fn discovery_lists_the_publisher_first() {
        let data = discovery_data(A, &[A.into(), B.into(), "junk".into()]);
        assert_eq!(data, format!("{A},{B}"));
        assert_eq!(
            parse_discovery_data(&data),
            vec![A.to_string(), B.to_string()]
        );
        assert!(data.len() <= 245);
    }

    #[tokio::test]
    async fn exchange_merges_both_ways() {
        let keys = AccountKeys::from_text("0012-4567-89AB-CDEF-GHJK-MNPQ").unwrap();
        let (mut dial_w, mut accept_r) = tokio::io::duplex(1 << 16);
        let (mut accept_w, mut dial_r) = tokio::io::duplex(1 << 16);
        let phone = vec![computer(A, "Desk", 300)];
        let desktop = vec![computer(B, "Book", 200)];
        let keys2 = keys.clone();
        let acceptor = tokio::spawn(async move {
            accept(&mut accept_w, &mut accept_r, Some(&keys2), B, A, || desktop).await
        });
        let merged = dial(&mut dial_w, &mut dial_r, &keys, A, B, &phone, 1_000)
            .await
            .unwrap();
        let expected = vec![computer(A, "Desk", 300), computer(B, "Book", 200)];
        assert_eq!(merged, expected);
        assert_eq!(acceptor.await.unwrap().unwrap(), expected);
    }

    #[tokio::test]
    async fn another_account_is_turned_away() {
        let mine = AccountKeys::from_text("0012-4567-89AB-CDEF-GHJK-MNPQ").unwrap();
        let theirs = AccountKeys::from_text("ZZZZ-4567-89AB-CDEF-GHJK-MNPQ").unwrap();
        let (mut dial_w, mut accept_r) = tokio::io::duplex(1 << 16);
        let (mut accept_w, mut dial_r) = tokio::io::duplex(1 << 16);
        let acceptor = tokio::spawn(async move {
            accept(&mut accept_w, &mut accept_r, Some(&theirs), B, A, Vec::new).await
        });
        let result = dial(&mut dial_w, &mut dial_r, &mine, A, B, &[], 0).await;
        assert_eq!(result, Err(ExchangeError::NotInAccount));
        assert_eq!(acceptor.await.unwrap(), Err(ExchangeError::NotInAccount));
    }
}
