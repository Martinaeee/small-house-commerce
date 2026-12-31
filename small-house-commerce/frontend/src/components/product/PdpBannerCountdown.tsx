"use client";

import { useSyncExternalStore, type ReactElement } from "react";

export const PHILIPPINES_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAY_SECONDS = 23 * 60 * 60 + 59 * 60 + 59;

/**
 * Seconds left until today's 23:59:59 in Asia/Manila (UTC+8, no DST). The
 * clock shows 00:00:00 during the final second and resets to 23:59:59 at
 * midnight for the next day.
 */
export function philippinesDailyCountdownSeconds(nowMs: number): number {
  const phMs = nowMs + PHILIPPINES_UTC_OFFSET_MS;
  const dayStart = Math.floor(phMs / DAY_MS) * DAY_MS;
  const untilMidnight = dayStart + DAY_MS - phMs;
  const seconds = Math.floor((untilMidnight - 1) / 1000);
  return Math.min(MAX_DAY_SECONDS, Math.max(0, seconds));
}

export function formatCountdownHms(totalSeconds: number): string {
  const seconds = Math.min(MAX_DAY_SECONDS, Math.max(0, Math.floor(totalSeconds)));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  return [hours, minutes, secs]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export function formatPhilippinesDailyCountdown(nowMs: number): string {
  return formatCountdownHms(philippinesDailyCountdownSeconds(nowMs));
}

function subscribeToSecond(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const interval = window.setInterval(onChange, 1000);
  const onVisibilityChange = (): void => {
    if (document.visibilityState === "visible") onChange();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => {
    window.clearInterval(interval);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}

function currentSecond(): number {
  return Math.floor(Date.now() / 1000);
}

function serverSecond(): null {
  return null;
}

/**
 * Inline daily countdown appended to the PDP promo banner on desktop and
 * mobile. The server snapshot is null so cached/live HTML hides the clock
 * until hydration, avoiding a server/client clock mismatch.
 */
export function PdpBannerCountdown(): ReactElement | null {
  const second = useSyncExternalStore(
    subscribeToSecond,
    currentSecond,
    serverSecond,
  );
  if (second === null) return null;
  return (
    <span
      data-testid="pdp-banner-countdown"
      role="timer"
      aria-live="off"
      className="whitespace-nowrap tabular-nums"
    >
      {" · Ends in "}
      {formatPhilippinesDailyCountdown(second * 1000)}
    </span>
  );
}
