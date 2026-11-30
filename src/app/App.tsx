import { AndroidShell } from "../components/AndroidShell";
import { ContinueReading } from "../pages/ContinueReading";
import { DiscoverPage } from "../pages/Discover";
import { isAndroid } from "./android";
import { useEffect, useState } from "react";
import { AppShell } from "../components/AppShell";
import { DashboardPage } from "../pages/Dashboard";
import { HistoryPage } from "../pages/History";
import { LibraryPage } from "../pages/Library";
import { MangaPage } from "../pages/Manga";
import { ReaderPage } from "../pages/Reader";
import { SearchPage } from "../pages/Search";
import { SettingsPage } from "../pages/Settings";
import { ProfilePage } from "../pages/Profile";
import { locationForRoute, routeFromLocation, type RouteState } from "./navigation";
import { api } from "../lib/api";

export function App() {
  const [route, setRoute] = useState<RouteState>(() => routeFromLocation(window.location));
  const [mangaTitle, setMangaTitle] = useState<string | undefined>();
  useEffect(() => {
    const onPopState = () => {
      const next = routeFromLocation(window.location);
      if (route.page === "profile" && next.page !== "profile" && !window.dispatchEvent(new Event("mangaba:leave-profile",{cancelable:true}))) {
        window.history.pushState(null,"",locationForRoute(route));
        return;
      }
      setRoute(next);
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("hashchange", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("hashchange", onPopState);
    };
  }, [route]);

  // Theme initialization: apply dark class based on saved setting + system preference
  useEffect(() => {
    async function initTheme() {
      try {
        const settings = await api.getSettings();
        localStorage.setItem("mangaba.theme", settings.theme);
        applyTheme(settings.theme);
      } catch {
        // Outside Tauri or settings not available — use stored theme or system preference
        applyTheme(localStorage.getItem("mangaba.theme") || "system");
      }
    }

    function applyTheme(theme: string) {
      if (theme === "dark") {
        document.documentElement.classList.add("dark");
      } else if (theme === "light") {
        document.documentElement.classList.remove("dark");
      } else {
        // system
        const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
        document.documentElement.classList.toggle("dark", prefersDark);
      }
    }

    void initTheme();

    // Listen for system theme changes
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    function handleChange() {
      // Only react if theme is set to "system"
      void api.getSettings().then((s) => {
        if (s.theme === "system") {
          document.documentElement.classList.toggle("dark", mediaQuery.matches);
        }
      }).catch(() => {
        document.documentElement.classList.toggle("dark", mediaQuery.matches);
      });
    }
    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, []);

  const navigate = (next: RouteState, options?: { replace?: boolean }) => {
    if(route.page==="profile" && next.page!=="profile" && !window.dispatchEvent(new Event("mangaba:leave-profile",{cancelable:true}))) return;
    // Clear manga title when navigating away from manga/reader
    if (next.page !== "manga" && next.page !== "reader") {
      setMangaTitle(undefined);
    }
    if (options?.replace || (isAndroid && next.page === "reader" && route.page === "reader")) {
      window.history.replaceState(null, "", locationForRoute(next));
    } else {
      window.history.pushState(null, "", locationForRoute(next));
    }
    setRoute(next);
  };

  const openManga = (mangaId: string) => navigate({ ...route, page: "manga", mangaId, fromPage: route.page });
  const openReader = (chapterId: string, mangaId?: string) =>
    navigate({ ...route, page: "reader", chapterId, mangaId: mangaId ?? route.mangaId });

  const pageKey = route.page === "manga"
    ? `manga-${route.mangaId}`
    : route.page === "reader"
      ? `reader-${route.chapterId}`
      : route.page;

  const Shell = isAndroid ? AndroidShell : AppShell;
  return (
    <Shell mangaTitle={mangaTitle} onNavigate={navigate} route={route}>
      <div className={route.page === "reader" ? "reader-route" : isAndroid ? "" : "soft-enter pb-24 md:pb-0"} key={pageKey}>
        {route.page === "discover" && <DiscoverPage route={route} onNavigate={navigate} onOpenManga={openManga} />}
        {route.page === "search" && <SearchPage key={route.creditId} creditId={route.creditId} creditName={route.creditName} creditRole={route.creditRole} clearCredit={() => navigate({page:"search",searchQuery:""})} initialQuery={route.searchQuery} onOpenManga={openManga} />}
        {isAndroid && route.page === "home" && (
          <ContinueReading
            onRead={openReader}
            onLibrary={() => navigate({ page: "library" })}
            onOpenManga={openManga}
          />
        )}
        {!isAndroid && route.page === "home" && (
          <DashboardPage
            onOpenManga={openManga}
            onOpenChapter={openReader}
            onSearch={(query) => navigate({ page: "search", searchQuery: query })}
            onOpenHistory={(date) => navigate({ page: "history", historyDate: date })}
          />
        )}
        {route.page === "library" && <LibraryPage onOpenManga={openManga} onSearch={() => navigate({ page: "search" })} onOpenSync={() => navigate({ page: "settings", settingsTab: "sync" })} />}
        {route.page === "manga" && route.mangaId && (
          <MangaPage
            mangaId={route.mangaId}
            onBack={() =>
              isAndroid && window.history.length > 1 && route.fromPage
                ? window.history.back()
                : navigate({
                    ...route,
                    page: route.fromPage || "search",
                    mangaId: undefined,
                    chapterId: undefined,
                    fromPage: undefined,
                  })
            }
            onAuthor={(creditId,creditName,creditRole) => navigate({page:"search",creditId,creditName,creditRole,searchQuery:""})}
            onOpenReader={openReader}
            onTitleLoaded={setMangaTitle}
          />
        )}
        {route.page === "reader" && route.chapterId && (
          <ReaderPage
            key={route.chapterId}
            onOpenLibrary={() => navigate({ page: "library" })}
            chapterId={route.chapterId}
            mangaId={route.mangaId}
            onBack={() =>
              isAndroid && window.history.length > 1 ? window.history.back() : route.mangaId
                ? navigate({ ...route, page: "manga", chapterId: undefined })
                : navigate({ ...route, page: "library", chapterId: undefined })
            }
            onOpenChapter={openReader}
          />
        )}
        {route.page === "history" && <HistoryPage date={route.historyDate} onClearDate={() => navigate({ page: "history" })} />}
        {route.page === "settings" && <SettingsPage initialTab={route.settingsTab} />}
        {route.page === "profile" && <ProfilePage onOpenManga={openManga} onNavigate={navigate} />}
      </div>
    </Shell>
  );
}
