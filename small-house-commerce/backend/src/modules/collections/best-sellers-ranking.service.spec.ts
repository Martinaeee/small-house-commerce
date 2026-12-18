import { describe, expect, it, vi } from 'vitest';
import { CACHE_TAGS, revalidateCache } from '../../common/revalidation.js';
import {
  BEST_SELLERS_REFRESH_MS,
  BEST_SELLERS_WINDOW_DAYS,
  BestSellersRankingService,
} from './best-sellers-ranking.service.js';

vi.mock('../../common/revalidation.js', () => ({
  CACHE_TAGS: { STOREFRONT: 'storefront' },
  revalidateCache: vi.fn(),
}));

function createHarness(
  rows: Array<{ productId: string; orderCount: number }> = [],
  latest: { updatedAt: Date } | null = null,
) {
  const tx = {
    productOrderRanking: {
      deleteMany: vi.fn(async () => ({ count: 0 })),
      createMany: vi.fn(async () => ({ count: rows.length })),
    },
  };
  const prisma = {
    $queryRaw: vi.fn(async () => rows),
    $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) =>
      work(tx),
    ),
    productOrderRanking: {
      findFirst: vi.fn(async () => latest),
    },
  };
  const service = new BestSellersRankingService(prisma as never);
  return { service, prisma, tx };
}

describe('BestSellersRankingService', () => {
  it('replaces the snapshot with the ranked rows in order', async () => {
    const now = new Date('2026-12-11T12:00:00Z');
    const { service, prisma, tx } = createHarness([
      { productId: 'product-first', orderCount: 14 },
      { productId: 'product-second', orderCount: 3 },
    ]);
    let committed = false;
    prisma.$transaction.mockImplementation(async (work) => {
      const result = await work(tx);
      committed = true;
      return result;
    });
    vi.mocked(revalidateCache)
      .mockReset()
      .mockImplementation(async () => {
        expect(committed).toBe(true);
      });

    await expect(service.refresh(now)).resolves.toEqual({ ranked: 2 });

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.productOrderRanking.deleteMany).toHaveBeenCalledWith({});
    expect(tx.productOrderRanking.createMany).toHaveBeenCalledWith({
      data: [
        {
          productId: 'product-first',
          orderCount: 14,
          rank: 1,
          windowStart: new Date(
            now.getTime() - BEST_SELLERS_WINDOW_DAYS * 86_400_000,
          ),
          windowEnd: now,
        },
        {
          productId: 'product-second',
          orderCount: 3,
          rank: 2,
          windowStart: new Date(
            now.getTime() - BEST_SELLERS_WINDOW_DAYS * 86_400_000,
          ),
          windowEnd: now,
        },
      ],
    });
    expect(revalidateCache).toHaveBeenCalledExactlyOnceWith([
      CACHE_TAGS.STOREFRONT,
    ]);
  });

  it('clears the snapshot when no product has orders in the window', async () => {
    const { service, tx } = createHarness([]);

    await expect(service.refresh(new Date('2026-12-11T12:00:00Z'))).resolves.toEqual({
      ranked: 0,
    });

    expect(tx.productOrderRanking.deleteMany).toHaveBeenCalledTimes(1);
    expect(tx.productOrderRanking.createMany).not.toHaveBeenCalled();
  });

  it('refreshes only after the daily window has passed', async () => {
    const now = new Date('2026-12-11T12:00:00Z');
    const fresh = new Date(now.getTime() - BEST_SELLERS_REFRESH_MS + 60_000);
    const freshHarness = createHarness([], { updatedAt: fresh });
    await freshHarness.service.refreshIfStale(now);
    expect(freshHarness.prisma.$queryRaw).not.toHaveBeenCalled();

    const stale = new Date(now.getTime() - BEST_SELLERS_REFRESH_MS - 60_000);
    const staleHarness = createHarness([], { updatedAt: stale });
    await staleHarness.service.refreshIfStale(now);
    expect(staleHarness.prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('refreshes when the snapshot has never been built', async () => {
    const { service, prisma } = createHarness([], null);

    await service.refreshIfStale(new Date('2026-12-11T12:00:00Z'));

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
