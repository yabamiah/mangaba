import { isAndroid } from "./android";
export type Page = "home" | "search" | "library" | "manga" | "reader" | "history" | "settings" | "profile";

export interface RouteState {
  page: Page;
  mangaId?: string;
  chapterId?: string;
  historyDate?: string;
  searchQuery?: string;
  creditId?: string;
  creditName?: string;
  creditRole?: string;
  fromPage?: Page;
  settingsTab?: "general" | "accounts" | "sync";
}

const routePages = new Set<Page>(["home", "search", "library", "manga", "reader", "history", "settings", "profile"]);

export function routeFromLocation(location: Location): RouteState {
  const params = new URLSearchParams(location.hash.replace(/^#\/?/, ""));
  const page = params.get("page") as Page | null;
  if (isAndroid && (page === "profile" || (page === "settings" && params.get("settingsTab") !== "sync") || page === "history")) return { page: "home" };
  if (!page || !routePages.has(page)) return { page: "home" };
  const route: RouteState = {
    page,
    mangaId: params.get("mangaId") ?? undefined,
    chapterId: params.get("chapterId") ?? undefined,
    historyDate: params.get("historyDate") ?? undefined,
    creditId: params.get("creditId") ?? undefined,
    creditName: params.get("creditName") ?? undefined,
    creditRole: params.get("creditRole") ?? undefined,
    searchQuery: params.get("searchQuery") ?? undefined,
    fromPage: (params.get("fromPage") as Page | null) ?? undefined,
    settingsTab: (params.get("settingsTab") as "general" | "accounts" | "sync" | null) ?? undefined,
  };
  if ((page === "manga" && !route.mangaId) || (page === "reader" && !route.chapterId)) return { page: "home" };
  return route;
}

export function locationForRoute(route: RouteState): string {
  const params = new URLSearchParams({ page: route.page });
  for (const key of ["mangaId", "chapterId", "historyDate", "searchQuery", "creditId", "creditName", "creditRole", "fromPage", "settingsTab"] as const) {
    const value = route[key];
    if (value) params.set(key, value);
  }
  return `#/${params.toString()}`;
}
