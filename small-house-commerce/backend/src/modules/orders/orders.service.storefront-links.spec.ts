import { describe, expect, it, vi } from 'vitest';
import { orderQuerySchema } from './dto/order.dto.js';
import { OrdersService } from './orders.service.js';

/**
 * The admin list and detail show a product per line; the UI turns that into a
 * link back to the storefront page the shopper bought from. The service must
 * hand over the product slug and the landing page of the order, so the admin
 * never has to guess a URL from snapshots.
 */
const LANDING_PAGE = '22222222-2222-4222-a222-222222222222';

function serviceWith(prisma: Record<string, unknown>) {
  return new OrdersService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

function listRow(attribution: Record<string, unknown> | null) {
  return {
    id: 'order-1',
    orderNumber: 'PH100070',
    customerId: 'cust-1',
    assignedToId: null,
    items: [
      {
        id: 'line-1',
        productId: 'prod-1',
        skuCodeSnapshot: 'CH004-Grey',
        productNameSnapshot: 'ErgoRock X35',
        variantSnapshot: 'Grey',
        variantId: 'variant-1',
        optionSnapshot: null,
        quantity: 1,
        lineTotal: '3999',
        unitPrice: '3999',
        sku: { product: { id: 'prod-1', slug: 'ergorock-x35', images: [] } },
      },
    ],
    customer: { id: 'cust-1', name: 'Ana' },
    riskFlags: [],
    shippingAddress: null,
    payments: [],
    verificationAssignments: [],
    attribution,
  };
}

describe('OrdersService.list storefront links', () => {
  function listHarness(rows: unknown[], landingPages: unknown[] = []) {
    const prisma = {
      order: {
        findMany: vi.fn(async () => rows),
        count: vi.fn(async () => rows.length),
      },
      user: { findMany: vi.fn(async () => []) },
    shipment: { findMany: vi.fn(async () => []) },
      productLandingPage: { findMany: vi.fn(async () => landingPages) },
      $transaction: vi.fn(async (operations: Array<Promise<unknown>>) =>
        Promise.all(operations),
      ),
    };
    return { service: serviceWith(prisma), prisma };
  }

  it('gives every line its product slug and the order the landing page slug', async () => {
    const { service, prisma } = listHarness(
      [listRow({ landingPageId: LANDING_PAGE, adid: null })],
      [{ id: LANDING_PAGE, slug: 'ergorock-x35-offer', productId: 'prod-1' }],
    );

    const result = await service.list(orderQuerySchema.parse({}));

    expect(prisma.productLandingPage.findMany).toHaveBeenCalledWith({
      where: { id: { in: [LANDING_PAGE] } },
      select: { id: true, slug: true, productId: true },
    });
    expect(result.items[0]!.landingPage).toEqual({
      slug: 'ergorock-x35-offer',
      productId: 'prod-1',
    });
    expect(result.items[0]!.items[0]).toMatchObject({
      productId: 'prod-1',
      productSlug: 'ergorock-x35',
    });
  });

  it('does not look up landing pages for orders that carry none', async () => {
    const { service, prisma } = listHarness([listRow(null)]);

    const result = await service.list(orderQuerySchema.parse({}));

    expect(prisma.productLandingPage.findMany).not.toHaveBeenCalled();
    expect(result.items[0]!.landingPage).toBeNull();
    expect(result.items[0]!.items[0]).toMatchObject({
      productSlug: 'ergorock-x35',
    });
  });
});

describe('OrdersService.get storefront links', () => {
  function detailHarness(order: Record<string, unknown>, products: unknown[] = [], landingPage: unknown = null) {
    const prisma = {
      order: { findUnique: vi.fn(async () => order) },
      product: { findMany: vi.fn(async () => products) },
      productLandingPage: { findUnique: vi.fn(async () => landingPage) },
    };
    return { service: serviceWith(prisma), prisma };
  }

  function order(attribution: Record<string, unknown> | null) {
    return {
      id: 'order-1',
      assignedToId: null,
      assignedBy: null,
      items: [
        {
          id: 'line-1',
          productId: 'prod-1',
          variantId: 'variant-1',
          productNameSnapshot: 'ErgoRock X35',
          skuCodeSnapshot: 'CH004-Grey',
          variantSnapshot: 'Grey',
        },
      ],
      attribution,
      customer: { notes: [], riskLogs: [] },
      statusHistory: [],
      notes: [],
      verificationAssignments: [],
    };
  }

  it('adds the product slug to each line and resolves the landing page', async () => {
    const { service, prisma } = detailHarness(
      order({ landingPageId: LANDING_PAGE }),
      [{ id: 'prod-1', slug: 'ergorock-x35' }],
      { slug: 'ergorock-x35-offer', productId: 'prod-1' },
    );

    const detail = (await service.get('order-1')) as unknown as {
      items: Array<Record<string, unknown>>;
      landingPage: Record<string, unknown> | null;
    };

    expect(prisma.product.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['prod-1'] } },
      select: { id: true, slug: true },
    });
    expect(prisma.productLandingPage.findUnique).toHaveBeenCalledWith({
      where: { id: LANDING_PAGE },
      select: { slug: true, productId: true },
    });
    expect(detail.items[0]).toMatchObject({
      productId: 'prod-1',
      productSlug: 'ergorock-x35',
    });
    expect(detail.landingPage).toEqual({
      slug: 'ergorock-x35-offer',
      productId: 'prod-1',
    });
  });

  it('reads nothing extra from the catalogue for an order without items or landing page', async () => {
    const { service, prisma } = detailHarness({ ...order(null), items: [] });

    const detail = (await service.get('order-1')) as unknown as {
      items: unknown[];
      landingPage: unknown;
    };

    expect(prisma.product.findMany).not.toHaveBeenCalled();
    expect(prisma.productLandingPage.findUnique).not.toHaveBeenCalled();
    expect(detail.items).toEqual([]);
    expect(detail.landingPage).toBeNull();
  });
});
