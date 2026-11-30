use crate::models::{
    AppSettings, Category, Chapter, FollowedManga, HistoryEntry, MalAuthStatus, MalListItem,
    MalOAuthResult, MalRankingManga, MalUser, Manga, MangaFilters, MangaPreferences, MangaResult,
    MangaSortOrder, MangaTag, ReadingProgress, ResolvedReaderPreferences, SyncStatus,
};
use crate::{mal, mangadex, notifications, secure_store, AppState};
use regex::Regex;
use tauri::{AppHandle, Manager, State};

type CommandResult<T> = Result<T, String>;

pub(crate) fn search_cache_key(
    query: &str,
    filters: &MangaFilters,
    order: Option<MangaSortOrder>,
    offset: u32,
    limit: u32,
) -> CommandResult<String> {
    Ok(format!(
        "search:v4:{}:{}:{}:{}:{}",
        query,
        serde_json::to_string(filters).map_err(to_error)?,
        serde_json::to_string(&order).map_err(to_error)?,
        offset,
        limit
    ))
}

#[tauri::command]
pub async fn search_manga(
    state: State<'_, AppState>,
    query: String,
    filters: MangaFilters,
    offset: Option<u32>,
    limit: Option<u32>,
    order: Option<MangaSortOrder>,
) -> CommandResult<Vec<MangaResult>> {
    let offset_val = offset.unwrap_or(0);
    let limit_val = limit.unwrap_or(20);
    let cache_key = search_cache_key(&query, &filters, order, offset_val, limit_val)?;
    if let Some(cached) = state.cache.get(&cache_key).map_err(to_error)? {
        return serde_json::from_str(&cached).map_err(to_error);
    }

    let results = state
        .client
        .search_manga(&query, &filters, offset_val, limit_val, order)
        .await
        .map_err(to_error)?;

    for result in &results {
        let manga = Manga {
            id: result.id.clone(),
            title: result.title.clone(),
            description: result.description.clone(),
            author: result.author.clone(),
            cover_art_id: result.cover_art_id.clone(),
            cover_filename: result.cover_filename.clone(),
            cover_url: result.cover_url.clone(),
            status: result.status.clone(),
            original_language: result.original_language.clone(),
            followed: result.followed,
            created_at: chrono::Utc::now().to_rfc3339(),
            updated_at: chrono::Utc::now().to_rfc3339(),
            mal_id: None,
            mal_score: None,
            mal_status: None,
            tags: result.tags.clone(),
        };
        let _ = state.db.upsert_manga(&manga);
    }

    state
        .cache
        .set(
            &cache_key,
            &serde_json::to_string(&results).map_err(to_error)?,
            30 * 60,
        )
        .map_err(to_error)?;
    Ok(results)
}

#[tauri::command]
pub async fn get_manga_tags(state: State<'_, AppState>) -> CommandResult<Vec<MangaTag>> {
    let cache_key = "mangadex:tags:v1";
    if let Some(cached) = state.cache.get(cache_key).map_err(to_error)? {
        if let Ok(tags) = serde_json::from_str::<Vec<MangaTag>>(&cached) {
            if !tags.is_empty() {
                return Ok(tags);
            }
        }
    }
    let tags = state.client.get_manga_tags().await.map_err(to_error)?;
    state
        .cache
        .set(
            cache_key,
            &serde_json::to_string(&tags).map_err(to_error)?,
            24 * 60 * 60,
        )
        .map_err(to_error)?;
    Ok(tags)
}

#[tauri::command]
pub async fn hydrate_followed_manga_tags(
    state: State<'_, AppState>,
) -> CommandResult<Vec<FollowedManga>> {
    let followed = state.db.followed().map_err(to_error)?;
    let missing_ids: Vec<String> = followed
        .iter()
        .filter(|item| !item.manga.id.starts_with("local-") && item.manga.tags.is_empty())
        .map(|item| item.manga.id.clone())
        .collect();
    if missing_ids.is_empty() {
        return Ok(followed);
    }
    let fetched = state
        .client
        .get_manga_batch(&missing_ids)
        .await
        .map_err(to_error)?;
    for manga in fetched {
        let _ = state.db.upsert_manga(&manga);
    }
    state.db.followed().map_err(to_error)
}

#[tauri::command]
pub async fn get_manga(state: State<'_, AppState>, manga_id: String) -> CommandResult<Manga> {
    if manga_id.starts_with("local-") {
        return state
            .db
            .get_manga(&manga_id)
            .map_err(to_error)?
            .ok_or_else(|| "Obra local indisponível".into());
    }
    if let Some(manga) = state.db.cached_manga_details(&manga_id).map_err(to_error)? {
        return Ok(manga);
    }
    let cache_key = format!("manga:v3:{manga_id}");
    if let Some(cached) = state.cache.get(&cache_key).map_err(to_error)? {
        return serde_json::from_str(&cached).map_err(to_error);
    }
    let manga = state.client.get_manga(&manga_id).await.map_err(to_error)?;
    state.db.upsert_manga(&manga).map_err(to_error)?;
    state
        .cache
        .set(
            &cache_key,
            &serde_json::to_string(&manga).map_err(to_error)?,
            30 * 60,
        )
        .map_err(to_error)?;
    Ok(manga)
}

#[tauri::command]
pub async fn get_manga_by_url(state: State<'_, AppState>, url: String) -> CommandResult<Manga> {
    let re =
        Regex::new(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
            .map_err(to_error)?;
    let manga_id = re
        .find(&url)
        .map(|found| found.as_str().to_string())
        .ok_or_else(|| "URL do MangaDex sem UUID valido".to_string())?;
    get_manga(state, manga_id).await
}

#[tauri::command]
pub async fn follow_manga(
    state: State<'_, AppState>,
    manga_id: String,
    language: String,
) -> CommandResult<()> {
    if state.db.get_manga(&manga_id).map_err(to_error)?.is_none() {
        let manga = state.client.get_manga(&manga_id).await.map_err(to_error)?;
        state.db.upsert_manga(&manga).map_err(to_error)?;
    }
    state
        .db
        .follow_manga(&manga_id, &language)
        .map_err(to_error)
}

#[tauri::command]
pub fn unfollow_manga(state: State<'_, AppState>, manga_id: String) -> CommandResult<()> {
    state.db.unfollow_manga(&manga_id).map_err(to_error)
}

#[tauri::command]
pub fn set_manga_notifications(
    state: State<'_, AppState>,
    manga_id: String,
    enabled: bool,
) -> CommandResult<()> {
    if manga_id.starts_with("local-") {
        return Err("Notificações indisponíveis para obras locais".into());
    }
    state
        .db
        .set_manga_notify_enabled(&manga_id, enabled)
        .map_err(to_error)
}

#[tauri::command]
pub fn get_followed_manga(
    state: State<'_, AppState>,
    manga_id: String,
) -> CommandResult<Option<FollowedManga>> {
    state.db.get_followed_manga(&manga_id).map_err(to_error)
}

#[tauri::command]
pub fn list_followed_manga(state: State<'_, AppState>) -> CommandResult<Vec<FollowedManga>> {
    state.db.followed().map_err(to_error)
}

#[tauri::command]
pub async fn sync_manga_chapters(
    state: State<'_, AppState>,
    manga_id: String,
    force: Option<bool>,
    language: Option<String>,
) -> CommandResult<()> {
    if manga_id.starts_with("local-") {
        return Ok(());
    }
    let _maintenance = state.maintenance.read().await;
    let settings = state.db.get_settings().map_err(to_error)?;
    let language = language.as_deref().unwrap_or(&settings.default_language);
    if !force.unwrap_or(false)
        && state
            .db
            .catalog_complete(&manga_id, language, &settings.content_ratings)
            .map_err(to_error)?
    {
        return Ok(());
    }
    let chapters = state
        .client
        .get_chapters(&manga_id, language, &settings.content_ratings)
        .await
        .map_err(to_error)?;
    state
        .db
        .save_catalog(&manga_id, language, &settings.content_ratings, &chapters)
        .map_err(to_error)?;
    Ok(())
}

#[tauri::command]
pub async fn sync_all_followed(app: AppHandle, state: State<'_, AppState>) -> CommandResult<()> {
    let _maintenance = state.maintenance.read().await;
    state.scheduler.begin();
    let followed = state.db.followed().map_err(to_error)?;
    let settings = state.db.get_settings().map_err(to_error)?;
    let mut errors = Vec::new();

    for item in followed {
        if item.manga.id.starts_with("local-") {
            continue;
        }
        match state
            .client
            .get_chapters(
                &item.manga.id,
                &item.preferred_language,
                &settings.content_ratings,
            )
            .await
        {
            Ok(chapters) => {
                match state.db.save_catalog(
                    &item.manga.id,
                    &item.preferred_language,
                    &settings.content_ratings,
                    &chapters,
                ) {
                    Ok(added) if item.notify_enabled => {
                        for index in added {
                            let chapter = &chapters[index];
                            if chapter
                                .readable_at
                                .as_deref()
                                .map(is_readable_now)
                                .unwrap_or(true)
                            {
                                notifications::notify_new_chapter(
                                    &app,
                                    &item.manga.title,
                                    chapter.chapter.as_deref().unwrap_or("?"),
                                );
                            }
                        }
                    }
                    Ok(_) => {}
                    Err(err) => errors.push(err.to_string()),
                }
            }
            Err(err) => errors.push(format!("{}: {err}", item.manga.title)),
        }
    }

    state.scheduler.finish(errors.clone());
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("\n"))
    }
}

#[tauri::command]
pub async fn get_chapter_languages(
    state: State<'_, AppState>,
    manga_id: String,
) -> CommandResult<Vec<String>> {
    state
        .client
        .chapter_languages(&manga_id)
        .await
        .map_err(to_error)
}

#[tauri::command]
pub fn get_chapters(
    state: State<'_, AppState>,
    manga_id: String,
    language: String,
    chapter_id: Option<String>,
) -> CommandResult<Vec<Chapter>> {
    let language = match chapter_id {
        Some(id) => state
            .db
            .chapter_language(&manga_id, &id)
            .map_err(to_error)?
            .unwrap_or(language),
        None => language,
    };
    state.db.chapters(&manga_id, &language).map_err(to_error)
}

#[tauri::command]
pub fn get_sync_status(state: State<'_, AppState>) -> SyncStatus {
    state.scheduler.status()
}

#[tauri::command]
pub async fn download_chapter_page(
    state: State<'_, AppState>,
    url: String,
) -> CommandResult<tauri::ipc::Response> {
    if let Some(key) = url.strip_prefix("local-page:") {
        let (id, index) = key.split_once('/').ok_or("Página inválida")?;
        let bytes: Vec<u8> = state
            .db
            .conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT data FROM local_pages WHERE chapter_id=?1 AND page_index=?2",
                rusqlite::params![id, index],
                |r| r.get(0),
            )
            .map_err(to_error)?;
        return Ok(tauri::ipc::Response::new(bytes));
    }
    state
        .cache
        .chapter_page(&state.client, &url, true)
        .await
        .map(tauri::ipc::Response::new)
        .map_err(to_error)
}

#[tauri::command]
pub async fn cache_chapter_page(state: State<'_, AppState>, url: String) -> CommandResult<()> {
    state
        .cache
        .chapter_page(&state.client, &url, false)
        .await
        .map(|_| ())
        .map_err(to_error)
}

#[tauri::command]
pub async fn get_chapter_pages(
    state: State<'_, AppState>,
    chapter_id: String,
) -> CommandResult<Vec<String>> {
    if chapter_id.starts_with("local-") {
        let pages: u32 = state
            .db
            .conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT pages FROM chapters WHERE id=?1",
                [&chapter_id],
                |r| r.get(0),
            )
            .map_err(to_error)?;
        return Ok((0..pages)
            .map(|i| format!("local-page:{chapter_id}/{i}"))
            .collect());
    }
    state
        .client
        .get_chapter_pages(&chapter_id)
        .await
        .map_err(to_error)
}

#[tauri::command]
pub fn mark_chapter_read(state: State<'_, AppState>, chapter_id: String) -> CommandResult<()> {
    state.db.mark_chapter_read(&chapter_id).map_err(to_error)
}

#[tauri::command]
pub fn mark_chapter_unread(state: State<'_, AppState>, chapter_id: String) -> CommandResult<()> {
    state.db.mark_chapter_unread(&chapter_id).map_err(to_error)
}

#[tauri::command]
pub fn save_reading_progress(
    state: State<'_, AppState>,
    chapter_id: String,
    page_index: i64,
) -> CommandResult<()> {
    state
        .db
        .save_progress(&chapter_id, page_index, false)
        .map_err(to_error)
}

#[tauri::command]
pub fn get_reading_progress(
    state: State<'_, AppState>,
    chapter_id: String,
) -> CommandResult<ReadingProgress> {
    state.db.progress(&chapter_id).map_err(to_error)
}

#[tauri::command]
pub async fn cache_manga_cover(
    app: AppHandle,
    state: State<'_, AppState>,
    manga_id: String,
) -> CommandResult<String> {
    let manga = if let Some(manga) = state.db.get_manga(&manga_id).map_err(to_error)? {
        if manga.cover_filename.is_some() {
            manga
        } else {
            let manga = state.client.get_manga(&manga_id).await.map_err(to_error)?;
            state.db.upsert_manga(&manga).map_err(to_error)?;
            manga
        }
    } else {
        let manga = state.client.get_manga(&manga_id).await.map_err(to_error)?;
        state.db.upsert_manga(&manga).map_err(to_error)?;
        manga
    };
    let filename = manga
        .cover_filename
        .ok_or_else(|| "Manga sem cover_art retornado pela API".to_string())?;

    if let Some(path) = state
        .db
        .cached_cover_path(&manga_id, &filename)
        .map_err(to_error)?
    {
        if std::path::Path::new(&path).exists() {
            return Ok(path);
        }
    }

    let cover_dir = app
        .path()
        .app_data_dir()
        .map_err(to_error)?
        .join("covers")
        .join(&manga_id);
    std::fs::create_dir_all(&cover_dir).map_err(to_error)?;
    let local_path = cover_dir.join(&filename);
    let bytes = state
        .client
        .download_cover(&manga_id, &filename)
        .await
        .map_err(to_error)?;
    std::fs::write(&local_path, bytes).map_err(to_error)?;
    let local_path = local_path.to_string_lossy().to_string();
    state
        .db
        .save_cover_cache(&manga_id, &filename, &local_path)
        .map_err(to_error)?;
    Ok(local_path)
}

#[tauri::command]
pub fn get_settings(
    state: State<'_, AppState>,
    include_accounts: Option<bool>,
) -> CommandResult<AppSettings> {
    let mut settings = state.db.get_settings().map_err(to_error)?;
    if include_accounts == Some(false) {
        settings.api_token = None;
        return Ok(settings);
    }
    settings.api_token = secure_store::get("api_token")
        .map_err(to_error)?
        .map(|_| "configured".to_string())
        .or_else(|| secure_store::mangadex_environment_token().map(|_| "environment".to_string()));
    Ok(settings)
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    settings: serde_json::Value,
) -> CommandResult<()> {
    if let Some(api_token) = settings.get("api_token") {
        if !matches!(api_token.as_str(), Some("configured" | "environment")) {
            if api_token.is_null() || api_token.as_str().unwrap_or("").trim().is_empty() {
                secure_store::delete("api_token").map_err(to_error)?;
                state
                    .client
                    .set_api_token(secure_store::get_mangadex_api_token().map_err(to_error)?);
            } else if let Some(token) = api_token.as_str() {
                secure_store::set("api_token", token.trim()).map_err(to_error)?;
                state.client.set_api_token(Some(token.trim().to_string()));
            }
        }
    }
    let mut safe_settings = settings;
    if let Some(map) = safe_settings.as_object_mut() {
        map.remove("api_token");
    }
    state.db.update_settings(safe_settings).map_err(to_error)?;
    Ok(())
}

#[tauri::command]
pub fn get_mangadex_account_status() -> CommandResult<mangadex::MangaDexAccountStatus> {
    mangadex::manga_dex_account_status().map_err(to_error)
}

#[tauri::command]
pub fn save_mangadex_credentials(
    state: State<'_, AppState>,
    client_id: String,
    client_secret: String,
    username: String,
    password: String,
) -> CommandResult<()> {
    mangadex::save_manga_dex_account(mangadex::MangaDexAccountCredentials {
        client_id,
        client_secret,
        username,
        password,
    })
    .map_err(to_error)?;
    state.client.clear_auth_invalid();
    Ok(())
}

#[tauri::command]
pub async fn test_mangadex_connection(
    state: State<'_, AppState>,
) -> CommandResult<mangadex::MangaDexAccountStatus> {
    mangadex::test_manga_dex_connection_with_client(&state.client).await
}

#[tauri::command]
pub fn disconnect_mangadex(state: State<'_, AppState>) -> CommandResult<()> {
    mangadex::disconnect_manga_dex().map_err(to_error)?;
    state.client.set_api_token(None);
    state.client.clear_auth_invalid();
    Ok(())
}

#[tauri::command]
pub fn get_mal_auth_status(state: State<'_, AppState>) -> CommandResult<MalAuthStatus> {
    let client_id = state
        .db
        .get_setting("mal_client_id")
        .map_err(to_error)?
        .or_else(|| std::env::var("MAL_CLIENT_ID").ok());
    let access_token = secure_store::get("mal_access_token").map_err(to_error)?;
    let expires_at = state
        .db
        .get_setting("mal_token_expires_at")
        .map_err(to_error)?;

    Ok(MalAuthStatus {
        client_id,
        connected: access_token
            .as_deref()
            .map(|value| !value.is_empty())
            .unwrap_or(false),
        expires_at,
    })
}

#[tauri::command]
pub async fn connect_mal(
    state: State<'_, AppState>,
    client_id: Option<String>,
) -> CommandResult<MalOAuthResult> {
    let client_id = client_id
        .filter(|value| !value.trim().is_empty())
        .or_else(|| state.db.get_setting("mal_client_id").ok().flatten())
        .or_else(|| std::env::var("MAL_CLIENT_ID").ok())
        .ok_or_else(|| "MyAnimeList Client ID is required".to_string())?;

    let tokens = mal::authenticate(&client_id).await.map_err(to_error)?;
    save_mal_tokens(&state, &client_id, tokens)?;

    Ok(MalOAuthResult {
        connected: true,
        expires_at: state
            .db
            .get_setting("mal_token_expires_at")
            .map_err(to_error)?,
    })
}

#[tauri::command]
pub async fn refresh_mal_token(state: State<'_, AppState>) -> CommandResult<MalOAuthResult> {
    let client_id = state
        .db
        .get_setting("mal_client_id")
        .map_err(to_error)?
        .or_else(|| std::env::var("MAL_CLIENT_ID").ok())
        .ok_or_else(|| "MyAnimeList Client ID is required".to_string())?;
    let refresh_token = secure_store::get("mal_refresh_token")
        .map_err(to_error)?
        .ok_or_else(|| "MyAnimeList refresh token is not available".to_string())?;

    let tokens = mal::refresh(&client_id, &refresh_token)
        .await
        .map_err(to_error)?;
    save_mal_tokens(&state, &client_id, tokens)?;

    Ok(MalOAuthResult {
        connected: true,
        expires_at: state
            .db
            .get_setting("mal_token_expires_at")
            .map_err(to_error)?,
    })
}

#[tauri::command]
pub fn disconnect_mal(state: State<'_, AppState>) -> CommandResult<()> {
    secure_store::delete("mal_access_token").map_err(to_error)?;
    secure_store::delete("mal_refresh_token").map_err(to_error)?;
    state
        .db
        .remove_setting("mal_token_expires_at")
        .map_err(to_error)?;
    Ok(())
}

#[tauri::command]
pub fn clear_cache(state: State<'_, AppState>, _older_than_days: Option<u32>) -> CommandResult<()> {
    state.cache.clear().map_err(to_error)
}

fn is_readable_now(value: &str) -> bool {
    chrono::DateTime::parse_from_rfc3339(value)
        .map(|date| date <= chrono::Utc::now())
        .unwrap_or(true)
}

fn to_error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn save_mal_tokens(
    state: &State<'_, AppState>,
    client_id: &str,
    tokens: mal::MalTokenSet,
) -> CommandResult<()> {
    state
        .db
        .set_setting("mal_client_id", client_id)
        .map_err(to_error)?;
    secure_store::set("mal_access_token", &tokens.access_token).map_err(to_error)?;
    if let Some(refresh_token) = tokens.refresh_token {
        secure_store::set("mal_refresh_token", &refresh_token).map_err(to_error)?;
    }
    state
        .db
        .set_setting("mal_token_expires_at", &tokens.expires_at)
        .map_err(to_error)?;
    Ok(())
}

#[tauri::command]
pub async fn get_mal_user() -> CommandResult<MalUser> {
    let token = secure_store::get("mal_access_token")
        .map_err(to_error)?
        .ok_or_else(|| "MyAnimeList is not connected".to_string())?;

    mal::get_user(&token).await.map_err(to_error)
}

#[tauri::command]
pub async fn get_mal_user_mangalist() -> CommandResult<Vec<MalListItem>> {
    let token = secure_store::get("mal_access_token")
        .map_err(to_error)?
        .ok_or_else(|| "MyAnimeList is not connected".to_string())?;

    mal::get_user_mangalist(&token).await.map_err(to_error)
}

#[tauri::command]
pub async fn get_mal_ranking() -> CommandResult<Vec<MalRankingManga>> {
    let token = secure_store::get("mal_access_token")
        .map_err(to_error)?
        .ok_or_else(|| "MyAnimeList is not connected".to_string())?;

    mal::get_ranking(&token).await.map_err(to_error)
}

#[tauri::command]
pub async fn update_mal_list_status(
    manga_id: i64,
    status: String,
    num_chapters_read: i32,
    score: Option<i32>,
) -> CommandResult<()> {
    let token = secure_store::get("mal_access_token")
        .map_err(to_error)?
        .ok_or_else(|| "MyAnimeList is not connected".to_string())?;

    mal::update_list_status(&token, manga_id, &status, num_chapters_read, score)
        .await
        .map_err(to_error)
}

#[tauri::command]
pub fn get_categories(state: State<'_, AppState>) -> CommandResult<Vec<Category>> {
    state.db.get_categories().map_err(to_error)
}

#[tauri::command]
pub fn create_category(
    state: State<'_, AppState>,
    id: String,
    name: String,
    color: String,
    icon: String,
    sort_order: i32,
) -> CommandResult<()> {
    let category = Category {
        id,
        name,
        color,
        icon,
        sort_order,
    };
    state.db.upsert_category(&category).map_err(to_error)
}

#[tauri::command]
pub fn update_category(
    state: State<'_, AppState>,
    id: String,
    name: String,
    color: String,
    icon: String,
    sort_order: i32,
) -> CommandResult<()> {
    let category = Category {
        id,
        name,
        color,
        icon,
        sort_order,
    };
    state.db.upsert_category(&category).map_err(to_error)
}

#[tauri::command]
pub fn delete_category(state: State<'_, AppState>, id: String) -> CommandResult<()> {
    state.db.delete_category(&id).map_err(to_error)
}

#[tauri::command]
pub fn set_manga_categories(
    state: State<'_, AppState>,
    manga_id: String,
    category_ids: Vec<String>,
) -> CommandResult<()> {
    state
        .db
        .set_manga_categories(&manga_id, &category_ids)
        .map_err(to_error)
}

#[tauri::command]
pub fn add_manga_history(state: State<'_, AppState>, manga_id: String) -> CommandResult<()> {
    state.db.add_manga_history(&manga_id).map_err(to_error)
}

#[tauri::command]
pub fn get_history(state: State<'_, AppState>) -> CommandResult<Vec<HistoryEntry>> {
    state.db.get_history().map_err(to_error)
}

#[tauri::command]
pub fn clear_history(state: State<'_, AppState>) -> CommandResult<()> {
    state.db.clear_history().map_err(to_error)
}

#[tauri::command]
pub fn mark_previous_chapters_read(
    state: State<'_, AppState>,
    manga_id: String,
    language: String,
    chapter_id: String,
) -> CommandResult<Vec<String>> {
    state
        .db
        .mark_previous_chapters_read(&manga_id, &language, &chapter_id)
        .map_err(to_error)
}

#[tauri::command]
pub fn get_scanlator_groups(
    state: State<'_, AppState>,
    manga_id: String,
    language: String,
) -> CommandResult<Vec<String>> {
    state
        .db
        .get_scanlator_groups(&manga_id, &language)
        .map_err(to_error)
}

#[tauri::command]
pub fn toggle_chapter_bookmark(
    state: State<'_, AppState>,
    chapter_id: String,
) -> CommandResult<bool> {
    state
        .db
        .toggle_chapter_bookmark(&chapter_id)
        .map_err(to_error)
}

#[tauri::command]
pub fn set_chapter_page_offset(
    state: State<'_, AppState>,
    chapter_id: String,
    page_offset: i64,
) -> CommandResult<()> {
    state
        .db
        .set_chapter_page_offset(&chapter_id, page_offset)
        .map_err(to_error)
}

#[tauri::command]
pub fn resolve_reader_preferences(
    state: State<'_, AppState>,
    manga_id: String,
) -> CommandResult<ResolvedReaderPreferences> {
    state
        .db
        .resolve_reader_preferences(&manga_id)
        .map_err(to_error)
}

#[tauri::command]
pub fn save_manga_preferences(
    state: State<'_, AppState>,
    preferences: MangaPreferences,
) -> CommandResult<()> {
    state
        .db
        .save_manga_preferences(&preferences)
        .map_err(to_error)
}

#[tauri::command]
pub fn delete_manga_preferences(state: State<'_, AppState>, manga_id: String) -> CommandResult<()> {
    state
        .db
        .delete_manga_preferences(&manga_id)
        .map_err(to_error)
}

#[tauri::command]
pub fn list_sources() -> Vec<crate::sources::SourceMetadata> {
    let client = std::sync::Arc::new(
        crate::mangadex::MangaDexClient::new("Mangaba/0.2.0".to_string(), None)
            .unwrap_or_else(|_| panic!("failed to init mangadex client")),
    );
    let mut registry = crate::sources::SourceRegistry::new();
    registry.register(std::sync::Arc::new(crate::sources::MangaDexConnector::new(
        client,
    )));
    registry.list()
}

#[tauri::command]
pub fn last_reading_position(
    state: State<'_, AppState>,
) -> CommandResult<Option<crate::models::LastReadingPosition>> {
    state.db.last_reading_position().map_err(to_error)
}

#[cfg(all(target_os = "android", feature = "android-mal-validation"))]
#[tauri::command]
pub async fn sync_android_mal_progress(
    state: State<'_, AppState>,
    manga_id: String,
    chapter: u32,
) -> CommandResult<()> {
    let token = secure_store::get("mal_access_token")
        .map_err(to_error)?
        .ok_or_else(|| "Conecte sua conta MyAnimeList".to_string())?;
    let manga = state.client.get_manga(&manga_id).await.map_err(to_error)?;
    let id = manga
        .mal_id
        .ok_or_else(|| "Este mangá não tem vínculo com o MyAnimeList".to_string())?;
    reqwest::Client::new()
        .patch(format!(
            "https://api.myanimelist.net/v2/manga/{id}/my_list_status"
        ))
        .bearer_auth(token)
        .form(&[("num_chapters_read", chapter)])
        .send()
        .await
        .map_err(to_error)?
        .error_for_status()
        .map_err(to_error)?;
    Ok(())
}

#[tauri::command]
pub async fn manga_credits(
    state: State<'_, AppState>,
    manga_id: String,
) -> CommandResult<Vec<(String, String, String)>> {
    state.client.credits(&manga_id).await.map_err(to_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{MangaSortField, SortDirection};

    #[test]
    fn search_cache_key_isolates_sort_order_and_preserves_none() {
        let filters = MangaFilters {
            author_id: None,
            artist_id: None,
            original_language: None,
            status: None,
            content_ratings: vec!["safe".to_string(), "suggestive".to_string()],
            available_translated_language: Some("pt-br".to_string()),
            included_tags: vec![],
        };
        let k_none = search_cache_key("", &filters, None, 0, 24).unwrap();
        let k_pop = search_cache_key(
            "",
            &filters,
            Some(MangaSortOrder {
                field: MangaSortField::FollowedCount,
                direction: SortDirection::Desc,
            }),
            0,
            24,
        )
        .unwrap();
        let k_new = search_cache_key(
            "",
            &filters,
            Some(MangaSortOrder {
                field: MangaSortField::CreatedAt,
                direction: SortDirection::Desc,
            }),
            0,
            24,
        )
        .unwrap();
        let k_upd = search_cache_key(
            "",
            &filters,
            Some(MangaSortOrder {
                field: MangaSortField::LatestUploadedChapter,
                direction: SortDirection::Desc,
            }),
            0,
            24,
        )
        .unwrap();
        assert_ne!(k_none, k_pop);
        assert_ne!(k_pop, k_new);
        assert_ne!(k_new, k_upd);
        assert_ne!(k_pop, k_upd);
    }
}
