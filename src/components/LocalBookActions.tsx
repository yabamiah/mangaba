import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@pequiplan/ui";
import { thumbnail } from "../lib/localImport";
import type { Manga } from "../lib/bindings";

export function LocalBookActions({ manga, onSaved, onDeleted }: {
  manga: Manga; onSaved: (book: Manga) => void; onDeleted: () => void;
}) {
  const [mode, setMode] = useState<"edit" | "delete" | null>(null);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [cover, setCover] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function open(action: "edit" | "delete") {
    setTitle(manga.title); setAuthor(manga.author ?? ""); setCover(undefined);
    setError(""); setMode(action);
  }
  async function submit() {
    setBusy(true); setError("");
    try {
      if (mode === "delete") {
        await invoke("delete_local_manga", { mangaId: manga.id });
        onDeleted();
      } else {
        await invoke("edit_local_manga", { mangaId: manga.id, title, author, cover: cover ?? null });
        onSaved({ ...manga, title: title.trim(), author: author.trim() || undefined, cover_url: cover ?? manga.cover_url });
      }
      setMode(null);
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  if (!mode) return <div className="mangaba-toolbar-actions">
    <Button size="sm" variant="outline" onClick={() => open("edit")}>Editar obra</Button>
    <Button size="sm" variant="outline" onClick={() => open("delete")}>Excluir obra</Button>
  </div>;
  return <form className="grid max-w-md gap-3 rounded-lg border border-border bg-card p-4" onSubmit={e => { e.preventDefault(); void submit(); }}>
    <strong>{mode === "edit" ? "Editar obra local" : "Excluir “" + manga.title + "” deste dispositivo?"}</strong>
    {mode === "edit" ? <>
      <label className="grid">Título<input className="rounded border border-border bg-background p-2 text-foreground" required value={title} onChange={e => setTitle(e.target.value)} /></label>
      <label className="grid">Autor<input className="rounded border border-border bg-background p-2 text-foreground" value={author} onChange={e => setAuthor(e.target.value)} /></label>
      <label className="grid">Trocar capa<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={async e => {
        const file = e.target.files?.[0]; if (!file) return;
        setBusy(true); setError("");
        try { setCover(await thumbnail(file)); }
        catch { setError("Não foi possível abrir essa imagem."); }
        finally { setBusy(false); }
      }} /></label>
      {(cover || manga.cover_url) && <img className="h-24 w-auto object-contain justify-self-start" src={cover ?? manga.cover_url} alt="Prévia da capa" />}
    </> : <p>A exclusão remove as páginas importadas, os favoritos e o progresso desta obra. Os arquivos originais ficam na pasta de origem.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy} variant="outline" onClick={() => setMode(null)}>Cancelar</Button>
      <Button type="submit" disabled={busy || (mode === "edit" && !title.trim())}>{mode === "edit" ? "Salvar alterações" : "Confirmar exclusão"}</Button></div>
  </form>;
}
