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

  it("sends the daily countdown switch with the banner apply payload", async () => {
    transport.fetch.mockReset().mockResolvedValue({ updated: 2, notFound: 0 });

    await expect(adminApi.bulkSetPdpBanner(["p1", "p2"], {
      text: "Weekend offer",
      background: "#a85238",
      textColor: null,
      countdownEnabled: true,
    })).resolves.toEqual({ updated: 2, notFound: 0 });
    expect(transport.fetch).toHaveBeenCalledWith(
      "/api/v1/admin/products/bulk-pdp-banner",
      {
        method: "POST",
        body: JSON.stringify({
          ids: ["p1", "p2"],
          banner: {
            text: "Weekend offer",
            background: "#a85238",
            textColor: null,
            countdownEnabled: true,
          },
        }),
      },
    );
  });
});
