import assert from "node:assert/strict";

export function parseHexColor(hex) {
  const clean = String(hex || "").trim().replace(/^#/, "");
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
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

export function parseCssColor(input) {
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
    const parseChannel = (token) =>
      token.endsWith("%") ? Math.round((parseFloat(token) / 100) * 255) : Math.round(Number(token));
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith("%") ? parseFloat(rgbMatch[4]) / 100 : parseFloat(rgbMatch[4]);
    }
    return {
      r: parseChannel(rgbMatch[1]),
      g: parseChannel(rgbMatch[2]),
      b: parseChannel(rgbMatch[3]),
      a,
    };
  }
  throw new Error(`Unsupported CSS color format (expected hex or rgb/rgba): ${input}`);
}

export function srgbChannelToLinear(channel8Bit) {
  const num = Number(channel8Bit);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid sRGB channel value: ${channel8Bit}`);
  }
  const c = Math.max(0, Math.min(255, num)) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(color) {
  const { r, g, b } = parseCssColor(color);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

export function alphaComposite(fg, bg) {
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
}) {
  const bg = parseCssColor(backgroundColor);
  const ov = parseCssColor(overlayColor);
  if (typeof overlayAlpha === "number") ov.a = overlayAlpha;
  const afterOverlay = alphaComposite(ov, bg);

  const surf = parseCssColor(surfaceColor);
  if (typeof surfaceAlpha === "number") surf.a = surfaceAlpha;
  return alphaComposite(surf, afterOverlay);
}

export function contrastRatio(colorA, colorB) {
  const l1 = relativeLuminance(colorA);
  const l2 = relativeLuminance(colorB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function pickReadableTextColor(surfaceColor, {
  lightText = "#f8fafc",
  darkText = "#18181b",
} = {}) {
  const lightRatio = contrastRatio(lightText, surfaceColor);
  const darkRatio = contrastRatio(darkText, surfaceColor);
  return lightRatio >= darkRatio ? lightText : darkText;
}

export function evaluateContrast(fg, bg, { largeText = false } = {}) {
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

export async function measureElementContrast(
  page,
  textSelector,
  surfaceSelector = textSelector,
  { largeText = false, backdropColor = null } = {},
) {
  const sampled = await page.evaluate(
    ({ txtSel, surfSel }) => {
      const txtEl = document.querySelector(txtSel);
      const surfEl = document.querySelector(surfSel);
      if (!txtEl) throw new Error(`Text selector not found: ${txtSel}`);
      if (!surfEl) throw new Error(`Surface selector not found: ${surfSel}`);

      function rasterizeColor(cssValue) {
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = cssValue;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        return { r, g, b, a: a / 255 };
      }

      const txtStyle = getComputedStyle(txtEl);
      const fg = rasterizeColor(txtStyle.color);

      // Walk ancestors of surface element from root down to composite translucent backgrounds
      // Stop at .mangaba-profile-root once reached because it defines the opaque root backdrop
      const chain = [];
      const bgImages = [];
      let cur = surfEl;
      while (cur && cur.nodeType === 1) {
        const cs = getComputedStyle(cur);
        if (cs.backgroundImage && cs.backgroundImage !== "none") {
          bgImages.push({
            tag: cur.tagName.toLowerCase(),
            backgroundImage: cs.backgroundImage.slice(0, 120),
          });
        }
        const rgba = rasterizeColor(cs.backgroundColor);
        if (rgba.a > 0) chain.unshift(rgba);
        if (
          cur.classList &&
          cur.classList.contains("mangaba-profile-root") &&
          rgba.a >= 0.99 &&
          (!cs.backgroundImage || cs.backgroundImage === "none")
        ) {
          break;
        }
        cur = cur.parentElement;
      }

      const isDark = document.documentElement.classList.contains("dark");
      return {
        fg,
        chain,
        bgImages,
        isDark,
        fontSize: txtStyle.fontSize,
        fontWeight: txtStyle.fontWeight,
      };
    },
    { txtSel: textSelector, surfSel: surfaceSelector },
  );

  if (sampled.bgImages.length > 0 && !backdropColor) {
    throw new Error(
      `measureElementContrast detected non-none backgroundImage (${sampled.bgImages
        .map((b) => `${b.tag}:${b.backgroundImage}`)
        .join("; ")}) without explicit backdropColor option; pass { backdropColor } or use compositeBackgroundChain`,
    );
  }

  let composited = backdropColor
    ? parseCssColor(backdropColor)
    : sampled.isDark
      ? { r: 18, g: 20, b: 23, a: 1 }
      : { r: 250, g: 246, b: 240, a: 1 };

  for (const layer of sampled.chain) {
    composited = alphaComposite(layer, composited);
  }

  const effectiveFg = sampled.fg.a < 1 ? alphaComposite(sampled.fg, composited) : sampled.fg;
  const result = evaluateContrast(effectiveFg, composited, { largeText });
  return {
    ...result,
    fg: effectiveFg,
    bg: composited,
    fontSize: sampled.fontSize,
    fontWeight: sampled.fontWeight,
  };
}

export function assertContrastPasses(evaluation, contextMsg = "WCAG AA contrast check") {
  assert.ok(
    evaluation.passes,
    `${contextMsg} failed: ratio ${evaluation.ratio}:1 < ${evaluation.threshold}:1`,
  );
}
