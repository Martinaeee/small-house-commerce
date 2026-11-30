import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QianyiInboundService } from './qianyi-inbound.service.js';

function config(enabled: boolean, trackingProvider?: string) {
  return new ConfigService({ qianyi: {
    enabled: String(enabled), appId: 'test-app-id-0001', appSecret: 'test-secret-000000000000',
    shop: 'LUWAG- PH', warehouseId: 71537, warehouse: 'PH-DAVAO-01', logistics: 'SHIPDOC-STD',
    trackingProvider,
  } });
}
function build(enabled = true, trackingProvider?: string) {
  const prisma = { $transaction: vi.fn(), $queryRaw: vi.fn(async () => []), order: { findUnique: vi.fn(async () => null) } };
  return { prisma, service: new QianyiInboundService(prisma as never, {} as never, {} as never, config(enabled, trackingProvider)) };
}
const tx = { $queryRaw: vi.fn(async () => []), order: { findUnique: vi.fn(async () => null) } };

describe('QianyiInboundService', () => {
  it('does nothing at all while the integration is disabled', async () => {
    const { service, prisma } = build(false);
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

  function shippingTx() {
    return { $queryRaw: vi.fn(async () => []),
      order: { findUnique: vi.fn(async () => ({ id: 'order-1', orderNumber: 'PH1', shipments: [
        { id: 'box-1', carrier: 'SHIPDOC', trackingNumber: null, qianyiOutboundNumber: null, trackingProvider: null },
      ] })) },
      shipment: { update: vi.fn(async () => ({})) } };
  }

  // The provider is explicit config, never inferred from the free-text carrier.
  it('stamps the configured provider when a tracking number is first learned', async () => {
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
});
