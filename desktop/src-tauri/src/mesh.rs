use crate::{commands::AppState, host::HostService, store::Store};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};
use tauri::State;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    id: String,
    name: String,
    path: String,
    #[serde(default, rename(deserialize = "tetramote"))]
    available: bool,
    #[serde(default)]
    allowed: bool,
}

#[derive(Serialize)]
pub struct Status {
    devices: Vec<Device>,
    error: Option<String>,
}

#[cfg(unix)]
mod socket {
    use super::*;
    use serde_json::{json, Value};
    use std::{env, io, os::unix::fs::MetadataExt, path::PathBuf, time::Duration};
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::UnixStream,
        time::timeout,
    };

    fn path() -> Option<PathBuf> {
        let home = if let Some(dir) = env::var_os("TETRA_MESH_HOME") {
            PathBuf::from(dir)
        } else {
            if env::var_os("TETRAMOTE_PROFILE").is_some() {
                return None;
            }
            let root = PathBuf::from(env::var_os("HOME")?);
            let new = root.join(".tetra-mesh");
            let old = root.join(".t3-mesh");
            if new.join("state.json").exists() || !old.join("state.json").exists() {
                new
            } else {
                old
            }
        };
        let meta = home.symlink_metadata().ok()?;
        if !meta.is_dir()
            || meta.mode() & 0o077 != 0
            || meta.uid() != nix::unistd::geteuid().as_raw()
        {
            return None;
        }
        Some(home.join("mesh.sock"))
    }

    async fn request(body: Value) -> io::Result<(UnixStream, Value)> {
        let mut sock = UnixStream::connect(path().ok_or(io::ErrorKind::NotFound)?).await?;
        let bytes = serde_json::to_vec(&body)?;
        sock.write_u32(bytes.len() as u32).await?;
        sock.write_all(&bytes).await?;
        let n = sock.read_u32().await?;
        if n > 1_048_576 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut bytes = vec![0; n as usize];
        sock.read_exact(&mut bytes).await?;
        Ok((sock, serde_json::from_slice(&bytes)?))
    }

    pub async fn list() -> Result<Vec<Device>, String> {
        if path().is_none_or(|p| !p.exists()) {
            return Ok(Vec::new());
        }
        timeout(Duration::from_secs(3), async {
            let (_, info) = request(json!("Info"))
                .await
                .map_err(|_| "Start Tetra Mesh with tetra-mesh up.")?;
            if info["Info"]["tetramote"] != true {
                return Err("Update Tetra Mesh to enable desktop sharing.");
            }
            let (_, list) = request(json!("List"))
                .await
                .map_err(|_| "Restart Tetra Mesh and try again.")?;
            serde_json::from_value(list["List"].clone())
                .map_err(|_| "Update Tetra Mesh and try again.")
        })
        .await
        .unwrap_or(Err("Tetra Mesh timed out. Restart it and try again."))
        .map_err(String::from)
    }

    async fn channel(body: Value) -> Result<UnixStream, String> {
        match request(body).await {
            Ok((sock, reply)) if reply["Ready"] == "tcp" => Ok(sock),
            _ => Err(
                "Check that Tetramote is running and this computer is allowed on the host.".into(),
            ),
        }
    }

    pub async fn dial(id: &str) -> Result<UnixStream, String> {
        timeout(
            Duration::from_secs(18),
            channel(json!({"ConnectDesktop":{"peer":id}})),
        )
        .await
        .map_err(|_| "Tetra Mesh timed out. Check both computers and try again.")?
    }

    pub fn listen(host: Arc<HostService>, id: String, name: String) -> tokio::task::JoinHandle<()> {
        tetra_core::net::runtime().spawn(async move {
            loop {
                if host.mesh_host().is_none() {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
                if let Ok(sock) = channel(json!({"AcceptDesktop":{"peer":id}})).await {
                    if let Some(server) = host.mesh_host() {
                        let _ = server.serve_mesh(sock, id.clone(), name.clone()).await;
                    }
                }
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        })
    }
}

#[cfg(unix)]
pub use socket::dial;

#[derive(Default)]
pub struct Access {
    #[cfg(unix)]
    tasks: Mutex<BTreeMap<String, tokio::task::JoinHandle<()>>>,
}

impl Access {
    pub fn sync(&self, host: &Arc<HostService>, store: &Store) {
        #[cfg(unix)]
        {
            let mut tasks = self.tasks.lock().unwrap();
            let grants = store.get().mesh_grants;
            tasks.retain(|id, job| {
                if grants.contains_key(id) && !job.is_finished() {
                    return true;
                }
                job.abort();
                false
            });
            for (id, name) in grants {
                tasks
                    .entry(id.clone())
                    .or_insert_with(|| socket::listen(host.clone(), id, name));
            }
        }
        #[cfg(not(unix))]
        let _ = (host, store);
    }
}

#[cfg(unix)]
async fn list() -> Result<Vec<Device>, String> {
    socket::list().await
}
#[cfg(not(unix))]
async fn list() -> Result<Vec<Device>, String> {
    Ok(Vec::new())
}

#[tauri::command]
pub async fn mesh_status(state: State<'_, AppState>) -> Result<Status, String> {
    let (mut devices, error) = match list().await {
        Ok(devices) => (devices, None),
        Err(e) => (Vec::new(), Some(e)),
    };
    let mut grants = state.store.get().mesh_grants;
    for device in &mut devices {
        device.available &= matches!(device.path.as_str(), "direct" | "relay" | "online");
        device.allowed = grants.remove(&device.id).is_some();
    }
    for (id, name) in grants {
        devices.push(Device {
            id,
            name,
            path: "unavailable".into(),
            available: false,
            allowed: true,
        });
    }
    devices.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(Status { devices, error })
}

async fn member(id: &str) -> Result<Device, String> {
    list()
        .await?
        .into_iter()
        .find(|d| d.id == id)
        .ok_or_else(|| "Computer is no longer in the mesh. Check Tetra Mesh and try again.".into())
}

#[tauri::command]
pub async fn mesh_allow(state: State<'_, AppState>, id: String, allow: bool) -> Result<(), String> {
    let name = if allow {
        Some(member(&id).await?.name)
    } else {
        None
    };
    state.store.save_mesh_grant(id, name)?;
    state.mesh.sync(&state.host, &state.store);
    Ok(())
}

#[tauri::command]
pub async fn mesh_connect(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let peer = member(&id).await?;
    state.client.connect_mesh(peer.id, peer.name);
    Ok(())
}
