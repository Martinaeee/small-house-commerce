import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  BackInStockService,
  type BackInStockClaim,
} from '../newsletter/back-in-stock.service.js';
import {
  sellableBySku as computeSellableBySku,
  toIsoDate,
  type SalesStage,
  type SkuSellable,
} from './inventory-sellable.js';

/**
 * Inventory operations shared by orders (reserve/release) and the admin
 * adjustment endpoint. available is always computed: on_hand - reserved.
 */
export interface SkuStock {
  onHand: number;
  reserved: number;
  available: number;
}

/** One absolute stock-set request inside a batch. */
export interface SetOnHandBatchInput {
  skuId: string;
  onHand: number;
  reason?: string | null;
}

/**
 * Settled outcome for one batch entry. A failure carries a message but never
 * aborts the batch or rolls back other entries' ledger writes.
 */
export type SetOnHandBatchResult =
  | { skuId: string; ok: true; onHand: number; reserved: number; available: number }
  | { skuId: string; ok: false; error: string };

/** Ledger writes per chunk; chunks run sequentially. */
const BATCH_CHUNK_SIZE = 10;

export interface UpdateStageInput {
  salesStage: SalesStage;
  trialOrderLimit?: number | null;
  expectedArrivalDate?: string | null;
}

export type UpdateStageBatchResult =
  | {
      skuId: string;
      ok: true;
      salesStage: SalesStage;
      trialOrderLimit: number | null;
      expectedArrivalDate: string | null;
    }
  | { skuId: string; ok: false; error: string };

export interface CreatePlanInput {
  kind: 'PURCHASE' | 'REPLENISHMENT';
  quantity: number;
  expectedArrivalDate?: string | null;
  note?: string | null;
  qianyiPurchaseOrderNo?: string | null;
}

export interface UpdatePlanInput {
  quantity?: number;
  expectedArrivalDate?: string | null;
  note?: string | null;
}

function parseDateOnly(value: string | null | undefined): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new BadRequestException('Date must be YYYY-MM-DD');
  }
  const date = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || toIsoDate(date) !== trimmed) {
    throw new BadRequestException('Date must be a valid YYYY-MM-DD');
  }
  return date;
}

function stageAfterPlan(
  current: SalesStage,
  kind: 'PURCHASE' | 'REPLENISHMENT',
): SalesStage {
  if (current === 'TRIAL') return 'PROCURING';
  if (current === 'ON_SALE') {
    return kind === 'PURCHASE' ? 'PROCURING' : 'RESTOCKING';
  }
  return current;
}

function serializePlan(plan: {
  id: string;
  skuId: string;
  kind: string;
  quantity: number;
  receivedQuantity: number;
  expectedArrivalDate: Date | null;
  status: string;
  note: string | null;
  qianyiPurchaseOrderNo: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: plan.id,
    skuId: plan.skuId,
    kind: plan.kind as 'PURCHASE' | 'REPLENISHMENT',
    quantity: plan.quantity,
    receivedQuantity: plan.receivedQuantity,
    remainingQuantity: Math.max(0, plan.quantity - plan.receivedQuantity),
    expectedArrivalDate: toIsoDate(plan.expectedArrivalDate),
    status: plan.status as
      | 'CONFIRMED'
      | 'PARTIALLY_RECEIVED'
      | 'RECEIVED'
      | 'CANCELLED',
    note: plan.note,
    qianyiPurchaseOrderNo: plan.qianyiPurchaseOrderNo,
    createdBy: plan.createdBy,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly backInStock: BackInStockService,
  ) {}

  /**
   * on_hand / reserved / available per SKU, across all warehouses. SKUs with no
   * inventory row are absent (callers treat a miss as zero) — the same contract
   * availableBySku has always had.
   */
  async stockBySku(skuIds: string[], client: Prisma.TransactionClient = this.prisma): Promise<Map<string, SkuStock>> {
    const result = new Map<string, SkuStock>();
    if (skuIds.length === 0) return result;

    const grouped = await client.inventory.groupBy({
      by: ['skuId'],
      where: { skuId: { in: skuIds } },
      _sum: { onHand: true, reserved: true },
    });

    for (const row of grouped) {
      const onHand = row._sum.onHand ?? 0;
      const reserved = row._sum.reserved ?? 0;
      result.set(row.skuId, { onHand, reserved, available: onHand - reserved });
    }

    return result;
  }

  /**
   * Sales authority per SKU (trial quota / real stock + incoming plans minus
   * pre-order demand). See inventory-sellable.ts for the formula.
   */
  async sellableBySku(
    skuIds: string[],
    client: Prisma.TransactionClient = this.prisma,
    options: { warehouseId?: string } = {},
  ): Promise<Map<string, SkuSellable>> {
    return computeSellableBySku(client, skuIds, options);
  }

  /**
   * How many units each SKU may still accept. Orders validate against this
   * (not raw on-hand) so trial quotas and incoming plans are sellable.
   */
  async availableBySku(skuIds: string[], client: Prisma.TransactionClient = this.prisma): Promise<Map<string, number>> {
    const sellable = await this.sellableBySku(skuIds, client);
    return new Map([...sellable].map(([skuId, row]) => [skuId, row.sellable]));
  }

  /** Serializes reservations/allocations for one SKU inside a transaction. */
  private async lockSku(tx: Prisma.TransactionClient, skuId: string): Promise<void> {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${skuId}))`;
  }

  /**
   * Reserves stock (or, when real stock is short, pre-order quota) for an
   * order (DATABASE.md §30: reserve without touching on-hand). Caller is
   * responsible for the surrounding transaction.
   */
  async reserveWithin(
    tx: Prisma.TransactionClient,
    skuId: string,
    warehouseId: string,
    quantity: number,
    orderId: string,
  ): Promise<void> {
    await this.reserveSellableForSku(tx, skuId, warehouseId, quantity, orderId);
  }

  /**
   * Kept as a separate entry point for bundle component reservations; it now
   * shares the same sales-authority logic (real stock first, quota second).
   */
  async reserveConditionalWithin(
    tx: Prisma.TransactionClient,
    skuId: string,
    warehouseId: string,
    quantity: number,
    orderId: string,
  ): Promise<void> {
    await this.reserveSellableForSku(tx, skuId, warehouseId, quantity, orderId);
  }

  private async reserveSellableForSku(
    tx: Prisma.TransactionClient,
    skuId: string,
    warehouseId: string,
    quantity: number,
    orderId: string,
  ): Promise<void> {
    if (quantity <= 0) return;
    await this.lockSku(tx, skuId);
    const info = (
      await computeSellableBySku(tx, [skuId], { warehouseId })
    ).get(skuId)!;

    if (info.isBundle) {
      throw new BadRequestException({ statusCode: 400, code: 'SKU_UNAVAILABLE', message: 'Bundle SKU stock is derived from its components' });
    }

    if (info.sellable < quantity) {
      const inventory = await tx.inventory.findUnique({
        where: { skuId_warehouseId: { skuId, warehouseId } },
      });
      if (!inventory && info.salesStage !== 'TRIAL' && info.openPlanQuantity === 0) {
        throw new BadRequestException({ statusCode: 400, code: 'SKU_UNAVAILABLE', message: 'SKU has no inventory record' });
      }
      throw new BadRequestException({
        statusCode: 400,
        code: 'INSUFFICIENT_STOCK',
        message: `Insufficient stock: available ${info.sellable}, requested ${quantity}`,
      });
    }

    if (info.salesStage === 'TRIAL') {
      await tx.skuQuotaReservation.create({
        data: { orderId, skuId, warehouseId, quantity },
      });
      // Trial stock is normally zero, but if physical units already exist,
      // convert the waiting demand into real reservations so the order can
      // ship without a separate step.
      await this.allocateQuotaReservationsWithin(tx, skuId, warehouseId);
      return;
    }

    const realTake = Math.min(info.realAvailable, quantity);
    if (realTake > 0) {
      let inventory = await tx.inventory.findUnique({
        where: { skuId_warehouseId: { skuId, warehouseId } },
      });
      if (!inventory) {
        throw new BadRequestException({ statusCode: 400, code: 'SKU_UNAVAILABLE', message: 'SKU has no inventory record' });
      }
      await tx.$queryRaw`SELECT id FROM inventory WHERE id = ${inventory.id}::uuid FOR UPDATE`;
      inventory = await tx.inventory.findUniqueOrThrow({ where: { id: inventory.id } });
      await tx.inventory.update({
        where: { id: inventory.id },
        data: { reserved: { increment: realTake } },
      });
      await tx.inventoryReservation.create({
        data: { orderId, skuId, warehouseId, quantity: realTake },
      });
      await tx.inventoryMovement.create({
        data: {
          skuId,
          warehouseId,
          movementType: 'ORDER_RESERVED',
          quantity: realTake,
          referenceType: 'ORDER',
          referenceId: orderId,
        },
      });
    }

    const quotaTake = quantity - realTake;
    if (quotaTake > 0) {
      await tx.skuQuotaReservation.create({
        data: { orderId, skuId, warehouseId, quantity: quotaTake },
      });
    }
  }

  /**
   * Reserves all the physical stock an order owes at once — every SKU or
   * none. Online orders call this when the gateway verifies the payment
   * (they hold no stock while the payment is open); a shortfall writes
   * nothing and is reported back so the caller can flag the paid order for a
   * human instead of losing the payment.
   */
  async reserveOrderIfAvailable(
    tx: Prisma.TransactionClient,
    requirements: readonly { skuId: string; quantity: number }[],
    warehouseId: string,
    orderId: string,
  ): Promise<
    | { reserved: true }
    | { reserved: false; shortfalls: { skuId: string; available: number; requested: number }[] }
  > {
    const bySku = new Map<string, number>();
    for (const requirement of requirements) {
      if (requirement.quantity <= 0) continue;
      bySku.set(requirement.skuId, (bySku.get(requirement.skuId) ?? 0) + requirement.quantity);
    }
    if (bySku.size === 0) return { reserved: true };

    const skuIds = [...bySku.keys()].sort();
    for (const skuId of skuIds) await this.lockSku(tx, skuId);
    const sellableBySku = await computeSellableBySku(tx, skuIds, { warehouseId });

    const shortfalls: { skuId: string; available: number; requested: number }[] = [];
    for (const skuId of skuIds) {
      const available = sellableBySku.get(skuId)?.sellable ?? 0;
      const requested = bySku.get(skuId)!;
      if (available < requested) shortfalls.push({ skuId, available, requested });
    }
    if (shortfalls.length > 0) return { reserved: false, shortfalls };

    for (const skuId of skuIds) {
      await this.reserveWithin(tx, skuId, warehouseId, bySku.get(skuId)!, orderId);
    }
    return { reserved: true };
  }

  /**
   * Releases every active reservation of an order (DATABASE.md §31: cancel /
   * deny release remaining reservations). Pre-order quota reservations are
   * released too, so the sellable quota returns immediately.
   */
  async releaseForOrder(
    tx: Prisma.TransactionClient,
    orderId: string,
    { claimBackInStock = false }: { claimBackInStock?: boolean } = {},
  ): Promise<BackInStockClaim[]> {
    const [reservations, quotaReservations] = await Promise.all([
      tx.inventoryReservation.findMany({
        where: { orderId, status: 'ACTIVE' },
        orderBy: [{ skuId: 'asc' }, { id: 'asc' }],
      }),
      tx.skuQuotaReservation.findMany({
        where: { orderId, status: 'ACTIVE' },
        orderBy: [{ skuId: 'asc' }, { id: 'asc' }],
      }),
    ]);
    if (reservations.length === 0 && quotaReservations.length === 0) return [];

    const changedSkuIds = [
      ...new Set([
        ...reservations.map(({ skuId }) => skuId),
        ...quotaReservations.map(({ skuId }) => skuId),
      ]),
    ];
    const before = claimBackInStock
      ? await this.backInStock.snapshotForChangedSkusWithin(tx, changedSkuIds)
      : null;

    for (const reservation of reservations) {
      await tx.inventory.update({
        where: { skuId_warehouseId: { skuId: reservation.skuId, warehouseId: reservation.warehouseId } },
        data: { reserved: { decrement: reservation.quantity } },
      });
      await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: { status: 'RELEASED' },
      });
      await tx.inventoryMovement.create({
        data: {
          skuId: reservation.skuId,
          warehouseId: reservation.warehouseId,
          movementType: 'RESERVATION_RELEASED',
          quantity: reservation.quantity,
          referenceType: 'ORDER',
          referenceId: orderId,
        },
      });
    }
    for (const quota of quotaReservations) {
      await tx.skuQuotaReservation.update({
        where: { id: quota.id },
        data: { status: 'RELEASED' },
      });
    }

    if (!before) return [];
    const after = await this.backInStock.snapshotForChangedSkusWithin(
      tx,
      changedSkuIds,
    );
    return this.backInStock.claimTransitionsWithin(tx, before, after);
  }

  /**
   * Consumes a subset of an order's certified reservations on shipment
   * (DATABASE.md §32: at shipment the reservation converts to a physical
   * SHIPMENT movement — reserved and on-hand each drop once, never twice).
   * Works per SKU so a partial shipment only consumes the lines actually
   * boxed; the remaining reservation stays ACTIVE for a later shipment or a
   * cancel/release. Throws if the reserved quantity is insufficient.
   */
  async consumeForOrder(
    tx: Prisma.TransactionClient,
    orderId: string,
    bySku: Map<string, number>,
  ): Promise<void> {
    for (const [skuId, quantity] of bySku) {
      if (quantity <= 0) continue;
      const reservations = await tx.inventoryReservation.findMany({
        where: {
          orderId,
          skuId,
          status: 'ACTIVE',
        },
        orderBy: { createdAt: 'asc' as const },
      });
      const total = reservations.reduce((sum, r) => sum + r.quantity, 0);
      if (total < quantity) {
        throw new BadRequestException(
          `Insufficient reservation for SKU ${skuId}: reserved ${total}, shipping ${quantity}`,
        );
      }

      // One deduction across the reserved/on-hand pair (available unchanged).
      await tx.inventory.update({
        where: { skuId_warehouseId: { skuId, warehouseId: reservations[0].warehouseId } },
        data: {
          reserved: { decrement: quantity },
          onHand: { decrement: quantity },
        },
      });
      await tx.inventoryMovement.create({
        data: {
          skuId,
          warehouseId: reservations[0].warehouseId,
          movementType: 'SHIPMENT',
          quantity,
          referenceType: 'ORDER',
          referenceId: orderId,
        },
      });

      // Walk reservations oldest-first; fully covered ones become CONSUMED, a
      // partially covered one keeps the remainder ACTIVE.
      let remaining = quantity;
      for (const reservation of reservations) {
        if (remaining <= 0) break;
        const consume = Math.min(reservation.quantity, remaining);
        remaining -= consume;
        if (consume === reservation.quantity) {
          await tx.inventoryReservation.update({
            where: { id: reservation.id },
            data: { status: 'CONSUMED' },
          });
        } else {
          await tx.inventoryReservation.update({
            where: { id: reservation.id },
            data: { quantity: reservation.quantity - consume },
          });
        }
      }
    }
  }

  /**
   * Manual stock adjustment (DATABASE.md §33 MANUAL_ADJUSTMENT). A negative
   * quantity reduces on-hand; on-hand may not go below zero.
   */
  async adjust(
    skuId: string,
    quantity: number,
    reason: string | undefined,
    operatorId: string | undefined,
  ) {
    if (quantity === 0) {
      throw new BadRequestException('Adjustment quantity must not be zero');
    }
    return this.mutateManualStock(
      skuId,
      { kind: 'DELTA', value: quantity },
      reason,
      operatorId,
    );
  }

  /**
   * Absolute stock set, used by the product form (the admin types the number
   * they want, not a delta). Writes the same MANUAL_ADJUSTMENT movement an
   * adjustment does, so the audit trail stays complete, but takes a target so
   * the write is idempotent regardless of how stale the form's copy is.
   */
  async setOnHand(
    skuId: string,
    onHand: number,
    reason: string | undefined,
    operatorId: string | undefined,
  ) {
    if (!Number.isInteger(onHand) || onHand < 0) {
      throw new BadRequestException('Stock must be a whole number of 0 or more');
    }
    return this.mutateManualStock(
      skuId,
      { kind: 'ABSOLUTE', value: onHand },
      reason ?? 'Stock set from product form',
      operatorId,
    );
  }

  private async mutateManualStock(
    skuId: string,
    mutation:
      | { kind: 'DELTA'; value: number }
      | { kind: 'ABSOLUTE'; value: number },
    reason: string | undefined,
    operatorId: string | undefined,
  ) {
    const sku = await this.prisma.sku.findUnique({
      where: { id: skuId },
      select: { isBundle: true },
    });
    if (sku?.isBundle) {
      throw new BadRequestException('Virtual Bundle stock is derived from its components and cannot be adjusted directly');
    }
    const warehouse = await this.defaultWarehouse();
    const { stock, claims } = await this.prisma.$transaction(async (tx) => {
      const before = await this.backInStock.snapshotForChangedSkusWithin(tx, [
        skuId,
      ]);
      let current = await tx.inventory.findUnique({
        where: {
          skuId_warehouseId: { skuId, warehouseId: warehouse.id },
        },
      });
      if (current) {
        await tx.$queryRaw`SELECT id FROM inventory WHERE id = ${current.id}::uuid FOR UPDATE`;
        current = await tx.inventory.findUniqueOrThrow({
          where: { id: current.id },
        });
      }

      if (!current && mutation.kind === 'DELTA' && mutation.value < 0) {
        throw new BadRequestException('Cannot open a negative inventory record');
      }
      const currentOnHand = current?.onHand ?? 0;
      const reserved = current?.reserved ?? 0;
      const target =
        mutation.kind === 'ABSOLUTE'
          ? mutation.value
          : currentOnHand + mutation.value;
      if (target < 0) {
        throw new BadRequestException('Adjustment would make on-hand negative');
      }
      if (target < reserved) {
        throw new BadRequestException(
          `Stock cannot go below the ${reserved} unit(s) reserved by open orders`,
        );
      }

      const delta = target - currentOnHand;
      if (delta === 0) {
        return {
          stock: {
            onHand: currentOnHand,
            reserved,
            available: currentOnHand - reserved,
          },
          claims: [] as BackInStockClaim[],
        };
      }

      const updated = current
        ? await tx.inventory.update({
            where: { id: current.id },
            data: { onHand: { increment: delta } },
          })
        : await tx.inventory.create({
            data: {
              skuId,
              warehouseId: warehouse.id,
              onHand: target,
              reserved: 0,
            },
          });
      await tx.inventoryMovement.create({
        data: {
          skuId,
          warehouseId: warehouse.id,
          movementType: 'MANUAL_ADJUSTMENT',
          quantity: delta,
          operatorId,
          reason: reason ?? (current ? undefined : 'initial stock'),
        },
      });

      // Newly arrived stock serves waiting pre-orders first.
      if (delta > 0) {
        await this.allocateQuotaReservationsWithin(tx, skuId, warehouse.id);
      }
      const refreshed = await tx.inventory.findUniqueOrThrow({
        where: { id: updated.id },
      });

      const after = await this.backInStock.snapshotForChangedSkusWithin(tx, [
        skuId,
      ]);
      const claims = await this.backInStock.claimTransitionsWithin(
        tx,
        before,
        after,
      );
      return {
        stock: {
          onHand: refreshed.onHand,
          reserved: refreshed.reserved,
          available: refreshed.onHand - refreshed.reserved,
        },
        claims,
      };
    });

    if (claims.length > 0) {
      await this.backInStock.deliverClaims(claims);
    }
    return stock;
  }

  /**
   * Settles one chunk of a batch, one SKU at a time. Every entry goes through
   * setOnHand() — the only MANUAL_ADJUSTMENT write path — and a per-SKU throw
   * is caught into an `{ ok: false }` result so a failing SKU never rolls back
   * (or blocks) the others. Kept as its own method so chunk boundaries are
   * observable in tests.
   */
  async settleChunk(
    chunk: readonly SetOnHandBatchInput[],
    operatorId: string | undefined,
  ): Promise<SetOnHandBatchResult[]> {
    const results: SetOnHandBatchResult[] = [];
    for (const input of chunk) {
      try {
        const stock = await this.setOnHand(
          input.skuId,
          input.onHand,
          input.reason ?? undefined,
          operatorId,
        );
        results.push({ skuId: input.skuId, ok: true, ...stock });
      } catch (error) {
        results.push({
          skuId: input.skuId,
          ok: false,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
    return results;
  }

  /**
   * Batch absolute stock set for the product form's two-phase save (graph
   * first, stock second). Entries are processed through setOnHand() in chunks
   * of ten, strictly sequentially; there is deliberately no all-SKU
   * transaction — successful ledger writes stay committed when another SKU
   * fails, and the caller resubmits only the failed rows. Results are returned
   * in input order. The request size is bounded by the DTO (max 100).
   */
  async setOnHandBatch(
    inputs: readonly SetOnHandBatchInput[],
    operatorId: string | undefined,
  ): Promise<SetOnHandBatchResult[]> {
    const results: SetOnHandBatchResult[] = [];
    for (let start = 0; start < inputs.length; start += BATCH_CHUNK_SIZE) {
      const chunkResults = await this.settleChunk(
        inputs.slice(start, start + BATCH_CHUNK_SIZE),
        operatorId,
      );
      results.push(...chunkResults);
    }
    return results;
  }

  /**
   * Converts waiting pre-order quota into real reservations, oldest first,
   * using whatever physical stock is currently free in each reservation's
   * warehouse. Called after any stock increase (plan receipt, manual adjust,
   * and later ERP sync). Returns the total units allocated.
   */
  async allocateQuotaReservationsWithin(
    tx: Prisma.TransactionClient,
    skuId: string,
    warehouseId?: string,
  ): Promise<number> {
    await this.lockSku(tx, skuId);
    const quotas = await tx.skuQuotaReservation.findMany({
      where: {
        skuId,
        status: 'ACTIVE',
        ...(warehouseId ? { warehouseId } : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    let allocatedTotal = 0;

    for (const quota of quotas) {
      const remaining = quota.quantity - quota.fulfilledQuantity;
      if (remaining <= 0) {
        await tx.skuQuotaReservation.update({
          where: { id: quota.id },
          data: { status: 'FULFILLED' },
        });
        continue;
      }
      let inventory = await tx.inventory.findUnique({
        where: {
          skuId_warehouseId: { skuId, warehouseId: quota.warehouseId },
        },
      });
      if (!inventory) continue;
      await tx.$queryRaw`SELECT id FROM inventory WHERE id = ${inventory.id}::uuid FOR UPDATE`;
      inventory = await tx.inventory.findUniqueOrThrow({
        where: { id: inventory.id },
      });
      const available = inventory.onHand - inventory.reserved;
      if (available <= 0) continue;

      const allocate = Math.min(remaining, available);
      await tx.inventory.update({
        where: { id: inventory.id },
        data: { reserved: { increment: allocate } },
      });
      await tx.inventoryReservation.create({
        data: {
          orderId: quota.orderId,
          skuId,
          warehouseId: quota.warehouseId,
          quantity: allocate,
        },
      });
      await tx.inventoryMovement.create({
        data: {
          skuId,
          warehouseId: quota.warehouseId,
          movementType: 'ORDER_RESERVED',
          quantity: allocate,
          referenceType: 'ORDER',
          referenceId: quota.orderId,
        },
      });
      const fulfilledQuantity = quota.fulfilledQuantity + allocate;
      await tx.skuQuotaReservation.update({
        where: { id: quota.id },
        data: {
          fulfilledQuantity,
          status: fulfilledQuantity >= quota.quantity ? 'FULFILLED' : 'ACTIVE',
        },
      });
      allocatedTotal += allocate;
    }

    return allocatedTotal;
  }

  // --- sales stage / purchase & replenishment plans ------------------------

  async plansBySku(skuIds: string[]) {
    const ids = [...new Set(skuIds)];
    const result = new Map<string, ReturnType<typeof serializePlan>[]>();
    if (ids.length === 0) return result;
    const plans = await this.prisma.stockPlan.findMany({
      where: { skuId: { in: ids } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const plan of plans) {
      const list = result.get(plan.skuId) ?? [];
      list.push(serializePlan(plan));
      result.set(plan.skuId, list);
    }
    return result;
  }

  async updateStage(skuId: string, input: UpdateStageInput) {
    const sku = await this.prisma.sku.findUnique({
      where: { id: skuId },
      select: {
        id: true,
        isBundle: true,
        salesStage: true,
        trialOrderLimit: true,
        expectedArrivalDate: true,
        qianyiSkuCode: true,
      },
    });
    if (!sku) throw new NotFoundException('SKU not found');
    if (sku.isBundle) {
      throw new BadRequestException(
        'Virtual Bundle stock is derived from its components and cannot be managed directly',
      );
    }
    if (
      input.salesStage === 'ON_SALE' &&
      sku.salesStage !== 'ON_SALE' &&
      !sku.qianyiSkuCode?.trim()
    ) {
      throw new BadRequestException(
        '请先绑定千易 SKU 后再调整为正式销售阶段',
      );
    }

    let limit = sku.trialOrderLimit;
    if (input.trialOrderLimit !== undefined) {
      if (input.trialOrderLimit !== null) {
        if (
          !Number.isInteger(input.trialOrderLimit) ||
          input.trialOrderLimit < 0 ||
          input.trialOrderLimit > 1_000_000
        ) {
          throw new BadRequestException(
            'Trial order limit must be a whole number between 0 and 1,000,000',
          );
        }
        limit = input.trialOrderLimit;
      } else {
        limit = null;
      }
    }
    if (input.salesStage === 'TRIAL' && (limit === null || limit === undefined)) {
      throw new BadRequestException(
        'Trial order limit is required for the TRIAL stage',
      );
    }
    const eta =
      input.expectedArrivalDate === undefined
        ? sku.expectedArrivalDate
        : parseDateOnly(input.expectedArrivalDate);

    await this.prisma.sku.update({
      where: { id: skuId },
      data: {
        salesStage: input.salesStage,
        trialOrderLimit: limit,
        expectedArrivalDate: eta,
      },
    });
    return {
      skuId,
      salesStage: input.salesStage,
      trialOrderLimit: limit,
      expectedArrivalDate: toIsoDate(eta),
    };
  }

  /**
   * Applies the same stage change to a bounded list of SKUs, one at a time.
   * Each SKU goes through updateStage() so the per-SKU rules (bundle guard,
   * qianyi binding required before ON_SALE, trial limit validation) stay in
   * one place; a failing SKU never blocks the others and is reported per SKU.
   */
  async updateStageBatch(
    skuIds: readonly string[],
    input: UpdateStageInput,
  ): Promise<UpdateStageBatchResult[]> {
    const results: UpdateStageBatchResult[] = [];
    for (const skuId of skuIds) {
      try {
        const result = await this.updateStage(skuId, input);
        results.push({ ...result, ok: true });
      } catch (error) {
        results.push({
          skuId,
          ok: false,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
    return results;
  }

  async createPlan(
    skuId: string,
    input: CreatePlanInput,
    operatorId?: string,
  ) {
    const sku = await this.prisma.sku.findUnique({
      where: { id: skuId },
      select: { id: true, isBundle: true, salesStage: true },
    });
    if (!sku) throw new NotFoundException('SKU not found');
    if (sku.isBundle) {
      throw new BadRequestException(
        'Virtual Bundle stock is derived from its components and cannot be planned directly',
      );
    }
    if (
      !Number.isInteger(input.quantity) ||
      input.quantity < 1 ||
      input.quantity > 1_000_000
    ) {
      throw new BadRequestException(
        'Plan quantity must be a whole number between 1 and 1,000,000',
      );
    }
    const note = input.note?.trim() || null;
    if (note && note.length > 255) {
      throw new BadRequestException('Note must be 255 characters or fewer');
    }
    const qianyiPurchaseOrderNo =
      input.qianyiPurchaseOrderNo?.trim() || null;
    if (qianyiPurchaseOrderNo && qianyiPurchaseOrderNo.length > 100) {
      throw new BadRequestException(
        'Qianyi purchase order number must be 100 characters or fewer',
      );
    }
    const eta = parseDateOnly(input.expectedArrivalDate);

    const plan = await this.prisma.$transaction(async (tx) => {
      const created = await tx.stockPlan.create({
        data: {
          skuId,
          kind: input.kind,
          quantity: input.quantity,
          expectedArrivalDate: eta,
          note,
          qianyiPurchaseOrderNo,
          createdBy: operatorId ?? null,
        },
      });
      const nextStage = stageAfterPlan(sku.salesStage as SalesStage, input.kind);
      if (nextStage !== sku.salesStage) {
        await tx.sku.update({
          where: { id: skuId },
          data: { salesStage: nextStage },
        });
      }
      return created;
    });
    return serializePlan(plan);
  }

  async updatePlan(planId: string, input: UpdatePlanInput) {
    const plan = await this.prisma.stockPlan.findUnique({
      where: { id: planId },
    });
    if (!plan) throw new NotFoundException('Stock plan not found');
    if (plan.status === 'CANCELLED') {
      throw new BadRequestException('Cancelled plans cannot be edited');
    }
    if (plan.status === 'RECEIVED') {
      throw new BadRequestException('Fully received plans cannot be edited');
    }
    const quantity = input.quantity ?? plan.quantity;
    if (
      !Number.isInteger(quantity) ||
      quantity < plan.receivedQuantity ||
      quantity < 1 ||
      quantity > 1_000_000
    ) {
      throw new BadRequestException(
        `Plan quantity must be a whole number of at least ${Math.max(1, plan.receivedQuantity)} and at most 1,000,000`,
      );
    }
    const note =
      input.note === undefined ? plan.note : input.note?.trim() || null;
    if (note && note.length > 255) {
      throw new BadRequestException('Note must be 255 characters or fewer');
    }
    const eta =
      input.expectedArrivalDate === undefined
        ? plan.expectedArrivalDate
        : parseDateOnly(input.expectedArrivalDate);
    const status =
      quantity === plan.receivedQuantity
        ? 'RECEIVED'
        : plan.receivedQuantity > 0
          ? 'PARTIALLY_RECEIVED'
          : 'CONFIRMED';
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.stockPlan.update({
        where: { id: planId },
        data: { quantity, expectedArrivalDate: eta, note, status },
      });
      if (status === 'RECEIVED') {
        await this.closeStageIfNoOpenPlans(tx, plan.skuId);
      }
      return row;
    });
    return serializePlan(updated);
  }

  async cancelPlan(planId: string) {
    const plan = await this.prisma.stockPlan.findUnique({
      where: { id: planId },
    });
    if (!plan) throw new NotFoundException('Stock plan not found');
    if (plan.status === 'CANCELLED') return serializePlan(plan);
    if (plan.receivedQuantity > 0) {
      throw new BadRequestException(
        'Cannot cancel a plan that already received stock',
      );
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.stockPlan.update({
        where: { id: planId },
        data: { status: 'CANCELLED' },
      });
      await this.closeStageIfNoOpenPlans(tx, plan.skuId);
      return row;
    });
    return serializePlan(updated);
  }

  async receivePlan(
    planId: string,
    quantity: number,
    operatorId?: string,
  ) {
    if (
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 1_000_000
    ) {
      throw new BadRequestException(
        'Received quantity must be a whole number between 1 and 1,000,000',
      );
    }
    const warehouse = await this.defaultWarehouse();
    const { plan, claims } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM stock_plans WHERE id = ${planId}::uuid FOR UPDATE`;
      const current = await tx.stockPlan.findUnique({ where: { id: planId } });
      if (!current) throw new NotFoundException('Stock plan not found');
      if (current.status === 'CANCELLED') {
        throw new BadRequestException('Cancelled plans cannot receive stock');
      }
      if (current.status === 'RECEIVED') {
        throw new BadRequestException('Plan is already fully received');
      }
      const remaining = current.quantity - current.receivedQuantity;
      if (quantity > remaining) {
        throw new BadRequestException(
          `Cannot receive ${quantity}: only ${remaining} unit(s) remain on this plan`,
        );
      }

      const before = await this.backInStock.snapshotForChangedSkusWithin(tx, [
        current.skuId,
      ]);
      const existing = await tx.inventory.findUnique({
        where: {
          skuId_warehouseId: {
            skuId: current.skuId,
            warehouseId: warehouse.id,
          },
        },
      });
      if (existing) {
        await tx.$queryRaw`SELECT id FROM inventory WHERE id = ${existing.id}::uuid FOR UPDATE`;
        await tx.inventory.update({
          where: { id: existing.id },
          data: { onHand: { increment: quantity } },
        });
      } else {
        await tx.inventory.create({
          data: {
            skuId: current.skuId,
            warehouseId: warehouse.id,
            onHand: quantity,
            reserved: 0,
          },
        });
      }
      await tx.inventoryMovement.create({
        data: {
          skuId: current.skuId,
          warehouseId: warehouse.id,
          movementType: 'PURCHASE_RECEIPT',
          quantity,
          referenceType: 'STOCK_PLAN',
          referenceId: planId,
          operatorId: operatorId ?? null,
          reason: `Stock plan receipt (${current.kind})`,
        },
      });

      const receivedQuantity = current.receivedQuantity + quantity;
      const status =
        receivedQuantity >= current.quantity
          ? 'RECEIVED'
          : 'PARTIALLY_RECEIVED';
      const updated = await tx.stockPlan.update({
        where: { id: planId },
        data: { receivedQuantity, status },
      });

      // Serve waiting pre-orders before the remainder becomes normal stock.
      await this.allocateQuotaReservationsWithin(
        tx,
        current.skuId,
        warehouse.id,
      );
      if (status === 'RECEIVED') {
        await this.closeStageIfNoOpenPlans(tx, current.skuId);
      }

      const after = await this.backInStock.snapshotForChangedSkusWithin(tx, [
        current.skuId,
      ]);
      const nextClaims = await this.backInStock.claimTransitionsWithin(
        tx,
        before,
        after,
      );
      return { plan: updated, claims: nextClaims };
    });

    if (claims.length > 0) {
      await this.backInStock.deliverClaims(claims);
    }
    return serializePlan(plan);
  }

  /**
   * Once no open plan remains, PROCURING/RESTOCKING returns to normal sale.
   * TRIAL is left to the operator (they decide when the product is validated).
   */
  private async closeStageIfNoOpenPlans(
    tx: Prisma.TransactionClient,
    skuId: string,
  ): Promise<void> {
    const open = await tx.stockPlan.count({
      where: {
        skuId,
        status: { in: ['CONFIRMED', 'PARTIALLY_RECEIVED'] },
      },
    });
    if (open > 0) return;
    const sku = await tx.sku.findUnique({
      where: { id: skuId },
      select: { salesStage: true },
    });
    if (sku?.salesStage === 'PROCURING' || sku?.salesStage === 'RESTOCKING') {
      await tx.sku.update({
        where: { id: skuId },
        data: { salesStage: 'ON_SALE' },
      });
    }
  }

  async defaultWarehouse(client: Prisma.TransactionClient = this.prisma) {
    const warehouse = await client.warehouse.findFirst({
      where: { status: 'ACTIVE' },
      orderBy: { createdAt: 'asc' },
    });

    if (!warehouse) {
      throw new BadRequestException('No active warehouse configured (run prisma db seed)');
    }

    return warehouse;
  }
}
