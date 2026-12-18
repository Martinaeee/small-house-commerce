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
    contractRates: null,
    contractRatesError: null,
    expressRates: null,
    expressRatesError: null,
  };
}

function tickResult(overrides: Record<string, unknown> = {}) {
  return {
    processed: 1, succeeded: 1, failed: 0, authPaused: false, error: null,
    ...overrides,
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
  it('asks the processor for due work and records a successful tick', async () => {
    const cost = { processPending: vi.fn(async () => tickResult()) };
    const scheduler = new JtCostScheduler(prismaWith() as never, cost as never, config() as never);
    const now = new Date('2026-12-01T00:00:00.000Z');
    await scheduler.tick(now);
    expect(cost.processPending).toHaveBeenCalledWith(now);
    expect(scheduler.health().lastSuccessAt).toEqual(now);
    expect(scheduler.health().lastError).toBeNull();
  });

  it('does not report success when every attempt in a tick failed', async () => {
    const cost = {
      processPending: vi.fn()
        .mockResolvedValueOnce(tickResult())
        .mockResolvedValueOnce(tickResult({
          succeeded: 0, failed: 1, error: 'VALIDATION: bad request',
        })),
    };
    const scheduler = new JtCostScheduler(prismaWith() as never, cost as never, config() as never);
    const first = new Date('2026-12-01T00:00:00.000Z');
    const second = new Date('2026-12-01T00:01:00.000Z');
    await scheduler.tick(first);
    expect(scheduler.health().lastSuccessAt).toEqual(first);
    await scheduler.tick(second);
    expect(scheduler.health().lastSuccessAt).toEqual(first);
    expect(scheduler.health().lastError).toContain('VALIDATION: bad request');
  });

  it('does nothing while the cost switch is off', async () => {
    const cost = { processPending: vi.fn(async () => tickResult()) };
    const scheduler = new JtCostScheduler(prismaWith() as never, cost as never, config(false) as never);
    await scheduler.tick(new Date());
    expect(cost.processPending).not.toHaveBeenCalled();
    expect(scheduler.health().enabled).toBe(false);
  });

  it('pauses for an hour after an auth failure and skips later ticks', async () => {
    const cost = {
      processPending: vi.fn(async () => tickResult({
        succeeded: 0, failed: 1, authPaused: true, error: 'AUTH: authentication failed',
      })),
    };
    const scheduler = new JtCostScheduler(prismaWith() as never, cost as never, config() as never);
    const now = new Date('2026-12-01T00:00:00.000Z');
    await scheduler.tick(now);
    expect(scheduler.health().pausedUntil).toEqual(
      new Date(now.getTime() + 60 * 60_000),
    );
    expect(scheduler.health().lastError).toContain('AUTH');

    await scheduler.tick(new Date(now.getTime() + 30_000));
    expect(cost.processPending).toHaveBeenCalledTimes(1);
  });

  it('catches a processor failure into health instead of throwing', async () => {
    const cost = { processPending: vi.fn(async () => { throw new Error('boom'); }) };
    const scheduler = new JtCostScheduler(prismaWith() as never, cost as never, config() as never);
    await expect(scheduler.tick(new Date())).resolves.toBeUndefined();
    expect(scheduler.health().lastError).toContain('boom');
  });

  it('reports the four failure counts', async () => {
    const cost = { processPending: vi.fn(async () => tickResult({ succeeded: 0, failed: 3 })) };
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

  it('reports whether the contract rate table is configured', () => {
    const cost = { processPending: vi.fn(async () => tickResult()) };
    const plain = new JtCostScheduler(prismaWith() as never, cost as never, config() as never);
    expect(plain.health().contractRates).toEqual({
      configured: false, zones: 0, error: null,
    });
    const configured = {
      ...config(),
      contractRates: { ZONE_A: { flat: '1', tiers: [{ upto: null, rate: '1' }] } },
    };
    const withTable = new JtCostScheduler(prismaWith() as never, cost as never, configured as never);
    expect(withTable.health().contractRates).toEqual({
      configured: true, zones: 1, error: null,
    });
  });

  it('reports whether the Express routing table is configured', () => {
    const cost = { processPending: vi.fn(async () => tickResult()) };
    const plain = new JtCostScheduler(prismaWith() as never, cost as never, config() as never);
    expect(plain.health().expressRates).toEqual({
      configured: false, bands: 0, provinces: 0, error: null,
    });
    const withTable = new JtCostScheduler(
      prismaWith() as never,
      cost as never,
      {
        ...config(),
        expressRates: {
          bands: [{ maxGrams: 500, rates: { LUZON: '1', NCR: '1', VISAYAS: '1', MINDANAO: '1', ISLAND: '1' } }],
          zoneByProvince: { 'metro manila': 'NCR' },
        },
      } as never,
    );
    expect(withTable.health().expressRates).toEqual({
      configured: true, bands: 1, provinces: 1, error: null,
    });
  });
});
