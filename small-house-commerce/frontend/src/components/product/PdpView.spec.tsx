import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { cardTestProduct } from "@/test/product-card-fixtures";
import { PdpView } from "./PdpView";

vi.mock("./PdpClient", () => ({ PdpClient: () => "[[PDP_CLIENT]]" }));
vi.mock("./PdpQuickRecommendations", () => ({
  PdpQuickRecommendations: () => "[[QUICK_RECS]]",
}));
vi.mock("./PdpSectionNavGate", () => ({
  PdpSectionNavGate: () => "[[NAV]]",
}));
vi.mock("./PdpDetails", () => ({ PdpDetails: () => "[[DETAILS]]" }));
vi.mock("./PdpQuickCodOrderSlot", () => ({
  PdpQuickCodOrderSlot: () => "[[COD]]",
}));
vi.mock("./ProductFeedback", () => ({
  ProductFeedback: () => "[[FEEDBACK]]",
}));
vi.mock("./PdpRecommendations", () => ({
  PdpRecommendations: () => "[[RELATED]]",
}));
vi.mock("./PdpPerformanceReporter", () => ({
  PdpPerformanceReporter: () => null,
}));
vi.mock("@/components/home/RecentlyViewed", () => ({
  RecentlyViewed: () => "[[RECENT]]",
}));
vi.mock("@/components/ui/TrustBar", () => ({
  TrustBar: () => "[[TRUST]]",
}));
vi.mock("./PdpPurchaseProvider", () => ({
  PdpPurchaseProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/lib/site-settings", () => ({
  fetchSiteSettings: vi.fn(async () => ({
    hideSellingPoints: false,
    supportEmail: "support@example.com",
    supportHours: "Mon–Sat",
  })),
}));

describe("PdpView section order", () => {
  it("places phone quick recommendations after reviews and before the related rail", async () => {
    const product = cardTestProduct({
      id: "current",
      slug: "current",
      name: "Current product",
    });
    const related = [cardTestProduct({ id: "related", slug: "related", name: "Related" })];

    const html = renderToStaticMarkup(
      (await PdpView({
        product,
        category: null,
        delivery: {} as never,
        related,
        jsonLd: {},
      })) as never,
    );

    const at = (marker: string) => html.indexOf(marker);
    expect(at("[[PDP_CLIENT]]")).toBeGreaterThanOrEqual(0);
    expect(at("[[DETAILS]]")).toBeGreaterThan(at("[[PDP_CLIENT]]"));
    expect(at("[[FEEDBACK]]")).toBeGreaterThan(at("[[DETAILS]]"));
    expect(at("[[QUICK_RECS]]")).toBeGreaterThan(at("[[FEEDBACK]]"));
    expect(at("[[RELATED]]")).toBeGreaterThan(at("[[QUICK_RECS]]"));
  });
});
