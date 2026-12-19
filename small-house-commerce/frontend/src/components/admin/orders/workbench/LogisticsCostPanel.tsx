"use client";

import { useState } from "react";
import type {
  AdminCostEstimate,
  AdminCostPhase,
  AdminCostStatus,
  AdminCostSummary,
} from "@/lib/admin-api";
import type { TKey } from "@/lib/admin-i18n";
import { pesoExact } from "./format";

const COST_STATUS_LABEL_KEYS: Record<AdminCostStatus, TKey> = {
  PENDING: "orders_cost_pending",
  SUCCESS: "orders_cost_status_success",
  PROFILE_UNCONFIGURED: "orders_cost_profile_unconfigured",
  ADDRESS_UNMAPPED: "orders_cost_address_unmapped",
  MISSING_PACKAGE_DATA: "orders_cost_package_incomplete",
  RATE_UNAVAILABLE: "orders_cost_rate_unavailable",
  AMOUNT_MISMATCH: "orders_cost_status_amount_mismatch",
  API_ERROR: "orders_cost_quote_failed",
};

const COST_PHASE_LABEL_KEYS: Record<AdminCostPhase, TKey> = {
  INITIAL: "orders_cost_phase_initial",
  FULFILLMENT: "orders_cost_phase_fulfillment",
  MANUAL_RECHECK: "orders_cost_phase_manual_recheck",
};

interface LogisticsCostPanelProps {
  estimates: AdminCostEstimate[];
  summary: AdminCostSummary | null;
  /** What the carrier actually charged, summed across shipments (if recorded). */
  actualShippingCost?: string | null;
  canRecheck?: boolean;
  onRecheck: () => Promise<unknown> | unknown;
  t: (key: TKey, vars?: Record<string, string | number>) => string;
}

function successfulTotal(status: AdminCostStatus, total: string | null): boolean {
  if (status !== "SUCCESS" || total === null) return false;
  const amount = Number(total);
  return Number.isFinite(amount) && amount > 0;
}

function effectiveStatus(estimate: AdminCostEstimate): AdminCostStatus {
  if (estimate.status === "SUCCESS" && !successfulTotal(estimate.status, estimate.estimatedTotal)) {
    return "RATE_UNAVAILABLE";
  }
  return estimate.status;
}

function snapshotValues(
  snapshot: Record<string, unknown>,
  keys: readonly string[],
): string {
  return keys
    .map((key) => snapshot[key])
    .filter((value): value is string | number =>
      (typeof value === "string" && value.trim() !== "") || typeof value === "number",
    )
    .map(String)
    .join(" · ");
}

function packageSummary(
  snapshot: Record<string, unknown>,
  t: LogisticsCostPanelProps["t"],
): string {
  const weights = [
    ["submittedWeightKg", "orders_cost_submitted_weight"],
    ["actualWeightKg", "orders_cost_actual_weight"],
    ["volumetricWeightKg", "orders_cost_volumetric_weight"],
  ] as const;
  const parts = weights.flatMap(([key, label]) => {
    const value = snapshot[key];
    return typeof value === "string" || typeof value === "number"
      ? [`${t(label)}: ${String(value)} kg`]
      : [];
  });
  const quantity = snapshot.totalQuantity;
  if (typeof quantity === "string" || typeof quantity === "number") {
    parts.push(`${t("orders_cost_quantity")}: ${String(quantity)}`);
  }
  return parts.join(" · ");
}

function MoneyRow({ label, value }: { label: string; value: string | null }) {
  if (value === null) return null;
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="whitespace-nowrap font-medium tabular-nums text-ink">
        {pesoExact(value)}
      </dd>
    </div>
  );
}

function EstimateEvidence({
  estimate,
  t,
}: {
  estimate: AdminCostEstimate;
  t: LogisticsCostPanelProps["t"];
}) {
  const status = effectiveStatus(estimate);
  const success = successfulTotal(status, estimate.estimatedTotal);
  const origin = snapshotValues(estimate.originSnapshot, [
    "warehouseName",
    "province",
    "city",
    "area",
  ]);
  const destination = snapshotValues(estimate.destinationSnapshot, [
    "province",
    "city",
    "barangay",
  ]);
  const parcel = packageSummary(estimate.packageSnapshot, t);

  return (
    <li className="rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-ink">
            {t(COST_PHASE_LABEL_KEYS[estimate.phase])}
          </div>
          <time dateTime={estimate.createdAt} className="text-[11px] text-ink-muted">
            {estimate.createdAt}
          </time>
        </div>
        {success ? (
          <span className="font-semibold tabular-nums text-ink">
            {pesoExact(estimate.estimatedTotal)}
          </span>
        ) : (
          <span className="text-[11px] font-semibold text-promo">
            {t(COST_STATUS_LABEL_KEYS[status])}
          </span>
        )}
      </div>

      {success ? (
        <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
          <MoneyRow label={t("orders_cost_base_freight")} value={estimate.baseFreightPreVat} />
          <MoneyRow label={t("orders_cost_freight_vat")} value={estimate.freightVat} />
          <MoneyRow label={t("orders_cost_cod_collectible")} value={estimate.codCollectible} />
          <MoneyRow label={t("orders_cost_cod_fee")} value={estimate.codFeePreVat} />
          <MoneyRow label={t("orders_cost_cod_vat")} value={estimate.codFeeVat} />
          {estimate.insuranceKnowledge === "NOT_INSURED" ? (
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-ink-muted">{t("orders_cost_insurance")}</dt>
              <dd className="whitespace-nowrap font-medium text-ink">
                {t("orders_cost_insurance_not_insured")}
              </dd>
            </div>
          ) : (
            <MoneyRow label={t("orders_cost_insurance")} value={estimate.insuranceFee} />
          )}
          <MoneyRow label={t("orders_cost_total")} value={estimate.estimatedTotal} />
        </dl>
      ) : null}

      {estimate.costBasis === "EXPRESS_TABLE_ESTIMATE" ? (
        <p className="mt-2 text-[11px] font-medium text-ink-secondary">
          {t("orders_cost_express_estimate_note")}
        </p>
      ) : null}

      {estimate.insuranceKnowledge === "UNKNOWN" && success ? (
        <p className="mt-2 text-[11px] text-ink-muted">
          {t("orders_cost_insurance_unknown")}
        </p>
      ) : null}

      <dl className="mt-3 space-y-1 text-[11px] text-ink-secondary">
        {origin ? (
          <div>
            <dt className="inline font-semibold text-ink-muted">{t("orders_cost_origin")}: </dt>
            <dd className="inline">{origin}</dd>
          </div>
        ) : null}
        {destination ? (
          <div>
            <dt className="inline font-semibold text-ink-muted">{t("orders_cost_destination")}: </dt>
            <dd className="inline">{destination}</dd>
          </div>
        ) : null}
        {parcel ? (
          <div>
            <dt className="inline font-semibold text-ink-muted">{t("orders_cost_package")}: </dt>
            <dd className="inline">{parcel}</dd>
          </div>
        ) : null}
      </dl>

      {estimate.jtCode || estimate.jtMessage ? (
        <p className="mt-2 text-[11px] font-medium text-promo">
          {[estimate.jtCode, estimate.jtMessage].filter(Boolean).join(" · ")}
        </p>
      ) : null}
    </li>
  );
}

export function LogisticsCostPanel({
  estimates,
  summary,
  actualShippingCost = null,
  canRecheck = false,
  onRecheck,
  t,
}: LogisticsCostPanelProps) {
  const [rechecking, setRechecking] = useState(false);
  const [recheckError, setRecheckError] = useState(false);
  const initial = summary?.initial;
  const fulfillment = summary?.fulfillment;
  const showDelta = Boolean(
    initial &&
      fulfillment &&
      successfulTotal(initial.status, initial.estimatedTotal) &&
      successfulTotal(fulfillment.status, fulfillment.estimatedTotal),
  );
  const delta = showDelta
    ? Number(fulfillment!.estimatedTotal) - Number(initial!.estimatedTotal)
    : null;
  const showSummaryOnly = estimates.length === 0 && summary !== null;
  const summarySuccess = Boolean(
    summary && successfulTotal(summary.status, summary.estimatedTotal),
  );

  async function recheck(): Promise<void> {
    setRechecking(true);
    setRecheckError(false);
    try {
      await onRecheck();
    } catch {
      setRecheckError(true);
    } finally {
      setRechecking(false);
    }
  }

  return (
    <section
      aria-label={t("orders_cost_title")}
      className="rounded-lg border border-border bg-surface p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">{t("orders_cost_title")}</h3>
        {canRecheck ? (
          <button
            type="button"
            disabled={rechecking}
            aria-busy={rechecking}
            onClick={() => void recheck()}
            className="rounded-md border border-border px-2.5 py-1.5 text-xs font-semibold text-cta disabled:opacity-60"
          >
            {t(rechecking ? "orders_cost_rechecking" : "orders_cost_recheck")}
          </button>
        ) : null}
      </div>

      {recheckError ? (
        <p role="alert" className="mt-2 text-xs text-promo">
          {t("orders_cost_recheck_failed")}
        </p>
      ) : null}

      {actualShippingCost !== null ? (
        <p className="mt-2 text-xs font-medium tabular-nums text-ink-secondary">
          {t("orders_cost_actual_total")}: {pesoExact(actualShippingCost)}
        </p>
      ) : null}

      {showSummaryOnly ? (
        <div className="mt-3 text-sm">
          {summarySuccess ? (
            <span className="font-semibold tabular-nums text-ink">
              {pesoExact(summary!.estimatedTotal)}
            </span>
          ) : (
            <span className="text-xs font-semibold text-promo">
              {t(
                COST_STATUS_LABEL_KEYS[
                  summary!.status === "SUCCESS" ? "RATE_UNAVAILABLE" : summary!.status
                ],
              )}
            </span>
          )}
          {summary!.insuranceKnowledge === "UNKNOWN" && summarySuccess ? (
            <p className="mt-1 text-[11px] text-ink-muted">
              {t("orders_cost_insurance_unknown")}
            </p>
          ) : null}
          {summary!.failureMessage ? (
            <p className="mt-1 text-[11px] text-promo">{summary!.failureMessage}</p>
          ) : null}
        </div>
      ) : null}

      {estimates.length > 0 ? (
        <ol className="mt-3 space-y-2">
          {estimates.map((estimate) => (
            <EstimateEvidence key={estimate.id} estimate={estimate} t={t} />
          ))}
        </ol>
      ) : !showSummaryOnly ? (
        <p className="mt-3 text-xs text-ink-muted">{t("orders_cost_empty")}</p>
      ) : null}

      {delta !== null ? (
        <p className="mt-3 text-xs font-medium tabular-nums text-ink-secondary">
          {t("orders_cost_delta")}: {pesoExact(delta.toFixed(2))}
        </p>
      ) : null}
    </section>
  );
}
