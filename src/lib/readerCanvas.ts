export interface CropInsets {
  sourceWidth: number;
  sourceHeight: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ReaderFilters {
  brightness: number;
  grayscale: number;
  invert: number;
}

export const DEFAULT_READER_FILTERS: ReaderFilters = {
  brightness: 1,
  grayscale: 0,
  invert: 0,
};

export function parseReaderFilters(json: string | null | undefined): ReaderFilters {
  if (!json) return { ...DEFAULT_READER_FILTERS };
  try {
    const parsed = JSON.parse(json) as Partial<ReaderFilters>;
    return {
      brightness: typeof parsed.brightness === "number" ? parsed.brightness : 1,
      grayscale: typeof parsed.grayscale === "number" ? parsed.grayscale : 0,
      invert: typeof parsed.invert === "number" ? parsed.invert : 0,
    };
  } catch {
    return { ...DEFAULT_READER_FILTERS };
  }
}

export function detectCropInsets(img: HTMLImageElement): CropInsets | null {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return null;

  // Downscale for fast edge scanning
  const scale = Math.min(1, 300 / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * scale));
  const sh = Math.max(1, Math.round(h * scale));

  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  try {
    ctx.drawImage(img, 0, 0, sw, sh);
    const { data } = ctx.getImageData(0, 0, sw, sh);

    const isUniformRow = (y: number): boolean => {
      const idx0 = y * sw * 4;
      const r0 = data[idx0];
      const g0 = data[idx0 + 1];
      const b0 = data[idx0 + 2];
      // Only crop near-white or near-black margins
      const isWhite = r0 > 235 && g0 > 235 && b0 > 235;
      const isBlack = r0 < 20 && g0 < 20 && b0 < 20;
      if (!isWhite && !isBlack) return false;

      for (let x = 1; x < sw; x += 2) {
        const idx = (y * sw + x) * 4;
        if (
          Math.abs(data[idx] - r0) > 18 ||
          Math.abs(data[idx + 1] - g0) > 18 ||
          Math.abs(data[idx + 2] - b0) > 18
        ) {
          return false;
        }
      }
      return true;
    };

    const isUniformCol = (x: number): boolean => {
      const idx0 = x * 4;
      const r0 = data[idx0];
      const g0 = data[idx0 + 1];
      const b0 = data[idx0 + 2];
      const isWhite = r0 > 235 && g0 > 235 && b0 > 235;
      const isBlack = r0 < 20 && g0 < 20 && b0 < 20;
      if (!isWhite && !isBlack) return false;

      for (let y = 1; y < sh; y += 2) {
        const idx = (y * sw + x) * 4;
        if (
          Math.abs(data[idx] - r0) > 18 ||
          Math.abs(data[idx + 1] - g0) > 18 ||
          Math.abs(data[idx + 2] - b0) > 18
        ) {
          return false;
        }
      }
      return true;
    };

    const maxCropY = Math.floor(sh * 0.4);
    const maxCropX = Math.floor(sw * 0.4);

    let top = 0;
    while (top < maxCropY && isUniformRow(top)) top++;

    let bottom = 0;
    while (bottom < maxCropY && isUniformRow(sh - 1 - bottom)) bottom++;

    let left = 0;
    while (left < maxCropX && isUniformCol(left)) left++;

    let right = 0;
    while (right < maxCropX && isUniformCol(sw - 1 - right)) right++;

    if (top === maxCropY && bottom === maxCropY && left === maxCropX && right === maxCropX) return null;

    const topPct = (top / sh) * 100;
    const bottomPct = (bottom / sh) * 100;
    const leftPct = (left / sw) * 100;
    const rightPct = (right / sw) * 100;

    if (topPct < 5 && bottomPct < 5 && leftPct < 5 && rightPct < 5) {
      return null;
    }

    return {
      sourceWidth: w,
      sourceHeight: h,
      top: topPct >= 5 ? topPct : 0,
      right: rightPct >= 5 ? rightPct : 0,
      bottom: bottomPct >= 5 ? bottomPct : 0,
      left: leftPct >= 5 ? leftPct : 0,
    };
  } catch {
    return null;
  }
}

export function extractThematicColor(img: HTMLImageElement): string | null {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return null;

  const canvas = document.createElement("canvas");
  canvas.width = 24;
  canvas.height = 24;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  try {
    ctx.drawImage(img, 0, 0, 24, 24);
    const { data } = ctx.getImageData(0, 0, 24, 24);
    const buckets = new Map<string, { count: number; r: number; g: number; b: number }>();

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // Quantize to 32-step buckets
      const qr = r >> 5;
      const qg = g >> 5;
      const qb = b >> 5;
      const key = `${qr},${qg},${qb}`;
      const prev = buckets.get(key);
      if (prev) {
        prev.count += 1;
        prev.r += r;
        prev.g += g;
        prev.b += b;
      } else {
        buckets.set(key, { count: 1, r, g, b });
      }
    }

    let best: { count: number; r: number; g: number; b: number } | null = null;
    for (const bucket of buckets.values()) {
      if (!best || bucket.count > best.count) best = bucket;
    }
    if (!best) return null;

    const r = Math.round(best.r / best.count);
    const g = Math.round(best.g / best.count);
    const b = Math.round(best.b / best.count);
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return null;
  }
}

export function generateThumbnail(img: HTMLImageElement, targetHeight = 120): string | null {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return null;

  const scale = targetHeight / h;
  const tw = Math.max(1, Math.round(w * scale));
  const th = Math.max(1, Math.round(targetHeight));

  const canvas = document.createElement("canvas");
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  try {
    ctx.drawImage(img, 0, 0, tw, th);
    return canvas.toDataURL("image/jpeg", 0.7);
  } catch {
    return null;
  }
}
