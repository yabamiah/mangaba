import { Button, Input } from "@pequiplan/ui";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  KeyRound,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { mangaDexSetupSteps } from "../data/mangadexSetupSteps";
import { api } from "../lib/api";
type Props = {
  onClose: () => void;
  onFinish: (result: "completed" | "skipped") => void;
  configured: boolean;
  onSaved: () => void;
};

const icons = [BookOpen, KeyRound];

export function MangaDexSetupCarousel({ onClose, onFinish, configured, onSaved }: Props) {
  const [step, setStep] = useState(0);
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const lastStep = mangaDexSetupSteps.length - 1;
  const slide = mangaDexSetupSteps[step];
  const Illustration = icons[step];

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  useEffect(() => {
    function handleKeys(event: KeyboardEvent) {
      const activeElement = document.activeElement;
      const isEditingText = activeElement instanceof HTMLInputElement
        || activeElement instanceof HTMLTextAreaElement
        || activeElement instanceof HTMLSelectElement;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (!isEditingText && event.key === "ArrowRight" && step < lastStep) {
        event.preventDefault();
        setStep((current) => Math.min(current + 1, lastStep));
      } else if (!isEditingText && event.key === "ArrowLeft" && step > 0) {
        event.preventDefault();
        setStep((current) => Math.max(current - 1, 0));
      } else if (event.key === "Tab" && dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), a[href], [tabindex="0"]',
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    }
    document.addEventListener("keydown", handleKeys);
    return () => document.removeEventListener("keydown", handleKeys);
  }, [lastStep, onClose, step]);

  async function complete() {
    if (token.trim()) {
      setSaving(true);
      setError(null);
      try {
        await api.updateSettings({ api_token: token.trim() });
        onSaved();
      } catch {
        setError("Não foi possível salvar o token. Tente novamente.");
        setSaving(false);
        return;
      }
    }
    finish("completed");
  }

  function handleTouchEnd(event: React.TouchEvent) {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    const dx = event.changedTouches[0].clientX - start.x;
    const dy = event.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy)) return;
    setStep((current) => Math.max(0, Math.min(lastStep, current + (dx < 0 ? 1 : -1))));
  }

  function finish(result: "completed" | "skipped") {
    onFinish(result);
    onClose();
  }

  return (
    <div className="mangadex-tutorial-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section
        aria-label="Tutorial de conexão com o MangaDex"
        aria-modal="true"
        className="mangadex-tutorial"
        onTouchStart={(event) => { touchStart.current = { x: event.touches[0].clientX, y: event.touches[0].clientY }; }}
        onTouchEnd={handleTouchEnd}
        ref={dialogRef}
        role="dialog"
      >
        <header className="mangadex-tutorial-header">
          <span className="mangadex-tutorial-brand">MANGABA <span>· MANGADEX</span></span>
          <Button aria-label="Fechar tutorial" onClick={onClose} size="icon" type="button" variant="ghost">
            <X aria-hidden="true" className="h-4 w-4" />
          </Button>
        </header>

        <div aria-live="polite" className="mangadex-tutorial-count">{step + 1} de {mangaDexSetupSteps.length}</div>
        <div aria-hidden="true" className="mangadex-tutorial-progress">
          <span style={{ width: `${((step + 1) / mangaDexSetupSteps.length) * 100}%` }} />
        </div>

        <main className="mangadex-tutorial-slide" key={step}>
          <div aria-hidden="true" className={`mangadex-tutorial-illustration mangadex-tutorial-illustration--${slide.illustration}`}>
            <Illustration className="h-9 w-9" strokeWidth={1.6} />
            <span className="mangadex-tutorial-illustration-mark">{String(step + 1).padStart(2, "0")}</span>
          </div>
          <h2 className="mangadex-tutorial-title" ref={headingRef} tabIndex={-1}>{slide.title}</h2>
          <p className="mangadex-tutorial-description">{slide.description}</p>

          {step === lastStep && (
            <label className="mangadex-tutorial-field">
              <span>Token de API do MangaDex</span>
              <Input autoComplete="off" disabled={saving} type="password" value={token}
                onChange={(event) => { setToken(event.target.value); setError(null); }} />
              {configured && <span className="mangadex-tutorial-hint">Já existe um token configurado. Deixe o campo vazio para mantê-lo.</span>}
            </label>
          )}

          {error && <p className="mangadex-tutorial-error" role="alert">{error}</p>}
        </main>

        <footer className="mangadex-tutorial-footer">
          <Button disabled={step === 0} onClick={() => setStep((current) => Math.max(0, current - 1))} size="sm" type="button" variant="outline">
            <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Voltar
          </Button>
          <div aria-label={`Etapa ${step + 1} de ${mangaDexSetupSteps.length}`} className="mangadex-tutorial-dots">
            {mangaDexSetupSteps.map((item, index) => (
              <button
                aria-current={step === index ? "step" : undefined}
                aria-label={`Ir para etapa ${index + 1}: ${item.title}`}
                className={index === step ? "is-active" : ""}
                key={item.title}
                onClick={() => setStep(index)}
                type="button"
              />
            ))}
          </div>
          {step < lastStep ? (
            <Button onClick={() => setStep((current) => Math.min(lastStep, current + 1))} size="sm" type="button">
              Próximo <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Button>
          ) : (
            <Button disabled={saving || (!configured && !token.trim())} onClick={() => void complete()} size="sm" type="button">
              {saving ? "Salvando…" : token.trim() ? "Salvar e concluir" : "Concluir"} <Check aria-hidden="true" className="h-4 w-4" />
            </Button>
          )}
        </footer>
        <button className="mangadex-tutorial-skip" onClick={() => finish("skipped")} type="button">Pular tutorial</button>
      </section>
    </div>
  );
}
