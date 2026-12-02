import { describe, expect, it, vi } from "vitest";
import { adminApi } from "./admin-api";

const transport = vi.hoisted(() => ({ fetch: vi.fn(), text: vi.fn() }));
vi.mock("./admin-auth", () => ({ adminAuthedFetch: transport.fetch, adminAuthedText: transport.text }));

describe("PDP banner history transport", () => {
  it("reads the remembered banners from the products admin route", async () => {
    transport.fetch.mockResolvedValue([
      { id: "h1", text: "Weekend offer", background: "#a85238", textColor: "", useCount: 2, lastUsedAt: "2026-11-24T00:00:00.000Z", createdAt: "2026-11-20T00:00:00.000Z" },
    ]);

    await expect(adminApi.listPdpBannerHistory()).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ text: "Weekend offer" }),
    ]));
    expect(transport.fetch).toHaveBeenCalledWith("/api/v1/admin/products/pdp-banner-history");
  });
});
