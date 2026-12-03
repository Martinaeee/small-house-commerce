"use client";

import { useEffect, type ReactNode } from "react";
import { flushAnalytics, trackFirstParty } from "@/lib/analytics";

const MEDIA_EXTENSIONS = /\.(jpe?g|png|webp|gif|avif|mp4|webm|mov|m3u8)$/i;
const VIDEO_EXTENSIONS = /\.(mp4|webm|mov|m3u8)$/i;

/**
 * One PDP load sample: LCP and first-screen media at load, then the full
 * transferred media when the shopper leaves. Numbers only; no element text.
 */
export function PdpPerformanceReporter({ productId }: { productId: string }): ReactNode {
  useEffect(() => {
    let lcpMs: number | null = null;
    let observer: PerformanceObserver | null = null;
    try {
      observer = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) lcpMs = Math.round(last.startTime);
      });
      observer.observe({ type: "largest-contentful-paint", buffered: true });
    } catch {
      observer = null;
    }

    let sentLoad = false;
    let sentHidden = false;
    let visibleOnce = document.visibilityState === "visible";
    let loadTimer: ReturnType<typeof setTimeout> | null = null;

    const send = (stage: "load" | "hidden", metadata: Record<string, number>): void => {
      trackFirstParty("PDP_MEDIA_PERFORMANCE", {
        productId,
        metadata: { stage, ...metadata },
      });
    };

    const takeLoad = (): void => {
      if (sentLoad || sentHidden || !visibleOnce) return;
      sentLoad = true;
      const total = transferredMediaBytes().total;
      send("load", {
        ...(lcpMs !== null ? { lcpMs } : {}),
        initialMediaBytes: firstScreenMediaBytes(),
        totalBytes: total,
      });
    };

    const takeHidden = (): void => {
      if (sentHidden || !visibleOnce) return;
      sentHidden = true;
      const { media, total } = transferredMediaBytes();
      send("hidden", { mediaBytes: media, totalBytes: total });
      // pagehide listeners registered earlier may already have flushed; send
      // this sample before the page is discarded.
      flushAnalytics();
    };

    const onVisibility = (): void => {
      if (document.visibilityState === "visible") {
        visibleOnce = true;
        if (document.readyState === "complete") scheduleLoad();
      } else {
        takeHidden();
      }
    };
    const onPageHide = (): void => takeHidden();
    const onLoad = (): void => scheduleLoad();
    const scheduleLoad = (): void => {
      if (loadTimer !== null || sentLoad || sentHidden) return;
      loadTimer = setTimeout(takeLoad, 500);
    };

    if (document.readyState === "complete") onLoad();
    else window.addEventListener("load", onLoad, { once: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      window.removeEventListener("load", onLoad);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      if (loadTimer !== null) clearTimeout(loadTimer);
      observer?.disconnect();
      // Client-side navigation unmounts without pagehide.
      takeHidden();
    };
  }, [productId]);

  return null;
}

function mediaUrlKind(name: string): "image" | "video" | null {
  let candidate = name;
  try {
    const url = new URL(name, window.location.origin);
    candidate = url.searchParams.get("url") ?? url.pathname;
  } catch {
    candidate = name.split("?")[0];
  }
  const path = candidate.split("?")[0].toLowerCase();
  if (VIDEO_EXTENSIONS.test(path)) return "video";
  if (MEDIA_EXTENSIONS.test(path)) return "image";
  return null;
}

function entryBytes(entry: PerformanceResourceTiming): number {
  return entry.transferSize || entry.encodedBodySize || 0;
}

function navigationBytes(): number {
  const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  return navigation ? entryBytes(navigation) : 0;
}

function transferredMediaBytes(): { media: number; total: number } {
  const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
  let media = 0;
  let total = navigationBytes();
  for (const entry of entries) {
    const bytes = entryBytes(entry);
    if (bytes <= 0) continue;
    total += bytes;
    if (mediaUrlKind(entry.name)) media += bytes;
  }
  return { media, total };
}

function firstScreenMediaBytes(): number {
  const entries = new Map<string, number>();
  for (const entry of performance.getEntriesByType("resource") as PerformanceResourceTiming[]) {
    if (mediaUrlKind(entry.name) && entryBytes(entry) > 0) {
      entries.set(entry.name, entryBytes(entry));
    }
  }
  const urls = new Set<string>();
  const visible = (element: Element): boolean => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
  };
  for (const image of Array.from(document.images)) {
    if (visible(image) && image.currentSrc) urls.add(image.currentSrc);
  }
  for (const video of Array.from(document.querySelectorAll("video"))) {
    if (!visible(video)) continue;
    const source = video.currentSrc || video.src || video.poster;
    if (source) urls.add(source);
  }
  let total = 0;
  for (const [name, bytes] of entries) {
    if (urls.has(name)) total += bytes;
  }
  return total;
}
