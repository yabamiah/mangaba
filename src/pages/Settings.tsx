import { notifyNavigationAvatar } from "../features/profile/navigationAvatar";
import { BackupPanel } from "../components/BackupPanel";
import {
  Button,
  ButtonGroup,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  RadioButton,
  Select,
  SelectionButton,
  ToggleButton,
} from "@pequiplan/ui";
import { BookOpen, Link2, RefreshCw, Save, Smartphone, Trash2, Unplug, SlidersHorizontal, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "../components/Toast";
import { api } from "../lib/api";
import { MangaDexLogs } from "../components/MangaDexLogs";
import { MangaDexAccountForm } from "../components/MangaDexAccountForm";
import { ApiTokenDialog } from "../components/ApiTokenDialog";
import { MangaDexSetupCarousel } from "../components/MangaDexSetupCarousel";
import { PeerSyncPanel } from "../components/PeerSyncPanel";
import type { AppSettings, FollowedManga, MalAuthStatus, ThemeMode } from "../lib/bindings";

const defaultSettings: AppSettings = {
  default_language: "pt-br",
  update_interval_minutes: 60,
  content_ratings: ["safe", "suggestive"],
  user_agent: "Mangaba/0.1.0 (+local desktop app)",
  theme: "system",
  reader_mode: "scroll",
  reader_layout: "single",
  reader_fit: "auto",
  mal_client_id: null,
};

const uiLanguageOptions = [
  { value: "pt-br", label: "Português (Brasil)" },
  { value: "en", label: "English" },
] as const;

const languageKeys = [
  "pt-br",
  "en",
  "zh",
  "zh-hk",
  "es",
  "es-la",
  "ja-ro",
  "ko-ro",
  "zh-ro",
] as const;

const contentRatings = ["safe", "suggestive", "erotica", "pornographic"] as const;

function getStoredTheme(): ThemeMode {
  const stored = localStorage.getItem("mangaba.theme");
  if (stored === "light" || stored === "dark" || stored === "system") {
    return stored;
  }
  return "system";
}

function applyTheme(theme: ThemeMode) {
  if (theme === "dark") {
    document.documentElement.classList.add("dark");
  } else if (theme === "light") {
    document.documentElement.classList.remove("dark");
  } else {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.classList.toggle("dark", prefersDark);
  }
}

export function SettingsPage({ initialTab }: { initialTab?: "general" | "accounts" | "sync" } = {}) {
  const isDesktopApp = "__TAURI_INTERNALS__" in window;
  const [settings, setSettings] = useState<AppSettings>(() => ({
    ...defaultSettings,
    theme: getStoredTheme(),
  }));
  const [malStatus, setMalStatus] = useState<MalAuthStatus | null>(null);
  const [removingToken, setRemovingToken] = useState(false);
  const [malClientId, setMalClientId] = useState("");
  const [malBusy, setMalBusy] = useState(false);
  const [malError, setMalError] = useState<string | null>(null);
  const [tokenDialogOpen, setTokenDialogOpen] = useState(false);
  const [mangaDexTutorialOpen, setMangaDexTutorialOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState<"general" | "accounts" | "sync">(initialTab ?? "general");
  const [syncBooks, setSyncBooks] = useState<FollowedManga[]>([]);
  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);
  const loadSyncBooks = () => {
    void api.listFollowedManga().then((books) => setSyncBooks(books)).catch(() => {});
  };
  useEffect(() => {
    if (activeTab === "sync") loadSyncBooks();
  }, [activeTab]);
  const [navigationAvatar,setNavigationAvatar]=useState<boolean|null>(null);
  const [savingAvatar,setSavingAvatar]=useState(false);
  useEffect(()=>{let active=true;void api.getUserProfile().then(({profile})=>{if(active)setNavigationAvatar(Boolean(profile.avatar.useInAppHeader))}).catch(()=>{});return ()=>{active=false}},[]);
  async function toggleNavigationAvatar(){
    setSavingAvatar(true);
    try {
      const {profile}=await api.getUserProfile();
      const {profile:saved}=await api.saveUserProfile({...profile,avatar:{...profile.avatar,useInAppHeader:!navigationAvatar}});
      setNavigationAvatar(Boolean(saved.avatar.useInAppHeader));
      notifyNavigationAvatar(saved);
    }catch{toast("Não foi possível atualizar o avatar da navegação.","error")}finally{setSavingAvatar(false)}
  }
  const { toast } = useToast();
  const { t, i18n } = useTranslation();
  const adultRatingsEnabled =
    settings.content_ratings.includes("erotica") ||
    settings.content_ratings.includes("pornographic");

  useEffect(() => {
    void api.getSettings(true).then((nextSettings) => {
      setSettings(nextSettings);
      localStorage.setItem("mangaba.theme", nextSettings.theme);
      applyTheme(nextSettings.theme);
      if (nextSettings.mal_client_id) {
        setMalStatus((current) => current ? { ...current, client_id: nextSettings.mal_client_id } : current);
      }
    }).catch(() => {});
    void reloadMalStatus();
    if (isDesktopApp && !localStorage.getItem("mangaba.mangadex-tutorial")) setMangaDexTutorialOpen(true);
  }, []);

  useEffect(() => {
    function handleThemeChanged(event: Event) {
      const detail = (event as CustomEvent<ThemeMode | { theme?: ThemeMode }>).detail;
      const nextTheme = typeof detail === "string" ? detail : detail?.theme;
      if (nextTheme === "light" || nextTheme === "dark" || nextTheme === "system") {
        setSettings((current) => (current.theme === nextTheme ? current : { ...current, theme: nextTheme }));
      }
    }
    window.addEventListener("mangaba:theme-changed", handleThemeChanged);
    return () => window.removeEventListener("mangaba:theme-changed", handleThemeChanged);
  }, []);

  function validate(): boolean {
    const nextErrors: Record<string, string> = {};
    if (settings.update_interval_minutes < 15) {
      nextErrors.interval = t("settings.validation_interval");
    }
    if (!settings.user_agent.trim()) {
      nextErrors.user_agent = t("settings.validation_user_agent");
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  }

  async function save() {
    if (!validate()) {
      toast(t("settings.validation_fix_errors"), "warning");
      return;
    }
    try {
      await api.updateSettings({ ...settings, api_token: undefined });
      toast(t("settings.save_success"), "success");
    } catch {
      toast(t("settings.save_error"), "error");
    }
  }

  async function clearCache() {
    try {
      await api.clearCache(30);
      toast(t("settings.cache_success"), "success");
    } catch {
      toast(t("settings.cache_error"), "error");
    }
  }

  async function reloadMangaDexTokenStatus() {
    const next = await api.getSettings(true);
    setSettings((current) => ({ ...current, api_token: next.api_token }));
  }

  async function reloadMalStatus() {
    try {
      const status = await api.getMalAuthStatus();
      setMalStatus(status);
      setMalClientId(status.client_id ?? "");
      setMalError(null);
      if (status.client_id) {
        setSettings((current) => ({ ...current, mal_client_id: status.client_id }));
      }
    } catch {
      setMalStatus(null);
    }
  }

  async function connectMal() {
    setMalBusy(true);
    setMalError(null);
    try {
      await api.connectMal(malClientId.trim() || undefined);
      await reloadMalStatus();
      toast(t("settings.mal_connect_success"), "success");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setMalError(message);
      toast(message, "error");
    } finally {
      setMalBusy(false);
    }
  }

  async function refreshMal() {
    setMalBusy(true);
    setMalError(null);
    try {
      await api.refreshMalToken();
      await reloadMalStatus();
      toast(t("settings.mal_refresh_success"), "success");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setMalError(message);
      toast(message, "error");
    } finally {
      setMalBusy(false);
    }
  }

  async function disconnectMal() {
    setMalBusy(true);
    setMalError(null);
    try {
      await api.disconnectMal();
      await reloadMalStatus();
      toast(t("settings.mal_disconnect_success"), "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setMalBusy(false);
    }
  }

  async function changeUiLanguage(language: string) {
    const normalized = language.toLowerCase();
    localStorage.setItem("mangaba.uiLanguage", normalized);
    await i18n.changeLanguage(normalized);
  }

  const themeOptions = [
    { value: "system", label: t("settings.theme_system") },
    { value: "light", label: t("settings.theme_light") },
    { value: "dark", label: t("settings.theme_dark") },
  ] satisfies Array<{ value: ThemeMode; label: string }>;



  function setAdultRatings(enabled: boolean) {
    setSettings((current) => {
      const baseRatings = current.content_ratings.filter((rating) => rating !== "erotica" && rating !== "pornographic");
      return {
        ...current,
        content_ratings: enabled ? [...baseRatings, "erotica", "pornographic"] : baseRatings,
      };
    });
  }

  return (
    <section className="mangaba-screen">
      <div className="mangaba-topline">
        <div>
          <h1 className="mangaba-screen-title">{t("settings.title")}</h1>
        </div>
        <div className="mangaba-toolbar-actions">
          <Button onClick={save} size="sm">
            <Save className="h-4 w-4" />
            {t("settings.save")}
          </Button>
          <Button onClick={clearCache} size="sm" variant="outline">
            <Trash2 className="h-4 w-4" />
            {t("settings.clear_cache")}
          </Button>
        </div>
      </div>

      <div className="mangaba-scroll-area">
        <div
          aria-label={t("settings.tabs_label")}
          className="mb-5 flex gap-2 border-b border-border"
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const order = ["general", "accounts", "sync"] as const;
            const idx = order.indexOf(activeTab);
            const nextTab = order[(idx + (event.key === "ArrowRight" ? 1 : -1) + order.length) % order.length];
            setActiveTab(nextTab);
            window.requestAnimationFrame(() => document.getElementById(`settings-tab-${nextTab}`)?.focus());
          }}
          role="tablist"
        >
          {(["general", "accounts", "sync"] as const).map((tab) => {
            const selected = activeTab === tab;
            const Icon = tab === "general" ? SlidersHorizontal : tab === "accounts" ? UserRound : Smartphone;
            const label = tab === "sync" ? "Sincronização" : t(`settings.tab_${tab}`);
            return (
              <button
                aria-selected={selected}
                className={`flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selected ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
                id={`settings-tab-${tab}`}
                key={tab}
                onClick={() => setActiveTab(tab)}
                role="tab"
                type="button"
              >
                <Icon aria-hidden="true" className="h-4 w-4" />
                {label}
              </button>
            );
          })}
        </div>
        {activeTab === "sync" && (
          <div aria-labelledby="settings-tab-sync" className="grid gap-6" role="tabpanel">
            <Card className="card-paper p-0">
              <CardHeader>
                <CardTitle className="font-rounded">Sincronização entre dispositivos</CardTitle>
                <CardDescription>Envie obras locais do computador para o celular na mesma rede Wi-Fi.</CardDescription>
              </CardHeader>
              <CardContent>
                <PeerSyncPanel books={syncBooks} reload={loadSyncBooks} />
              </CardContent>
            </Card>
          </div>
        )}
        {activeTab === "general" && <div aria-labelledby="settings-tab-general" className="grid gap-6" role="tabpanel">
          <button type="button" role="switch" aria-checked={!!navigationAvatar} disabled={savingAvatar||navigationAvatar===null} onClick={()=>void toggleNavigationAvatar()} className="card-paper flex items-center justify-between gap-3 rounded-xl p-4 text-sm font-semibold">
            Exibir avatar na navegação<span aria-hidden="true" className={"flex w-10 rounded-full p-1 "+(navigationAvatar?"justify-end bg-emerald-700":"justify-start bg-zinc-600")}><span className="h-4 w-4 rounded-full bg-white"/></span>
          </button>
          <BackupPanel />
      <section className="space-y-5">
        <Card className="card-paper p-0">
          <CardHeader>
            <CardTitle className="font-rounded">{t("settings.reading_sync")}</CardTitle>
            <CardDescription>{t("settings.reading_sync_description")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-2 text-sm font-medium">{t("settings.interface_language")}</p>
              <div className="mangaba-toolbar-actions">
                {uiLanguageOptions.map((option) => {
                  const active = (i18n.resolvedLanguage ?? i18n.language) === option.value;
                  return (
                    <Button
                      key={option.value}
                      onClick={() => void changeUiLanguage(option.value)}
                      size="sm"
                      type="button"
                      variant={active ? "secondary" : "outline"}
                    >
                      {option.label}
                    </Button>
                  );
                })}
              </div>
            </div>
            <Select
              label={t("settings.default_language")}
              options={languageKeys.map((lang) => ({ value: lang, label: t(`languages.${lang}`) }))}
              value={settings.default_language}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                setSettings((current) => ({
                  ...current,
                  default_language: e.target.value as AppSettings["default_language"],
                }))
              }
            />
            <label className="space-y-2 text-sm font-medium">
              {t("settings.interval_label")}
              <Input
                min={15}
                onChange={(event) => {
                  setSettings((current) => ({ ...current, update_interval_minutes: Number(event.target.value) }));
                  setErrors((e) => {
                    delete e.interval;
                    return { ...e };
                  });
                }}
                type="number"
                value={settings.update_interval_minutes}
              />
              {errors.interval && <p className="text-xs text-destructive">{errors.interval}</p>}
            </label>
            <div className="sm:col-span-2">
              <ButtonGroup label={t("settings.theme")} orientation="horizontal" role="radiogroup">
                {themeOptions.map((option) => (
                  <RadioButton
                    checked={settings.theme === option.value}
                    key={option.value}
                    label={option.label}
                    name="theme"
                    onChange={(value) => {
                      const nextTheme = value as ThemeMode;
                      setSettings((current) => ({ ...current, theme: nextTheme }));
                      applyTheme(nextTheme);
                      localStorage.setItem("mangaba.theme", nextTheme);
                      window.dispatchEvent(new CustomEvent("mangaba:theme-changed", { detail: nextTheme }));
                    }}
                    value={option.value}
                  />
                ))}
              </ButtonGroup>
            </div>
          </CardContent>
        </Card>

        <Card className="card-paper p-0">
          <CardHeader>
            <CardTitle className="font-rounded">{t("settings.compliance_title")}</CardTitle>
            <CardDescription>{t("settings.compliance_description")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="space-y-2 text-sm font-medium">
              User-Agent
              <Input
                onChange={(event) => {
                  setSettings((current) => ({ ...current, user_agent: event.target.value }));
                  setErrors((e) => {
                    delete e.user_agent;
                    return { ...e };
                  });
                }}
                value={settings.user_agent}
              />
              {errors.user_agent && <p className="text-xs text-destructive">{errors.user_agent}</p>}
            </label>
            <ToggleButton checked={adultRatingsEnabled} label={t("settings.include_adult")} onChange={setAdultRatings} />
            <ButtonGroup label={t("settings.content_ratings_label")} orientation="horizontal">
              {contentRatings.map((rating) => (
                <SelectionButton
                  checked={settings.content_ratings.includes(rating)}
                  key={rating}
                  label={rating}
                  onChange={(checked) =>
                    setSettings((current) => ({
                      ...current,
                      content_ratings: checked
                        ? [...current.content_ratings, rating]
                        : current.content_ratings.filter((item) => item !== rating),
                    }))
                  }
                  value={rating}
                />
              ))}
            </ButtonGroup>
          </CardContent>
        </Card>
      </section>

        </div>}
        {activeTab === "accounts" && <div aria-labelledby="settings-tab-accounts" className="grid gap-6 lg:grid-cols-2" role="tabpanel">
      <section className="grid gap-3 lg:grid-cols-2">
        <Card className="card-paper p-0">
          <CardHeader>
            <CardTitle className="font-rounded">API do MangaDex</CardTitle>
            <CardDescription>Configure o token usado nas consultas ao MangaDex pelo app desktop.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p role="status">{settings.api_token === "configured" ? "Token salvo no armazenamento seguro." : settings.api_token === "environment" ? "Usando o token da variável de ambiente MANGADEX_API_TOKEN." : "Nenhum token de API configurado."}</p>
            <Button className="w-full" disabled={!isDesktopApp || removingToken} onClick={() => setTokenDialogOpen(true)} size="sm" type="button">
              {t(settings.api_token === "configured" ? "api_token.replace" : "api_token.add")}
            </Button>
            <Button className="w-full" disabled={!isDesktopApp || removingToken} onClick={() => setMangaDexTutorialOpen(true)} variant="outline" size="sm" type="button">
              <BookOpen aria-hidden="true" className="h-4 w-4" />
              {!isDesktopApp ? "Disponível no app desktop" : t("api_token.tutorial")}
            </Button>
            {settings.api_token === "configured" && (
              <Button className="w-full" disabled={removingToken} onClick={async () => {
                setRemovingToken(true);
                try {
                  await api.updateSettings({ api_token: null });
                  const status = await api.getSettings(true);
                  setSettings((current) => ({ ...current, api_token: status.api_token }));
                  toast("Token salvo removido.", "success");
                } catch {
                  toast("Não foi possível concluir a remoção do token salvo.", "error");
                } finally {
                  setRemovingToken(false);
                }
              }} size="sm" type="button" variant="outline">
                <Unplug aria-hidden="true" className="h-4 w-4" /> {removingToken ? "Removendo…" : "Remover token salvo"}
              </Button>
            )}
            {isDesktopApp && <>
              <MangaDexAccountForm onDisconnect={() => { void reloadMangaDexTokenStatus().catch(() => {}); }} />
              <MangaDexLogs />
            </>}
          </CardContent>
        </Card>

        <Card className="card-paper min-w-0 overflow-hidden p-0">
          <CardHeader>
            <CardTitle className="font-rounded">{t("settings.mal_title")}</CardTitle>
            <CardDescription>{t("settings.mal_description")}</CardDescription>
          </CardHeader>
          <CardContent className="min-w-0 space-y-4">
            <div className="rounded-lg border border-border bg-secondary/30 p-3 text-sm">
              <p className="font-medium text-foreground">
                {malStatus?.connected ? t("settings.mal_connected") : t("settings.mal_disconnected")}
              </p>
            </div>
            {malError && (
              <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs leading-relaxed text-destructive">
                {malError}
              </p>
            )}
            <div className="grid min-w-0 gap-2">
              <label className="grid min-w-0 gap-1.5 text-sm">
                {t("settings.mal_client_id")}
                <Input className="w-full min-w-0" disabled={!isDesktopApp || malBusy} value={malClientId}
                  onChange={(event) => setMalClientId(event.target.value)} />
              </label>
              <p className="min-w-0 break-words text-xs text-muted-foreground">
                Redirect URI: <code className="break-all">http://localhost:8080/callback</code>
              </p>
              <Button className="w-full" disabled={!isDesktopApp || malBusy} onClick={connectMal} size="sm">
                <Link2 className="h-4 w-4 shrink-0" />
                {malBusy ? t("settings.mal_waiting") : t("settings.mal_connect")}
              </Button>
              <Button className="w-full" disabled={malBusy || !malStatus?.connected} onClick={refreshMal} size="sm" variant="outline">
                <RefreshCw className="h-4 w-4 shrink-0" />
                {t("settings.mal_refresh")}
              </Button>
              <Button className="w-full" disabled={malBusy || !malStatus?.connected} onClick={disconnectMal} size="sm" variant="outline">
                <Unplug className="h-4 w-4 shrink-0" />
                {t("settings.mal_disconnect")}
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>
        </div>}
      </div>
      {tokenDialogOpen && <ApiTokenDialog onClose={() => setTokenDialogOpen(false)} onSaved={() => {
        setSettings((current) => ({ ...current, api_token: "configured" }));
        setTokenDialogOpen(false);
      }} />}
      {mangaDexTutorialOpen && (
        <MangaDexSetupCarousel
          configured={Boolean(settings.api_token)}
          onClose={() => setMangaDexTutorialOpen(false)}
          onFinish={(result) => localStorage.setItem("mangaba.mangadex-tutorial", result)}
          onSaved={() => setSettings((current) => ({ ...current, api_token: "configured" }))}
        />
      )}
    </section>
  );
}
