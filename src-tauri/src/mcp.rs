use crate::error::{AppError, AppResult};
use crate::models::{McpStatus, McpToolInfo, SessionInput};
use crate::secrets;
use crate::sftp::SftpCommand;
use crate::state::{AppStateInner, SessionRuntime};
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Value};
use std::sync::Arc;
use tokio::sync::oneshot;
use uuid::Uuid;

pub struct McpRuntime {
    pub port: u16,
    pub token: String,
    pub allow_control: bool,
    pub task: tokio::task::JoinHandle<()>,
}

#[derive(Clone)]
struct McpContext {
    state: Arc<AppStateInner>,
    token: String,
    allow_control: bool,
}

pub async fn start(
    state: Arc<AppStateInner>,
    port: u16,
    token: String,
    allow_control: bool,
) -> AppResult<McpRuntime> {
    if port < 1024 {
        return Err(AppError::validation(
            "Choose a local port between 1024 and 65535.",
        ));
    }
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|error| {
            AppError::new(
                "MCP_BIND_FAILED",
                format!("Could not listen on 127.0.0.1:{port}: {error}"),
            )
        })?;
    let context = Arc::new(McpContext {
        state,
        token: token.clone(),
        allow_control,
    });
    let router = Router::new()
        .route("/mcp", post(handle_mcp))
        .route("/health", get(health))
        .with_state(context);
    let task = tokio::spawn(async move {
        if let Err(error) = axum::serve(listener, router).await {
            eprintln!("bwSSH MCP server stopped: {error}");
        }
    });
    Ok(McpRuntime {
        port,
        token,
        allow_control,
        task,
    })
}

pub fn status(running: Option<&McpRuntime>) -> McpStatus {
    match running {
        Some(runtime) => McpStatus {
            running: true,
            port: runtime.port,
            token: Some(runtime.token.clone()),
            allow_control: runtime.allow_control,
            tools: tool_infos(runtime.allow_control),
            client_config: Some(client_config(runtime.port, &runtime.token)),
        },
        None => McpStatus {
            running: false,
            port: 8765,
            token: None,
            allow_control: false,
            tools: tool_infos(false),
            client_config: None,
        },
    }
}

pub fn ensure_token() -> AppResult<String> {
    if let Some(token) = secrets::get("system", "mcp-token")? {
        if token.len() >= 32 {
            return Ok(token);
        }
    }
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    secrets::set("system", "mcp-token", &token)?;
    Ok(token)
}

pub fn regenerate_token() -> AppResult<String> {
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    secrets::set("system", "mcp-token", &token)?;
    Ok(token)
}

pub fn tool_infos(allow_control: bool) -> Vec<McpToolInfo> {
    let mut tools = vec![
        info(
            "bwssh_list_connections",
            "List saved bwSSH connection profiles (never includes passwords or keys).",
            false,
        ),
        info(
            "bwssh_list_sessions",
            "List open bwSSH sessions with protocol, host, status and remote stats.",
            false,
        ),
        info(
            "bwssh_read_terminal",
            "Read the latest terminal output of an open session, with ANSI codes removed.",
            false,
        ),
        info(
            "bwssh_remote_stats",
            "Read the latest CPU, RAM, disk, network, uptime and user stats for a session.",
            false,
        ),
        info(
            "bwssh_list_remote_files",
            "List files and folders over the session's SFTP channel.",
            false,
        ),
        info(
            "bwssh_read_remote_file",
            "Read a UTF-8 text file over SFTP for analysis.",
            false,
        ),
    ];
    if allow_control {
        tools.push(info(
            "bwssh_send_terminal",
            "Send text or a command to an open terminal. This can change the remote machine.",
            true,
        ));
        tools.push(info(
            "bwssh_write_remote_file",
            "Write a UTF-8 text file over SFTP. This can change the remote machine.",
            true,
        ));
    }
    tools
}

fn info(name: &str, description: &str, control: bool) -> McpToolInfo {
    McpToolInfo {
        name: name.into(),
        description: description.into(),
        control,
    }
}

fn client_config(port: u16, token: &str) -> String {
    serde_json::to_string_pretty(&json!({
        "mcpServers": {
            "bwssh": {
                "command": "npx",
                "args": [
                    "-y",
                    "mcp-remote",
                    format!("http://127.0.0.1:{port}/mcp"),
                    "--header",
                    format!("Authorization: Bearer {token}")
                ]
            }
        }
    }))
    .unwrap_or_default()
}

async fn health() -> &'static str {
    "bwSSH MCP bridge is running"
}

async fn handle_mcp(
    State(context): State<Arc<McpContext>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !authorized(&headers, &context.token) {
        return (
            StatusCode::UNAUTHORIZED,
            [(header::CONTENT_TYPE, "application/json")],
            json!({
                "jsonrpc": "2.0",
                "error": { "code": -32001, "message": "Invalid bwSSH access token" },
                "id": null
            })
            .to_string(),
        )
            .into_response();
    }

    let request: Value = match serde_json::from_slice(&body) {
        Ok(value) => value,
        Err(error) => return rpc_error(Value::Null, -32700, &format!("Invalid JSON: {error}")),
    };
    let id = request.get("id").cloned().unwrap_or(Value::Null);
    let method = request
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let params = request.get("params").cloned().unwrap_or_else(|| json!({}));

    match method {
        "initialize" => {
            let requested = params
                .get("protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or("2025-06-18");
            let version = if requested.starts_with("2024-") || requested.starts_with("2025-") {
                requested
            } else {
                "2025-06-18"
            };
            rpc_result(
                id,
                json!({
                    "protocolVersion": version,
                    "capabilities": {
                        "tools": { "listChanged": false }
                    },
                    "serverInfo": {
                        "name": "bwSSH",
                        "version": env!("CARGO_PKG_VERSION")
                    },
                    "instructions": "bwSSH exposes read tools for open terminal sessions, and optional control tools only when the user enables control. Call bwssh_list_sessions first. Never expose credentials."
                }),
            )
        }
        "ping" => rpc_result(id, json!({})),
        "tools/list" => rpc_result(
            id,
            json!({
                "tools": tool_definitions(context.allow_control)
            }),
        ),
        "tools/call" => {
            let name = params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let arguments = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            match call_tool(&context, &name, &arguments).await {
                Ok(text) => rpc_result(
                    id,
                    json!({
                        "content": [{"type": "text", "text": text}],
                        "isError": false
                    }),
                ),
                Err(message) => rpc_result(
                    id,
                    json!({
                        "content": [{"type": "text", "text": message}],
                        "isError": true
                    }),
                ),
            }
        }
        "notifications/initialized" | "notifications/cancelled" => {
            StatusCode::ACCEPTED.into_response()
        }
        _ if id.is_null() => StatusCode::ACCEPTED.into_response(),
        _ => rpc_error(id, -32601, &format!("Method not found: {method}")),
    }
}

fn authorized(headers: &HeaderMap, token: &str) -> bool {
    let expected = format!("Bearer {token}");
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value == expected)
}

fn rpc_result(id: Value, result: Value) -> Response {
    json_response(json!({"jsonrpc": "2.0", "id": id, "result": result}))
}

fn rpc_error(id: Value, code: i64, message: &str) -> Response {
    json_response(json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {"code": code, "message": message}
    }))
}

fn json_response(value: Value) -> Response {
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/json")],
        value.to_string(),
    )
        .into_response()
}

fn tool_definitions(allow_control: bool) -> Vec<Value> {
    let session_id = json!({
        "type": "string",
        "description": "Session id returned by bwssh_list_sessions"
    });
    let mut tools = vec![
        json!({
            "name": "bwssh_list_connections",
            "description": "List saved bwSSH connection profiles. Secrets are never returned.",
            "inputSchema": {"type": "object", "properties": {}, "additionalProperties": false}
        }),
        json!({
            "name": "bwssh_list_sessions",
            "description": "List open sessions with status, endpoint and monitoring data.",
            "inputSchema": {"type": "object", "properties": {}, "additionalProperties": false}
        }),
        json!({
            "name": "bwssh_read_terminal",
            "description": "Read recent terminal output. ANSI escapes are removed. This is read-only.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sessionId": session_id,
                    "maxBytes": {"type": "integer", "minimum": 512, "maximum": 200000}
                },
                "required": ["sessionId"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "bwssh_remote_stats",
            "description": "Read current CPU, memory, disk, network, uptime and user stats.",
            "inputSchema": {
                "type": "object",
                "properties": {"sessionId": session_id},
                "required": ["sessionId"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "bwssh_list_remote_files",
            "description": "List a remote folder over SFTP.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sessionId": session_id,
                    "path": {"type": "string", "description": "Absolute remote path; defaults to the login folder"}
                },
                "required": ["sessionId"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "bwssh_read_remote_file",
            "description": "Read a UTF-8 text file over SFTP. Binary files and files over 512 KB are rejected.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sessionId": session_id,
                    "path": {"type": "string", "description": "Absolute remote path"}
                },
                "required": ["sessionId", "path"],
                "additionalProperties": false
            }
        }),
    ];
    if allow_control {
        tools.push(json!({
            "name": "bwssh_send_terminal",
            "description": "Send text to a terminal. This is an active control tool and can run commands.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sessionId": session_id,
                    "text": {"type": "string", "description": "Text to send"},
                    "enter": {"type": "boolean", "description": "Append Enter (default true)"}
                },
                "required": ["sessionId", "text"],
                "additionalProperties": false
            }
        }));
        tools.push(json!({
            "name": "bwssh_write_remote_file",
            "description": "Write a UTF-8 text file over SFTP. This is an active control tool.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sessionId": session_id,
                    "path": {"type": "string", "description": "Absolute remote path"},
                    "content": {"type": "string"},
                    "expectedModified": {"type": ["integer", "null"], "description": "Modified timestamp from a previous read, for optimistic concurrency"}
                },
                "required": ["sessionId", "path", "content"],
                "additionalProperties": false
            }
        }));
    }
    tools
}

async fn call_tool(context: &McpContext, name: &str, arguments: &Value) -> Result<String, String> {
    match name {
        "bwssh_list_connections" => list_connections(&context.state),
        "bwssh_list_sessions" => list_sessions(&context.state),
        "bwssh_read_terminal" => {
            let session_id = required_string(arguments, "sessionId")?;
            let max_bytes = optional_u64(arguments, "maxBytes").unwrap_or(32_000) as usize;
            read_terminal(&context.state, &session_id, max_bytes.clamp(512, 200_000))
        }
        "bwssh_remote_stats" => {
            let session_id = required_string(arguments, "sessionId")?;
            remote_stats(&context.state, &session_id)
        }
        "bwssh_list_remote_files" => {
            let session_id = required_string(arguments, "sessionId")?;
            let path = arguments.get("path").and_then(Value::as_str).map(str::to_string);
            list_remote_files(&context.state, &session_id, path).await
        }
        "bwssh_read_remote_file" => {
            let session_id = required_string(arguments, "sessionId")?;
            let path = required_string(arguments, "path")?;
            read_remote_file(&context.state, &session_id, &path).await
        }
        "bwssh_send_terminal" if context.allow_control => {
            let session_id = required_string(arguments, "sessionId")?;
            let text = required_string(arguments, "text")?;
            let enter = arguments
                .get("enter")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            send_terminal(&context.state, &session_id, &text, enter).await
        }
        "bwssh_write_remote_file" if context.allow_control => {
            let session_id = required_string(arguments, "sessionId")?;
            let path = required_string(arguments, "path")?;
            let content = required_string(arguments, "content")?;
            let expected = arguments
                .get("expectedModified")
                .and_then(Value::as_i64);
            write_remote_file(&context.state, &session_id, &path, content, expected).await
        }
        _ => Err(format!(
            "Tool {name} is not enabled. Turn on terminal control in bwSSH Settings → AI Access if you trust this client."
        )),
    }
}

fn runtime(state: &Arc<AppStateInner>, session_id: &str) -> Result<Arc<SessionRuntime>, String> {
    state
        .session(session_id)
        .ok_or_else(|| "No open bwSSH session has that id.".to_string())
}

fn session_status(runtime: &SessionRuntime) -> String {
    runtime
        .status
        .lock()
        .map(|status| status.clone())
        .unwrap_or_else(|_| "unknown".into())
}

fn capabilities(protocol: &str) -> Value {
    json!({
        "terminal": matches!(protocol, "ssh" | "telnet" | "serial" | "local" | "wsl"),
        "files": matches!(protocol, "ssh" | "sftp"),
        "secure": matches!(protocol, "ssh" | "sftp" | "rdp"),
        "external": matches!(protocol, "rdp" | "vnc" | "browser" | "file")
    })
}

fn list_connections(state: &Arc<AppStateInner>) -> Result<String, String> {
    let profiles = state.db.list_profiles().map_err(|error| error.message)?;
    let values: Vec<Value> = profiles
        .into_iter()
        .map(|profile| {
            json!({
                "name": profile.name,
                "protocol": profile.protocol,
                "host": profile.host,
                "port": profile.port,
                "username": profile.username,
                "folder": profile.folder,
                "hasPassword": profile.has_password,
                "lastUsedAt": profile.last_used_at
            })
        })
        .collect();
    serde_json::to_string_pretty(&values).map_err(|error| error.to_string())
}

fn list_sessions(state: &Arc<AppStateInner>) -> Result<String, String> {
    let sessions: Vec<Value> = state
        .sessions()
        .into_iter()
        .map(|(id, runtime)| {
            let stats = runtime
                .stats
                .lock()
                .ok()
                .and_then(|value| value.clone())
                .and_then(|value| serde_json::to_value(value).ok());
            json!({
                "sessionId": id,
                "title": runtime.profile.name,
                "protocol": runtime.profile.protocol,
                "host": runtime.profile.host,
                "username": runtime.profile.username,
                "status": session_status(&runtime),
                "capabilities": capabilities(&runtime.profile.protocol),
                "stats": stats
            })
        })
        .collect();
    serde_json::to_string_pretty(&sessions).map_err(|error| error.to_string())
}

fn read_terminal(
    state: &Arc<AppStateInner>,
    session_id: &str,
    max_bytes: usize,
) -> Result<String, String> {
    let runtime = runtime(state, session_id)?;
    if !matches!(
        runtime.profile.protocol.as_str(),
        "ssh" | "telnet" | "serial" | "local" | "wsl"
    ) {
        return Err("This session has no terminal.".into());
    }
    let output = runtime.read_output(max_bytes);
    if output.trim().is_empty() {
        Ok("[No terminal output captured yet.]".into())
    } else {
        Ok(output)
    }
}

fn remote_stats(state: &Arc<AppStateInner>, session_id: &str) -> Result<String, String> {
    let runtime = runtime(state, session_id)?;
    let stats = runtime.stats.lock().ok().and_then(|value| value.clone());
    match stats {
        Some(stats) => serde_json::to_string_pretty(&stats).map_err(|error| error.to_string()),
        None => Err("No remote monitoring data is available yet for this session.".into()),
    }
}

async fn send_terminal(
    state: &Arc<AppStateInner>,
    session_id: &str,
    text: &str,
    enter: bool,
) -> Result<String, String> {
    if text.len() > 16 * 1024 {
        return Err("Terminal input is limited to 16 KB per call.".into());
    }
    let runtime = runtime(state, session_id)?;
    let sender = runtime
        .input_tx
        .clone()
        .ok_or_else(|| "This session does not accept input.".to_string())?;
    let mut bytes = text.as_bytes().to_vec();
    if enter {
        bytes.push(b'\r');
    }
    sender
        .send(SessionInput::Data(bytes))
        .await
        .map_err(|_| "The session has closed.".to_string())?;
    Ok("Input sent. Use bwssh_read_terminal to inspect the output.".into())
}

fn sftp_sender(
    state: &Arc<AppStateInner>,
    session_id: &str,
) -> Result<tokio::sync::mpsc::Sender<SftpCommand>, String> {
    let runtime = runtime(state, session_id)?;
    if !matches!(runtime.profile.protocol.as_str(), "ssh" | "sftp") {
        return Err("This session has no SFTP file channel.".into());
    }
    let sender = runtime
        .sftp_tx
        .lock()
        .map_err(|_| "The SFTP channel is busy.".to_string())?
        .clone();
    sender.ok_or_else(|| "The SFTP channel is still starting or unavailable.".to_string())
}

async fn list_remote_files(
    state: &Arc<AppStateInner>,
    session_id: &str,
    path: Option<String>,
) -> Result<String, String> {
    let sender = sftp_sender(state, session_id)?;
    let (response_tx, response_rx) = oneshot::channel();
    sender
        .send(SftpCommand::List {
            path,
            show_hidden: false,
            response: response_tx,
        })
        .await
        .map_err(|_| "The SFTP channel has closed.".to_string())?;
    let listing = response_rx
        .await
        .map_err(|_| "The SFTP channel did not answer.".to_string())?
        .map_err(|error| error.message)?;
    serde_json::to_string_pretty(&json!({
        "path": listing.path,
        "entries": listing.entries.iter().map(|entry| json!({
            "name": entry.name,
            "path": entry.path,
            "kind": entry.kind,
            "size": entry.size,
            "modified": entry.modified
        })).collect::<Vec<_>>()
    }))
    .map_err(|error| error.to_string())
}

async fn read_remote_file(
    state: &Arc<AppStateInner>,
    session_id: &str,
    path: &str,
) -> Result<String, String> {
    let sender = sftp_sender(state, session_id)?;
    let (response_tx, response_rx) = oneshot::channel();
    sender
        .send(SftpCommand::ReadFile {
            path: path.into(),
            max_bytes: 512 * 1024,
            response: response_tx,
        })
        .await
        .map_err(|_| "The SFTP channel has closed.".to_string())?;
    let file = response_rx
        .await
        .map_err(|_| "The SFTP channel did not answer.".to_string())?
        .map_err(|error| error.message)?;
    serde_json::to_string_pretty(&json!({
        "path": file.path,
        "size": file.size,
        "modified": file.modified,
        "content": file.content
    }))
    .map_err(|error| error.to_string())
}

async fn write_remote_file(
    state: &Arc<AppStateInner>,
    session_id: &str,
    path: &str,
    content: String,
    expected_modified: Option<i64>,
) -> Result<String, String> {
    if content.len() > 1024 * 1024 {
        return Err("MCP file writes are limited to 1 MB per call.".into());
    }
    let sender = sftp_sender(state, session_id)?;
    let (response_tx, response_rx) = oneshot::channel();
    sender
        .send(SftpCommand::WriteFile {
            path: path.into(),
            content,
            expected_modified,
            response: response_tx,
        })
        .await
        .map_err(|_| "The SFTP channel has closed.".to_string())?;
    let result = response_rx
        .await
        .map_err(|_| "The SFTP channel did not answer.".to_string())?
        .map_err(|error| error.message)?;
    serde_json::to_string_pretty(&json!({
        "path": result.path,
        "size": result.size,
        "modified": result.modified,
        "saved": true
    }))
    .map_err(|error| error.to_string())
}

fn required_string(arguments: &Value, key: &str) -> Result<String, String> {
    arguments
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| format!("Missing required argument: {key}"))
}

fn optional_u64(arguments: &Value, key: &str) -> Option<u64> {
    arguments.get(key).and_then(Value::as_u64)
}
