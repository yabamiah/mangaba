use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use ts_rs::TS;

/// Achievement tier thresholds (history-derived, never stored in user_profile JSON).
pub const ACHIEVEMENT_CHAPTER_TIERS: &[i32] = &[1, 10, 50, 100, 500, 1000];
pub const ACHIEVEMENT_REREAD_TIERS: &[i32] = &[1, 5];
pub const ACHIEVEMENT_STREAK_TIERS: &[i32] = &[3, 7, 30];

pub const CANONICAL_STATUSES: &[&str] = &[
    "reading",
    "completed",
    "on_hold",
    "dropped",
    "plan_to_read",
    "re_reading",
];

pub fn normalize_reading_status(raw: &str) -> Option<&'static str> {
    let normalized = raw.trim().to_ascii_lowercase().replace(['-', ' '], "_");
    match normalized.as_str() {
        "reading" | "currently_reading" | "current" => Some("reading"),
        "completed" | "complete" => Some("completed"),
        "on_hold" | "paused" | "hold" => Some("on_hold"),
        "dropped" => Some("dropped"),
        "plan_to_read" | "planning" | "planned" => Some("plan_to_read"),
        "re_reading" | "rereading" => Some("re_reading"),
        _ => None,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ProfileConfigV2 {
    #[serde(rename = "schemaVersion")]
    pub schema_version: u32,
    pub theme: ProfileTheme,
    pub banner: ProfileBanner,
    pub avatar: ProfileAvatar,
    pub sidebar: Vec<String>,
    pub blocks: Vec<ProfileBlock>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub identity: Option<ProfileIdentity>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub links: Option<Vec<ProfileExternalLink>>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub customization: Option<ProfileCustomization>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ProfileTheme {
    pub accent: String,
    pub mode: String,
    pub radius: String,
    pub font: String,
    pub background: ProfileBackground,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ProfileBackground {
    #[serde(rename = "type")]
    pub bg_type: String,
    pub value: String,
    pub image: Option<String>,
    pub overlay: f64,
    pub blur: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ProfileBanner {
    #[serde(rename = "type")]
    pub banner_type: String,
    pub src: Option<String>,
    pub position: String,
    #[serde(rename = "mangaId")]
    #[serde(alias = "manga_id", default, skip_serializing_if = "Option::is_none")]
    #[ts(rename = "mangaId", optional)]
    pub manga_id: Option<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub blur: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ProfileAvatar {
    pub src: Option<String>,
    pub fallback: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub shape: Option<String>,
    #[serde(rename = "useInAppHeader")]
    #[serde(
        alias = "use_in_app_header",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(rename = "useInAppHeader", optional)]
    pub use_in_app_header: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq, Default)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ProfileIdentity {
    #[serde(rename = "displayName")]
    #[serde(
        alias = "display_name",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(rename = "displayName", optional)]
    pub display_name: Option<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub handle: Option<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub status: Option<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub location: Option<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub gender: Option<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub birthday: Option<String>,
    #[serde(rename = "joinedAt")]
    #[serde(alias = "joined_at", default, skip_serializing_if = "Option::is_none")]
    #[ts(rename = "joinedAt", optional)]
    pub joined_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ProfileExternalLink {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq, Default)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ProfileCustomization {
    #[serde(rename = "activeTheme")]
    #[serde(
        alias = "active_theme",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(rename = "activeTheme", optional)]
    pub active_theme: Option<String>,
    #[serde(rename = "activeSnippets")]
    #[serde(
        alias = "active_snippets",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(rename = "activeSnippets", optional)]
    pub active_snippets: Option<Vec<String>>,
    #[serde(rename = "activeLayout")]
    #[serde(
        alias = "active_layout",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(rename = "activeLayout", optional)]
    pub active_layout: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ProfileHighlightItem {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tag: Option<String>,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(tag = "type")]
pub enum ProfileBlock {
    #[serde(rename = "about")]
    About {
        id: String,
        visible: bool,
        title: String,
        markdown: String,
    },
    #[serde(rename = "mangaGrid")]
    MangaGrid {
        id: String,
        visible: bool,
        title: String,
        source: String,
        limit: u32,
        columns: u32,
    },
    #[serde(rename = "stats")]
    Stats {
        id: String,
        visible: bool,
        show: Vec<String>,
    },
    #[serde(rename = "favorites")]
    Favorites {
        id: String,
        visible: bool,
        tabs: Vec<String>,
    },
    #[serde(rename = "callout")]
    Callout {
        id: String,
        visible: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        markdown: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        body: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        variant: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        icon: Option<String>,
    },
    #[serde(rename = "highlightList")]
    HighlightList {
        id: String,
        visible: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        source: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        items: Option<Vec<ProfileHighlightItem>>,
    },
    #[serde(rename = "decorativeImage")]
    DecorativeImage {
        id: String,
        visible: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        src: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        alt: Option<String>,
    },
    #[serde(rename = "divider")]
    Divider { id: String, visible: bool },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct UserProfilePayload {
    pub profile: ProfileConfigV2,
    pub migrated_from_v1: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS, PartialEq, Eq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ProfileStatusCounts {
    pub reading: i32,
    pub completed: i32,
    pub on_hold: i32,
    pub dropped: i32,
    pub plan_to_read: i32,
    pub re_reading: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ProfileMangaCard {
    pub id: String,
    pub title: String,
    pub cover_url: Option<String>,
    pub cover_filename: Option<String>,
    pub reading_status: String,
    pub user_score: Option<f64>,
    pub status_updated_at: Option<String>,
    pub followed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ProfileRecentUpdate {
    pub manga_id: String,
    pub manga_title: String,
    pub cover_url: Option<String>,
    pub cover_filename: Option<String>,
    pub updated_at: String,
    pub reading_status: String,
    pub chapter_number: Option<String>,
    pub chapter_title: Option<String>,
    pub user_score: Option<f64>,
    pub update_kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ProfileAchievement {
    pub id: String,
    pub category: String,
    pub title: String,
    pub description: String,
    pub unlocked: bool,
    pub progress: i32,
    pub target: i32,
    pub unlocked_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct UserFavorite {
    pub id: String,
    pub category: String,
    pub target_id: String,
    pub name: String,
    pub subtitle: Option<String>,
    pub image_url: Option<String>,
    pub source: String,
    pub sort_order: i32,
    pub created_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct ProfileFavoritesByCategory {
    pub manga: Vec<UserFavorite>,
    pub characters: Vec<UserFavorite>,
    pub authors: Vec<UserFavorite>,
    pub groups: Vec<UserFavorite>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ProfileShowcaseData {
    pub status_counts: ProfileStatusCounts,
    pub total_entries: i32,
    pub chapters: i32,
    pub volumes: i32,
    pub days: f64,
    pub avg_minutes_per_chapter: i32,
    pub is_estimated: bool,
    pub mean_score: Option<f64>,
    pub reread: i32,
    pub recent_updates: Vec<ProfileRecentUpdate>,
    pub manga_by_status: HashMap<String, Vec<ProfileMangaCard>>,
    pub achievements: Vec<ProfileAchievement>,
    pub favorites: ProfileFavoritesByCategory,
    pub sync_state: String,
    pub username: Option<String>,
    pub joined_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ProfileSyncResult {
    pub sync_state: String,
    pub synced: bool,
    pub username: Option<String>,
    pub synced_follows: i32,
    pub synced_statuses: i32,
    pub synced_groups: i32,
    pub synced_ratings: i32,
    pub warnings: Vec<String>,
    pub synced_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ProfileAssetRef {
    pub filename: String,
    pub relative_path: String,
    pub local_path: String,
    pub mime_type: String,
    #[ts(type = "number")]
    pub size_bytes: u64,
    pub data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct CustomFileEntry {
    pub kind: String,
    pub filename: String,
    pub relative_path: String,
    #[ts(type = "number")]
    pub size_bytes: u64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct CustomFilesCatalog {
    pub root_dir: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub skill_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub temp_skill_path: Option<String>,
    pub themes: Vec<CustomFileEntry>,
    pub snippets: Vec<CustomFileEntry>,
    pub layouts: Vec<CustomFileEntry>,
    pub assets: Vec<CustomFileEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ProfileAiSkillInfo {
    pub skill_path: String,
    pub temp_skill_path: String,
    pub custom_root_dir: String,
    pub skill_content: String,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct AiCssThemeDraft {
    pub filename: String,
    pub content: String,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq, Default)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct AiThemePatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub accent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub radius: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub font: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub background: Option<ProfileBackground>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct AiCustomizationDraft {
    pub summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub theme_patch: Option<AiThemePatch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub css_theme: Option<AiCssThemeDraft>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub layout_filename: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub about_markdown: Option<String>,
}
