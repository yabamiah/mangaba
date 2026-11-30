import { useEffect, useState } from "react";
import { Clock3, Compass, Home, Library, Moon, PanelLeftClose, PanelLeftOpen, Search, Settings, User } from "lucide-react";
import { Button } from "@pequiplan/ui";
import { useTranslation } from "react-i18next";
import type { Page, RouteState } from "../app/navigation";
import { api } from "../lib/api";

import { navigationAvatar } from "../features/profile/navigationAvatar";

const navItems: Array<{ page: Page; labelKey: string; icon: React.ComponentType<{ className?: string }> }> = [
  { page: "home", labelKey: "nav.home", icon: Home },
  { page: "library", labelKey: "nav.library", icon: Library },
  { page: "discover", labelKey: "nav.discover", icon: Compass },
  { page: "search", labelKey: "nav.search", icon: Search },
  { page: "history", labelKey: "nav.history", icon: Clock3 },
  { page: "profile", labelKey: "nav.profile", icon: User },
  { page: "settings", labelKey: "nav.settings", icon: Settings },
];

interface AppShellProps {
  route: RouteState;
  mangaTitle?: string;
  onNavigate: (route: RouteState) => void;
  children: React.ReactNode;
}

export function AppShell({ route, onNavigate, children }: AppShellProps) {
  const activePage = route.page === "manga" || route.page === "reader" ? (route.fromPage ?? "library") : route.page;
  const { t } = useTranslation();
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem("mangaba.sidebarCollapsed") === "true"
  );
  const [headerAvatar, setHeaderAvatar] = useState<{
    enabled: boolean;
    src: string | null;
    initials: string;
    accent: string;
  }>({ enabled: false, src: null, initials: "MG", accent: "#d17a5f" });

  function toggleSidebarCollapsed() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem("mangaba.sidebarCollapsed", String(next));
      return next;
    });
  }

  useEffect(() => {
    let initialReadPending = true;
    function handleProfileUpdate(event: Event) {
      initialReadPending = false;
      setHeaderAvatar((event as CustomEvent<ReturnType<typeof navigationAvatar>>).detail);
    }
    window.addEventListener("mangaba:profile-updated", handleProfileUpdate);
    void api.getUserProfile().then(({profile}) => {
      if(initialReadPending) setHeaderAvatar(navigationAvatar(profile));
    }).catch(()=>{});
    return () => {
      initialReadPending = false;
      window.removeEventListener("mangaba:profile-updated", handleProfileUpdate);
    };
  }, []);

  const collapseLabel = t(sidebarCollapsed ? "nav.expand_sidebar" : "nav.collapse_sidebar");

  return (
    <div className="mangaba-shell min-h-screen paper-grid-hobonichi">
      <div
        className={`mangaba-app-frame ${route.page === "reader" ? "is-reader" : ""} ${
          sidebarCollapsed && route.page !== "reader" ? "is-sidebar-collapsed" : ""
        }`}
      >
        <aside className="mangaba-sidebar">
          <div className="mangaba-sidebar-top">
            <button aria-label={t("common.app_name")} className="mangaba-brand focus-ring" onClick={() => onNavigate({ page: "home" })} type="button">
              {sidebarCollapsed ? (
                <img alt="" className="mangaba-brand-symbol" height="32" src="/brand/mangaba-symbol.svg" width="32" />
              ) : (
                <>
                  <img alt="" className="mangaba-brand-logo mangaba-brand-logo-light" height="256" src="/brand/mangaba-logo.svg" width="759" />
                  <img alt="" className="mangaba-brand-logo mangaba-brand-logo-dark" height="256" src="/brand/mangaba-logo-dark.svg" width="759" />
                </>
              )}
            </button>
            <Button
              data-testid="sidebar-collapse-toggle"
              aria-expanded={!sidebarCollapsed}
              aria-label={collapseLabel}
              title={collapseLabel}
              className="mangaba-sidebar-item mangaba-sidebar-collapse-btn"
              onClick={toggleSidebarCollapsed}
              variant="section-stamp"
              icon={sidebarCollapsed ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
            />
          </div>
          <nav aria-label={t("nav.label")} className="mangaba-sidebar-nav">
            {navItems.map(({ page, labelKey, icon: Icon }) => {
              const isProfileWithAvatar = page === "profile" && headerAvatar.enabled;
              return (
                <Button
                  aria-label={t(labelKey)}
                  aria-current={activePage === page ? "page" : undefined}
                  title={t(labelKey)}
                  data-nav-page={page}
                  key={page}
                  onClick={() => onNavigate({ page })}
                  variant="section-stamp"
                  className={`mangaba-sidebar-item ${activePage === page ? "is-active" : ""}`}
                  icon={
                    isProfileWithAvatar ? (
                      <span
                        data-testid="app-header-avatar"
                        className="inline-flex h-5 w-5 items-center justify-center overflow-hidden rounded-full text-[10px] font-bold text-white"
                        style={{ backgroundColor: headerAvatar.accent }}
                      >
                        {headerAvatar.src ? (
                          <img alt="" className="h-full w-full object-cover" src={headerAvatar.src} />
                        ) : (
                          headerAvatar.initials
                        )}
                      </span>
                    ) : (
                      <Icon className="h-5 w-5" />
                    )
                  }
                >
                  <span className="mangaba-sidebar-label">{t(labelKey)}</span>
                </Button>
              );
            })}
          </nav>
          <div className="mangaba-sidebar-spacer" />
          <Button
            className="mangaba-sidebar-item mangaba-theme-toggle"
            title={t("common.theme")}
            onClick={() => {
              const nextTheme = document.documentElement.classList.contains("dark") ? "light" : "dark";
              document.documentElement.classList.toggle("dark", nextTheme === "dark");
              localStorage.setItem("mangaba.theme", nextTheme);
              window.dispatchEvent(new CustomEvent("mangaba:theme-changed", { detail: nextTheme }));
              void api.updateSettings({ theme: nextTheme }).catch(() => {});
            }}
            variant="section-stamp"
            icon={<Moon className="h-5 w-5" />}
          >
            <span className="mangaba-sidebar-label">{t("common.theme")}</span>
          </Button>
        </aside>

        <main className="mangaba-main-shell">
          {children}
        </main>
      </div>
    </div>
  );
}
