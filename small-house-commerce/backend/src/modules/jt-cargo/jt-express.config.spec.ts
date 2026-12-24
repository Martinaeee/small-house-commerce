import { describe, expect, it } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import { readJtExpressConfig } from './jt-express.config.js';

function config(tree: Record<string, unknown>): ConfigService {
  return { get: (key: string) => tree[key] } as unknown as ConfigService;
}

describe('readJtExpressConfig', () => {
  it('is disabled without credentials', () => {
    const result = readJtExpressConfig(config({}));
    expect(result).toMatchObject({
      enabled: false,
      baseUrl: 'https://jtapi.jtexpress.ph',
      eccompanyid: '',
      customerid: '',
      key: '',
    });
  });

  it('refuses to enable when any credential is missing', () => {
    const result = readJtExpressConfig(
      config({
        'jtExpress.enabled': 'true',
        'jtExpress.eccompanyid': 'ECC-SYNTHETIC',
        'jtExpress.customerid': 'CUSTOMER-SYNTHETIC',
      }),
    );
    expect(result.enabled).toBe(false);
  });

  it('enables a complete configuration and trims surrounding slashes', () => {
    const result = readJtExpressConfig(
      config({
        'jtExpress.enabled': '1',
        'jtExpress.baseUrl': 'https://jtapi.jtexpress.ph/',
        'jtExpress.eccompanyid': 'ECC-SYNTHETIC',
        'jtExpress.customerid': 'CUSTOMER-SYNTHETIC',
        'jtExpress.key': 'k'.repeat(32),
      }),
    );
    expect(result).toMatchObject({
      enabled: true,
      baseUrl: 'https://jtapi.jtexpress.ph',
      eccompanyid: 'ECC-SYNTHETIC',
      customerid: 'CUSTOMER-SYNTHETIC',
      timeoutMs: 15_000,
    });
  });
});
