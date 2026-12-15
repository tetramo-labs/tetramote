use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use iroh::endpoint::{Connection, RecvStream, SendStream};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::time::timeout;

use crate::protocol::{read_message, write_message};

const MAX_BYTES: u64 = 2 << 30;
const FAILED: &str =
    "File transfer failed. Check the connection and available storage, then try again.";
type Pick = Arc<dyn Fn() -> Option<PathBuf> + Send + Sync>;

fn valid(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_uppercase();
    !stem.is_empty()
        && name.len() <= 240
        && !name.ends_with([' ', '.'])
        && !name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !name.chars().any(char::is_control)
        && !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        && !(stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit())
}

async fn header(rx: &mut RecvStream) -> Result<Value, String> {
    let bytes = read_message(rx).await.ok().flatten().ok_or(FAILED)?;
    let message: Value = serde_json::from_slice(&bytes).map_err(|_| FAILED)?;
    if message["t"] == "cancel" {
        return Err("cancel".into());
    }
    Ok(message)
}

async fn write(tx: &mut SendStream, msg: Value) -> Result<(), String> {
    write_message(tx, msg.to_string().as_bytes())
        .await
        .map_err(|_| FAILED.into())
}

async fn send(tx: &mut SendStream, path: &Path, name: &str) -> Result<(), String> {
    let file = tokio::fs::File::open(path).await.map_err(|_| FAILED)?;
    let info = file.metadata().await.map_err(|_| FAILED)?;
    if !info.is_file() || !valid(name) || info.len() > MAX_BYTES {
        return Err("Choose a file up to 2 GB with a short, simple name.".into());
    }
    write(tx, json!({"t":"file","name":name,"size":info.len()})).await?;
    let sent = tokio::io::copy(&mut file.take(info.len()), tx)
        .await
        .map_err(|_| FAILED)?;
    if sent != info.len() {
        return Err(FAILED.into());
    }
    tx.finish().map_err(|_| FAILED.into())
}

async fn receive(rx: &mut RecvStream, meta: Value, dir: &Path) -> Result<String, String> {
    let name = meta["name"].as_str().filter(|n| valid(n)).ok_or(FAILED)?;
    let size = meta["size"]
        .as_u64()
        .filter(|s| *s <= MAX_BYTES)
        .ok_or(FAILED)?;
    if meta["t"] != "file" {
        return Err(FAILED.into());
    }
    tokio::fs::create_dir_all(dir).await.map_err(|_| FAILED)?;
    let (file, tmp) = tempfile::NamedTempFile::new_in(dir)
        .map_err(|_| FAILED)?
        .into_parts();
    let mut out = tokio::fs::File::from_std(file);
    let count = tokio::io::copy(&mut rx.take(size + 1), &mut out)
        .await
        .map_err(|_| FAILED)?;
    if count != size {
        return Err(FAILED.into());
    }
    out.flush().await.map_err(|_| FAILED)?;
    drop(out);
    let mut tmp = tmp;
    for i in 0..1000 {
        let candidate = if i == 0 {
            name.to_owned()
        } else {
            format!("{i}-{name}")
        };
        match tmp.persist_noclobber(dir.join(&candidate)) {
            Ok(()) => return Ok(candidate),
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => tmp = e.path,
            Err(_) => break,
        }
    }
    Err(FAILED.into())
}

async fn handle(
    mut tx: SendStream,
    mut rx: RecvStream,
    dir: &Path,
    pick: Pick,
) -> Result<(), String> {
    let _ = tx.set_priority(-1);
    let meta = header(&mut rx).await?;
    match meta["t"].as_str() {
        Some("pickFile") => {
            let Some(path) = tokio::task::spawn_blocking(move || pick())
                .await
                .map_err(|_| FAILED)?
            else {
                write(&mut tx, json!({"t":"cancel"})).await?;
                return tx.finish().map_err(|_| FAILED.into());
            };
            let name = path.file_name().and_then(|n| n.to_str()).ok_or(FAILED)?;
            send(&mut tx, &path, name).await
        }
        Some("file") => {
            let name = receive(&mut rx, meta, dir).await?;
            write(&mut tx, json!({"t":"saved","name":name})).await?;
            tx.finish().map_err(|_| FAILED.into())
        }
        _ => Err(FAILED.into()),
    }
}

pub async fn serve(conn: Connection, dir: PathBuf, pick: Pick) {
    while let Ok((tx, rx)) = conn.accept_bi().await {
        tokio::select! {
            _=conn.closed()=>break,
            _=timeout(Duration::from_secs(900),handle(tx,rx,&dir,pick.clone()))=>{}
        }
    }
}

pub async fn transfer(
    conn: &Connection,
    path: PathBuf,
    name: Option<String>,
) -> Result<String, String> {
    timeout(Duration::from_secs(900), async {
        let (mut tx, mut rx) = conn.open_bi().await.map_err(|_| FAILED)?;
        let _ = tx.set_priority(-1);
        if let Some(name) = name {
            send(&mut tx, &path, &name).await?;
            let msg = header(&mut rx).await?;
            if msg["t"] != "saved" {
                return Err(FAILED.into());
            }
            Ok(msg["name"]
                .as_str()
                .filter(|n| valid(n))
                .ok_or(FAILED)?
                .to_owned())
        } else {
            write(&mut tx, json!({"t":"pickFile"})).await?;
            tx.finish().map_err(|_| FAILED)?;
            let meta = header(&mut rx).await?;
            receive(&mut rx, meta, &path).await
        }
    })
    .await
    .map_err(|_| FAILED)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_leaf_names() {
        for name in [
            "",
            ".config",
            "..",
            "../outside",
            "C:\\data",
            "a/b",
            "a:b",
            "NUL.txt",
            "COM1",
            "a\n",
        ] {
            assert!(!valid(name), "{name:?}");
        }
        assert!(valid("My photo 旅行.jpg"));
    }
}
