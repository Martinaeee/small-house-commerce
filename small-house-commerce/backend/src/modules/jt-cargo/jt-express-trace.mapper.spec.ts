import { describe, expect, it, vi } from 'vitest';
import { mapJtExpressScan, mapJtExpressTrace } from './jt-express-trace.mapper.js';
import { JtExpressTraceService } from './jt-express-trace.service.js';

describe('mapJtExpressScan', () => {
  it('maps legacy JTS scan fields and classifies 113 Delivered as SIGNED', () => {
    const event = mapJtExpressScan(
      'JT-TEST-1',
      {
        scantime: '2026-10-13 13:59:41',
        scantype: 'Delivered',
        desc: 'delivered successfully',
        code: '113',
      },
      new Date('2026-10-13T06:00:00Z'),
    );
    expect(event).toMatchObject({
      source: 'JT_EXPRESS',
      normalizedStatus: 'SIGNED',
      externalStatus: 'Delivered',
      description: 'delivered successfully',
      scanCode: '113',
      scanType: 'Delivered',
      eventTime: new Date('2026-10-13T05:59:41.000Z'),
    });
    expect(event?.externalEventId).toHaveLength(64);
  });

  it.each([
    ['Picked Up', 'SHIPPED'],
    ['取件成功', 'SHIPPED'],
    ['Out for delivery', 'OUT_FOR_DELIVERY'],
    ['派送中', 'OUT_FOR_DELIVERY'],
    ['In Transit', 'IN_TRANSIT'],
    ['运输中', 'IN_TRANSIT'],
    ['Delivery Fail', 'FAILED_DELIVERY'],
    ['派件失败', 'FAILED_DELIVERY'],
    ['Return Initiated', 'RETURNING'],
    ['发起退件', 'RETURNING'],
    ['Returned', 'RETURNED'],
    ['退件成功', 'RETURNED'],
    ['Customs Hold', 'UNKNOWN'],
    ['Picked Up Fail', 'UNKNOWN'],
  ])('maps JTS scan type %s to %s', (scantype, expected) => {
    const event = mapJtExpressScan(
      'JT-TEST-1',
      {
        scantime: '2026-10-13 13:59:41',
        scantype,
        desc: scantype,
        code: '110',
      },
      new Date('2026-10-13T06:00:00Z'),
    );
    expect(event).toMatchObject({
      source: 'JT_EXPRESS',
      normalizedStatus: expected,
      scanType: scantype,
    });
  });

  it('returns null when the scan time is malformed', () => {
    expect(mapJtExpressScan('JT-TEST-1', { scantime: 'bad' }, new Date())).toBeNull();
  });

  it('produces the same fingerprint across repeated polls', () => {
    const scan = {
      scantime: '2026-10-13 13:59:41',
      scantype: 'Delivered',
      desc: 'done',
      code: '113',
    };
    const first = mapJtExpressScan('JT-TEST-1', scan, new Date('2026-10-13T06:00:00Z'));
    const second = mapJtExpressScan('JT-TEST-1', scan, new Date('2026-10-14T06:00:00Z'));
    expect(first?.externalEventId).toBe(second?.externalEventId);
  });
});

describe('mapJtExpressTrace', () => {
  it('maps valid details and reports malformed ones as skipped', () => {
    const mapped = mapJtExpressTrace(
      {
        billCode: 'JT-TEST-1',
        details: [
          { scantime: '2026-10-13 13:59:41', desc: 'A' },
          { scantime: 'bad', desc: 'B' },
        ],
      },
      new Date(),
    );
    expect(mapped.events).toHaveLength(1);
    expect(mapped.skipped).toBe(1);
  });
});

describe('JtExpressTraceService.ingest', () => {
  it('records events only for a shipment tracked by JT_EXPRESS', async () => {
    const record = vi.fn(async () => ({ id: 'event-1' }));
    const findFirst = vi.fn(async () => ({
      id: 'shipment-1',
      orderId: 'order-1',
    }));
    const service = new JtExpressTraceService(
      { shipment: { findFirst } } as never,
      { record } as never,
    );
    const result = await service.ingest({
      billCode: 'JT-TEST-1',
      details: [{ scantime: '2026-10-13 13:59:41', desc: 'A' }],
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { trackingNumber: 'JT-TEST-1', trackingProvider: 'JT_EXPRESS' },
      }),
    );
    expect(result).toEqual({ inserted: 1, skipped: 0 });
    expect(record).toHaveBeenCalledWith(
      'order-1',
      'shipment-1',
      expect.objectContaining({ normalizedStatus: 'UNKNOWN', source: 'JT_EXPRESS' }),
      undefined,
    );
  });

  it('ignores a bill code with no matching shipment', async () => {
    const service = new JtExpressTraceService(
      { shipment: { findFirst: vi.fn(async () => null) } } as never,
      { record: vi.fn() } as never,
    );
    await expect(service.ingest({ billCode: 'MISSING', details: [] }))
      .resolves.toEqual({ inserted: 0, skipped: 0 });
  });

  it('signs the shipment and order when a 113 Delivered scan arrives', async () => {
    const record = vi.fn(async () => ({ id: 'event-1' }));
    const shipmentUpdate = vi.fn(async () => ({ status: 'SIGNED' }));
    const orderUpdate = vi.fn(async () => ({ orderStatus: 'SIGNED' }));
    const tx = {
      $queryRaw: vi.fn(async () => []),
      order: {
        findUnique: vi.fn(async () => ({
          id: 'order-1',
          orderStatus: 'SHIPPING',
          items: [{ id: 'line-1', quantity: 1 }],
          shipments: [
            {
              id: 'shipment-1',
              status: 'SHIPPING',
              carrier: 'J&T Express',
              trackingNumber: 'JT-TEST-1',
              items: [{ orderItemId: 'line-1', quantity: 1 }],
            },
          ],
        })),
        update: orderUpdate,
      },
      shipment: { update: shipmentUpdate },
      returnAcceptanceItem: { findMany: vi.fn(async () => []) },
      orderStatusHistory: { create: vi.fn(async () => ({})) },
      orderNote: { create: vi.fn(async () => ({})) },
    };
    const prisma = {
      shipment: {
        findFirst: vi.fn(async () => ({ id: 'shipment-1', orderId: 'order-1' })),
      },
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    };
    const service = new JtExpressTraceService(
      prisma as never,
      { record } as never,
    );
    await service.ingest({
      billCode: 'JT-TEST-1',
      details: [
        { scantime: '2026-10-13 13:59:41', scantype: 'Delivered', desc: 'done', code: '113' },
      ],
    });

    expect(record).toHaveBeenCalledWith(
      'order-1',
      'shipment-1',
      expect.objectContaining({ normalizedStatus: 'SIGNED', source: 'JT_EXPRESS' }),
      undefined,
    );
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(shipmentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'shipment-1' },
        data: expect.objectContaining({ status: 'SIGNED' }),
      }),
    );
    expect(orderUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1' },
        data: { orderStatus: 'SIGNED' },
      }),
    );
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ newStatus: 'SIGNED', source: 'SYSTEM' }),
      }),
    );
  });

  it('does not try to sign an order that is not SHIPPING', async () => {
    const record = vi.fn(async () => ({ id: 'event-1' }));
    const tx = {
      $queryRaw: vi.fn(async () => []),
      order: {
        findUnique: vi.fn(async () => ({
          id: 'order-1',
          orderStatus: 'CANCELLED',
          shipments: [{ id: 'shipment-1', status: 'CANCELLED' }],
        })),
        update: vi.fn(),
      },
      shipment: { update: vi.fn() },
    };
    const prisma = {
      shipment: {
        findFirst: vi.fn(async () => ({ id: 'shipment-1', orderId: 'order-1' })),
      },
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    };
    const service = new JtExpressTraceService(
      prisma as never,
      { record } as never,
    );
    await service.ingest({
      billCode: 'JT-TEST-1',
      details: [
        { scantime: '2026-10-13 13:59:41', scantype: 'Delivered', desc: 'done', code: '113' },
      ],
    });
    expect(tx.shipment.update).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
  });
});
