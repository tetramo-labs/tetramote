//! Account sync over iroh, shared by the native apps and the browser: one round dials every computer the list
//! knows plus the ones the account's discovery record names, and merges what each sends back.

use std::collections::BTreeSet;
use std::str::FromStr;

use iroh::address_lookup::{AddressLookup, AddressLookupBuilder, PkarrResolver};
use iroh::endpoint::{Connection, VarInt};
use iroh::{Endpoint, EndpointAddr, EndpointId, SecretKey};
use n0_future::time::{timeout, Duration};
use n0_future::StreamExt;
use serde::Serialize;

use crate::sync::{self, AccountKeys, Computer, ExchangeError, SYNC_ALPN};

const RESOLVE_TIMEOUT: Duration = Duration::from_secs(6);
const EXCHANGE_TIMEOUT: Duration = Duration::from_secs(12);
const CLOSE_WAIT: Duration = Duration::from_secs(3);

/// `reached` lists the computers that answered as members of the account.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Round {
    pub computers: Vec<Computer>,
    pub reached: Vec<String>,
    pub tried: usize,
}

pub fn discovery_id(keys: &AccountKeys) -> EndpointId {
    SecretKey::from_bytes(&keys.discovery).public()
}

/// The computers the account's discovery record lists; empty when there is none or it can't be read.
pub async fn discover(endpoint: &Endpoint, keys: &AccountKeys) -> Vec<String> {
    let Ok(lookup) = PkarrResolver::n0_dns().into_address_lookup(endpoint) else {
        return Vec::new();
    };
    let Some(mut items) = lookup.resolve(discovery_id(keys)) else {
        return Vec::new();
    };
    match timeout(RESOLVE_TIMEOUT, items.next()).await {
        Ok(Some(Ok(item))) => item
            .user_data()
            .map(|d| sync::parse_discovery_data(d.as_ref()))
            .unwrap_or_default(),
        _ => Vec::new(),
    }
}

async fn exchange(
    endpoint: &Endpoint,
    keys: &AccountKeys,
    peer: &str,
    local: &[Computer],
    now_ms: u64,
) -> Result<Vec<Computer>, ExchangeError> {
    let id = EndpointId::from_str(peer).map_err(|_| ExchangeError::Failed("bad id".into()))?;
    let run = async {
        let conn = endpoint
            .connect(EndpointAddr::from(id), SYNC_ALPN)
            .await
            .map_err(|e| ExchangeError::Failed(format!("connect failed: {e}")))?;
        let (mut send, mut recv) = conn
            .open_bi()
            .await
            .map_err(|e| ExchangeError::Failed(format!("stream failed: {e}")))?;
        let own = endpoint.id().to_string();
        let result = sync::dial(&mut send, &mut recv, keys, &own, peer, local, now_ms).await;
        let _ = send.finish();
        let _ = timeout(CLOSE_WAIT, conn.closed()).await;
        conn.close(VarInt::from_u32(0), b"done");
        result
    };
    timeout(EXCHANGE_TIMEOUT, run)
        .await
        .unwrap_or_else(|_| Err(ExchangeError::Failed("timed out".into())))
}

/// Dials every candidate at once, then once more to any that answered with a list other than the final one, so
/// two computers that each held a change both end up with both.
pub async fn round(
    endpoint: &Endpoint,
    keys: &AccountKeys,
    local: Vec<Computer>,
    now_ms: impl Fn() -> u64,
) -> Round {
    let own = endpoint.id().to_string();
    let mut candidates: BTreeSet<String> = local
        .iter()
        .filter(|c| !c.removed)
        .map(|c| c.id.clone())
        .collect();
    candidates.extend(discover(endpoint, keys).await);
    candidates.remove(&own);
    let tried = candidates.len();
    let now = now_ms();
    let first = n0_future::join_all(
        candidates
            .iter()
            .map(|peer| exchange(endpoint, keys, peer, &local, now)),
    )
    .await;
    let mut merged = local.clone();
    let mut reached = Vec::new();
    let mut answers = Vec::new();
    for (peer, result) in candidates.iter().zip(first) {
        if let Ok(list) = result {
            merged = sync::merge(&merged, &list, now);
            reached.push(peer.clone());
            answers.push((peer.clone(), list));
        }
    }
    let behind: Vec<&String> = answers
        .iter()
        .filter(|(_, list)| *list != merged)
        .map(|(peer, _)| peer)
        .collect();
    if !behind.is_empty() {
        let now = now_ms();
        let again = n0_future::join_all(
            behind
                .iter()
                .map(|peer| exchange(endpoint, keys, peer, &merged, now)),
        )
        .await;
        for list in again.into_iter().flatten() {
            merged = sync::merge(&merged, &list, now);
        }
    }
    Round {
        computers: merged,
        reached,
        tried,
    }
}

/// Answers one dialer on `conn`; returns its list once the exchange finishes.
pub async fn answer(
    conn: &Connection,
    own_id: &str,
    keys: Option<&AccountKeys>,
    current: impl FnOnce() -> Vec<Computer>,
) -> Result<Vec<Computer>, ExchangeError> {
    let run = async {
        let (mut send, mut recv) = conn
            .accept_bi()
            .await
            .map_err(|e| ExchangeError::Failed(format!("stream failed: {e}")))?;
        let peer = conn.remote_id().to_string();
        let result = sync::accept(&mut send, &mut recv, keys, own_id, &peer, current).await;
        let _ = send.finish();
        result
    };
    let result = timeout(EXCHANGE_TIMEOUT, run)
        .await
        .unwrap_or_else(|_| Err(ExchangeError::Failed("timed out".into())));
    conn.close(VarInt::from_u32(0), b"done");
    result
}
