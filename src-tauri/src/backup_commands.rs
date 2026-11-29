use crate::{
    backup::{self, Backup, Preview},
    AppState,
};
use serde::Serialize;
use tauri::State;

#[derive(Serialize)]
pub struct OpenedBackup {
    pub json: String,
    pub preview: Preview,
}

#[tauri::command]
pub async fn export_backup(
    state: State<'_, AppState>,
    category_ids: Option<Vec<String>>,
) -> Result<bool, String> {
    let path = rfd::AsyncFileDialog::new()
        .add_filter("JSON", &["json"])
        .set_file_name(if category_ids.is_some() {
            "mangaba-categories.json"
        } else {
            "mangaba-library.json"
        })
        .save_file()
        .await;
    let Some(path) = path else {
        return Ok(false);
    };
    let backup = backup::export(&mut state.db.conn.lock().unwrap(), category_ids)
        .map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec_pretty(&backup).map_err(|e| e.to_string())?;
    path.write(&bytes).await.map_err(|e| e.to_string())?;
    Ok(true)
}
#[tauri::command]
pub async fn open_backup(state: State<'_, AppState>) -> Result<Option<OpenedBackup>, String> {
    let file = rfd::AsyncFileDialog::new()
        .add_filter("JSON", &["json"])
        .pick_file()
        .await;
    let Some(file) = file else { return Ok(None) };
    let bytes = std::fs::read(file.path()).map_err(|e| e.to_string())?;
    let json = String::from_utf8(bytes).map_err(|e| e.to_string())?;
    let b: Backup = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    let preview = backup::preview(&state.db.conn.lock().unwrap(), &b).map_err(|e| e.to_string())?;
    Ok(Some(OpenedBackup { json, preview }))
}
#[tauri::command]
pub async fn import_backup(
    state: State<'_, AppState>,
    json: String,
    replace: bool,
) -> Result<Preview, String> {
    let b: Backup = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    b.validate().map_err(|e| e.to_string())?;
    let _maintenance = state.maintenance.write().await;
    backup::import(&mut state.db.conn.lock().unwrap(), &b, replace).map_err(|e| e.to_string())
}
