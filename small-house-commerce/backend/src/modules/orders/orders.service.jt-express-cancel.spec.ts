import { describe, expect, it, vi } from 'vitest';
import { OrdersService } from './orders.service.js';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const SHIP_ID = '33333333-3333-4333-8333-333333333333';
const SKU_ID = '00000000-0000-4000-8000-0000000000a1';

function expressOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: ORDER_ID,
    orderNumber: 'PH100001',
    orderStatus: 'SHIPPING',
    confirmationStatus: 'CONFIRMED',
    customerId: 'cust-1',
    grandTotal: '199.00',
    items: [
      {
        id: 'line-1',
        skuId: SKU_ID,
        skuCodeSnapshot: 'CHAIR-1',
        productNameSnapshot: 'Chair',
        quantity: 2,
        bundleSnapshot: null,
      },
    ],
    shipments: [
      {
        id: SHIP_ID,
        warehouseId: 'wh-1',
        carrier: 'J&T Express',
        trackingNumber: 'JT000000000001',
        trackingProvider: 'JT_EXPRESS',
        carrierOrderNumber: 'PH100001-1',
        status: 'SHIPPING',
        items: [{ orderItemId: 'line-1', quantity: 2 }],
      },
    ],
    returnAcceptances: [],
    ...overrides,
  };
}

function harness(options: {
  order?: Record<string, unknown>;
  cancelForShipment?: (...args: unknown[]) => Promise<unknown>;
} = {}) {
  const order = options.order ?? expressOrder();
  const tx: Record<string, any> = {
    $queryRaw: vi.fn(async () => []),
    $executeRaw: vi.fn(async () => 0),
    sunratePaymentAttempt: { findFirst: vi.fn(async () => null) },
    order: {
      findUnique: vi.fn(async () => order),
      update: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: ORDER_ID,
        ...args.data,
      })),
    },
    shipment: {
      update: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: SHIP_ID,
        ...args.data,
      })),
    },
    inventory: { update: vi.fn(async () => ({})) },
    inventoryMovement: { create: vi.fn(async () => ({})) },
    orderStatusHistory: { create: vi.fn(async () => ({})) },
    orderNote: { create: vi.fn(async () => ({})) },
  };
  const prisma = {
    $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
  };
  const inventory = {
    releaseForOrder: vi.fn(async () => []),
  };
  const qianyi = {
    cancelWithin: vi.fn(async () => undefined),
  };
  const jtExpressWaybill = {
    cancelForShipment:
      options.cancelForShipment ??
      vi.fn(async () => ({
        txlogisticid: 'PH100001-1',
        mailno: 'JT000000000001',
      })),
  };
  const service = new OrdersService(
    prisma as never,
    inventory as never,
    {} as never,
    {} as never,
    {} as never,
    { deliverClaims: vi.fn(async () => undefined) } as never,
    undefined,
    qianyi as never,
    undefined,
    undefined,
    undefined,
    jtExpressWaybill as never,
  );
  return { service, tx, prisma, inventory, qianyi, jtExpressWaybill, order };
}

describe('OrdersService.cancel for a shipped J&T Express waybill', () => {
  it('cancels the waybill, order and restores shipped stock', async () => {
    const { service, tx, qianyi, jtExpressWaybill } = harness();

    const result = await service.cancel(ORDER_ID, 'operator-1', {
      reasonCode: 'CUSTOMER_NOT_NEEDED',
      note: 'Customer changed mind',
    });

    expect(jtExpressWaybill.cancelForShipment).toHaveBeenCalledWith(
      ORDER_ID,
      SHIP_ID,
      'Customer changed mind',
    );
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: ORDER_ID },
      data: { orderStatus: 'CANCELLED', cancelReason: 'CUSTOMER_NOT_NEEDED' },
    });
    expect(tx.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: SHIP_ID },
        data: expect.objectContaining({ status: 'CANCELLED' }),
      }),
    );
    expect(tx.inventory.update).toHaveBeenCalledWith({
      where: { skuId_warehouseId: { skuId: SKU_ID, warehouseId: 'wh-1' } },
      data: { onHand: { increment: 2 } },
    });
    expect(tx.inventoryMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        skuId: SKU_ID,
        warehouseId: 'wh-1',
        movementType: 'RETURN_RESTOCK',
        quantity: 2,
        referenceType: 'SHIPMENT_CANCELLATION',
        referenceId: SHIP_ID,
        operatorId: 'operator-1',
      }),
    });
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          newStatus: 'CANCELLED',
          comment: expect.stringContaining('JT000000000001'),
        }),
      }),
    );
    expect(tx.orderNote.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orderId: ORDER_ID,
          noteType: 'SYSTEM',
          content: expect.stringContaining('waybill'),
        }),
      }),
    );
    expect(qianyi.cancelWithin).toHaveBeenCalledWith(tx, ORDER_ID, 'operator-1');
    expect(result).toMatchObject({ orderStatus: 'CANCELLED' });
  });

  it('uses the cancellation reason code when no note is supplied', async () => {
    const { service, jtExpressWaybill } = harness();
    await service.cancel(ORDER_ID, 'operator-1', {
      reasonCode: 'UNREACHABLE',
    });
    expect(jtExpressWaybill.cancelForShipment).toHaveBeenCalledWith(
      ORDER_ID,
      SHIP_ID,
      'unreachable',
    );
  });

  it.each([
    ['a shipment without a tracking provider', { shipments: [{ ...expressOrder().shipments[0], trackingProvider: null }] }],
    ['a shipment without a carrier order number', { shipments: [{ ...expressOrder().shipments[0], carrierOrderNumber: null }] }],
    [
      'multiple shipments',
      {
        shipments: [
          expressOrder().shipments[0],
          { ...expressOrder().shipments[0], id: '33333333-3333-4333-8333-333333333334' },
        ],
      },
    ],
    [
      'a partial shipment',
      {
        items: [{ ...expressOrder().items[0], quantity: 3 }],
      },
    ],
    ['a return acceptance', { returnAcceptances: [{ id: 'return-1' }] }],
  ])('refuses to cancel a shipped order with %s', async (_label, overrides) => {
    const { service, tx, jtExpressWaybill } = harness({
      order: expressOrder(overrides),
    });
    await expect(service.cancel(ORDER_ID, 'operator-1')).rejects.toThrow(
      /Shipped orders cannot be cancelled/,
    );
    expect(jtExpressWaybill.cancelForShipment).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('does not change local state when the gateway rejects cancellation', async () => {
    const { service, tx } = harness({
      cancelForShipment: vi.fn(async () => {
        throw new Error('J&T Express waybill cancellation failed: B055');
      }),
    });
    await expect(service.cancel(ORDER_ID, 'operator-1')).rejects.toThrow(
      /waybill cancellation failed/,
    );
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.shipment.update).not.toHaveBeenCalled();
    expect(tx.inventory.update).not.toHaveBeenCalled();
  });
});
