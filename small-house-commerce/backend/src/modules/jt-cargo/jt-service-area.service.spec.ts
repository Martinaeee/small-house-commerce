import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { JtServiceAreaService } from './jt-service-area.service.js';

describe('JtServiceAreaService', () => {
  it('loads the updated J&T coverage table without carrier credentials', async () => {
    const service = new JtServiceAreaService();

    const dictionary = await service.getDictionary();

    expect(dictionary.counts).toEqual({ provinces: 32, cities: 413, areas: 11620 });
    expect(service.health()).toMatchObject({
      enabled: true,
      loaded: true,
      provinces: 32,
      cities: 413,
      areas: 11620,
      lastError: null,
    });
  });

  it('classifies addresses against the updated coverage table', async () => {
    const service = new JtServiceAreaService();
    await service.getDictionary();

    expect(
      service.classify({ province: 'Bulacan', city: 'Balagtas', barangay: 'Borol 1st' }),
    ).toBe('IN_AREA');
    expect(
      service.classify({ province: 'Bulacan', city: 'Guiguinto', barangay: 'Daungan' }),
    ).toBe('IN_AREA');
    expect(
      service.classify({ province: 'Bulacan', city: 'Balagtas', barangay: 'Not covered' }),
    ).toBe('OUT_OF_AREA');
  });

  it('marks provinces dropped from the updated table as out of area', async () => {
    const service = new JtServiceAreaService();
    await service.getDictionary();

    expect(
      service.classify({ province: 'Bohol', city: 'Tagbilaran City', barangay: 'Poblacion' }),
    ).toBe('OUT_OF_AREA');
  });

  it('treats a city listed without districts as fully covered', async () => {
    const service = new JtServiceAreaService();
    await service.getDictionary();

    expect(
      service.classify({ province: 'Pampanga', city: 'Mexico', barangay: 'Any Barangay' }),
    ).toBe('IN_AREA');
  });

  it('warm-loads on module init and refresh rebuilds the embedded table', async () => {
    const service = new JtServiceAreaService();
    service.onModuleInit();
    expect(service.health().loaded).toBe(true);
    await expect(service.refresh()).resolves.toMatchObject({
      counts: { provinces: 32 },
    });
  });
});
