import { useRef } from "react";
import type { ProfileTheme } from "../../../lib/bindings";
import { Choices, ImageField } from "./ProfileEditorControls";
const gradients = [
  "linear-gradient(135deg, #efe1d4, #b7caba)",
  "linear-gradient(135deg, #25283d, #78516a)",
  "linear-gradient(135deg, #dce9ef, #b7b8d9)",
];
function Colors({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
}) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="pe-options">
        {Object.entries({
          Terracota: "#d17a5f",
          Ameixa: "#854d70",
          Oceano: "#367183",
          Floresta: "#456d50",
          Areia: "#faf6f0",
          Grafite: "#22232a",
        }).map(([name, color]) => (
          <button
            key={name}
            className="pe-swatch"
            aria-label={name}
            title={name}
            aria-pressed={color === value}
            style={{ background: color }}
            onClick={() => change(color)}
          />
        ))}
        <label className="pe-color">
          Personalizada
          <input
            aria-label={label + " personalizada"}
            type="color"
            value={/^#[a-f0-9]{6}$/i.test(value) ? value : "#faf6f0"}
            onChange={(e) => change(e.target.value)}
          />
        </label>
      </div>
    </fieldset>
  );
}
export function ProfileAppearance({
  theme,
  change,
  close,
}: {
  theme: ProfileTheme;
  change: (t: ProfileTheme) => void;
  close: () => void;
}) {
  const bg = theme.background;
  const previous = useRef<Record<string, string>>({ color: "#faf6f0", gradient: gradients[0] });
  const background = (patch: Partial<typeof bg>) =>
    change({ ...theme, background: { ...bg, ...patch } });
  return (
    <aside
      id="profile-appearance"
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
      aria-label="Aparência"
      className="pe-appearance pe-controls"
    >
      <header>
        <strong>Aparência</strong>
        <button autoFocus aria-label="Fechar aparência" onClick={close}>
          ×
        </button>
      </header>
      <Colors
        label="Cor de destaque"
        value={theme.accent}
        change={(accent) => change({ ...theme, accent })}
      />
      <Choices
        label="Modo"
        options={{ light: "Claro", dark: "Escuro", auto: "Auto" }}
        value={theme.mode}
        change={(mode) => change({ ...theme, mode })}
      />
      <Choices
        label="Cantos"
        options={{ sm: "P", md: "M", lg: "G" }}
        value={theme.radius}
        change={(radius) => change({ ...theme, radius })}
      />
      <Choices
        label="Fonte"
        options={{ sans: "Sem serifa", serif: "Com serifa" }}
        value={theme.font}
        change={(font) => change({ ...theme, font })}
      />
      <Choices
        label="Fundo"
        options={{ color: "Cor", gradient: "Gradiente", image: "Imagem" }}
        value={bg.type}
        change={(type) => {
          if (type === bg.type) return;
          previous.current[bg.type] = bg.value;
          background({ type, value: previous.current[type] ?? previous.current.color });
        }}
      />
      {bg.type === "color" && (
        <Colors label="Cor de fundo" value={bg.value} change={(value) => background({ value })} />
      )}
      {bg.type === "gradient" && (
        <div className="pe-options">
          {gradients.map((value, i) => (
            <button
              key={value}
              className="pe-swatch"
              style={{ background: value }}
              aria-label={["Bosque", "Crepúsculo", "Bruma"][i]}
              aria-pressed={bg.value === value}
              onClick={() => background({ value })}
            />
          ))}
        </div>
      )}
      {bg.type === "image" && (
        <>
          <ImageField value={bg.image} change={(image) => background({ image })} />
          {(["overlay", "blur"] as const).map((k) => (
            <label key={k}>
              {k === "blur" ? "Desfoque" : "Intensidade da camada"}
              <input
                type="range"
                min="0"
                max={k === "blur" ? 24 : 1}
                step={k === "blur" ? 1 : 0.01}
                value={bg[k]}
                onChange={(e) => background({ [k]: Number(e.target.value) })}
              />
            </label>
          ))}
        </>
      )}
    </aside>
  );
}
