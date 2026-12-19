// src/components/product/ProductGallery.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { useDesktopViewport } from "./useDesktopViewport";
import type { ProductImage } from "@/lib/api";
import { PlaceholderImage } from "@/components/ui/PlaceholderImage";
import { ViewportVideo } from "./ViewportVideo";
import { optimizedUploadImage, optimizedUploadImageSrcSet, COLUMN_IMAGE_WIDTHS } from "@/lib/image-url";

interface Props {
  images: ProductImage[];
  active: number;
  onSelect: (index: number) => void;
  onOpenLightbox: (index: number) => void;
  /** True while another layer (lightbox, drawer, dialog) covers the gallery. */
  paused?: boolean;
}

/** A tap that moved the track more than this is a swipe, not an open. */
const CLICK_SUPPRESS_PX = 8;
/** Wait for the momentum scroll to settle before reporting the new index. */
const SCROLL_SETTLE_MS = 100;
/** How long each gallery frame stays on screen before advancing on its own. */
export const GALLERY_AUTO_ROTATE_MS = 4000;

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Play glyph for video gallery entries. */
function PlayBadge() {
  return (
    <span
      aria-hidden
      className="absolute inset-0 flex items-center justify-center text-2xl text-white drop-shadow"
    >
      ▶
    </span>
  );
}

function GalleryVideo({ image }: { image: ProductImage }) {
  const [playing, setPlaying] = useState(false);
  return (
    <>
      <ViewportVideo
        src={image.url}
        mode="TEASER"
        ariaLabel={image.altText ?? "Product video"}
        controls={false}
        viewportAutoplay={false}
        onPlaybackChange={setPlaying}
        className="pointer-events-none aspect-square w-full object-cover"
      />
      {!playing && <PlayBadge />}
    </>
  );
}

function scrollTrackTo(track: HTMLDivElement, left: number) {
  if (typeof track.scrollTo === "function") {
    track.scrollTo({ left, behavior: "auto" });
    return;
  }
  track.scrollLeft = left;
}

/** Chevron control drawn over the desktop stage. */
function GalleryStepButton({
  side,
  disabled,
  onClick,
}: {
  side: -1 | 1;
  disabled: boolean;
  onClick: () => void;
}) {
  const previous = side < 0;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={previous ? "Show previous media" : "Show next media"}
      className={`absolute top-1/2 z-10 flex h-16 w-9 -translate-y-1/2 items-center justify-center rounded-md border border-white/40 bg-ink/40 text-white shadow-sm backdrop-blur-sm transition-opacity hover:bg-ink/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta disabled:cursor-default disabled:opacity-30 ${
        previous ? "left-3" : "right-3"
      }`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="h-5 w-5">
        <path d={previous ? "m15 6-6 6 6 6" : "m9 6 6 6-6 6"} />
      </svg>
    </button>
  );
}

function revealThumbnail(track: HTMLDivElement, index: number) {
  const thumb = track.querySelector<HTMLElement>(`[aria-label="View media ${index + 1}"]`);
  if (!thumb) return;
  const left = thumb.offsetLeft - track.offsetLeft;
  if (left < track.scrollLeft) track.scrollLeft = left;
  else if (left + thumb.offsetWidth > track.scrollLeft + track.clientWidth) {
    track.scrollLeft = left + thumb.offsetWidth - track.clientWidth;
  }
}

/**
 * PDP_SPEC §6.3 + refinement: main media opens the lightbox. On phones the
 * media is a native scroll-snap carousel — the finger follows the image,
 * momentum carries it, and each frame fills the screen edge to edge with no
 * frame or gap. From sm up the carousel stays inside the content column.
 * Gallery entries can be photos or short videos — only the active video is
 * mounted, with a play badge until its inline preview starts playing.
 */
export function ProductGallery({ images, active, onSelect, onOpenLightbox, paused = false }: Props) {
  const desktop = useDesktopViewport();
  const hasRealImages = images.length > 0 && images.some((image) => image.url);
  const thumbsRef = useRef<HTMLDivElement>(null);
  const thumbPrevRef = useRef<HTMLButtonElement>(null);
  const thumbNextRef = useRef<HTMLButtonElement>(null);
  const activeRef = useRef(active);
  const onSelectRef = useRef(onSelect);
  const [thumbScroll, setThumbScroll] = useState({ left: false, right: false });

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    if (paused || images.length <= 1 || images[active]?.type === "VIDEO") return;
    if (prefersReducedMotion()) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const schedule = () => {
      clear();
      if (document.visibilityState === "hidden") return;
      timer = setTimeout(() => {
        timer = null;
        if (document.visibilityState === "hidden") return;
        const count = images.length;
        if (count <= 1) return;
        const current = Math.min(Math.max(0, activeRef.current), count - 1);
        onSelectRef.current((current + 1) % count);
      }, GALLERY_AUTO_ROTATE_MS);
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clear();
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [active, images, paused]);

  useEffect(() => {
    const track = thumbsRef.current;
    if (track) revealThumbnail(track, active);
  }, [active, images, desktop]);

  useEffect(() => {
    const track = thumbsRef.current;
    if (!track || !desktop) return;
    const update = () => {
      const left = track.scrollLeft > 1;
      const right = track.scrollLeft + track.clientWidth < track.scrollWidth - 1;
      if (!left && document.activeElement === thumbPrevRef.current) {
        track.querySelector<HTMLButtonElement>("button:first-child")?.focus({ preventScroll: true });
      }
      if (!right && document.activeElement === thumbNextRef.current) {
        track.querySelector<HTMLButtonElement>("button:last-child")?.focus({ preventScroll: true });
      }
      setThumbScroll((current) =>
        current.left === left && current.right === right ? current : { left, right },
      );
    };
    update();
    const observer = new ResizeObserver(() => {
      revealThumbnail(track, activeRef.current);
      update();
    });
    observer.observe(track);
    track.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      track.removeEventListener("scroll", update);
    };
  }, [images, desktop]);

  const scrollThumbnails = (direction: number) => {
    const track = thumbsRef.current;
    if (!track) return;
    track.scrollBy({
      left: direction * track.clientWidth * 0.8,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };

  const trackRef = useRef<HTMLDivElement>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerStartRef = useRef<number | null>(null);

  // A thumbnail tap (or a route/media-scope change) moves the carousel.
  useEffect(() => {
    const track = trackRef.current;
    if (!track || track.clientWidth <= 0) return;
    const target = active * track.clientWidth;
    if (Math.abs(track.scrollLeft - target) > 4) scrollTrackTo(track, target);
  }, [active, images.length]);

  useEffect(() => {
    const onResize = () => {
      const track = trackRef.current;
      if (!track || track.clientWidth <= 0) return;
      scrollTrackTo(track, activeRef.current * track.clientWidth);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(
    () => () => {
      if (scrollTimerRef.current !== null) clearTimeout(scrollTimerRef.current);
    },
    [],
  );

  if (!hasRealImages) {
    return (
      <div className="relative -mx-4 overflow-hidden sm:mx-0">
        <PlaceholderImage label="" className="aspect-square w-full" />
      </div>
    );
  }

  const handleScroll = () => {
    if (scrollTimerRef.current !== null) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      const track = trackRef.current;
      if (!track || track.clientWidth <= 0) return;
      const index = Math.max(
        0,
        Math.min(images.length - 1, Math.round(track.scrollLeft / track.clientWidth)),
      );
      if (index !== activeRef.current) onSelect(index);
    }, SCROLL_SETTLE_MS);
  };

  const handlePointerDown = () => {
    pointerStartRef.current = trackRef.current?.scrollLeft ?? null;
  };

  const handleSlideClick = (index: number) => {
    const track = trackRef.current;
    const start = pointerStartRef.current;
    pointerStartRef.current = null;
    if (
      track &&
      start !== null &&
      Math.abs(track.scrollLeft - start) > CLICK_SUPPRESS_PX
    ) {
      return;
    }
    onOpenLightbox(index);
  };

  const firstImage = images[0]?.type === "IMAGE" ? images[0] : undefined;

  return (
    <div data-testid="product-gallery" className="-mx-4 flex flex-col sm:mx-0">
      {firstImage && (
        // The gallery photo is the largest thing on the first phone screen,
        // so start its download with the document instead of after the
        // stylesheet and the JS chunks have resolved.
        <link
          rel="preload"
          as="image"
          href={optimizedUploadImage(firstImage.url, 1280)}
          imageSrcSet={optimizedUploadImageSrcSet(firstImage.url, COLUMN_IMAGE_WIDTHS)}
          imageSizes="(min-width: 1024px) 50vw, 100vw"
        />
      )}
      <div className="relative">
      <div
        ref={trackRef}
        role="group"
        aria-label="Product media"
        onScroll={handleScroll}
        onPointerDown={handlePointerDown}
        className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {images.map((image, index) => (
          <button
            key={image.id}
            type="button"
            onClick={() => handleSlideClick(index)}
            aria-label={`Open media ${index + 1}`}
            aria-current={index === active ? "true" : undefined}
            className="relative w-full shrink-0 snap-center overflow-hidden"
          >
            {image.type === "VIDEO" ? (
              index === active ? (
                <GalleryVideo key={image.id} image={image} />
              ) : (
                <span className="relative flex aspect-square w-full items-center justify-center bg-black">
                  <PlayBadge />
                </span>
              )
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={optimizedUploadImage(image.url, 1280)}
                srcSet={optimizedUploadImageSrcSet(image.url, COLUMN_IMAGE_WIDTHS)}
                sizes="(min-width: 1024px) 50vw, 100vw"
                fetchPriority={index === 0 ? "high" : undefined}
                alt={image.altText ?? "Product image"}
                loading={index === 0 ? "eager" : "lazy"}
                className="aspect-square w-full object-cover"
              />
            )}
          </button>
        ))}
      </div>
      {images.length > 1 && (
        // JD-style position pill: phones lost the thumbnail strip, so this
        // tells the shopper where they are in the gallery.
        <span
          data-testid="gallery-counter"
          className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-ink/60 px-2.5 py-1 text-xs font-medium leading-none text-white lg:hidden"
        >
          {active + 1}/{images.length}
        </span>
      )}
      {desktop && images.length > 1 && (
        <>
          <GalleryStepButton side={-1} disabled={active === 0} onClick={() => onSelect(active - 1)} />
          <GalleryStepButton
            side={1}
            disabled={active === images.length - 1}
            onClick={() => onSelect(active + 1)}
          />
        </>
      )}
      </div>

      {images.length > 1 && (
        <div data-testid="gallery-thumbs" className="relative mt-3 hidden min-w-0 lg:flex">
          <div
            ref={thumbsRef}
            data-testid="gallery-thumbs-track"
            className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {images.map((image, index) => (
              <button
                key={image.id}
                type="button"
                onClick={() => onSelect(index)}
                aria-label={`View media ${index + 1}`}
                aria-current={index === active ? "true" : undefined}
                className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-md border-2 transition-colors sm:h-20 sm:w-20 ${
                  index === active ? "border-cta" : "border-border hover:border-primary"
                }`}
              >
                {image.type === "VIDEO" ? (
                  <span className="absolute inset-0 bg-black">
                    <PlayBadge />
                  </span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={optimizedUploadImage(image.url, 96)} alt="" loading="lazy" className="h-full w-full object-cover" />
                )}
              </button>
            ))}
          </div>
          {thumbScroll.left && (
            <button
              ref={thumbPrevRef}
              type="button"
              onClick={() => scrollThumbnails(-1)}
              aria-label="Scroll thumbnails left"
              className="absolute left-1 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card text-ink shadow-sm hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="h-4 w-4">
                <path d="m15 6-6 6 6 6" />
              </svg>
            </button>
          )}
          {thumbScroll.right && (
            <button
              ref={thumbNextRef}
              type="button"
              onClick={() => scrollThumbnails(1)}
              aria-label="Scroll thumbnails right"
              className="absolute right-1 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card text-ink shadow-sm hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="h-4 w-4">
                <path d="m9 6 6 6-6 6" />
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
