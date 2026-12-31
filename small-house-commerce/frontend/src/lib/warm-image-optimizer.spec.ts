import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import path from "node:path";

type WarmResponse = { ok: boolean; status: number; arrayBuffer: () => Promise<ArrayBuffer> };
type WarmOptions = {
  baseUrl?: string;
  path?: string;
  attempts?: number;
  delayMs?: number;
  timeoutMs?: number;
  fetchImpl?: (url: string, init?: { signal?: AbortSignal }) => Promise<WarmResponse>;
  sleep?: (ms: number) => Promise<void>;
};
type WarmResult = { ok: boolean; status: number; attempts: number };

const require = createRequire(import.meta.url);
const warm = require("../../scripts/warm-image-optimizer.cjs") as {
  warmImageOptimizer: (options?: WarmOptions) => Promise<WarmResult>;
  DEFAULT_BASE_URL: string;
  DEFAULT_PATH: string;
};

function imageResponse(status: number): WarmResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

describe("warm-image-optimizer", () => {
  it("targets the in-container image optimizer with a bundled, allow-listed /about image", () => {
    expect(warm.DEFAULT_BASE_URL).toBe("http://127.0.0.1:3000");
    expect(warm.DEFAULT_PATH.startsWith("/_next/image?")).toBe(true);
    const query = new URLSearchParams(warm.DEFAULT_PATH.split("?")[1]);
    expect(query.get("w")).toBe("96");
    expect(query.get("q")).toBe("75");
    const src = query.get("url") ?? "";
    expect(src.startsWith("/about/")).toBe(true);
    // The file must be shipped in the runner image (public/about is copied).
    const file = path.resolve(__dirname, "../../public", src.replace(/^\//, ""));
    expect(fs.existsSync(file)).toBe(true);
  });

  it("retries until the standalone server accepts connections, then reports success", async () => {
    const calls: string[] = [];
    let failuresLeft = 2;
    const result = await warm.warmImageOptimizer({
      delayMs: 5,
      attempts: 5,
      sleep: async () => {},
      fetchImpl: async (url) => {
        calls.push(url);
        if (failuresLeft > 0) {
          failuresLeft -= 1;
          throw new Error("connect ECONNREFUSED 127.0.0.1:3000");
        }
        return imageResponse(200);
      },
    });
    expect(result).toEqual({ ok: true, status: 200, attempts: 3 });
    expect(calls).toHaveLength(3);
    expect(calls[0]).toBe(warm.DEFAULT_BASE_URL + warm.DEFAULT_PATH);
  });

  it("trims a trailing slash on a custom base URL", async () => {
    const urls: string[] = [];
    const result = await warm.warmImageOptimizer({
      baseUrl: "http://127.0.0.1:4123/",
      path: "/_next/image?url=x&w=96&q=75",
      delayMs: 0,
      sleep: async () => {},
      fetchImpl: async (url) => {
        urls.push(url);
        return imageResponse(200);
      },
    });
    expect(result.ok).toBe(true);
    expect(urls).toEqual(["http://127.0.0.1:4123/_next/image?url=x&w=96&q=75"]);
  });

  it("retries a 5xx answer (e.g. proxy still warming up)", async () => {
    const statuses = [503, 200];
    const result = await warm.warmImageOptimizer({
      attempts: 4,
      delayMs: 0,
      sleep: async () => {},
      fetchImpl: async () => imageResponse(statuses.shift() ?? 500),
    });
    expect(result).toEqual({ ok: true, status: 200, attempts: 2 });
  });

  it("does not retry a 4xx (the URL or parameters are wrong; retrying cannot help)", async () => {
    let calls = 0;
    const result = await warm.warmImageOptimizer({
      attempts: 5,
      delayMs: 0,
      sleep: async () => {},
      fetchImpl: async () => {
        calls += 1;
        return imageResponse(400);
      },
    });
    expect(result).toEqual({ ok: false, status: 400, attempts: 1 });
    expect(calls).toBe(1);
  });

  it("gives up after the attempt budget when the server never answers", async () => {
    let calls = 0;
    const result = await warm.warmImageOptimizer({
      attempts: 3,
      delayMs: 0,
      sleep: async () => {},
      fetchImpl: async () => {
        calls += 1;
        throw new Error("boom");
      },
    });
    expect(result).toEqual({ ok: false, status: 0, attempts: 3 });
    expect(calls).toBe(3);
  });
});
