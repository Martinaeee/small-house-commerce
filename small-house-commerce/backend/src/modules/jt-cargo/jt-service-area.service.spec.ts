import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JtServiceAreaService } from './jt-service-area.service.js';
import type { JtAddressDictionaryRow } from './jt-service-area.js';

const rows: JtAddressDictionaryRow[] = [
  { provinceName: 'BULACAN' },
  { provinceName: 'BULACAN', cityName: 'BALAGTAS', areaName: 'BOROL 1ST' },
];

function clientWith(addressDictionary: () => Promise<JtAddressDictionaryRow[]>) {
  return {
    enabled: true,
    addressDictionary: vi.fn(addressDictionary),
  };
}

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('JtServiceAreaService', () => {
  it('fetches the dictionary once and classifies from the cache', async () => {
    const client = clientWith(async () => rows);
    const service = new JtServiceAreaService(client as never);

    const first = await service.getDictionary();
    const second = await service.getDictionary();

    expect(first?.counts).toEqual({ provinces: 1, cities: 1, areas: 1 });
    expect(second).toBe(first);
    expect(client.addressDictionary).toHaveBeenCalledOnce();
    expect(
      service.classify({ province: 'Bulacan', city: 'Balagtas', barangay: 'Borol 1st' }),
    ).toBe('IN_AREA');
    expect(service.health()).toMatchObject({
      enabled: true,
      loaded: true,
      provinces: 1,
      cities: 1,
      areas: 1,
      lastError: null,
    });
  });

  it('coalesces concurrent first loads into one carrier request', async () => {
    let resolve!: (value: JtAddressDictionaryRow[]) => void;
    const client = clientWith(
      () =>
        new Promise<JtAddressDictionaryRow[]>((res) => {
          resolve = res;
        }),
    );
    const service = new JtServiceAreaService(client as never);

    const first = service.getDictionary();
    const second = service.getDictionary();
    resolve(rows);

    const firstDictionary = await first;
    expect(firstDictionary).toMatchObject({ counts: { cities: 1 } });
    await expect(second).resolves.toBe(firstDictionary);
    expect(client.addressDictionary).toHaveBeenCalledOnce();
  });

  it('keeps serving the last good dictionary when a refresh fails', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T00:00:00.000Z'));
    const client = clientWith(async () => rows);
    const service = new JtServiceAreaService(client as never);
    await service.getDictionary();

    client.addressDictionary.mockRejectedValueOnce(new Error('carrier down'));
    await expect(service.refresh()).resolves.toMatchObject({ counts: { cities: 1 } });

    expect(service.health()).toMatchObject({
      loaded: true,
      lastError: 'carrier down',
    });
    expect(
      service.classify({ province: 'Bulacan', city: 'Balagtas', barangay: 'Borol 1st' }),
    ).toBe('IN_AREA');
  });

  it('returns UNKNOWN until a dictionary is available', async () => {
    const client = clientWith(async () => {
      throw new Error('offline');
    });
    const service = new JtServiceAreaService(client as never);

    await expect(service.getDictionary()).resolves.toBeNull();
    expect(
      service.classify({ province: 'Bulacan', city: 'Balagtas' }),
    ).toBe('UNKNOWN');
    expect(service.health()).toMatchObject({
      loaded: false,
      provinces: 0,
      cities: 0,
      areas: 0,
      lastError: 'offline',
    });
  });

  it('rejects an empty dictionary as a failed refresh', async () => {
    const client = clientWith(async () => []);
    const service = new JtServiceAreaService(client as never);
    await expect(service.refresh()).resolves.toBeNull();
    expect(service.health().lastError).toBe('J&T Cargo address dictionary is empty');
  });

  it('revalidates in the background after 24 hours while returning the cache', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T00:00:00.000Z'));
    const client = clientWith(async () => rows);
    const service = new JtServiceAreaService(client as never);
    await service.getDictionary();
    expect(client.addressDictionary).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date('2026-12-22T00:00:01.000Z'));
    const cached = await service.getDictionary();
    expect(cached?.counts.cities).toBe(1);
    await vi.runAllTimersAsync();
    expect(client.addressDictionary).toHaveBeenCalledTimes(2);
  });

  it('does not call the carrier when credentials are not configured', async () => {
    const client = { enabled: false, addressDictionary: vi.fn() };
    const service = new JtServiceAreaService(client as never);
    service.onModuleInit();

    await expect(service.getDictionary()).resolves.toBeNull();
    expect(client.addressDictionary).not.toHaveBeenCalled();
    expect(service.health()).toMatchObject({ enabled: false, loaded: false });
  });

  it('warm-loads on module init when the client is enabled', async () => {
    const client = clientWith(async () => rows);
    const service = new JtServiceAreaService(client as never);
    service.onModuleInit();
    await vi.waitFor(() => expect(client.addressDictionary).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(service.health().loaded).toBe(true));
  });
});
