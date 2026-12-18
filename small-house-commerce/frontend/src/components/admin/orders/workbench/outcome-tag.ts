import type { TKey } from "@/lib/admin-i18n";
import type { AdminOrderListRow } from "@/lib/admin-api";

/**
 * The outcome tag next to the handling chip: what actually happened to the
 * order after the call, and where the parcel is now. The order status stays
 * the source of truth; this label only makes the result readable at a glance.
 */
export interface OutcomeTag {
  key: TKey;
  tone: string;
}

const TONE = {
  success: "bg-admin-success-soft text-admin-success",
  info: "bg-admin-info-soft text-admin-info",
  warning: "bg-admin-warning-soft text-admin-warning",
  error: "bg-admin-error-soft text-admin-error",
  neutral: "bg-admin-neutral-soft text-ink-secondary",
} as const;

const CONTACT_TAGS: Record<string, { key: TKey; tone: string }> = {
  NO_ANSWER: { key: "orders_outcome_no_answer", tone: TONE.warning },
  PHONE_OFF: { key: "orders_outcome_phone_off", tone: TONE.warning },
  WRONG_NUMBER: { key: "orders_outcome_wrong_number", tone: TONE.error },
  CALL_LATER: { key: "orders_outcome_call_later", tone: TONE.warning },
  WANTS_CANCEL: { key: "orders_outcome_wants_cancel", tone: TONE.error },
};

function logisticsTag(row: AdminOrderListRow): OutcomeTag | null {
  const logistics = row.logistics;
  if (!logistics) return null;
  const signal = `${logistics.problemType ?? ""} ${logistics.externalStatus ?? ""}`.toLowerCase();
  if (signal.includes("lost") || signal.includes("missing") || signal.includes("丢件")) {
    return { key: "orders_outcome_lost", tone: TONE.error };
  }
  if (
    signal.includes("timeout") ||
    signal.includes("overdue") ||
    signal.includes("delay") ||
    signal.includes("超时")
  ) {
    return { key: "orders_outcome_delayed", tone: TONE.warning };
  }
  switch (logistics.status) {
    case "FAILED_DELIVERY":
      return { key: "orders_outcome_failed_delivery", tone: TONE.error };
    case "RETURNING":
      return { key: "orders_outcome_returning", tone: TONE.warning };
    case "RETURNED":
      return { key: "orders_outcome_returned", tone: TONE.neutral };
    case "OUT_FOR_DELIVERY":
      return { key: "orders_outcome_out_for_delivery", tone: TONE.info };
    case "IN_TRANSIT":
    case "SHIPPED":
      return { key: "orders_outcome_shipping", tone: TONE.info };
    case "SIGNED":
      return { key: "orders_outcome_signed", tone: TONE.success };
    default:
      return null;
  }
}

export function outcomeTag(row: AdminOrderListRow): OutcomeTag | null {
  switch (row.orderStatus) {
    case "CANCELLED":
    case "DENIED":
      return { key: "orders_outcome_cancelled", tone: TONE.neutral };
    case "SIGNED":
      return { key: "orders_outcome_signed", tone: TONE.success };
    case "RETURNED":
    case "PARTIALLY_RETURNED":
      return { key: "orders_outcome_returned", tone: TONE.neutral };
    case "ABNORMAL":
    case "AFTER_SALES":
      return logisticsTag(row) ?? { key: "orders_outcome_abnormal", tone: TONE.error };
    case "SHIPPING":
      return logisticsTag(row) ?? { key: "orders_outcome_shipping", tone: TONE.info };
    default:
      break;
  }
  const logistics = logisticsTag(row);
  if (logistics) return logistics;
  if (row.verification.addressUpdated && row.confirmationStatus === "CONFIRMED") {
    return { key: "orders_outcome_address_updated", tone: TONE.success };
  }
  if (row.orderStatus === "CONFIRMED") {
    return { key: "orders_outcome_confirmed", tone: TONE.success };
  }
  const contact = row.verification.lastContactResult
    ? CONTACT_TAGS[row.verification.lastContactResult]
    : undefined;
  return contact ?? null;
}
