import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Product } from "@/lib/api";
import type { LandingContent } from "@/lib/marketing-content";
import { installDesktopViewport } from "@/test/desktop-viewport";
import { LandingPdpPreview } from "./LandingPdpPreview";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const product: Product = {
  id: "preview-product",
  name: "Live name",
  slug: "live-product",
  description: "Live description",
  tagline: "Live tagline",
  categoryId: "category-1",
  ratingAverage: null,
  reviewCount: 0,
  room: null,
  internalRole: null,
  solutions: [],
  width: null,
  height: null,
  depth: null,
  foldedWidth: null,
  foldedHeight: null,
  foldedDepth: null,
  features: null,
  catalogGraphVersion: 1,
  options: [],
  defaultDisplayVariantId: "default",
  effectiveCoverMedia: null,
  images: [
    { id: "live-image", url: "/uploads/live.jpg", type: "IMAGE", altText: "Live image", sortOrder: 0 },
  ],
  detailBlocks: [
    { id: "live-detail", url: "/uploads/live-detail.jpg", type: "IMAGE", altText: "Live detail", sortOrder: 0 },
  ],
  variants: [
    {
      id: "default",
      name: "Default",
      position: 0,
      combinationKey: "",
      optionValueIds: [],
      sku: {
        id: "default-sku",
        skuCode: "PREVIEW",
        status: "ACTIVE",
        price: 100,
        compareAtPrice: null,
        availableInventory: 5,
      },
    },
  ],
};

const content: LandingContent = {
  schemaVersion: 1,
  seoTitle: null,
  seoDescription: null,
  startAt: null,
  endAt: null,
  blocks: [
    {
      id: "hero",
      type: "hero",
      sourceKey: null,
      props: { title: "Campaign title", tagline: "Campaign tagline", promoHeadline: null, promoSubtext: null },
    },
    {
      id: "gallery",
      type: "gallery",
      sourceKey: null,
      props: {
        media: [
          { url: "/uploads/campaign.jpg", type: "IMAGE", altText: "Campaign image", optionValueId: null, variantId: null },
        ],
      },
    },
    { id: "buy", type: "buy", sourceKey: null, props: {} },
    { id: "text", type: "richText", sourceKey: null, props: { html: "<p>Landing snapshot</p>" } },
    {
      id: "detail",
      type: "detail",
      sourceKey: null,
      props: {
        media: [
          { url: "/uploads/campaign-detail.jpg", type: "IMAGE", altText: "Detail image", optionValueId: null, variantId: null },
        ],
      },
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("LandingPdpPreview", () => {
  it("renders the landing content inside the shared PDP layout", () => {
    installDesktopViewport(true);
    render(<LandingPdpPreview product={product} content={content} />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Campaign title" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Landing snapshot")).toBeInTheDocument();
    expect(screen.getByAltText("Campaign image")).toBeInTheDocument();
    expect(screen.getByAltText("Detail image")).toBeInTheDocument();
    expect(screen.queryByText("Live description")).not.toBeInTheDocument();
    expect(screen.queryByAltText("Live image")).not.toBeInTheDocument();
  });
});
