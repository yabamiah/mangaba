import { Fragment, useState } from "react";
import { ProfileAppearance } from "./ProfileAppearance";
import { AddBlock, BioEditor, ProfileBlockEditor } from "./ProfileBlockEditor";
import { Edit3, ExternalLink } from "lucide-react";
import type {
  CustomFilesCatalog,
  ProfileBlock,
  ProfileConfigV2,
  ProfileMangaCard,
  ProfileShowcaseData,
} from "../../../lib/bindings";
import { api } from "../../../lib/api";
import type { EffectiveProfileContrastState } from "../contrast";
import type { NormalizedDeclarativeLayout, NormalizedSlotItem } from "../customLayout";
import { MAX_VISIBLE_ITEMS } from "../schema";
import { resolveProfileAssetUrl } from "../sanitizer";
import { ProfileBanner } from "./ProfileBanner";
import { ProfileBlockRenderer } from "./ProfileBlockRenderer";
import { ProfileEditPanel } from "./ProfileEditPanel";
import type { FavoriteCategoryKey } from "./ProfileFavoritesTabs";
import { ProfileSidebar } from "./ProfileSidebar";
import { ProfileSourceChip } from "./ProfileSourceChip";

export interface ProfileViewProps {
  profile: ProfileConfigV2;
  showcase: ProfileShowcaseData;
  contrastState: EffectiveProfileContrastState;
  catalog: CustomFilesCatalog;
  activeThemeCss: string;
  activeSnippetsCss: string;
  activeLayout: NormalizedDeclarativeLayout | null;
  isEditing: boolean;
  dirty: boolean;
  isSyncing: boolean;
  onStartEditing: () => void;
  onChangeDraft: (next: ProfileConfigV2) => void;
  onApplyEdit: () => Promise<void>;
  onCancelEdit: () => void;
  onRestoreDefault: () => Promise<void>;
  onExportJson: () => Promise<string>;
  onImportJson: (rawJson: string) => Promise<void>;
  onReloadCatalog: () => Promise<CustomFilesCatalog>;
  onAutoFixContrast: () => void;
  onSyncMangaDex: () => void;
  onOpenManga: (mangaId: string) => void;
  onSearchManga: () => void;
  onOpenSettings: () => void;
  onAddFavorite: (input: {
    category: FavoriteCategoryKey;
    targetId: string;
    name: string;
    subtitle?: string;
  }) => Promise<void>;
  onRemoveFavorite: (id: string) => Promise<void>;
}

export function ProfileView({
  profile,
  showcase,
  contrastState,
  catalog,
  activeThemeCss,
  activeSnippetsCss,
  activeLayout,
  isEditing,
  dirty,
  isSyncing,
  onStartEditing,
  onChangeDraft,
  onApplyEdit,
  onCancelEdit,
  onRestoreDefault,
  onExportJson,
  onImportJson,
  onReloadCatalog,
  onAutoFixContrast,
  onSyncMangaDex,
  onOpenManga,
  onSearchManga,
  onOpenSettings,
  onAddFavorite,
  onRemoveFavorite,
}: ProfileViewProps) {
  const allManga: ProfileMangaCard[] = Object.values(showcase.mangaByStatus || {})
    .flat()
    .filter((m): m is ProfileMangaCard => Boolean(m));

  const seenMangaIds = new Set<string>();
  const uniqueManga: ProfileMangaCard[] = [];
  for (const m of allManga) {
    if (!seenMangaIds.has(m.id)) {
      seenMangaIds.add(m.id);
      uniqueManga.push(m);
    }
  }

  const [appearance, setAppearance] = useState(false);
  const edit = isEditing ? onChangeDraft : undefined;
  const editBanner = edit
    ? (banner: ProfileConfigV2["banner"]) => edit({ ...profile, banner })
    : undefined;
  const updateBlocks = (blocks: ProfileBlock[]) => onChangeDraft({ ...profile, blocks });
  const insert = (i: number, b: ProfileBlock) =>
    updateBlocks([...profile.blocks.slice(0, i), b, ...profile.blocks.slice(i)]);
  const reorder = (from: number, to: number) => {
    if (from < 0 || to < 0 || to >= profile.blocks.length || from === to) return;
    const blocks = [...profile.blocks];
    const [moved] = blocks.splice(from, 1);
    blocks.splice(to, 0, moved);
    updateBlocks(blocks);
  };
  const editableBlock = (block: ProfileBlock, child: React.ReactNode) => {
    const i = profile.blocks.findIndex((b) => b.id === block.id);
    return (
      <Fragment key={block.id}>
        <AddBlock add={(b) => insert(i, b)} />
        <ProfileBlockEditor
          block={block}
          index={i}
          count={profile.blocks.length}
          change={(next) => updateBlocks(profile.blocks.map((b) => (b.id === block.id ? next : b)))}
          remove={() => updateBlocks(profile.blocks.filter((b) => b.id !== block.id))}
          move={(by) => reorder(i, i + by)}
          drop={(id) =>
            reorder(
              profile.blocks.findIndex((b) => b.id === id),
              i
            )
          }
        >
          {child}
        </ProfileBlockEditor>
      </Fragment>
    );
  };
  const bg = profile.theme.background;
  const resolvedBgImage = bg.type === "image" ? resolveProfileAssetUrl(bg.image) : null;
  const bgBlur = Math.max(0, Math.min(24, Number(bg.blur) || 0));

  const handleBannerPositionChange = (nextPosition: string) => {
    onChangeDraft({
      ...profile,
      banner: {
        ...profile.banner,
        position: nextPosition,
      },
    });
  };

  // Track cumulative visible mangaGrid items so total never exceeds 60
  let remainingBudget = MAX_VISIBLE_ITEMS;
  const consumeBudgetForBlock = (blk: ProfileBlock): number => {
    if (!blk.visible || blk.type !== "mangaGrid") return remainingBudget;
    const allowed = Math.max(0, Math.min(20, remainingBudget, blk.limit));
    remainingBudget = Math.max(0, remainingBudget - allowed);
    return allowed;
  };

  const blocksById = new Map<string, ProfileBlock>();
  for (const blk of profile.blocks) {
    blocksById.set(blk.id, blk);
  }

  const rawHandle = profile.identity?.handle?.trim() || showcase.username || "mangaba";
  const handle = rawHandle.startsWith("@") ? rawHandle : `@${rawHandle}`;

  function renderBlock(block: ProfileBlock, key = block.id, fromProfile = true) {
    if (!isEditing && !block.visible) return null;
    const editable = isEditing && fromProfile;
    const update = (next: ProfileBlock) =>
      updateBlocks(profile.blocks.map((item) => (item.id === block.id ? next : item)));
    const child = (
      <ProfileBlockRenderer
        key={key}
        block={block}
        showcase={showcase}
        remainingGridBudget={consumeBudgetForBlock(block)}
        isEditing={isEditing}
        bioEditor={
          editable && block.type === "about" ? (
            <BioEditor
              text={block.markdown}
              change={(markdown) => update({ ...block, markdown })}
            />
          ) : undefined
        }
        onOpenManga={onOpenManga}
        onSearchManga={onSearchManga}
        onAddFavorite={onAddFavorite}
        onRemoveFavorite={onRemoveFavorite}
      />
    );
    return editable ? editableBlock(block, child) : child;
  }
  const renderSlotItem = (slot: NormalizedSlotItem) => {
    if (slot.kind === "widget") {
      if (slot.widget === "banner") {
        return (
          <ProfileBanner
            key={slot.id}
            edit={editBanner}
            banner={profile.banner}
            accent={profile.theme.accent}
            allManga={uniqueManga}
            isEditing={isEditing}
            onChangePosition={handleBannerPositionChange}
          />
        );
      }
      return (
        <ProfileSidebar
          key={slot.id}
          profile={profile}
          showcase={showcase}
          edit={edit}
          onlyWidget={slot.widget}
          headerOverride={slot.header}
        />
      );
    }

    if (slot.kind === "blockRef") {
      const targetBlock = blocksById.get(slot.blockId);
      return targetBlock ? renderBlock(targetBlock, slot.id) : null;
    }
    if (slot.kind === "block") return renderBlock(slot.block, slot.id, false);
    return null;
  };

  const renderDeclarativeLayout = (layout: NormalizedDeclarativeLayout) => {
    const gridTemplateCols = layout.columns.map((c) => c.width).join(" ");
    const contentGrid = (
      <div
        data-testid="profile-custom-layout"
        data-layout-id={layout.id}
        data-columns={layout.columns.length}
        className="profile-3col-grid profile-custom-grid"
        style={{
          gridTemplateColumns: gridTemplateCols,
        }}
      >
        {layout.columns.map((col, colIdx) => {
          const colSlots = layout.slotsByColumn[col.id] || [];
          return (
            <div
              key={col.id}
              data-testid={`profile-layout-column-${col.id}`}
              className={`flex min-w-0 flex-col gap-3.5 ${
                col.surface === "tinted" || colIdx === 0 ? "miel-sidebar-col rounded-lg p-2" : ""
              }`}
            >
              {colSlots.map((slot) => renderSlotItem(slot))}
            </div>
          );
        })}
      </div>
    );

    if (!layout.chrome || !layout.chrome.enabled) {
      return contentGrid;
    }

    return (
      <div
        data-testid="profile-window-chrome"
        className="profile-window-frame miel-window-frame profile-card profile-glass-card glass"
      >
        {/* Retro Window Titlebar */}
        <div
          data-testid="profile-window-titlebar"
          className="profile-window-titlebar miel-titlebar"
        >
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full bg-red-400" />
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full bg-amber-400"
            />
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-400"
            />
            <span className="ml-1 font-extrabold">{layout.chrome.title}</span>
          </div>
          <span className="font-mono text-[11px] opacity-75">[_] [□] [×]</span>
        </div>

        {/* Retro Window Toolbar */}
        {layout.chrome.toolbarLinks.length > 0 && (
          <div data-testid="profile-window-toolbar" className="profile-window-toolbar miel-toolbar">
            <div className="flex flex-wrap items-center gap-2">
              {layout.chrome.toolbarLinks.map((lnk, idx) => (
                <button
                  key={`${lnk.label}-${idx}`}
                  type="button"
                  data-testid={`profile-toolbar-link-${idx}`}
                  onClick={() => {
                    if (lnk.targetBlockId) {
                      const el = document.getElementById(lnk.targetBlockId);
                      el?.scrollIntoView({ behavior: "instant", block: "start" });
                    } else if (lnk.externalUrl) {
                      void api.openExternalUrl(lnk.externalUrl).catch(() => {});
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-bold hover:underline"
                  style={{ borderColor: "var(--profile-border)" }}
                >
                  <span>{lnk.label}</span>
                  {lnk.externalUrl && <ExternalLink className="h-3 w-3" />}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Retro Window Address Bar */}
        <div
          data-testid="profile-window-addressbar"
          className="profile-window-addressbar miel-addressbar"
        >
          <div className="flex items-center gap-2 truncate font-mono text-xs">
            <span className="font-bold">{layout.chrome.addressPrefix}</span>
            <span>
              /mangaba/perfil
              {layout.chrome.showHandleInAddress ? `/${handle.replace(/^@/, "")}` : ""}
            </span>
          </div>
          <span className="text-[11px] font-semibold">Schema v2</span>
        </div>

        {contentGrid}
      </div>
    );
  };

  const renderDefaultTwoColumnLayout = () => (
    <div data-testid="profile-default-layout" className="space-y-4">
      <ProfileBanner
        edit={editBanner}
        banner={profile.banner}
        accent={profile.theme.accent}
        allManga={uniqueManga}
        isEditing={isEditing}
        onChangePosition={handleBannerPositionChange}
      />

      <div className="profile-two-col-layout">
        <ProfileSidebar edit={edit} profile={profile} showcase={showcase} />

        <div data-testid="profile-blocks-column" className="profile-main-container">
          {profile.blocks.map((block) => renderBlock(block))}
          {isEditing && profile.blocks.length === 0 && (
            <p>Seu perfil ainda não tem blocos. Adicione o primeiro abaixo.</p>
          )}
          {isEditing && <AddBlock add={(b) => insert(profile.blocks.length, b)} />}
        </div>
      </div>
    </div>
  );

  const combinedCustomCss = [activeThemeCss, activeSnippetsCss].filter(Boolean).join("\n\n");

  const radiusPx =
    profile.theme.radius === "sm" ? "6px" : profile.theme.radius === "md" ? "12px" : "18px";
  const fontStack =
    profile.theme.font === "serif"
      ? 'var(--font-serif, Georgia, "Times New Roman", serif)'
      : "var(--font-sans, system-ui, -apple-system, sans-serif)";

  const rootStyle: React.CSSProperties & Record<string, string> = {
    backgroundColor: contrastState.effectiveRootBgHex,
    backgroundImage: "none",
    color: contrastState.effectiveTextColor,
    "--profile-bg": contrastState.effectiveRootBgHex,
    "--profile-surface": contrastState.effectiveCardSurfaceCss,
    "--profile-text": contrastState.effectiveTextColor,
    "--profile-text-muted": contrastState.effectiveMutedTextColor,
    "--profile-border": contrastState.effectiveBorderColor,
    "--profile-accent": profile.theme.accent,
    "--profile-radius": radiusPx,
    "--profile-font": fontStack,
  };

  return (
    <div
      ref={(el) => {
        if (!el) return;
        el.style.setProperty("--profile-bg", contrastState.effectiveRootBgHex);
        el.style.setProperty("--profile-surface", contrastState.effectiveCardSurfaceCss);
        el.style.setProperty("--profile-text", contrastState.effectiveTextColor);
        el.style.setProperty("--profile-text-muted", contrastState.effectiveMutedTextColor);
        el.style.setProperty("--profile-border", contrastState.effectiveBorderColor);
        el.style.setProperty("--profile-accent", profile.theme.accent);
        el.style.setProperty("--profile-radius", radiusPx);
        el.style.setProperty("--profile-font", fontStack);
      }}
      data-testid="profile-root"
      data-page="profile"
      data-theme-mode={profile.theme.mode}
      data-effective-mode={contrastState.isEffectiveDark ? "dark" : "light"}
      data-radius={profile.theme.radius}
      data-font={profile.theme.font}
      data-accent={profile.theme.accent}
      className={`mangaba-profile-root ${contrastState.isEffectiveDark ? "dark" : "light"}`}
      style={rootStyle}
    >
      {/* Scoped Custom CSS Theme & Snippets */}
      {combinedCustomCss && (
        <style data-testid="profile-scoped-custom-css">
          {combinedCustomCss.replace(
            /\.mangaba-profile-root[^{]*\{[^}]*display\s*:\s*none[^}]*\}/gi,
            ""
          )}
        </style>
      )}

      {/* Sibling Visual Background Layer (never ancestor of cards, preserving wcag.mjs measureElementContrast) */}
      {(resolvedBgImage || bg.type === "gradient") && (
        <div
          aria-hidden="true"
          data-testid="profile-bg-layer"
          className="profile-bg-visual-layer"
          style={{
            backgroundImage: resolvedBgImage
              ? `url("${resolvedBgImage}")`
              : bg.type === "gradient"
                ? bg.value
                : undefined,
            filter: bg.type === "image" && bgBlur > 0 ? `blur(${bgBlur}px)` : undefined,
          }}
        />
      )}

      {/* Sibling Overlay Layer */}
      <div
        aria-hidden="true"
        data-testid="profile-bg-overlay"
        className="profile-bg-overlay-layer"
        style={{
          backgroundColor: contrastState.overlayRgbaCss,
        }}
      />

      {/* Foreground Content Layer */}
      <div className="profile-content-layer">
        {/* Top Action Bar */}
        {!isEditing && (
          <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-extrabold uppercase tracking-widest opacity-80">
                Perfil Pessoal
              </span>
            </div>

            <button
              type="button"
              data-testid="profile-edit-button"
              aria-label="Editar perfil"
              onClick={() => {
                setAppearance(false);
                onStartEditing();
              }}
              className="profile-card profile-glass-card glass inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold"
            >
              <Edit3 className="h-3.5 w-3.5" style={{ color: "var(--profile-accent)" }} />
              <span>Editar perfil</span>
            </button>
          </header>
        )}

        {/* Edit Panel with Live Preview behind/below */}
        {isEditing && (
          <ProfileEditPanel
            draftProfile={profile}
            contrastState={contrastState}
            catalog={catalog}
            dirty={dirty}
            appearance={appearance}
            toggleAppearance={() => setAppearance(!appearance)}
            onChangeDraft={onChangeDraft}
            onApply={onApplyEdit}
            onCancel={onCancelEdit}
            onRestoreDefault={onRestoreDefault}
            onExportJson={onExportJson}
            onImportJson={onImportJson}
            onReloadCatalog={onReloadCatalog}
            onAutoFixContrast={onAutoFixContrast}
          />
        )}

        {/* Active Declarative Multi-Column Layout OR Default 2-Column Layout */}
        <div
          className={isEditing ? "pe-workspace" + (appearance ? " pe-with-appearance" : "") : ""}
        >
          <div className={isEditing ? "pe-preview" : ""}>
            {activeLayout ? renderDeclarativeLayout(activeLayout) : renderDefaultTwoColumnLayout()}
            {activeLayout && isEditing && (
              <section className="pe-fields">
                <h2>Blocos fora do layout local</h2>
                {profile.blocks
                  .filter(
                    (b) =>
                      !Object.values(activeLayout.slotsByColumn)
                        .flat()
                        .some((s) => s.kind === "blockRef" && s.blockId === b.id)
                  )
                  .map((b) => renderBlock(b))}
                <AddBlock add={(b) => insert(profile.blocks.length, b)} />
              </section>
            )}
            <ProfileSourceChip
              syncState={showcase.syncState}
              username={showcase.username}
              isSyncing={isSyncing}
              onSyncMangaDex={onSyncMangaDex}
              onOpenSettings={onOpenSettings}
            />
          </div>
          {isEditing && appearance && (
            <ProfileAppearance
              theme={profile.theme}
              change={(theme) => onChangeDraft({ ...profile, theme })}
              close={() => {
                setAppearance(false);
                document.getElementById("profile-appearance-button")?.focus();
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
