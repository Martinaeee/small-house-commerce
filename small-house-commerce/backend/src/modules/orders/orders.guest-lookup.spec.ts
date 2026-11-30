import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { OrdersService } from './orders.service.js';

/**
 * Guest order lookup (2026-10-21 revision): the shopper may give the order
 * number OR the mobile number — either one alone has to work.
 *
 * The security model changes with it:
 * - mobile number alone  → the phone IS the identity proof, full details.
 * - order number alone   → a 6-digit sequential number is guessable, so the
 *   personal fields (name, phone, delivery address) are withheld until the
 *   shopper also proves the phone.
 */

const NOT_FOUND_MESSAGE = 'Order not found. Check your order number or mobile number.';

function orderRecord(
  overrides: Record<string, unknown> = {},
  product: Record<string, unknown> = {},
) {
  return {
    id: 'order-1',
    orderNumber: 'PH100001',
    orderStatus: 'NEW',
    confirmationStatus: 'UNCONFIRMED',
    paymentStatus: 'COD_PENDING',
    currency: 'PHP',
    subtotal: '210',
    discountTotal: '0',
    shippingTotal: '0',
    grandTotal: '210',
    createdAt: '2026-10-21T00:00:00.000Z',
    customer: {
      id: 'cust-1',
      name: 'Juan Dela Cruz',
      normalizedPhone: '+639171234567',
      email: null,
    },
    items: [
      {
        id: 'item-1',
        productId: 'product-1',
        variantId: 'variant-1',
        skuId: 'sku-1',
        productNameSnapshot: 'Chair',
        skuCodeSnapshot: 'RED-SMALL',
        variantSnapshot: 'Red / Small',
        optionSnapshot: {
          version: 1,
          options: [
            { optionId: 'color', optionValueId: 'red', label: 'Color', value: 'Red' },
          ],
        },
        quantity: 1,
        unitPrice: '210',
        lineTotal: '210',
        createdAt: '2026-10-21T00:00:00.000Z',
        sku: {
          product: {
            slug: 'narrow-gap-cabinet',
            status: 'ACTIVE',
            images: [
              {
                url: '/uploads/catalog/2026/shared.png',
                variantId: null,
                optionValueId: null,
                isScene: false,
              },
              {
                url: '/uploads/catalog/2026/red.png',
                variantId: null,
                optionValueId: 'red',
                isScene: false,
              },
              {
                url: '/uploads/catalog/2026/scene.png',
                variantId: null,
                optionValueId: null,
                isScene: true,
              },
            ],
            ...product,
          },
        },
      },
    ],
    shippingAddress: {
      id: 'addr-1',
      fullName: 'Juan Dela Cruz',
      phone: '09171234567',
      province: 'Metro Manila',
      city: 'Manila',
      barangay: null,
      postalCode: null,
      streetAddress: '1 Main St',
      landmark: null,
      createdAt: '2026-10-21T00:00:00.000Z',
    },
    statusHistory: [],
    ...overrides,
  };
}

function createHarness() {
  const prisma = {
    order: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
  };
  const service = new OrdersService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, prisma };
}

describe('OrdersService.lookup — order number alone', () => {
  it('returns the order but withholds the personal details', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord());

    const result = await service.lookup('PH100001', null);

    expect(result.matchedBy).toBe('orderNumber');
    expect(result.personalDetailsIncluded).toBe(false);
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0]!.orderNumber).toBe('PH100001');
    expect(result.orders[0]!.shippingAddress).toBeNull();
    expect(result.orders[0]!.customer?.name).toBeNull();
    expect(result.orders[0]!.customer?.normalizedPhone).toBeNull();
  });

  it('throws the uniform 404 when the order number does not exist', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(null);

    const err = await service.lookup('PH999999', null).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as Error).message).toBe(NOT_FOUND_MESSAGE);
  });
});

describe('OrdersService.lookup — mobile number alone', () => {
  it('returns the most recent order for that number with its personal details', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findMany.mockResolvedValue([orderRecord()]);

    const result = await service.lookup(null, '0917 123 4567');

    expect(result.matchedBy).toBe('phone');
    expect(result.personalDetailsIncluded).toBe(true);
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0]!.orderNumber).toBe('PH100001');
    expect(result.orders[0]!.shippingAddress?.streetAddress).toBe('1 Main St');
    expect(result.orders[0]!.customer?.name).toBe('Juan Dela Cruz');
  });

  it('lists the other orders on that number so the shopper can pick one', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findMany.mockResolvedValue([
      orderRecord({ id: 'order-3', orderNumber: 'PH100003', createdAt: '2026-10-21T05:00:00.000Z' }),
      orderRecord({ id: 'order-2', orderNumber: 'PH100002', createdAt: '2026-10-21T02:00:00.000Z' }),
      orderRecord({ id: 'order-1', orderNumber: 'PH100001', createdAt: '2026-09-21T02:00:00.000Z' }),
    ]);

    const result = await service.lookup(null, '09171234567');

    expect(result.orders.map((order) => order.orderNumber)).toEqual([
      'PH100003',
      'PH100002',
      'PH100001',
    ]);
  });

  it('throws the uniform 404 when no order belongs to that number', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findMany.mockResolvedValue([]);

    const err = await service.lookup(null, '09171234567').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as Error).message).toBe(NOT_FOUND_MESSAGE);
  });

  it('throws the uniform 404 when the number cannot be parsed', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findMany.mockResolvedValue([]);

    const err = await service.lookup(null, 'abc').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as Error).message).toBe(NOT_FOUND_MESSAGE);
  });
});

describe('OrdersService.lookup — both fields', () => {
  it('keeps the strict phone check and the full details', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord());

    const result = await service.lookup('PH100001', '09171234567');

    expect(result.matchedBy).toBe('orderNumber');
    expect(result.personalDetailsIncluded).toBe(true);
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0]!.shippingAddress?.streetAddress).toBe('1 Main St');
  });

  it('throws the uniform 404 when neither field is given', async () => {
    const { service, prisma } = createHarness();

    const err = await service.lookup(null, null).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as Error).message).toBe(NOT_FOUND_MESSAGE);
    expect(prisma.order.findUnique).not.toHaveBeenCalled();
    expect(prisma.order.findMany).not.toHaveBeenCalled();
  });
});

describe('OrdersService.lookup — the line photo', () => {
  it('resolves the photo of the option value the shopper chose', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord());

    const result = await service.lookup('PH100001', '09171234567');

    // The option-value photo wins over the shared product photo, and the
    // scene photo is never used.
    expect(result.orders[0]!.items[0]!.thumbnailUrl).toBe(
      '/uploads/catalog/2026/red.png',
    );
  });
});

describe('OrdersService.lookup — the product page of a line', () => {
  it('carries the slug of a product that is still on sale', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord());

    const result = await service.lookup('PH100001', '09171234567');

    expect(result.orders[0]!.items[0]!.productSlug).toBe('narrow-gap-cabinet');
  });

  it('carries no slug for a product that left the catalog', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      orderRecord({}, { status: 'DISABLED' }),
    );

    const result = await service.lookup('PH100001', '09171234567');

    // A line whose product is off sale has no page to go to - no dead link.
    expect(result.orders[0]!.items[0]!.productSlug).toBeNull();
  });

  it('never sends the product graph of the line to the guest', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord());

    const result = await service.lookup('PH100001', '09171234567');
    const guest = result.orders[0]!.items[0]! as Record<string, unknown>;

    // The nested product rows are dropped; only the flat fields remain.
    expect(guest.sku).toBeUndefined();
    expect(guest.productSlug).toBe('narrow-gap-cabinet');
    expect(guest.thumbnailUrl).toBe('/uploads/catalog/2026/red.png');
  });
});

describe('OrdersService.lookup — guest data minimisation', () => {
  it('never pulls internal notes, risk flags or cost snapshots for the guest', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord());

    await service.lookup('PH100001', null);

    const args = JSON.stringify(prisma.order.findUnique.mock.calls[0]?.[0] ?? {});
    for (const internal of [
      'notes',
      'riskFlags',
      'riskLogs',
      'unitCostSnapshot',
      'unitDiscount',
      'reservations',
      'mergeRecords',
      'payments',
      'optimizer',
    ]) {
      expect(args).not.toContain(internal);
    }
  });
});

describe('OrdersService.lookup — carrier tracking', () => {
  it('projects a shipment down to carrier fields and a status timeline', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(
      orderRecord({
        shipments: [
          {
            id: 'ship-1',
            warehouseId: 'wh-1',
            createdBy: 'user-1',
            shippingCost: '0',
            carrier: 'SHIPDOC',
            trackingNumber: 'TRACK123',
            shippedAt: '2026-10-28T02:00:00.000Z',
            signedAt: null,
            events: [
              {
                normalizedStatus: 'SHIPPED',
                externalStatus: 'SHIPPED',
                eventTime: '2026-10-28T02:00:00.000Z',
                rawPayloadReference: 'internal',
              },
              {
                normalizedStatus: 'IN_TRANSIT',
                externalStatus: 'IN_TRANSIT',
                eventTime: '2026-10-29T02:00:00.000Z',
                rawPayloadReference: null,
              },
            ],
          },
        ],
      }),
    );

    const result = await service.lookup('PH100001', '0917 123 4567');

    expect(result.orders[0]!.shipment).toEqual({
      carrier: 'SHIPDOC',
      trackingNumber: 'TRACK123',
      shippedAt: '2026-10-28T02:00:00.000Z',
      signedAt: null,
      tracking: [
        { status: 'SHIPPED', at: '2026-10-28T02:00:00.000Z' },
        { status: 'IN_TRANSIT', at: '2026-10-29T02:00:00.000Z' },
      ],
      jtTracking: [],
    });
    // Internal ids must not reach the shopper.
    expect(JSON.stringify(result.orders[0])).not.toContain('wh-1');
    expect(JSON.stringify(result.orders[0])).not.toContain('user-1');
  });

  it('reports no shipment before the parcel exists', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord({ shipments: [] }));

    const result = await service.lookup('PH100001', '0917 123 4567');

    expect(result.orders[0]!.shipment).toBeNull();
  });

  it('never leaks a historical courier phone or raw payload to a guest', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord({
      shipments: [{
        id: 'ship-1',
        warehouseId: 'wh-1',
        createdBy: 'user-1',
        shippingCost: '0',
        carrier: 'J&T Cargo',
        trackingNumber: 'JT-TEST-1',
        trackingProvider: 'JT_CARGO',
        shippedAt: '2026-05-07T00:00:00.000Z',
        signedAt: null,
        events: [
          {
            normalizedStatus: 'UNKNOWN',
            externalStatus: 'Out for delivery',
            eventTime: '2026-05-08T00:00:00.000Z',
            staffContact: '09170000001',
            rawPayload: { private: 'internal' },
          },
          {
            normalizedStatus: 'UNKNOWN',
            externalStatus: 'Out for delivery',
            eventTime: '2026-05-09T00:00:00.000Z',
            staffContact: '09170000002',
            rawPayload: { private: 'internal' },
          },
        ],
      }],
    }));

    const result = await service.lookup('PH100001', '0917 123 4567');
    const response = JSON.stringify(result);
    expect(response).not.toContain('09170000001');
    expect(response).not.toContain('09170000002');
    expect(response).not.toContain('rawPayload');
  });
});

const trackingShipment = {
  id: 'ship-1',
  warehouseId: 'wh-1',
  createdBy: 'user-1',
  shippingCost: '0',
  carrier: 'J&T Cargo',
  trackingNumber: 'JT-TEST-1',
  trackingProvider: 'JT_CARGO',
  shippedAt: '2026-05-07T00:00:00.000Z',
  signedAt: null,
};

const deliveryScan = {
  source: 'JT_CARGO',
  normalizedStatus: 'UNKNOWN',
  description: 'Out for delivery',
  scanType: 'Out for delivery',
  province: 'METRO-MANILA',
  city: 'QUEZON-CITY',
  area: 'CPO',
  staffContact: '09000000000',
  eventTime: '2026-05-09T00:00:00.000Z',
  scanCode: 'internal-code',
  staffName: 'Internal staff',
  networkName: 'Internal network',
  nextStopName: 'Internal next stop',
  problemType: 'Internal problem',
  photoUrls: ['https://example.invalid/private-photo'],
  rawPayload: { private: 'internal' },
  rawPayloadReference: 'internal-reference',
};

describe('OrdersService.lookup — J&T guest privacy', () => {
  it.each([
    { label: 'order number alone', orderNumber: 'PH100001', phone: null },
    { label: 'both fields', orderNumber: 'PH100001', phone: '0917 123 4567' },
    { label: 'phone alone', orderNumber: null, phone: '0917 123 4567' },
  ])('allowlists J&T scans for $label', async ({ orderNumber, phone }) => {
    const { service, prisma } = createHarness();
    const order = orderRecord({
      shipments: [{
        ...trackingShipment,
        events: [
          deliveryScan,
          {
            ...deliveryScan,
            staffContact: '09000000001',
            eventTime: '2026-05-08T00:00:00.000Z',
          },
        ],
      }],
    });
    prisma.order.findUnique.mockResolvedValue(order);
    prisma.order.findMany.mockResolvedValue([order]);

    const result = await service.lookup(orderNumber, phone);

    // An unverified (order-number-only) lookup keeps the safe scan rows but
    // must not hand out the courier's phone: it is a personal detail, like
    // the customer name and delivery address withheld above.
    const personalDetailsIncluded = Boolean(phone);
    expect(result.orders[0]!.shipment).toEqual({
      carrier: 'J&T Cargo',
      trackingNumber: 'JT-TEST-1',
      shippedAt: '2026-05-07T00:00:00.000Z',
      signedAt: null,
      tracking: [],
      jtTracking: [
        {
          description: 'Out for delivery',
          location: 'CPO, QUEZON-CITY, METRO-MANILA',
          at: '2026-05-08T00:00:00.000Z',
        },
        {
          description: 'Out for delivery',
          location: 'CPO, QUEZON-CITY, METRO-MANILA',
          at: '2026-05-09T00:00:00.000Z',
          ...(personalDetailsIncluded
            ? { courierPhone: '09000000000' }
            : {}),
        },
      ],
    });
    const response = JSON.stringify(result);
    if (!personalDetailsIncluded) {
      expect(result.personalDetailsIncluded).toBe(false);
      expect(response).not.toContain('courierPhone');
      expect(response).not.toContain('09000000000');
    }
    for (const privateValue of [
      '09000000001', 'internal', 'staffContact', 'staffName', 'scanCode',
      'scanType', 'networkName', 'nextStopName', 'problemType', 'photoUrls',
      'rawPayload', 'wh-1', 'user-1', 'shippingCost', 'trackingProvider',
    ]) {
      expect(response).not.toContain(privateValue);
    }
  });

  it('hides the courier phone from an order-number-only lookup', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord({
      shipments: [{ ...trackingShipment, events: [deliveryScan] }],
    }));

    // The order number is guessable (PH10xxxxx), so it proves nothing about
    // the caller: the scans stay, the courier's live phone does not.
    const result = await service.lookup('PH100001', null);

    expect(result.personalDetailsIncluded).toBe(false);
    expect(result.orders[0]!.shipment?.jtTracking).toHaveLength(1);
    expect(result.orders[0]!.shipment?.jtTracking?.[0]).not.toHaveProperty(
      'courierPhone',
    );
    const response = JSON.stringify(result);
    expect(response).not.toContain('courierPhone');
    expect(response).not.toContain('09000000000');
  });

  it('hides every phone once the latest J&T event is no longer out for delivery', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord({
      shipments: [{
        ...trackingShipment,
        events: [
          { ...deliveryScan, eventTime: '2026-05-08T00:00:00.000Z' },
          { ...deliveryScan, description: 'Delivered', scanType: 'Delivered' },
        ],
      }],
    }));

    const result = await service.lookup('PH100001', '0917 123 4567');

    expect(result.orders[0]!.shipment?.jtTracking).toHaveLength(2);
    const response = JSON.stringify(result);
    expect(response).not.toContain('09000000000');
    expect(response).not.toContain('courierPhone');
    expect(response).not.toContain('staffContact');
  });

  it('keeps the business timeline and statuses separate from J&T UNKNOWN scans', async () => {
    const { service, prisma } = createHarness();
    const statusHistory = [{
      id: 'history-1',
      statusDomain: 'ORDER',
      oldStatus: 'NEW',
      newStatus: 'IN_TRANSIT',
      createdAt: '2026-05-07T00:00:00.000Z',
    }];
    const order = orderRecord({
      orderStatus: 'IN_TRANSIT',
      statusHistory,
      shipments: [{
        ...trackingShipment,
        events: [
          {
            ...deliveryScan,
            source: 'QIANYI',
            normalizedStatus: 'IN_TRANSIT',
            staffContact: '09000000002',
            eventTime: '2026-05-07T00:00:00.000Z',
          },
          deliveryScan,
        ],
      }],
    });
    prisma.order.findUnique.mockResolvedValue(order);

    const result = await service.lookup('PH100001', '0917 123 4567');
    const guest = result.orders[0]!;

    expect(guest.orderStatus).toBe('IN_TRANSIT');
    expect(guest.statusHistory).toEqual(statusHistory);
    expect(guest.shipment?.tracking).toEqual([
      { status: 'IN_TRANSIT', at: '2026-05-07T00:00:00.000Z' },
    ]);
    expect(guest.shipment?.jtTracking).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain('09000000002');
    expect(order.orderStatus).toBe('IN_TRANSIT');
    expect(order.statusHistory).toEqual(statusHistory);
  });

  it.each([undefined, [], [{ ...deliveryScan, source: 'QIANYI' }]])(
    'returns an empty J&T timeline when there are no J&T events (%j)',
    async (events) => {
      const { service, prisma } = createHarness();
      prisma.order.findUnique.mockResolvedValue(orderRecord({
        shipments: [{ ...trackingShipment, events }],
      }));

      const result = await service.lookup('PH100001', '0917 123 4567');

      expect(result.orders[0]!.shipment?.jtTracking).toEqual([]);
      expect(JSON.stringify(result)).not.toContain('courierPhone');
    },
  );

  it.each(['description', 'scanType'] as const)(
    'never serializes historical or current phone candidates from %s text',
    async (field) => {
      const { service, prisma } = createHarness();
      const textFields = field === 'scanType' ? { description: null } : {};
      prisma.order.findUnique.mockResolvedValue(orderRecord({
        shipments: [{
          ...trackingShipment,
          events: [
            {
              ...deliveryScan,
              ...textFields,
              [field]: 'Out for delivery; call 09000000001',
              staffContact: '09000000001',
              eventTime: '2026-05-08T00:00:00.000Z',
            },
            {
              ...deliveryScan,
              ...textFields,
              [field]: 'Received at hub; call +63 (900) 000-0002',
              scanType: field === 'description' ? 'Hub' : 'Received at hub; call +63 (900) 000-0002',
              staffContact: '09000000002',
            },
            {
              ...deliveryScan,
              ...textFields,
              [field]: 'Received at hub; call 0917-123-4567',
              scanType: field === 'description' ? 'Hub' : 'Received at hub; call 0917-123-4567',
              staffContact: '09000000003',
              eventTime: '2026-05-10T00:00:00.000Z',
            },
          ],
        }],
      }));

      const result = await service.lookup('PH100001', '0917 123 4567');
      const response = JSON.stringify(result);

      expect(result.orders[0]!.shipment?.jtTracking.map((event) => event.description)).toEqual([
        'Out for delivery; call [redacted]',
        'Received at hub; call [redacted]',
        'Received at hub; call [redacted]',
      ]);
      for (const candidate of [
        '09000000001',
        '09000000002',
        '09000000003',
        '+63 (900) 000-0002',
        '0917-123-4567',
      ]) {
        expect(response).not.toContain(candidate);
      }
      expect(response).not.toContain('courierPhone');
      expect(response).not.toContain('staffContact');
    },
  );

  it('suppresses the latest delivery phone once the shipment is authoritatively signed', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord({
      shipments: [{
        ...trackingShipment,
        signedAt: '2026-05-10T00:00:00.000Z',
        events: [deliveryScan],
      }],
    }));

    const result = await service.lookup('PH100001', '0917 123 4567');

    expect(result.orders[0]!.shipment?.jtTracking).toEqual([
      {
        description: 'Out for delivery',
        location: 'CPO, QUEZON-CITY, METRO-MANILA',
        at: '2026-05-09T00:00:00.000Z',
      },
    ]);
    const response = JSON.stringify(result);
    expect(response).not.toContain('09000000000');
    expect(response).not.toContain('courierPhone');
  });

  it('selects only the guest event projection inputs on both query paths', async () => {
    const { service, prisma } = createHarness();
    prisma.order.findUnique.mockResolvedValue(orderRecord());
    prisma.order.findMany.mockResolvedValue([orderRecord()]);

    await service.lookup('PH100001', null);
    await service.lookup(null, '0917 123 4567');

    for (const query of [
      prisma.order.findUnique.mock.calls[0]?.[0],
      prisma.order.findMany.mock.calls[0]?.[0],
    ]) {
      expect(query.include.shipments.select.events.select).toEqual({
        source: true,
        normalizedStatus: true,
        description: true,
        scanType: true,
        province: true,
        city: true,
        area: true,
        staffContact: true,
        eventTime: true,
      });
    }
  });
});
