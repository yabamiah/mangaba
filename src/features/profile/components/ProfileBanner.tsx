import { useRef } from "react";
import type { ProfileBanner as ProfileBannerConfig, ProfileMangaCard } from "../../../lib/bindings";
import { isSafeCssPosition, resolveProfileAssetUrl } from "../sanitizer";

import { Choices, ImageField, Popover } from "./ProfileEditorControls";

export interface ProfileBannerProps {
  banner: ProfileBannerConfig;
  accent: string;
  allManga: ProfileMangaCard[];
  isEditing?: boolean;
  edit?: (b: ProfileBannerConfig) => void;
  onChangePosition?: (nextPosition: string) => void;
}

export function ProfileBanner({
  banner,
  accent,
  allManga,
  isEditing = false,
  edit,
  onChangePosition,
}: ProfileBannerProps) {
  const bannerRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ x: number; y: number; focusX: number; focusY: number } | null>(null);

  const safePosition = isSafeCssPosition(banner.position) ? banner.position : "center 30%";

  let resolvedImageSrc: string | null = null;
  if (banner.type === "image" && banner.src) {
    resolvedImageSrc = resolveProfileAssetUrl(banner.src);
  } else if (banner.type === "cover-blur") {
    const candidateId = banner.mangaId || banner.src;
    const foundManga = candidateId ? allManga.find((m) => m.id === candidateId) : allManga[0];
    if (foundManga?.coverUrl) {
      resolvedImageSrc = resolveProfileAssetUrl(foundManga.coverUrl);
    } else if (banner.src) {
      resolvedImageSrc = resolveProfileAssetUrl(banner.src);
    }
  }

  const blurPx =
    banner.type === "cover-blur"
      ? Math.max(0, Math.min(24, typeof banner.blur === "number" ? banner.blur : 12))
      : 0;

  const focus = safePosition.split(/\s+/).map((v) => {
    if (v === "left" || v === "top") return 0;
    if (v === "right" || v === "bottom") return 100;
    return Number.isFinite(parseFloat(v)) ? parseFloat(v) : 50;
  });
  const updatePosFromEvent = (clientX: number, clientY: number) => {
    if (!drag.current || !bannerRef.current) return;
    const { width, height } = bannerRef.current.getBoundingClientRect();
    if (!width || !height) return;
    const { x, y, focusX, focusY } = drag.current;
    const clamp = (value: number) => Math.round(Math.max(0, Math.min(100, value)));
    onChangePosition?.(
      `${clamp(focusX - (100 * (clientX - x)) / width)}% ${clamp(focusY - (100 * (clientY - y)) / height)}%`
    );
  };

  return (
    <div className="pe-banner-wrap">
      <div
        ref={bannerRef}
        data-testid="profile-banner"
        data-banner-type={banner.type}
        data-banner-position={safePosition}
        className={`profile-banner ${isEditing ? "cursor-move ring-2 ring-offset-1" : ""}`}
        style={{
          backgroundColor: accent,
          touchAction: isEditing && resolvedImageSrc ? "none" : undefined,
        }}
        onPointerDown={(e) => {
          if (!isEditing || !resolvedImageSrc) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            focusX: focus[0] ?? 50,
            focusY: focus[1] ?? 50,
          };
        }}
        onPointerMove={(e) => {
          if (!isEditing || !drag.current) return;
          updatePosFromEvent(e.clientX, e.clientY);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        {resolvedImageSrc ? (
          <div
            aria-hidden="true"
            data-testid="profile-banner-image"
            className="profile-banner-visual"
            style={{
              backgroundImage: `url("${resolvedImageSrc}")`,
              backgroundPosition: safePosition,
              filter: blurPx > 0 ? `blur(${blurPx}px)` : undefined,
              transform: blurPx > 0 ? "scale(1.08)" : undefined,
            }}
          />
        ) : (
          <div
            aria-hidden="true"
            data-testid="profile-banner-gradient"
            className="profile-banner-visual"
            style={{
              backgroundImage: `linear-gradient(135deg, ${accent} 0%, rgba(24, 24, 27, 0.75) 100%)`,
              backgroundPosition: safePosition,
            }}
          />
        )}
        {isEditing && resolvedImageSrc && (
          <div className="absolute bottom-2 right-2 rounded-md bg-black/70 px-2.5 py-1 text-xs font-medium text-white">
            Foco: {safePosition} (arraste para ajustar)
          </div>
        )}
      </div>
      {edit && (
        <Popover label="Alterar banner" className="pe-banner-trigger">
          <Choices
            label="Banner"
            value={banner.type}
            options={{ image: "Imagem", gradient: "Gradiente", "cover-blur": "Capa de mangá" }}
            change={(type) =>
              edit({ ...banner, type, src: type === banner.type ? banner.src : null })
            }
          />
          {banner.type === "image" && (
            <ImageField value={banner.src} change={(src) => edit({ ...banner, src })} />
          )}
          {banner.type === "cover-blur" &&
            (allManga.length ? (
              <div className="pe-options">
                {allManga.map((m) => (
                  <button
                    key={m.id}
                    aria-pressed={m.id === (banner.mangaId || allManga[0]?.id)}
                    onClick={() => edit({ ...banner, mangaId: m.id })}
                  >
                    {m.title}
                  </button>
                ))}
              </div>
            ) : (
              <p>Adicione um mangá à biblioteca para usar a capa.</p>
            ))}
          {resolvedImageSrc && (
            <>
              {["Horizontal", "Vertical"].map((axis, i) => (
                <label key={axis}>
                  Foco {axis.toLowerCase()}
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={focus[i] ?? 50}
                    onChange={(e) => {
                      const parts = safePosition.split(" ");
                      parts[i] = e.target.value + "%";
                      onChangePosition?.(parts.join(" "));
                    }}
                  />
                </label>
              ))}
            </>
          )}
        </Popover>
      )}
    </div>
  );
}
