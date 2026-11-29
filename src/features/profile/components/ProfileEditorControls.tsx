import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api } from "../../../lib/api";
import { isSafeAssetOrHttpsUrl } from "../sanitizer";

export function Popover({
  label,
  trigger,
  children,
  className = "",
}: {
  label: string;
  trigger?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        ref={button}
        className={className}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          const el = dialog.current;
          if (!el || !button.current) return;
          const rect = button.current.getBoundingClientRect();
          el.style.setProperty(
            "--anchor-left",
            Math.max(8, Math.min(innerWidth - 338, rect.left)) + "px"
          );
          el.style.setProperty(
            "--anchor-top",
            Math.max(8, Math.min(innerHeight * 0.45, rect.bottom + 5)) + "px"
          );
          el.showModal();
          setOpen(true);
        }}
      >
        {trigger ?? label}
      </button>
      <dialog
        ref={dialog}
        id={id}
        aria-label={label}
        className="pe-pop pe-controls"
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === dialog.current) {
            const r = dialog.current.getBoundingClientRect();
            if (
              e.clientX < r.left ||
              e.clientX > r.right ||
              e.clientY < r.top ||
              e.clientY > r.bottom
            )
              dialog.current.close();
          }
        }}
      >
        <header>
          <strong>{label}</strong>
          <button type="button" aria-label="Fechar" onClick={() => dialog.current?.close()}>
            ×
          </button>
        </header>
        {open && children}
      </dialog>
    </>
  );
}

export function Choices({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  change: (v: string) => void;
}) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="pe-options">
        {Object.entries(options).map(([key, name]) => (
          <button
            type="button"
            data-choice={key}
            key={key}
            style={
              label === "Fonte"
                ? { fontFamily: key === "serif" ? "Georgia, serif" : "system-ui" }
                : undefined
            }
            aria-pressed={key === value}
            onClick={() => change(key)}
          >
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function ImageField({
  value,
  change,
}: {
  value: string | null | undefined;
  change: (s: string | null) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const latest = useRef(change);
  latest.current = change;
  const sequence = useRef(0);
  useEffect(
    () => () => {
      sequence.current++;
    },
    []
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState(value?.startsWith("https://") ? value : "");
  async function upload(file?: File) {
    if (!file) return;
    const request = ++sequence.current;
    setError("");
    setBusy(true);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const result = await api.importProfileImage({ filename: file.name, bytesBase64: data });
      if (request === sequence.current) {
        latest.current(result.dataUrl || result.relativePath);
        setUrl("");
      }
    } catch {
      if (request === sequence.current)
        setError("Não foi possível importar a imagem. Tente outro arquivo.");
    } finally {
      if (request === sequence.current) setBusy(false);
    }
  }
  return (
    <div className="pe-fields">
      <input
        hidden
        type="file"
        accept="image/*"
        ref={picker}
        onChange={(e) => {
          void upload(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        className="pe-drop"
        disabled={busy}
        onClick={() => picker.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void upload(e.dataTransfer.files[0]);
        }}
      >
        {busy ? "Enviando…" : "Enviar imagem"}
        <small>ou arraste o arquivo aqui</small>
      </button>
      <label>
        Usar URL
        <input
          type="url"
          value={url}
          placeholder="https://…"
          onChange={(e) => {
            const next = e.target.value;
            setUrl(next);
            if (!next || (next.startsWith("https://") && isSafeAssetOrHttpsUrl(next))) {
              sequence.current++;
              setBusy(false);
              change(next || null);
              setError("");
            } else setError("Use um endereço HTTPS válido.");
          }}
        />
      </label>
      {value && (
        <button
          type="button"
          onClick={() => {
            sequence.current++;
            setBusy(false);
            change(null);
            setUrl("");
            setError("");
          }}
        >
          Remover imagem
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
