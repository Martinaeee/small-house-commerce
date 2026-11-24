import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Product, ProductMediaSet } from "@/lib/api";
import { PdpPurchaseProvider } from "./PdpPurchaseProvider";
import { PdpVariantRail } from "./PdpMobilePresentation";

/**
 * The quick-variant rail used to sit ON TOP of the gallery photo: an
 * absolutely-positioned, translucent bar pinned to the image's bottom edge.
 * Shoppers reported it covering the picture. The rail now renders BELOW the
 * gallery (a normal flow block), JD-style, so the photo is never obstructed.
 */

const sharedMedia: ProductMediaSet = {
  resolvedScope: "SHARED",
  media: [{ id: "shared-1", url: "/shared.jpg", type: "IMAGE", altText: null, sortOrder: 0 }],
  catalogGraphVersion: 7,
};

function buildProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: "product-1",
    name: "Chair",
    slug: "chair",
    description: null,
    tagline: null,
    categoryId: "category-1",
    ratingAverage: null,
    reviewCount: 0,
    room: null,
    internalRole: null,
    solutions: [],
    materials: null,
    width: null,
    height: null,
    depth: null,
    foldedWidth: null,
    foldedHeight: null,
    foldedDepth: null,
    features: null,
    catalogGraphVersion: 7,
    options: [
      {
        id: "color",
        kind: "COLOR",
        name: "Color",
        position: 0,
        presentation: "SWATCH",
        isMediaDriver: true,
        values: [
          { id: "black", label: "Black", position: 0, swatchHex: "#111111", thumbnailUrl: "/black.jpg", thumbnailAlt: null },
          { id: "white", label: "White", position: 1, swatchHex: null, thumbnailUrl: "/white.jpg", thumbnailAlt: null },
        ],
      },
    ],
    variants: [
      {
        id: "v-black", name: "Black", position: 0, combinationKey: "color:black", optionValueIds: ["black"],
        sku: { id: "sku-black", skuCode: "BLACK", status: "ACTIVE", price: 100, compareAtPrice: null, availableInventory: 5 },
      },
      {
        id: "v-white", name: "White", position: 1, combinationKey: "color:white", optionValueIds: ["white"],
        sku: { id: "sku-white", skuCode: "WHITE", status: "ACTIVE", price: 100, compareAtPrice: null, availableInventory: 5 },
      },
    ],
    defaultDisplayVariantId: "v-black",
    effectiveCoverMedia: sharedMedia.media[0],
    images: sharedMedia.media,
    initialMediaSet: sharedMedia,
    availableMediaScopes: { optionValueIds: [], variantIds: [] },
    detailBlocks: [],
    ...overrides,
  };
}

function renderRail(product: Product = buildProduct()) {
  return render(
    <PdpPurchaseProvider product={product} initialVariantId="v-black">
      <PdpVariantRail onOpen={vi.fn()} />
    </PdpPurchaseProvider>,
  );
}

describe("PdpVariantRail layout contract", () => {
  it("no longer styles itself as an overlay pinned over the gallery", () => {
    const css = readFileSync(path.resolve(__dirname, "PdpMobile.module.css"), "utf8");
    const rule = css.match(/\.rail\s*\{([^}]*)\}/)?.[1] ?? "";

    expect(rule).not.toMatch(/position:\s*absolute/);
    expect(rule).not.toMatch(/backdrop-filter/);
    // Below-the-image placement means a solid surface: it sits on the page
    // background next to the price block, not glass over a photo.
    expect(rule).toMatch(/background:\s*var\(--color-card\)/);
  });

  it("spans the full phone width like the JD selector bar", () => {
    const css = readFileSync(path.resolve(__dirname, "PdpMobile.module.css"), "utf8");
    const rule = css.match(/\.rail\s*\{([^}]*)\}/)?.[1] ?? "";

    // Full-bleed: the bar cancels the page gutter instead of floating as an
    // inset card, and it has square edges against the photo above.
    expect(rule).toMatch(/margin:\s*0\s*-1rem/);
    expect(rule).not.toMatch(/border-radius/);
  });
});

describe("PdpVariantRail", () => {
  it("renders the first option's values as chips with the default selection pressed", () => {
    renderRail();

    expect(screen.getByLabelText("Quick variant selection")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Black" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "White" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Choose product options" })).toBeTruthy();
  });

  it("switches the selected chip when the shopper taps another value", async () => {
    renderRail();

    await userEvent.click(screen.getByRole("button", { name: "White" }));

    expect(screen.getByRole("button", { name: "White" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Black" })).toHaveAttribute("aria-pressed", "false");
  });

  it("stays hidden when the product has nothing to choose between", () => {
    renderRail(buildProduct({
      options: [],
      variants: [{
        id: "v-only", name: "Default", position: 0, combinationKey: "", optionValueIds: [],
        sku: { id: "sku-only", skuCode: "ONLY", status: "ACTIVE", price: 100, compareAtPrice: null, availableInventory: 5 },
      }],
      defaultDisplayVariantId: "v-only",
    }));

    expect(screen.queryByLabelText("Quick variant selection")).toBeNull();
  });
});
