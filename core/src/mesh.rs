use crate::protocol::ALPN;
use iroh::{
    endpoint::{presets, Connection, VarInt},
    Endpoint, EndpointAddr, EndpointId, RelayMode,
};
use std::{io, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::UdpSocket,
};

pub trait Channel: AsyncRead + AsyncWrite + Unpin + Send + 'static {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send + 'static> Channel for T {}

async fn packets(stream: impl Channel, socket: UdpSocket) -> io::Result<()> {
    let (mut reader, mut writer) = tokio::io::split(stream);
    let outgoing = async {
        let mut buf = vec![0; 65537];
        loop {
            let n = socket.recv(&mut buf[2..]).await?;
            buf[..2].copy_from_slice(&(n as u16).to_be_bytes());
            writer.write_all(&buf[..2 + n]).await?;
        }
    };
    let incoming = async {
        let mut buf = vec![0; 65535];
        loop {
            let n = reader.read_u16().await? as usize;
            reader.read_exact(&mut buf[..n]).await?;
            socket.send(&buf[..n]).await?;
        }
    };
    tokio::select! { r = outgoing => r, r = incoming => r }
}

pub(crate) struct Tunnel {
    pub conn: Connection,
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        self.conn.close(VarInt::from_u32(0), b"mesh ended");
    }
}

pub(crate) async fn open(mut stream: impl Channel, host: bool) -> Result<Tunnel, String> {
    let endpoint = Endpoint::builder(presets::Minimal)
        .clear_ip_transports()
        .relay_mode(RelayMode::Disabled)
        .bind_addr("127.0.0.1:0")
        .map_err(|e| e.to_string())?
        .alpns(vec![ALPN.to_vec()])
        .bind()
        .await
        .map_err(|e| e.to_string())?;
    let handshake = async {
        let addr = endpoint
            .bound_sockets()
            .into_iter()
            .find(|addr| addr.ip().is_loopback())
            .ok_or_else(|| io::Error::other("missing loopback endpoint"))?;
        let socket = UdpSocket::bind("127.0.0.1:0").await?;
        socket.connect(addr).await?;
        let route = socket.local_addr()?;
        stream.write_all(endpoint.id().as_bytes()).await?;
        let mut id = [0; 32];
        stream.read_exact(&mut id).await?;
        let remote = EndpointId::from_bytes(&id).map_err(io::Error::other)?;
        let mut transfer = Box::pin(packets(stream, socket));
        let connect = async {
            let conn = if host {
                endpoint
                    .accept()
                    .await
                    .ok_or_else(|| io::Error::other("closed"))?
                    .await
                    .map_err(io::Error::other)?
            } else {
                endpoint
                    .connect(EndpointAddr::from(remote).with_ip_addr(route), ALPN)
                    .await
                    .map_err(io::Error::other)?
            };
            if conn.remote_id() != remote {
                return Err(io::Error::other("unexpected Mesh endpoint"));
            }
            Ok(conn)
        };
        let conn = tokio::select! {
            r = connect => r?,
            _ = &mut transfer => return Err(io::Error::other("Mesh channel closed")),
        };
        Ok::<_, io::Error>((conn, transfer))
    };
    let (conn, mut transfer) = tokio::time::timeout(Duration::from_secs(15), handshake)
        .await
        .map_err(|_| "Mesh timed out. Check both computers and try again.".to_string())?
        .map_err(|e| format!("Mesh connection failed ({e}). Reconnect to the computer."))?;
    let live = conn.clone();
    tokio::spawn(async move {
        tokio::select! { _ = live.closed() => {}, _ = &mut transfer => live.close(VarInt::from_u32(0), b"mesh closed") }
        endpoint.close().await;
    });
    Ok(Tunnel { conn })
}
