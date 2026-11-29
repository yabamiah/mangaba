import { Button, Input } from "@pequiplan/ui";
import { Key } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "./Toast";
import { api } from "../lib/api";

export function ApiTokenDialog({ onSaved, onClose }: { onSaved: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);

  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function save() {
    if (saving || !token.trim()) return;
    setSaving(true);
    try {
      await api.updateSettings({ api_token: token.trim() });
      toast(t("common.saved"), "success");
      onSaved();
    } catch {
      toast(t("api_token.save_error"), "error");
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="api-token-title" aria-describedby="api-token-description"
      onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}
      className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border border-border bg-card p-6 shadow-xl backdrop:bg-black/60">
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Key className="h-5 w-5" />
          </div>
          <h2 id="api-token-title" className="text-xl font-semibold text-foreground">{t("api_token.title")}</h2>
        </div>
        <p id="api-token-description" className="mb-6 text-sm text-muted-foreground">
          {t("api_token.description")}
        </p>
        <div className="mb-6 space-y-4">
          <Input
            aria-label={t("api_token.title")}
            autoComplete="off"
            disabled={saving}
            autoFocus
            onChange={(e) => setToken(e.target.value)}
            placeholder={t("api_token.placeholder")}
            type="password"
            value={token}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={!token.trim() || saving} type="submit">
            {saving ? t("common.saving") : t("api_token.save")}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
