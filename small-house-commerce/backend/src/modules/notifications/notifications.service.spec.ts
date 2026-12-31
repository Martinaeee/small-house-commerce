import { ForbiddenException } from '@nestjs/common';
import { attentionWhere } from '../catalog/admin-product-attention.js';
import { NotificationsService } from './notifications.service.js';

const USER_ID = '018f0c8b-2f4f-7f65-a409-a6bdb7de7523';
const NOW = new Date('2026-09-26T00:00:00.000Z');

function userWith(permissions: string[], status = 'ACTIVE') {
  return {
    status,
    roles: [
      {
        role: {
          permissions: permissions.map((code) => ({ permission: { code } })),
        },
      },
    ],
  };
}

function harness(permissions: string[]) {
  const prisma = {
    user: {
      findUnique: vi.fn().mockResolvedValue(userWith(permissions)),
    },
    order: {
      count: vi.fn(),
    },
    product: {
      count: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    sku: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    inventory: {
      groupBy: vi.fn().mockResolvedValue([]),
    },
    stockPlan: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    skuQuotaReservation: {
      groupBy: vi.fn().mockResolvedValue([]),
    },
    adminActivity: {
      groupBy: vi.fn().mockResolvedValue([]),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ count: 0 }]),
  };
  return {
    prisma,
    service: new NotificationsService(prisma as never),
  };
}

describe('NotificationsService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns authorized positive issue counts in deterministic contract order', async () => {
    const { service, prisma } = harness(['ORDER_CONFIRM', 'PRODUCT_MANAGE']);
    prisma.order.count.mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    prisma.product.count
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(7)
      .mockResolvedValueOnce(11)
      .mockResolvedValueOnce(13);

    const result = await service.notifications(USER_ID);

    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: USER_ID },
      select: {
        status: true,
        roles: {
          select: {
            role: {
              select: {
                permissions: {
                  select: { permission: { select: { code: true } } },
                },
              },
            },
          },
        },
      },
    });
    expect(result.items).toEqual([
      {
        kind: 'ORDER_NEEDS_REVIEW',
        count: 2,
        href: '/admin/orders?confirmation=NEEDS_REVIEW',
      },
      {
        kind: 'ORDER_UNCONFIRMED',
        count: 3,
        href: '/admin/orders?confirmation=UNCONFIRMED',
      },
      {
        kind: 'PRODUCT_MISSING_MEDIA',
        count: 5,
        href: '/admin/products?attention=missing_media',
      },
      {
        kind: 'PRODUCT_NO_PRICED_SKU',
        count: 7,
        href: '/admin/products?attention=no_priced_sku',
      },
      {
        kind: 'PRODUCT_INCOMPLETE_SHIPPING',
        count: 11,
        href: '/admin/products?attention=incomplete_shipping',
      },
      {
        kind: 'PRODUCT_STALE_DRAFT',
        count: 13,
        href: '/admin/products?attention=stale_draft',
      },
    ]);
    expect(result.totalCount).toBe(41);
    expect(result.totalCount).toBe(
      result.items.reduce((sum, item) => sum + item.count, 0),
    );
    expect(result).not.toHaveProperty('generatedAt');
    expect(result.items.every((item) => !('timestamp' in item))).toBe(true);
  });

  it('omits zero-count categories without changing the remaining order or sum', async () => {
    const { service, prisma } = harness(['ORDER_CONFIRM', 'PRODUCT_MANAGE']);
    prisma.order.count.mockResolvedValueOnce(0).mockResolvedValueOnce(4);
    prisma.product.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(6)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(8);

    await expect(service.notifications(USER_ID)).resolves.toEqual({
      totalCount: 18,
      items: [
        {
          kind: 'ORDER_UNCONFIRMED',
          count: 4,
          href: '/admin/orders?confirmation=UNCONFIRMED',
        },
        {
          kind: 'PRODUCT_NO_PRICED_SKU',
          count: 6,
          href: '/admin/products?attention=no_priced_sku',
        },
        {
          kind: 'PRODUCT_STALE_DRAFT',
          count: 8,
          href: '/admin/products?attention=stale_draft',
        },
      ],
    });
  });

  it('does not treat ORDER_VIEW_ALL as confirmation-work permission', async () => {
    const { service, prisma } = harness(['ORDER_VIEW_ALL']);

    await expect(service.notifications(USER_ID)).resolves.toEqual({
      totalCount: 0,
      items: [],
    });
    expect(prisma.order.count).not.toHaveBeenCalled();
    expect(prisma.product.count).not.toHaveBeenCalled();
  });

  it('runs only canonical product counts for a product-only user', async () => {
    const { service, prisma } = harness(['PRODUCT_MANAGE']);
    prisma.product.count
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(4);

    const result = await service.notifications(USER_ID);

    expect(prisma.order.count).not.toHaveBeenCalled();
    expect(prisma.product.count).toHaveBeenCalledTimes(4);
    expect(result.totalCount).toBe(10);
    expect(result.items.map((item) => item.kind)).toEqual([
      'PRODUCT_MISSING_MEDIA',
      'PRODUCT_NO_PRICED_SKU',
      'PRODUCT_INCOMPLETE_SHIPPING',
      'PRODUCT_STALE_DRAFT',
    ]);
  });

  it('returns an exact empty response without domain queries for unsupported permissions', async () => {
    const { service, prisma } = harness(['ORDER_VIEW_OWN', 'CUSTOMER_MANAGE']);

    await expect(service.notifications(USER_ID)).resolves.toEqual({
      totalCount: 0,
      items: [],
    });
    expect(prisma.order.count).not.toHaveBeenCalled();
    expect(prisma.product.count).not.toHaveBeenCalled();
  });

  it.each(['DISABLED', null])('rejects missing or inactive identity: %s', async (status) => {
    const { service, prisma } = harness([]);
    prisma.user.findUnique.mockResolvedValue(
      status === null ? null : userWith([], status),
    );

    await expect(service.notifications(USER_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.order.count).not.toHaveBeenCalled();
    expect(prisma.product.count).not.toHaveBeenCalled();
  });

  it('rejects the whole response when one authorized domain count fails', async () => {
    const { service, prisma } = harness(['ORDER_CONFIRM', 'PRODUCT_MANAGE']);
    prisma.order.count
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(new Error('order count failed'));
    prisma.product.count.mockResolvedValue(1);

    await expect(service.notifications(USER_ID)).rejects.toThrow(
      'order count failed',
    );
  });

  it('uses exact order states and canonical product predicates with one captured now', async () => {
    const { service, prisma } = harness(['ORDER_CONFIRM', 'PRODUCT_MANAGE']);
    prisma.order.count.mockResolvedValue(1);
    prisma.product.count.mockResolvedValue(1);

    await service.notifications(USER_ID);

    expect(prisma.order.count).toHaveBeenNthCalledWith(1, {
      where: { confirmationStatus: 'NEEDS_REVIEW' },
    });
    expect(prisma.order.count).toHaveBeenNthCalledWith(2, {
      where: { confirmationStatus: 'UNCONFIRMED' },
    });
    expect(prisma.product.count).toHaveBeenNthCalledWith(1, {
      where: attentionWhere('missing_media'),
    });
    expect(prisma.product.count).toHaveBeenNthCalledWith(2, {
      where: attentionWhere('no_priced_sku'),
    });
    expect(prisma.product.count).toHaveBeenNthCalledWith(3, {
      where: attentionWhere('incomplete_shipping'),
    });
    expect(prisma.product.count).toHaveBeenNthCalledWith(4, {
      where: attentionWhere('stale_draft', NOW),
    });
    expect(prisma.sku.findMany).toHaveBeenCalled();
  });

  it('adds low-stock product count and unread storefront activity counts', async () => {
    const { service, prisma } = harness(['PRODUCT_MANAGE']);
    prisma.product.count.mockResolvedValue(0);
    prisma.sku.findMany.mockResolvedValue([
      { id: 's1', productId: 'p1' },
      { id: 's2', productId: 'p2' },
    ] as never);
    prisma.inventory.groupBy.mockResolvedValue([
      { skuId: 's1', _sum: { onHand: 0, reserved: 0 } },
      { skuId: 's2', _sum: { onHand: 0, reserved: 0 } },
    ] as never);
    prisma.adminActivity.groupBy.mockResolvedValue([
      { kind: 'REVIEW_HELPFUL', _count: { _all: 3 } },
      { kind: 'PRODUCT_QUESTION', _count: { _all: 1 } },
    ] as never);

    const result = await service.notifications(USER_ID);

    expect(result).toEqual({
      totalCount: 6,
      items: [
        {
          kind: 'PRODUCT_LOW_STOCK',
          count: 2,
          href: '/admin/products?attention=low_stock',
        },
        {
          kind: 'REVIEW_HELPFUL_UNREAD',
          count: 3,
          href: '/admin/notifications',
        },
        {
          kind: 'PRODUCT_QUESTION_UNREAD',
          count: 1,
          href: '/admin/notifications',
        },
      ],
    });
    expect(prisma.adminActivity.groupBy).toHaveBeenCalledWith({
      by: ['kind'],
      where: { readAt: null },
      _count: { _all: true },
    });
  });

  it('lists unread activities with product names and deep links', async () => {
    const { service, prisma } = harness(['PRODUCT_MANAGE']);
    prisma.adminActivity.findMany.mockResolvedValue([
      {
        id: 'a1',
        kind: 'REVIEW_HELPFUL',
        productId: 'p1',
        reviewId: 'r1',
        questionId: null,
        summary: 'Maria: Great',
        readAt: null,
        createdAt: new Date('2026-12-31T01:00:00.000Z'),
      },
      {
        id: 'a2',
        kind: 'PRODUCT_QUESTION',
        productId: 'p1',
        reviewId: null,
        questionId: 'q1',
        summary: 'Is it solid wood?',
        readAt: null,
        createdAt: new Date('2026-12-31T00:00:00.000Z'),
      },
    ] as never);
    prisma.adminActivity.count.mockResolvedValue(2);
    prisma.product.findMany.mockResolvedValue([
      { id: 'p1', name: 'Chair', slug: 'chair' },
    ]);

    const result = await service.activities(USER_ID);

    expect(result.unreadCount).toBe(2);
    expect(result.items).toEqual([
      expect.objectContaining({
        id: 'a1',
        kind: 'REVIEW_HELPFUL',
        productName: 'Chair',
        summary: 'Maria: Great',
        href: '/admin/products/p1/reviews',
      }),
      expect.objectContaining({
        id: 'a2',
        kind: 'PRODUCT_QUESTION',
        href: '/admin/faq?view=product&product=p1',
      }),
    ]);
    expect(prisma.adminActivity.findMany).toHaveBeenCalledWith({
      where: { readAt: null },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  });

  it('marks unread activities as read by all, kinds or ids', async () => {
    const { service, prisma } = harness(['PRODUCT_MANAGE']);
    prisma.adminActivity.updateMany.mockResolvedValue({ count: 3 });

    await expect(service.markActivitiesRead(USER_ID, { all: true })).resolves.toEqual({
      marked: 3,
    });
    expect(prisma.adminActivity.updateMany).toHaveBeenLastCalledWith({
      where: { readAt: null },
      data: { readAt: expect.any(Date) },
    });

    await service.markActivitiesRead(USER_ID, { kinds: ['REVIEW_HELPFUL'] });
    expect(prisma.adminActivity.updateMany).toHaveBeenLastCalledWith({
      where: { readAt: null, kind: { in: ['REVIEW_HELPFUL'] } },
      data: { readAt: expect.any(Date) },
    });

    await service.markActivitiesRead(USER_ID, { ids: ['a1'] });
    expect(prisma.adminActivity.updateMany).toHaveBeenLastCalledWith({
      where: { readAt: null, id: { in: ['a1'] } },
      data: { readAt: expect.any(Date) },
    });

    await expect(service.markActivitiesRead(USER_ID, {})).resolves.toEqual({ marked: 0 });
  });

  it('refuses activity endpoints without PRODUCT_MANAGE', async () => {
    const { service, prisma } = harness(['ORDER_CONFIRM']);

    await expect(service.activities(USER_ID)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.markActivitiesRead(USER_ID, { all: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.adminActivity.updateMany).not.toHaveBeenCalled();
  });
});
