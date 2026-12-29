"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/admin/Badge";
import {
  adminApi,
  type AdminHandoverSummary,
  type AdminOrderDetail,
  type AdminOrderListRow,
  type AdminShipment,
  type AdminVerificationState,
} from "@/lib/admin-api";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import { errorStatus } from "@/lib/admin-auth";
import { placementLabel } from "@/lib/placement-label";
import { paymentMethodLabel } from "./columns";
import { OrderProcessTimes } from "./OrderProcessTimes";
import { CustomerHistoryBlock } from "../HistoryPanels";
import { VerificationChecklist } from "../VerificationChecklist";
import {
  fullDateTime,
  peso,
  pesoExact,
  waitingAge,
} from "./format";
import { useCustomerHistory } from "./useCustomerHistory";
import { LogisticsEventDialog } from "./LogisticsEventDialog";
import { ReturnAcceptanceDialog } from "./ReturnAcceptanceDialog";
import { JtTracePanel } from "./JtTracePanel";
import { JtLabelButton } from "./JtLabelButton";
import { CodStatusDialog } from "./CodStatusDialog";
import { LogisticsCostPanel } from "./LogisticsCostPanel";
import { LOGISTICS_STATUS_KEYS } from "./logistics-labels";

export type DrawerTab = "overview" | "verify" | "customer" | "goods" | "history";

export interface OrderDrawerProps {
  row: AdminOrderListRow | null;
  onClose: () => void;
  staff: { id: string; name: string | null }[];
  onOpenHistory: () => void;
  onOpenCustomer: () => void;
  onOpenOrder?: (orderId: string) => void;
  onAssign: () => void;
  onConfirm: () => void;
  canConfirm: boolean;
  canReconcileCod?: boolean;
  canVerify?: boolean;
  canAssignVerification?: boolean;
  canCancel?: boolean;
  confirmBlockedReason: string | null;
  canHandover: boolean;
  canShip: boolean;
  canViewCost?: boolean;
  canRecheckCost?: boolean;
  onOpenHandover: () => void;
  onOpenShip: () => void;
  onOpenSign: () => void;
  /** Called after a write from inside the drawer, so the list can reload. */
  onChanged?: () => void;
}

const SHIPMENT_STATUS_KEYS: Record<AdminShipment["status"], TKey> = {
  SHIPPING: "orders_shipment_in_transit",
  SIGNED: "orders_shipment_signed",
  CANCELLED: "orders_shipment_status_cancelled",
  RETURNED: "orders_shipment_status_returned",
  PARTIALLY_RETURNED: "orders_shipment_status_partially_returned",
};

function shipmentLabel(shipment: AdminShipment): string {
  return `${shipment.carrier}${
    shipment.trackingNumber ? ` · ${shipment.trackingNumber}` : ` · ${shipment.id.slice(0, 8)}`
  }`;
}

/** The section heading of the drawer: small, quiet, uppercase. */
function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mb-2 text-[11.5px] font-bold uppercase tracking-[.06em] text-ink-muted">
      {children}
    </h3>
  );
}

export function OrderDrawer({
  row,
  onClose,
  staff,
  onOpenHistory,
  onOpenCustomer,
  onOpenOrder,
  onAssign,
  onConfirm,
  canConfirm,
  canReconcileCod = false,
  canVerify = true,
  canAssignVerification = true,
  canCancel = false,
  confirmBlockedReason,
  canHandover,
  canShip,
  canViewCost = false,
  canRecheckCost = false,
  onOpenHandover,
  onOpenShip,
  onOpenSign,
  onChanged,
}: OrderDrawerProps) {
  const { t } = useAdminI18n();
  // A picked-up or shipped order opens on the warehouse actions, not on the
  // facts the operator already decided. The page remounts the drawer per
  // order, so a new row starts again from its own first tab.
  const [tab, setTab] = useState<DrawerTab>(() => {
    if (!row) return "overview";
    if (row.orderStatus === "CONFIRMED" || row.orderStatus === "SHIPPING") return "goods";
    if (
      row.verification?.assigned &&
      row.verification.done < row.verification.total &&
      ["NEW", "PENDING", "QUESTION"].includes(row.orderStatus)
    ) {
      return "verify";
    }
    return "overview";
  });
  // The checklist belongs to one order: the id keeps a stale answer of the
  // previous order out of the drawer.
  const [verification, setVerification] = useState<{
    orderId: string;
    state: AdminVerificationState;
  } | null>(null);
  const [fulfillment, setFulfillment] = useState<{
    orderId: string;
    summary: AdminHandoverSummary;
    detail: AdminOrderDetail;
  } | null>(null);
  // Bumped after a carrier event is recorded so the timeline refetches.
  const [fulfillmentVersion, setFulfillmentVersion] = useState(0);
  const [logisticsShipment, setLogisticsShipment] = useState<AdminShipment | null>(null);
  // J&T trace manual refresh: one shipment at a time, with its error kept
  // beside the panel so a rejection is never silent.
  const [jtTraceBusy, setJtTraceBusy] = useState<string | null>(null);
  const [jtTraceError, setJtTraceError] = useState<Record<string, string>>({});
  // Actual carrier cost per shipment: the operator's calibration input
  // against the estimates.
  const [costDraft, setCostDraft] = useState<{ shipmentId: string; value: string } | null>(null);
  const [costSaving, setCostSaving] = useState(false);
  const [costError, setCostError] = useState<{ shipmentId: string; message: string } | null>(null);
  // The operator's on-demand SUNRATE query: one at a time, with its answer
  // kept beside the button so a rejection is never silent.
  const [paymentQuery, setPaymentQuery] = useState<{
    busy: boolean;
    message: string | null;
    ok: boolean;
  }>({ busy: false, message: null, ok: false });
  const [returnOpen, setReturnOpen] = useState(false);
  const [codDialogOpen, setCodDialogOpen] = useState(false);

  // A pending online payment is only late compared with the clock, so the
  // comparison happens in an effect rather than during render.
  const [onlinePendingOver30Minutes, setOnlinePendingOver30Minutes] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      await Promise.resolve();
      if (!alive) return;
      setOnlinePendingOver30Minutes(
        Boolean(
          row &&
            row.paymentStatus === "ONLINE_PENDING" &&
            Date.now() - new Date(row.createdAt).getTime() > 30 * 60 * 1000,
        ),
      );
    })();
    return () => {
      alive = false;
    };
  }, [row]);

  const orderId = row?.id ?? null;
  const phone = row?.customer?.normalizedPhone ?? null;
  const { data: customer } = useCustomerHistory(phone, tab === "customer");

  useEffect(() => {
    if (!orderId) return;
    let active = true;
    adminApi
      .orderVerification(orderId)
      .then((state) => {
        if (active) setVerification({ orderId, state });
      })
      .catch(() => {
        // The checklist stays empty; the drawer shows the order facts.
      });
    return () => {
      active = false;
    };
  }, [orderId]);

  useEffect(() => {
    // The overview also needs the detail: it shows the gateway attempts of
    // an online payment, and the goods tab the fulfillment facts.
    if (!orderId || (tab !== "goods" && tab !== "overview")) return;
    let active = true;
    Promise.all([adminApi.handoverSummary(orderId), adminApi.getOrder(orderId)])
      .then(([summary, detail]) => {
        if (active) setFulfillment({ orderId, summary, detail });
      })
      .catch(() => {
        // The items still render; the fulfillment block stays empty.
      });
    return () => {
      active = false;
    };
  }, [orderId, tab, fulfillmentVersion]);

  async function refreshJtTrace(shipmentId: string) {
    setJtTraceBusy(shipmentId);
    setJtTraceError((current) => {
      const next = { ...current };
      delete next[shipmentId];
      return next;
    });
    try {
      await adminApi.refreshJtTrace(shipmentId);
      onChanged?.();
      setFulfillmentVersion((version) => version + 1);
    } catch (err) {
      const message =
        errorStatus(err) === 429
          ? t("orders_jt_refresh_too_soon")
          : err instanceof Error
            ? err.message
            : t("orders_jt_refresh_failed");
      setJtTraceError((current) => ({
        ...current,
        [shipmentId]: message,
      }));
    } finally {
      setJtTraceBusy((current) => (current === shipmentId ? null : current));
    }
  }

  async function recheckShippingCost(): Promise<void> {
    if (!orderId) return;
    await adminApi.recheckShippingCost(orderId);
    onChanged?.();
    setFulfillmentVersion((version) => version + 1);
  }

  async function saveShipmentCost(shipmentId: string): Promise<void> {
    if (!orderId || !costDraft || costDraft.shipmentId !== shipmentId || costSaving) return;
    const raw = costDraft.value.trim();
    if (raw !== "" && !/^\d+(\.\d{1,2})?$/.test(raw)) {
      setCostError({ shipmentId, message: t("orders_shipment_cost_invalid") });
      return;
    }
    setCostSaving(true);
    setCostError(null);
    try {
      await adminApi.setShipmentCost(orderId, shipmentId, raw === "" ? null : raw);
      setCostDraft(null);
      setFulfillmentVersion((version) => version + 1);
      onChanged?.();
    } catch {
      setCostError({ shipmentId, message: t("orders_shipment_cost_failed") });
    } finally {
      setCostSaving(false);
    }
  }

  const fulfillmentForOrder =
    fulfillment?.orderId === orderId ? fulfillment : null;
  const actualCostShipments = (fulfillmentForOrder?.detail.shipments ?? []).filter(
    (shipment) => shipment.shippingCost != null && shipment.shippingCost !== "",
  );
  const actualShippingCost =
    actualCostShipments.length > 0
      ? actualCostShipments
          .reduce((sum, shipment) => sum + Number(shipment.shippingCost), 0)
          .toFixed(2)
      : null;

  useEffect(() => {
    if (!row) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [row, onClose]);

  if (!row) return null;

  // The fetched detail is newer than the clicked row: after a return the
  // status changes under the drawer, so the actions must follow it.
  const displayStatus = fulfillmentForOrder?.detail.orderStatus ?? row.orderStatus;
  const serviceArea = fulfillmentForOrder?.detail.jtServiceArea ?? row.jtServiceArea;

  const address = row.shippingAddress
    ? [
        row.shippingAddress.streetAddress,
        row.shippingAddress.barangay,
        row.shippingAddress.city,
        row.shippingAddress.province,
      ]
        .filter(Boolean)
        .join(", ")
    : "";
  const items =
    verification && verification.orderId === orderId ? verification.state.items : [];
  const doneItems = items.filter(
    (item) => item.status === "DONE" || item.status === "SKIPPED",
  ).length;
  const openItems = items.filter(
    (item) => item.status === "PENDING" || item.status === "PROBLEM",
  ).length;
  const missing = items.filter(
    (item) => item.status === "PENDING" || item.status === "PROBLEM",
  );
  const risk = row.riskFlags[0];
  const ownerName = row.verification?.assigneeId
    ? (staff.find((person) => person.id === row.verification?.assigneeId)?.name ?? null)
    : (row.assignedTo?.name ?? null);
  const first = row.items[0];
  const attribution = row.attributionDetail;

  const nextStep = (() => {
    if (displayStatus === "CANCELLED" || displayStatus === "DENIED") {
      return t("orders_next_cancelled");
    }
    if (displayStatus === "RETURNED") return t("orders_next_returned");
    if (displayStatus === "PARTIALLY_RETURNED") return t("orders_next_partially_returned");
    if (displayStatus === "SIGNED") return t("orders_next_signed");
    if (displayStatus === "SHIPPING") return t("orders_next_shipping");
    if (displayStatus === "CONFIRMED") return t("orders_next_confirmed");
    if (!row.verification?.total) return t("orders_next_no_owner");
    return t("orders_next_verify");
  })();

  async function queryPayment(): Promise<void> {
    if (!row) return;
    setPaymentQuery({ busy: true, message: null, ok: false });
    try {
      const result = await adminApi.queryOrderPayment(row.orderNumber);
      setPaymentQuery({
        busy: false,
        ok: true,
        message: `${result.paymentStatus} · ${result.attemptStatus}`,
      });
      onChanged?.();
    } catch (error) {
      setPaymentQuery({
        busy: false,
        ok: false,
        message:
          (error as { message?: string }).message ??
          t("orders_payment_query_failed"),
      });
    }
  }

  const attempts = fulfillmentForOrder?.detail.sunrateAttempts ?? [];
  const paymentMethod = row ? paymentMethodLabel(row) : "";
  const codPayment = fulfillmentForOrder?.detail.payments.find(
    (payment) => payment.method === "COD",
  );
  const codTerminal = ["CANCELLED", "DENIED", "RETURNED", "PARTIALLY_RETURNED"].includes(
    displayStatus,
  );

  const tabs: { key: DrawerTab; label: string }[] = [    { key: "overview", label: t("orders_drawer_overview") },
    { key: "verify", label: t("orders_drawer_verify") },
    { key: "customer", label: t("orders_drawer_customer") },
    { key: "goods", label: t("orders_drawer_goods") },
    { key: "history", label: t("orders_drawer_history") },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label={t("orders_drawer_close")}
        onClick={onClose}
        className="absolute inset-0 bg-ink/30"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={row.orderNumber}
        className="relative flex h-full w-[min(100vw,40rem)] flex-col border-l border-border bg-card shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-border px-[18px] py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-[17px] font-semibold text-ink">{row.orderNumber}</h2>
              <Badge value={displayStatus} className="text-[11.5px]" />
            </div>
            <p className="mt-1 text-[11.5px] text-ink-muted">
              {t("orders_created")}: {fullDateTime(row.createdAt)}（
              {waitingAge(row.createdAt)}） · {row.paymentMethod ?? row.paymentStatus}
            </p>
            <OrderProcessTimes order={row} />
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("orders_drawer_close")}
            className="rounded-lg border border-border px-2 py-1 text-[13px] text-ink-secondary hover:bg-background"
          >
            ✕
          </button>
        </header>

        <nav className="flex gap-1 border-b border-border px-3" role="tablist">
          {tabs.map((entry) => (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={tab === entry.key}
              onClick={() => setTab(entry.key)}
              className={
                tab === entry.key
                  ? "border-b-2 border-cta px-3 py-2 text-[13px] font-semibold text-cta"
                  : "border-b-2 border-transparent px-3 py-2 text-[13px] text-ink-secondary hover:text-ink"
              }
            >
              {entry.label}
            </button>
          ))}
        </nav>

        <div className="flex-1 overflow-y-auto px-[18px] py-4 text-[13px]">
          {tab === "overview" ? (
            <div className="space-y-4">
              <div
                className={
                  risk
                    ? "rounded-xl border border-admin-error/30 bg-admin-error-soft px-4 py-3"
                    : "rounded-xl border border-border bg-admin-primary-soft px-4 py-3"
                }
              >
                <div className="text-[11px] font-bold uppercase tracking-[.06em] text-ink-muted">
                  {t("orders_next_step")}
                </div>
                <p className="mt-1 text-[13px] leading-relaxed text-ink">{nextStep}</p>
                {missing.length > 0 ? (
                  <p className="mt-2 text-[12.5px] text-ink-secondary">
                    {t("orders_verify_open_hint")} {missing.length}{" "}
                    {t("orders_verify_open_unit")} ——{" "}
                    {missing.map((item) => item.titleSnapshot).join("、")}
                  </p>
                ) : null}
                {risk ? (
                  <p className="mt-2 text-[13px] font-semibold text-admin-error">
                    ⛔ {t("orders_risk_unresolved")}: {risk.flagType}
                    {risk.reason ? ` — ${risk.reason}` : ""}
                  </p>
                ) : null}
              </div>

              {/* The order facts and the goods, side by side. */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <section className="rounded-xl border border-border p-3">
                  <SectionTitle>{t("orders_drawer_overview")}</SectionTitle>
                  <dl className="grid grid-cols-[76px_1fr] gap-1.5 text-[13px]">
                    <dt className="text-[12.5px] text-ink-muted">{t("orders_customer")}</dt>
                    <dd className="text-ink">{row.shippingAddress?.fullName ?? row.customer.name ?? "—"}</dd>
                    <dt className="text-[12.5px] text-ink-muted">{t("orders_phone")}</dt>
                    <dd>
                      <button
                        type="button"
                        onClick={onOpenCustomer}
                        className="font-semibold text-cta hover:underline"
                      >
                        {row.customer.normalizedPhone}
                      </button>
                    </dd>
                    <dt className="text-[12.5px] text-ink-muted">
                      {t("orders_col_address")}
                    </dt>
                    <dd className="text-ink">
                      {address || "—"}
                      <div className="text-[11px] text-ink-muted">
                        {row.shippingAddress?.city}, {row.shippingAddress?.province}
                      </div>
                      {serviceArea === "OUT_OF_AREA" ? (
                        <div
                          data-testid="order-out-of-service-area"
                          className="mt-1 text-[11px] font-semibold text-admin-error"
                        >
                          {t("orders_jt_out_of_area")}
                        </div>
                      ) : null}
                    </dd>
                    <dt className="text-[12.5px] text-ink-muted">{t("orders_col_note")}</dt>
                    <dd data-testid="order-overview-note" className="min-w-0 whitespace-pre-wrap break-words text-ink">
                      {row.customerNote ?? "—"}
                    </dd>
                    <dt className="text-[12.5px] text-ink-muted">
                      {t("orders_filter_payment")}
                    </dt>
                    <dd className="text-ink">
                      {row.paymentMethod ?? "—"} · {row.paymentStatus}
                    </dd>
                    <dt className="text-[12.5px] text-ink-muted">
                      {t("orders_filter_classification")}
                    </dt>
                    <dd className="text-ink">{row.customerClassification ?? "—"}</dd>
                    <dt className="text-[12.5px] text-ink-muted">{t("orders_col_adid")}</dt>
                    <dd className="min-w-0 break-all font-mono text-[12px] text-ink">{row.adid ?? "—"}</dd>
                    <dt className="text-[12.5px] text-ink-muted">{t("orders_col_placement")}</dt>
                    <dd className="text-ink">{placementLabel(t, row.placement) ?? "—"}</dd>
                    <dt className="text-[12.5px] text-ink-muted">{t("orders_col_optimizer")}</dt>
                    <dd className="text-ink">{row.optimizerNameSnapshot ?? "—"} · <span className="font-mono text-[12px]">{row.optimizerAidSnapshot ?? "—"}</span></dd>
                    <dt className="text-[12.5px] text-ink-muted">{t("orders_filter_campaign_id")}</dt>
                    <dd className="min-w-0 break-all font-mono text-[12px] text-ink">{row.campaignId ?? "—"}</dd>
                    {attribution ? <>
                      <dt className="text-[12.5px] text-ink-muted">{t("orders_attribution_adset")}</dt>
                      <dd className="min-w-0 break-all font-mono text-[12px] text-ink">{attribution.adsetId ?? "—"}</dd>
                      <dt className="text-[12.5px] text-ink-muted">{t("orders_attribution_fbclid")}</dt>
                      <dd className="min-w-0 break-all font-mono text-[12px] text-ink">{attribution.fbclid ?? "—"}</dd>
                      <dt className="text-[12.5px] text-ink-muted">{t("orders_attribution_model")}</dt>
                      <dd className="text-ink">{attribution.attributionModel ?? "—"}</dd>
                    </> : null}
                  </dl>
                </section>

                {attribution ? <section className="rounded-xl border border-border p-3">
                  <SectionTitle>{t("orders_attribution")}</SectionTitle>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {([
                      ["orders_attribution_first", attribution.firstTouch],
                      ["orders_attribution_last_paid", attribution.lastPaidTouch],
                    ] as const).map(([labelKey, touch]) => (
                      <div key={labelKey} className="rounded-lg bg-background p-2 text-[12px]">
                        <div className="font-semibold text-ink">{t(labelKey)}</div>
                        {touch ? <>
                          <div className="mt-1 text-ink-secondary">{fullDateTime(touch.touchedAt)}</div>
                          <div className="text-ink-secondary">{touch.productName ?? "—"}</div>
                          <div className="break-all font-mono text-[11px] text-ink-muted">{touch.adId ?? "—"} · {touch.campaignId ?? "—"}</div>
                          <div className="text-[11px] text-ink-muted">{touch.aid ?? "—"} · {touch.sourceType} · {touch.paid ? t("orders_attribution_paid") : "—"}</div>
                        </> : <div className="mt-1 text-ink-muted">{t("orders_attribution_none")}</div>}
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 text-[11px] text-ink-muted">{t("orders_attribution_captured")}: {attribution.attributionCapturedAt ? fullDateTime(attribution.attributionCapturedAt) : "—"}</div>
                </section> : null}

                <section className="rounded-xl border border-border p-3">
                  <SectionTitle>{t("orders_drawer_goods")}</SectionTitle>
                  <div className="text-[13px] font-medium text-ink">
                    {first?.productNameSnapshot ?? "—"}
                  </div>
                  <div className="text-[11.5px] text-ink-muted">
                    <span className="font-mono">{first?.skuCodeSnapshot ?? "—"}</span>
                  </div>
                  <div className="mt-2 border-t border-border pt-2 text-[12.5px]">
                    <SumRow
                      label={t("orders_subtotal")}
                      value={peso(row.subtotal)}
                    />
                    {Number(row.discountTotal) > 0 ? (
                      <SumRow
                        label={t("orders_discount")}
                        value={`−${peso(row.discountTotal)}`}
                        tone="text-admin-success"
                      />
                    ) : null}
                    <SumRow
                      label={t("orders_col_total")}
                      value={pesoExact(row.grandTotal)}
                      total
                    />
                  </div>
                </section>
              </div>

              <section className="rounded-xl border border-border p-3">
                <SectionTitle>{t("orders_drawer_owner")}</SectionTitle>
                <div className="text-[12.5px]">
                  <SumRow
                    label={t("orders_verify_progress")}
                    value={
                      items.length > 0
                        ? `${doneItems}/${items.length} · ${openItems} ${t("orders_verify_todo")}`
                        : t("orders_not_assigned")
                    }
                  />
                  <SumRow
                    label={t("orders_drawer_owner")}
                    value={ownerName ?? t("orders_unassigned")}
                  />
                  <SumRow
                    label={t("orders_next_follow_up")}
                    value={
                      row.verification?.nextFollowUpAt
                        ? fullDateTime(row.verification.nextFollowUpAt)
                        : "—"
                    }
                  />
                </div>
                <button
                  type="button"
                  onClick={onAssign}
                  className="mt-2 rounded-lg border border-border bg-card px-3 py-1.5 text-[12.5px] font-medium text-ink hover:bg-background"
                >
                  {t("orders_assign_tasks")}
                </button>
              </section>

              {risk ? (
                <section className="rounded-xl border border-border p-3">
                  <SectionTitle>{t("orders_risk_unresolved")}</SectionTitle>
                  <p className="text-[13px] font-semibold text-admin-error">
                    {risk.flagType}
                  </p>
                  {risk.reason ? (
                    <p className="text-[11.5px] text-ink-muted">{risk.reason}</p>
                  ) : null}
                </section>
              ) : null}
              {/* Payment: how the order is paid and, for an online order, the
                  gateway trail. The card number never exists here — only the
                  masked brand and last four the gateway returned. */}
              <section className="rounded-lg border border-border p-3">
                <SectionTitle>{t("orders_col_payment")}</SectionTitle>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{paymentMethod}</span>
                  <Badge value={row.paymentStatus} className="text-[11.5px]" />
                </div>
                {row.paymentMethod === "SUNRATE" && row.paymentStatus !== "PAID" ? (
                  <p
                    data-testid="payment-online-unpaid"
                    className="mt-1.5 text-[11.5px] font-semibold text-admin-error"
                  >
                    {t("orders_online_payment_unpaid")}
                  </p>
                ) : null}
                {onlinePendingOver30Minutes ? (
                  <p
                    data-testid="payment-awaiting-badge"
                    className="mt-1.5 text-[11.5px] font-semibold text-admin-error"
                  >
                    {t("orders_payment_awaiting_30m")}
                  </p>
                ) : null}
                {codPayment ? (
                  <div className="mt-2 space-y-1 text-[11.5px] text-ink-secondary">
                    {codPayment.reference ? (
                      <p>
                        {t("orders_cod_reference")}: {codPayment.reference}
                      </p>
                    ) : null}
                    {codPayment.paidAt ? (
                      <p>
                        {t("orders_cod_paid_at")}: {fullDateTime(codPayment.paidAt)}
                      </p>
                    ) : null}
                    {canReconcileCod && !codTerminal ? (
                      <button
                        type="button"
                        data-testid="cod-status-edit"
                        onClick={() => setCodDialogOpen(true)}
                        className="rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-cta hover:bg-primary-light/40"
                      >
                        {t("orders_cod_update")}
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {attempts.length > 0 ? (
                  <ul className="mt-2 space-y-2" data-testid="payment-attempts">
                    {attempts.map((attempt, index) => (
                      <li
                        key={attempt.id}
                        className={
                          index === 0
                            ? "rounded-lg border border-border p-2"
                            : "rounded-lg border border-border/60 p-2 text-ink-secondary"
                        }
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-medium text-ink">
                            {attempt.channel.toUpperCase()} · {attempt.status}
                          </span>
                          <span className="text-[11px] text-ink-muted">
                            {fullDateTime(attempt.createdAt)}
                          </span>
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-ink-secondary">
                          {attempt.merchantOrderNum}
                        </div>
                        {attempt.transId ? (
                          <div className="mt-0.5 text-[11px] text-ink-secondary">
                            {t("orders_payment_trans_id")}: {attempt.transId}
                          </div>
                        ) : null}
                        {attempt.cardBrand || attempt.cardLast4 ? (
                          <div className="mt-0.5 text-[11px] text-ink-secondary">
                            {[attempt.cardBrand, attempt.cardLast4 ? `···· ${attempt.cardLast4}` : null]
                              .filter(Boolean)
                              .join(" ")}
                          </div>
                        ) : null}
                        {attempt.lastQueryAt ? (
                          <div className="mt-0.5 text-[11px] text-ink-muted">
                            {t("orders_payment_last_query")}: {fullDateTime(attempt.lastQueryAt)}
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {row.paymentStatus === "ONLINE_PENDING" ||
                row.paymentStatus === "PAID" ||
                row.paymentStatus === "FAILED" ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="payment-query"
                      disabled={paymentQuery.busy}
                      onClick={() => void queryPayment()}
                      className="rounded-lg border border-border px-2.5 py-1.5 text-[12px] font-semibold text-cta hover:bg-primary-light/40 disabled:cursor-not-allowed disabled:text-ink-muted"
                    >
                      {paymentQuery.busy
                        ? t("orders_payment_querying")
                        : t("orders_payment_query")}
                    </button>
                    {paymentQuery.message ? (
                      <span
                        role="status"
                        data-testid="payment-query-result"
                        className={
                          paymentQuery.ok
                            ? "text-[11.5px] text-admin-success"
                            : "text-[11.5px] text-admin-error"
                        }
                      >
                        {paymentQuery.message}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </section>
            </div>
          ) : null}

          {tab === "verify" ? (
            <VerificationChecklist
              orderId={row.id}
              staff={staff}
              shippingAddress={
                row.shippingAddress
                  ? {
                      ...row.shippingAddress,
                      fullName: row.shippingAddress.fullName ?? "",
                      phone: row.customer.normalizedPhone,
                    }
                  : null
              }
              phone={row.customer.normalizedPhone}
              onChanged={onChanged}
              onCancelled={onClose}
              canAssign={canAssignVerification}
              canConfirm={canVerify}
              canCancel={canCancel}
            />
          ) : null}

          {tab === "customer" ? (
            <div className="space-y-3">
              <section className="rounded-xl border border-border p-3">
                <SectionTitle>{t("orders_drawer_customer")}</SectionTitle>
                <dl className="grid grid-cols-[76px_1fr] gap-1.5 text-[13px]">
                  <dt className="text-[12.5px] text-ink-muted">{t("orders_customer")}</dt>
                  <dd className="text-ink">{row.shippingAddress?.fullName ?? row.customer.name ?? "—"}</dd>
                  <dt className="text-[12.5px] text-ink-muted">
                    {t("orders_filter_classification")}
                  </dt>
                  <dd className="text-ink">{row.customerClassification ?? "—"}</dd>
                  <dt className="text-[12.5px] text-ink-muted">{t("orders_phone")}</dt>
                  <dd>
                    <button
                      type="button"
                      onClick={onOpenCustomer}
                      className="font-semibold text-cta hover:underline"
                    >
                      {row.customer.normalizedPhone}
                    </button>
                    <span className="text-[11px] text-ink-muted">
                      （{t("orders_phone_history_hint")}）
                    </span>
                  </dd>
                  <dt className="text-[12.5px] text-ink-muted">
                    {t("orders_col_address")}
                  </dt>
                  <dd className="text-ink">{address || "—"}</dd>
                  <dt className="text-[12.5px] text-ink-muted">{t("orders_risk_level")}</dt>
                  <dd className="text-ink">{row.customer.currentRiskLevel ?? "—"}</dd>
                  <dt className="text-[12.5px] text-ink-muted">{t("orders_col_note")}</dt>
                  <dd className="text-ink">{row.customerNote ?? "—"}</dd>
                </dl>
              </section>
              {customer ? (
                <CustomerHistoryBlock
                  customer={customer}
                  currentOrderNumber={row.orderNumber}
                  onOpenPhoneHistory={onOpenCustomer}
                  onOpenOrder={onOpenOrder}
                />
              ) : null}
            </div>
          ) : null}

          {tab === "goods" ? (
            <div className="space-y-3">
              <SectionTitle>{t("orders_drawer_goods")}</SectionTitle>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="border-b border-border bg-background text-left text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                      <th className="px-3 py-2">{t("orders_col_product")}</th>
                      <th className="px-3 py-2">{t("orders_col_sku")}</th>
                      <th className="px-3 py-2">{t("orders_col_variant")}</th>
                      <th className="px-3 py-2 text-right">{t("orders_col_unit")}</th>
                      <th className="px-3 py-2 text-right">{t("orders_col_qty")}</th>
                      <th className="px-3 py-2 text-right">{t("orders_col_line_total")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {row.items.map((item) => (
                      <tr key={item.id} className="border-b border-border last:border-b-0">
                        <td className="px-3 py-2 text-ink">{item.productNameSnapshot}</td>
                        <td className="px-3 py-2">
                          <span className="rounded bg-admin-neutral-soft px-1 font-mono text-[11.5px] text-ink-secondary">
                            {item.skuCodeSnapshot}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-ink-secondary">
                          {item.variantSnapshot || "—"}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink">
                          {peso(item.unitPrice)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink">
                          {item.quantity}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink">
                          {peso(item.lineTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <section className="rounded-xl border border-border p-3">
                <SectionTitle>{t("orders_fulfillment")}</SectionTitle>
                <p className="mb-2 text-[11.5px] text-ink-muted">
                  {t("orders_fulfillment_hint")}
                </p>
                {fulfillmentForOrder ? (
                  <div className="space-y-3">
                    <div>
                      {fulfillmentForOrder.summary.complete ? (
                        <p className="text-[12.5px] font-medium text-admin-success">
                          {t("orders_handover_complete")}
                        </p>
                      ) : (
                        <>
                          <p className="text-[12px] font-medium text-ink-secondary">
                            {t("orders_handover_outstanding")}
                          </p>
                          <ul className="mt-1 space-y-0.5">
                            {fulfillmentForOrder.summary.outstanding.map((line) => (
                              <li
                                key={line.orderItemId}
                                className="flex items-center justify-between gap-3 text-[12.5px] text-ink-secondary"
                              >
                                <span className="font-mono text-[11.5px]">
                                  {line.skuCodeSnapshot}
                                </span>
                                <span className="tabular-nums">× {line.quantity}</span>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </div>

                    <div>
                      <p className="text-[12px] font-medium text-ink-secondary">
                        {t("orders_handover_events")}
                      </p>
                      {fulfillmentForOrder.summary.events.length === 0 ? (
                        <p className="mt-1 text-[11.5px] text-ink-muted">
                          {t("orders_handover_empty")}
                        </p>
                      ) : (
                        <ul className="mt-1 space-y-1">
                          {fulfillmentForOrder.summary.events.slice(0, 5).map((event) => (
                            <li key={event.id} className="text-[11.5px] text-ink-secondary">
                              <span className="font-medium text-ink">
                                {t(
                                  event.type === "HANDED_OVER"
                                    ? "orders_handover_event_handed"
                                    : event.type === "REJECTED"
                                      ? "orders_handover_event_rejected"
                                      : "orders_handover_event_withdrawn",
                                )}
                              </span>{" "}
                              · {fullDateTime(event.occurredAt)}
                              {event.reason ? ` · ${event.reason}` : ""}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {fulfillmentForOrder.detail.shipments.length > 0 ? (
                      <div>
                        <p className="text-[12px] font-medium text-ink-secondary">
                          {t("orders_shipment_status")}
                        </p>
                        <ul className="mt-1 space-y-1">
                          {fulfillmentForOrder.detail.shipments.map((shipment) => (
                            <li
                              key={shipment.id}
                              className="rounded-lg border border-border px-2.5 py-2 text-[11.5px] text-ink-secondary"
                            >
                              <div className="flex items-center justify-between gap-3">
                                <span>
                                  {shipment.carrier}
                                  {shipment.trackingNumber ? ` · ${shipment.trackingNumber}` : ""}
                                  {" · "}
                                  {t(SHIPMENT_STATUS_KEYS[shipment.status])}
                                </span>
                                <span className="flex items-center gap-2 tabular-nums">
                                  {shipment.items.reduce((sum, item) => sum + item.quantity, 0)}{" "}
                                  {t("orders_shipment_items")}
                                  {canShip &&
                                  shipment.trackingProvider === "JT_CARGO" &&
                                  shipment.trackingNumber &&
                                  shipment.status !== "CANCELLED" ? (
                                    <JtLabelButton
                                      shipmentId={shipment.id}
                                      trackingNumber={shipment.trackingNumber}
                                      t={t}
                                    />
                                  ) : null}
                                  {canShip ? (
                                    <button
                                      type="button"
                                      onClick={() => setLogisticsShipment(shipment)}
                                      className="rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-cta hover:bg-primary-light/40"
                                    >
                                      {t("orders_logistics_record")}
                                    </button>
                                  ) : null}
                                  {canShip ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCostError(null);
                                        setCostDraft({
                                          shipmentId: shipment.id,
                                          value: shipment.shippingCost ?? "",
                                        });
                                      }}
                                      className="rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-cta hover:bg-primary-light/40"
                                    >
                                      {t("orders_shipment_cost_edit")}
                                    </button>
                                  ) : null}
                                </span>
                              </div>
                              {costDraft?.shipmentId === shipment.id ? (
                                <div className="mt-1 flex flex-wrap items-center gap-2">
                                  <input
                                    value={costDraft.value}
                                    onChange={(event) =>
                                      setCostDraft({ shipmentId: shipment.id, value: event.target.value })
                                    }
                                    inputMode="decimal"
                                    placeholder="0.00"
                                    aria-label={t("orders_shipment_cost_input")}
                                    className="w-24 rounded-md border border-border bg-background px-2 py-1 text-[11px]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => void saveShipmentCost(shipment.id)}
                                    disabled={costSaving}
                                    className="rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-cta disabled:opacity-60"
                                  >
                                    {t(
                                      costSaving
                                        ? "orders_shipment_cost_saving"
                                        : "orders_shipment_cost_save",
                                    )}
                                  </button>
                                  {costError?.shipmentId === shipment.id ? (
                                    <span role="alert" className="text-[11px] text-promo">
                                      {costError.message}
                                    </span>
                                  ) : null}
                                </div>
                              ) : shipment.shippingCost != null && shipment.shippingCost !== "" ? (
                                <p className="mt-1 text-[11px] text-ink-muted">
                                  {t("orders_shipment_cost_actual", { cost: shipment.shippingCost })}
                                </p>
                              ) : null}
                              {(() => {
                                const businessEvents = (shipment.events ?? []).filter(
                                  (event) =>
                                    event.source !== "JT_CARGO" &&
                                    event.source !== "JT_EXPRESS" &&
                                    event.normalizedStatus !== "UNKNOWN",
                                );
                                return businessEvents.length > 0 ? (
                                  <ul className="mt-1 space-y-0.5">
                                    {businessEvents.slice(0, 3).map((event) => (
                                      <li key={event.id}>
                                        {t(LOGISTICS_STATUS_KEYS[event.normalizedStatus])} ·{" "}
                                        {fullDateTime(event.eventTime)}
                                        {event.city ? ` · ${event.city}` : ""}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p className="mt-1 text-[11px] text-ink-muted">
                                    {t("orders_logistics_empty")}
                                  </p>
                                );
                              })()}
                              {shipment.trackingProvider === "JT_CARGO" ||
                              shipment.trackingProvider === "JT_EXPRESS" ? (
                                <JtTracePanel
                                  events={(shipment.events ?? []).filter(
                                    (event) =>
                                      event.source === shipment.trackingProvider,
                                  )}
                                  lastCheckedAt={shipment.trackingCheckedAt ?? null}
                                  error={
                                    jtTraceError[shipment.id] ?? shipment.trackingError ?? null
                                  }
                                  canRefresh={canShip && shipment.status !== "CANCELLED"}
                                  trackingNumber={shipment.trackingNumber}
                                  loading={jtTraceBusy === shipment.id}
                                  onRefresh={() => refreshJtTrace(shipment.id)}
                                  t={t}
                                />
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {canViewCost ? (
                      <LogisticsCostPanel
                        estimates={fulfillmentForOrder.detail.costEstimates ?? []}
                        summary={fulfillmentForOrder.detail.costSummary ?? null}
                        actualShippingCost={actualShippingCost}
                        canRecheck={canRecheckCost}
                        onRecheck={recheckShippingCost}
                        t={t}
                      />
                    ) : null}

                    {(fulfillmentForOrder.detail.returnAcceptances ?? []).length > 0 ? (
                      <div>
                        <p className="text-[12px] font-medium text-ink-secondary">
                          {t("orders_returns_received")}
                        </p>
                        <ul className="mt-1 space-y-1">
                          {(fulfillmentForOrder.detail.returnAcceptances ?? []).map((acceptance) => (
                            <li
                              key={acceptance.id}
                              className="rounded-lg border border-border px-2.5 py-2 text-[11.5px] text-ink-secondary"
                            >
                              <div>
                                {fullDateTime(acceptance.receivedAt)}
                                {acceptance.reason ? ` · ${acceptance.reason}` : ""}
                                {" · "}
                                {t("orders_returns_shipment")}{" "}
                                {(() => {
                                  const box = fulfillmentForOrder.detail.shipments.find(
                                    (shipment) => shipment.id === acceptance.shipmentId,
                                  );
                                  return box
                                    ? shipmentLabel(box)
                                    : acceptance.shipmentId.slice(0, 8);
                                })()}
                              </div>
                              <ul className="mt-0.5 space-y-0.5">
                                {acceptance.items.map((item) => {
                                  const line = row.items.find(
                                    (entry) => entry.id === item.orderItemId,
                                  );
                                  return (
                                    <li key={item.id}>
                                      {line?.productNameSnapshot ?? item.orderItemId} ·{" "}
                                      {t("orders_returns_good_count")} {item.quantityGood} ·{" "}
                                      {t("orders_returns_damaged_count")} {item.quantityDamaged}
                                      {item.conditionNote ? ` · ${item.conditionNote}` : ""}
                                    </li>
                                  );
                                })}
                              </ul>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    <div className="flex flex-wrap gap-2">
                      {displayStatus === "CONFIRMED" &&
                      !fulfillmentForOrder.summary.complete &&
                      canHandover ? (
                        <button
                          type="button"
                          onClick={onOpenHandover}
                          className="rounded-lg bg-cta px-3 py-2 text-[12.5px] font-semibold text-white hover:bg-cta-hover"
                        >
                          {t("orders_action_handover")}
                        </button>
                      ) : null}
                      {displayStatus === "CONFIRMED" &&
                      fulfillmentForOrder.summary.complete &&
                      canShip ? (
                        <button
                          type="button"
                          onClick={onOpenShip}
                          className="rounded-lg bg-cta px-3 py-2 text-[12.5px] font-semibold text-white hover:bg-cta-hover"
                        >
                          {t("orders_action_ship")}
                        </button>
                      ) : null}
                      {displayStatus === "SHIPPING" && canShip ? (
                        <button
                          type="button"
                          onClick={onOpenSign}
                          className="rounded-lg bg-cta px-3 py-2 text-[12.5px] font-semibold text-white hover:bg-cta-hover"
                        >
                          {t("orders_action_sign")}
                        </button>
                      ) : null}
                      {displayStatus === "SHIPPING" && canHandover ? (
                        <button
                          type="button"
                          onClick={() => setReturnOpen(true)}
                          className="rounded-lg border border-border px-3 py-2 text-[12.5px] font-semibold text-cta hover:bg-primary-light/40"
                        >
                          {t("orders_returns_action")}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <p className="text-[12.5px] text-ink-muted">…</p>
                )}
              </section>
              <div className="rounded-lg border border-border p-3 text-[12.5px]">
                <SumRow label={t("orders_subtotal")} value={peso(row.subtotal)} />
                {Number(row.discountTotal) > 0 ? (
                  <SumRow
                    label={t("orders_discount")}
                    value={`−${peso(row.discountTotal)}`}
                    tone="text-admin-success"
                  />
                ) : null}
                <SumRow
                  label={t("orders_col_total")}
                  value={pesoExact(row.grandTotal)}
                  total
                />
                {/* The shipping cost is an internal reference, kept apart from
                    the consumer totals: the real rate is not connected yet. */}
                <SumRow
                  label={t("orders_ship_cost_label")}
                  value={t("orders_ship_cost_pending")}
                  tone="text-ink-muted"
                  dashed
                />
              </div>
            </div>
          ) : null}

          {tab === "history" ? (
            <div className="space-y-3">
              <p className="text-[13px] text-ink-muted">{t("orders_history_drawer_hint")}</p>
              <button
                type="button"
                onClick={onOpenHistory}
                className="rounded-lg bg-cta px-3 py-2 text-[12.5px] font-semibold text-white hover:bg-cta-hover"
              >
                {t("orders_col_history")}
              </button>
            </div>
          ) : null}
        </div>

        {/* The verification tab already ends with its own action row; a second
            footer would duplicate assign / confirm with stale staged edits. */}
        {tab !== "verify" ? (
          <footer className="flex items-center gap-2 border-t border-border px-[18px] py-3">
            <button
              type="button"
              onClick={onAssign}
              className="rounded-lg border border-border px-3 py-2 text-[12.5px] font-semibold text-ink-secondary hover:bg-background"
            >
              {t("orders_assign_tasks")}
            </button>
            <button
              type="button"
              onClick={onOpenHistory}
              className="rounded-lg border border-border px-3 py-2 text-[12.5px] font-semibold text-ink-secondary hover:bg-background"
            >
              {t("orders_col_history")}
            </button>
            <div className="flex-1" />
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-border px-3 py-2 text-[12.5px] font-semibold text-ink-secondary hover:bg-background"
            >
              {t("orders_close")}
            </button>
            {row.orderStatus === "NEW" ||
            row.orderStatus === "PENDING" ||
            row.orderStatus === "QUESTION" ? (
              <button
                type="button"
                onClick={onConfirm}
                disabled={!canConfirm}
                title={confirmBlockedReason ?? undefined}
                className="rounded-lg bg-cta px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t("orders_verify_and_confirm")}
              </button>
            ) : null}
          </footer>
        ) : null}
      </aside>

      {logisticsShipment ? (
        <LogisticsEventDialog
          key={logisticsShipment.id}
          orderId={row.id}
          shipment={logisticsShipment}
          onClose={() => setLogisticsShipment(null)}
          onDone={() => {
            setFulfillmentVersion((version) => version + 1);
            onChanged?.();
          }}
        />
      ) : null}

      {returnOpen && fulfillmentForOrder ? (
        <ReturnAcceptanceDialog
          orderId={row.id}
          detail={fulfillmentForOrder.detail}
          onClose={() => setReturnOpen(false)}
          onDone={() => {
            setFulfillmentVersion((version) => version + 1);
            onChanged?.();
          }}
        />
      ) : null}

      {codPayment && codDialogOpen ? (
        <CodStatusDialog
          open
          orderId={row.id}
          orderNumber={row.orderNumber}
          currentStatus={codPayment.status as "COD_PENDING" | "COLLECTED" | "SETTLEMENT_PENDING" | "SETTLED"}
          currentReference={codPayment.reference}
          currentPaidAt={codPayment.paidAt}
          onClose={() => setCodDialogOpen(false)}
          onSaved={() => {
            setCodDialogOpen(false);
            setFulfillmentVersion((version) => version + 1);
            onChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}

/** One line of a summary block: a label on the left, the value on the right. */
function SumRow({
  label,
  value,
  tone,
  total,
  dashed,
}: {
  label: string;
  value: string;
  tone?: string;
  /** The total line: heavier and separated by a rule. */
  total?: boolean;
  /** The shipping cost line: a dashed rule, because it is not a consumer sum. */
  dashed?: boolean;
}) {
  return (
    <div
      className={[
        "flex items-center justify-between gap-4 py-0.5",
        total
          ? "mt-1 border-t border-border pt-1.5 text-[13.5px] font-bold text-ink"
          : "text-ink-secondary",
        dashed ? "mt-2 border-t border-dashed border-border pt-2 text-ink-muted" : "",
      ].join(" ")}
    >
      <span>{label}</span>
      <span className={`tabular-nums ${tone ?? (total ? "text-ink" : "")}`}>{value}</span>
    </div>
  );
}
