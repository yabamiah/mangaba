export type ContentRating = "safe" | "suggestive" | "erotica" | "pornographic";
export type MangaStatus = "ongoing" | "completed" | "hiatus" | "cancelled" | "unknown";
export type ReaderMode = "scroll" | "single" | "rtl";
export type ThemeMode = "light" | "dark" | "system";
export interface Category {
  id: string;
  name: string;
  color: string;
  icon: string;
  sort_order: number;
}

export interface MangaFilters {
  author_id?: string;
  artist_id?: string;
  original_language?: string;
  status?: MangaStatus | "any";
  content_ratings: ContentRating[];
  available_translated_language?: string;
  included_tags?: string[];
}

export interface MangaResult {
  id: string;
  title: string;
  description?: string;
  author?: string;
  cover_art_id?: string;
  cover_filename?: string;
  cover_url?: string;
  status: MangaStatus;
  original_language?: string;
  followed: boolean;
  mal_id?: number | null;
  mal_score?: number | null;
  mal_status?: string | null;
  tags?: string[];
}

export interface Manga extends MangaResult {
  created_at: string;
  updated_at: string;
}

export interface FollowedManga {
  manga: Manga;
  preferred_language: string;
  unread_count: number;
  last_checked_at?: string;
  notify_enabled: boolean;
  unread_chapters?: string | null;
  category_ids: string[];
}

export interface Chapter {
  id: string;
  manga_id: string;
  volume?: string;
  chapter?: string;
  title?: string;
  translated_language: string;
  scanlator_group?: string;
  external_url?: string;
  publish_at?: string;
  readable_at?: string;
  pages?: number;
  read: boolean;
  is_new: boolean;
  bookmarked?: boolean;
  page_offset?: number;
}

export interface ReadingProgress {
  chapter_id: string;
  page_index: number;
  completed: boolean;
  updated_at: string;
}

export interface SyncStatus {
  is_syncing: boolean;
  last_sync?: string;
  errors: string[];
}

export interface AppSettings {
  default_language: string;
  update_interval_minutes: number;
  content_ratings: ContentRating[];
  user_agent: string;
  theme: ThemeMode;
  reader_mode: ReaderMode;
  reader_layout: string;
  reader_fit: string;
  api_token?: string | null;
  mal_client_id?: string | null;
  hide_empty_uncategorized?: boolean;
  chapters_hide_read?: boolean;
  reader_crop_borders?: boolean;
  reader_filters_json?: string;
  reader_bg_color?: string;
  reader_direction?: string;
  avg_minutes_per_chapter?: number;
}

export interface MalAuthStatus {
  client_id?: string | null;
  connected: boolean;
  expires_at?: string | null;
}

export interface MangaDexAccountStatus {
  configured: boolean;
  connected: boolean;
  client_id: string | null;
  username: string | null;
}

export interface MalOAuthResult {
  connected: boolean;
  expires_at?: string | null;
}

export interface MalUser {
  name: string;
  picture: string;
  joined_at?: string | null;
}

export interface MalListStatus {
  status: string;
  score: number;
  num_volumes_read: number;
  num_chapters_read: number;
}

export interface MalPicture {
  medium: string;
  large: string;
}

export interface MalNode {
  id: number;
  title: string;
  main_picture?: MalPicture | null;
}

export interface MalListItem {
  node: MalNode;
  list_status: MalListStatus;
}

export interface MalGenre {
  id: number;
  name: string;
}

export interface MalRankingManga {
  id: number;
  title: string;
  main_picture?: MalPicture | null;
  mean?: number | null;
  genres?: MalGenre[] | null;
}

export interface HistoryEntry {
  manga: Manga;
  chapter?: Chapter | null;
  accessed_at: string;
  entry_type: string;
}

export type { MangaSortField } from "./bindings/MangaSortField";
export type { SortDirection } from "./bindings/SortDirection";
export type { MangaSortOrder } from "./bindings/MangaSortOrder";
export type { MangaTag } from "./bindings/MangaTag";
export type { AiCssThemeDraft } from "./bindings/AiCssThemeDraft";
export type { AiCustomizationDraft } from "./bindings/AiCustomizationDraft";
export type { AiThemePatch } from "./bindings/AiThemePatch";
export type { CustomFileEntry } from "./bindings/CustomFileEntry";
export type { CustomFilesCatalog } from "./bindings/CustomFilesCatalog";
export type { ProfileAchievement } from "./bindings/ProfileAchievement";
export type { ProfileAiSkillInfo } from "./bindings/ProfileAiSkillInfo";
export type { ProfileAssetRef } from "./bindings/ProfileAssetRef";
export type { ProfileAvatar } from "./bindings/ProfileAvatar";
export type { ProfileBackground } from "./bindings/ProfileBackground";
export type { ProfileBanner } from "./bindings/ProfileBanner";
export type { ProfileBlock } from "./bindings/ProfileBlock";
export type { ProfileConfigV2 } from "./bindings/ProfileConfigV2";
export type { ProfileCustomization } from "./bindings/ProfileCustomization";
export type { ProfileExternalLink } from "./bindings/ProfileExternalLink";
export type { ProfileFavoritesByCategory } from "./bindings/ProfileFavoritesByCategory";
export type { ProfileHighlightItem } from "./bindings/ProfileHighlightItem";
export type { ProfileIdentity } from "./bindings/ProfileIdentity";
export type { ProfileMangaCard } from "./bindings/ProfileMangaCard";
export type { ProfileRecentUpdate } from "./bindings/ProfileRecentUpdate";
export type { ProfileShowcaseData } from "./bindings/ProfileShowcaseData";
export type { ProfileStatusCounts } from "./bindings/ProfileStatusCounts";
export type { ProfileSyncResult } from "./bindings/ProfileSyncResult";
export type { ProfileTheme } from "./bindings/ProfileTheme";
export type { UserFavorite } from "./bindings/UserFavorite";
export type { UserProfilePayload } from "./bindings/UserProfilePayload";
