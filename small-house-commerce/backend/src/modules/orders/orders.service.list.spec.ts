import { describe, expect, it, vi } from 'vitest';
import { orderQuerySchema } from './dto/order.dto.js';
import { OrdersService } from './orders.service.js';

/**
 * The admin order list is the drill-down target of the dashboard tiles.
 *
 * Its From/To inputs are Manila calendar days (the day the operator lives in),
 * and it filters by the same payment status the dashboard counts, so a tile
 * can open a list whose length equals the number on the tile.
 */
function harness() {
  const findMany = vi.fn(async (_args: unknown) => []);
  const count = vi.fn(async (_args: unknown) => 0);
  const prisma = {
    order: { findMany, count },
    user: { findMany: vi.fn(async () => []) },
    shipment: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (operations: Array<Promise<unknown>>) => Promise.all(operations)),
  };
  const service = new OrdersService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const where = () => {
    const calls = findMany.mock.calls as unknown as [
      [{ where: Record<string, unknown> }],
    ];
    return calls[0][0].where;
  };
  return { service, where };
}

describe('OrdersService.list date filter', () => {
  it('reads the From/To inputs as Manila calendar days', async () => {
    const { service, where } = harness();

    await service.list(
      orderQuerySchema.parse({ dateFrom: '2026-09-15', dateTo: '2026-09-18' }),
    );

    expect(where().createdAt).toEqual({
      gte: new Date('2026-09-14T16:00:00.000Z'),
      lt: new Date('2026-09-18T16:00:00.000Z'),
    });
  });

  it('opens only the end of the range when no start was given', async () => {
    const { service, where } = harness();

    await service.list(orderQuerySchema.parse({ dateTo: '2026-09-18' }));

    expect(where().createdAt).toEqual({ lt: new Date('2026-09-18T16:00:00.000Z') });
  });
});

describe('OrdersService.list attribution filters', () => {
  const OPTIMIZER = '11111111-1111-4111-a111-111111111111';

  it('filters by optimizer AID, real ad ID or stable number, and campaign ID', async () => {
    const { service, where } = harness();

    await service.list(orderQuerySchema.parse({
      aid: 'op-1',
      adId: '120212345678901234',
      campaignId: '120200000000001',
      optimizerId: OPTIMIZER,
    }));

    expect(where()).toMatchObject({
      optimizerId: OPTIMIZER,
      optimizerAidSnapshot: { equals: 'op-1', mode: 'insensitive' },
      attribution: {
        is: {
          OR: [
            { adId: '120212345678901234' },
            { adid: '120212345678901234' },
          ],
          campaignId: '120200000000001',
        },
      },
    });
  });

  it('leaves the attribution relation unfiltered when no advertising ID is given', async () => {
    const { service, where } = harness();

    await service.list(orderQuerySchema.parse({ aid: 'OP-1' }));

    expect(where()).not.toHaveProperty('attribution');
  });
});

describe('OrdersService.list product photos', () => {
  function listHarness(rows: unknown[]) {
    const prisma = {
      order: {
        findMany: vi.fn(async () => rows),
        count: vi.fn(async () => rows.length),
      },
      user: { findMany: vi.fn(async () => []) },
    shipment: { findMany: vi.fn(async () => []) },
      $transaction: vi.fn(async (operations: Array<Promise<unknown>>) => Promise.all(operations)),
    };
    return new OrdersService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  function orderRow(images: unknown[]) {
    return {
      id: 'order-1',
      orderNumber: 'PH100003',
      customerId: 'cust-1',
      assignedToId: null,
      items: [
        {
          id: 'line-1',
          skuCodeSnapshot: 'SKU-FD-140-WN',
          productNameSnapshot: 'Foldable Desk',
          variantSnapshot: 'Walnut',
          variantId: 'variant-1',
          optionSnapshot: { options: [{ optionValueId: 'value-1' }] },
          quantity: 1,
          lineTotal: '1499',
          unitPrice: '1499',
          sku: { product: { images } },
        },
      ],
      customer: { id: 'cust-1', name: 'Marisol Reyes' },
      riskFlags: [],
      shippingAddress: null,
      payments: [],
      verificationAssignments: [],
    };
  }

  it('returns the photo of the ordered option value and drops the nested product', async () => {
    const service = listHarness([
      orderRow([
        { url: 'other.jpg', variantId: null, optionValueId: null, isScene: false },
        { url: 'scene.jpg', variantId: null, optionValueId: 'value-1', isScene: true },
        { url: 'value.jpg', variantId: null, optionValueId: 'value-1', isScene: false },
      ]),
    ]);

    const result = await service.list(orderQuerySchema.parse({}));
    const line = result.items[0]!.items[0]!;

    expect(line.thumbnailUrl).toBe('value.jpg');
    expect(line).not.toHaveProperty('sku');
  });

  it('returns a null photo when the product has no image', async () => {
    const service = listHarness([orderRow([])]);

    const result = await service.list(orderQuerySchema.parse({}));
    expect(result.items[0]!.items[0]!.thumbnailUrl).toBeNull();
  });
});

describe('OrdersService.list default ordering', () => {
  function harness() {
    const findMany = vi.fn(async (_args: unknown) => []);
    const prisma = {
      order: { findMany, count: vi.fn(async () => 0) },
      user: { findMany: vi.fn(async () => []) },
    shipment: { findMany: vi.fn(async () => []) },
      $transaction: vi.fn(async (operations: Array<Promise<unknown>>) =>
        Promise.all(operations),
      ),
    };
    const service = new OrdersService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const orderBy = () => {
      const calls = findMany.mock.calls as unknown as [
        [{ orderBy: unknown }],
      ];
      return calls[0][0].orderBy;
    };
    return { service, orderBy };
  }

  it('shows the newest orders first when no sort was chosen', async () => {
    const { service, orderBy } = harness();

    await service.list(orderQuerySchema.parse({}));

    expect(orderBy()).toEqual([
      { workbenchStartedAt: 'desc' },
      { id: 'desc' },
    ]);
  });

  it('keeps the waiting-longest order ascending', async () => {
    const { service, orderBy } = harness();

    await service.list(orderQuerySchema.parse({ sort: 'waiting' }));

    expect(orderBy()).toEqual([
      { workbenchStartedAt: 'asc' },
      { id: 'asc' },
    ]);
  });
});

describe('OrdersService.list advertising number', () => {
  function listHarness(rows: unknown[]) {
    const prisma = {
      order: {
        findMany: vi.fn(async () => rows),
        count: vi.fn(async () => rows.length),
      },
      user: { findMany: vi.fn(async () => []) },
    shipment: { findMany: vi.fn(async () => []) },
      $transaction: vi.fn(async (operations: Array<Promise<unknown>>) => Promise.all(operations)),
    };
    return new OrdersService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  function orderRow(attribution: unknown) {
    return {
      id: 'order-1',
      orderNumber: 'PH100024',
      customerId: 'cust-1',
      assignedToId: null,
      items: [],
      customer: { id: 'cust-1', name: 'Marisol Reyes' },
      riskFlags: [],
      shippingAddress: null,
      payments: [],
      verificationAssignments: [],
      attribution,
    };
  }

  it('flattens the link advertising number onto the row', async () => {
    const service = listHarness([orderRow({ adid: 'FB-OP-1-261105-01' })]);

    const result = await service.list(orderQuerySchema.parse({}));

    expect(result.items[0]!.adid).toBe('FB-OP-1-261105-01');
    expect(result.items[0]).not.toHaveProperty('attribution');
  });

  it('shows the real Meta ad ID in the advertising-number column when present', async () => {
    const service = listHarness([orderRow({ adid: 'AD-OP-1-261104-01', adId: '120212345678901234' })]);

    const result = await service.list(orderQuerySchema.parse({}));

    expect(result.items[0]!.adid).toBe('120212345678901234');
  });

  it('leaves organic orders without a number', async () => {
    const service = listHarness([orderRow(null)]);

    const result = await service.list(orderQuerySchema.parse({}));
    expect(result.items[0]!.adid).toBeNull();
  });
});

describe('OrdersService.list payment status filter', () => {
  it('filters by a single payment status', async () => {
    const { service, where } = harness();

    await service.list(orderQuerySchema.parse({ paymentStatus: 'FAILED' }));

    expect(where().paymentStatus).toBe('FAILED');
  });

  it('accepts a comma-separated set', async () => {
    const { service, where } = harness();

    await service.list(orderQuerySchema.parse({ paymentStatus: 'FAILED,REFUNDED' }));

    expect(where().paymentStatus).toEqual({ in: ['FAILED', 'REFUNDED'] });
  });
});
