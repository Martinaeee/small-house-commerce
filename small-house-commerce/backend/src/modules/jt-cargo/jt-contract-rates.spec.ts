import { describe, expect, it } from 'vitest';
import {
  contractFreightForFlat,
  parseContractRates,
  validateContractRates,
  type JtContractRates,
} from './jt-contract-rates.js';

// Synthetic rates only: real contract prices never enter the repository.
const table: JtContractRates = {
  ZONE_A: {
    flat: '100',
    tiers: [
      { upto: 10, rate: '20' },
      { upto: 30, rate: '18' },
      { upto: null, rate: '15' },
    ],
  },
  ZONE_B: {
    flat: '200',
    tiers: [
      { upto: 10, rate: '40' },
      { upto: null, rate: '30' },
    ],
  },
};

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value), 'utf8').toString('base64');

describe('contractFreightForFlat', () => {
  it('uses the zone flat price for a parcel billed at 5kg or less', () => {
    expect(contractFreightForFlat(table, '100', '3.400')).toEqual({
      zone: 'ZONE_A',
      billedWeightKg: 4,
      freight: '100.00',
    });
  });

  it('treats 5.000kg as the flat band', () => {
    expect(contractFreightForFlat(table, '100', '5.000')).toMatchObject({
      billedWeightKg: 5,
      freight: '100.00',
    });
  });

  it('rounds the billing weight up before choosing the tier', () => {
    // 5.1kg bills as 6kg, first per-kg tier.
    expect(contractFreightForFlat(table, '100', '5.100')).toEqual({
      zone: 'ZONE_A',
      billedWeightKg: 6,
      freight: '120.00',
    });
  });

  it('keeps a whole-kilogram boundary inside the lower tier', () => {
    // 10kg belongs to the 5-10 bracket at 20/kg.
    expect(contractFreightForFlat(table, '100', '10')).toMatchObject({
      billedWeightKg: 10,
      freight: '200.00',
    });
    // 10.1kg bills as 11kg and moves to the next tier.
    expect(contractFreightForFlat(table, '100', '10.100')).toMatchObject({
      billedWeightKg: 11,
      freight: '198.00',
    });
  });

  it('keeps the 30kg boundary inside the middle tier', () => {
    expect(contractFreightForFlat(table, '100', '30')).toMatchObject({
      billedWeightKg: 30,
      freight: '540.00',
    });
    expect(contractFreightForFlat(table, '100', '30.100')).toMatchObject({
      billedWeightKg: 31,
      freight: '465.00',
    });
  });

  it('prices a very heavy parcel through the open-ended tier', () => {
    expect(contractFreightForFlat(table, '100', '300.100')).toMatchObject({
      billedWeightKg: 301,
      freight: '4515.00',
    });
  });

  it('selects the zone from the flat price', () => {
    expect(contractFreightForFlat(table, '200', '6')).toMatchObject({
      zone: 'ZONE_B',
      freight: '240.00',
    });
  });

  it('returns null when the flat price matches no zone', () => {
    expect(contractFreightForFlat(table, '999', '6')).toBeNull();
  });

  it('returns null when two zones share the same flat price', () => {
    const ambiguous: JtContractRates = {
      ZONE_A: table.ZONE_A,
      ZONE_C: { flat: '100', tiers: [{ upto: null, rate: '1' }] },
    };
    expect(contractFreightForFlat(ambiguous, '100', '6')).toBeNull();
  });

  it.each(['', '0', '-1', 'abc', null, undefined])(
    'returns null for unusable flat %s',
    (flat) => {
      expect(contractFreightForFlat(table, flat as string, '6')).toBeNull();
    },
  );

  it.each(['', '0', '-2', 'abc', null, undefined])(
    'returns null for unusable weight %s',
    (weight) => {
      expect(contractFreightForFlat(table, '100', weight as string)).toBeNull();
    },
  );
});

describe('parseContractRates', () => {
  it('treats a blank value as unconfigured, not as an error', () => {
    expect(parseContractRates('')).toEqual({ rates: null, error: null });
    expect(parseContractRates(undefined)).toEqual({ rates: null, error: null });
  });

  it('decodes a base64 JSON table', () => {
    const parsed = parseContractRates(encode(table));
    expect(parsed.error).toBeNull();
    expect(parsed.rates).toMatchObject({
      ZONE_A: { flat: '100' },
      ZONE_B: { flat: '200' },
    });
  });

  it('reports malformed content instead of throwing', () => {
    expect(parseContractRates('not-base64-json').rates).toBeNull();
    expect(parseContractRates('not-base64-json').error).toBeTruthy();
    expect(
      parseContractRates(Buffer.from('{oops', 'utf8').toString('base64')).error,
    ).toBeTruthy();
  });
});

describe('validateContractRates', () => {
  it('rejects an empty or non-object table', () => {
    expect(validateContractRates({}).rates).toBeNull();
    expect(validateContractRates([]).rates).toBeNull();
    expect(validateContractRates(null).rates).toBeNull();
  });

  it('rejects a non-positive flat or tier rate', () => {
    expect(
      validateContractRates({ Z: { flat: '0', tiers: [{ upto: null, rate: '1' }] } }).error,
    ).toBeTruthy();
    expect(
      validateContractRates({ Z: { flat: '10', tiers: [{ upto: null, rate: '-1' }] } }).error,
    ).toBeTruthy();
  });

  it('rejects non-ascending or fractional tier bounds', () => {
    const tiers = [
      { upto: 10, rate: '2' },
      { upto: 10, rate: '1' },
      { upto: null, rate: '1' },
    ];
    expect(validateContractRates({ Z: { flat: '10', tiers } }).error).toBeTruthy();
    expect(
      validateContractRates({
        Z: { flat: '10', tiers: [{ upto: 10.5, rate: '2' }, { upto: null, rate: '1' }] },
      }).error,
    ).toBeTruthy();
  });

  it('requires the final tier to be open ended', () => {
    expect(
      validateContractRates({ Z: { flat: '10', tiers: [{ upto: 10, rate: '2' }] } }).error,
    ).toBeTruthy();
  });

  it('requires at least one tier', () => {
    expect(validateContractRates({ Z: { flat: '10', tiers: [] } }).error).toBeTruthy();
  });
});
