import { describe, expect, it, vi } from 'vitest';
import { ProductsService } from './products.service.js';

/**
 * Banner history: every save that carries banner copy remembers it, so the
 * admin can re-use a previously seen banner instead of retyping it. The
 * write is best-effort — history must never fail a product save.
 */
vi.mock('../../common/revalidation.js', () => ({
  CACHE_TAGS: { STOREFRONT: 'storefront' },
  revalidateCache: vi.fn(async () => undefined),
}));
vi.mock('../../common/image-warming.js', () => ({
  collectProductMediaUrls: () => [],
  warmProductImages: vi.fn(async () => undefined),
}));

const ACTIVE_PRODUCT = {
  id: 'p1',
  name: 'Chair',
  slug: 'chair',
  status: 'ACTIVE',
  images: [],
  detailBlocks: [],
  variants: [],
  options: [],
};

function createHarness(options: {
  historyFails?: boolean;
  historyRows?: Array<Record<string, unknown>>;
} = {}) {
  const { historyFails = false, historyRows = [] } = options;
  const upsert = vi.fn(async (_arg: { where: unknown; create: unknown; update: unknown }) => {
    if (historyFails) throw new Error('history write failed');
    return { id: 'h1' };
  });
  const findMany = vi.fn(async (_arg: unknown) => historyRows);

  const tx = {
    $queryRaw: vi.fn(async () => [{ catalog_graph_version: 0, value: 1n }]),
    product: {
      create: vi.fn(async () => ACTIVE_PRODUCT),
      update: vi.fn(async () => ACTIVE_PRODUCT),
      findUniqueOrThrow: vi.fn(async () => ACTIVE_PRODUCT),
      findMany: vi.fn(async () => [] as unknown[]),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    productImage: { findMany: vi.fn(async () => []) },
    sku: { findMany: vi.fn(async () => [] as unknown[]) },
  };

  const prisma = {
    product: {
      findUnique: vi.fn(async () => ({ id: 'p1', catalogGraphVersion: 0 })),
      findMany: vi.fn(async () => [{ id: 'p1' }]),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    pdpBannerHistory: { upsert, findMany },
    category: { findUnique: vi.fn(async () => ({ id: 'c1' })) },
    productFaq: { findMany: vi.fn(async () => [] as unknown[]) },
    sharedFaqSet: { findUnique: vi.fn(async () => null) },
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: unknown) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };

  const service = new ProductsService(
    prisma as never,
    { summaryForProducts: vi.fn(async () => new Map()) } as never,
    { stockBySku: vi.fn(async () => new Map()) } as never,
  );

  return { service, prisma, tx, upsert, findMany };
}

describe('ProductsService banner history', () => {
  it('remembers a banner saved through an update, normalising blanks to empty strings', async () => {
    const { service, upsert } = createHarness();

    await service.update('p1', {
      pdpBannerText: '  Weekend offer ',
      pdpBannerBackground: '#a85238',
      pdpBannerTextColor: '',
    });

    expect(upsert).toHaveBeenCalledTimes(1);
    const arg = upsert.mock.calls[0][0];
    expect(arg.where).toEqual({
      text_background_textColor: {
        text: 'Weekend offer',
        background: '#a85238',
        textColor: '',
      },
    });
    expect(arg.create).toEqual({
      text: 'Weekend offer',
      background: '#a85238',
      textColor: '',
    });
    expect(arg.update).toEqual({
      useCount: { increment: 1 },
      lastUsedAt: expect.any(Date),
    });
  });

  it('remembers the banner applied by a bulk banner push', async () => {
    const { service, upsert, tx } = createHarness();
    tx.product.updateMany = vi.fn(async () => ({ count: 2 }));

    await service.bulkSetPdpBanner(['p1', 'p2'], {
      text: '11.11 sale',
      background: '#a23838',
      textColor: null,
    });

    expect(upsert).toHaveBeenCalledTimes(1);
    const arg = upsert.mock.calls[0][0] as { create: Record<string, string> };
    expect(arg.create).toEqual({
      text: '11.11 sale',
      background: '#a23838',
      textColor: '',
    });
  });

  it('ignores blank copy and clearing a banner', async () => {
    const { service, upsert } = createHarness();

    await service.update('p1', { pdpBannerText: '   ' });
    await service.update('p1', { pdpBannerEnabled: false });
    await service.bulkSetPdpBanner(['p1'], null);

    expect(upsert).not.toHaveBeenCalled();
  });

  it('never fails a save when the history write fails', async () => {
    const { service } = createHarness({ historyFails: true });

    await expect(
      service.update('p1', { pdpBannerText: 'Weekend offer' }),
    ).resolves.toBeTruthy();
  });

  it('lists the most recently used banners first, newest wins on ties', async () => {
    const { service, findMany } = createHarness({
      historyRows: [
        { text: 'A', background: '', textColor: '', useCount: 3, lastUsedAt: new Date() },
      ],
    });

    const result = await service.listPdpBannerHistory();

    expect(result).toHaveLength(1);
    expect(findMany).toHaveBeenCalledWith({
      orderBy: [{ lastUsedAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
  });

  it('caps the requested history size', async () => {
    const { service, findMany } = createHarness();

    await service.listPdpBannerHistory(500);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 50 }),
    );
  });
});
