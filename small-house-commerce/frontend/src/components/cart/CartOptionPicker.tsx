"use client";

import { useEffect, useState } from "react";
import type { CartItem, Product } from "@/lib/api";
import { fetchProduct } from "@/lib/productCache";
import { QuickAddView } from "./QuickAddView";
import { PlaceholderImage } from "@/components/ui/PlaceholderImage";
import { optimizedUploadImage } from "@/lib/image-url";
import { videoPlaybackUrl } from "@/lib/video-url";

/**
 * The cart line image slot, fed by the enriched summary's effective
 * thumbnail (Task 15) — never a product-by-slug fetch. The backend may
 * resolve a VIDEO (exact variant media → media-driver value → shared), so
 * the slot renders a muted, non-autoplaying <video> for those and falls back
 * to the shared placeholder when a line has no media at all.
 */
export function CartLineThumbnail({
  item,
  className = "h-14 w-14",
  placeholderLabel = "",
}: {
  item: CartItem;
  className?: string;
  placeholderLabel?: string;
}) {
  const thumb = item.thumbnail;
  return (
    <div
      className={`${className} shrink-0 overflow-hidden rounded-lg border border-border`}
    >
      {thumb ? (
        thumb.type === "VIDEO" ? (
          <video
            src={videoPlaybackUrl(thumb.url)}
            muted
            playsInline
            preload="metadata"
            aria-label={thumb.altText ?? item.productName}
            className="h-full w-full object-cover"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={optimizedUploadImage(thumb.url, 96)}
            alt={thumb.altText ?? ""}
            className="h-full w-full object-cover"
          />
        )
      ) : (
        <PlaceholderImage label={placeholderLabel} className="h-full w-full" />
      )}
    </div>
  );
}

/** "Color: Red · Size: Small", or the legacy variantName for old rows. */
export function lineOptionsLabel(item: CartItem): string {
  if (item.optionValues.length === 0) return item.variantName;
  return item.optionValues
    .map((value) => `${value.optionName}: ${value.label}`)
    .join(" · ");
}

/** The line's SKU → variant id, for the provider's prefilled deep-link state. */
function initialVariantIdFor(product: Product, item: CartItem): string | null {
  return (
    product.variants.find((variant) => variant.sku?.id === item.skuId)?.id ??
    null
  );
}

/**
 * Change Options inside the cart drawer. It reuses the same Add to Cart
 * picker (QuickAddView) prefilled with the line's variant and quantity, and
 * swaps the existing line with replaceItem on confirm.
 */
export function CartOptionPicker({
  item,
  onDone,
}: {
  item: CartItem;
  /** Called after confirm success; the drawer closes back to the cart. */
  onDone: () => void;
}) {
  const [product, setProduct] = useState<Product | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchProduct(item.productSlug).then((loaded) => {
      if (!alive) return;
      if (loaded === null) {
        setLoadFailed(true);
        return;
      }
      setProduct(loaded);
    });
    return () => {
      alive = false;
    };
  }, [item.productSlug]);

  if (loadFailed) {
    return (
      <div className="flex flex-1 flex-col justify-between">
        <p className="p-4 text-sm text-ink-secondary">
          Sorry, we couldn&apos;t load the options for this item. Please try
          again later.
        </p>
        <div className="border-t border-border p-4">
          <button
            type="button"
            data-testid="cart-picker-cancel"
            onClick={onDone}
            className="w-full rounded-lg border border-border py-2.5 text-sm font-semibold text-ink hover:border-ink"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="flex-1 p-4">
        <p className="text-sm text-ink-secondary">Loading options…</p>
      </div>
    );
  }

  return (
    <QuickAddView
      product={product}
      initialVariantId={initialVariantIdFor(product, item)}
      initialQuantity={item.quantity}
      changeItem={item}
      onAdded={onDone}
      onClose={onDone}
    />
  );
}
