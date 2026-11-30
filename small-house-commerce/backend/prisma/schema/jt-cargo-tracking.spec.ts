import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const schema = readFileSync(
  resolve(__dirname, 'order.prisma'),
  'utf8',
);

describe('J&T tracking schema', () => {
  it('defines an explicit carrier provider, never inferred from carrier text', () => {
    expect(schema).toContain('enum CarrierTrackingProvider');
    expect(schema).toContain('trackingProvider');
    expect(schema).toContain('@@index([trackingProvider, trackingNextCheckAt])');
  });

  it('stores unknown scans as information events with source and scan detail', () => {
    expect(schema).toMatch(/enum LogisticsEventStatus \{[\s\S]*UNKNOWN/);
    expect(schema).toContain('enum LogisticsEventSource');
    expect(schema).toContain('scanCode');
    expect(schema).toContain('staffContact');
    expect(schema).toContain('photoUrls');
    expect(schema).toContain('rawPayload');
  });
});
