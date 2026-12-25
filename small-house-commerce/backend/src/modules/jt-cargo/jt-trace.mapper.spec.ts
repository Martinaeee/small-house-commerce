import { describe, expect, it } from 'vitest';
import { mapJtScan, mapJtTrace, parseJtScanTime } from './jt-trace.mapper.js';

describe('parseJtScanTime', () => {
  it('interprets a zone-less scan as UTC+8', () => {
    expect(parseJtScanTime('2026-05-09 09:57:32')?.toISOString()).toBe(
      '2026-05-09T01:57:32.000Z',
    );
  });

  it('interprets a zone-less `T`-separated scan as UTC+8', () => {
    expect(parseJtScanTime('2026-05-09T09:57:32')?.toISOString()).toBe(
      '2026-05-09T01:57:32.000Z',
    );
  });

  it('interprets a zone-less scan with fractional seconds as UTC+8', () => {
    expect(parseJtScanTime('2026-05-09 09:57:32.000')?.toISOString()).toBe(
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

  it('classifies 113 Delivered as SIGNED', () => {
    const event = mapJtScan('JT-TEST-1', {
      scanTime: '2026-05-09 09:57:32',
      scanCode: '113',
      scanType: 'Delivered',
      desc: 'Parcel delivered',
    }, new Date());
    expect(event).toMatchObject({
      source: 'JT_CARGO',
      normalizedStatus: 'SIGNED',
      scanCode: '113',
      scanType: 'Delivered',
    });
  });

  it('classifies an explicit Delivered scan type as SIGNED even without a code', () => {
    const event = mapJtScan('JT-TEST-1', {
      scanTime: '2026-05-09 09:57:32',
      scanType: 'Delivered',
    }, new Date());
    expect(event).toMatchObject({
      source: 'JT_CARGO',
      normalizedStatus: 'SIGNED',
      scanCode: null,
    });
  });

  it('reads alternate scanTypeCode and scanTypeName fields', () => {
    const event = mapJtScan('JT-TEST-1', {
      scanTime: '2026-05-09 09:57:32',
      scanTypeCode: '113',
      scanTypeName: 'Delivered',
      desc: 'Parcel delivered',
    }, new Date());
    expect(event).toMatchObject({
      source: 'JT_CARGO',
      normalizedStatus: 'SIGNED',
      scanCode: '113',
      scanType: 'Delivered',
      description: 'Parcel delivered',
    });
    const nonDelivered = mapJtScan('JT-TEST-1', {
      scanTime: '2026-05-09 10:57:32',
      scanTypeCode: 3,
      scanTypeName: 'Outgoing scanning',
      desc: 'Departed from hub',
    }, new Date());
    expect(nonDelivered).toMatchObject({
      normalizedStatus: 'UNKNOWN',
      scanCode: '3',
      scanType: 'Outgoing scanning',
    });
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

  it('does not collapse scans that differ only in problemType', () => {
    const base = { scanTime: '2026-05-09 09:57:32', scanCode: '999', desc: 'Scan' };
    const mapped = mapJtTrace({
      billCode: 'JT-TEST-1',
      details: [
        { ...base, problemType: 'NONE' },
        { ...base, problemType: 'DAMAGED' },
      ],
    }, new Date());
    expect(mapped.events).toHaveLength(2);
    expect(new Set(mapped.events.map((event) => event.externalEventId)).size).toBe(2);
  });

  it('does not collapse scans that differ only in city', () => {
    const base = { scanTime: '2026-05-09 09:57:32', scanCode: '999', desc: 'Scan' };
    const mapped = mapJtTrace({
      billCode: 'JT-TEST-1',
      details: [
        { ...base, scanNetworkCity: 'QUEZON-CITY' },
        { ...base, scanNetworkCity: 'MANILA' },
      ],
    }, new Date());
    expect(mapped.events).toHaveLength(2);
    expect(new Set(mapped.events.map((event) => event.externalEventId)).size).toBe(2);
  });

  it('produces the same fingerprint across repeated polls', () => {
    const detail = {
      scanTime: '2026-05-09 09:57:32',
      scanCode: '999',
      desc: 'Scan',
      problemType: 'NONE',
      nextStopName: 'Hub',
    };
    const first = mapJtScan('JT-TEST-1', detail, new Date('2026-05-09T00:00:00Z'));
    const second = mapJtScan('JT-TEST-1', detail, new Date('2026-05-10T00:00:00Z'));
    expect(first?.externalEventId).toBe(second?.externalEventId);
  });
});
