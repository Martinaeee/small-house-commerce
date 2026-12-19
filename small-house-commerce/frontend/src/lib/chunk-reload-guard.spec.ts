import { afterEach, describe, expect, it, vi } from "vitest";
import { CHUNK_RELOAD_GUARD_SCRIPT } from "./chunk-reload-guard";

interface FakeWindow {
  location: { pathname: string; reload: ReturnType<typeof vi.fn> };
  sessionStorage: {
    getItem: (key: string) => string | null;
    setItem: (key: string, value: string) => void;
  };
  addEventListener: (type: string, listener: (event: unknown) => void) => void;
  setTimeout: (callback: () => void, ms: number) => number;
  fetch: ReturnType<typeof vi.fn>;
  performance?: { getEntriesByName: (name: string) => unknown[] };
}

function setUp(
  path = "/products/example",
  prepare?: (ctx: { win: FakeWindow; fetchMock: ReturnType<typeof vi.fn> }) => void,
) {
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const storage = new Map<string, string>();
  const timers: Array<{ callback: () => void; ms: number }> = [];
  const reload = vi.fn();
  const fetchMock = vi.fn();
  const win: FakeWindow = {
    location: { pathname: path, reload },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        storage.set(key, value);
      },
    },
    addEventListener: (type, listener) => {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    },
    setTimeout: (callback, ms) => {
      timers.push({ callback, ms });
      return timers.length;
    },
    fetch: fetchMock,
  };
  prepare?.({ win, fetchMock });
  new Function("window", CHUNK_RELOAD_GUARD_SCRIPT)(win);

  function emit(type: string, event: unknown) {
    for (const listener of listeners.get(type) ?? []) listener(event);
  }
  function scriptError(src: string) {
    emit("error", { target: { tagName: "SCRIPT", src } });
  }
  function styleError(href: string) {
    emit("error", { target: { tagName: "LINK", rel: "stylesheet", href } });
  }
  function runTimers(limit = 50) {
    let ran = 0;
    while (timers.length > 0 && ran < limit) {
      const timer = timers.shift()!;
      timer.callback();
      ran += 1;
    }
  }
  return { win, storage, timers, reload, fetchMock, emit, scriptError, styleError, runTimers };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("CHUNK_RELOAD_GUARD_SCRIPT", () => {
  it("reloads once when a static chunk probe returns 404", async () => {
    const harness = setUp();
    harness.fetchMock.mockResolvedValue({ status: 404, body: { cancel: vi.fn() } });

    harness.scriptError("https://luwag.shop/_next/static/chunks/stale.js");
    await flush();

    expect(harness.fetchMock).toHaveBeenCalledTimes(1);
    expect(harness.fetchMock).toHaveBeenCalledWith(
      "https://luwag.shop/_next/static/chunks/stale.js",
      { cache: "no-store", credentials: "same-origin" },
    );
    expect(harness.reload).toHaveBeenCalledTimes(1);
    expect(harness.storage.size).toBe(1);

    harness.scriptError("https://luwag.shop/_next/static/chunks/another-stale.js");
    await flush();
    expect(harness.reload).toHaveBeenCalledTimes(1);
  });

  it("also recovers a failed static stylesheet", async () => {
    const harness = setUp();
    harness.fetchMock.mockResolvedValue({ status: 404, body: { cancel: vi.fn() } });

    harness.styleError("https://luwag.shop/_next/static/chunks/stale.css");
    await flush();

    expect(harness.fetchMock).toHaveBeenCalledTimes(1);
    expect(harness.reload).toHaveBeenCalledTimes(1);
  });

  it("waits out a deploy-window 502 and reloads as soon as the chunk resolves", async () => {
    vi.useFakeTimers();
    const now = 1_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    const harness = setUp();
    harness.fetchMock
      .mockResolvedValueOnce({ status: 502, body: { cancel: vi.fn() } })
      .mockResolvedValueOnce({ status: 502, body: { cancel: vi.fn() } })
      .mockResolvedValueOnce({ status: 404, body: { cancel: vi.fn() } });

    harness.scriptError("https://luwag.shop/_next/static/chunks/old.js");
    await flush();
    expect(harness.reload).not.toHaveBeenCalled();
    expect(harness.fetchMock).toHaveBeenCalledTimes(1);
    expect(harness.timers).toHaveLength(1);

    harness.runTimers();
    await flush();
    expect(harness.reload).not.toHaveBeenCalled();
    expect(harness.fetchMock).toHaveBeenCalledTimes(2);

    harness.runTimers();
    await flush();
    expect(harness.fetchMock).toHaveBeenCalledTimes(3);
    expect(harness.reload).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("gives up quietly when the chunk never recovers before the timeout", async () => {
    vi.useFakeTimers();
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const harness = setUp();
    harness.fetchMock.mockResolvedValue({ status: 502, body: { cancel: vi.fn() } });

    harness.scriptError("https://luwag.shop/_next/static/chunks/old.js");
    await flush();
    expect(harness.fetchMock).toHaveBeenCalledTimes(1);

    now += 30_000;
    harness.runTimers();
    await flush();
    expect(harness.fetchMock).toHaveBeenCalledTimes(1);
    expect(harness.reload).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("reloads once on a ChunkLoadError rejection without a resource URL", async () => {
    const harness = setUp();
    const error = new Error("Failed to load chunk /_next/static/chunks/x.js");
    error.name = "ChunkLoadError";

    harness.emit("unhandledrejection", { reason: error });
    harness.runTimers();

    expect(harness.reload).toHaveBeenCalledTimes(1);
    expect(harness.fetchMock).not.toHaveBeenCalled();
  });

  it("ignores unrelated errors and non-stylesheet links", () => {
    const harness = setUp();

    harness.emit("error", { target: { tagName: "SCRIPT", src: "https://example.com/other.js" } });
    harness.emit("error", { target: { tagName: "LINK", rel: "preload", href: "https://luwag.shop/_next/static/chunks/x.js" } });
    harness.emit("error", { message: "ordinary runtime error" });
    harness.emit("unhandledrejection", { reason: new Error("network request failed") });
    harness.runTimers();

    expect(harness.fetchMock).not.toHaveBeenCalled();
    expect(harness.reload).not.toHaveBeenCalled();
  });

  it("reloads when a stylesheet in the initial head already failed before install", async () => {
    const link = {
      href: "https://luwag.shop/_next/static/chunks/old.css",
      sheet: { cssRules: { length: 0 } },
    };
    vi.stubGlobal("document", { querySelectorAll: () => [link] });
    const harness = setUp("/products/example", ({ win, fetchMock }) => {
      win.performance = { getEntriesByName: () => [{ responseStatus: 404 }] };
      fetchMock.mockResolvedValue({ status: 404, body: { cancel: vi.fn() } });
    });
    await flush();

    expect(harness.fetchMock).toHaveBeenCalledWith(
      "https://luwag.shop/_next/static/chunks/old.css",
      { cache: "no-store", credentials: "same-origin" },
    );
    expect(harness.reload).toHaveBeenCalledTimes(1);
  });

  it("does not treat a still-loading stylesheet as failed before it has a resource entry", () => {
    const link = {
      href: "https://luwag.shop/_next/static/chunks/slow.css",
      sheet: { cssRules: { length: 0 } },
    };
    vi.stubGlobal("document", { querySelectorAll: () => [link] });
    const harness = setUp("/products/example", ({ win }) => {
      win.performance = { getEntriesByName: () => [] };
    });
    harness.runTimers();

    expect(harness.fetchMock).not.toHaveBeenCalled();
    expect(harness.reload).not.toHaveBeenCalled();
  });

  it("stays out of the admin and preview editors", () => {
    for (const path of ["/admin/orders", "/preview/home"]) {
      const harness = setUp(path);
      harness.scriptError("https://luwag.shop/_next/static/chunks/stale.js");
      harness.runTimers();
      expect(harness.fetchMock).not.toHaveBeenCalled();
      expect(harness.reload).not.toHaveBeenCalled();
    }
  });
});
