import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PdpPerformanceReporter } from "./PdpPerformanceReporter";

const analytics = vi.hoisted(() => ({
  trackFirstParty: vi.fn(),
  flushAnalytics: vi.fn(),
}));
vi.mock("@/lib/analytics", () => analytics);

class FakePerformanceObserver {
  static callback: ((list: PerformanceEntryList) => void) | null = null;
  constructor(callback: (list: PerformanceEntryList) => void) {
    FakePerformanceObserver.callback = callback;
  }
  observe = vi.fn();
  disconnect = vi.fn();
}

function transferEntry(name: string, bytes: number): PerformanceResourceTiming {
  return { name, transferSize: bytes, encodedBodySize: bytes } as PerformanceResourceTiming;
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, "readyState", { value: "complete", configurable: true });
  vi.stubGlobal("PerformanceObserver", FakePerformanceObserver);
  vi.spyOn(performance, "getEntriesByType").mockImplementation((type: string) => {
    if (type === "navigation") return [transferEntry("https://luwag.shop/products/chair", 1000)] as never;
    return [
      transferEntry("https://luwag.shop/uploads/a.webp", 500),
      transferEntry("https://luwag.shop/uploads/b.mp4", 2000),
      transferEntry("https://luwag.shop/_next/static/app.js", 300),
    ] as never;
  });
});

afterEach(() => {
  analytics.trackFirstParty.mockClear();
  analytics.flushAnalytics.mockClear();
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("sends LCP and first-screen bytes at load, then full media on pagehide", () => {
  render(<PdpPerformanceReporter productId="product-1" />);
  act(() => FakePerformanceObserver.callback?.({
    getEntries: () => [{ startTime: 1234 }],
  } as unknown as PerformanceEntryList));
  act(() => vi.advanceTimersByTime(500));

  expect(analytics.trackFirstParty).toHaveBeenNthCalledWith(1, "PDP_MEDIA_PERFORMANCE", {
    productId: "product-1",
    metadata: { stage: "load", lcpMs: 1234, initialMediaBytes: 0, totalBytes: 3800 },
  });

  act(() => window.dispatchEvent(new Event("pagehide")));

  expect(analytics.trackFirstParty).toHaveBeenNthCalledWith(2, "PDP_MEDIA_PERFORMANCE", {
    productId: "product-1",
    metadata: { stage: "hidden", mediaBytes: 2500, totalBytes: 3800 },
  });
  expect(analytics.flushAnalytics).toHaveBeenCalledTimes(1);
});

it("sends only one leave sample and none while the tab never became visible", () => {
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  render(<PdpPerformanceReporter productId="product-1" />);
  act(() => vi.advanceTimersByTime(500));
  act(() => window.dispatchEvent(new Event("pagehide")));

  expect(analytics.trackFirstParty).not.toHaveBeenCalled();
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

it("flushes a leave sample when client-side navigation unmounts the page", () => {
  const view = render(<PdpPerformanceReporter productId="product-1" />);
  act(() => vi.advanceTimersByTime(500));
  view.unmount();

  expect(analytics.trackFirstParty).toHaveBeenCalledWith("PDP_MEDIA_PERFORMANCE", {
    productId: "product-1",
    metadata: { stage: "hidden", mediaBytes: 2500, totalBytes: 3800 },
  });
  expect(analytics.flushAnalytics).toHaveBeenCalledTimes(1);
});
