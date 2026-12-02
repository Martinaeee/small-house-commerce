import type { ReactNode } from "react";

/**
 * DESIGN_SYSTEM §18 Price Component.
 * Current price, strikethrough compare-at price, and a sale badge (promotion
 * colour §5.6, used ONLY for discounts).
 */

interface PriceBoxProps {
  price: number | null;
  compareAtPrice?: number | null;
  /** PHP formatting is the only formatting here; prices come from the API. */
  currency?: string;
  size?: "md" | "lg";
  showSavings?: boolean;
  /** Keep the compare-at price while optionally omitting the percentage badge. */
  showDiscountBadge?: boolean;
  /**
   * Render a live discount's price in the sale red (campaign cards only).
   * Undiscounted prices stay ink regardless of this flag.
   */
  saleHighlight?: boolean;
  /**
   * Always render the current price in the sale red, discount or not. The
   * product page sets this so its price reads like a storefront price tag;
   * the compare-at stays muted and struck through.
   */
  forceSaleColor?: boolean;
  /**
   * Drop the sale badge below the sm breakpoint. The sticky buy bar sets this
   * so its narrow phone layout keeps the price and strikethrough while making
   * room for both purchase actions.
   */
  hideDiscountBadgeOnMobile?: boolean;
}

export function formatPrice(value: number, currency = "₱"): string {
  return `${currency}${value.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function PriceBox({
  price,
  compareAtPrice,
  currency = "₱",
  size = "md",
  showSavings = false,
  showDiscountBadge = true,
  hideDiscountBadgeOnMobile = false,
  saleHighlight = false,
  forceSaleColor = false,
}: PriceBoxProps) {
  if (price === null) return null;

  const hasDiscount =
    compareAtPrice !== null && compareAtPrice !== undefined && compareAtPrice > price;
  const discountPct = hasDiscount
    ? Math.round(((compareAtPrice - price) / compareAtPrice) * 100)
    : null;

  return (
    <div className={`flex flex-wrap items-baseline ${showSavings ? "gap-x-2 gap-y-1" : "gap-2"}`}>
      <span className={`${size === "lg" ? "whitespace-nowrap text-2xl" : "text-lg"} font-bold ${forceSaleColor || (hasDiscount && saleHighlight) ? "text-sale" : "text-ink"}`} data-testid="price">
        {formatPrice(price, currency)}
      </span>
      {hasDiscount && (
        <>
          <span className="text-sm text-ink-muted line-through">
            {formatPrice(compareAtPrice!, currency)}
          </span>
          {showDiscountBadge && <span
            className={`rounded bg-sale px-1.5 py-0.5 text-xs font-semibold text-white ${
              hideDiscountBadgeOnMobile ? "hidden sm:inline" : ""
            }`}
          >
            {discountPct}% OFF
          </span>}
          {showSavings && (
            <span className="whitespace-nowrap text-xs font-medium text-sale">
              Save {formatPrice(compareAtPrice! - price, currency)}
            </span>
          )}
        </>
      )}
    </div>
  );
}

export function PriceBoxSkeleton(): ReactNode {
  return (
    <div className="flex items-baseline gap-2">
      <div className="h-5 w-20 animate-pulse rounded bg-border" />
      <div className="h-4 w-14 animate-pulse rounded bg-border/60" />
    </div>
  );
}
