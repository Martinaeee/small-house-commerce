import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QianyiInboundService } from './qianyi-inbound.service.js';

function config(enabled: boolean, trackingProvider?: string) {
  return new ConfigService({ qianyi: {
    enabled: String(enabled), appId: 'test-app-id-0001', appSecret: 'test-secret-000000000000',
    shop: 'LUWAG- PH', warehouseId: 71537, warehouse: 'PH-DAVAO-01', logistics: 'SHIPDOC-STD',
    trackingProvider, localWarehouseId: 'warehouse-test',
  } });
}
function build(
  enabled = true,
  trackingProvider?: string,
  jtCost?: { enqueueFulfillment: (...args: unknown[]) => Promise<unknown> },
) {
  const prisma = { $transaction: vi.fn(), $queryRaw: vi.fn(async () => []), order: { findUnique: vi.fn(async () => null) } };
  const inventory = { consumeForOrder: vi.fn(async () => undefined) };
  const logistics = { record: vi.fn(async () => undefined) };
  return { prisma, inventory, logistics,
    service: new QianyiInboundService(prisma as never, inventory as never, logistics as never, config(enabled, trackingProvider), jtCost as never) };
}
const tx = { $queryRaw: vi.fn(async () => []), order: { findUnique: vi.fn(async () => null) } };

describe('QianyiInboundService', () => {
  it('does nothing at all while the integration is disabled', async () => {
    const { service, prisma } = build(false);
    await service.handle('PUSH_ODO_ORDER', { onlineOrderNumber: 'PH1', status: 'SHIPPED' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('does nothing when inbound authority is disabled', async () => {
    const prisma = {
      $transaction: vi.fn(),
      $queryRaw: vi.fn(async () => []),
      order: { findUnique: vi.fn(async () => null) },
    };
    const service = new QianyiInboundService(
      prisma as never,
      { consumeForOrder: vi.fn() } as never,
      { record: vi.fn() } as never,
      new ConfigService({ qianyi: {
        enabled: 'true', appId: 'test-app-id-0001', appSecret: 'test-secret-000000000000',
        shop: 'LUWAG- PH', warehouseId: 71537, warehouse: 'PH-DAVAO-01', logistics: 'SHIPDOC-STD',
        inboundEnabled: 'false',
      } }),
    );
    await service.handle('PUSH_ODO_ORDER', { onlineOrderNumber: 'PH1', status: 'SHIPPED' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('rejects a callback that names no order', async () => {
    const { service } = build();
    await expect(service.handle('PUSH_TRACKING_PACKAGE', { status: 'IN_TRANSIT' }, tx as never))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects conflicting order references instead of guessing one', async () => {
    const { service } = build();
    await expect(service.handle('PUSH_TRACKING_PACKAGE',
      { onlineOrderNumber: 'PH1', onlineOrderId: 'PH2', status: 'IN_TRANSIT' }, tx as never))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a callback for an order that does not exist locally', async () => {
    const { service } = build();
    await expect(service.handle('PUSH_TRACKING_PACKAGE',
      { onlineOrderNumber: 'PH-MISSING', status: 'IN_TRANSIT' }, tx as never))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  // Returns are not modelled yet, so a callback must not disappear: it lands
  // on the order as a SYSTEM note that an operator can act on.
  it('records a return callback as an order note', async () => {
    const { service } = build();
    const returnTx = { $queryRaw: vi.fn(async () => []),
      order: { findUnique: vi.fn(async () => ({ id: 'order-1' })) },
      orderNote: { create: vi.fn(async () => ({})) } };
    await service.handle('PUSH_RETURN_ORDER_INFO',
      { onlineOrderNumber: 'PH1', returnOrderNumber: 'R-9', status: 'RETURNED' }, returnTx as never);
    expect(returnTx.orderNote.create).toHaveBeenCalledTimes(1);
    const call = returnTx.orderNote.create.mock.calls[0][0] as { data: { orderId: string; content: string; noteType: string } };
    expect(call.data.orderId).toBe('order-1');
    expect(call.data.noteType).toBe('SYSTEM');
    expect(call.data.content).toContain('R-9');
  });

  it('acknowledges a return callback for an unknown order without failing it', async () => {
    const { service } = build();
    const unknownTx = { $queryRaw: vi.fn(async () => []), order: { findUnique: vi.fn(async () => null) },
      orderNote: { create: vi.fn(async () => ({})) } };
    await expect(service.handle('PUSH_RETURN_ORDER_INFO', { onlineOrderNumber: 'PH-MISSING' }, unknownTx as never))
      .resolves.toBeUndefined();
    expect(unknownTx.orderNote.create).not.toHaveBeenCalled();
  });

  function shippingTx(overrides: Partial<{
    trackingNumber: string | null;
    qianyiOutboundNumber: string | null;
    trackingProvider: 'JT_CARGO' | null;
    createdBy: string | null;
  }> = {}) {
    return { $queryRaw: vi.fn(async () => []),
      order: { findUnique: vi.fn(async () => ({ id: 'order-1', orderNumber: 'PH1', shipments: [
        { id: 'box-1', carrier: 'SHIPDOC', trackingNumber: null, qianyiOutboundNumber: 'OUTBOUND-TEST',
          trackingProvider: null, createdBy: null, ...overrides },
      ] })) },
      shipment: { update: vi.fn(async () => ({})) } };
  }

  // Qianyi-owned rows have an outbound number and no manual creator.
  it('stamps the configured provider when a Qianyi-owned shipment first learns its tracking number', async () => {
    const { service } = build(true, 'JT_CARGO');
    const txWithShipment = shippingTx();
    await service.handle('PUSH_SALES_ORDER_SHIPPING_INFO',
      { onlineOrderNumber: 'PH1', trackingNumber: 'JT-9' }, txWithShipment as never);
    expect(txWithShipment.shipment.update).toHaveBeenCalledWith({
      where: { id: 'box-1' },
      data: expect.objectContaining({ trackingNumber: 'JT-9', trackingProvider: 'JT_CARGO' }),
    });
  });

  it('leaves the provider unset without explicit configuration', async () => {
    const { service } = build();
    const txWithShipment = shippingTx();
    await service.handle('PUSH_SALES_ORDER_SHIPPING_INFO',
      { onlineOrderNumber: 'PH1', trackingNumber: 'JT-9' }, txWithShipment as never);
    expect(txWithShipment.shipment.update).toHaveBeenCalledWith({
      where: { id: 'box-1' },
      data: expect.objectContaining({ trackingProvider: null }),
    });
  });

  it('does not stamp the provider on a carrier-only change with an existing tracking number', async () => {
    const { service } = build(true, 'JT_CARGO');
    const txWithShipment = shippingTx({ trackingNumber: 'JT-9' });
    await service.handle('PUSH_SALES_ORDER_SHIPPING_INFO',
      { onlineOrderNumber: 'PH1', trackingNumber: 'JT-9', carrier: 'J&T' }, txWithShipment as never);
    expect(txWithShipment.shipment.update).toHaveBeenCalledWith({
      where: { id: 'box-1' },
      data: { carrier: 'J&T', trackingNumber: 'JT-9', trackingProvider: null },
    });
  });

  it.each([null, 'OUTBOUND-TEST'])('does not enroll a manual shipment when tracking is first learned (outbound=%s)', async (qianyiOutboundNumber) => {
    const { service } = build(true, 'JT_CARGO');
    const txWithShipment = shippingTx({ createdBy: 'operator-test', qianyiOutboundNumber });
    await service.handle('PUSH_SALES_ORDER_SHIPPING_INFO',
      { onlineOrderNumber: 'PH1', trackingNumber: 'JT-9', carrier: 'J&T' }, txWithShipment as never);
    expect(txWithShipment.shipment.update).toHaveBeenCalledWith({
      where: { id: 'box-1' },
      data: { carrier: 'J&T', trackingNumber: 'JT-9', trackingProvider: null },
    });
  });

  it('does not enroll a shipment without Qianyi ownership evidence even if the creator is null', async () => {
    const { service } = build(true, 'JT_CARGO');
    const txWithShipment = shippingTx({ qianyiOutboundNumber: null });
    await service.handle('PUSH_SALES_ORDER_SHIPPING_INFO',
      { onlineOrderNumber: 'PH1', trackingNumber: 'JT-9' }, txWithShipment as never);
    expect(txWithShipment.shipment.update).toHaveBeenCalledWith({
      where: { id: 'box-1' },
      data: { carrier: 'SHIPDOC', trackingNumber: 'JT-9', trackingProvider: null },
    });
  });

  it('preserves the explicit manual provider when Qianyi config is NONE', async () => {
    const { service } = build(true, 'NONE');
    const txWithShipment = shippingTx({ createdBy: 'operator-test', qianyiOutboundNumber: null, trackingProvider: 'JT_CARGO' });
    await service.handle('PUSH_SALES_ORDER_SHIPPING_INFO',
      { onlineOrderNumber: 'PH1', trackingNumber: 'JT-9' }, txWithShipment as never);
    expect(txWithShipment.shipment.update).toHaveBeenCalledWith({
      where: { id: 'box-1' },
      data: { carrier: 'SHIPDOC', trackingNumber: 'JT-9', trackingProvider: 'JT_CARGO' },
    });
  });

  function outboundTx() {
    return {
      $queryRaw: vi.fn(async () => []),
      order: {
        findUnique: vi.fn(async () => ({ id: 'order-1', orderNumber: 'PH1', orderStatus: 'CONFIRMED',
          confirmationStatus: 'CONFIRMED', shipments: [], riskFlags: [],
          items: [{ id: 'line-test', skuId: 'sku-test', quantity: 1, bundleSnapshot: null }] })),
        update: vi.fn(async () => ({})),
      },
      shipment: { findUnique: vi.fn(async () => null), create: vi.fn(async () => ({ id: 'box-1' })) },
      warehouse: { findUnique: vi.fn(async () => ({ id: 'warehouse-test', status: 'ACTIVE', country: 'PH' })) },
      qianyiSyncJob: { findUnique: vi.fn(async () => ({ attempts: 1, requestPayload: { _skuMapping: { 'line-test': 'SKU-TEST' } } })) },
      sku: { findMany: vi.fn(async () => [{ id: 'sku-test', isBundle: false }]) },
      qianyiWebhookEvent: { findMany: vi.fn(async () => []) },
      inventoryReservation: { findMany: vi.fn(async () => [{ warehouseId: 'warehouse-test' }]) },
      orderStatusHistory: { create: vi.fn(async () => ({})) },
    };
  }

  it.each([
    { configured: 'JT_CARGO', expected: 'JT_CARGO' },
    { configured: 'NONE', expected: null },
  ])('creates a Qianyi outbound shipment with provider=$expected for config=$configured', async ({ configured, expected }) => {
    const { service, inventory, logistics } = build(true, configured);
    const txWithOutbound = outboundTx();
    await service.handle('PUSH_ODO_ORDER',
      { onlineOrderNumber: 'PH1', orderNumber: 'OUTBOUND-TEST', status: 'SHIPPED',
        trackingNumber: 'JT-9', carrier: 'J&T', eventTime: '2026-11-30T01:00:00.000Z',
        skuList: [{ sku: 'SKU-TEST', quantity: 1 }] }, txWithOutbound as never);
    expect(txWithOutbound.shipment.create).toHaveBeenCalledWith({ data: {
      orderId: 'order-1', warehouseId: 'warehouse-test', carrier: 'J&T', trackingNumber: 'JT-9',
      qianyiOutboundNumber: 'OUTBOUND-TEST', shippedAt: new Date('2026-11-30T01:00:00.000Z'),
      items: { create: [{ orderItemId: 'line-test', quantity: 1 }] }, trackingProvider: expected,
    } });
    expect(inventory.consumeForOrder).toHaveBeenCalledWith(txWithOutbound, 'order-1', new Map([['sku-test', 1]]));
    expect(txWithOutbound.order.update).toHaveBeenCalledWith({ where: { id: 'order-1' }, data: { orderStatus: 'SHIPPING' } });
    expect(logistics.record).toHaveBeenCalledWith('order-1', 'box-1', expect.objectContaining({ normalizedStatus: 'SHIPPED' }), txWithOutbound);
  });

  it('queues a cost snapshot for the created outbound shipment', async () => {
    const jtCost = { enqueueFulfillment: vi.fn(async () => ({})) };
    const { service } = build(true, undefined, jtCost);
    const queueTx = { $queryRaw: vi.fn(async () => []), order: { findUnique: vi.fn(async () => null) } };
    await service.queueOutboundCost(queueTx as never, 'shipment-1');
    expect(jtCost.enqueueFulfillment).toHaveBeenCalledWith(queueTx, 'shipment-1');
  });
});
