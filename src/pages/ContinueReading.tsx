import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { BookOpen, MoreHorizontal } from 'lucide-react';
import { Button } from '@pequiplan/ui';
import { AndroidMalValidation } from '../components/AndroidMalValidation';
import { MangaCover } from '../components/MangaCover';
import { localVolumeNumber } from '../lib/localVolume';

const shelves = ['Lendo', 'Planejado', 'Pausado'] as const;
type Item = {
  manga_id: string; title: string; cover: string | null; shelf: string | null;
  chapter_id: string | null; chapter: string | null; chapter_title: string | null;
  volume: string | null; page: number | null; pages: number | null; updated_at: string | null;
};
type Home = { recent: Item | null; shelves: Item[] };

function location(item: Item) {
  const localVolume = item.manga_id.startsWith('local-') && localVolumeNumber(item.chapter_title);
  const volume = localVolume || item.volume;
  const chapter = !localVolume && item.chapter;
  const unit = chapter ? 'Cap. ' + chapter : volume ? 'Vol. ' + volume : item.chapter_title;
  const detail = chapter && volume ? 'Vol. ' + volume + ' · ' + unit : unit;
  return { unit, detail };
}

function lastRead(value: string | null) {
  if (!value) return '';
  const timestamp = Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value) ? value.replace(' ', 'T') + 'Z' : value);
  if (!Number.isFinite(timestamp)) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes === 0) return 'Lido agora';
  const [count, unit] = minutes < 60 ? [minutes, 'minute'] as const : minutes < 1440
    ? [Math.floor(minutes / 60), 'hour'] as const : [Math.floor(minutes / 1440), 'day'] as const;
  return 'Lido ' + new Intl.RelativeTimeFormat('pt-BR').format(-count, unit);
}

function Cover({ item, open, move }: { item: Item; open: () => void; move: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const origin = useRef([0, 0]);
  const held = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => cancel, []);
  return <div className="reading-cover">
    <button type="button" aria-label={'Abrir ' + item.title} onClick={() => { if (!held.current) open(); held.current = false; }}
      onPointerDown={e => {
        cancel(); held.current = false;
        if (!e.isPrimary || e.button !== 0) return;
        origin.current = [e.clientX, e.clientY];
        timer.current = setTimeout(() => { held.current = true; move(); }, 500);
      }}
      onPointerMove={e => { if (Math.hypot(e.clientX-origin.current[0], e.clientY-origin.current[1]) > 8) cancel(); }}
      onPointerUp={cancel} onPointerCancel={cancel} onPointerLeave={cancel}
      onContextMenu={e => { e.preventDefault(); cancel(); held.current = true; move(); }}>
      <MangaCover title={item.title} src={item.cover ?? undefined} />
    </button>
    <button type="button" className="reading-more" aria-label={'Mover ' + item.title + ' de categoria'} onClick={move}><MoreHorizontal size={20}/></button>
  </div>;
}

export function ContinueReading({onRead, onLibrary, onOpenManga}: {
  onRead: (chapterId: string, mangaId: string) => void; onLibrary: () => void; onOpenManga: (id: string) => void;
}) {
  const [home, setHome] = useState<Home>();
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [selected, select] = useState<Item | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    setFailed(false);
    invoke<Home>('reading_home').then(data => { if (active) setHome(data); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => {
    if (selected) dialog.current?.showModal(); else dialog.current?.close();
  }, [selected]);
  async function move(shelf: string) {
    if (!selected || saving) return;
    setSaving(true); setError(false);
    try {
      setHome(await invoke<Home>('move_reading_shelf', { mangaId: selected.manga_id, shelf }));
      select(null);
    } catch { setError(true); } finally { setSaving(false); }
  }
  const cover = (item: Item) => <Cover item={item} open={() => onOpenManga(item.manga_id)}
    move={() => { setError(false); select(item); }}/>;
  const recent = home?.recent;
  const page = (recent?.page ?? 0) + 1;
  return <section className="reading-home">
    <h1>Continuar lendo</h1>
    {failed ? <div role="alert"><p>Não foi possível consultar seu progresso.</p><Button onClick={() => retry(n => n+1)}>Tentar novamente</Button></div>
    : !home ? <div className="reading-loading skeleton" role="status" aria-label="Carregando leituras"/>
    : recent ? <article className="reading-hero mangaba-panel">
      {recent.cover && <img className="reading-backdrop" src={recent.cover} alt="" aria-hidden="true"/>}
      {cover(recent)}
      <div className="reading-info"><small><BookOpen size={16}/> Leitura recente</small>
        <h2>{recent.title}</h2><p>{[location(recent).detail, 'Pág. ' + page].filter(Boolean).join(' · ')}</p>
        {recent.pages != null && recent.pages > 0 && <progress aria-label="Progresso da leitura atual" value={Math.min(page,recent.pages)} max={recent.pages}/>}
        <span>{lastRead(recent.updated_at)}</span>
      </div>
      <Button className="reading-resume" onClick={() => recent.chapter_id && onRead(recent.chapter_id,recent.manga_id)}>
        {['Retomar', location(recent).unit].filter(Boolean).join(' ')} · pág. {page}
      </Button>
    </article> : <div className="reading-empty mangaba-panel"><BookOpen aria-hidden="true"/><p>Sua próxima leitura começa na biblioteca.</p><Button onClick={onLibrary}>Ir para Biblioteca</Button></div>}
    {shelves.map(shelf => {
      const items = home?.shelves.filter(item => item.shelf === shelf) ?? [];
      if (!items.length) return null;
      return <section key={shelf} aria-label={shelf}><header><h2>{shelf}</h2><span>{items.length}</span></header>
        <div className="reading-track">{items.map(item => <article key={item.manga_id}>{cover(item)}
          <strong>{item.title}</strong><small>{location(item).detail || (item.page == null ? 'Sem leitura' : 'Pág. ' + (item.page+1))}</small>
        </article>)}</div></section>;
    })}
    <dialog ref={dialog} className="reading-sheet" aria-labelledby="reading-sheet-title" onCancel={e => { if (saving) e.preventDefault(); else select(null); }}>
      <h2 id="reading-sheet-title">Mover de categoria</h2><p>{selected?.title}</p>
      {shelves.map(s => <Button key={s} disabled={saving || selected?.shelf === s} onClick={() => void move(s)}>{s}{selected?.shelf === s && ' · atual'}</Button>)}
      {error && <p role="alert">Não foi possível mover o mangá. Tente novamente.</p>}
      <Button onClick={() => select(null)} disabled={saving}>Cancelar</Button>
    </dialog>
    {import.meta.env.VITE_ANDROID_MAL_VALIDATION === '1' && <AndroidMalValidation/>}
  </section>;
}
