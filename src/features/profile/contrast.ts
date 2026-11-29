import type { ProfileConfigV2 } from "../../lib/bindings";

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface ContrastEvaluation {
  ratio: number;
  rawRatio: number;
  threshold: number;
  passes: boolean;
}

export function parseHexColor(hex: string): RgbaColor {
  const clean = String(hex || "").trim().replace(/^#/, "");
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0]! + clean[0]!, 16),
      g: parseInt(clean[1]! + clean[1]!, 16),
      b: parseInt(clean[2]! + clean[2]!, 16),
      a: 1,
    };
  }
  if (clean.length === 6 || clean.length === 8) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
      a: clean.length === 8 ? parseInt(clean.slice(6, 8), 16) / 255 : 1,
    };
  }
  throw new Error(`Invalid hex color: ${hex}`);
}

export function parseCssColor(input: string | RgbaColor): RgbaColor {
  if (input && typeof input === "object" && typeof input.r === "number") {
    return { r: input.r, g: input.g, b: input.b, a: input.a ?? 1 };
  }
  const s = String(input || "").trim();
  if (s.toLowerCase() === "transparent") {
    return { r: 0, g: 0, b: 0, a: 0 };
  }
  if (s.startsWith("#")) return parseHexColor(s);
  const rgbMatch = s.match(
    /^rgba?\(\s*([0-9.]+%?)[,\s]+([0-9.]+%?)[,\s]+([0-9.]+%?)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/i,
  );
  if (rgbMatch) {
    const parseChannel = (token: string) =>
      token.endsWith("%") ? Math.round((parseFloat(token) / 100) * 255) : Math.round(Number(token));
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith("%") ? parseFloat(rgbMatch[4]) / 100 : parseFloat(rgbMatch[4]);
    }
    return {
      r: parseChannel(rgbMatch[1]!),
      g: parseChannel(rgbMatch[2]!),
      b: parseChannel(rgbMatch[3]!),
      a,
    };
  }
  throw new Error(`Unsupported CSS color format (expected hex or rgb/rgba): ${String(input)}`);
}

export function tryParseCssColor(input: string | null | undefined, fallback: RgbaColor): RgbaColor {
  if (!input) return fallback;
  try {
    return parseCssColor(input);
  } catch {
    const hexMatch = String(input).match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/);
    if (hexMatch) {
      try {
        return parseHexColor(hexMatch[0]);
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

export function rgbaToHex(color: RgbaColor): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const hex = (v: number) => clamp(v).toString(16).padStart(2, "0");
  return `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`;
}

export function rgbaToCssString(color: RgbaColor): string {
  const r = Math.max(0, Math.min(255, Math.round(color.r)));
  const g = Math.max(0, Math.min(255, Math.round(color.g)));
  const b = Math.max(0, Math.min(255, Math.round(color.b)));
  const a = Number(Math.max(0, Math.min(1, color.a ?? 1)).toFixed(3));
  return a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function srgbChannelToLinear(channel8Bit: number): number {
  const num = Number(channel8Bit);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid sRGB channel value: ${String(channel8Bit)}`);
  }
  const c = Math.max(0, Math.min(255, num)) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(color: string | RgbaColor): number {
  const { r, g, b } = parseCssColor(color);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

export function alphaComposite(fg: string | RgbaColor, bg: string | RgbaColor): RgbaColor {
  const f = parseCssColor(fg);
  const b = parseCssColor(bg);
  const alpha = Math.max(0, Math.min(1, f.a ?? 1));
  return {
    r: alpha * f.r + (1 - alpha) * b.r,
    g: alpha * f.g + (1 - alpha) * b.g,
    b: alpha * f.b + (1 - alpha) * b.b,
    a: 1,
  };
}

export function compositeBackgroundChain({
  backgroundColor,
  overlayColor = { r: 0, g: 0, b: 0, a: 0 },
  overlayAlpha,
  surfaceColor = { r: 255, g: 255, b: 255, a: 0 },
  surfaceAlpha,
}: {
  backgroundColor: string | RgbaColor;
  overlayColor?: string | RgbaColor;
  overlayAlpha?: number;
  surfaceColor?: string | RgbaColor;
  surfaceAlpha?: number;
}): RgbaColor {
  const bg = parseCssColor(backgroundColor);
  const ov = parseCssColor(overlayColor);
  if (typeof overlayAlpha === "number") ov.a = overlayAlpha;
  const afterOverlay = alphaComposite(ov, bg);

  const surf = parseCssColor(surfaceColor);
  if (typeof surfaceAlpha === "number") surf.a = surfaceAlpha;
  return alphaComposite(surf, afterOverlay);
}

export function contrastRatio(colorA: string | RgbaColor, colorB: string | RgbaColor): number {
  const l1 = relativeLuminance(colorA);
  const l2 = relativeLuminance(colorB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function pickReadableTextColor(
  surfaceColor: string | RgbaColor,
  {
    lightText = "#f8fafc",
    darkText = "#18181b",
  }: { lightText?: string; darkText?: string } = {},
): string {
  const lightRatio = contrastRatio(lightText, surfaceColor);
  const darkRatio = contrastRatio(darkText, surfaceColor);
  return lightRatio >= darkRatio ? lightText : darkText;
}

export function evaluateContrast(
  fg: string | RgbaColor,
  bg: string | RgbaColor,
  { largeText = false }: { largeText?: boolean } = {},
): ContrastEvaluation {
  const rawRatio = contrastRatio(fg, bg);
  const threshold = largeText ? 3.0 : 4.5;
  const passes = rawRatio >= threshold;
  const rounded = Number(rawRatio.toFixed(2));
  const ratio = !passes && rounded >= threshold ? Math.floor(rawRatio * 100) / 100 : rounded;
  return {
    ratio,
    rawRatio,
    threshold,
    passes,
  };
}

function extractCssCustomVars(cssText: string, isDark: boolean): Record<string, string> {
  const vars: Record<string, string> = {};
  if (!cssText) return vars;

  const blockRe = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(cssText)) !== null) {
    const selector = match[1]!.trim();
    const body = match[2]!;
    const isDarkSelector = selector.includes(".dark");
    const isLightSelector = selector.includes(".light");
    if (isDarkSelector && !isDark) continue;
    if (isLightSelector && isDark) continue;

    const varRe = /(--profile-[a-z0-9-]+)\s*:\s*([^;]+);?/gi;
    let vMatch: RegExpExecArray | null;
    while ((vMatch = varRe.exec(body)) !== null) {
      vars[vMatch[1]!.toLowerCase()] = vMatch[2]!.trim();
    }
  }
  return vars;
}

export interface EffectiveProfileContrastState {
  isEffectiveDark: boolean;
  effectiveRootBgHex: string;
  effectiveCardSurfaceCss: string;
  effectiveTextColor: string;
  effectiveMutedTextColor: string;
  effectiveBorderColor: string;
  overlayRgbaCss: string;
  normalTextEvaluation: ContrastEvaluation;
  largeTextEvaluation: ContrastEvaluation;
  hasCustomTextOverride: boolean;
  hasCustomSurfaceOverride: boolean;
}

export function computeEffectiveProfileSurfaceAndText(
  profile: ProfileConfigV2,
  appIsDark: boolean,
  activeThemeCss = "",
  activeSnippetsCss = "",
): EffectiveProfileContrastState {
  const mode = profile.theme?.mode || "light";
  const isEffectiveDark = mode === "dark" || (mode === "auto" && appIsDark);

  const combinedCustomCss = `${activeThemeCss}\n${activeSnippetsCss}`;
  const customVars = extractCssCustomVars(combinedCustomCss, isEffectiveDark);

  const fallbackBaseBg: RgbaColor = isEffectiveDark
    ? { r: 20, g: 23, b: 28, a: 1 }
    : { r: 250, g: 246, b: 240, a: 1 };

  const rawBgValue = customVars["--profile-bg"] || profile.theme?.background?.value || "#faf6f0";
  let baseBg = tryParseCssColor(rawBgValue, fallbackBaseBg);
  // If user configured light default #faf6f0 but switched mode to dark (or auto+appIsDark) without custom --profile-bg
  if (
    isEffectiveDark &&
    !customVars["--profile-bg"] &&
    profile.theme?.background?.type === "color" &&
    (profile.theme.background.value.toLowerCase() === "#faf6f0" ||
      profile.theme.background.value.toLowerCase() === "#ffffff")
  ) {
    baseBg = { r: 20, g: 23, b: 28, a: 1 };
  }

  // For image backgrounds, infer image backdrop luminance if known or use baseBg
  const bgType = profile.theme?.background?.type || "color";
  const bgImage = String(profile.theme?.background?.image || "").toLowerCase();
  if (bgType === "image" && bgImage) {
    if (bgImage.includes("dark-bg")) {
      baseBg = { r: 18, g: 20, b: 24, a: 1 };
    } else if (bgImage.includes("bright-bg")) {
      baseBg = { r: 252, g: 252, b: 250, a: 1 };
    }
  }

  const overlayAlpha = Math.max(0, Math.min(1, Number(profile.theme?.background?.overlay ?? 0.35)));
  // When in dark mode or when an image background is used with an overlay, overlay darkens the backdrop
  const useDarkOverlay = isEffectiveDark || bgType === "image" || relativeLuminance(baseBg) < 0.25;
  const overlayColor: RgbaColor = useDarkOverlay
    ? { r: 14, g: 17, b: 22, a: overlayAlpha }
    : { r: 250, g: 246, b: 240, a: overlayAlpha * 0.35 };

  const rootAfterOverlay = alphaComposite(overlayColor, baseBg);
  const effectiveRootBgHex = rgbaToHex(rootAfterOverlay);

  const rootLum = relativeLuminance(rootAfterOverlay);
  const autoDarkSurface = isEffectiveDark || rootLum < 0.24;

  let surfaceRgba: RgbaColor = autoDarkSurface
    ? { r: 24, g: 28, b: 34, a: 0.86 }
    : { r: 255, g: 255, b: 255, a: 0.88 };

  const hasCustomSurfaceOverride = Boolean(
    customVars["--profile-surface"] || customVars["--profile-surface-alpha"],
  );
  if (customVars["--profile-surface"]) {
    surfaceRgba = tryParseCssColor(customVars["--profile-surface"], surfaceRgba);
  }
  if (customVars["--profile-surface-alpha"]) {
    const parsedAlpha = parseFloat(customVars["--profile-surface-alpha"]);
    if (Number.isFinite(parsedAlpha)) {
      surfaceRgba = { ...surfaceRgba, a: Math.max(0, Math.min(1, parsedAlpha)) };
    }
  }

  const compositedSurface = alphaComposite(surfaceRgba, rootAfterOverlay);

  // Automatic readable text color switching unless custom CSS explicitly sets --profile-text
  const hasCustomTextOverride = Boolean(customVars["--profile-text"]);
  const autoTextColor = pickReadableTextColor(compositedSurface, {
    lightText: "#f8fafc",
    darkText: "#18181b",
  });
  const effectiveTextColor = customVars["--profile-text"] || autoTextColor;

  const isLightText = relativeLuminance(tryParseCssColor(effectiveTextColor, { r: 24, g: 24, b: 27, a: 1 })) > 0.5;
  const defaultMuted = isLightText ? "#cbd5e1" : "#4b5563";
  const effectiveMutedTextColor = customVars["--profile-text-muted"] || defaultMuted;
  const effectiveBorderColor =
    customVars["--profile-border"] ||
    (isLightText ? "rgba(148, 163, 184, 0.28)" : "rgba(120, 113, 108, 0.26)");

  let normalTextEvaluation = evaluateContrast(
    tryParseCssColor(effectiveTextColor, { r: 24, g: 24, b: 27, a: 1 }),
    compositedSurface,
    { largeText: false },
  );
  let largeTextEvaluation = evaluateContrast(
    tryParseCssColor(effectiveTextColor, { r: 24, g: 24, b: 27, a: 1 }),
    compositedSurface,
    { largeText: true },
  );

  // Also check against worst-case image backdrop when background is an image and overlay/surface are translucent
  if (bgType === "image") {
    const brightBackdropComp = compositeBackgroundChain({
      backgroundColor: "#ffffff",
      overlayColor: { r: 14, g: 17, b: 22, a: overlayAlpha },
      surfaceColor: surfaceRgba,
    });
    const worstEval = evaluateContrast(
      tryParseCssColor(effectiveTextColor, { r: 24, g: 24, b: 27, a: 1 }),
      brightBackdropComp,
      { largeText: false },
    );
    if (worstEval.rawRatio < normalTextEvaluation.rawRatio && (bgImage.includes("bright") || overlayAlpha < 0.35)) {
      normalTextEvaluation = worstEval;
      largeTextEvaluation = evaluateContrast(
        tryParseCssColor(effectiveTextColor, { r: 24, g: 24, b: 27, a: 1 }),
        brightBackdropComp,
        { largeText: true },
      );
    }
  }

  return {
    isEffectiveDark,
    effectiveRootBgHex,
    effectiveCardSurfaceCss: rgbaToCssString(surfaceRgba),
    effectiveTextColor,
    effectiveMutedTextColor,
    effectiveBorderColor,
    overlayRgbaCss: rgbaToCssString(overlayColor),
    normalTextEvaluation,
    largeTextEvaluation,
    hasCustomTextOverride,
    hasCustomSurfaceOverride,
  };
}
