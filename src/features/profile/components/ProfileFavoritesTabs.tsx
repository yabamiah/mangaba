import { useRef, useState } from "react";
import { Heart, Plus, Trash2 } from "lucide-react";
import type { ProfileFavoritesByCategory } from "../../../lib/bindings";
import { resolveProfileAssetUrl } from "../sanitizer";

export type FavoriteCategoryKey = "manga" | "characters" | "authors" | "groups";

export interface ProfileFavoritesTabsProps {
  blockId: string;
  tabs: string[];
  favorites: ProfileFavoritesByCategory;
  isEditing?: boolean;
  onOpenManga?: (mangaId: string) => void;
  onAddFavorite?: (input: {
    category: FavoriteCategoryKey;
    targetId: string;
    name: string;
    subtitle?: string;
  }) => Promise<void>;
  onRemoveFavorite?: (id: string) => Promise<void>;
}

const TAB_LABELS: Record<FavoriteCategoryKey, string> = {
  manga: "Mangás",
  characters: "Personagens",
  authors: "Autores",
  groups: "Grupos de scan",
};

const VALID_KEYS: FavoriteCategoryKey[] = ["manga", "characters", "authors", "groups"];

export function ProfileFavoritesTabs({
  blockId,
  tabs,
  favorites,
  isEditing = false,
  onOpenManga,
  onAddFavorite,
  onRemoveFavorite,
}: ProfileFavoritesTabsProps) {
  const validTabs: FavoriteCategoryKey[] = (
    tabs.filter((t): t is FavoriteCategoryKey => VALID_KEYS.includes(t as FavoriteCategoryKey))
  );
  const activeTabList: FavoriteCategoryKey[] = validTabs.length > 0 ? validTabs : VALID_KEYS;

  const [selectedTab, setSelectedTab] = useState<FavoriteCategoryKey>(activeTabList[0] || "manga");
  const [newName, setNewName] = useState("");
  const [newSubtitle, setNewSubtitle] = useState("");
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const currentTab: FavoriteCategoryKey = activeTabList.includes(selectedTab)
    ? selectedTab
    : activeTabList[0] || "manga";

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = activeTabList.length;
    if (count === 0) return;

    if (e.key === "ArrowRight") {
      e.preventDefault();
      const nextIndex = (index + 1) % count;
      const nextTab = activeTabList[nextIndex]!;
      tabButtonRefs.current[nextIndex]?.focus();
      setSelectedTab(nextTab);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prevIndex = (index - 1 + count) % count;
      const prevTab = activeTabList[prevIndex]!;
      tabButtonRefs.current[prevIndex]?.focus();
      setSelectedTab(prevTab);
    } else if (e.key === "Home") {
      e.preventDefault();
      tabButtonRefs.current[0]?.focus();
      setSelectedTab(activeTabList[0]!);
    } else if (e.key === "End") {
      e.preventDefault();
      const lastIdx = count - 1;
      tabButtonRefs.current[lastIdx]?.focus();
      setSelectedTab(activeTabList[lastIdx]!);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSelectedTab(activeTabList[index]!);
    }
  };

  const handleCreateFavorite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddFavorite || !newName.trim()) return;
    await onAddFavorite({
      category: currentTab,
      targetId: `${currentTab}-${Date.now()}`,
      name: newName.trim(),
      subtitle: newSubtitle.trim() || undefined,
    });
    setNewName("");
    setNewSubtitle("");
  };

  return (
    <section
      id={blockId}
      aria-label="Favoritos"
      data-testid="profile-block-favorites"
      data-block-id={blockId}
      className="profile-card profile-glass-card glass p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider">
          <Heart className="h-4 w-4" style={{ color: "var(--profile-accent)" }} />
          <span>Favoritos</span>
        </h2>
      </div>

      <div
        role="tablist"
        aria-label="Categorias de favoritos"
        data-testid="profile-favorites-tablist"
        className="mb-4 flex flex-wrap gap-1.5 border-b pb-2"
        style={{ borderColor: "var(--profile-border)" }}
      >
        {activeTabList.map((tabKey, idx) => {
          const isSelected = tabKey === currentTab;
          const tabId = `${blockId}-tab-${tabKey}`;
          const panelId = `${blockId}-panel-${tabKey}`;
          const count = (favorites[tabKey] || []).length;
          return (
            <button
              key={tabKey}
              ref={(el) => {
                tabButtonRefs.current[idx] = el;
              }}
              id={tabId}
              role="tab"
              type="button"
              aria-selected={isSelected}
              aria-controls={panelId}
              tabIndex={isSelected ? 0 : -1}
              data-testid={`favorites-tab-${tabKey}`}
              onClick={() => setSelectedTab(tabKey)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold ${
                isSelected ? "shadow-sm" : "opacity-80"
              }`}
              style={{
                borderColor: isSelected ? "var(--profile-accent)" : "var(--profile-border)",
                backgroundColor: isSelected ? "var(--profile-highlight-bg)" : "transparent",
              }}
            >
              <span>{TAB_LABELS[tabKey]}</span>
              <span className="rounded-full px-1.5 py-0.5 text-[11px] opacity-80">({count})</span>
            </button>
          );
        })}
      </div>

      {activeTabList.map((tabKey) => {
        const isSelected = tabKey === currentTab;
        const tabId = `${blockId}-tab-${tabKey}`;
        const panelId = `${blockId}-panel-${tabKey}`;
        const tabItems = favorites[tabKey] || [];

        return (
          <div
            key={tabKey}
            id={panelId}
            role="tabpanel"
            aria-labelledby={tabId}
            hidden={!isSelected}
            data-testid={`favorites-panel-${tabKey}`}
            style={{ display: isSelected ? "block" : "none" }}
          >
            {tabItems.length === 0 ? (
              <div
                data-testid={`favorites-empty-${tabKey}`}
                className="rounded-lg border border-dashed p-4 text-center text-xs profile-text-muted"
                style={{ borderColor: "var(--profile-border)" }}
              >
                Nenhum item adicionado em {TAB_LABELS[tabKey].toLowerCase()}.
              </div>
            ) : (
              <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {tabItems.map((fav) => {
                  const imgSrc = resolveProfileAssetUrl(fav.imageUrl);
                  return (
                    <li
                      key={fav.id}
                      data-testid={`favorite-item-${fav.id}`}
                      className="flex items-center justify-between gap-2.5 rounded-lg border p-2.5"
                      style={{ borderColor: "var(--profile-border)" }}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        {imgSrc && (
                          <img
                            alt={fav.name}
                            className="h-10 w-10 shrink-0 rounded-md object-cover"
                            src={imgSrc}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          {tabKey === "manga" && onOpenManga ? (
                            <button
                              type="button"
                              onClick={() => onOpenManga(fav.targetId)}
                              className="truncate text-left text-xs font-bold hover:underline"
                            >
                              {fav.name}
                            </button>
                          ) : (
                            <div className="truncate text-xs font-bold">{fav.name}</div>
                          )}
                          {fav.subtitle && (
                            <div className="truncate text-[11px] profile-text-muted">
                              {fav.subtitle}
                            </div>
                          )}
                        </div>
                      </div>
                      {isEditing && onRemoveFavorite && (
                        <button
                          type="button"
                          aria-label={`Remover ${fav.name}`}
                          onClick={() => void onRemoveFavorite(fav.id)}
                          className="inline-flex items-center justify-center rounded-md border p-1.5 text-xs opacity-80 hover:opacity-100"
                          style={{ borderColor: "var(--profile-border)" }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {isEditing && onAddFavorite && isSelected && (
              <form onSubmit={(e) => void handleCreateFavorite(e)} className="mt-3 flex flex-wrap gap-2">
                <input
                  type="text"
                  placeholder={`Adicionar em ${TAB_LABELS[tabKey]}...`}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="min-w-[160px] flex-1 rounded-lg border bg-transparent px-2.5 py-1.5 text-xs"
                  style={{ borderColor: "var(--profile-border)" }}
                />
                <input
                  type="text"
                  placeholder="Subtítulo (opcional)"
                  value={newSubtitle}
                  onChange={(e) => setNewSubtitle(e.target.value)}
                  className="min-w-[130px] rounded-lg border bg-transparent px-2.5 py-1.5 text-xs"
                  style={{ borderColor: "var(--profile-border)" }}
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-bold"
                  style={{ borderColor: "var(--profile-accent)" }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Adicionar</span>
                </button>
              </form>
            )}
          </div>
        );
      })}
    </section>
  );
}
