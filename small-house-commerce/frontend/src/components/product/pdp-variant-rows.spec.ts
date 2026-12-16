import { describe, expect, it } from "vitest";
import type { Product } from "@/lib/api";
import { buildVariantRows, variantRowMedia } from "./pdp-variant-rows";

function productWith(options: Product["options"], variants: Product["variants"]): Product {
  return {
    options,
    variants,
    effectiveCoverMedia: {
      id: "cover",
      url: "/cover.jpg",
      type: "IMAGE",
      altText: "Cover photo",
      sortOrder: 0,
    },
    images: [],
  } as unknown as Product;
}

const values = (thumbnails: Record<string, string | null>) =>
  Object.entries(thumbnails).map(([id, thumbnailUrl], position) => ({
    id,
    label: id,
    position,
    swatchHex: null,
    thumbnailUrl,
    thumbnailAlt: thumbnailUrl ? `${id} thumb` : null,
  }));

describe("pdp variant rows", () => {
  it("keeps one row per active priced variant and skips disabled or unpriced ones", () => {
    const product = productWith(
      [],
      [
        {
          id: "ok",
          name: "Black / 80cm",
          position: 0,
          combinationKey: "color:black|size:80",
          optionValueIds: ["black", "80"],
          sku: {
            id: "sku-ok",
            skuCode: "OK",
            status: "ACTIVE",
            price: 3699,
            compareAtPrice: 4999,
            availableInventory: 6,
          },
        },
        {
          id: "disabled",
          name: "Black / 90cm",
          position: 1,
          combinationKey: "color:black|size:90",
          optionValueIds: ["black", "90"],
          sku: {
            id: "sku-disabled",
            skuCode: "DISABLED",
            status: "DISABLED",
            price: 3999,
            compareAtPrice: null,
            availableInventory: 5,
          },
        },
        {
          id: "unpriced",
          name: "White / 80cm",
          position: 2,
          combinationKey: "color:white|size:80",
          optionValueIds: ["white", "80"],
          sku: {
            id: "sku-unpriced",
            skuCode: "UNPRICED",
            status: "ACTIVE",
            price: null,
            compareAtPrice: null,
            availableInventory: 2,
          },
        },
        {
          id: "sold-out",
          name: "White / 90cm",
          position: 3,
          combinationKey: "color:white|size:90",
          optionValueIds: ["white", "90"],
          sku: {
            id: "sku-oos",
            skuCode: "OOS",
            status: "ACTIVE",
            price: 3999,
            compareAtPrice: 5799,
            availableInventory: 0,
          },
        },
      ],
    );

    expect(buildVariantRows(product)).toMatchObject([
      {
        variant: { id: "ok" },
        skuId: "sku-ok",
        price: 3699,
        compareAt: 4999,
        available: 6,
      },
      {
        variant: { id: "sold-out" },
        skuId: "sku-oos",
        price: 3999,
        compareAt: 5799,
        available: 0,
      },
    ]);
  });

  it("prefers the media-driver option thumbnail, then any option thumbnail, then the product cover", () => {
    const variant = {
      id: "v",
      name: "White / 90cm",
      position: 0,
      combinationKey: "color:white|size:90",
      optionValueIds: ["white", "90"],
      sku: null,
    };
    const withDriver = productWith(
      [
        {
          id: "color",
          kind: "COLOR",
          name: "Color",
          position: 0,
          presentation: "SWATCH",
          isMediaDriver: true,
          values: values({ white: "/white.jpg", black: "/black.jpg" }),
        },
        {
          id: "size",
          kind: "SIZE",
          name: "Size",
          position: 1,
          presentation: "IMAGE",
          isMediaDriver: false,
          values: values({ "90": "/size-90.jpg" }),
        },
      ],
      [variant],
    );
    expect(variantRowMedia(withDriver, variant)).toEqual({
      url: "/white.jpg",
      altText: "white thumb",
      isVariantThumbnail: true,
    });

    const withoutDriverThumb = productWith(
      [
        {
          id: "color",
          kind: "COLOR",
          name: "Color",
          position: 0,
          presentation: "SWATCH",
          isMediaDriver: true,
          values: values({ white: null, black: "/black.jpg" }),
        },
        {
          id: "size",
          kind: "SIZE",
          name: "Size",
          position: 1,
          presentation: "IMAGE",
          isMediaDriver: false,
          values: values({ "90": "/size-90.jpg" }),
        },
      ],
      [variant],
    );
    expect(variantRowMedia(withoutDriverThumb, variant)).toEqual({
      url: "/size-90.jpg",
      altText: "90 thumb",
      isVariantThumbnail: true,
    });

    const noOptionThumb = productWith(
      [
        {
          id: "color",
          kind: "COLOR",
          name: "Color",
          position: 0,
          presentation: "SWATCH",
          isMediaDriver: true,
          values: values({ white: null }),
        },
      ],
      [variant],
    );
    expect(variantRowMedia(noOptionThumb, variant)).toEqual({
      url: "/cover.jpg",
      altText: "Cover photo",
      isVariantThumbnail: false,
    });
  });

  it("prefers the combination's own thumbnail over option thumbnails and cover", () => {
    const variant = {
      id: "combo",
      name: "White / 90cm",
      position: 0,
      combinationKey: "color:white|size:90",
      optionValueIds: ["white", "90"],
      thumbnail: {
        type: "IMAGE" as const,
        url: "/combo-white-90.jpg",
        altText: null,
      },
      sku: null,
    };
    const product = productWith(
      [
        {
          id: "color",
          kind: "COLOR",
          name: "Color",
          position: 0,
          presentation: "SWATCH",
          isMediaDriver: true,
          values: values({ white: "/white.jpg" }),
        },
        {
          id: "size",
          kind: "SIZE",
          name: "Size",
          position: 1,
          presentation: "IMAGE",
          isMediaDriver: false,
          values: values({ "90": "/size-90.jpg" }),
        },
      ],
      [variant],
    );
    expect(variantRowMedia(product, variant)).toEqual({
      url: "/combo-white-90.jpg",
      altText: "White / 90cm",
      isVariantThumbnail: true,
    });

    const withoutComboThumbnail = productWith(product.options, [
      { ...variant, thumbnail: { type: "IMAGE", url: "", altText: null } },
    ]);
    expect(variantRowMedia(withoutComboThumbnail, withoutComboThumbnail.variants[0]!)).toEqual({
      url: "/white.jpg",
      altText: "white thumb",
      isVariantThumbnail: true,
    });
  });
});
