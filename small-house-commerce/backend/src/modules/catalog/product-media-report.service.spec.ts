import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductMediaReportService } from './product-media-report.service.js';

const MB = 1024 * 1024;

const product = {
  id: 'product-1',
  name: 'Adaptive Chair',
  slug: 'adaptive-chair',
  images: [
    { url: '/uploads/a.webp', type: 'IMAGE', sortOrder: 0, optionValueId: null, variantId: null },
    { url: '/uploads/b.mp4', type: 'VIDEO', sortOrder: 1, optionValueId: null, variantId: null },
  ],
  detailBlocks: [
    { url: '/uploads/c.gif', type: 'IMAGE', sortOrder: 0, optionValueId: null, variantId: null, groupKey: null },
  ],
  variants: [
    {
      name: 'Red',
      cardMedia: {
        cover: { url: '/uploads/card.webp', type: 'IMAGE' },
        hover: { url: '/uploads/card-2.webp', type: 'IMAGE' },
      },
    },
  ],
};

const sizes: Record<string, number> = {
  '/uploads/a.webp': Math.round(0.5 * MB),
  '/uploads/b.mp4': Math.round(2.5 * MB),
  '/uploads/c.gif': Math.round(1.2 * MB),
  '/uploads/card.webp': Math.round(0.3 * MB),
  '/uploads/card-2.webp': Math.round(0.3 * MB),
};

describe('ProductMediaReportService', () => {
  const prisma = {
    product: { findUnique: vi.fn() },
    analyticsEvent: { findMany: vi.fn() },
  };
  const uploads = {
    mediaSize: vi.fn(async (url: string) => sizes[url] ?? null),
  };
  const service = new ProductMediaReportService(prisma as never, uploads as never);

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.product.findUnique.mockResolvedValue(product);
    prisma.analyticsEvent.findMany.mockResolvedValue([]);
  });

  it('returns null when the product does not exist', async () => {
    prisma.product.findUnique.mockResolvedValue(null);

    await expect(service.get('missing')).resolves.toBeNull();
  });

  it('collects every media line, dedupes by URL and grades the source weight', async () => {
    const report = await service.get('product-1');

    expect(report).not.toBeNull();
    expect(report!.assets.map((asset) => asset.url)).toEqual([
      '/uploads/a.webp',
      '/uploads/b.mp4',
      '/uploads/c.gif',
      '/uploads/card.webp',
      '/uploads/card-2.webp',
    ]);
    expect(report!.assets.map((asset) => asset.position)).toEqual([1, 2, 1, 1, 2]);
    expect(report!.assets.at(-2)).toMatchObject({
      scope: 'card',
      variantName: 'Red',
      slot: 'cover',
    });
    expect(report!.assets.at(-1)).toMatchObject({
      scope: 'card',
      variantName: 'Red',
      slot: 'hover',
    });
    expect(report!.assets.map((asset) => asset.kind)).toEqual([
      'IMAGE',
      'VIDEO',
      'GIF',
      'IMAGE',
      'IMAGE',
    ]);
    expect(report!.totals).toMatchObject({
      count: 5,
      imageCount: 3,
      videoCount: 1,
      gifCount: 1,
      unknownCount: 0,
      sourceBytes: Object.values(sizes).reduce((sum, bytes) => sum + bytes, 0),
    });
    expect(report!.grade.value).toBe('B');
    expect(report!.grade.reasons).toEqual([
      { code: 'VIDEO', mb: 2.5 },
      { code: 'GIF', mb: 1.2 },
    ]);
  });

  it('computes last-7-day medians per device from load and leave samples', async () => {
    prisma.analyticsEvent.findMany.mockResolvedValue([
      {
        deviceType: 'mobile',
        metadata: { stage: 'load', lcpMs: 2000, initialMediaBytes: 1 * MB, totalBytes: 3 * MB },
      },
      {
        deviceType: 'mobile',
        metadata: { stage: 'hidden', mediaBytes: 5 * MB, totalBytes: 6 * MB },
      },
      {
        deviceType: 'desktop',
        metadata: { stage: 'load', lcpMs: 1000, initialMediaBytes: Math.round(0.5 * MB), totalBytes: 2 * MB },
      },
      {
        deviceType: 'desktop',
        metadata: { stage: 'hidden', mediaBytes: 4 * MB, totalBytes: 5 * MB },
      },
    ]);

    const report = await service.get('product-1');

    expect(report!.rum.sampleCount).toBe(2);
    expect(report!.rum.windowDays).toBe(7);
    expect(report!.rum.all).toMatchObject({
      samples: 2,
      lcpMs: 1500,
      initialMediaBytes: Math.round(0.75 * MB),
      mediaBytes: Math.round(4.5 * MB),
      totalBytes: Math.round(5.5 * MB),
    });
    expect(report!.rum.mobile).toMatchObject({
      samples: 1,
      lcpMs: 2000,
      initialMediaBytes: 1 * MB,
      mediaBytes: 5 * MB,
      totalBytes: 6 * MB,
    });
    expect(report!.rum.desktop).toMatchObject({
      samples: 1,
      lcpMs: 1000,
      initialMediaBytes: Math.round(0.5 * MB),
      mediaBytes: 4 * MB,
      totalBytes: 5 * MB,
    });
  });

  it('marks a product with very heavy media as grade C', async () => {
    uploads.mediaSize.mockResolvedValue(25 * MB);

    const report = await service.get('product-1');

    expect(report!.grade.value).toBe('C');
    expect(report!.grade.reasons).toContainEqual({ code: 'TOTAL', mb: 125 });
  });
});
