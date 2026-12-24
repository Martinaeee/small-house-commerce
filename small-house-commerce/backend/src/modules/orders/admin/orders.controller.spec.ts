import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException, RequestMethod, ServiceUnavailableException } from '@nestjs/common';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator.js';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard.js';
import { PermissionsGuard } from '../../auth/permissions.guard.js';
import { AdminOrdersController } from './orders.controller.js';

const USER = { userId: 'op-1' };

function harness(has: (...args: string[]) => Promise<boolean>) {
  const orders = {
    confirm: vi.fn(async () => ({})),
    updateStatus: vi.fn(async () => ({})),
    list: vi.fn(async () => ({ items: [], total: 0 })),
    get: vi.fn(async () => ({})),
    recordCodStatus: vi.fn(async () => ({})),
  };
  const verification = {} as never;
  const permissions = { has: vi.fn(has), hasRole: vi.fn(async () => false) };
  const controller = new AdminOrdersController(
    orders as never,
    verification,
    { record: vi.fn() } as never,
    { list: vi.fn(), accept: vi.fn() } as never,
    permissions as never,
  );
  return { controller, orders, permissions };
}

describe('AdminOrdersController permission rules', () => {
  it('sits behind the auth and permission guards', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, AdminOrdersController)).toEqual(
      expect.arrayContaining([JwtAuthGuard, PermissionsGuard]),
    );
  });

  it('keeps the write surfaces under their own permissions', () => {
    // @SetMetadata stores the route metadata on the handler function itself.
    const permissionOf = (method: keyof AdminOrdersController): string[] =>
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        AdminOrdersController.prototype[method] as object,
      );
    expect(permissionOf('list')).toEqual(['ORDER_VIEW_ALL']);
    expect(permissionOf('get')).toEqual(['ORDER_VIEW_ALL']);
    expect(permissionOf('addNote')).toEqual(['ORDER_NOTE_WRITE']);
    expect(permissionOf('addRiskFlag')).toEqual(['ORDER_RISK_WRITE']);
    expect(permissionOf('resolveRiskFlag')).toEqual(['ORDER_RISK_WRITE']);
    expect(permissionOf('merge')).toEqual(['ORDER_MERGE']);
  });

  it('refuses a cancel decision without ORDER_CANCEL', async () => {
    const { controller, orders, permissions } = harness(() => Promise.resolve(false));
    await expect(
      controller.confirm('order-1', USER, { decision: 'CANCEL' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(permissions.has).toHaveBeenCalledWith('op-1', 'ORDER_CANCEL');
    expect(orders.confirm).not.toHaveBeenCalled();
  });

  it('allows a cancel decision for a holder of ORDER_CANCEL', async () => {
    const { controller, orders, permissions } = harness(() => Promise.resolve(true));
    await controller.confirm('order-1', USER, {
      decision: 'CANCEL',
      reasonCode: 'CUSTOMER_NOT_NEEDED',
    });
    expect(permissions.has).toHaveBeenCalledWith('op-1', 'ORDER_CANCEL');
    expect(orders.confirm).toHaveBeenCalledWith('order-1', USER.userId, {
      decision: 'CANCEL',
      reasonCode: 'CUSTOMER_NOT_NEEDED',
    });
  });

  it('confirms without asking for ORDER_CANCEL when no cancellation is decided', async () => {
    const { controller, orders, permissions } = harness(() => Promise.resolve(false));
    await controller.confirm('order-1', USER, { decision: 'CONFIRM' });
    expect(permissions.has).not.toHaveBeenCalled();
    expect(orders.confirm).toHaveBeenCalledWith('order-1', USER.userId, {
      decision: 'CONFIRM',
    });
  });

  it('refuses a denial through the status endpoint without ORDER_CANCEL', async () => {
    const { controller, orders } = harness(() => Promise.resolve(false));
    await expect(
      controller.updateStatus('order-1', { status: 'DENIED' } as never, USER),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(orders.updateStatus).not.toHaveBeenCalled();
  });

  it('withholds cost fields from an ORDER_VIEW_ALL-only operator', async () => {
    const { controller, orders, permissions } = harness(async (_userId, code) =>
      code === 'ORDER_VIEW_ALL',
    );
    const query = { page: 1, pageSize: 20 } as never;

    const list = await controller.list(query, USER);
    expect(permissions.has).toHaveBeenCalledWith(USER.userId, 'REPORT_PROFIT_VIEW');
    expect(permissions.hasRole).toHaveBeenCalledWith(USER.userId, 'CONFIRMOR');
    expect(orders.list).toHaveBeenCalledWith(query, USER.userId, false, undefined);
    expect(list).not.toHaveProperty('costSummary');

    const detail = await controller.get('order-1', USER);
    expect(orders.get).toHaveBeenCalledWith('order-1', false);
    expect(detail).not.toHaveProperty('costSummary');
    expect(detail).not.toHaveProperty('costEstimates');
  });

  it('includes cost for a REPORT_PROFIT_VIEW holder', async () => {
    const { controller, orders } = harness(async () => true);
    const query = { page: 1, pageSize: 20 } as never;

    await controller.list(query, USER);
    expect(orders.list).toHaveBeenCalledWith(query, USER.userId, true, undefined);

    await controller.get('order-1', USER);
    expect(orders.get).toHaveBeenCalledWith('order-1', true);
  });

  it('rechecks shipping cost with ORDER_CONFIRM and delegates without touching totals', async () => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        AdminOrdersController.prototype.recheckShippingCost,
      ),
    ).toEqual(['ORDER_CONFIRM']);
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        AdminOrdersController.prototype.recheckShippingCost,
      ),
    ).toBe(':id/shipping-cost/recheck');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        AdminOrdersController.prototype.recheckShippingCost,
      ),
    ).toBe(RequestMethod.POST);

    const cost = {
      recheck: vi.fn(async () => ({
        id: 'estimate-3',
        phase: 'MANUAL_RECHECK',
        status: 'SUCCESS',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        estimatedTotal: '934.56',
        baseFreightPreVat: '712.34',
        freightVat: '85.48',
        codCollectible: '2345.67',
        codFeePreVat: '70.37',
        codFeeVat: '8.44',
        insuranceKnowledge: 'INSURED',
        insuranceFee: '57.93',
        originSnapshot: { province: 'ORIGIN-SYNTHETIC' },
        destinationSnapshot: { province: 'DESTINATION-SYNTHETIC' },
        packageSnapshot: { submittedWeightKg: '5.000' },
        responseSnapshot: { estimateCustomerCost: '712.34' },
        jtCode: 'SYNTHETIC-CODE',
        jtMessage: 'Synthetic carrier message',
        inputHash: 'synthetic-input-hash',
        dedupeKey: 'synthetic-dedupe-key',
      })),
    };
    const controller = new AdminOrdersController(
      { confirm: vi.fn(), updateStatus: vi.fn(), list: vi.fn(), get: vi.fn() } as never,
      {} as never,
      { record: vi.fn() } as never,
      { list: vi.fn(), accept: vi.fn() } as never,
      { has: vi.fn(async () => true) } as never,
      cost as never,
    );
    const recheck = await controller.recheckShippingCost('order-1', USER);
    expect(cost.recheck).toHaveBeenCalledWith('order-1', USER.userId);
    // A cooldown hit may return a completed snapshot. ORDER_CONFIRM permits
    // queueing it, not reading its costs or internal request/response evidence.
    const serialized = JSON.stringify(recheck);
    expect(JSON.parse(serialized)).toEqual({
      estimateId: 'estimate-3',
      phase: 'MANUAL_RECHECK',
      status: 'SUCCESS',
      queuedAt: '2026-12-01T00:00:00.000Z',
    });
    for (const money of ['934.56', '712.34', '85.48', '2345.67', '70.37', '8.44', '57.93']) {
      expect(serialized).not.toContain(money);
    }
  });

  it('returns 503 when the cost switch is off and no recheck row is queued', async () => {
    const controller = new AdminOrdersController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { recheck: vi.fn(async () => null) } as never,
    );
    await expect(
      controller.recheckShippingCost('order-1', USER),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('returns 503 for a shipping-cost recheck when the cost service is absent', async () => {
    const { controller } = harness(() => Promise.resolve(true));
    await expect(
      controller.recheckShippingCost('order-1', USER),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('records COD status with ORDER_CONFIRM and delegates to the service', async () => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        AdminOrdersController.prototype.recordCodStatus,
      ),
    ).toEqual(['ORDER_CONFIRM']);
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        AdminOrdersController.prototype.recordCodStatus,
      ),
    ).toBe(':id/cod-status');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        AdminOrdersController.prototype.recordCodStatus,
      ),
    ).toBe(RequestMethod.PATCH);

    const { controller, orders } = harness(() => Promise.resolve(true));
    const input = { status: 'COLLECTED' as const, reference: 'REF-1' };
    await controller.recordCodStatus('order-1', input as never, USER);
    expect(orders.recordCodStatus).toHaveBeenCalledWith('order-1', input, USER.userId);
  });
});
