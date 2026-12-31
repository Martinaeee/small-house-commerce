import { describe, expect, it, vi } from 'vitest';
import { sellableBySku, storefrontPreorderSignals } from './inventory-sellable.js';

function client(options: {
  skus?: Array<{
    id: string;
    isBundle?: boolean;
    salesStage?: string;
    trialOrderLimit?: number | null;
    expectedArrivalDate?: Date | null;
  }>;
  stock?: Array<{ skuId: string; onHand: number; reserved: number }>;
  plans?: Array<{
    skuId: string;
    quantity: number;
    receivedQuantity: number;
    expectedArrivalDate?: Date | null;
  }>;
  quotas?: Array<{ skuId: string; quantity: number; fulfilledQuantity: number }>;
}) {
  return {
    sku: {
      findMany: vi.fn(async () =>
        (options.skus ?? []).map((sku) => ({
          isBundle: false,
          salesStage: 'ON_SALE',
          trialOrderLimit: null,
          expectedArrivalDate: null,
          ...sku,
        })),
      ),
    },
    inventory: {
      groupBy: vi.fn(async () =>
        (options.stock ?? []).map((row) => ({
          skuId: row.skuId,
          _sum: { onHand: row.onHand, reserved: row.reserved },
        })),
      ),
    },
    stockPlan: {
      findMany: vi.fn(async () => options.plans ?? []),
    },
    skuQuotaReservation: {
      groupBy: vi.fn(async () =>
        (options.quotas ?? []).map((row) => ({
          skuId: row.skuId,
          _sum: { quantity: row.quantity, fulfilledQuantity: row.fulfilledQuantity },
        })),
      ),
    },
  } as never;
}

describe('sellableBySku', () => {
  it('derives trial sellable from the order quota and ignores physical stock', async () => {
    const map = await sellableBySku(
      client({
        skus: [{ id: 'trial', salesStage: 'TRIAL', trialOrderLimit: 10 }],
        stock: [{ skuId: 'trial', onHand: 50, reserved: 0 }],
        quotas: [{ skuId: 'trial', quantity: 4, fulfilledQuantity: 1 }],
      }),
      ['trial'],
    );

    expect(map.get('trial')).toMatchObject({
      sellable: 7,
      preorder: true,
      realAvailable: 50,
      activeQuotaRemaining: 3,
    });
  });

  it('adds open incoming plans to real stock and subtracts waiting demand', async () => {
    const map = await sellableBySku(
      client({
        skus: [
          {
            id: 'procuring',
            salesStage: 'PROCURING',
            expectedArrivalDate: new Date('2027-02-01T00:00:00.000Z'),
          },
        ],
        stock: [{ skuId: 'procuring', onHand: 3, reserved: 1 }],
        plans: [
          {
            skuId: 'procuring',
            quantity: 20,
            receivedQuantity: 5,
            expectedArrivalDate: new Date('2027-01-15T00:00:00.000Z'),
          },
          {
            skuId: 'procuring',
            quantity: 10,
            receivedQuantity: 10,
            expectedArrivalDate: new Date('2027-01-01T00:00:00.000Z'),
          },
        ],
        quotas: [{ skuId: 'procuring', quantity: 6, fulfilledQuantity: 2 }],
      }),
      ['procuring'],
    );

    expect(map.get('procuring')).toMatchObject({
      realAvailable: 2,
      openPlanQuantity: 15,
      openPlanCount: 1,
      activeQuotaRemaining: 4,
      sellable: 13,
      preorder: false,
      expectedArrivalDate: '2027-01-15',
    });
  });

  it('marks a zero-stock restocking SKU as pre-order with the plan ETA', async () => {
    const map = await sellableBySku(
      client({
        skus: [{ id: 'restock', salesStage: 'RESTOCKING' }],
        plans: [
          {
            skuId: 'restock',
            quantity: 30,
            receivedQuantity: 0,
            expectedArrivalDate: new Date('2027-01-20T00:00:00.000Z'),
          },
        ],
      }),
      ['restock'],
    );

    expect(map.get('restock')).toMatchObject({
      sellable: 30,
      preorder: true,
      expectedArrivalDate: '2027-01-20',
    });
  });

  it('keeps ordinary on-sale SKUs on real available stock', async () => {
    const map = await sellableBySku(
      client({ stock: [{ skuId: 'sale', onHand: 8, reserved: 3 }] }),
      ['sale'],
    );

    expect(map.get('sale')).toMatchObject({
      salesStage: 'ON_SALE',
      sellable: 5,
      preorder: false,
      expectedArrivalDate: null,
    });
  });

  it('never advertises sellable units for virtual bundles', async () => {
    const map = await sellableBySku(
      client({
        skus: [{ id: 'bundle', isBundle: true, salesStage: 'ON_SALE' }],
        stock: [{ skuId: 'bundle', onHand: 99, reserved: 0 }],
      }),
      ['bundle'],
    );

    expect(map.get('bundle')).toMatchObject({ sellable: 0, preorder: false });
  });
});

describe('storefrontPreorderSignals', () => {
  it('hides pre-order wording for TRIAL SKUs but keeps it for other stages', () => {
    expect(
      storefrontPreorderSignals({
        salesStage: 'TRIAL',
        preorder: true,
        expectedArrivalDate: '2027-01-10',
      }),
    ).toEqual({ preorder: false, expectedArrivalDate: null });
    expect(
      storefrontPreorderSignals({
        salesStage: 'PROCURING',
        preorder: true,
        expectedArrivalDate: '2027-01-10',
      }),
    ).toEqual({ preorder: true, expectedArrivalDate: '2027-01-10' });
    expect(storefrontPreorderSignals(undefined)).toEqual({
      preorder: false,
      expectedArrivalDate: null,
    });
  });
});
