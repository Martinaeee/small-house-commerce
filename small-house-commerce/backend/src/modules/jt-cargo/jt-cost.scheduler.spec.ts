import { describe, expect, it, vi } from 'vitest';
import { JtCostScheduler } from './jt-cost.scheduler.js';

function config(costEnabled = true) {
  return {
    enabled: true,
    costEnabled,
    baseUrl: 'https://openapi.jtcargo.com.ph',
    apiAccount: 'api-account-synthetic',
    privateKey: 'p'.repeat(32),
    timeoutMs: 10_000,
    customerCode: 'CUSTOMER-SYNTHETIC',
    passwordCipher: 'A'.repeat(32),
    freightVatRate: '0.12',
    codFeeRate: '0.03',
    codFeeVatRate: '0.12',
  };
}

function prismaWith(counts: Record<string, number> = {}) {
  return {
    shippingCostEstimate: {
      count: vi.fn(async ({ where }: any) => counts[where.status] ?? 0),
    },
  };
}

describe('JtCostScheduler.tick', () => {
  it('asks the processor for due work', async () => {
    const cost = { processPending: vi.fn(async () => undefined) };
    const scheduler = new JtCostScheduler(prismaWith() as never, cost as never, config() as never);
    const now = new Date('2026-12-01T00:00:00.000Z');
    await scheduler.tick(now);
    expect(cost.processPending).toHaveBeenCalledWith(now);
    expect(scheduler.health().lastSuccessAt).toEqual(now);
    expect(scheduler.health().lastError).toBeNull();
  });

  it('does nothing while the cost switch is off', async () => {
    const cost = { processPending: vi.fn(async () => undefined) };
    const scheduler = new JtCostScheduler(prismaWith() as never, cost as never, config(false) as never);
    await scheduler.tick(new Date());
    expect(cost.processPending).not.toHaveBeenCalled();
    expect(scheduler.health().enabled).toBe(false);
  });

  it('catches a processor failure into health instead of throwing', async () => {
    const cost = { processPending: vi.fn(async () => { throw new Error('boom'); }) };
    const scheduler = new JtCostScheduler(prismaWith() as never, cost as never, config() as never);
    await expect(scheduler.tick(new Date())).resolves.toBeUndefined();
    expect(scheduler.health().lastError).toContain('boom');
  });

  it('reports the four failure counts', async () => {
    const cost = { processPending: vi.fn(async () => undefined) };
    const scheduler = new JtCostScheduler(
      prismaWith({
        PENDING: 3, PROFILE_UNCONFIGURED: 1, ADDRESS_UNMAPPED: 2, RATE_UNAVAILABLE: 4,
      }) as never,
      cost as never,
      config() as never,
    );
    await scheduler.tick(new Date());
    expect(scheduler.health().counts).toEqual({
      pending: 3, unconfigured: 1, unmapped: 2, unavailable: 4,
    });
  });
});
