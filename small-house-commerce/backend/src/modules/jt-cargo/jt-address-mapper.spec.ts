import { describe, expect, it, vi } from 'vitest';
import {
  addressCandidates,
  carrierAddress,
  JtAddressMapper,
  psgcKey,
} from './jt-address-mapper.js';

describe('addressCandidates', () => {
  it('transforms province and city spaces into the J&T hyphen dictionary', () => {
    expect(addressCandidates('Metro Manila', 'Quezon City', 'Quezon City CPO')[1]).toEqual({
      province: 'METRO-MANILA',
      city: 'QUEZON-CITY',
      area: 'QUEZON CITY CPO',
    });
  });

  it('preserves barangay punctuation and spaces', () => {
    expect(addressCandidates('Bulacan', 'Balagtas', 'Borol 1st')[0].area).toBe('BOROL 1ST');
  });

  it('is deterministic and capped', () => {
    expect(addressCandidates('Davao del Sur', 'Davao City', 'Matina Crossing').length).toBeLessThanOrEqual(2);
  });

  it('turns "City of X" into the J&T CITY-suffix form', () => {
    expect(
      addressCandidates('Metro Manila', 'City of Quezon', 'Quezon City CPO').some(
        (candidate) => candidate.city === 'QUEZON-CITY',
      ),
    ).toBe(true);
  });

  it('strips combining diacritics', () => {
    expect(
      addressCandidates('Niño', 'Cebu', null).some(
        (candidate) => candidate.province === 'NINO',
      ),
    ).toBe(true);
  });

  it('dedupes identical candidates for single-token province and city', () => {
    expect(addressCandidates('Bulacan', 'Balagtas', null)).toHaveLength(1);
  });
});

describe('carrierAddress', () => {
  it('adds the CITY suffix the carrier dictionary expects', () => {
    expect(carrierAddress('Metro Manila', 'Quezon', 'Fairview')).toEqual({
      province: 'METRO-MANILA',
      city: 'QUEZON-CITY',
      area: 'FAIRVIEW',
    });
    expect(carrierAddress('Laguna', 'Santa Rosa', 'Dita')).toEqual({
      province: 'LAGUNA',
      city: 'SANTA-ROSA-CITY',
      area: 'DITA',
    });
    expect(carrierAddress('Misamis Oriental', 'Cagayan de Oro', 'Balulang')).toEqual({
      province: 'MISAMIS-ORIENTAL',
      city: 'CAGAYAN-DE-ORO-CITY',
      area: 'BALULANG',
    });
  });

  it('keeps exact carrier names and normalizes barangay spelling', () => {
    expect(carrierAddress('Bulacan', 'Balagtas', 'Borol 1st')).toEqual({
      province: 'BULACAN',
      city: 'BALAGTAS',
      area: 'BOROL 1ST',
    });
    expect(carrierAddress('Metro Manila', 'Quezon City', 'Quezon City CPO')).toEqual({
      province: 'METRO-MANILA',
      city: 'QUEZON-CITY',
      area: 'QUEZON CITY CPO',
    });
  });

  it('falls back to the hyphenated candidate when the carrier does not list it', () => {
    expect(carrierAddress('Atlantis', 'Lost City', 'Nowhere')).toEqual({
      province: 'ATLANTIS',
      city: 'LOST-CITY',
      area: 'NOWHERE',
    });
  });
});

describe('JtAddressMapper', () => {
  it('uses an explicit mapping before candidates', async () => {
    const prisma = { jtAddressMapping: { findUnique: vi.fn(async () => ({
      status: 'MANUAL_VERIFIED', jtProvince: 'METRO-MANILA',
      jtCity: 'QUEZON-CITY', jtArea: 'QUEZON CITY CPO',
    })) } };
    const mapper = new JtAddressMapper(prisma as never);
    const result = await mapper.candidatesFor('Metro Manila', 'Quezon City', 'Quezon City CPO');
    expect(result.mapping).toMatchObject({ status: 'MANUAL_VERIFIED' });
    expect(result.candidates).toEqual([{
      province: 'METRO-MANILA',
      city: 'QUEZON-CITY',
      area: 'QUEZON CITY CPO',
    }]);
  });

  it('returns candidates when no explicit mapping exists', async () => {
    const prisma = { jtAddressMapping: { findUnique: vi.fn(async () => null) } };
    const mapper = new JtAddressMapper(prisma as never);
    const result = await mapper.candidatesFor('Metro Manila', 'Quezon City', null);
    expect(result.mapping).toBeNull();
    expect(result.candidates.length).toBeGreaterThan(0);
  });

  it('falls back to candidates when the mapping is disabled', async () => {
    const prisma = { jtAddressMapping: { findUnique: vi.fn(async () => ({
      status: 'DISABLED', jtProvince: 'METRO-MANILA',
      jtCity: 'QUEZON-CITY', jtArea: 'QUEZON CITY CPO',
    })) } };
    const mapper = new JtAddressMapper(prisma as never);
    const result = await mapper.candidatesFor('Metro Manila', 'Quezon City', 'Quezon City CPO');
    expect(result.mapping).toBeNull();
    expect(result.candidates).toEqual(
      addressCandidates('Metro Manila', 'Quezon City', 'Quezon City CPO'),
    );
  });
});

describe('psgcKey', () => {
  it('normalizes case and surrounding whitespace', () => {
    expect(psgcKey(' metro manila ', 'quezon city', null)).toBe(
      psgcKey('METRO MANILA', 'QUEZON CITY', null),
    );
  });
});
