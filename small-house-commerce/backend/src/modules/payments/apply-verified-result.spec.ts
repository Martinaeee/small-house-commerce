import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { ApplyVerifiedResultService } from './apply-verified-result.service.js';

const ATTEMPT = {
  id: 'attempt-1',
  orderId: 'order-1',
  channel: 'gcash',
  env: 'test',
  merchantId: 'TEST34453112600',
  merchantOrderNum: 'AT20261120100000001234',
  amount: new Prisma.Decimal('199.00'),
  currency: 'PHP',
  transId: null,
  cardBrand: null,
  cardLast4: null,
  status: 'PENDING',
  lastResult: { metaConsent: true, fbp: 'fb.1.2.abc' },
};

const ORDER = {
  id: 'order-1',
  orderNumber: 'PH100030',
  orderStatus: 'NEW',
  paymentStatus: 'ONLINE_PENDING',
  grandTotal: new Prisma.Decimal('199.00'),
  payments: [{ id: 'pay-1', status: 'ONLINE_PENDING', paidAt: null }],
  items: [] as Array<Record<string, unknown>>,
};

const RESULT = {
  merchantOrderNum: 'AT20261120100000001234',
  transId: 'trans-1',
  respCode: '00',
  amount: '199.00',
  currency: 'PHP',
  paymentBrand: 'gcash',
  gwTime: '20261120080000',
  merId: 'TEST34453112600',
  transType: 'PURC',
  source: 'NOTIFY' as const,
};

function harness(options: {
  attempt?: Record<string, unknown>;
  order?: Record<string, unknown>;
  inventory?: Record<string, unknown>;
} = {}) {
  const attempt = { ...ATTEMPT, ...(options.attempt ?? {}) };
  const order = { ...ORDER, ...(options.order ?? {}) };
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    $queryRaw: vi.fn(async () => []),
    sunratePaymentAttempt: {
      findUnique: vi.fn(async () => attempt),
      update: vi.fn(async (args: { data: Record<string, unknown> }) => ({ ...attempt, ...args.data })),
    },
    order: {
      findUnique: vi.fn(async () => order),
      update: vi.fn(async (args: { data: Record<string, unknown> }) => ({ ...order, ...args.data })),
    },
    payment: {
      update: vi.fn(async (args: { data: Record<string, unknown> }) => ({ ...order.payments[0], ...args.data })),
    },
    inventoryReservation: { findFirst: vi.fn(async () => null) },
    orderStatusHistory: { create: vi.fn(async () => ({})) },
    orderNote: { create: vi.fn(async () => ({})) },
  };
  const prisma = {
    $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
  };
  const service = new ApplyVerifiedResultService(
    prisma as never,
    undefined,
    undefined,
    options.inventory as never,
  );
  return { service, tx, attempt, order };
}

function inventoryStub(outcome: Record<string, unknown> = { reserved: true }) {
  return {
    defaultWarehouse: vi.fn(async () => ({ id: 'wh-1' })),
    reserveOrderIfAvailable: vi.fn(async () => outcome),
    releaseForOrder: vi.fn(async () => []),
  };
}

describe('ApplyVerifiedResultService', () => {
  it('marks the payment, the order and the attempt as paid', async () => {
    const { service, tx } = harness();

    const outcome = await service.applyVerifiedResult(RESULT);

    expect(outcome).toBe('APPLIED');
    expect(tx.payment.update).toHaveBeenCalledWith({
      where: { id: 'pay-1' },
      data: { status: 'PAID', paidAt: new Date('2026-11-20T00:00:00Z') },
    });
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { paymentStatus: 'PAID' },
    });
    const attemptUpdate = tx.sunratePaymentAttempt.update.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(attemptUpdate.data.status).toBe('SUCCEEDED');
    expect(attemptUpdate.data.transId).toBe('trans-1');
    expect(attemptUpdate.data.cardBrand).toBe('gcash');
    // The checkout facts must survive: the Purchase event still needs them.
    expect((attemptUpdate.data.lastResult as Record<string, unknown>).metaConsent).toBe(true);
  });

  it('ignores a second delivery of the same notification', async () => {
    const { service, tx } = harness({
      attempt: { status: 'SUCCEEDED', transId: 'trans-1' },
      order: { paymentStatus: 'PAID' },
    });

    const outcome = await service.applyVerifiedResult(RESULT);

    expect(outcome).toBe('DUPLICATE');
    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('never downgrades a paid order on a late failure notification', async () => {
    const { service, tx } = harness({
      attempt: { status: 'SUCCEEDED', transId: 'trans-1' },
      order: { paymentStatus: 'PAID' },
    });

    const outcome = await service.applyVerifiedResult({ ...RESULT, respCode: '01' });

    expect(outcome).toBe('IGNORED_LATE_FAILURE');
    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.sunratePaymentAttempt.update).not.toHaveBeenCalled();
  });

  it('treats a late failure without an amount on a paid order as a late failure, not a review', async () => {
    const { service, tx } = harness({
      attempt: { status: 'SUCCEEDED', transId: 'trans-1' },
      order: { paymentStatus: 'PAID' },
    });

    // Failure notifications do not always carry the amount; that must not
    // turn a paid attempt into a REVIEW row.
    const outcome = await service.applyVerifiedResult({ ...RESULT, respCode: '01', amount: '' });

    expect(outcome).toBe('IGNORED_LATE_FAILURE');
    expect(tx.sunratePaymentAttempt.update).not.toHaveBeenCalled();
  });

  it('treats a duplicate success without an amount as a duplicate, not a review', async () => {
    const { service, tx } = harness({
      attempt: { status: 'SUCCEEDED', transId: 'trans-1' },
      order: { paymentStatus: 'PAID' },
    });

    const outcome = await service.applyVerifiedResult({ ...RESULT, amount: '' });

    expect(outcome).toBe('DUPLICATE');
    expect(tx.sunratePaymentAttempt.update).not.toHaveBeenCalled();
  });

  it('records a late success on a cancelled order as review, not paid', async () => {
    const { service, tx } = harness({ order: { orderStatus: 'CANCELLED' } });

    const outcome = await service.applyVerifiedResult(RESULT);

    expect(outcome).toBe('REVIEW');
    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
    const attemptUpdate = tx.sunratePaymentAttempt.update.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(attemptUpdate.data.status).toBe('REVIEW');
  });

  it('refuses a notification whose amount does not match the order', async () => {
    const { service, tx } = harness();

    const outcome = await service.applyVerifiedResult({ ...RESULT, amount: '1.00' });

    expect(outcome).toBe('REVIEW');
    expect(tx.payment.update).not.toHaveBeenCalled();
    const attemptUpdate = tx.sunratePaymentAttempt.update.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(attemptUpdate.data.status).toBe('REVIEW');
  });

  it('refuses a notification that names another merchant', async () => {
    const { service, tx } = harness();

    const outcome = await service.applyVerifiedResult({ ...RESULT, merId: 'SOMEONE_ELSE' });

    expect(outcome).toBe('REVIEW');
    expect(tx.payment.update).not.toHaveBeenCalled();
  });

  it('refuses a notification for another currency or transaction type', async () => {
    const { service } = harness();

    expect(await service.applyVerifiedResult({ ...RESULT, currency: 'USD' })).toBe('REVIEW');
    expect(await service.applyVerifiedResult({ ...RESULT, transType: 'REFD' })).toBe('REVIEW');
  });

  it('refuses a brand that does not belong to the channel', async () => {
    const { service } = harness({ attempt: { channel: 'bpi' } });

    expect(await service.applyVerifiedResult({ ...RESULT, paymentBrand: 'visa' })).toBe('REVIEW');
  });

  it('marks a failed payment as failed', async () => {
    const { service, tx } = harness();

    const outcome = await service.applyVerifiedResult({ ...RESULT, respCode: '01' });

    expect(outcome).toBe('APPLIED');
    expect(tx.payment.update).toHaveBeenCalledWith({
      where: { id: 'pay-1' },
      data: { status: 'FAILED' },
    });
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { paymentStatus: 'FAILED' },
    });
  });

  it('locks the merchant order number so two deliveries cannot race', async () => {
    const { service, tx } = harness();

    await service.applyVerifiedResult(RESULT);

    expect(tx.$executeRaw).toHaveBeenCalled();
  });

  it('reserves the ordered stock once the payment is verified', async () => {
    const inventory = inventoryStub();
    const { service, tx } = harness({
      order: { items: [{ skuId: 'sku-1', quantity: 2, unitPrice: new Prisma.Decimal('99.50'), bundleSnapshot: null }] },
      inventory,
    });

    const outcome = await service.applyVerifiedResult(RESULT);

    expect(outcome).toBe('APPLIED');
    expect(inventory.reserveOrderIfAvailable).toHaveBeenCalledWith(
      tx,
      [{ skuId: 'sku-1', quantity: 2 }],
      'wh-1',
      'order-1',
    );
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { paymentStatus: 'PAID' },
    });
    expect(tx.orderStatusHistory.create).not.toHaveBeenCalled();
    expect(tx.orderNote.create).not.toHaveBeenCalled();
  });

  it('reserves the physical components of a Bundle line from its frozen snapshot', async () => {
    const inventory = inventoryStub();
    const { service } = harness({
      order: {
        items: [{
          skuId: 'bundle-sku',
          quantity: 1,
          unitPrice: new Prisma.Decimal('99.50'),
          bundleSnapshot: {
            version: 1,
            bundleSkuId: 'bundle-sku',
            bundleSkuCode: 'B-1',
            components: [{
              componentSkuId: 'comp-a',
              skuCode: 'A',
              productName: 'Chair',
              variantName: 'Default',
              quantity: 2,
              totalQuantity: 2,
              position: 0,
            }],
          },
        }],
      },
      inventory,
    });

    await service.applyVerifiedResult(RESULT);

    expect(inventory.reserveOrderIfAvailable).toHaveBeenCalledWith(
      expect.anything(),
      [{ skuId: 'comp-a', quantity: 2 }],
      'wh-1',
      'order-1',
    );
  });

  it('does not reserve again when the order already holds an active reservation', async () => {
    const inventory = inventoryStub();
    const { service, tx } = harness({
      order: { items: [{ skuId: 'sku-1', quantity: 1, unitPrice: new Prisma.Decimal('199.00'), bundleSnapshot: null }] },
      inventory,
    });
    tx.inventoryReservation.findFirst.mockResolvedValueOnce({ id: 'res-1' } as never);

    const outcome = await service.applyVerifiedResult(RESULT);

    expect(outcome).toBe('APPLIED');
    expect(inventory.reserveOrderIfAvailable).not.toHaveBeenCalled();
  });

  it('flags a paid order ABNORMAL instead of failing the payment when stock is gone', async () => {
    const inventory = inventoryStub({
      reserved: false,
      shortfalls: [{ skuId: 'sku-1', available: 0, requested: 2 }],
    });
    const { service, tx } = harness({
      order: { items: [{ skuId: 'sku-1', quantity: 2, unitPrice: new Prisma.Decimal('99.50'), bundleSnapshot: null }] },
      inventory,
    });

    const outcome = await service.applyVerifiedResult(RESULT);

    expect(outcome).toBe('APPLIED');
    expect(tx.payment.update).toHaveBeenCalledWith({
      where: { id: 'pay-1' },
      data: { status: 'PAID', paidAt: new Date('2026-11-20T00:00:00Z') },
    });
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { paymentStatus: 'PAID', orderStatus: 'ABNORMAL' },
    });
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'order-1',
        statusDomain: 'ORDER_STATUS',
        oldStatus: 'NEW',
        newStatus: 'ABNORMAL',
        source: 'SYSTEM',
        comment: expect.stringContaining('PAID_STOCK_SHORTFALL'),
      }),
    });
    expect(tx.orderNote.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'order-1',
        noteType: 'SYSTEM',
        content: expect.stringMatching(/sku-1/),
      }),
    });
    const attemptUpdate = tx.sunratePaymentAttempt.update.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(attemptUpdate.data.status).toBe('SUCCEEDED');
  });

  it('releases any stock held by a failed online payment', async () => {
    const inventory = inventoryStub();
    const { service, tx } = harness({ inventory });

    const outcome = await service.applyVerifiedResult({ ...RESULT, respCode: '01' });

    expect(outcome).toBe('APPLIED');
    expect(inventory.releaseForOrder).toHaveBeenCalledWith(tx, 'order-1');
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { paymentStatus: 'FAILED' },
    });
  });
});
