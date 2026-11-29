import { RefreshCw, Settings2 } from "lucide-react";

export interface ProfileSourceChipProps {
  syncState: string;
  username?: string | null;
  isSyncing?: boolean;
  onSyncMangaDex: () => void;
  onOpenSettings: () => void;
}

export function ProfileSourceChip({
  syncState,
  username,
  isSyncing = false,
  onSyncMangaDex,
  onOpenSettings,
}: ProfileSourceChipProps) {
  const isMangaDex = syncState === "mangadex";

  return (
    <footer
      data-testid="profile-source-footer"
      data-sync-state={isMangaDex ? "mangadex" : "local"}
      className="profile-card profile-glass-card glass mt-6 flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <span
          data-testid="profile-source-chip"
          className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-bold"
          style={{
            borderColor: isMangaDex ? "var(--profile-accent)" : "var(--profile-border)",
          }}
        >
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full"
            style={{
              backgroundColor: isMangaDex ? "#22c55e" : "var(--profile-accent)",
            }}
          />
          <span>{isMangaDex ? "Sincronizado com MangaDex" : "Dados locais"}</span>
        </span>
        {isMangaDex && username ? (
          <span className="profile-text-muted">Conta conectada: @{username}</span>
        ) : (
          <span className="profile-text-muted">
            Conecte sua conta MangaDex para sincronizar status e favoritos
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="profile-sync-mangadex-button"
          disabled={isSyncing}
          onClick={onSyncMangaDex}
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold"
          style={{ borderColor: "var(--profile-border)" }}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
          <span>{isSyncing ? "Sincronizando..." : "Sincronizar MangaDex"}</span>
        </button>

        {!isMangaDex && (
          <button
            type="button"
            data-testid="profile-connect-mangadex-button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold"
            style={{ borderColor: "var(--profile-border)" }}
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>Conectar MangaDex</span>
          </button>
        )}
      </div>
    </footer>
  );
}
