use anyhow::{anyhow, Result};
use serde::{de::DeserializeOwned, Serialize};
use std::sync::OnceLock;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::Wry;

static HANDLE: OnceLock<PluginHandle<Wry>> = OnceLock::new();

pub fn plugin() -> TauriPlugin<Wry> {
    Builder::new("android-account")
        .setup(|_, api| {
            let handle = api.register_android_plugin("app.mangaba.android", "AccountPlugin")?;
            HANDLE
                .set(handle)
                .map_err(|_| anyhow!("Android account plugin already registered"))?;
            Ok(())
        })
        .build()
}

pub fn call<T: DeserializeOwned>(command: &str, payload: impl Serialize) -> Result<T> {
    let handle = HANDLE
        .get()
        .ok_or_else(|| anyhow!("Android account plugin is unavailable"))?;
    Ok(handle.run_mobile_plugin(command, payload)?)
}
