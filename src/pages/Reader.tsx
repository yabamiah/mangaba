import { onBackButtonPress } from "@tauri-apps/api/app";
import { isAndroid } from "../app/android";
import { Button, cn } from "@pequiplan/ui";
import { ArrowLeft, BookOpen, Check, Columns2, Crop, Keyboard, Settings, SlidersHorizontal, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "../components/EmptyState";
import { Skeleton } from "../components/Skeleton";
import { api } from "../lib/api";
import type { Chapter } from "../lib/bindings";
import {
  type CropInsets,
  DEFAULT_READER_FILTERS,
  detectCropInsets,
  extractThematicColor,
  generateThumbnail,
  parseReaderFilters,
  type ReaderFilters,
} from "../lib/readerCanvas";

interface ReaderPageProps {
  chapterId: string;
  mangaId?: string;
  onBack: () => void;
  onOpenLibrary: () => void;
  onOpenChapter: (chapterId: string) => void;
}

function isChapterReadable(chapter: Chapter) {
  if (chapter.external_url) return false;
  return chapter.readable_at ? new Date(chapter.readable_at) <= new Date() : true;
}

function PageSource({ url, onError, children }: {
  url: string;
  onError: () => void;
  children: (src: string) => React.ReactNode;
}) {
  const native = (url.startsWith("https://") || url.startsWith("local-page:")) && "__TAURI_INTERNALS__" in window;
  const [local, setLocal] = useState("");
  const failure = useRef(onError);
  failure.current = onError;
  useEffect(() => {
    if (!native) return;
    let active = true;
    let objectUrl = "";
    void api.downloadChapterPage(url).then(bytes => {
      if (!active) return;
      objectUrl = URL.createObjectURL(new Blob([bytes]));
      setLocal(objectUrl);
    }).catch(() => { if (active) failure.current(); });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [native, url]);
  if (native && !local) return <Skeleton className="h-full min-h-32 w-full" />;
  return children(native ? local : url);
}

export function ReaderPage({ chapterId, mangaId, onBack, onOpenLibrary, onOpenChapter }: ReaderPageProps) {
  const [pages, setPages] = useState<string[]>([]);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [pageIndex, setPageIndex] = useState(0);

  const [layout, setLayout] = useState<"single" | "double" | "scroll">("single");
  const [direction, setDirection] = useState<"ltr" | "rtl">("ltr");
  const [fit, setFit] = useState<"auto" | "width" | "height">("auto");
  const [cropBorders, setCropBorders] = useState(false);
  const [pageOffset, setPageOffset] = useState<0 | 1>(0);
  const [filters, setFilters] = useState<ReaderFilters>({ ...DEFAULT_READER_FILTERS });
  const [bgColor, setBgColor] = useState<string>("#000000");
  const [thematicColor, setThematicColor] = useState<string>("#000000");
  const mangaOffsetDefault = useRef(0);
  const preferenceWrites = useRef(Promise.resolve());
  const [preferenceError, setPreferenceError] = useState(false);
  const [hasMangaOverride, setHasMangaOverride] = useState(false);
  const [edgeWidth, setEdgeWidth] = useState(() => {
    try {
      const saved = localStorage.getItem("mangaba.reader.edgeWidth");
      if (saved !== null && ["0", "15", "30", "40"].includes(saved)) return Number(saved);
    } catch { /* Use the default when storage is unavailable. */ }
    return 15;
  });
  const tap = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
  const [showZones, setShowZones] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  const readerBodyRef = useRef<HTMLDivElement>(null);
  const cropCacheRef = useRef<Map<number, CropInsets | null>>(new Map());
  const thematicCacheRef = useRef<Map<number, string>>(new Map());
  const thumbCacheRef = useRef<Map<number, string>>(new Map());
  const [, setCropVersion] = useState(0);
  const [, setThumbVersion] = useState(0);
  const progressSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const progressRequestId = useRef(0);
  const [progressError, setProgressError] = useState(false);

  const [controlsVisible, setControlsVisible] = useState(true);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [refreshingPages, setRefreshingPages] = useState(false);
  const [failedPages, setFailedPages] = useState<Set<number>>(new Set());
  const pageRatios = useRef(new Map<number, number>());
  const currentIndexRef = useRef(0);
  currentIndexRef.current = pageIndex;
  const scrollKey = `mangaba.reader.scroll.${chapterId}`;
  const revealControls = useCallback(() => {
    setControlsVisible(true);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setControlsVisible(false), 2200);
  }, []);
  useEffect(() => {
    revealControls();
    return () => clearTimeout(idleTimer.current);
  }, [revealControls]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { t } = useTranslation();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        setFailedPages(new Set());
        cropCacheRef.current.clear();
        thematicCacheRef.current.clear();
        thumbCacheRef.current.clear();
        setZoom(1);

        const settings = await api.getSettings();
        const [urls, saved, mangaChapters, resolvedPrefs] = await Promise.all([
          api.getChapterPages(chapterId),
          api.getReadingProgress(chapterId),
          mangaId ? api.getChapters(mangaId, settings.default_language, chapterId) : Promise.resolve([]),
          mangaId ? api.resolveReaderPreferences(mangaId).catch(() => null) : Promise.resolve(null),
        ]);

        if (cancelled) return;
        mangaOffsetDefault.current = Number(resolvedPrefs?.page_offset_default ?? 0);
        if (resolvedPrefs) {
          setLayout((resolvedPrefs.reading_mode as "single" | "double" | "scroll") || "single");
          setDirection(resolvedPrefs.direction === "rtl" ? "rtl" : "ltr");
          setCropBorders(resolvedPrefs.crop_borders);
          setFilters(parseReaderFilters(resolvedPrefs.filters_json));
          setBgColor(resolvedPrefs.bg_color || "#000000");
          setHasMangaOverride(resolvedPrefs.has_manga_override);
        } else {
          setLayout((settings.reader_layout as "single" | "double" | "scroll") || "single");
          setDirection(settings.reader_mode === "rtl" ? "rtl" : "ltr");
          setCropBorders(Boolean(settings.reader_crop_borders));
          setFilters(parseReaderFilters(settings.reader_filters_json));
          setBgColor(settings.reader_bg_color || "#000000");
          setHasMangaOverride(false);
        }
        setFit((settings.reader_fit as "auto" | "width" | "height") || "auto");

        const currentChapter = mangaChapters.find((c) => c.id === chapterId);
        const initialOffset = currentChapter?.page_offset ?? resolvedPrefs?.page_offset_default ?? 0;
        setPageOffset(initialOffset === 1 ? 1 : 0);

        setPages(urls);
        setChapters(mangaChapters);
        setPageIndex(Math.max(0, Math.min(Number(saved.page_index) || 0, urls.length - 1)));
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [chapterId, mangaId, loadAttempt]);

  useEffect(() => {
    if (loading || !pages.length || !("__TAURI_INTERNALS__" in window)) return;
    let cancelled = false;
    const start = currentIndexRef.current;
    const queue = [...pages.slice(start), ...pages.slice(0, start)].filter(url => url.startsWith("https://"));
    let next = 0;
    async function fillCache() {
      while (!cancelled && next < queue.length) {
        const url = queue[next++];
        try {
          await api.cacheChapterPage(url);
        } catch {
          // Keep preparing other pages. Opening a missing page retries its download.
        }
      }
    }
    void fillCache();
    void fillCache();
    return () => { cancelled = true; };
  }, [pages, loading]);

  useEffect(() => {
    if (!pages.length) return;
    let active = true;
    const requestId = ++progressRequestId.current;
    const saveTask = progressSaveQueue.current.catch(() => undefined).then(async () => {
      if (requestId !== progressRequestId.current) return;
      await api.saveReadingProgress(chapterId, pageIndex);
      if (pageIndex >= pages.length - 1 || (layout === "double" && pageIndex === pages.length - 2 && pageIndex % 2 === pageOffset)) await api.markChapterRead(chapterId);
    });
    progressSaveQueue.current = saveTask;
    void saveTask.then(() => {
      if (active) setProgressError(false);
    }).catch(() => {
      if (active) setProgressError(true);
    });

    return () => { active = false; };
  }, [chapterId, pageIndex, pages, layout, pageOffset]);

  useEffect(() => {
    if (!isAndroid || !pages.length) return;
    const saveBeforeSuspend = () => {
      if (document.visibilityState !== "hidden") return;
      const index = currentIndexRef.current;
      progressSaveQueue.current = progressSaveQueue.current.catch(() => undefined)
        .then(() => api.saveReadingProgress(chapterId, index));
      void progressSaveQueue.current.catch(() => setProgressError(true));
    };
    document.addEventListener("visibilitychange", saveBeforeSuspend);
    return () => document.removeEventListener("visibilitychange", saveBeforeSuspend);
  }, [chapterId, pages]);

  useLayoutEffect(() => {
    const root = readerBodyRef.current;
    if (!root || layout !== "scroll" || !pages.length) return;
    const slots = root.querySelectorAll<HTMLElement>("[data-page-index]");
    const initial = currentIndexRef.current;
    const target = slots[initial];
    if (!target) return;
    let fraction = 0;
    try {
      const saved = JSON.parse(localStorage.getItem(scrollKey) || "null");
      if (saved?.index === initial && Number.isFinite(saved.fraction)) {
        fraction = Math.max(0, Math.min(1, saved.fraction));
      }
    } catch { /* Page-level progress remains available. */ }
    let anchorIndex = initial;
    let anchorFraction = fraction;
    let viewportWidth = root.clientWidth;
    let restoring = true;
    const restore = () => {
      const slot = slots[anchorIndex];
      root.scrollTop = slot.offsetTop + anchorFraction * slot.offsetHeight;
    };
    const preserveAnchor = () => {
      restoring = true;
      viewportWidth = root.clientWidth;
      restore();
    };
    restore();
    const resize = new ResizeObserver(() => {
      if (isAndroid && viewportWidth !== root.clientWidth) preserveAnchor();
      else if (restoring) restore();
    });
    slots.forEach(slot => resize.observe(slot));
    if (isAndroid) {
      resize.observe(root);
      window.addEventListener("orientationchange", preserveAnchor);
    }
    const startReading = (event: Event) => {
      if (isAndroid && event.type === "keydown" &&
          !["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes((event as KeyboardEvent).key)) return;
      restoring = false;
      if (!isAndroid) resize.disconnect();
    };
    const inputEvents = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    inputEvents.forEach(name => window.addEventListener(name, startReading, true));
    const record = () => {
      if (restoring || document.hidden || (isAndroid && root.clientWidth !== viewportWidth)) return;
      let low = 0, high = slots.length - 1;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (slots[mid].offsetTop <= root.scrollTop + 1) low = mid;
        else high = mid - 1;
      }
      const slot = slots[low];
      const fraction = Math.max(0, (root.scrollTop - slot.offsetTop) / Math.max(1, slot.offsetHeight));
      anchorIndex = low;
      anchorFraction = fraction;
      setPageIndex(low);
      try { localStorage.setItem(scrollKey, JSON.stringify({ index: low, fraction })); } catch { /* Storage unavailable. */ }
    };
    root.addEventListener("scroll", record, { passive: true });
    return () => {
      resize.disconnect();
      window.removeEventListener("orientationchange", preserveAnchor);
      inputEvents.forEach(name => window.removeEventListener(name, startReading, true));
      root.removeEventListener("scroll", record);
    };
  }, [layout, pages, scrollKey]);

  const mangaPreferences = {
    manga_id: mangaId ?? "", reading_mode: layout, direction, page_offset_default: pageOffset,
    crop_borders: cropBorders, filters_json: JSON.stringify(filters), bg_color: bgColor,
  };
  const updateSetting = (key: string, value: string | boolean) => {
    const fields: Record<string, string> = {
      reader_layout: "reading_mode", reader_mode: "direction", reader_crop_borders: "crop_borders",
      reader_filters_json: "filters_json", reader_bg_color: "bg_color",
    };
    const field = fields[key];
    const persist = () => hasMangaOverride && mangaId && field
      ? api.saveMangaPreferences({ ...mangaPreferences, page_offset_default: mangaOffsetDefault.current, [field]: value })
      : api.updateSettings({ [key]: value });
    preferenceWrites.current = preferenceWrites.current.then(persist).then(
      () => setPreferenceError(false), () => setPreferenceError(true)
    );
  };

  const turnPage = useCallback((step: number) => {
    if (!pages.length) return;
    setPageIndex(index => {
      if (layout !== "double") return Math.max(0, Math.min(pages.length - 1, index + step));
      const start = index < pageOffset ? 0 : index - (index - pageOffset) % 2;
      const next = start === 0 && step > 0 && pageOffset ? 1 : Math.max(0, start + step * 2);
      return next >= pages.length ? index : next;
    });
  }, [layout, pages.length, pageOffset]);

  useEffect(() => {
    if (loading || !pages.length || layout === "scroll" || !edgeWidth || zoom !== 1) {
      setShowZones(false);
      return;
    }
    setShowZones(true);
    const timeout = window.setTimeout(() => setShowZones(false), 3200);
    return () => window.clearTimeout(timeout);
  }, [loading, pages.length, layout, edgeWidth, chapterId, direction, zoom]);

  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    if (event.key === "Escape") {
      if (showSettings || showFilters) { setShowSettings(false); setShowFilters(false); }
      else onBack();
      return;
    }
    if (event.key === "Tab") revealControls();
    if (event.target instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "l") { onOpenLibrary(); return; }
    if (event.key === "s") { revealControls(); setShowSettings(value => !value); }
    if (event.key === "+" || event.key === "=") setZoom(z => Math.min(8, z + 0.25));
    if (event.key === "0") setZoom(1);
    if (event.key === "-") setZoom(z => Math.max(0.5, z - 0.25));
    if (layout !== "scroll" && ["ArrowRight", "ArrowLeft"].includes(event.key)) {
      event.preventDefault();
      turnPage((event.key === "ArrowRight") === (direction === "ltr") ? 1 : -1);
    }
  }, [layout, direction, onBack, onOpenLibrary, turnPage, revealControls, showSettings, showFilters]);

  useEffect(() => {
    if (!isAndroid) return;
    const listener = onBackButtonPress(({ canGoBack }) => {
      if (showFilters || showSettings) {
        setShowFilters(false);
        setShowSettings(false);
      } else if (canGoBack) {
        window.history.back();
      } else {
        onBack();
      }
    });
    return () => { void listener.then(subscription => subscription.unregister()).catch(console.error); };
  }, [showFilters, showSettings, onBack]);

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(event.target as Node)) {
        setShowSettings(false);
      }
      if (filtersRef.current && !filtersRef.current.contains(event.target as Node)) {
        setShowFilters(false);
      }
    };
    if (showSettings || showFilters) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showSettings, showFilters]);

  const zoomValue = useRef(zoom);
  const zoomAnchor = useRef<{ slot: HTMLElement; x: number; y: number; clientX: number; clientY: number } | null>(null);
  useLayoutEffect(() => {
    zoomValue.current = zoom;
    const root = readerBodyRef.current;
    const anchor = zoomAnchor.current;
    if (!root || !anchor) return;
    zoomAnchor.current = null;
    const rect = anchor.slot.getBoundingClientRect();
    root.scrollBy(rect.left + rect.width * anchor.x - anchor.clientX, rect.top + rect.height * anchor.y - anchor.clientY);
  }, [zoom]);

  useEffect(() => {
    const root = readerBodyRef.current;
    if (!root) return;
    const scaleAt = (value: number, clientX: number, clientY: number) => {
      const next = Math.min(8, Math.max(0.5, value));
      if (next === zoomValue.current) return;
      const slot = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-page-index]");
      if (slot && root.contains(slot)) {
        const rect = slot.getBoundingClientRect();
        zoomAnchor.current = { slot, clientX, clientY, x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height };
      }
      setZoom(next);
    };
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      scaleAt(zoomValue.current + (event.deltaY < 0 ? 0.1 : -0.1), event.clientX, event.clientY);
    };
    let distance = 0, initialZoom = 1;
    const pinch = (event: TouchEvent) => {
      if (event.touches.length !== 2) { distance = 0; return; }
      event.preventDefault();
      const [a, b] = Array.from(event.touches);
      const span = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (!distance) { distance = span; initialZoom = zoomValue.current; return; }
      scaleAt(initialZoom * span / distance, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
    };
    root.addEventListener("wheel", wheel, { passive: false });
    const touchEvents = ["touchstart", "touchmove", "touchend", "touchcancel"] as const;
    touchEvents.forEach(name => root.addEventListener(name, pinch, { passive: false }));
    return () => {
      root.removeEventListener("wheel", wheel);
      touchEvents.forEach(name => root.removeEventListener(name, pinch));
    };
  }, []);

  const visiblePages = useMemo(() => {
    if (layout === "scroll") {
      return pages.map((src, i) => ({ src, actualIndex: i }));
    }
    
    if (layout === "single") {
      return [{ src: pages[pageIndex], actualIndex: pageIndex }];
    }

    if (layout === "double") {
      if (pageOffset === 1 && pageIndex === 0) {
        return [{ src: pages[0], actualIndex: 0 }];
      }
      const startIdx = pageOffset === 1
        ? (pageIndex % 2 === 1 ? pageIndex : Math.max(1, pageIndex - 1))
        : (pageIndex % 2 === 0 ? pageIndex : Math.max(0, pageIndex - 1));

      const p = [];
      if (startIdx < pages.length) p.push({ src: pages[startIdx], actualIndex: startIdx });
      if (startIdx + 1 < pages.length) p.push({ src: pages[startIdx + 1], actualIndex: startIdx + 1 });
      
      if (direction === "rtl" && p.length === 2) {
        return [p[1], p[0]];
      }
      return p;
    }
    return [];
  }, [layout, direction, pageIndex, pages, pageOffset]);

  const nextChapter = useMemo(() => {
    const currentIndex = chapters.findIndex((chapter) => chapter.id === chapterId);
    if (currentIndex === -1) return undefined;
    return chapters.slice(currentIndex + 1).find(isChapterReadable);
  }, [chapterId, chapters]);

  // Aplicação das classes baseadas no modo de exibição solicitado
  const getContainerStyles = () => {
    if (zoom !== 1) return layout === "scroll" ? "" : "flex items-start justify-center";
    if (layout === "scroll") return "w-full max-w-3xl";
    if (layout === "double") {
      return fit === "height" || fit === "auto" 
        ? "w-1/2 h-full flex items-center justify-center" 
        : "w-1/2 h-auto flex items-start justify-center";
    }
    return fit === "height" || fit === "auto" 
      ? "w-full h-full flex items-center justify-center" 
      : "w-full h-auto flex items-start justify-center";
  };

  async function retryPageImages() {
    if (refreshingPages) return;
    setRefreshingPages(true);
    try {
      const fresh = await api.getChapterPages(chapterId);
      if (!fresh.length) throw new Error(t("reader.empty_title"));
      setPages(previous => previous.length === fresh.length && previous.every((url, i) => url === fresh[i]) ? previous : fresh);
      setPageIndex(index => Math.min(index, fresh.length - 1));
      setFailedPages(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshingPages(false);
    }
  }

  const getImgStyles = () => {
    if (layout === "scroll") return "w-full h-auto";
    switch (fit) {
      case "auto": return zoom === 1 ? "w-full h-full object-contain max-h-screen" : "w-full h-full object-contain";
      case "width": return "w-full h-auto";
      case "height": return "h-screen w-auto object-contain";
      default: return "";
    }
  };

  const handleImageLoad = useCallback((actualIndex: number, img: HTMLImageElement) => {
    if (cropBorders && !cropCacheRef.current.has(actualIndex)) {
      cropCacheRef.current.set(actualIndex, detectCropInsets(img));
      setCropVersion((v) => v + 1);
    }
    if (bgColor === "thematic" && !thematicCacheRef.current.has(actualIndex)) {
      const color = extractThematicColor(img);
      if (color) {
        thematicCacheRef.current.set(actualIndex, color);
        if (actualIndex === pageIndex) setThematicColor(color);
      }
    }
    if (!thumbCacheRef.current.has(actualIndex)) {
      const thumb = generateThumbnail(img, 120);
      if (thumb) {
        if (thumbCacheRef.current.size >= 60) {
          const oldest = thumbCacheRef.current.keys().next().value;
          if (oldest !== undefined) thumbCacheRef.current.delete(oldest);
        }
        thumbCacheRef.current.set(actualIndex, thumb);
        setThumbVersion((v) => v + 1);
      }
    }
  }, [cropBorders, bgColor, pageIndex]);

  useEffect(() => {
    if (bgColor === "thematic") {
      const cached = thematicCacheRef.current.get(pageIndex);
      if (cached) setThematicColor(cached);
    }
  }, [bgColor, pageIndex]);

  useLayoutEffect(() => {
    readerBodyRef.current?.querySelectorAll<HTMLImageElement>("[data-page-index] img").forEach(img => {
      if (img.complete && img.naturalWidth) handleImageLoad(Number(img.closest<HTMLElement>("[data-page-index]")?.dataset.pageIndex), img);
    });
  }, [handleImageLoad, layout]);

  const resolvedBgColor = bgColor === "thematic" ? thematicColor : bgColor;
  const cssFilter = `brightness(${filters.brightness}) grayscale(${filters.grayscale}%) invert(${filters.invert}%)`;

  const doubleSpreads = useMemo(() => {
    if (layout !== "double" || pages.length === 0) return [];
    const spreads: number[] = [];
    let i = 0;
    if (pageOffset === 1) {
      spreads.push(0);
      i = 1;
    }
    while (i < pages.length) {
      spreads.push(i);
      i += 2;
    }
    return spreads;
  }, [layout, pages.length, pageOffset]);

  const currentSpreadIndex = useMemo(() => {
    if (layout !== "double") return pageIndex;
    const idx = doubleSpreads.findIndex((start, sIdx) => {
      const next = doubleSpreads[sIdx + 1] ?? pages.length;
      return pageIndex >= start && pageIndex < next;
    });
    return idx >= 0 ? idx : 0;
  }, [layout, doubleSpreads, pageIndex, pages.length]);

  const togglePageOffset = async () => {
    const next: 0 | 1 = pageOffset === 0 ? 1 : 0;
    setPageOffset(next);
    try {
      await api.setChapterPageOffset(chapterId, next);
    } catch { setPageOffset(next === 1 ? 0 : 1); setPreferenceError(true); }
  };

  const toggleCropBorders = () => {
    const next = !cropBorders;
    setCropBorders(next);
    void updateSetting("reader_crop_borders", next);
  };

  const updateFilters = (next: ReaderFilters) => {
    setFilters(next);
    void updateSetting("reader_filters_json", JSON.stringify(next));
  };

  const updateBgColor = (next: string) => {
    setBgColor(next);
    void updateSetting("reader_bg_color", next);
  };

  const saveForManga = async () => {
    if (!mangaId) return;
    try {
      await preferenceWrites.current;
      await api.saveMangaPreferences(mangaPreferences);
      mangaOffsetDefault.current = pageOffset;
      setHasMangaOverride(true);
      setPreferenceError(false);
    } catch { setPreferenceError(true); }
  };

  const removeMangaOverride = async () => {
    if (!mangaId) return;
    try {
      await preferenceWrites.current;
      await api.deleteMangaPreferences(mangaId);
      setPreferenceError(false);
    } catch { setPreferenceError(true); return; }
    setHasMangaOverride(false);
    const resolved = await api.resolveReaderPreferences(mangaId).catch(() => null);
    if (resolved) {
      setLayout((resolved.reading_mode as "single" | "double" | "scroll") || "single");
      setDirection(resolved.direction === "rtl" ? "rtl" : "ltr");
      setCropBorders(resolved.crop_borders);
      setFilters(parseReaderFilters(resolved.filters_json));
      setBgColor(resolved.bg_color || "#000000");
    }
  };

  const currentChapter = chapters.find(chapter => chapter.id === chapterId);
  const chapterLabel = currentChapter?.chapter
    ? t("reader.numbered_chapter", { number: currentChapter.chapter })
    : currentChapter?.title || t("reader.current_chapter");
  const pageTools = (
    <>
        <Button
          aria-pressed={cropBorders}
          aria-label="Corte automático de bordas"
          onClick={toggleCropBorders}
          size="icon"
          title="Corte automático de bordas"
          variant={cropBorders ? "default" : "outline"}
        >
          <Crop className="h-4 w-4" />
        </Button>

        <Button
          aria-pressed={pageOffset === 1}
          aria-label="Offset de página dupla"
          disabled={layout !== "double"}
          onClick={() => void togglePageOffset()}
          size="icon"
          title="Offset de página dupla"
          variant={pageOffset === 1 && layout === "double" ? "default" : "outline"}
        >
          <Columns2 className="h-4 w-4" />
        </Button>

        <div className="flex items-center gap-1">
          <Button
            aria-label="Diminuir zoom"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
            size="icon"
            variant="outline"
          >
            <ZoomOut className="h-4 w-4" />
          </Button>
          <button
            className="min-w-[44px] text-xs font-medium text-muted-foreground hover:text-foreground"
            onClick={() => setZoom(1)}
            title="Resetar zoom"
            type="button"
          >
            {Math.round(zoom * 100)}%
          </button>
          <Button
            aria-label="Aumentar zoom"
            onClick={() => setZoom((z) => Math.min(8, Number((z + 0.15).toFixed(2))))}
            size="icon"
            variant="outline"
          >
            <ZoomIn className="h-4 w-4" />
          </Button>
        </div>
    </>
  );

  return (
    <section data-controls={controlsVisible || showSettings || showFilters || isScrubbing || preferenceError || progressError ? "visible" : "hidden"} onPointerMove={event => { if (event.pointerType === "mouse") revealControls(); }} onFocusCapture={event => { if (event.target.matches(":focus-visible")) revealControls(); }} className="mangaba-reader-screen flex flex-col h-screen overflow-hidden relative">
      <div className="mangaba-reader-topbar flex-shrink-0 z-50 gap-2">
        <Button onClick={onBack} size="icon" variant="outline" aria-label={t("common.back")}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="mangaba-reader-title flex-1 truncate text-center">{chapterLabel}</div>

        <div className="reader-desktop-tools">{pageTools}</div>

        <div className="relative" ref={filtersRef}>
          <Button
            aria-expanded={showFilters}
            aria-label="Filtros visuais e fundo"
            onClick={() => setShowFilters(!showFilters)}
            size="icon"
            title="Filtros visuais e fundo"
            variant={showFilters ? "default" : "outline"}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </Button>
          {showFilters && (
            <div className="absolute right-0 top-12 w-72 bg-card border border-border-light shadow-xl rounded-xl p-4 z-50 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span>Brilho</span>
                  <span>{Math.round(filters.brightness * 100)}%</span>
                </div>
                <input
                  max={1.5}
                  min={0.5}
                  onChange={(e) => updateFilters({ ...filters, brightness: Number(e.target.value) })}
                  step={0.05}
                  type="range"
                  aria-label="Brilho"
                  value={filters.brightness}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span>Escala de cinza</span>
                  <span>{filters.grayscale}%</span>
                </div>
                <input
                  max={100}
                  min={0}
                  onChange={(e) => updateFilters({ ...filters, grayscale: Number(e.target.value) })}
                  step={5}
                  type="range"
                  aria-label="Escala de cinza"
                  value={filters.grayscale}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span>Inversão de cores</span>
                  <span>{filters.invert}%</span>
                </div>
                <input
                  max={100}
                  min={0}
                  onChange={(e) => updateFilters({ ...filters, invert: Number(e.target.value) })}
                  step={5}
                  type="range"
                  aria-label="Inversão de cores"
                  value={filters.invert}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Cor de Fundo</span>
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { id: "#000000", label: "Preto" },
                    { id: "#FFFFFF", label: "Branco" },
                    { id: "#F4ECD8", label: "Sépia" },
                    { id: "thematic", label: "Temática" },
                  ].map((opt) => (
                    <button
                      className={cn(
                        "rounded-md border px-2 py-1 text-[11px]",
                        bgColor === opt.id ? "border-primary bg-primary/10 font-semibold" : "border-border",
                      )}
                      key={opt.id}
                      onClick={() => updateBgColor(opt.id)}
                      type="button"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
        
        <div className="relative" ref={settingsRef}>
          <Button 
            size="icon" 
            variant={showSettings ? "default" : "outline"} 
            aria-expanded={showSettings}
            aria-label={t("reader.settings_label")}
            onClick={() => setShowSettings(!showSettings)}
          >
            <Settings className="h-5 w-5" />
          </Button>
          
          {showSettings && (
             <div className="absolute right-0 top-12 w-64 bg-card border border-border-light shadow-xl rounded-xl p-4 z-50 flex flex-col gap-5">
                <div className="reader-mobile-tools">{pageTools}</div>
                <div className="flex flex-col gap-2">
                   <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Layout</span>
                   <select 
                      className="bg-secondary/50 rounded-lg p-2 text-sm border border-border-light outline-none focus:ring-1 focus:ring-primary" 
                      aria-label="Layout"
                      value={layout} 
                      onChange={(e) => { 
                        setLayout(e.target.value as "single" | "double" | "scroll"); 
                        updateSetting("reader_layout", e.target.value); 
                      }}
                    >
                     <option value="single">{t("reader.layout_single")}</option>
                     <option value="double">{t("reader.layout_double")}</option>
                     <option value="scroll">{t("reader.mode_scroll")}</option>
                   </select>
                </div>
                
                <div className="flex flex-col gap-2">
                   <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Direção</span>
                   <select 
                      className="bg-secondary/50 rounded-lg p-2 text-sm border border-border-light outline-none focus:ring-1 focus:ring-primary" 
                      aria-label="Direção"
                      value={direction} 
                      onChange={(e) => { 
                        setDirection(e.target.value as "ltr" | "rtl"); 
                        updateSetting("reader_mode", e.target.value); 
                      }}
                    >
                     <option value="ltr">{t("reader.direction_ltr")}</option>
                     <option value="rtl">{t("reader.direction_rtl")}</option>
                   </select>
                </div>
                
                <div className="flex flex-col gap-2">
                   <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Ajuste de Imagem</span>
                   <select 
                      className="bg-secondary/50 rounded-lg p-2 text-sm border border-border-light outline-none focus:ring-1 focus:ring-primary" 
                      aria-label="Ajuste de imagem"
                      value={fit} 
                      onChange={(e) => { 
                        setFit(e.target.value as "auto" | "width" | "height"); 
                        updateSetting("reader_fit", e.target.value); 
                      }}
                    >
                     <option value="auto">{t("reader.fit_auto")}</option>
                     <option value="width">{t("reader.fit_width")}</option>
                     <option value="height">{t("reader.fit_height")}</option>
                   </select>
                </div>

                <label className="flex flex-col gap-2 text-sm">
                  {t("reader.edge_width")}
                  <select className="reader-edge-select" value={edgeWidth} onChange={event => {
                    const value = Number(event.target.value);
                    setEdgeWidth(value);
                    try { localStorage.setItem("mangaba.reader.edgeWidth", String(value)); } catch { /* Session setting still applies. */ }
                  }}>
                    <option value={0}>{t("reader.buttons_only")}</option>
                    {[15, 30, 40].map(value => <option key={value} value={value}>{value}%</option>)}
                  </select>
                </label>
                <Button size="sm" variant="outline" onClick={onOpenLibrary}>{t("reader.open_library")}</Button>
                {mangaId && (
                  <div className="flex flex-col gap-2 border-t border-border-light pt-3">
                    <Button onClick={() => void saveForManga()} size="sm" variant="outline">
                      Salvar como padrão para este mangá
                    </Button>
                    {hasMangaOverride && (
                      <Button onClick={() => void removeMangaOverride()} size="sm" variant="ghost">
                        Remover preferência do mangá
                      </Button>
                    )}
                  </div>
                )}
             </div>
          )}
        </div>
      </div>

      <div
        ref={readerBodyRef}
        data-layout={layout}
        onPointerDown={event => {
          tap.current = event.isPrimary && event.button === 0
            ? { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now() }
            : null;
        }}
        onPointerMove={event => {
          const start = tap.current;
          if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) tap.current = null;
        }}
        onPointerCancel={() => { tap.current = null; }}
        onContextMenu={() => { tap.current = null; }}
        onPointerUp={event => {
          const start = tap.current;
          tap.current = null;
          if (!start || start.id !== event.pointerId || performance.now() - start.time > 300 ||
              Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8 ||
              (event.target instanceof Element && event.target.closest("button, input, select, a")) ||
              loading || error || !pages.length) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const x = (event.clientX - rect.left) / rect.width;
          if (layout === "scroll" || zoom !== 1 || !edgeWidth || (x >= edgeWidth / 100 && x <= 1 - edgeWidth / 100)) {
            if (!controlsVisible) revealControls();
            else setControlsVisible(false);
          } else turnPage((x > 0.5) === (direction === "ltr") ? 1 : -1);
        }}
        style={{ backgroundColor: resolvedBgColor, alignItems: zoom > 1 ? "flex-start" : undefined, justifyContent: layout === "double" && zoom > 1 ? "flex-start" : undefined }}
        className={cn(
          "mangaba-reader-body flex-1 overflow-y-auto overflow-x-auto p-4 relative transition-colors",
          layout === "double" ? "flex flex-row justify-center items-center gap-0 w-full" : "flex flex-col items-center gap-4 w-full"
        )}
      >
        {loading && <Skeleton className="mx-auto h-[600px] w-full max-w-3xl rounded-md" />}
        {error && <EmptyState description={error} action={{ label: t("reader.retry_chapter"), onClick: () => setLoadAttempt(attempt => attempt + 1) }} title={t("reader.load_error")} variant="error" />}
        {!loading && !error && pages.length === 0 && <EmptyState description={t("reader.empty_description")} title={t("reader.empty_title")} />}
        
        {!loading && !error && pages.length > 0 && visiblePages.map(({ src, actualIndex }) => {
          const insets = cropBorders ? cropCacheRef.current.get(actualIndex) : null;
          const crop = insets && {
            x: insets.sourceWidth * insets.left / 100,
            y: insets.sourceHeight * insets.top / 100,
            width: insets.sourceWidth * (100 - insets.left - insets.right) / 100,
            height: insets.sourceHeight * (100 - insets.top - insets.bottom) / 100,
          };
          const imageStyle = { filter: cssFilter, maxHeight: zoom === 1 ? undefined : "none", height: zoom !== 1 && fit === "height" && layout !== "scroll" ? "100%" : undefined };
          return (
            <div
              className={cn("relative group", getContainerStyles())}
              style={{
                aspectRatio: layout === "scroll" && !failedPages.has(actualIndex) ? (crop ? crop.width / crop.height : pageRatios.current.get(actualIndex) ?? 0.5) : undefined,
                flexShrink: 0,
                width: zoom === 1 ? undefined : `${zoom * (layout === "double" ? 50 : 100)}%`,
                maxWidth: zoom === 1 ? undefined : layout === "scroll" ? `${48 * zoom}rem` : "none",
                height: zoom !== 1 && fit !== "width" && layout !== "scroll" ? `${zoom * 100}%` : undefined,
                marginInlineStart: layout === "double" && visiblePages.length === 1 && direction === "rtl" ? "auto" : undefined,
                marginInlineEnd: layout === "double" && visiblePages.length === 1 && direction === "ltr" ? "auto" : undefined,
              }}
              key={actualIndex}
              data-page-index={actualIndex}
              data-page-error={failedPages.has(actualIndex) || undefined}

            >
              {failedPages.has(actualIndex) ? (
                <div role="status" className="flex h-full min-h-32 flex-col items-center justify-center gap-2 bg-card text-foreground">
                  <span>{t("reader.image_failed", { page: actualIndex + 1 })}</span>
                  <Button disabled={refreshingPages} onClick={event => {
                    event.stopPropagation();
                    void retryPageImages();
                  }}>{t("reader.retry_image")}</Button>
                </div>
              ) : (layout !== "scroll" || Math.abs(actualIndex - pageIndex) <= 4) && (
              <PageSource key={src} url={src} onError={() => setFailedPages(previous => new Set(previous).add(actualIndex))}>{imageSrc => <>
              <img 
                alt={t("reader.page_alt", { page: actualIndex + 1 })} 
                crossOrigin="anonymous"
                loading={layout === "scroll" ? "lazy" : "eager"} 
                onLoad={e => {
                  const img = e.currentTarget;
                  const ratio = img.naturalWidth / img.naturalHeight;
                  pageRatios.current.set(actualIndex, ratio);
                  if (layout === "scroll" && !crop) img.parentElement!.style.aspectRatio = String(ratio);
                  handleImageLoad(actualIndex, img);
                }}
                onError={() => setFailedPages(previous => new Set(previous).add(actualIndex))}
                src={imageSrc} 
                style={{ ...imageStyle, display: crop ? "none" : undefined }}
                className={getImgStyles()}
              />
              {crop && insets && (
                <svg role="img" aria-label={t("reader.page_alt", { page: actualIndex + 1 })}
                  width={crop.width} height={crop.height} viewBox={`0 0 ${crop.width} ${crop.height}`}
                  className={getImgStyles()} style={imageStyle}>
                  <svg width={crop.width} height={crop.height} overflow="hidden">
                    <image href={imageSrc} x={-crop.x} y={-crop.y} width={insets.sourceWidth} height={insets.sourceHeight} />
                  </svg>
                </svg>
              )}
              </>}</PageSource>)}
              <span className="absolute right-4 bottom-4 border border-border bg-card/80 backdrop-blur text-muted-foreground text-[10px] font-bold px-2 py-0.5 rounded-full opacity-0 group-hover:opacity-100 transition-opacity">
                {actualIndex + 1}
              </span>
            </div>
          );
        })}
      </div>

      {showZones && (
        <div className="reader-zone-guide" aria-hidden="true">
          {[false, true].map(right => {
            const forward = right === (direction === "ltr");
            return <div key={String(right)} style={{ width: edgeWidth + "%" }}>
              <span>{right ? "→" : "←"}</span>{t(forward ? "reader.next_page" : "reader.previous_page")}
            </div>;
          })}
        </div>
      )}
      {layout !== "scroll" && !edgeWidth && pages.length > 0 && (
        <div className="reader-page-buttons" dir={direction}>
          <Button disabled={pageIndex === 0} onClick={() => turnPage(-1)}>{t("reader.previous_page")}</Button>
          <Button disabled={pageIndex >= pages.length - 1 || (layout === "double" && pageIndex === pages.length - 2 && pageIndex % 2 === pageOffset)} onClick={() => turnPage(1)}>{t("reader.next_page")}</Button>
        </div>
      )}
      <div className="mangaba-reader-bottombar flex-shrink-0 z-50 relative">
        {isScrubbing && scrubIndex !== null && pages.length > 0 && (
          <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 flex items-center gap-2 rounded-xl border border-border bg-card/95 p-2 shadow-xl backdrop-blur">
            {Array.from({ length: 5 }, (_, offset) => scrubIndex - 2 + offset)
              .filter((idx) => idx >= 0 && idx < pages.length)
              .map((idx) => {
                const thumb = thumbCacheRef.current.get(idx);
                return (
                  <div
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-md p-1",
                      idx === scrubIndex ? "ring-2 ring-primary bg-primary/10" : "opacity-75",
                    )}
                    key={idx}
                  >
                    <img alt={t("reader.page_alt", { page: idx + 1 })} className="h-24 w-16 rounded object-contain" src={thumb ?? pages[idx]} />
                    <span className="text-[10px] font-medium">{idx + 1}</span>
                  </div>
                );
              })}
          </div>
        )}
        <span className="mangaba-ann-label"><Keyboard aria-hidden="true" className="h-3.5 w-3.5" />{t("reader.keyboard_hint")}</span>
        <span className="mangaba-page-counter">{pages.length ? `${pageIndex + 1} / ${pages.length}` : "0 / 0"}</span>
        {preferenceError && <span role="alert">{t("reader.preference_save_error")}</span>}
        {progressError && <span role="alert" className="text-xs text-destructive">{t("reader.progress_save_error")}</span>}
        <input
          aria-valuetext={t("reader.page_label", { page: pageIndex + 1, total: pages.length })}
          aria-label="Navegar páginas"
          className="flex-1 accent-primary cursor-pointer"
          max={layout === "double" ? Math.max(doubleSpreads.length - 1, 0) : Math.max(pages.length - 1, 0)}
          min={0}
          onChange={(e) => {
            const val = Number(e.target.value);
            const targetPage = layout === "double" ? (doubleSpreads[val] ?? 0) : val;
            setScrubIndex(targetPage);
            setPageIndex(targetPage);
            if (layout === "scroll") {
              const el = readerBodyRef.current?.querySelector<HTMLElement>(`[data-page-index="${targetPage}"]`);
              el?.scrollIntoView({ behavior: "auto", block: "start" });
            }
          }}
          onFocus={() => setIsScrubbing(true)}
          onBlur={() => setIsScrubbing(false)}
          onMouseDown={() => setIsScrubbing(true)}
          onMouseUp={() => {
            setIsScrubbing(false);
            setScrubIndex(null);
          }}
          onTouchEnd={() => {
            setIsScrubbing(false);
            setScrubIndex(null);
          }}
          onTouchStart={() => setIsScrubbing(true)}
          type="range"
          value={layout === "double" ? currentSpreadIndex : pageIndex}
        />
        <Button size="sm" variant="outline" onClick={async () => {
          try {
            await api.markChapterRead(chapterId);
            setProgressError(false);
          } catch {
            setProgressError(true);
          }
        }}>
          <Check className="h-4 w-4" />
          {t("reader.mark_read")}
        </Button>
        <Button disabled={!nextChapter} onClick={() => nextChapter && onOpenChapter(nextChapter.id)} size="sm" variant="outline">
          <BookOpen className="h-4 w-4" />
          {t("reader.next_chapter")}
        </Button>
      </div>
    </section>
  );
}

