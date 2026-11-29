import { useEffect, useRef, useState } from "react";
import type { CustomFilesCatalog, ProfileConfigV2 } from "../../../lib/bindings";
import type { EffectiveProfileContrastState } from "../contrast";
import { ProfileAiModal } from "./ProfileAiModal";
import { ProfileCustomFilesPanel } from "./ProfileCustomFilesPanel";
import { Popover } from "./ProfileEditorControls";
interface Props {
  draftProfile: ProfileConfigV2;
  dirty: boolean;
  appearance: boolean;
  toggleAppearance: () => void;
  contrastState: EffectiveProfileContrastState;
  catalog: CustomFilesCatalog;
  onChangeDraft: (p: ProfileConfigV2) => void;
  onApply: () => Promise<void>;
  onCancel: () => void;
  onRestoreDefault: () => Promise<void>;
  onExportJson: () => Promise<string>;
  onImportJson: (s: string) => Promise<void>;
  onReloadCatalog: () => Promise<CustomFilesCatalog>;
  onAutoFixContrast: () => void;
}
export function ProfileEditPanel(p: Props) {
  const [panel, setPanel] = useState<"export" | "import" | "files" | "ai" | "restore" | null>(null);
  const [json, setJson] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (panel) dialog.current?.showModal();
  }, [panel]);
  async function run(job: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await job();
    } catch (e) {
      setError("Não foi possível concluir a ação. " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }
  const actions = {
    export: "Exportar JSON",
    import: "Importar JSON",
    restore: "Restaurar padrão",
    ai: "Personalizar com IA",
    files: "Arquivos locais (CSS e Layout)",
  };
  return (
    <div className="pe-toolbar pe-controls" data-testid="profile-edit-panel">
      <strong>Editando perfil</strong>
      <button
        id="profile-appearance-button"
        aria-controls="profile-appearance"
        data-testid="profile-appearance"
        aria-expanded={p.appearance}
        onClick={p.toggleAppearance}
      >
        Aparência
      </button>
      <Popover label="Mais opções" trigger="⋯">
        <div className="pe-fields">
          {(Object.keys(actions) as (keyof typeof actions)[]).map((key) => (
            <button
              data-testid={"profile-action-" + key}
              key={key}
              onClick={(e) => {
                e.currentTarget.closest("dialog")?.close();
                setError("");
                setJson("");
                if (key === "export") {
                  void run(async () => {
                    setJson(await p.onExportJson());
                    setPanel(key);
                  });
                } else {
                  setPanel(key);
                  if (key === "files") void p.onReloadCatalog().catch(() => {});
                }
              }}
            >
              {actions[key]}
            </button>
          ))}
        </div>
      </Popover>
      <button data-testid="profile-cancel-button" disabled={busy} onClick={p.onCancel}>
        Cancelar
      </button>
      <button
        data-testid="profile-apply-button"
        className="pe-save"
        disabled={!p.dirty || busy}
        onClick={() => void run(p.onApply)}
      >
        Salvar
      </button>
      {!p.contrastState.normalTextEvaluation.passes && (
        <span
          data-testid="profile-contrast-warning"
          data-contrast-ratio={p.contrastState.normalTextEvaluation.ratio}
          role="status"
        >
          Contraste baixo.{" "}
          <button data-testid="profile-contrast-autofix-button" onClick={p.onAutoFixContrast}>
            Corrigir contraste
          </button>
        </span>
      )}
      {error && !panel && (
        <p role="alert" data-testid="profile-edit-error">
          {error}
        </p>
      )}
      {panel && (
        <dialog
          className="pe-pop pe-modal pe-controls"
          ref={dialog}
          aria-label={actions[panel]}
          onClose={() => setPanel(null)}
        >
          {panel === "ai" && (
            <ProfileAiModal
              profile={p.draftProfile}
              catalog={p.catalog}
              onApplyAiDraft={async (next) => {
                await p.onReloadCatalog();
                p.onChangeDraft(next);
              }}
              onClose={() => setPanel(null)}
            />
          )}
          {panel !== "ai" && (
            <>
              <header>
                <strong>{actions[panel]}</strong>
                <button aria-label="Fechar" onClick={() => dialog.current?.close()}>
                  ×
                </button>
              </header>
              {panel === "files" && (
                <ProfileCustomFilesPanel
                  profile={p.draftProfile}
                  catalog={p.catalog}
                  onChangeProfile={p.onChangeDraft}
                  onReloadCatalog={p.onReloadCatalog}
                />
              )}
              {(panel === "import" || panel === "export") && (
                <label>
                  {panel === "export" ? "Copie o JSON do perfil salvo" : "Cole o JSON do perfil"}
                  <textarea
                    data-testid="profile-json-textarea"
                    rows={8}
                    value={json}
                    readOnly={panel === "export"}
                    onChange={(e) => setJson(e.target.value)}
                  />
                </label>
              )}
              {(panel === "import" || panel === "restore") && (
                <>
                  <p>Esta ação substitui imediatamente o perfil salvo e o rascunho atual.</p>
                  <button
                    data-testid="profile-confirm-action"
                    disabled={busy || (panel === "import" && !json.trim())}
                    onClick={() =>
                      void run(async () => {
                        if (panel === "restore") await p.onRestoreDefault();
                        else await p.onImportJson(json);
                        dialog.current?.close();
                      })
                    }
                  >
                    {panel === "restore" ? "Confirmar restauração" : "Confirmar importação"}
                  </button>
                </>
              )}
              {error && (
                <p role="alert" data-testid="profile-edit-error">
                  {error}
                </p>
              )}
            </>
          )}
        </dialog>
      )}
    </div>
  );
}
