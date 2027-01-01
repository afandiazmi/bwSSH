use crate::error::{AppError, AppResult};
use crate::models::{Profile, SessionInput};
use crate::state::{emit_data, emit_status};
use std::time::Duration;
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::mpsc;

const IAC: u8 = 255;
const DONT: u8 = 254;
const DO: u8 = 253;
const WONT: u8 = 252;
const WILL: u8 = 251;
const SB: u8 = 250;
const SE: u8 = 240;

const OPT_BINARY: u8 = 0;
const OPT_ECHO: u8 = 1;
const OPT_SUPPRESS_GO_AHEAD: u8 = 3;
const OPT_TERMINAL_TYPE: u8 = 24;
const OPT_NAWS: u8 = 31;

pub struct TelnetContext {
    pub app: AppHandle,
    pub session_id: String,
    pub profile: Profile,
    pub cols: u16,
    pub rows: u16,
}

pub async fn run(
    context: TelnetContext,
    mut input_rx: mpsc::Receiver<SessionInput>,
) -> AppResult<()> {
    let TelnetContext {
        app,
        session_id,
        profile,
        cols,
        rows,
    } = context;
    emit_status(&app, &session_id, "connecting");
    let host = profile
        .host
        .clone()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::validation("Enter a hostname or IP address."))?;
    let port = profile.port.unwrap_or(23);
    let stream = tokio::time::timeout(
        Duration::from_secs(20),
        TcpStream::connect((host.as_str(), port)),
    )
    .await
    .map_err(|_| {
        AppError::new(
            "CONNECT_TIMEOUT",
            format!("Timed out reaching {host}:{port}."),
        )
    })?
    .map_err(|e| {
        AppError::new(
            "CONNECT_FAILED",
            format!("Could not connect to {host}:{port}: {e}"),
        )
    })?;
    stream
        .set_nodelay(true)
        .map_err(|e| AppError::new("CONNECT_FAILED", e.to_string()))?;
    let (mut reader, mut writer) = stream.into_split();
    emit_status(&app, &session_id, "connected");

    let mut parser = TelnetParser::new(cols, rows);
    let mut buffer = vec![0u8; 16 * 1024];
    let mut closed_by_user = false;

    loop {
        tokio::select! {
            read = reader.read(&mut buffer) => {
                match read {
                    Ok(0) | Err(_) => break,
                    Ok(count) => {
                        let parsed = parser.feed(&buffer[..count]);
                        if !parsed.data.is_empty() {
                            emit_data(&app, &session_id, &parsed.data);
                        }
                        if !parsed.reply.is_empty() {
                            if writer.write_all(&parsed.reply).await.is_err() {
                                break;
                            }
                            let _ = writer.flush().await;
                        }
                    }
                }
            }
            input = input_rx.recv() => {
                match input {
                    None | Some(SessionInput::Close) => {
                        closed_by_user = true;
                        let _ = writer.shutdown().await;
                        break;
                    }
                    Some(SessionInput::Data(bytes)) => {
                        if writer.write_all(&bytes).await.is_err() {
                            break;
                        }
                        let _ = writer.flush().await;
                    }
                    Some(SessionInput::Resize { cols, rows }) => {
                        let frame = parser.naws(cols, rows);
                        if writer.write_all(&frame).await.is_err() {
                            break;
                        }
                        let _ = writer.flush().await;
                    }
                }
            }
        }
    }

    if closed_by_user {
        emit_status(&app, &session_id, "closed");
    } else {
        emit_status(&app, &session_id, "disconnected");
    }
    Ok(())
}

struct Parsed {
    data: Vec<u8>,
    reply: Vec<u8>,
}

#[derive(Default)]
enum ParseState {
    #[default]
    Data,
    Iac,
    Negotiation(u8),
    SubOption,
    SubNegotiation(u8, Vec<u8>),
    SubNegotiationIac(u8, Vec<u8>),
}

struct TelnetParser {
    state: ParseState,
    cols: u16,
    rows: u16,
}

impl TelnetParser {
    fn new(cols: u16, rows: u16) -> Self {
        Self {
            state: ParseState::Data,
            cols,
            rows,
        }
    }

    fn feed(&mut self, input: &[u8]) -> Parsed {
        let mut parsed = Parsed {
            data: Vec::with_capacity(input.len()),
            reply: Vec::new(),
        };
        for &byte in input {
            let current = std::mem::take(&mut self.state);
            self.state = match current {
                ParseState::Data => {
                    if byte == IAC {
                        ParseState::Iac
                    } else {
                        parsed.data.push(byte);
                        ParseState::Data
                    }
                }
                ParseState::Iac => match byte {
                    IAC => {
                        parsed.data.push(IAC);
                        ParseState::Data
                    }
                    DO | DONT | WILL | WONT => ParseState::Negotiation(byte),
                    SB => ParseState::SubOption,
                    _ => ParseState::Data,
                },
                ParseState::Negotiation(verb) => {
                    match verb {
                        DO => {
                            if supports_local(byte) {
                                reply(&mut parsed.reply, WILL, byte);
                            } else {
                                reply(&mut parsed.reply, WONT, byte);
                            }
                            if byte == OPT_NAWS {
                                let frame = self.naws(self.cols, self.rows);
                                parsed.reply.extend_from_slice(&frame);
                            }
                        }
                        WILL => {
                            if supports_remote(byte) {
                                reply(&mut parsed.reply, DO, byte);
                            } else {
                                reply(&mut parsed.reply, DONT, byte);
                            }
                        }
                        DONT => {}
                        WONT => {}
                        _ => {}
                    }
                    ParseState::Data
                }
                ParseState::SubOption => ParseState::SubNegotiation(byte, Vec::new()),
                ParseState::SubNegotiation(option, mut buffer) => {
                    if byte == IAC {
                        ParseState::SubNegotiationIac(option, buffer)
                    } else {
                        buffer.push(byte);
                        ParseState::SubNegotiation(option, buffer)
                    }
                }
                ParseState::SubNegotiationIac(option, buffer) => {
                    if byte == SE {
                        if option == OPT_TERMINAL_TYPE && buffer.first().copied() == Some(1) {
                            let name = b"xterm-256color";
                            parsed
                                .reply
                                .extend_from_slice(&[IAC, SB, OPT_TERMINAL_TYPE, 0]);
                            parsed.reply.extend_from_slice(name);
                            parsed.reply.extend_from_slice(&[IAC, SE]);
                        }
                        ParseState::Data
                    } else if byte == IAC {
                        let mut buffer = buffer;
                        buffer.push(IAC);
                        ParseState::SubNegotiation(option, buffer)
                    } else {
                        ParseState::Data
                    }
                }
            };
        }
        parsed
    }

    fn naws(&mut self, cols: u16, rows: u16) -> Vec<u8> {
        self.cols = cols;
        self.rows = rows;
        vec![
            IAC,
            SB,
            OPT_NAWS,
            (cols >> 8) as u8,
            (cols & 0xff) as u8,
            (rows >> 8) as u8,
            (rows & 0xff) as u8,
            IAC,
            SE,
        ]
    }
}

fn reply(buffer: &mut Vec<u8>, verb: u8, option: u8) {
    buffer.extend_from_slice(&[IAC, verb, option]);
}

fn supports_local(option: u8) -> bool {
    matches!(
        option,
        OPT_BINARY | OPT_SUPPRESS_GO_AHEAD | OPT_TERMINAL_TYPE | OPT_NAWS
    )
}

fn supports_remote(option: u8) -> bool {
    matches!(option, OPT_BINARY | OPT_ECHO | OPT_SUPPRESS_GO_AHEAD)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_negotiation_and_replies_to_echo() {
        let mut parser = TelnetParser::new(100, 30);
        let parsed = parser.feed(&[IAC, WILL, OPT_ECHO, b'h', b'e', b'l', b'l', b'o']);
        assert_eq!(parsed.data, b"hello");
        assert_eq!(parsed.reply, vec![IAC, DO, OPT_ECHO]);
    }

    #[test]
    fn refuses_unknown_option() {
        let mut parser = TelnetParser::new(100, 30);
        let parsed = parser.feed(&[IAC, DO, 99, b'o', b'k']);
        assert_eq!(parsed.data, b"ok");
        assert_eq!(parsed.reply, vec![IAC, WONT, 99]);
    }

    #[test]
    fn sends_naws_frame_with_big_endian_dimensions() {
        let mut parser = TelnetParser::new(80, 24);
        let parsed = parser.feed(&[IAC, DO, OPT_NAWS]);
        assert_eq!(
            parsed.reply,
            vec![IAC, WILL, OPT_NAWS, IAC, SB, OPT_NAWS, 0, 80, 0, 24, IAC, SE]
        );
    }

    #[test]
    fn answers_terminal_type_request() {
        let mut parser = TelnetParser::new(80, 24);
        let parsed = parser.feed(&[IAC, SB, OPT_TERMINAL_TYPE, 1, IAC, SE]);
        assert!(parsed.reply.starts_with(&[IAC, SB, OPT_TERMINAL_TYPE, 0]));
        assert!(parsed.reply.ends_with(&[IAC, SE]));
        assert!(parsed.data.is_empty());
    }
}
