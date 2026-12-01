import { describe, expect, it } from 'vitest';
import { classifyQuote, computeCostBreakdown } from './jt-cost-breakdown.js';

describe('computeCostBreakdown', () => {
  const rates = {
    freightVatRate: '0.12',
    codFeeRate: '0.03',
    codFeeVatRate: '0.12',
  };

  it('adds VAT and COD fee for a COD order', () => {
    const result = computeCostBreakdown(
      {
        baseFreightPreVat: '85',
        insuranceKnowledge: 'UNKNOWN',
        insuranceFee: null,
      },
      rates,
      { paymentMethod: 'COD', codCollectible: '3499' },
    );
    expect(result).toMatchObject({
      baseFreightPreVat: '85.00',
      freightVat: '10.20',
      codCollectible: '3499.00',
      codFeePreVat: '104.97',
      codFeeVat: '12.60',
      insuranceKnowledge: 'UNKNOWN',
      insuranceFee: null,
    });
    expect(result.estimatedTotal).toBe('212.77');
  });

  it('does not charge COD on an online order', () => {
    const result = computeCostBreakdown(
      {
        baseFreightPreVat: '85',
        insuranceKnowledge: 'UNKNOWN',
        insuranceFee: null,
      },
      rates,
      { paymentMethod: 'SUNRATE', codCollectible: '3499' },
    );
    expect(result.codFeePreVat).toBe('0.00');
    expect(result.codFeeVat).toBe('0.00');
  });

  it('includes an actual insurance fee only when insured', () => {
    const result = computeCostBreakdown(
      {
        baseFreightPreVat: '85',
        insuranceKnowledge: 'INSURED',
        insuranceFee: '20',
      },
      rates,
      { paymentMethod: 'COD', codCollectible: '0' },
    );
    expect(result.insuranceFee).toBe('20.00');
    expect(result.estimatedTotal).toBe('115.20');
  });
});

describe('classifyQuote', () => {
  it('accepts matching estimates and returns the customer cost', () => {
    expect(
      classifyQuote({ estimateCustomerCost: '85', estimateSumFreight: '85' }),
    ).toEqual({ status: 'SUCCESS', baseFreightPreVat: '85' });
  });

  it('falls back to the sum freight when only that field is present', () => {
    expect(classifyQuote({ estimateSumFreight: '85' })).toEqual({
      status: 'SUCCESS',
      baseFreightPreVat: '85',
    });
  });

  it('flags two different base amounts as AMOUNT_MISMATCH without picking one', () => {
    expect(
      classifyQuote({ estimateCustomerCost: '85', estimateSumFreight: '90' }),
    ).toEqual({ status: 'AMOUNT_MISMATCH', baseFreightPreVat: null });
  });

  it('treats a blank customer cost as RATE_UNAVAILABLE and does not fall back to the sum', () => {
    expect(
      classifyQuote({ estimateCustomerCost: '', estimateSumFreight: '85' }),
    ).toEqual({ status: 'RATE_UNAVAILABLE', baseFreightPreVat: null });
  });

  it('treats a non-numeric customer cost as RATE_UNAVAILABLE and does not fall back to the sum', () => {
    expect(
      classifyQuote({ estimateCustomerCost: 'abc', estimateSumFreight: '85' }),
    ).toEqual({ status: 'RATE_UNAVAILABLE', baseFreightPreVat: null });
  });

  it('accepts a valid customer cost even when the sum freight is empty', () => {
    expect(
      classifyQuote({ estimateCustomerCost: '85', estimateSumFreight: '' }),
    ).toEqual({ status: 'SUCCESS', baseFreightPreVat: '85' });
  });

  it.each(['0', '-1', '', 'not-a-number', 'Infinity'])(
    'treats %s as RATE_UNAVAILABLE',
    (value) => {
      expect(classifyQuote({ estimateCustomerCost: value })).toEqual({
        status: 'RATE_UNAVAILABLE',
        baseFreightPreVat: null,
      });
    },
  );

  it('treats a missing base amount as RATE_UNAVAILABLE', () => {
    expect(classifyQuote({})).toEqual({
      status: 'RATE_UNAVAILABLE',
      baseFreightPreVat: null,
    });
  });
});
