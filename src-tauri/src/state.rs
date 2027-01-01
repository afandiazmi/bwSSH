use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::models::{
    Profile, RemoteStats, SessionDataEvent, SessionInput, SessionStateEvent, SessionStatsEvent,
    TransferEvent,
};
use crate::sftp::SftpCommand;
use crate::ssh::ClientHandler;
use crate::tunnels::TunnelCommand;
use base64::Engine;
use russh::client::Handle as SshHandle;
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, Mutex as AsyncMutex, Notify};

pub const EVENT_SESSION_STATE: &str = "session://state";
pub const EVENT_SESSION_DATA: &str = "session://data";
pub const EVENT_SESSION_STATS: &str = "session://stats";
pub const EVENT_TRANSFER: &str = "session://transfer";

#[derive(Default)]
pub struct TransferControl {
    cancelled: AtomicBool,
    paused: AtomicBool,
    resume: Notify,
}

impl TransferControl {
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.resume.notify_one();
    }

    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::SeqCst);
        self.resume.notify_one();
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    pub async fn checkpoint(&self) -> AppResult<()> {
        loop {
            if self.is_cancelled() {
                return Err(AppError::new("TRANSFER_CANCELLED", "Transfer cancelled."));
            }
            if !self.paused.load(Ordering::SeqCst) {
                return Ok(());
            }
            self.resume.notified().await;
        }
    }
}

const MAX_CAPTURE_BYTES: usize = 512 * 1024;

pub struct SessionRuntime {
    pub profile: Profile,
    pub input_tx: Option<mpsc::Sender<SessionInput>>,
    pub ssh_handle: Mutex<Option<Arc<AsyncMutex<SshHandle<ClientHandler>>>>>,
    pub sftp_tx: Mutex<Option<mpsc::Sender<SftpCommand>>>,
    pub tunnel_tx: Mutex<Option<mpsc::Sender<TunnelCommand>>>,
    pub status: Mutex<String>,
    pub output: Mutex<VecDeque<u8>>,
    pub stats: Mutex<Option<RemoteStats>>,
}

impl SessionRuntime {
    pub fn new(profile: Profile, input_tx: Option<mpsc::Sender<SessionInput>>) -> Self {
        Self {
            profile,
            input_tx,
            ssh_handle: Mutex::new(None),
            sftp_tx: Mutex::new(None),
            tunnel_tx: Mutex::new(None),
            status: Mutex::new("connecting".into()),
            output: Mutex::new(VecDeque::with_capacity(16 * 1024)),
            stats: Mutex::new(None),
        }
    }

    fn append_output(&self, data: &[u8]) {
        if let Ok(mut buffer) = self.output.lock() {
            buffer.extend(data);
            while buffer.len() > MAX_CAPTURE_BYTES {
                buffer.pop_front();
            }
        }
    }

    pub fn read_output(&self, max_bytes: usize) -> String {
        let bytes = match self.output.lock() {
            Ok(buffer) => {
                let take = buffer.len().min(max_bytes);
                buffer
                    .iter()
                    .skip(buffer.len() - take)
                    .copied()
                    .collect::<Vec<_>>()
            }
            Err(_) => Vec::new(),
        };
        strip_ansi(&String::from_utf8_lossy(&bytes))
    }
}

pub struct AppStateInner {
    pub db: Db,
    pub sessions: Mutex<HashMap<String, Arc<SessionRuntime>>>,
    pub transfers: Mutex<HashMap<String, Arc<TransferControl>>>,
    pub data_dir: PathBuf,
    pub mcp: Mutex<Option<crate::mcp::McpRuntime>>,
}

impl AppStateInner {
    pub fn session(&self, session_id: &str) -> Option<Arc<SessionRuntime>> {
        self.sessions
            .lock()
            .ok()
            .and_then(|sessions| sessions.get(session_id).cloned())
    }

    pub fn register_transfer(&self, job_id: String, control: Arc<TransferControl>) {
        if let Ok(mut transfers) = self.transfers.lock() {
            transfers.insert(job_id, control);
        }
    }

    pub fn transfer_control(&self, job_id: &str) -> Option<Arc<TransferControl>> {
        self.transfers
            .lock()
            .ok()
            .and_then(|transfers| transfers.get(job_id).cloned())
    }

    pub fn remove_transfer(&self, job_id: &str) {
        if let Ok(mut transfers) = self.transfers.lock() {
            transfers.remove(job_id);
        }
    }

    pub fn sessions(&self) -> Vec<(String, Arc<SessionRuntime>)> {
        self.sessions
            .lock()
            .map(|sessions| {
                sessions
                    .iter()
                    .map(|(id, runtime)| (id.clone(), runtime.clone()))
                    .collect()
            })
            .unwrap_or_default()
    }
}

#[derive(Clone)]
pub struct AppState {
    pub inner: Arc<AppStateInner>,
}

impl AppState {
    pub fn new(db: Db, data_dir: PathBuf) -> Self {
        Self {
            inner: Arc::new(AppStateInner {
                db,
                sessions: Mutex::new(HashMap::new()),
                transfers: Mutex::new(HashMap::new()),
                data_dir,
                mcp: Mutex::new(None),
            }),
        }
    }

    pub fn register_session(&self, session_id: String, runtime: Arc<SessionRuntime>) {
        if let Ok(mut sessions) = self.inner.sessions.lock() {
            sessions.insert(session_id, runtime);
        }
    }

    pub fn session(&self, session_id: &str) -> Option<Arc<SessionRuntime>> {
        self.inner
            .sessions
            .lock()
            .ok()
            .and_then(|sessions| sessions.get(session_id).cloned())
    }

    pub fn remove_session(&self, session_id: &str) -> Option<Arc<SessionRuntime>> {
        self.inner
            .sessions
            .lock()
            .ok()
            .and_then(|mut sessions| sessions.remove(session_id))
    }
}

pub fn emit_state(app: &AppHandle, event: SessionStateEvent) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Some(runtime) = state.session(&event.session_id) {
            if let Ok(mut status) = runtime.status.lock() {
                *status = event.status.clone();
            }
        }
    }
    let _ = app.emit(EVENT_SESSION_STATE, event);
}

pub fn emit_status(app: &AppHandle, session_id: &str, status: &str) {
    emit_state(app, SessionStateEvent::status(session_id, status));
}

pub fn emit_error(app: &AppHandle, session_id: &str, code: &str, message: impl Into<String>) {
    emit_state(app, SessionStateEvent::error(session_id, code, message));
}

pub fn emit_app_error(app: &AppHandle, session_id: &str, error: &AppError) {
    if let Some(host_key) = &error.host_key {
        emit_state(
            app,
            SessionStateEvent {
                session_id: session_id.to_string(),
                status: "error".into(),
                message: Some(error.message.clone()),
                code: Some(error.code.clone()),
                host_key: Some(host_key.clone()),
                detail: None,
            },
        );
    } else {
        emit_error(app, session_id, &error.code, &error.message);
    }
}

pub fn emit_data(app: &AppHandle, session_id: &str, data: &[u8]) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Some(runtime) = state.session(session_id) {
            runtime.append_output(data);
        }
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(data);
    let _ = app.emit(
        EVENT_SESSION_DATA,
        SessionDataEvent {
            session_id: session_id.to_string(),
            data: encoded,
        },
    );
}

pub fn emit_stats(
    app: &AppHandle,
    session_id: &str,
    stats: Option<RemoteStats>,
    error: Option<String>,
) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Some(runtime) = state.session(session_id) {
            if let Ok(mut slot) = runtime.stats.lock() {
                if stats.is_some() {
                    *slot = stats.clone();
                }
            }
        }
    }
    let _ = app.emit(
        EVENT_SESSION_STATS,
        SessionStatsEvent {
            session_id: session_id.to_string(),
            stats,
            error,
        },
    );
}

pub fn emit_transfer(app: &AppHandle, event: TransferEvent) {
    let _ = app.emit(EVENT_TRANSFER, event);
}

fn strip_ansi(input: &str) -> String {
    let mut output = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(character) = chars.next() {
        if character == '\u{1b}' {
            match chars.peek().copied() {
                Some('[') => {
                    chars.next();
                    for next in chars.by_ref() {
                        if ('\u{40}'..='\u{7e}').contains(&next) {
                            break;
                        }
                    }
                }
                Some(']') | Some('P') | Some('^') | Some('_') => {
                    chars.next();
                    while let Some(next) = chars.next() {
                        if next == '\u{7}' {
                            break;
                        }
                        if next == '\u{1b}' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                _ => {
                    chars.next();
                }
            }
        } else if character == '\r' {
            if chars.peek() != Some(&'\n') {
                output.push('\n');
            }
        } else if character == '\n' || character == '\t' || !character.is_control() {
            output.push(character);
        }
    }
    output
}

#[cfg(test)]
mod tests {
    use super::{strip_ansi, TransferControl};
    use std::time::Duration;

    #[test]
    fn strips_terminal_control_codes_for_ai_and_copy() {
        assert_eq!(
            strip_ansi("\u{1b}[31mred\u{1b}[0m plain\r\nnext"),
            "red plain\nnext"
        );
        assert_eq!(strip_ansi("\u{1b}]0;title\u{7}hello"), "hello");
    }

    #[tokio::test]
    async fn transfer_control_pauses_and_cancels() {
        let control = TransferControl::default();
        control.checkpoint().await.unwrap();
        control.set_paused(true);
        let paused = tokio::spawn({
            let control = std::sync::Arc::new(control);
            let control_for_task = control.clone();
            async move {
                let result = control_for_task.checkpoint().await;
                (control, result)
            }
        });
        tokio::time::sleep(Duration::from_millis(40)).await;
        assert!(!paused.is_finished());
        paused.abort();
        let control = TransferControl::default();
        control.set_paused(true);
        let resumed = tokio::time::timeout(Duration::from_secs(1), async {
            let waiter = control.checkpoint();
            tokio::pin!(waiter);
            let mut ready = false;
            while !ready {
                ready = tokio::select! {
                    result = &mut waiter => {
                        result.unwrap();
                        true
                    }
                    _ = tokio::time::sleep(Duration::from_millis(20)) => {
                        control.set_paused(false);
                        false
                    }
                };
            }
        })
        .await;
        assert!(resumed.is_ok());
        control.cancel();
        let cancelled = control.checkpoint().await.unwrap_err();
        assert_eq!(cancelled.code, "TRANSFER_CANCELLED");
    }
}
