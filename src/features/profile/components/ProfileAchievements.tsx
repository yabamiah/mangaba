import { Trophy } from "lucide-react";
import type { ProfileAchievement } from "../../../lib/bindings";

export interface ProfileAchievementsProps {
  achievements: ProfileAchievement[];
  headerTitle?: string;
}

export function ProfileAchievements({
  achievements,
  headerTitle = "Conquistas",
}: ProfileAchievementsProps) {
  const unlockedCount = achievements.filter((a) => a.unlocked).length;

  return (
    <section
      aria-label={headerTitle}
      data-testid="profile-achievements"
      className="profile-card profile-glass-card glass p-3.5"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider">
          <Trophy className="h-3.5 w-3.5" style={{ color: "var(--profile-accent)" }} />
          <span>{headerTitle}</span>
        </h3>
        <span
          data-testid="profile-achievements-count"
          className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
          style={{
            backgroundColor: "rgba(120, 113, 108, 0.16)",
          }}
        >
          {unlockedCount}/{achievements.length}
        </span>
      </div>

      {achievements.length === 0 ? (
        <p className="text-xs profile-text-muted">
          Leia capítulos na sua biblioteca local para desbloquear conquistas.
        </p>
      ) : (
        <div className="profile-achievements-list flex flex-col gap-2">
          {achievements.map((ach) => {
            const pct = ach.target > 0 ? Math.min(100, Math.round((ach.progress / ach.target) * 100)) : 0;
            return (
              <div
                key={ach.id}
                data-testid={`achievement-${ach.id}`}
                data-unlocked={ach.unlocked ? "true" : "false"}
                className={`rounded-lg border p-2.5 text-xs ${
                  ach.unlocked ? "opacity-100" : "opacity-75"
                }`}
                style={{
                  borderColor: ach.unlocked ? "var(--profile-accent)" : "var(--profile-border)",
                }}
              >
                <div className="flex items-center justify-between gap-1.5 font-semibold">
                  <span>{ach.title}</span>
                  <span className="text-[11px] font-bold">
                    {ach.progress}/{ach.target}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] profile-text-muted">{ach.description}</p>
                <div
                  aria-hidden="true"
                  className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10"
                >
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: "var(--profile-accent)",
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
