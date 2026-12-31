import { describe, expect, it, vi } from 'vitest';
import { InventoryService } from './inventory.service.js';
import { inventoryBatchSetStockSchema } from './dto/inventory.dto.js';

const WH_ID = '00000000-0000-4000-8000-0000000000ff';

interface InvRow {
  id: string;
  skuId: string;
  onHand: number;
  reserved: number;
}

/**
 * Hand-rolled Prisma mock in the style of orders.service.spec.ts: the real
 * service code runs (including its $transaction callbacks), only the database
 * is faked. The inventory row map mirrors the default warehouse's rows.
 */
function createHarness() {
  const rows = new Map<string, InvRow>();
  const skuRows = new Map<string, { id: string; isBundle: boolean; salesStage: string; trialOrderLimit: number | null; expectedArrivalDate: Date | null }>();
  const tx = {
    sku: {
      findMany: vi.fn(async (args: { where: { id: { in: string[] } } }) =>
        args.where.id.in.map((id) => skuRows.get(id) ?? {
          id,
          isBundle: false,
          salesStage: 'ON_SALE',
          trialOrderLimit: null,
          expectedArrivalDate: null,
        }),
      ),
      findUnique: vi.fn(async (args: { where: { id: string } }) =>
        skuRows.get(args.where.id) ?? { id: args.where.id, isBundle: false, salesStage: 'ON_SALE', trialOrderLimit: null, expectedArrivalDate: null },
      ),
      update: vi.fn(async () => ({})),
    },
    inventory: {
      findUnique: vi.fn(
        async (args: {
          where: { skuId_warehouseId: { skuId: string } };
        }) => rows.get(args.where.skuId_warehouseId.skuId) ?? null,
      ),
      findUniqueOrThrow: vi.fn(
        async (args: { where: { id: string } }) => {
          const row = [...rows.values()].find((candidate) =>
            candidate.id === args.where.id,
          );
          if (!row) throw new Error('missing inventory row');
          return row;
        },
      ),
      groupBy: vi.fn(async (args: { where: { skuId: { in: string[] } } }) =>
        args.where.skuId.in.flatMap((skuId) => {
          const row = rows.get(skuId);
          return row
            ? [{ skuId, _sum: { onHand: row.onHand, reserved: row.reserved } }]
            : [];
        }),
      ),
      create: vi.fn(
        async (args: { data: { skuId: string; onHand: number } }) => {
          const row: InvRow = {
            id: `inv-${rows.size + 1}`,
            skuId: args.data.skuId,
            onHand: args.data.onHand,
            reserved: 0,
          };
          rows.set(args.data.skuId, row);
          return row;
        },
      ),
      update: vi.fn(
        async (args: {
          where: { id: string };
          data: {
            onHand?: { increment: number };
            reserved?: { increment?: number; decrement?: number };
          };
        }) => {
          const row = [...rows.values()].find((r) => r.id === args.where.id);
          if (!row) throw new Error('inventory row not found');
          if (args.data.onHand?.increment !== undefined) {
            row.onHand += args.data.onHand.increment;
          }
          if (args.data.reserved?.increment !== undefined) {
            row.reserved += args.data.reserved.increment;
          }
          if (args.data.reserved?.decrement !== undefined) {
            row.reserved -= args.data.reserved.decrement;
          }
          return row;
        },
      ),
    },
    inventoryMovement: { create: vi.fn(async () => ({})) },
    inventoryReservation: {
      create: vi.fn(async () => ({})),
      findMany: vi.fn(async () => []),
      update: vi.fn(async () => ({})),
    },
    stockPlan: {
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: 'plan-1',
        receivedQuantity: 0,
        status: 'CONFIRMED',
        note: null,
        qianyiPurchaseOrderNo: null,
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        expectedArrivalDate: null,
        ...args.data,
      })),
      findUnique: vi.fn(async () => null),
      update: vi.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => ({
        id: args.where.id,
        ...args.data,
      })),
    },
    skuQuotaReservation: {
      findMany: vi.fn(async () => []),
      groupBy: vi.fn(async () => []),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    },
    // The conditional reserve relies on the row count of its UPDATE; the mock
    // reports "applied" unless a test overrides it.
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async (..._args: unknown[]): Promise<unknown[]> => []),
  };
  const prisma = {
    warehouse: {
      findFirst: vi.fn(async () => ({ id: WH_ID, status: 'ACTIVE' })),
    },
    // Stock writes read the SKU's inventory mode first; ordinary unless a
    // test says otherwise.
    sku: {
      findUnique: vi.fn<(args: { where: { id: string } }) => Promise<{ isBundle: boolean }>>(async () => ({ isBundle: false })),
      update: vi.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => ({
        id: args.where.id,
        ...args.data,
      })),
    },
    inventory: {
      findUnique: vi.fn(
        async (args: { where: { skuId_warehouseId: { skuId: string } } }) =>
          rows.get(args.where.skuId_warehouseId.skuId) ?? null,
      ),
      create: vi.fn(
        async (args: { data: { skuId: string; onHand: number } }) => {
          const row: InvRow = {
            id: `inv-${rows.size + 1}`,
            skuId: args.data.skuId,
            onHand: args.data.onHand,
            reserved: 0,
          };
          rows.set(args.data.skuId, row);
          return row;
        },
      ),
      findUniqueOrThrow: vi.fn(
        async (args: {
          where: {
            id?: string;
            skuId_warehouseId?: { skuId: string };
          };
        }) => {
          const row = args.where.id
            ? [...rows.values()].find((r) => r.id === args.where.id)
            : rows.get(args.where.skuId_warehouseId!.skuId);
          if (!row) throw new Error('missing inventory row');
          return row;
        },
      ),
    },
    inventoryMovement: { create: vi.fn(async () => ({})) },
    $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
  };
  const backInStock = {
    snapshotForChangedSkusWithin: vi.fn(async () => new Map<string, number>()),
    claimTransitionsWithin: vi.fn(async () => []),
    deliverClaims: vi.fn(async () => undefined),
  };
  const service = new InventoryService(
    prisma as never,
    backInStock as never,
  );
  return { prisma, tx, rows, service, backInStock };
}

describe('InventoryService.setOnHandBatch', () => {
  it('settles a single entry in one chunk', async () => {
    const { service } = createHarness();
    const chunkSpy = vi.spyOn(service, 'settleChunk');

    const result = await service.setOnHandBatch([{ skuId: 'only', onHand: 3 }], 'op-1');

    expect(chunkSpy).toHaveBeenCalledTimes(1);
    expect(chunkSpy.mock.calls[0]![0]).toHaveLength(1);
    expect(result).toEqual([
      { skuId: 'only', ok: true, onHand: 3, reserved: 0, available: 3 },
    ]);
  });

  it('processes 100 entries as ten chunks of ten in input order', async () => {
    const { service } = createHarness();
    const chunkSpy = vi.spyOn(service, 'settleChunk');
    const entries = Array.from({ length: 100 }, (_, i) => ({
      skuId: `sku-${i}`,
      onHand: i + 1,
    }));

    const result = await service.setOnHandBatch(entries, 'op-1');

    expect(chunkSpy).toHaveBeenCalledTimes(10);
    expect(chunkSpy.mock.calls.every((call) => call[0].length === 10)).toBe(true);
    expect(chunkSpy.mock.calls[0]![0][0]).toMatchObject({ skuId: 'sku-0' });
    expect(chunkSpy.mock.calls[9]![0][9]).toMatchObject({ skuId: 'sku-99' });
    expect(result).toHaveLength(100);
    expect(result.every((r) => r.ok)).toBe(true);
    expect(result[0]).toMatchObject({ skuId: 'sku-0', onHand: 1 });
    expect(result[99]).toMatchObject({ skuId: 'sku-99', onHand: 100 });
  });

  it('keeps successful ledger writes when another SKU fails', async () => {
    const { service, rows, tx } = createHarness();
    rows.set('reserved', {
      id: 'inv-reserved',
      skuId: 'reserved',
      onHand: 5,
      reserved: 5,
    });

    const result = await service.setOnHandBatch(
      [
        { skuId: 'ok', onHand: 10 },
        { skuId: 'reserved', onHand: 1 },
      ],
      'op-1',
    );

    expect(result).toEqual([
      expect.objectContaining({ skuId: 'ok', ok: true }),
      expect.objectContaining({ skuId: 'reserved', ok: false }),
    ]);
    // The failure must not roll back the successful SKU's ledger write.
    expect(rows.get('ok')?.onHand).toBe(10);
    expect(tx.inventoryMovement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          movementType: 'MANUAL_ADJUSTMENT',
          quantity: 10,
          warehouseId: WH_ID,
        }),
      }),
    );
    // ...and the failed SKU wrote nothing.
    expect(rows.get('reserved')).toMatchObject({ onHand: 5, reserved: 5 });
  });

  it('reports a safe error message for a failed SKU', async () => {
    const { service, rows } = createHarness();
    rows.set('reserved', {
      id: 'inv-reserved',
      skuId: 'reserved',
      onHand: 5,
      reserved: 5,
    });

    const result = await service.setOnHandBatch(
      [{ skuId: 'reserved', onHand: 1 }],
      'op-1',
    );

    expect(result[0]).toMatchObject({ skuId: 'reserved', ok: false });
    if (result[0]!.ok) throw new Error('expected failure');
    expect(result[0].error).toMatch(/reserved by open orders/i);
  });

  it('applies duplicate SKU ids in input order (last write wins)', async () => {
    const { service, tx } = createHarness();

    const result = await service.setOnHandBatch(
      [
        { skuId: 'dup', onHand: 10 },
        { skuId: 'dup', onHand: 7 },
      ],
      'op-1',
    );

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ skuId: 'dup', ok: true, onHand: 10 });
    expect(result[1]).toMatchObject({ skuId: 'dup', ok: true, onHand: 7 });
    // Both entries write through their own transaction; the first opens the
    // row (+10), then the second adjusts that committed row (-3).
    expect(tx.inventoryMovement.create).toHaveBeenCalledTimes(2);
    expect(tx.inventory.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { onHand: { increment: -3 } } }),
    );
  });

  it('writes a MANUAL_ADJUSTMENT movement when changing an existing row', async () => {
    const { service, rows, tx } = createHarness();
    rows.set('existing', {
      id: 'inv-existing',
      skuId: 'existing',
      onHand: 4,
      reserved: 0,
    });

    const result = await service.setOnHandBatch(
      [{ skuId: 'existing', onHand: 9, reason: 'stock count' }],
      'op-1',
    );

    expect(result[0]).toMatchObject({ ok: true, onHand: 9 });
    expect(tx.inventoryMovement.create).toHaveBeenCalledWith({
      data: {
        skuId: 'existing',
        warehouseId: WH_ID,
        movementType: 'MANUAL_ADJUSTMENT',
        quantity: 5,
        operatorId: 'op-1',
        reason: 'stock count',
      },
    });
  });

  it('retries failed rows without touching already settled SKUs', async () => {
    const { service, rows, prisma, tx } = createHarness();
    rows.set('reserved', {
      id: 'inv-reserved',
      skuId: 'reserved',
      onHand: 5,
      reserved: 5,
    });

    const first = await service.setOnHandBatch(
      [
        { skuId: 'ok', onHand: 10 },
        { skuId: 'reserved', onHand: 1 },
      ],
      'op-1',
    );
    expect(first.map((r) => r.ok)).toEqual([true, false]);

    // Client refetches, then resubmits ONLY the failed row.
    const setSpy = vi.spyOn(service, 'setOnHand');
    prisma.inventoryMovement.create.mockClear();
    tx.inventoryMovement.create.mockClear();

    const retry = await service.setOnHandBatch(
      [{ skuId: 'reserved', onHand: 7 }],
      'op-1',
    );

    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(setSpy.mock.calls[0]![0]).toBe('reserved');
    expect(retry[0]).toMatchObject({
      skuId: 'reserved',
      ok: true,
      onHand: 7,
      reserved: 5,
      available: 2,
    });
    // The already-settled SKU gets no second movement; the retry writes one.
    expect(prisma.inventoryMovement.create).not.toHaveBeenCalled();
    expect(tx.inventoryMovement.create).toHaveBeenCalledTimes(1);
  });

  it('processes entries strictly sequentially (never two writes in flight)', async () => {
    const { service } = createHarness();
    const inFlight = new Set<string>();
    let maxInFlight = 0;
    vi.spyOn(service, 'setOnHand').mockImplementation(
      async (skuId: string, onHand: number) => {
        inFlight.add(skuId);
        maxInFlight = Math.max(maxInFlight, inFlight.size);
        await Promise.resolve();
        await Promise.resolve();
        inFlight.delete(skuId);
        return { onHand, reserved: 0, available: onHand };
      },
    );

    await service.setOnHandBatch(
      Array.from({ length: 25 }, (_, i) => ({ skuId: `s${i}`, onHand: i })),
      'op-1',
    );

    expect(maxInFlight).toBe(1);
  });
});

describe('inventoryBatchSetStockSchema', () => {
  function batchUuid(i: number) {
    const hex = i.toString(16);
    const p = (n: number) => hex.padStart(n, '0');
    return `${p(8)}-${p(4)}-4${p(3)}-8${p(3)}-${p(12)}`;
  }

  const entry = (i: number) => ({ skuId: batchUuid(i), onHand: 1 });

  it('accepts 1 and 100 entries', () => {
    expect(inventoryBatchSetStockSchema.safeParse([entry(0)]).success).toBe(true);
    expect(
      inventoryBatchSetStockSchema.safeParse(
        Array.from({ length: 100 }, (_, i) => entry(i)),
      ).success,
    ).toBe(true);
  });

  it('rejects an empty batch', () => {
    expect(inventoryBatchSetStockSchema.safeParse([]).success).toBe(false);
  });

  it('rejects 101 entries (bounded)', () => {
    const result = inventoryBatchSetStockSchema.safeParse(
      Array.from({ length: 101 }, (_, i) => entry(i)),
    );
    expect(result.success).toBe(false);
  });

  it('validates each entry with the set-stock shape', () => {
    expect(
      inventoryBatchSetStockSchema.safeParse([{ skuId: 'not-a-uuid', onHand: 1 }])
        .success,
    ).toBe(false);
    expect(
      inventoryBatchSetStockSchema.safeParse([
        { skuId: batchUuid(1), onHand: -1 },
      ]).success,
    ).toBe(false);
    expect(
      inventoryBatchSetStockSchema.safeParse([
        { skuId: batchUuid(1), onHand: 1, reason: 'x'.repeat(256) },
      ]).success,
    ).toBe(false);
  });
});

describe('InventoryService virtual Bundle stock guard', () => {
  it('rejects a virtual Bundle stock adjustment before inventory or notification side effects', async () => {
    const { service, prisma, rows, backInStock } = createHarness();
    prisma.sku.findUnique.mockResolvedValue({ isBundle: true });

    await expect(
      service.setOnHand('bundle-sku', 10, undefined, 'actor-1'),
    ).rejects.toThrow(/Virtual Bundle stock/i);

    expect(rows.size).toBe(0);
    expect(backInStock.snapshotForChangedSkusWithin).not.toHaveBeenCalled();
    expect(backInStock.claimTransitionsWithin).not.toHaveBeenCalled();
  });

  it('rejects a virtual Bundle delta adjustment as well', async () => {
    const { service, prisma, rows } = createHarness();
    prisma.sku.findUnique.mockResolvedValue({ isBundle: true });

    await expect(
      service.adjust('bundle-sku', 3, 'restock', 'actor-1'),
    ).rejects.toThrow(/Virtual Bundle stock/i);
    expect(rows.size).toBe(0);
  });

  it('fails only the virtual row of a bulk stock batch', async () => {
    const { service, prisma, rows } = createHarness();
    prisma.sku.findUnique.mockImplementation(
      async ({ where }: { where: { id: string } }) => ({
        isBundle: where.id === 'bundle-sku',
      }),
    );

    const results = await service.setOnHandBatch(
      [
        { skuId: 'bundle-sku', onHand: 5 },
        { skuId: 'ordinary-sku', onHand: 5 },
      ],
      'actor-1',
    );

    expect(results[0]).toMatchObject({ skuId: 'bundle-sku', ok: false });
    expect(results[0]!.ok ? '' : results[0]!.error).toMatch(/Virtual Bundle stock/i);
    expect(results[1]).toMatchObject({
      skuId: 'ordinary-sku',
      ok: true,
      onHand: 5,
      available: 5,
    });
    expect(rows.size).toBe(1);
  });
});

describe('InventoryService.reserveConditionalWithin', () => {
  it('writes the reservation and the movement when stock is available', async () => {
    const { service, tx, rows } = createHarness();
    rows.set('sku-1', { id: 'inv-1', skuId: 'sku-1', onHand: 5, reserved: 0 });

    await service.reserveConditionalWithin(tx as never, 'sku-1', WH_ID, 2, 'order-1');

    expect(tx.inventoryReservation.create).toHaveBeenCalledWith({
      data: { orderId: 'order-1', skuId: 'sku-1', warehouseId: WH_ID, quantity: 2 },
    });
    expect(tx.inventoryMovement.create).toHaveBeenCalledWith({
      data: {
        skuId: 'sku-1',
        warehouseId: WH_ID,
        movementType: 'ORDER_RESERVED',
        quantity: 2,
        referenceType: 'ORDER',
        referenceId: 'order-1',
      },
    });
    expect(rows.get('sku-1')?.reserved).toBe(2);
  });

  it('refuses when stock is short and reports the live availability', async () => {
    const { service, tx, rows } = createHarness();
    rows.set('sku-1', { id: 'inv-1', skuId: 'sku-1', onHand: 1, reserved: 1 });

    await expect(
      service.reserveConditionalWithin(tx as never, 'sku-1', WH_ID, 1, 'order-1'),
    ).rejects.toThrow(/Insufficient stock: available 0, requested 1/);
    expect(tx.inventoryReservation.create).not.toHaveBeenCalled();
    expect(tx.inventoryMovement.create).not.toHaveBeenCalled();
  });

  it('refuses when the SKU has no inventory record at all', async () => {
    const { service, tx } = createHarness();

    await expect(
      service.reserveConditionalWithin(tx as never, 'missing-sku', WH_ID, 1, 'order-1'),
    ).rejects.toThrow(/no inventory record/);
    expect(tx.inventoryReservation.create).not.toHaveBeenCalled();
  });

  it('reserves trial-stage demand against the order quota, not physical stock', async () => {
    const { service, tx } = createHarness();
    tx.sku.findMany.mockResolvedValue([
      {
        id: 'trial-sku',
        isBundle: false,
        salesStage: 'TRIAL',
        trialOrderLimit: 5,
        expectedArrivalDate: null,
      },
    ] as never);

    tx.skuQuotaReservation.groupBy
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        { skuId: 'trial-sku', _sum: { quantity: 3, fulfilledQuantity: 0 } },
      ] as never);

    await service.reserveConditionalWithin(tx as never, 'trial-sku', WH_ID, 3, 'order-1');

    expect(tx.skuQuotaReservation.create).toHaveBeenCalledWith({
      data: { orderId: 'order-1', skuId: 'trial-sku', warehouseId: WH_ID, quantity: 3 },
    });
    expect(tx.inventoryReservation.create).not.toHaveBeenCalled();

    await expect(
      service.reserveConditionalWithin(tx as never, 'trial-sku', WH_ID, 3, 'order-2'),
    ).rejects.toThrow(/Insufficient stock: available 2, requested 3/);
  });

  it('sells against open incoming plans and records the unfilled part as quota', async () => {
    const { service, tx, rows } = createHarness();
    rows.set('sku-1', { id: 'inv-1', skuId: 'sku-1', onHand: 1, reserved: 0 });
    tx.sku.findMany.mockResolvedValue([
      { id: 'sku-1', isBundle: false, salesStage: 'PROCURING', trialOrderLimit: null, expectedArrivalDate: null },
    ] as never);
    tx.stockPlan.findMany.mockResolvedValue([
      { skuId: 'sku-1', quantity: 10, receivedQuantity: 0, expectedArrivalDate: null },
    ] as never);

    await service.reserveConditionalWithin(tx as never, 'sku-1', WH_ID, 3, 'order-1');

    expect(tx.inventoryReservation.create).toHaveBeenCalledWith({
      data: { orderId: 'order-1', skuId: 'sku-1', warehouseId: WH_ID, quantity: 1 },
    });
    expect(tx.skuQuotaReservation.create).toHaveBeenCalledWith({
      data: { orderId: 'order-1', skuId: 'sku-1', warehouseId: WH_ID, quantity: 2 },
    });
  });
});

describe('InventoryService.reserveOrderIfAvailable', () => {
  it('reserves every physical requirement, aggregated and in SKU order, when all are available', async () => {
    const { service, tx, rows } = createHarness();
    const reserveSpy = vi.spyOn(service, 'reserveWithin').mockResolvedValue(undefined);
    rows.set('sku-a', { id: 'inv-a', skuId: 'sku-a', onHand: 5, reserved: 1 });
    rows.set('sku-b', { id: 'inv-b', skuId: 'sku-b', onHand: 2, reserved: 0 });

    const outcome = await service.reserveOrderIfAvailable(
      tx as never,
      [{ skuId: 'sku-b', quantity: 1 }, { skuId: 'sku-a', quantity: 2 }, { skuId: 'sku-a', quantity: 1 }],
      WH_ID,
      'order-1',
    );

    expect(outcome).toEqual({ reserved: true });
    expect(reserveSpy.mock.calls.map((call) => [call[1], call[3]])).toEqual([
      ['sku-a', 3],
      ['sku-b', 1],
    ]);
    expect(reserveSpy.mock.calls[0]![2]).toBe(WH_ID);
    expect(reserveSpy.mock.calls[0]![4]).toBe('order-1');
    const sql = (tx.$queryRaw.mock.calls[0]![0] as unknown as TemplateStringsArray).join(' ');
    expect(sql).toMatch(/pg_advisory_xact_lock/);
  });

  it('reserves nothing when one SKU is short and reports only the shortfalls', async () => {
    const { service, tx, rows } = createHarness();
    const reserveSpy = vi.spyOn(service, 'reserveWithin').mockResolvedValue(undefined);
    rows.set('sku-a', { id: 'inv-a', skuId: 'sku-a', onHand: 5, reserved: 1 });
    rows.set('sku-b', { id: 'inv-b', skuId: 'sku-b', onHand: 1, reserved: 1 });

    const outcome = await service.reserveOrderIfAvailable(
      tx as never,
      [{ skuId: 'sku-a', quantity: 2 }, { skuId: 'sku-b', quantity: 1 }],
      WH_ID,
      'order-1',
    );

    expect(outcome).toEqual({
      reserved: false,
      shortfalls: [{ skuId: 'sku-b', available: 0, requested: 1 }],
    });
    expect(reserveSpy).not.toHaveBeenCalled();
  });

  it('treats a SKU with no inventory record as zero available', async () => {
    const { service, tx } = createHarness();
    const reserveSpy = vi.spyOn(service, 'reserveWithin').mockResolvedValue(undefined);

    const outcome = await service.reserveOrderIfAvailable(
      tx as never,
      [{ skuId: 'missing-sku', quantity: 1 }],
      WH_ID,
      'order-1',
    );

    expect(outcome).toEqual({
      reserved: false,
      shortfalls: [{ skuId: 'missing-sku', available: 0, requested: 1 }],
    });
    expect(reserveSpy).not.toHaveBeenCalled();
  });

  it('writes nothing for an order with no physical requirements', async () => {
    const { service, tx } = createHarness();
    const reserveSpy = vi.spyOn(service, 'reserveWithin').mockResolvedValue(undefined);

    const outcome = await service.reserveOrderIfAvailable(tx as never, [], WH_ID, 'order-1');

    expect(outcome).toEqual({ reserved: true });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(reserveSpy).not.toHaveBeenCalled();
  });
});

describe('InventoryService pre-order quota lifecycle', () => {
  it('releases active quota reservations with the order', async () => {
    const { service, tx } = createHarness();
    tx.skuQuotaReservation.findMany.mockResolvedValue([
      {
        id: 'q1',
        orderId: 'order-1',
        skuId: 'sku-1',
        warehouseId: WH_ID,
        quantity: 2,
        fulfilledQuantity: 0,
        status: 'ACTIVE',
      },
    ] as never);

    await service.releaseForOrder(tx as never, 'order-1');

    expect(tx.skuQuotaReservation.update).toHaveBeenCalledWith({
      where: { id: 'q1' },
      data: { status: 'RELEASED' },
    });
  });

  it('allocates waiting quota oldest-first into real reservations on arrival', async () => {
    const { service, tx, rows } = createHarness();
    rows.set('sku-1', { id: 'inv-1', skuId: 'sku-1', onHand: 5, reserved: 0 });
    tx.skuQuotaReservation.findMany.mockResolvedValue([
      {
        id: 'q1',
        orderId: 'order-1',
        skuId: 'sku-1',
        warehouseId: WH_ID,
        quantity: 2,
        fulfilledQuantity: 0,
        status: 'ACTIVE',
      },
      {
        id: 'q2',
        orderId: 'order-2',
        skuId: 'sku-1',
        warehouseId: WH_ID,
        quantity: 4,
        fulfilledQuantity: 0,
        status: 'ACTIVE',
      },
    ] as never);

    const allocated = await service.allocateQuotaReservationsWithin(tx as never, 'sku-1');

    expect(allocated).toBe(5);
    expect(rows.get('sku-1')).toMatchObject({ onHand: 5, reserved: 5 });
    expect(tx.inventoryReservation.create.mock.calls).toEqual([
      [{ data: { orderId: 'order-1', skuId: 'sku-1', warehouseId: WH_ID, quantity: 2 } }],
      [{ data: { orderId: 'order-2', skuId: 'sku-1', warehouseId: WH_ID, quantity: 3 } }],
    ]);
    expect(tx.skuQuotaReservation.update).toHaveBeenCalledWith({
      where: { id: 'q1' },
      data: { fulfilledQuantity: 2, status: 'FULFILLED' },
    });
    expect(tx.skuQuotaReservation.update).toHaveBeenCalledWith({
      where: { id: 'q2' },
      data: { fulfilledQuantity: 3, status: 'ACTIVE' },
    });
  });
});

describe('InventoryService sales-stage and plan controls', () => {
  it('requires a trial order limit when entering the trial stage', async () => {
    const { service, prisma } = createHarness();
    prisma.sku.findUnique.mockResolvedValue({
      id: 'sku-1',
      isBundle: false,
      salesStage: 'ON_SALE',
      trialOrderLimit: null,
      expectedArrivalDate: null,
    } as never);

    await expect(
      service.updateStage('sku-1', { salesStage: 'TRIAL' }),
    ).rejects.toThrow(/Trial order limit is required/);

    await expect(
      service.updateStage('sku-1', {
        salesStage: 'TRIAL',
        trialOrderLimit: 20,
        expectedArrivalDate: '2027-01-10',
      }),
    ).resolves.toEqual({
      skuId: 'sku-1',
      salesStage: 'TRIAL',
      trialOrderLimit: 20,
      expectedArrivalDate: '2027-01-10',
    });
    expect(prisma.sku.update).toHaveBeenCalledWith({
      where: { id: 'sku-1' },
      data: {
        salesStage: 'TRIAL',
        trialOrderLimit: 20,
        expectedArrivalDate: new Date('2027-01-10T00:00:00.000Z'),
      },
    });
  });

  it('moves a trial SKU into PROCURING when a purchase plan is registered', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.sku.findUnique.mockResolvedValue({
      id: 'sku-1',
      isBundle: false,
      salesStage: 'TRIAL',
    } as never);

    const plan = await service.createPlan(
      'sku-1',
      {
        kind: 'PURCHASE',
        quantity: 100,
        expectedArrivalDate: '2027-02-01',
        note: 'first batch',
      },
      'op-1',
    );

    expect(plan).toMatchObject({
      id: 'plan-1',
      skuId: 'sku-1',
      kind: 'PURCHASE',
      quantity: 100,
      receivedQuantity: 0,
      remainingQuantity: 100,
      status: 'CONFIRMED',
      expectedArrivalDate: '2027-02-01',
    });
    expect(tx.stockPlan.create).toHaveBeenCalledWith({
      data: {
        skuId: 'sku-1',
        kind: 'PURCHASE',
        quantity: 100,
        expectedArrivalDate: new Date('2027-02-01T00:00:00.000Z'),
        note: 'first batch',
        qianyiPurchaseOrderNo: null,
        createdBy: 'op-1',
      },
    });
    expect(tx.sku.update).toHaveBeenCalledWith({
      where: { id: 'sku-1' },
      data: { salesStage: 'PROCURING' },
    });
  });

  it('receives plan stock, allocates waiting orders first, and returns the remaining plan', async () => {
    const { service, tx, rows } = createHarness();
    rows.set('sku-1', { id: 'inv-1', skuId: 'sku-1', onHand: 0, reserved: 0 });
    const plan = {
      id: 'plan-1',
      skuId: 'sku-1',
      kind: 'PURCHASE',
      quantity: 10,
      receivedQuantity: 0,
      expectedArrivalDate: null,
      status: 'CONFIRMED',
      note: null,
      qianyiPurchaseOrderNo: null,
      createdBy: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    tx.stockPlan.findUnique.mockResolvedValue(plan as never);
    tx.stockPlan.update.mockResolvedValue({
      ...plan,
      receivedQuantity: 5,
      status: 'PARTIALLY_RECEIVED',
    } as never);
    tx.skuQuotaReservation.findMany.mockResolvedValue([
      {
        id: 'q1',
        orderId: 'order-1',
        skuId: 'sku-1',
        warehouseId: WH_ID,
        quantity: 2,
        fulfilledQuantity: 0,
        status: 'ACTIVE',
      },
    ] as never);

    const result = await service.receivePlan('plan-1', 5, 'op-1');

    expect(result).toMatchObject({
      id: 'plan-1',
      receivedQuantity: 5,
      remainingQuantity: 5,
      status: 'PARTIALLY_RECEIVED',
    });
    expect(rows.get('sku-1')).toMatchObject({ onHand: 5, reserved: 2 });
    expect(tx.inventoryMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        movementType: 'PURCHASE_RECEIPT',
        quantity: 5,
        referenceType: 'STOCK_PLAN',
        referenceId: 'plan-1',
      }),
    });
    expect(tx.inventoryReservation.create).toHaveBeenCalledWith({
      data: { orderId: 'order-1', skuId: 'sku-1', warehouseId: WH_ID, quantity: 2 },
    });
  });

  it('refuses ON_SALE until a qianyi SKU is bound, and allows it once bound', async () => {
    const { service, prisma } = createHarness();
    prisma.sku.findUnique.mockResolvedValue({
      id: 'sku-1',
      isBundle: false,
      salesStage: 'TRIAL',
      trialOrderLimit: 100,
      expectedArrivalDate: null,
      qianyiSkuCode: null,
    } as never);

    await expect(
      service.updateStage('sku-1', { salesStage: 'ON_SALE' }),
    ).rejects.toThrow(/请先绑定千易 SKU/);
    expect(prisma.sku.update).not.toHaveBeenCalled();

    // Other non-ON_SALE stages stay available without a binding.
    await expect(
      service.updateStage('sku-1', { salesStage: 'PROCURING' }),
    ).resolves.toMatchObject({ skuId: 'sku-1', salesStage: 'PROCURING' });

    prisma.sku.findUnique.mockResolvedValue({
      id: 'sku-1',
      isBundle: false,
      salesStage: 'TRIAL',
      trialOrderLimit: 100,
      expectedArrivalDate: null,
      qianyiSkuCode: 'QY-001',
    } as never);
    await expect(
      service.updateStage('sku-1', { salesStage: 'ON_SALE' }),
    ).resolves.toMatchObject({ skuId: 'sku-1', salesStage: 'ON_SALE' });
  });

  it('applies a batch stage change per SKU and reports failures individually', async () => {
    const { service, prisma } = createHarness();
    prisma.sku.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      isBundle: where.id === 'bundle-sku',
      salesStage: 'TRIAL',
      trialOrderLimit: 100,
      expectedArrivalDate: null,
      qianyiSkuCode: where.id === 'bound-sku' ? 'QY-001' : null,
    }) as never);

    const results = await service.updateStageBatch(
      ['unbound-sku', 'bound-sku', 'bundle-sku'],
      { salesStage: 'ON_SALE' },
    );

    expect(results).toEqual([
      { skuId: 'unbound-sku', ok: false, error: '请先绑定千易 SKU 后再调整为正式销售阶段' },
      {
        skuId: 'bound-sku',
        ok: true,
        salesStage: 'ON_SALE',
        trialOrderLimit: 100,
        expectedArrivalDate: null,
      },
      expect.objectContaining({ skuId: 'bundle-sku', ok: false }),
    ]);
    expect(prisma.sku.update).toHaveBeenCalledTimes(1);
    expect(prisma.sku.update).toHaveBeenCalledWith({
      where: { id: 'bound-sku' },
      data: { salesStage: 'ON_SALE', trialOrderLimit: 100, expectedArrivalDate: null },
    });
  });
});
