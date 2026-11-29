import { useEffect, useState } from "react";
import { api } from "../lib/api";

export function MangaDexLogs() {
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<Awaited<ReturnType<typeof api.getMangaDexLogs>> | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    let timer: number;
    async function refresh() {
      try {
        const entries = await api.getMangaDexLogs();
        if (active) { setEvents(entries); setError(false); }
      } catch { if (active) setError(true); }
      if (active) timer = window.setTimeout(refresh, 2000);
    }
    void refresh();
    return () => { active = false; window.clearTimeout(timer); };
  }, [open]);
  return <details className="rounded-lg border border-border p-3 text-sm" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Logs da integração</summary>
    <p className="my-2 text-xs text-muted-foreground">Últimos 100 eventos desta sessão, do mais recente ao mais antigo.</p>
    {error && <p role="status">Falha ao carregar os registros.</p>}
    {!error && !events?.length && <p>{events ? "Nenhum evento registrado. Faça uma busca ou tente sincronizar novamente." : "Carregando…"}</p>}
    <ol aria-label="Eventos do MangaDex" className="max-h-72 overflow-auto divide-y divide-border">
      {events?.map((event, i) => <li key={event.time + i} className="py-2">
        <time className="text-xs tabular-nums" dateTime={event.time}>{new Date(event.time).toLocaleTimeString()}</time>
        <div>{event.operation} · <strong>{event.result}</strong></div>
      </li>)}
    </ol>
  </details>;
}
