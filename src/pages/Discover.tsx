import { onBackButtonPress } from "@tauri-apps/api/app";
import { Button, Card, CardContent } from "@pequiplan/ui";
import { ArrowLeft, ChevronRight, Compass, Sparkles, Tag, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isAndroid } from "../app/android";
import type { DiscoverTab, RouteState } from "../app/navigation";
import { EmptyState } from "../components/EmptyState";
import { MangaCover } from "../components/MangaCover";
import { Skeleton, SkeletonCover } from "../components/Skeleton";
import {
  buildCatalogKey,
  buildPrefsKey,
  buildViewScrollKey,
  DISCOVER_TAB_ORDER,
  DISCOVER_TABS,
  getCachedTagsCatalog,
  getCatalogCacheEntry,
  getLastActiveTab,
  getRecommendationCacheEntry,
  getSavedHorizontalScroll,
  getSavedVerticalScroll,
  loadTagsCatalogOnce,
  OVERVIEW_COUNT,
  PAGE_SIZE,
  saveHorizontalScroll,
  saveVerticalScroll,
  setCatalogCacheEntry,
  setLastActiveTab,
  setRecommendationCacheEntry,
  type CatalogQueryCacheEntry,
  type DiscoverPrefs,
  type RecommendationCacheEntry,
} from "../features/discover/discoverStore";
import {
  extractGenreTags,
  FALLBACK_MANGADEX_GENRE_TAGS,
  genreDisplayLabel,
  interleaveRecommendations,
  resolveTopLibraryGenres,
} from "../features/discover/genres";
import { api } from "../lib/api";
import type { ContentRating, MangaFilters, MangaResult, MangaTag } from "../lib/bindings";
import { chapterLanguageLabel, selectedChapterLanguages } from "../lib/chapterLanguage";

interface DiscoverPageProps {
  route: RouteState;
  onNavigate: (route: RouteState, options?: { replace?: boolean }) => void;
  onOpenManga: (mangaId: string) => void;
}

function normalizePrefs(
  language?: string | null,
  contentRatings?: ContentRating[] | null,
): DiscoverPrefs {
  const cleanLanguage = language?.trim() || "pt-br";
  const cleanRatings: ContentRating[] =
    contentRatings && contentRatings.length > 0 ? [...contentRatings] : ["safe", "suggestive"];
  return {
    language: cleanLanguage,
    contentRatings: cleanRatings,
  };
}

function buildCatalogFilters(prefs: DiscoverPrefs, tagId?: string): MangaFilters {
  return {
    content_ratings: prefs.contentRatings,
    available_translated_language: prefs.language,
    ...(tagId ? { included_tags: [tagId] } : {}),
  };
}

function mergeUniqueManga(existing: MangaResult[], incoming: MangaResult[]): MangaResult[] {
  const seen = new Set(existing.map((item) => item.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export function DiscoverPage(props: DiscoverPageProps) {
  const { t } = useTranslation();
  const [prefs, setPrefs] = useState<DiscoverPrefs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void api.getSettings()
      .then((settings) => {
        if (active) setPrefs(normalizePrefs(settings.default_language, settings.content_ratings));
      })
      .catch((cause) => {
        if (active) setError(String(cause));
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  if (prefs) return <DiscoverCatalog {...props} prefs={prefs} />;
  if (error !== null) {
    return (
      <div data-testid="discover-preferences-error">
        <EmptyState
          title={t("discover.preferences_error")}
          description={error}
          variant="error"
          action={{
            label: t("common.retry"),
            onClick: () => {
              setError(null);
              setAttempt((current) => current + 1);
            },
          }}
        />
      </div>
    );
  }
  return <div role="status" className="p-4 text-muted-foreground">{t("common.loading")}</div>;
}

function DiscoverCatalog({ route, onNavigate, onOpenManga, prefs }: DiscoverPageProps & { prefs: DiscoverPrefs }) {
  const { t, i18n } = useTranslation();

  const activeTab: DiscoverTab = route.discoverTab ?? getLastActiveTab();
  const view: "overview" | "listing" = route.discoverView === "listing" ? "listing" : "overview";
  const selectedTagId = route.discoverTag;
  const viewScrollKey = buildViewScrollKey(view, activeTab, selectedTagId);

  const catalogKey = buildCatalogKey(activeTab, prefs, selectedTagId);
  const [catalogEntry, setCatalogEntry] = useState<CatalogQueryCacheEntry | null>(
    () => getCatalogCacheEntry(catalogKey) ?? null,
  );
  const [catalogLoading, setCatalogLoading] = useState<boolean>(
    () => !getCatalogCacheEntry(catalogKey),
  );
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [catalogRetryNonce, setCatalogRetryNonce] = useState(0);

  const [tagsCatalog, setTagsCatalog] = useState<MangaTag[]>(() => getCachedTagsCatalog() ?? []);
  const [recState, setRecState] = useState<RecommendationCacheEntry | null>(null);
  const [recLoading, setRecLoading] = useState(true);
  const [recError, setRecError] = useState<string | null>(null);
  const [recRetryNonce, setRecRetryNonce] = useState(0);

  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const horizontalStripRef = useRef<HTMLDivElement>(null);
  const tabButtonRefs = useRef<Record<DiscoverTab, HTMLButtonElement | null>>({
    popular: null,
    new: null,
    updated: null,
  });
  const catalogRequestIdRef = useRef(0);
  const recRequestIdRef = useRef(0);

  useEffect(() => {
    setLastActiveTab(activeTab);
  }, [activeTab]);

  const persistCurrentScroll = useCallback(() => {
    saveVerticalScroll(
      viewScrollKey,
      window.scrollY || document.documentElement.scrollTop || 0,
      scrollAreaRef.current?.scrollTop ?? 0,
    );
    if (view === "overview" && horizontalStripRef.current) {
      saveHorizontalScroll(activeTab, horizontalStripRef.current.scrollLeft);
    }
  }, [activeTab, view, viewScrollKey]);

  useEffect(() => {
    const onScroll = () => persistCurrentScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
    };
  }, [persistCurrentScroll]);

  // 1) Load active tab catalog first (active tab request always fires before recommendations).
  useEffect(() => {
    const requestId = ++catalogRequestIdRef.current;
    const cached = getCatalogCacheEntry(catalogKey);
    if (cached) {
      setCatalogEntry(cached);
      setCatalogLoading(false);
      setCatalogError(null);
      setLoadingMore(false);
      setLoadMoreError(null);
      return;
    }

    setCatalogEntry(null);
    setCatalogLoading(true);
    setCatalogError(null);
    setLoadingMore(false);
    setLoadMoreError(null);

    const filters = buildCatalogFilters(prefs, selectedTagId);
    const order = DISCOVER_TAB_ORDER[activeTab];

    void api
      .searchManga("", filters, 0, PAGE_SIZE, order)
      .then((items) => {
        if (requestId !== catalogRequestIdRef.current) return;
        const entry: CatalogQueryCacheEntry = {
          items,
          hasMore: items.length === PAGE_SIZE,
          loadedPages: 1,
        };
        setCatalogCacheEntry(catalogKey, entry);
        setCatalogEntry(entry);
        setCatalogLoading(false);
      })
      .catch((err) => {
        if (requestId !== catalogRequestIdRef.current) return;
        setCatalogError(err instanceof Error ? err.message : String(err));
        setCatalogLoading(false);
      });
  }, [activeTab, catalogKey, catalogRetryNonce, prefs, selectedTagId]);

  // 2) Load genre tag catalog and personalized recommendations independently.
  useEffect(() => {
    let active = true;
    const requestId = ++recRequestIdRef.current;
    const shouldForceTags = recRetryNonce > 0 && !getCachedTagsCatalog();

    async function runRecommendations() {
      setRecError(null);
      setRecLoading(true);
      try {
        const activePrefs = prefs;

        let followed = await api.listFollowedManga();
        if (!active || requestId !== recRequestIdRef.current) return;

        const needsTagHydration = followed.some(
          (entry) => !entry.manga.id.startsWith("local-") && (entry.manga.tags?.length ?? 0) === 0,
        );
        if (needsTagHydration) {
          followed = await api.hydrateFollowedMangaTags().catch(() => followed);
          if (!active || requestId !== recRequestIdRef.current) return;
        }

        const catalog = await loadTagsCatalogOnce(shouldForceTags);
        if (!active || requestId !== recRequestIdRef.current) return;
        setTagsCatalog(catalog);

        const availableGenres = extractGenreTags(catalog);
        const fallbackGenres =
          availableGenres.length > 0 ? availableGenres : FALLBACK_MANGADEX_GENRE_TAGS;

        const savedIds = new Set(followed.map((entry) => entry.manga.id));
        const librarySignature = followed
          .map((entry) => `${entry.manga.id}:${(entry.manga.tags ?? []).join(",")}`)
          .sort()
          .join(";");
        const recCacheKey = `${buildPrefsKey(activePrefs)}::${librarySignature}::${i18n.language}`;

        const cachedRec = getRecommendationCacheEntry(recCacheKey);
        if (cachedRec && recRetryNonce === 0) {
          setRecState(cachedRec);
          setRecLoading(false);
          return;
        }

        if (followed.length === 0) {
          const entry: RecommendationCacheEntry = {
            mode: "explore_genres",
            suggestions: [],
            genres: fallbackGenres,
          };
          setRecommendationCacheEntry(recCacheKey, entry);
          setRecState(entry);
          setRecLoading(false);
          return;
        }

        const topGenres = resolveTopLibraryGenres(followed, catalog, 2, i18n.language);
        if (topGenres.length === 0) {
          const entry: RecommendationCacheEntry = {
            mode: "explore_genres",
            suggestions: [],
            genres: fallbackGenres,
          };
          setRecommendationCacheEntry(recCacheKey, entry);
          setRecState(entry);
          setRecLoading(false);
          return;
        }

        const perGenreResults = await Promise.all(
          topGenres.map(async (genre) => {
            const items = await api.searchManga(
              "",
              buildCatalogFilters(activePrefs, genre.id),
              0,
              20,
              DISCOVER_TAB_ORDER.popular,
            );
            return { genre, items };
          }),
        );
        if (!active || requestId !== recRequestIdRef.current) return;

        const suggestions = interleaveRecommendations(
          perGenreResults,
          savedIds,
          OVERVIEW_COUNT,
          i18n.language,
        );
        const entry: RecommendationCacheEntry =
          suggestions.length > 0
            ? { mode: "suggestions", suggestions, genres: fallbackGenres }
            : { mode: "explore_genres", suggestions: [], genres: fallbackGenres };

        setRecommendationCacheEntry(recCacheKey, entry);
        setRecState(entry);
        setRecLoading(false);
      } catch (err) {
        if (!active || requestId !== recRequestIdRef.current) return;
        setRecError(err instanceof Error ? err.message : String(err));
        setRecLoading(false);
      }
    }

    if (view === "overview" || selectedTagId) {
      void runRecommendations();
    } else {
      setRecLoading(false);
    }

    return () => {
      active = false;
    };
  }, [i18n.language, prefs, recRetryNonce, selectedTagId, view]);

  // Restore vertical & horizontal scroll positions when returning from details or switching views.
  useLayoutEffect(() => {
    if (catalogLoading) return;
    const savedVertical = getSavedVerticalScroll(viewScrollKey);
    const savedHorizontal = view === "overview" ? getSavedHorizontalScroll(activeTab) : 0;

    if (scrollAreaRef.current && savedVertical.containerTop > 0) {
      scrollAreaRef.current.scrollTop = savedVertical.containerTop;
    }
    if (savedVertical.windowY > 0 || window.scrollY > 0) {
      window.scrollTo(0, savedVertical.windowY);
    }
    if (view === "overview" && horizontalStripRef.current && savedHorizontal > 0) {
      horizontalStripRef.current.scrollLeft = savedHorizontal;
    }
  }, [activeTab, catalogLoading, view, viewScrollKey]);

  const exitListingToOverview = useCallback(() => {
    persistCurrentScroll();
    onNavigate({ page: "discover", discoverTab: activeTab });
  }, [activeTab, onNavigate, persistCurrentScroll]);

  useEffect(() => {
    if (!isAndroid || view !== "listing") return;
    const listener = onBackButtonPress(({ canGoBack }) => {
      if (canGoBack) {
        window.history.back();
      } else {
        exitListingToOverview();
      }
    });
    return () => {
      void listener.then((subscription) => subscription.unregister()).catch(() => {});
    };
  }, [exitListingToOverview, view]);

  const handleSelectTab = (nextTab: DiscoverTab) => {
    if (nextTab === activeTab) return;
    persistCurrentScroll();
    setLastActiveTab(nextTab);
    onNavigate(
      {
        ...route,
        page: "discover",
        discoverTab: nextTab,
        ...(view === "listing" ? { discoverView: "listing", discoverTag: selectedTagId } : {}),
      },
      { replace: true },
    );
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let targetIndex: number | null = null;
    if (event.key === "ArrowRight") {
      targetIndex = (currentIndex + 1) % DISCOVER_TABS.length;
    } else if (event.key === "ArrowLeft") {
      targetIndex = (currentIndex - 1 + DISCOVER_TABS.length) % DISCOVER_TABS.length;
    } else if (event.key === "Home") {
      targetIndex = 0;
    } else if (event.key === "End") {
      targetIndex = DISCOVER_TABS.length - 1;
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      handleSelectTab(DISCOVER_TABS[currentIndex]);
      return;
    }

    if (targetIndex !== null) {
      event.preventDefault();
      const nextTab = DISCOVER_TABS[targetIndex];
      tabButtonRefs.current[nextTab]?.focus();
      handleSelectTab(nextTab);
    }
  };

  const openListing = (tagId?: string) => {
    persistCurrentScroll();
    onNavigate({
      page: "discover",
      discoverTab: activeTab,
      discoverView: "listing",
      ...(tagId ? { discoverTag: tagId } : {}),
    });
  };

  const clearGenreFilter = () => {
    persistCurrentScroll();
    onNavigate(
      {
        page: "discover",
        discoverTab: activeTab,
        discoverView: "listing",
      },
      { replace: true },
    );
  };

  const handleOpenManga = (manga: MangaResult) => {
    persistCurrentScroll();
    selectedChapterLanguages.set(manga.id, prefs.language);
    onOpenManga(manga.id);
  };

  const loadMore = async () => {
    if (!catalogEntry || !catalogEntry.hasMore || loadingMore) return;
    const expectedKey = catalogKey;
    const requestId = catalogRequestIdRef.current;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const nextItems = await api.searchManga(
        "",
        buildCatalogFilters(prefs, selectedTagId),
        catalogEntry.items.length,
        PAGE_SIZE,
        DISCOVER_TAB_ORDER[activeTab],
      );
      if (requestId !== catalogRequestIdRef.current) return;
      const updatedEntry: CatalogQueryCacheEntry = {
        items: mergeUniqueManga(catalogEntry.items, nextItems),
        hasMore: nextItems.length === PAGE_SIZE,
        loadedPages: catalogEntry.loadedPages + 1,
      };
      setCatalogCacheEntry(expectedKey, updatedEntry);
      setCatalogEntry(updatedEntry);
    } catch (err) {
      if (requestId !== catalogRequestIdRef.current) return;
      setLoadMoreError(err instanceof Error ? err.message : String(err));
    } finally {
      if (requestId === catalogRequestIdRef.current) {
        setLoadingMore(false);
      }
    }
  };

  const activeGenreLabel = useMemo(() => {
    if (!selectedTagId) return undefined;
    const match =
      tagsCatalog.find((tag) => tag.id === selectedTagId) ??
      FALLBACK_MANGADEX_GENRE_TAGS.find((tag) => tag.id === selectedTagId);
    return match ? genreDisplayLabel(match.name_en, i18n.language) : selectedTagId;
  }, [i18n.language, selectedTagId, tagsCatalog]);

  const activeLanguageLabel = useMemo(
    () => chapterLanguageLabel(prefs.language, i18n.language),
    [i18n.language, prefs.language],
  );

  const visibleItems = useMemo(() => {
    const all = catalogEntry?.items ?? [];
    return view === "overview" ? all.slice(0, OVERVIEW_COUNT) : all;
  }, [catalogEntry?.items, view]);

  const emptyDescription = activeGenreLabel
    ? t("discover.empty_with_genre", { genre: activeGenreLabel, language: activeLanguageLabel })
    : t("discover.empty_without_genre", { language: activeLanguageLabel });

  const tabLabels: Record<DiscoverTab, string> = {
    popular: t("discover.tabs.popular"),
    new: t("discover.tabs.new"),
    updated: t("discover.tabs.updated"),
  };

  const tabDescriptions: Record<DiscoverTab, string> = {
    popular: t("discover.tab_descriptions.popular"),
    new: t("discover.tab_descriptions.new"),
    updated: t("discover.tab_descriptions.updated"),
  };

  return (
    <section className="mangaba-screen discover-screen">
      <header className="mangaba-topline">
        <div className="flex min-w-0 items-center gap-2.5">
          {view === "listing" && (
            <Button
              aria-label={t("discover.back_to_overview")}
              className="min-h-[44px] md:min-h-[36px]"
              onClick={exitListingToOverview}
              size="sm"
              variant="outline"
            >
              <ArrowLeft className="h-4 w-4" />
              {t("common.back")}
            </Button>
          )}
          <div className="min-w-0">
            <h1 className="mangaba-screen-title flex items-center gap-2">
              <Compass aria-hidden="true" className="h-4 w-4 text-primary shrink-0" />
              <span className="truncate">{t("discover.title")}</span>
            </h1>
          </div>
        </div>
      </header>

      <div
        aria-label={t("discover.tabs_label")}
        className="discover-tablist"
        role="tablist"
      >
        {DISCOVER_TABS.map((tab, index) => {
          const isSelected = activeTab === tab;
          return (
            <button
              aria-controls="discover-tabpanel"
              aria-selected={isSelected}
              className={`discover-tab focus-ring ${isSelected ? "is-selected" : ""}`}
              data-discover-tab={tab}
              id={`discover-tab-${tab}`}
              key={tab}
              onClick={() => handleSelectTab(tab)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              ref={(el) => {
                tabButtonRefs.current[tab] = el;
              }}
              role="tab"
              tabIndex={isSelected ? 0 : -1}
              type="button"
            >
              <span>{tabLabels[tab]}</span>
            </button>
          );
        })}
      </div>

      <div
        className="mangaba-scroll-area discover-scroll-area"
        onScroll={persistCurrentScroll}
        ref={scrollAreaRef}
      >
        {view === "listing" && activeGenreLabel && (
          <div className="mb-4 flex flex-wrap items-center gap-2" data-testid="discover-active-filters">
            <Button
              aria-label={t("discover.remove_genre_filter", { genre: activeGenreLabel })}
              className="min-h-[44px] md:min-h-[36px] rounded-full border-primary/40 bg-primary/10 text-foreground hover:bg-primary/15"
              data-testid="discover-clear-genre"
              onClick={clearGenreFilter}
              size="sm"
              variant="secondary"
            >
              <Tag aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
              <span>{t("discover.genre_filter", { genre: activeGenreLabel })}</span>
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}

        <div
          aria-labelledby={`discover-tab-${activeTab}`}
          id="discover-tabpanel"
          role="tabpanel"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">{tabDescriptions[activeTab]}</p>
            {view === "overview" && (
              <Button
                className="min-h-[44px] md:min-h-[36px]"
                data-testid="discover-see-more"
                onClick={() => openListing(selectedTagId)}
                size="sm"
                variant="outline"
              >
                <span>{t("discover.see_more")}</span>
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </Button>
            )}
          </div>

          {catalogLoading ? (
            <div
              aria-busy="true"
              aria-label={t("common.loading")}
              className={
                view === "overview" && isAndroid
                  ? "discover-cover-strip"
                  : "discover-cover-grid"
              }
              role="status"
            >
              {Array.from({ length: view === "overview" ? OVERVIEW_COUNT : 12 }).map((_, idx) => (
                <div className="discover-cover-card is-skeleton" key={idx}>
                  <span className="discover-cover-frame">
                    <SkeletonCover />
                  </span>
                  <span className="discover-cover-title">
                    <Skeleton className="h-3.5 w-full" />
                  </span>
                </div>
              ))}
            </div>
          ) : catalogError ? (
            <div data-testid="discover-catalog-error">
              <EmptyState
                action={{
                  label: t("common.retry"),
                  onClick: () => setCatalogRetryNonce((n) => n + 1),
                }}
                description={catalogError}
                title={t("discover.catalog_error_title")}
                variant="error"
              />
            </div>
          ) : visibleItems.length === 0 ? (
            <div data-testid="discover-catalog-empty">
              <EmptyState
                action={
                  selectedTagId
                    ? {
                        label: t("discover.remove_genre_filter", {
                          genre: activeGenreLabel ?? "",
                        }),
                        onClick: clearGenreFilter,
                      }
                    : undefined
                }
                description={emptyDescription}
                title={t("discover.empty_title")}
              />
            </div>
          ) : (
            <>
              <div
                className={
                  view === "overview" && isAndroid
                    ? "discover-cover-strip"
                    : "discover-cover-grid"
                }
                data-testid={
                  view === "overview" && isAndroid ? "discover-cover-strip" : "discover-cover-grid"
                }
                onScroll={
                  view === "overview" && isAndroid
                    ? (event) => saveHorizontalScroll(activeTab, event.currentTarget.scrollLeft)
                    : undefined
                }
                ref={view === "overview" && isAndroid ? horizontalStripRef : undefined}
              >
                {visibleItems.map((manga) => (
                  <button
                    aria-label={manga.title}
                    className="discover-cover-card focus-ring"
                    data-manga-id={manga.id}
                    key={manga.id}
                    onClick={() => handleOpenManga(manga)}
                    type="button"
                  >
                    <span aria-hidden="true" className="discover-cover-frame">
                      <MangaCover src={manga.cover_url ?? undefined} title={manga.title} />
                    </span>
                    <span className="discover-cover-title">{manga.title}</span>
                  </button>
                ))}
              </div>

              {view === "listing" && (
                <div className="mt-5 flex flex-col items-center gap-3">
                  {loadMoreError && (
                    <div
                      className="w-full"
                      data-testid="discover-load-more-error"
                      role="alert"
                    >
                      <EmptyState
                        action={{
                          label: t("common.retry"),
                          onClick: () => void loadMore(),
                        }}
                        description={loadMoreError}
                        title={t("discover.next_page_error")}
                        variant="error"
                      />
                    </div>
                  )}

                  {catalogEntry?.hasMore && (
                    <Button
                      className="min-h-[44px] w-full sm:w-auto"
                      data-testid="discover-load-more"
                      disabled={loadingMore}
                      loading={loadingMore}
                      onClick={() => void loadMore()}
                      size="md"
                      variant="outline"
                    >
                      {loadingMore ? t("discover.loading_more") : t("discover.load_more")}
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {view === "overview" && (
          <section
            aria-labelledby="discover-rec-heading"
            className="mt-7 border-t border-border pt-5"
            data-testid="discover-recommendations-section"
          >
            {recLoading ? (
              <div>
                <div className="mb-3 flex items-center gap-2">
                  <Sparkles aria-hidden="true" className="h-4 w-4 text-primary" />
                  <h2
                    className="font-rounded text-sm font-bold text-foreground"
                    id="discover-rec-heading"
                  >
                    {t("discover.recommendations_title")}
                  </h2>
                </div>
                <div
                  aria-busy="true"
                  aria-label={t("common.loading")}
                  className={isAndroid ? "grid grid-cols-1 gap-2.5" : "grid grid-cols-1 gap-3 md:grid-cols-2"}
                  role="status"
                >
                  {Array.from({ length: 4 }).map((_, idx) => (
                    <Card className="card-paper overflow-hidden p-0" key={idx}>
                      <CardContent className="flex items-center gap-3 p-2.5">
                        <Skeleton className="h-[72px] w-12 shrink-0 rounded-md" />
                        <div className="min-w-0 flex-1 space-y-2">
                          <Skeleton className="h-4 w-3/4" />
                          <Skeleton className="h-3 w-1/2" />
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </div>
            ) : recError ? (
              <div data-testid="discover-recommendations-error">
                <div className="mb-3 flex items-center gap-2">
                  <Sparkles aria-hidden="true" className="h-4 w-4 text-primary" />
                  <h2
                    className="font-rounded text-sm font-bold text-foreground"
                    id="discover-rec-heading"
                  >
                    {t("discover.recommendations_title")}
                  </h2>
                </div>
                <EmptyState
                  action={{
                    label: t("common.retry"),
                    onClick: () => setRecRetryNonce((n) => n + 1),
                  }}
                  description={recError}
                  title={t("discover.recommendations_error_title")}
                  variant="error"
                />
              </div>
            ) : recState?.mode === "suggestions" ? (
              <div>
                <div className="mb-3 flex items-center gap-2">
                  <Sparkles aria-hidden="true" className="h-4 w-4 text-primary" />
                  <h2
                    className="font-rounded text-sm font-bold text-foreground"
                    id="discover-rec-heading"
                  >
                    {t("discover.recommendations_title")}
                  </h2>
                </div>
                <div
                  className={isAndroid ? "grid grid-cols-1 gap-2.5" : "grid grid-cols-1 gap-3 md:grid-cols-2"}
                  data-testid="discover-recommendations-grid"
                >
                  {recState.suggestions.map((item) => (
                    <button
                      aria-label={`${item.manga.title} — ${item.reason}`}
                      className="discover-rec-item focus-ring"
                      data-manga-id={item.manga.id}
                      key={item.manga.id}
                      onClick={() => handleOpenManga(item.manga)}
                      type="button"
                    >
                      <span aria-hidden="true" className="discover-rec-thumb">
                        <MangaCover
                          src={item.manga.cover_url ?? undefined}
                          title={item.manga.title}
                        />
                      </span>
                      <span className="min-w-0 flex-1 text-left">
                        <span className="discover-rec-title">{item.manga.title}</span>
                        <span className="discover-rec-reason">{item.reason}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div data-testid="discover-explore-genres">
                <div className="mb-1 flex items-center gap-2">
                  <Tag aria-hidden="true" className="h-4 w-4 text-primary" />
                  <h2
                    className="font-rounded text-sm font-bold text-foreground"
                    id="discover-rec-heading"
                  >
                    {t("discover.explore_genres_title")}
                  </h2>
                </div>
                <p className="mb-3 text-xs text-muted-foreground">
                  {t("discover.explore_genres_subtitle")}
                </p>
                <div className="flex flex-wrap gap-2">
                  {(recState?.genres ?? FALLBACK_MANGADEX_GENRE_TAGS).map((genre) => (
                    <Button
                      className="min-h-[44px] rounded-full md:min-h-[36px]"
                      data-genre-id={genre.id}
                      key={genre.id}
                      onClick={() => openListing(genre.id)}
                      size="sm"
                      variant="outline"
                    >
                      {genreDisplayLabel(genre.name_en, i18n.language)}
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </section>
  );
}
