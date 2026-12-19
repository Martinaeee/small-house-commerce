import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { OrdersService } from './orders.service.js';

function buildHarness() {
  const tx = {
    shipment: { findUnique: vi.fn(), update: vi.fn() },
    orderNote: { create: vi.fn(async () => ({})) },
  };
  const prisma = {
    $transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) =>
      callback(tx),
    ),
  };
  const service = new OrdersService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, prisma, tx };
}

describe('OrdersService.setShipmentCost', () => {
  it('records the actual cost on the shipment with a warehouse audit note', async () => {
    const { service, tx } = buildHarness();
    tx.shipment.findUnique.mockResolvedValue({ id: 'ship-1', orderId: 'order-1' });
    tx.shipment.update.mockImplementation(async ({ data }: { data: { shippingCost: unknown } }) => ({
      id: 'ship-1',
      shippingCost: data.shippingCost,
    }));

    const result = (await service.setShipmentCost('order-1', 'ship-1', '123.45', 'op-1')) as {
      id: string;
      shippingCost: Prisma.Decimal;
    };

    expect(tx.shipment.update).toHaveBeenCalledWith({
      where: { id: 'ship-1' },
      data: { shippingCost: new Prisma.Decimal('123.45') },
    });
    expect(String(result.shippingCost)).toBe('123.45');
    expect(tx.orderNote.create).toHaveBeenCalledWith({
      data: {
        orderId: 'order-1',
        userId: 'op-1',
        noteType: 'WAREHOUSE',
        content: 'Recorded the actual shipping cost ₱123.45',
      },
    });
  });

  it('clears the recorded cost and audits the clear', async () => {
    const { service, tx } = buildHarness();
    tx.shipment.findUnique.mockResolvedValue({ id: 'ship-1', orderId: 'order-1' });
    tx.shipment.update.mockResolvedValue({ id: 'ship-1', shippingCost: null });

    await service.setShipmentCost('order-1', 'ship-1', null, 'op-1');

    expect(tx.shipment.update).toHaveBeenCalledWith({
      where: { id: 'ship-1' },
      data: { shippingCost: null },
    });
    expect(tx.orderNote.create).toHaveBeenCalledWith({
      data: {
        orderId: 'order-1',
        userId: 'op-1',
        noteType: 'WAREHOUSE',
        content: 'Cleared the actual shipping cost',
      },
    });
  });

  it('rejects a shipment that does not belong to the order', async () => {
    const { service, tx } = buildHarness();
    tx.shipment.findUnique.mockResolvedValue({ id: 'ship-1', orderId: 'other-order' });

    await expect(
      service.setShipmentCost('order-1', 'ship-1', '12.00', 'op-1'),
    ).rejects.toThrow('Shipment not found');
    expect(tx.shipment.update).not.toHaveBeenCalled();
    expect(tx.orderNote.create).not.toHaveBeenCalled();
  });
});
