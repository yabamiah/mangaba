import { BookOpen } from "lucide-react";
import { useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { api } from "../lib/api";
import { cn } from "@pequiplan/ui";

interface MangaCoverProps {
  title: string;
  src?: string;
  className?: string;
}

export function MangaCover(props: MangaCoverProps) {
  return <CoverImage key={props.src} {...props} />;
}

function CoverImage({ title, src, className = "" }: MangaCoverProps) {
  const [useOriginal, setUseOriginal] = useState(false);
  const original = src?.startsWith("https://uploads.mangadex.org/covers/")
    ? src.replace(/\.(256|512)\.jpg$/, "") : src;
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const [localSrc, setLocalSrc] = useState<string>();

  async function recoverCover() {
    if (!useOriginal && original !== src) {
      setUseOriginal(true);
      return;
    }
    const match = original?.match(/^https:\/\/uploads\.mangadex\.org\/covers\/([0-9a-f-]{36})\//i);
    if (match && !localSrc && "__TAURI_INTERNALS__" in window) {
      try {
        setLocalSrc(convertFileSrc(await api.cacheMangaCover(match[1])));
        return;
      } catch {
        // Show the same placeholder when the native download also fails.
      }
    }
    setFailed(true);
  }

  if (src && !failed) {
    return (
      <div className={cn("relative h-full w-full", className)}>
        {!loaded && <div aria-hidden="true" className="skeleton absolute inset-0 rounded-md" />}
        <img
          alt={`Capa de ${title}`}
          className={cn(
            "h-full w-full object-cover transition-opacity duration-200",
            loaded ? "opacity-100" : "opacity-0"
          )}
          loading="lazy"
          onError={() => void recoverCover()}
          onLoad={() => setLoaded(true)}
          src={localSrc ?? (useOriginal ? original : src)}
        />
      </div>
    );
  }

  return (
    <div className={`manga-cover flex h-full w-full flex-col justify-between p-4 ${className}`}>
      <BookOpen className="h-6 w-6 text-primary" />
      <div>
        <p className="font-rounded text-sm font-semibold leading-tight text-foreground">{title}</p>
        <p className="mt-1 text-xs text-muted-foreground">capa indisponível</p>
      </div>
    </div>
  );
}
