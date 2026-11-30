use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct HistoryEntry {
    pub manga: Manga,
    pub chapter: Option<Chapter>,
    pub accessed_at: String,
    pub entry_type: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub enum MangaSortField {
    Relevance,
    FollowedCount,
    CreatedAt,
    LatestUploadedChapter,
    UpdatedAt,
    Rating,
    Title,
    Year,
}

impl MangaSortField {
    pub fn as_query_key(self) -> &'static str {
        match self {
            Self::Relevance => "relevance",
            Self::FollowedCount => "followedCount",
            Self::CreatedAt => "createdAt",
            Self::LatestUploadedChapter => "latestUploadedChapter",
            Self::UpdatedAt => "updatedAt",
            Self::Rating => "rating",
            Self::Title => "title",
            Self::Year => "year",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub enum SortDirection {
    Asc,
    Desc,
}

impl SortDirection {
    pub fn as_query_value(self) -> &'static str {
        match self {
            Self::Asc => "asc",
            Self::Desc => "desc",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MangaSortOrder {
    pub field: MangaSortField,
    pub direction: SortDirection,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MangaTag {
    pub id: String,
    pub name_en: String,
    pub group: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MangaFilters {
    pub author_id: Option<String>,
    pub artist_id: Option<String>,
    pub original_language: Option<String>,
    pub status: Option<String>,
    pub content_ratings: Vec<String>,
    pub available_translated_language: Option<String>,
    #[serde(default)]
    pub included_tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MangaResult {
    pub id: String,
    pub title: String,
    pub description: Option<String>,
    pub author: Option<String>,
    pub cover_art_id: Option<String>,
    pub cover_filename: Option<String>,
    pub cover_url: Option<String>,
    pub status: String,
    pub original_language: Option<String>,
    pub followed: bool,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct Manga {
    pub id: String,
    pub title: String,
    pub description: Option<String>,
    pub author: Option<String>,
    pub cover_art_id: Option<String>,
    pub cover_filename: Option<String>,
    pub cover_url: Option<String>,
    pub status: String,
    pub original_language: Option<String>,
    pub followed: bool,
    pub created_at: String,
    pub updated_at: String,
    pub mal_id: Option<i64>,
    pub mal_score: Option<f64>,
    pub mal_status: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct Category {
    pub id: String,
    pub name: String,
    pub color: String,
    pub icon: String,
    pub sort_order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct FollowedManga {
    pub manga: Manga,
    pub preferred_language: String,
    pub unread_count: i64,
    pub last_checked_at: Option<String>,
    pub notify_enabled: bool,
    pub unread_chapters: Option<String>,
    pub category_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct Chapter {
    pub id: String,
    pub manga_id: String,
    pub volume: Option<String>,
    pub chapter: Option<String>,
    pub title: Option<String>,
    pub translated_language: String,
    pub scanlator_group: Option<String>,
    pub external_url: Option<String>,
    pub publish_at: Option<String>,
    pub readable_at: Option<String>,
    pub pages: Option<i64>,
    pub read: bool,
    pub is_new: bool,
    pub bookmarked: bool,
    pub page_offset: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MangaPreferences {
    pub manga_id: String,
    pub reading_mode: Option<String>,
    pub page_offset_default: Option<i64>,
    pub crop_borders: Option<bool>,
    pub filters_json: Option<String>,
    pub bg_color: Option<String>,
    pub direction: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ResolvedReaderPreferences {
    pub reading_mode: String,
    pub page_offset_default: i64,
    pub crop_borders: bool,
    pub filters_json: String,
    pub bg_color: String,
    pub direction: String,
    pub has_manga_override: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ReadingProgress {
    pub chapter_id: String,
    pub page_index: i64,
    pub completed: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct AppSettings {
    pub default_language: String,
    pub update_interval_minutes: i64,
    pub content_ratings: Vec<String>,
    pub user_agent: String,
    pub theme: String,
    pub reader_mode: String,
    pub reader_layout: String,
    pub reader_fit: String,
    pub api_token: Option<String>,
    pub mal_client_id: Option<String>,
    pub hide_empty_uncategorized: bool,
    pub mal_sync_on_read: bool,
    pub mal_sync_on_complete: bool,
    pub mal_ask_before_sync: bool,
    pub mal_sync_score: bool,
    pub chapters_hide_read: bool,
    pub reader_crop_borders: bool,
    pub reader_filters_json: String,
    pub reader_bg_color: String,
    pub reader_direction: String,
    #[serde(default = "default_avg_minutes_per_chapter")]
    #[ts(type = "number")]
    pub avg_minutes_per_chapter: i32,
}

fn default_avg_minutes_per_chapter() -> i32 {
    5
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct SyncStatus {
    pub is_syncing: bool,
    pub last_sync: Option<String>,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MalAuthStatus {
    pub client_id: Option<String>,
    pub connected: bool,
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MalOAuthResult {
    pub connected: bool,
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MalUser {
    pub name: String,
    pub picture: String,
    pub joined_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MalListStatus {
    pub status: String,
    pub score: i32,
    pub num_volumes_read: i32,
    pub num_chapters_read: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MalPicture {
    pub medium: String,
    pub large: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MalNode {
    pub id: i64,
    pub title: String,
    pub main_picture: Option<MalPicture>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MalListItem {
    pub node: MalNode,
    pub list_status: MalListStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MalListResponse {
    pub data: Vec<MalListItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MalGenre {
    pub id: i32,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct MalRankingManga {
    pub id: i64,
    pub title: String,
    pub main_picture: Option<MalPicture>,
    pub mean: Option<f64>,
    pub genres: Option<Vec<MalGenre>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MalRankingItem {
    pub node: MalRankingManga,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MalRankingResponse {
    pub data: Vec<MalRankingItem>,
}

#[derive(serde::Serialize)]
pub struct LastReadingPosition {
    pub manga_id: String,
    pub chapter_id: String,
    pub title: String,
    pub page: i64,
}
