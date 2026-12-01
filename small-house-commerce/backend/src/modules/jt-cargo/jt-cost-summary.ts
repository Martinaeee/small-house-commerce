import { Prisma } from '../../generated/prisma/client.js';

/**
 * What a cost snapshot row offers the summary: it is the persisted estimate
 * with the routing/package snapshots, never recipient data. The structural
 * shape keeps the pure summariser testable without a database row type.
 */
export interface CostEstimateRow {
  id: string;
  orderId?: string;
  shipmentId: string | null;
  phase: string;
  status: string;
  createdAt: Date | string;
  currency?: string | null;
  estimatedTotal?: unknown;
  baseFreightPreVat?: unknown;
  freightVat?: unknown;
  codFeePreVat?: unknown;
  codFeeVat?: unknown;
  insuranceKnowledge?: string | null;
  insuranceFee?: unknown;
  jtCode?: string | null;
  jtMessage?: string | null;
  originSnapshot?: unknown;
  warehouseProfile?: {
    warehouse?: { name?: string | null } | null;
  } | null;
}

export interface CostPhaseSummary {
  status: string;
  estimatedTotal: string | null;
}

/**
 * The admin-facing cost summary. It is a superset of the frontend
 * AdminCostSummary plus the per-phase sub-summaries the CSV export reads
 * without another request per row.
 */
export interface CostSummary {
  status: string;
  phase: string | null;
  currency: string;
  estimatedTotal: string | null;
  insuranceKnowledge: string;
  baseFreightPreVat: string | null;
  freightVat: string | null;
  codFeePreVat: string | null;
  codFeeVat: string | null;
  insuranceFee: string | null;
  warehouse: string | null;
  failureMessage: string | null;
  initial: CostPhaseSummary | null;
  fulfillment: CostPhaseSummary | null;
}

const ZERO = new Prisma.Decimal(0);
const MAX_FAILURE_MESSAGE = 160;

function round(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function decimalOf(value: unknown): Prisma.Decimal | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  try {
    return new Prisma.Decimal(text);
  } catch {
    return null;
  }
}

/** Every monetary value leaves the summary as a two-decimal string or null. */
function money(value: unknown): string | null {
  const parsed = decimalOf(value);
  return parsed ? round(parsed).toFixed(2) : null;
}

/** A component sum is only meaningful when every row actually contributed. */
function sumMoney(values: unknown[]): string | null {
  if (values.length === 0) return null;
  let total = ZERO;
  for (const value of values) {
    const parsed = decimalOf(value);
    if (!parsed) return null;
    total = total.plus(parsed);
  }
  return round(total).toFixed(2);
}

function timestamp(row: CostEstimateRow): number {
  const value = row.createdAt;
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isNaN(time) ? 0 : time;
  }
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Latest by createdAt, then by id so equal timestamps stay deterministic. */
function isLater(left: CostEstimateRow, right: CostEstimateRow): boolean {
  const leftTime = timestamp(left);
  const rightTime = timestamp(right);
  if (leftTime !== rightTime) return leftTime > rightTime;
  return left.id > right.id;
}

function latest(rows: CostEstimateRow[]): CostEstimateRow | null {
  let best: CostEstimateRow | null = null;
  for (const row of rows) {
    if (!best || isLater(row, best)) best = row;
  }
  return best;
}

function latestSuccess(rows: CostEstimateRow[]): CostEstimateRow | null {
  return latest(rows.filter((row) => row.status === 'SUCCESS'));
}

function latestFailure(rows: CostEstimateRow[]): CostEstimateRow | null {
  return latest(rows.filter((row) => row.status !== 'SUCCESS'));
}

/**
 * Multiple shipments may fail independently. The aggregate reports the
 * deterministic one: the lowest shipmentId, then the newest row inside that
 * shipment, so two viewers never see a different failure for the same order.
 */
function lowestShipmentFailure(rows: CostEstimateRow[]): CostEstimateRow | null {
  let best: CostEstimateRow | null = null;
  for (const row of rows) {
    if (!best) {
      best = row;
      continue;
    }
    const rowKey = row.shipmentId ?? '';
    const bestKey = best.shipmentId ?? '';
    if (rowKey !== bestKey) {
      if (rowKey < bestKey) best = row;
      continue;
    }
    if (isLater(row, best)) best = row;
  }
  return best;
}

/**
 * The display rule of §8.7: the latest success is authoritative; when no
 * success exists the latest named failure is shown instead of a fake zero.
 */
function pickApplicable(rows: CostEstimateRow[]): CostEstimateRow | null {
  return latestSuccess(rows) ?? latestFailure(rows);
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * The warehouse label comes from what the list already loaded: the joined
 * profile relation when the caller included it, otherwise the origin routing
 * snapshot. No extra query is issued per row.
 */
function warehouseLabel(row: CostEstimateRow | null): string | null {
  if (!row) return null;
  const relationName = row.warehouseProfile?.warehouse?.name;
  if (typeof relationName === 'string' && relationName.trim()) {
    return relationName.trim();
  }
  const origin = asObject(row.originSnapshot);
  const parts = [origin.province, origin.city, origin.area]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .map((part) => part.trim());
  if (parts.length > 0) return parts.join(' / ');
  const id = origin.warehouseId;
  if (typeof id === 'string' && id.trim()) return id.trim();
  return null;
}

function failureMessageOf(row: CostEstimateRow | null): string | null {
  if (!row) return null;
  const code = row.jtCode?.trim() || null;
  const message = row.jtMessage?.trim() || null;
  const text = code && message ? `${code}: ${message}` : (message ?? code);
  if (!text) return null;
  return text.length > MAX_FAILURE_MESSAGE
    ? text.slice(0, MAX_FAILURE_MESSAGE)
    : text;
}

function currencyOf(rows: CostEstimateRow[]): string {
  const currency = rows.find(
    (row) => typeof row.currency === 'string' && row.currency.trim(),
  )?.currency;
  return typeof currency === 'string' && currency.trim() ? currency : 'PHP';
}

function insuranceKnowledgeOf(rows: CostEstimateRow[]): string {
  if (rows.length === 0) return 'UNKNOWN';
  // An unknown package keeps the whole total honest: a missing insurance
  // confirmation must never be presented as "not insured".
  if (rows.some((row) => row.insuranceKnowledge == null || row.insuranceKnowledge === 'UNKNOWN')) {
    return 'UNKNOWN';
  }
  if (rows.some((row) => row.insuranceKnowledge === 'INSURED')) return 'INSURED';
  return 'NOT_INSURED';
}

function insuranceFeeOf(rows: CostEstimateRow[]): string | null {
  if (rows.length === 0) return null;
  if (!rows.every((row) => row.insuranceKnowledge === 'INSURED')) return null;
  return sumMoney(rows.map((row) => row.insuranceFee));
}

function componentTotal(rows: CostEstimateRow[], key: keyof CostEstimateRow): string | null {
  return sumMoney(rows.map((row) => row[key]));
}

function successSummary(
  rows: CostEstimateRow[],
  phase: string,
  initial: CostPhaseSummary | null,
  fulfillment: CostPhaseSummary | null,
): CostSummary {
  const estimatedTotal = sumMoney(rows.map((row) => row.estimatedTotal));
  return {
    status: 'SUCCESS',
    phase,
    currency: currencyOf(rows),
    estimatedTotal,
    insuranceKnowledge: insuranceKnowledgeOf(rows),
    baseFreightPreVat: componentTotal(rows, 'baseFreightPreVat'),
    freightVat: componentTotal(rows, 'freightVat'),
    codFeePreVat: componentTotal(rows, 'codFeePreVat'),
    codFeeVat: componentTotal(rows, 'codFeeVat'),
    insuranceFee: insuranceFeeOf(rows),
    warehouse: warehouseLabel(rows[0] ?? null),
    failureMessage: null,
    initial,
    fulfillment,
  };
}

function failureSummary(
  row: CostEstimateRow,
  phase: string,
  initial: CostPhaseSummary | null,
  fulfillment: CostPhaseSummary | null,
): CostSummary {
  return {
    status: row.status,
    phase,
    currency: currencyOf([row]),
    // A named failure never reports a price: especially never ₱0, but also
    // never a stale component. estimateCustomerCost sometimes lands in
    // baseFreightPreVat even on a failed quote (e.g. the Davao zero rate),
    // so every monetary field is nulled regardless of the stored row.
    estimatedTotal: null,
    insuranceKnowledge: insuranceKnowledgeOf([row]),
    baseFreightPreVat: null,
    freightVat: null,
    codFeePreVat: null,
    codFeeVat: null,
    insuranceFee: null,
    warehouse: warehouseLabel(row),
    failureMessage: failureMessageOf(row),
    initial,
    fulfillment,
  };
}

function phaseSummary(rows: CostEstimateRow[]): CostPhaseSummary | null {
  if (rows.length === 0) return null;
  const chosen = pickApplicable(rows);
  if (!chosen) return null;
  return {
    status: chosen.status,
    estimatedTotal: chosen.status === 'SUCCESS' ? money(chosen.estimatedTotal) : null,
  };
}

function emptySummary(): CostSummary {
  return {
    status: 'PENDING',
    phase: null,
    currency: 'PHP',
    estimatedTotal: null,
    insuranceKnowledge: 'UNKNOWN',
    baseFreightPreVat: null,
    freightVat: null,
    codFeePreVat: null,
    codFeeVat: null,
    insuranceFee: null,
    warehouse: null,
    failureMessage: null,
    initial: null,
    fulfillment: null,
  };
}

interface FulfillmentChoice {
  successes: CostEstimateRow[];
  failures: CostEstimateRow[];
}

/**
 * One shipment contributes its latest successful FULFILLMENT; a shipment
 * whose every quote failed contributes its latest named failure. The grouping
 * key is the shipment itself, so an order with two boxes is not collapsed
 * into the newest box alone.
 */
function choosePerShipment(rows: CostEstimateRow[]): FulfillmentChoice {
  const groups = new Map<string, CostEstimateRow[]>();
  for (const row of rows) {
    const key = row.shipmentId ?? '__order__';
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  const successes: CostEstimateRow[] = [];
  const failures: CostEstimateRow[] = [];
  for (const group of groups.values()) {
    const success = latestSuccess(group);
    if (success) successes.push(success);
    else {
      const failure = latestFailure(group);
      if (failure) failures.push(failure);
    }
  }
  return { successes, failures };
}

/**
 * Builds the per-order cost display from every cost snapshot of that order.
 * The summary is read-only: it never writes a total back to the order.
 */
export function summarizeOrderCosts(rows: CostEstimateRow[]): CostSummary {
  if (rows.length === 0) return emptySummary();

  const initialRows = rows.filter((row) => row.phase === 'INITIAL');
  const fulfillmentRows = rows.filter((row) => row.phase === 'FULFILLMENT');
  const manualRows = rows.filter((row) => row.phase === 'MANUAL_RECHECK');

  const initial = phaseSummary(initialRows);

  if (fulfillmentRows.length > 0) {
    const choice = choosePerShipment(fulfillmentRows);
    // The order total is trustworthy only when EVERY applicable shipment
    // succeeded. Summing the successful boxes while a box is failed would
    // understate the logistics cost the finance CSV reports.
    if (choice.failures.length > 0) {
      const failure = lowestShipmentFailure(choice.failures);
      const fulfillment: CostPhaseSummary | null = failure
        ? { status: failure.status, estimatedTotal: null }
        : null;
      if (failure) {
        return failureSummary(failure, 'FULFILLMENT', initial, fulfillment);
      }
    }

    const fulfillment: CostPhaseSummary = {
      status: 'SUCCESS',
      estimatedTotal: sumMoney(choice.successes.map((row) => row.estimatedTotal)),
    };
    return successSummary(choice.successes, 'FULFILLMENT', initial, fulfillment);
  }

  // No shipment-level fulfillment row exists: the INITIAL snapshot is the
  // applicable phase. Manual rechecks only supply a value when no INITIAL row
  // was ever frozen (for example after the cost switch was enabled later).
  const applicable = initialRows.length > 0 ? initialRows : manualRows;
  const chosen = pickApplicable(applicable);
  if (!chosen) return { ...emptySummary(), initial };

  const fulfillment = null;
  if (chosen.status === 'SUCCESS') {
    return successSummary([chosen], chosen.phase, initial, fulfillment);
  }
  return failureSummary(chosen, chosen.phase, initial, fulfillment);
}
