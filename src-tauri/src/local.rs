use crate::error::{AppError, AppResult};
use crate::models::{Profile, SessionInput};
use crate::state::{emit_data, emit_status};
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use std::io::{Read, Write};
use std::path::Path;
use tauri::AppHandle;
use tokio::sync::mpsc;

pub struct LocalContext {
    pub app: AppHandle,
    pub session_id: String,
    pub profile: Profile,
    pub cols: u16,
    pub rows: u16,
}

pub async fn run(
    context: LocalContext,
    mut input_rx: mpsc::Receiver<SessionInput>,
) -> AppResult<()> {
    let LocalContext {
        app,
        session_id,
        profile,
        cols,
        rows,
    } = context;
    emit_status(&app, &session_id, "connecting");

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(2),
            cols: cols.max(10),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| AppError::new("PTY_FAILED", format!("Could not create a terminal: {e}")))?;

    let mut command = build_command(&profile)?;
    if let Some(working_dir) = profile
        .options
        .working_dir
        .as_ref()
        .filter(|v| !v.trim().is_empty())
    {
        if Path::new(working_dir).exists() {
            command.cwd(working_dir);
        }
    }
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    command.env("TERM_PROGRAM", "bwSSH");

    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|e| AppError::new("SHELL_FAILED", format!("Could not start the shell: {e}")))?;
    drop(pair.slave);

    let master = pair.master;
    let mut reader = master
        .try_clone_reader()
        .map_err(|e| AppError::new("PTY_FAILED", format!("Could not read the terminal: {e}")))?;
    let mut writer = master.take_writer().map_err(|e| {
        AppError::new(
            "PTY_FAILED",
            format!("Could not write to the terminal: {e}"),
        )
    })?;

    let (output_tx, mut output_rx) = mpsc::channel::<Vec<u8>>(64);
    std::thread::spawn(move || {
        let mut buffer = [0u8; 16 * 1024];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(read) => {
                    if output_tx.blocking_send(buffer[..read].to_vec()).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    });

    emit_status(&app, &session_id, "connected");

    if let Some(command) = profile
        .options
        .startup_command
        .as_ref()
        .map(|v| v.trim())
        .filter(|v| !v.is_empty())
    {
        let _ = writer.write_all(format!("{command}\r").as_bytes());
        let _ = writer.flush();
    }

    let mut closed_by_user = false;
    loop {
        tokio::select! {
            output = output_rx.recv() => {
                match output {
                    Some(bytes) => emit_data(&app, &session_id, &bytes),
                    None => break,
                }
            }
            input = input_rx.recv() => {
                match input {
                    None | Some(SessionInput::Close) => {
                        closed_by_user = true;
                        let _ = child.kill();
                        break;
                    }
                    Some(SessionInput::Data(bytes)) => {
                        if writer.write_all(&bytes).and_then(|_| writer.flush()).is_err() {
                            break;
                        }
                    }
                    Some(SessionInput::Resize { cols, rows }) => {
                        let _ = master.resize(PtySize {
                            rows: rows.max(2),
                            cols: cols.max(10),
                            pixel_width: 0,
                            pixel_height: 0,
                        });
                    }
                }
            }
        }
    }

    drop(writer);
    drop(master);
    let _ = child.kill();
    if closed_by_user {
        emit_status(&app, &session_id, "closed");
    } else {
        emit_status(&app, &session_id, "disconnected");
    }
    Ok(())
}

fn build_command(profile: &Profile) -> AppResult<CommandBuilder> {
    if profile.protocol == "wsl" {
        let mut command = CommandBuilder::new("wsl.exe");
        if let Some(distro) = profile
            .options
            .wsl_distro
            .as_ref()
            .map(|v| v.trim())
            .filter(|v| !v.is_empty())
        {
            command.arg("-d");
            command.arg(distro);
        }
        return Ok(command);
    }

    let shell = profile
        .options
        .shell
        .as_ref()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(default_shell);
    let command = CommandBuilder::new(shell);
    Ok(command)
}

fn default_shell() -> String {
    #[cfg(windows)]
    {
        if let Ok(path) = which::which("pwsh.exe") {
            return path.to_string_lossy().to_string();
        }
        let powershell = std::env::var("SystemRoot")
            .map(|root| format!("{root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"))
            .unwrap_or_else(|_| "powershell.exe".into());
        if Path::new(&powershell).exists() {
            return powershell;
        }
        std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into())
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into())
    }
}
