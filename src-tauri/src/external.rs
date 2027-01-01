use crate::error::{AppError, AppResult};
use crate::models::{Profile, SessionStateEvent};
use crate::state::{emit_state, emit_status};
use std::path::Path;
use std::process::Command;
use tauri::AppHandle;

pub fn launch(app: &AppHandle, session_id: &str, profile: &Profile) -> AppResult<()> {
    emit_status(app, session_id, "connecting");
    match profile.protocol.as_str() {
        "rdp" => launch_rdp(app, session_id, profile),
        "vnc" => launch_vnc(app, session_id, profile),
        "browser" => launch_browser(app, session_id, profile),
        "file" => launch_folder(app, session_id, profile),
        other => Err(AppError::new(
            "PROTOCOL_NOT_READY",
            format!(
                "{} sessions are not available in this build yet. SSH, SFTP, Telnet, serial, WSL and local shells are fully native.",
                display_protocol(other)
            ),
        )),
    }?;
    Ok(())
}

fn launch_rdp(app: &AppHandle, session_id: &str, profile: &Profile) -> AppResult<()> {
    let host = profile
        .host
        .clone()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::validation("Enter a Remote Desktop host."))?;
    let port = profile.port.unwrap_or(3389);
    let host = safe_rdp_value(&host);
    let address = if port == 3389 {
        host
    } else {
        format!("{host}:{port}")
    };

    let mut contents = format!(
        "full address:s:{address}\r\nprompt for credentials:i:1\r\nauthentication level:i:2\r\nredirectclipboard:i:1\r\nscreen mode id:i:2\r\naudiomode:i:0\r\n"
    );
    if let Some(username) = profile
        .username
        .as_ref()
        .filter(|value| !value.trim().is_empty())
    {
        contents.push_str(&format!("username:s:{}\r\n", safe_rdp_value(username)));
    }
    if let Some(domain) = profile
        .options
        .rdp_domain
        .as_ref()
        .filter(|value| !value.trim().is_empty())
    {
        contents.push_str(&format!("domain:s:{}\r\n", safe_rdp_value(domain)));
    }

    let folder = dirs::data_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("bwSSH")
        .join("rdp");
    std::fs::create_dir_all(&folder).map_err(|e| {
        AppError::new(
            "RDP_FAILED",
            format!("Could not prepare Remote Desktop: {e}"),
        )
    })?;
    let file = folder.join(format!("{session_id}.rdp"));
    std::fs::write(&file, contents).map_err(|e| {
        AppError::new(
            "RDP_FAILED",
            format!("Could not prepare Remote Desktop: {e}"),
        )
    })?;

    spawn_rdp_client(&file, &address, profile.username.as_deref()).map_err(|e| {
        AppError::new(
            "RDP_FAILED",
            format!("Could not start a Remote Desktop client: {e}"),
        )
    })?;
    emit_external(
        app,
        session_id,
        &format!("Remote Desktop opened for {address}"),
        "Microsoft Remote Desktop is managing this session in a separate window.",
    );
    Ok(())
}

fn launch_vnc(app: &AppHandle, session_id: &str, profile: &Profile) -> AppResult<()> {
    let host = profile
        .host
        .clone()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::validation("Enter a VNC host."))?;
    let port = profile
        .options
        .vnc_display
        .map(|display| 5900 + display)
        .or(profile.port)
        .unwrap_or(5900);
    let viewer = find_vnc_viewer().ok_or_else(|| {
        AppError::new(
            "VNC_VIEWER_MISSING",
            "No VNC viewer was found. Install TigerVNC or RealVNC, then try again.",
        )
    })?;
    spawn_detached(Command::new(viewer).arg(format!("{host}::{port}")))
        .map_err(|e| AppError::new("VNC_FAILED", format!("Could not start the VNC viewer: {e}")))?;
    emit_external(
        app,
        session_id,
        &format!("VNC opened for {host}:{port}"),
        "The installed VNC viewer is managing this session in a separate window.",
    );
    Ok(())
}

fn launch_browser(app: &AppHandle, session_id: &str, profile: &Profile) -> AppResult<()> {
    let raw = profile
        .options
        .browser_url
        .clone()
        .or_else(|| profile.host.clone())
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::validation("Enter a web address."))?;
    let url = if raw.starts_with("http://") || raw.starts_with("https://") {
        raw
    } else {
        format!("https://{raw}")
    };
    open_external(&url)
        .map_err(|e| AppError::new("BROWSER_FAILED", format!("Could not open the browser: {e}")))?;
    emit_external(
        app,
        session_id,
        &format!("Opened {url}"),
        "This site is open in your default browser.",
    );
    Ok(())
}

fn launch_folder(app: &AppHandle, session_id: &str, profile: &Profile) -> AppResult<()> {
    let path = profile
        .options
        .local_path
        .clone()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| {
            dirs::home_dir()
                .unwrap_or_else(std::env::temp_dir)
                .to_string_lossy()
                .to_string()
        });
    if !Path::new(&path).exists() {
        return Err(AppError::new(
            "PATH_NOT_FOUND",
            format!("The folder does not exist: {path}"),
        ));
    }
    open_path(&path)
        .map_err(|e| AppError::new("FILE_FAILED", format!("Could not open the folder: {e}")))?;
    emit_external(app, session_id, "Opened in File Explorer", &path);
    Ok(())
}

fn emit_external(app: &AppHandle, session_id: &str, title: &str, detail: &str) {
    emit_state(
        app,
        SessionStateEvent {
            session_id: session_id.to_string(),
            status: "external".into(),
            message: Some(title.to_string()),
            code: None,
            host_key: None,
            detail: Some(detail.to_string()),
        },
    );
}

fn find_vnc_viewer() -> Option<String> {
    for name in ["vncviewer.exe", "vncviewer"] {
        if let Ok(path) = which::which(name) {
            return Some(path.to_string_lossy().to_string());
        }
    }
    let candidates = [
        r"C:\Program Files\TigerVNC\vncviewer.exe",
        r"C:\Program Files\RealVNC\VNC Viewer\vncviewer.exe",
        r"C:\Program Files (x86)\RealVNC\VNC Viewer\vncviewer.exe",
        r"C:\Program Files\uvnc bvba\UltraVNC\vncviewer.exe",
    ];
    candidates
        .iter()
        .find(|path| Path::new(path).exists())
        .map(|path| path.to_string())
}

fn open_external(target: &str) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        spawn_detached(Command::new("rundll32.exe").args(["url.dll,FileProtocolHandler", target]))
    }
    #[cfg(target_os = "macos")]
    {
        spawn_detached(Command::new("open").arg(target))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        spawn_detached(Command::new("xdg-open").arg(target))
    }
}

fn open_path(path: &str) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        spawn_detached(Command::new("explorer.exe").arg(path))
    }
    #[cfg(target_os = "macos")]
    {
        spawn_detached(Command::new("open").arg(path))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        spawn_detached(Command::new("xdg-open").arg(path))
    }
}

#[cfg(windows)]
fn spawn_rdp_client(file: &Path, _address: &str, _username: Option<&str>) -> std::io::Result<()> {
    spawn_detached(Command::new("mstsc.exe").arg(file))
}

#[cfg(target_os = "macos")]
fn spawn_rdp_client(file: &Path, _address: &str, _username: Option<&str>) -> std::io::Result<()> {
    let target = file.to_string_lossy().to_string();
    let has_windows_app = Command::new("open")
        .args(["-Ra", "Windows App"])
        .status()
        .map(|status| status.success())
        .unwrap_or(false);
    let app = if has_windows_app {
        "Windows App"
    } else {
        "Microsoft Remote Desktop"
    };
    spawn_detached(Command::new("open").args(["-a", app, target.as_str()]))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn spawn_rdp_client(file: &Path, address: &str, username: Option<&str>) -> std::io::Result<()> {
    if which::which("remmina").is_ok() {
        return spawn_detached(Command::new("remmina").arg("-c").arg(file));
    }
    let client = which::which("xfreerdp3")
        .or_else(|_| which::which("xfreerdp"))
        .map_err(|_| {
            std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "install Remmina or FreeRDP (xfreerdp) to open RDP sessions",
            )
        })?;
    let mut command = Command::new(client);
    command.arg(format!("/v:{address}"));
    if let Some(user) = username.filter(|value| !value.trim().is_empty()) {
        command.arg(format!("/u:{user}"));
    }
    spawn_detached(&mut command)
}

fn safe_rdp_value(value: &str) -> String {
    value
        .chars()
        .filter(|character| !matches!(character, '\r' | '\n' | '\0'))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::safe_rdp_value;

    #[test]
    fn strips_rdp_file_injection_characters() {
        assert_eq!(
            safe_rdp_value("BITWISE\r\nfull address:s:evil.example"),
            "BITWISEfull address:s:evil.example"
        );
    }
}

fn spawn_detached(command: &mut Command) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command.spawn().map(|_| ())
}

fn display_protocol(protocol: &str) -> &'static str {
    match protocol {
        "rsh" => "Rsh",
        "xdmcp" => "XDMCP",
        "mosh" => "Mosh",
        "s3" => "AWS S3",
        "ftp" => "FTP",
        _ => "This",
    }
}
