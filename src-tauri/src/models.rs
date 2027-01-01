use serde::{Deserialize, Serialize};

pub const DEFAULT_FOLDER: &str = "Sessions";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub protocol: String,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub username: Option<String>,
    pub folder: String,
    pub color: String,
    pub auth_method: String,
    pub key_path: Option<String>,
    pub has_password: bool,
    pub has_passphrase: bool,
    pub description: Option<String>,
    pub favorite: bool,
    pub options: ProfileOptions,
    pub created_at: String,
    pub updated_at: String,
    pub last_used_at: Option<String>,
}

impl Profile {
    pub fn endpoint(&self) -> String {
        match self.protocol.as_str() {
            "local" | "wsl" | "file" => self.name.clone(),
            "browser" => self
                .options
                .browser_url
                .clone()
                .or_else(|| self.host.clone())
                .unwrap_or_else(|| self.name.clone()),
            "serial" => self
                .options
                .serial_port
                .clone()
                .unwrap_or_else(|| self.name.clone()),
            _ => {
                let host = self.host.clone().unwrap_or_default();
                match (&self.username, self.port) {
                    (Some(user), Some(port)) if !user.is_empty() => format!("{user}@{host}:{port}"),
                    (Some(user), None) if !user.is_empty() => format!("{user}@{host}"),
                    (_, Some(port)) => format!("{host}:{port}"),
                    _ => host,
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ProfileOptions {
    pub shell: Option<String>,
    pub working_dir: Option<String>,
    pub startup_command: Option<String>,
    pub serial_port: Option<String>,
    pub baud_rate: u32,
    pub data_bits: u8,
    pub parity: String,
    pub stop_bits: String,
    pub flow_control: String,
    pub browser_url: Option<String>,
    pub wsl_distro: Option<String>,
    pub ftp_secure: bool,
    pub rdp_domain: Option<String>,
    pub vnc_display: Option<u16>,
    pub local_path: Option<String>,
    pub proxy_jump: Option<String>,
}

impl ProfileOptions {
    pub fn with_defaults() -> Self {
        Self {
            baud_rate: 115_200,
            data_bits: 8,
            parity: "none".into(),
            stop_bits: "1".into(),
            flow_control: "none".into(),
            ..Default::default()
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInput {
    pub id: Option<String>,
    pub name: String,
    pub protocol: String,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub username: Option<String>,
    pub folder: Option<String>,
    pub color: Option<String>,
    pub auth_method: Option<String>,
    pub key_path: Option<String>,
    pub description: Option<String>,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub options: ProfileOptions,
    pub password: Option<String>,
    pub passphrase: Option<String>,
    #[serde(default)]
    pub save_password: Option<bool>,
    #[serde(default)]
    pub save_passphrase: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ConnectOptions {
    pub cols: Option<u16>,
    pub rows: Option<u16>,
    pub password: Option<String>,
    pub passphrase: Option<String>,
    pub trusted_fingerprint: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionCapabilities {
    pub terminal: bool,
    pub files: bool,
    pub external: bool,
    pub secure: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDescriptor {
    pub session_id: String,
    pub profile_id: String,
    pub title: String,
    pub subtitle: String,
    pub protocol: String,
    pub host: Option<String>,
    pub username: Option<String>,
    pub capabilities: SessionCapabilities,
}

#[derive(Debug, Clone)]
pub enum SessionInput {
    Data(Vec<u8>),
    Resize { cols: u16, rows: u16 },
    Close,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyInfo {
    pub host: String,
    pub port: u16,
    pub key_type: String,
    pub fingerprint: String,
    pub public_key: String,
    pub previous_fingerprint: Option<String>,
    pub changed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStateEvent {
    pub session_id: String,
    pub status: String,
    pub message: Option<String>,
    pub code: Option<String>,
    pub host_key: Option<HostKeyInfo>,
    pub detail: Option<String>,
}

impl SessionStateEvent {
    pub fn status(session_id: &str, status: &str) -> Self {
        Self {
            session_id: session_id.to_string(),
            status: status.to_string(),
            message: None,
            code: None,
            host_key: None,
            detail: None,
        }
    }

    pub fn error(session_id: &str, code: &str, message: impl Into<String>) -> Self {
        Self {
            session_id: session_id.to_string(),
            status: "error".into(),
            message: Some(message.into()),
            code: Some(code.into()),
            host_key: None,
            detail: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDataEvent {
    pub session_id: String,
    pub data: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStats {
    pub hostname: String,
    pub username: String,
    pub user_count: u32,
    pub uptime_seconds: u64,
    pub cpu_percent: f64,
    pub memory_used: u64,
    pub memory_total: u64,
    pub disk_used: u64,
    pub disk_total: u64,
    pub rx_bytes_per_sec: f64,
    pub tx_bytes_per_sec: f64,
    pub collected_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStatsEvent {
    pub session_id: String,
    pub stats: Option<RemoteStats>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteFileContent {
    pub path: String,
    pub content: String,
    pub size: u64,
    pub modified: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteFileWriteResult {
    pub path: String,
    pub size: u64,
    pub modified: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteFilePreview {
    pub path: String,
    pub data: String,
    pub size: u64,
    pub modified: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedKey {
    pub private_path: String,
    pub public_path: String,
    pub public_key: String,
    pub fingerprint: String,
    pub key_type: String,
    pub encrypted: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateKeyRequest {
    pub key_type: String,
    pub comment: Option<String>,
    pub passphrase: Option<String>,
    pub private_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolInfo {
    pub name: String,
    pub description: String,
    pub control: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub running: bool,
    pub port: u16,
    pub token: Option<String>,
    pub allow_control: bool,
    pub tools: Vec<McpToolInfo>,
    pub client_config: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferEvent {
    pub session_id: String,
    pub transfer_id: String,
    pub job_id: Option<String>,
    pub file_name: String,
    pub direction: String,
    pub transferred: u64,
    pub total: u64,
    pub status: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelSpec {
    pub kind: String,
    #[serde(default)]
    pub bind_host: String,
    pub bind_port: u16,
    #[serde(default)]
    pub target_host: String,
    #[serde(default)]
    pub target_port: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelInfo {
    pub id: String,
    pub kind: String,
    pub bind_host: String,
    pub bind_port: u16,
    pub target_host: Option<String>,
    pub target_port: Option<u16>,
    pub status: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteChecksum {
    pub path: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalChecksum {
    pub path: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub kind: String,
    pub size: u64,
    pub modified: Option<i64>,
    pub mode: Option<String>,
    pub owner: Option<String>,
    pub group: Option<String>,
    pub hidden: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryListing {
    pub path: String,
    pub entries: Vec<FileEntry>,
    pub writable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadSkipCandidate {
    pub path: String,
    pub label: String,
    pub kind: String,
    pub file_count: usize,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadInspection {
    pub candidates: Vec<UploadSkipCandidate>,
    pub total_files: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHost {
    pub host: String,
    pub port: u16,
    pub key_type: String,
    pub fingerprint: String,
    pub trusted_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialPortInfo {
    pub name: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WslDistro {
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub imported: usize,
    pub skipped: usize,
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub os: String,
    pub data_dir: String,
    pub credential_store: String,
    pub profiles: usize,
    pub known_hosts: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppLockStatus {
    pub enabled: bool,
    pub updated_at: Option<String>,
}
