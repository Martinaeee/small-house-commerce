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
});
