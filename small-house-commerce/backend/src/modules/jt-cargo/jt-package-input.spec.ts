import { describe, expect, it } from 'vitest';
import { buildPackageInput } from './jt-package-input.js';

const sku = {
  packageWeight: 10,
  productWeight: 8,
  packageWidth: 50,
  packageHeight: 40,
  packageDepth: 30,
};

describe('buildPackageInput', () => {
  it('uses volume weight when it exceeds actual weight', () => {
    const result = buildPackageInput([{ quantity: 1, sku }]);
    expect(result).toMatchObject({
      ok: true,
      totalQuantity: 1,
      actualWeightKg: '10.000',
      volumetricWeightKg: '12.000',
      submittedWeightKg: '12.000',
    });
  });

  it('sums chargeable weight across units without pre-rounding', () => {
    const result = buildPackageInput([{ quantity: 2, sku: { ...sku, packageWeight: 12.1 } }]);
    expect(result.ok).toBe(true);
    expect(result.submittedWeightKg).toBe('24.200');
  });

  it('falls back to product weight only for the weight field', () => {
    const result = buildPackageInput([{ quantity: 1, sku: { ...sku, packageWeight: null } }]);
    expect(result.actualWeightKg).toBe('8.000');
  });

  it('refuses to invent a package when a dimension or weight is missing', () => {
    const result = buildPackageInput([{ quantity: 1, sku: { ...sku, packageWidth: null } }]);
    expect(result).toMatchObject({ ok: false });
    expect(result.missing).toContain('packageWidth');
  });

  it('keeps an empty line list invalid rather than defaulting to one parcel', () => {
    const result = buildPackageInput([]);
    expect(result).toMatchObject({ ok: false, totalQuantity: 0 });
  });

  it('records each piece volume so routing can price the small parcel', () => {
    const result = buildPackageInput([{ quantity: 2, sku }]);
    expect(result.packages).toHaveLength(2);
    expect(result.packages[0]).toMatchObject({ volumeCm3: '60000.000' });
  });
});
