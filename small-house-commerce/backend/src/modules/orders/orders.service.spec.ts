import { Prisma } from '../../generated/prisma/client.js';
import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { InventoryService } from '../inventory/inventory.service.js';
import { checkoutSchema, shipOrderSchema } from './dto/order.dto.js';
import { idempotencyFingerprint } from './order-idempotency.js';
import { buildBundleSnapshot } from './order-item-snapshot.js';
import { OrdersService } from './orders.service.js';
import type { JtServiceAreaDictionary } from '../jt-cargo/jt-service-area.js';
import { buildJtServiceAreaDictionary } from '../jt-cargo/jt-service-area.js';

// Valid v4 UUIDs: zod 4 enforces version/variant, and skuId/landingPageId pass
// through z.string().uuid() at the DTO boundary.
const SKU_ID = '00000000-0000-4000-8000-0000000000a1';
const LP_ID = '11111111-1111-4111-a111-111111111111';

function skuRecord() {
  return {
    id: SKU_ID,
    skuCode: 'CHAIR-1',
    status: 'ACTIVE',
    price: new Prisma.Decimal('199'),
    landedCost: new Prisma.Decimal('100'),
    // The real sku include always returns the Bundle bindings (empty for an
    // ordinary SKU); the fixture mirrors that shape.
    isBundle: false,
    bundleComponents: [],
    variant: {
      id: '00000000-0000-4000-8000-0000000000b1',
      name: 'Single',
      productId: '00000000-0000-4000-8000-0000000000c1',
      product: {
        id: '00000000-0000-4000-8000-0000000000c1',
        name: 'Chair',
        status: 'ACTIVE',
      },
    },
  };
}

function checkoutOverrides(overrides: Record<string, unknown> = {}) {
  return checkoutSchema.parse({
    customer: {
      name: 'Jane',
      phone: '09171234567',
      province: 'Metro Manila',
      city: 'Manila',
      streetAddress: '1 Main St',
    },
    items: [{ skuId: SKU_ID, quantity: 1 }],
    attribution: { sourceType: 'ORGANIC' },
    ...overrides,
  });
}

function createHarness(options: {
  skus?: Record<string, unknown>;
  metaCapi?: { enqueuePurchase: (...args: unknown[]) => Promise<boolean> };
  qianyi?: { enqueue: (...args: unknown[]) => Promise<unknown> };
  paymentMethods?: {
    listEffectiveMethods: (...args: unknown[]) => Promise<unknown>;
    gatewayConfig: (...args: unknown[]) => unknown;
  };
  jtCost?: {
    enqueueInitial: (...args: unknown[]) => Promise<unknown>;
    enqueueFulfillment: (...args: unknown[]) => Promise<unknown>;
  };
  jtServiceArea?: {
    getDictionary: (...args: unknown[]) => Promise<JtServiceAreaDictionary | null>;
  };
  jtExpressWaybill?: {
    createForOrder: (...args: unknown[]) => Promise<{
      txlogisticid: string;
      mailno: string;
      sortingcode: string | null;
      sortingNo: string | null;
    }>;
  };
  jtCargoWaybill?: {
    createForOrder: (...args: unknown[]) => Promise<{
      txlogisticid: string;
      mailno: string;
      sortingcode: string | null;
      sortingNo: string | null;
    }>;
  };
} = {}) {
  const skus = options.skus ?? { [SKU_ID]: skuRecord() };
  const tx: Record<string, any> = {
    $queryRaw: vi.fn(async (query: TemplateStringsArray) => query.join('').includes("nextval('order_number_seq')") ? [{ nextval: 1n }] : []),
    $executeRaw: vi.fn(async () => 0),
    customer: { upsert: vi.fn(async () => ({ id: 'cust-1' })) },
    order: {
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: 'order-1',
        // Prisma returns the persisted Decimal(10,2) scalar on create.
        grandTotal: args.data.grandTotal,
      })),
      findUnique: vi.fn(),
      update: vi.fn(async (_args: { where: Record<string, unknown>; data: Record<string, unknown> }) => ({
        id: 'order-1',
        ...(_args?.data ?? {}),
      })),
    },
    orderStatusHistory: { create: vi.fn(async () => ({})) },
    orderHandoverEvent: { findMany: vi.fn(async () => []) },
    returnAcceptanceItem: { findMany: vi.fn(async () => []) },
    customerRiskLog: { create: vi.fn(async () => ({})) },
    customerNote: { create: vi.fn(async () => ({})) },
    orderItem: {
      findMany: vi.fn(async () => []),
      delete: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    },
    orderShippingAddress: {
      update: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
    },
    orderMergeRecord: { create: vi.fn(async () => ({})) },
    inventoryReservation: { updateMany: vi.fn(async () => ({ count: 1 })) },
    shipment: { create: vi.fn(async () => ({ id: 'ship-1' })) },
    orderNote: { create: vi.fn(async () => ({})) },
    sku: { findMany: vi.fn(async () => []), findUnique: vi.fn() },
  };
  const prisma = {
    customer: { upsert: vi.fn(async () => ({ id: 'cust-1' })) },
    sku: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => skus[where.id] ?? null) },
    order: {
      findUnique: vi.fn(),
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      // Post-commit review flags and other follow-ups run on the plain client.
      update: vi.fn(async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => ({
        id: 'order-1',
        ...(args?.data ?? {}),
      })),
    },
    $queryRaw: vi.fn(async () => [{ nextval: 1n }]),
    shipment: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
  };
  tx.order.findUnique.mockImplementation((args: { where: { id: string } }) => prisma.order.findUnique(args));
  tx.sku.findUnique.mockImplementation((args: { where: { id: string } }) => prisma.sku.findUnique(args));
  const inventory = {
    availableBySku: vi.fn(async () => new Map([[SKU_ID, 5]])),
    defaultWarehouse: vi.fn(async () => ({ id: 'wh-1' })),
    reserveWithin: vi.fn<InventoryService['reserveWithin']>(async () => undefined),
    reserveConditionalWithin: vi.fn<InventoryService['reserveConditionalWithin']>(async () => undefined),
    releaseForOrder: vi.fn<InventoryService['releaseForOrder']>(async () => []),
    consumeForOrder: vi.fn<InventoryService['consumeForOrder']>(async () => undefined),
  };
  const customerRisk = {
    classifyForNewOrder: vi.fn(async () => ({
      classification: 'NEW',
      reason: 'No prior orders',
      previousOrderId: null,
    })),
    markDuplicates: vi.fn(async () => {}),
    logRisk: vi.fn(async () => {}),
  };
  const promotions = {
    resolveForCheckout: vi.fn(async () => null),
  };
  const backInStock = {
    deliverClaims: vi.fn(async () => undefined),
  };
  const metaCapi = options.metaCapi ?? { enqueuePurchase: vi.fn(async () => true) };
  const qianyi = options.qianyi ?? {
    enqueue: vi.fn(async () => undefined),
    cancelWithin: vi.fn(async () => undefined),
    closeForDeleteWithin: vi.fn(async () => undefined),
  };
  const paymentMethods = options.paymentMethods ?? {
    listEffectiveMethods: vi.fn(async () => ({ codEnabled: true, methods: [] })),
    gatewayConfig: vi.fn(() => null),
  };
  const service = new OrdersService(
    prisma as never,
    inventory as unknown as InventoryService,
    customerRisk as never,
    { resolve: vi.fn(async () => null) } as never,
    promotions as never,
    backInStock as never,
    metaCapi as never,
    qianyi as never,
    paymentMethods as never,
    options.jtCost as never,
    options.jtServiceArea as never,
    options.jtExpressWaybill as never,
    options.jtCargoWaybill as never,
  );
  return {
    service,
    prisma,
    tx,
    inventory,
    customerRisk,
    promotions,
    backInStock,
    metaCapi,
    qianyi,
    paymentMethods,
  };
}

describe('OrdersService.checkout attribution', () => {
  it('ignores an uncredentialed client landingPageId', async () => {
    const { service, tx } = createHarness();
    await service.checkout(checkoutOverrides({ attribution: { landingPageId: LP_ID } }));
    const data = tx.order.create.mock.calls[0]![0].data as {
      attribution: { create: Record<string, unknown> };
    };
    expect(data.attribution.create.landingPageId).toBeNull();
  });

  it('persists null landingPageId when attribution omits it', async () => {
    const { service, tx } = createHarness();
    // attribution itself is required (sourceType defaults to ORGANIC);
    // only landingPageId is absent here.
    await service.checkout(checkoutOverrides({ attribution: {} }));
    const data = tx.order.create.mock.calls[0]![0].data as {
      attribution: { create: Record<string, unknown> };
    };
    expect(data.attribution.create.landingPageId).toBeNull();
  });

  it('rejects a non-uuid landingPageId at the DTO boundary', () => {
    // safeParse the raw object: parse() output would already be validated.
    const result = checkoutSchema.safeParse({
      customer: {
        name: 'Jane',
        phone: '09171234567',
        province: 'Metro Manila',
        city: 'Manila',
        streetAddress: '1 Main St',
      },
      items: [{ skuId: SKU_ID, quantity: 1 }],
      attribution: { landingPageId: 'not-a-uuid' },
    });
    expect(result.success).toBe(false);
  });
});

describe('OrdersService.lookup', () => {
  // Every failure path must resolve to this EXACT string so the response can
  // never reveal whether the order number exists (spec §3.1).
  const NOT_FOUND_MESSAGE = 'Order not found. Check your order number or mobile number.';

  function orderRecord(overrides: {
    customerPhone?: string | null;
    snapshotPhone?: string | null;
  } = {}) {
    const { customerPhone = '+639171234567', snapshotPhone = null } = overrides;
    return {
      id: 'order-1',
      orderNumber: 'PH1001',
      customer: customerPhone === null ? null : { normalizedPhone: customerPhone },
      shippingAddress: snapshotPhone === null ? null : { phone: snapshotPhone },
      items: [],
    };
  }

  it('throws the uniform 404 when the order number does not exist', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(null);

    const err = await service.lookup('PH9999', '09171234567').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as Error).message).toBe(NOT_FOUND_MESSAGE);
  });

  it('throws the uniform 404 when the phone does not match the customer', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      orderRecord({ customerPhone: '+639171234567' }),
    );

    const err = await service
      .lookup('PH1001', '09170000000')
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as Error).message).toBe(NOT_FOUND_MESSAGE);
  });

  it('throws the uniform 404 when the submitted phone is unparseable', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      orderRecord({ customerPhone: '+639171234567' }),
    );

    const err = await service.lookup('PH1001', 'abc').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as Error).message).toBe(NOT_FOUND_MESSAGE);
  });

  it('returns the order when the phone matches the customer record', async () => {
    const { service, prisma } = createHarness();
    const order = orderRecord({ customerPhone: '+639171234567' });
    prisma.order.findUnique.mockResolvedValue(order);

    // The response carries the lookup facts (how it was matched and whether
    // the personal details are included) beside the order itself in 'orders'.
    await expect(service.lookup('PH1001', '09171234567')).resolves.toMatchObject({
      matchedBy: 'orderNumber',
      personalDetailsIncluded: true,
      orders: [order],
    });
  });

  it('returns the order when the phone matches the shipping-address snapshot', async () => {
    const { service, prisma } = createHarness();
    const order = orderRecord({
      customerPhone: '+639000000000',
      snapshotPhone: '09171234567',
    });
    prisma.order.findUnique.mockResolvedValue(order);

    await expect(service.lookup('PH1001', '09171234567')).resolves.toMatchObject({
      matchedBy: 'orderNumber',
      personalDetailsIncluded: true,
      orders: [order],
    });
  });
});

describe('OrdersService confirm gate (CUSTOMER_RISK_SPEC §17)', () => {
  it('rejects confirming an RPT order without a review decision', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderNumber: 'PH100001',
      orderStatus: 'NEW',
      confirmationStatus: 'UNCONFIRMED',
      customerClassification: 'RPT',
      customerId: 'cust-1',
    });
    await expect(service.confirm('order-1', 'op-1')).rejects.toThrow(
      /customer-service decision is required/,
    );
  });

  it('confirms an RPT order when a decision is provided', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderNumber: 'PH100001',
      orderStatus: 'NEW',
      confirmationStatus: 'NEEDS_REVIEW',
      customerClassification: 'RPT',
      customerId: 'cust-1',
    });
    tx.customerRiskLog = { create: vi.fn(async () => ({})) };
    tx.customerNote = { create: vi.fn(async () => ({})) };
    const out = await service.confirm('order-1', 'op-1', { decision: 'CONFIRM', note: 'Called customer' });
    expect(out.confirmationStatus).toBe('CONFIRMED');
    expect(tx.customerRiskLog.create).toHaveBeenCalled();
    expect(tx.customerNote.create).toHaveBeenCalled();
  });

  it('confirms a NORMAL order without a decision', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderNumber: 'PH100001',
      orderStatus: 'NEW',
      confirmationStatus: 'UNCONFIRMED',
      customerClassification: 'NEW',
      customerId: 'cust-1',
    });
    const out = await service.confirm('order-1', 'op-1');
    expect(out.confirmationStatus).toBe('CONFIRMED');
  });

  it('refuses to confirm an online order whose payment has not been received', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderNumber: 'PH100001',
      orderStatus: 'NEW',
      confirmationStatus: 'UNCONFIRMED',
      customerClassification: 'NEW',
      customerId: 'cust-1',
      paymentStatus: 'ONLINE_PENDING',
      payments: [{ method: 'SUNRATE' }],
    });
    await expect(service.confirm('order-1', 'op-1')).rejects.toThrow(
      /ONLINE_PAYMENT_NOT_PAID/,
    );
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('confirms an online order once its payment is paid', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderNumber: 'PH100001',
      orderStatus: 'NEW',
      confirmationStatus: 'UNCONFIRMED',
      customerClassification: 'NEW',
      customerId: 'cust-1',
      paymentStatus: 'PAID',
      payments: [{ method: 'SUNRATE' }],
      items: [{ skuId: 'sku-1', quantity: 1, bundleSnapshot: null }],
    });
    tx.inventoryReservation.findMany = vi.fn(async () => [{ skuId: 'sku-1', quantity: 1 }]);
    const out = await service.confirm('order-1', 'op-1');
    expect(out.confirmationStatus).toBe('CONFIRMED');
  });

  it('refuses to confirm a paid online order whose stock reservation is missing', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderNumber: 'PH100001',
      orderStatus: 'ABNORMAL',
      confirmationStatus: 'UNCONFIRMED',
      customerClassification: 'NEW',
      customerId: 'cust-1',
      paymentStatus: 'PAID',
      payments: [{ method: 'SUNRATE' }],
      items: [{ skuId: 'sku-1', quantity: 2, bundleSnapshot: null }],
    });
    tx.inventoryReservation.findMany = vi.fn(async () => []);
    await expect(service.confirm('order-1', 'op-1')).rejects.toThrow(
      /PAID_ORDER_STOCK_SHORTFALL/,
    );
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('refuses to confirm a paid online order whose reservation is short', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderNumber: 'PH100001',
      orderStatus: 'ABNORMAL',
      confirmationStatus: 'UNCONFIRMED',
      customerClassification: 'NEW',
      customerId: 'cust-1',
      paymentStatus: 'PAID',
      payments: [{ method: 'SUNRATE' }],
      items: [{ skuId: 'sku-1', quantity: 2, bundleSnapshot: null }],
    });
    tx.inventoryReservation.findMany = vi.fn(async () => [{ skuId: 'sku-1', quantity: 1 }]);
    await expect(service.confirm('order-1', 'op-1')).rejects.toThrow(
      /PAID_ORDER_STOCK_SHORTFALL/,
    );
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('queues an initial cost snapshot inside confirmation, not an HTTP call', async () => {
    const jtCost = {
      enqueueInitial: vi.fn(async () => ({ id: 'estimate-1' })),
      enqueueFulfillment: vi.fn(),
    };
    const { service, prisma } = createHarness({ jtCost });
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderNumber: 'PH100001',
      orderStatus: 'NEW',
      confirmationStatus: 'UNCONFIRMED',
      customerClassification: 'NEW',
      customerId: 'cust-1',
    });
    await service.confirm('order-1', 'op-1');
    expect(jtCost.enqueueInitial).toHaveBeenCalledWith(expect.anything(), 'order-1');
  });
});

describe('OrdersService.updateStatus legality', () => {
  it('rejects an illegal transition', async () => {
    const { service, tx } = createHarness();
    tx.order.findUnique.mockResolvedValue({ id: 'o1', orderStatus: 'SIGNED' });
    await expect(service.updateStatus('o1', 'CONFIRMED', undefined, 'op-1')).rejects.toThrow(
      /Invalid status transition/,
    );
  });

  it('allows NEW -> QUESTION', async () => {
    const { service, tx } = createHarness();
    tx.order.findUnique.mockResolvedValue({ id: 'o1', orderStatus: 'NEW' });
    tx.order.update = vi.fn(async () => ({ orderStatus: 'QUESTION' }));
    const out = await service.updateStatus('o1', 'QUESTION', 'need more info', 'op-1');
    expect(out.orderStatus).toBe('QUESTION');
    expect(tx.orderStatusHistory.create).toHaveBeenCalled();
  });
});

describe('OrdersService.assign', () => {
  it('assigns an order and writes history', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique.mockResolvedValue({ id: 'o1', assignedToId: null });
    tx.order.update = vi.fn(async () => ({ assignedToId: 'cs-1' }));
    await service.assign('o1', 'cs-1', 'op-1');
    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ assignedToId: 'cs-1', assignedBy: 'op-1' }),
      }),
    );
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ statusDomain: 'ASSIGNMENT' }),
      }),
    );
  });
});

describe('OrdersService.ship (§22.3, gates from workbench §6.1)', () => {
  const shipInput = {
    carrier: 'J&T',
    trackingNumber: 'JT-123',
    trackingProvider: 'JT_CARGO',
    items: [{ orderItemId: '00000000-0000-4000-8000-0000000000d1', quantity: 1 }],
  };
  const ORDER_LINE = {
    id: shipInput.items[0]!.orderItemId,
    orderId: 'order-1',
    skuId: SKU_ID,
    skuCodeSnapshot: 'CHAIR-1',
    productNameSnapshot: 'Chair',
    variantSnapshot: 'Single',
    quantity: 2,
    unitPrice: new Prisma.Decimal('199'),
    unitDiscount: new Prisma.Decimal('0'),
    unitCostSnapshot: new Prisma.Decimal('100'),
    lineTotal: new Prisma.Decimal('199'),
  };

  function confirmedOrder(overrides: Record<string, unknown> = {}) {
    return {
      id: 'order-1',
      orderStatus: 'CONFIRMED',
      confirmationStatus: 'CONFIRMED',
      customerId: 'cust-1',
      items: [ORDER_LINE],
      shipments: [],
      riskFlags: [],
      handoverCompletedAt: new Date('2026-10-23T00:00:00.000Z'),
      ...overrides,
    };
  }

  it('rejects an order that is not CONFIRMED/SHIPPING', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(confirmedOrder({ orderStatus: 'NEW' }));
    await expect(service.ship('order-1', shipInput, 'op-1')).rejects.toThrow(
      /Only confirmed orders can be shipped/,
    );
  });

  it('rejects shipping an online order whose payment has not been received', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      confirmedOrder({
        paymentStatus: 'ONLINE_PENDING',
        payments: [{ method: 'SUNRATE' }],
      }),
    );
    await expect(service.ship('order-1', shipInput, 'op-1')).rejects.toThrow(
      /ONLINE_PAYMENT_NOT_PAID/,
    );
  });

  it('rejects an order whose confirmationStatus is not CONFIRMED', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      confirmedOrder({ confirmationStatus: 'NEEDS_REVIEW' }),
    );
    await expect(service.ship('order-1', shipInput, 'op-1')).rejects.toThrow(
      /must be confirmation-confirmed/,
    );
  });

  it('rejects shipping with an unresolved RECHECK flag', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      confirmedOrder({
        riskFlags: [{ id: 'f1', flagType: 'CUSTOMER_RECHECK', resolved: false }],
      }),
    );
    await expect(service.ship('order-1', shipInput, 'op-1')).rejects.toThrow(
      /Unresolved risk flags? block shipping/,
    );
  });

  it('rejects shipping an unresolved duplicate flag', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      confirmedOrder({
        riskFlags: [{ id: 'f1', flagType: 'POSSIBLE_DUPLICATE', resolved: false }],
      }),
    );
    await expect(service.ship('order-1', shipInput, 'op-1')).rejects.toThrow(/block shipping/);
  });

  it('ignores a resolved flag', async () => {
    const { service, prisma, tx, inventory } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      confirmedOrder({
        riskFlags: [{ id: 'f1', flagType: 'CUSTOMER_RECHECK', resolved: true }],
      }),
    );
    tx.shipment = { create: vi.fn(async () => ({ id: 'ship-1' })) };
    tx.shipmentItem = { create: vi.fn(async () => ({})) };
    tx.inventoryReservation = { findMany: vi.fn(async () => []), update: vi.fn(async () => ({})) };
    tx.inventory = { update: vi.fn(async () => ({})) };
    tx.inventoryMovement = { create: vi.fn(async () => ({})) };
    tx.orderNote = { create: vi.fn(async () => ({})) };
    inventory.consumeForOrder = vi.fn(async () => {});
    await expect(service.ship('order-1', shipInput, 'op-1')).resolves.toMatchObject({
      shipmentId: 'ship-1',
    });
  });

  it('rejects shipping a confirmed order until every line has been handed over', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      confirmedOrder({ handoverCompletedAt: null }),
    );
    await expect(service.ship('order-1', shipInput, 'op-1')).rejects.toThrow(
      /handover/i,
    );
  });

  it('repairs a stale handover flag inside the shipping transaction', async () => {
    const { service, prisma, tx, inventory } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      confirmedOrder({ handoverCompletedAt: null }),
    );
    tx.orderHandoverEvent.findMany.mockResolvedValue([
      { type: 'HANDED_OVER', items: [{ orderItemId: ORDER_LINE.id, quantity: 2 }] },
    ]);
    tx.shipment = { create: vi.fn(async () => ({ id: 'ship-1' })) };
    tx.shipmentItem = { create: vi.fn(async () => ({})) };
    tx.inventoryReservation = { findMany: vi.fn(async () => []), update: vi.fn(async () => ({})) };
    tx.inventory = { update: vi.fn(async () => ({})) };
    tx.inventoryMovement = { create: vi.fn(async () => ({})) };
    tx.orderNote = { create: vi.fn(async () => ({})) };
    inventory.consumeForOrder = vi.fn(async () => {});

    await expect(service.ship('order-1', shipInput, 'op-1')).resolves.toMatchObject({
      orderStatus: 'SHIPPING',
    });
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { handoverCompletedAt: expect.any(Date) },
    });
  });

  it('rejects over-shipping a line', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(confirmedOrder());
    await expect(
      service.ship('order-1', { ...shipInput, items: [{ orderItemId: ORDER_LINE.id, quantity: 3 }] }, 'op-1'),
    ).rejects.toThrow(/only 2 remains/);
  });

  it('creates a shipment, flips to SHIPPING, consumes reservations and writes notes/history', async () => {
    const jtCost = {
      enqueueInitial: vi.fn(),
      enqueueFulfillment: vi.fn(async () => ({ id: 'estimate-1' })),
    };
    const { service, prisma, tx, inventory } = createHarness({ jtCost });
    prisma.order.findUnique.mockResolvedValue(confirmedOrder());
    prisma.$transaction = vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));
    tx.shipment = { create: vi.fn(async () => ({ id: 'ship-1' })) };
    tx.shipmentItem = {
      create: vi.fn(async () => ({})),
    };
    tx.inventoryReservation = {
      findMany: vi.fn(async () => []),
      update: vi.fn(async () => ({})),
    };
    tx.inventory = {
      update: vi.fn(async () => ({})),
    };
    tx.inventoryMovement = {
      create: vi.fn(async () => ({})),
    };
    tx.orderNote = { create: vi.fn(async () => ({})) };
    inventory.consumeForOrder = vi.fn(async () => {});

    const out = await service.ship('order-1', shipInput, 'op-1');
    expect(out.orderStatus).toBe('SHIPPING');
    expect(out.shipmentId).toBe('ship-1');
    expect(tx.shipment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          carrier: 'J&T',
          trackingNumber: 'JT-123',
          trackingProvider: 'JT_CARGO',
        }),
      }),
    );
    expect(inventory.consumeForOrder).toHaveBeenCalled();
    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { orderStatus: 'SHIPPING' } }),
    );
    expect(tx.orderStatusHistory.create).toHaveBeenCalled();
    expect(tx.orderNote.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ noteType: 'WAREHOUSE' }) }),
    );
    expect(jtCost.enqueueFulfillment).toHaveBeenCalledWith(tx, 'ship-1');
  });

  it('creates a J&T Express waybill automatically when the tracking number is blank', async () => {
    const jtExpressWaybill = {
      createForOrder: vi.fn(async () => ({
        txlogisticid: 'PH100001-1',
        mailno: 'JT000000000001',
        sortingcode: '622-720001',
        sortingNo: 'A130',
      })),
    };
    const { service, prisma, tx, inventory } = createHarness({ jtExpressWaybill });
    prisma.order.findUnique.mockResolvedValue(confirmedOrder());
    tx.shipment = { create: vi.fn(async () => ({ id: 'ship-1' })) };
    tx.inventoryReservation = {
      findMany: vi.fn(async () => []),
      update: vi.fn(async () => ({})),
    };
    tx.inventory = { update: vi.fn(async () => ({})) };
    tx.inventoryMovement = { create: vi.fn(async () => ({})) };
    inventory.consumeForOrder = vi.fn(async () => {});

    const input = shipOrderSchema.parse({
      carrier: 'J&T Express',
      trackingProvider: 'JT_EXPRESS',
      items: shipInput.items,
    });
    await expect(service.ship('order-1', input, 'op-1')).resolves.toMatchObject({
      shipmentId: 'ship-1',
    });
    expect(jtExpressWaybill.createForOrder).toHaveBeenCalledWith('order-1', shipInput.items);
    expect(tx.shipment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          carrier: 'J&T Express',
          trackingNumber: 'JT000000000001',
          trackingProvider: 'JT_EXPRESS',
          carrierOrderNumber: 'PH100001-1',
          sortingCode: '622-720001',
          sortingNo: 'A130',
        }),
      }),
    );
  });

  it('creates a J&T Cargo waybill automatically when the tracking number is blank', async () => {
    const jtCargoWaybill = {
      createForOrder: vi.fn(async () => ({
        txlogisticid: 'PH100001-1',
        mailno: '200000187863',
        sortingcode: 'TST-TST001A',
        sortingNo: null,
      })),
    };
    const { service, prisma, tx, inventory } = createHarness({ jtCargoWaybill });
    prisma.order.findUnique.mockResolvedValue(confirmedOrder());
    tx.shipment = { create: vi.fn(async () => ({ id: 'ship-1' })) };
    tx.inventoryReservation = {
      findMany: vi.fn(async () => []),
      update: vi.fn(async () => ({})),
    };
    tx.inventory = { update: vi.fn(async () => ({})) };
    tx.inventoryMovement = { create: vi.fn(async () => ({})) };
    inventory.consumeForOrder = vi.fn(async () => {});

    const input = shipOrderSchema.parse({
      carrier: 'J&T Cargo',
      trackingProvider: 'JT_CARGO',
      items: shipInput.items,
    });
    await expect(service.ship('order-1', input, 'op-1')).resolves.toMatchObject({
      shipmentId: 'ship-1',
    });
    expect(jtCargoWaybill.createForOrder).toHaveBeenCalledWith('order-1', shipInput.items);
    expect(tx.shipment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          carrier: 'J&T Cargo',
          trackingNumber: '200000187863',
          trackingProvider: 'JT_CARGO',
          carrierOrderNumber: 'PH100001-1',
          sortingCode: 'TST-TST001A',
          sortingNo: null,
        }),
      }),
    );
  });

  it('does not infer the manual tracking provider from J&T carrier text', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique.mockResolvedValue(confirmedOrder());
    const input = shipOrderSchema.parse({ carrier: 'J&T', trackingNumber: 'JT-123', items: shipInput.items });

    await service.ship('order-1', input, 'op-1');

    expect(tx.shipment.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ carrier: 'J&T', trackingNumber: 'JT-123', trackingProvider: null, createdBy: 'op-1' }),
    }));
  });

  it('rejects an unknown tracking provider at the ship DTO boundary', () => {
    const parsed = shipOrderSchema.safeParse({ ...shipInput, trackingProvider: 'UNKNOWN_PROVIDER' });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: ['trackingProvider'] }),
      ]));
    }
  });

  it.each(['JT_CARGO', null, undefined])('accepts trackingProvider=%s at the ship DTO boundary', (trackingProvider) => {
    expect(shipOrderSchema.parse({ ...shipInput, trackingProvider }).trackingProvider).toBe(trackingProvider);
  });

  it('keeps the order SHIPPING when a second partial shipment is added', async () => {
    const { service, prisma, tx, inventory } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      confirmedOrder({
        orderStatus: 'SHIPPING',
        items: [ORDER_LINE, { ...ORDER_LINE, id: '00000000-0000-4000-8000-0000000000e1' }],
        shipments: [
          {
            id: 'ship-1',
            items: [{ item: { orderItemId: ORDER_LINE.id, quantity: 1 } }],
          },
        ],
      }),
    );
    tx.shipment = { create: vi.fn(async () => ({ id: 'ship-2' })) };
    tx.shipmentItem = { create: vi.fn(async () => ({})) };
    tx.inventoryReservation = { findMany: vi.fn(async () => []), update: vi.fn(async () => ({})) };
    tx.inventory = { update: vi.fn(async () => ({})) };
    tx.inventoryMovement = { create: vi.fn(async () => ({})) };
    tx.orderNote = { create: vi.fn(async () => ({})) };
    inventory.consumeForOrder = vi.fn(async () => {});

    const out = await service.ship('order-1', shipInput, 'op-1');
    expect(out.orderStatus).toBe('SHIPPING'); // stays SHIPPING, not flipped again
    expect(tx.orderStatusHistory.create).not.toHaveBeenCalled();
  });
});

describe('OrdersService order-item option snapshots (Task 17)', () => {
  // Stable graph identities for a Size(0)/Color(1) product graph.
  const COLOR_OPTION_ID = '10000000-0000-4000-8000-0000000000c1';
  const RED_VALUE_ID = '20000000-0000-4000-8000-0000000000c1';
  const SIZE_OPTION_ID = '30000000-0000-4000-8000-0000000000c1';
  const LARGE_VALUE_ID = '40000000-0000-4000-8000-0000000000c1';

  /** SKU of a variant fully materialized into the typed option graph. */
  function skuWithOptionsRecord() {
    const base = skuRecord();
    return {
      ...base,
      variant: {
        ...base.variant,
        name: 'Red / Large',
        // Deliberately out of positional order (color pos 1 before size pos 0).
        optionValues: [
          {
            optionId: COLOR_OPTION_ID,
            optionValueId: RED_VALUE_ID,
            option: { id: COLOR_OPTION_ID, name: 'Color', position: 1 },
            optionValue: { id: RED_VALUE_ID, label: 'Red' },
          },
          {
            optionId: SIZE_OPTION_ID,
            optionValueId: LARGE_VALUE_ID,
            option: { id: SIZE_OPTION_ID, name: 'Size', position: 0 },
            optionValue: { id: LARGE_VALUE_ID, label: 'Large' },
          },
        ],
      },
    };
  }

  function orderDetailRow() {
    return {
      id: 'order-1',
      customer: { notes: [], riskLogs: [] },
      statusHistory: [],
      notes: [],
    };
  }

  it('storefront/admin checkout snapshots options sorted by position with stable ids', async () => {
    // The checkout request is SKU-only ({skuId, quantity}) — both the guest
    // storefront controller and the admin manual-entry controller route here,
    // and the structured snapshot is derived from the SKU's variant graph.
    const { service, prisma, tx } = createHarness();
    prisma.sku.findUnique.mockResolvedValue(skuWithOptionsRecord());

    await service.checkout(
      checkoutOverrides({
        attribution: {},
        items: [{ skuId: SKU_ID, quantity: 2 }],
      }),
    );

    const item = tx.order.create.mock.calls[0]![0].data.items.create[0] as Record<string, unknown>;
    expect(item.optionSnapshot).toEqual({
      version: 1,
      options: [
        { optionId: SIZE_OPTION_ID, optionValueId: LARGE_VALUE_ID, label: 'Size', value: 'Large' },
        { optionId: COLOR_OPTION_ID, optionValueId: RED_VALUE_ID, label: 'Color', value: 'Red' },
      ],
    });
    // The legacy variant text stays populated as the historical fallback.
    expect(item.variantSnapshot).toBe('Red / Large');
  });

  it('checkout of a legacy variant writes the variant text and leaves optionSnapshot null', async () => {
    // skuRecord() predates the typed graph (no optionValues): the column must
    // stay DB NULL (key omitted) rather than a rebuilt empty snapshot.
    const { service, prisma, tx } = createHarness();
    prisma.sku.findUnique.mockResolvedValue(skuRecord());

    await service.checkout(checkoutOverrides({ attribution: {} }));

    const item = tx.order.create.mock.calls[0]![0].data.items.create[0] as Record<string, unknown>;
    expect(item).not.toHaveProperty('optionSnapshot');
    expect(item.variantSnapshot).toBe('Single');
  });

  it('admin edit that adds a line snapshots its options too', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique
      .mockResolvedValueOnce({
        id: 'order-1',
        orderStatus: 'NEW',
        items: [],
        discountTotal: new Prisma.Decimal('0'),
        shippingTotal: new Prisma.Decimal('0'),
      })
      .mockResolvedValueOnce(orderDetailRow());
    tx.sku.findMany.mockResolvedValue([skuWithOptionsRecord()]);

    await service.edit('order-1', { items: [{ skuId: SKU_ID, quantity: 1 }] }, 'op-1');

    const created = tx.orderItem.create.mock.calls[0]![0].data as Record<string, unknown>;
    expect(created.optionSnapshot).toEqual({
      version: 1,
      options: [
        { optionId: SIZE_OPTION_ID, optionValueId: LARGE_VALUE_ID, label: 'Size', value: 'Large' },
        { optionId: COLOR_OPTION_ID, optionValueId: RED_VALUE_ID, label: 'Color', value: 'Red' },
      ],
    });
    expect(created.variantSnapshot).toBe('Red / Large');
  });

  it('does not reserve stock when an unpaid online order is edited', async () => {
    const { service, prisma, tx, inventory } = createHarness();
    prisma.order.findUnique
      .mockResolvedValueOnce({
        id: 'order-1',
        orderStatus: 'NEW',
        paymentStatus: 'ONLINE_PENDING',
        payments: [{ method: 'SUNRATE' }],
        items: [],
        discountTotal: new Prisma.Decimal('0'),
        shippingTotal: new Prisma.Decimal('0'),
      })
      .mockResolvedValueOnce(orderDetailRow());
    tx.sku.findMany.mockResolvedValue([skuRecord()]);

    await service.edit('order-1', { items: [{ skuId: SKU_ID, quantity: 2 }] }, 'op-1');

    expect(tx.orderItem.create).toHaveBeenCalled();
    expect(inventory.reserveWithin).not.toHaveBeenCalled();
    expect(inventory.reserveConditionalWithin).not.toHaveBeenCalled();
  });

  it('quantity-only edits never rebuild the stored option snapshot', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique
      .mockResolvedValueOnce({
        id: 'order-1',
        orderStatus: 'NEW',
        items: [
          {
            id: 'line-1',
            orderId: 'order-1',
            skuId: SKU_ID,
            quantity: 1,
            unitPrice: new Prisma.Decimal('199'),
            lineTotal: new Prisma.Decimal('199'),
            optionSnapshot: { version: 1, options: [] },
          },
        ],
        discountTotal: new Prisma.Decimal('0'),
        shippingTotal: new Prisma.Decimal('0'),
      })
      .mockResolvedValueOnce(orderDetailRow());

    await service.edit('order-1', { items: [{ skuId: SKU_ID, quantity: 3 }] }, 'op-1');

    // Historical snapshots are written once at creation and never rewritten.
    const data = tx.orderItem.update.mock.calls[0]![0].data as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(['lineTotal', 'quantity']);
    expect(data.quantity).toBe(3);
  });
});

describe('OrdersService.sign (§69)', () => {
  it('rejects a shipment that does not belong to the order', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderStatus: 'SHIPPING',
      shipments: [{ id: 'ship-other', status: 'SHIPPING' }],
    });
    await expect(service.sign('order-1', 'ship-missing', 'op-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('does not sign a cancelled shipment', async () => {
    const { service, prisma, tx } = createHarness();
    tx.shipment = { update: vi.fn() };
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderStatus: 'SHIPPING',
      items: [{ id: 'line-1', quantity: 1 }],
      shipments: [
        {
          id: 'ship-1',
          status: 'CANCELLED',
          carrier: 'J&T Express',
          trackingNumber: 'JT-1',
          items: [{ orderItemId: 'line-1', quantity: 1 }],
        },
      ],
    });
    await expect(service.sign('order-1', 'ship-1', 'op-1')).rejects.toThrow(
      /cancelled/i,
    );
    expect(tx.shipment.update).not.toHaveBeenCalled();
  });

  it('signs the last shipment and flips the order to SIGNED', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderStatus: 'SHIPPING',
      items: [{ id: 'line-1', quantity: 1 }],
      shipments: [
        {
          id: 'ship-1',
          status: 'SHIPPING',
          carrier: 'J&T',
          trackingNumber: 'JT-1',
          items: [{ orderItemId: 'line-1', quantity: 1 }],
        },
      ],
    });
    tx.shipment = { update: vi.fn(async () => ({ status: 'SIGNED' })) };
    tx.shipment = {
      update: vi.fn(async () => ({ status: 'SIGNED' })),
      count: vi.fn(async () => 0),
    };
    tx.orderNote = { create: vi.fn(async () => ({})) };
    const out = await service.sign('order-1', 'ship-1', 'op-1');
    expect(out.orderStatus).toBe('SIGNED');
    expect(tx.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'SIGNED', signedAt: expect.any(Date) } }),
    );
    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { orderStatus: 'SIGNED' } }),
    );
  });

  it('keeps the order SHIPPING when another box is still out', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderStatus: 'SHIPPING',
      items: [{ id: 'line-1', quantity: 1 }],
      shipments: [
        {
          id: 'ship-1',
          status: 'SHIPPING',
          carrier: 'J&T',
          trackingNumber: 'JT-1',
          items: [{ orderItemId: 'line-1', quantity: 1 }],
        },
        {
          id: 'ship-2',
          status: 'SHIPPING',
          carrier: 'Ninja',
          trackingNumber: 'N-2',
          items: [],
        },
      ],
    });
    tx.shipment = {
      update: vi.fn(async () => ({ status: 'SIGNED' })),
      count: vi.fn(async () => 1),
    };
    tx.orderNote = { create: vi.fn(async () => ({})) };
    const out = await service.sign('order-1', 'ship-1', 'op-1');
    expect(out.orderStatus).toBe('SHIPPING');
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('keeps the order SHIPPING when a signed box does not cover the whole order', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderStatus: 'SHIPPING',
      items: [{ id: 'line-1', quantity: 2 }],
      shipments: [
        {
          id: 'ship-1',
          status: 'SHIPPING',
          carrier: 'J&T',
          trackingNumber: 'JT-1',
          items: [{ orderItemId: 'line-1', quantity: 1 }],
        },
      ],
    });
    tx.shipment = {
      update: vi.fn(async () => ({ status: 'SIGNED' })),
      count: vi.fn(async () => 0),
    };
    tx.orderNote = { create: vi.fn(async () => ({})) };
    const out = await service.sign('order-1', 'ship-1', 'op-1');
    expect(out.orderStatus).toBe('SHIPPING');
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('signs the remaining goods of a partially returned box and closes the order as PARTIALLY_RETURNED', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderStatus: 'SHIPPING',
      items: [{ id: 'line-1', quantity: 2 }],
      shipments: [
        {
          id: 'ship-1',
          status: 'SHIPPING',
          carrier: 'J&T',
          trackingNumber: 'JT-1',
          items: [{ orderItemId: 'line-1', quantity: 2 }],
        },
      ],
    });
    tx.shipment = {
      update: vi.fn(async () => ({ status: 'PARTIALLY_RETURNED' })),
      count: vi.fn(async () => 0),
    };
    tx.orderNote = { create: vi.fn(async () => ({})) };
    tx.returnAcceptanceItem = {
      findMany: vi.fn(async () => [
        { orderItemId: 'line-1', quantityGood: 1, quantityDamaged: 0 },
      ]),
    };
    const out = await service.sign('order-1', 'ship-1', 'op-1');
    expect(out.orderStatus).toBe('PARTIALLY_RETURNED');
    expect(out.shipmentStatus).toBe('PARTIALLY_RETURNED');
    expect(tx.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'PARTIALLY_RETURNED', signedAt: expect.any(Date) },
      }),
    );
    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { orderStatus: 'PARTIALLY_RETURNED' } }),
    );
  });

  it('refuses to sign a box whose goods were already fully returned', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderStatus: 'SHIPPING',
      items: [{ id: 'line-1', quantity: 2 }],
      shipments: [
        {
          id: 'ship-1',
          status: 'RETURNED',
          carrier: 'J&T',
          trackingNumber: 'JT-1',
          items: [{ orderItemId: 'line-1', quantity: 2 }],
        },
      ],
    });
    await expect(service.sign('order-1', 'ship-1', 'op-1')).rejects.toThrow(
      /already returned/,
    );
  });

  it('rejects signing an already-signed shipment', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderStatus: 'SHIPPING',
      shipments: [{ id: 'ship-1', status: 'SIGNED' }],
    });
    await expect(service.sign('order-1', 'ship-1', 'op-1')).rejects.toThrow(
      /already signed/,
    );
  });
});

const CHAIR_SKU_ID = '00000000-0000-4000-8000-0000000000d1';
const TABLE_SKU_ID = '00000000-0000-4000-8000-0000000000d2';
const BUNDLE_SKU_ID = '00000000-0000-4000-8000-0000000000d3';
const BUNDLE_VARIANT_ID = '00000000-0000-4000-8000-0000000000b2';
const BUNDLE_PRODUCT_ID = '00000000-0000-4000-8000-0000000000c2';
const ITEM_ID = '00000000-0000-4000-8000-0000000000e1';
const ITEM_KEPT_ID = '00000000-0000-4000-8000-0000000000e2';
const ITEM_MERGED_ID = '00000000-0000-4000-8000-0000000000e3';

function componentRow(
  skuId: string,
  skuCode: string,
  quantity: number,
  position: number,
  overrides: { status?: string; isBundle?: boolean; productStatus?: string } = {},
) {
  return {
    componentSkuId: skuId,
    quantity,
    position,
    componentSku: {
      skuCode,
      isBundle: overrides.isBundle ?? false,
      status: overrides.status ?? 'ACTIVE',
      variant: {
        name: `${skuCode} variant`,
        product: { name: `${skuCode} product`, status: overrides.productStatus ?? 'ACTIVE' },
      },
    },
  };
}

function bundleRecord(
  components = [componentRow(CHAIR_SKU_ID, 'CHAIR', 2, 0), componentRow(TABLE_SKU_ID, 'TABLE', 1, 1)],
) {
  return {
    id: BUNDLE_SKU_ID,
    skuCode: 'SET',
    status: 'ACTIVE',
    isBundle: true,
    price: new Prisma.Decimal('2499'),
    landedCost: null,
    variant: {
      id: BUNDLE_VARIANT_ID,
      name: 'Set',
      productId: BUNDLE_PRODUCT_ID,
      product: { id: BUNDLE_PRODUCT_ID, name: 'Set product', status: 'ACTIVE' },
    },
    bundleComponents: components,
  };
}

function ordinaryRecord(id: string, skuCode: string) {
  return {
    id,
    skuCode,
    status: 'ACTIVE',
    isBundle: false,
    price: new Prisma.Decimal('199'),
    landedCost: null,
    variant: {
      id: `${id}-variant`,
      name: 'Single',
      productId: `${id}-product`,
      product: { id: `${id}-product`, name: `${skuCode} product`, status: 'ACTIVE' },
    },
    bundleComponents: [],
  };
}

/** A stored version-1 Bundle snapshot: one CHAIR per Bundle, two per set. */
const SNAPSHOT_V1 = {
  version: 1,
  bundleSkuId: BUNDLE_SKU_ID,
  bundleSkuCode: 'SET',
  components: [{
    componentSkuId: CHAIR_SKU_ID,
    skuCode: 'CHAIR',
    productName: 'CHAIR product',
    variantName: 'CHAIR variant',
    quantity: 2,
    totalQuantity: 4,
    position: 0,
  }],
};

function orderDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: 'order-1',
    orderNumber: 'PH1',
    orderStatus: 'NEW',
    confirmationStatus: 'UNCONFIRMED',
    customerId: 'cust-1',
    createdAt: new Date('2026-10-01T00:00:00Z'),
    discountTotal: new Prisma.Decimal(0),
    shippingTotal: new Prisma.Decimal(0),
    assignedToId: null,
    assignedBy: null,
    items: [],
    shippingAddress: null,
    payments: [],
    riskFlags: [],
    shipments: [],
    reservations: [],
    statusHistory: [],
    notes: [],
    customer: { notes: [], riskLogs: [] },
    handoverCompletedAt: new Date('2026-10-23T00:00:00.000Z'),
    ...overrides,
  };
}

describe('OrdersService Bundle checkout', () => {
  it('reserves Bundle components and freezes a version-1 snapshot on the line', async () => {
    const harness = createHarness({ skus: { [BUNDLE_SKU_ID]: bundleRecord() } });
    harness.inventory.availableBySku.mockResolvedValue(
      new Map([[CHAIR_SKU_ID, 11], [TABLE_SKU_ID, 4]]),
    );

    await harness.service.checkout(checkoutOverrides({
      attribution: { sourceType: 'ORGANIC' },
      items: [{ skuId: BUNDLE_SKU_ID, quantity: 2 }],
    }));

    const data = harness.tx.order.create.mock.calls[0]![0].data;
    expect(data.items.create).toEqual([expect.objectContaining({
      skuId: BUNDLE_SKU_ID,
      quantity: 2,
      bundleSnapshot: {
        version: 1,
        bundleSkuId: BUNDLE_SKU_ID,
        bundleSkuCode: 'SET',
        components: [
          { componentSkuId: CHAIR_SKU_ID, skuCode: 'CHAIR', productName: 'CHAIR product', variantName: 'CHAIR variant', quantity: 2, totalQuantity: 4, position: 0 },
          { componentSkuId: TABLE_SKU_ID, skuCode: 'TABLE', productName: 'TABLE product', variantName: 'TABLE variant', quantity: 1, totalQuantity: 2, position: 1 },
        ],
      },
    })]);
    expect(harness.inventory.reserveConditionalWithin.mock.calls.map((call) => [call[1], call[3]])).toEqual([
      [CHAIR_SKU_ID, 4],
      [TABLE_SKU_ID, 2],
    ]);
  });

  it('refuses a Bundle whose saved definition is unusable before writing anything', async () => {
    const harness = createHarness({
      skus: { [BUNDLE_SKU_ID]: bundleRecord([componentRow(CHAIR_SKU_ID, 'CHAIR', 2, 0, { status: 'DISABLED' })]) },
    });

    await expect(harness.service.checkout(checkoutOverrides({
      attribution: { sourceType: 'ORGANIC' },
      items: [{ skuId: BUNDLE_SKU_ID, quantity: 1 }],
    })))
      .rejects.toThrow(/SET is not available for purchase/);
    expect(harness.tx.order.create).not.toHaveBeenCalled();
    expect(harness.inventory.reserveWithin).not.toHaveBeenCalled();
    expect(harness.inventory.reserveConditionalWithin).not.toHaveBeenCalled();
  });

  it('rejects the order when Bundle and ordinary lines exceed a shared component', async () => {
    const harness = createHarness({
      skus: { [BUNDLE_SKU_ID]: bundleRecord(), [CHAIR_SKU_ID]: ordinaryRecord(CHAIR_SKU_ID, 'CHAIR') },
    });
    harness.inventory.availableBySku.mockResolvedValue(
      new Map([[CHAIR_SKU_ID, 11], [TABLE_SKU_ID, 4]]),
    );

    await expect(harness.service.checkout(checkoutOverrides({
      attribution: { sourceType: 'ORGANIC' },
      items: [
        { skuId: BUNDLE_SKU_ID, quantity: 2 },
        { skuId: CHAIR_SKU_ID, quantity: 8 },
      ],
    }))).rejects.toThrow(/Insufficient stock for SET/);
    expect(harness.tx.order.create).not.toHaveBeenCalled();
    expect(harness.inventory.reserveWithin).not.toHaveBeenCalled();
    expect(harness.inventory.reserveConditionalWithin).not.toHaveBeenCalled();
  });
});

describe('OrdersService Bundle edit, merge and ship', () => {
  it('reserves a newly added Bundle line from the current definition', async () => {
    const harness = createHarness({ skus: { [BUNDLE_SKU_ID]: bundleRecord() } });
    harness.prisma.order.findUnique.mockResolvedValue(orderDetail());
    harness.tx.sku.findMany.mockResolvedValue([bundleRecord()]);
    harness.tx.orderItem.findMany.mockResolvedValue([]);

    await harness.service.edit('order-1', { items: [{ skuId: BUNDLE_SKU_ID, quantity: 2 }] }, 'op-1');

    expect(harness.tx.orderItem.create.mock.calls[0]![0].data).toMatchObject({
      skuId: BUNDLE_SKU_ID,
      quantity: 2,
      bundleSnapshot: expect.objectContaining({ version: 1 }),
    });
    expect(harness.inventory.reserveConditionalWithin.mock.calls.map((call) => [call[1], call[3]])).toEqual([
      [CHAIR_SKU_ID, 4],
      [TABLE_SKU_ID, 2],
    ]);
  });

  it('follows the saved snapshot when an existing Bundle line grows after a definition change', async () => {
    const harness = createHarness({ skus: {} });
    harness.prisma.order.findUnique.mockResolvedValue(orderDetail({
      items: [{
        id: ITEM_ID, skuId: BUNDLE_SKU_ID, quantity: 2,
        unitPrice: new Prisma.Decimal('2499'), bundleSnapshot: SNAPSHOT_V1,
      }],
    }));
    // The current definition now needs five chairs per set; the stored
    // snapshot still owes two, so only the delta follows it.
    harness.tx.sku.findMany.mockResolvedValue([bundleRecord([componentRow(CHAIR_SKU_ID, 'CHAIR', 5, 0)])]);
    harness.tx.orderItem.findMany.mockResolvedValue([
      { id: ITEM_ID, unitPrice: new Prisma.Decimal('2499'), quantity: 3 },
    ]);

    await harness.service.edit('order-1', { items: [{ skuId: BUNDLE_SKU_ID, quantity: 3 }] }, 'op-1');

    expect(harness.inventory.reserveConditionalWithin.mock.calls.map((call) => [call[1], call[3]])).toEqual([[CHAIR_SKU_ID, 2]]);
  });

  it('follows the stored snapshot when an existing Bundle line shrinks', async () => {
    const harness = createHarness({ skus: {} });
    harness.prisma.order.findUnique.mockResolvedValue(orderDetail({
      items: [{
        id: ITEM_ID, skuId: BUNDLE_SKU_ID, quantity: 3,
        unitPrice: new Prisma.Decimal('2499'), bundleSnapshot: { ...SNAPSHOT_V1, components: [{ ...SNAPSHOT_V1.components[0]!, totalQuantity: 6 }] },
      }],
    }));
    harness.tx.sku.findMany.mockResolvedValue([bundleRecord([componentRow(CHAIR_SKU_ID, 'CHAIR', 5, 0)])]);
    harness.tx.orderItem.findMany.mockResolvedValue([
      { id: ITEM_ID, unitPrice: new Prisma.Decimal('2499'), quantity: 1 },
    ]);

    await harness.service.edit('order-1', { items: [{ skuId: BUNDLE_SKU_ID, quantity: 1 }] }, 'op-1');

    expect(harness.inventory.releaseForOrder).toHaveBeenCalledWith(harness.tx, 'order-1');
    // Two chairs per set from the snapshot, not five from the new definition.
    expect(harness.inventory.reserveConditionalWithin.mock.calls.map((call) => [call[1], call[3]])).toEqual([
      [CHAIR_SKU_ID, 2],
    ]);
  });

  it('releases the components when a Bundle line is removed', async () => {
    const harness = createHarness({ skus: {} });
    harness.tx.sku.findMany.mockResolvedValue([bundleRecord()]);
    harness.prisma.order.findUnique.mockResolvedValue(orderDetail({
      items: [{
        id: ITEM_ID, skuId: BUNDLE_SKU_ID, quantity: 2,
        unitPrice: new Prisma.Decimal('2499'), bundleSnapshot: SNAPSHOT_V1,
      }],
    }));
    harness.tx.orderItem.findMany.mockResolvedValue([]);

    await harness.service.edit('order-1', { items: [] }, 'op-1');

    expect(harness.tx.orderItem.delete).toHaveBeenCalledWith({ where: { id: ITEM_ID } });
    expect(harness.inventory.releaseForOrder).toHaveBeenCalledWith(harness.tx, 'order-1');
  });

  it('refuses to add a Bundle line whose current definition is unusable', async () => {    const harness = createHarness({ skus: {} });
    harness.prisma.order.findUnique.mockResolvedValue(orderDetail());
    harness.tx.sku.findMany.mockResolvedValue([
      bundleRecord([componentRow(CHAIR_SKU_ID, 'CHAIR', 0, 0)]),
    ]);

    await expect(harness.service.edit('order-1', { items: [{ skuId: BUNDLE_SKU_ID, quantity: 1 }] }, 'op-1'))
      .rejects.toThrow(/Bundle SET is not available for purchase/);
    expect(harness.tx.orderItem.create).not.toHaveBeenCalled();
    expect(harness.inventory.reserveWithin).not.toHaveBeenCalled();
    expect(harness.inventory.reserveConditionalWithin).not.toHaveBeenCalled();
  });

  it('refuses to resize a Bundle line whose stored snapshot is unreadable', async () => {
    const harness = createHarness({ skus: {} });
    harness.prisma.order.findUnique.mockResolvedValue(orderDetail({
      items: [{
        id: ITEM_ID, skuId: BUNDLE_SKU_ID, quantity: 2,
        unitPrice: new Prisma.Decimal('2499'), bundleSnapshot: { version: 9 },
      }],
    }));
    harness.tx.sku.findMany.mockResolvedValue([bundleRecord()]);

    await expect(harness.service.edit('order-1', { items: [{ skuId: BUNDLE_SKU_ID, quantity: 3 }] }, 'op-1'))
      .rejects.toThrow(/snapshot is unreadable/);
    expect(harness.inventory.reserveWithin).not.toHaveBeenCalled();
    expect(harness.inventory.reserveConditionalWithin).not.toHaveBeenCalled();
  });

  it('keeps two Bundle lines with different snapshots apart when merging', async () => {
    const harness = createHarness({ skus: {} });
    harness.tx.sku.findMany.mockResolvedValue([bundleRecord()]);
    const primary = orderDetail({
      createdAt: new Date('2026-10-01T00:00:00Z'),
      shippingAddress: { phone: '09171234567', streetAddress: '1 Main St', province: 'Metro Manila', city: 'Manila' },
      items: [{ id: ITEM_KEPT_ID, skuId: BUNDLE_SKU_ID, unitPrice: new Prisma.Decimal('2499'), quantity: 1, lineTotal: new Prisma.Decimal('2499'), bundleSnapshot: { ...SNAPSHOT_V1, components: [{ ...SNAPSHOT_V1.components[0]!, totalQuantity: 2 }] } }],
    });
    const merged = orderDetail({
      id: 'order-2', orderNumber: 'PH2',
      createdAt: new Date('2026-10-02T00:00:00Z'),
      shippingAddress: { phone: '09171234567', streetAddress: '1 Main St', province: 'Metro Manila', city: 'Manila' },
      items: [{
        id: ITEM_MERGED_ID, skuId: BUNDLE_SKU_ID, unitPrice: new Prisma.Decimal('2499'), quantity: 1, lineTotal: new Prisma.Decimal('2499'),
        bundleSnapshot: { ...SNAPSHOT_V1, components: [{ ...SNAPSHOT_V1.components[0]!, quantity: 3, totalQuantity: 3 }] },
      }],
    });
    harness.prisma.order.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
      where.id === 'order-1' ? primary : merged);

    await harness.service.merge({ primaryOrderId: 'order-1', mergedOrderId: 'order-2' }, 'op-1');

    expect(harness.tx.orderItem.update).toHaveBeenCalledWith({ where: { id: ITEM_MERGED_ID }, data: { orderId: 'order-1' } });
    expect(harness.tx.orderItem.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ quantity: 2 }) }),
    );
  });

  it('collapses two Bundle lines that share one definition and restates the line totals', async () => {
    const harness = createHarness({ skus: {} });
    harness.tx.sku.findMany.mockResolvedValue([bundleRecord()]);
    const sharedSnapshot = buildBundleSnapshot({
      skuId: BUNDLE_SKU_ID,
      skuCode: 'SET',
      quantity: 1,
      components: [componentRow(CHAIR_SKU_ID, 'CHAIR', 2, 0)],
    });
    const address = { phone: '09171234567', streetAddress: '1 Main St', province: 'Metro Manila', city: 'Manila' };
    const primary = orderDetail({
      createdAt: new Date('2026-10-01T00:00:00Z'),
      shippingAddress: address,
      items: [{ id: ITEM_KEPT_ID, skuId: BUNDLE_SKU_ID, unitPrice: new Prisma.Decimal('2499'), quantity: 1, lineTotal: new Prisma.Decimal('2499'), bundleSnapshot: sharedSnapshot }],
    });
    const merged = orderDetail({
      id: 'order-2', orderNumber: 'PH2',
      createdAt: new Date('2026-10-02T00:00:00Z'),
      shippingAddress: address,
      items: [{ id: ITEM_MERGED_ID, skuId: BUNDLE_SKU_ID, unitPrice: new Prisma.Decimal('2499'), quantity: 2, lineTotal: new Prisma.Decimal('4998'), bundleSnapshot: { ...sharedSnapshot, components: [{ ...sharedSnapshot.components[0]!, totalQuantity: 4 }] } }],
    });
    harness.prisma.order.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
      where.id === 'order-1' ? primary : merged);

    await harness.service.merge({ primaryOrderId: 'order-1', mergedOrderId: 'order-2' }, 'op-1');

    expect(harness.tx.orderItem.update).toHaveBeenCalledWith({
      where: { id: ITEM_KEPT_ID },
      data: {
        quantity: 3,
        lineTotal: new Prisma.Decimal('7497'),
        bundleSnapshot: expect.objectContaining({
          components: [expect.objectContaining({ componentSkuId: CHAIR_SKU_ID, quantity: 2, totalQuantity: 6 })],
        }),
      },
    });
  });

  it('consumes the snapshot components when a Bundle line ships', async () => {
    const harness = createHarness({ skus: {} });
    harness.tx.sku.findMany.mockResolvedValue([bundleRecord()]);
    harness.prisma.order.findUnique.mockResolvedValue(orderDetail({
      orderStatus: 'CONFIRMED',
      confirmationStatus: 'CONFIRMED',
      items: [{ id: ITEM_ID, skuId: BUNDLE_SKU_ID, skuCodeSnapshot: 'SET', quantity: 2, bundleSnapshot: SNAPSHOT_V1 }],
    }));

    await harness.service.ship('order-1', { carrier: 'LBC', items: [{ orderItemId: ITEM_ID, quantity: 1 }] }, 'op-1');

    expect(Array.from(harness.inventory.consumeForOrder.mock.calls[0]![2] as Map<string, number>))
      .toEqual([[CHAIR_SKU_ID, 2]]);
  });

  it('refuses to consume inventory for an unreadable Bundle snapshot', async () => {
    const harness = createHarness({ skus: {} });
    harness.prisma.order.findUnique.mockResolvedValue(orderDetail({
      orderStatus: 'CONFIRMED',
      confirmationStatus: 'CONFIRMED',
      items: [{ id: ITEM_ID, skuId: BUNDLE_SKU_ID, skuCodeSnapshot: 'SET', quantity: 1, bundleSnapshot: { version: 9 } }],
    }));

    await expect(harness.service.ship('order-1', { carrier: 'LBC', items: [{ orderItemId: ITEM_ID, quantity: 1 }] }, 'op-1'))
      .rejects.toThrow(/snapshot is unreadable/);
    expect(harness.inventory.consumeForOrder).not.toHaveBeenCalled();
  });
});

describe('OrdersService.checkout idempotency', () => {
  const KEY = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
  const REQUEST_META = {
    eventSourceUrl: 'https://luwag.shop/checkout/confirm',
    clientIp: '203.0.113.10',
    clientUserAgent: 'vitest',
  };

  function existingOrder(
    input: ReturnType<typeof checkoutOverrides>,
    overrides: Record<string, unknown> = {},
  ) {
    return {
      orderNumber: 'PH1001',
      orderStatus: 'NEW',
      confirmationStatus: 'UNCONFIRMED',
      customerClassification: 'NEW',
      grandTotal: new Prisma.Decimal('250'),
      idempotencyHash: idempotencyFingerprint(input),
      ...overrides,
    };
  }

  it('replays the original order for the same key and content without side effects', async () => {
    const harness = createHarness();
    const input = checkoutOverrides({ idempotencyKey: KEY });
    harness.prisma.order.findUnique.mockResolvedValueOnce(existingOrder(input));

    const result = await harness.service.checkout(input, REQUEST_META);

    expect(result).toEqual({
      orderNumber: 'PH1001',
      orderStatus: 'NEW',
      confirmationStatus: 'UNCONFIRMED',
      riskType: null,
      requiresReview: false,
      grandTotal: 250,
    });
    // A replay exposes the order status and its original grand total, never
    // customer, items or address. The fixture's 250 deliberately differs from
    // the current SKU price (199): the replay must not recompute the cart.
    expect(Object.keys(result).sort()).toEqual([
      'confirmationStatus',
      'grandTotal',
      'orderNumber',
      'orderStatus',
      'requiresReview',
      'riskType',
    ]);
    expect(harness.prisma.$transaction).not.toHaveBeenCalled();
    expect(harness.tx.customer.upsert).not.toHaveBeenCalled();
    expect(harness.inventory.reserveWithin).not.toHaveBeenCalled();
    expect(harness.metaCapi.enqueuePurchase).not.toHaveBeenCalled();
  });

  it('records the replay and precheck timing on the trace (W02)', async () => {
    const harness = createHarness();
    const input = checkoutOverrides({ idempotencyKey: KEY });
    harness.prisma.order.findUnique.mockResolvedValueOnce(existingOrder(input));
    const trace = { phaseMs: {} as Record<string, number>, replayed: false };

    await harness.service.checkout(input, REQUEST_META, undefined, trace);

    expect(trace.replayed).toBe(true);
    expect(trace.phaseMs.precheck).toEqual(expect.any(Number));
    expect(trace.phaseMs.total).toEqual(expect.any(Number));
  });

  it('records per-stage timings for a committed order without changing the response (W02)', async () => {
    const harness = createHarness();
    const trace = { phaseMs: {} as Record<string, number>, replayed: false };

    const result = await harness.service.checkout(
      checkoutOverrides({ attribution: {} }),
      REQUEST_META,
      undefined,
      trace,
    );

    expect(trace.replayed).toBe(false);
    for (const stage of ['transaction', 'postCommit', 'metaEnqueue', 'total']) {
      expect(trace.phaseMs[stage]).toEqual(expect.any(Number));
    }
    expect(Object.keys(result).sort()).toEqual([
      'confirmationStatus',
      'grandTotal',
      'orderNumber',
      'orderStatus',
      'requiresReview',
      'riskType',
    ]);
  });

  it('returns the same authoritative grand total it sends to the Purchase outbox', async () => {
    const harness = createHarness();
    const result = await harness.service.checkout(checkoutOverrides(), REQUEST_META);

    // SKU price 199 × quantity 1; no discount or shipping.
    expect(result.grandTotal).toBe(199);
    expect(harness.metaCapi.enqueuePurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        orderNumber: 'PH1',
        value: 199,
      }),
    );
  });

  it('rejects the same key when the order content changed', async () => {
    const harness = createHarness();
    const input = checkoutOverrides({ idempotencyKey: KEY });
    harness.prisma.order.findUnique.mockResolvedValueOnce(
      existingOrder(input, { idempotencyHash: 'deadbeef'.repeat(8) }),
    );

    const error = await harness.service.checkout(input).catch((value: unknown) => value);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as Error).message).toContain('PH1001');
    expect(harness.prisma.$transaction).not.toHaveBeenCalled();
    expect(harness.tx.customer.upsert).not.toHaveBeenCalled();
  });

  it('creates the customer inside the order transaction', async () => {
    const harness = createHarness();
    harness.prisma.order.findUnique.mockResolvedValueOnce(null);

    await harness.service.checkout(checkoutOverrides({ idempotencyKey: KEY }), REQUEST_META);

    expect(harness.tx.customer.upsert).toHaveBeenCalledTimes(1);
    expect(harness.prisma.customer.upsert).not.toHaveBeenCalled();
  });

  it('stores the key and fingerprint on a new order', async () => {
    const harness = createHarness();
    const input = checkoutOverrides({ idempotencyKey: KEY });
    harness.prisma.order.findUnique.mockResolvedValueOnce(null);

    await harness.service.checkout(input);

    const data = harness.tx.order.create.mock.calls[0]![0].data as Record<string, unknown>;
    expect(data.idempotencyKey).toBe(KEY);
    expect(data.idempotencyHash).toBe(idempotencyFingerprint(input));
  });

  it('turns a concurrent unique-key race into a replay', async () => {
    const harness = createHarness();
    const input = checkoutOverrides({ idempotencyKey: KEY });
    harness.prisma.order.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        existingOrder(input, { orderStatus: 'CONFIRMED', confirmationStatus: 'CONFIRMED' }),
      );
    harness.prisma.$transaction.mockRejectedValueOnce(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
    );

    const result = await harness.service.checkout(input, REQUEST_META);

    expect(result.orderNumber).toBe('PH1001');
    expect(result.orderStatus).toBe('CONFIRMED');
    expect(result.requiresReview).toBe(false);
    expect(result.grandTotal).toBe(250);
    expect(harness.metaCapi.enqueuePurchase).not.toHaveBeenCalled();
  });

  it('rethrows a unique violation that is not about the idempotency key', async () => {
    const harness = createHarness();
    const input = checkoutOverrides({ idempotencyKey: KEY });
    harness.prisma.order.findUnique.mockResolvedValue(null);
    const failure = Object.assign(new Error('Unique constraint failed on order_number'), {
      code: 'P2002',
    });
    harness.prisma.$transaction.mockRejectedValueOnce(failure);

    await expect(harness.service.checkout(input, REQUEST_META)).rejects.toBe(failure);
  });

  it('keeps the no-key path unchanged', async () => {
    const harness = createHarness();
    await harness.service.checkout(checkoutOverrides());

    expect(harness.prisma.order.findUnique).not.toHaveBeenCalled();
    const data = harness.tx.order.create.mock.calls[0]![0].data as Record<string, unknown>;
    expect(data.idempotencyKey).toBeNull();
    expect(data.idempotencyHash).toBeNull();
  });

  it('lets a failed attempt be retried with the same key', async () => {
    const harness = createHarness();
    // qty 6 exceeds the harness's available 5: the transaction rejects before
    // creating anything and the key is never stored.
    await expect(
      harness.service.checkout(
        checkoutOverrides({ idempotencyKey: KEY, items: [{ skuId: SKU_ID, quantity: 6 }] }),
      ),
    ).rejects.toThrow(/Insufficient stock/);
    expect(harness.tx.order.create).not.toHaveBeenCalled();

    harness.prisma.order.findUnique.mockResolvedValue(null);
    await harness.service.checkout(checkoutOverrides({ idempotencyKey: KEY }));
    expect(harness.tx.order.create).toHaveBeenCalledTimes(1);
  });

  it('tags a stock shortage with a machine-readable code', async () => {
    const harness = createHarness();
    const error = await harness.service
      .checkout(checkoutOverrides({ items: [{ skuId: SKU_ID, quantity: 6 }] }))
      .catch((thrown: unknown) => thrown);
    expect((error as { getResponse: () => unknown }).getResponse()).toMatchObject({
      statusCode: 400,
      code: 'INSUFFICIENT_STOCK',
    });
  });

  it('tags an unavailable SKU with SKU_UNAVAILABLE', async () => {
    const harness = createHarness({ skus: { [SKU_ID]: { ...skuRecord(), status: 'DISABLED' } } });
    const error = await harness.service.checkout(checkoutOverrides()).catch((thrown: unknown) => thrown);
    expect((error as { getResponse: () => unknown }).getResponse()).toMatchObject({
      statusCode: 400,
      code: 'SKU_UNAVAILABLE',
    });
  });
});

describe('OrdersService.receiptStatus', () => {  const PLACED = new Date('2026-11-09T06:00:00Z');

  it('returns only the placed time for a live order', async () => {
    const harness = createHarness();
    harness.prisma.order.findUnique.mockResolvedValue({ orderStatus: 'NEW', createdAt: PLACED });

    await expect(harness.service.receiptStatus('PH100030')).resolves.toEqual({
      ok: true,
      placedAt: '2026-11-09T06:00:00.000Z',
    });
  });

  it('treats a cancelled order as no receipt', async () => {
    const harness = createHarness();
    harness.prisma.order.findUnique.mockResolvedValue({ orderStatus: 'CANCELLED', createdAt: PLACED });

    await expect(harness.service.receiptStatus('PH100030')).resolves.toBeNull();
  });

  it('treats a missing order as no receipt', async () => {
    const harness = createHarness();
    harness.prisma.order.findUnique.mockResolvedValue(null);

    await expect(harness.service.receiptStatus('PH100999')).resolves.toBeNull();
  });

  // The receipt payload canonicalises to upper case, so the lookup must use
  // the same form or a lower-case URL would pass verification and then 404.
  it('looks up the canonical order number regardless of input case', async () => {
    const harness = createHarness();
    harness.prisma.order.findUnique.mockResolvedValue({ orderStatus: 'NEW', createdAt: PLACED });

    await harness.service.receiptStatus(' ph100030 ');

    expect(harness.prisma.order.findUnique).toHaveBeenCalledWith({
      where: { orderNumber: 'PH100030' },
      select: { orderStatus: true, createdAt: true },
    });
  });
});

describe('OrdersService.checkout post-commit resilience', () => {
  // F03: the order is committed inside the transaction. A failure in risk
  // logging, the review flag or duplicate marking must not turn a successful
  // order into "checkout failed", and one failing step must not skip the rest.
  it('still returns the order when risk logging fails after the commit', async () => {
    const harness = createHarness();
    harness.customerRisk.logRisk.mockRejectedValue(new Error('risk store down'));

    const result = await harness.service.checkout(checkoutOverrides());

    expect(result.orderNumber).toBe('PH1');
    expect(harness.customerRisk.markDuplicates).toHaveBeenCalledTimes(1);
  });

  it('retries a failed post-commit step a bounded number of times', async () => {
    const harness = createHarness();
    harness.customerRisk.logRisk.mockRejectedValue(new Error('risk store down'));

    await harness.service.checkout(checkoutOverrides());

    expect(harness.customerRisk.logRisk).toHaveBeenCalledTimes(3);
  });

  it('flags the review queue even when duplicate marking fails', async () => {
    const harness = createHarness();
    harness.customerRisk.classifyForNewOrder.mockResolvedValue({
      classification: 'RPT',
      reason: 'Returning customer',
      previousOrderId: 'order-old',
    });
    harness.customerRisk.markDuplicates.mockRejectedValue(new Error('duplicate store down'));

    const result = await harness.service.checkout(checkoutOverrides());

    expect(result.requiresReview).toBe(true);
    expect(harness.prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { confirmationStatus: 'NEEDS_REVIEW' } }),
    );
  });

  it('keeps the order when the review-flag update fails, without skipping duplicate marking', async () => {
    const harness = createHarness();
    harness.customerRisk.classifyForNewOrder.mockResolvedValue({
      classification: 'RECHECK',
      reason: 'Needs a second look',
      previousOrderId: null,
    });
    harness.prisma.order.update.mockRejectedValue(new Error('update failed'));

    const result = await harness.service.checkout(checkoutOverrides());

    expect(result.requiresReview).toBe(true);
    expect(harness.customerRisk.markDuplicates).toHaveBeenCalledTimes(1);
  });

  it('runs no post-commit step when the transaction itself fails', async () => {
    const harness = createHarness();
    harness.prisma.$transaction.mockRejectedValueOnce(new Error('tx failed'));

    await expect(harness.service.checkout(checkoutOverrides())).rejects.toThrow('tx failed');
    expect(harness.customerRisk.logRisk).not.toHaveBeenCalled();
    expect(harness.customerRisk.markDuplicates).not.toHaveBeenCalled();
    expect(harness.metaCapi.enqueuePurchase).not.toHaveBeenCalled();
  });
});

/**
 * F04: read-only recovery for a checkout attempt whose response was lost.
 * The lookup is keyed by the client's idempotency key and returns only what
 * the success page needs; it never exposes customer or payment data.
 */
describe('OrdersService.attemptStatus', () => {
  const KEY = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

  it('returns the order created under the key', async () => {
    const harness = createHarness();
    harness.prisma.order.findUnique.mockResolvedValue({
      orderNumber: 'PH3001',
      orderStatus: 'NEW',
      grandTotal: 199,
      createdAt: new Date('2026-11-09T06:00:00.000Z'),
      items: [{ skuId: 'sku-1', quantity: 2 }],
    });

    const status = await harness.service.attemptStatus(KEY);

    expect(status).toEqual({
      orderNumber: 'PH3001',
      orderStatus: 'NEW',
      grandTotal: 199,
      placedAt: '2026-11-09T06:00:00.000Z',
      items: [{ skuId: 'sku-1', quantity: 2 }],
    });
    expect(harness.prisma.order.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { idempotencyKey: KEY } }),
    );
  });

  it('returns the payment handle for an online order so recovery can send the shopper to pay', async () => {
    const harness = createHarness();
    harness.prisma.order.findUnique.mockResolvedValue({
      orderNumber: 'PH3001',
      orderStatus: 'NEW',
      grandTotal: 199,
      createdAt: new Date('2026-11-09T06:00:00.000Z'),
      items: [{ skuId: 'sku-1', quantity: 2 }],
      payments: [{ method: 'SUNRATE' }],
      sunrateAttempts: [
        {
          id: 'attempt-1',
          channel: 'gcash',
          env: 'production',
          status: 'PENDING',
          lastResult: {
            session: { payUrl: 'https://open-sea.alipayplus.com/x', initiatedAt: '2026-12-29T05:00:00.000Z' },
          },
        },
      ],
    });

    const status = await harness.service.attemptStatus(KEY);

    expect(status).toEqual({
      orderNumber: 'PH3001',
      orderStatus: 'NEW',
      grandTotal: 199,
      placedAt: '2026-11-09T06:00:00.000Z',
      items: [{ skuId: 'sku-1', quantity: 2 }],
      requiresPayment: true,
      payment: {
        attemptId: 'attempt-1',
        channel: 'gcash',
        env: 'production',
        payUrl: 'https://open-sea.alipayplus.com/x',
      },
    });
  });

  it('returns null while no order exists for the key', async () => {
    const harness = createHarness();
    harness.prisma.order.findUnique.mockResolvedValue(null);
    expect(await harness.service.attemptStatus(KEY)).toBeNull();
  });

  it('does not confirm an order the backend cancelled', async () => {
    const harness = createHarness();
    harness.prisma.order.findUnique.mockResolvedValue({
      orderNumber: 'PH3001',
      orderStatus: 'CANCELLED',
      grandTotal: 199,
      createdAt: new Date('2026-11-09T06:00:00.000Z'),
      items: [],
    });
    expect(await harness.service.attemptStatus(KEY)).toBeNull();
  });
});

describe('OrdersService J&T service-area annotation', () => {
  const dictionary = buildJtServiceAreaDictionary([
    { provinceName: 'BULACAN', cityName: 'BALAGTAS', areaName: 'BOROL 1ST' },
  ]);

  function orderRow(shippingAddress: {
    province: string;
    city: string;
    barangay: string | null;
  }) {
    return {
      id: 'order-1',
      orderNumber: 'PH100001',
      orderStatus: 'NEW',
      confirmationStatus: 'UNCONFIRMED',
      shippingAddress,
      customer: { id: 'cust-1', name: 'Jane', notes: [], riskLogs: [] },
      items: [],
      riskFlags: [],
      attribution: null,
      payments: [],
      sunrateAttempts: [],
      verificationAssignments: [],
      trackingSessionId: null,
      assignedToId: null,
      draftConvertedManually: false,
      statusHistory: [],
      notes: [],
    };
  }

  it('tags each list row from the cached dictionary', async () => {
    const jtServiceArea = { getDictionary: vi.fn(async () => dictionary) };
    const { service, prisma } = createHarness({ jtServiceArea });
    const rows = [
      orderRow({ province: 'Bulacan', city: 'Balagtas', barangay: 'Borol 1st' }),
      { ...orderRow({ province: 'Bulacan', city: 'Balagtas', barangay: 'Unknown' }), id: 'order-2', orderNumber: 'PH100002' },
    ];
    prisma.order.findMany.mockResolvedValue(rows);
    prisma.order.count.mockResolvedValue(rows.length);
    prisma.$transaction = vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)) as never;

    const result = await service.list(
      { page: 1, pageSize: 20, sort: 'newest' } as never,
    );

    expect(result.items.map((row) => row.jtServiceArea)).toEqual([
      'IN_AREA',
      'OUT_OF_AREA',
    ]);
    expect(jtServiceArea.getDictionary).toHaveBeenCalledOnce();
  });

  it('tags the order detail with the same classification', async () => {
    const jtServiceArea = { getDictionary: vi.fn(async () => dictionary) };
    const { service, prisma } = createHarness({ jtServiceArea });
    prisma.order.findUnique.mockResolvedValue(
      orderRow({ province: 'Bulacan', city: 'Balagtas', barangay: 'Unknown' }),
    );

    const detail = await service.get('order-1');

    expect(detail.jtServiceArea).toBe('OUT_OF_AREA');
  });

  it('returns UNKNOWN when the service is not wired or has no dictionary', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      orderRow({ province: 'Bulacan', city: 'Balagtas', barangay: 'Borol 1st' }),
    );

    const detail = await service.get('order-1');

    expect(detail.jtServiceArea).toBe('UNKNOWN');
  });
});

describe('OrdersService.recordCodStatus', () => {
  const codPayment = {
    id: 'pay-1',
    orderId: 'order-1',
    method: 'COD',
    status: 'COD_PENDING',
    amount: new Prisma.Decimal('1999'),
    reference: null,
    paidAt: null,
    createdAt: new Date('2026-12-24T00:00:00Z'),
  };

  function setup(overrides: Record<string, unknown> = {}) {
    const harness = createHarness();
    const { tx } = harness;
    tx.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderNumber: 'PH100030',
      orderStatus: 'SIGNED',
      paymentStatus: 'COD_PENDING',
      grandTotal: new Prisma.Decimal('1999'),
      payments: [codPayment],
      ...overrides,
    });
    tx.payment = {
      findFirst: vi.fn(),
      update: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        ...codPayment,
        ...args.data,
      })),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: 'pay-created',
        ...args.data,
      })),
    };
    return { ...harness, tx };
  }

  it('records collection with reference and paidAt and appends payment history', async () => {
    const { service, tx } = setup();
    const paidAt = new Date('2026-12-24T08:00:00Z');
    const result = await service.recordCodStatus(
      'order-1',
      { status: 'COLLECTED', reference: ' J&T-REF-1 ', paidAt, note: 'Remitted by rider' },
      'op-1',
    );

    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { paymentStatus: 'COLLECTED' },
    });
    expect(tx.payment.update).toHaveBeenCalledWith({
      where: { id: 'pay-1' },
      data: { status: 'COLLECTED', reference: 'J&T-REF-1', paidAt },
    });
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'order-1',
        statusDomain: 'PAYMENT_STATUS',
        oldStatus: 'COD_PENDING',
        newStatus: 'COLLECTED',
        source: 'ADMIN',
        operatorId: 'op-1',
      }),
    });
    const history = tx.orderStatusHistory.create.mock.calls.find(
      (call) => (call[0] as { data: { statusDomain?: string } }).data.statusDomain === 'PAYMENT_STATUS',
    )![0].data as { comment: string };
    expect(history.comment).toContain('J&T-REF-1');
    expect(history.comment).toContain('Remitted by rider');
    expect(result).toMatchObject({
      id: 'order-1',
      paymentStatus: 'COLLECTED',
      payment: { id: 'pay-1', status: 'COLLECTED', reference: 'J&T-REF-1' },
    });
  });

  it('keeps the existing reference when omitted and stamps settlement time for SETTLED', async () => {
    const { service, tx } = setup({ paymentStatus: 'SETTLEMENT_PENDING' });
    tx.order.findUnique.mockResolvedValue({
      id: 'order-1',
      orderNumber: 'PH100030',
      orderStatus: 'SIGNED',
      paymentStatus: 'SETTLEMENT_PENDING',
      grandTotal: new Prisma.Decimal('1999'),
      payments: [{ ...codPayment, status: 'SETTLEMENT_PENDING', reference: 'OLD-REF' }],
    });
    const before = Date.now();
    await service.recordCodStatus('order-1', { status: 'SETTLED' }, 'op-1');
    const update = tx.payment.update.mock.calls[0]![0].data as { paidAt: Date };
    expect(update.paidAt).toBeInstanceOf(Date);
    expect(update.paidAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(tx.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reference: 'OLD-REF' }),
      }),
    );
  });

  it('rejects a non-COD order and terminal orders', async () => {
    const online = setup({
      payments: [{ ...codPayment, method: 'SUNRATE', status: 'PAID' }],
    });
    await expect(
      online.service.recordCodStatus('order-1', { status: 'COLLECTED' }, 'op-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(online.tx.payment.update).not.toHaveBeenCalled();

    const cancelled = setup({ orderStatus: 'CANCELLED' });
    await expect(
      cancelled.service.recordCodStatus('order-1', { status: 'COLLECTED' }, 'op-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(cancelled.tx.payment.update).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown order', async () => {
    const { service, tx } = setup();
    tx.order.findUnique.mockResolvedValue(null);
    await expect(
      service.recordCodStatus('missing', { status: 'COLLECTED' }, 'op-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
