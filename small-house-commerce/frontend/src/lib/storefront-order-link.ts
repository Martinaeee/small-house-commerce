/** The fields an order line needs to point back at its storefront page. */
export interface OrderLineStorefrontFields {
  productId?: string | null;
  productSlug?: string | null;
  variantId?: string | null;
}

/** The landing page of an order, when the shopper bought from one. */
export interface OrderLandingPage {
  slug: string;
  productId: string;
}

/**
 * The page a shopper ordered this line from: the landing page the order was
 * placed on when it belongs to this product, otherwise the product's PDP.
 * The variant is preselected the same way the storefront routes read it.
 */
export function orderItemStorefrontHref(
  line: OrderLineStorefrontFields,
  landingPage: OrderLandingPage | null | undefined,
): string | null {
  const variant = line.variantId
    ? `?variant=${encodeURIComponent(line.variantId)}`
    : "";
  if (landingPage && (!line.productId || landingPage.productId === line.productId)) {
    return `/lp/${encodeURIComponent(landingPage.slug)}${variant}`;
  }
  if (!line.productSlug) return null;
  return `/products/${encodeURIComponent(line.productSlug)}${variant}`;
}
