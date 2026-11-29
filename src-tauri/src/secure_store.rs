use anyhow::{anyhow, Result};
#[cfg(not(target_os = "android"))]
use keyring::{Entry, Error};

#[cfg(not(target_os = "android"))]
const SERVICE: &str = "app.mangaba.desktop";

/// Prefer an explicitly saved token; use the configured environment token as fallback.
pub fn get_mangadex_api_token() -> Result<Option<String>> {
    if let Some(token) = get("api_token")? {
        return Ok(Some(token));
    }

    Ok(mangadex_environment_token())
}

pub fn mangadex_environment_token() -> Option<String> {
    std::env::var("MANGADEX_API_TOKEN")
        .ok()
        .map(|token| token.trim().to_string())
        .filter(|token| !token.is_empty())
}

#[cfg(not(target_os = "android"))]
pub fn get(name: &str) -> Result<Option<String>> {
    let entry = Entry::new(SERVICE, name)?;
    match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(Error::NoEntry) => Ok(None),
        Err(error) => Err(anyhow!("could not read secure credential: {error}")),
    }
}

#[cfg(not(target_os = "android"))]
pub fn set(name: &str, value: &str) -> Result<()> {
    Entry::new(SERVICE, name)?.set_password(value)?;
    Ok(())
}

#[cfg(not(target_os = "android"))]
pub fn delete(name: &str) -> Result<()> {
    let entry = Entry::new(SERVICE, name)?;
    match entry.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(error) => Err(anyhow!("could not delete secure credential: {error}")),
    }
}

#[cfg(target_os = "android")]
pub fn get(name: &str) -> Result<Option<String>> {
    #[derive(serde::Deserialize)]
    struct Credential {
        value: Option<String>,
    }
    let result: Credential =
        crate::android_integration::call("credential", serde_json::json!({ "name": name }))?;
    Ok(result.value)
}

#[cfg(target_os = "android")]
pub fn set(name: &str, value: &str) -> Result<()> {
    crate::android_integration::call(
        "storeCredential",
        serde_json::json!({ "name": name, "value": value }),
    )
}

#[cfg(target_os = "android")]
pub fn delete(name: &str) -> Result<()> {
    crate::android_integration::call("storeCredential", serde_json::json!({ "name": name }))
}
