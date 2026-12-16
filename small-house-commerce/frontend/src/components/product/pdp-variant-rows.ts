import type { Product, StorefrontProductVariant } from "@/lib/api";
import { productCoverMedia } from "@/lib/product-cover";
import { comparePositionThenId } from "@/lib/product-selection";

export interface VariantRowMedia {
  url: string;
  altText: string | null;
  /** True when the image comes from the variant's option value, not the product cover. */
  isOptionThumbnail: boolean;
}

export interface VariantRow {
  variant: StorefrontProductVariant;
  skuId: string;
  price: number;
  compareAt: number | null;
  available: number;
  media: VariantRowMedia | null;
}

/**
 * Row thumbnail: the media-driver option value's image first, then any option
 * value image on the variant (e.g. SIZE diagrams), then the product cover.
 */
export function variantRowMedia(
  product: Product,
  variant: StorefrontProductVariant,
): VariantRowMedia | null {
  const options = [...product.options].sort(comparePositionThenId);
  const candidates = options
    .map((option) => ({
      option,
      value: option.values.find((candidate) =>
        variant.optionValueIds.includes(candidate.id),
      ),
    }))
    .filter(({ value }) => value?.thumbnailUrl);

  const mediaDriver = candidates.find(({ option }) => option.isMediaDriver);
  const chosen = mediaDriver ?? candidates[0];
  if (chosen?.value?.thumbnailUrl) {
    return {
      url: chosen.value.thumbnailUrl,
      altText: chosen.value.thumbnailAlt ?? chosen.value.label,
      isOptionThumbnail: true,
    };
  }

  const cover = productCoverMedia(product);
  return cover
    ? { url: cover.url, altText: cover.altText, isOptionThumbnail: false }
    : null;
}

/** One sellable style per active, priced variant, keeping catalog order. */
export function buildVariantRows(product: Product): VariantRow[] {
  return product.variants.flatMap((variant) => {
    const sku = variant.sku;
    if (!sku || sku.status !== "ACTIVE" || sku.price === null) return [];
    return [
      {
        variant,
        skuId: sku.id,
        price: sku.price,
        compareAt: sku.compareAtPrice,
        available: sku.availableInventory,
        media: variantRowMedia(product, variant),
      },
    ];
  });
}
