import type { AdminOrderListRow } from "@/lib/admin-api";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import { paymentMethodLabel } from "./columns";

export type AdminOrderPaymentRow = Pick<
  AdminOrderListRow,
  "paymentMethod" | "paymentChannel" | "paymentStatus"
>;

export const PAYMENT_STATUS_LABEL_KEY: Record<string, TKey> = {
  COD_PENDING: "orders_payment_status_COD_PENDING",
  COLLECTED: "orders_payment_status_COLLECTED",
  SETTLEMENT_PENDING: "orders_payment_status_SETTLEMENT_PENDING",
  SETTLED: "orders_payment_status_SETTLED",
  ONLINE_PENDING: "orders_payment_status_ONLINE_PENDING",
  PAID: "orders_payment_status_PAID",
  FAILED: "orders_payment_status_FAILED",
  REFUNDED: "orders_payment_status_REFUNDED",
  PARTIALLY_REFUNDED: "orders_payment_status_PARTIALLY_REFUNDED",
};

type PaymentTone = "green" | "amber" | "red" | "neutral";

const PAYMENT_STATUS_TONE: Record<string, PaymentTone> = {
  PAID: "green",
  COLLECTED: "green",
  SETTLED: "green",
  ONLINE_PENDING: "amber",
  FAILED: "red",
  REFUNDED: "red",
  PARTIALLY_REFUNDED: "red",
  COD_PENDING: "neutral",
  SETTLEMENT_PENDING: "neutral",
};

const TONE_CLASS: Record<PaymentTone, string> = {
  green: "bg-admin-success-soft text-admin-success",
  amber: "bg-admin-warning-soft text-admin-warning",
  red: "bg-admin-error-soft text-admin-error",
  neutral: "bg-admin-neutral-soft text-ink-secondary",
};

const ONLINE_STATUSES = new Set([
  "ONLINE_PENDING",
  "PAID",
  "FAILED",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
]);

/** "GCash · 未支付", "COD · 待收款" — the method and payment state in one mark. */
export function paymentStatusLabel(
  row: AdminOrderPaymentRow,
  t: (key: TKey) => string,
): string {
  const key = PAYMENT_STATUS_LABEL_KEY[row.paymentStatus];
  const statusLabel = key ? t(key) : row.paymentStatus;
  const online =
    row.paymentMethod === "SUNRATE" ||
    (row.paymentMethod !== "COD" && ONLINE_STATUSES.has(row.paymentStatus));
  if (online) return `${paymentMethodLabel(row)} · ${statusLabel}`;
  if (row.paymentMethod === "COD") return `COD · ${statusLabel}`;
  return statusLabel;
}

export function PaymentStatusBadge({
  row,
  className,
}: {
  row: AdminOrderPaymentRow;
  className?: string;
}) {
  const { t } = useAdminI18n();
  const tone = PAYMENT_STATUS_TONE[row.paymentStatus] ?? "neutral";
  return (
    <span
      data-testid="order-payment-status"
      data-payment-status={row.paymentStatus}
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE_CLASS[tone]}${
        className ? ` ${className}` : ""
      }`}
    >
      {paymentStatusLabel(row, t)}
    </span>
  );
}
