import { describe, expect, it, vi } from 'vitest';
import { LandingPagesService } from './landing-pages.service.js';
import type { LandingContent } from './landing-content.js';

const productId = '22222222-2222-4222-a222-222222222222';
const owner = { id: 'u1', permissions: ['MARKETING_VIEW_OWN', 'MARKETING_MANAGE_OWN'] };
const all = { id: 'admin', permissions: ['MARKETING_VIEW_ALL', 'MARKETING_MANAGE_ALL'] };

const motherContent: LandingContent = {
  schemaVersion: 1,
  seoTitle: 'Mother SEO',
  seoDescription: 'Mother description',
  startAt: null,
  endAt: null,
  blocks: [
    { id: 'hero', type: 'hero', sourceKey: `hero:${productId}`, props: { title: 'Mother title', tagline: 'Mother tagline', promoHeadline: 'Mother promo', promoSubtext: null } },
    { id: 'gallery', type: 'gallery', sourceKey: `gallery:${productId}`, props: { media: [{ url: '/uploads/mother.jpg', type: 'IMAGE', altText: null, optionValueId: null, variantId: null }] } },
    { id: 'buy', type: 'buy', sourceKey: `buy:${productId}`, props: {} },
    { id: 'copy', type: 'richText', sourceKey: null, props: { html: '<p>Mother copy</p>' } },
  ],
};

const childContent: LandingContent = {
  schemaVersion: 1,
  seoTitle: 'Child SEO',
  seoDescription: 'Child description',
  startAt: null,
  endAt: null,
  blocks: [
    { id: 'hero', type: 'hero', sourceKey: `hero:${productId}`, props: { title: 'Child title', tagline: null, promoHeadline: 'Child promo', promoSubtext: null } },
    { id: 'gallery', type: 'gallery', sourceKey: `gallery:${productId}`, props: { media: [{ url: '/uploads/child.jpg', type: 'IMAGE', altText: null, optionValueId: null, variantId: null }] } },
    { id: 'buy', type: 'buy', sourceKey: `buy:${productId}`, props: {} },
    { id: 'copy', type: 'richText', sourceKey: null, props: { html: '<p>Child copy</p>' } },
    { id: 'facts', type: 'facts', sourceKey: `facts:${productId}`, props: {} },
  ],
};

function pageRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'page-1', productId, parentId: null, ownerUserId: 'u1', name: 'Mother', slug: 'mother',
    adCode: null, titleOverride: null, imagesOverride: null, seoTitle: null, seoDescription: null,
    promoEnabled: false, promoHeadline: null, promoSubtext: null, startAt: null, endAt: null,
    status: 'ACTIVE', sortOrder: 0, draftContent: motherContent, publishedContent: motherContent,
    sourceContentHash: 'hash', version: 2, publishedRevision: 1, publishedAt: new Date('2026-12-01'),
    createdAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-01'),
    product: { name: 'Chair', productCode: 'CHAIR-1', slug: 'chair', status: 'ACTIVE' },
    owner: null,
    ...overrides,
  };
}

function fakeService(prisma: Record<string, unknown>) {
  return new LandingPagesService(
    prisma as never,
    {} as never,
    { assertBindings: vi.fn(), snapshotFromProduct: vi.fn() } as never,
    { ensureProfileForUser: vi.fn() } as never,
  );
}

describe('mother/child landing pages', () => {
  it('creates a child from the mother draft and records the parent', async () => {
    const parent = pageRow({ id: 'parent-1', draftContent: motherContent });
    const prisma = {
      product: { findUnique: vi.fn(async () => ({ id: productId })) },
      productLandingPage: {
        findUnique: vi.fn(async () => parent),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          ...pageRow({ id: 'child-1', parentId: 'parent-1', name: 'Child', slug: 'child' }),
          ...data,
          publishedContent: null,
        })),
      },
    };
    const service = fakeService(prisma);
    const created = await service.createDraft(productId, { name: 'Child', parentId: 'parent-1' }, owner);
    expect(created).toMatchObject({ parentId: 'parent-1', name: 'Child' });
    expect(prisma.productLandingPage.create.mock.calls[0]![0].data).toMatchObject({
      parentId: 'parent-1',
      draftContent: motherContent,
    });
  });

  it('rejects a mother from another product and a second-level child', async () => {
    const otherProduct = { ...pageRow({ id: 'parent-1' }), productId: '33333333-3333-4333-a333-333333333333' };
    const prisma = {
      product: { findUnique: vi.fn(async () => ({ id: productId })) },
      productLandingPage: { findUnique: vi.fn(async () => otherProduct), create: vi.fn() },
    };
    const service = fakeService(prisma);
    await expect(service.createDraft(productId, { name: 'Child', parentId: 'parent-1' }, owner))
      .rejects.toMatchObject({ response: { code: 'LANDING_PARENT_PRODUCT_MISMATCH' } });

    prisma.productLandingPage.findUnique.mockResolvedValue({ ...pageRow({ id: 'parent-1' }), parentId: 'grandparent-1' });
    await expect(service.createDraft(productId, { name: 'Child', parentId: 'parent-1' }, owner))
      .rejects.toMatchObject({ response: { code: 'LANDING_HIERARCHY_DEPTH' } });
  });

  it('syncs only the selected modules and keeps unselected child overrides', async () => {
    const mother = pageRow({ id: 'mother-1', draftContent: motherContent, version: 2 });
    let child = pageRow({ id: 'child-1', parentId: 'mother-1', name: 'Child', slug: 'child', draftContent: childContent, version: 5 });
    const tx = {
      productLandingPage: {
        findUnique: vi.fn(async () => structuredClone(mother)),
        findMany: vi.fn(async (args: { where: { id?: { in: string[] } } }) =>
          args.where.id?.in ? [structuredClone(child)] : [structuredClone(child)]),
        updateMany: vi.fn(async ({ where, data }: { where: { id: string; version: number }; data: Record<string, unknown> }) => {
          if (where.version !== child.version) return { count: 0 };
          const values = Object.fromEntries(Object.entries(data).map(([key, value]) => [key,
            value && typeof value === 'object' && 'increment' in value ? Number(child[key as keyof typeof child]) + Number(value.increment) : value,
          ]));
          child = { ...child, ...values };
          return { count: 1 };
        }),
      },
    };
    const prisma = { ...tx, $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)) };
    const service = fakeService(prisma);
    const rows = await service.syncChildren('mother-1', {
      modules: ['hero', 'seo'],
      childIds: ['child-1'],
      publish: false,
      expectedVersion: 2,
    }, owner);
    expect(rows).toHaveLength(1);
    const synced = child.draftContent as LandingContent;
    expect(synced.blocks.find((block) => block.type === 'hero')).toMatchObject({
      id: 'hero', props: { title: 'Mother title', tagline: 'Mother tagline', promoHeadline: 'Child promo' },
    });
    expect(synced.seoTitle).toBe('Mother SEO');
    expect(synced.blocks.find((block) => block.type === 'gallery')).toMatchObject({
      props: { media: [expect.objectContaining({ url: '/uploads/child.jpg' })] },
    });
    expect(synced.blocks.find((block) => block.type === 'richText')).toMatchObject({ props: { html: '<p>Child copy</p>' } });
    expect(child.version).toBe(6);
  });

  it('refuses another owner and a non-master parent', async () => {
    const foreignMother = pageRow({ id: 'mother-1', ownerUserId: 'u2' });
    let tx = {
      productLandingPage: {
        findUnique: vi.fn(async () => structuredClone(foreignMother)),
        findMany: vi.fn(),
        updateMany: vi.fn(),
      },
    };
    let prisma = { ...tx, $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)) };
    let service = fakeService(prisma);
    await expect(service.syncChildren('mother-1', { modules: ['hero'], publish: false, expectedVersion: 2 }, owner)).rejects.toMatchObject({ status: 404 });

    const childMother = pageRow({ id: 'mother-1', parentId: 'grandparent-1' });
    tx = {
      productLandingPage: {
        findUnique: vi.fn(async () => structuredClone(childMother)),
        findMany: vi.fn(),
        updateMany: vi.fn(),
      },
    };
    prisma = { ...tx, $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)) };
    service = fakeService(prisma);
    await expect(service.syncChildren('mother-1', { modules: ['hero'], publish: false, expectedVersion: 2 }, all)).rejects.toMatchObject({ response: { code: 'LANDING_MASTER_ONLY' } });
  });

  it('lists only media-driving option values and selectable variants for the scope picker', async () => {
    const prisma = {
      product: { findUnique: vi.fn(async () => ({ id: productId })) },
      productOption: { findMany: vi.fn(async () => [{ id: 'opt-1', name: 'Color', values: [{ id: 'val-1', label: 'Black' }] }]) },
      productVariant: { findMany: vi.fn(async () => [{ id: 'var-1', name: 'Black / Small' }]) },
    };
    const service = fakeService(prisma);
    const result = await service.productMediaScopes(productId, owner);
    expect(result).toEqual({
      options: [{ id: 'opt-1', name: 'Color', values: [{ id: 'val-1', label: 'Black' }] }],
      variants: [{ id: 'var-1', name: 'Black / Small' }],
    });
    expect(prisma.productOption.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { productId, isActive: true, isMediaDriver: true },
    }));
    expect(prisma.productVariant.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { productId, sku: { is: { status: 'ACTIVE', price: { not: null } } } },
    }));
  });
});
