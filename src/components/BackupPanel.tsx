import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@pequiplan/ui';
import { api, type OpenedBackup } from '../lib/api';
import type { Category } from '../lib/bindings';
import { useToast } from './Toast';

export function BackupPanel({
  categories,
  onImported,
}: {
  categories?: Category[];
  onImported?: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<OpenedBackup | null>(null);
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const desktop = '__TAURI_INTERNALS__' in window;
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(`${t('backup.error')} ${String(e)}`);
    } finally {
      setBusy(false);
    }
  }
  const preview = opened?.preview;
  return (
    <section className="rounded-xl border border-border-light p-4 space-y-4" aria-busy={busy}>
      <div>
        <h2 className="text-sm font-medium">
          {t(categories ? 'backup.categories_title' : 'backup.title')}
        </h2>
        <p className="text-xs text-muted-foreground mt-1">{t('backup.description')}</p>
      </div>
      {!desktop && <p className="text-sm">{t('backup.desktop')}</p>}
      {categories && (
        <fieldset disabled={busy || !desktop} className="flex flex-wrap gap-3">
          <legend className="text-xs mb-2">{t('backup.select')}</legend>
          {categories.map((c) => (
            <label key={c.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={selected.includes(c.id)}
                onChange={(e) =>
                  setSelected((ids) =>
                    e.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id)
                  )
                }
              />
              {c.name}
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!desktop || busy || (categories !== undefined && selected.length === 0)}
          onClick={() =>
            void run(async () => {
              if (await api.exportBackup(categories ? selected : null))
                toast(t('backup.exported'), 'success');
            })
          }
        >
          {t('backup.export')}
        </Button>
        <Button
          disabled={!desktop || busy}
          onClick={() =>
            void run(async () => {
              const file = await api.openBackup();
              if (file) {
                if (categories && file.preview.kind !== 'categories')
                  throw new Error(t('backup.category_file'));
                setOpened(file);
                setReplace(false);
              }
            })
          }
        >
          {t('backup.import')}
        </Button>
      </div>
      {preview && (
        <div className="space-y-3 border-t border-border-light pt-3">
          <h3 className="text-sm font-medium">{t('backup.preview')}</h3>
          <p className="text-sm">
            {t(preview.kind === 'library' ? 'backup.library_kind' : 'backup.category_kind')} ·{' '}
            {new Date(preview.created_at).toLocaleString()}
          </p>
          <p className="text-sm">{t('backup.counts', { ...preview })}</p>
          <p className="text-xs text-muted-foreground">{t('backup.conflicts', { ...preview })}</p>
          <fieldset disabled={busy} className="space-y-2">
            <legend className="text-sm mb-2">{t('backup.mode')}</legend>
            <label className="flex gap-2 text-sm">
              <input
                type="radio"
                name={`backup-mode-${categories ? 'categories' : 'library'}`}
                checked={!replace}
                onChange={() => setReplace(false)}
              />
              {t('backup.merge')}
            </label>
            <label className="flex gap-2 text-sm">
              <input
                type="radio"
                name={`backup-mode-${categories ? 'categories' : 'library'}`}
                checked={replace}
                onChange={() => setReplace(true)}
              />
              {t('backup.replace')}
            </label>
          </fieldset>
          <p className="text-xs text-muted-foreground">
            {t(
              !replace
                ? 'backup.merge_description'
                : preview.kind === 'library'
                  ? 'backup.replace_library'
                  : 'backup.replace_categories'
            )}
          </p>
          <div className="flex gap-2">
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (!opened) return;
                  const result = await api.importBackup(opened.json, replace);
                  setOpened(null);
                  toast(t('backup.imported', { ...result }), 'success');
                  onImported?.();
                })
              }
            >
              {t(busy ? 'backup.processing' : 'backup.confirm')}
            </Button>
            <Button disabled={busy} onClick={() => setOpened(null)}>
              {t('backup.cancel')}
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive break-words">
          {error}
        </p>
      )}
      {busy && (
        <p role="status" className="text-xs">
          {t('backup.processing')}
        </p>
      )}
    </section>
  );
}
