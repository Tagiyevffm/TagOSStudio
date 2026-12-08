use keyring::Entry;

use crate::error::{AppError, AppResult};

const SERVICE: &str = "com.tagos.studio";

pub fn provider_key(provider_id: &str) -> String {
    format!("ai-provider:{provider_id}")
}

pub fn github_key() -> &'static str {
    "github:token"
}

fn entry(key: &str) -> AppResult<Entry> {
    if key.is_empty() || key.len() > 200 || key.contains('\n') {
        return Err(AppError::validation("Invalid credential key"));
    }
    Entry::new(SERVICE, key)
        .map_err(|e| AppError::message(format!("Windows Credential Manager is unavailable: {e}")))
}

pub fn set_secret(key: &str, secret: &str) -> AppResult<()> {
    if secret.len() > 8192 {
        return Err(AppError::validation("Credential is too long"));
    }
    let entry = entry(key)?;
    entry
        .set_password(secret)
        .map_err(|e| AppError::message(format!("Could not save credential: {e}")))?;
    Ok(())
}

pub fn get_secret(key: &str) -> AppResult<Option<String>> {
    let entry = entry(key)?;
    match entry.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(err) => Err(AppError::message(format!(
            "Could not read credential from Windows Credential Manager: {err}"
        ))),
    }
}

pub fn delete_secret(key: &str) -> AppResult<()> {
    let entry = entry(key)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(err) => Err(AppError::message(format!("Could not delete credential: {err}"))),
    }
}

pub fn has_secret(key: &str) -> bool {
    matches!(get_secret(key), Ok(Some(_)))
}

#[cfg(test)]
pub fn mask(value: &str) -> String {
    if value.len() <= 4 {
        "****".to_string()
    } else {
        format!("****{}", &value[value.len() - 4..])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_secrets_without_revealing_them() {
        assert_eq!(mask("sk-super-secret-token"), "****oken");
        assert_eq!(mask("abc"), "****");
    }
}
