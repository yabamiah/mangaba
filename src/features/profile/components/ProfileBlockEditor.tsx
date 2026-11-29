import { useRef, useState, type ReactNode } from "react";
import { GripVertical, Eye, EyeOff, Settings2, Trash2 } from "lucide-react";
import type { ProfileBlock } from "../../../lib/bindings";
import { isSafeExternalLinkUrl } from "../sanitizer";
import { DEFAULT_PROFILE_V2 } from "../schema";
import { Choices, ImageField, Popover } from "./ProfileEditorControls";
const names = {
  about: "Biografia",
  mangaGrid: "Estante de mangás",
  stats: "Estatísticas",
  favorites: "Favoritos",
  callout: "Nota",
  highlightList: "Destaques",
  decorativeImage: "Ilustração",
  divider: "Separador",
};
const labels: Record<string, string> = {
  statusCounts: "Por status",
  totalEntries: "Total de obras",
  chapters: "Capítulos",
  volumes: "Volumes",
  days: "Dias",
  meanScore: "Nota média",
  reread: "Releituras",
  recentUpdates: "Atualizações",
  manga: "Mangás",
  characters: "Personagens",
  authors: "Autores",
  groups: "Grupos",
};
const sources = {
  reading: "Lendo",
  completed: "Concluídos",
  recentCompleted: "Conclusões recentes",
  on_hold: "Em pausa",
  dropped: "Abandonados",
  plan_to_read: "Quero ler",
  re_reading: "Relendo",
};
export function AddBlock({ add }: { add: (b: ProfileBlock) => void }) {
  return (
    <Popover label="Adicionar bloco" trigger="+ Adicionar bloco">
      <div className="pe-options">
        {(Object.keys(names) as (keyof typeof names)[]).map((type) => (
          <button
            key={type}
            onClick={(e) => {
              const template = DEFAULT_PROFILE_V2.blocks.find((b) => b.type === type);
              const base = {
                id: Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
                  n.toString(16).padStart(8, "0")
                ).join(""),
                visible: true,
              };
              let block: ProfileBlock;
              if (template) block = { ...structuredClone(template), ...base };
              else if (type === "callout" || type === "highlightList")
                block = { ...base, type, title: names[type] };
              else if (type === "decorativeImage" || type === "divider") block = { ...base, type };
              else return;
              e.currentTarget.closest("dialog")?.close();
              add(block);
            }}
          >
            {names[type]}
          </button>
        ))}
      </div>
    </Popover>
  );
}
function BioLink({ insert }: { insert: (url: string) => void }) {
  const [url, setUrl] = useState("");
  const valid = isSafeExternalLinkUrl(url) && !/[()\s]/.test(url);
  return (
    <form
      className="pe-fields"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        e.currentTarget.closest("dialog")?.close();
        insert(url);
      }}
    >
      <label>
        Endereço do link
        <input
          type="url"
          value={url}
          placeholder="https://…"
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <button disabled={!valid} type="submit">
        Inserir link
      </button>
    </form>
  );
}
export function BioEditor({ text, change }: { text: string; change: (s: string) => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const format = (before: string, after: string) => {
    const el = field.current;
    if (!el) return;
    const start = el.selectionStart,
      end = el.selectionEnd;
    const selected = text.slice(start, end) || "Texto";
    if (before === "- " && start > 0 && text[start - 1] !== "\n") before = "\n- ";
    change(text.slice(0, start) + before + selected + after + text.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };
  return (
    <div className="pe-fields">
      <div className="pe-options" role="group" aria-label="Formatação">
        {[
          ["Negrito", "**", "**"],
          ["Itálico", "*", "*"],
          ["Lista", "- ", ""],
        ].map(([label, start, end]) => (
          <button key={label} onClick={() => format(start, end)}>
            {label}
          </button>
        ))}
        <Popover label="Link">
          <BioLink insert={(url) => format("[", "](" + url + ")")} />
        </Popover>
      </div>
      <label>
        Biografia
        <textarea
          data-testid="edit-about-markdown"
          rows={3}
          ref={field}
          value={text}
          placeholder="Escreva sobre você"
          onChange={(e) => change(e.target.value)}
        />
      </label>
    </div>
  );
}
export function ProfileBlockEditor({
  block,
  children,
  change,
  remove,
  move,
  drop,
  index,
  count,
}: {
  block: ProfileBlock;
  children: ReactNode;
  change: (b: ProfileBlock) => void;
  remove: () => void;
  move: (by: number) => void;
  drop: (id: string) => void;
  index: number;
  count: number;
}) {
  const name = names[block.type];
  const title = "title" in block ? block.title : undefined;
  return (
    <section
      data-editor-block={block.id}
      className="pe-block pe-controls"
      aria-label={title || name}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-mangaba-block")) e.preventDefault();
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData("application/x-mangaba-block");
        if (id) {
          e.preventDefault();
          drop(id);
        }
      }}
    >
      <div className="pe-block-tools">
        <button
          draggable
          aria-label={"Mover " + name + " (setas para cima e para baixo)"}
          onDragStart={(e) => e.dataTransfer.setData("application/x-mangaba-block", block.id)}
          onKeyDown={(e) => {
            if (["ArrowUp", "ArrowDown"].includes(e.key)) {
              e.preventDefault();
              move(e.key === "ArrowUp" ? -1 : 1);
            }
          }}
        >
          <GripVertical size={16} />
        </button>
        <strong>{name}</strong>
        <small aria-live="polite">
          {index + 1}/{count}
        </small>
        <button
          aria-label={(block.visible ? "Ocultar " : "Mostrar ") + name}
          onClick={() => change({ ...block, visible: !block.visible })}
        >
          {block.visible ? <Eye size={16} /> : <EyeOff size={16} />}
        </button>
        <Popover label={"Configurar " + name} trigger={<Settings2 size={16} />}>
          {["about", "mangaGrid", "callout", "highlightList"].includes(block.type) && (
            <label>
              Título
              <input
                maxLength={120}
                value={title || ""}
                onChange={(e) => change({ ...block, title: e.target.value } as ProfileBlock)}
              />
            </label>
          )}
          {block.type === "callout" && (
            <label>
              Texto da nota
              <textarea
                value={block.markdown ?? block.body ?? ""}
                onChange={(e) => change({ ...block, markdown: e.target.value })}
              />
            </label>
          )}
          {block.type === "mangaGrid" && (
            <>
              <Choices
                label="Coleção"
                options={sources}
                value={block.source}
                change={(source) => change({ ...block, source })}
              />
              {(["columns", "limit"] as const).map((k) => (
                <label key={k}>
                  {k === "limit" ? "Mangás exibidos" : "Colunas"} · {block[k]}
                  <input
                    type="range"
                    min={k === "limit" ? 1 : 2}
                    max={k === "limit" ? 20 : 6}
                    value={block[k]}
                    onChange={(e) => change({ ...block, [k]: +e.target.value })}
                  />
                </label>
              ))}
            </>
          )}
          {(block.type === "stats" || block.type === "favorites") && (
            <div className="pe-options">
              {(block.type === "stats"
                ? [
                    "statusCounts",
                    "totalEntries",
                    "chapters",
                    "volumes",
                    "days",
                    "meanScore",
                    "reread",
                    "recentUpdates",
                  ]
                : ["manga", "characters", "authors", "groups"]
              ).map((key) => {
                const list = block.type === "stats" ? block.show : block.tabs;
                const active = list.includes(key);
                return (
                  <button
                    key={key}
                    aria-pressed={active}
                    onClick={() => {
                      const next = active ? list.filter((k) => k !== key) : [...list, key];
                      change(
                        block.type === "stats" ? { ...block, show: next } : { ...block, tabs: next }
                      );
                    }}
                  >
                    {labels[key]}
                  </button>
                );
              })}
            </div>
          )}
          {block.type === "decorativeImage" && (
            <>
              <ImageField
                value={block.src}
                change={(src) => change({ ...block, src: src || undefined })}
              />
              <label>
                Descrição da imagem
                <input
                  value={block.alt || ""}
                  onChange={(e) => change({ ...block, alt: e.target.value })}
                />
              </label>
            </>
          )}
          <div className="pe-options">
            <button disabled={!index} onClick={() => move(-1)}>
              Mover para cima
            </button>
            <button disabled={index === count - 1} onClick={() => move(1)}>
              Mover para baixo
            </button>
          </div>
        </Popover>
        <button aria-label={"Remover " + name} onClick={remove}>
          <Trash2 size={16} />
        </button>
      </div>
      {!block.visible ? (
        <small>Bloco oculto</small>
      ) : (
        <>
          {block.type === "decorativeImage" && !block.src && (
            <small>Escolha uma imagem em Configurar ilustração.</small>
          )}
          {children}
        </>
      )}
    </section>
  );
}
