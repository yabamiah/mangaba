import { useEffect, useState } from "react";
import { Check, Copy, FileCode2, Sparkles, Upload, X } from "lucide-react";
import type {
  CustomFilesCatalog,
  ProfileAiSkillInfo,
  ProfileConfigV2,
} from "../../../lib/bindings";
import { api } from "../../../lib/api";
import {
  AI_PRESET_PROMPTS,
  DEFAULT_LOCAL_SKILL_PATH,
  DEFAULT_TEMP_SKILL_PATH,
  MANGABA_PROFILE_SKILL_MD,
  buildExternalAiPromptSpec,
  validateAndApplyAiBundleToProfile,
} from "../aiAssistant";

export interface ProfileAiModalProps {
  profile: ProfileConfigV2;
  catalog?: CustomFilesCatalog;
  onApplyAiDraft: (
    nextProfile: ProfileConfigV2,
    savedTheme?: { filename: string; content: string } | null,
  ) => Promise<void>;
  onClose: () => void;
}

export function ProfileAiModal({
  profile,
  catalog,
  onApplyAiDraft,
  onClose,
}: ProfileAiModalProps) {
  const [prompt, setPrompt] = useState<string>(AI_PRESET_PROMPTS[0].prompt);
  const [externalBundleInput, setExternalBundleInput] = useState("");
  const [skillInfo, setSkillInfo] = useState<ProfileAiSkillInfo>(() => ({
    tempSkillPath: catalog?.tempSkillPath || DEFAULT_TEMP_SKILL_PATH,
    skillPath: catalog?.skillPath || DEFAULT_LOCAL_SKILL_PATH,
    customRootDir: catalog?.rootDir || "",
    skillContent: MANGABA_PROFILE_SKILL_MD,
  }));
  const [copiedSkillPath, setCopiedSkillPath] = useState(false);
  const [copiedSpec, setCopiedSpec] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [summaryMsg, setSummaryMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void api
      .getProfileAiSkill()
      .then((info) => {
        if (active && info) {
          setSkillInfo(info);
        }
      })
      .catch(() => {
        // Fallback to catalog / bundled skill defaults
      });
    return () => {
      active = false;
    };
  }, []);

  const specText = buildExternalAiPromptSpec(profile, prompt, skillInfo);

  const handleCopySkillPath = async () => {
    try {
      await navigator.clipboard.writeText(skillInfo.tempSkillPath);
    } catch {
      // Clipboard fallback in headless environments
    }
    setCopiedSkillPath(true);
    setTimeout(() => setCopiedSkillPath(false), 2000);
  };

  const handleCopySpec = async () => {
    try {
      await navigator.clipboard.writeText(specText);
    } catch {
      // Clipboard fallback in headless environments
    }
    setCopiedSpec(true);
    setTimeout(() => setCopiedSpec(false), 2000);
  };

  const processAndApplyBundle = async (rawBundle: unknown) => {
    const validated = validateAndApplyAiBundleToProfile(rawBundle, profile);
    if (validated.cssThemeToSave) {
      await api.saveProfileCustomFile(
        "theme",
        validated.cssThemeToSave.filename,
        validated.cssThemeToSave.content,
      );
    }
    await onApplyAiDraft(validated.nextProfile, validated.cssThemeToSave);
    setSummaryMsg(validated.summary);
  };

  const handleImportExternalAiBundle = async () => {
    setErrorMsg(null);
    setSummaryMsg(null);
    if (!externalBundleInput.trim()) {
      setErrorMsg("Cole o JSON gerado pela sua IA antes de importar.");
      return;
    }
    setBusy(true);
    try {
      await processAndApplyBundle(externalBundleInput);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      aria-label="Personalizar com sua própria IA (Skill Local)"
      data-testid="profile-ai-modal"
      className="profile-card profile-glass-card glass my-3 space-y-4 rounded-2xl border p-4 shadow-xl"
      style={{ borderColor: "var(--profile-accent)" }}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider">
            <Sparkles className="h-4 w-4" style={{ color: "var(--profile-accent)" }} />
            <span>Usar sua própria IA (Skill Local & Especificação)</span>
          </h3>
          <p className="mt-0.5 text-xs profile-text-muted">
            O Mangaba é open-source e público — não embutimos uma IA proprietária. Em vez disso, disponibilizamos uma{" "}
            <strong>SKILL.md</strong> pronta no seu diretório temporário para você usar com sua própria IA (Claude Code, Antigravity, Cursor, ChatGPT, Gemini, Codex, etc.).
          </p>
        </div>
        <button
          type="button"
          data-testid="profile-ai-close-button"
          aria-label="Fechar painel de skill de IA"
          onClick={onClose}
          className="inline-flex items-center justify-center rounded-lg border px-2.5 py-1 text-xs font-bold"
          style={{ borderColor: "var(--profile-border)" }}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          data-testid="profile-ai-error"
          className="rounded-lg border border-red-500/60 bg-red-500/10 p-3 text-xs font-semibold text-red-600 dark:text-red-300"
        >
          {errorMsg}
        </div>
      )}

      {summaryMsg && (
        <div
          data-testid="profile-ai-summary"
          className="rounded-lg border border-emerald-500/50 bg-emerald-500/10 p-3 text-xs font-semibold"
        >
          {summaryMsg}
        </div>
      )}

      {/* 1. Temporary Directory Skill Path */}
      <div
        className="space-y-2 rounded-xl border p-3"
        style={{ borderColor: "var(--profile-border)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-bold">
            <FileCode2 className="h-3.5 w-3.5" style={{ color: "var(--profile-accent)" }} />
            <span>1. Skill Local Disponível no Diretório Temporário (SKILL.md)</span>
          </span>
          <button
            type="button"
            data-testid="profile-ai-copy-skill-path-button"
            onClick={() => void handleCopySkillPath()}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-bold"
            style={{ borderColor: "var(--profile-border)" }}
          >
            {copiedSkillPath ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedSkillPath ? "Caminho Copiado!" : "Copiar Caminho da Skill"}</span>
          </button>
        </div>
        <div
          data-testid="profile-ai-skill-path"
          className="rounded-lg border bg-black/5 px-3 py-2 font-mono text-xs break-all dark:bg-white/5"
          style={{ borderColor: "var(--profile-border)" }}
        >
          {skillInfo.tempSkillPath}
        </div>
        <p className="text-[11px] profile-text-muted">
          Cópia em <code>profile-custom</code>: <code className="font-mono">{skillInfo.skillPath}</code>
        </p>
      </div>

      {/* 2. Skill + Prompt Spec Export for User's Own AI */}
      <div
        className="space-y-2.5 border-t pt-3"
        style={{ borderColor: "var(--profile-border)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-bold" htmlFor="profile-ai-prompt-input">
            2. Descreva seu objetivo e copie a Skill + Spec para sua IA
          </label>
          <button
            type="button"
            data-testid="profile-ai-copy-spec-button"
            onClick={() => void handleCopySpec()}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold"
            style={{ borderColor: "var(--profile-border)" }}
          >
            {copiedSpec ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedSpec ? "Skill e Spec Copiados!" : "Copiar Skill + Spec Técnica"}</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {AI_PRESET_PROMPTS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              data-testid={`profile-ai-preset-${preset.id}`}
              onClick={() => setPrompt(preset.prompt)}
              className="rounded-full border px-2.5 py-1 text-[11px] font-semibold"
              style={{ borderColor: "var(--profile-border)" }}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <textarea
          id="profile-ai-prompt-input"
          data-testid="profile-ai-prompt-input"
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Descreva o tema, cores, layout em 3 colunas ou estilo que você quer pedir para sua IA..."
          className="w-full rounded-lg border bg-transparent p-2.5 text-xs"
          style={{ borderColor: "var(--profile-border)" }}
        />

        <textarea
          readOnly
          data-testid="profile-ai-spec-preview"
          rows={4}
          value={specText}
          aria-label="Especificação técnica e SKILL.md para sua IA"
          className="w-full rounded-lg border bg-black/5 p-2 font-mono text-[11px] dark:bg-white/5"
          style={{ borderColor: "var(--profile-border)" }}
        />

        {/* 3. Paste & Validate Output from User's Own AI */}
        <div className="space-y-2 pt-1">
          <label className="block text-xs font-bold" htmlFor="profile-ai-bundle-input">
            3. Colar Resposta JSON/Bundle gerada pela sua IA
          </label>
          <textarea
            id="profile-ai-bundle-input"
            data-testid="profile-ai-bundle-input"
            rows={3}
            value={externalBundleInput}
            onChange={(e) => setExternalBundleInput(e.target.value)}
            placeholder='Cole aqui o bundle JSON ({"themePatch": ..., "cssTheme": ...}) ou Perfil Schema v2 gerado pela sua IA...'
            className="w-full rounded-lg border bg-transparent p-2 font-mono text-xs"
            style={{ borderColor: "var(--profile-border)" }}
          />
          <button
            type="button"
            data-testid="profile-ai-import-bundle-button"
            disabled={busy}
            onClick={() => void handleImportExternalAiBundle()}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-bold"
            style={{ borderColor: "var(--profile-accent)" }}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Validar e Pré-visualizar Bundle da sua IA</span>
          </button>
        </div>
      </div>
    </div>
  );
}
