import { describe, expect, it } from "vitest";
import { orderItemStorefrontHref } from "./storefront-order-link";

describe("orderItemStorefrontHref", () => {
  it("links the line to the landing page the order came from, with the variant preselected", () => {
    expect(
      orderItemStorefrontHref(
        { productId: "prod-1", productSlug: "ergorock-x35", variantId: "variant-1" },
        { slug: "ergorock-x35-offer", productId: "prod-1" },
      ),
    ).toBe("/lp/ergorock-x35-offer?variant=variant-1");
  });

  it("falls back to the product page when the landing page belongs to another product", () => {
    expect(
      orderItemStorefrontHref(
        { productId: "prod-1", productSlug: "ergorock-x35", variantId: null },
        { slug: "another-offer", productId: "prod-2" },
      ),
    ).toBe("/products/ergorock-x35");
  });

  it("links the product page when the order carries no landing page", () => {
    expect(
      orderItemStorefrontHref(
        { productId: "prod-1", productSlug: "foldable-desk", variantId: "variant-9" },
        null,
      ),
    ).toBe("/products/foldable-desk?variant=variant-9");
  });

  it("returns null when the line no longer has a product slug", () => {
    expect(
      orderItemStorefrontHref(
        { productId: null, productSlug: null, variantId: null },
        null,
      ),
    ).toBeNull();
  });
});
