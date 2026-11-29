import type { ProfileBlock, ProfileHighlightItem } from "../../lib/bindings";
import {
  hasDangerousMarkup,
  hasUnsafeMarkdownScheme,
  isSafeAssetOrHttpsUrl,
  isSafeExternalLinkUrl,
} from "./sanitizer";
import { VALID_BLOCK_TYPES } from "./schema";

export interface NormalizedToolbarLink {
  label: string;
  targetBlockId?: string;
  externalUrl?: string;
}

export interface NormalizedChromeConfig {
  enabled: boolean;
  title: string;
  addressPrefix: string;
  showHandleInAddress: boolean;
  toolbarLinks: NormalizedToolbarLink[];
}

export interface NormalizedColumnConfig {
  id: string;
  width: string;
  surface: "tinted" | "clear";
}

export type NormalizedSlotItem =
  | {
      id: string;
      kind: "widget";
      widget: "avatar" | "identity" | "status" | "achievements" | "links" | "banner";
      header?: string;
    }
  | {
      id: string;
      kind: "blockRef";
      blockId: string;
    }
  | {
      id: string;
      kind: "block";
      block: ProfileBlock;
    };

export interface NormalizedDeclarativeLayout {
  id: string;
  name: string;
  description?: string;
  chrome: NormalizedChromeConfig | null;
  columns: NormalizedColumnConfig[];
  collapseBreakpointPx: number;
  slotsByColumn: Record<string, NormalizedSlotItem[]>;
}

const VALID_LAYOUT_SLOT_TYPES = new Set([
  "profileBlock",
  "sidebarWidget",
  "callout",
  "highlightList",
  "decorativeImage",
  "divider",
  "widget",
  "blockRef",
  "block",
]);

export function validateLayoutObject(parsedInput: unknown): void {
  if (!parsedInput || typeof parsedInput !== "object" || Array.isArray(parsedInput)) {
    throw new Error("Layout must be a JSON object");
  }
  const parsed = parsedInput as Record<string, unknown>;
  const grid = parsed.grid as { columns?: unknown[] } | undefined;
  const hasGrid = Boolean(grid && Array.isArray(grid.columns));
  const hasColumnsNum = typeof parsed.columns === "number";
  if (!hasGrid && !hasColumnsNum) {
    throw new Error("Invalid declarative layout JSON: missing grid.columns or columns");
  }
  if (
    hasColumnsNum &&
    (typeof parsed.columns !== "number" ||
      !Number.isInteger(parsed.columns) ||
      parsed.columns < 1 ||
      parsed.columns > 6)
  ) {
    throw new Error(`layout.columns must be between 1 and 6: ${String(parsed.columns)}`);
  }
  if (hasGrid && grid?.columns && (grid.columns.length < 1 || grid.columns.length > 6)) {
    throw new Error("layout.grid.columns must contain 1..6 columns");
  }

  if (parsed.chrome && typeof parsed.chrome === "object" && !Array.isArray(parsed.chrome)) {
    const chrome = parsed.chrome as Record<string, unknown>;
    if (chrome.toolbarLinks !== undefined) {
      if (!Array.isArray(chrome.toolbarLinks)) {
        throw new Error("chrome.toolbarLinks must be an array");
      }
      for (const link of chrome.toolbarLinks as Array<Record<string, unknown>>) {
        if (!link || typeof link !== "object") throw new Error("Invalid toolbarLink entry");
        if (typeof link.label !== "string" || hasDangerousMarkup(link.label)) {
          throw new Error(`Unsafe toolbarLink label: ${String(link.label)}`);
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

  const slotCollections = Array.isArray(parsed.slots)
    ? [parsed.slots]
    : parsed.slots && typeof parsed.slots === "object"
      ? Object.values(parsed.slots as Record<string, unknown>)
      : [];

  for (const slotItems of slotCollections) {
    if (!Array.isArray(slotItems)) continue;
    for (const item of slotItems as Array<Record<string, unknown>>) {
      if (!item || typeof item !== "object") throw new Error("Layout slot item must be an object");
      const slotType = (item.type ?? item.kind) as string | undefined;
      if (item.kind === "block" && item.block && typeof item.block === "object") {
        const blk = item.block as Record<string, unknown>;
        if (typeof blk.type !== "string" || !VALID_BLOCK_TYPES.has(blk.type)) {
          throw new Error(`Disallowed block type in layout: ${String(blk.type)}`);
        }
        if (blk.type === "decorativeImage" && !isSafeAssetOrHttpsUrl(blk.src)) {
          throw new Error(`Unsafe decorativeImage src: ${String(blk.src)}`);
        }
        if (blk.type === "callout") {
          const md = blk.markdown ?? blk.body ?? "";
          if (typeof md !== "string" || hasDangerousMarkup(md) || hasUnsafeMarkdownScheme(md)) {
            throw new Error("Unsafe callout markdown in layout");
          }
        }
      } else if (slotType && !VALID_LAYOUT_SLOT_TYPES.has(slotType)) {
        throw new Error(`Disallowed layout slot type: ${slotType}`);
      }
      if (slotType === "decorativeImage" && !isSafeAssetOrHttpsUrl(item.src)) {
        throw new Error(`Unsafe decorativeImage src: ${String(item.src)}`);
      }
      if (slotType === "callout") {
        const md = item.markdown ?? item.body ?? "";
        if (typeof md !== "string" || hasDangerousMarkup(md) || hasUnsafeMarkdownScheme(md)) {
          throw new Error("Unsafe callout markdown in layout");
        }
      }
    }
  }

  function scanStrings(node: unknown): void {
    if (typeof node === "string") {
      if (hasDangerousMarkup(node) || hasUnsafeMarkdownScheme(node)) {
        throw new Error(`Layout JSON contains unsafe markup or URL scheme: ${node.slice(0, 80)}`);
      }
    } else if (Array.isArray(node)) {
      for (const el of node) scanStrings(el);
    } else if (node && typeof node === "object") {
      for (const val of Object.values(node as Record<string, unknown>)) scanStrings(val);
    }
  }
  scanStrings(parsed);
}

export function parseAndNormalizeDeclarativeLayout(rawJson: string): NormalizedDeclarativeLayout {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  validateLayoutObject(parsed);

  const id = typeof parsed.id === "string" && parsed.id.trim() ? parsed.id.trim() : "custom-layout";
  const name =
    typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : "Layout Customizado";
  const description = typeof parsed.description === "string" ? parsed.description : undefined;

  let chrome: NormalizedChromeConfig | null = null;
  if (parsed.chrome && typeof parsed.chrome === "object" && !Array.isArray(parsed.chrome)) {
    const c = parsed.chrome as Record<string, unknown>;
    const enabled = c.enabled !== false && (c.enabled === true || typeof c.type === "string");
    if (enabled) {
      const rawLinks = Array.isArray(c.toolbarLinks)
        ? (c.toolbarLinks as Array<Record<string, unknown>>)
        : [];
      const toolbarLinks: NormalizedToolbarLink[] = rawLinks.map((lnk) => {
        const label = typeof lnk.label === "string" ? lnk.label : "link";
        const targetBlockId =
          typeof lnk.targetBlockId === "string"
            ? lnk.targetBlockId
            : typeof lnk.target === "string" && lnk.target.startsWith("#")
              ? lnk.target.slice(1)
              : undefined;
        const candidateUrl = lnk.url ?? lnk.href ?? lnk.target;
        const externalUrl =
          typeof candidateUrl === "string" && isSafeExternalLinkUrl(candidateUrl)
            ? candidateUrl
            : undefined;
        return { label, targetBlockId, externalUrl };
      });
      chrome = {
        enabled: true,
        title: typeof c.title === "string" && c.title ? c.title : "miel.zip",
        addressPrefix: typeof c.addressPrefix === "string" ? c.addressPrefix : "disk (D):",
        showHandleInAddress: c.showHandleInAddress !== false,
        toolbarLinks,
      };
    }
  }

  const columns: NormalizedColumnConfig[] = [];
  let collapseBreakpointPx = 900;

  if (parsed.grid && typeof parsed.grid === "object" && !Array.isArray(parsed.grid)) {
    const grid = parsed.grid as {
      columns?: Array<Record<string, unknown>>;
      collapseBreakpointPx?: number;
    };
    if (typeof grid.collapseBreakpointPx === "number") {
      collapseBreakpointPx = grid.collapseBreakpointPx;
    }
    if (Array.isArray(grid.columns)) {
      grid.columns.forEach((col, idx) => {
        columns.push({
          id: typeof col.id === "string" && col.id ? col.id : `col-${idx + 1}`,
          width: typeof col.width === "string" && col.width ? col.width : "1fr",
          surface: col.surface === "tinted" ? "tinted" : "clear",
        });
      });
    }
  } else if (typeof parsed.columns === "number") {
    const count = parsed.columns;
    const widths = Array.isArray(parsed.columnWidths) ? (parsed.columnWidths as string[]) : [];
    for (let i = 0; i < count; i += 1) {
      columns.push({
        id: `col-${i + 1}`,
        width: typeof widths[i] === "string" && widths[i] ? widths[i]! : "1fr",
        surface: i === 0 ? "tinted" : "clear",
      });
    }
  }

  const slotsByColumn: Record<string, NormalizedSlotItem[]> = {};
  for (const col of columns) {
    slotsByColumn[col.id] = [];
  }

  const normalizeSlotEntry = (rawItem: Record<string, unknown>, idx: number): NormalizedSlotItem | null => {
    const itemId = typeof rawItem.id === "string" && rawItem.id ? rawItem.id : `slot-${idx}`;
    const kind = (rawItem.kind ?? rawItem.type) as string | undefined;

    if (kind === "widget" || kind === "sidebarWidget") {
      const w = String(rawItem.widget || "identity");
      const widget = (
        ["avatar", "identity", "status", "achievements", "links", "banner"].includes(w) ? w : "identity"
      ) as "avatar" | "identity" | "status" | "achievements" | "links" | "banner";
      return {
        id: itemId,
        kind: "widget",
        widget,
        header: typeof rawItem.header === "string" ? rawItem.header : undefined,
      };
    }

    if (kind === "blockRef" || kind === "profileBlock") {
      const blockId = typeof rawItem.blockId === "string" ? rawItem.blockId : "about";
      return {
        id: itemId,
        kind: "blockRef",
        blockId,
      };
    }

    if (kind === "block" && rawItem.block && typeof rawItem.block === "object") {
      return {
        id: itemId,
        kind: "block",
        block: rawItem.block as ProfileBlock,
      };
    }

    if (kind === "callout") {
      return {
        id: itemId,
        kind: "block",
        block: {
          type: "callout",
          id: itemId,
          visible: rawItem.visible !== false,
          title: typeof rawItem.title === "string" ? rawItem.title : undefined,
          markdown:
            typeof rawItem.markdown === "string"
              ? rawItem.markdown
              : typeof rawItem.body === "string"
                ? rawItem.body
                : "",
          variant: typeof rawItem.variant === "string" ? rawItem.variant : undefined,
          icon: typeof rawItem.icon === "string" ? rawItem.icon : undefined,
        },
      };
    }

    if (kind === "highlightList") {
      return {
        id: itemId,
        kind: "block",
        block: {
          type: "highlightList",
          id: itemId,
          visible: rawItem.visible !== false,
          title: typeof rawItem.title === "string" ? rawItem.title : "DESTAQUES",
          source: typeof rawItem.source === "string" ? rawItem.source : undefined,
          items: Array.isArray(rawItem.items)
            ? (rawItem.items as ProfileHighlightItem[])
            : undefined,
        },
      };
    }

    if (kind === "decorativeImage") {
      return {
        id: itemId,
        kind: "block",
        block: {
          type: "decorativeImage",
          id: itemId,
          visible: rawItem.visible !== false,
          src: typeof rawItem.src === "string" ? rawItem.src : undefined,
          alt: typeof rawItem.alt === "string" ? rawItem.alt : "Ilustração decorativa",
        },
      };
    }

    if (kind === "divider") {
      return {
        id: itemId,
        kind: "block",
        block: {
          type: "divider",
          id: itemId,
          visible: rawItem.visible !== false,
        },
      };
    }

    return null;
  };

  if (Array.isArray(parsed.slots)) {
    (parsed.slots as Array<Record<string, unknown>>).forEach((item, idx) => {
      const colNum = typeof item.column === "number" ? item.column : 1;
      const colCfg = columns[Math.max(0, Math.min(columns.length - 1, colNum - 1))] || columns[0];
      if (!colCfg) return;
      const normalized = normalizeSlotEntry(item, idx);
      if (normalized) {
        slotsByColumn[colCfg.id]!.push(normalized);
      }
    });
  } else if (parsed.slots && typeof parsed.slots === "object") {
    const slotMap = parsed.slots as Record<string, unknown>;
    columns.forEach((col, colIdx) => {
      const rawArr = slotMap[col.id] ?? slotMap[String(colIdx + 1)];
      if (Array.isArray(rawArr)) {
        (rawArr as Array<Record<string, unknown>>).forEach((item, idx) => {
          const normalized = normalizeSlotEntry(item, idx);
          if (normalized) {
            slotsByColumn[col.id]!.push(normalized);
          }
        });
      }
    });
  }

  return {
    id,
    name,
    description,
    chrome,
    columns,
    collapseBreakpointPx,
    slotsByColumn,
  };
}
