import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Sales authority (how many units may still be sold) is deliberately separate
 * from physical stock:
 *
 * - TRIAL: sellable = trialOrderLimit - active pre-order quota still held.
 *   Physical inventory is ignored (the product is not procured yet).
 * - PROCURING / RESTOCKING / ON_SALE:
 *   sellable = real available (on_hand - reserved)
 *            + remaining quantity of open purchase/replenishment plans
 *            - active pre-order quota still held.
 *
 * A quota reservation records demand accepted without physical stock. When a
 * plan is received, allocation converts quota into real InventoryReservation
 * rows oldest-first; the formula stays continuous across that conversion
 * (real available drops by the allocation while active quota drops equally).
 */
export type SalesStage = 'TRIAL' | 'PROCURING' | 'ON_SALE' | 'RESTOCKING';

export interface SkuSellable {
  skuId: string;
  salesStage: SalesStage;
  trialOrderLimit: number | null;
  isBundle: boolean;
  onHand: number;
  reserved: number;
  realAvailable: number;
  openPlanQuantity: number;
  openPlanCount: number;
  activeQuotaRemaining: number;
  sellable: number;
  preorder: boolean;
  /** Earliest expected arrival derived from plans (or the SKU fallback). */
  expectedArrivalDate: string | null;
}

type SellableClient = Pick<
  Prisma.TransactionClient,
  'sku' | 'inventory' | 'stockPlan' | 'skuQuotaReservation'
>;

const OPEN_PLAN_STATUSES = ['CONFIRMED', 'PARTIALLY_RECEIVED'] as const;

export function toIsoDate(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * Shopper-facing pre-order signals. TRIAL SKUs sell against the trial quota
 * rather than physical stock, so they must look and behave like any normal
 * in-stock product: the storefront never shows pre-order / estimated-arrival
 * wording for them. The trial label stays in the admin inventory pages.
 */
export function storefrontPreorderSignals(
  row:
    | Pick<SkuSellable, 'salesStage' | 'preorder' | 'expectedArrivalDate'>
    | undefined,
): { preorder: boolean; expectedArrivalDate: string | null } {
  if (!row || row.salesStage === 'TRIAL') {
    return { preorder: false, expectedArrivalDate: null };
  }
  return {
    preorder: row.preorder,
    expectedArrivalDate: row.expectedArrivalDate,
  };
}

export async function sellableBySku(
  client: SellableClient,
  skuIds: readonly string[],
  options: { warehouseId?: string } = {},
): Promise<Map<string, SkuSellable>> {
  const ids = [...new Set(skuIds)];
  const result = new Map<string, SkuSellable>();
  if (ids.length === 0) return result;

  const [skus, inventoryRows, plans, quotas] = await Promise.all([
    client.sku.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        isBundle: true,
        salesStage: true,
        trialOrderLimit: true,
        expectedArrivalDate: true,
      },
    }),
    client.inventory.groupBy({
      by: ['skuId'],
      where: {
        skuId: { in: ids },
        ...(options.warehouseId ? { warehouseId: options.warehouseId } : {}),
      },
      _sum: { onHand: true, reserved: true },
    }),
    client.stockPlan.findMany({
      where: { skuId: { in: ids }, status: { in: [...OPEN_PLAN_STATUSES] } },
      select: {
        skuId: true,
        quantity: true,
        receivedQuantity: true,
        expectedArrivalDate: true,
      },
    }),
    client.skuQuotaReservation.groupBy({
      by: ['skuId'],
      where: { skuId: { in: ids }, status: 'ACTIVE' },
      _sum: { quantity: true, fulfilledQuantity: true },
    }),
  ]);

  const skuById = new Map(skus.map((sku) => [sku.id, sku]));
  const stockById = new Map(
    inventoryRows.map((row) => [
      row.skuId,
      {
        onHand: row._sum.onHand ?? 0,
        reserved: row._sum.reserved ?? 0,
      },
    ]),
  );
  const plansBySku = new Map<
    string,
    { quantity: number; count: number; earliest: Date | null }
  >();
  for (const plan of plans) {
    const remaining = Math.max(0, plan.quantity - plan.receivedQuantity);
    const bucket = plansBySku.get(plan.skuId) ?? {
      quantity: 0,
      count: 0,
      earliest: null,
    };
    bucket.quantity += remaining;
    if (remaining > 0) {
      bucket.count += 1;
      if (plan.expectedArrivalDate) {
        const date =
          plan.expectedArrivalDate instanceof Date
            ? plan.expectedArrivalDate
            : new Date(plan.expectedArrivalDate);
        if (!Number.isNaN(date.getTime())) {
          bucket.earliest =
            bucket.earliest && bucket.earliest < date ? bucket.earliest : date;
        }
      }
    }
    plansBySku.set(plan.skuId, bucket);
  }
  const quotaBySku = new Map(
    quotas.map((row) => [
      row.skuId,
      Math.max(
        0,
        (row._sum.quantity ?? 0) - (row._sum.fulfilledQuantity ?? 0),
      ),
    ]),
  );

  for (const skuId of ids) {
    const sku = skuById.get(skuId);
    const stage = (sku?.salesStage ?? 'ON_SALE') as SalesStage;
    const trialOrderLimit = sku?.trialOrderLimit ?? null;
    const isBundle = sku?.isBundle ?? false;
    const stock = stockById.get(skuId) ?? { onHand: 0, reserved: 0 };
    const realAvailable = Math.max(0, stock.onHand - stock.reserved);
    const plan = plansBySku.get(skuId) ?? {
      quantity: 0,
      count: 0,
      earliest: null,
    };
    const activeQuotaRemaining = quotaBySku.get(skuId) ?? 0;
    const skuEta = sku?.expectedArrivalDate ?? null;

    let sellable: number;
    let preorder: boolean;
    let expectedArrivalDate: string | null;
    if (isBundle) {
      sellable = 0;
      preorder = false;
      expectedArrivalDate = null;
    } else if (stage === 'TRIAL') {
      sellable = Math.max(0, (trialOrderLimit ?? 0) - activeQuotaRemaining);
      preorder = sellable > 0;
      expectedArrivalDate = toIsoDate(plan.earliest ?? skuEta);
    } else {
      sellable = Math.max(
        0,
        realAvailable + plan.quantity - activeQuotaRemaining,
      );
      preorder =
        sellable > 0 &&
        realAvailable <= 0 &&
        (stage !== 'ON_SALE' || plan.quantity > 0);
      expectedArrivalDate =
        plan.earliest || stage !== 'ON_SALE' ? toIsoDate(plan.earliest ?? skuEta) : null;
    }

    result.set(skuId, {
      skuId,
      salesStage: stage,
      trialOrderLimit,
      isBundle,
      onHand: stock.onHand,
      reserved: stock.reserved,
      realAvailable,
      openPlanQuantity: plan.quantity,
      openPlanCount: plan.count,
      activeQuotaRemaining,
      sellable,
      preorder,
      expectedArrivalDate,
    });
  }

  return result;
}
