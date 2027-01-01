use crate::error::{AppError, AppResult};
use crate::models::{
    DirectoryListing, FileEntry, RemoteFileContent, RemoteFilePreview, RemoteFileWriteResult,
    TransferEvent,
};
use crate::ssh::ClientHandler;
use crate::state::{emit_transfer, TransferControl};
use base64::Engine as _;
use russh::client::Handle;
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::FileType;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinSet;
use uuid::Uuid;

pub enum SftpCommand {
    List {
        path: Option<String>,
        show_hidden: bool,
        response: oneshot::Sender<AppResult<DirectoryListing>>,
    },
    Upload {
        local_paths: Vec<String>,
        remote_dir: String,
        overwrite: bool,
        exclude: Vec<String>,
        control: Arc<TransferControl>,
        job_id: Option<String>,
        response: oneshot::Sender<AppResult<Vec<String>>>,
    },
    Download {
        remote_paths: Vec<String>,
        local_dir: String,
        job_id: Option<String>,
        response: oneshot::Sender<AppResult<Vec<String>>>,
    },
    Delete {
        paths: Vec<String>,
        response: oneshot::Sender<AppResult<()>>,
    },
    Mkdir {
        parent: String,
        name: String,
        response: oneshot::Sender<AppResult<String>>,
    },
    Rename {
        from: String,
        to: String,
        response: oneshot::Sender<AppResult<String>>,
    },
    ReadFile {
        path: String,
        max_bytes: u64,
        response: oneshot::Sender<AppResult<RemoteFileContent>>,
    },
    WriteFile {
        path: String,
        content: String,
        expected_modified: Option<i64>,
        response: oneshot::Sender<AppResult<RemoteFileWriteResult>>,
    },
    ReadPreview {
        path: String,
        max_bytes: u64,
        response: oneshot::Sender<AppResult<RemoteFilePreview>>,
    },
    SetPermissions {
        path: String,
        mode: u32,
        response: oneshot::Sender<AppResult<()>>,
    },
    Checksum {
        path: String,
        response: oneshot::Sender<AppResult<crate::models::RemoteChecksum>>,
    },
}

#[derive(Clone)]
struct WorkerContext {
    app: AppHandle,
    session_id: String,
}

#[derive(Default)]
struct IdentityCache {
    users: Option<HashMap<u32, String>>,
    groups: Option<HashMap<u32, String>>,
}

impl IdentityCache {
    async fn ensure_loaded(&mut self, sftp: &SftpSession) {
        if self.users.is_none() {
            self.users = Some(load_identity_names(sftp, "/etc/passwd").await);
        }
        if self.groups.is_none() {
            self.groups = Some(load_identity_names(sftp, "/etc/group").await);
        }
    }

    fn user(&self, uid: u32) -> Option<String> {
        self.users
            .as_ref()
            .and_then(|users| users.get(&uid))
            .cloned()
    }

    fn group(&self, gid: u32) -> Option<String> {
        self.groups
            .as_ref()
            .and_then(|groups| groups.get(&gid))
            .cloned()
    }
}

async fn load_identity_names(sftp: &SftpSession, path: &str) -> HashMap<u32, String> {
    match sftp.read(path).await {
        Ok(bytes) => parse_identity_names(&String::from_utf8_lossy(&bytes)),
        Err(_) => HashMap::new(),
    }
}

fn parse_identity_names(text: &str) -> HashMap<u32, String> {
    text.lines()
        .filter_map(|line| {
            let mut fields = line.split(':');
            let name = fields.next()?.trim();
            fields.next()?;
            let id = fields.next()?.trim().parse::<u32>().ok()?;
            if name.is_empty() {
                None
            } else {
                Some((id, name.to_string()))
            }
        })
        .collect()
}

const COMMON_SKIP_FOLDERS: &[&str] = &[
    "node_modules",
    ".git",
    ".svn",
    ".hg",
    "vendor",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    "out",
    ".output",
    ".cache",
    ".venv",
    "venv",
    "env",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    "bower_components",
    ".gradle",
    ".terraform",
    ".serverless",
    ".parcel-cache",
    ".turbo",
    ".svelte-kit",
    ".angular",
    "storybook-static",
    "coverage",
    "obj",
    ".idea",
    ".vscode",
];

fn is_common_skip_folder(name: &str) -> bool {
    let lower = name.to_lowercase();
    COMMON_SKIP_FOLDERS.contains(&lower.as_str())
}

fn is_common_skip_file(name: &str) -> bool {
    let lower = name.to_lowercase();
    if lower == ".env" {
        return true;
    }
    if lower.starts_with(".env.")
        && !lower.ends_with(".example")
        && !lower.ends_with(".sample")
        && !lower.ends_with(".template")
    {
        return true;
    }
    matches!(lower.as_str(), ".ds_store" | "thumbs.db" | "desktop.ini")
}

fn directory_size(path: &Path) -> (usize, u64) {
    let mut files = 0usize;
    let mut bytes = 0u64;
    for entry in walkdir::WalkDir::new(path)
        .follow_links(false)
        .into_iter()
        .filter_map(|entry| entry.ok())
    {
        if entry.file_type().is_file() {
            files += 1;
            bytes += entry.metadata().map(|metadata| metadata.len()).unwrap_or(0);
        }
    }
    (files, bytes)
}

pub fn inspect_upload_paths(local_paths: &[String]) -> AppResult<crate::models::UploadInspection> {
    let mut candidates = Vec::new();
    let mut total_files = 0usize;
    let mut total_bytes = 0u64;
    for local_path in local_paths {
        let root = Path::new(local_path);
        if !root.exists() {
            continue;
        }
        let root_name = root
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_else(|| root.to_string_lossy().to_string());
        if root.is_dir() {
            let root_owned = root.to_path_buf();
            let found = &mut candidates;
            let mut walk = walkdir::WalkDir::new(root)
                .follow_links(false)
                .into_iter()
                .filter_entry(move |entry| {
                    if entry.path() == root_owned {
                        return true;
                    }
                    if entry.file_type().is_dir()
                        && is_common_skip_folder(&entry.file_name().to_string_lossy())
                    {
                        let relative = entry
                            .path()
                            .strip_prefix(&root_owned)
                            .map(|path| path.to_string_lossy().replace('\\', "/"))
                            .unwrap_or_default();
                        let label = if relative.is_empty() {
                            root_name.clone()
                        } else {
                            format!("{}/{}", root_name, relative)
                        };
                        let (file_count, size) = directory_size(entry.path());
                        found.push(crate::models::UploadSkipCandidate {
                            path: entry.path().to_string_lossy().to_string(),
                            label,
                            kind: "dir".into(),
                            file_count,
                            size,
                        });
                        return false;
                    }
                    if entry.file_type().is_file()
                        && is_common_skip_file(&entry.file_name().to_string_lossy())
                    {
                        let relative = entry
                            .path()
                            .strip_prefix(&root_owned)
                            .map(|path| path.to_string_lossy().replace('\\', "/"))
                            .unwrap_or_default();
                        let label = format!("{}/{}", root_name, relative);
                        let size = entry.metadata().map(|metadata| metadata.len()).unwrap_or(0);
                        found.push(crate::models::UploadSkipCandidate {
                            path: entry.path().to_string_lossy().to_string(),
                            label,
                            kind: "file".into(),
                            file_count: 1,
                            size,
                        });
                    }
                    true
                });
            for entry in walk.by_ref().filter_map(|entry| entry.ok()) {
                if entry.file_type().is_file() {
                    total_files += 1;
                    total_bytes += entry.metadata().map(|metadata| metadata.len()).unwrap_or(0);
                }
            }
        } else if root.is_file() {
            total_files += 1;
            total_bytes += root.metadata().map(|metadata| metadata.len()).unwrap_or(0);
        }
    }
    candidates.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.label.cmp(&b.label)));
    Ok(crate::models::UploadInspection {
        candidates,
        total_files,
        total_bytes,
    })
}

pub async fn spawn_worker(
    handle: &Handle<ClientHandler>,
    app: AppHandle,
    session_id: String,
) -> AppResult<mpsc::Sender<SftpCommand>> {
    let channel = handle.channel_open_session().await.map_err(sftp_error)?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(sftp_error)?;
    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(sftp_error)?;
    let (tx, rx) = mpsc::channel(16);
    let context = WorkerContext { app, session_id };
    tauri::async_runtime::spawn(async move {
        run_worker(sftp, rx, context).await;
    });
    Ok(tx)
}

async fn run_worker(
    sftp: SftpSession,
    mut rx: mpsc::Receiver<SftpCommand>,
    context: WorkerContext,
) {
    let sftp = Arc::new(sftp);
    let mut identities = IdentityCache::default();
    while let Some(command) = rx.recv().await {
        match command {
            SftpCommand::List {
                path,
                show_hidden,
                response,
            } => {
                let _ = response.send(
                    list_directory(sftp.as_ref(), path.as_deref(), show_hidden, &mut identities)
                        .await,
                );
            }
            SftpCommand::Upload {
                local_paths,
                remote_dir,
                overwrite,
                exclude,
                control,
                job_id,
                response,
            } => {
                let sftp = sftp.clone();
                let context = context.clone();
                tauri::async_runtime::spawn(async move {
                    let result = upload_paths(
                        sftp,
                        &context,
                        &local_paths,
                        &remote_dir,
                        overwrite,
                        &exclude,
                        control,
                        job_id.as_deref(),
                    )
                    .await;
                    let _ = response.send(result);
                });
            }
            SftpCommand::Download {
                remote_paths,
                local_dir,
                job_id,
                response,
            } => {
                let sftp = sftp.clone();
                let context = context.clone();
                tauri::async_runtime::spawn(async move {
                    let result = download_paths(
                        sftp.as_ref(),
                        &context,
                        &remote_paths,
                        &local_dir,
                        job_id.as_deref(),
                    )
                    .await;
                    let _ = response.send(result);
                });
            }
            SftpCommand::Delete { paths, response } => {
                let mut result = Ok(());
                for path in paths {
                    if let Err(error) = delete_remote(&sftp, &path).await {
                        result = Err(error);
                        break;
                    }
                }
                let _ = response.send(result);
            }
            SftpCommand::Mkdir {
                parent,
                name,
                response,
            } => {
                let path = remote_join(&parent, &name);
                let result = match sftp.create_dir(&path).await {
                    Ok(()) => Ok(path),
                    Err(error) => Err(sftp_error(error)),
                };
                let _ = response.send(result);
            }
            SftpCommand::Rename { from, to, response } => {
                let result = match sftp.rename(&from, &to).await {
                    Ok(()) => Ok(to),
                    Err(error) => Err(sftp_error(error)),
                };
                let _ = response.send(result);
            }
            SftpCommand::ReadFile {
                path,
                max_bytes,
                response,
            } => {
                let _ = response.send(read_remote_file(&sftp, &path, max_bytes).await);
            }
            SftpCommand::WriteFile {
                path,
                content,
                expected_modified,
                response,
            } => {
                let _ = response
                    .send(write_remote_file(&sftp, &path, content, expected_modified).await);
            }
            SftpCommand::ReadPreview {
                path,
                max_bytes,
                response,
            } => {
                let _ = response.send(read_remote_preview(&sftp, &path, max_bytes).await);
            }
            SftpCommand::SetPermissions {
                path,
                mode,
                response,
            } => {
                let _ = response.send(set_permissions(&sftp, &path, mode).await);
            }
            SftpCommand::Checksum { path, response } => {
                let _ = response.send(remote_checksum(&sftp, &path).await);
            }
        }
    }
}

async fn read_remote_file(
    sftp: &SftpSession,
    path: &str,
    max_bytes: u64,
) -> AppResult<RemoteFileContent> {
    let metadata = sftp
        .metadata(path)
        .await
        .map_err(|error| AppError::new("SFTP_READ", format!("Cannot open {path}: {error}")))?;
    if metadata.is_dir() {
        return Err(AppError::new(
            "NOT_EDITABLE",
            "This is a folder. Open it instead of editing it.",
        ));
    }
    if metadata.len() > max_bytes {
        return Err(AppError::new(
            "FILE_TOO_LARGE",
            format!(
                "This file is {}. The built-in editor is limited to {}.",
                format_bytes(metadata.len()),
                format_bytes(max_bytes)
            ),
        ));
    }
    let mut file = sftp
        .open(path)
        .await
        .map_err(|error| AppError::new("SFTP_READ", format!("Cannot open {path}: {error}")))?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.read_to_end(&mut bytes)
        .await
        .map_err(|error| AppError::new("SFTP_READ", format!("Cannot read {path}: {error}")))?;
    if bytes.contains(&0) {
        return Err(AppError::new(
            "NOT_EDITABLE",
            "This looks like a binary file, so it cannot be edited in the text editor.",
        ));
    }
    let content = String::from_utf8(bytes).map_err(|_| {
        AppError::new(
            "NOT_EDITABLE",
            "This file is not UTF-8 text, so it cannot be edited in the text editor.",
        )
    })?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|value| value.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|value| value.as_secs() as i64);
    Ok(RemoteFileContent {
        path: path.to_string(),
        content,
        size: metadata.len(),
        modified,
    })
}

async fn write_remote_file(
    sftp: &SftpSession,
    path: &str,
    content: String,
    expected_modified: Option<i64>,
) -> AppResult<RemoteFileWriteResult> {
    if content.len() > 5 * 1024 * 1024 {
        return Err(AppError::new(
            "FILE_TOO_LARGE",
            "The editor can save files up to 5 MB.",
        ));
    }
    let metadata = sftp.metadata(path).await.map_err(|error| {
        AppError::new(
            "FILE_CHANGED",
            format!("The remote file is no longer available: {error}"),
        )
    })?;
    if metadata.is_dir() {
        return Err(AppError::new("SFTP_WRITE", "This path is a folder."));
    }
    let current_modified = metadata
        .modified()
        .ok()
        .and_then(|value| value.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|value| value.as_secs() as i64);
    if let (Some(expected), Some(current)) = (expected_modified, current_modified) {
        if expected != current {
            return Err(AppError::new(
                "FILE_CHANGED",
                "This file changed on the server after you opened it. Reload it or overwrite it explicitly.",
            ));
        }
    }
    let mut file = sftp
        .create(path)
        .await
        .map_err(|error| AppError::new("SFTP_WRITE", format!("Cannot write {path}: {error}")))?;
    file.write_all(content.as_bytes())
        .await
        .map_err(|error| AppError::new("SFTP_WRITE", format!("Cannot write {path}: {error}")))?;
    file.shutdown()
        .await
        .map_err(|error| AppError::new("SFTP_WRITE", format!("Cannot save {path}: {error}")))?;
    let updated = sftp
        .metadata(path)
        .await
        .map_err(|error| AppError::new("SFTP_WRITE", error.to_string()))?;
    let modified = updated
        .modified()
        .ok()
        .and_then(|value| value.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|value| value.as_secs() as i64);
    Ok(RemoteFileWriteResult {
        path: path.to_string(),
        size: updated.len(),
        modified,
    })
}

async fn set_permissions(sftp: &SftpSession, path: &str, mode: u32) -> AppResult<()> {
    if mode > 0o7777 {
        return Err(AppError::validation(
            "Permissions must be between 0000 and 7777.",
        ));
    }
    let mut metadata = sftp
        .metadata(path)
        .await
        .map_err(|error| AppError::new("SFTP_CHMOD", format!("Cannot inspect {path}: {error}")))?;
    let kind_bits = metadata.permissions.unwrap_or(0) & 0o170000;
    metadata.permissions = Some(kind_bits | (mode & 0o7777));
    sftp.set_metadata(path, metadata)
        .await
        .map_err(|error| AppError::new("SFTP_CHMOD", format!("Cannot change {path}: {error}")))
}

async fn remote_checksum(
    sftp: &SftpSession,
    path: &str,
) -> AppResult<crate::models::RemoteChecksum> {
    let metadata = sftp.metadata(path).await.map_err(|error| {
        AppError::new("SFTP_CHECKSUM", format!("Cannot inspect {path}: {error}"))
    })?;
    if metadata.is_dir() {
        return Err(AppError::validation(
            "Checksums are for files, not folders.",
        ));
    }
    let mut file = sftp
        .open(path)
        .await
        .map_err(|error| AppError::new("SFTP_CHECKSUM", format!("Cannot open {path}: {error}")))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 128 * 1024];
    let mut size = 0u64;
    loop {
        let read = file
            .read(&mut buffer)
            .await
            .map_err(|error| AppError::new("SFTP_CHECKSUM", error.to_string()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        size += read as u64;
    }
    Ok(crate::models::RemoteChecksum {
        path: path.to_string(),
        sha256: format!("{:x}", hasher.finalize()),
        size,
    })
}

async fn read_remote_preview(
    sftp: &SftpSession,
    path: &str,
    max_bytes: u64,
) -> AppResult<RemoteFilePreview> {
    let metadata = sftp
        .metadata(path)
        .await
        .map_err(|error| AppError::new("SFTP_PREVIEW", format!("Cannot open {path}: {error}")))?;
    if metadata.is_dir() {
        return Err(AppError::new(
            "NOT_PREVIEWABLE",
            "This is a folder, not a file.",
        ));
    }
    if metadata.len() > max_bytes {
        return Err(AppError::new(
            "FILE_TOO_LARGE",
            format!(
                "This file is {}. Preview is limited to {}.",
                format_bytes(metadata.len()),
                format_bytes(max_bytes)
            ),
        ));
    }
    let mut file = sftp
        .open(path)
        .await
        .map_err(|error| AppError::new("SFTP_PREVIEW", format!("Cannot open {path}: {error}")))?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.read_to_end(&mut bytes)
        .await
        .map_err(|error| AppError::new("SFTP_PREVIEW", format!("Cannot read {path}: {error}")))?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|value| value.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|value| value.as_secs() as i64);
    Ok(RemoteFilePreview {
        path: path.to_string(),
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
        size: metadata.len(),
        modified,
    })
}

fn format_bytes(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    if bytes == 0 {
        return "0 B".into();
    }
    let index = ((bytes as f64).log(1024.0) as usize).min(UNITS.len() - 1);
    let value = bytes as f64 / 1024_f64.powi(index as i32);
    if index == 0 {
        format!("{bytes} B")
    } else {
        format!("{value:.1} {}", UNITS[index])
    }
}

async fn list_directory(
    sftp: &SftpSession,
    path: Option<&str>,
    show_hidden: bool,
    identities: &mut IdentityCache,
) -> AppResult<DirectoryListing> {
    let requested = path.unwrap_or(".");
    let canonical = sftp
        .canonicalize(requested)
        .await
        .map_err(|e| AppError::new("SFTP_PATH", format!("Cannot open {requested}: {e}")))?;
    let canonical = canonical.to_string();
    let read_dir = sftp
        .read_dir(&canonical)
        .await
        .map_err(|e| AppError::new("SFTP_LIST", format!("Cannot list {canonical}: {e}")))?;
    identities.ensure_loaded(sftp).await;

    let mut entries = Vec::new();
    for entry in read_dir {
        let name = entry.file_name().to_string();
        if !is_safe_remote_name(&name) {
            continue;
        }
        if !show_hidden && name.starts_with('.') {
            continue;
        }
        let metadata = entry.metadata();
        let kind = match entry.file_type() {
            FileType::Dir => "dir",
            FileType::Symlink => "symlink",
            _ => "file",
        };
        let modified = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs() as i64);
        let owner = metadata
            .user
            .clone()
            .filter(|value| !value.trim().is_empty())
            .or_else(|| metadata.uid.and_then(|uid| identities.user(uid)))
            .or_else(|| metadata.uid.map(|uid| uid.to_string()));
        let group = metadata
            .group
            .clone()
            .filter(|value| !value.trim().is_empty())
            .or_else(|| metadata.gid.and_then(|gid| identities.group(gid)))
            .or_else(|| metadata.gid.map(|gid| gid.to_string()));
        entries.push(FileEntry {
            name: name.clone(),
            path: remote_join(&canonical, &name),
            kind: kind.into(),
            size: metadata.len(),
            modified,
            mode: Some(metadata.permissions().to_string()),
            owner,
            group,
            hidden: name.starts_with('.'),
        });
    }

    entries.sort_by(|a, b| {
        let directory_order = (a.kind != "dir").cmp(&(b.kind != "dir"));
        directory_order.then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(DirectoryListing {
        path: canonical,
        entries,
        writable: true,
    })
}

#[derive(Clone)]
struct UploadFile {
    local: PathBuf,
    remote: String,
}

struct UploadPlan {
    dirs: Vec<String>,
    files: Vec<UploadFile>,
    total_bytes: u64,
    roots: Vec<String>,
    folder_upload: bool,
    label: String,
}

struct UploadProgress {
    app: AppHandle,
    session_id: String,
    job_id: Option<String>,
    transfer_id: String,
    label: String,
    total: u64,
    transferred: AtomicU64,
    files_done: AtomicUsize,
    files_total: usize,
}

impl UploadProgress {
    fn new(
        context: &WorkerContext,
        job_id: Option<&str>,
        total: u64,
        files_total: usize,
        label: String,
    ) -> Self {
        let job_id = job_id.map(str::to_string);
        Self {
            app: context.app.clone(),
            session_id: context.session_id.clone(),
            transfer_id: job_id.clone().unwrap_or_else(|| Uuid::new_v4().to_string()),
            job_id,
            label,
            total,
            transferred: AtomicU64::new(0),
            files_done: AtomicUsize::new(0),
            files_total,
        }
    }

    fn emit(&self, status: &str, transferred: u64, message: Option<String>) {
        emit_transfer(
            &self.app,
            TransferEvent {
                session_id: self.session_id.clone(),
                transfer_id: self.transfer_id.clone(),
                job_id: self.job_id.clone(),
                file_name: self.label.clone(),
                direction: "upload".into(),
                transferred,
                total: self.total,
                status: status.into(),
                message,
            },
        );
    }

    fn start(&self) {
        self.emit("running", 0, Some(format!("{} files", self.files_total)));
    }

    fn add_progress(&self, current: &str, bytes: u64) -> u64 {
        let transferred = self.transferred.fetch_add(bytes, Ordering::Relaxed) + bytes;
        self.emit("running", transferred, Some(current.to_string()));
        transferred
    }

    fn file_done(&self, current: &str) {
        let done = self.files_done.fetch_add(1, Ordering::Relaxed) + 1;
        self.emit(
            "running",
            self.transferred.load(Ordering::Relaxed),
            Some(format!("{current} · {done}/{} files", self.files_total)),
        );
    }

    fn finish(&self) {
        self.emit("done", self.total, None);
    }

    fn fail(&self, error: &AppError) {
        self.emit(
            "error",
            self.transferred.load(Ordering::Relaxed),
            Some(error.message.clone()),
        );
    }
}

fn is_excluded_path(path: &Path, excludes: &[PathBuf]) -> bool {
    excludes
        .iter()
        .any(|exclude| path == exclude || path.starts_with(exclude))
}

async fn build_upload_plan(
    local_paths: &[String],
    remote_dir: &str,
    exclude: &[String],
) -> AppResult<UploadPlan> {
    let excludes = exclude.iter().map(PathBuf::from).collect::<Vec<PathBuf>>();
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    let mut roots = Vec::new();
    let mut labels = Vec::new();
    let mut total_bytes = 0u64;
    let mut folder_upload = false;

    for local_path in local_paths {
        let local = Path::new(local_path);
        if !local.exists() {
            return Err(AppError::new(
                "FILE_NOT_FOUND",
                format!("Local item not found: {}", local.display()),
            ));
        }
        let name = local
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .ok_or_else(|| AppError::validation("That file has no name."))?;
        labels.push(name.clone());
        let remote_root = remote_join(remote_dir, &name);
        roots.push(remote_root.clone());

        if local.is_dir() {
            folder_upload = true;
            dirs.push(remote_root.clone());
            let walker = walkdir::WalkDir::new(local)
                .follow_links(false)
                .into_iter()
                .filter_entry(|entry| !is_excluded_path(entry.path(), &excludes));
            for entry in walker.filter_map(|entry| entry.ok()) {
                let path = entry.path();
                if path == local {
                    continue;
                }
                let relative = path
                    .strip_prefix(local)
                    .map_err(|_| AppError::new("UPLOAD", "Could not resolve a relative path."))?;
                let mut target = remote_root.clone();
                for component in relative.components() {
                    target = remote_join(&target, &component.as_os_str().to_string_lossy());
                }
                if entry.file_type().is_dir() {
                    dirs.push(target);
                } else if entry.file_type().is_file() {
                    let size = entry.metadata().map(|metadata| metadata.len()).unwrap_or(0);
                    total_bytes += size;
                    files.push(UploadFile {
                        local: path.to_path_buf(),
                        remote: target,
                    });
                }
            }
        } else {
            let size = tokio::fs::metadata(local)
                .await
                .map_err(|error| {
                    AppError::new(
                        "UPLOAD",
                        format!("Cannot read {}: {error}", local.display()),
                    )
                })?
                .len();
            total_bytes += size;
            files.push(UploadFile {
                local: local.to_path_buf(),
                remote: remote_root,
            });
        }
    }

    dirs.sort();
    dirs.dedup();
    let label = if labels.len() == 1 {
        labels[0].clone()
    } else {
        format!("{} items", labels.len())
    };
    Ok(UploadPlan {
        dirs,
        files,
        total_bytes,
        roots,
        folder_upload,
        label,
    })
}

async fn upload_paths(
    sftp: Arc<SftpSession>,
    context: &WorkerContext,
    local_paths: &[String],
    remote_dir: &str,
    overwrite: bool,
    exclude: &[String],
    control: Arc<TransferControl>,
    job_id: Option<&str>,
) -> AppResult<Vec<String>> {
    control.checkpoint().await?;
    let plan = build_upload_plan(local_paths, remote_dir, exclude).await?;
    if !overwrite {
        let mut conflicts = Vec::new();
        if plan.folder_upload {
            for root in &plan.roots {
                if matches!(sftp.try_exists(root).await, Ok(true)) {
                    conflicts.push(remote_basename(root));
                }
            }
        } else {
            for file in &plan.files {
                if matches!(sftp.try_exists(&file.remote).await, Ok(true)) {
                    conflicts.push(remote_basename(&file.remote));
                }
            }
        }
        conflicts.sort();
        conflicts.dedup();
        if !conflicts.is_empty() {
            let names = conflicts
                .iter()
                .take(5)
                .cloned()
                .collect::<Vec<_>>()
                .join(", ");
            let extra = conflicts.len().saturating_sub(5);
            return Err(AppError::new(
                "FILES_EXIST",
                format!(
                    "{}{} already exist{} on the server.",
                    names,
                    if extra > 0 {
                        format!(" and {extra} more")
                    } else {
                        String::new()
                    },
                    if conflicts.len() == 1 { "s" } else { "" }
                ),
            ));
        }
    }

    let progress = Arc::new(UploadProgress::new(
        context,
        job_id,
        plan.total_bytes,
        plan.files.len(),
        plan.label.clone(),
    ));
    progress.start();

    let mut files = plan.files.iter().cloned();
    let mut tasks: JoinSet<AppResult<()>> = JoinSet::new();
    let work_result: AppResult<()> = async {
        for dir in &plan.dirs {
            control.checkpoint().await?;
            ensure_remote_dir(sftp.as_ref(), dir, overwrite).await?;
        }
        const FILE_CONCURRENCY: usize = 4;
        loop {
            control.checkpoint().await?;
            while tasks.len() < FILE_CONCURRENCY {
                let Some(file) = files.next() else {
                    break;
                };
                let task_sftp = sftp.clone();
                let task_progress = progress.clone();
                let task_control = control.clone();
                tasks.spawn(async move {
                    upload_file(
                        task_sftp.as_ref(),
                        &file.local,
                        &file.remote,
                        &task_progress,
                        &task_control,
                    )
                    .await
                });
            }
            if tasks.is_empty() {
                break;
            }
            match tasks.join_next().await {
                Some(Ok(Ok(()))) => {}
                Some(Ok(Err(error))) => {
                    tasks.abort_all();
                    while tasks.join_next().await.is_some() {}
                    return Err(error);
                }
                Some(Err(join_error)) => {
                    tasks.abort_all();
                    while tasks.join_next().await.is_some() {}
                    return Err(AppError::new(
                        "UPLOAD",
                        format!("Upload task failed: {join_error}"),
                    ));
                }
                None => break,
            }
        }
        Ok(())
    }
    .await;

    if work_result.is_err() {
        tasks.abort_all();
        while tasks.join_next().await.is_some() {}
    }

    match work_result {
        Ok(()) => {
            progress.finish();
            Ok(plan.roots)
        }
        Err(error) => {
            if error.code != "TRANSFER_CANCELLED" {
                progress.fail(&error);
            }
            Err(error)
        }
    }
}

async fn upload_file(
    sftp: &SftpSession,
    local: &Path,
    remote: &str,
    progress: &UploadProgress,
    control: &TransferControl,
) -> AppResult<()> {
    control.checkpoint().await?;
    let file_name = local
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| remote.to_string());
    let total = tokio::fs::metadata(local)
        .await
        .map_err(|e| AppError::new("UPLOAD", format!("Cannot read {file_name}: {e}")))?
        .len();
    let mut source = tokio::fs::File::open(local)
        .await
        .map_err(|e| AppError::new("UPLOAD", format!("Cannot open {file_name}: {e}")))?;
    let mut target = sftp
        .create(remote)
        .await
        .map_err(|error| sftp_error(error))?;

    let mut buffer = vec![0u8; 256 * 1024];
    let mut transferred: u64 = 0;
    let mut last_emitted: u64 = 0;
    loop {
        control.checkpoint().await?;
        let read = source
            .read(&mut buffer)
            .await
            .map_err(|e| AppError::new("UPLOAD", format!("Read failed for {file_name}: {e}")))?;
        if read == 0 {
            break;
        }
        target
            .write_all(&buffer[..read])
            .await
            .map_err(|e| AppError::new("UPLOAD", format!("Write failed for {file_name}: {e}")))?;
        transferred += read as u64;
        if transferred - last_emitted >= 512 * 1024 || transferred == total {
            let delta = transferred - last_emitted;
            last_emitted = transferred;
            progress.add_progress(&file_name, delta);
        }
    }
    target
        .shutdown()
        .await
        .map_err(|e| AppError::new("UPLOAD", format!("Could not finish {file_name}: {e}")))?;
    if transferred > last_emitted {
        progress.add_progress(&file_name, transferred - last_emitted);
    }
    progress.file_done(&file_name);
    Ok(())
}

async fn download_paths(
    sftp: &SftpSession,
    context: &WorkerContext,
    remote_paths: &[String],
    local_dir: &str,
    job_id: Option<&str>,
) -> AppResult<Vec<String>> {
    let output_dir = PathBuf::from(local_dir);
    if !output_dir.exists() {
        tokio::fs::create_dir_all(&output_dir).await.map_err(|e| {
            AppError::new(
                "DOWNLOAD",
                format!("Cannot create local download folder: {e}"),
            )
        })?;
    }
    let mut downloaded = Vec::new();
    for remote in remote_paths {
        let name = remote_basename(remote);
        let target = unique_local_path(&output_dir.join(&name));
        let metadata = sftp
            .metadata(remote)
            .await
            .map_err(|e| AppError::new("DOWNLOAD", format!("Cannot inspect {remote}: {e}")))?;
        if metadata.is_dir() {
            let temporary = tempfile::Builder::new()
                .prefix(".bwssh-download-")
                .tempdir_in(&output_dir)
                .map_err(|error| {
                    AppError::new(
                        "DOWNLOAD",
                        format!("Cannot create a temporary folder: {error}"),
                    )
                })?;
            download_directory(sftp, context, remote, temporary.path(), job_id).await?;
            let zip_path = unique_local_path(&output_dir.join(format!("{name}.zip")));
            let source = temporary.path().to_path_buf();
            let destination = zip_path.clone();
            let prefix = name.clone();
            tokio::task::spawn_blocking(move || zip_directory(&source, &destination, &prefix))
                .await
                .map_err(|error| {
                    AppError::new(
                        "DOWNLOAD",
                        format!("Could not create the ZIP archive: {error}"),
                    )
                })?
                .map_err(|error| {
                    AppError::new(
                        "DOWNLOAD",
                        format!("Could not create the ZIP archive: {error}"),
                    )
                })?;
            let size = std::fs::metadata(&zip_path)
                .map(|metadata| metadata.len())
                .unwrap_or(0);
            emit_transfer(
                &context.app,
                TransferEvent {
                    session_id: context.session_id.clone(),
                    transfer_id: Uuid::new_v4().to_string(),
                    job_id: job_id.map(str::to_string),
                    file_name: format!("{name}.zip"),
                    direction: "download".into(),
                    transferred: size,
                    total: size,
                    status: "done".into(),
                    message: Some("Folder downloaded as ZIP".into()),
                },
            );
            downloaded.push(zip_path.to_string_lossy().to_string());
        } else {
            download_file(sftp, context, remote, &target, job_id).await?;
            downloaded.push(target.to_string_lossy().to_string());
        }
    }
    Ok(downloaded)
}

async fn download_directory(
    sftp: &SftpSession,
    context: &WorkerContext,
    remote: &str,
    local: &Path,
    job_id: Option<&str>,
) -> AppResult<()> {
    let entries = sftp
        .read_dir(remote)
        .await
        .map_err(|e| AppError::new("DOWNLOAD", format!("Cannot list {remote}: {e}")))?;
    for entry in entries {
        let name = entry.file_name().to_string();
        if !is_safe_remote_name(&name) {
            continue;
        }
        let remote_path = remote_join(remote, &name);
        let local_path = local.join(&name);
        let metadata = entry.metadata();
        if metadata.is_dir() {
            tokio::fs::create_dir_all(&local_path).await.map_err(|e| {
                AppError::new("DOWNLOAD", format!("Cannot create local folder: {e}"))
            })?;
            Box::pin(download_directory(
                sftp,
                context,
                &remote_path,
                &local_path,
                job_id,
            ))
            .await?;
        } else {
            download_file(sftp, context, &remote_path, &local_path, job_id).await?;
        }
    }
    Ok(())
}

async fn download_file(
    sftp: &SftpSession,
    context: &WorkerContext,
    remote: &str,
    local: &Path,
    job_id: Option<&str>,
) -> AppResult<()> {
    let file_name = remote_basename(remote);
    let transfer_id = Uuid::new_v4().to_string();
    let metadata = sftp
        .metadata(remote)
        .await
        .map_err(|e| AppError::new("DOWNLOAD", format!("Cannot inspect {file_name}: {e}")))?;
    let total = metadata.len();
    emit_transfer(
        &context.app,
        TransferEvent {
            session_id: context.session_id.clone(),
            transfer_id: transfer_id.clone(),
            job_id: job_id.map(str::to_string),
            file_name: file_name.clone(),
            direction: "download".into(),
            transferred: 0,
            total,
            status: "running".into(),
            message: None,
        },
    );
    let mut source = sftp
        .open(remote)
        .await
        .map_err(|e| AppError::new("DOWNLOAD", format!("Cannot open {file_name}: {e}")))?;
    let mut target = tokio::fs::File::create(local)
        .await
        .map_err(|e| AppError::new("DOWNLOAD", format!("Cannot write {file_name}: {e}")))?;
    let mut buffer = vec![0u8; 64 * 1024];
    let mut transferred: u64 = 0;
    let mut last_emitted: u64 = 0;
    loop {
        let read = source
            .read(&mut buffer)
            .await
            .map_err(|e| AppError::new("DOWNLOAD", format!("Read failed for {file_name}: {e}")))?;
        if read == 0 {
            break;
        }
        target
            .write_all(&buffer[..read])
            .await
            .map_err(|e| AppError::new("DOWNLOAD", format!("Write failed for {file_name}: {e}")))?;
        transferred += read as u64;
        if transferred - last_emitted >= 512 * 1024 || transferred == total {
            last_emitted = transferred;
            emit_transfer(
                &context.app,
                TransferEvent {
                    session_id: context.session_id.clone(),
                    transfer_id: transfer_id.clone(),
                    job_id: job_id.map(str::to_string),
                    file_name: file_name.clone(),
                    direction: "download".into(),
                    transferred,
                    total,
                    status: "running".into(),
                    message: None,
                },
            );
        }
    }
    target
        .flush()
        .await
        .map_err(|e| AppError::new("DOWNLOAD", format!("Could not finish {file_name}: {e}")))?;
    emit_transfer(
        &context.app,
        TransferEvent {
            session_id: context.session_id.clone(),
            transfer_id,
            job_id: job_id.map(str::to_string),
            file_name,
            direction: "download".into(),
            transferred: total.max(transferred),
            total: total.max(transferred),
            status: "done".into(),
            message: None,
        },
    );
    Ok(())
}

async fn delete_remote(sftp: &SftpSession, path: &str) -> AppResult<()> {
    let metadata = sftp
        .symlink_metadata(path)
        .await
        .map_err(|e| AppError::new("SFTP_DELETE", format!("Cannot inspect {path}: {e}")))?;
    if metadata.is_dir() {
        let entries = sftp
            .read_dir(path)
            .await
            .map_err(|e| AppError::new("SFTP_DELETE", format!("Cannot list {path}: {e}")))?;
        for entry in entries {
            let name = entry.file_name().to_string();
            if !is_safe_remote_name(&name) {
                continue;
            }
            let child = remote_join(path, &name);
            Box::pin(delete_remote(sftp, &child)).await?;
        }
        sftp.remove_dir(path)
            .await
            .map_err(|e| AppError::new("SFTP_DELETE", format!("Cannot delete {path}: {e}")))?;
    } else {
        sftp.remove_file(path)
            .await
            .map_err(|e| AppError::new("SFTP_DELETE", format!("Cannot delete {path}: {e}")))?;
    }
    Ok(())
}

async fn ensure_remote_dir(sftp: &SftpSession, path: &str, prefer_existing: bool) -> AppResult<()> {
    if prefer_existing {
        if let Ok(metadata) = sftp.metadata(path).await {
            if metadata.is_dir() {
                return Ok(());
            }
        }
    }
    match sftp.create_dir(path).await {
        Ok(()) => Ok(()),
        Err(_) => match sftp.metadata(path).await {
            Ok(metadata) if metadata.is_dir() => Ok(()),
            _ => Err(AppError::new(
                "SFTP_MKDIR",
                format!("Cannot create remote folder {path}."),
            )),
        },
    }
}

fn zip_directory(source: &Path, destination: &Path, prefix: &str) -> std::io::Result<()> {
    use std::io::Write;
    let file = std::fs::File::create(destination)?;
    let mut archive = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o644);
    for entry in walkdir::WalkDir::new(source).follow_links(false) {
        let entry = entry.map_err(std::io::Error::other)?;
        if entry.path() == source {
            continue;
        }
        let relative = entry
            .path()
            .strip_prefix(source)
            .map_err(std::io::Error::other)?;
        let relative = relative.to_string_lossy().replace('\\', "/");
        let name = format!("{prefix}/{relative}");
        if entry.file_type().is_dir() {
            archive
                .add_directory(format!("{name}/"), options)
                .map_err(std::io::Error::other)?;
        } else if entry.file_type().is_file() {
            archive
                .start_file(name, options)
                .map_err(std::io::Error::other)?;
            let mut input = std::fs::File::open(entry.path())?;
            std::io::copy(&mut input, &mut archive)?;
            archive.flush()?;
        }
    }
    archive.finish()?;
    Ok(())
}

fn remote_basename(path: &str) -> String {
    path.trim_end_matches('/')
        .rsplit('/')
        .find(|part| !part.is_empty())
        .unwrap_or("download")
        .to_string()
}

fn remote_join(parent: &str, name: &str) -> String {
    if parent == "/" {
        format!("/{name}")
    } else if parent.is_empty() {
        name.to_string()
    } else {
        format!("{}/{}", parent.trim_end_matches('/'), name)
    }
}

fn is_safe_remote_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains('\0')
}

fn unique_local_path(path: &Path) -> PathBuf {
    if !path.exists() {
        return path.to_path_buf();
    }
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let stem = path
        .file_stem()
        .map(|v| v.to_string_lossy().to_string())
        .unwrap_or_else(|| "download".into());
    let extension = path.extension().map(|v| v.to_string_lossy().to_string());
    for index in 1..10_000 {
        let name = match &extension {
            Some(ext) => format!("{stem} ({index}).{ext}"),
            None => format!("{stem} ({index})"),
        };
        let candidate = parent.join(name);
        if !candidate.exists() {
            return candidate;
        }
    }
    path.to_path_buf()
}

fn sftp_error(error: impl std::fmt::Display) -> AppError {
    AppError::new("SFTP_ERROR", error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal_from_untrusted_sftp_names() {
        assert!(is_safe_remote_name("authorized_keys"));
        assert!(is_safe_remote_name(".env"));
        assert!(!is_safe_remote_name(".."));
        assert!(!is_safe_remote_name("../outside"));
        assert!(!is_safe_remote_name("folder/child"));
        assert!(!is_safe_remote_name("win\\child"));
        assert!(!is_safe_remote_name("nul\0name"));
    }

    #[test]
    fn joins_remote_paths_without_doubling_slashes() {
        assert_eq!(remote_join("/", "home"), "/home");
        assert_eq!(remote_join("/srv/app/", "releases"), "/srv/app/releases");
        assert_eq!(remote_join("", "relative"), "relative");
    }

    #[test]
    fn parses_identity_names_from_passwd_and_group_files() {
        let users = parse_identity_names(
            "root:x:0:0:root:/root:/bin/bash\n\
             deploy:x:1000:1000:Deploy:/home/deploy:/bin/sh\n\
             malformed\n\
             :x:12:12::/tmp:/bin/sh\n",
        );
        assert_eq!(users.get(&0).map(String::as_str), Some("root"));
        assert_eq!(users.get(&1000).map(String::as_str), Some("deploy"));
        assert!(!users.contains_key(&12));

        let groups = parse_identity_names("root:x:0:\nwww-data:x:33:\n");
        assert_eq!(groups.get(&33).map(String::as_str), Some("www-data"));
    }

    #[tokio::test]
    async fn detects_and_skips_common_folders_in_upload_plan() {
        let root = tempfile::tempdir().unwrap();
        let app = root.path().join("myapp");
        std::fs::create_dir_all(app.join("src")).unwrap();
        std::fs::create_dir_all(app.join("node_modules").join("pkg")).unwrap();
        std::fs::create_dir_all(app.join("dist")).unwrap();
        std::fs::write(app.join("src").join("main.txt"), b"hello").unwrap();
        std::fs::write(app.join(".env"), b"KEY").unwrap();
        std::fs::write(
            app.join("node_modules").join("pkg").join("index.js"),
            b"node module bytes",
        )
        .unwrap();
        std::fs::write(app.join("dist").join("app.js"), b"built").unwrap();

        let root_path = app.to_string_lossy().to_string();
        let inspection = inspect_upload_paths(&[root_path.clone()]).unwrap();
        let labels = inspection
            .candidates
            .iter()
            .map(|candidate| candidate.label.as_str())
            .collect::<Vec<_>>();
        assert!(labels.contains(&"myapp/node_modules"));
        assert!(labels.contains(&"myapp/dist"));
        assert!(labels.contains(&"myapp/.env"));
        assert_eq!(inspection.total_files, 2);
        assert!(inspection
            .candidates
            .iter()
            .any(|candidate| candidate.kind == "file" && candidate.label == "myapp/.env"));

        let all = build_upload_plan(&[root_path.clone()], "/remote", &[])
            .await
            .unwrap();
        assert_eq!(all.files.len(), 4);
        assert_eq!(all.total_bytes, 5 + 17 + 5 + 3);

        let excludes = inspection
            .candidates
            .iter()
            .map(|candidate| candidate.path.clone())
            .collect::<Vec<_>>();
        let filtered = build_upload_plan(&[root_path], "/remote", &excludes)
            .await
            .unwrap();
        assert_eq!(filtered.files.len(), 1);
        assert_eq!(filtered.total_bytes, 5);
        assert!(filtered
            .dirs
            .iter()
            .all(|dir| !dir.contains("node_modules") && !dir.contains("dist")));
    }

    #[test]
    fn zips_downloaded_folders_with_their_root_name() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("source");
        std::fs::create_dir_all(source.join("nested")).unwrap();
        std::fs::write(source.join("nested").join("hello.txt"), b"hello zip").unwrap();
        let destination = root.path().join("bundle.zip");
        zip_directory(&source, &destination, "bundle").unwrap();

        let file = std::fs::File::open(&destination).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        let mut entry = archive.by_name("bundle/nested/hello.txt").unwrap();
        let mut contents = String::new();
        std::io::Read::read_to_string(&mut entry, &mut contents).unwrap();
        assert_eq!(contents, "hello zip");
    }
}
