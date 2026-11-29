import "flag-icons/css/flag-icons.min.css";
import {
  Button,
  Input,
} from "@pequiplan/ui";
import { Heart, Link2, Plus, Search as SearchIcon, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MangaFilters, MangaResult } from "../lib/bindings";
import { api, extractMangaDexId } from "../lib/api";
import { EmptyState } from "../components/EmptyState";
import { MangaCover } from "../components/MangaCover";
import { SkeletonCard } from "../components/Skeleton";
import { useToast } from "../components/Toast";

interface SearchPageProps {
  onOpenManga: (mangaId: string) => void;
  initialQuery?: string;
  creditId?: string;
  creditName?: string;
  creditRole?: string;
  clearCredit: () => void;
}

const defaultFilters: MangaFilters = {
  original_language: "",
  status: "any",
  content_ratings: ["safe", "suggestive"],
};

export function SearchPage({ onOpenManga, initialQuery, creditId, creditName, creditRole, clearCredit }: SearchPageProps) {
  const [query, setQuery] = useState(() => {
    const saved = sessionStorage.getItem("search_query");
    return initialQuery !== undefined ? initialQuery : (saved !== null ? saved : "");
  });
  const [filters, setFilters] = useState<MangaFilters>(() => {
    const saved = sessionStorage.getItem("search_filters");
    return saved ? JSON.parse(saved) : defaultFilters;
  });
  const [results, setResults] = useState<MangaResult[]>(() => {
    const saved = sessionStorage.getItem("search_results");
    return saved ? JSON.parse(saved) : [];
  });
  const [more,setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(() => {
    const saved = sessionStorage.getItem("search_hasSearched");
    return saved === "true";
  });
  const [preferredLanguage, setPreferredLanguage] = useState("pt-br");
  const { toast } = useToast();
  const { t } = useTranslation();

  useEffect(() => {
    void api.getSettings().then((settings) => setPreferredLanguage(settings.default_language)).catch(() => {});
  }, []);

  useEffect(() => {
    sessionStorage.setItem("search_query", query);
  }, [query]);

  useEffect(() => {
    sessionStorage.setItem("search_filters", JSON.stringify(filters));
  }, [filters]);

  useEffect(() => {
    sessionStorage.setItem("search_results", JSON.stringify(results));
  }, [results]);

  useEffect(() => {
    sessionStorage.setItem("search_hasSearched", String(hasSearched));
  }, [hasSearched]);

  useEffect(() => {
    if (creditId) { void runSearch(""); return; }
    if (initialQuery !== undefined) {
      setQuery(initialQuery);
      void runSearch(initialQuery);
    }
  }, [initialQuery, creditId, creditName]);

  const originalLanguageOptions = [
    { value: "", label: t("search.language.all") },
    { value: "ja", label: t("search.language.ja") },
    { value: "ko", label: t("search.language.ko") },
    { value: "zh", label: t("search.language.zh") },
    { value: "en", label: t("search.language.en") },
  ];

  const translatedLanguageOptions = [
    { value: "pt-br", flag: "br", label: "Português (BR)" },
    { value: "en", flag: "us", label: "English" },
    { value: "es", flag: "es", label: "Español" },
    { value: "es-la", flag: "mx", label: "Español (LA)" },
    { value: "zh", flag: "cn", label: "中文 (简体)" },
    { value: "zh-hk", flag: "hk", label: "中文 (繁體)" },
    { value: "ja-ro", flag: "jp", label: "日本語 (Romaji)" },
    { value: "ko-ro", flag: "kr", label: "한국어 (Romaji)" },
  ];

  const genreOptions = [
    { value: "", label: "Todos os gêneros" },
    { value: "b9af3a63-f058-46de-a9a0-e0c13906197a", label: "Drama" },
    { value: "3b60b75c-a2d7-4860-ab56-05f391bbb889", label: "Psicologia" },
    { value: "391b0423-d847-456f-aff0-8b0cfc03066b", label: "Ação" },
    { value: "87cc87cd-a395-47af-b27a-93258283bbc6", label: "Aventura" },
    { value: "4d32cc48-9f00-4cca-9b5a-a399f226f54b", label: "Comédia" },
    { value: "cdc58593-87dd-415e-bbc0-2ec27bf404cc", label: "Fantasia" },
    { value: "cdad7e68-1419-41dd-bdce-27753074a640", label: "Terror" },
    { value: "ee968100-4191-4968-93d3-f82d72be7e46", label: "Mistério" },
    { value: "423e2eae-a7a2-4a8b-ac03-a8351462d71d", label: "Romance" },
    { value: "256c8bd9-4904-4360-bf4f-508a76d67183", label: "Ficção Científica" },
    { value: "e5301a23-ebd9-49dd-a0cb-2add944c7fe9", label: "Slice of Life" },
    { value: "69964a64-2f90-4d33-beeb-f3ed2875eb4c", label: "Esportes" },
    { value: "eabc5b4c-6aff-42f3-b657-3e90cbd00b75", label: "Sobrenatural" },
    { value: "07251805-a27e-4d59-b488-f0bfbec15168", label: "Suspense" },
    { value: "f8f62932-27da-4fe4-8ee1-6779a8c5edba", label: "Tragédia" },
  ];

  const statusOptions = [
    { value: "any", label: t("search.status.any") },
    { value: "ongoing", label: t("search.status.ongoing") },
    { value: "completed", label: t("search.status.completed") },
    { value: "hiatus", label: t("search.status.hiatus") },
    { value: "cancelled", label: t("search.status.cancelled") },
  ] satisfies Array<{ value: NonNullable<MangaFilters["status"]>; label: string }>;

  async function runSearch(overrideQuery?: string, append = false) {
    const activeQuery = typeof overrideQuery === "string" ? overrideQuery : query;
    setLoading(true);
    setError(null);
    setHasSearched(true);
    try {
      const directId = extractMangaDexId(activeQuery);
      if (directId && !creditId) {
        const manga = activeQuery.includes("mangadex.org") ? await api.getMangaByUrl(activeQuery) : await api.getManga(directId);
        setResults([manga]);
      } else {
        const scope = creditId ? { [creditRole === "artist" ? "artist_id" : "author_id"]:creditId } : {available_translated_language:preferredLanguage};
        const items = creditId === "local"
          ? await api.localAuthorTitles(creditName ?? "", activeQuery)
          : await api.searchManga(activeQuery,{...filters,...scope},append ? results.length : 0,20);
        setResults(previous=>append ? [...previous,...items] : items);
        setMore(!!creditId && creditId !== "local" && items.length === 20);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function follow(mangaId: string) {
    try {
      await api.followManga(mangaId, preferredLanguage);
      setResults((items) => items.map((item) => (item.id === mangaId ? { ...item, followed: true } : item)));
      toast(t("search.follow_success"), "success");
    } catch (err) {
      toast(t("search.follow_error"), "error");
    }
  }

  return (
    <section className="mangaba-screen">
      <div className="mangaba-topline">
        <div className="mangaba-search-wrap">
          <SearchIcon aria-hidden="true" className="h-4 w-4" />
          <Input
            id="query"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void runSearch();
            }}
            placeholder={t("search.placeholder")}
            value={query}
          />
        </div>
        <Button disabled={loading} onClick={() => runSearch()} size="sm">
          {extractMangaDexId(query) ? <Link2 className="h-4 w-4" /> : <SearchIcon className="h-4 w-4" />}
          {loading ? t("search.searching") : t("search.search")}
        </Button>
      </div>

      <div className="mangaba-filter-bar">
          {creditId && <Button variant="outline" size="sm" onClick={clearCredit}>Autor: {creditName} ×</Button>}
          <span className="mangaba-filter-label">{t("search.filters")}</span>
        {!creditId && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Idioma">
            {translatedLanguageOptions.map((option) => {
              const active = preferredLanguage === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  title={option.label}
                  aria-label={option.label}
                  aria-pressed={active}
                  onClick={() => {
                    setPreferredLanguage(option.value);
                    void api.updateSettings({ default_language: option.value });
                  }}
                  className={`inline-flex items-center justify-center rounded-lg px-2 py-1.5 border transition-colors ${
                    active
                      ? "border-[var(--accent,#ae5941)] bg-[var(--accent,#ae5941)]/15"
                      : "border-[var(--border-light)] bg-transparent opacity-70 hover:opacity-100"
                  }`}
                >
                  <span aria-hidden="true" className={`fi fi-${option.flag} inline-block rounded-sm text-base`} />
                </button>
              );
            })}
          </div>
        )}
        {creditId !== "local" && <>
        <select
          className="mangaba-select"
          aria-label="Gênero"
          onChange={(event) => {
            const tag = event.target.value;
            setFilters((current) => ({ ...current, included_tags: tag ? [tag] : [] }));
          }}
          value={filters.included_tags?.[0] ?? ""}
        >
          {genreOptions.map((option) => (
            <option key={option.value || "all"} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <select
          className="mangaba-select"
          onChange={(event) => setFilters((current) => ({ ...current, original_language: event.target.value }))}
          value={filters.original_language ?? ""}
        >
          {originalLanguageOptions.map((option) => <option key={option.value || "all"} value={option.value}>{t("search.origin", { origin: option.label })}</option>)}
        </select>
        <select
          className="mangaba-select"
          onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value as MangaFilters["status"] }))}
          value={filters.status}
        >
          {statusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <select
          className="mangaba-select"
          onChange={(event) => setFilters((current) => ({ ...current, content_ratings: [event.target.value as MangaFilters["content_ratings"][number]] }))}
          value={filters.content_ratings[0]}
        >
          {(["safe", "suggestive", "erotica", "pornographic"] as const).map((rating) => <option key={rating} value={rating}>{t(`search.content.${rating}`)}</option>)}
        </select>
        </>}
        <Button
          className="ml-auto"
          onClick={() => {
            if (creditId) clearCredit();
            setFilters(defaultFilters);
            setQuery("");
            setResults([]);
            setHasSearched(false);
          }}
          size="sm"
          variant="outline"
        >
          <X className="h-4 w-4" />
          {t("common.clear")}
        </Button>
      </div>

      <div aria-live="polite" aria-relevant="additions removals" className="mangaba-scroll-area">
        {hasSearched && !loading && !error && (
          <p className="mangaba-result-count">
            {t(results.length === 1 ? "search.result_count" : "search.result_count_plural", {
              count: results.length,
              query: query || t("search.all_query"),
            })}
          </p>
        )}
        {loading && (
          <div className="grid gap-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        )}
        {error && <EmptyState description={error} title={t("search.error_title")} variant="error" />}
        {!error && !loading && hasSearched && results.length === 0 && (
          <EmptyState description={t("search.empty_description")} title={t("search.empty_title")} />
        )}
        {!error && !loading && !hasSearched && (
          <EmptyState  description={t("search.idle_description")} title={t("search.idle_title")} />
        )}
        {!loading && results.map((manga) => (
          <div className="mangaba-result-row" key={manga.id}>
            <span className="mangaba-result-cover"><MangaCover src={manga.cover_url} title={manga.title} /></span>
            <button className="mangaba-result-body focus-ring text-left" onClick={() => onOpenManga(manga.id)} type="button">
              <span className="mangaba-result-title">{manga.title}</span>
              <span className="mangaba-result-meta">
                {manga.author ?? t("common.unknown_author")} · {manga.original_language ?? t("common.unknown")}<br />
                {t("search.status_label", { status: manga.status })}
              </span>
            </button>
            <Button
              onClick={(event) => {
                event.stopPropagation();
                void follow(manga.id);
              }}
              size="sm"
              variant={manga.followed ? "secondary" : "outline"}
            >
              {manga.followed ? <Heart className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              {manga.followed ? t("search.following") : t("search.follow")}
            </Button>
          </div>
        ))}
        </div>
      {more && !loading && <Button onClick={()=>void runSearch(undefined,true)}>Carregar mais</Button>}
    </section>
  );
}
