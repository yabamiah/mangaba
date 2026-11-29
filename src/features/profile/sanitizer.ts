import React from "react";
import { api } from "../../lib/api";

const MAX_CUSTOM_TEXT_BYTES = 512 * 1024;
export const MAX_ABOUT_MARKDOWN_BYTES = 50_000;
export const ALLOWED_IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"] as const;

export function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

export function hasDangerousMarkup(text: unknown): boolean {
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

export function hasUnsafeMarkdownScheme(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const lower = text.toLowerCase();
  if (lower.includes("http://") || lower.includes("file://")) return true;
  const schemeRe = /([a-z][a-z0-9+.-]*):\/\//gi;
  let match: RegExpExecArray | null;
  while ((match = schemeRe.exec(lower)) !== null) {
    if (match[1] !== "https") return true;
  }
  if (/(?:^|[\s([<"';=,])\/\/[^\s)\]>]+/i.test(text) || /\(\s*\/\//i.test(text)) {
    return true;
  }
  return false;
}

export function isSafeAssetOrHttpsUrl(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  // eslint-disable-next-line no-control-regex -- Reject control characters in profile input.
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
    const pathPart = lower.split(/[?#]/)[0] ?? "";
    return ALLOWED_IMAGE_EXTS.some((ext) => pathPart.endsWith(ext));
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

export function isSafeExternalLinkUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  // eslint-disable-next-line no-control-regex -- Reject control characters in profile input.
  if (/[\s\u0000-\u001f\u007f<>"']/.test(trimmed)) return false;
  if (!trimmed.toLowerCase().startsWith("https://")) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isSafeCssPosition(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return false;
  if (/[;{}<>]|url\s*\(|expression\s*\(|javascript:/i.test(trimmed)) return false;
  return /^[a-z0-9%.\s-]+$/i.test(trimmed);
}

export function isSafeCustomFilename(filename: unknown, allowedExts: readonly string[]): boolean {
  if (typeof filename !== "string" || !filename.trim()) return false;
  if (
    filename.includes("..") ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename.includes("\0") ||
    // eslint-disable-next-line no-control-regex -- Reject control characters in profile input.
    /[\u0000-\u001f\u007f]/.test(filename)
  ) {
    return false;
  }
  const dotIdx = filename.lastIndexOf(".");
  if (dotIdx <= 0) return false;
  const ext = filename.slice(dotIdx).toLowerCase();
  if (!allowedExts.includes(ext)) return false;
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(filename);
}

export function assertSafeCssBackgroundValue(
  value: unknown,
  bgType: string,
  field = "theme.background.value",
): void {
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

export function resolveProfileAssetUrl(
  src: string | null | undefined,
  customAssetsMap?: Map<string, string> | Record<string, string>,
): string | null {
  if (!src || !isSafeAssetOrHttpsUrl(src)) return null;
  const trimmed = src.trim();
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("/mock-covers/")
  ) {
    return trimmed;
  }

  if (customAssetsMap) {
    const filename = trimmed.split("/").pop() || trimmed;
    const mapped =
      customAssetsMap instanceof Map ? customAssetsMap.get(filename) || customAssetsMap.get(trimmed) : customAssetsMap[filename] || customAssetsMap[trimmed];
    if (mapped && isSafeAssetOrHttpsUrl(mapped)) {
      return mapped;
    }
  }

  const w = window as unknown as {
    __TAURI_INTERNALS__?: { convertFileSrc?: (path: string) => string };
  };
  if (typeof w.__TAURI_INTERNALS__?.convertFileSrc === "function") {
    return w.__TAURI_INTERNALS__.convertFileSrc(trimmed);
  }
  if (trimmed.startsWith("profile-custom/assets/")) {
    return `/__tauri_asset__/${encodeURIComponent(trimmed)}`;
  }
  return trimmed;
}

function decodeCssEscapes(input: string): string {
  return input
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex: string) => {
      const code = parseInt(hex, 16);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        return " ";
      }
      return String.fromCodePoint(code);
    })
    .replace(/\\([^\r\n\f0-9a-fA-F])/g, "$1")
    // eslint-disable-next-line no-control-regex -- Reject control characters in profile input.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

function splitTopLevelSelectors(selectorText: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;
  for (let i = 0; i < selectorText.length; i += 1) {
    const ch = selectorText[i]!;
    if (quote) {
      cur += ch;
      if (ch === "\\" && i + 1 < selectorText.length) {
        cur += selectorText[++i]!;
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

function scopeSingleSelector(sel: string): string {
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

function scopeCssBlocks(css: string): string {
  let out = "";
  let i = 0;
  const len = css.length;

  function findMatchingBrace(openIdx: number): number {
    let depth = 1;
    let j = openIdx + 1;
    let quote: string | null = null;
    while (j < len && depth > 0) {
      const ch = css[j]!;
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
  let quote: string | null = null;
  let parenDepth = 0;
  while (i < len) {
    const ch = css[i]!;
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

export function sanitizeCustomCss(rawCss: string): string {
  if (typeof rawCss !== "string") throw new Error("CSS content must be a string");
  if (utf8ByteLength(rawCss) > MAX_CUSTOM_TEXT_BYTES) {
    throw new Error("CSS content exceeds 512 KB limit");
  }

  let css = rawCss.replace(/\/\*[\s\S]*?\*\//g, "");
  css = decodeCssEscapes(css);
  css = css.replace(/\/\*[\s\S]*?\*\//g, "");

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
      /[^;{}]*\burl\s*\(\s*['"]?\s*(?:http:\/\/|\/\/|javascript:|vbscript:|file:\/\/|data\s*:\s*(?:text\/html|image\/svg\+xml))[^)]*\)[^;{}]*;?/gi,
      "",
    )
    .replace(/\.mangaba-(?!profile-root\b)[a-zA-Z0-9_-]+/g, ".mangaba-scoped-blocked")
    .replace(/(?:^|[,{])\s*(?:\.mangaba-profile-root\s*,\s*)*(?:html|body|:root|#root)\s*\{[^}]*display\s*:\s*none[^}]*\}/gi, "");

  css = scopeCssBlocks(css);
  return css.trim();
}

export function stripHtmlTagsToSafeText(input: string): string {
  if (!input) return "";
  // Strip entire dangerous element blocks first
  let cleaned = input
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "")
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "")
    .replace(/<embed\b[^>]*>[\s\S]*?<\/embed>/gi, "");

  // Strip remaining standalone HTML tags while preserving inner text
  cleaned = cleaned.replace(/<\/?[a-zA-Z][^>]*>/g, "");
  return cleaned;
}

function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const safeText = stripHtmlTagsToSafeText(text);
  const nodes: React.ReactNode[] = [];
  // Match links [label](url), highlight ==text==, bold **text**, italic *text*
  const tokenRe = /\[([^\]]+)\]\(([^)\s]+)\)|==([^=\n]+)==|\*\*([^*]+)\*\*|\*([^*\n]+)\*/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = tokenRe.exec(safeText)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(safeText.slice(lastIdx, match.index));
    }
    const key = `${keyPrefix}-t-${tokenIdx++}`;
    if (match[1] !== undefined && match[2] !== undefined) {
      const label = stripHtmlTagsToSafeText(match[1]);
      const rawUrl = match[2].trim();
      if (isSafeExternalLinkUrl(rawUrl)) {
        nodes.push(
          React.createElement(
            "a",
            {
              key,
              href: rawUrl,
              target: "_blank",
              rel: "noopener noreferrer",
              className: "profile-markdown-link underline font-medium",
              onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
                e.preventDefault();
                void api.openExternalUrl(rawUrl).catch(() => {});
              },
            },
            label,
          ),
        );
      } else {
        // Blocked non-https scheme: render plain text only
        nodes.push(React.createElement("span", { key, className: "profile-blocked-link" }, label));
      }
    } else if (match[3] !== undefined) {
      nodes.push(
        React.createElement(
          "mark",
          { key, className: "profile-highlight-pill miel-highlight" },
          match[3],
        ),
      );
    } else if (match[4] !== undefined) {
      nodes.push(React.createElement("strong", { key }, match[4]));
    } else if (match[5] !== undefined) {
      nodes.push(React.createElement("em", { key }, match[5]));
    }
    lastIdx = tokenRe.lastIndex;
  }

  if (lastIdx < safeText.length) {
    nodes.push(safeText.slice(lastIdx));
  }
  return nodes;
}

export function renderSafeMarkdownNodes(markdown: string): React.ReactNode[] {
  const safeInput = stripHtmlTagsToSafeText(String(markdown || ""));
  const lines = safeInput.split(/\r?\n/);
  const elements: React.ReactNode[] = [];
  let listItems: { ordered: boolean; items: React.ReactNode[][] } | null = null;

  const flushList = (idx: number) => {
    if (!listItems) return;
    const tag = listItems.ordered ? "ol" : "ul";
    const className = listItems.ordered
      ? "list-decimal pl-5 my-1.5 space-y-1"
      : "list-disc pl-5 my-1.5 space-y-1";
    elements.push(
      React.createElement(
        tag,
        { key: `list-${idx}`, className },
        listItems.items.map((itemNodes, itemIdx) =>
          React.createElement("li", { key: `li-${idx}-${itemIdx}` }, itemNodes),
        ),
      ),
    );
    listItems = null;
  };

  lines.forEach((rawLine, lineIdx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(lineIdx);
      return;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      flushList(lineIdx);
      const level = headingMatch[1]!.length;
      const content = headingMatch[2]!;
      const tag = level === 1 ? "h3" : level === 2 ? "h4" : "h5";
      const cls =
        level === 1
          ? "text-base font-bold mt-2 mb-1"
          : level === 2
            ? "text-sm font-bold mt-1.5 mb-1"
            : "text-xs font-semibold uppercase tracking-wide mt-1 mb-0.5";
      elements.push(
        React.createElement(
          tag,
          { key: `h-${lineIdx}`, className: cls },
          renderInlineMarkdown(content, `h-${lineIdx}`),
        ),
      );
      return;
    }

    const ulMatch = line.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (listItems && listItems.ordered) flushList(lineIdx);
      if (!listItems) listItems = { ordered: false, items: [] };
      listItems.items.push(renderInlineMarkdown(ulMatch[1]!, `ul-${lineIdx}`));
      return;
    }

    const olMatch = line.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listItems && !listItems.ordered) flushList(lineIdx);
      if (!listItems) listItems = { ordered: true, items: [] };
      listItems.items.push(renderInlineMarkdown(olMatch[1]!, `ol-${lineIdx}`));
      return;
    }

    flushList(lineIdx);
    elements.push(
      React.createElement(
        "p",
        { key: `p-${lineIdx}`, className: "my-1 leading-relaxed" },
        renderInlineMarkdown(line, `p-${lineIdx}`),
      ),
    );
  });

  flushList(lines.length);
  return elements;
}

export interface SafeMarkdownProps {
  markdown: string;
  className?: string;
  isBio?: boolean;
}

export function SafeMarkdown({ markdown, className = "", isBio = true }: SafeMarkdownProps) {
  const nodes = renderSafeMarkdownNodes(markdown);
  return React.createElement(
    "div",
    {
      "data-markdown-bio": isBio ? "true" : undefined,
      "data-markdown": "true",
      className: `profile-markdown ${isBio ? "profile-about-markdown" : "profile-callout-markdown"} ${className}`.trim(),
    },
    nodes,
  );
}
