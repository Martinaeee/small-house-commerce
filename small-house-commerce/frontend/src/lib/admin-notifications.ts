export const ADMIN_NOTIFICATION_HREFS = {
  ORDER_NEEDS_REVIEW: "/admin/orders?confirmation=NEEDS_REVIEW",
  ORDER_UNCONFIRMED: "/admin/orders?confirmation=UNCONFIRMED",
  PRODUCT_MISSING_MEDIA: "/admin/products?attention=missing_media",
  PRODUCT_NO_PRICED_SKU: "/admin/products?attention=no_priced_sku",
  PRODUCT_INCOMPLETE_SHIPPING:
    "/admin/products?attention=incomplete_shipping",
  PRODUCT_STALE_DRAFT: "/admin/products?attention=stale_draft",
  PRODUCT_LOW_STOCK: "/admin/products?attention=low_stock",
  REVIEW_HELPFUL_UNREAD: "/admin/notifications",
  REVIEW_REPORT_UNREAD: "/admin/notifications",
  PRODUCT_QUESTION_UNREAD: "/admin/notifications",
  CUSTOMER_REVIEW_UNREAD: "/admin/notifications",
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

export const ADMIN_ACTIVITY_KINDS = [
  "REVIEW_HELPFUL",
  "REVIEW_REPORT",
  "PRODUCT_QUESTION",
  "CUSTOMER_REVIEW",
] as const;

export type AdminActivityKind = (typeof ADMIN_ACTIVITY_KINDS)[number];

export const ACTIVITY_NOTIFICATION_KINDS: readonly AdminNotificationKind[] = [
  "REVIEW_HELPFUL_UNREAD",
  "REVIEW_REPORT_UNREAD",
  "PRODUCT_QUESTION_UNREAD",
  "CUSTOMER_REVIEW_UNREAD",
];

export const ACTIVITY_KIND_LABEL_KEYS: Record<AdminActivityKind, string> = {
  REVIEW_HELPFUL: "admin_notifications_REVIEW_HELPFUL_UNREAD",
  REVIEW_REPORT: "admin_notifications_REVIEW_REPORT_UNREAD",
  PRODUCT_QUESTION: "admin_notifications_PRODUCT_QUESTION_UNREAD",
  CUSTOMER_REVIEW: "admin_notifications_CUSTOMER_REVIEW_UNREAD",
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

const INVALID_RESPONSE = "Invalid admin notifications response";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNotificationKind(value: unknown): value is AdminNotificationKind {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(ADMIN_NOTIFICATION_HREFS, value)
  );
}

function invalidResponse(): never {
  throw new Error(INVALID_RESPONSE);
}

export function adminNotificationHref(
  item: AdminNotificationItem,
): string | null {
  if (!isNotificationKind(item.kind)) return null;

  const href = ADMIN_NOTIFICATION_HREFS[item.kind];
  return item.href === href ? href : null;
}

export function parseAdminNotificationsResponse(
  value: unknown,
): AdminNotificationsResponse {
  if (!isRecord(value) || !Array.isArray(value.items)) invalidResponse();
  if (
    !Number.isInteger(value.totalCount) ||
    (value.totalCount as number) < 0
  ) {
    invalidResponse();
  }

  const seen = new Set<AdminNotificationKind>();
  const items = value.items.map((rawItem) => {
    if (!isRecord(rawItem) || !isNotificationKind(rawItem.kind)) {
      invalidResponse();
    }
    if (
      !Number.isInteger(rawItem.count) ||
      (rawItem.count as number) < 0 ||
      seen.has(rawItem.kind)
    ) {
      invalidResponse();
    }

    const href = ADMIN_NOTIFICATION_HREFS[rawItem.kind];
    if (rawItem.href !== href) invalidResponse();

    seen.add(rawItem.kind);
    return {
      kind: rawItem.kind,
      count: rawItem.count as number,
      href,
    };
  });

  const totalCount = value.totalCount as number;
  if (items.reduce((sum, item) => sum + item.count, 0) !== totalCount) {
    invalidResponse();
  }

  return { totalCount, items };
}

function isActivityKind(value: unknown): value is AdminActivityKind {
  return (
    typeof value === "string" &&
    (ADMIN_ACTIVITY_KINDS as readonly string[]).includes(value)
  );
}

export function parseAdminActivitiesResponse(
  value: unknown,
): AdminActivitiesResponse {
  if (!isRecord(value) || !Array.isArray(value.items)) invalidResponse();
  if (
    !Number.isInteger(value.unreadCount) ||
    (value.unreadCount as number) < 0
  ) {
    invalidResponse();
  }

  const items = value.items.map((rawItem) => {
    if (!isRecord(rawItem)) invalidResponse();
    if (typeof rawItem.id !== "string" || !isActivityKind(rawItem.kind)) {
      invalidResponse();
    }
    if (typeof rawItem.createdAt !== "string" || typeof rawItem.href !== "string") {
      invalidResponse();
    }
    if (
      rawItem.productId !== null &&
      typeof rawItem.productId !== "string"
    ) {
      invalidResponse();
    }
    if (
      rawItem.productName !== null &&
      typeof rawItem.productName !== "string"
    ) {
      invalidResponse();
    }
    if (
      rawItem.productSlug !== null &&
      typeof rawItem.productSlug !== "string"
    ) {
      invalidResponse();
    }
    if (rawItem.summary !== null && typeof rawItem.summary !== "string") {
      invalidResponse();
    }
    return {
      id: rawItem.id,
      kind: rawItem.kind,
      productId: rawItem.productId as string | null,
      productName: rawItem.productName as string | null,
      productSlug: rawItem.productSlug as string | null,
      summary: rawItem.summary as string | null,
      createdAt: rawItem.createdAt,
      href: rawItem.href,
    };
  });

  return { unreadCount: value.unreadCount as number, items };
}

export function parseMarkReadResponse(value: unknown): { marked: number } {
  if (
    !isRecord(value) ||
    !Number.isInteger(value.marked) ||
    (value.marked as number) < 0
  ) {
    invalidResponse();
  }
  return { marked: value.marked as number };
}
