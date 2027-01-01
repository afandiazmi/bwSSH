use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::external;
use crate::local;
use crate::models::*;
use crate::secrets;
use crate::serial;
use crate::sftp::SftpCommand;
use crate::ssh;
use crate::state::{self, AppState, SessionRuntime};
use crate::telnet;
use crate::tunnels::TunnelCommand;
use base64::Engine as _;
use russh::ChannelMsg;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use tauri::{AppHandle, State};
use tokio::sync::{mpsc, oneshot};
use uuid::Uuid;

#[tauri::command]
pub async fn import_ssh_config(state: State<'_, AppState>) -> AppResult<ImportSummary> {
    let home = dirs::home_dir().unwrap_or_else(std::env::temp_dir);
    let path = home.join(".ssh").join("config");
    let text = std::fs::read_to_string(&path).map_err(|_| {
        AppError::new(
            "SSH_CONFIG_NOT_FOUND",
            "No OpenSSH config was found at ~/.ssh/config.",
        )
    })?;
    let blocks = parse_ssh_config(&text, &home);
    let existing = state.inner.db.list_profiles().unwrap_or_default();
    let mut by_name = HashMap::<String, String>::new();
    let mut by_host = HashMap::<String, String>::new();
    for profile in &existing {
        by_name
            .entry(profile.name.to_lowercase())
            .or_insert_with(|| profile.id.clone());
        if let Some(host) = &profile.host {
            by_host
                .entry(host.to_lowercase())
                .or_insert_with(|| profile.id.clone());
        }
    }

    let now = chrono::Utc::now().to_rfc3339();
    let mut imported_profiles = Vec::<(SshConfigHost, Profile)>::new();
    let mut imported = 0usize;
    let mut skipped = 0usize;
    let mut seen = HashSet::new();
    for block in blocks {
        let hostname = block
            .hostname
            .clone()
            .unwrap_or_else(|| block.alias.clone());
        let username = block
            .user
            .clone()
            .or_else(|| std::env::var("USERNAME").ok())
            .or_else(|| std::env::var("USER").ok())
            .unwrap_or_default();
        if hostname.trim().is_empty()
            || username.trim().is_empty()
            || !seen.insert((hostname.to_lowercase(), username.to_lowercase()))
        {
            skipped += 1;
            continue;
        }
        if state
            .inner
            .db
            .find_profile("ssh", &hostname, &username)
            .ok()
            .flatten()
            .is_some()
        {
            skipped += 1;
            continue;
        }
        let id = Uuid::new_v4().to_string();
        let key_path = block
            .identity
            .as_ref()
            .map(|value| expand_home_path(value, &home))
            .filter(|value| !value.trim().is_empty());
        let auth_method = if key_path.is_some() {
            "key"
        } else {
            "password"
        };
        let mut options = ProfileOptions::with_defaults();
        options.proxy_jump = None;
        let profile = Profile {
            id: id.clone(),
            name: block.alias.clone(),
            protocol: "ssh".into(),
            host: Some(hostname.clone()),
            port: Some(block.port.unwrap_or(22)),
            username: Some(username.clone()),
            folder: "SSH config".into(),
            color: "ocean".into(),
            auth_method: auth_method.into(),
            key_path,
            has_password: false,
            has_passphrase: false,
            description: Some("Imported from your OpenSSH config.".into()),
            favorite: false,
            options,
            created_at: now.clone(),
            updated_at: now.clone(),
            last_used_at: None,
        };
        by_name.insert(block.alias.to_lowercase(), id.clone());
        by_host.entry(hostname.to_lowercase()).or_insert(id.clone());
        imported_profiles.push((block, profile));
    }

    for index in 0..imported_profiles.len() {
        let jump_raw = imported_profiles[index]
            .0
            .proxy_jump
            .clone()
            .unwrap_or_default();
        let Some(jump) = jump_raw
            .split(',')
            .next()
            .map(str::trim)
            .filter(|value| !value.is_empty() && !value.eq_ignore_ascii_case("none"))
        else {
            continue;
        };
        let spec = parse_jump_spec(jump);
        let Some(jump_host) = spec.host else {
            continue;
        };
        let jump_id = by_name
            .get(&jump_host.to_lowercase())
            .or_else(|| by_host.get(&jump_host.to_lowercase()))
            .cloned();
        let jump_id = match jump_id {
            Some(id) => Some(id),
            None => {
                let jump_user = spec
                    .user
                    .clone()
                    .or_else(|| imported_profiles[index].1.username.clone())
                    .unwrap_or_default();
                let default_key = home.join(".ssh").join("id_ed25519");
                let (auth, key_path) = if default_key.exists() {
                    ("key", Some(default_key.to_string_lossy().to_string()))
                } else {
                    ("password", None)
                };
                let id = Uuid::new_v4().to_string();
                let profile = Profile {
                    id: id.clone(),
                    name: format!("{jump_host} (jump)"),
                    protocol: "ssh".into(),
                    host: Some(jump_host.clone()),
                    port: Some(spec.port.unwrap_or(22)),
                    username: Some(jump_user),
                    folder: "SSH config".into(),
                    color: "violet".into(),
                    auth_method: auth.into(),
                    key_path,
                    has_password: false,
                    has_passphrase: false,
                    description: Some("Jump host imported from OpenSSH config.".into()),
                    favorite: false,
                    options: ProfileOptions::with_defaults(),
                    created_at: now.clone(),
                    updated_at: now.clone(),
                    last_used_at: None,
                };
                if state.inner.db.upsert_profile(&profile).is_ok() {
                    imported += 1;
                    by_name.insert(jump_host.to_lowercase(), id.clone());
                    by_host.insert(jump_host.to_lowercase(), id.clone());
                    Some(id)
                } else {
                    None
                }
            }
        };
        if let Some(jump_id) = jump_id {
            imported_profiles[index].1.options.proxy_jump = Some(jump_id);
        }
    }

    for (_, profile) in imported_profiles {
        if state.inner.db.upsert_profile(&profile).is_ok() {
            imported += 1;
        } else {
            skipped += 1;
        }
    }

    Ok(ImportSummary {
        imported,
        skipped,
        source: path.to_string_lossy().to_string(),
    })
}

#[derive(Debug, Clone, Default)]
struct SshConfigHost {
    alias: String,
    hostname: Option<String>,
    user: Option<String>,
    port: Option<u16>,
    identity: Option<String>,
    proxy_jump: Option<String>,
}

fn parse_ssh_config(text: &str, home: &std::path::Path) -> Vec<SshConfigHost> {
    let mut hosts = Vec::new();
    let mut current: Option<SshConfigHost> = None;
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once(char::is_whitespace) else {
            continue;
        };
        let key = key.to_ascii_lowercase();
        let value = value.trim();
        if key == "host" {
            if let Some(host) = current.take() {
                if !host.alias.is_empty() {
                    hosts.push(host);
                }
            }
            let alias = value.split_whitespace().next().unwrap_or("").to_string();
            current = Some(SshConfigHost {
                alias,
                ..Default::default()
            });
        } else if let Some(host) = current.as_mut() {
            match key.as_str() {
                "hostname" => host.hostname = Some(value.to_string()),
                "user" => host.user = Some(value.to_string()),
                "port" => host.port = value.parse().ok(),
                "identityfile" => {
                    if host.identity.is_none() {
                        host.identity = Some(expand_home_path(value, home));
                    }
                }
                "proxyjump" => host.proxy_jump = Some(value.to_string()),
                _ => {}
            }
        }
    }
    if let Some(host) = current {
        if !host.alias.is_empty() {
            hosts.push(host);
        }
    }
    hosts.retain(|host| {
        !host.alias.is_empty()
            && !host.alias.contains('*')
            && !host.alias.contains('?')
            && !host.alias.starts_with('!')
    });
    hosts
}

fn expand_home_path(value: &str, home: &std::path::Path) -> String {
    let value = value.trim().trim_matches('"').trim_matches('\'');
    if value == "~" {
        return home.to_string_lossy().to_string();
    }
    if let Some(rest) = value
        .strip_prefix("~/")
        .or_else(|| value.strip_prefix("~\\"))
    {
        let joined = home.join(rest).to_string_lossy().to_string();
        return if cfg!(windows) {
            joined.replace('/', "\\")
        } else {
            joined
        };
    }
    value.to_string()
}

struct JumpSpec {
    user: Option<String>,
    host: Option<String>,
    port: Option<u16>,
}

fn parse_jump_spec(value: &str) -> JumpSpec {
    let mut rest = value.trim();
    let user = rest.split_once('@').map(|(user, remainder)| {
        rest = remainder;
        user.to_string()
    });
    let (host, port) = if let Some(bracket) = rest
        .strip_prefix('[')
        .and_then(|value| value.split_once(']'))
    {
        let port = bracket
            .1
            .strip_prefix(':')
            .and_then(|value| value.parse().ok());
        (Some(bracket.0.to_string()), port)
    } else {
        match rest.rsplit_once(':') {
            Some((host, port)) if port.chars().all(|character| character.is_ascii_digit()) => {
                (Some(host.to_string()), port.parse().ok())
            }
            _ => (Some(rest.to_string()), None),
        }
    };
    JumpSpec { user, host, port }
}

#[tauri::command]
pub async fn app_lock_status(state: State<'_, AppState>) -> AppResult<AppLockStatus> {
    let inner = state.inner.clone();
    tokio::task::spawn_blocking(move || crate::applock::status(&inner.db))
        .await
        .map_err(|error| AppError::internal(format!("App lock task failed: {error}")))?
}

#[tauri::command]
pub async fn app_lock_verify(state: State<'_, AppState>, password: String) -> AppResult<bool> {
    let inner = state.inner.clone();
    let valid = tokio::task::spawn_blocking(move || crate::applock::verify(&inner.db, &password))
        .await
        .map_err(|error| AppError::internal(format!("App lock task failed: {error}")))??;
    if !valid {
        tokio::time::sleep(std::time::Duration::from_millis(700)).await;
    }
    Ok(valid)
}

#[tauri::command]
pub async fn app_lock_set(
    state: State<'_, AppState>,
    password: String,
    current_password: Option<String>,
) -> AppResult<AppLockStatus> {
    let inner = state.inner.clone();
    let result = tokio::task::spawn_blocking(move || {
        crate::applock::set(&inner.db, &password, current_password.as_deref())
    })
    .await
    .map_err(|error| AppError::internal(format!("App lock task failed: {error}")))?;
    if matches!(&result, Err(error) if error.code == "APP_LOCK_DENIED") {
        tokio::time::sleep(std::time::Duration::from_millis(700)).await;
    }
    result
}

#[tauri::command]
pub async fn app_lock_remove(
    state: State<'_, AppState>,
    password: String,
) -> AppResult<AppLockStatus> {
    let inner = state.inner.clone();
    let result = tokio::task::spawn_blocking(move || crate::applock::remove(&inner.db, &password))
        .await
        .map_err(|error| AppError::internal(format!("App lock task failed: {error}")))?;
    if matches!(&result, Err(error) if error.code == "APP_LOCK_DENIED") {
        tokio::time::sleep(std::time::Duration::from_millis(700)).await;
    }
    result
}

#[tauri::command]
pub async fn app_info(state: State<'_, AppState>) -> AppResult<AppInfo> {
    let (profiles, known_hosts) = state.inner.db.counts()?;
    Ok(AppInfo {
        version: env!("CARGO_PKG_VERSION").into(),
        os: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        data_dir: state.inner.data_dir.to_string_lossy().to_string(),
        credential_store: secrets::store_label().into(),
        profiles,
        known_hosts,
    })
}

#[tauri::command]
pub async fn get_profile(state: State<'_, AppState>, id: String) -> AppResult<Profile> {
    state.inner.db.get_profile(&id)
}

#[tauri::command]
pub async fn list_profiles(state: State<'_, AppState>) -> AppResult<Vec<Profile>> {
    state.inner.db.list_profiles()
}

#[tauri::command]
pub async fn save_profile(state: State<'_, AppState>, input: ProfileInput) -> AppResult<Profile> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::validation("Give this connection a name."));
    }
    let protocol = input.protocol.trim().to_ascii_lowercase();
    if !known_protocol(&protocol) {
        return Err(AppError::validation("Choose a supported connection type."));
    }
    validate_connection_fields(&input, &protocol)?;

    let existing = match input.id.as_ref() {
        Some(id) => state.inner.db.get_profile(id).ok(),
        None => None,
    };
    let id = existing
        .as_ref()
        .map(|profile| profile.id.clone())
        .or(input.id.clone())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let existing_has_password = existing
        .as_ref()
        .is_some_and(|profile| profile.has_password);
    let existing_has_passphrase = existing
        .as_ref()
        .is_some_and(|profile| profile.has_passphrase);

    let save_password = input
        .save_password
        .unwrap_or(existing_has_password || input.password.is_some());
    let save_passphrase = input
        .save_passphrase
        .unwrap_or(existing_has_passphrase || input.passphrase.is_some());

    let has_password = apply_secret(
        &id,
        "password",
        input.password.as_deref(),
        save_password,
        existing_has_password,
    )?;
    let has_passphrase = apply_secret(
        &id,
        "passphrase",
        input.passphrase.as_deref(),
        save_passphrase,
        existing_has_passphrase,
    )?;

    let now = chrono::Utc::now().to_rfc3339();
    let mut normalized = ProfileInput {
        id: Some(id.clone()),
        ..input
    };
    if normalized.port.is_none() {
        normalized.port = default_port(&protocol);
    }
    let profile = Db::default_profile_from_input(
        id,
        normalized,
        now,
        has_password,
        has_passphrase,
        existing.as_ref().map(|profile| profile.created_at.clone()),
        existing
            .as_ref()
            .and_then(|profile| profile.last_used_at.clone()),
    );
    state.inner.db.upsert_profile(&profile)?;
    Ok(profile)
}

#[tauri::command]
pub async fn delete_profile(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let _ = secrets::delete(&id, "password");
    let _ = secrets::delete(&id, "passphrase");
    state.inner.db.delete_profile(&id)
}

#[tauri::command]
pub async fn toggle_favorite(
    state: State<'_, AppState>,
    id: String,
    favorite: bool,
) -> AppResult<()> {
    state.inner.db.set_favorite(&id, favorite)
}

#[tauri::command]
pub async fn open_session(
    app: AppHandle,
    state: State<'_, AppState>,
    profile_id: String,
    options: Option<ConnectOptions>,
    session_id: Option<String>,
) -> AppResult<SessionDescriptor> {
    let profile = state.inner.db.get_profile(&profile_id)?;
    let options = options.unwrap_or_default();
    let session_id = session_id
        .filter(|value| {
            !value.is_empty()
                && value.len() <= 80
                && value
                    .chars()
                    .all(|character| character.is_ascii_alphanumeric() || character == '-')
        })
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let (input_tx, input_rx) = mpsc::channel::<SessionInput>(64);
    let capabilities = capabilities_for(&profile.protocol);
    if !capabilities.terminal && !capabilities.files && !capabilities.external {
        return Err(AppError::new(
            "PROTOCOL_NOT_READY",
            format!(
                "{} sessions are not available in this build yet.",
                protocol_label(&profile.protocol)
            ),
        ));
    }

    let runtime = Arc::new(SessionRuntime::new(profile.clone(), Some(input_tx)));
    state.register_session(session_id.clone(), runtime);
    let _ = state.inner.db.touch_profile(&profile.id);

    let descriptor = SessionDescriptor {
        session_id: session_id.clone(),
        profile_id: profile.id.clone(),
        title: profile.name.clone(),
        subtitle: profile.endpoint(),
        protocol: profile.protocol.clone(),
        host: profile.host.clone(),
        username: profile.username.clone(),
        capabilities: capabilities.clone(),
    };

    if capabilities.external {
        let app_handle = app.clone();
        let profile_clone = profile.clone();
        let sid = session_id.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = external::launch(&app_handle, &sid, &profile_clone) {
                state::emit_app_error(&app_handle, &sid, &error);
            }
        });
        return Ok(descriptor);
    }

    let cols = options.cols.unwrap_or(100).clamp(10, 500);
    let rows = options.rows.unwrap_or(28).clamp(2, 300);
    let inner = state.inner.clone();
    let app_handle = app.clone();
    let sid = session_id.clone();
    let profile_clone = profile.clone();
    let protocol = profile.protocol.clone();

    tauri::async_runtime::spawn(async move {
        let result = match protocol.as_str() {
            "ssh" | "sftp" => {
                ssh::run(
                    ssh::SshContext {
                        app: app_handle.clone(),
                        state: inner.clone(),
                        session_id: sid.clone(),
                        profile: profile_clone,
                        cols,
                        rows,
                        options,
                    },
                    input_rx,
                )
                .await
            }
            "local" | "wsl" => {
                local::run(
                    local::LocalContext {
                        app: app_handle.clone(),
                        session_id: sid.clone(),
                        profile: profile_clone,
                        cols,
                        rows,
                    },
                    input_rx,
                )
                .await
            }
            "telnet" => {
                telnet::run(
                    telnet::TelnetContext {
                        app: app_handle.clone(),
                        session_id: sid.clone(),
                        profile: profile_clone,
                        cols,
                        rows,
                    },
                    input_rx,
                )
                .await
            }
            "serial" => {
                serial::run(
                    serial::SerialContext {
                        app: app_handle.clone(),
                        session_id: sid.clone(),
                        profile: profile_clone,
                    },
                    input_rx,
                )
                .await
            }
            other => Err(AppError::new(
                "PROTOCOL_NOT_READY",
                format!(
                    "{} sessions are not available in this build yet.",
                    protocol_label(other)
                ),
            )),
        };
        if let Err(error) = result {
            state::emit_app_error(&app_handle, &sid, &error);
        }
    });

    Ok(descriptor)
}

#[tauri::command]
pub async fn close_session(state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    if let Some(runtime) = state.remove_session(&session_id) {
        if let Some(tx) = &runtime.input_tx {
            let _ = tx.send(SessionInput::Close).await;
        }
        if let Ok(mut slot) = runtime.sftp_tx.lock() {
            *slot = None;
        }
        if let Ok(mut slot) = runtime.tunnel_tx.lock() {
            *slot = None;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn session_write(
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> AppResult<()> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| AppError::validation("Invalid terminal input."))?;
    if bytes.len() > 1024 * 1024 {
        return Err(AppError::validation("That paste is too large."));
    }
    let runtime = state
        .session(&session_id)
        .ok_or_else(|| AppError::not_found("This session is no longer open."))?;
    let tx = runtime
        .input_tx
        .as_ref()
        .ok_or_else(|| AppError::new("SESSION_READ_ONLY", "This session does not accept input."))?;
    tx.send(SessionInput::Data(bytes))
        .await
        .map_err(|_| AppError::new("SESSION_CLOSED", "This session has closed."))
}

#[tauri::command]
pub async fn session_resize(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> AppResult<()> {
    let runtime = state
        .session(&session_id)
        .ok_or_else(|| AppError::not_found("This session is no longer open."))?;
    if let Some(tx) = &runtime.input_tx {
        let _ = tx
            .send(SessionInput::Resize {
                cols: cols.clamp(10, 500),
                rows: rows.clamp(2, 300),
            })
            .await;
    }
    Ok(())
}

#[tauri::command]
pub async fn sftp_list(
    state: State<'_, AppState>,
    session_id: String,
    path: Option<String>,
    show_hidden: bool,
) -> AppResult<DirectoryListing> {
    let (response_tx, response_rx) = oneshot::channel();
    sftp_send(
        &state,
        &session_id,
        SftpCommand::List {
            path,
            show_hidden,
            response: response_tx,
        },
    )
    .await?;
    receive(response_rx).await
}

#[tauri::command]
pub async fn transfer_cancel(state: State<'_, AppState>, job_id: String) -> AppResult<()> {
    if let Some(control) = state.inner.transfer_control(&job_id) {
        control.cancel();
    }
    Ok(())
}

#[tauri::command]
pub async fn transfer_pause(
    state: State<'_, AppState>,
    job_id: String,
    paused: bool,
) -> AppResult<()> {
    if let Some(control) = state.inner.transfer_control(&job_id) {
        control.set_paused(paused);
    }
    Ok(())
}

#[tauri::command]
pub async fn inspect_upload_paths(local_paths: Vec<String>) -> AppResult<UploadInspection> {
    tokio::task::spawn_blocking(move || crate::sftp::inspect_upload_paths(&local_paths))
        .await
        .map_err(|error| AppError::internal(format!("Upload inspection failed: {error}")))?
}

#[tauri::command]
pub async fn sftp_upload(
    state: State<'_, AppState>,
    session_id: String,
    local_paths: Vec<String>,
    remote_dir: String,
    overwrite: Option<bool>,
    exclude: Option<Vec<String>>,
    job_id: Option<String>,
) -> AppResult<Vec<String>> {
    if local_paths.is_empty() {
        return Err(AppError::validation("Choose at least one file."));
    }
    let control = Arc::new(crate::state::TransferControl::default());
    let registered_job = job_id.clone();
    if let Some(id) = &registered_job {
        state.inner.register_transfer(id.clone(), control.clone());
    }
    let (response_tx, response_rx) = oneshot::channel();
    let outcome = async {
        sftp_send(
            &state,
            &session_id,
            SftpCommand::Upload {
                local_paths,
                remote_dir,
                overwrite: overwrite.unwrap_or(false),
                exclude: exclude.unwrap_or_default(),
                control,
                job_id,
                response: response_tx,
            },
        )
        .await?;
        receive(response_rx).await
    }
    .await;
    if let Some(id) = &registered_job {
        state.inner.remove_transfer(id);
    }
    outcome
}

#[tauri::command]
pub async fn sftp_download(
    state: State<'_, AppState>,
    session_id: String,
    remote_paths: Vec<String>,
    local_dir: String,
    job_id: Option<String>,
) -> AppResult<Vec<String>> {
    if remote_paths.is_empty() {
        return Err(AppError::validation("Choose at least one file."));
    }
    let (response_tx, response_rx) = oneshot::channel();
    sftp_send(
        &state,
        &session_id,
        SftpCommand::Download {
            remote_paths,
            local_dir,
            job_id,
            response: response_tx,
        },
    )
    .await?;
    receive(response_rx).await
}

fn quote_remote_path(path: &str) -> String {
    format!("'{}'", path.replace('\'', "'\\''"))
}

async fn delete_remote_fast(
    state: &AppState,
    session_id: &str,
    paths: &[String],
) -> AppResult<bool> {
    if paths.is_empty() {
        return Ok(false);
    }
    let Some(runtime) = state.inner.session(session_id) else {
        return Ok(false);
    };
    let handle = runtime.ssh_handle.lock().ok().and_then(|slot| slot.clone());
    let Some(handle) = handle else {
        return Ok(false);
    };
    let mut command = String::from("rm -rf --");
    for path in paths {
        command.push(' ');
        command.push_str(&quote_remote_path(path));
    }
    command.push_str(" && echo __BWSSH_DELETE_OK__");
    let mut channel = {
        let guard = handle.lock().await;
        match guard.channel_open_session().await {
            Ok(channel) => channel,
            Err(_) => return Ok(false),
        }
    };
    if channel.exec(true, command).await.is_err() {
        return Ok(false);
    }
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut exit_code = None;
    while let Some(message) = channel.wait().await {
        match message {
            ChannelMsg::Data { data } => stdout.extend_from_slice(&data),
            ChannelMsg::ExtendedData { data, .. } => stderr.extend_from_slice(&data),
            ChannelMsg::ExitStatus { exit_status } => exit_code = Some(exit_status),
            ChannelMsg::Close | ChannelMsg::Eof => {}
            _ => {}
        }
    }
    if String::from_utf8_lossy(&stdout).contains("__BWSSH_DELETE_OK__") || exit_code == Some(0) {
        return Ok(true);
    }
    match exit_code {
        Some(127) => Ok(false),
        Some(code) => Err(AppError::new(
            "SFTP_DELETE",
            format!(
                "Remote delete failed (exit {code}): {}",
                String::from_utf8_lossy(&stderr).trim()
            ),
        )),
        None => Ok(false),
    }
}

#[tauri::command]
pub async fn sftp_delete(
    state: State<'_, AppState>,
    session_id: String,
    paths: Vec<String>,
) -> AppResult<()> {
    if delete_remote_fast(&state, &session_id, &paths).await? {
        return Ok(());
    }
    let (response_tx, response_rx) = oneshot::channel();
    sftp_send(
        &state,
        &session_id,
        SftpCommand::Delete {
            paths,
            response: response_tx,
        },
    )
    .await?;
    match receive(response_rx).await {
        Err(error) if error.message.to_lowercase().contains("no such file") => Ok(()),
        result => result,
    }
}

#[tauri::command]
pub async fn sftp_mkdir(
    state: State<'_, AppState>,
    session_id: String,
    parent: String,
    name: String,
) -> AppResult<String> {
    validate_name(&name)?;
    let (response_tx, response_rx) = oneshot::channel();
    sftp_send(
        &state,
        &session_id,
        SftpCommand::Mkdir {
            parent,
            name,
            response: response_tx,
        },
    )
    .await?;
    receive(response_rx).await
}

#[tauri::command]
pub async fn sftp_read_file(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    max_bytes: Option<u64>,
) -> AppResult<RemoteFileContent> {
    let (response_tx, response_rx) = oneshot::channel();
    sftp_send(
        &state,
        &session_id,
        SftpCommand::ReadFile {
            path,
            max_bytes: max_bytes.unwrap_or(4 * 1024 * 1024).min(8 * 1024 * 1024),
            response: response_tx,
        },
    )
    .await?;
    receive(response_rx).await
}

#[tauri::command]
pub async fn sftp_read_preview(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    max_bytes: Option<u64>,
) -> AppResult<RemoteFilePreview> {
    let (response_tx, response_rx) = oneshot::channel();
    sftp_send(
        &state,
        &session_id,
        SftpCommand::ReadPreview {
            path,
            max_bytes: max_bytes
                .unwrap_or(32 * 1024 * 1024)
                .min(48 * 1024 * 1024)
                .max(1024),
            response: response_tx,
        },
    )
    .await?;
    receive(response_rx).await
}

#[tauri::command]
pub async fn sftp_write_file(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    content: String,
    expected_modified: Option<i64>,
) -> AppResult<RemoteFileWriteResult> {
    let (response_tx, response_rx) = oneshot::channel();
    sftp_send(
        &state,
        &session_id,
        SftpCommand::WriteFile {
            path,
            content,
            expected_modified,
            response: response_tx,
        },
    )
    .await?;
    receive(response_rx).await
}

#[tauri::command]
pub async fn sftp_rename(
    state: State<'_, AppState>,
    session_id: String,
    from: String,
    new_name: String,
) -> AppResult<String> {
    validate_name(&new_name)?;
    let parent = from
        .rsplit_once('/')
        .map(|(parent, _)| if parent.is_empty() { "/" } else { parent })
        .unwrap_or("/");
    let to = if parent == "/" {
        format!("/{new_name}")
    } else {
        format!("{}/{new_name}", parent.trim_end_matches('/'))
    };
    let (response_tx, response_rx) = oneshot::channel();
    sftp_send(
        &state,
        &session_id,
        SftpCommand::Rename {
            from,
            to,
            response: response_tx,
        },
    )
    .await?;
    receive(response_rx).await
}

#[tauri::command]
pub async fn sftp_chmod(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    mode: u32,
) -> AppResult<()> {
    let (response_tx, response_rx) = oneshot::channel();
    sftp_send(
        &state,
        &session_id,
        SftpCommand::SetPermissions {
            path,
            mode,
            response: response_tx,
        },
    )
    .await?;
    receive(response_rx).await
}

#[tauri::command]
pub async fn sftp_checksum(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> AppResult<RemoteChecksum> {
    let (response_tx, response_rx) = oneshot::channel();
    sftp_send(
        &state,
        &session_id,
        SftpCommand::Checksum {
            path,
            response: response_tx,
        },
    )
    .await?;
    receive(response_rx).await
}

#[tauri::command]
pub async fn local_checksum(path: String) -> AppResult<LocalChecksum> {
    tokio::task::spawn_blocking(move || {
        use sha2::{Digest, Sha256};
        let mut file = std::fs::File::open(&path)
            .map_err(|error| AppError::new("FILE_OPEN", format!("Cannot open {path}: {error}")))?;
        let mut hasher = Sha256::new();
        let mut buffer = [0u8; 128 * 1024];
        let mut size = 0u64;
        loop {
            let read = std::io::Read::read(&mut file, &mut buffer)
                .map_err(|error| AppError::new("FILE_READ", error.to_string()))?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
            size += read as u64;
        }
        Ok(LocalChecksum {
            path,
            sha256: format!("{:x}", hasher.finalize()),
            size,
        })
    })
    .await
    .map_err(|error| AppError::internal(format!("Checksum task failed: {error}")))?
}

#[tauri::command]
pub async fn tunnel_list(
    state: State<'_, AppState>,
    session_id: String,
) -> AppResult<Vec<TunnelInfo>> {
    let sender = tunnel_sender(&state, &session_id)?;
    let (response_tx, response_rx) = oneshot::channel();
    sender
        .send(TunnelCommand::List {
            response: response_tx,
        })
        .await
        .map_err(|_| AppError::new("TUNNELS_CLOSED", "The SSH connection has closed."))?;
    receive(response_rx).await
}

#[tauri::command]
pub async fn tunnel_start(
    state: State<'_, AppState>,
    session_id: String,
    spec: TunnelSpec,
) -> AppResult<TunnelInfo> {
    let sender = tunnel_sender(&state, &session_id)?;
    let (response_tx, response_rx) = oneshot::channel();
    sender
        .send(TunnelCommand::Start {
            spec,
            response: response_tx,
        })
        .await
        .map_err(|_| AppError::new("TUNNELS_CLOSED", "The SSH connection has closed."))?;
    receive(response_rx).await
}

#[tauri::command]
pub async fn tunnel_stop(
    state: State<'_, AppState>,
    session_id: String,
    id: String,
) -> AppResult<Vec<TunnelInfo>> {
    let sender = tunnel_sender(&state, &session_id)?;
    let (response_tx, response_rx) = oneshot::channel();
    sender
        .send(TunnelCommand::Stop {
            id,
            response: response_tx,
        })
        .await
        .map_err(|_| AppError::new("TUNNELS_CLOSED", "The SSH connection has closed."))?;
    receive(response_rx).await
}

fn tunnel_sender(
    state: &State<'_, AppState>,
    session_id: &str,
) -> AppResult<mpsc::Sender<TunnelCommand>> {
    let runtime = state
        .session(session_id)
        .ok_or_else(|| AppError::not_found("This session is no longer open."))?;
    if !runtime.profile.protocol.eq_ignore_ascii_case("ssh")
        && !runtime.profile.protocol.eq_ignore_ascii_case("sftp")
    {
        return Err(AppError::new(
            "TUNNELS_UNAVAILABLE",
            "Port forwarding is available for SSH and SFTP sessions.",
        ));
    }
    let guard = runtime
        .tunnel_tx
        .lock()
        .map_err(|_| AppError::internal("The forwarding channel is busy."))?;
    guard.clone().ok_or_else(|| {
        AppError::new(
            "TUNNELS_NOT_READY",
            "The SSH connection is still starting. Try again in a moment.",
        )
    })
}

async fn sftp_send(
    state: &State<'_, AppState>,
    session_id: &str,
    command: SftpCommand,
) -> AppResult<()> {
    let runtime = state
        .session(session_id)
        .ok_or_else(|| AppError::not_found("This session is no longer open."))?;
    if !runtime.profile.protocol.eq_ignore_ascii_case("ssh")
        && !runtime.profile.protocol.eq_ignore_ascii_case("sftp")
    {
        return Err(AppError::new(
            "FILES_UNAVAILABLE",
            "File browsing is available for SSH and SFTP sessions.",
        ));
    }
    let sender = {
        let guard = runtime
            .sftp_tx
            .lock()
            .map_err(|_| AppError::internal("The file channel is busy."))?;
        guard.clone()
    }
    .ok_or_else(|| {
        AppError::new(
            "SFTP_NOT_READY",
            "Secure file transfer is still starting. Give it a moment and try again.",
        )
    })?;
    sender
        .send(command)
        .await
        .map_err(|_| AppError::new("SFTP_CLOSED", "The secure file channel has closed."))
}

async fn receive<T>(receiver: oneshot::Receiver<AppResult<T>>) -> AppResult<T> {
    receiver
        .await
        .map_err(|_| AppError::new("SFTP_CLOSED", "The secure file channel did not answer."))?
}

#[tauri::command]
pub async fn list_known_hosts(state: State<'_, AppState>) -> AppResult<Vec<KnownHost>> {
    state.inner.db.known_hosts()
}

#[tauri::command]
pub async fn forget_known_host(
    state: State<'_, AppState>,
    host: String,
    port: u16,
) -> AppResult<()> {
    state.inner.db.delete_known_host(&host, port)
}

#[tauri::command]
pub async fn list_serial_ports() -> AppResult<Vec<SerialPortInfo>> {
    Ok(serial::list_ports())
}

#[tauri::command]
pub async fn list_wsl_distros() -> AppResult<Vec<WslDistro>> {
    let output = tokio::task::spawn_blocking(|| {
        std::process::Command::new("wsl.exe")
            .arg("-l")
            .arg("-q")
            .output()
    })
    .await
    .map_err(|e| AppError::internal(format!("Could not inspect WSL: {e}")))?;

    let Ok(output) = output else {
        return Ok(Vec::new());
    };
    if !output.status.success() {
        return Ok(Vec::new());
    }
    let text = decode_windows_output(&output.stdout);
    let names: Vec<String> = text
        .lines()
        .map(|line| line.trim().trim_end_matches('\0').to_string())
        .filter(|line| !line.is_empty())
        .collect();
    let default = names.first().cloned();
    Ok(names
        .into_iter()
        .map(|name| WslDistro {
            is_default: default.as_deref() == Some(name.as_str()),
            name,
        })
        .collect())
}

#[tauri::command]
pub async fn generate_ssh_key(request: GenerateKeyRequest) -> AppResult<GeneratedKey> {
    tokio::task::spawn_blocking(move || crate::keys::generate(request))
        .await
        .map_err(|error| AppError::internal(format!("Key generation task failed: {error}")))?
}

#[tauri::command]
pub async fn mcp_status(state: State<'_, AppState>) -> AppResult<McpStatus> {
    let guard = state
        .inner
        .mcp
        .lock()
        .map_err(|_| AppError::internal("The AI access state is busy."))?;
    Ok(crate::mcp::status(guard.as_ref()))
}

#[tauri::command]
pub async fn mcp_start(
    state: State<'_, AppState>,
    port: u16,
    allow_control: bool,
) -> AppResult<McpStatus> {
    {
        let guard = state
            .inner
            .mcp
            .lock()
            .map_err(|_| AppError::internal("The AI access state is busy."))?;
        if guard.is_some() {
            return Err(AppError::new(
                "MCP_ALREADY_RUNNING",
                "AI access is already running. Stop it before changing its settings.",
            ));
        }
    }
    let token = crate::mcp::ensure_token()?;
    let runtime = crate::mcp::start(state.inner.clone(), port, token, allow_control).await?;
    let mut guard = state
        .inner
        .mcp
        .lock()
        .map_err(|_| AppError::internal("The AI access state is busy."))?;
    *guard = Some(runtime);
    Ok(crate::mcp::status(guard.as_ref()))
}

#[tauri::command]
pub async fn mcp_stop(state: State<'_, AppState>) -> AppResult<McpStatus> {
    let runtime = state
        .inner
        .mcp
        .lock()
        .map_err(|_| AppError::internal("The AI access state is busy."))?
        .take();
    if let Some(runtime) = runtime {
        runtime.task.abort();
    }
    Ok(crate::mcp::status(None))
}

#[tauri::command]
pub async fn mcp_regenerate_token(state: State<'_, AppState>) -> AppResult<String> {
    if state
        .inner
        .mcp
        .lock()
        .map_err(|_| AppError::internal("The AI access state is busy."))?
        .is_some()
    {
        return Err(AppError::new(
            "MCP_RUNNING",
            "Stop AI access before rotating its token.",
        ));
    }
    crate::mcp::regenerate_token()
}

#[tauri::command]
pub async fn clipboard_read_text() -> AppResult<String> {
    tokio::task::spawn_blocking(|| {
        let mut clipboard = arboard::Clipboard::new()
            .map_err(|error| AppError::new("CLIPBOARD", error.to_string()))?;
        match clipboard.get_text() {
            Ok(text) => Ok(text),
            Err(arboard::Error::ContentNotAvailable) => Ok(String::new()),
            Err(error) => Err(AppError::new("CLIPBOARD", error.to_string())),
        }
    })
    .await
    .map_err(|error| AppError::internal(format!("Clipboard task failed: {error}")))?
}

#[tauri::command]
pub async fn clipboard_write_text(text: String) -> AppResult<()> {
    tokio::task::spawn_blocking(move || {
        let mut clipboard = arboard::Clipboard::new()
            .map_err(|error| AppError::new("CLIPBOARD", error.to_string()))?;
        clipboard
            .set_text(text)
            .map_err(|error| AppError::new("CLIPBOARD", error.to_string()))
    })
    .await
    .map_err(|error| AppError::internal(format!("Clipboard task failed: {error}")))?
}

#[tauri::command]
pub async fn get_home_dir() -> AppResult<String> {
    Ok(dirs::home_dir()
        .unwrap_or_else(std::env::temp_dir)
        .to_string_lossy()
        .to_string())
}

#[tauri::command]
pub async fn get_download_dir() -> AppResult<String> {
    let home = dirs::home_dir().unwrap_or_else(std::env::temp_dir);
    let downloads = home.join("Downloads");
    if downloads.exists() {
        Ok(downloads.to_string_lossy().to_string())
    } else {
        Ok(home.to_string_lossy().to_string())
    }
}

#[tauri::command]
pub async fn open_data_dir(_app: AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    let path = state.inner.data_dir.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer.exe")
            .arg(&path)
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| AppError::new("OPEN_FAILED", format!("Could not open the folder: {e}")))?;
    }
    #[cfg(not(windows))]
    {
        let _ = path;
    }
    Ok(())
}

fn apply_secret(
    profile_id: &str,
    kind: &str,
    supplied: Option<&str>,
    save: bool,
    existing: bool,
) -> AppResult<bool> {
    match supplied {
        Some("") => {
            if existing {
                secrets::delete(profile_id, kind)?;
            }
            Ok(false)
        }
        Some(value) if save => {
            secrets::set(profile_id, kind, value)?;
            Ok(true)
        }
        Some(_) => {
            if existing {
                secrets::delete(profile_id, kind)?;
            }
            Ok(false)
        }
        None if save => Ok(existing),
        None => {
            if existing {
                secrets::delete(profile_id, kind)?;
            }
            Ok(false)
        }
    }
}

fn validate_connection_fields(input: &ProfileInput, protocol: &str) -> AppResult<()> {
    if requires_host(protocol)
        && input
            .host
            .as_ref()
            .map(|host| host.trim().is_empty())
            .unwrap_or(true)
    {
        return Err(AppError::validation("Enter a hostname or IP address."));
    }
    if protocol == "ssh" || protocol == "sftp" {
        if input
            .username
            .as_ref()
            .map(|user| user.trim().is_empty())
            .unwrap_or(true)
        {
            return Err(AppError::validation("Enter a username."));
        }
        if input.auth_method.as_deref() == Some("key")
            && input
                .key_path
                .as_ref()
                .map(|path| path.trim().is_empty())
                .unwrap_or(true)
        {
            return Err(AppError::validation("Choose a private key file."));
        }
    }
    if protocol == "serial"
        && input
            .options
            .serial_port
            .as_ref()
            .map(|port| port.trim().is_empty())
            .unwrap_or(true)
    {
        return Err(AppError::validation("Choose a serial port."));
    }
    if protocol == "browser" {
        let has_url = input
            .options
            .browser_url
            .as_ref()
            .map(|url| !url.trim().is_empty())
            .unwrap_or(false)
            || input
                .host
                .as_ref()
                .map(|host| !host.trim().is_empty())
                .unwrap_or(false);
        if !has_url {
            return Err(AppError::validation("Enter a web address."));
        }
    }
    Ok(())
}

fn validate_name(name: &str) -> AppResult<()> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return Err(AppError::validation("Enter a valid name."));
    }
    if trimmed.contains('/') || trimmed.contains('\\') {
        return Err(AppError::validation("A name cannot contain slashes."));
    }
    Ok(())
}

fn known_protocol(protocol: &str) -> bool {
    matches!(
        protocol,
        "ssh"
            | "sftp"
            | "telnet"
            | "serial"
            | "local"
            | "wsl"
            | "rdp"
            | "vnc"
            | "ftp"
            | "browser"
            | "file"
            | "rsh"
            | "xdmcp"
            | "mosh"
            | "s3"
    )
}

fn requires_host(protocol: &str) -> bool {
    matches!(
        protocol,
        "ssh" | "sftp" | "telnet" | "rdp" | "vnc" | "ftp" | "rsh" | "xdmcp" | "mosh"
    )
}

fn default_port(protocol: &str) -> Option<u16> {
    match protocol {
        "ssh" | "sftp" | "mosh" => Some(22),
        "telnet" => Some(23),
        "rdp" => Some(3389),
        "vnc" => Some(5900),
        "ftp" => Some(21),
        "rsh" => Some(514),
        _ => None,
    }
}

fn capabilities_for(protocol: &str) -> SessionCapabilities {
    match protocol {
        "ssh" => SessionCapabilities {
            terminal: true,
            files: true,
            external: false,
            secure: true,
        },
        "sftp" => SessionCapabilities {
            terminal: false,
            files: true,
            external: false,
            secure: true,
        },
        "telnet" | "local" | "wsl" | "serial" => SessionCapabilities {
            terminal: true,
            files: false,
            external: false,
            secure: false,
        },
        "rdp" | "vnc" | "browser" | "file" => SessionCapabilities {
            terminal: false,
            files: false,
            external: true,
            secure: protocol == "rdp",
        },
        "ftp" => SessionCapabilities {
            terminal: false,
            files: false,
            external: false,
            secure: false,
        },
        _ => SessionCapabilities {
            terminal: false,
            files: false,
            external: false,
            secure: false,
        },
    }
}

fn protocol_label(protocol: &str) -> &'static str {
    match protocol {
        "ssh" => "SSH",
        "sftp" => "SFTP",
        "telnet" => "Telnet",
        "serial" => "Serial",
        "local" => "Local shell",
        "wsl" => "WSL",
        "rdp" => "Remote Desktop",
        "vnc" => "VNC",
        "ftp" => "FTP",
        "browser" => "Browser",
        "file" => "File",
        "rsh" => "Rsh",
        "xdmcp" => "XDMCP",
        "mosh" => "Mosh",
        "s3" => "AWS S3",
        _ => "This",
    }
}

fn decode_windows_output(bytes: &[u8]) -> String {
    if bytes.len() > 1 && bytes.iter().filter(|byte| **byte == 0).count() > bytes.len() / 4 {
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    } else {
        String::from_utf8_lossy(bytes).to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_remote_paths_for_safe_shell_removal() {
        assert_eq!(quote_remote_path("/srv/app"), "'/srv/app'");
        assert_eq!(quote_remote_path("/srv/it's here"), "'/srv/it'\\''s here'");
    }

    #[test]
    fn parses_openssh_hosts_and_jump_settings() {
        let config = r#"
Host web
    HostName web.example.com
    User deploy
    Port 2222
    IdentityFile ~/.ssh/id_ed25519
    ProxyJump bastion

Host bastion
    HostName jump.example.com
    User admin
    Port 2200

Host *
    User ignored
"#;
        let home = std::path::Path::new("C:\\Users\\tester");
        let hosts = parse_ssh_config(config, home);
        assert_eq!(hosts.len(), 2);
        assert_eq!(hosts[0].alias, "web");
        assert_eq!(hosts[0].hostname.as_deref(), Some("web.example.com"));
        assert_eq!(hosts[0].user.as_deref(), Some("deploy"));
        assert_eq!(hosts[0].port, Some(2222));
        assert_eq!(hosts[0].proxy_jump.as_deref(), Some("bastion"));
        assert!(hosts[0]
            .identity
            .as_deref()
            .is_some_and(|path| path.ends_with("id_ed25519")));
        assert_eq!(hosts[1].alias, "bastion");
    }

    #[test]
    fn parses_jump_host_specs_with_ports_and_users() {
        let spec = parse_jump_spec("admin@bastion.example.com:2200");
        assert_eq!(spec.user.as_deref(), Some("admin"));
        assert_eq!(spec.host.as_deref(), Some("bastion.example.com"));
        assert_eq!(spec.port, Some(2200));

        let plain = parse_jump_spec("bastion");
        assert_eq!(plain.user, None);
        assert_eq!(plain.host.as_deref(), Some("bastion"));
        assert_eq!(plain.port, None);
    }
}
