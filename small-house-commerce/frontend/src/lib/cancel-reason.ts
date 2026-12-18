import type { TKey } from "@/lib/admin-i18n";

export const CANCEL_REASON_CODES = [
  "CUSTOMER_NOT_NEEDED",
  "UNREACHABLE",
  "WRONG_NUMBER",
  "DUPLICATE",
  "PRICE_SHIPPING",
  "BOUGHT_ELSEWHERE",
  "OTHER",
] as const;

export type CancelReasonCode = (typeof CANCEL_REASON_CODES)[number];

export const CANCEL_REASON_KEY: Record<CancelReasonCode, TKey> = {
  CUSTOMER_NOT_NEEDED: "orders_cancel_reason_CUSTOMER_NOT_NEEDED",
  UNREACHABLE: "orders_cancel_reason_UNREACHABLE",
  WRONG_NUMBER: "orders_cancel_reason_WRONG_NUMBER",
  DUPLICATE: "orders_cancel_reason_DUPLICATE",
  PRICE_SHIPPING: "orders_cancel_reason_PRICE_SHIPPING",
  BOUGHT_ELSEWHERE: "orders_cancel_reason_BOUGHT_ELSEWHERE",
  OTHER: "orders_cancel_reason_OTHER",
};
