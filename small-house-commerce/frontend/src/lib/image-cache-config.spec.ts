import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

const MB = 1024 * 1024;

describe("image optimizer disk-cache cap", () => {
  it("caps the on-disk image cache so the per-start LRU scan stays short", () => {
    expect(nextConfig.images?.maximumDiskCacheSize).toBe(200 * MB);
  });

  it("stays well under Meta's ~7.5s crawler timeout budget", () => {
    // Next scans every cached file sequentially before it answers the first
    // image request of a fresh process (~70MB/s cold). Keeping the cap at or
    // below 256MB bounds that scan to roughly 3-4s.
    expect(nextConfig.images?.maximumDiskCacheSize ?? Infinity).toBeLessThanOrEqual(256 * MB);
  });
});
