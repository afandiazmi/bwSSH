use crate::error::{AppError, AppResult};
use crate::models::{TunnelInfo, TunnelSpec};
use crate::ssh::ClientHandler;
use russh::client::Handle;
use russh::Channel;
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, Mutex as AsyncMutex};
use uuid::Uuid;

pub type ForwardedSender = mpsc::Sender<Channel<russh::client::Msg>>;
pub type ForwardedRegistry = Arc<Mutex<HashMap<u32, ForwardedSender>>>;
pub type SshHandle = Arc<AsyncMutex<Handle<ClientHandler>>>;

pub enum TunnelCommand {
    List {
        response: oneshot::Sender<AppResult<Vec<TunnelInfo>>>,
    },
    Start {
        spec: TunnelSpec,
        response: oneshot::Sender<AppResult<TunnelInfo>>,
    },
    Stop {
        id: String,
        response: oneshot::Sender<AppResult<Vec<TunnelInfo>>>,
    },
}

struct ManagedTunnel {
    info: TunnelInfo,
    task: tokio::task::JoinHandle<()>,
    remote_cancel: Option<(String, u32)>,
}

pub fn spawn_manager(
    handle: SshHandle,
    forwarded: ForwardedRegistry,
) -> mpsc::Sender<TunnelCommand> {
    let (tx, rx) = mpsc::channel(16);
    tokio::spawn(async move {
        run_manager(rx, handle, forwarded).await;
    });
    tx
}

async fn run_manager(
    mut rx: mpsc::Receiver<TunnelCommand>,
    handle: SshHandle,
    forwarded: ForwardedRegistry,
) {
    let mut tunnels = HashMap::<String, ManagedTunnel>::new();
    while let Some(command) = rx.recv().await {
        match command {
            TunnelCommand::List { response } => {
                let _ = response.send(Ok(list_tunnels(&tunnels)));
            }
            TunnelCommand::Start { spec, response } => {
                let result = start_tunnel(&spec, &handle, &forwarded).await;
                match result {
                    Ok(managed) => {
                        let info = managed.info.clone();
                        tunnels.insert(info.id.clone(), managed);
                        let _ = response.send(Ok(info));
                    }
                    Err(error) => {
                        let _ = response.send(Err(error));
                    }
                }
            }
            TunnelCommand::Stop { id, response } => {
                if let Some(managed) = tunnels.remove(&id) {
                    managed.task.abort();
                    if let Some((address, port)) = managed.remote_cancel {
                        if let Ok(mut registry) = forwarded.lock() {
                            registry.remove(&port);
                        }
                        let guard = handle.lock().await;
                        let _ = guard.cancel_tcpip_forward(address, port).await;
                    }
                }
                let _ = response.send(Ok(list_tunnels(&tunnels)));
            }
        }
    }
    for (_, managed) in tunnels {
        managed.task.abort();
    }
}

fn list_tunnels(tunnels: &HashMap<String, ManagedTunnel>) -> Vec<TunnelInfo> {
    let mut list = tunnels
        .values()
        .map(|tunnel| tunnel.info.clone())
        .collect::<Vec<_>>();
    list.sort_by(|a, b| a.bind_port.cmp(&b.bind_port).then(a.id.cmp(&b.id)));
    list
}

async fn start_tunnel(
    spec: &TunnelSpec,
    handle: &SshHandle,
    forwarded: &ForwardedRegistry,
) -> AppResult<ManagedTunnel> {
    let kind = spec.kind.trim().to_ascii_lowercase();
    if !matches!(kind.as_str(), "local" | "remote" | "dynamic") {
        return Err(AppError::validation(
            "Choose a local, remote or dynamic forwarding rule.",
        ));
    }
    let bind_host = if spec.bind_host.trim().is_empty() {
        if kind == "remote" {
            "127.0.0.1".to_string()
        } else {
            "127.0.0.1".to_string()
        }
    } else {
        spec.bind_host.trim().to_string()
    };
    if spec.bind_port == 0 && kind != "local" && kind != "dynamic" && kind != "remote" {
        return Err(AppError::validation("Choose a bind port."));
    }
    let id = Uuid::new_v4().to_string();

    if kind == "remote" {
        if spec.target_host.trim().is_empty() || spec.target_port == 0 {
            return Err(AppError::validation(
                "Remote forwarding needs a local target host and port.",
            ));
        }
        let (channel_tx, mut channel_rx) = mpsc::channel::<Channel<russh::client::Msg>>(8);
        let actual_port = {
            let guard = handle.lock().await;
            guard
                .tcpip_forward(bind_host.clone(), spec.bind_port as u32)
                .await
                .map_err(|error| {
                    AppError::new(
                        "TUNNEL_REMOTE",
                        format!("The server refused the remote forward: {error}"),
                    )
                })?
        };
        if let Ok(mut registry) = forwarded.lock() {
            registry.insert(actual_port, channel_tx);
        }
        let target_host = spec.target_host.trim().to_string();
        let target_port = spec.target_port;
        let task_target_host = target_host.clone();
        let task = tokio::spawn(async move {
            while let Some(channel) = channel_rx.recv().await {
                let target_host = task_target_host.clone();
                tokio::spawn(async move {
                    match TcpStream::connect((target_host.as_str(), target_port)).await {
                        Ok(mut stream) => {
                            let mut remote = channel.into_stream();
                            let _ = tokio::io::copy_bidirectional(&mut stream, &mut remote).await;
                        }
                        Err(_) => {
                            let _ = channel.close().await;
                        }
                    }
                });
            }
        });
        return Ok(ManagedTunnel {
            info: TunnelInfo {
                id,
                kind,
                bind_host: bind_host.clone(),
                bind_port: actual_port as u16,
                target_host: Some(target_host),
                target_port: Some(target_port),
                status: "running".into(),
                detail: Some(format!(
                    "Remote port {actual_port} forwards to {}:{}",
                    spec.target_host.trim(),
                    spec.target_port
                )),
            },
            task,
            remote_cancel: Some((bind_host, actual_port)),
        });
    }

    let listener = TcpListener::bind((bind_host.as_str(), spec.bind_port))
        .await
        .map_err(|error| {
            AppError::new(
                "TUNNEL_BIND",
                format!(
                    "Could not listen on {bind_host}:{}: {error}",
                    spec.bind_port
                ),
            )
        })?;
    let actual_port = listener
        .local_addr()
        .map_err(|error| AppError::internal(error.to_string()))?
        .port();
    let handle = handle.clone();
    let target_host = spec.target_host.trim().to_string();
    let target_port = spec.target_port;
    let is_dynamic = kind == "dynamic";

    let task = tokio::spawn(async move {
        loop {
            let Ok((stream, origin)) = listener.accept().await else {
                break;
            };
            let handle = handle.clone();
            let target_host = target_host.clone();
            tokio::spawn(async move {
                if is_dynamic {
                    let _ = proxy_socks(handle, stream).await;
                } else {
                    let _ = proxy_direct(handle, stream, origin, target_host, target_port).await;
                }
            });
        }
    });

    let (target_host_value, target_port_value, detail) = if is_dynamic {
        (
            None,
            None,
            format!("SOCKS5 proxy listening on {bind_host}:{actual_port}"),
        )
    } else {
        if spec.target_host.trim().is_empty() || spec.target_port == 0 {
            task.abort();
            return Err(AppError::validation(
                "Local forwarding needs a target host and port.",
            ));
        }
        (
            Some(spec.target_host.trim().to_string()),
            Some(spec.target_port),
            format!(
                "{bind_host}:{actual_port} → {}:{}",
                spec.target_host.trim(),
                spec.target_port
            ),
        )
    };

    Ok(ManagedTunnel {
        info: TunnelInfo {
            id,
            kind,
            bind_host,
            bind_port: actual_port,
            target_host: target_host_value,
            target_port: target_port_value,
            status: "running".into(),
            detail: Some(detail),
        },
        task,
        remote_cancel: None,
    })
}

async fn open_direct(
    handle: &SshHandle,
    target_host: &str,
    target_port: u16,
    origin: &std::net::SocketAddr,
) -> AppResult<Channel<russh::client::Msg>> {
    let guard = handle.lock().await;
    let opened = tokio::time::timeout(
        Duration::from_secs(10),
        guard.channel_open_direct_tcpip(
            target_host.to_string(),
            target_port as u32,
            origin.ip().to_string(),
            origin.port() as u32,
        ),
    )
    .await
    .map_err(|_| {
        AppError::new(
            "TUNNEL_TIMEOUT",
            format!("The server did not open a channel to {target_host}:{target_port} in time."),
        )
    })?;
    opened.map_err(|error| {
        AppError::new(
            "TUNNEL_OPEN",
            format!("Could not reach {target_host}:{target_port} through the server: {error}"),
        )
    })
}

async fn proxy_direct(
    handle: SshHandle,
    mut stream: TcpStream,
    origin: std::net::SocketAddr,
    target_host: String,
    target_port: u16,
) -> AppResult<()> {
    let channel = open_direct(&handle, &target_host, target_port, &origin).await?;
    let mut remote = channel.into_stream();
    tokio::io::copy_bidirectional(&mut stream, &mut remote)
        .await
        .map_err(|error| AppError::new("TUNNEL_IO", error.to_string()))?;
    Ok(())
}

async fn proxy_socks(handle: SshHandle, mut stream: TcpStream) -> AppResult<()> {
    let origin = stream
        .peer_addr()
        .unwrap_or_else(|_| "127.0.0.1:0".parse().expect("static socket address"));
    let (target_host, target_port) = match socks5_handshake(&mut stream).await {
        Ok(value) => value,
        Err(_) => return Ok(()),
    };
    let channel = match open_direct(&handle, &target_host, target_port, &origin).await {
        Ok(channel) => channel,
        Err(_) => {
            let _ = stream.write_all(&[5, 5, 0, 1, 0, 0, 0, 0, 0, 0]).await;
            return Ok(());
        }
    };
    stream
        .write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0])
        .await
        .map_err(|error| AppError::new("TUNNEL_IO", error.to_string()))?;
    let mut remote = channel.into_stream();
    tokio::io::copy_bidirectional(&mut stream, &mut remote)
        .await
        .map_err(|error| AppError::new("TUNNEL_IO", error.to_string()))?;
    Ok(())
}

async fn socks5_handshake(stream: &mut TcpStream) -> AppResult<(String, u16)> {
    let mut header = [0u8; 2];
    stream.read_exact(&mut header).await.map_err(socks_error)?;
    if header[0] != 5 {
        return Err(AppError::new("SOCKS_VERSION", "Only SOCKS5 is supported."));
    }
    let mut methods = vec![0u8; header[1] as usize];
    stream.read_exact(&mut methods).await.map_err(socks_error)?;
    if !methods.contains(&0) {
        return Err(AppError::new(
            "SOCKS_AUTH",
            "This proxy only accepts no-auth SOCKS5 clients.",
        ));
    }
    stream.write_all(&[5, 0]).await.map_err(socks_error)?;

    let mut request = [0u8; 4];
    stream.read_exact(&mut request).await.map_err(socks_error)?;
    if request[0] != 5 || request[1] != 1 {
        return Err(AppError::new(
            "SOCKS_COMMAND",
            "Only SOCKS5 CONNECT requests are supported.",
        ));
    }
    let host = match request[3] {
        1 => {
            let mut bytes = [0u8; 4];
            stream.read_exact(&mut bytes).await.map_err(socks_error)?;
            IpAddr::from(bytes).to_string()
        }
        3 => {
            let mut length = [0u8; 1];
            stream.read_exact(&mut length).await.map_err(socks_error)?;
            let mut bytes = vec![0u8; length[0] as usize];
            stream.read_exact(&mut bytes).await.map_err(socks_error)?;
            String::from_utf8(bytes)
                .map_err(|_| AppError::new("SOCKS_HOST", "Invalid SOCKS hostname."))?
        }
        4 => {
            let mut bytes = [0u8; 16];
            stream.read_exact(&mut bytes).await.map_err(socks_error)?;
            IpAddr::from(bytes).to_string()
        }
        _ => {
            return Err(AppError::new(
                "SOCKS_ADDRESS",
                "Unknown SOCKS address type.",
            ))
        }
    };
    let mut port = [0u8; 2];
    stream.read_exact(&mut port).await.map_err(socks_error)?;
    Ok((host, u16::from_be_bytes(port)))
}

fn socks_error(error: std::io::Error) -> AppError {
    AppError::new("SOCKS_IO", error.to_string())
}
