import {
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  BackInStockService,
  type BackInStockClaim,
} from '../newsletter/back-in-stock.service.js';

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

  /** available per SKU across all warehouses. */
  async availableBySku(skuIds: string[], client: Prisma.TransactionClient = this.prisma): Promise<Map<string, number>> {
    const stock = await this.stockBySku(skuIds, client);
    return new Map([...stock].map(([skuId, row]) => [skuId, row.available]));
  }

  /**
   * Reserves stock for an order (DATABASE.md §30: reserve without touching
   * on-hand). Caller is responsible for the surrounding transaction.
   */
  async reserveWithin(
    tx: Prisma.TransactionClient,
    skuId: string,
    warehouseId: string,
    quantity: number,
    orderId: string,
  ): Promise<void> {
    let inventory = await tx.inventory.findUnique({
      where: { skuId_warehouseId: { skuId, warehouseId } },
    });

    if (!inventory) {
      throw new BadRequestException({ statusCode: 400, code: 'SKU_UNAVAILABLE', message: 'SKU has no inventory record' });
    }
    await tx.$queryRaw`SELECT id FROM inventory WHERE id = ${inventory.id}::uuid FOR UPDATE`;
    inventory = await tx.inventory.findUniqueOrThrow({ where: { id: inventory.id } });

    const available = inventory.onHand - inventory.reserved;
    if (available < quantity) {
      throw new BadRequestException({ statusCode: 400, code: 'INSUFFICIENT_STOCK', message: `Insufficient stock: available ${available}, requested ${quantity}` });
    }

    await tx.inventory.update({
      where: { id: inventory.id },
      data: { reserved: { increment: quantity } },
    });
    await tx.inventoryReservation.create({
      data: { orderId, skuId, warehouseId, quantity },
    });
    await tx.inventoryMovement.create({
      data: {
        skuId,
        warehouseId,
        movementType: 'ORDER_RESERVED',
        quantity,
        referenceType: 'ORDER',
        referenceId: orderId,
      },
    });
  }

  async reserveConditionalWithin(
    tx: Prisma.TransactionClient,
    skuId: string,
    warehouseId: string,
    quantity: number,
    orderId: string,
  ): Promise<void> {
    const updated = await tx.$executeRaw`
      UPDATE inventory
         SET reserved = reserved + ${quantity}, updated_at = now()
       WHERE sku_id = ${skuId}::uuid
         AND warehouse_id = ${warehouseId}::uuid
         AND on_hand - reserved >= ${quantity}
    `;
    if (updated === 0) {
      const inventory = await tx.inventory.findUnique({
        where: { skuId_warehouseId: { skuId, warehouseId } },
      });
      if (!inventory) {
        throw new BadRequestException({ statusCode: 400, code: 'SKU_UNAVAILABLE', message: 'SKU has no inventory record' });
      }
      const available = inventory.onHand - inventory.reserved;
      throw new BadRequestException({ statusCode: 400, code: 'INSUFFICIENT_STOCK', message: `Insufficient stock: available ${available}, requested ${quantity}` });
    }

    await tx.inventoryReservation.create({
      data: { orderId, skuId, warehouseId, quantity },
    });
    await tx.inventoryMovement.create({
      data: {
        skuId,
        warehouseId,
        movementType: 'ORDER_RESERVED',
        quantity,
        referenceType: 'ORDER',
        referenceId: orderId,
      },
    });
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
    const rows = await tx.$queryRaw<{ id: string; sku_id: string; on_hand: number; reserved: number }[]>`
      SELECT id, sku_id, on_hand, reserved
        FROM inventory
       WHERE warehouse_id = ${warehouseId}::uuid
         AND sku_id IN (${Prisma.join(skuIds.map((skuId) => Prisma.sql`${skuId}::uuid`))})
       ORDER BY sku_id
         FOR UPDATE
    `;
    const availableBySku = new Map<string, number>();
    for (const row of rows) {
      availableBySku.set(row.sku_id, Number(row.on_hand) - Number(row.reserved));
    }

    const shortfalls: { skuId: string; available: number; requested: number }[] = [];
    for (const skuId of skuIds) {
      const available = availableBySku.get(skuId) ?? 0;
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
   * deny release remaining reservations).
   */
  async releaseForOrder(
    tx: Prisma.TransactionClient,
    orderId: string,
    { claimBackInStock = false }: { claimBackInStock?: boolean } = {},
  ): Promise<BackInStockClaim[]> {
    const reservations = await tx.inventoryReservation.findMany({
      where: { orderId, status: 'ACTIVE' },
      orderBy: [{ skuId: 'asc' }, { id: 'asc' }],
    });
    if (reservations.length === 0) return [];

    const changedSkuIds = [...new Set(reservations.map(({ skuId }) => skuId))];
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
          onHand: updated.onHand,
          reserved: updated.reserved,
          available: updated.onHand - updated.reserved,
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
