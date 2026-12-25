import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { JtCargoOrdersService } from './jt-cargo-orders.service.js';

function setup(
  rows: Array<Record<string, unknown>> = [sampleRow()],
  shipments: Array<Record<string, unknown>> = [],
) {
  const client = {
    queryOrder: vi.fn(async () => rows),
  };
  const prisma = {
    shipment: {
      findMany: vi.fn(async () => shipments),
    },
  };
  return {
    client,
    prisma,
    service: new JtCargoOrdersService(client as never, prisma as never),
  };
}

function sampleRow(overrides: Record<string, unknown> = {}) {
  return {
    customerId: 'customer-secret',
    orderNumber: 1004283642815459300,
    txlogisticId: 'PH100025-1',
    billCode: '200005071099',
    orderStatus: 101,
    orderType: '2',
    expressType: 'SC',
    serviceType: '01',
    deliveryType: '101',
    payType: 'CC_CASH',
    sortingCode: '248-SRO001A',
    createOrderTime: '2026-12-25T14:03:39',
    updateOrderTime: '2026-12-25T14:03:39',
    weight: 5,
    totalQuantity: 1,
    itemsValue: 2999,
    priceCurrency: 'PHP',
    remark: 'Order PH100025',
    reason: '',
    sender: { name: 'Sender Name', phone: '09000000000' },
    receiver: { name: 'Receiver Name', phone: '09000000001' },
    ...overrides,
  };
}

describe('JtCargoOrdersService', () => {
  it('searches by customer order number with command 1 and links the local order', async () => {
    const { service, client, prisma } = setup([sampleRow()], [
      {
        carrierOrderNumber: 'PH100025-1',
        trackingNumber: '200005071099',
        order: { id: 'order-uuid', orderNumber: 'PH100025', orderStatus: 'SHIPPING' },
      },
    ]);

    const result = await service.list({ query: '  PH100025-1  ' });

    expect(client.queryOrder).toHaveBeenCalledWith({
      command: 1,
      serialNumber: ['PH100025-1'],
    });
    expect(prisma.shipment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          trackingProvider: 'JT_CARGO',
          OR: expect.arrayContaining([
            { carrierOrderNumber: { in: ['PH100025-1'] } },
            { trackingNumber: { in: ['200005071099'] } },
          ]),
        }),
      }),
    );
    expect(result).toEqual({
      mode: 'search',
      query: 'PH100025-1',
      startDate: null,
      endDate: null,
      page: 1,
      pageSize: 20,
      hasMore: false,
      rows: [
        {
          txlogisticId: 'PH100025-1',
          billCode: '200005071099',
          orderStatus: '101',
          sortingCode: '248-SRO001A',
          expressType: 'SC',
          serviceType: '01',
          deliveryType: '101',
          payType: 'CC_CASH',
          createOrderTime: '2026-12-25T14:03:39',
          updateOrderTime: '2026-12-25T14:03:39',
          weight: '5',
          totalQuantity: 1,
          itemsValue: '2999',
          currency: 'PHP',
          remark: 'Order PH100025',
          reason: null,
          localOrderId: 'order-uuid',
          localOrderNumber: 'PH100025',
          localOrderStatus: 'SHIPPING',
        },
      ],
    });
    // Never forward customer identifiers or sender/receiver PII to the admin UI.
    expect(JSON.stringify(result)).not.toContain('customer-secret');
    expect(JSON.stringify(result)).not.toContain('Sender Name');
    expect(JSON.stringify(result)).not.toContain('Receiver Name');
  });

  it('searches by numeric waybill number with command 2', async () => {
    const { service, client } = setup();

    const result = await service.list({ query: '200005071099' });

    expect(client.queryOrder).toHaveBeenCalledWith({
      command: 2,
      serialNumber: ['200005071099'],
    });
    expect(result.mode).toBe('search');
  });

  it('queries a date range with command 3 and maps pagination flags', async () => {
    const { service, client } = setup(
      Array.from({ length: 2 }, (_, index) =>
        sampleRow({ txlogisticId: `PH100025-${index + 1}`, billCode: `20000507109${index}` }),
      ),
    );

    const result = await service.list({
      startDate: '2026-12-24',
      endDate: '2026-12-25',
      page: 1,
      pageSize: 2,
    });

    expect(client.queryOrder).toHaveBeenCalledWith({
      command: 3,
      startDate: '2026-12-24 00:00:00',
      endDate: '2026-12-25 23:59:59',
      current: 1,
      size: 2,
    });
    expect(result).toMatchObject({
      mode: 'range',
      query: null,
      startDate: '2026-12-24',
      endDate: '2026-12-25',
      page: 1,
      pageSize: 2,
      hasMore: true,
    });
    expect(result.rows.map((row) => row.txlogisticId)).toEqual([
      'PH100025-1',
      'PH100025-2',
    ]);
  });

  it('defaults to the last seven Manila days when no keyword or date range is sent', async () => {
    const { service, client } = setup([]);

    const result = await service.list({}, new Date('2026-12-25T16:30:00Z'));

    // 2026-12-25T16:30Z is already 2026-12-26 00:30 in Manila.
    expect(client.queryOrder).toHaveBeenCalledWith({
      command: 3,
      startDate: '2026-12-20 00:00:00',
      endDate: '2026-12-26 23:59:59',
      current: 1,
      size: 20,
    });
    expect(result).toMatchObject({
      mode: 'range',
      startDate: '2026-12-20',
      endDate: '2026-12-26',
      hasMore: false,
    });
  });

  it('rejects malformed or overly wide date ranges', async () => {
    const { service, client } = setup([]);

    await expect(
      service.list({ startDate: '2026-13-01', endDate: '2026-12-31' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.list({ startDate: '2026-12-25', endDate: '2026-12-24' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.list({ startDate: '2026-11-01', endDate: '2026-12-25' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.queryOrder).not.toHaveBeenCalled();
  });
});
