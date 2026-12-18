import { describe, expect, it } from "vitest";
import type { Product } from "./api";
import type { LandingContent } from "./marketing-content";
import { buildLandingPdpView } from "./landing-pdp";

const product: Product = {
  id: "product-1",
  name: "Live product name",
  slug: "live-product",
  description: "Live description",
  tagline: "Live tagline",
  categoryId: "category-1",
  ratingAverage: 4.8,
  reviewCount: 12,
  room: null,
  internalRole: null,
  solutions: [],
  width: 120,
  height: 75,
  depth: 60,
  foldedWidth: null,
  foldedHeight: null,
  foldedDepth: null,
  features: "Live feature",
  catalogGraphVersion: 1,
  options: [],
  defaultDisplayVariantId: null,
  effectiveCoverMedia: null,
  images: [
    { id: "live-image", url: "/uploads/live.jpg", type: "IMAGE", altText: null, sortOrder: 0 },
  ],
  detailBlocks: [
    { id: "live-detail", url: "/uploads/live-detail.jpg", type: "IMAGE", altText: null, sortOrder: 0 },
  ],
  variants: [],
};

function content(overrides: Partial<LandingContent> = {}): LandingContent {
  return {
    schemaVersion: 1,
    seoTitle: null,
    seoDescription: null,
    startAt: null,
    endAt: null,
    blocks: [],
    ...overrides,
  };
}

describe("buildLandingPdpView", () => {
  it("merges the landing hero into the live product and keeps commercial fields", () => {
    const view = buildLandingPdpView(
      product,
      content({
        blocks: [
          {
            id: "hero",
            type: "hero",
            sourceKey: null,
            props: {
              title: "Campaign title",
              tagline: "Campaign tagline",
              promoHeadline: "  11.11 sale  ",
              promoSubtext: "  Ends soon  ",
            },
          },
        ],
      }),
    );

    expect(view.product.name).toBe("Campaign title");
    expect(view.product.tagline).toBe("Campaign tagline");
    expect(view.product.variants).toBe(product.variants);
    expect(view.product.ratingAverage).toBe(4.8);
    expect(view.promo).toEqual({ headline: "11.11 sale", subtext: "Ends soon" });
  });

  it("falls back to the live name and tagline when the hero is absent", () => {
    const view = buildLandingPdpView(product, content());
    expect(view.product.name).toBe("Live product name");
    expect(view.product.tagline).toBe("Live tagline");
    expect(view.promo).toBeNull();
    expect(view.galleryMedia).toBeUndefined();
    expect(view.product.images).toBe(product.images);
  });

  it("hides the tagline when the landing hero clears it", () => {
    const view = buildLandingPdpView(
      product,
      content({
        blocks: [
          {
            id: "hero",
            type: "hero",
            sourceKey: null,
            props: { title: "Campaign", tagline: null, promoHeadline: null, promoSubtext: null },
          },
        ],
      }),
    );
    expect(view.product.tagline).toBeNull();
  });

  it("replaces the gallery and detail deck with the landing media, keeping scopes and groups", () => {
    const view = buildLandingPdpView(
      product,
      content({
        blocks: [
          {
            id: "gallery",
            type: "gallery",
            sourceKey: null,
            props: {
              media: [
                { url: "/uploads/shared.jpg", type: "IMAGE", altText: "Shared", optionValueId: null, variantId: null },
                { url: "/uploads/black.jpg", type: "IMAGE", altText: null, optionValueId: "black", variantId: null },
                { url: "/uploads/loop.mp4", type: "VIDEO", altText: null, optionValueId: null, variantId: null },
              ],
            },
          },
          {
            id: "detail",
            type: "detail",
            sourceKey: null,
            props: {
              media: [
                { url: "/uploads/d1.jpg", type: "IMAGE", altText: null, optionValueId: null, variantId: null, groupKey: "set-1" },
                { url: "/uploads/d2.jpg", type: "IMAGE", altText: null, optionValueId: "white", variantId: null, groupKey: "set-1" },
                { url: "/uploads/d3.mp4", type: "VIDEO", altText: "Clip", optionValueId: null, variantId: "variant-1" },
              ],
            },
          },
        ],
      }),
    );

    // The gallery keeps every landing row (the client scopes it per variant);
    // the live product.images only carries the shared rows for fallbacks.
    expect(view.galleryMedia).toHaveLength(3);
    expect(view.product.images.map((image) => image.url)).toEqual([
      "/uploads/shared.jpg",
      "/uploads/loop.mp4",
    ]);
    expect(view.product.detailBlocks).toEqual([
      { id: "landing-detail-0", url: "/uploads/d1.jpg", type: "IMAGE", altText: null, sortOrder: 0, optionValueId: null, variantId: null, groupKey: "set-1" },
      { id: "landing-detail-1", url: "/uploads/d2.jpg", type: "IMAGE", altText: null, sortOrder: 1, optionValueId: "white", variantId: null, groupKey: "set-1" },
      { id: "landing-detail-2", url: "/uploads/d3.mp4", type: "VIDEO", altText: "Clip", sortOrder: 2, optionValueId: null, variantId: "variant-1", groupKey: null },
    ]);
  });

  it("carries detail heading and intro copy onto the projected blocks", () => {
    const view = buildLandingPdpView(
      product,
      content({
        blocks: [
          {
            id: "detail",
            type: "detail",
            sourceKey: null,
            props: {
              media: [
                {
                  url: "/uploads/d1.jpg",
                  type: "IMAGE",
                  altText: null,
                  optionValueId: null,
                  variantId: null,
                  heading: "Customer reviews",
                  intro: "What buyers say.",
                },
              ],
            },
          },
        ],
      }),
    );

    expect(view.product.detailBlocks).toEqual([
      {
        id: "landing-detail-0",
        url: "/uploads/d1.jpg",
        type: "IMAGE",
        altText: null,
        heading: "Customer reviews",
        intro: "What buyers say.",
        sortOrder: 0,
        optionValueId: null,
        variantId: null,
        groupKey: null,
      },
    ]);
  });

  it("moves rich text and custom HTML into the details body and suppresses live copy", () => {
    const view = buildLandingPdpView(
      product,
      content({
        blocks: [
          { id: "text", type: "richText", sourceKey: null, props: { html: "<p>Snapshot</p>" } },
          { id: "buy", type: "buy", sourceKey: null, props: {} },
          { id: "custom", type: "custom", sourceKey: null, props: { html: "<p>Extra</p>" } },
        ],
      }),
    );

    expect(view.detailsHtml).toBe("<p>Snapshot</p><p>Extra</p>");
    expect(view.product.description).toBeNull();
    expect(view.product.features).toBeNull();
  });

  it("removes the live detail deck when the landing page has no detail block", () => {
    const view = buildLandingPdpView(product, content());
    expect(view.product.detailBlocks).toEqual([]);
  });
});
