use crate::error::{AppError, AppResult};
use keyring::{Entry, Error as KeyringError};

const SERVICE: &str = "bwSSH by BitWise";

fn entry(profile_id: &str, kind: &str) -> AppResult<Entry> {
    Entry::new(SERVICE, &format!("profile/{profile_id}/{kind}")).map_err(|e| {
        AppError::new(
            "VAULT_UNAVAILABLE",
            format!("Secure vault unavailable: {e}"),
        )
    })
}

pub fn set(profile_id: &str, kind: &str, secret: &str) -> AppResult<()> {
    entry(profile_id, kind)?.set_password(secret).map_err(|e| {
        AppError::new(
            "VAULT_WRITE_FAILED",
            format!("Could not store credential securely: {e}"),
        )
    })
}

pub fn get(profile_id: &str, kind: &str) -> AppResult<Option<String>> {
    match entry(profile_id, kind)?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(e) => Err(AppError::new(
            "VAULT_READ_FAILED",
            format!("Could not read the saved credential: {e}"),
        )),
    }
}

pub fn delete(profile_id: &str, kind: &str) -> AppResult<()> {
    match entry(profile_id, kind)?.delete_credential() {
        Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
        Err(e) => Err(AppError::new(
            "VAULT_DELETE_FAILED",
            format!("Could not remove the saved credential: {e}"),
        )),
    }
}

pub fn store_label() -> &'static str {
    if cfg!(target_os = "windows") {
        "Windows Credential Manager"
    } else if cfg!(target_os = "macos") {
        "macOS Keychain"
    } else {
        "Secret Service"
    }
}
