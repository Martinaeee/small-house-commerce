import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { JtExpressTraceScheduler } from './jt-express-trace.scheduler.js';

function fixture(rows = [
  { id: 'ship-1', trackingNumber: 'JT-1', trackingFailures: 0 },
]) {
  const prisma = {
    shipment: {
      findMany: vi.fn(async (args: any) => {
        if (typeof args.where?.trackingNumber === 'string') {
          return rows
            .filter((row) => row.trackingNumber === args.where.trackingNumber)
            .map((row) => ({ id: row.id, trackingFailures: row.trackingFailures }));
        }
        return rows;
      }),
      findUnique: vi.fn(async () => rows[0] && {
        id: rows[0].id,
        trackingProvider: 'JT_EXPRESS',
        trackingNumber: rows[0].trackingNumber,
        trackingCheckedAt: null,
      }),
      update: vi.fn(async () => ({})),
      count: vi.fn(async () => rows.length),
    },
    logisticsEvent: { count: vi.fn(async () => 0) },
  };
  const client = {
    enabled: true,
    trace: vi.fn(async (codes: string[]) => ({
      items: codes.map((billCode) => ({ billCode, details: [] })),
      failures: [],
    })),
  };
  const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
  return { prisma, client, trace };
}

describe('JtExpressTraceScheduler', () => {
  it('polls only JT_EXPRESS shipments and marks success', async () => {
    const { prisma, client, trace } = fixture();
    const scheduler = new JtExpressTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    const now = new Date('2026-01-01T00:00:00Z');
    await scheduler.tick(now);
    expect(prisma.shipment.findMany.mock.calls[0][0].where).toMatchObject({
      trackingProvider: 'JT_EXPRESS',
    });
    expect(client.trace).toHaveBeenCalledWith(['JT-1']);
    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          trackingCheckedAt: now,
          trackingFailures: 0,
        }),
      }),
    );
    expect(scheduler.health().counts).toEqual({ due: 1, unknownScans: 0 });
  });

  it('marks per-waybill failures as non-retryable and keeps successful items', async () => {
    const { prisma, client, trace } = fixture([
      { id: 'ship-1', trackingNumber: 'GOOD-1', trackingFailures: 0 },
      { id: 'ship-2', trackingNumber: 'BAD-1', trackingFailures: 0 },
    ]);
    client.trace.mockResolvedValueOnce({
      items: [{ billCode: 'GOOD-1', details: [] }],
      failures: [{ billCode: 'BAD-1', reason: 'S04' }],
    });
    const scheduler = new JtExpressTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    const now = new Date('2026-01-01T00:00:00Z');
    await scheduler.tick(now);
    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ship-2' },
        data: expect.objectContaining({
          trackingNextCheckAt: new Date(now.getTime() + 24 * 60 * 60_000),
          trackingError: 'S04',
        }),
      }),
    );
    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ship-1' },
        data: expect.objectContaining({ trackingFailures: 0 }),
      }),
    );
  });

  it('pauses the worker on a signature failure', async () => {
    const { prisma, client, trace } = fixture();
    client.trace.mockRejectedValueOnce({ kind: 'SIGNATURE', retryable: false });
    const scheduler = new JtExpressTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));
    expect(scheduler.health().pausedUntil).toBeInstanceOf(Date);
    expect(trace.ingest).not.toHaveBeenCalled();
  });

  it('backs off retryably when ingest fails after a successful trace', async () => {
    const { prisma, trace } = fixture();
    trace.ingest.mockRejectedValueOnce(new Error('db down'));
    const scheduler = new JtExpressTraceScheduler(
      prisma as never,
      { enabled: true, trace: vi.fn(async (codes: string[]) => ({
        items: codes.map((billCode) => ({ billCode, details: [] })),
        failures: [],
      })) } as never,
      trace as never,
    );
    const now = new Date('2026-01-01T00:00:00Z');
    await scheduler.tick(now);
    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          trackingNextCheckAt: new Date(now.getTime() + 30 * 60_000),
          trackingFailures: 1,
        }),
      }),
    );
  });

  it('refreshes only a JT_EXPRESS shipment', async () => {
    const { prisma, client, trace } = fixture();
    const scheduler = new JtExpressTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    prisma.shipment.findUnique.mockResolvedValueOnce({
      id: 'ship-1',
      trackingProvider: 'JT_CARGO',
      trackingNumber: 'JT-1',
      trackingCheckedAt: null,
    } as never);
    await expect(scheduler.refresh('ship-1')).rejects.toThrow('Shipment is not J&T Express');
    expect(client.trace).not.toHaveBeenCalled();
  });

  it('allows a manual refresh right after an automatic poll', async () => {
    const { prisma, client, trace } = fixture();
    prisma.shipment.findUnique.mockResolvedValueOnce({
      id: 'ship-1',
      trackingProvider: 'JT_EXPRESS',
      trackingNumber: 'JT-1',
      trackingCheckedAt: new Date('2026-01-01T00:00:00Z'),
    } as never);
    const scheduler = new JtExpressTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await expect(
      scheduler.refresh('ship-1', new Date('2026-01-01T00:00:05Z')),
    ).resolves.toEqual({ inserted: 0 });
    expect(client.trace).toHaveBeenCalledWith(['JT-1']);
  });

  it('limits manual refreshes to once per minute', async () => {
    const { prisma, client, trace } = fixture();
    const scheduler = new JtExpressTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    const first = new Date('2026-01-01T00:00:00Z');
    await expect(scheduler.refresh('ship-1', first)).resolves.toEqual({ inserted: 0 });
    const failure = await scheduler
      .refresh('ship-1', new Date(first.getTime() + 30_000))
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HttpException);
    expect((failure as HttpException).getStatus()).toBe(429);
    expect(client.trace).toHaveBeenCalledTimes(1);
  });

  it('allows another manual refresh after a minute', async () => {
    const { prisma, client, trace } = fixture();
    const scheduler = new JtExpressTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    const first = new Date('2026-01-01T00:00:00Z');
    await scheduler.refresh('ship-1', first);
    await scheduler.refresh('ship-1', new Date(first.getTime() + 90_000));
    expect(client.trace).toHaveBeenCalledTimes(2);
    expect(trace.ingest).toHaveBeenCalledTimes(2);
  });
});
