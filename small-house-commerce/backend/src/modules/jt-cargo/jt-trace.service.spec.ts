import { describe, expect, it, vi } from 'vitest';
import { JtTraceService } from './jt-trace.service.js';

describe('JtTraceService.ingest', () => {
  it('records every mapped event and reports malformed details', async () => {
    const record = vi.fn(async () => ({ id: 'event-1' }));
    const findFirst = vi.fn(async () => ({
      id: 'shipment-1', orderId: 'order-1', trackingNumber: 'JT-TEST-1',
    }));
    const service = new JtTraceService(
      { shipment: { findFirst } } as never,
      { record } as never,
    );
    const result = await service.ingest({
      billCode: 'JT-TEST-1',
      details: [
        { scanTime: '2026-05-09 09:57:32', desc: 'A' },
        { scanTime: 'bad', desc: 'B' },
      ],
    });
    expect(result).toEqual({ inserted: 1, skipped: 1 });
    expect(record).toHaveBeenCalledWith(
      'order-1',
      'shipment-1',
      expect.objectContaining({ normalizedStatus: 'UNKNOWN', source: 'JT_CARGO' }),
      undefined,
    );
  });

  it('ignores a bill code with no matching shipment', async () => {
    const service = new JtTraceService(
      { shipment: { findFirst: vi.fn(async () => null) } } as never,
      { record: vi.fn() } as never,
    );
    await expect(service.ingest({ billCode: 'MISSING', details: [] }))
      .resolves.toEqual({ inserted: 0, skipped: 0 });
  });
});
