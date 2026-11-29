import { Choices } from "./ProfileEditorControls";
import { useState } from "react";
import { FileCode, FolderOpen, Layers, Plus, Sparkles, Trash2 } from "lucide-react";
import type { CustomFilesCatalog, ProfileConfigV2 } from "../../../lib/bindings";
import { api } from "../../../lib/api";

export interface ProfileCustomFilesPanelProps {
  profile: ProfileConfigV2;
  catalog: CustomFilesCatalog;
  onChangeProfile: (next: ProfileConfigV2) => void;
  onReloadCatalog: () => Promise<CustomFilesCatalog>;
}

export function ProfileCustomFilesPanel({
  profile,
  catalog,
  onChangeProfile,
  onReloadCatalog,
}: ProfileCustomFilesPanelProps) {
  const [newFileKind, setNewFileKind] = useState<"theme" | "snippet" | "layout">("theme");
  const [newFilename, setNewFilename] = useState("");
  const [newContent, setNewContent] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const customization = profile.customization || {};
  const activeTheme = customization.activeTheme || "";
  const activeSnippets = customization.activeSnippets || [];
  const activeLayout = customization.activeLayout || "";

  const updateCustomization = (patch: Partial<NonNullable<ProfileConfigV2["customization"]>>) => {
    onChangeProfile({
      ...profile,
      customization: {
        ...customization,
        ...patch,
      },
    });
  };

  const handleInstallMielPreset = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const nextCat = await api.installMielPreset();
      await onReloadCatalog();
      const layoutName = nextCat.layouts.some((l) => l.filename === "miel-3col-layout.json")
        ? "miel-3col-layout.json"
        : "miel-3col.json";
      const snippetName = nextCat.snippets.some((s) => s.filename === "miel-translucent-snippet.css")
        ? "miel-translucent-snippet.css"
        : "translucent-glass.css";
      updateCustomization({
        activeTheme: "miel-retro.css",
        activeSnippets: [snippetName],
        activeLayout: layoutName,
      });
      setStatusMsg("Preset miel.zip (3 colunas retrô) instalado e ativado!");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSnippet = (filename: string) => {
    const exists = activeSnippets.includes(filename);
    const nextList = exists
      ? activeSnippets.filter((s) => s !== filename)
      : [...activeSnippets, filename];
    updateCustomization({ activeSnippets: nextList });
  };

  const handleSaveCustomFile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (!newFilename.trim()) {
      setErrorMsg("Informe um nome de arquivo (.css ou .json).");
      return;
    }
    setBusy(true);
    try {
      const saved = await api.saveProfileCustomFile(newFileKind, newFilename.trim(), newContent);
      await onReloadCatalog();
      if (newFileKind === "theme") {
        updateCustomization({ activeTheme: saved.filename });
      } else if (newFileKind === "snippet") {
        if (!activeSnippets.includes(saved.filename)) {
          updateCustomization({ activeSnippets: [...activeSnippets, saved.filename] });
        }
      } else if (newFileKind === "layout") {
        updateCustomization({ activeLayout: saved.filename });
      }
      setStatusMsg(`Arquivo ${saved.filename} salvo e validado com sucesso.`);
      setNewFilename("");
      setNewContent("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCustomFile = async (
    kind: "theme" | "snippet" | "layout",
    filename: string,
  ) => {
    setErrorMsg(null);
    try {
      await api.deleteProfileCustomFile(kind, filename);
      await onReloadCatalog();
      if (kind === "theme" && activeTheme === filename) {
        updateCustomization({ activeTheme: undefined });
      } else if (kind === "snippet" && activeSnippets.includes(filename)) {
        updateCustomization({ activeSnippets: activeSnippets.filter((s) => s !== filename) });
      } else if (kind === "layout" && activeLayout === filename) {
        updateCustomization({ activeLayout: undefined });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      data-testid="profile-custom-files-panel"
      className="space-y-4 rounded-xl border p-3.5"
      style={{ borderColor: "var(--profile-border)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider">
            <FolderOpen className="h-3.5 w-3.5" style={{ color: "var(--profile-accent)" }} />
            <span>Arquivos Locais (Estilo Obsidian)</span>
          </h4>
          <p className="mt-0.5 text-[11px] profile-text-muted">
            Diretório: <code className="font-mono">{catalog.rootDir || "profile-custom/"}</code>
          </p>
        </div>

        <button
          type="button"
          data-testid="profile-install-miel-preset"
          disabled={busy}
          onClick={() => void handleInstallMielPreset()}
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold"
          style={{
            borderColor: "var(--profile-accent)",
            backgroundColor: "var(--profile-highlight-bg)",
          }}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>Instalar preset miel.zip (3 colunas)</span>
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          data-testid="profile-custom-file-error"
          className="rounded-lg border border-red-500/60 bg-red-500/10 p-2.5 text-xs font-semibold text-red-600 dark:text-red-300"
        >
          {errorMsg}
        </div>
      )}

      {statusMsg && (
        <div
          data-testid="profile-custom-file-status"
          className="rounded-lg border border-emerald-500/50 bg-emerald-500/10 p-2.5 text-xs font-semibold"
        >
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {/* Theme Selector */}
        <div>
          <label className="mb-1 block text-xs font-bold" htmlFor="profile-active-theme-select">
            Tema CSS Ativo (themes/*.css)
          </label>
          <select
            id="profile-active-theme-select"
            data-testid="profile-active-theme-select"
            value={activeTheme}
            onChange={(e) =>
              updateCustomization({ activeTheme: e.target.value || undefined })
            }
            className="w-full rounded-lg border bg-transparent px-2.5 py-2 text-xs font-semibold"
            style={{ borderColor: "var(--profile-border)" }}
          >
            <option value="">Nenhum (Padrão v2)</option>
            {catalog.themes.map((t) => (
              <option key={t.filename} value={t.filename}>
                {t.filename}
              </option>
            ))}
          </select>
        </div>

        {/* Layout Selector */}
        <div>
          <label className="mb-1 block text-xs font-bold" htmlFor="profile-active-layout-select">
            Layout Declarativo (layouts/*.json)
          </label>
          <select
            id="profile-active-layout-select"
            data-testid="profile-active-layout-select"
            value={activeLayout}
            onChange={(e) =>
              updateCustomization({ activeLayout: e.target.value || undefined })
            }
            className="w-full rounded-lg border bg-transparent px-2.5 py-2 text-xs font-semibold"
            style={{ borderColor: "var(--profile-border)" }}
          >
            <option value="">Padrão (2 colunas responsivas)</option>
            {catalog.layouts.map((l) => (
              <option key={l.filename} value={l.filename}>
                {l.filename}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Snippets Toggle List */}
      <div>
        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold">
          <Layers className="h-3.5 w-3.5" />
          <span>Snippets CSS (snippets/*.css)</span>
        </div>
        {catalog.snippets.length === 0 ? (
          <p className="text-xs profile-text-muted">Nenhum snippet CSS instalado.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {catalog.snippets.map((snip) => {
              const isChecked = activeSnippets.includes(snip.filename);
              return (
                <div
                  key={snip.filename}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs"
                  style={{
                    borderColor: isChecked ? "var(--profile-accent)" : "var(--profile-border)",
                  }}
                >
                  <button
                    type="button"
                    data-testid={`profile-snippet-toggle-${snip.filename}`}
                    aria-pressed={isChecked}
                    onClick={() => handleToggleSnippet(snip.filename)}
                    className="font-semibold"
                  >
                    {isChecked ? "✓ " : ""}
                    {snip.filename}
                  </button>
                  <button
                    type="button"
                    aria-label={`Excluir snippet ${snip.filename}`}
                    onClick={() => void handleDeleteCustomFile("snippet", snip.filename)}
                    className="opacity-70 hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add / Edit Custom File Form */}
      <form onSubmit={(e) => void handleSaveCustomFile(e)} className="space-y-2 border-t pt-3" style={{ borderColor: "var(--profile-border)" }}>
        <div className="flex items-center gap-1.5 text-xs font-bold">
          <FileCode className="h-3.5 w-3.5" />
          <span>Criar ou Atualizar Arquivo Local</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Choices label="Tipo de arquivo" value={newFileKind} options={{theme:"Tema",snippet:"Trecho de CSS",layout:"Layout"}} change={kind=>setNewFileKind(kind as typeof newFileKind)}/>

          <input
            type="text"
            data-testid="profile-new-custom-filename"
            placeholder={newFileKind === "layout" ? "meu-layout.json" : "meu-tema.css"}
            value={newFilename}
            onChange={(e) => setNewFilename(e.target.value)}
            className="min-w-[160px] flex-1 rounded-lg border bg-transparent px-2.5 py-1.5 text-xs"
            style={{ borderColor: "var(--profile-border)" }}
          />
          <button
            type="submit"
            data-testid="profile-save-custom-file-button"
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-bold"
            style={{ borderColor: "var(--profile-accent)" }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Salvar Arquivo</span>
          </button>
        </div>
        <textarea
          rows={3}
          data-testid="profile-new-custom-content"
          placeholder={
            newFileKind === "layout"
              ? '{"columns": 3, "slots": []}'
              : ".mangaba-profile-root { --profile-accent: #4e7454; }"
          }
          value={newContent}
          onChange={(e) => setNewContent(e.target.value)}
          className="w-full rounded-lg border bg-transparent p-2 font-mono text-xs"
          style={{ borderColor: "var(--profile-border)" }}
        />
      </form>
    </div>
  );
}
