import { afterEach, describe, expect, it, vi } from 'vitest';
import { configuration, projectConfiguration } from './configuration.js';
import { parseEnv } from './env.validation.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('email application configuration', () => {
  it('projects validated provider and storefront values into ConfigService keys', () => {
    vi.stubEnv(
      'DATABASE_URL',
      'postgresql://postgres:postgres@localhost:5432/shop_test',
    );
    vi.stubEnv('JWT_SECRET', 'x'.repeat(32));
    vi.stubEnv('EMAIL_API_KEY', 're_test');
    vi.stubEnv('EMAIL_FROM', 'support@luwag.ph');
    vi.stubEnv('EMAIL_REPLY_TO', 'hello@luwag.ph');
    vi.stubEnv('STOREFRONT_BASE_URL', 'https://luwag.ph');

    expect(configuration().email).toEqual({
      apiKey: 're_test',
      from: 'support@luwag.ph',
      replyTo: 'hello@luwag.ph',
      storefrontBaseUrl: 'https://luwag.ph',
    });
  });
});

it('projects J&T Cargo trace settings into ConfigService keys', () => {
  const env = parseEnv({
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/shop_test',
    JWT_SECRET: 'x'.repeat(32),
    JT_CARGO_TRACE_ENABLED: 'true',
    JT_CARGO_API_ACCOUNT: 'api-account-synthetic',
    JT_CARGO_PRIVATE_KEY: 'p'.repeat(32),
  });
  const tree = projectConfiguration(env);
  expect(tree.jtCargo.traceEnabled).toBe('true');
  expect(tree.jtCargo.apiAccount).toBe('api-account-synthetic');
  expect(tree.jtCargo.baseUrl).toBe('https://openapi.jtcargo.com.ph');
});

it('projects J&T Cargo cost settings into ConfigService keys', () => {
  const env = parseEnv({
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/shop_test',
    JWT_SECRET: 'x'.repeat(32),
    JT_CARGO_COST_ENABLED: 'true',
    JT_CARGO_API_ACCOUNT: 'api-account-synthetic',
    JT_CARGO_PRIVATE_KEY: 'p'.repeat(32),
    JT_CARGO_CUSTOMER_CODE: 'CUSTOMER-SYNTHETIC',
    JT_CARGO_PASSWORD_CIPHER: 'A'.repeat(32),
    JT_CARGO_FREIGHT_VAT_RATE: '0.12',
    JT_CARGO_COD_FEE_RATE: '0.03',
    JT_CARGO_COD_FEE_VAT_RATE: '0.12',
    JT_CARGO_CONTRACT_RATES_B64: 'eyJaIjp7fX0=',
    JT_EXPRESS_RATES_B64: 'eyJ0ZXN0Ijp0cnVlfQ==',
  });
  const tree = projectConfiguration(env);
  expect(tree.jtCargo.costEnabled).toBe('true');
  expect(tree.jtCargo.customerCode).toBe('CUSTOMER-SYNTHETIC');
  expect(tree.jtCargo.passwordCipher).toBe('A'.repeat(32));
  expect(tree.jtCargo.freightVatRate).toBe('0.12');
  expect(tree.jtCargo.codFeeRate).toBe('0.03');
  expect(tree.jtCargo.codFeeVatRate).toBe('0.12');
  expect(tree.jtCargo.contractRates).toBe('eyJaIjp7fX0=');
  expect(tree.jtCargo.expressRates).toBe('eyJ0ZXN0Ijp0cnVlfQ==');
});
