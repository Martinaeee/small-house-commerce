import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const schema = readFileSync(resolve(__dirname, 'order.prisma'), 'utf8');

describe('J&T cost schema', () => {
  it('defines append-only estimates and every explicit failure status', () => {
    for (const value of [
      'PROFILE_UNCONFIGURED', 'ADDRESS_UNMAPPED', 'MISSING_PACKAGE_DATA',
      'RATE_UNAVAILABLE', 'AMOUNT_MISMATCH', 'API_ERROR',
    ]) expect(schema).toContain(value);
    expect(schema).toMatch(/dedupeKey\s+String\s+@unique/);
  });

  it('defines warehouse profiles and address mappings', () => {
    expect(schema).toContain('model JtWarehouseProfile');
    expect(schema).toContain('model JtAddressMapping');
    expect(schema).toContain('credentialKey');
    expect(schema).toContain('psgcKey');
  });

  it('keeps recipient PII out of the cost input columns', () => {
    const model = schema.slice(schema.indexOf('model ShippingCostEstimate'));
    expect(model).not.toContain('recipientName');
    expect(model).not.toContain('phone');
    expect(model).not.toContain('streetAddress');
  });
});
