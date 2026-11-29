import type { ProfileBlock, ProfileConfigV2 } from "../../lib/bindings";
import {
  MAX_ABOUT_MARKDOWN_BYTES,
  assertSafeCssBackgroundValue,
  hasDangerousMarkup,
  hasUnsafeMarkdownScheme,
  isSafeAssetOrHttpsUrl,
  isSafeCssPosition,
  isSafeCustomFilename,
  isSafeExternalLinkUrl,
  utf8ByteLength,
} from "./sanitizer";

export const MAX_VISIBLE_ITEMS = 60;

export const VALID_MODES = new Set(["light", "dark", "auto"]);
export const VALID_RADII = new Set(["sm", "md", "lg"]);
export const VALID_FONTS = new Set(["sans", "serif"]);
export const VALID_BG_TYPES = new Set(["color", "gradient", "image"]);
export const VALID_BANNER_TYPES = new Set(["image", "gradient", "cover-blur"]);
export const VALID_SIDEBAR_ITEMS = new Set(["status", "achievements", "links"]);
export const VALID_BLOCK_TYPES = new Set([
  "about",
  "mangaGrid",
  "stats",
  "favorites",
  "callout",
  "highlightList",
  "decorativeImage",
  "divider",
]);
export const VALID_GRID_SOURCES = new Set([
  "reading",
  "completed",
  "recentCompleted",
  "on_hold",
  "dropped",
  "plan_to_read",
  "re_reading",
]);
export const VALID_STATS_SHOW = new Set([
  "statusCounts",
  "totalEntries",
  "chapters",
  "volumes",
  "days",
  "meanScore",
  "reread",
  "recentUpdates",
]);
export const VALID_FAV_TABS = new Set(["manga", "characters", "authors", "groups"]);

export const DEFAULT_PROFILE_V2: ProfileConfigV2 = {
  schemaVersion: 2,
  theme: {
    accent: "#d17a5f",
    mode: "light",
    radius: "lg",
    font: "sans",
    background: {
      type: "color",
      value: "#faf6f0",
      image: null,
      overlay: 0.35,
      blur: 0,
    },
  },
  banner: {
    type: "gradient",
    src: null,
    position: "center 30%",
  },
  avatar: {
    src: null,
    fallback: "initials",
  },
  sidebar: ["status", "achievements", "links"],
  blocks: [
    {
      id: "about",
      type: "about",
      visible: true,
      title: "Bem-vindo",
      markdown: "Escreva algo sobre você e o que gosta de ler.",
    },
    {
      id: "reading",
      type: "mangaGrid",
      visible: true,
      title: "Lendo agora",
      source: "reading",
      limit: 10,
      columns: 5,
    },
    {
      id: "completed",
      type: "mangaGrid",
      visible: true,
      title: "Últimos completos",
      source: "recentCompleted",
      limit: 5,
      columns: 5,
    },
    {
      id: "stats",
      type: "stats",
      visible: true,
      show: [
        "statusCounts",
        "totalEntries",
        "chapters",
        "volumes",
        "days",
        "meanScore",
        "reread",
        "recentUpdates",
      ],
    },
    {
      id: "favorites",
      type: "favorites",
      visible: true,
      tabs: ["manga", "characters", "authors", "groups"],
    },
  ],
};

function clone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

export function migrateProfileV1ToV2(rawInput: unknown): ProfileConfigV2 {
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
    throw new Error("Invalid v1 profile object");
  }
  const raw = rawInput as Record<string, unknown>;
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
    throw new Error(`Unsupported schemaVersion for v1 migration: ${String(raw.schemaVersion)}`);
  }

  const defaultV2 = clone(DEFAULT_PROFILE_V2);
  const themeIn =
    raw.theme && typeof raw.theme === "object" && !Array.isArray(raw.theme)
      ? (raw.theme as Record<string, unknown>)
      : {};
  const bgIn =
    themeIn.background && typeof themeIn.background === "object" && !Array.isArray(themeIn.background)
      ? (themeIn.background as Record<string, unknown>)
      : {};
  const bannerIn =
    raw.banner && typeof raw.banner === "object" && !Array.isArray(raw.banner)
      ? (raw.banner as Record<string, unknown>)
      : {};

  let avatarOut: ProfileConfigV2["avatar"];
  if (typeof raw.avatar === "string") {
    const trimmed = raw.avatar.trim();
    avatarOut = { src: trimmed || null, fallback: "initials" };
  } else if (raw.avatar && typeof raw.avatar === "object" && !Array.isArray(raw.avatar)) {
    const avObj = raw.avatar as Record<string, unknown>;
    const trimmedSrc = typeof avObj.src === "string" ? avObj.src.trim() : null;
    avatarOut = {
      src: trimmedSrc || null,
      fallback: typeof avObj.fallback === "string" && avObj.fallback ? avObj.fallback : "initials",
      ...(typeof avObj.shape === "string" ? { shape: avObj.shape } : {}),
      ...(typeof avObj.useInAppHeader === "boolean" ? { useInAppHeader: avObj.useInAppHeader } : {}),
    };
  } else {
    avatarOut = { src: null, fallback: "initials" };
  }

  const usedIds = new Set<string>();
  const blocksIn = Array.isArray(raw.blocks) ? raw.blocks : defaultV2.blocks;
  if (Array.isArray(raw.blocks)) {
    for (const b of blocksIn) {
      if (b && typeof b === "object" && !Array.isArray(b)) {
        const bObj = b as Record<string, unknown>;
        if (typeof bObj.id === "string" && bObj.id.trim()) {
          usedIds.add(bObj.id.trim());
        }
      }
    }
  }

  const blocksOut: ProfileBlock[] = blocksIn.map((blk) => {
    if (!blk || typeof blk !== "object" || Array.isArray(blk)) {
      throw new Error("Each block in v1 profile must be an object");
    }
    const copy = clone(blk as Record<string, unknown>);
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
    return copy as unknown as ProfileBlock;
  });

  const migrated: ProfileConfigV2 = {
    schemaVersion: 2,
    theme: {
      accent: typeof themeIn.accent === "string" && themeIn.accent ? themeIn.accent : defaultV2.theme.accent,
      mode: typeof themeIn.mode === "string" && themeIn.mode ? themeIn.mode : "light",
      radius: typeof themeIn.radius === "string" && themeIn.radius ? themeIn.radius : defaultV2.theme.radius,
      font: typeof themeIn.font === "string" && themeIn.font ? themeIn.font : "sans",
      background: {
        type: typeof bgIn.type === "string" && bgIn.type ? bgIn.type : defaultV2.theme.background.type,
        value: typeof bgIn.value === "string" ? bgIn.value : defaultV2.theme.background.value,
        image: typeof bgIn.image === "string" ? bgIn.image : null,
        overlay: typeof bgIn.overlay === "number" ? bgIn.overlay : defaultV2.theme.background.overlay,
        blur: typeof bgIn.blur === "number" ? bgIn.blur : defaultV2.theme.background.blur,
      },
    },
    banner: {
      type: typeof bannerIn.type === "string" && bannerIn.type ? bannerIn.type : defaultV2.banner.type,
      src: typeof bannerIn.src === "string" ? bannerIn.src : null,
      position: typeof bannerIn.position === "string" && bannerIn.position ? bannerIn.position : "center 30%",
      ...(typeof bannerIn.mangaId === "string" ? { mangaId: bannerIn.mangaId } : {}),
      ...(typeof bannerIn.blur === "number" ? { blur: bannerIn.blur } : {}),
    },
    avatar: avatarOut,
    sidebar: Array.isArray(raw.sidebar) ? (clone(raw.sidebar) as string[]) : clone(defaultV2.sidebar),
    blocks: blocksOut,
  };

  if (raw.identity && typeof raw.identity === "object" && !Array.isArray(raw.identity)) {
    migrated.identity = clone(raw.identity as ProfileConfigV2["identity"]);
  }
  if (Array.isArray(raw.links)) {
    migrated.links = clone(raw.links as ProfileConfigV2["links"]);
  }
  if (raw.customization && typeof raw.customization === "object" && !Array.isArray(raw.customization)) {
    migrated.customization = clone(raw.customization as ProfileConfigV2["customization"]);
  }
  return migrated;
}

export function validateProfileV2(profileInput: unknown): profileInput is ProfileConfigV2 {
  if (!profileInput || typeof profileInput !== "object" || Array.isArray(profileInput)) {
    throw new Error("Profile payload must be an object");
  }
  const profile = profileInput as Record<string, unknown>;
  if (profile.schemaVersion !== 2) {
    throw new Error(`Invalid schemaVersion: expected 2, got ${String(profile.schemaVersion)}`);
  }
  const { theme, banner, avatar, sidebar, blocks } = profile as unknown as ProfileConfigV2;
  if (!theme || typeof theme !== "object") throw new Error("Missing theme object");
  if (typeof theme.accent !== "string" || !/^#[0-9a-fA-F]{6}$/.test(theme.accent)) {
    throw new Error(`Invalid theme.accent hex: ${String(theme.accent)}`);
  }
  if (!VALID_MODES.has(theme.mode)) throw new Error(`Invalid theme.mode: ${String(theme.mode)}`);
  if (!VALID_RADII.has(theme.radius)) throw new Error(`Invalid theme.radius: ${String(theme.radius)}`);
  if (!VALID_FONTS.has(theme.font)) throw new Error(`Invalid theme.font: ${String(theme.font)}`);

  const bg = theme.background;
  if (!bg || typeof bg !== "object") throw new Error("Missing theme.background");
  if (!VALID_BG_TYPES.has(bg.type)) throw new Error(`Invalid background.type: ${String(bg.type)}`);
  assertSafeCssBackgroundValue(bg.value, bg.type, "theme.background.value");
  if (!isSafeAssetOrHttpsUrl(bg.image)) throw new Error(`Unsafe background.image URL: ${String(bg.image)}`);
  if (typeof bg.overlay !== "number" || !Number.isFinite(bg.overlay) || bg.overlay < 0 || bg.overlay > 1) {
    throw new Error(`Invalid background.overlay (must be 0..1): ${String(bg.overlay)}`);
  }
  if (typeof bg.blur !== "number" || !Number.isFinite(bg.blur) || bg.blur < 0 || bg.blur > 24) {
    throw new Error(`Invalid background.blur (must be 0..24): ${String(bg.blur)}`);
  }

  if (!banner || typeof banner !== "object") throw new Error("Missing banner");
  if (!VALID_BANNER_TYPES.has(banner.type)) throw new Error(`Invalid banner.type: ${String(banner.type)}`);
  if (banner.src !== null && banner.src !== undefined) {
    if (banner.type === "cover-blur") {
      if (
        typeof banner.src !== "string" ||
        (!/^[a-zA-Z0-9_-]{1,80}$/.test(banner.src) && !isSafeAssetOrHttpsUrl(banner.src))
      ) {
        throw new Error(`Unsafe banner.src for cover-blur: ${String(banner.src)}`);
      }
      if (/^(javascript|vbscript|file|http):/i.test(banner.src.trim()) || banner.src.includes("..")) {
        throw new Error(`Unsafe banner.src for cover-blur: ${String(banner.src)}`);
      }
    } else if (!isSafeAssetOrHttpsUrl(banner.src)) {
      throw new Error(`Unsafe banner.src URL: ${String(banner.src)}`);
    }
  }
  if (!isSafeCssPosition(banner.position)) {
    throw new Error(`Invalid or unsafe banner.position: ${String(banner.position)}`);
  }
  if (banner.blur !== undefined && banner.blur !== null) {
    if (typeof banner.blur !== "number" || !Number.isFinite(banner.blur) || banner.blur < 0 || banner.blur > 24) {
      throw new Error(`Invalid banner.blur (must be 0..24): ${String(banner.blur)}`);
    }
  }

  if (!avatar || typeof avatar !== "object") throw new Error("Missing avatar object");
  if (!isSafeAssetOrHttpsUrl(avatar.src)) throw new Error(`Unsafe avatar.src URL: ${String(avatar.src)}`);
  if (avatar.fallback !== "initials") {
    throw new Error(`Invalid avatar.fallback: expected 'initials', got ${String(avatar.fallback)}`);
  }
  if (avatar.shape !== undefined && avatar.shape !== null && !["circle", "rounded"].includes(avatar.shape)) {
    throw new Error(`Invalid avatar.shape: ${String(avatar.shape)}`);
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
    for (const link of profile.links as Array<Record<string, unknown>>) {
      if (!link || typeof link !== "object") throw new Error("Invalid link entry");
      if (
        typeof link.label !== "string" ||
        !link.label.trim() ||
        link.label.length > 80 ||
        hasDangerousMarkup(link.label)
      ) {
        throw new Error(`Invalid or unsafe link label: ${String(link.label)}`);
      }
      if (!isSafeExternalLinkUrl(link.url)) {
        throw new Error(`Unsafe external link URL: ${String(link.url)}`);
      }
    }
  }

  if (profile.identity !== undefined && profile.identity !== null) {
    if (typeof profile.identity !== "object" || Array.isArray(profile.identity)) {
      throw new Error("profile.identity must be an object");
    }
    const idObj = profile.identity as Record<string, unknown>;
    for (const key of ["displayName", "handle", "status", "location", "gender", "birthday", "joinedAt"]) {
      const val = idObj[key];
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
    const { activeTheme, activeSnippets, activeLayout } = profile.customization as {
      activeTheme?: unknown;
      activeSnippets?: unknown;
      activeLayout?: unknown;
    };
    if (activeTheme !== undefined && activeTheme !== null && !isSafeCustomFilename(activeTheme, [".css"])) {
      throw new Error(`Unsafe customization.activeTheme filename: ${String(activeTheme)}`);
    }
    if (activeSnippets !== undefined && activeSnippets !== null) {
      if (!Array.isArray(activeSnippets) || activeSnippets.length > 30) {
        throw new Error("customization.activeSnippets must be an array of at most 30 entries");
      }
      for (const snip of activeSnippets) {
        if (!isSafeCustomFilename(snip, [".css"])) {
          throw new Error(`Unsafe customization.activeSnippets filename: ${String(snip)}`);
        }
      }
    }
    if (activeLayout !== undefined && activeLayout !== null && !isSafeCustomFilename(activeLayout, [".json"])) {
      throw new Error(`Unsafe customization.activeLayout filename: ${String(activeLayout)}`);
    }
  }

  if (!Array.isArray(blocks)) throw new Error("blocks must be an array");
  const seenIds = new Set<string>();
  let totalVisibleItems = 0;
  for (const blk of blocks as Array<Record<string, unknown>>) {
    if (!blk || typeof blk !== "object") throw new Error("Invalid block entry");
    if (typeof blk.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(blk.id)) {
      throw new Error(`Invalid block id: ${String(blk.id)}`);
    }
    if (seenIds.has(blk.id)) throw new Error(`Duplicate block id: ${blk.id}`);
    seenIds.add(blk.id);
    if (typeof blk.visible !== "boolean") throw new Error(`Block ${blk.id} missing boolean visible`);
    if (typeof blk.type !== "string" || !VALID_BLOCK_TYPES.has(blk.type)) {
      throw new Error(`Unsupported block type: ${String(blk.type)}`);
    }

    if (blk.type === "about") {
      if (typeof blk.title !== "string" || blk.title.length > 120 || hasDangerousMarkup(blk.title)) {
        throw new Error(`Invalid or unsafe about.title in block ${blk.id}`);
      }
      if (
        typeof blk.markdown !== "string" ||
        utf8ByteLength(blk.markdown) > MAX_ABOUT_MARKDOWN_BYTES ||
        hasDangerousMarkup(blk.markdown) ||
        hasUnsafeMarkdownScheme(blk.markdown)
      ) {
        throw new Error(`Invalid or unsafe about.markdown in block ${blk.id}`);
      }
    }
    if (blk.type === "callout") {
      if (
        blk.title !== undefined &&
        (typeof blk.title !== "string" || blk.title.length > 120 || hasDangerousMarkup(blk.title))
      ) {
        throw new Error(`Invalid or unsafe callout.title in block ${blk.id}`);
      }
      const md = blk.markdown ?? blk.body ?? "";
      if (
        typeof md !== "string" ||
        utf8ByteLength(md) > MAX_ABOUT_MARKDOWN_BYTES ||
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
      if (typeof blk.source !== "string" || !VALID_GRID_SOURCES.has(blk.source)) {
        throw new Error(`Invalid mangaGrid source: ${String(blk.source)}`);
      }
      if (typeof blk.limit !== "number" || !Number.isInteger(blk.limit) || blk.limit < 1 || blk.limit > 20) {
        throw new Error(`Invalid mangaGrid limit (1..20): ${String(blk.limit)}`);
      }
      if (typeof blk.columns !== "number" || !Number.isInteger(blk.columns) || blk.columns < 2 || blk.columns > 6) {
        throw new Error(`Invalid mangaGrid columns (2..6): ${String(blk.columns)}`);
      }
      if (blk.visible) totalVisibleItems += blk.limit;
    }
    if (blk.type === "stats") {
      if (!Array.isArray(blk.show) || blk.show.some((k) => typeof k !== "string" || !VALID_STATS_SHOW.has(k))) {
        throw new Error(`Invalid stats.show items: ${JSON.stringify(blk.show)}`);
      }
    }
    if (blk.type === "favorites") {
      if (!Array.isArray(blk.tabs) || blk.tabs.some((t) => typeof t !== "string" || !VALID_FAV_TABS.has(t))) {
        throw new Error(`Invalid favorites.tabs items: ${JSON.stringify(blk.tabs)}`);
      }
    }
    if (blk.type === "decorativeImage" && !isSafeAssetOrHttpsUrl(blk.src)) {
      throw new Error(`Unsafe decorativeImage.src URL: ${String(blk.src)}`);
    }
  }
  if (totalVisibleItems > MAX_VISIBLE_ITEMS) {
    throw new Error(`Total visible mangaGrid items (${totalVisibleItems}) exceeds ${MAX_VISIBLE_ITEMS}`);
  }
  return true;
}
