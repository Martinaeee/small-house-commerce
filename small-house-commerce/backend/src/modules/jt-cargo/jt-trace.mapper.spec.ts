import { describe, expect, it } from 'vitest';
import { mapJtScan, mapJtTrace, parseJtScanTime } from './jt-trace.mapper.js';

describe('parseJtScanTime', () => {
  it('interprets a zone-less scan as UTC+8', () => {
    expect(parseJtScanTime('2026-05-09 09:57:32')?.toISOString()).toBe(
      '2026-05-09T01:57:32.000Z',
    );
  });

  it('keeps an explicit zone', () => {
    expect(parseJtScanTime('2026-05-09T09:57:32+08:00')?.toISOString()).toBe(
      '2026-05-09T01:57:32.000Z',
    );
  });

  it('returns null for garbage instead of inventing now', () => {
    expect(parseJtScanTime('not-a-date')).toBeNull();
  });
});

describe('mapJtScan', () => {
  it('maps scan fields without normalizing to a business status', () => {
    const event = mapJtScan('JT-TEST-1', {
      scanTime: '2026-05-09 09:57:32',
      scanCode: '999',
      scanType: 'Unknown scan',
      desc: 'Parcel moving',
      scanNetworkProvince: 'METRO-MANILA',
      scanNetworkCity: 'QUEZON-CITY',
      scanNetworkArea: 'CPO',
      staffContact: '09000000000',
      picUrl: ['https://example.test/photo.jpg'],
      problemType: 'NONE',
    }, new Date('2026-05-09T00:00:00Z'));
    expect(event).toMatchObject({
      source: 'JT_CARGO',
      normalizedStatus: 'UNKNOWN',
      externalStatus: 'Unknown scan',
      description: 'Parcel moving',
      scanCode: '999',
      province: 'METRO-MANILA',
      city: 'QUEZON-CITY',
      area: 'CPO',
      staffContact: '09000000000',
    });
    expect(event?.externalEventId).toHaveLength(64);
  });

  it('keeps a scan with no scanCode', () => {
    const event = mapJtScan('JT-TEST-1', {
      scanTime: '2026-05-09 09:57:32',
      desc: 'Delivered',
    }, new Date());
    expect(event).toMatchObject({ scanCode: null, normalizedStatus: 'UNKNOWN' });
  });

  it('returns null when scan time is malformed', () => {
    expect(mapJtScan('JT-TEST-1', { scanTime: 'bad' }, new Date())).toBeNull();
  });
});

describe('mapJtTrace', () => {
  it('maps every detail and reports malformed details', () => {
    const mapped = mapJtTrace({
      billCode: 'JT-TEST-1',
      details: [
        { scanTime: '2026-05-09 09:57:32', desc: 'A' },
        { scanTime: 'bad', desc: 'B' },
      ],
    }, new Date());
    expect(mapped.events).toHaveLength(1);
    expect(mapped.skipped).toBe(1);
  });
});
