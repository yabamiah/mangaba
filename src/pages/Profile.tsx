import { useCallback, useEffect, useMemo, useState } from "react";
import type { RouteState } from "../app/navigation";
import { api } from "../lib/api";
import type {
  CustomFilesCatalog,
  ProfileConfigV2,
  ProfileShowcaseData,
} from "../lib/bindings";
import { computeEffectiveProfileSurfaceAndText } from "../features/profile/contrast";
import {
  parseAndNormalizeDeclarativeLayout,
  type NormalizedDeclarativeLayout,
} from "../features/profile/customLayout";
import { sanitizeCustomCss } from "../features/profile/sanitizer";
import {
  DEFAULT_PROFILE_V2,
  migrateProfileV1ToV2,
  validateProfileV2,
} from "../features/profile/schema";
import type { FavoriteCategoryKey } from "../features/profile/components/ProfileFavoritesTabs";
import { notifyNavigationAvatar } from "../features/profile/navigationAvatar";
import { ProfileView } from "../features/profile/components/ProfileView";
import "../features/profile/styles/profile.css";

export interface ProfilePageProps {
  onOpenManga: (mangaId: string) => void;
  onNavigate: (route: RouteState) => void;
}

const EMPTY_SHOWCASE: ProfileShowcaseData = {
  statusCounts: {
    reading: 0,
    completed: 0,
    on_hold: 0,
    dropped: 0,
    plan_to_read: 0,
    re_reading: 0,
  },
  totalEntries: 0,
  chapters: 0,
  volumes: 0,
  days: 0,
  avgMinutesPerChapter: 8,
  isEstimated: true,
  meanScore: null,
  reread: 0,
  recentUpdates: [],
  mangaByStatus: {
    reading: [],
    completed: [],
    recentCompleted: [],
    on_hold: [],
    dropped: [],
    plan_to_read: [],
    re_reading: [],
  },
  achievements: [],
  favorites: {
    manga: [],
    characters: [],
    authors: [],
    groups: [],
  },
  syncState: "local",
  username: null,
  joinedAt: null,
};

const EMPTY_CATALOG: CustomFilesCatalog = {
  rootDir: "profile-custom/",
  themes: [],
  snippets: [],
  layouts: [],
  assets: [],
};

function cloneProfile(profile: ProfileConfigV2): ProfileConfigV2 {
  return JSON.parse(JSON.stringify(profile)) as ProfileConfigV2;
}

export function ProfilePage({ onOpenManga, onNavigate }: ProfilePageProps) {
  const [loading, setLoading] = useState(true);
  const [savedProfile, setSavedProfile] = useState<ProfileConfigV2>(() =>
    cloneProfile(DEFAULT_PROFILE_V2),
  );
  const [draftProfile, setDraftProfile] = useState<ProfileConfigV2>(() =>
    cloneProfile(DEFAULT_PROFILE_V2),
  );
  const [isEditing, setIsEditing] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [showcase, setShowcase] = useState<ProfileShowcaseData>(EMPTY_SHOWCASE);
  const [catalog, setCatalog] = useState<CustomFilesCatalog>(EMPTY_CATALOG);
  const [activeThemeCss, setActiveThemeCss] = useState("");
  const [activeSnippetsCss, setActiveSnippetsCss] = useState("");
  const [activeLayout, setActiveLayout] = useState<NormalizedDeclarativeLayout | null>(null);
  const [appIsDark, setAppIsDark] = useState(() =>
    typeof document !== "undefined" && document.documentElement.classList.contains("dark"),
  );

  const displayedProfile = isEditing ? draftProfile : savedProfile;

  const dirty = isEditing && JSON.stringify(draftProfile) !== JSON.stringify(savedProfile);
  useEffect(() => {
    if (!dirty) return;
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const leave = (e: Event) => { if (!window.confirm("Descartar as alterações do perfil e sair?")) e.preventDefault(); };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("mangaba:leave-profile", leave);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("mangaba:leave-profile", leave);
    };
  }, [dirty]);

  // Observe document.documentElement dark class or OS color scheme changes
  useEffect(() => {
    const syncDarkFlag = () => {
      const hasDarkClass = document.documentElement.classList.contains("dark");
      const mediaDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      setAppIsDark(hasDarkClass || mediaDark);
    };

    syncDarkFlag();
    const observer = new MutationObserver(syncDarkFlag);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", syncDarkFlag);
    window.addEventListener("mangaba:theme-changed", syncDarkFlag);
    return () => {
      observer.disconnect();
      mq.removeEventListener("change", syncDarkFlag);
      window.removeEventListener("mangaba:theme-changed", syncDarkFlag);
    };
  }, []);

  const reloadCatalog = useCallback(async (): Promise<CustomFilesCatalog> => {
    try {
      const cat = await api.listProfileCustomFiles();
      setCatalog(cat);
      return cat;
    } catch {
      return EMPTY_CATALOG;
    }
  }, []);

  // Load initial profile, showcase data, and custom files catalog
  useEffect(() => {
    let mounted = true;
    async function loadAll() {
      try {
        const [profileRes, showcaseRes, catRes] = await Promise.all([
          api.getUserProfile().catch(() => ({
            profile: cloneProfile(DEFAULT_PROFILE_V2),
            migratedFromV1: false,
            updatedAt: new Date().toISOString(),
          })),
          api.getProfileShowcaseData().catch(() => EMPTY_SHOWCASE),
          api.listProfileCustomFiles().catch(() => EMPTY_CATALOG),
        ]);

        if (!mounted) return;
        let normalizedProfile: ProfileConfigV2;
        try {
          if (profileRes.profile?.schemaVersion !== 2) {
            normalizedProfile = migrateProfileV1ToV2(profileRes.profile);
          } else {
            normalizedProfile = cloneProfile(profileRes.profile);
          }
          validateProfileV2(normalizedProfile);
        } catch {
          normalizedProfile = cloneProfile(DEFAULT_PROFILE_V2);
        }

        setSavedProfile(normalizedProfile);
        setDraftProfile(cloneProfile(normalizedProfile));
        setShowcase(showcaseRes);
        setCatalog(catRes);
        notifyNavigationAvatar(normalizedProfile, showcaseRes.username);
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    }
    void loadAll();
    return () => {
      mounted = false;
    };
  }, []);

  // Load active custom CSS theme, snippets, and declarative layout whenever customization changes
  const activeThemeName = displayedProfile.customization?.activeTheme || "";
  const activeSnippetNamesKey = (displayedProfile.customization?.activeSnippets || []).join("|");
  const activeLayoutName = displayedProfile.customization?.activeLayout || "";

  useEffect(() => {
    let cancelled = false;

    async function loadCustomContent() {
      // 1. Active CSS theme
      if (activeThemeName) {
        try {
          const rawCss = await api.readProfileCustomFile("theme", activeThemeName);
          if (!cancelled) {
            setActiveThemeCss(sanitizeCustomCss(rawCss));
          }
        } catch {
          if (!cancelled) setActiveThemeCss("");
        }
      } else {
        setActiveThemeCss("");
      }

      // 2. Active CSS snippets
      const snippetNames = activeSnippetNamesKey ? activeSnippetNamesKey.split("|") : [];
      if (snippetNames.length > 0) {
        const loadedSnippets: string[] = [];
        for (const sName of snippetNames) {
          try {
            const rawSnippet = await api.readProfileCustomFile("snippet", sName);
            loadedSnippets.push(sanitizeCustomCss(rawSnippet));
          } catch {
            // Skip missing snippet
          }
        }
        if (!cancelled) {
          setActiveSnippetsCss(loadedSnippets.join("\n"));
        }
      } else {
        setActiveSnippetsCss("");
      }

      // 3. Active declarative layout
      if (activeLayoutName) {
        try {
          const rawLayout = await api.readProfileCustomFile("layout", activeLayoutName);
          const parsedLayout = parseAndNormalizeDeclarativeLayout(rawLayout);
          if (!cancelled) {
            setActiveLayout(parsedLayout);
          }
        } catch {
          if (!cancelled) setActiveLayout(null);
        }
      } else {
        setActiveLayout(null);
      }
    }

    void loadCustomContent();
    return () => {
      cancelled = true;
    };
  }, [activeThemeName, activeSnippetNamesKey, activeLayoutName, catalog]);

  const contrastState = useMemo(
    () =>
      computeEffectiveProfileSurfaceAndText(
        displayedProfile,
        appIsDark,
        activeThemeCss,
        activeSnippetsCss,
      ),
    [displayedProfile, appIsDark, activeThemeCss, activeSnippetsCss],
  );

  const handleStartEditing = () => {
    setDraftProfile(cloneProfile(savedProfile));
    setIsEditing(true);
  };

  const handleApplyEdit = async () => {
    validateProfileV2(draftProfile);
    const savedPayload = await api.saveUserProfile(draftProfile);
    const nextSaved = cloneProfile(savedPayload.profile);
    setSavedProfile(nextSaved);
    setDraftProfile(cloneProfile(nextSaved));
    setIsEditing(false);
    notifyNavigationAvatar(nextSaved, showcase.username);
  };

  const handleCancelEdit = () => {
    if(dirty && !window.confirm("Descartar as alterações do perfil?")) return;
    setDraftProfile(cloneProfile(savedProfile));
    setIsEditing(false);
  };

  const handleRestoreDefault = async () => {
    const resetPayload = await api.resetUserProfile();
    const def = cloneProfile(resetPayload.profile);
    setSavedProfile(def);
    setDraftProfile(cloneProfile(def));
    notifyNavigationAvatar(def, showcase.username);
  };

  const handleExportJson = async (): Promise<string> => {
    return api.exportUserProfileJson();
  };

  const handleImportJson = async (rawJson: string): Promise<void> => {
    const importedPayload = await api.importUserProfileJson(rawJson);
    const next = cloneProfile(importedPayload.profile);
    setSavedProfile(next);
    setDraftProfile(cloneProfile(next));
    notifyNavigationAvatar(next, showcase.username);
  };

  const handleAutoFixContrast = () => {
    const next = cloneProfile(draftProfile);
    next.theme.background.overlay = Math.max(0.65, next.theme.background.overlay);
    if (next.customization?.activeTheme === "ai-low-contrast.css") {
      next.customization.activeTheme = undefined;
    }
    setDraftProfile(next);
  };

  const handleSyncMangaDex = async () => {
    setIsSyncing(true);
    try {
      await api.syncMangaDexProfile();
      const updatedShowcase = await api.getProfileShowcaseData();
      setShowcase(updatedShowcase);
      notifyNavigationAvatar(displayedProfile, updatedShowcase.username);
    } catch {
      // Keep local showcase if sync fails
    } finally {
      setIsSyncing(false);
    }
  };

  const handleAddFavorite = async (input: {
    category: FavoriteCategoryKey;
    targetId: string;
    name: string;
    subtitle?: string;
  }) => {
    await api.addUserFavorite(input);
    const updatedShowcase = await api.getProfileShowcaseData();
    setShowcase(updatedShowcase);
  };

  const handleRemoveFavorite = async (id: string) => {
    await api.removeUserFavorite(id);
    const updatedShowcase = await api.getProfileShowcaseData();
    setShowcase(updatedShowcase);
  };

  if (loading) {
    return (
      <div
        data-testid="profile-root"
        data-page="profile"
        className="mangaba-profile-root p-6"
      >
        <div data-loading="true" className="text-sm font-semibold">
          Carregando perfil...
        </div>
      </div>
    );
  }

  return (
    <ProfileView dirty={dirty}
      profile={displayedProfile}
      showcase={showcase}
      contrastState={contrastState}
      catalog={catalog}
      activeThemeCss={activeThemeCss}
      activeSnippetsCss={activeSnippetsCss}
      activeLayout={activeLayout}
      isEditing={isEditing}
      isSyncing={isSyncing}
      onStartEditing={handleStartEditing}
      onChangeDraft={setDraftProfile}
      onApplyEdit={handleApplyEdit}
      onCancelEdit={handleCancelEdit}
      onRestoreDefault={handleRestoreDefault}
      onExportJson={handleExportJson}
      onImportJson={handleImportJson}
      onReloadCatalog={reloadCatalog}
      onAutoFixContrast={handleAutoFixContrast}
      onSyncMangaDex={() => void handleSyncMangaDex()}
      onOpenManga={onOpenManga}
      onSearchManga={() => onNavigate({ page: "search" })}
      onOpenSettings={() => onNavigate({ page: "settings" })}
      onAddFavorite={handleAddFavorite}
      onRemoveFavorite={handleRemoveFavorite}
    />
  );
}
