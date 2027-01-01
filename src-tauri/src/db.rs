use crate::error::{AppError, AppResult};
use crate::models::{KnownHost, Profile, ProfileOptions, DEFAULT_FOLDER};
use rusqlite::{params, Connection, OptionalExtension, Row};
use std::path::Path;
use std::sync::Mutex;

const PROFILE_COLUMNS: &str = "id, name, protocol, host, port, username, folder, color, auth_method, key_path, has_password, has_passphrase, description, favorite, options_json, created_at, updated_at, last_used_at";

pub struct Db {
    connection: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> anyhow::Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let connection = Connection::open(path)?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        connection.pragma_update(None, "foreign_keys", "ON")?;
        connection.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS profiles (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                protocol TEXT NOT NULL,
                host TEXT,
                port INTEGER,
                username TEXT,
                folder TEXT NOT NULL DEFAULT 'Sessions',
                color TEXT NOT NULL DEFAULT 'iris',
                auth_method TEXT NOT NULL DEFAULT 'password',
                key_path TEXT,
                has_password INTEGER NOT NULL DEFAULT 0,
                has_passphrase INTEGER NOT NULL DEFAULT 0,
                description TEXT,
                favorite INTEGER NOT NULL DEFAULT 0,
                options_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                last_used_at TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_profiles_folder ON profiles(folder);
            CREATE INDEX IF NOT EXISTS idx_profiles_last_used ON profiles(last_used_at DESC);

            CREATE TABLE IF NOT EXISTS known_hosts (
                host TEXT NOT NULL,
                port INTEGER NOT NULL,
                key_type TEXT NOT NULL,
                fingerprint TEXT NOT NULL,
                public_key TEXT NOT NULL,
                trusted_at TEXT NOT NULL,
                PRIMARY KEY(host, port)
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            "#,
        )?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    fn conn(&self) -> AppResult<std::sync::MutexGuard<'_, Connection>> {
        self.connection
            .lock()
            .map_err(|_| AppError::internal("The local database is busy."))
    }

    pub fn list_profiles(&self) -> AppResult<Vec<Profile>> {
        let conn = self.conn()?;
        let sql = format!(
            "SELECT {PROFILE_COLUMNS} FROM profiles ORDER BY favorite DESC, COALESCE(last_used_at, updated_at) DESC, name COLLATE NOCASE ASC"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], profile_from_row)?;
        let mut profiles = Vec::new();
        for row in rows {
            profiles.push(row?);
        }
        Ok(profiles)
    }

    pub fn get_profile(&self, id: &str) -> AppResult<Profile> {
        let conn = self.conn()?;
        let sql = format!("SELECT {PROFILE_COLUMNS} FROM profiles WHERE id = ?1");
        conn.query_row(&sql, params![id], profile_from_row)
            .optional()?
            .ok_or_else(|| AppError::not_found("That connection no longer exists."))
    }

    pub fn find_profile(
        &self,
        protocol: &str,
        host: &str,
        username: &str,
    ) -> AppResult<Option<Profile>> {
        let conn = self.conn()?;
        let sql = format!(
            "SELECT {PROFILE_COLUMNS} FROM profiles WHERE protocol = ?1 AND lower(host) = lower(?2) AND lower(COALESCE(username, '')) = lower(?3) LIMIT 1"
        );
        Ok(conn
            .query_row(&sql, params![protocol, host, username], profile_from_row)
            .optional()?)
    }

    pub fn upsert_profile(&self, profile: &Profile) -> AppResult<()> {
        let options = serde_json::to_string(&profile.options).map_err(|e| {
            AppError::internal(format!("Could not encode connection settings: {e}"))
        })?;
        let conn = self.conn()?;
        conn.execute(
            r#"
            INSERT INTO profiles
                (id, name, protocol, host, port, username, folder, color, auth_method, key_path,
                 has_password, has_passphrase, description, favorite, options_json, created_at, updated_at, last_used_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                protocol = excluded.protocol,
                host = excluded.host,
                port = excluded.port,
                username = excluded.username,
                folder = excluded.folder,
                color = excluded.color,
                auth_method = excluded.auth_method,
                key_path = excluded.key_path,
                has_password = excluded.has_password,
                has_passphrase = excluded.has_passphrase,
                description = excluded.description,
                favorite = excluded.favorite,
                options_json = excluded.options_json,
                updated_at = excluded.updated_at,
                last_used_at = excluded.last_used_at
            "#,
            params![
                profile.id,
                profile.name,
                profile.protocol,
                profile.host,
                profile.port,
                profile.username,
                profile.folder,
                profile.color,
                profile.auth_method,
                profile.key_path,
                profile.has_password as i64,
                profile.has_passphrase as i64,
                profile.description,
                profile.favorite as i64,
                options,
                profile.created_at,
                profile.updated_at,
                profile.last_used_at,
            ],
        )?;
        Ok(())
    }

    pub fn delete_profile(&self, id: &str) -> AppResult<()> {
        let conn = self.conn()?;
        conn.execute("DELETE FROM profiles WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn touch_profile(&self, id: &str) -> AppResult<()> {
        let now = chrono::Utc::now().to_rfc3339();
        let conn = self.conn()?;
        conn.execute(
            "UPDATE profiles SET last_used_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        Ok(())
    }

    pub fn set_favorite(&self, id: &str, favorite: bool) -> AppResult<()> {
        let conn = self.conn()?;
        conn.execute(
            "UPDATE profiles SET favorite = ?1, updated_at = ?2 WHERE id = ?3",
            params![favorite as i64, chrono::Utc::now().to_rfc3339(), id],
        )?;
        Ok(())
    }

    pub fn known_hosts(&self) -> AppResult<Vec<KnownHost>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT host, port, key_type, fingerprint, trusted_at FROM known_hosts ORDER BY host, port",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(KnownHost {
                host: row.get(0)?,
                port: row.get::<_, i64>(1)? as u16,
                key_type: row.get(2)?,
                fingerprint: row.get(3)?,
                trusted_at: row.get(4)?,
            })
        })?;
        let mut hosts = Vec::new();
        for row in rows {
            hosts.push(row?);
        }
        Ok(hosts)
    }

    pub fn known_host_fingerprints(
        &self,
        host: &str,
        port: u16,
    ) -> AppResult<Vec<(String, String)>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT key_type, fingerprint FROM known_hosts WHERE lower(host) = lower(?1) AND port = ?2",
        )?;
        let rows = stmt.query_map(params![host, port as i64], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })?;
        let mut keys = Vec::new();
        for row in rows {
            keys.push(row?);
        }
        Ok(keys)
    }

    pub fn upsert_known_host(
        &self,
        host: &str,
        port: u16,
        key_type: &str,
        fingerprint: &str,
        public_key: &str,
    ) -> AppResult<()> {
        let conn = self.conn()?;
        conn.execute(
            "DELETE FROM known_hosts WHERE lower(host) = lower(?1) AND port = ?2",
            params![host, port as i64],
        )?;
        conn.execute(
            "INSERT INTO known_hosts (host, port, key_type, fingerprint, public_key, trusted_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                host,
                port as i64,
                key_type,
                fingerprint,
                public_key,
                chrono::Utc::now().to_rfc3339()
            ],
        )?;
        Ok(())
    }

    pub fn delete_known_host(&self, host: &str, port: u16) -> AppResult<()> {
        let conn = self.conn()?;
        conn.execute(
            "DELETE FROM known_hosts WHERE lower(host) = lower(?1) AND port = ?2",
            params![host, port as i64],
        )?;
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> AppResult<Option<String>> {
        let conn = self.conn()?;
        Ok(conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()?)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        let conn = self.conn()?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn delete_setting(&self, key: &str) -> AppResult<()> {
        let conn = self.conn()?;
        conn.execute("DELETE FROM settings WHERE key = ?1", params![key])?;
        Ok(())
    }

    pub fn counts(&self) -> AppResult<(usize, usize)> {
        let conn = self.conn()?;
        let profiles: i64 =
            conn.query_row("SELECT COUNT(*) FROM profiles", [], |row| row.get(0))?;
        let hosts: i64 =
            conn.query_row("SELECT COUNT(*) FROM known_hosts", [], |row| row.get(0))?;
        Ok((profiles as usize, hosts as usize))
    }

    pub fn default_profile_from_input(
        id: String,
        input: crate::models::ProfileInput,
        now: String,
        has_password: bool,
        has_passphrase: bool,
        existing_created_at: Option<String>,
        last_used_at: Option<String>,
    ) -> Profile {
        let mut options = input.options;
        if options.baud_rate == 0 {
            options.baud_rate = 115_200;
        }
        if options.data_bits == 0 {
            options.data_bits = 8;
        }
        if options.parity.is_empty() {
            options.parity = "none".into();
        }
        if options.stop_bits.is_empty() {
            options.stop_bits = "1".into();
        }
        if options.flow_control.is_empty() {
            options.flow_control = "none".into();
        }
        Profile {
            id,
            name: input.name.trim().to_string(),
            protocol: input.protocol,
            host: input
                .host
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty()),
            port: input.port,
            username: input
                .username
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty()),
            folder: input
                .folder
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| DEFAULT_FOLDER.into()),
            color: input.color.unwrap_or_else(|| "iris".into()),
            auth_method: input.auth_method.unwrap_or_else(|| "password".into()),
            key_path: input.key_path.filter(|v| !v.trim().is_empty()),
            has_password,
            has_passphrase,
            description: input.description.filter(|v| !v.trim().is_empty()),
            favorite: input.favorite,
            options,
            created_at: existing_created_at.unwrap_or(now.clone()),
            updated_at: now,
            last_used_at,
        }
    }
}

fn profile_from_row(row: &Row<'_>) -> rusqlite::Result<Profile> {
    let raw_options: String = row.get(14)?;
    let options: ProfileOptions = if raw_options.trim().is_empty() {
        ProfileOptions::with_defaults()
    } else {
        serde_json::from_str(&raw_options).unwrap_or_else(|_| ProfileOptions::with_defaults())
    };
    Ok(Profile {
        id: row.get(0)?,
        name: row.get(1)?,
        protocol: row.get(2)?,
        host: row.get(3)?,
        port: row.get::<_, Option<i64>>(4)?.map(|v| v as u16),
        username: row.get(5)?,
        folder: row.get(6)?,
        color: row.get(7)?,
        auth_method: row.get(8)?,
        key_path: row.get(9)?,
        has_password: row.get::<_, i64>(10)? != 0,
        has_passphrase: row.get::<_, i64>(11)? != 0,
        description: row.get(12)?,
        favorite: row.get::<_, i64>(13)? != 0,
        options,
        created_at: row.get(15)?,
        updated_at: row.get(16)?,
        last_used_at: row.get(17)?,
    })
}
