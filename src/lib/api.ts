import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  Category,
  Chapter,
  FollowedManga,
  Manga,
  MangaFilters,
  MangaResult,
  MangaSortOrder,
  MangaTag,
  MalAuthStatus,
  MalOAuthResult,
  ReadingProgress,
  SyncStatus,
  MalUser,
  MalListItem,
  MalRankingManga,
  HistoryEntry,
  MangaDexAccountStatus,
  ProfileConfigV2,
  UserProfilePayload,
  ProfileShowcaseData,
  ProfileSyncResult,
  UserFavorite,
  ProfileAssetRef,
  ProfileAiSkillInfo,
  CustomFileEntry,
  CustomFilesCatalog,
} from "./bindings";
import type { MangaPreferences } from "./bindings/MangaPreferences";
import type { ResolvedReaderPreferences } from "./bindings/ResolvedReaderPreferences";

const isTauri = "__TAURI_INTERNALS__" in window;

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (isTauri) {
    return tauriInvoke<T>(command, args);
  }
  throw new Error(`Comando ${command} indisponivel fora do Tauri. Execute com npm run tauri:dev para testar a integracao MangaDex.`);
}

export interface BackupPreview {
  kind: "library" | "categories";
  created_at: string;
  manga: number;
  categories: number;
  chapters: number;
  progress: number;
  history: number;
  manga_conflicts: number;
  category_conflicts: number;
}
export interface OpenedBackup { json: string; preview: BackupPreview }

export const api = {
  exportBackup(categoryIds: string[] | null) { return invoke<boolean>("export_backup", { categoryIds }); },
  openBackup() { return invoke<OpenedBackup | null>("open_backup"); },
  importBackup(json: string, replace: boolean) { return invoke<BackupPreview>("import_backup", { json, replace }); },
  searchManga(query: string, filters: MangaFilters, offset = 0, limit = 20, order?: MangaSortOrder) {
    return invoke<MangaResult[]>("search_manga", {
      query,
      filters,
      offset,
      limit,
      ...(order ? { order } : {}),
    });
  },
  getMangaTags() {
    return invoke<MangaTag[]>("get_manga_tags");
  },
  hydrateFollowedMangaTags() {
    return invoke<FollowedManga[]>("hydrate_followed_manga_tags");
  },
  getManga(mangaId: string) {
    return invoke<Manga>("get_manga", { mangaId });
  },
  getMangaByUrl(url: string) {
    return invoke<Manga>("get_manga_by_url", { url });
  },
  followManga(mangaId: string, language: string) {
    return invoke<void>("follow_manga", { mangaId, language });
  },
  unfollowManga(mangaId: string) {
    return invoke<void>("unfollow_manga", { mangaId });
  },
  setMangaNotifications(mangaId: string, enabled: boolean) {
    return invoke<void>("set_manga_notifications", { mangaId, enabled });
  },
  getFollowedManga(mangaId: string) {
    return invoke<FollowedManga | null>("get_followed_manga", { mangaId });
  },
  localAuthorTitles(author: string, query: string) {
    return invoke<Manga[]>("local_author_titles", {author,query});
  },
  listFollowedManga() {
    return invoke<FollowedManga[]>("list_followed_manga");
  },
  getChapterLanguages(mangaId: string) {
    return invoke<string[]>("get_chapter_languages", { mangaId });
  },
  syncMangaChapters(mangaId: string, force = false, language?: string) {
    return invoke<void>("sync_manga_chapters", { mangaId, force, language });
  },
  syncAllFollowed() {
    return invoke<void>("sync_all_followed");
  },
  getChapters(mangaId: string, language: string, chapterId?: string) {
    return invoke<Chapter[]>("get_chapters", { mangaId, language, chapterId });
  },
  getSyncStatus() {
    return invoke<SyncStatus>("get_sync_status");
  },
  cacheChapterPage(url: string) {
    return invoke<void>("cache_chapter_page", { url });
  },
  downloadChapterPage(url: string) {
    return invoke<ArrayBuffer>("download_chapter_page", { url });
  },
  getChapterPages(chapterId: string) {
    return invoke<string[]>("get_chapter_pages", { chapterId });
  },
  markChapterRead(chapterId: string) {
    return invoke<void>("mark_chapter_read", { chapterId });
  },
  markChapterUnread(chapterId: string) {
    return invoke<void>("mark_chapter_unread", { chapterId });
  },
  saveReadingProgress(chapterId: string, pageIndex: number) {
    return invoke<void>("save_reading_progress", { chapterId, pageIndex });
  },
  getReadingProgress(chapterId: string) {
    return invoke<ReadingProgress>("get_reading_progress", { chapterId });
  },
  cacheMangaCover(mangaId: string) {
    return invoke<string>("cache_manga_cover", { mangaId });
  },
  getSettings(includeAccounts = false) {
    return invoke<AppSettings>("get_settings", { includeAccounts });
  },
  updateSettings(nextSettings: Partial<AppSettings>) {
    return invoke<void>("update_settings", { settings: nextSettings });
  },
  clearCache(olderThanDays?: number) {
    return invoke<void>("clear_cache", { olderThanDays });
  },
  getMalAuthStatus() {
    return invoke<MalAuthStatus>("get_mal_auth_status");
  },
  getMangaDexAccountStatus() {
    return invoke<MangaDexAccountStatus>("get_mangadex_account_status");
  },
  saveMangaDexCredentials(credentials: { clientId: string; clientSecret: string; username: string; password: string }) {
    return invoke<void>("save_mangadex_credentials", { ...credentials });
  },
  testMangaDexConnection() {
    return invoke<MangaDexAccountStatus>("test_mangadex_connection");
  },
  disconnectMangaDex() {
    return invoke<void>("disconnect_mangadex");
  },
  connectMal(clientId?: string) {
    return invoke<MalOAuthResult>("connect_mal", { clientId });
  },
  refreshMalToken() {
    return invoke<MalOAuthResult>("refresh_mal_token");
  },
  disconnectMal() {
    return invoke<void>("disconnect_mal");
  },
  getMalUser() {
    return invoke<MalUser>("get_mal_user");
  },
  getMalUserMangalist() {
    return invoke<MalListItem[]>("get_mal_user_mangalist");
  },
  getMalRanking() {
    return invoke<MalRankingManga[]>("get_mal_ranking");
  },
  updateMalListStatus(mangaId: number, status: string, numChaptersRead: number, score?: number) {
    return invoke<void>("update_mal_list_status", { mangaId, status, numChaptersRead, score });
  },
  getCategories() {
    return invoke<Category[]>("get_categories");
  },
  createCategory(id: string, name: string, color: string, icon: string, sortOrder: number) {
    return invoke<void>("create_category", { id, name, color, icon, sortOrder });
  },
  updateCategory(id: string, name: string, color: string, icon: string, sortOrder: number) {
    return invoke<void>("update_category", { id, name, color, icon, sortOrder });
  },
  deleteCategory(id: string) {
    return invoke<void>("delete_category", { id });
  },
  setMangaCategories(mangaId: string, categoryIds: string[]) {
    return invoke<void>("set_manga_categories", { mangaId, categoryIds });
  },
  getHistory() {
    return invoke<HistoryEntry[]>("get_history");
  },
  clearHistory() {
    return invoke<void>("clear_history");
  },
  addMangaHistory(mangaId: string) {
    return invoke<void>("add_manga_history", { mangaId });
  },
  markPreviousChaptersRead(mangaId: string, language: string, chapterId: string) {
    return invoke<string[]>("mark_previous_chapters_read", { mangaId, language, chapterId });
  },
  getScanlatorGroups(mangaId: string, language: string) {
    return invoke<string[]>("get_scanlator_groups", { mangaId, language });
  },
  toggleChapterBookmark(chapterId: string) {
    return invoke<boolean>("toggle_chapter_bookmark", { chapterId });
  },
  setChapterPageOffset(chapterId: string, pageOffset: number) {
    return invoke<void>("set_chapter_page_offset", { chapterId, pageOffset });
  },
  resolveReaderPreferences(mangaId: string) {
    return invoke<ResolvedReaderPreferences>("resolve_reader_preferences", { mangaId });
  },
  saveMangaPreferences(preferences: Omit<MangaPreferences, "page_offset_default"> & { page_offset_default: number | null }) {
    return invoke<void>("save_manga_preferences", { preferences });
  },
  deleteMangaPreferences(mangaId: string) {
    return invoke<void>("delete_manga_preferences", { mangaId });
  },
  getMangaDexLogs() {
    return invoke<Array<{ time: string; operation: string; result: string }>>("get_mangadex_logs");
  },
  getUserProfile() {
    return invoke<UserProfilePayload>("get_user_profile");
  },
  saveUserProfile(data: ProfileConfigV2) {
    return invoke<UserProfilePayload>("save_user_profile", { data });
  },
  resetUserProfile() {
    return invoke<UserProfilePayload>("reset_user_profile");
  },
  exportUserProfileJson() {
    return invoke<string>("export_user_profile_json");
  },
  importUserProfileJson(rawJson: string) {
    return invoke<UserProfilePayload>("import_user_profile_json", { rawJson });
  },
  getProfileShowcaseData() {
    return invoke<ProfileShowcaseData>("get_profile_showcase_data");
  },
  setMangaReadingStatus(mangaId: string, status: string) {
    return invoke<void>("set_manga_reading_status", { mangaId, status });
  },
  setMangaUserScore(mangaId: string, score: number | null) {
    return invoke<void>("set_manga_user_score", { mangaId, score });
  },
  addUserFavorite(input: {
    category: "manga" | "characters" | "authors" | "groups";
    targetId: string;
    name: string;
    subtitle?: string | null;
    imageUrl?: string | null;
  }) {
    return invoke<UserFavorite>("add_user_favorite", {
      category: input.category,
      targetId: input.targetId,
      name: input.name,
      subtitle: input.subtitle ?? null,
      imageUrl: input.imageUrl ?? null,
    });
  },
  removeUserFavorite(id: string) {
    return invoke<void>("remove_user_favorite", { id });
  },
  syncMangaDexProfile() {
    return invoke<ProfileSyncResult>("sync_mangadex_profile");
  },
  openExternalUrl(url: string) {
    return invoke<void>("open_external_url", { url });
  },
  importProfileImage(options?: {
    filePath?: string | null;
    bytesBase64?: string | null;
    filename?: string | null;
  }) {
    return invoke<ProfileAssetRef>("import_profile_image", {
      filePath: options?.filePath ?? null,
      bytesBase64: options?.bytesBase64 ?? null,
      filename: options?.filename ?? null,
    });
  },
  listProfileCustomFiles() {
    return invoke<CustomFilesCatalog>("list_profile_custom_files");
  },
  readProfileCustomFile(kind: "theme" | "snippet" | "layout", filename: string) {
    return invoke<string>("read_profile_custom_file", { kind, filename });
  },
  saveProfileCustomFile(kind: "theme" | "snippet" | "layout", filename: string, content: string) {
    return invoke<CustomFileEntry>("save_profile_custom_file", { kind, filename, content });
  },
  deleteProfileCustomFile(kind: "theme" | "snippet" | "layout" | "asset", filename: string) {
    return invoke<void>("delete_profile_custom_file", { kind, filename });
  },
  installMielPreset() {
    return invoke<CustomFilesCatalog>("install_miel_preset");
  },
  getProfileAiSkill() {
    return invoke<ProfileAiSkillInfo>("get_profile_ai_skill");
  },
};

export function extractMangaDexId(input: string): string | null {
  return input.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] ?? null;
}
