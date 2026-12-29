import { describe, expect, it, vi } from 'vitest';
import { JtCargoError } from './jt-cargo.client.js';
import { JtCargoWaybillService } from './jt-cargo-waybill.service.js';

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

function fixture(
  orderOverrides: Record<string, unknown> = {},
  profileOverrides: Record<string, unknown> = {},
) {
  const order = baseOrder(orderOverrides);
  const warehouse = {
    id: 'warehouse-1',
    name: 'Bulacan Warehouse',
    status: 'ACTIVE',
    jtWarehouseProfile: {
      status: 'ACTIVE',
      currency: 'PHP',
      paymentType: 1,
      expressType: 'SC',
      deliveryType: '101',
      goodsType: 'bm000007',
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
        trackingProvider: 'JT_CARGO',
        carrierOrderNumber: 'PH100001-1',
        trackingNumber: '200000187863',
      })),
      findUnique: vi.fn(async () => ({
        id: 'shipment-1',
        orderId: 'order-1',
        status: 'SHIPPING',
        trackingProvider: 'JT_CARGO',
        trackingNumber: '200000187863',
      })),
    },
  };
  const client = {
    enabled: true,
    createEnabled: true,
    printOrder: vi.fn(async () => ({
      billCode: '200000187863',
      label: null,
      pdfBase64: 'JVBERi0=',
    })),
    createOrder: vi.fn(async () => ({
      billCode: '200000187863',
      txlogisticId: 'PH100001-1',
      createOrderTime: '2026-12-23 10:00:00',
      sortingCode: 'TST-TST001A',
    })),
    subscribeTrace: vi.fn(async () => []),
    queryOrder: vi.fn(async () => []),
    cancelOrder: vi.fn(async (input: { txlogisticId: string; billCode: string }) => ({
      billCode: input.billCode,
      txlogisticId: input.txlogisticId,
    })),
  };
  return { prisma, client, order };
}

const fullItems = [
  { orderItemId: 'line-1', quantity: 2 },
  { orderItemId: 'line-2', quantity: 1 },
];

describe('JtCargoWaybillService.createForOrder', () => {
  it('refuses to create when the creation switch is off', async () => {
    const { prisma, client } = fixture();
    client.createEnabled = false;
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.createForOrder('order-1', fullItems)).rejects.toThrow(
      /not enabled/,
    );
    expect(client.createOrder).not.toHaveBeenCalled();
  });

  it('passes a preallocated bill code when creating with waybill number', async () => {
    const { prisma, client } = fixture();
    client.createOrder.mockResolvedValueOnce({
      billCode: 'UT0000346840348',
      txlogisticId: 'PH100001-1',
      createOrderTime: '2026-12-23 10:00:00',
      sortingCode: 'TST-TST001A',
    });
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(
      service.createWithWaybillForOrder(
        'order-1',
        fullItems,
        'UT0000346840348',
      ),
    ).resolves.toEqual({
      txlogisticid: 'PH100001-1',
      mailno: 'UT0000346840348',
      sortingcode: 'TST-TST001A',
      sortingNo: null,
    });
    expect(client.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ billCode: 'UT0000346840348' }),
    );
  });

  it('refuses to create a waybill for an online order whose payment has not been received', async () => {
    const { prisma, client } = fixture({
      paymentStatus: 'ONLINE_PENDING',
      payments: [{ method: 'SUNRATE', status: 'ONLINE_PENDING', amount: '2999.00' }],
    });
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.createForOrder('order-1', fullItems)).rejects.toThrow(
      /ONLINE_PAYMENT_NOT_PAID/,
    );
    expect(client.createOrder).not.toHaveBeenCalled();
  });

  it('builds a full COD order payload and returns the created waybill', async () => {
    const { prisma, client } = fixture();
    const service = new JtCargoWaybillService(prisma as never, client as never);
    const result = await service.createForOrder('order-1', fullItems);

    expect(client.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        txlogisticId: 'PH100001-1',
        orderType: '2',
        expressType: 'SC',
        serviceType: '01',
        deliveryType: '101',
        goodsType: 'bm000007',
        payType: 'CC_CASH',
        weight: '5.000',
        totalQuantity: 1,
        itemsValue: '2999.00',
        priceCurrency: 'PHP',
        operateType: 1,
        signReceipt: 0,
        remark: 'LUWAG COD Order PH100001',
        sender: {
          name: 'LUWAG Warehouse',
          postCode: '3016',
          mobile: '09684699658',
          phone: '09684699658',
          countryCode: 'PH',
          prov: 'BULACAN',
          city: 'BALAGTAS',
          area: 'BOROL 1ST',
          address: 'Unit 6 Test Warehouse',
        },
        receiver: {
          name: 'Buyer',
          postCode: '1100',
          mobile: '09170000000',
          phone: '09170000000',
          countryCode: 'PH',
          prov: 'METRO-MANILA',
          city: 'QUEZON-CITY',
          area: 'BAGONG LIPUNAN',
          address: '#12 Test St, Near church',
        },
        items: [
          {
            itemName: 'YD001DESK',
            englishName: 'YD001DESK',
            number: 2,
            itemValue: '2000.00',
            priceCurrency: 'PHP',
            desc: 'Walnut',
          },
          {
            itemName: 'YD0412KK50',
            englishName: 'YD0412KK50',
            number: 1,
            itemValue: '999.00',
            priceCurrency: 'PHP',
            desc: 'Black',
          },
        ],
      }),
    );
    expect(result).toEqual({
      txlogisticid: 'PH100001-1',
      mailno: '200000187863',
      sortingcode: 'TST-TST001A',
      sortingNo: null,
    });
  });

  it('rejects waybill creation when any item lacks a Qianyi SKU code', async () => {
    const base = baseOrder();
    const { prisma, client } = fixture({
      items: [
        base.items[0],
        {
          ...base.items[1],
          sku: { ...base.items[1].sku, qianyiSkuCode: null },
        },
      ],
    });
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.createForOrder('order-1', fullItems)).rejects.toThrow(
      /Missing Qianyi SKU code for J&T Cargo waybill: SC-CHAIR/,
    );
    expect(client.createOrder).not.toHaveBeenCalled();
  });

  it('resolves receiver short city names to the carrier dictionary spelling', async () => {
    const { prisma, client } = fixture({
      shippingAddress: {
        ...baseOrder().shippingAddress,
        province: 'Metro Manila',
        city: 'Quezon',
        barangay: 'Fairview',
        postalCode: '1118',
      },
    });
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await service.createForOrder('order-1', fullItems);
    expect(client.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        receiver: expect.objectContaining({
          prov: 'METRO-MANILA',
          city: 'QUEZON-CITY',
          area: 'FAIRVIEW',
        }),
      }),
    );
  });

  it('uses the profile monthly payment type for a prepaid order and no COD value', async () => {
    const { prisma, client } = fixture(
      { paymentStatus: 'PAID' },
      { paymentType: 2 },
    );
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await service.createForOrder('order-1', fullItems);
    expect(client.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        payType: 'PP_PM',
        remark: 'LUWAG Order PH100001 | PAID ONLINE',
        priceCurrency: 'PHP',
      }),
    );
    expect(client.createOrder.mock.calls[0][0]).not.toHaveProperty('itemsValue');
  });

  it.each([
    [1, 'PP_CASH'],
    [2, 'PP_PM'],
    [3, 'CC_CASH'],
  ])('maps profile paymentType %s to %s for prepaid orders', async (paymentType, expected) => {
    const { prisma, client } = fixture(
      { paymentStatus: 'PAID' },
      { paymentType },
    );
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await service.createForOrder('order-1', fullItems);
    expect(client.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ payType: expected }),
    );
  });

  it('labels a paid online order even when the payment row carries the paid status', async () => {
    const { prisma, client } = fixture({
      paymentStatus: 'PAID',
      payments: [{ method: 'AIRWALLEX', status: 'PAID', amount: '2999.00' }],
    });
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await service.createForOrder('order-1', fullItems);
    expect(client.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        remark: 'LUWAG Order PH100001 | PAID ONLINE',
      }),
    );
  });

  it('keeps the COD amount when payments contain COD outside COD_PENDING', async () => {
    const { prisma, client } = fixture({
      paymentStatus: 'COLLECTED',
      payments: [{ method: 'COD', status: 'COLLECTED', amount: '2999.00' }],
    });
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await service.createForOrder('order-1', fullItems);
    expect(client.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        payType: 'CC_CASH',
        itemsValue: '2999.00',
        remark: 'LUWAG COD Order PH100001',
      }),
    );
  });

  it('subscribes a new Cargo waybill to the documented trace nodes', async () => {
    const { prisma, client } = fixture();
    const service = new JtCargoWaybillService(prisma as never, client as never);

    await service.createForOrder('order-1', fullItems);

    expect(client.subscribeTrace).toHaveBeenCalledWith({
      list: [
        { traceNode: '1&3&4&5&6&12', waybillCode: '200000187863' },
      ],
    });
  });

  it('does not fail waybill creation when trace subscription fails', async () => {
    const { prisma, client } = fixture();
    client.subscribeTrace.mockRejectedValueOnce(new Error('subscribe down'));
    const service = new JtCargoWaybillService(prisma as never, client as never);

    await expect(service.createForOrder('order-1', fullItems)).resolves.toMatchObject({
      mailno: '200000187863',
    });
  });

  it('rejects a COD order when its payment amount does not match the order total', async () => {
    const { prisma, client } = fixture({
      payments: [{ method: 'COD', status: 'COD_PENDING', amount: '100.00' }],
    });
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.createForOrder('order-1', fullItems)).rejects.toThrow(
      /COD payment amount does not match order total/,
    );
    expect(client.createOrder).not.toHaveBeenCalled();
  });

  it('rejects a COD order with a zero amount instead of shipping zero-value COD', async () => {
    const { prisma, client } = fixture({ grandTotal: '0.00' });
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.createForOrder('order-1', fullItems)).rejects.toThrow(
      /COD order amount must be greater than zero/,
    );
    expect(client.createOrder).not.toHaveBeenCalled();
  });

  it('requires the full order and no existing shipments', async () => {
    const { prisma, client } = fixture();
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(
      service.createForOrder('order-1', [{ orderItemId: 'line-1', quantity: 2 }]),
    ).rejects.toThrow(/full order/);
    expect(client.createOrder).not.toHaveBeenCalled();

    const second = fixture({ shipments: [{ items: [{ quantity: 1 }] }] });
    const service2 = new JtCargoWaybillService(
      second.prisma as never,
      second.client as never,
    );
    await expect(
      service2.createForOrder('order-1', fullItems),
    ).rejects.toThrow(/no shipments/);
    expect(second.client.createOrder).not.toHaveBeenCalled();
  });

  it('requires a complete handover before creating a real waybill', async () => {
    const { prisma, client } = fixture({ handoverCompletedAt: null });
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.createForOrder('order-1', fullItems)).rejects.toThrow(
      /Handover is not complete/,
    );
    expect(client.createOrder).not.toHaveBeenCalled();

    prisma.orderHandoverEvent.findMany.mockResolvedValueOnce([
      {
        type: 'HANDED_OVER',
        items: fullItems,
      },
    ] as never);
    await expect(service.createForOrder('order-1', fullItems)).resolves.toMatchObject({
      mailno: '200000187863',
    });
  });

  it('rejects an incomplete sender profile or missing package weight', async () => {
    const { prisma, client } = fixture({}, { senderName: null });
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.createForOrder('order-1', fullItems)).rejects.toThrow(
      /sender profile/,
    );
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
    const service2 = new JtCargoWaybillService(
      noWeight.prisma as never,
      noWeight.client as never,
    );
    await expect(
      service2.createForOrder('order-1', fullItems),
    ).rejects.toThrow(/package weight/);
  });

  it('recovers an existing waybill by order number when create is duplicate', async () => {
    const { prisma, client } = fixture();
    client.createOrder.mockRejectedValueOnce(
      new JtCargoError('BUSINESS', '145003101', 'order exists'),
    );
    client.queryOrder.mockResolvedValueOnce([
      {
        txlogisticId: 'PH100001-1',
        billCode: '200000999999',
        sortingCode: 'TST-RECOVERED',
      },
    ]);
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.createForOrder('order-1', fullItems)).resolves.toEqual({
      txlogisticid: 'PH100001-1',
      mailno: '200000999999',
      sortingcode: 'TST-RECOVERED',
      sortingNo: null,
    });
    expect(client.queryOrder).toHaveBeenCalledWith({
      command: 1,
      serialNumber: ['PH100001-1'],
    });
    expect(client.subscribeTrace).toHaveBeenCalledWith({
      list: [
        { traceNode: '1&3&4&5&6&12', waybillCode: '200000999999' },
      ],
    });
  });

  it('wraps a gateway failure without changing the order', async () => {
    const { prisma, client } = fixture();
    client.createOrder.mockRejectedValueOnce(
      new JtCargoError('VALIDATION', '145003090', 'bad address'),
    );
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.createForOrder('order-1', fullItems)).rejects.toThrow(
      /J&T Cargo waybill creation failed: bad address/,
    );
  });
});

describe('JtCargoWaybillService.labelForShipment', () => {
  it('prints the PDF label for a Cargo shipment', async () => {
    const { prisma, client } = fixture();
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.labelForShipment('shipment-1')).resolves.toEqual({
      billCode: '200000187863',
      label: null,
      pdfBase64: 'JVBERi0=',
    });
    expect(client.printOrder).toHaveBeenCalledWith('200000187863');
  });

  it.each([
    ['another provider', { trackingProvider: 'JT_EXPRESS' }],
    ['no waybill number', { trackingNumber: null }],
    ['a cancelled waybill', { status: 'CANCELLED' }],
  ])('refuses %s', async (_label, overrides) => {
    const { prisma, client } = fixture();
    prisma.shipment.findUnique.mockResolvedValueOnce({
      id: 'shipment-1',
      orderId: 'order-1',
      status: 'SHIPPING',
      trackingProvider: 'JT_CARGO',
      trackingNumber: '200000187863',
      ...overrides,
    } as never);
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.labelForShipment('shipment-1')).rejects.toThrow();
    expect(client.printOrder).not.toHaveBeenCalled();
  });

  it('wraps a label printing failure', async () => {
    const { prisma, client } = fixture();
    client.printOrder.mockRejectedValueOnce(
      new JtCargoError('BUSINESS', '145003301', 'waybill not found'),
    );
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(service.labelForShipment('shipment-1')).rejects.toThrow(
      /J&T Cargo label printing failed/,
    );
  });
});

describe('JtCargoWaybillService.cancelForShipment', () => {
  it('cancels the Cargo order with bill code and transaction id', async () => {
    const { prisma, client } = fixture();
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(
      service.cancelForShipment('order-1', 'shipment-1', 'Customer cancelled'),
    ).resolves.toEqual({
      txlogisticid: 'PH100001-1',
      mailno: '200000187863',
    });
    expect(client.cancelOrder).toHaveBeenCalledWith({
      billCode: '200000187863',
      txlogisticId: 'PH100001-1',
      reason: 'Customer cancelled',
      orderType: '2',
    });
  });

  it('caps the cancellation reason at fifty characters', async () => {
    const { prisma, client } = fixture();
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await service.cancelForShipment('order-1', 'shipment-1', 'x'.repeat(80));
    expect(client.cancelOrder).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'x'.repeat(50) }),
    );
  });

  it.each([
    ['another provider', { trackingProvider: 'JT_EXPRESS' }],
    ['no carrier order number', { carrierOrderNumber: null }],
    ['no waybill number', { trackingNumber: null }],
    ['not shipping', { status: 'SIGNED' }],
  ])('refuses to cancel with %s', async (_label, overrides) => {
    const { prisma, client } = fixture();
    prisma.shipment.findFirst.mockResolvedValueOnce({
      id: 'shipment-1',
      status: 'SHIPPING',
      trackingProvider: 'JT_CARGO',
      carrierOrderNumber: 'PH100001-1',
      trackingNumber: '200000187863',
      ...overrides,
    } as never);
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(
      service.cancelForShipment('order-1', 'shipment-1', 'Customer cancelled'),
    ).rejects.toThrow();
    expect(client.cancelOrder).not.toHaveBeenCalled();
  });

  it('wraps a gateway cancellation failure', async () => {
    const { prisma, client } = fixture();
    client.cancelOrder.mockRejectedValueOnce(
      new JtCargoError('BUSINESS', '145003202', 'already cancelled'),
    );
    const service = new JtCargoWaybillService(prisma as never, client as never);
    await expect(
      service.cancelForShipment('order-1', 'shipment-1', 'Customer cancelled'),
    ).rejects.toThrow(/J&T Cargo waybill cancellation failed/);
  });
});
