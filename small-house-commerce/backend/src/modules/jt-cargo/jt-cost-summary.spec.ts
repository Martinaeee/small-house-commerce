import { describe, expect, it } from 'vitest';
import { summarizeOrderCosts } from './jt-cost-summary.js';

const row = (overrides: Record<string, unknown>) => ({
  id: 'e1',
  orderId: 'o1',
  shipmentId: null,
  phase: 'INITIAL',
  status: 'SUCCESS',
  createdAt: new Date('2026-05-01T00:00:00Z'),
  estimatedTotal: '100.00',
  currency: 'PHP',
  insuranceKnowledge: 'UNKNOWN',
  insuranceFee: null,
  baseFreightPreVat: '85.00',
  freightVat: '10.20',
  codFeePreVat: '0',
  codFeeVat: '0',
  codCollectible: '0',
  jtCode: null,
  jtMessage: null,
  originSnapshot: null,
  ...overrides,
});

describe('summarizeOrderCosts', () => {
  it('prefers the latest successful fulfillment per shipment', () => {
    const result = summarizeOrderCosts([
      row({ id: 'i1', phase: 'INITIAL', estimatedTotal: '90' }),
      row({ id: 'f1', phase: 'FULFILLMENT', shipmentId: 's1', estimatedTotal: '120' }),
      row({
        id: 'f2',
        phase: 'FULFILLMENT',
        shipmentId: 's1',
        estimatedTotal: '125',
        createdAt: new Date('2026-05-02T00:00:00Z'),
      }),
    ]);
    expect(result.estimatedTotal).toBe('125.00');
    expect(result.phase).toBe('FULFILLMENT');
    expect(result.status).toBe('SUCCESS');
    expect(result.initial).toEqual({ status: 'SUCCESS', estimatedTotal: '90.00' });
    expect(result.fulfillment).toEqual({ status: 'SUCCESS', estimatedTotal: '125.00' });
  });

  it('sums the latest successful fulfillment of multiple shipments', () => {
    const result = summarizeOrderCosts([
      row({ phase: 'FULFILLMENT', shipmentId: 's1', estimatedTotal: '100' }),
      row({ phase: 'FULFILLMENT', shipmentId: 's2', estimatedTotal: '80' }),
      row({ id: 'old', phase: 'INITIAL', estimatedTotal: '500' }),
    ]);
    expect(result.estimatedTotal).toBe('180.00');
    expect(result.fulfillment).toEqual({ status: 'SUCCESS', estimatedTotal: '180.00' });
    // The INITIAL snapshot is still preserved next to the FULFILLMENT total.
    expect(result.initial).toEqual({ status: 'SUCCESS', estimatedTotal: '500.00' });
  });

  it('refuses to present a partial shipment total as SUCCESS', () => {
    const result = summarizeOrderCosts([
      row({ id: 'f1', phase: 'FULFILLMENT', shipmentId: 's1', estimatedTotal: '100' }),
      row({
        id: 'f2',
        phase: 'FULFILLMENT',
        shipmentId: 's2',
        status: 'RATE_UNAVAILABLE',
        estimatedTotal: null,
        baseFreightPreVat: null,
        freightVat: null,
        codFeePreVat: null,
        codFeeVat: null,
      }),
    ]);
    expect(result.status).not.toBe('SUCCESS');
    expect(result.status).toBe('RATE_UNAVAILABLE');
    expect(result.estimatedTotal).toBeNull();
    expect(result.baseFreightPreVat).toBeNull();
    expect(result.fulfillment).toEqual({
      status: 'RATE_UNAVAILABLE',
      estimatedTotal: null,
    });
  });

  it('reports the failure of the lowest shipmentId when several boxes fail', () => {
    const result = summarizeOrderCosts([
      row({
        id: 'late',
        phase: 'FULFILLMENT',
        shipmentId: 's2',
        status: 'ADDRESS_UNMAPPED',
        estimatedTotal: null,
        createdAt: new Date('2026-05-02T00:00:00Z'),
      }),
      row({
        id: 'early',
        phase: 'FULFILLMENT',
        shipmentId: 's1',
        status: 'MISSING_PACKAGE_DATA',
        estimatedTotal: null,
        createdAt: new Date('2026-05-01T00:00:00Z'),
      }),
    ]);
    expect(result.status).toBe('MISSING_PACKAGE_DATA');
    expect(result.estimatedTotal).toBeNull();
    expect(result.fulfillment).toEqual({
      status: 'MISSING_PACKAGE_DATA',
      estimatedTotal: null,
    });
  });

  it('breaks a createdAt tie by id when choosing the latest success', () => {
    const result = summarizeOrderCosts([
      row({ id: 'f-a', phase: 'FULFILLMENT', shipmentId: 's1', estimatedTotal: '100' }),
      row({ id: 'f-b', phase: 'FULFILLMENT', shipmentId: 's1', estimatedTotal: '110' }),
    ]);
    expect(result.estimatedTotal).toBe('110.00');
    expect(result.fulfillment).toEqual({ status: 'SUCCESS', estimatedTotal: '110.00' });
  });

  it('shows the failure state instead of zero when nothing succeeded', () => {
    const result = summarizeOrderCosts([
      row({ status: 'PROFILE_UNCONFIGURED', estimatedTotal: null, baseFreightPreVat: null }),
    ]);
    expect(result.status).toBe('PROFILE_UNCONFIGURED');
    expect(result.estimatedTotal).toBeNull();
  });

  it('surfaces an unshipped failure instead of falling back to an old zero', () => {
    const result = summarizeOrderCosts([
      row({ status: 'RATE_UNAVAILABLE', estimatedTotal: null, jtCode: 'RATE_ZERO' }),
    ]);
    expect(result.status).toBe('RATE_UNAVAILABLE');
    expect(result.estimatedTotal).toBeNull();
    expect(result.failureMessage).toBe('RATE_ZERO');
  });

  it('nulls every monetary component of a failed row even when it stored a zero', () => {
    // This is the real persisted Davao zero-quote shape: the failed row can
    // carry "0.00" in baseFreightPreVat, but zero is not a price.
    const result = summarizeOrderCosts([
      row({
        status: 'RATE_UNAVAILABLE',
        estimatedTotal: '0.00',
        baseFreightPreVat: '0.00',
        freightVat: '0.00',
        codFeePreVat: '0.00',
        codFeeVat: '0.00',
        insuranceKnowledge: 'INSURED',
        insuranceFee: '0.00',
      }),
    ]);
    expect(result.status).toBe('RATE_UNAVAILABLE');
    expect(result.estimatedTotal).toBeNull();
    expect(result.baseFreightPreVat).toBeNull();
    expect(result.freightVat).toBeNull();
    expect(result.codFeePreVat).toBeNull();
    expect(result.codFeeVat).toBeNull();
    expect(result.insuranceFee).toBeNull();
  });

  it('nulls the components of a failure shown for a shipped order', () => {
    const result = summarizeOrderCosts([
      row({
        id: 'f1',
        phase: 'FULFILLMENT',
        shipmentId: 's1',
        status: 'AMOUNT_MISMATCH',
        estimatedTotal: '85.00',
        baseFreightPreVat: '85.00',
      }),
    ]);
    expect(result.status).toBe('AMOUNT_MISMATCH');
    expect(result.estimatedTotal).toBeNull();
    expect(result.baseFreightPreVat).toBeNull();
  });

  it('flags insurance unknown even when freight is known', () => {
    const result = summarizeOrderCosts([row({ insuranceKnowledge: 'UNKNOWN' })]);
    expect(result.insuranceKnowledge).toBe('UNKNOWN');
  });

  it('shows the applicable fulfillment failure and preserves the INITIAL success', () => {
    const result = summarizeOrderCosts([
      row({ id: 'i1', phase: 'INITIAL', estimatedTotal: '90' }),
      row({
        id: 'f1',
        phase: 'FULFILLMENT',
        shipmentId: 's1',
        status: 'MISSING_PACKAGE_DATA',
        estimatedTotal: null,
        baseFreightPreVat: null,
        createdAt: new Date('2026-05-02T00:00:00Z'),
      }),
    ]);
    expect(result.status).toBe('MISSING_PACKAGE_DATA');
    expect(result.phase).toBe('FULFILLMENT');
    expect(result.estimatedTotal).toBeNull();
    expect(result.initial).toEqual({ status: 'SUCCESS', estimatedTotal: '90.00' });
    expect(result.fulfillment).toEqual({
      status: 'MISSING_PACKAGE_DATA',
      estimatedTotal: null,
    });
  });

  it('prefers the latest INITIAL success over a later INITIAL failure', () => {
    const result = summarizeOrderCosts([
      row({ id: 'ok', estimatedTotal: '70', createdAt: new Date('2026-05-01T00:00:00Z') }),
      row({
        id: 'bad',
        status: 'PROFILE_UNCONFIGURED',
        estimatedTotal: null,
        createdAt: new Date('2026-05-03T00:00:00Z'),
      }),
    ]);
    expect(result.status).toBe('SUCCESS');
    expect(result.phase).toBe('INITIAL');
    expect(result.estimatedTotal).toBe('70.00');
  });

  it('formats every monetary field with two decimals', () => {
    const result = summarizeOrderCosts([
      row({
        estimatedTotal: '100',
        baseFreightPreVat: '85',
        freightVat: '10.2',
        codFeePreVat: '0',
        codFeeVat: '0.5',
        insuranceKnowledge: 'INSURED',
        insuranceFee: '4.25',
      }),
    ]);
    expect(result.estimatedTotal).toBe('100.00');
    expect(result.baseFreightPreVat).toBe('85.00');
    expect(result.freightVat).toBe('10.20');
    expect(result.codFeePreVat).toBe('0.00');
    expect(result.codFeeVat).toBe('0.50');
    expect(result.insuranceFee).toBe('4.25');
  });

  it('truncates a carrier failure message and keeps code plus message', () => {
    const result = summarizeOrderCosts([
      row({
        status: 'API_ERROR',
        estimatedTotal: null,
        jtCode: 'E500',
        jtMessage: 'x'.repeat(300),
      }),
    ]);
    expect(result.failureMessage).toMatch(/^E500: x/);
    expect(result.failureMessage!.length).toBe(160);
  });

  it('reads the warehouse label from the loaded profile relation first', () => {
    const result = summarizeOrderCosts([
      row({
        warehouseProfile: { warehouse: { name: 'Bulacan main' } },
        originSnapshot: { warehouseId: 'wh-1', province: 'BULACAN', city: 'BALAGTAS' },
      }),
    ]);
    expect(result.warehouse).toBe('Bulacan main');
  });

  it('falls back to the origin routing snapshot when no relation was loaded', () => {
    const result = summarizeOrderCosts([
      row({
        originSnapshot: { warehouseId: 'wh-1', province: 'BULACAN', city: 'BALAGTAS', area: 'BOROL 1ST' },
      }),
    ]);
    expect(result.warehouse).toBe('BULACAN / BALAGTAS / BOROL 1ST');
  });

  it('ignores manual rechecks while an INITIAL or FULFILLMENT row exists', () => {
    const result = summarizeOrderCosts([
      row({ id: 'i1', phase: 'INITIAL', estimatedTotal: '90' }),
      row({
        id: 'm1',
        phase: 'MANUAL_RECHECK',
        estimatedTotal: '200',
        createdAt: new Date('2026-05-05T00:00:00Z'),
      }),
    ]);
    expect(result.estimatedTotal).toBe('90.00');
    expect(result.phase).toBe('INITIAL');
  });

  it('uses a manual recheck only when no automatic snapshot exists', () => {
    const result = summarizeOrderCosts([
      row({ id: 'm1', phase: 'MANUAL_RECHECK', estimatedTotal: '200' }),
    ]);
    expect(result.estimatedTotal).toBe('200.00');
    expect(result.phase).toBe('MANUAL_RECHECK');
  });

  it('returns a neutral summary for no rows', () => {
    const result = summarizeOrderCosts([]);
    expect(result.status).toBe('PENDING');
    expect(result.estimatedTotal).toBeNull();
    expect(result.initial).toBeNull();
    expect(result.fulfillment).toBeNull();
  });
});
