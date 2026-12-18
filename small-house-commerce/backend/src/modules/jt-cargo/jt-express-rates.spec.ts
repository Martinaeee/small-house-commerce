import { describe, expect, it } from 'vitest';
import {
  expressFreightFor,
  expressZoneForProvince,
  parseExpressRates,
  validateExpressRates,
} from './jt-express-rates.js';

// Synthetic rates only: real operator prices never enter the repository.
const table = {
  bands: [
    { maxGrams: 500, rates: { LUZON: '10', NCR: '20', VISAYAS: '30', MINDANAO: '40', ISLAND: '50' } },
    { maxGrams: 1000, rates: { LUZON: '15', NCR: '25', VISAYAS: '35', MINDANAO: '45', ISLAND: '55' } },
    { maxGrams: 3000, rates: { LUZON: '20', NCR: '30', VISAYAS: '40', MINDANAO: '50', ISLAND: '60' } },
  ],
  zoneByProvince: { 'Metro Manila': 'NCR', Bulacan: 'LUZON', Cebu: 'VISAYAS' },
};

describe('validateExpressRates', () => {
  it('accepts a valid table and normalizes province keys', () => {
    const result = validateExpressRates(table);
    expect(result.error).toBeNull();
    expect(result.rates?.zoneByProvince).toEqual({
      'metro manila': 'NCR',
      bulacan: 'LUZON',
      cebu: 'VISAYAS',
    });
    expect(result.rates?.bands).toHaveLength(3);
  });

  it('rejects a non-object table', () => {
    expect(validateExpressRates(null).rates).toBeNull();
    expect(validateExpressRates([]).error).toBeTruthy();
  });

  it('rejects empty or missing bands', () => {
    expect(validateExpressRates({ ...table, bands: [] }).error).toBeTruthy();
    expect(validateExpressRates({ ...table, bands: undefined }).error).toBeTruthy();
  });

  it('requires ascending whole-gram band bounds', () => {
    const notAscending = {
      ...table,
      bands: [table.bands[0], table.bands[0]],
    };
    expect(validateExpressRates(notAscending).error).toBeTruthy();
    const fractional = {
      ...table,
      bands: [{ ...table.bands[0], maxGrams: 500.5 }],
    };
    expect(validateExpressRates(fractional).error).toBeTruthy();
  });

  it('requires a positive price for every destination column', () => {
    const missing: any = {
      ...table,
      bands: [{ maxGrams: 500, rates: { LUZON: '10', NCR: '20', VISAYAS: '30', MINDANAO: '40' } }],
    };
    expect(validateExpressRates(missing).error).toBeTruthy();
    const zero: any = {
      ...table,
      bands: [{ maxGrams: 500, rates: { ...table.bands[0].rates, ISLAND: '0' } }],
    };
    expect(validateExpressRates(zero).error).toBeTruthy();
  });

  it('rejects missing, empty or unknown province mappings', () => {
    expect(validateExpressRates({ ...table, zoneByProvince: {} }).error).toBeTruthy();
    expect(
      validateExpressRates({ ...table, zoneByProvince: { Bulacan: 'MARS' } }).error,
    ).toBeTruthy();
    expect(
      validateExpressRates({
        ...table,
        zoneByProvince: { Bulacan: 'LUZON', ' bulacan ': 'NCR' },
      }).error,
    ).toBeTruthy();
  });
});

describe('parseExpressRates', () => {
  it('treats a blank env value as unconfigured', () => {
    expect(parseExpressRates('')).toEqual({ rates: null, error: null });
    expect(parseExpressRates(null)).toEqual({ rates: null, error: null });
  });

  it('parses a base64 JSON table', () => {
    const encoded = Buffer.from(JSON.stringify(table), 'utf8').toString('base64');
    const parsed = parseExpressRates(encoded);
    expect(parsed.error).toBeNull();
    expect(parsed.rates?.bands).toHaveLength(3);
  });

  it('reports malformed content without throwing', () => {
    expect(parseExpressRates('not-base64-json').rates).toBeNull();
    expect(parseExpressRates('not-base64-json').error).toBeTruthy();
    const bad = Buffer.from('{"bands":', 'utf8').toString('base64');
    expect(parseExpressRates(bad)).toMatchObject({ rates: null });
    expect(parseExpressRates(bad).error).toBeTruthy();
  });
});

describe('expressZoneForProvince', () => {
  const rates = validateExpressRates(table).rates!;

  it('normalizes case and whitespace when looking up a province', () => {
    expect(expressZoneForProvince(rates, '  metro   MANILA ')).toBe('NCR');
    expect(expressZoneForProvince(rates, 'Bulacan')).toBe('LUZON');
  });

  it('returns null for unknown or blank provinces', () => {
    expect(expressZoneForProvince(rates, 'Atlantis')).toBeNull();
    expect(expressZoneForProvince(rates, '   ')).toBeNull();
    expect(expressZoneForProvince(rates, null)).toBeNull();
  });
});

describe('expressFreightFor', () => {
  const rates = validateExpressRates(table).rates!;

  it('picks the first band whose upper bound covers the weight', () => {
    expect(expressFreightFor(rates, 'LUZON', 500)).toMatchObject({
      chargeableGrams: 500,
      fee: '10.00',
      bandMaxGrams: 500,
    });
    expect(expressFreightFor(rates, 'NCR', 501)).toMatchObject({
      chargeableGrams: 501,
      fee: '25.00',
      bandMaxGrams: 1000,
    });
    expect(expressFreightFor(rates, 'VISAYAS', 1000)).toMatchObject({
      fee: '35.00',
      bandMaxGrams: 1000,
    });
  });

  it('rounds fractional grams up', () => {
    expect(expressFreightFor(rates, 'LUZON', 500.1)).toMatchObject({
      chargeableGrams: 501,
      fee: '15.00',
      bandMaxGrams: 1000,
    });
  });

  it('returns null above the last band or for unusable weights', () => {
    expect(expressFreightFor(rates, 'LUZON', 3001)).toBeNull();
    expect(expressFreightFor(rates, 'LUZON', 0)).toBeNull();
    expect(expressFreightFor(rates, 'LUZON', Number.NaN)).toBeNull();
  });
});
