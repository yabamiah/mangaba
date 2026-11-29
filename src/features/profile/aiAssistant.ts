import type { ProfileConfigV2 } from "../../lib/bindings";
import {
  assertSafeCssBackgroundValue,
  hasDangerousMarkup,
  hasUnsafeMarkdownScheme,
  isSafeAssetOrHttpsUrl,
  isSafeCustomFilename,
  sanitizeCustomCss,
} from "./sanitizer";
import { VALID_BG_TYPES, VALID_FONTS, VALID_MODES, VALID_RADII, validateProfileV2 } from "./schema";

export const DEFAULT_TEMP_SKILL_PATH =
  "/tmp/mangaba-skills/mangaba-profile-customizer/SKILL.md";
export const DEFAULT_LOCAL_SKILL_PATH =
  "profile-custom/skills/mangaba-profile-customizer/SKILL.md";

export const MANGABA_PROFILE_SKILL_MD = `---
name: mangaba-profile-customizer
description: Customizes the open-source Mangaba desktop reader user profile using Schema v2 JSON, scoped CSS themes/snippets under .mangaba-profile-root, and declarative multi-column layouts (including miel.zip 3-column retro window chrome) with WCAG AA contrast and R4 security enforcement.
---

# Mangaba Profile Customizer Skill (\`mangaba-profile-customizer\`)

Mangaba is an open-source, local-first desktop manga reader. Instead of bundling a proprietary AI service inside the app, Mangaba exports this \`SKILL.md\` to your local temporary directory (\`<temp_dir>/mangaba-skills/mangaba-profile-customizer/SKILL.md\`) and \`<app_data_dir>/profile-custom/skills/mangaba-profile-customizer/SKILL.md\` so you can use **your own AI assistant** (Claude Code, Antigravity, Cursor, Codex, ChatGPT, Gemini, or local LLMs) to design themes, CSS snippets, and layouts.

## 1. Local Customization Directory Structure (\`profile-custom/\`)

Mangaba loads user customization files from \`<app_data_dir>/profile-custom/\`:
- \`profile-custom/themes/<name>.css\` — Primary scoped CSS theme (\`customization.activeTheme\`).
- \`profile-custom/snippets/<name>.css\` — Stackable CSS snippets (\`customization.activeSnippets\`).
- \`profile-custom/layouts/<name>.json\` — Declarative multi-column layout (\`customization.activeLayout\`, e.g. \`miel-3col.json\`).
- \`profile-custom/assets/<name>.(png|jpg|jpeg|webp|gif|avif)\` — Validated raster images (<= 5 MB, magic-byte verified).
- \`profile-custom/skills/mangaba-profile-customizer/SKILL.md\` — Copy of this skill inside the app data folder.

## 2. Mandatory Security (R4) & Accessibility (WCAG AA) Rules

1. **CSS Scoping**: Every CSS selector MUST be scoped under \`.mangaba-profile-root\` (or \`.dark .mangaba-profile-root\`). Unscoped selectors (\`body\`, \`:root\`, \`*\`, \`.other\`) are rejected.
2. **Forbidden CSS Constructs**: NEVER use \`@import\`, \`@charset\`, \`@font-face\`, \`expression()\`, \`javascript:\`, \`vbscript:\`, \`behavior:\`, \`-moz-binding\`, \`http://\`, \`file://\`, \`//\`, \`data:text/html\`, or \`data:image/svg+xml\`.
3. **WCAG AA Contrast**: Always maintain **WCAG AA** contrast ratios (>= \`4.5:1\` for normal body text and >= \`3.0:1\` for large text) between \`--profile-text\` and \`--profile-surface\` composited over \`--profile-bg\` in both light and dark modes.
4. **Reduced Motion**: Respect \`@media (prefers-reduced-motion: reduce)\` by disabling \`backdrop-filter\`, transitions, and animations.
5. **Safe Markdown & URLs**: Profile markdown and links only allow safe \`https://\` URLs and raster assets. Never output \`<script>\`, \`<iframe>\`, \`<svg>\`, or inline event handlers (\`onload=\`, \`onerror=\`).

## 3. Scoped CSS Custom Properties (\`.mangaba-profile-root\`)

- \`--profile-bg\`: Base page background color (e.g. \`#eef4ec\` light / \`#141915\` dark)
- \`--profile-surface\`: Translucent card surface color (e.g. \`rgba(255, 255, 255, 0.88)\`)
- \`--profile-surface-alt\`: Secondary surface color for toolbars/address bars
- \`--profile-surface-alpha\`: Numeric surface opacity (\`0.0\` to \`1.0\`)
- \`--profile-glass-blur\`: Backdrop blur radius for glass cards (e.g. \`8px\`)
- \`--profile-border\`: Card and window border color (e.g. \`#b5c3b6\`)
- \`--profile-text\`: Primary text color (must pass **WCAG AA** >= 4.5:1 against \`--profile-surface\`)
- \`--profile-text-muted\`: Muted secondary text color
- \`--profile-accent\`: Hex accent color \`#rrggbb\` (e.g. \`#4e7454\`)
- \`--profile-highlight-bg\`: Highlight pill background color
- \`--profile-radius\`: Border radius (\`6px\`, \`12px\`, \`16px\`)
- \`--profile-font\`: Font stack (\`var(--font-sans)\` or \`var(--font-serif)\`)
- \`--profile-gap\`: Grid gap between columns and blocks (\`14px\`)

## 4. Profile Schema v2 (\`schemaVersion: 2\`)

- \`schemaVersion\`: \`2\`
- \`theme\`: \`{ accent, mode: "light"|"dark"|"auto", radius: "sm"|"md"|"lg", font: "sans"|"serif", background: { type, value, image, overlay, blur } }\`
- \`banner\`: \`{ type: "gradient"|"image"|"cover-blur", src, position }\`
- \`avatar\`: \`{ src, fallback: "initials" }\`
- \`sidebar\`: \`["status", "achievements", "links"]\`
- \`blocks\`: Array of blocks (\`about\`, \`mangaGrid\`, \`stats\`, \`favorites\`, \`callout\`, \`highlightList\`, \`decorativeImage\`, \`divider\`).
- \`customization\`: \`{ activeTheme, activeSnippets, activeLayout }\`
`;

export const AI_PRESET_PROMPTS = [
  {
    id: "sage-retro-3col",
    label: "Retrô 3 Colunas Sálvia (miel.zip)",
    prompt:
      "Crie um tema retrô em 3 colunas com cartões translúcidos em verde sálvia suave, contraste legível no modo claro e escuro, e bloco de destaques de leitura.",
  },
  {
    id: "dark-glass",
    label: "Vidro Escuro Noturno",
    prompt:
      "Crie um tema dark translúcido com alto contraste WCAG AA, cartões em vidro escuro e destaques em verde menta.",
  },
  {
    id: "editorial-serif",
    label: "Editorial Serifado Minimalista",
    prompt:
      "Crie um tema editorial serifado minimalista em papel creme quente com tipografia serif e contraste AA garantido.",
  },
] as const;

export function buildExternalAiPromptSpec(
  currentProfile: ProfileConfigV2,
  userGoal = "Crie um tema retrô em 3 colunas com cartões translúcidos em verde sálvia suave, contraste legível no modo claro e escuro, e bloco de destaques de leitura.",
  skillOptions?: {
    tempSkillPath?: string | null;
    skillPath?: string | null;
    skillContent?: string | null;
  } | null,
): string {
  const tempPath = skillOptions?.tempSkillPath || DEFAULT_TEMP_SKILL_PATH;
  const localPath = skillOptions?.skillPath || DEFAULT_LOCAL_SKILL_PATH;
  const skillMarkdown = (skillOptions?.skillContent || MANGABA_PROFILE_SKILL_MD).trim();

  return [
    skillMarkdown,
    "",
    "---",
    "",
    "# Contexto da Sessão Atual do Usuário",
    `- Caminho temporário da Skill (\`SKILL.md\`): \`${tempPath}\``,
    `- Caminho local da Skill em \`profile-custom\`: \`${localPath}\``,
    "",
    "## Objetivo de Personalização Solicitado pelo Usuário",
    userGoal,
    "",
    "## Formato JSON de Resposta Esperado (Bundle para Importar no Mangaba)",
    "Responda com um objeto JSON válido contendo:",
    "```json",
    JSON.stringify(
      {
        summary: "Descrição curta do tema e layout gerados",
        themePatch: {
          accent: "#4e7454",
          mode: "light",
          radius: "sm",
          font: "sans",
          background: {
            type: "color",
            value: "#eef4ec",
            image: null,
            overlay: 0.45,
            blur: 6,
          },
        },
        cssTheme: {
          filename: "ai-sage-glass.css",
          content:
            ".mangaba-profile-root { --profile-bg: #eef4ec; --profile-surface: rgba(255, 255, 255, 0.88); --profile-text: #1c241d; --profile-accent: #4e7454; --profile-glass-blur: 8px; }",
        },
        layoutFilename: "miel-3col.json",
      },
      null,
      2,
    ),
    "```",
    "",
    "## Perfil Atual (Schema v2)",
    "```json",
    JSON.stringify(currentProfile, null, 2),
    "```",
  ].join("\n");
}

export interface ValidatedAiBundleResult {
  nextProfile: ProfileConfigV2;
  cssThemeToSave: { filename: string; content: string } | null;
  layoutFilenameToActivate: string | null;
  summary: string;
}

export function validateAndApplyAiBundleToProfile(
  rawBundleInput: unknown,
  currentProfile: ProfileConfigV2,
): ValidatedAiBundleResult {
  let bundleObj: Record<string, unknown>;
  if (typeof rawBundleInput === "string") {
    const cleaned = rawBundleInput
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "");
    try {
      bundleObj = JSON.parse(cleaned) as Record<string, unknown>;
    } catch (err) {
      throw new Error(`JSON da IA malformado: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else if (rawBundleInput && typeof rawBundleInput === "object" && !Array.isArray(rawBundleInput)) {
    bundleObj = rawBundleInput as Record<string, unknown>;
  } else {
    throw new Error("Resposta da IA deve ser um objeto JSON válido.");
  }

  // Case A: Full ProfileConfigV2 object pasted directly
  if (bundleObj.schemaVersion === 2 && bundleObj.theme && bundleObj.blocks) {
    const cloneProfile = JSON.parse(JSON.stringify(bundleObj)) as ProfileConfigV2;
    validateProfileV2(cloneProfile);
    return {
      nextProfile: cloneProfile,
      cssThemeToSave: null,
      layoutFilenameToActivate: cloneProfile.customization?.activeLayout ?? null,
      summary: "Perfil Schema v2 completo validado.",
    };
  }

  // Case B: AI customization bundle { summary, themePatch, cssTheme, layoutFilename, aboutMarkdown }
  const nextProfile = JSON.parse(JSON.stringify(currentProfile)) as ProfileConfigV2;

  // 1. Validate aboutMarkdown if present
  if (bundleObj.aboutMarkdown !== undefined && bundleObj.aboutMarkdown !== null) {
    if (
      typeof bundleObj.aboutMarkdown !== "string" ||
      hasDangerousMarkup(bundleObj.aboutMarkdown) ||
      hasUnsafeMarkdownScheme(bundleObj.aboutMarkdown)
    ) {
      throw new Error(
        "Bundle da IA bloqueado por segurança: aboutMarkdown contém tags HTML/scripts (<script>, <iframe>) ou links http:// inseguros.",
      );
    }
    const aboutBlock = nextProfile.blocks.find((b) => b.type === "about");
    if (aboutBlock && aboutBlock.type === "about") {
      aboutBlock.markdown = bundleObj.aboutMarkdown;
    }
  }

  // 2. Validate themePatch if present
  const patchRaw = (bundleObj.themePatch ?? bundleObj.theme_patch) as Record<string, unknown> | undefined;
  if (patchRaw && typeof patchRaw === "object" && !Array.isArray(patchRaw)) {
    if (patchRaw.accent !== undefined && patchRaw.accent !== null) {
      if (typeof patchRaw.accent !== "string" || !/^#[0-9a-fA-F]{6}$/.test(patchRaw.accent)) {
        throw new Error(`Cor de destaque (accent) inválida no bundle da IA: ${String(patchRaw.accent)}`);
      }
      nextProfile.theme.accent = patchRaw.accent;
    }
    if (patchRaw.mode !== undefined && patchRaw.mode !== null) {
      if (typeof patchRaw.mode !== "string" || !VALID_MODES.has(patchRaw.mode)) {
        throw new Error(`Modo de tema inválido no bundle da IA: ${String(patchRaw.mode)}`);
      }
      nextProfile.theme.mode = patchRaw.mode;
    }
    if (patchRaw.radius !== undefined && patchRaw.radius !== null) {
      if (typeof patchRaw.radius !== "string" || !VALID_RADII.has(patchRaw.radius)) {
        throw new Error(`Raio (radius) inválido no bundle da IA: ${String(patchRaw.radius)}`);
      }
      nextProfile.theme.radius = patchRaw.radius;
    }
    if (patchRaw.font !== undefined && patchRaw.font !== null) {
      if (typeof patchRaw.font !== "string" || !VALID_FONTS.has(patchRaw.font)) {
        throw new Error(`Fonte inválida no bundle da IA: ${String(patchRaw.font)}`);
      }
      nextProfile.theme.font = patchRaw.font;
    }
    if (patchRaw.background && typeof patchRaw.background === "object" && !Array.isArray(patchRaw.background)) {
      const bgPatch = patchRaw.background as Record<string, unknown>;
      const bgType = typeof bgPatch.type === "string" ? bgPatch.type : nextProfile.theme.background.type;
      if (!VALID_BG_TYPES.has(bgType)) {
        throw new Error(`Tipo de fundo inválido no bundle da IA: ${String(bgType)}`);
      }
      const bgValue = typeof bgPatch.value === "string" ? bgPatch.value : nextProfile.theme.background.value;
      assertSafeCssBackgroundValue(bgValue, bgType, "themePatch.background.value");
      const bgImage = bgPatch.image === undefined ? nextProfile.theme.background.image : bgPatch.image;
      if (!isSafeAssetOrHttpsUrl(bgImage)) {
        throw new Error(`URL de imagem de fundo insegura bloqueada no bundle da IA: ${String(bgImage)}`);
      }
      const overlay =
        typeof bgPatch.overlay === "number" ? bgPatch.overlay : nextProfile.theme.background.overlay;
      const blur = typeof bgPatch.blur === "number" ? bgPatch.blur : nextProfile.theme.background.blur;
      if (!Number.isFinite(overlay) || overlay < 0 || overlay > 1) {
        throw new Error(`Overlay inválido no bundle da IA: ${String(overlay)}`);
      }
      if (!Number.isFinite(blur) || blur < 0 || blur > 24) {
        throw new Error(`Blur inválido no bundle da IA: ${String(blur)}`);
      }
      nextProfile.theme.background = {
        type: bgType,
        value: bgValue,
        image: typeof bgImage === "string" ? bgImage : null,
        overlay,
        blur,
      };
    }
  }

  // 3. Validate cssTheme if present
  let cssThemeToSave: { filename: string; content: string } | null = null;
  const cssRaw = (bundleObj.cssTheme ?? bundleObj.css_theme) as Record<string, unknown> | undefined;
  if (cssRaw && typeof cssRaw === "object" && !Array.isArray(cssRaw)) {
    const filename = cssRaw.filename;
    const rawContent = cssRaw.content;
    if (!isSafeCustomFilename(filename, [".css"])) {
      throw new Error(`Nome de arquivo CSS inseguro bloqueado no bundle da IA: ${String(filename)}`);
    }
    if (typeof rawContent !== "string") {
      throw new Error("Conteúdo CSS do bundle da IA deve ser uma string.");
    }
    const lowerCss = rawContent.toLowerCase();
    if (
      lowerCss.includes("@import") ||
      lowerCss.includes("expression(") ||
      lowerCss.includes("javascript:") ||
      lowerCss.includes("http://") ||
      lowerCss.includes("-moz-binding") ||
      lowerCss.includes("behavior:")
    ) {
      throw new Error(
        "CSS da IA bloqueado por segurança: contém @import, expression(), javascript: ou http://.",
      );
    }
    const sanitized = sanitizeCustomCss(rawContent);
    cssThemeToSave = {
      filename: String(filename),
      content: sanitized,
    };
    nextProfile.customization = {
      ...(nextProfile.customization || {}),
      activeTheme: String(filename),
    };
  }

  // 4. Validate layoutFilename if present
  let layoutFilenameToActivate: string | null = null;
  const rawLayoutFile = bundleObj.layoutFilename ?? bundleObj.layout_filename;
  if (rawLayoutFile !== undefined && rawLayoutFile !== null) {
    if (!isSafeCustomFilename(rawLayoutFile, [".json"])) {
      throw new Error(`Nome de arquivo de layout inseguro bloqueado: ${String(rawLayoutFile)}`);
    }
    layoutFilenameToActivate = String(rawLayoutFile);
    nextProfile.customization = {
      ...(nextProfile.customization || {}),
      activeLayout: layoutFilenameToActivate,
    };
  }

  validateProfileV2(nextProfile);

  return {
    nextProfile,
    cssThemeToSave,
    layoutFilenameToActivate,
    summary:
      typeof bundleObj.summary === "string" && bundleObj.summary.trim()
        ? bundleObj.summary.trim()
        : "Personalização gerada por IA validada e aplicada à pré-visualização.",
  };
}
