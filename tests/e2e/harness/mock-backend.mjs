import { existsSync, readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const FIXTURES_DIR = resolve(import.meta.dirname, "../fixtures");
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5,242,880 bytes
const MAX_CUSTOM_TEXT_BYTES = 512 * 1024;
const MAX_ABOUT_MARKDOWN_BYTES = 50_000;
const MAX_VISIBLE_ITEMS = 60;

const VALID_MODES = new Set(["light", "dark", "auto"]);
const VALID_RADII = new Set(["sm", "md", "lg"]);
const VALID_FONTS = new Set(["sans", "serif"]);
const VALID_BG_TYPES = new Set(["color", "gradient", "image"]);
const VALID_BANNER_TYPES = new Set(["image", "gradient", "cover-blur"]);
const VALID_SIDEBAR_ITEMS = new Set(["status", "achievements", "links"]);
const VALID_BLOCK_TYPES = new Set([
  "about",
  "mangaGrid",
  "stats",
  "favorites",
  "callout",
  "highlightList",
  "decorativeImage",
  "divider",
]);
const VALID_GRID_SOURCES = new Set([
  "reading",
  "completed",
  "recentCompleted",
  "on_hold",
  "dropped",
  "plan_to_read",
  "re_reading",
]);
const VALID_STATS_SHOW = new Set([
  "statusCounts",
  "totalEntries",
  "chapters",
  "volumes",
  "days",
  "meanScore",
  "reread",
  "recentUpdates",
]);
const VALID_FAV_TABS = new Set(["manga", "characters", "authors", "groups"]);
const VALID_LAYOUT_SLOT_TYPES = new Set([
  "profileBlock",
  "sidebarWidget",
  "callout",
  "highlightList",
  "decorativeImage",
  "divider",
]);
const ALLOWED_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"]);
const EXT_TO_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
};

const ACHIEVEMENT_CHAPTER_TIERS = [1, 10, 50, 100, 500, 1000];
const ACHIEVEMENT_REREAD_TIERS = [1, 5];
const ACHIEVEMENT_STREAK_TIERS = [3, 7, 30];

function chapterMilestoneTitle(target) {
  switch (target) {
    case 1:
      return "Primeiro Capítulo";
    case 10:
      return "Leitor Iniciante";
    case 50:
      return "Leitor Assíduo";
    case 100:
      return "Centenário";
    case 500:
      return "Veterano";
    case 1000:
      return "Lenda";
    default:
      return "Marco de Leitura";
  }
}

function normalizeReadingStatus(raw) {
  const normalized = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, "_");
  switch (normalized) {
    case "reading":
    case "currently_reading":
    case "current":
      return "reading";
    case "completed":
    case "complete":
      return "completed";
    case "on_hold":
    case "paused":
    case "hold":
      return "on_hold";
    case "dropped":
      return "dropped";
    case "plan_to_read":
    case "planning":
    case "planned":
      return "plan_to_read";
    case "re_reading":
    case "rereading":
      return "re_reading";
    default:
      return null;
  }
}

function computeBestStreakDays(sortedDates) {
  let best = 0;
  let current = 0;
  let prevDayNum = null;
  for (const isoDay of sortedDates) {
    const ms = Date.parse(`${isoDay}T00:00:00Z`);
    if (Number.isNaN(ms)) continue;
    const dayNum = Math.floor(ms / 86_400_000);
    if (prevDayNum !== null && dayNum === prevDayNum) continue;
    if (prevDayNum !== null && dayNum === prevDayNum + 1) {
      current += 1;
    } else {
      current = 1;
    }
    if (current > best) best = current;
    prevDayNum = dayNum;
  }
  return best;
}

function loadJson(relPath) {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, relPath), "utf8"));
}

function loadText(relPath) {
  return readFileSync(join(FIXTURES_DIR, relPath), "utf8");
}

function clone(val) {
  return structuredClone(val);
}

function hasDangerousMarkup(text) {
  if (typeof text !== "string") return false;
  const lower = text.toLowerCase();
  return (
    lower.includes("<script") ||
    lower.includes("<iframe") ||
    lower.includes("</style") ||
    lower.includes("javascript:") ||
    lower.includes("vbscript:") ||
    lower.includes("data:text/html") ||
    lower.includes("data:image/svg+xml") ||
    /\bon[a-z]+\s*=/i.test(text)
  );
}

function hasUnsafeMarkdownScheme(text) {
  if (typeof text !== "string") return false;
  const lower = text.toLowerCase();
  if (lower.includes("http://") || lower.includes("file://")) return true;
  const schemeRe = /([a-z][a-z0-9+.-]*):\/\//gi;
  let match;
  while ((match = schemeRe.exec(lower)) !== null) {
    if (match[1] !== "https") return true;
  }
  if (/(?:^|[\s(\[<"';=,])\/\/[^\s)\]>]+/i.test(text) || /\(\s*\/\//i.test(text)) {
    return true;
  }
  return false;
}

function assertSafeCssBackgroundValue(value, bgType, field = "theme.background.value") {
  if (typeof value !== "string") {
    throw new Error(`${field} must be a string`);
  }
  if (value.length > 512) {
    throw new Error(`${field} exceeds 512 characters`);
  }
  if ((bgType === "color" || bgType === "gradient") && !value.trim()) {
    throw new Error(`${field} cannot be empty`);
  }
  for (const forbiddenRaw of ["/*", "*/", "\\", ";", "{", "}", "<", ">", "//"]) {
    if (value.includes(forbiddenRaw)) {
      throw new Error(`${field} contains disallowed CSS token (${forbiddenRaw})`);
    }
  }
  const lower = value.toLowerCase();
  for (const forbidden of [
    "expression(",
    "expression (",
    "javascript:",
    "vbscript:",
    "behavior:",
    "-moz-binding",
    "http://",
    "data:text/html",
    "data:image/svg+xml",
    "file://",
  ]) {
    if (lower.includes(forbidden)) {
      throw new Error(`${field} contains disallowed CSS construct (${forbidden})`);
    }
  }
  if (
    /\bexpression\s*\(/i.test(value) ||
    /\bbehavior\s*:/i.test(value) ||
    /(?:javascript|vbscript)\s*:/i.test(value) ||
    /data\s*:\s*(?:text\/html|image\/svg\+xml)/i.test(value)
  ) {
    throw new Error(`${field} contains disallowed CSS construct`);
  }
  if ((bgType === "color" || bgType === "gradient") && /\burl\s*\(/i.test(value)) {
    throw new Error(`${field}: url() is not allowed for background.type='${bgType}'`);
  }
}

export function isSafeAssetOrHttpsUrl(value) {
  if (value === null || value === undefined) return true;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/[\s\u0000-\u001f\u007f\\"'<>)]/.test(trimmed)) return false;

  const lower = trimmed.toLowerCase();
  if (trimmed.includes("..") || lower.includes("%2e")) return false;
  if (
    lower.startsWith("http://") ||
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("file://") ||
    lower.startsWith("//") ||
    lower.startsWith("data:text/html") ||
    lower.startsWith("data:image/svg+xml")
  ) {
    return false;
  }

  if (lower.startsWith("https://")) {
    if (trimmed.includes(";")) return false;
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === "https:" && Boolean(parsed.hostname);
    } catch {
      return false;
    }
  }

  if (trimmed.startsWith("profile-custom/assets/")) {
    const rest = trimmed.slice("profile-custom/assets/".length);
    return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.(png|jpg|jpeg|webp|gif|avif)$/i.test(rest);
  }

  if (
    lower.startsWith("asset://") ||
    lower.startsWith("http://asset.localhost/") ||
    lower.startsWith("https://asset.localhost/")
  ) {
    if (trimmed.includes(";")) return false;
    const pathPart = lower.split(/[?#]/)[0];
    return [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"].some((ext) => pathPart.endsWith(ext));
  }

  if (lower.startsWith("/mock-covers/")) {
    const rest = trimmed.slice("/mock-covers/".length);
    return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.(png|jpg|jpeg|webp|gif|avif)$/i.test(rest);
  }

  if (/^data:image\/(png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  return false;
}

export function isSafeExternalLinkUrl(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (/[\s\u0000-\u001f\u007f<>"']/.test(trimmed)) return false;
  if (!trimmed.toLowerCase().startsWith("https://")) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isSafeCssPosition(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return false;
  if (/[;{}<>]|url\s*\(|expression\s*\(|javascript:/i.test(trimmed)) return false;
  return /^[a-z0-9%.\s-]+$/i.test(trimmed);
}

export function isSafeCustomFilename(filename, allowedExts) {
  if (typeof filename !== "string" || !filename.trim()) return false;
  if (
    filename.includes("..") ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename.includes("\0") ||
    /[\u0000-\u001f\u007f]/.test(filename)
  ) {
    return false;
  }
  const ext = extname(filename).toLowerCase();
  if (!allowedExts.includes(ext)) return false;
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(filename);
}

export function detectRasterImageMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  const asciiHead = buf.subarray(0, Math.min(buf.length, 64)).toString("utf8").trimStart().toLowerCase();
  if (buf[0] === 0x4d && buf[1] === 0x5a) return null; // MZ
  if (
    asciiHead.startsWith("<svg") ||
    asciiHead.startsWith("<?xml") ||
    asciiHead.startsWith("<html") ||
    asciiHead.startsWith("<!doctype") ||
    asciiHead.startsWith("<script")
  ) {
    return null;
  }
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  const head6 = buf.subarray(0, 6).toString("ascii");
  if (head6 === "GIF87a" || head6 === "GIF89a") {
    return "image/gif";
  }
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  if (
    buf.subarray(4, 8).toString("ascii") === "ftyp" &&
    ["avif", "avis", "mif1"].includes(buf.subarray(8, 12).toString("ascii"))
  ) {
    return "image/avif";
  }
  return null;
}

function decodeCssEscapes(input) {
  return input
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex) => {
      const code = parseInt(hex, 16);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        return " ";
      }
      return String.fromCodePoint(code);
    })
    .replace(/\\([^\r\n\f0-9a-fA-F])/g, "$1")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

function splitTopLevelSelectors(selectorText) {
  const parts = [];
  let cur = "";
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote = null;
  for (let i = 0; i < selectorText.length; i += 1) {
    const ch = selectorText[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && i + 1 < selectorText.length) {
        cur += selectorText[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "(") parenDepth += 1;
    else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;

    if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function scopeSingleSelector(sel) {
  const trimmed = sel.trim();
  if (!trimmed) return ".mangaba-profile-root";
  if (trimmed.includes(".mangaba-profile-root")) return trimmed;
  if (/^(html|body|:root|#root)$/i.test(trimmed)) {
    return ".mangaba-profile-root";
  }
  if (/^(html|body|:root|#root)(?=[\s>+~.:[#])/i.test(trimmed)) {
    return trimmed.replace(/^(html|body|:root|#root)/i, ".mangaba-profile-root");
  }
  if (trimmed.startsWith(".dark ") || trimmed.startsWith(".light ")) {
    const spaceIdx = trimmed.indexOf(" ");
    const prefix = trimmed.slice(0, spaceIdx);
    const rest = trimmed.slice(spaceIdx + 1).trim();
    return `${prefix} .mangaba-profile-root ${rest}`;
  }
  return `.mangaba-profile-root ${trimmed}`;
}

function scopeCssBlocks(css) {
  let out = "";
  let i = 0;
  const len = css.length;

  function findMatchingBrace(openIdx) {
    let depth = 1;
    let j = openIdx + 1;
    let quote = null;
    while (j < len && depth > 0) {
      const ch = css[j];
      if (quote) {
        if (ch === "\\" && j + 1 < len) {
          j += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === "{") depth += 1;
        else if (ch === "}") depth -= 1;
      }
      j += 1;
    }
    return j - 1;
  }

  let stmtStart = 0;
  let quote = null;
  let parenDepth = 0;
  while (i < len) {
    const ch = css[i];
    if (quote) {
      if (ch === "\\" && i + 1 < len) {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      i += 1;
      continue;
    }
    if (ch === ";" && parenDepth === 0) {
      out += css.slice(stmtStart, i + 1);
      stmtStart = i + 1;
      i += 1;
      continue;
    }
    if (ch === "{" && parenDepth === 0) {
      const header = css.slice(stmtStart, i).trim();
      const closeIdx = findMatchingBrace(i);
      const inner = css.slice(i + 1, closeIdx);
      if (!header) {
        out += `{${inner}}`;
      } else if (header.startsWith("@")) {
        if (/^@(?:media|supports|layer|container|document)\b/i.test(header)) {
          out += `${header} {\n${scopeCssBlocks(inner).trim()}\n}\n`;
        } else {
          out += `${header} {${inner}}\n`;
        }
      } else {
        const scopedHeader = splitTopLevelSelectors(header).map(scopeSingleSelector).join(", ");
        out += `${scopedHeader} {${inner}}\n`;
      }
      stmtStart = closeIdx + 1;
      i = closeIdx + 1;
      continue;
    }
    i += 1;
  }
  if (stmtStart < len) {
    out += css.slice(stmtStart);
  }
  return out;
}

export function sanitizeCustomCss(rawCss) {
  if (typeof rawCss !== "string") throw new Error("CSS content must be a string");
  if (Buffer.byteLength(rawCss, "utf8") > MAX_CUSTOM_TEXT_BYTES) {
    throw new Error("CSS content exceeds 512 KB limit");
  }

  // 1. Strip CSS comments and decode CSS hex/backslash escapes FIRST into a decoded working string
  let css = rawCss.replace(/\/\*[\s\S]*?\*\//g, "");
  css = decodeCssEscapes(css);
  // Strip comments a second time in case decoded escapes or nested sequences formed comments
  css = css.replace(/\/\*[\s\S]*?\*\//g, "");

  // 2. Strip all dangerous directives, schemes, and CSS functions on the decoded working string
  css = css
    .replace(/@import[^;{}]*(?:;|$)/gi, "")
    .replace(/@charset[^;{}]*(?:;|$)/gi, "")
    .replace(/<\/?script\b[^>]*>/gi, "")
    .replace(/<\/?style\b[^>]*>/gi, "")
    .replace(/<\/?iframe\b[^>]*>/gi, "")
    .replace(/[^;{}]*\bexpression\s*\([^;{}]*;?/gi, "")
    .replace(/[^;{}]*-moz-binding\s*:[^;{}]*;?/gi, "")
    .replace(/[^;{}]*\bbehavior\s*:[^;{}]*;?/gi, "")
    .replace(/[^;{}]*javascript\s*:[^;{}]*;?/gi, "")
    .replace(/[^;{}]*vbscript\s*:[^;{}]*;?/gi, "")
    .replace(/[^;{}]*data\s*:\s*(?:text\/html|image\/svg\+xml)[^;{}]*;?/gi, "")
    .replace(
      /[^;{}]*\burl\s*\(\s*['"]?\s*(?:http:\/\/|javascript:|vbscript:|file:\/\/|data\s*:\s*(?:text\/html|image\/svg\+xml))[^)]*\)[^;{}]*;?/gi,
      "",
    )
    .replace(/\.mangaba-(?!profile-root\b)[a-zA-Z0-9_-]+/g, ".mangaba-scoped-blocked");

  // 3. Scope selectors (including nested rules inside single-line/multi-line @media and @supports)
  css = scopeCssBlocks(css);
  return css.trim();
}

export function migrateProfileV1ToV2(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid v1 profile object");
  }
  const hasRecognizableV1Field = [
    "theme",
    "banner",
    "avatar",
    "sidebar",
    "blocks",
    "identity",
    "links",
    "customization",
  ].some((k) => Object.prototype.hasOwnProperty.call(raw, k));
  if (!hasRecognizableV1Field) {
    throw new Error("Empty or unrecognizable v1 profile object");
  }
  if (
    raw.schemaVersion !== undefined &&
    raw.schemaVersion !== null &&
    raw.schemaVersion !== 1
  ) {
    throw new Error(`Unsupported schemaVersion for v1 migration: ${raw.schemaVersion}`);
  }

  const defaultV2 = loadJson("profiles/default-v2.json");
  const themeIn = raw.theme && typeof raw.theme === "object" ? raw.theme : {};
  const bgIn = themeIn.background && typeof themeIn.background === "object" ? themeIn.background : {};
  const bannerIn = raw.banner && typeof raw.banner === "object" ? raw.banner : {};

  let avatarOut;
  if (typeof raw.avatar === "string") {
    const trimmed = raw.avatar.trim();
    avatarOut = { src: trimmed || null, fallback: "initials" };
  } else if (raw.avatar && typeof raw.avatar === "object") {
    const trimmedSrc = typeof raw.avatar.src === "string" ? raw.avatar.src.trim() : raw.avatar.src;
    avatarOut = {
      src: trimmedSrc || null,
      fallback: raw.avatar.fallback || "initials",
    };
  } else {
    avatarOut = { src: null, fallback: "initials" };
  }

  const usedIds = new Set();
  const blocksIn = Array.isArray(raw.blocks) ? raw.blocks : defaultV2.blocks;
  if (Array.isArray(raw.blocks)) {
    for (const b of blocksIn) {
      if (b && typeof b.id === "string" && b.id.trim()) {
        usedIds.add(b.id.trim());
      }
    }
  }
  const blocksOut = blocksIn.map((blk) => {
    if (!blk || typeof blk !== "object" || Array.isArray(blk)) {
      throw new Error("Each block in v1 profile must be an object");
    }
    const copy = clone(blk);
    let baseId = typeof copy.id === "string" && copy.id.trim() ? copy.id.trim() : null;
    if (!baseId) {
      if (copy.type === "mangaGrid" && typeof copy.source === "string" && copy.source.trim()) {
        baseId = copy.source === "recentCompleted" ? "completed" : copy.source.trim();
      } else {
        baseId = String(copy.type || "block");
      }
      let uniqueId = baseId;
      let counter = 2;
      while (usedIds.has(uniqueId)) {
        uniqueId = `${baseId}-${counter++}`;
      }
      usedIds.add(uniqueId);
      copy.id = uniqueId;
    }
    copy.visible = typeof copy.visible === "boolean" ? copy.visible : true;
    return copy;
  });

  const migrated = {
    schemaVersion: 2,
    theme: {
      accent: themeIn.accent || defaultV2.theme.accent,
      mode: themeIn.mode || "light",
      radius: themeIn.radius || defaultV2.theme.radius,
      font: themeIn.font || "sans",
      background: {
        type: bgIn.type || defaultV2.theme.background.type,
        value: bgIn.value ?? defaultV2.theme.background.value,
        image: bgIn.image ?? null,
        overlay: typeof bgIn.overlay === "number" ? bgIn.overlay : defaultV2.theme.background.overlay,
        blur: typeof bgIn.blur === "number" ? bgIn.blur : defaultV2.theme.background.blur,
      },
    },
    banner: {
      type: bannerIn.type || defaultV2.banner.type,
      src: bannerIn.src ?? null,
      position: bannerIn.position || "center 30%",
    },
    avatar: avatarOut,
    sidebar: Array.isArray(raw.sidebar) ? clone(raw.sidebar) : clone(defaultV2.sidebar),
    blocks: blocksOut,
  };

  if (raw.identity && typeof raw.identity === "object") {
    migrated.identity = clone(raw.identity);
  }
  if (Array.isArray(raw.links)) {
    migrated.links = clone(raw.links);
  }
  if (raw.customization && typeof raw.customization === "object") {
    migrated.customization = clone(raw.customization);
  }
  return migrated;
}

export function validateProfileV2(profile) {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
    throw new Error("Profile payload must be an object");
  }
  if (profile.schemaVersion !== 2) {
    throw new Error(`Invalid schemaVersion: expected 2, got ${profile.schemaVersion}`);
  }
  const { theme, banner, avatar, sidebar, blocks } = profile;
  if (!theme || typeof theme !== "object") throw new Error("Missing theme object");
  if (typeof theme.accent !== "string" || !/^#[0-9a-fA-F]{6}$/.test(theme.accent)) {
    throw new Error(`Invalid theme.accent hex: ${theme.accent}`);
  }
  if (!VALID_MODES.has(theme.mode)) throw new Error(`Invalid theme.mode: ${theme.mode}`);
  if (!VALID_RADII.has(theme.radius)) throw new Error(`Invalid theme.radius: ${theme.radius}`);
  if (!VALID_FONTS.has(theme.font)) throw new Error(`Invalid theme.font: ${theme.font}`);

  const bg = theme.background;
  if (!bg || typeof bg !== "object") throw new Error("Missing theme.background");
  if (!VALID_BG_TYPES.has(bg.type)) throw new Error(`Invalid background.type: ${bg.type}`);
  assertSafeCssBackgroundValue(bg.value, bg.type, "theme.background.value");
  if (!isSafeAssetOrHttpsUrl(bg.image)) throw new Error(`Unsafe background.image URL: ${bg.image}`);
  if (typeof bg.overlay !== "number" || !Number.isFinite(bg.overlay) || bg.overlay < 0 || bg.overlay > 1) {
    throw new Error(`Invalid background.overlay (must be 0..1): ${bg.overlay}`);
  }
  if (typeof bg.blur !== "number" || !Number.isFinite(bg.blur) || bg.blur < 0 || bg.blur > 24) {
    throw new Error(`Invalid background.blur (must be 0..24): ${bg.blur}`);
  }

  if (!banner || typeof banner !== "object") throw new Error("Missing banner");
  if (!VALID_BANNER_TYPES.has(banner.type)) throw new Error(`Invalid banner.type: ${banner.type}`);
  if (banner.src !== null && banner.src !== undefined) {
    if (banner.type === "cover-blur") {
      if (typeof banner.src !== "string" || (!/^[a-zA-Z0-9_-]{1,80}$/.test(banner.src) && !isSafeAssetOrHttpsUrl(banner.src))) {
        throw new Error(`Unsafe banner.src for cover-blur: ${banner.src}`);
      }
      if (/^(javascript|vbscript|file|http):/i.test(banner.src.trim()) || banner.src.includes("..")) {
        throw new Error(`Unsafe banner.src for cover-blur: ${banner.src}`);
      }
    } else if (!isSafeAssetOrHttpsUrl(banner.src)) {
      throw new Error(`Unsafe banner.src URL: ${banner.src}`);
    }
  }
  if (!isSafeCssPosition(banner.position)) {
    throw new Error(`Invalid or unsafe banner.position: ${banner.position}`);
  }
  if (banner.blur !== undefined && banner.blur !== null) {
    if (typeof banner.blur !== "number" || !Number.isFinite(banner.blur) || banner.blur < 0 || banner.blur > 24) {
      throw new Error(`Invalid banner.blur (must be 0..24): ${banner.blur}`);
    }
  }

  if (!avatar || typeof avatar !== "object") throw new Error("Missing avatar object");
  if (!isSafeAssetOrHttpsUrl(avatar.src)) throw new Error(`Unsafe avatar.src URL: ${avatar.src}`);
  if (avatar.fallback !== "initials") {
    throw new Error(`Invalid avatar.fallback: expected 'initials', got ${avatar.fallback}`);
  }
  if (avatar.shape !== undefined && avatar.shape !== null && !["circle", "rounded"].includes(avatar.shape)) {
    throw new Error(`Invalid avatar.shape: ${avatar.shape}`);
  }

  if (!Array.isArray(sidebar) || sidebar.some((s) => !VALID_SIDEBAR_ITEMS.has(s))) {
    throw new Error(`Invalid sidebar items: ${JSON.stringify(sidebar)}`);
  }
  if (new Set(sidebar).size !== sidebar.length) {
    throw new Error("Duplicate sidebar items are not allowed");
  }

  if (profile.links !== undefined && profile.links !== null) {
    if (!Array.isArray(profile.links) || profile.links.length > 20) {
      throw new Error("profile.links must be an array of at most 20 items");
    }
    for (const link of profile.links) {
      if (!link || typeof link !== "object") throw new Error("Invalid link entry");
      if (typeof link.label !== "string" || !link.label.trim() || link.label.length > 80 || hasDangerousMarkup(link.label)) {
        throw new Error(`Invalid or unsafe link label: ${link.label}`);
      }
      if (!isSafeExternalLinkUrl(link.url)) {
        throw new Error(`Unsafe external link URL: ${link.url}`);
      }
    }
  }

  if (profile.identity !== undefined && profile.identity !== null) {
    if (typeof profile.identity !== "object" || Array.isArray(profile.identity)) {
      throw new Error("profile.identity must be an object");
    }
    for (const key of ["displayName", "handle", "status", "location", "gender", "birthday", "joinedAt"]) {
      const val = profile.identity[key];
      if (val !== undefined && val !== null) {
        if (typeof val !== "string" || val.length > 160 || hasDangerousMarkup(val)) {
          throw new Error(`Invalid or unsafe identity.${key}`);
        }
      }
    }
  }

  if (profile.customization !== undefined && profile.customization !== null) {
    if (typeof profile.customization !== "object" || Array.isArray(profile.customization)) {
      throw new Error("profile.customization must be an object");
    }
    const { activeTheme, activeSnippets, activeLayout } = profile.customization;
    if (activeTheme !== undefined && activeTheme !== null && !isSafeCustomFilename(activeTheme, [".css"])) {
      throw new Error(`Unsafe customization.activeTheme filename: ${activeTheme}`);
    }
    if (activeSnippets !== undefined && activeSnippets !== null) {
      if (!Array.isArray(activeSnippets) || activeSnippets.length > 30) {
        throw new Error("customization.activeSnippets must be an array of at most 30 entries");
      }
      for (const snip of activeSnippets) {
        if (!isSafeCustomFilename(snip, [".css"])) {
          throw new Error(`Unsafe customization.activeSnippets filename: ${snip}`);
        }
      }
    }
    if (activeLayout !== undefined && activeLayout !== null && !isSafeCustomFilename(activeLayout, [".json"])) {
      throw new Error(`Unsafe customization.activeLayout filename: ${activeLayout}`);
    }
  }

  if (!Array.isArray(blocks)) throw new Error("blocks must be an array");
  const seenIds = new Set();
  let totalVisibleItems = 0;
  for (const blk of blocks) {
    if (!blk || typeof blk !== "object") throw new Error("Invalid block entry");
    if (typeof blk.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(blk.id)) {
      throw new Error(`Invalid block id: ${blk.id}`);
    }
    if (seenIds.has(blk.id)) throw new Error(`Duplicate block id: ${blk.id}`);
    seenIds.add(blk.id);
    if (typeof blk.visible !== "boolean") throw new Error(`Block ${blk.id} missing boolean visible`);
    if (!VALID_BLOCK_TYPES.has(blk.type)) throw new Error(`Unsupported block type: ${blk.type}`);

    if (blk.type === "about") {
      if (typeof blk.title !== "string" || blk.title.length > 120 || hasDangerousMarkup(blk.title)) {
        throw new Error(`Invalid or unsafe about.title in block ${blk.id}`);
      }
      if (
        typeof blk.markdown !== "string" ||
        Buffer.byteLength(blk.markdown, "utf8") > MAX_ABOUT_MARKDOWN_BYTES ||
        hasDangerousMarkup(blk.markdown) ||
        hasUnsafeMarkdownScheme(blk.markdown)
      ) {
        throw new Error(`Invalid or unsafe about.markdown in block ${blk.id}`);
      }
    }
    if (blk.type === "callout") {
      if (blk.title !== undefined && (typeof blk.title !== "string" || blk.title.length > 120 || hasDangerousMarkup(blk.title))) {
        throw new Error(`Invalid or unsafe callout.title in block ${blk.id}`);
      }
      const md = blk.markdown ?? blk.body ?? "";
      if (
        typeof md !== "string" ||
        Buffer.byteLength(md, "utf8") > MAX_ABOUT_MARKDOWN_BYTES ||
        hasDangerousMarkup(md) ||
        hasUnsafeMarkdownScheme(md)
      ) {
        throw new Error(`Invalid or unsafe callout markdown in block ${blk.id}`);
      }
    }
    if (blk.type === "mangaGrid") {
      if (typeof blk.title !== "string" || blk.title.length > 120 || hasDangerousMarkup(blk.title)) {
        throw new Error(`Invalid mangaGrid.title in block ${blk.id}`);
      }
      if (!VALID_GRID_SOURCES.has(blk.source)) throw new Error(`Invalid mangaGrid source: ${blk.source}`);
      if (!Number.isInteger(blk.limit) || blk.limit < 1 || blk.limit > 20) {
        throw new Error(`Invalid mangaGrid limit (1..20): ${blk.limit}`);
      }
      if (!Number.isInteger(blk.columns) || blk.columns < 2 || blk.columns > 6) {
        throw new Error(`Invalid mangaGrid columns (2..6): ${blk.columns}`);
      }
      if (blk.visible) totalVisibleItems += blk.limit;
    }
    if (blk.type === "stats") {
      if (!Array.isArray(blk.show) || blk.show.some((k) => !VALID_STATS_SHOW.has(k))) {
        throw new Error(`Invalid stats.show items: ${JSON.stringify(blk.show)}`);
      }
    }
    if (blk.type === "favorites") {
      if (!Array.isArray(blk.tabs) || blk.tabs.some((t) => !VALID_FAV_TABS.has(t))) {
        throw new Error(`Invalid favorites.tabs items: ${JSON.stringify(blk.tabs)}`);
      }
    }
    if (blk.type === "decorativeImage" && !isSafeAssetOrHttpsUrl(blk.src)) {
      throw new Error(`Unsafe decorativeImage.src URL: ${blk.src}`);
    }
  }
  if (totalVisibleItems > MAX_VISIBLE_ITEMS) {
    throw new Error(`Total visible mangaGrid items (${totalVisibleItems}) exceeds ${MAX_VISIBLE_ITEMS}`);
  }
  return true;
}

function validateLayoutObject(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Layout must be a JSON object");
  }
  const hasGrid = Boolean(parsed.grid && Array.isArray(parsed.grid.columns));
  const hasColumnsNum = typeof parsed.columns === "number";
  if (!hasGrid && !hasColumnsNum) {
    throw new Error("Invalid declarative layout JSON: missing grid.columns or columns");
  }
  if (hasColumnsNum && (!Number.isInteger(parsed.columns) || parsed.columns < 1 || parsed.columns > 6)) {
    throw new Error(`layout.columns must be between 1 and 6: ${parsed.columns}`);
  }
  if (hasGrid && (parsed.grid.columns.length < 1 || parsed.grid.columns.length > 6)) {
    throw new Error("layout.grid.columns must contain 1..6 columns");
  }

  if (parsed.chrome && typeof parsed.chrome === "object") {
    if (parsed.chrome.toolbarLinks !== undefined) {
      if (!Array.isArray(parsed.chrome.toolbarLinks)) {
        throw new Error("chrome.toolbarLinks must be an array");
      }
      for (const link of parsed.chrome.toolbarLinks) {
        if (!link || typeof link !== "object") throw new Error("Invalid toolbarLink entry");
        if (typeof link.label !== "string" || hasDangerousMarkup(link.label)) {
          throw new Error(`Unsafe toolbarLink label: ${link.label}`);
        }
        const candidateUrl = link.url ?? link.href ?? link.target;
        if (candidateUrl !== undefined && candidateUrl !== null) {
          const s = String(candidateUrl).trim();
          const isSafeAnchor = /^#[a-zA-Z0-9_-]{1,64}$/.test(s);
          if (!isSafeAnchor && !isSafeExternalLinkUrl(s)) {
            throw new Error(`Unsafe toolbarLink url/target: ${s}`);
          }
        }
      }
    }
  }

  // Validate slot entries (both array format and object-of-arrays format)
  const slotCollections = Array.isArray(parsed.slots)
    ? [parsed.slots]
    : parsed.slots && typeof parsed.slots === "object"
      ? Object.values(parsed.slots)
      : [];

  for (const slotItems of slotCollections) {
    if (!Array.isArray(slotItems)) continue;
    for (const item of slotItems) {
      if (!item || typeof item !== "object") throw new Error("Layout slot item must be an object");
      const slotType = item.type ?? item.kind;
      if (item.kind === "block" && item.block) {
        if (!VALID_BLOCK_TYPES.has(item.block.type)) {
          throw new Error(`Disallowed block type in layout: ${item.block.type}`);
        }
        if (item.block.type === "decorativeImage" && !isSafeAssetOrHttpsUrl(item.block.src)) {
          throw new Error(`Unsafe decorativeImage src: ${item.block.src}`);
        }
        if (item.block.type === "callout") {
          const md = item.block.markdown ?? item.block.body ?? "";
          if (typeof md !== "string" || hasDangerousMarkup(md) || hasUnsafeMarkdownScheme(md)) {
            throw new Error("Unsafe callout markdown in layout");
          }
        }
      } else if (slotType && !["widget", "blockRef", "block", ...VALID_LAYOUT_SLOT_TYPES].includes(slotType)) {
        throw new Error(`Disallowed layout slot type: ${slotType}`);
      }
      if (slotType === "decorativeImage" && !isSafeAssetOrHttpsUrl(item.src)) {
        throw new Error(`Unsafe decorativeImage src: ${item.src}`);
      }
      if (slotType === "callout") {
        const md = item.markdown ?? item.body ?? "";
        if (typeof md !== "string" || hasDangerousMarkup(md) || hasUnsafeMarkdownScheme(md)) {
          throw new Error("Unsafe callout markdown in layout");
        }
      }
    }
  }

  // Deep scan all strings in layout JSON
  function scanStrings(node) {
    if (typeof node === "string") {
      if (hasDangerousMarkup(node) || hasUnsafeMarkdownScheme(node)) {
        throw new Error(`Layout JSON contains unsafe markup or URL scheme: ${node.slice(0, 80)}`);
      }
    } else if (Array.isArray(node)) {
      for (const el of node) scanStrings(el);
    } else if (node && typeof node === "object") {
      for (const val of Object.values(node)) scanStrings(val);
    }
  }
  scanStrings(parsed);
}

export class MockBackend {
  constructor() {
    this.reset();
  }

  reset() {
    this.userProfileRow = null;
    this.library = clone(loadJson("library/empty-local.json"));
    this.mangadexRemote = clone(loadJson("library/mangadex-sync-seed.json"));
    this.hasSyncedMangaDex = false;
    this.settings = {
      default_language: "pt-br",
      update_interval_minutes: 60,
      content_ratings: ["safe"],
      user_agent: "Mangaba/0.2.0",
      theme: "light",
      reader_mode: "scroll",
      reader_layout: "single",
      reader_fit: "width",
      api_token: null,
      mal_client_id: null,
      hide_empty_uncategorized: false,
      chapters_hide_read: false,
      reader_crop_borders: false,
      reader_filters_json: "{}",
      reader_bg_color: "#000000",
      reader_direction: "ltr",
      avg_minutes_per_chapter: 8,
    };
    this.customFiles = {
      themes: new Map(),
      snippets: new Map(),
      layouts: new Map(),
      assets: new Map(),
    };
    this.categories = [
      { id: "cat-default", name: "Favoritos", color: "#d17a5f", icon: "book", sort_order: 0 },
    ];
    this.syncStatus = { is_syncing: false, last_sync: null, errors: [] };
    this.faults = new Map();
    this.callLog = [];
    this.openedExternalUrls = [];
  }

  injectCommandError(command, message, { once = false } = {}) {
    this.faults.set(command, { message, once });
  }

  clearCommandErrors() {
    this.faults.clear();
  }

  // Scenario presets
  freshEmpty() {
    this.reset();
    return this;
  }

  v1LegacySeed() {
    this.reset();
    const v1 = loadJson("profiles/v1-legacy.json");
    this.userProfileRow = {
      id: "default",
      data: clone(v1),
      schema_version: 1,
      updated_at: "2026-10-01T10:00:00Z",
    };
    return this;
  }

  v1MultiGridSeed() {
    this.reset();
    const v1 = loadJson("profiles/v1-multi-grid.json");
    this.userProfileRow = {
      id: "default",
      data: clone(v1),
      schema_version: 1,
      updated_at: "2026-10-01T10:00:00Z",
    };
    return this;
  }

  richLibraryNoRatings() {
    this.reset();
    this.library = clone(loadJson("library/rich-local-no-ratings.json"));
    return this;
  }

  richLibraryWithRatings() {
    this.richLibraryNoRatings();
    const ratings = loadJson("library/rich-local-with-ratings.json").scores;
    for (const m of this.library.manga) {
      if (Object.prototype.hasOwnProperty.call(ratings, m.id)) {
        m.user_score = ratings[m.id];
      }
    }
    return this;
  }

  mangaDexConnected({ synced = false } = {}) {
    this.richLibraryNoRatings();
    this.library.mangadex = clone(this.mangadexRemote.mangadex);
    this.hasSyncedMangaDex = false;
    if (synced) {
      this.#applyMangaDexSync();
    }
    return this;
  }

  lazyLoadCovers() {
    this.reset();
    const lazy = loadJson("library/lazy-load-covers.json");
    const rich = loadJson("library/rich-local-no-ratings.json");
    this.library = clone(rich);
    this.library.manga = lazy.coverUrls.map((coverUrl, idx) => {
      const status = idx < 10 ? "reading" : idx < 20 ? "completed" : "plan_to_read";
      return {
        id: `lazy-${idx + 1}`,
        title: `Manga Capa ${idx + 1}`,
        author: "Autor Teste",
        reading_status: status,
        chapters_read: 5,
        volumes_read: 1,
        total_chapters: 30,
        user_score: null,
        cover_url: coverUrl,
        updated_at: new Date(Date.UTC(2026, 10, 22, 12, 0, 0) - idx * 3600000).toISOString(),
      };
    });
    this.userProfileRow = {
      id: "default",
      data: clone(lazy.profile),
      schema_version: 2,
      updated_at: new Date().toISOString(),
    };
    return this;
  }

  mielCustomSeed() {
    this.richLibraryWithRatings();
    this.installMielPresetSync();
    const base = loadJson("profiles/default-v2.json");
    base.customization = {
      activeTheme: "miel-retro.css",
      activeSnippets: ["miel-translucent-snippet.css"],
      activeLayout: "miel-3col-layout.json",
    };
    this.userProfileRow = {
      id: "default",
      data: base,
      schema_version: 2,
      updated_at: new Date().toISOString(),
    };
    return this;
  }

  installMielPresetSync() {
    const now = new Date().toISOString();
    const retroCss = sanitizeCustomCss(loadText("custom/miel-retro.css"));
    const snippetCss = sanitizeCustomCss(loadText("custom/miel-translucent-snippet.css"));
    const layoutJson = loadText("custom/miel-3col-layout.json");
    this.customFiles.themes.set("miel-retro.css", {
      content: retroCss,
      sizeBytes: Buffer.byteLength(retroCss, "utf8"),
      updatedAt: now,
    });
    const snippetEntry = {
      content: snippetCss,
      sizeBytes: Buffer.byteLength(snippetCss, "utf8"),
      updatedAt: now,
    };
    this.customFiles.snippets.set("miel-translucent-snippet.css", snippetEntry);
    this.customFiles.snippets.set("translucent-glass.css", { ...snippetEntry });
    const layoutEntry = {
      content: layoutJson,
      sizeBytes: Buffer.byteLength(layoutJson, "utf8"),
      updatedAt: now,
    };
    this.customFiles.layouts.set("miel-3col-layout.json", layoutEntry);
    this.customFiles.layouts.set("miel-3col.json", { ...layoutEntry });
  }

  #applyMangaDexSync() {
    const { remoteStatuses, remoteExtraManga, remoteFavorites } = this.mangadexRemote;
    let syncedStatuses = 0;
    let syncedFollows = 0;
    let syncedGroups = 0;
    let syncedRatings = 0;
    const now = new Date().toISOString();

    for (const m of this.library.manga) {
      if (remoteStatuses[m.id]) {
        m.reading_status = remoteStatuses[m.id];
        m.status_updated_at = now;
        syncedStatuses += 1;
      }
    }
    for (const extra of remoteExtraManga || []) {
      if (!this.library.manga.some((m) => m.id === extra.id)) {
        this.library.manga.push(clone(extra));
        syncedFollows += 1;
        if (extra.reading_status) syncedStatuses += 1;
        if (typeof extra.user_score === "number") syncedRatings += 1;
      }
    }
    for (const [cat, items] of Object.entries(remoteFavorites || {})) {
      if (!Array.isArray(this.library.favorites[cat])) this.library.favorites[cat] = [];
      for (const item of items) {
        if (!this.library.favorites[cat].some((f) => f.id === item.id)) {
          this.library.favorites[cat].push(clone(item));
          if (cat === "groups") syncedGroups += 1;
        }
      }
    }
    this.hasSyncedMangaDex = true;
    this.syncStatus = {
      is_syncing: false,
      last_sync: now,
      errors: [],
    };
    return {
      syncedFollows: syncedFollows || this.library.manga.length,
      syncedStatuses,
      syncedGroups,
      syncedRatings,
      syncedAt: now,
    };
  }

  resolveAssetByKey(key) {
    const clean = String(key || "")
      .replace(/^localhost\//, "")
      .replace(/^\/?mock-app-data\//, "")
      .replace(/^profile-custom\/assets\//, "");
    return this.customFiles.assets.get(clean) ?? null;
  }

  #computeAchievements(totalChapters, rereadCount) {
    const historyDates = (this.library.history || [])
      .map((h) => String(h.accessed_at || "").slice(0, 10))
      .filter(Boolean)
      .sort();
    const bestStreak = computeBestStreakDays(historyDates);
    const sortedTimestamps = (this.library.history || [])
      .map((h) => h.accessed_at)
      .filter(Boolean)
      .sort();

    const achievements = [];
    for (const target of ACHIEVEMENT_CHAPTER_TIERS) {
      const unlocked = totalChapters >= target;
      achievements.push({
        id: `chapters-${target}`,
        category: "chapters",
        title: chapterMilestoneTitle(target),
        description: `Leia ${target} ${target === 1 ? "capítulo" : "capítulos"}`,
        unlocked,
        progress: Math.min(totalChapters, target),
        target,
        unlockedAt: unlocked ? (sortedTimestamps[0] ?? new Date().toISOString()) : null,
      });
    }
    for (const target of ACHIEVEMENT_REREAD_TIERS) {
      const unlocked = rereadCount >= target;
      achievements.push({
        id: `rereads-${target}`,
        category: "rereads",
        title: target === 1 ? "Releitor" : "Nostálgico",
        description: `Tenha ${target} ${target === 1 ? "mangá" : "mangás"} em releitura`,
        unlocked,
        progress: Math.min(rereadCount, target),
        target,
        unlockedAt: null,
      });
    }
    for (const target of ACHIEVEMENT_STREAK_TIERS) {
      const unlocked = bestStreak >= target;
      achievements.push({
        id: `streak-${target}`,
        category: "streak",
        title: `Sequência ${target}d`,
        description: `Leia por ${target} dias consecutivos`,
        unlocked,
        progress: Math.min(bestStreak, target),
        target,
        unlockedAt: null,
      });
    }
    return achievements;
  }

  #toUserFavorite(fav, fallbackIdx = 0) {
    return {
      id: fav.id,
      category: fav.category,
      targetId: fav.targetId ?? fav.target_id ?? fav.id,
      name: fav.name,
      subtitle: fav.subtitle ?? null,
      imageUrl: fav.imageUrl ?? fav.image_url ?? null,
      source: fav.source ?? "local",
      sortOrder: typeof fav.sortOrder === "number" ? fav.sortOrder : (fav.sort_order ?? fallbackIdx),
      createdAt: fav.createdAt ?? fav.created_at ?? "2026-11-01T00:00:00Z",
    };
  }

  #buildShowcaseData() {
    const statusCounts = {
      reading: 0,
      completed: 0,
      on_hold: 0,
      dropped: 0,
      plan_to_read: 0,
      re_reading: 0,
    };
    const mangaByStatus = {
      reading: [],
      completed: [],
      recentCompleted: [],
      on_hold: [],
      dropped: [],
      plan_to_read: [],
      re_reading: [],
    };
    let chapters = 0;
    let volumes = 0;
    const scores = [];
    const statusUpdates = [];

    const sortedManga = [...this.library.manga].sort((a, b) =>
      String(b.status_updated_at || b.updated_at || "").localeCompare(
        String(a.status_updated_at || a.updated_at || ""),
      ),
    );
    for (const m of sortedManga) {
      const canonical = normalizeReadingStatus(m.reading_status) || "reading";
      const card = {
        id: m.id,
        title: m.title,
        coverUrl: m.cover_url ?? null,
        coverFilename: m.cover_filename ?? null,
        readingStatus: canonical,
        userScore: typeof m.user_score === "number" ? m.user_score : null,
        statusUpdatedAt: m.status_updated_at ?? m.updated_at ?? null,
        followed: m.followed ?? true,
      };
      if (Object.prototype.hasOwnProperty.call(statusCounts, canonical)) {
        statusCounts[canonical] += 1;
        mangaByStatus[canonical].push(card);
      }
      if (canonical === "completed") {
        mangaByStatus.recentCompleted.push(clone(card));
      }
      if (m.status_updated_at) {
        statusUpdates.push({
          mangaId: card.id,
          mangaTitle: card.title,
          coverUrl: card.coverUrl,
          coverFilename: card.coverFilename,
          updatedAt: m.status_updated_at,
          readingStatus: canonical,
          chapterNumber: null,
          chapterTitle: null,
          userScore: card.userScore,
          updateKind: "status",
        });
      }
      chapters += m.chapters_read || 0;
      volumes += m.volumes_read || 0;
      if (typeof m.user_score === "number" && !Number.isNaN(m.user_score)) {
        scores.push(m.user_score);
      }
    }

    const avgMinutesPerChapter = Math.max(1, Math.min(120, this.settings.avg_minutes_per_chapter ?? 8));
    const meanScore = scores.length > 0
      ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1))
      : null;

    const chapterUpdates = (this.library.history || []).map((h) => {
      const manga = this.library.manga.find((m) => m.id === h.manga_id);
      return {
        mangaId: h.manga_id,
        mangaTitle: h.title || manga?.title || "Mangá",
        coverUrl: manga?.cover_url ?? null,
        coverFilename: manga?.cover_filename ?? null,
        updatedAt: h.accessed_at,
        readingStatus: normalizeReadingStatus(h.status || manga?.reading_status || "reading") || "reading",
        chapterNumber: h.chapter !== undefined && h.chapter !== null ? String(h.chapter) : null,
        chapterTitle: h.chapter_title ?? null,
        userScore: manga?.user_score ?? null,
        updateKind: "chapter",
      };
    });

    const recentUpdates = [...chapterUpdates, ...statusUpdates]
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
      .slice(0, 3);

    const isSynced = Boolean(this.library.mangadex?.connected && this.hasSyncedMangaDex);
    const favoritesIn = this.library.favorites || {};
    const favorites = {
      manga: (favoritesIn.manga || []).map((f, i) => this.#toUserFavorite(f, i)),
      characters: (favoritesIn.characters || []).map((f, i) => this.#toUserFavorite(f, i)),
      authors: (favoritesIn.authors || []).map((f, i) => this.#toUserFavorite(f, i)),
      groups: (favoritesIn.groups || []).map((f, i) => this.#toUserFavorite(f, i)),
    };

    return {
      statusCounts,
      totalEntries: this.library.manga.length,
      chapters,
      volumes,
      days: Number(((chapters * avgMinutesPerChapter) / 1440).toFixed(4)),
      avgMinutesPerChapter,
      isEstimated: true,
      meanScore,
      reread: statusCounts.re_reading,
      recentUpdates,
      mangaByStatus,
      achievements: this.#computeAchievements(chapters, statusCounts.re_reading),
      favorites,
      syncState: isSynced ? "mangadex" : "local",
      username: isSynced
        ? (this.library.mangadex?.username ?? this.library.identity?.username ?? null)
        : (this.library.identity?.username ?? null),
      joinedAt: this.library.identity?.joinedAt ?? null,
    };
  }

  #ensureProfileLoaded() {
    let migratedFromV1 = false;
    if (!this.userProfileRow) {
      const def = loadJson("profiles/default-v2.json");
      this.userProfileRow = {
        id: "default",
        data: def,
        schema_version: 2,
        updated_at: new Date().toISOString(),
      };
    } else if (
      this.userProfileRow.schema_version === 1 ||
      this.userProfileRow.data?.schemaVersion !== 2
    ) {
      const migrated = migrateProfileV1ToV2(this.userProfileRow.data);
      validateProfileV2(migrated);
      this.userProfileRow = {
        id: this.userProfileRow.id || "default",
        data: migrated,
        schema_version: 2,
        updated_at: new Date().toISOString(),
      };
      migratedFromV1 = true;
    }
    return {
      profile: clone(this.userProfileRow.data),
      migratedFromV1,
      updatedAt: this.userProfileRow.updated_at,
    };
  }

  #toCustomFileEntry(kind, subdir, filename, meta) {
    return {
      kind,
      filename,
      relativePath: `profile-custom/${subdir}/${filename}`,
      sizeBytes: meta.sizeBytes ?? 0,
      updatedAt: meta.updatedAt ?? new Date().toISOString(),
    };
  }

  #listCustomCatalog() {
    const collect = (kind, subdir, map) =>
      Array.from(map.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([filename, meta]) => this.#toCustomFileEntry(kind, subdir, filename, meta));

    return {
      rootDir: "/mock-app-data/profile-custom",
      skillPath: "/mock-app-data/profile-custom/skills/mangaba-profile-customizer/SKILL.md",
      tempSkillPath: "/tmp/mangaba-skills/mangaba-profile-customizer/SKILL.md",
      themes: collect("theme", "themes", this.customFiles.themes),
      snippets: collect("snippet", "snippets", this.customFiles.snippets),
      layouts: collect("layout", "layouts", this.customFiles.layouts),
      assets: collect("asset", "assets", this.customFiles.assets),
    };
  }

  async invoke(cmd, args = {}) {
    this.callLog.push({ cmd, args: clone(args), timestamp: Date.now() });

    const fault = this.faults.get(cmd);
    if (fault) {
      if (fault.once) this.faults.delete(cmd);
      throw new Error(fault.message);
    }

    switch (cmd) {
      case "get_settings":
        return clone(this.settings);

      case "update_settings": {
        Object.assign(this.settings, args.settings || {});
        return undefined;
      }

      case "get_mangadex_account_status":
        return clone(this.library.mangadex || { configured: false, connected: false, client_id: null, username: null });

      case "save_mangadex_credentials":
        this.library.mangadex = {
          configured: true,
          connected: true,
          client_id: args.clientId || "mangaba-personal-client",
          username: args.username || "leitor_mangaba",
        };
        return undefined;

      case "test_mangadex_connection":
        return clone(this.library.mangadex);

      case "disconnect_mangadex":
        this.library.mangadex = { configured: false, connected: false, client_id: null, username: null };
        this.hasSyncedMangaDex = false;
        return undefined;

      case "get_mal_auth_status":
        return { client_id: null, connected: false, expires_at: null };

      case "get_sync_status":
        return clone(this.syncStatus);

      case "get_categories":
        return clone(this.categories);

      case "list_followed_manga":
        return this.library.manga.map((m) => ({
          manga: {
            id: m.id,
            title: m.title,
            author: m.author,
            cover_url: m.cover_url,
            status: "ongoing",
            followed: true,
            created_at: m.updated_at,
            updated_at: m.updated_at,
          },
          preferred_language: "pt-br",
          unread_count: 0,
          notify_enabled: false,
          category_ids: ["cat-default"],
        }));

      case "get_manga": {
        const found = this.library.manga.find((m) => m.id === args.mangaId);
        if (!found) throw new Error(`Manga not found: ${args.mangaId}`);
        return {
          id: found.id,
          title: found.title,
          author: found.author,
          cover_url: found.cover_url,
          status: "ongoing",
          followed: true,
          created_at: found.updated_at,
          updated_at: found.updated_at,
        };
      }

      case "get_followed_manga": {
        const found = this.library.manga.find((m) => m.id === args.mangaId);
        if (!found) return null;
        return {
          manga: await this.invoke("get_manga", { mangaId: args.mangaId }),
          preferred_language: "pt-br",
          unread_count: 0,
          notify_enabled: false,
          category_ids: ["cat-default"],
        };
      }

      case "get_chapters":
        return [];

      case "get_history":
        return (this.library.history || []).map((h) => {
          const m = this.library.manga.find((x) => x.id === h.manga_id) || {
            id: h.manga_id,
            title: h.title,
            status: "ongoing",
            followed: true,
            created_at: h.accessed_at,
            updated_at: h.accessed_at,
          };
          return {
            manga: clone(m),
            chapter: h.chapter
              ? {
                  id: `${h.manga_id}-ch-${h.chapter}`,
                  manga_id: h.manga_id,
                  chapter: h.chapter,
                  translated_language: "pt-br",
                  read: true,
                  is_new: false,
                }
              : null,
            accessed_at: h.accessed_at,
            entry_type: "read",
          };
        });

      case "get_user_profile":
        return this.#ensureProfileLoaded();

      case "save_user_profile": {
        const raw = args?.data ?? args?.profile;
        if (raw === undefined || raw === null) {
          throw new Error("save_user_profile requires non-null data payload");
        }
        const candidate = clone(raw);
        validateProfileV2(candidate);
        const now = new Date().toISOString();
        this.userProfileRow = {
          id: "default",
          data: candidate,
          schema_version: 2,
          updated_at: now,
        };
        return {
          profile: clone(candidate),
          migratedFromV1: false,
          updatedAt: now,
        };
      }

      case "reset_user_profile": {
        const def = loadJson("profiles/default-v2.json");
        const now = new Date().toISOString();
        this.userProfileRow = {
          id: "default",
          data: def,
          schema_version: 2,
          updated_at: now,
        };
        return {
          profile: clone(def),
          migratedFromV1: false,
          updatedAt: now,
        };
      }

      case "export_user_profile_json": {
        const current = this.#ensureProfileLoaded();
        return JSON.stringify(current.profile, null, 2);
      }

      case "import_user_profile_json": {
        const rawText = args?.rawJson ?? args?.raw_json ?? args?.json;
        if (typeof rawText !== "string") throw new Error("import_user_profile_json requires a JSON string");
        if (Buffer.byteLength(rawText, "utf8") > MAX_CUSTOM_TEXT_BYTES) {
          throw new Error("Profile JSON exceeds 512 KB limit");
        }
        let parsed;
        try {
          parsed = JSON.parse(rawText);
        } catch (err) {
          throw new Error(`Malformed JSON: ${err.message}`);
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Profile JSON must be an object");
        }

        let migratedFromV1 = false;
        let finalProfile;
        if (parsed.schemaVersion === 2) {
          finalProfile = clone(parsed);
        } else if (
          parsed.schemaVersion === undefined ||
          parsed.schemaVersion === null ||
          parsed.schemaVersion === 1
        ) {
          finalProfile = migrateProfileV1ToV2(parsed);
          migratedFromV1 = true;
        } else {
          throw new Error(`Unsupported schemaVersion: ${parsed.schemaVersion}`);
        }

        validateProfileV2(finalProfile);
        const now = new Date().toISOString();
        this.userProfileRow = {
          id: "default",
          data: clone(finalProfile),
          schema_version: 2,
          updated_at: now,
        };
        return {
          profile: clone(finalProfile),
          migratedFromV1,
          updatedAt: now,
        };
      }

      case "get_profile_showcase_data":
        return this.#buildShowcaseData();

      case "set_manga_reading_status": {
        const mangaId = args?.mangaId ?? args?.manga_id;
        const canonical = normalizeReadingStatus(args?.status);
        if (!canonical) {
          throw new Error(`Status de leitura inválido: ${args?.status}`);
        }
        const m = this.library.manga.find((x) => x.id === mangaId);
        if (!m) throw new Error(`Mangá não encontrado na biblioteca local: ${mangaId}`);
        const now = new Date().toISOString();
        m.reading_status = canonical;
        m.status_updated_at = now;
        m.updated_at = now;
        return undefined;
      }

      case "sync_mangadex_profile": {
        if (!this.library.mangadex?.connected) {
          return {
            syncState: "local",
            synced: false,
            username: null,
            syncedFollows: 0,
            syncedStatuses: 0,
            syncedGroups: 0,
            syncedRatings: 0,
            warnings: ["mangadex_not_authenticated"],
            syncedAt: null,
          };
        }
        const stats = this.#applyMangaDexSync();
        return {
          syncState: "mangadex",
          synced: true,
          username: this.library.mangadex?.username ?? "leitor_mangadex",
          syncedFollows: stats.syncedFollows,
          syncedStatuses: stats.syncedStatuses,
          syncedGroups: stats.syncedGroups,
          syncedRatings: stats.syncedRatings,
          warnings: [],
          syncedAt: stats.syncedAt,
        };
      }

      case "add_user_favorite": {
        const cat = args.category;
        if (!VALID_FAV_TABS.has(cat)) throw new Error(`Invalid favorite category: ${cat}`);
        const name = String(args.name || "").trim();
        if (!name || hasDangerousMarkup(name)) throw new Error("Invalid or unsafe favorite name");
        if (args.subtitle && hasDangerousMarkup(String(args.subtitle))) {
          throw new Error("Unsafe favorite subtitle");
        }
        if (args.imageUrl && !isSafeAssetOrHttpsUrl(args.imageUrl)) {
          throw new Error(`Unsafe favorite imageUrl: ${args.imageUrl}`);
        }
        const list = this.library.favorites[cat] || (this.library.favorites[cat] = []);
        const entry = {
          id: args.id || `fav-${cat}-${Date.now()}`,
          category: cat,
          targetId: args.targetId || args.target_id || "unknown",
          name,
          subtitle: args.subtitle ? String(args.subtitle).trim() || null : null,
          imageUrl: args.imageUrl ?? args.image_url ?? null,
          source: args.source || "local",
          sortOrder: list.length,
          createdAt: new Date().toISOString(),
        };
        list.push(entry);
        return clone(entry);
      }

      case "remove_user_favorite": {
        const id = args.id;
        for (const cat of VALID_FAV_TABS) {
          if (Array.isArray(this.library.favorites[cat])) {
            this.library.favorites[cat] = this.library.favorites[cat].filter((f) => f.id !== id);
          }
        }
        return undefined;
      }

      case "set_manga_user_score": {
        const mangaId = args.mangaId ?? args.manga_id;
        const score = args.score ?? null;
        if (score !== null && (typeof score !== "number" || !Number.isFinite(score) || score < 1 || score > 10)) {
          throw new Error(`Nota deve estar entre 1.0 e 10.0 (recebido ${score})`);
        }
        const m = this.library.manga.find((x) => x.id === mangaId);
        if (!m) throw new Error(`Manga not found: ${mangaId}`);
        m.user_score = score;
        return undefined;
      }

      case "import_profile_image": {
        let buf;
        let filename = args?.filename ? String(args.filename) : "";
        if (typeof args?.bytesBase64 === "string" && args.bytesBase64.length > 0) {
          const lowerB64 = args.bytesBase64.trim().toLowerCase();
          if (lowerB64.includes("image/svg+xml") || lowerB64.includes("text/html")) {
            throw new Error("Blocked SVG/HTML payload in bytesBase64");
          }
          const idx = args.bytesBase64.indexOf(";base64,");
          const cleaned = idx !== -1 ? args.bytesBase64.slice(idx + ";base64,".length) : args.bytesBase64.trim();
          buf = Buffer.from(cleaned, "base64");
        } else if (Buffer.isBuffer(args?.bytes)) {
          buf = args.bytes;
        } else if (args?.bytes instanceof Uint8Array || ArrayBuffer.isView(args?.bytes)) {
          buf = Buffer.from(args.bytes.buffer, args.bytes.byteOffset, args.bytes.byteLength);
        } else if (Array.isArray(args?.bytes)) {
          buf = Buffer.from(args.bytes);
        } else if (typeof args?.filePath === "string" && args.filePath.trim()) {
          const fp = args.filePath.trim();
          if (!existsSync(fp)) throw new Error(`Image file not found: ${fp}`);
          buf = readFileSync(fp);
          if (!filename) filename = fp.split(/[\\/]/).pop() || "";
        } else {
          throw new Error("Missing image bytes or filePath payload");
        }

        if (!isSafeCustomFilename(filename, [...ALLOWED_IMAGE_EXTS])) {
          throw new Error(`Invalid or disallowed image filename/extension: ${filename}`);
        }
        if (buf.length === 0) {
          throw new Error("Empty image payload");
        }
        if (buf.length > MAX_IMAGE_BYTES) {
          throw new Error(`Image exceeds 5 MB limit (${buf.length} > ${MAX_IMAGE_BYTES})`);
        }
        const mime = detectRasterImageMagic(buf);
        if (!mime) {
          throw new Error(`Invalid or spoofed image magic bytes for ${filename}`);
        }
        const ext = extname(filename).toLowerCase();
        const expectedMime = EXT_TO_MIME[ext];
        if (expectedMime && expectedMime !== mime) {
          throw new Error(`Image extension ${ext} does not match detected magic MIME ${mime}`);
        }

        const now = new Date().toISOString();
        this.customFiles.assets.set(filename, {
          mime,
          body: buf,
          sizeBytes: buf.length,
          updatedAt: now,
        });
        return {
          filename,
          relativePath: `profile-custom/assets/${filename}`,
          localPath: `/mock-app-data/profile-custom/assets/${filename}`,
          mimeType: mime,
          sizeBytes: buf.length,
          dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
        };
      }

      case "list_profile_custom_files":
        return this.#listCustomCatalog();

      case "read_profile_custom_file": {
        const { kind, filename } = args || {};
        if (kind === "theme") {
          if (!isSafeCustomFilename(filename, [".css"])) throw new Error(`Unsafe CSS filename: ${filename}`);
          const entry = this.customFiles.themes.get(filename);
          if (!entry) throw new Error(`Custom file not found: theme/${filename}`);
          return entry.content;
        }
        if (kind === "snippet") {
          if (!isSafeCustomFilename(filename, [".css"])) throw new Error(`Unsafe CSS filename: ${filename}`);
          const entry = this.customFiles.snippets.get(filename);
          if (!entry) throw new Error(`Custom file not found: snippet/${filename}`);
          return entry.content;
        }
        if (kind === "layout") {
          if (!isSafeCustomFilename(filename, [".json"])) throw new Error(`Unsafe layout filename: ${filename}`);
          const entry = this.customFiles.layouts.get(filename);
          if (!entry) throw new Error(`Custom file not found: layout/${filename}`);
          return entry.content;
        }
        throw new Error(`Unsupported or unreadable custom file kind: ${kind}`);
      }

      case "save_profile_custom_file": {
        const { kind, filename, content } = args || {};
        if (kind === "theme" || kind === "snippet") {
          if (!isSafeCustomFilename(filename, [".css"])) {
            throw new Error(`Unsafe or invalid CSS filename: ${filename}`);
          }
          const sanitized = sanitizeCustomCss(content);
          const now = new Date().toISOString();
          const sizeBytes = Buffer.byteLength(sanitized, "utf8");
          const subdir = kind === "theme" ? "themes" : "snippets";
          const map = kind === "theme" ? this.customFiles.themes : this.customFiles.snippets;
          map.set(filename, { content: sanitized, sizeBytes, updatedAt: now });
          return this.#toCustomFileEntry(kind, subdir, filename, { sizeBytes, updatedAt: now });
        }
        if (kind === "layout") {
          if (!isSafeCustomFilename(filename, [".json"])) {
            throw new Error(`Unsafe or invalid layout filename: ${filename}`);
          }
          if (typeof content !== "string") throw new Error("Layout content must be a JSON string");
          if (Buffer.byteLength(content, "utf8") > MAX_CUSTOM_TEXT_BYTES) {
            throw new Error("Layout JSON exceeds 512 KB limit");
          }
          const parsed = JSON.parse(content);
          validateLayoutObject(parsed);
          const normalized = JSON.stringify(parsed, null, 2);
          const now = new Date().toISOString();
          const sizeBytes = Buffer.byteLength(normalized, "utf8");
          this.customFiles.layouts.set(filename, { content: normalized, sizeBytes, updatedAt: now });
          return this.#toCustomFileEntry("layout", "layouts", filename, { sizeBytes, updatedAt: now });
        }
        throw new Error(`Unsupported custom file kind: ${kind}`);
      }

      case "delete_profile_custom_file": {
        const { kind, filename } = args || {};
        if (kind === "theme") {
          if (!isSafeCustomFilename(filename, [".css"])) throw new Error(`Unsafe CSS filename: ${filename}`);
          this.customFiles.themes.delete(filename);
        } else if (kind === "snippet") {
          if (!isSafeCustomFilename(filename, [".css"])) throw new Error(`Unsafe CSS filename: ${filename}`);
          this.customFiles.snippets.delete(filename);
        } else if (kind === "layout") {
          if (!isSafeCustomFilename(filename, [".json"])) throw new Error(`Unsafe layout filename: ${filename}`);
          this.customFiles.layouts.delete(filename);
        } else if (kind === "asset") {
          if (!isSafeCustomFilename(filename, [...ALLOWED_IMAGE_EXTS])) throw new Error(`Unsafe asset filename: ${filename}`);
          this.customFiles.assets.delete(filename);
        } else {
          throw new Error(`Unsupported custom file kind: ${kind}`);
        }
        return undefined;
      }

      case "install_miel_preset": {
        this.installMielPresetSync();
        return this.#listCustomCatalog();
      }

      case "get_profile_ai_skill": {
        return {
          skillPath: "/mock-app-data/profile-custom/skills/mangaba-profile-customizer/SKILL.md",
          tempSkillPath: "/tmp/mangaba-skills/mangaba-profile-customizer/SKILL.md",
          customRootDir: "/mock-app-data/profile-custom",
          skillContent: [
            "---",
            "name: mangaba-profile-customizer",
            "description: Customizes the open-source Mangaba desktop reader user profile using Schema v2 JSON, scoped CSS themes/snippets under .mangaba-profile-root, and declarative multi-column layouts (including miel.zip 3-column retro window chrome) with WCAG AA contrast and R4 security enforcement.",
            "---",
            "",
            "# Mangaba Profile Customizer Skill (`mangaba-profile-customizer`)",
            "- Scoped under `.mangaba-profile-root` with `schemaVersion`: 2 and **WCAG AA** contrast (>= 4.5:1 normal, >= 3.0:1 large).",
            "- CSS custom properties: `--profile-bg`, `--profile-surface`, `--profile-glass-blur`, `--profile-text`, `--profile-accent`, `--profile-border`.",
          ].join("\n"),
        };
      }

      case "plugin:opener|open_url":
      case "open_external_url": {
        const url = args.url;
        if (!isSafeExternalLinkUrl(url)) {
          throw new Error(`Blocked unsafe external URL: ${url}`);
        }
        this.openedExternalUrls.push(url);
        return undefined;
      }

      default:
        throw new Error(`Unhandled mock Tauri IPC command: ${cmd}`);
    }
  }
}
