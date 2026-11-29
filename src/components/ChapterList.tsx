import { useState } from "react";
import { Button } from "@pequiplan/ui";
import { Bookmark, CheckCheck, Circle, CircleDot, ExternalLink, FileText, Lock, MoreVertical } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Chapter } from "../lib/bindings";

import { localVolumeNumber } from "../lib/localVolume";

interface ChapterListProps {
  volumes?: boolean;
  chapters: Chapter[];
  onOpen: (chapter: Chapter) => void;
  onMarkRead: (chapterId: string) => void;
  onMarkUnread: (chapterId: string) => void;
  onMarkPreviousRead?: (chapterId: string) => void;
  onToggleBookmark?: (chapterId: string) => void;
}

export function ChapterList({
  chapters,
  volumes = false,
  onOpen,
  onMarkRead,
  onMarkUnread,
  onMarkPreviousRead,
  onToggleBookmark,
}: ChapterListProps) {
  const { t } = useTranslation();
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const grouped = chapters.reduce<Record<string, Chapter[]>>((acc, chapter) => {
    const key = volumes ? "Volumes" : chapter.volume ? t("chapters.volume", { volume: chapter.volume }) : t("chapters.no_volume");
    (acc[key] ??= []).push(chapter);
    return acc;
  }, {});

  return (
    <div className="mangaba-chapter-list">
      {Object.entries(grouped).map(([volume, items]) => (
        <section aria-label={volume} key={volume} className="mangaba-chapter-group">
          <h3 className="mangaba-section-label">{volume}</h3>
          {items.map((chapter) => {
            const locked = chapter.readable_at ? new Date(chapter.readable_at) > new Date() : false;
            const volumeLabel = "Volume " + localVolumeNumber(chapter.title);
            const chapterLabel = volumes ? volumeLabel : `${t("chapters.chapter", { chapter: chapter.chapter ?? "?" })}${chapter.title ? ` - ${chapter.title}` : ""}`;
            return (
              <div className={`mangaba-chapter-row ${chapter.read ? "is-read" : ""}`} key={chapter.id}>
                {chapter.read ? (
                  <Circle aria-hidden="true" className="h-3 w-3 text-muted-foreground" />
                ) : (
                  <CircleDot aria-hidden="true" className="h-3 w-3 text-primary" />
                )}
                <button
                  className="mangaba-chapter-main focus-ring"
                  disabled={locked}
                  onClick={() => onOpen(chapter)}
                  type="button"
                >
                  <span className="mangaba-chapter-num">
                    {chapter.bookmarked && (
                      <Bookmark
                        aria-label="Favorito"
                        className="inline-block mr-1.5 h-3.5 w-3.5 text-amber-500 fill-amber-500"
                      />
                    )}
                    {volumes ? volumeLabel : t("chapters.chapter_short", { chapter: chapter.chapter ?? "?" })}
                  </span>
                  <span className="mangaba-chapter-date">{!volumes && (chapter.scanlator_group ?? t("chapters.no_group")) + " · "}{t("chapters.pages", { count: chapter.pages ?? 0 })}</span>
                  <span className={`mangaba-status-pill ${chapter.read ? "is-muted" : "is-new"}`}>
                    {chapter.read ? t("common.read") : chapter.is_new ? t("common.new") : t("common.available")}
                  </span>
                </button>
                <div className="mangaba-chapter-actions">
                  <Button
                    aria-label={chapter.read ? t("chapters.mark_unread_label", { chapter: chapterLabel }) : t("chapters.mark_read_label", { chapter: chapterLabel })}
                    onClick={() => chapter.read ? onMarkUnread(chapter.id) : onMarkRead(chapter.id)}
                    size="sm"
                    variant={chapter.read ? "ghost" : "outline"}
                  >
                    {chapter.read ? t("common.unread") : t("common.read")}
                  </Button>
                  <Button
                    aria-label={locked ? t("chapters.unavailable_label", { chapter: chapterLabel }) : t("chapters.read_label", { chapter: chapterLabel })}
                    disabled={locked}
                    onClick={() => onOpen(chapter)}
                    size="sm"
                  >
                    {locked ? <Lock className="h-4 w-4" /> : chapter.external_url ? <ExternalLink className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                    {locked ? t("common.unavailable") : chapter.external_url ? t("common.external") : t("common.read_manga")}
                  </Button>
                  {(onMarkPreviousRead || onToggleBookmark) && (
                    <div className="relative">
                      <Button
                        aria-label="Mais ações"
                        onClick={() => setOpenMenuId(openMenuId === chapter.id ? null : chapter.id)}
                        size="sm"
                        variant="ghost"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                      {openMenuId === chapter.id && (
                        <div
                          className="absolute right-0 top-full z-30 mt-1 w-56 rounded-lg border border-border bg-card p-1 shadow-lg"
                          onMouseLeave={() => setOpenMenuId(null)}
                        >
                          {onToggleBookmark && (
                            <button
                              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-muted"
                              onClick={() => {
                                setOpenMenuId(null);
                                onToggleBookmark(chapter.id);
                              }}
                              type="button"
                            >
                              <Bookmark className={`h-3.5 w-3.5 ${chapter.bookmarked ? "fill-amber-500 text-amber-500" : ""}`} />
                              {chapter.bookmarked ? "Remover favorito" : volumes ? "Favoritar volume" : "Favoritar capítulo"}
                            </button>
                          )}
                          {onMarkPreviousRead && (
                            <button
                              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-muted"
                              onClick={() => {
                                setOpenMenuId(null);
                                onMarkPreviousRead(chapter.id);
                              }}
                              type="button"
                            >
                              <CheckCheck className="h-3.5 w-3.5" />
                              Marcar anteriores como lidos
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
