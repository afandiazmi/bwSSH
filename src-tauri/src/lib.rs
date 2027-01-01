mod applock;
mod commands;
mod db;
mod error;
mod external;
mod keys;
mod local;
mod mcp;
mod models;
mod secrets;
mod serial;
mod sftp;
mod ssh;
mod state;
mod telnet;
mod tunnels;

use state::AppState;
use std::path::PathBuf;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from(".").join("bwSSH"));
            std::fs::create_dir_all(&data_dir)?;
            let db = db::Db::open(&data_dir.join("bwssh.db"))?;
            app.manage(AppState::new(db, data_dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::app_lock_status,
            commands::app_lock_verify,
            commands::app_lock_set,
            commands::app_lock_remove,
            commands::get_profile,
            commands::list_profiles,
            commands::save_profile,
            commands::delete_profile,
            commands::toggle_favorite,
            commands::open_session,
            commands::close_session,
            commands::session_write,
            commands::session_resize,
            commands::sftp_list,
            commands::inspect_upload_paths,
            commands::transfer_cancel,
            commands::transfer_pause,
            commands::sftp_upload,
            commands::sftp_download,
            commands::sftp_delete,
            commands::sftp_mkdir,
            commands::sftp_rename,
            commands::sftp_read_file,
            commands::sftp_read_preview,
            commands::sftp_write_file,
            commands::sftp_chmod,
            commands::sftp_checksum,
            commands::local_checksum,
            commands::tunnel_list,
            commands::tunnel_start,
            commands::tunnel_stop,
            commands::generate_ssh_key,
            commands::clipboard_read_text,
            commands::clipboard_write_text,
            commands::mcp_status,
            commands::mcp_start,
            commands::mcp_stop,
            commands::mcp_regenerate_token,
            commands::list_known_hosts,
            commands::forget_known_host,
            commands::list_serial_ports,
            commands::list_wsl_distros,
            commands::import_ssh_config,
            commands::get_home_dir,
            commands::get_download_dir,
            commands::open_data_dir
        ])
        .run(tauri::generate_context!())
        .expect("error while running bwSSH");
}
