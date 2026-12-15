"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  COLUMN_IMAGE_WIDTHS,
  optimizedUploadImage,
  optimizedUploadImageSrcSet,
} from "@/lib/image-url";

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.5;

/**
 * Full-screen viewer for a size-option thumbnail, so dimension labels on the
 * diagram stay readable. Mirrors the review-photo lightbox (ink backdrop,
 * white round controls) and adds −/+ zoom. Esc and a backdrop click close it;
 * the capture-phase key handler keeps the mobile variant drawer from also
 * reacting to Escape/Tab while the viewer is on top.
 */
export function OptionImageLightbox({
  url,
  alt,
  onClose,
}: {
  url: string;
  alt: string;
  onClose: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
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
        return;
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
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Size image"
      className="fixed inset-0 z-[80] bg-ink/85"
      onClick={onClose}
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 p-4">
        <div
          className="pointer-events-auto flex items-center gap-1 rounded-full bg-white/90 p-1 text-ink shadow-sm"
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            aria-label="Zoom out"
            disabled={zoom <= MIN_ZOOM}
            onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value - ZOOM_STEP))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-lg font-semibold transition hover:bg-ink/10 disabled:opacity-40"
          >
            −
          </button>
          <span
            data-testid="option-image-zoom"
            className="min-w-[3.2rem] text-center text-xs font-semibold tabular-nums"
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value + ZOOM_STEP))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-lg font-semibold transition hover:bg-ink/10 disabled:opacity-40"
          >
            +
          </button>
        </div>
        <button
          ref={closeRef}
          type="button"
          aria-label="Close image"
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
      {/* m-auto centers the image at 1x and keeps every edge scrollable once
          zoom makes it larger than the viewport. */}
      <div className="flex h-full w-full overflow-auto overscroll-contain p-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={optimizedUploadImage(url, 1280)}
          srcSet={optimizedUploadImageSrcSet(url, COLUMN_IMAGE_WIDTHS)}
          sizes="92vw"
          alt={alt}
          style={{ zoom }}
          onClick={(event) => event.stopPropagation()}
          className="m-auto max-h-[86dvh] max-w-[92vw] rounded-lg bg-white object-contain"
        />
      </div>
    </div>,
    document.body,
  );
}
