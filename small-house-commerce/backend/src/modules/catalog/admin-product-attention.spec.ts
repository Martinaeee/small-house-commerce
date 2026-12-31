import { describe, expect, it, vi } from 'vitest';
import {
  LOW_STOCK_UNITS,
  STALE_DRAFT_DAYS,
  attentionWhere,
  countLowStockProducts,
  lowStockProductIds,
  staleDraftBefore,
} from './admin-product-attention.js';

/**
 * One predicate per "needs attention" preset. The same function backs the
 * global count and the list filter, so these assertions pin what both mean.
 */
describe('attentionWhere', () => {
  it('flags products with no shared gallery media', () => {
    expect(attentionWhere('missing_media')).toEqual({
      images: { none: { optionValueId: null, variantId: null } },
    });
  });

  it('flags ACTIVE products whose SKUs carry no active price', () => {
    expect(attentionWhere('no_priced_sku')).toEqual({
      status: 'ACTIVE',
      skus: { none: { status: 'ACTIVE', price: { not: null } } },
    });
  });

  it('flags products whose SKUs are missing shipping fields', () => {
    expect(attentionWhere('incomplete_shipping')).toEqual({
      skus: {
        some: {
          OR: [
            { productWeight: null },
            { packageWidth: null },
            { packageHeight: null },
            { packageDepth: null },
            { packageWeight: null },
          ],
        },
      },
    });
  });

  it('flags drafts untouched for the stale window, measured from the given clock', () => {
    const now = new Date('2026-09-24T00:00:00.000Z');

    expect(attentionWhere('stale_draft', now)).toEqual({
      status: 'DRAFT',
      updatedAt: { lt: new Date('2026-08-25T00:00:00.000Z') },
    });
    expect(STALE_DRAFT_DAYS).toBe(30);
    expect(staleDraftBefore(now).toISOString()).toBe('2026-08-25T00:00:00.000Z');
  });

  it('resolves low_stock from sellable quota with the 3-unit threshold', async () => {
    expect(LOW_STOCK_UNITS).toBe(3);
    expect(() => attentionWhere('low_stock')).toThrow(/lowStockProductIds/);

    const prisma = {
      sku: {
        findMany: vi.fn(async () => [
          { id: 's1', productId: 'p1' },
          { id: 's2', productId: 'p2' },
          { id: 's3', productId: 'p1' },
        ]),
      },
      inventory: {
        groupBy: vi.fn(async () => [
          { skuId: 's1', _sum: { onHand: 3, reserved: 0 } },
          { skuId: 's2', _sum: { onHand: 0, reserved: 0 } },
          { skuId: 's3', _sum: { onHand: 10, reserved: 0 } },
        ]),
      },
      stockPlan: { findMany: vi.fn(async () => []) },
      skuQuotaReservation: { groupBy: vi.fn(async () => []) },
    };
    await expect(lowStockProductIds(prisma as never)).resolves.toEqual(['p1', 'p2']);
    await expect(countLowStockProducts(prisma as never)).resolves.toBe(2);
    expect(prisma.sku.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ salesStage: { not: 'TRIAL' } }),
      }),
    );
  });
});
