import { BarChart3, Clock, Star } from "lucide-react";
import type { ProfileShowcaseData } from "../../../lib/bindings";

export interface ProfileStatsCardProps {
  blockId: string;
  show: string[];
  showcase: ProfileShowcaseData;
  onOpenManga: (mangaId: string) => void;
}

const STATUS_META: Array<{
  key: keyof ProfileShowcaseData["statusCounts"];
  label: string;
  dotColor: string;
}> = [
  { key: "reading", label: "Lendo", dotColor: "#22c55e" },
  { key: "completed", label: "Completos", dotColor: "#3b82f6" },
  { key: "on_hold", label: "Pausados", dotColor: "#eab308" },
  { key: "dropped", label: "Dropados", dotColor: "#ef4444" },
  { key: "plan_to_read", label: "Planejados", dotColor: "#a855f7" },
  { key: "re_reading", label: "Relendo", dotColor: "#14b8a6" },
];

export function ProfileStatsCard({
  blockId,
  show,
  showcase,
  onOpenManga,
}: ProfileStatsCardProps) {
  const showSet = new Set(show);
  const hasMeanScore =
    showSet.has("meanScore") &&
    typeof showcase.meanScore === "number" &&
    Number.isFinite(showcase.meanScore);

  const formattedDays = Number(showcase.days || 0).toFixed(1);

  return (
    <section
      id={blockId}
      aria-label="Estatísticas de leitura"
      data-testid="profile-block-stats"
      data-block-id={blockId}
      className="profile-card profile-glass-card glass p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider">
          <BarChart3 className="h-4 w-4" style={{ color: "var(--profile-accent)" }} />
          <span>Estatísticas de leitura</span>
        </h2>
        {showSet.has("totalEntries") && (
          <span
            data-testid="stats-total-entries"
            className="rounded-full border px-2.5 py-0.5 text-xs font-bold"
            style={{ borderColor: "var(--profile-border)" }}
          >
            Total: {showcase.totalEntries}
          </span>
        )}
      </div>

      {showSet.has("statusCounts") && (
        <div data-testid="stats-status-counts" className="profile-status-counts-grid mb-4">
          {STATUS_META.map(({ key, label, dotColor }) => (
            <div
              key={key}
              data-testid={`stats-status-${key}`}
              className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
              style={{ borderColor: "var(--profile-border)" }}
            >
              <span className="flex items-center gap-1.5 font-medium">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: dotColor }}
                />
                <span>{label}</span>
              </span>
              <span className="text-sm font-extrabold">{showcase.statusCounts[key] ?? 0}</span>
            </div>
          ))}
        </div>
      )}

      <div className="profile-metrics-grid mb-4">
        {showSet.has("chapters") && (
          <div
            data-testid="stats-chapters"
            className="rounded-lg border p-2.5"
            style={{ borderColor: "var(--profile-border)" }}
          >
            <div className="text-[11px] font-semibold uppercase profile-text-muted">Capítulos lidos</div>
            <div className="mt-0.5 text-lg font-extrabold">{showcase.chapters}</div>
          </div>
        )}

        {showSet.has("volumes") && (
          <div
            data-testid="stats-volumes"
            className="rounded-lg border p-2.5"
            style={{ borderColor: "var(--profile-border)" }}
          >
            <div className="text-[11px] font-semibold uppercase profile-text-muted">Volumes lidos</div>
            <div className="mt-0.5 text-lg font-extrabold">{showcase.volumes}</div>
          </div>
        )}

        {showSet.has("days") && (
          <div
            data-testid="stats-days"
            className="rounded-lg border p-2.5"
            style={{ borderColor: "var(--profile-border)" }}
          >
            <div className="text-[11px] font-semibold uppercase profile-text-muted">
              Dias ({showcase.isEstimated ? "est." : "real"})
            </div>
            <div className="mt-0.5 text-lg font-extrabold">{formattedDays}d</div>
          </div>
        )}

        {hasMeanScore && (
          <div
            data-testid="stats-mean-score"
            className="rounded-lg border p-2.5"
            style={{ borderColor: "var(--profile-border)" }}
          >
            <div className="flex items-center gap-1 text-[11px] font-semibold uppercase profile-text-muted">
              <Star className="h-3 w-3" style={{ color: "var(--profile-accent)" }} />
              <span>Nota média</span>
            </div>
            <div className="mt-0.5 text-lg font-extrabold">{showcase.meanScore?.toFixed(1)}</div>
          </div>
        )}

        {showSet.has("reread") && (
          <div
            data-testid="stats-reread"
            className="rounded-lg border p-2.5"
            style={{ borderColor: "var(--profile-border)" }}
          >
            <div className="text-[11px] font-semibold uppercase profile-text-muted">Releituras</div>
            <div className="mt-0.5 text-lg font-extrabold">{showcase.reread}</div>
          </div>
        )}
      </div>

      {showSet.has("recentUpdates") && (
        <div data-testid="stats-recent-updates">
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider">
            <Clock className="h-3.5 w-3.5" style={{ color: "var(--profile-accent)" }} />
            <span>Atualizações recentes</span>
          </h3>
          {showcase.recentUpdates.length === 0 ? (
            <p className="text-xs profile-text-muted">Nenhuma atividade recente registrada.</p>
          ) : (
            <ul className="space-y-1.5">
              {showcase.recentUpdates.slice(0, 3).map((upd, idx) => (
                <li
                  key={`${upd.mangaId}-${upd.updatedAt}-${idx}`}
                  data-testid={`stats-recent-update-${idx}`}
                >
                  <button
                    type="button"
                    onClick={() => onOpenManga(upd.mangaId)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs hover:border-current"
                    style={{ borderColor: "var(--profile-border)" }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-bold">{upd.mangaTitle}</div>
                      <div className="truncate text-[11px] profile-text-muted">
                        {upd.updateKind === "chapter" && upd.chapterNumber
                          ? `Cap. ${upd.chapterNumber}`
                          : `Status: ${upd.readingStatus}`}
                      </div>
                    </div>
                    {typeof upd.userScore === "number" && (
                      <span className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-bold">
                        ★ {upd.userScore.toFixed(1)}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
