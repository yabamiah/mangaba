import "flag-icons/css/flag-icons.min.css";
import { isAndroid } from "../app/android";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@pequiplan/ui";
import { ArrowLeft, Bell, BellRing, Bookmark, BookOpen, Check, CheckCheck, ChevronDown, Clock, Eye, EyeOff, Heart, PauseCircle, RefreshCw, RotateCcw, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { localVolumeNumber } from "../lib/localVolume";
import { LocalBookActions } from "../components/LocalBookActions";
import { ChapterList } from "../components/ChapterList";
import { EmptyState } from "../components/EmptyState";
import { MangaCover } from "../components/MangaCover";
import { SkeletonDetail, SkeletonChapterList } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { chapterLanguageLabel, selectedChapterLanguages } from "../lib/chapterLanguage";
import { api } from "../lib/api";
import type { Category, Chapter, Manga } from "../lib/bindings";

const READING_STATUS_PRESETS = [
  { name: "Lendo", color: "#22c55e", icon: "flame", Icon: BookOpen },
  { name: "Completo", color: "#3b82f6", icon: "trophy", Icon: CheckCheck },
  { name: "Pausado", color: "#f59e0b", icon: "clock", Icon: PauseCircle },
  { name: "Dropado", color: "#ef4444", icon: "ghost", Icon: XCircle },
  { name: "Planejado", color: "#8b5cf6", icon: "bookmark", Icon: Clock },
  { name: "Relendo", color: "#ec4899", icon: "heart", Icon: RotateCcw },
] as const;

const MANGADEX_FLAG_MAP: Record<string, string> = {
  "pt-br": "br",
  pt: "pt",
  en: "gb",
  es: "es",
  "es-la": "mx",
  ja: "jp",
  "ja-ro": "jp",
  ko: "kr",
  "ko-ro": "kr",
  zh: "cn",
  "zh-hk": "hk",
  "zh-ro": "cn",
  fr: "fr",
  de: "de",
  it: "it",
  ru: "ru",
  tr: "tr",
  pl: "pl",
  id: "id",
  vi: "vn",
  th: "th",
  uk: "ua",
  ar: "sa",
};

function LanguageFlag({ code }: { code: string }) {
  const normalized = code.trim().toLowerCase();
  const flag = MANGADEX_FLAG_MAP[normalized] ?? (normalized.length === 2 ? normalized : null);
  if (!flag) {
    return <span className="text-xs font-medium uppercase">{code}</span>;
  }
  return <span aria-hidden="true" className={`fi fi-${flag} inline-block rounded-sm`} />;
}

interface MangaPageProps {
  mangaId: string;
  onBack: () => void;
  onAuthor: (id: string, name: string, role: string) => void;
  onOpenReader: (chapterId: string) => void;
  onTitleLoaded?: (title: string) => void;
}

export function MangaPage({ mangaId, onBack, onOpenReader, onAuthor, onTitleLoaded }: MangaPageProps) {
  const local = mangaId.startsWith("local-");
  const [credits,setCredits] = useState<[string,string,string][]>([]);
  useEffect(() => {
    let active = true;
    setCredits([]);
    if (!local) void invoke<[string,string,string][]>("manga_credits",{mangaId}).then(items=>{
      if (active && items) setCredits([...items].sort((a,b)=>Number(b[2] === "author")-Number(a[2] === "author")).filter((item, index, all) => all.findIndex(other=>other[0] === item[0]) === index));
    }).catch(()=>{});
    return () => { active = false; };
  },[mangaId, local]);
  const [manga, setManga] = useState<Manga | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [preferredLanguage, setPreferredLanguage] = useState("pt-br");
  const [languages, setLanguages] = useState<string[]>([]);
  const emptyLanguages = useRef(new Set<string>());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [showAllVersions, setShowAllVersions] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const request = useRef(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const searching = query.trim().length > 0;
  function changeQuery(value: string) {
    setQuery(value);
    setShowAllVersions(false);
  }
  const [notifyEnabled, setNotifyEnabled] = useState(false);
  const [hideRead, setHideRead] = useState(false);
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [scanlatorFilter, setScanlatorFilter] = useState<string>(() => {
    try {
      return localStorage.getItem(`mangaba:scanlator_filter:${mangaId}`) ?? "__all__";
    } catch {
      return "__all__";
    }
  });
  const { toast } = useToast();
  const [sendingProgress, setSendingProgress] = useState(false);
  const latestReadChapter = Math.max(0, ...chapters.filter(ch => ch.read).map(ch => Number(ch.chapter)).filter(n => Number.isSafeInteger(n) && n > 0));
  async function syncMalProgress() {
    setSendingProgress(true);
    try {
      await invoke("sync_android_mal_progress", { mangaId, chapter: latestReadChapter });
      toast("Progresso enviado ao MyAnimeList", "success");
    } catch (error) {
      toast(String(error), "error");
    } finally {
      setSendingProgress(false);
    }
  }
  const { t, i18n } = useTranslation();
  const label = (code: string) => chapterLanguageLabel(code, i18n.language);

  async function load(sync = false, selected = selectedChapterLanguages.get(mangaId)) {
    const generation = ++request.current;
    setLoading(true);
    setError(null);
    setSyncError(null);
    try {

      const settings = await api.getSettings().catch(() => null);
      if (generation !== request.current) return;
      const lang = local ? "und" : selected ?? settings?.default_language ?? "pt-br";
      setPreferredLanguage(lang);
      if (settings) {
        setHideRead(Boolean(settings.chapters_hide_read));
      }
      const [nextManga, loadedChapters] = await Promise.all([api.getManga(mangaId), api.getChapters(mangaId, lang)]);
      api.addMangaHistory(mangaId).catch(console.error);
      if (generation !== request.current) return;
      setManga(nextManga);
      setChapters(loadedChapters);
      try {
        await api.syncMangaChapters(mangaId, sync, lang);
        const updated = await api.getChapters(mangaId, lang);
        if (generation !== request.current) return;
        setChapters(updated);
        if (updated.length === 0) {
          emptyLanguages.current.add(lang);
        } else {
          emptyLanguages.current.delete(lang);
        }
        if (!local && (!updated.length || selected)) {
          const available = await api.getChapterLanguages(mangaId);
          if (generation !== request.current) return;
          setLanguages([...new Set(available)].filter(code => code !== lang && !emptyLanguages.current.has(code)));
        }
        if (sync) toast(t("manga.chapters_synced"), "success");
      } catch (err) {
        if (generation !== request.current) return;
        setSyncError(String(err));
      }
      if (nextManga.followed) {
        const followedManga = await api.getFollowedManga(mangaId).catch(() => null);
        setNotifyEnabled(followedManga?.notify_enabled ?? false);
      } else {
        setNotifyEnabled(false);
      }
      if (nextManga.title) onTitleLoaded?.(nextManga.title);
    } catch (err) {
      if (generation === request.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (generation === request.current) setLoading(false);
    }
  }

  useEffect(() => {
    emptyLanguages.current.clear();
    setLanguages([]);
    setChapters([]);
    void load();
    return () => { request.current++; };
  }, [mangaId]);

  function selectLanguage(code: string) {
    selectedChapterLanguages.set(mangaId, code);
    setPreferredLanguage(code);
    setChapters([]);
    changeQuery("");
    setScanlatorFilter("__all__");
    setOnlyBookmarked(false);
    void load(false, code);
  }

  const languageChoices = languages.length > 0 && (
    <div role="group" aria-label={t("manga.other_languages")} className="flex flex-wrap items-center justify-center gap-2 py-3">
      <span className="text-sm">{t("manga.other_languages")}</span>
      {languages.map(code => (
        <Button key={code} aria-label={label(code)} size="sm" title={label(code)} variant="outline" onClick={() => selectLanguage(code)}>
          <LanguageFlag code={code} />
        </Button>
      ))}
    </div>
  );

  async function markRead(chapterId: string) {
    try {
      await api.markChapterRead(chapterId);
      setChapters((items) => items.map((item) => (item.id === chapterId ? { ...item, read: true } : item)));
    } catch {
      toast(t("manga.mark_read_error"), "error");
    }
  }

  async function markUnread(chapterId: string) {
    try {
      await api.markChapterUnread(chapterId);
      setChapters((items) => items.map((item) => (item.id === chapterId ? { ...item, read: false } : item)));
    } catch {
      toast(t("manga.mark_unread_error"), "error");
    }
  }

  async function markPreviousRead(chapterId: string) {
    try {
      const affectedIds = await api.markPreviousChaptersRead(mangaId, preferredLanguage, chapterId);
      if (affectedIds.length > 0) {
        const affectedSet = new Set(affectedIds);
        setChapters((items) =>
          items.map((item) => (affectedSet.has(item.id) ? { ...item, read: true } : item)),
        );
      }
      toast(`${affectedIds.length} capítulo(s) marcado(s) como lido(s)`, "success");
    } catch {
      toast(t("manga.mark_read_error"), "error");
    }
  }

  async function toggleBookmark(chapterId: string) {
    try {
      const bookmarked = await api.toggleChapterBookmark(chapterId);
      setChapters((items) =>
        items.map((item) => (item.id === chapterId ? { ...item, bookmarked } : item)),
      );
    } catch {
      toast("Erro ao atualizar favorito", "error");
    }
  }

  async function toggleHideRead() {
    const next = !hideRead;
    setShowAllVersions(false);
    setHideRead(next);
    try {
      await api.updateSettings({ chapters_hide_read: next });
    } catch {
      // ignore persistence error
    }
  }

  function handleScanlatorChange(value: string) {
    setShowAllVersions(false);
    setScanlatorFilter(value);
    try {
      localStorage.setItem(`mangaba:scanlator_filter:${mangaId}`, value);
    } catch {
      // ignore storage error
    }
  }

  const scanlatorGroups = useMemo(() => {
    const set = new Set<string>();
    for (const ch of chapters) {
      set.add((ch.scanlator_group ?? "").trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [chapters]);

  const volumes = local && chapters.length > 0 && chapters.every(ch => localVolumeNumber(ch.title));
  const unit = (count: number) => volumes ? (count === 1 ? "volume" : "volumes") : t("manga.chapters");
  const numberMatches = useMemo(() => {
    const number = query.trim().replace(",", ".");
    if (!number) return chapters;
    if (!/^\d+(?:\.\d+)?$/.test(number)) return [];
    return chapters.filter(ch => volumes ? Number(localVolumeNumber(ch.title)) === Number(number) : ch.chapter?.trim().replace(",", ".") === number);
  }, [chapters, query, volumes]);
  const filteredChapters = useMemo(() => {
    if (searching && showAllVersions) return numberMatches;
    return numberMatches.filter((ch) => {
      if (hideRead && ch.read) return false;
      if (onlyBookmarked && !ch.bookmarked) return false;
      if (scanlatorFilter !== "__all__") {
        const group = (ch.scanlator_group ?? "").trim();
        if (group !== scanlatorFilter) return false;
      }
      return true;
    });
  }, [numberMatches, searching, showAllVersions, hideRead, onlyBookmarked, scanlatorFilter]);

  async function markAllRead() {
    setLoading(true);
    try {
      const unreadIds = chapters.filter((c) => !c.read).map((c) => c.id);
      await Promise.all(unreadIds.map((id) => api.markChapterRead(id)));
      setChapters((items) => items.map((item) => ({ ...item, read: true })));
      toast(t("manga.mark_all_success"), "success");
    } catch {
      toast(t("manga.mark_all_error"), "error");
      await load();
    } finally {
      setLoading(false);
    }
  }

  async function follow() {
    try {
      if (manga?.followed) {
        await api.unfollowManga(mangaId);
        setManga(m => m ? { ...m, followed: false } : null);
        setNotifyEnabled(false);
        toast(t("manga.unfollow_success"), "success");
      } else {
        await api.followManga(mangaId, preferredLanguage);
        setManga(m => m ? { ...m, followed: true } : null);
        setNotifyEnabled(true);
        toast(t("manga.follow_success"), "success");
      }
    } catch {
      toast(t("manga.follow_error"), "error");
    }
  }

  async function openChapter(chapter: Chapter) {
    if (chapter.external_url) {
      window.open(chapter.external_url, "_blank", "noopener,noreferrer");
      return;
    }
    onOpenReader(chapter.id);
  }

  async function toggleNotify() {
    const nextValue = !notifyEnabled;
    try {
      if (!manga?.followed && nextValue) {
        await api.followManga(mangaId, preferredLanguage);
        setManga((m) => (m ? { ...m, followed: true } : null));
      }
      await api.setMangaNotifications(mangaId, nextValue);
      setNotifyEnabled(nextValue);
      toast(nextValue ? t("manga.notifications_on") : t("manga.notifications_off"), "success");
    } catch {
      toast(t("manga.notifications_off"), "error");
    }
  }

  if (error) {
    return (
      <section className="mangaba-screen">
        <div className="mangaba-topline">
          <Button onClick={onBack} size="sm" variant="outline">
            <ArrowLeft className="h-4 w-4" />
            {t("common.back")}
          </Button>
        </div>
        <EmptyState action={{ label: t("common.retry"), onClick: () => void load() }} description={error} title={t("manga.open_error")} variant="error" />
      </section>
    );
  }

  const unreadCount = chapters.filter((chapter) => !chapter.read).length;
  const nextUnread = chapters.find((chapter) => !chapter.read);

  return (
    <section className="mangaba-screen">
      <div className="mangaba-topline">
        <Button onClick={onBack} size="sm" variant="outline">
          <ArrowLeft className="h-4 w-4" />
          {t("common.back")}
        </Button>
        <h1 className="mangaba-screen-title min-w-0 flex-1 truncate">{manga?.title ?? t("manga.details")}</h1>
        <div className="mangaba-toolbar-actions">
          {!local && <Button disabled={loading} onClick={() => load(true)} size="sm" variant="secondary">
            <RefreshCw className="h-4 w-4" />
            {t("manga.sync_chapters_short")}
          </Button>}
          <Button onClick={follow} size="sm" variant="outline">
            <Heart
              className={
                manga?.followed
                  ? "h-4 w-4 fill-[var(--accent,#ae5941)] text-[var(--accent,#ae5941)]"
                  : "h-4 w-4"
              }
            />
            {manga?.followed ? t("search.following") : t("search.follow")}
          </Button>
        </div>
      </div>

      {loading && !manga ? (
        <SkeletonDetail />
      ) : (
        <div className="mangaba-detail-hero">
          <div className="mangaba-detail-cover">
            <MangaCover src={manga?.cover_url} title={manga?.title ?? t("common.app_name")} />
          </div>
          <div className="mangaba-detail-info">
            {isAndroid && import.meta.env.VITE_ANDROID_MAL_VALIDATION === "1" && latestReadChapter > 0 &&
              <Button disabled={sendingProgress} onClick={syncMalProgress}>Enviar capítulo {latestReadChapter} ao MyAnimeList</Button>}
            <h2 className="mangaba-detail-title">{manga?.title ?? t("common.loading")}</h2>
            <p className="mangaba-detail-author">{local && manga?.author ? <button className="underline" onClick={()=>onAuthor("local",manga.author!,"author")}>{manga.author}</button>
              : credits.length ? credits.map(([id,name,role],i)=><span key={id}>{i>0 && ", "}<button className="underline" onClick={()=>onAuthor(id,name,role)}>{name}</button></span>)
              : manga?.author ?? t("common.unknown_author")} · {local ? "Fonte local" : "MangaDex"}</p>
            {manga?.tags && manga.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {manga.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-[var(--accent,#ae5941)]/12 text-[var(--accent,#ae5941)] border border-[var(--accent,#ae5941)]/20"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
            {local && manga && <LocalBookActions key={manga.id} manga={manga} onSaved={book => { setManga(book); onTitleLoaded?.(book.title); }} onDeleted={onBack} />}
            {!local && <div className="mangaba-chip-row">
              <span className="mangaba-chip inline-flex items-center gap-1" title={manga?.original_language ? label(manga.original_language) : undefined}>
                {manga?.original_language ? <LanguageFlag code={manga.original_language} /> : t("common.unknown")}
              </span>
              <span className="mangaba-chip">{manga?.status ?? t("common.loading")}</span>
              <span className="mangaba-chip"><LanguageFlag code={preferredLanguage} /> {label(preferredLanguage)}</span>
            </div>}
            <div className="mangaba-detail-stats">
              <span><strong>{chapters.length}</strong><small>{unit(chapters.length)}</small></span>
              <span><strong className="text-primary">{unreadCount}</strong><small>{t("manga.unread")}</small></span>
              <span><strong>{nextUnread?.chapter ? volumes ? "Vol. " + localVolumeNumber(nextUnread.title) : t("chapters.chapter_short", { chapter: nextUnread.chapter }) : t("manga.up_to_date")}</strong><small>{t("manga.progress")}</small></span>
            </div>
            <div className="mangaba-toolbar-actions">
              <Button disabled={!chapters[0]} onClick={() => chapters[0] && openChapter(chapters[0])} size="sm">
                <BookOpen className="h-4 w-4" />
                {t("manga.continue")}
              </Button>
              {!local && <Button size="sm" variant={notifyEnabled ? "default" : "outline"} onClick={toggleNotify}>
                {notifyEnabled ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
                {notifyEnabled ? t("manga.notifying") : t("manga.notify")}
              </Button>}
              <MangaCategoryDropdown mangaId={mangaId} />
            </div>
          </div>
        </div>
      )}

      {(!local || manga?.description) && <p className="mangaba-desc-block">{manga?.description ?? t("manga.metadata_loading")}</p>}

      <div className="mangaba-section-toolbar">
        <div className="chapter-search">
          <label htmlFor="chapter-number">{volumes ? "Buscar volume" : t("chapterSearch.label")}</label>
          <div>
            <input id="chapter-number" ref={searchInput} type="text" inputMode="decimal"
              placeholder={t("chapterSearch.example")} value={query}
              onChange={event => changeQuery(event.target.value)}
              onKeyDown={event => { if (event.key === "Escape") changeQuery(""); }} />
            {query && <button type="button" onClick={() => { changeQuery(""); searchInput.current?.focus(); }}>{t("chapterSearch.clear")}</button>}
          </div>
        </div>
        <span aria-live="polite">
          {local ? filteredChapters.length + " " + unit(filteredChapters.length) : t("manga.chapters_in_language", { count: filteredChapters.length, language: label(preferredLanguage) })}
        </span>
        <div className="mangaba-toolbar-actions flex-wrap">
          <select
            aria-label="Filtrar por grupo de scanlation"
            className="h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground"
            onChange={(e) => handleScanlatorChange(e.target.value)}
            value={scanlatorFilter}
          >
            <option value="__all__">Todos os grupos</option>
            {scanlatorGroups.map((group) => (
              <option key={group || "__none__"} value={group}>
                {group || "(Sem grupo)"}
              </option>
            ))}
          </select>
          <Button
            onClick={() => void toggleHideRead()}
            size="sm"
            variant={hideRead ? "default" : "outline"}
          >
            {hideRead ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            Ocultar lidos
          </Button>
          <Button
            onClick={() => { setShowAllVersions(false); setOnlyBookmarked(v => !v); }}
            size="sm"
            variant={onlyBookmarked ? "default" : "outline"}
          >
            <Bookmark className={`h-4 w-4 ${onlyBookmarked ? "fill-current" : ""}`} />
            Só favoritos
          </Button>
          {!searching && <Button disabled={loading} onClick={markAllRead} size="sm" variant="outline">
            <CheckCheck className="h-4 w-4" />
            {t("manga.mark_all")}
          </Button>}
          {!local && <Button disabled={loading} onClick={() => load(true)} size="sm" variant="outline">
            <RefreshCw className="h-4 w-4" />
            {t("manga.sync_chapters")}
          </Button>}
        </div>
      </div>

      {!loading && chapters.length > 0 && languageChoices}
      {syncError && <div role="alert" className="chapter-sync-notice">
        <p>{t("chapterSearch.incomplete")} {syncError}</p>
        <Button onClick={() => void load(true)}>{t("common.retry")}</Button>
      </div>}
      {loading && chapters.length > 0 && <p role="status">{t("manga.loading_chapters")}</p>}
      {loading && !chapters.length ? (
        <SkeletonChapterList />
      ) : filteredChapters.length === 0 ? (
        numberMatches.length > 0 ? (
          <EmptyState title={t("chapterSearch.hidden")} description={t("chapterSearch.hiddenHint")}
            action={searching ? { label: t("chapterSearch.show"), onClick: () => setShowAllVersions(true) } : undefined} />
        ) : syncError || loading ? null : searching ? (
          <EmptyState title={t("chapterSearch.noMatch")} description={t("chapterSearch.numberHint")}
            action={{ label: t("chapterSearch.clear"), onClick: () => changeQuery("") }} />
        ) : (
          <><EmptyState action={{ label: t("manga.sync_chapters"), onClick: () => void load(true) }} description={t("manga.sync_empty_description")} title={t("manga.no_chapters_language", { language: label(preferredLanguage) })} />{languageChoices}</>
        )
      ) : (
        <ChapterList
          volumes={volumes}
          chapters={filteredChapters}
          onMarkPreviousRead={markPreviousRead}
          onMarkRead={markRead}
          onMarkUnread={markUnread}
          onOpen={openChapter}
          onToggleBookmark={toggleBookmark}
        />
      )}
    </section>
  );
}

function MangaCategoryDropdown({ mangaId }: { mangaId: string }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([api.getCategories(), api.listFollowedManga()])
      .then(([cats, followed]) => {
        if (!active) return;
        setCategories(cats);
        const entry = followed.find((m) => m.manga.id === mangaId);
        setSelectedIds(entry?.category_ids ?? []);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [mangaId]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const presetNames = new Set<string>(READING_STATUS_PRESETS.map((p) => p.name));
  const customCategories = categories.filter((c) => !presetNames.has(c.name));
  const activePreset = READING_STATUS_PRESETS.find((p) =>
    categories.some((c) => c.name === p.name && selectedIds.includes(c.id))
  );

  async function togglePreset(preset: (typeof READING_STATUS_PRESETS)[number]) {
    if (busy) return;
    setBusy(true);
    try {
      let targetCat = categories.find((c) => c.name === preset.name);
      if (!targetCat) {
        const id = crypto.randomUUID();
        await api.createCategory(id, preset.name, preset.color, preset.icon, categories.length);
        targetCat = { id, name: preset.name, color: preset.color, icon: preset.icon, sort_order: categories.length };
        setCategories((prev) => [...prev, targetCat!]);
      }
      const presetCatIds = new Set(categories.filter((c) => presetNames.has(c.name)).map((c) => c.id));
      const isCurrentlySelected = selectedIds.includes(targetCat.id);
      const withoutPresets = selectedIds.filter((id) => !presetCatIds.has(id));
      const nextIds = isCurrentlySelected ? withoutPresets : [...withoutPresets, targetCat.id];
      await api.setMangaCategories(mangaId, nextIds);
      setSelectedIds(nextIds);
      toast(isCurrentlySelected ? `Removido de "${preset.name}"` : `Marcado como "${preset.name}"`, "success");
    } catch {
      toast("Erro ao atualizar categoria", "error");
    } finally {
      setBusy(false);
    }
  }

  async function toggleCustomCategory(cat: Category) {
    if (busy) return;
    setBusy(true);
    try {
      const isSelected = selectedIds.includes(cat.id);
      const nextIds = isSelected ? selectedIds.filter((id) => id !== cat.id) : [...selectedIds, cat.id];
      await api.setMangaCategories(mangaId, nextIds);
      setSelectedIds(nextIds);
    } catch {
      toast("Erro ao atualizar categoria", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative inline-flex items-center gap-2" ref={containerRef}>
      <Button
        aria-expanded={open}
        aria-haspopup="menu"
        disabled={busy}
        onClick={() => setOpen((v) => !v)}
        size="sm"
        variant={activePreset ? "default" : "outline"}
      >
        <Bookmark className="h-4 w-4" />
        {activePreset ? activePreset.name : "Lista"}
        <ChevronDown className="h-3.5 w-3.5 opacity-70" />
      </Button>
      {open && (
        <div
          className="absolute left-0 top-full z-30 mt-1.5 w-52 rounded-xl border border-border bg-card p-1.5 shadow-lg"
          role="menu"
        >
          {READING_STATUS_PRESETS.map((preset) => {
            const cat = categories.find((c) => c.name === preset.name);
            const active = Boolean(cat && selectedIds.includes(cat.id));
            const Icon = preset.Icon;
            return (
              <button
                key={preset.name}
                type="button"
                role="menuitem"
                onClick={() => void togglePreset(preset)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                  active ? "bg-primary/15 text-primary" : "text-foreground hover:bg-secondary"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" style={{ color: preset.color }} />
                <span className="flex-1">{preset.name}</span>
                {active && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>
            );
          })}
          {customCategories.length > 0 && (
            <>
              <div className="my-1 border-t border-border-light" />
              {customCategories.map((cat) => {
                const active = selectedIds.includes(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="menuitem"
                    onClick={() => void toggleCustomCategory(cat)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                      active ? "bg-primary/15 text-primary" : "text-foreground hover:bg-secondary"
                    }`}
                  >
                    <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: cat.color }} />
                    <span className="flex-1 truncate">{cat.name}</span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}
    </div>
  );
}
