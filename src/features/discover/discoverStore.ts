import type { DiscoverTab } from "../../app/navigation";
import { api } from "../../lib/api";
import type { ContentRating, MangaResult, MangaSortOrder, MangaTag } from "../../lib/bindings";
import type { RecommendationItem } from "./genres";

export const OVERVIEW_COUNT = 6;
export const PAGE_SIZE = 24;

export const DISCOVER_TABS: readonly DiscoverTab[] = ["popular", "new", "updated"] as const;

export const DISCOVER_TAB_ORDER: Record<DiscoverTab, MangaSortOrder> = {
  popular: { field: "followedCount", direction: "desc" },
  new: { field: "createdAt", direction: "desc" },
  updated: { field: "latestUploadedChapter", direction: "desc" },
};

export interface DiscoverPrefs {
  language: string;
  contentRatings: ContentRating[];
}

export interface CatalogQueryCacheEntry {
  items: MangaResult[];
  hasMore: boolean;
  loadedPages: number;
}

export interface RecommendationCacheEntry {
  mode: "suggestions" | "explore_genres";
  suggestions: RecommendationItem[];
  genres: MangaTag[];
}

let tagsCatalogCache: MangaTag[] | null = null;
let tagsCatalogPromise: Promise<MangaTag[]> | null = null;
let lastActiveTab: DiscoverTab = "popular";

const catalogCache = new Map<string, CatalogQueryCacheEntry>();
const recommendationCache = new Map<string, RecommendationCacheEntry>();
const verticalScrollByViewKey = new Map<string, { windowY: number; containerTop: number }>();
const horizontalScrollByTab = new Map<DiscoverTab, number>();

export function buildPrefsKey(prefs: DiscoverPrefs): string {
  const ratings = [...prefs.contentRatings].sort().join(",");
  return `${prefs.language}|${ratings}`;
}

export function buildCatalogKey(tab: DiscoverTab, prefs: DiscoverPrefs, tagId?: string): string {
  return `${tab}::${buildPrefsKey(prefs)}::${tagId ?? ""}`;
}

export function buildViewScrollKey(view: "overview" | "listing", tab: DiscoverTab, tagId?: string): string {
  return `${view}::${tab}::${tagId ?? ""}`;
}

export function getLastActiveTab(): DiscoverTab {
  return lastActiveTab;
}

export function setLastActiveTab(tab: DiscoverTab): void {
  lastActiveTab = tab;
}

export function getCachedTagsCatalog(): MangaTag[] | null {
  return tagsCatalogCache;
}

export async function loadTagsCatalogOnce(forceRefresh = false): Promise<MangaTag[]> {
  if (!forceRefresh && tagsCatalogCache) {
    return tagsCatalogCache;
  }
  if (!tagsCatalogPromise || forceRefresh) {
    tagsCatalogPromise = api
      .getMangaTags()
      .then((tags) => {
        tagsCatalogCache = tags;
        return tags;
      })
      .finally(() => {
        tagsCatalogPromise = null;
      });
  }
  return tagsCatalogPromise;
}

export function getCatalogCacheEntry(key: string): CatalogQueryCacheEntry | undefined {
  return catalogCache.get(key);
}

export function setCatalogCacheEntry(key: string, entry: CatalogQueryCacheEntry): void {
  catalogCache.set(key, entry);
}

export function getRecommendationCacheEntry(key: string): RecommendationCacheEntry | undefined {
  return recommendationCache.get(key);
}

export function setRecommendationCacheEntry(key: string, entry: RecommendationCacheEntry): void {
  recommendationCache.set(key, entry);
}

export function getSavedVerticalScroll(viewKey: string): { windowY: number; containerTop: number } {
  return verticalScrollByViewKey.get(viewKey) ?? { windowY: 0, containerTop: 0 };
}

export function saveVerticalScroll(viewKey: string, windowY: number, containerTop: number): void {
  verticalScrollByViewKey.set(viewKey, { windowY, containerTop });
}

export function getSavedHorizontalScroll(tab: DiscoverTab): number {
  return horizontalScrollByTab.get(tab) ?? 0;
}

export function saveHorizontalScroll(tab: DiscoverTab, scrollLeft: number): void {
  horizontalScrollByTab.set(tab, scrollLeft);
}

export function resetDiscoverSessionForTest(): void {
  tagsCatalogCache = null;
  tagsCatalogPromise = null;
  lastActiveTab = "popular";
  catalogCache.clear();
  recommendationCache.clear();
  verticalScrollByViewKey.clear();
  horizontalScrollByTab.clear();
}
