use crate::error::{AppError, AppResult};
use crate::models::{GenerateKeyRequest, GeneratedKey};
use ssh_key::rand_core::UnwrapErr;
use ssh_key::{getrandom::SysRng, Algorithm, EcdsaCurve, LineEnding, PrivateKey};
use std::path::Path;

pub fn generate(request: GenerateKeyRequest) -> AppResult<GeneratedKey> {
    let private_path = Path::new(request.private_path.trim());
    if request.private_path.trim().is_empty() {
        return Err(AppError::validation(
            "Choose where to save the private key.",
        ));
    }
    if private_path.exists() {
        return Err(AppError::new(
            "KEY_EXISTS",
            "A file already exists at that location. Choose a new path to avoid overwriting a key.",
        ));
    }
    let public_path = {
        let mut path = private_path.as_os_str().to_os_string();
        path.push(".pub");
        std::path::PathBuf::from(path)
    };
    if public_path.exists() {
        return Err(AppError::new(
            "KEY_EXISTS",
            "The matching .pub file already exists. Choose a new path.",
        ));
    }

    let algorithm = match request.key_type.as_str() {
        "ed25519" => Algorithm::Ed25519,
        "rsa" => Algorithm::Rsa { hash: None },
        "ecdsa" => Algorithm::Ecdsa {
            curve: EcdsaCurve::NistP256,
        },
        _ => return Err(AppError::validation("Choose Ed25519, RSA or ECDSA P-256.")),
    };

    let mut rng = UnwrapErr(SysRng);
    let mut key = PrivateKey::random(&mut rng, algorithm).map_err(|error| {
        AppError::new(
            "KEYGEN_FAILED",
            format!("Could not generate the key: {error}"),
        )
    })?;
    if let Some(comment) = request
        .comment
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        key.set_comment(comment);
    }
    let encrypted = request
        .passphrase
        .as_ref()
        .is_some_and(|value| !value.is_empty());
    if encrypted {
        key = key
            .encrypt(&mut rng, request.passphrase.as_deref().unwrap_or_default())
            .map_err(|error| {
                AppError::new(
                    "KEYGEN_FAILED",
                    format!("Could not encrypt the key: {error}"),
                )
            })?;
    }

    let public_key = key
        .public_key()
        .to_openssh()
        .map_err(|error| AppError::new("KEYGEN_FAILED", error.to_string()))?;
    let private_key = key
        .to_openssh(LineEnding::LF)
        .map_err(|error| AppError::new("KEYGEN_FAILED", error.to_string()))?;
    let fingerprint = key
        .public_key()
        .fingerprint(ssh_key::HashAlg::Sha256)
        .to_string();

    if let Some(parent) = private_path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| {
            AppError::new(
                "KEYGEN_FAILED",
                format!("Could not create the key folder: {error}"),
            )
        })?;
    }
    std::fs::write(private_path, private_key.as_bytes()).map_err(|error| {
        AppError::new(
            "KEYGEN_FAILED",
            format!("Could not write the private key: {error}"),
        )
    })?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(private_path, std::fs::Permissions::from_mode(0o600));
    }
    if let Err(error) = std::fs::write(&public_path, format!("{public_key}\n")) {
        let _ = std::fs::remove_file(private_path);
        return Err(AppError::new(
            "KEYGEN_FAILED",
            format!("Could not write the public key: {error}"),
        ));
    }

    Ok(GeneratedKey {
        private_path: private_path.to_string_lossy().to_string(),
        public_path: public_path.to_string_lossy().to_string(),
        public_key,
        fingerprint,
        key_type: request.key_type,
        encrypted,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_open_ssh_keys() {
        let dir = std::env::temp_dir().join(format!("bwssh-key-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let private_path = dir.join("id_ed25519");
        let key = generate(GenerateKeyRequest {
            key_type: "ed25519".into(),
            comment: Some("bwssh test".into()),
            passphrase: None,
            private_path: private_path.to_string_lossy().to_string(),
        })
        .unwrap();
        assert!(key.public_key.starts_with("ssh-ed25519 "));
        assert!(key.fingerprint.starts_with("SHA256:"));
        assert!(std::fs::read_to_string(&key.private_path)
            .unwrap()
            .contains("BEGIN OPENSSH PRIVATE KEY"));
        let _ = std::fs::remove_dir_all(dir);
    }
}
