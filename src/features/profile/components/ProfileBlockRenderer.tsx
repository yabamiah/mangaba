import { BookOpen, Heart, Info, Search, Sparkles } from "lucide-react";
import type { ProfileBlock, ProfileMangaCard, ProfileShowcaseData } from "../../../lib/bindings";
import { MAX_VISIBLE_ITEMS } from "../schema";
import { SafeMarkdown, resolveProfileAssetUrl } from "../sanitizer";
import { LazyCoverImage } from "./LazyCoverImage";
import { ProfileFavoritesTabs, type FavoriteCategoryKey } from "./ProfileFavoritesTabs";
import { ProfileStatsCard } from "./ProfileStatsCard";

export interface ProfileBlockRendererProps {
  block: ProfileBlock;
  showcase: ProfileShowcaseData;
  remainingGridBudget?: number;
  isEditing?: boolean;
  bioEditor?: React.ReactNode;
  onOpenManga: (mangaId: string) => void;
  onSearchManga: () => void;
  onAddFavorite?: (input: {
    category: FavoriteCategoryKey;
    targetId: string;
    name: string;
    subtitle?: string;
  }) => Promise<void>;
  onRemoveFavorite?: (id: string) => Promise<void>;
}

export function ProfileBlockRenderer({
  block,
  showcase,
  remainingGridBudget = MAX_VISIBLE_ITEMS,
  isEditing = false,
  bioEditor,
  onOpenManga,
  onSearchManga,
  onAddFavorite,
  onRemoveFavorite,
}: ProfileBlockRendererProps) {
  if (!block.visible) return null;

  switch (block.type) {
    case "about": {
      return (
        <section
          id={block.id}
          aria-label={block.title || "Sobre"}
          data-testid={`profile-block-${block.id}`}
          data-block-type="about"
          data-block-id={block.id}
          className="profile-card profile-glass-card glass p-4"
        >
          <div className="profile-boxed-header miel-section-header mb-2.5">
            <h2 className="text-sm font-extrabold">{block.title || "Bem-vindo"}</h2>
          </div>
          {bioEditor}
          <SafeMarkdown markdown={block.markdown} isBio={true} />
        </section>
      );
    }

    case "mangaGrid": {
      const clampedCols = Math.max(2, Math.min(6, Number(block.columns) || 5));
      const clampedLimit = Math.max(
        1,
        Math.min(20, remainingGridBudget, Number(block.limit) || 10),
      );
      const sourceList: ProfileMangaCard[] =
        showcase.mangaByStatus[block.source] ||
        (block.source === "recentCompleted" ? showcase.mangaByStatus.completed : []) ||
        [];
      const visibleItems = sourceList.slice(0, clampedLimit);
      const isReadingEmpty = block.source === "reading" && visibleItems.length === 0;

      return (
        <section
          id={block.id}
          aria-label={block.title || "Mangás"}
          data-testid={`profile-block-${block.id}`}
          data-block-type="mangaGrid"
          data-block-id={block.id}
          data-grid-source={block.source}
          data-grid-columns={clampedCols}
          className="profile-card profile-glass-card glass p-4"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider">
              <BookOpen className="h-4 w-4" style={{ color: "var(--profile-accent)" }} />
              <span>{block.title}</span>
            </h2>
            <span className="text-xs font-semibold profile-text-muted">
              {visibleItems.length} {visibleItems.length === 1 ? "obra" : "obras"}
            </span>
          </div>

          {visibleItems.length === 0 ? (
            <div
              data-testid={`manga-grid-empty-${block.id}`}
              className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-6 text-center"
              style={{ borderColor: "var(--profile-border)" }}
            >
              <p className="text-sm font-semibold">
                {isReadingEmpty
                  ? "Nada em andamento. Procure um mangá para começar"
                  : "Nenhum mangá nesta seção ainda."}
              </p>
              <button
                type="button"
                data-testid={`manga-grid-empty-cta-${block.id}`}
                onClick={onSearchManga}
                className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-bold"
                style={{
                  borderColor: "var(--profile-accent)",
                  backgroundColor: "var(--profile-highlight-bg)",
                }}
              >
                <Search className="h-3.5 w-3.5" />
                <span>Explorar mangás</span>
              </button>
            </div>
          ) : (
            <div
              data-testid={`manga-grid-items-${block.id}`}
              className="profile-manga-grid"
              style={{
                gridTemplateColumns: `repeat(${clampedCols}, minmax(0, 1fr))`,
              }}
            >
              {visibleItems.map((manga) => (
                <button
                  key={manga.id}
                  type="button"
                  data-testid={`profile-manga-card-${manga.id}`}
                  data-manga-id={manga.id}
                  onClick={() => onOpenManga(manga.id)}
                  className="profile-manga-card-btn"
                >
                  <LazyCoverImage src={manga.coverUrl} alt={manga.title} />
                  <div className="flex w-full flex-col gap-0.5 p-2">
                    <span className="line-clamp-2 text-xs font-bold leading-snug">
                      {manga.title}
                    </span>
                    {typeof manga.userScore === "number" && (
                      <span className="text-[11px] font-semibold profile-text-muted">
                        ★ {manga.userScore.toFixed(1)}
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      );
    }

    case "stats": {
      return (
        <ProfileStatsCard
          blockId={block.id}
          show={block.show}
          showcase={showcase}
          onOpenManga={onOpenManga}
        />
      );
    }

    case "favorites": {
      return (
        <ProfileFavoritesTabs
          blockId={block.id}
          tabs={block.tabs}
          favorites={showcase.favorites}
          isEditing={isEditing}
          onOpenManga={onOpenManga}
          onAddFavorite={onAddFavorite}
          onRemoveFavorite={onRemoveFavorite}
        />
      );
    }

    case "callout": {
      const mdContent = block.markdown ?? block.body ?? "";
      return (
        <section
          id={block.id}
          aria-label={block.title || "Nota"}
          data-testid={`profile-block-${block.id}`}
          data-block-type="callout"
          data-block-id={block.id}
          className="profile-card profile-glass-card profile-callout-card glass p-3.5"
        >
          {block.title && (
            <div className="profile-boxed-header miel-section-header mb-2">
              <span className="flex items-center gap-1.5">
                {block.icon === "heart" ? (
                  <Heart className="h-3.5 w-3.5" style={{ color: "var(--profile-accent)" }} />
                ) : (
                  <Info className="h-3.5 w-3.5" style={{ color: "var(--profile-accent)" }} />
                )}
                <span>{block.title}</span>
              </span>
            </div>
          )}
          <SafeMarkdown markdown={mdContent} isBio={false} />
        </section>
      );
    }

    case "highlightList": {
      const items =
        block.items && block.items.length > 0
          ? block.items
          : (showcase.favorites.manga || []).slice(0, 4).map((f) => ({
              tag: "FAV",
              label: f.name,
              detail: f.subtitle || undefined,
            }));

      return (
        <section
          id={block.id}
          aria-label={block.title || "Destaques"}
          data-testid={`profile-block-${block.id}`}
          data-block-type="highlightList"
          data-block-id={block.id}
          className="profile-card profile-glass-card glass p-3.5"
        >
          <div className="profile-boxed-header miel-section-header mb-2.5">
            <span className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" style={{ color: "var(--profile-accent)" }} />
              <span>{block.title || "DESTAQUES"}</span>
            </span>
          </div>
          {items.length === 0 ? (
            <p className="text-xs profile-text-muted">Sem destaques configurados.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {items.map((item, idx) => (
                <li
                  key={`${item.label}-${idx}`}
                  className="flex flex-col gap-0.5 rounded-md border p-2"
                  style={{ borderColor: "var(--profile-border)" }}
                >
                  <div className="flex items-center gap-1.5">
                    {item.tag && (
                      <span className="profile-highlight-pill miel-highlight text-[10px]">
                        {item.tag}
                      </span>
                    )}
                    <span className="font-bold">{item.label}</span>
                  </div>
                  {item.detail && (
                    <span className="text-[11px] profile-text-muted">{item.detail}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      );
    }

    case "decorativeImage": {
      const safeSrc = resolveProfileAssetUrl(block.src);
      if (!safeSrc) return null;
      return (
        <section
          id={block.id}
          data-testid={`profile-block-${block.id}`}
          data-block-type="decorativeImage"
          data-block-id={block.id}
          className="profile-card profile-glass-card glass overflow-hidden p-2"
        >
          <img
            alt={block.alt || "Ilustração decorativa do perfil"}
            className="max-h-52 w-full rounded-lg object-cover"
            src={safeSrc}
          />
        </section>
      );
    }

    case "divider": {
      return (
        <hr
          id={block.id}
          data-testid={`profile-block-${block.id}`}
          data-block-type="divider"
          className="my-2 border-t"
          style={{ borderColor: "var(--profile-border)" }}
        />
      );
    }

    default:
      return null;
  }
}
