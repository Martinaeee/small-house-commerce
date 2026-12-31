export const ADMIN_NOTIFICATION_HREFS = {
  ORDER_NEEDS_REVIEW: '/admin/orders?confirmation=NEEDS_REVIEW',
  ORDER_UNCONFIRMED: '/admin/orders?confirmation=UNCONFIRMED',
  PRODUCT_MISSING_MEDIA: '/admin/products?attention=missing_media',
  PRODUCT_NO_PRICED_SKU: '/admin/products?attention=no_priced_sku',
  PRODUCT_INCOMPLETE_SHIPPING:
    '/admin/products?attention=incomplete_shipping',
  PRODUCT_STALE_DRAFT: '/admin/products?attention=stale_draft',
  PRODUCT_LOW_STOCK: '/admin/products?attention=low_stock',
  REVIEW_HELPFUL_UNREAD: '/admin/notifications',
  REVIEW_REPORT_UNREAD: '/admin/notifications',
  PRODUCT_QUESTION_UNREAD: '/admin/notifications',
  CUSTOMER_REVIEW_UNREAD: '/admin/notifications',
} as const;

export type AdminNotificationKind = keyof typeof ADMIN_NOTIFICATION_HREFS;

export interface AdminNotificationItem {
  kind: AdminNotificationKind;
  count: number;
  href: (typeof ADMIN_NOTIFICATION_HREFS)[AdminNotificationKind];
}

export interface AdminNotificationsResponse {
  totalCount: number;
  items: AdminNotificationItem[];
}

/** Storefront interactions surfaced in the bell as unread activity counts. */
export const ADMIN_ACTIVITY_KINDS = [
  'REVIEW_HELPFUL',
  'REVIEW_REPORT',
  'PRODUCT_QUESTION',
  'CUSTOMER_REVIEW',
] as const;

export type AdminActivityKind = (typeof ADMIN_ACTIVITY_KINDS)[number];

export const ACTIVITY_NOTIFICATION_KIND: Record<
  AdminActivityKind,
  AdminNotificationKind
> = {
  REVIEW_HELPFUL: 'REVIEW_HELPFUL_UNREAD',
  REVIEW_REPORT: 'REVIEW_REPORT_UNREAD',
  PRODUCT_QUESTION: 'PRODUCT_QUESTION_UNREAD',
  CUSTOMER_REVIEW: 'CUSTOMER_REVIEW_UNREAD',
};

export interface AdminActivityItem {
  id: string;
  kind: AdminActivityKind;
  productId: string | null;
  productName: string | null;
  productSlug: string | null;
  summary: string | null;
  createdAt: string;
  href: string;
}

export interface AdminActivitiesResponse {
  unreadCount: number;
  items: AdminActivityItem[];
}

export function adminActivityHref(
  kind: AdminActivityKind,
  productId: string | null,
): string {
  if (kind === 'PRODUCT_QUESTION') {
    return productId
      ? `/admin/faq?view=product&product=${encodeURIComponent(productId)}`
      : '/admin/faq?view=product';
  }
  return productId
    ? `/admin/products/${encodeURIComponent(productId)}/reviews`
    : '/admin/products';
}
