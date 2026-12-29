import { describe, expect, it, vi } from 'vitest';
import { JtExpressError } from './jt-express.client.js';
import { JtExpressWaybillService } from './jt-express-waybill.service.js';

function baseOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'order-1',
    orderNumber: 'PH100001',
    orderStatus: 'CONFIRMED',
    confirmationStatus: 'CONFIRMED',
    paymentStatus: 'COD_PENDING',
    grandTotal: '2999.00',
    createdAt: new Date('2026-12-22T16:30:00Z'),
    handoverCompletedAt: new Date('2026-12-22T17:00:00Z'),
    customerNote: 'Leave at gate',
    shippingAddress: {
      fullName: 'Buyer',
      phone: '09170000000',
      province: 'Metro Manila',
      city: 'Quezon City',
      barangay: 'Bagong Lipunan',
      streetAddress: '#12 Test St',
      landmark: 'Near church',
      postalCode: '1100',
    },
    items: [
      {
        id: 'line-1',
        productNameSnapshot: 'Desk',
        variantSnapshot: 'Walnut',
        quantity: 2,
        unitPrice: '1000.00',
        lineTotal: '2000.00',
        skuCodeSnapshot: 'SC-DESK',
        sku: {
          skuCode: 'SC-DESK',
          qianyiSkuCode: ' YD001DESK ',
          packageWeight: 1.5,
          productWeight: 1,
        },
      },
      {
        id: 'line-2',
        productNameSnapshot: 'Chair',
        variantSnapshot: 'Black',
        quantity: 1,
        unitPrice: '999.00',
        lineTotal: '999.00',
        skuCodeSnapshot: 'SC-CHAIR',
        sku: {
          skuCode: 'SC-CHAIR',
          qianyiSkuCode: 'YD0412KK50',
          packageWeight: 2,
          productWeight: 1,
        },
      },
    ],
    shipments: [],
    riskFlags: [],
    ...overrides,
  };
}

function fixture(orderOverrides: Record<string, unknown> = {}, profileOverrides: Record<string, unknown> = {}) {
  const order = baseOrder(orderOverrides);
  const warehouse = {
    id: 'warehouse-1',
    name: 'Bulacan Warehouse',
    status: 'ACTIVE',
    jtWarehouseProfile: {
      status: 'ACTIVE',
      sendProvince: 'Bulacan',
      sendCity: 'Balagtas',
      sendArea: 'BOROL 1ST',
      senderName: 'LUWAG Warehouse',
      senderPhone: '09684699658',
      senderAddress: 'Unit 6 Test Warehouse',
      senderPostalCode: '3016',
      ...profileOverrides,
    },
  };
  const prisma = {
    order: {
      findUnique: vi.fn(async () => order),
      findFirst: vi.fn(async () => order),
    },
    warehouse: { findFirst: vi.fn(async () => warehouse) },
    orderHandoverEvent: { findMany: vi.fn(async () => []) },
    shipment: {
      findFirst: vi.fn(async () => ({
        id: 'shipment-1',
        status: 'SHIPPING',
        trackingProvider: 'JT_EXPRESS',
        carrierOrderNumber: 'PH100001-1',
        trackingNumber: 'JT000000000001',
      })),
    },
  };
  const client = {
    enabled: true,
    createOrder: vi.fn(async (input: any) => ({
      txlogisticid: input.txlogisticid,
      mailno: 'JT000000000001',
      sortingcode: '622-720001',
      sortingNo: 'A130',
    })),
    queryOrder: vi.fn(async () => []),
    cancelOrder: vi.fn(async (input: any) => ({
      txlogisticid: input.txlogisticid,
      success: true,
    })),
  };
  return { prisma, client };
}

describe('JtExpressWaybillService.createForOrder', () => {
  it('refuses to create a waybill for an online order whose payment has not been received', async () => {
    const { prisma, client } = fixture({
      paymentStatus: 'ONLINE_PENDING',
      payments: [{ method: 'SUNRATE', status: 'ONLINE_PENDING', amount: '2999.00' }],
    });
    const service = new JtExpressWaybillService(prisma as never, client as never);
    await expect(
      service.createForOrder('order-1', [
        { orderItemId: 'line-1', quantity: 2 },
        { orderItemId: 'line-2', quantity: 1 },
      ]),
    ).rejects.toThrow(/ONLINE_PAYMENT_NOT_PAID/);
    expect(client.createOrder).not.toHaveBeenCalled();
  });

  it('builds a full COD order payload and returns the created waybill', async () => {
    const { prisma, client } = fixture();
    const service = new JtExpressWaybillService(prisma as never, client as never);
    const result = await service.createForOrder('order-1', [
      { orderItemId: 'line-1', quantity: 2 },
      { orderItemId: 'line-2', quantity: 1 },
    ]);

    expect(client.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        txlogisticid: 'PH100001-1',
        ordertype: '1',
        servicetype: '6',
        deliverytype: '1',
        createordertime: '2026-12-23 00:30:00',
        paytype: '1',
        weight: '5.000',
        itemsvalue: '2999.00',
        totalquantity: '3',
  remark: 'LUWAG COD Order PH100001',
        sender: {
          name: 'LUWAG Warehouse',
          postcode: '3016',
          phone: '09684699658',
          mobile: '09684699658',
          prov: 'BULACAN',
          city: 'BALAGTAS',
          area: 'BOROL 1ST',
          address: 'Unit 6 Test Warehouse',
        },
        receiver: {
          name: 'Buyer',
          postcode: '1100',
          phone: '09170000000',
          mobile: '09170000000',
          prov: 'METRO-MANILA',
          city: 'QUEZON-CITY',
          area: 'BAGONG LIPUNAN',
          address: '#12 Test St, Near church',
        },
        items: [
          {
            itemname: 'YD001DESK',
            number: '2',
            itemvalue: '2000.00',
            desc: 'Walnut',
          },
          {
            itemname: 'YD0412KK50',
            number: '1',
            itemvalue: '999.00',
            desc: 'Black',
          },
        ],
      }),
    );
    expect(result).toEqual({
      txlogisticid: 'PH100001-1',
      mailno: 'JT000000000001',
      sortingcode: '622-720001',
      sortingNo: 'A130',
    });
  });

  it('rejects waybill creation when any item lacks a Qianyi SKU code', async () => {
    const base = baseOrder();
    const { prisma, client } = fixture({
      items: [
        base.items[0],
        {
          ...base.items[1],
          sku: { ...base.items[1].sku, qianyiSkuCode: '   ' },
        },
      ],
    });
    const service = new JtExpressWaybillService(prisma as never, client as never);

    await expect(
      service.createForOrder('order-1', [
        { orderItemId: 'line-1', quantity: 2 },
        { orderItemId: 'line-2', quantity: 1 },
      ]),
    ).rejects.toThrow(
      /Missing Qianyi SKU code for J&T Express waybill: SC-CHAIR/,
    );
    expect(client.createOrder).not.toHaveBeenCalled();
  });

  it('marks an online-paid order as prepaid with no COD amount', async () => {
    const { prisma, client } = fixture({
      paymentStatus: 'PAID',
      payments: [{ method: 'AIRWALLEX', status: 'PAID', amount: '2999.00' }],
    });
    const service = new JtExpressWaybillService(prisma as never, client as never);

    await service.createForOrder('order-1', [
      { orderItemId: 'line-1', quantity: 2 },
      { orderItemId: 'line-2', quantity: 1 },
    ]);

    expect(client.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        paytype: '1',
        itemsvalue: '0.00',
        remark: 'LUWAG Order PH100001 | PAID ONLINE',
      }),
    );
  });

  it('keeps the COD amount when the order has a COD payment even outside COD_PENDING', async () => {
    const { prisma, client } = fixture({
      paymentStatus: 'COLLECTED',
      payments: [{ method: 'COD', status: 'COLLECTED', amount: '2999.00' }],
    });
    const service = new JtExpressWaybillService(prisma as never, client as never);

    await service.createForOrder('order-1', [
      { orderItemId: 'line-1', quantity: 2 },
      { orderItemId: 'line-2', quantity: 1 },
    ]);

    expect(client.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        itemsvalue: '2999.00',
        remark: 'LUWAG COD Order PH100001',
      }),
    );
  });

  it('rejects a COD order when its payment amount does not match the order total', async () => {
    const { prisma, client } = fixture({
      payments: [{ method: 'COD', status: 'COD_PENDING', amount: '100.00' }],
    });
    const service = new JtExpressWaybillService(prisma as never, client as never);

    await expect(
      service.createForOrder('order-1', [
        { orderItemId: 'line-1', quantity: 2 },
        { orderItemId: 'line-2', quantity: 1 },
      ]),
    ).rejects.toThrow(/COD payment amount does not match order total/);
    expect(client.createOrder).not.toHaveBeenCalled();
  });

  it('rejects a COD order with a zero amount instead of shipping zero-value COD', async () => {
    const { prisma, client } = fixture({ grandTotal: '0.00' });
    const service = new JtExpressWaybillService(prisma as never, client as never);

    await expect(
      service.createForOrder('order-1', [
        { orderItemId: 'line-1', quantity: 2 },
        { orderItemId: 'line-2', quantity: 1 },
      ]),
    ).rejects.toThrow(/COD order amount must be greater than zero/);
    expect(client.createOrder).not.toHaveBeenCalled();
  });

  it('resolves Cagayan de Oro against the carrier city dictionary', async () => {
    const { prisma, client } = fixture({
      shippingAddress: {
        ...baseOrder().shippingAddress,
        province: 'Misamis Oriental',
        city: 'Cagayan de Oro',
        barangay: 'Balulang',
      },
    });
    const service = new JtExpressWaybillService(prisma as never, client as never);

    await service.createForOrder('order-1', [
      { orderItemId: 'line-1', quantity: 2 },
      { orderItemId: 'line-2', quantity: 1 },
    ]);

    const payload = client.createOrder.mock.calls[0][0];
    expect(payload.receiver).toMatchObject({
      prov: 'MISAMIS-ORIENTAL',
      city: 'CAGAYAN-DE-ORO-CITY',
      area: 'BALULANG',
    });
  });

  it('normalizes sender and receiver phone numbers to local 09 format', async () => {
    const { prisma, client } = fixture(
      {
        shippingAddress: {
          ...baseOrder().shippingAddress,
          phone: '639171234567',
        },
      },
      { senderPhone: '0935 123 4567' },
    );
    const service = new JtExpressWaybillService(prisma as never, client as never);

    await service.createForOrder('order-1', [
      { orderItemId: 'line-1', quantity: 2 },
      { orderItemId: 'line-2', quantity: 1 },
    ]);

    const payload = client.createOrder.mock.calls[0][0];
    expect(payload.sender.phone).toBe('09351234567');
    expect(payload.sender.mobile).toBe('09351234567');
    expect(payload.receiver.phone).toBe('09171234567');
    expect(payload.receiver.mobile).toBe('09171234567');
  });

  it('requires the full order and no existing shipments', async () => {
    const { prisma, client } = fixture();
    const service = new JtExpressWaybillService(prisma as never, client as never);
    await expect(
      service.createForOrder('order-1', [{ orderItemId: 'line-1', quantity: 2 }]),
    ).rejects.toThrow(/full order/);
    expect(client.createOrder).not.toHaveBeenCalled();

    const second = fixture({ shipments: [{ items: [{ quantity: 1 }] }] });
    const service2 = new JtExpressWaybillService(
      second.prisma as never,
      second.client as never,
    );
    await expect(
      service2.createForOrder('order-1', [
        { orderItemId: 'line-1', quantity: 2 },
        { orderItemId: 'line-2', quantity: 1 },
      ]),
    ).rejects.toThrow(/no shipments/);
    expect(second.client.createOrder).not.toHaveBeenCalled();
  });

  it('requires a complete handover before creating a real waybill', async () => {
    const { prisma, client } = fixture({ handoverCompletedAt: null });
    const service = new JtExpressWaybillService(prisma as never, client as never);
    await expect(
      service.createForOrder('order-1', [
        { orderItemId: 'line-1', quantity: 2 },
        { orderItemId: 'line-2', quantity: 1 },
      ]),
    ).rejects.toThrow(/Handover is not complete/);
    expect(client.createOrder).not.toHaveBeenCalled();

    prisma.orderHandoverEvent.findMany.mockResolvedValueOnce([
      {
        type: 'HANDED_OVER',
        items: [
          { orderItemId: 'line-1', quantity: 2 },
          { orderItemId: 'line-2', quantity: 1 },
        ],
      },
    ] as never);
    await expect(
      service.createForOrder('order-1', [
        { orderItemId: 'line-1', quantity: 2 },
        { orderItemId: 'line-2', quantity: 1 },
      ]),
    ).resolves.toMatchObject({ mailno: 'JT000000000001' });
  });

  it('rejects a missing sender profile or package weight', async () => {
    const { prisma, client } = fixture({}, { senderName: null });
    const service = new JtExpressWaybillService(prisma as never, client as never);
    await expect(
      service.createForOrder('order-1', [
        { orderItemId: 'line-1', quantity: 2 },
        { orderItemId: 'line-2', quantity: 1 },
      ]),
    ).rejects.toThrow(/sender profile/);
    expect(client.createOrder).not.toHaveBeenCalled();

    const noWeight = fixture();
    noWeight.prisma.order.findUnique.mockResolvedValueOnce({
      ...baseOrder(),
      items: [
        {
          ...baseOrder().items[0],
          sku: { packageWeight: null, productWeight: null },
        },
        baseOrder().items[1],
      ],
    } as never);
    const service2 = new JtExpressWaybillService(
      noWeight.prisma as never,
      noWeight.client as never,
    );
    await expect(
      service2.createForOrder('order-1', [
        { orderItemId: 'line-1', quantity: 2 },
        { orderItemId: 'line-2', quantity: 1 },
      ]),
    ).rejects.toThrow(/package weight/);
  });

  it('recovers an existing waybill by order number when create is duplicate', async () => {
    const { prisma, client } = fixture();
    client.createOrder.mockRejectedValueOnce(
      new JtExpressError('BUSINESS', 'DUPLICATE', 'order exists'),
    );
    client.queryOrder.mockResolvedValueOnce([
      { txlogisticid: 'PH100001-1', mailno: 'JT-EXISTING', sortingcode: 'S', sortingNo: 'N' },
    ]);
    const service = new JtExpressWaybillService(prisma as never, client as never);
    await expect(
      service.createForOrder('order-1', [
        { orderItemId: 'line-1', quantity: 2 },
        { orderItemId: 'line-2', quantity: 1 },
      ]),
    ).resolves.toEqual({
      txlogisticid: 'PH100001-1',
      mailno: 'JT-EXISTING',
      sortingcode: 'S',
      sortingNo: 'N',
    });
    expect(client.queryOrder).toHaveBeenCalledWith({
      command: '1',
      serialnumber: 'PH100001-1',
    });
  });

  it('refuses to call the gateway when J&T Express is disabled', async () => {
    const { prisma, client } = fixture();
    client.enabled = false;
    const service = new JtExpressWaybillService(prisma as never, client as never);
    await expect(
      service.createForOrder('order-1', [
        { orderItemId: 'line-1', quantity: 2 },
        { orderItemId: 'line-2', quantity: 1 },
      ]),
    ).rejects.toThrow(/not enabled/);
    expect(client.createOrder).not.toHaveBeenCalled();
  });
});

describe('JtExpressWaybillService.cancelForShipment', () => {
  it('calls ORDERCANCEL for the shipment carrier order number', async () => {
    const { prisma, client } = fixture();
    const service = new JtExpressWaybillService(prisma as never, client as never);
    await expect(
      service.cancelForShipment('order-1', 'shipment-1', 'Customer cancelled'),
    ).resolves.toEqual({
      txlogisticid: 'PH100001-1',
      mailno: 'JT000000000001',
    });
    expect(prisma.shipment.findFirst).toHaveBeenCalledWith({
      where: { id: 'shipment-1', orderId: 'order-1' },
      select: {
        id: true,
        status: true,
        trackingProvider: true,
        carrierOrderNumber: true,
        trackingNumber: true,
      },
    });
    expect(client.cancelOrder).toHaveBeenCalledWith({
      txlogisticid: 'PH100001-1',
      reason: 'Customer cancelled',
    });
  });

  it.each([
    ['not JT_EXPRESS', { trackingProvider: 'JT_CARGO' }],
    ['missing carrier order', { carrierOrderNumber: null }],
    ['already signed', { status: 'SIGNED' }],
    ['already cancelled', { status: 'CANCELLED' }],
  ])('rejects a shipment that is %s', async (_label, overrides) => {
    const { prisma, client } = fixture();
    prisma.shipment.findFirst.mockResolvedValueOnce({
      id: 'shipment-1',
      status: 'SHIPPING',
      trackingProvider: 'JT_EXPRESS',
      carrierOrderNumber: 'PH100001-1',
      trackingNumber: 'JT000000000001',
      ...overrides,
    } as never);
    const service = new JtExpressWaybillService(prisma as never, client as never);
    await expect(
      service.cancelForShipment('order-1', 'shipment-1', 'Customer cancelled'),
    ).rejects.toThrow(/J&T Express waybill/);
    expect(client.cancelOrder).not.toHaveBeenCalled();
  });

  it('wraps a gateway cancellation error', async () => {
    const { prisma, client } = fixture();
    client.cancelOrder.mockRejectedValueOnce(
      new JtExpressError('BUSINESS', 'B055', 'already picked up'),
    );
    const service = new JtExpressWaybillService(prisma as never, client as never);
    await expect(
      service.cancelForShipment('order-1', 'shipment-1', 'Customer cancelled'),
    ).rejects.toThrow(/J&T Express waybill cancellation failed: already picked up/);
  });

  it('refuses to call the gateway when J&T Express is disabled', async () => {
    const { prisma, client } = fixture();
    client.enabled = false;
    const service = new JtExpressWaybillService(prisma as never, client as never);
    await expect(
      service.cancelForShipment('order-1', 'shipment-1', 'Customer cancelled'),
    ).rejects.toThrow(/not enabled/);
    expect(client.cancelOrder).not.toHaveBeenCalled();
  });
});
