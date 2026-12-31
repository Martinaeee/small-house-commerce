import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import {
  PdpBannerCountdown,
  formatCountdownHms,
  formatPhilippinesDailyCountdown,
  philippinesDailyCountdownSeconds,
} from "./PdpBannerCountdown";

describe("Philippines daily PDP countdown math", () => {
  it("starts each Manila day at 23:59:59 and resets at midnight", () => {
    // Manila is UTC+8 with no daylight saving time.
    const midnightManila = Date.parse("2026-12-30T16:00:00.000Z");
    expect(formatPhilippinesDailyCountdown(midnightManila)).toBe("23:59:59");

    // 12:00:00 in Manila leaves 11:59:59 until the 23:59:59 cutoff.
    expect(formatPhilippinesDailyCountdown(Date.parse("2026-12-31T04:00:00.000Z")))
      .toBe("11:59:59");

    // Final seconds tick down to zero and roll over to the next day's clock.
    expect(formatPhilippinesDailyCountdown(Date.parse("2026-12-31T15:59:58.000Z")))
      .toBe("00:00:01");
    expect(formatPhilippinesDailyCountdown(Date.parse("2026-12-31T15:59:59.000Z")))
      .toBe("00:00:00");
    expect(formatPhilippinesDailyCountdown(Date.parse("2026-12-31T16:00:00.000Z")))
      .toBe("23:59:59");
  });

  it("never exceeds a 24-hour day and formats with two digits per unit", () => {
    expect(philippinesDailyCountdownSeconds(Date.parse("2026-12-30T16:00:00.000Z")))
      .toBe(86_399);
    expect(formatCountdownHms(0)).toBe("00:00:00");
    expect(formatCountdownHms(86_399)).toBe("23:59:59");
    expect(formatCountdownHms(3_661)).toBe("01:01:01");
    expect(formatCountdownHms(90_000)).toBe("23:59:59");
  });
});

describe("PdpBannerCountdown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-30T16:00:00.000Z"));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders no time-dependent markup during server rendering", () => {
    expect(renderToString(<PdpBannerCountdown />)).not.toContain("pdp-banner-countdown");
  });

  it("renders a clock glyph and three boxed units without Ends in wording", () => {
    render(<PdpBannerCountdown />);
    const timer = screen.getByTestId("pdp-banner-countdown");
    expect(timer.querySelector("svg")).toBeTruthy();
    expect(timer.querySelectorAll("[data-countdown-unit]")).toHaveLength(3);
    expect(timer.textContent).not.toMatch(/ends in/i);
    expect(countdownDigits()).toBe("23:59:59");
  });

  it("ticks every second and resets to the next Manila day at midnight", () => {
    render(<PdpBannerCountdown />);
    expect(countdownDigits()).toBe("23:59:59");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(countdownDigits()).toBe("23:59:58");

    vi.setSystemTime(new Date("2026-12-31T15:59:57.000Z"));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(countdownDigits()).toBe("00:00:01");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(countdownDigits()).toBe("00:00:00");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(countdownDigits()).toBe("23:59:59");
  });
});

function countdownDigits(): string {
  const timer = screen.getByTestId("pdp-banner-countdown");
  return (["h", "m", "s"] as const)
    .map((unit) =>
      timer.querySelector(`[data-countdown-unit="${unit}"]`)?.textContent,
    )
    .join(":");
}
