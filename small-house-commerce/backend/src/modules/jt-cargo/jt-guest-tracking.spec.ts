import { describe, expect, it } from 'vitest';
import { guestJtTracking } from './jt-guest-tracking.js';

const base = {
  source: 'JT_CARGO',
  normalizedStatus: 'UNKNOWN',
  description: 'Out for delivery',
  scanType: 'Out for delivery',
  province: 'METRO-MANILA',
  city: 'QUEZON-CITY',
  area: 'CPO',
  staffContact: '09000000000',
  eventTime: new Date('2026-05-09T01:57:32Z'),
};

describe('guestJtTracking', () => {
  it('shows the phone only on the latest delivery-stage event, in chronological order', () => {
    const historical = {
      ...base,
      staffContact: '09000000001',
      eventTime: new Date('2026-05-08T00:00:00Z'),
    };
    const events = [base, historical];

    expect(guestJtTracking(events)).toEqual([
      {
        description: 'Out for delivery',
        location: 'CPO, QUEZON-CITY, METRO-MANILA',
        at: '2026-05-08T00:00:00.000Z',
      },
      {
        description: 'Out for delivery',
        location: 'CPO, QUEZON-CITY, METRO-MANILA',
        at: '2026-05-09T01:57:32.000Z',
        courierPhone: '09000000000',
      },
    ]);
    expect(events).toEqual([base, historical]);
  });

  it('never falls back to a historical phone when the latest scan is not out for delivery', () => {
    const result = guestJtTracking([
      { ...base, eventTime: '2026-05-08T00:00:00Z' },
      { ...base, description: 'Received at hub', scanType: 'Hub' },
    ]);

    expect(result.every((event) => !('courierPhone' in event))).toBe(true);
  });

  it('also shows the delivery phone for JT_EXPRESS scans', () => {
    expect(guestJtTracking([{ ...base, source: 'JT_EXPRESS' }])[0]).toHaveProperty(
      'courierPhone',
      '09000000000',
    );
  });

  it('never shows a Qianyi phone', () => {
    expect(guestJtTracking([{ ...base, source: 'QIANYI' }])[0]).not.toHaveProperty(
      'courierPhone',
    );
  });

  it.each([
    'Delivered',
    'Not out for delivery',
    'Awaiting out for delivery',
    'Delivery failed',
    'Delivery in progress failed',
    '派送完成',
    '派送失败',
    '未派送',
  ])('does not mistake %s for an active delivery stage', (stage) => {
    expect(guestJtTracking([{ ...base, description: stage, scanType: stage }])[0])
      .not.toHaveProperty('courierPhone');
  });

  it('does not let a description override an explicitly non-delivery scan type', () => {
    expect(guestJtTracking([{ ...base, scanType: 'Delivered' }])[0])
      .not.toHaveProperty('courierPhone');
  });

  it.each(['Out for delivery', 'delivering', 'Delivery in progress', '派送', '派送中'])(
    'recognises the active delivery stage %s',
    (stage) => {
      expect(guestJtTracking([{ ...base, scanType: stage }])[0])
        .toHaveProperty('courierPhone', '09000000000');
    },
  );

  it('uses the description to identify the stage only when scan type is absent', () => {
    expect(guestJtTracking([{ ...base, scanType: null }])[0])
      .toHaveProperty('courierPhone', '09000000000');
  });

  it('never reuses the older phone when the latest delivery scan has none', () => {
    const result = guestJtTracking([
      { ...base, eventTime: '2026-05-08T00:00:00Z' },
      { ...base, staffContact: null },
    ]);

    expect(result.every((event) => !('courierPhone' in event))).toBe(true);
  });

  it.each([null, '', '   '])('omits an absent or blank contact (%s)', (staffContact) => {
    expect(guestJtTracking([{ ...base, staffContact }])[0])
      .not.toHaveProperty('courierPhone');
  });

  it('returns only allowlisted fields even when the source event contains private fields', () => {
    const event = {
      ...base,
      scanCode: 'internal-code',
      staffName: 'Internal staff',
      networkName: 'Internal network',
      nextStopName: 'Internal next stop',
      problemType: 'Internal problem',
      photoUrls: ['https://example.invalid/private-photo'],
      rawPayload: { private: 'internal' },
      rawPayloadReference: 'internal-reference',
    };

    expect(guestJtTracking([event])).toEqual([
      {
        description: 'Out for delivery',
        location: 'CPO, QUEZON-CITY, METRO-MANILA',
        at: '2026-05-09T01:57:32.000Z',
        courierPhone: '09000000000',
      },
    ]);
  });

  it('does not expose the internal network name as a location fallback', () => {
    const event = {
      ...base,
      province: null,
      city: null,
      area: null,
      networkName: 'Internal network',
    };

    expect(guestJtTracking([event])[0].location).toBeNull();
  });

  it('falls back to the scan type, then Scan, for a missing description', () => {
    expect(guestJtTracking([{ ...base, description: null }])[0].description)
      .toBe('Out for delivery');
    expect(guestJtTracking([{ ...base, description: null, scanType: null }])[0].description)
      .toBe('Scan');
  });

  it('handles an invalid timestamp without exposing a phone', () => {
    expect(guestJtTracking([{ ...base, eventTime: 'invalid' }])).toEqual([
      {
        description: 'Out for delivery',
        location: 'CPO, QUEZON-CITY, METRO-MANILA',
        at: '1970-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('does not reveal a historical phone when an invalid timestamp makes the latest scan uncertain', () => {
    const result = guestJtTracking([
      base,
      { ...base, description: 'Received at hub', scanType: 'Hub', eventTime: 'invalid' },
    ]);

    expect(result).toHaveLength(2);
    expect(result.every((event) => !('courierPhone' in event))).toBe(true);
  });

  it('hides all contacts when tied latest timestamps do not identify a unique current scan', () => {
    const result = guestJtTracking([base, { ...base, staffContact: '09000000001' }]);

    expect(result).toHaveLength(2);
    expect(result.every((event) => !('courierPhone' in event))).toBe(true);
  });

  it.each([
    '09000000001',
    '+63 (900) 000-0001',
    '0900 000 0001',
    '(0900)0000001',
    '0917-123-4567',
    '917 123 4567',
    '+63 917 123 4567',
    '63 900 000 0001',
    '+123 (456) 789-012-345',
    '09000000001 +63 (900) 000-0002',
  ])('redacts phone-like text in descriptions and scan type fallbacks (%s)', (candidate) => {
    const text = `Contact ${candidate} for updates`;
    for (const event of [
      { ...base, description: text, staffContact: null },
      { ...base, description: null, scanType: text, staffContact: null },
    ]) {
      const result = guestJtTracking([event]);
      expect(result[0].description).toBe('Contact [redacted] for updates');
      expect(JSON.stringify(result)).not.toContain(candidate);
    }
  });

  it.each([
    '2026-05-09 scan',
    'Waybill 1234567890',
    'Waybill 1234567890123',
    'ID 1234-5678-9012',
    'Coordinates 14.5995, 120.9842',
  ])('preserves non-phone dates, waybills, IDs and coordinates (%s)', (text) => {
    for (const event of [
      { ...base, description: text, scanType: 'Hub', staffContact: null },
      { ...base, description: null, scanType: text, staffContact: null },
    ]) {
      expect(guestJtTracking([event])[0].description).toBe(text);
    }
  });

  it('preserves ordinary short numeric references in guest text', () => {
    const result = guestJtTracking([{
      ...base,
      description: 'Hub 123456: parcel 2, bay 10, ref 1234567',
      staffContact: null,
    }]);

    expect(result[0].description).toBe('Hub 123456: parcel 2, bay 10, ref 1234567');
  });

  it.each([
    'CPO (0900) 000-0001',
    'CPO 0917-123-4567',
    'CPO +63 917 123 4567',
  ])('also redacts phone-like contacts from the public location text (%s)', (area) => {
    const result = guestJtTracking([{ ...base, area }]);

    expect(result[0].location).toBe('CPO [redacted], QUEZON-CITY, METRO-MANILA');
  });

  it('preserves a waybill-like numeric location', () => {
    const result = guestJtTracking([{ ...base, area: 'CPO 1234567890' }]);

    expect(result[0].location).toBe('CPO 1234567890, QUEZON-CITY, METRO-MANILA');
  });

  it.each([
    { scanType: 'Out for delivery', description: 'Delivery failed' },
    { scanType: 'Delivered', description: 'Out for delivery' },
    { scanType: 'Out for delivery', description: 'Returned to sender' },
    { scanType: 'Out for delivery', description: 'Return to sender' },
    { scanType: 'Out for delivery', description: 'Delivery complete' },
    { scanType: '派送中', description: '派送失败' },
    { scanType: 'Signed', description: 'Out for delivery' },
    { scanType: 'Out for delivery', description: 'Not out for delivery' },
  ])(
    'hides the contact when another stage field contradicts delivery (%j)',
    ({ scanType, description }) => {
      expect(guestJtTracking([{ ...base, scanType, description }])[0])
        .not.toHaveProperty('courierPhone');
    },
  );

  it('authorizes the latest contact only when positive fields have no contradiction', () => {
    expect(guestJtTracking([{ ...base, scanType: 'delivering', description: 'Out for delivery' }])[0])
      .toHaveProperty('courierPhone', '09000000000');
  });

  it('suppresses every contact once the shipment is authoritatively signed', () => {
    const result = guestJtTracking([base], { signedAt: '2026-05-10T00:00:00Z' });

    expect(result[0]).not.toHaveProperty('courierPhone');
  });

  it('keeps the latest contact while the shipment is not signed', () => {
    const result = guestJtTracking([base], { signedAt: null });

    expect(result[0]).toHaveProperty('courierPhone', '09000000000');
  });

  it('omits the contact when the lookup did not verify personal details', () => {
    const result = guestJtTracking([base], {
      signedAt: null,
      includeCourierPhone: false,
    });

    expect(result[0]).not.toHaveProperty('courierPhone');
    expect(result[0]?.description).toBeTruthy();
  });

  it('returns an empty timeline without events', () => {
    expect(guestJtTracking([])).toEqual([]);
  });
});
