"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ProductImage } from "@/lib/api";
import {
  COLUMN_IMAGE_WIDTHS,
  optimizedUploadImage,
  optimizedUploadImageSrcSet,
} from "@/lib/image-url";
import { ViewportVideo } from "./ViewportVideo";

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.5;

/**
 * Full-screen phone viewer for the purchase drawer's top thumbnail: shows the
 * active option thumbnail (or falls back to product gallery images when the
 * style has no option image), with swipe paging and marketplace-style zoom.
 */
export function PdpGalleryViewer({
  images,
  initialIndex = 0,
  title = "Product images",
  onClose,
}: {
  images: readonly ProductImage[];
  initialIndex?: number;
  title?: string;
  onClose(): void;
}) {
  const count = images.length;
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, initialIndex), Math.max(0, count - 1)),
  );
  const [zoom, setZoom] = useState(1);
  const rootRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const touchRef = useRef<{ x: number; y: number } | null>(null);

  function show(next: number) {
    if (count === 0) return;
    setIndex(((next % count) + count) % count);
    setZoom(1);
  }

  useEffect(() => {
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    rootRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === "Tab") {
        event.stopPropagation();
        const focusables = [
          ...(rootRef.current?.querySelectorAll<HTMLElement>(
            "button:not(:disabled)",
          ) ?? []),
        ];
        const first = focusables[0];
        const last = focusables.at(-1);
        if (document.activeElement === rootRef.current) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
          return;
        }
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        setIndex((current) => (count ? (current + 1) % count : current));
        setZoom(1);
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setIndex((current) => (count ? (current - 1 + count) % count : current));
        setZoom(1);
      }
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        setZoom((value) => Math.min(MAX_ZOOM, value + ZOOM_STEP));
      }
      if (event.key === "-") {
        event.preventDefault();
        setZoom((value) => Math.max(MIN_ZOOM, value - ZOOM_STEP));
      }
    }

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      openerRef.current?.focus?.();
    };
  }, [count, onClose]);

  if (count === 0 || typeof document === "undefined") return null;
  const current = images[index] ?? images[0];

  return createPortal(
    <div
      ref={rootRef}
      tabIndex={-1}
      data-testid="variant-gallery-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[75] flex flex-col bg-black/95 text-white focus:outline-none"
      onClick={onClose}
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between p-4">
        <span className="pointer-events-auto rounded-full bg-black/55 px-3 py-1.5 text-xs font-medium tabular-nums">
          {index + 1} / {count}
        </span>
        <button
          type="button"
          aria-label="Close image gallery"
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
          className="pointer-events-auto inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-ink transition hover:bg-white"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      {count > 1 ? (
        <>
          <button
            type="button"
            aria-label="Previous image"
            onClick={(event) => {
              event.stopPropagation();
              show(index - 1);
            }}
            className="absolute left-2 top-1/2 z-20 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-xl text-ink shadow-sm transition hover:bg-white"
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Next image"
            onClick={(event) => {
              event.stopPropagation();
              show(index + 1);
            }}
            className="absolute right-2 top-1/2 z-20 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-xl text-ink shadow-sm transition hover:bg-white"
          >
            ›
          </button>
        </>
      ) : null}

      <div
        className="flex min-h-0 flex-1 overflow-auto overscroll-contain p-4 pt-16"
        onClick={(event) => event.stopPropagation()}
        onTouchStart={(event) => {
          if (zoom === 1 && event.touches.length === 1) {
            touchRef.current = {
              x: event.touches[0].clientX,
              y: event.touches[0].clientY,
            };
          }
        }}
        onTouchEnd={(event) => {
          const start = touchRef.current;
          touchRef.current = null;
          if (
            !start ||
            zoom !== 1 ||
            count < 2 ||
            event.changedTouches.length !== 1
          ) {
            return;
          }
          const dx = event.changedTouches[0].clientX - start.x;
          const dy = event.changedTouches[0].clientY - start.y;
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
            show(dx < 0 ? index + 1 : index - 1);
          }
        }}
      >
        {current.type === "VIDEO" ? (
          <ViewportVideo
            key={current.id}
            src={current.url}
            mode="LIGHTBOX"
            autoPlay
            ariaLabel={current.altText ?? "Product video"}
            className="m-auto max-h-[70dvh] max-w-full rounded-lg bg-black"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={current.id}
            src={optimizedUploadImage(current.url, 1600)}
            srcSet={optimizedUploadImageSrcSet(current.url, COLUMN_IMAGE_WIDTHS)}
            sizes="100vw"
            alt={current.altText ?? "Product image"}
            style={{ zoom }}
            className="m-auto max-h-[70dvh] max-w-full rounded-lg bg-white object-contain"
          />
        )}
      </div>

      <div
        className="relative z-20 shrink-0 border-t border-white/10 bg-black/70 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-full bg-white/10 p-1">
            <button
              type="button"
              aria-label="Zoom out"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value - ZOOM_STEP))}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-lg font-semibold transition hover:bg-white/15 disabled:opacity-40"
            >
              −
            </button>
            <span
              data-testid="variant-gallery-zoom"
              className="min-w-[3rem] text-center text-xs font-semibold tabular-nums"
            >
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value + ZOOM_STEP))}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-lg font-semibold transition hover:bg-white/15 disabled:opacity-40"
            >
              +
            </button>
          </div>
          {count > 1 ? (
            <span className="text-[11px] text-white/70">Swipe to browse</span>
          ) : null}
        </div>
        {count > 1 ? (
          <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
            {images.map((image, imageIndex) => (
              <button
                key={image.id}
                type="button"
                aria-label={`View image ${imageIndex + 1}`}
                aria-current={imageIndex === index}
                onClick={() => {
                  setIndex(imageIndex);
                  setZoom(1);
                }}
                className={`h-12 w-12 shrink-0 overflow-hidden rounded-md border-2 bg-white transition ${
                  imageIndex === index ? "border-white" : "border-transparent opacity-70"
                }`}
              >
                {image.type === "VIDEO" ? (
                  <span className="flex h-full w-full items-center justify-center bg-black text-lg text-white" aria-hidden>
                    ▶
                  </span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={optimizedUploadImage(image.url, 96)}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                )}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
