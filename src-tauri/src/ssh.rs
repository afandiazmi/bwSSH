use crate::error::{AppError, AppResult};
use crate::models::{
    ConnectOptions, HostKeyInfo, Profile, RemoteStats, SessionInput, SessionStateEvent,
};
use crate::secrets;
use crate::sftp;
use crate::state::{emit_data, emit_state, emit_stats, emit_status, AppState, AppStateInner};
use crate::tunnels::{self, ForwardedRegistry};
use russh::client::{self, Handle, KeyboardInteractiveAuthResponse};
use russh::keys::{decode_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{Channel, ChannelMsg};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tokio::sync::{mpsc, watch, Mutex as AsyncMutex};

pub struct ClientHandler {
    host: String,
    port: u16,
    known_fingerprints: Vec<String>,
    expected_fingerprint: Option<String>,
    captured: Arc<Mutex<Option<HostKeyInfo>>>,
    banner: Arc<Mutex<Option<String>>>,
    forwarded: ForwardedRegistry,
}

impl client::Handler for ClientHandler {
    type Error = anyhow::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let public = server_public_key.public_key();
        let fingerprint = public.fingerprint(HashAlg::Sha256).to_string();
        let key_type = public.algorithm().as_str().to_string();
        let public_key = public.to_openssh().unwrap_or_default();
        let accepted = self
            .known_fingerprints
            .iter()
            .any(|known| known == &fingerprint)
            || self
                .expected_fingerprint
                .as_deref()
                .is_some_and(|expected| expected == fingerprint);
        let previous = self.known_fingerprints.first().cloned();
        if let Ok(mut captured) = self.captured.lock() {
            *captured = Some(HostKeyInfo {
                host: self.host.clone(),
                port: self.port,
                key_type,
                fingerprint,
                public_key,
                previous_fingerprint: previous.filter(|_| !accepted),
                changed: !self.known_fingerprints.is_empty() && !accepted,
            });
        }
        Ok(accepted)
    }

    async fn auth_banner(
        &mut self,
        banner: &str,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        if let Ok(mut value) = self.banner.lock() {
            *value = Some(banner.to_string());
        }
        Ok(())
    }

    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<client::Msg>,
        _connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let sender = self
            .forwarded
            .lock()
            .ok()
            .and_then(|registry| registry.get(&connected_port).cloned());
        match sender {
            Some(sender) => {
                reply.accept().await;
                let _ = sender.send(channel).await;
            }
            None => {
                drop(reply);
            }
        }
        Ok(())
    }
}

pub struct SshContext {
    pub app: AppHandle,
    pub state: Arc<AppStateInner>,
    pub session_id: String,
    pub profile: Profile,
    pub cols: u16,
    pub rows: u16,
    pub options: ConnectOptions,
}

pub async fn run(context: SshContext, mut input_rx: mpsc::Receiver<SessionInput>) -> AppResult<()> {
    let SshContext {
        app,
        state,
        session_id,
        profile,
        cols,
        rows,
        options,
    } = context;

    emit_status(&app, &session_id, "connecting");
    let host = profile
        .host
        .clone()
        .filter(|host| !host.trim().is_empty())
        .ok_or_else(|| AppError::validation("Enter a server hostname or IP address."))?;
    let port = profile.port.unwrap_or(22);
    let username = profile
        .username
        .clone()
        .filter(|user| !user.trim().is_empty())
        .ok_or_else(|| AppError::validation("Enter a username for this SSH connection."))?;

    let known = state
        .db
        .known_host_fingerprints(&host, port)
        .unwrap_or_default();
    let known_values = known
        .iter()
        .map(|(_, fingerprint)| fingerprint.clone())
        .collect();
    let captured = Arc::new(Mutex::new(None));
    let banner = Arc::new(Mutex::new(None));
    let forwarded = Arc::new(Mutex::new(std::collections::HashMap::new()));

    let _jump_handle = match profile
        .options
        .proxy_jump
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(jump_id) => {
            let jump_profile = state.db.get_profile(jump_id).map_err(|_| {
                AppError::new(
                    "JUMP_HOST_NOT_FOUND",
                    "The configured jump host no longer exists. Choose another one in the connection settings.",
                )
            })?;
            Some(connect_jump_host(&state, &jump_profile).await?)
        }
        None => None,
    };

    let handler = ClientHandler {
        host: host.clone(),
        port,
        known_fingerprints: known_values,
        expected_fingerprint: options.trusted_fingerprint.clone(),
        captured: captured.clone(),
        banner: banner.clone(),
        forwarded: forwarded.clone(),
    };

    let config = Arc::new(client::Config {
        inactivity_timeout: None,
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 4,
        nodelay: true,
        ..Default::default()
    });

    let connect = tokio::time::timeout(Duration::from_secs(30), async {
        if let Some(jump) = &_jump_handle {
            let channel = {
                let guard = jump.lock().await;
                guard
                    .channel_open_direct_tcpip(
                        host.clone(),
                        port as u32,
                        "127.0.0.1".to_string(),
                        0,
                    )
                    .await
                    .map_err(|error| {
                        AppError::new(
                            "JUMP_CONNECT_FAILED",
                            format!("The jump host could not reach {host}:{port}: {error}"),
                        )
                    })?
            };
            client::connect_stream(config, channel.into_stream(), handler).await
        } else {
            client::connect(config, (host.as_str(), port), handler).await
        }
    })
    .await;

    let mut handle = match connect {
        Err(_) => {
            return Err(AppError::new(
                "CONNECT_TIMEOUT",
                format!("Timed out while reaching {host}:{port}."),
            ))
        }
        Ok(Err(error)) => {
            if let Some(host_key) = captured.lock().ok().and_then(|value| value.clone()) {
                let accepted = known
                    .iter()
                    .any(|(_, fingerprint)| fingerprint == &host_key.fingerprint)
                    || options
                        .trusted_fingerprint
                        .as_deref()
                        .is_some_and(|expected| expected == host_key.fingerprint);
                if !accepted {
                    let message = if host_key.changed {
                        "This server's host key has changed. Verify the new fingerprint before continuing."
                    } else {
                        "This is a new server. Verify its fingerprint before continuing."
                    };
                    let mut app_error = AppError::host_key(message, host_key.clone());
                    app_error.code = if host_key.changed {
                        "HOST_KEY_CHANGED".into()
                    } else {
                        "HOST_KEY_UNKNOWN".into()
                    };
                    return Err(app_error);
                }
            }
            return Err(connection_error(error, &host, port));
        }
        Ok(Ok(handle)) => handle,
    };

    if let Some(host_key) = captured.lock().ok().and_then(|value| value.clone()) {
        let accepted = known
            .iter()
            .any(|(_, fingerprint)| fingerprint == &host_key.fingerprint)
            || options
                .trusted_fingerprint
                .as_deref()
                .is_some_and(|expected| expected == host_key.fingerprint);
        if accepted {
            let _ = state.db.upsert_known_host(
                &host,
                port,
                &host_key.key_type,
                &host_key.fingerprint,
                &host_key.public_key,
            );
        }
    }

    authenticate(
        &mut handle,
        &profile,
        &username,
        options.password.clone(),
        options.passphrase.clone(),
    )
    .await?;

    emit_state(
        &app,
        SessionStateEvent {
            session_id: session_id.clone(),
            status: "authenticating".into(),
            message: None,
            code: None,
            host_key: None,
            detail: Some(format!("Signed in as {username}")),
        },
    );

    let handle = Arc::new(AsyncMutex::new(handle));
    if let Some(runtime) = current_runtime(&app, &session_id) {
        if let Ok(mut slot) = runtime.ssh_handle.lock() {
            *slot = Some(handle.clone());
        }
    }
    let tunnel_tx = tunnels::spawn_manager(handle.clone(), forwarded);
    if let Some(runtime) = current_runtime(&app, &session_id) {
        if let Ok(mut slot) = runtime.tunnel_tx.lock() {
            *slot = Some(tunnel_tx);
        }
    }
    let sftp_result = {
        let guard = handle.lock().await;
        sftp::spawn_worker(&guard, app.clone(), session_id.clone()).await
    };
    let sftp_tx = match sftp_result {
        Ok(tx) => Some(tx),
        Err(error) => {
            eprintln!("SFTP unavailable for {host}: {error}");
            None
        }
    };

    if let Some(runtime) = current_runtime(&app, &session_id) {
        if let Ok(mut slot) = runtime.sftp_tx.lock() {
            *slot = sftp_tx;
        }
    }

    let (stats_stop_tx, stats_stop_rx) = watch::channel(false);
    let stats_app = app.clone();
    let stats_handle = handle.clone();
    let stats_session = session_id.clone();
    tauri::async_runtime::spawn(async move {
        monitor_remote_stats(stats_app, stats_handle, stats_session, stats_stop_rx).await;
    });

    if let Some(text) = banner.lock().ok().and_then(|value| value.clone()) {
        if !text.trim().is_empty() {
            emit_data(
                &app,
                &session_id,
                format!("\r\n\x1b[38;2;176;142;255m{text}\x1b[0m\r\n").as_bytes(),
            );
        }
    }

    if profile.protocol == "sftp" {
        if current_runtime(&app, &session_id)
            .and_then(|runtime| {
                runtime
                    .sftp_tx
                    .lock()
                    .ok()
                    .and_then(|slot| slot.is_some().then_some(()))
            })
            .is_none()
        {
            return Err(AppError::new(
                "SFTP_UNAVAILABLE",
                "The server accepted the login but did not provide an SFTP subsystem.",
            ));
        }
        emit_state(
            &app,
            SessionStateEvent {
                session_id: session_id.clone(),
                status: "connected".into(),
                message: None,
                code: None,
                host_key: None,
                detail: Some("Secure file transfer".into()),
            },
        );
        return hold_sftp_session(handle, input_rx, stats_stop_tx).await;
    }

    emit_status(&app, &session_id, "opening-shell");
    let mut channel = {
        let guard = handle.lock().await;
        guard.channel_open_session().await.map_err(|e| {
            AppError::new("SHELL_OPEN_FAILED", format!("Could not open a shell: {e}"))
        })?
    };
    channel
        .request_pty(true, "xterm-256color", cols as u32, rows as u32, 0, 0, &[])
        .await
        .map_err(|e| AppError::new("PTY_FAILED", format!("The server refused a terminal: {e}")))?;
    channel
        .request_shell(true)
        .await
        .map_err(|e| AppError::new("SHELL_FAILED", format!("The server refused a shell: {e}")))?;

    emit_state(
        &app,
        SessionStateEvent {
            session_id: session_id.clone(),
            status: "connected".into(),
            message: None,
            code: None,
            host_key: None,
            detail: Some("Encrypted shell".into()),
        },
    );

    if let Some(command) = profile
        .options
        .startup_command
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        let data = format!("{command}\r");
        let _ = channel.data_bytes(data.into_bytes()).await;
    }

    let mut graceful = false;
    loop {
        tokio::select! {
            message = channel.wait() => {
                match message {
                    None => break,
                    Some(ChannelMsg::Data { data }) => {
                        if !data.is_empty() {
                            emit_data(&app, &session_id, &data);
                        }
                    }
                    Some(ChannelMsg::ExtendedData { data, .. }) => {
                        if !data.is_empty() {
                            emit_data(&app, &session_id, &data);
                        }
                    }
                    Some(ChannelMsg::ExitStatus { exit_status }) => {
                        if exit_status != 0 {
                            emit_data(
                                &app,
                                &session_id,
                                format!("\r\n\x1b[38;2;158;153;176m[Process exited with status {exit_status}]\x1b[0m\r\n").as_bytes(),
                            );
                        }
                    }
                    Some(ChannelMsg::Close) | Some(ChannelMsg::Eof) => break,
                    _ => {}
                }
            }
            input = input_rx.recv() => {
                match input {
                    None | Some(SessionInput::Close) => {
                        graceful = true;
                        let _ = channel.eof().await;
                        let _ = channel.close().await;
                        break;
                    }
                    Some(SessionInput::Data(data)) => {
                        if let Err(error) = channel.data_bytes(data).await {
                            eprintln!("SSH write failed: {error}");
                            break;
                        }
                    }
                    Some(SessionInput::Resize { cols, rows }) => {
                        let _ = channel.window_change(cols as u32, rows as u32, 0, 0).await;
                    }
                }
            }
        }
    }

    if let Some(runtime) = current_runtime(&app, &session_id) {
        if let Ok(mut slot) = runtime.sftp_tx.lock() {
            *slot = None;
        }
        if let Ok(mut slot) = runtime.tunnel_tx.lock() {
            *slot = None;
        }
        if let Ok(mut slot) = runtime.ssh_handle.lock() {
            *slot = None;
        }
    }

    let _ = stats_stop_tx.send(true);
    drop(handle);

    if graceful {
        emit_status(&app, &session_id, "closed");
    } else {
        emit_status(&app, &session_id, "disconnected");
    }
    Ok(())
}

async fn connect_jump_host(
    state: &AppStateInner,
    profile: &Profile,
) -> AppResult<Arc<AsyncMutex<Handle<ClientHandler>>>> {
    if profile
        .options
        .proxy_jump
        .as_deref()
        .map(str::trim)
        .is_some_and(|value| !value.is_empty())
    {
        return Err(AppError::new(
            "JUMP_HOST_NESTED",
            "Nested jump hosts are not supported yet. Point this hop at the server directly.",
        ));
    }
    let host = profile
        .host
        .clone()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::validation("The jump host is missing its address."))?;
    let port = profile.port.unwrap_or(22);
    let username = profile
        .username
        .clone()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::validation("The jump host is missing its username."))?;
    let known = state
        .db
        .known_host_fingerprints(&host, port)
        .unwrap_or_default();
    if known.is_empty() {
        return Err(AppError::new(
            "JUMP_HOST_UNTRUSTED",
            format!(
                "bwSSH has not verified {host}:{port} yet. Open that jump host once, verify its fingerprint, then try again."
            ),
        ));
    }
    let captured = Arc::new(Mutex::new(None));
    let banner = Arc::new(Mutex::new(None));
    let handler = ClientHandler {
        host: host.clone(),
        port,
        known_fingerprints: known.iter().map(|(_, value)| value.clone()).collect(),
        expected_fingerprint: None,
        captured: captured.clone(),
        banner,
        forwarded: Arc::new(Mutex::new(std::collections::HashMap::new())),
    };
    let config = Arc::new(client::Config {
        inactivity_timeout: None,
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 4,
        nodelay: true,
        ..Default::default()
    });
    let connect = tokio::time::timeout(
        Duration::from_secs(25),
        client::connect(config, (host.as_str(), port), handler),
    )
    .await;
    let mut handle = match connect {
        Err(_) => {
            return Err(AppError::new(
                "JUMP_CONNECT_FAILED",
                format!("Timed out while reaching the jump host {host}:{port}."),
            ))
        }
        Ok(Err(error)) => {
            if let Some(host_key) = captured.lock().ok().and_then(|value| value.clone()) {
                return Err(AppError::new(
                    if host_key.changed {
                        "JUMP_HOST_CHANGED"
                    } else {
                        "JUMP_HOST_UNTRUSTED"
                    },
                    if host_key.changed {
                        format!(
                            "The jump host {host}:{port} presented a changed key. For your safety, bwSSH stopped here. Forget and re-verify that host in Security settings."
                        )
                    } else {
                        format!(
                            "The jump host {host}:{port} has not been verified yet. Open it once and trust its fingerprint."
                        )
                    },
                ));
            }
            return Err(connection_error(error, &host, port));
        }
        Ok(Ok(handle)) => handle,
    };
    authenticate(&mut handle, profile, &username, None, None)
        .await
        .map_err(|error| {
            if error.code == "AUTH_REQUIRED" || error.code == "AUTH_FAILED" {
                AppError::new(
                    "JUMP_AUTH_REQUIRED",
                    format!(
                        "The jump host {username}@{host} needs saved credentials. Open it once and save its password or key passphrase."
                    ),
                )
            } else {
                error
            }
        })?;
    Ok(Arc::new(AsyncMutex::new(handle)))
}

async fn authenticate(
    handle: &mut Handle<ClientHandler>,
    profile: &Profile,
    username: &str,
    supplied_password: Option<String>,
    supplied_passphrase: Option<String>,
) -> AppResult<()> {
    let method = profile.auth_method.as_str();
    if method == "none" {
        let result = handle
            .authenticate_none(username)
            .await
            .map_err(|e| AppError::new("AUTH_FAILED", format!("Authentication failed: {e}")))?;
        if !result.success() {
            return Err(AppError::new(
                "AUTH_FAILED",
                "The server rejected the unauthenticated connection.",
            ));
        }
        return Ok(());
    }

    if method == "key" {
        let key_path = profile
            .key_path
            .clone()
            .filter(|path| !path.trim().is_empty())
            .ok_or_else(|| AppError::validation("Choose a private key for this connection."))?;
        let passphrase = match supplied_passphrase {
            Some(value) => Some(value),
            None if profile.has_passphrase => secrets::get(&profile.id, "passphrase")?,
            None => None,
        };
        let key_text = std::fs::read_to_string(&key_path).map_err(|error| {
            AppError::new(
                "KEY_LOAD_FAILED",
                format!("Could not read the private key at {key_path}: {error}"),
            )
        })?;
        let is_ppk = key_text.trim_start().starts_with("PuTTY-User-Key-File-");
        let ppk_encrypted = is_ppk
            && key_text
                .lines()
                .any(|line| line.trim() == "Encryption: aes256-cbc");
        let openssh_encrypted = (key_text.contains("BEGIN OPENSSH PRIVATE KEY")
            && key_text.contains("bcrypt"))
            || key_text.contains("BEGIN ENCRYPTED PRIVATE KEY")
            || key_text.contains("Proc-Type: 4,ENCRYPTED");
        if (ppk_encrypted || openssh_encrypted) && passphrase.is_none() {
            return Err(AppError::new(
                "AUTH_REQUIRED",
                "This private key needs a passphrase. Enter it to continue.",
            ));
        }
        let key = decode_secret_key(&key_text, passphrase.as_deref()).map_err(|error| {
            let error_text = error.to_string().to_lowercase();
            let locked = ppk_encrypted
                || openssh_encrypted
                || matches!(error, russh::keys::Error::KeyIsEncrypted)
                || error_text.contains("encrypt")
                || error_text.contains("passphrase")
                || error_text.contains("mac");
            if locked {
                AppError::new(
                    "AUTH_REQUIRED",
                    "The private key could not be unlocked. Enter its passphrase to continue.",
                )
            } else {
                AppError::new(
                    "KEY_LOAD_FAILED",
                    format!("Could not read the private key. OpenSSH and PuTTY PPK keys are supported: {error}"),
                )
            }
        })?;
        let hash = handle
            .best_supported_rsa_hash()
            .await
            .map_err(|e| AppError::new("AUTH_FAILED", e.to_string()))?
            .flatten();
        let result = handle
            .authenticate_publickey(username, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
            .await
            .map_err(|e| AppError::new("AUTH_FAILED", format!("Authentication failed: {e}")))?;
        if !result.success() {
            return Err(AppError::new(
                "AUTH_FAILED",
                "The server did not accept this key. Check the username and key permissions.",
            ));
        }
        return Ok(());
    }

    let password = match supplied_password {
        Some(value) => Some(value),
        None if profile.has_password => secrets::get(&profile.id, "password")?,
        None => None,
    };
    let password = password.ok_or_else(|| {
        AppError::new(
            "AUTH_REQUIRED",
            "This connection needs a password. Reconnect and enter one.",
        )
    })?;

    let result = handle
        .authenticate_password(username, &password)
        .await
        .map_err(|e| AppError::new("AUTH_FAILED", format!("Authentication failed: {e}")))?;
    if result.success() {
        return Ok(());
    }

    match handle
        .authenticate_keyboard_interactive_start(username, None)
        .await
    {
        Ok(KeyboardInteractiveAuthResponse::Success) => return Ok(()),
        Ok(KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. }) => {
            let mut prompted = handle
                .authenticate_keyboard_interactive_respond(
                    prompts.iter().map(|_| password.clone()).collect(),
                )
                .await
                .map_err(|e| AppError::new("AUTH_FAILED", format!("Authentication failed: {e}")))?;
            loop {
                match prompted {
                    KeyboardInteractiveAuthResponse::Success => return Ok(()),
                    KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                        prompted = handle
                            .authenticate_keyboard_interactive_respond(
                                prompts.iter().map(|_| password.clone()).collect(),
                            )
                            .await
                            .map_err(|e| {
                                AppError::new("AUTH_FAILED", format!("Authentication failed: {e}"))
                            })?;
                    }
                    KeyboardInteractiveAuthResponse::Failure { .. } => break,
                }
            }
        }
        _ => {}
    }

    Err(AppError::new(
        "AUTH_FAILED",
        "The server rejected these credentials. Check the username and password.",
    ))
}

async fn hold_sftp_session(
    _handle: Arc<AsyncMutex<Handle<ClientHandler>>>,
    mut input_rx: mpsc::Receiver<SessionInput>,
    stats_stop: watch::Sender<bool>,
) -> AppResult<()> {
    loop {
        match input_rx.recv().await {
            None | Some(SessionInput::Close) => break,
            _ => {}
        }
    }
    let _ = stats_stop.send(true);
    Ok(())
}

const STATS_COMMAND: &str = r#"export LC_ALL=C
echo "__BW_HOST__"; hostname 2>/dev/null || echo unknown
echo "__BW_USER__"; id -un 2>/dev/null || whoami 2>/dev/null || echo unknown
echo "__BW_UPTIME__"; cut -d' ' -f1 /proc/uptime 2>/dev/null || echo 0
echo "__BW_MEM__"; awk '/^MemTotal:/{t=$2}/^MemAvailable:/{a=$2}END{print t" "a}' /proc/meminfo 2>/dev/null
echo "__BW_CPU__"; head -n1 /proc/stat 2>/dev/null
echo "__BW_DISK__"; df -Pk / 2>/dev/null | awk 'NR==2{print $2" "$3" "$4}'
echo "__BW_WHO__"; who 2>/dev/null | wc -l
echo "__BW_NET__"; tail -n +3 /proc/net/dev 2>/dev/null
echo "__BW_END__"
"#;

#[derive(Default)]
struct StatsState {
    cpu: Option<(u64, u64)>,
    network: Option<(u64, u64, Instant)>,
}

async fn monitor_remote_stats(
    app: AppHandle,
    handle: Arc<AsyncMutex<Handle<ClientHandler>>>,
    session_id: String,
    mut stop: watch::Receiver<bool>,
) {
    let mut interval = tokio::time::interval(Duration::from_secs(4));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut previous = StatsState::default();
    let mut last_error: Option<String> = None;

    loop {
        tokio::select! {
            changed = stop.changed() => {
                if changed.is_err() || *stop.borrow() {
                    break;
                }
            }
            _ = interval.tick() => {
                let output = tokio::time::timeout(
                    Duration::from_secs(12),
                    collect_stats(&handle),
                )
                .await;
                match output {
                    Ok(Ok(output)) => match parse_remote_stats(&output, &mut previous) {
                        Ok(stats) => {
                            last_error = None;
                            emit_stats(&app, &session_id, Some(stats), None);
                        }
                        Err(error) => {
                            if last_error.as_deref() != Some(error.message.as_str()) {
                                last_error = Some(error.message.clone());
                                emit_stats(&app, &session_id, None, Some(error.message));
                            }
                        }
                    },
                    Ok(Err(error)) => {
                        let message = error.message;
                        if last_error.as_deref() != Some(message.as_str()) {
                            last_error = Some(message.clone());
                            emit_stats(&app, &session_id, None, Some(message));
                        }
                    }
                    Err(_) => {
                        let message = "The server did not answer the monitoring request in time.";
                        if last_error.as_deref() != Some(message) {
                            last_error = Some(message.to_string());
                            emit_stats(&app, &session_id, None, Some(message.to_string()));
                        }
                    }
                }
            }
        }
    }
}

async fn collect_stats(handle: &Arc<AsyncMutex<Handle<ClientHandler>>>) -> AppResult<Vec<u8>> {
    let mut channel = {
        let guard = handle.lock().await;
        guard
            .channel_open_session()
            .await
            .map_err(|error| AppError::new("STATS_FAILED", error.to_string()))?
    };
    channel
        .exec(true, STATS_COMMAND)
        .await
        .map_err(|error| AppError::new("STATS_FAILED", error.to_string()))?;

    let mut output = Vec::with_capacity(4096);
    while let Some(message) = channel.wait().await {
        match message {
            ChannelMsg::Data { data } => {
                output.extend_from_slice(&data);
                if output.len() > 512 * 1024 {
                    break;
                }
            }
            ChannelMsg::ExitStatus { .. } | ChannelMsg::Close | ChannelMsg::Eof => break,
            _ => {}
        }
    }
    Ok(output)
}

fn parse_remote_stats(output: &[u8], previous: &mut StatsState) -> AppResult<RemoteStats> {
    let text = String::from_utf8_lossy(output);
    let mut sections = std::collections::HashMap::<String, String>::new();
    let mut current = String::new();
    for line in text.lines() {
        if let Some(name) = line
            .strip_prefix("__BW_")
            .and_then(|value| value.strip_suffix("__"))
        {
            current = name.to_string();
            sections.entry(current.clone()).or_default();
            if current == "END" {
                break;
            }
            continue;
        }
        if current.is_empty() || current == "END" {
            continue;
        }
        let section = sections.entry(current.clone()).or_default();
        if !section.is_empty() {
            section.push('\n');
        }
        section.push_str(line);
    }

    let section = |name: &str| {
        sections
            .get(name)
            .map(|value| value.trim().to_string())
            .unwrap_or_default()
    };
    let hostname = section("HOST");
    let username = section("USER");
    let uptime_seconds = section("UPTIME").parse::<f64>().unwrap_or(0.0).max(0.0) as u64;
    let memory = section("MEM");
    let mut memory_values = memory
        .split_whitespace()
        .filter_map(|value| value.parse::<u64>().ok());
    let mem_total_kb = memory_values.next().unwrap_or(0);
    let mem_available_kb = memory_values.next().unwrap_or(0);
    let memory_total = mem_total_kb.saturating_mul(1024);
    let memory_used = mem_total_kb
        .saturating_sub(mem_available_kb)
        .saturating_mul(1024);

    let cpu = section("CPU");
    let cpu_fields: Vec<u64> = cpu
        .split_whitespace()
        .skip(1)
        .filter_map(|value| value.parse::<u64>().ok())
        .collect();
    let cpu_total: u64 = cpu_fields.iter().take(8).sum();
    let cpu_idle: u64 =
        cpu_fields.get(3).copied().unwrap_or(0) + cpu_fields.get(4).copied().unwrap_or(0);
    let cpu_percent = if cpu_total > 0 {
        if let Some((previous_total, previous_idle)) = previous.cpu {
            let total_delta = cpu_total.saturating_sub(previous_total);
            let idle_delta = cpu_idle.saturating_sub(previous_idle);
            if total_delta > 0 {
                (1.0 - idle_delta as f64 / total_delta as f64) * 100.0
            } else {
                0.0
            }
        } else {
            (1.0 - cpu_idle as f64 / cpu_total as f64) * 100.0
        }
        .clamp(0.0, 100.0)
    } else {
        0.0
    };
    previous.cpu = Some((cpu_total, cpu_idle));

    let disk = section("DISK");
    let disk_fields: Vec<u64> = disk
        .split_whitespace()
        .take(3)
        .filter_map(|value| value.parse::<u64>().ok())
        .collect();
    let disk_total = disk_fields
        .first()
        .copied()
        .unwrap_or(0)
        .saturating_mul(1024);
    let disk_used = disk_fields
        .get(1)
        .copied()
        .unwrap_or(0)
        .saturating_mul(1024);

    let network = section("NET");
    let mut rx_total = 0u64;
    let mut tx_total = 0u64;
    for line in network.lines() {
        let Some((interface, values)) = line.split_once(':') else {
            continue;
        };
        if interface.trim() == "lo" || interface.trim().starts_with("lo") {
            continue;
        }
        let fields: Vec<u64> = values
            .split_whitespace()
            .filter_map(|value| value.parse::<u64>().ok())
            .collect();
        if fields.len() >= 9 {
            rx_total = rx_total.saturating_add(fields[0]);
            tx_total = tx_total.saturating_add(fields[8]);
        }
    }
    let now = Instant::now();
    let (rx_rate, tx_rate) = if let Some((previous_rx, previous_tx, previous_at)) = previous.network
    {
        let elapsed = now.duration_since(previous_at).as_secs_f64().max(0.001);
        (
            rx_total.saturating_sub(previous_rx) as f64 / elapsed,
            tx_total.saturating_sub(previous_tx) as f64 / elapsed,
        )
    } else {
        (0.0, 0.0)
    };
    previous.network = Some((rx_total, tx_total, now));

    let user_count = section("WHO")
        .lines()
        .next()
        .and_then(|value| value.trim().parse::<u32>().ok())
        .unwrap_or(0);

    if hostname.is_empty() && cpu_total == 0 && mem_total_kb == 0 {
        return Err(AppError::new(
            "STATS_UNSUPPORTED",
            "Remote monitoring needs a Linux-style /proc filesystem on the server.",
        ));
    }

    Ok(RemoteStats {
        hostname: if hostname.is_empty() {
            "remote".into()
        } else {
            hostname
        },
        username: if username.is_empty() {
            "unknown".into()
        } else {
            username
        },
        user_count,
        uptime_seconds,
        cpu_percent,
        memory_used,
        memory_total,
        disk_used,
        disk_total,
        rx_bytes_per_sec: rx_rate,
        tx_bytes_per_sec: tx_rate,
        collected_at: chrono::Utc::now().timestamp(),
    })
}

fn current_runtime(app: &AppHandle, session_id: &str) -> Option<Arc<crate::state::SessionRuntime>> {
    app.try_state::<AppState>()
        .and_then(|state| state.session(session_id))
}

#[cfg(test)]
mod stats_tests {
    use super::*;

    #[test]
    fn parses_linux_monitoring_output() {
        let output = b"noise before\n\
__BW_HOST__\nabecikserver\n\
__BW_USER__\nroot\n\
__BW_UPTIME__\n61234.55\n\
__BW_MEM__\n7900000 5800000\n\
__BW_CPU__\ncpu  100 20 30 700 50 0 0 0 0 0\n\
__BW_DISK__\n80000000 12800000 63000000\n\
__BW_WHO__\n2\n\
__BW_NET__\n  eth0: 1000 0 0 0 0 0 0 0 500 0 0 0 0 0 0 0\n\
  lo: 999999 0 0 0 0 0 0 0 999999 0 0 0 0 0 0 0\n\
__BW_END__\n";
        let mut previous = StatsState::default();
        let stats = parse_remote_stats(output, &mut previous).unwrap();
        assert_eq!(stats.hostname, "abecikserver");
        assert_eq!(stats.username, "root");
        assert_eq!(stats.user_count, 2);
        assert_eq!(stats.uptime_seconds, 61_234);
        assert_eq!(stats.memory_total, 7_900_000 * 1024);
        assert_eq!(stats.memory_used, 2_100_000 * 1024);
        assert_eq!(stats.disk_total, 80_000_000 * 1024);
        assert_eq!(stats.disk_used, 12_800_000 * 1024);
        assert!(stats.cpu_percent > 0.0);
        assert_eq!(stats.rx_bytes_per_sec, 0.0);
        assert_eq!(stats.tx_bytes_per_sec, 0.0);
    }

    #[test]
    fn reports_unsupported_remote_monitoring() {
        let mut previous = StatsState::default();
        let error = parse_remote_stats(b"__BW_END__\n", &mut previous).unwrap_err();
        assert_eq!(error.code, "STATS_UNSUPPORTED");
    }
}

fn connection_error(error: anyhow::Error, host: &str, port: u16) -> AppError {
    let text = format!("{error:#}");
    if text.contains("refused") || text.contains("os error 10061") {
        AppError::new(
            "CONNECTION_REFUSED",
            format!("Nothing accepted the connection at {host}:{port}. Is the service running?"),
        )
    } else if text.contains("dns") || text.contains("failed to lookup") || text.contains("name") {
        AppError::new(
            "HOST_NOT_FOUND",
            format!("Could not find {host}. Check the hostname or your network."),
        )
    } else if text.contains("timed out") || text.contains("Timeout") {
        AppError::new(
            "CONNECT_TIMEOUT",
            format!("Timed out while reaching {host}:{port}."),
        )
    } else {
        AppError::new(
            "CONNECT_FAILED",
            format!("Could not connect to {host}:{port}: {error}"),
        )
    }
}
