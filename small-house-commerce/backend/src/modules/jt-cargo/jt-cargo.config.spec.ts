import { describe, expect, it } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import { readJtCargoConfig } from './jt-cargo.config.js';

function config(tree: Record<string, unknown>): ConfigService {
  return { get: (key: string) => tree[key] } as unknown as ConfigService;
}

describe('readJtCargoConfig', () => {
  it('is disabled and incomplete without credentials', () => {
    const result = readJtCargoConfig(config({}));
    expect(result).toMatchObject({
      enabled: false,
      apiAccount: '',
      privateKey: '',
    });
  });

  it('requires every credential before enabling the worker', () => {
    const result = readJtCargoConfig(
      config({
        'jtCargo.traceEnabled': 'true',
        'jtCargo.apiAccount': 'api-account-synthetic',
      }),
    );
    expect(result.enabled).toBe(false);
  });

  it('enables order creation only with every signing credential', () => {
    expect(
      readJtCargoConfig(
        config({
          'jtCargo.createEnabled': 'true',
          'jtCargo.apiAccount': 'api-account-synthetic',
          'jtCargo.privateKey': 'p'.repeat(32),
        }),
      ).createEnabled,
    ).toBe(false);
    expect(
      readJtCargoConfig(
        config({
          'jtCargo.createEnabled': '1',
          'jtCargo.apiAccount': 'api-account-synthetic',
          'jtCargo.privateKey': 'p'.repeat(32),
          'jtCargo.customerCode': 'CUSTOMER-SYNTHETIC',
          'jtCargo.passwordCipher': 'A'.repeat(32),
        }),
      ).createEnabled,
    ).toBe(true);
  });

  it('keeps cost disabled when any required cost field is missing', () => {
    const result = readJtCargoConfig(
      config({
        'jtCargo.costEnabled': 'true',
        'jtCargo.customerCode': 'CUSTOMER-SYNTHETIC',
      }),
    );
    expect(result.costEnabled).toBe(false);
  });

  it('projects cost credentials and rates without defaults', () => {
    const result = readJtCargoConfig(
      config({
        'jtCargo.costEnabled': '1',
        'jtCargo.apiAccount': 'api-account-synthetic',
        'jtCargo.privateKey': 'p'.repeat(32),
        'jtCargo.customerCode': 'CUSTOMER-SYNTHETIC',
        'jtCargo.passwordCipher': 'A'.repeat(32),
        'jtCargo.freightVatRate': '0.12',
        'jtCargo.codFeeRate': '0.03',
        'jtCargo.codFeeVatRate': '0.12',
      }),
    );
    expect(result.costEnabled).toBe(true);
    expect(result.freightVatRate).toBe('0.12');
  });

  it('keeps cost disabled when signing credentials are blank', () => {
    const result = readJtCargoConfig(
      config({
        'jtCargo.costEnabled': 'true',
        'jtCargo.apiAccount': '',
        'jtCargo.privateKey': '',
        'jtCargo.customerCode': 'CUSTOMER-SYNTHETIC',
        'jtCargo.passwordCipher': 'A'.repeat(32),
        'jtCargo.freightVatRate': '0.12',
        'jtCargo.codFeeRate': '0.03',
        'jtCargo.codFeeVatRate': '0.12',
      }),
    );
    expect(result.costEnabled).toBe(false);
  });

  it('enables a complete configuration', () => {
    const result = readJtCargoConfig(
      config({
        'jtCargo.traceEnabled': '1',
        'jtCargo.apiAccount': 'api-account-synthetic',
        'jtCargo.privateKey': 'p'.repeat(32),
      }),
    );
    expect(result.enabled).toBe(true);
    expect(result.baseUrl).toBe('https://openapi.jtcargo.com.ph');
  });

  const costFields = {
    'jtCargo.costEnabled': 'true',
    'jtCargo.apiAccount': 'api-account-synthetic',
    'jtCargo.privateKey': 'p'.repeat(32),
    'jtCargo.customerCode': 'CUSTOMER-SYNTHETIC',
    'jtCargo.passwordCipher': 'A'.repeat(32),
    'jtCargo.freightVatRate': '0.12',
    'jtCargo.codFeeRate': '0.03',
    'jtCargo.codFeeVatRate': '0.12',
  };

  it('parses a base64 contract rate table', () => {
    const encoded = Buffer.from(
      JSON.stringify({
        Z: { flat: '10', tiers: [{ upto: null, rate: '2' }] },
      }),
      'utf8',
    ).toString('base64');
    const result = readJtCargoConfig(
      config({ ...costFields, 'jtCargo.contractRates': encoded }),
    );
    expect(result.costEnabled).toBe(true);
    expect(result.contractRates).toMatchObject({ Z: { flat: '10' } });
    expect(result.contractRatesError).toBeNull();
  });

  it('reports a malformed contract table without disabling costs', () => {
    const result = readJtCargoConfig(
      config({ ...costFields, 'jtCargo.contractRates': 'garbage' }),
    );
    expect(result.costEnabled).toBe(true);
    expect(result.contractRates).toBeNull();
    expect(result.contractRatesError).toBeTruthy();
  });

  const syntheticExpressTable = {
    bands: [
      { maxGrams: 500, rates: { LUZON: '10', NCR: '20', VISAYAS: '30', MINDANAO: '40', ISLAND: '50' } },
    ],
    zoneByProvince: { 'Metro Manila': 'NCR', Bulacan: 'LUZON' },
  };

  it('parses a base64 Express routing table', () => {
    const encoded = Buffer.from(
      JSON.stringify(syntheticExpressTable),
      'utf8',
    ).toString('base64');
    const result = readJtCargoConfig(
      config({ ...costFields, 'jtCargo.expressRates': encoded }),
    );
    expect(result.costEnabled).toBe(true);
    expect(result.expressRates).toMatchObject({
      zoneByProvince: { 'metro manila': 'NCR', bulacan: 'LUZON' },
    });
    expect(result.expressRatesError).toBeNull();
  });

  it('reports a malformed Express table without disabling costs', () => {
    const result = readJtCargoConfig(
      config({ ...costFields, 'jtCargo.expressRates': 'garbage' }),
    );
    expect(result.costEnabled).toBe(true);
    expect(result.expressRates).toBeNull();
    expect(result.expressRatesError).toBeTruthy();
  });
});
