import { describe, expect, it, vi } from 'vitest';
import { JtTraceService } from './jt-trace.service.js';

describe('JtTraceService.ingest', () => {
  it('records every mapped event and reports malformed details', async () => {
    const record = vi.fn(async () => ({ id: 'event-1' }));
    const findFirst = vi.fn(async () => ({
      id: 'shipment-1', orderId: 'order-1', trackingNumber: 'JT-TEST-1',
    }));
    const service = new JtTraceService(
      { shipment: { findFirst } } as never,
      { record } as never,
    );
    const result = await service.ingest({
      billCode: 'JT-TEST-1',
      details: [
        { scanTime: '2026-05-09 09:57:32', desc: 'A' },
        { scanTime: 'bad', desc: 'B' },
      ],
    });
    expect(result).toEqual({ inserted: 1, skipped: 1 });
    expect(record).toHaveBeenCalledWith(
      'order-1',
      'shipment-1',
      expect.objectContaining({ normalizedStatus: 'UNKNOWN', source: 'JT_CARGO' }),
      undefined,
    );
  });

  it('ignores a bill code with no matching shipment', async () => {
    const service = new JtTraceService(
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
              carrier: 'J&T Cargo',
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
    const service = new JtTraceService(
      prisma as never,
      { record } as never,
    );
    await service.ingest({
      billCode: 'JT-TEST-1',
      details: [
        { scanTime: '2026-05-09 09:57:32', scanCode: '113', scanType: 'Delivered', desc: 'Delivered' },
      ],
    });

    expect(record).toHaveBeenCalledWith(
      'order-1',
      'shipment-1',
      expect.objectContaining({ normalizedStatus: 'SIGNED', source: 'JT_CARGO' }),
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
    const service = new JtTraceService(
      prisma as never,
      { record } as never,
    );
    await service.ingest({
      billCode: 'JT-TEST-1',
      details: [
        { scanTime: '2026-05-09 09:57:32', scanCode: '113', scanType: 'Delivered', desc: 'Delivered' },
      ],
    });
    expect(tx.shipment.update).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
  });
});
