import { useEffect, useRef, useState } from "react";
import { resolveProfileAssetUrl } from "../sanitizer";

export interface LazyCoverImageProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
}

export function LazyCoverImage({ src, alt, className = "" }: LazyCoverImageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  const safeSrc = resolveProfileAssetUrl(src);

  useEffect(() => {
    if (inView || !safeSrc) return;
    const el = containerRef.current;
    if (!el) return;

    const checkPosition = () => {
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement.clientHeight || 800;
      if (rect.top < vh && rect.bottom > 0 && rect.height > 0) {
        setInView(true);
        return true;
      }
      return false;
    };

    const rafId = requestAnimationFrame(() => {
      checkPosition();
    });

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting || entry.intersectionRatio > 0) {
              setInView(true);
              observer?.disconnect();
              break;
            }
          }
        },
        {
          root: null,
          rootMargin: "0px",
          threshold: 0.01,
        },
      );
      observer.observe(el);
    }

    const onScrollOrResize = () => {
      if (checkPosition()) {
        observer?.disconnect();
        window.removeEventListener("scroll", onScrollOrResize, true);
        window.removeEventListener("resize", onScrollOrResize);
      }
    };

    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);

    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [inView, safeSrc]);

  return (
    <div
      ref={containerRef}
      data-testid="profile-cover-container"
      data-lazy-loaded={inView ? "true" : "false"}
      className={`profile-cover-frame ${className}`.trim()}
    >
      {inView && safeSrc ? (
        <img
          alt={alt}
          className="h-full w-full object-cover"
          decoding="async"
          loading="lazy"
          src={safeSrc}
        />
      ) : (
        <div
          aria-hidden="true"
          className="flex h-full w-full items-center justify-center p-2 text-center text-xs font-semibold opacity-60"
        >
          {alt}
        </div>
      )}
    </div>
  );
}
