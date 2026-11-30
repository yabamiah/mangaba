#[cfg(target_os = "android")]
mod android_integration;
mod backup;
#[cfg(not(target_os = "android"))]
mod backup_commands;
mod cache;
mod commands;
mod database;
mod local_source;
mod mal;
mod mangadex;
mod mangadex_logs;
mod models;
mod notifications;
mod peer;
#[cfg(not(target_os = "android"))]
mod profile_commands;
mod profile_models;
mod rate_limiter;
mod reading_home;
mod scheduler;
mod secure_store;
mod sources;

use anyhow::Context;
use cache::ApiCache;
use database::Database;
use mangadex::MangaDexClient;
use scheduler::SyncScheduler;
use tauri::Manager;

pub struct AppState {
    pub db: Database,
    pub maintenance: tokio::sync::RwLock<()>,
    pub client: MangaDexClient,
    pub cache: ApiCache,
    pub scheduler: SyncScheduler,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = dotenvy::dotenv();

    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(android_integration::plugin())
        .plugin(tauri_plugin_barcode_scanner::init());
    builder
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .context("failed to resolve app data dir")?;
            std::fs::create_dir_all(&data_dir)?;
            #[cfg(not(target_os = "android"))]
            let _ = profile_commands::provision_profile_ai_skill(&data_dir.join("profile-custom"));

            let db = Database::open(data_dir.join("mangaba.sqlite"))?;
            let cache = ApiCache::open(data_dir.join("api-cache"))?;
            let user_agent = db
                .get_setting("user_agent")?
                .unwrap_or_else(|| "Mangaba/0.1.0 (+local desktop app)".to_string());
            for key in ["api_token", "mal_access_token", "mal_refresh_token"] {
                if let Some(legacy_value) = db.get_setting(key)? {
                    if secure_store::get(key)?.is_none() {
                        secure_store::set(key, &legacy_value)?;
                    }
                    db.remove_setting(key)?;
                }
            }
            // Remote requests resolve credentials lazily. Local reading needs only SQLite.
            let client = MangaDexClient::new(user_agent, None)?;
            let scheduler = SyncScheduler::new();

            app.manage(peer::PeerSync::default());
            app.manage(AppState {
                maintenance: tokio::sync::RwLock::new(()),
                db,
                client,
                cache,
                scheduler,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(not(target_os = "android"))]
            backup_commands::export_backup,
            #[cfg(not(target_os = "android"))]
            backup_commands::open_backup,
            #[cfg(not(target_os = "android"))]
            backup_commands::import_backup,
            commands::search_manga,
            commands::get_manga_tags,
            commands::hydrate_followed_manga_tags,
            commands::get_manga,
            commands::get_manga_by_url,
            commands::follow_manga,
            commands::unfollow_manga,
            commands::set_manga_notifications,
            commands::get_followed_manga,
            commands::list_followed_manga,
            commands::sync_manga_chapters,
            commands::sync_all_followed,
            peer::peer_status,
            peer::peer_addresses,
            peer::peer_list,
            peer::peer_forget,
            peer::peer_host,
            peer::peer_receive,
            peer::peer_decide,
            local_source::stage_local_page,
            local_source::local_author_titles,
            local_source::edit_local_manga,
            local_source::delete_local_manga,
            local_source::finish_local_import,
            local_source::discard_local_import,
            commands::manga_credits,
            commands::get_chapters,
            commands::get_chapter_languages,
            commands::get_sync_status,
            commands::get_chapter_pages,
            commands::download_chapter_page,
            commands::cache_chapter_page,
            commands::mark_chapter_read,
            commands::mark_chapter_unread,
            commands::save_reading_progress,
            commands::get_reading_progress,
            commands::last_reading_position,
            reading_home::reading_home,
            reading_home::move_reading_shelf,
            commands::cache_manga_cover,
            commands::get_settings,
            commands::update_settings,
            mangadex_logs::get_mangadex_logs,
            commands::get_mangadex_account_status,
            commands::save_mangadex_credentials,
            commands::test_mangadex_connection,
            commands::disconnect_mangadex,
            commands::clear_cache,
            commands::get_mal_auth_status,
            #[cfg(any(not(target_os = "android"), feature = "android-mal-validation"))]
            commands::connect_mal,
            #[cfg(any(not(target_os = "android"), feature = "android-mal-validation"))]
            commands::refresh_mal_token,
            commands::disconnect_mal,
            commands::get_mal_user,
            commands::get_mal_user_mangalist,
            commands::get_mal_ranking,
            #[cfg(any(not(target_os = "android"), feature = "android-mal-validation"))]
            commands::update_mal_list_status,
            #[cfg(all(target_os = "android", feature = "android-mal-validation"))]
            commands::sync_android_mal_progress,
            commands::get_categories,
            commands::create_category,
            commands::update_category,
            commands::delete_category,
            commands::set_manga_categories,
            commands::add_manga_history,
            commands::get_history,
            commands::clear_history,
            commands::mark_previous_chapters_read,
            commands::get_scanlator_groups,
            commands::toggle_chapter_bookmark,
            commands::set_chapter_page_offset,
            commands::resolve_reader_preferences,
            commands::save_manga_preferences,
            commands::delete_manga_preferences,
            commands::list_sources,
            #[cfg(not(target_os = "android"))]
            profile_commands::get_user_profile,
            #[cfg(not(target_os = "android"))]
            profile_commands::save_user_profile,
            #[cfg(not(target_os = "android"))]
            profile_commands::reset_user_profile,
            #[cfg(not(target_os = "android"))]
            profile_commands::export_user_profile_json,
            #[cfg(not(target_os = "android"))]
            profile_commands::import_user_profile_json,
            #[cfg(not(target_os = "android"))]
            profile_commands::get_profile_showcase_data,
            #[cfg(not(target_os = "android"))]
            profile_commands::set_manga_reading_status,
            #[cfg(not(target_os = "android"))]
            profile_commands::set_manga_user_score,
            #[cfg(not(target_os = "android"))]
            profile_commands::add_user_favorite,
            #[cfg(not(target_os = "android"))]
            profile_commands::remove_user_favorite,
            #[cfg(not(target_os = "android"))]
            profile_commands::sync_mangadex_profile,
            #[cfg(not(target_os = "android"))]
            profile_commands::open_external_url,
            #[cfg(not(target_os = "android"))]
            profile_commands::import_profile_image,
            #[cfg(not(target_os = "android"))]
            profile_commands::list_profile_custom_files,
            #[cfg(not(target_os = "android"))]
            profile_commands::read_profile_custom_file,
            #[cfg(not(target_os = "android"))]
            profile_commands::save_profile_custom_file,
            #[cfg(not(target_os = "android"))]
            profile_commands::delete_profile_custom_file,
            #[cfg(not(target_os = "android"))]
            profile_commands::install_miel_preset,
            #[cfg(not(target_os = "android"))]
            profile_commands::get_profile_ai_skill
        ])
        .run(tauri::generate_context!())
        .expect("error while running Mangaba");
}
