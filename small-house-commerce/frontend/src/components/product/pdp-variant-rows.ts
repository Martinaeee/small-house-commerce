import type { Product, StorefrontProductVariant } from "@/lib/api";
import { productCoverMedia } from "@/lib/product-cover";
import { comparePositionThenId } from "@/lib/product-selection";

export interface VariantRowMedia {
  url: string;
  altText: string | null;
  /** True when the image is specific to the variant, not the product cover. */
  isVariantThumbnail: boolean;
}

export interface VariantRow {
  variant: StorefrontProductVariant;
  skuId: string;
  price: number;
  compareAt: number | null;
  available: number;
  preorder: boolean;
  estimatedArrivalDate: string | null;
  media: VariantRowMedia | null;
}

/**
 * Row thumbnail: the combination's own thumbnail first, then the media-driver
 * option value's image, then any option value image on the variant (e.g. SIZE
 * diagrams), then the product cover.
 */
export function variantRowMedia(
  product: Product,
  variant: StorefrontProductVariant,
): VariantRowMedia | null {
  const combinationThumbnailUrl = variant.thumbnail?.url?.trim();
  if (combinationThumbnailUrl) {
    return {
      url: combinationThumbnailUrl,
      altText: variant.thumbnail?.altText ?? variant.name,
      isVariantThumbnail: true,
    };
  }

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
      isVariantThumbnail: true,
    };
  }

  const cover = productCoverMedia(product);
  return cover
    ? { url: cover.url, altText: cover.altText, isVariantThumbnail: false }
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
        preorder: sku.preorder ?? false,
        estimatedArrivalDate: sku.estimatedArrivalDate ?? null,
        media: variantRowMedia(product, variant),
      },
    ];
  });
}
