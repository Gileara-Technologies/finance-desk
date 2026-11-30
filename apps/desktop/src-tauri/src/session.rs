// The session token lives in the operating system's credential store, not in a file:
// Windows Credential Manager, the macOS Keychain, or the Secret Service on Linux.
//
// Some Linux desktops (a bare window manager on Arch, for example) run no Secret Service.
// There the token goes to a file in the user's config folder that only they can read,
// so sign-in still works. It is a 12-hour session token, never a password.
use keyring::Entry;

const SERVICE: &str = "finance-desk";
const USER: &str = "session";

fn entry() -> Result<Entry, String> {
    Entry::new(SERVICE, USER).map_err(|e| e.to_string())
}

fn valid(token: &str) -> bool {
    token.len() >= 20 && token.len() <= 100 && token.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn store_get() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn store_set(token: &str) -> Result<(), String> {
    entry()?.set_password(token).map_err(|e| e.to_string())
}

fn store_clear() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn session_get() -> Result<Option<String>, String> {
    match store_get() {
        Ok(Some(token)) => Ok(Some(token)),
        Ok(None) => Ok(fallback::get()),
        // No credential store: use the file if there is one (Linux), otherwise report the error.
        Err(e) => match fallback::get() {
            Some(token) => Ok(Some(token)),
            None => fallback::or_error(e).map(|_| None),
        },
    }
}

#[tauri::command]
pub fn session_set(token: String) -> Result<(), String> {
    if !valid(&token) {
        return Err("That session is not valid".into());
    }
    match store_set(&token) {
        Ok(()) => {
            fallback::clear();
            Ok(())
        }
        Err(e) => fallback::set(&token).or_else(|_| Err(e)),
    }
}

#[tauri::command]
pub fn session_clear() -> Result<(), String> {
    fallback::clear();
    store_clear().or_else(|e| fallback::or_error(e))
}

#[cfg(target_os = "linux")]
mod fallback {
    use std::fs;
    use std::io::Write;
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
    use std::path::PathBuf;

    fn path() -> Option<PathBuf> {
        dirs::config_dir().map(|d| d.join("centra").join("session"))
    }

    pub fn get() -> Option<String> {
        let text = fs::read_to_string(path()?).ok()?;
        let token = text.trim().to_string();
        if super::valid(&token) { Some(token) } else { None }
    }

    pub fn set(token: &str) -> Result<(), String> {
        let file = path().ok_or("Could not find your config folder")?;
        let dir = file.parent().ok_or("Could not find your config folder")?;
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
        let mut out = fs::OpenOptions::new().create(true).write(true).truncate(true).mode(0o600).open(&file).map_err(|e| e.to_string())?;
        out.write_all(token.as_bytes()).map_err(|e| e.to_string())
    }

    pub fn clear() {
        if let Some(file) = path() {
            let _ = fs::remove_file(file);
        }
    }

    /// With no credential store at all, the file is the store, so a store error is not fatal.
    pub fn or_error(_e: String) -> Result<(), String> {
        Ok(())
    }
}

#[cfg(not(target_os = "linux"))]
mod fallback {
    pub fn get() -> Option<String> {
        None
    }

    pub fn set(_token: &str) -> Result<(), String> {
        Err("No credential store".into())
    }

    pub fn clear() {}

    pub fn or_error(e: String) -> Result<(), String> {
        Err(e)
    }
}

#[cfg(test)]
mod tests {
    use super::valid;

    #[test]
    fn tokens_are_checked() {
        assert!(valid("abcdefghijklmnopqrstuvwxyz_-0123"));
        assert!(!valid("short"));
        assert!(!valid("has space in it, which is not allowed"));
        assert!(!valid(&"x".repeat(101)));
    }
}
