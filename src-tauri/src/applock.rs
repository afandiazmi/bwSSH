use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::models::AppLockStatus;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};

const HASH_KEY: &str = "app_lock_hash";
const UPDATED_KEY: &str = "app_lock_updated_at";

fn hasher() -> AppResult<Argon2<'static>> {
    let params = Params::new(32 * 1024, 3, 2, None)
        .map_err(|error| AppError::internal(format!("Could not configure app lock: {error}")))?;
    Ok(Argon2::new(Algorithm::Argon2id, Version::V0x13, params))
}

pub fn status(db: &Db) -> AppResult<AppLockStatus> {
    let hash = db.get_setting(HASH_KEY)?;
    let updated_at = db.get_setting(UPDATED_KEY)?;
    Ok(AppLockStatus {
        enabled: hash.is_some(),
        updated_at: if hash.is_some() { updated_at } else { None },
    })
}

pub fn verify(db: &Db, password: &str) -> AppResult<bool> {
    let Some(hash) = db.get_setting(HASH_KEY)? else {
        return Ok(true);
    };
    verify_hash(&hash, password)
}

pub fn set(db: &Db, password: &str, current_password: Option<&str>) -> AppResult<AppLockStatus> {
    validate_password(password)?;
    if let Some(existing) = db.get_setting(HASH_KEY)? {
        let current = current_password.unwrap_or_default();
        if !verify_hash(&existing, current)? {
            return Err(AppError::new(
                "APP_LOCK_DENIED",
                "The current app password is incorrect.",
            ));
        }
    }
    let salt_bytes = uuid::Uuid::new_v4();
    let salt = SaltString::encode_b64(salt_bytes.as_bytes()).map_err(|error| {
        AppError::internal(format!("Could not create a password salt: {error}"))
    })?;
    let hash = hasher()?
        .hash_password(password.as_bytes(), &salt)
        .map_err(|error| AppError::internal(format!("Could not secure the password: {error}")))?
        .to_string();
    let now = chrono::Utc::now().to_rfc3339();
    db.set_setting(HASH_KEY, &hash)?;
    db.set_setting(UPDATED_KEY, &now)?;
    status(db)
}

pub fn remove(db: &Db, password: &str) -> AppResult<AppLockStatus> {
    let Some(existing) = db.get_setting(HASH_KEY)? else {
        return status(db);
    };
    if !verify_hash(&existing, password)? {
        return Err(AppError::new(
            "APP_LOCK_DENIED",
            "The current app password is incorrect.",
        ));
    }
    db.delete_setting(HASH_KEY)?;
    db.delete_setting(UPDATED_KEY)?;
    status(db)
}

fn verify_hash(encoded: &str, password: &str) -> AppResult<bool> {
    let parsed = PasswordHash::new(encoded)
        .map_err(|error| AppError::internal(format!("Stored app lock is invalid: {error}")))?;
    Ok(hasher()?
        .verify_password(password.as_bytes(), &parsed)
        .is_ok())
}

fn validate_password(password: &str) -> AppResult<()> {
    let length = password.chars().count();
    if length < 12 {
        return Err(AppError::new(
            "APP_LOCK_WEAK",
            "Use at least 12 characters for the app password.",
        ));
    }
    if length > 1024 {
        return Err(AppError::new(
            "APP_LOCK_WEAK",
            "The app password is too long.",
        ));
    }
    if password.trim().is_empty() {
        return Err(AppError::new(
            "APP_LOCK_WEAK",
            "The app password cannot be only spaces.",
        ));
    }
    let classes = [
        password.chars().any(|character| character.is_lowercase()),
        password.chars().any(|character| character.is_uppercase()),
        password.chars().any(|character| character.is_ascii_digit()),
        password
            .chars()
            .any(|character| !character.is_alphanumeric() && !character.is_whitespace()),
    ]
    .into_iter()
    .filter(|value| *value)
    .count();
    if classes < 3 {
        return Err(AppError::new(
            "APP_LOCK_WEAK",
            "Use at least three of: lowercase, uppercase, numbers and symbols.",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_weak_app_passwords() {
        assert_eq!(
            validate_password("short").unwrap_err().code,
            "APP_LOCK_WEAK"
        );
        assert_eq!(
            validate_password("onlylowercaseletters").unwrap_err().code,
            "APP_LOCK_WEAK"
        );
        assert!(validate_password("Correct-Horse-42").is_ok());
    }

    #[test]
    fn hashes_and_verifies_passwords() {
        let salt = SaltString::encode_b64(uuid::Uuid::new_v4().as_bytes()).unwrap();
        let hash = hasher()
            .unwrap()
            .hash_password(b"Correct-Horse-42", &salt)
            .unwrap()
            .to_string();
        assert!(verify_hash(&hash, "Correct-Horse-42").unwrap());
        assert!(!verify_hash(&hash, "wrong-password").unwrap());
    }
}
