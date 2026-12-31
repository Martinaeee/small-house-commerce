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

function splitHms(totalSeconds: number): {
  hours: number;
  minutes: number;
  seconds: number;
} {
  const seconds = Math.min(MAX_DAY_SECONDS, Math.max(0, Math.floor(totalSeconds)));
  return {
    hours: Math.floor(seconds / 3600),
    minutes: Math.floor((seconds % 3600) / 60),
    seconds: seconds % 60,
  };
}

export function philippinesDailyCountdownParts(nowMs: number): {
  hours: number;
  minutes: number;
  seconds: number;
} {
  return splitHms(philippinesDailyCountdownSeconds(nowMs));
}

export function formatCountdownHms(totalSeconds: number): string {
  const parts = splitHms(totalSeconds);
  return [parts.hours, parts.minutes, parts.seconds]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export function formatPhilippinesDailyCountdown(nowMs: number): string {
  return formatCountdownHms(philippinesDailyCountdownSeconds(nowMs));
}

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

function ClockGlyph(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      className="h-[1.1em] w-[1.1em] shrink-0 opacity-90"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

function CountdownBox({
  unit,
  value,
}: {
  unit: "h" | "m" | "s";
  value: string;
}): ReactElement {
  return (
    <span
      data-countdown-unit={unit}
      className="inline-flex h-[1.4em] min-w-[1.55em] items-center justify-center rounded-[0.25em] px-[0.2em] text-[0.95em] font-bold leading-none"
      style={{ backgroundColor: "rgba(0, 0, 0, 0.22)" }}
    >
      {value}
    </span>
  );
}

/**
 * Domestic e-commerce style countdown badge: a small clock glyph followed by
 * three boxed HH:MM:SS units, without any "Ends in" wording. Inherits the
 * banner's text colour; boxes darken whatever banner background is authored.
 */
export function PdpBannerCountdownBadge({
  hours,
  minutes,
  seconds,
}: {
  hours: number;
  minutes: number;
  seconds: number;
}): ReactElement {
  return (
    <span
      data-testid="pdp-banner-countdown"
      role="timer"
      aria-live="off"
      aria-label="Daily offer countdown"
      className="ml-1.5 inline-flex items-center gap-1 whitespace-nowrap align-middle tabular-nums"
    >
      <ClockGlyph />
      <CountdownBox unit="h" value={twoDigits(hours)} />
      <span aria-hidden="true" className="font-bold leading-none opacity-80">
        :
      </span>
      <CountdownBox unit="m" value={twoDigits(minutes)} />
      <span aria-hidden="true" className="font-bold leading-none opacity-80">
        :
      </span>
      <CountdownBox unit="s" value={twoDigits(seconds)} />
    </span>
  );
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
  const parts = philippinesDailyCountdownParts(second * 1000);
  return <PdpBannerCountdownBadge {...parts} />;
}
