import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  buildTraceBatches,
  JtTraceScheduler,
} from './jt-trace.scheduler.js';

/**
 * The scheduler is pure orchestration: every collaborator is mocked so the
 * tests can observe the batching, isolation and pause/backoff decisions
 * without a database.
 */
interface ShipmentRow {
  id: string;
  trackingNumber: string;
  trackingFailures: number;
  trackingCheckedAt?: Date | null;
  trackingNextCheckAt?: Date | null;
}

function schedulerFixture(rows: ShipmentRow[] = [
  { id: 'ship-1', trackingNumber: 'GOOD-1', trackingFailures: 0 },
  { id: 'ship-2', trackingNumber: 'BAD-1', trackingFailures: 0 },
  { id: 'ship-3', trackingNumber: 'GOOD-2', trackingFailures: 0 },
]) {
  const prisma = {
    shipment: {
      findMany: vi.fn(async (args: any) => {
        expect(args.orderBy[0]).toEqual({
          trackingCheckedAt: { sort: 'asc', nulls: 'first' },
        });
        return rows;
      }),
      findMany: vi.fn(async (args: any) => {
        if (typeof args.where?.trackingNumber === 'string') {
          return rows
            .filter((item) => item.trackingNumber === args.where.trackingNumber)
            .map((item) => ({ id: item.id, trackingFailures: item.trackingFailures }));
        }
        expect(args.orderBy[0]).toEqual({
          trackingCheckedAt: { sort: 'asc', nulls: 'first' },
        });
        return rows;
      }),
      update: vi.fn(async () => ({})),
      count: vi.fn(async () => 3),
    },
    logisticsEvent: { count: vi.fn(async () => 2) },
    shippingCostEstimate: { count: vi.fn(async () => 0) },
  };
  const client = {
    enabled: true,
    trace: vi.fn(async (codes: string[]) => {
      if (codes.length > 1) throw { kind: 'VALIDATION', code: '145003100' };
      if (codes[0] === 'BAD-1') throw { kind: 'VALIDATION', code: '145003100' };
      return [{ billCode: codes[0], details: [] }];
    }),
  };
  const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
  return { prisma, client, trace, rows };
}

describe('buildTraceBatches', () => {
  it('caps one batch at 30 codes', () => {
    const codes = Array.from({ length: 31 }, (_, i) => `JT-${i}`);
    expect(buildTraceBatches(codes)).toHaveLength(2);
    expect(buildTraceBatches(codes)[0]).toHaveLength(30);
  });

  it('splits when the comma-joined code string exceeds 500 characters', () => {
    // Unique 40-character codes: 12 of them joined are 491 characters, a 13th
    // pushes the payload over 500, so the batch must split.
    const codes = Array.from(
      { length: 30 },
      (_, i) => `J${'1'.repeat(35)}${String(i).padStart(4, '0')}`,
    );
    expect(new Set(codes).size).toBe(30);
    const batches = buildTraceBatches(codes);
    expect(batches).toHaveLength(3);
    expect(batches.flat()).toHaveLength(30);
    for (const batch of batches) {
      expect(batch.join(',').length).toBeLessThanOrEqual(500);
    }
  });

  it('drops duplicate codes', () => {
    expect(buildTraceBatches(['A', 'A', 'B'])).toEqual([['A', 'B']]);
  });

  it('drops empty codes', () => {
    expect(buildTraceBatches(['A', '', 'B'])).toEqual([['A', 'B']]);
  });
});

describe('JtTraceScheduler.tick', () => {
  it('bisects a rejected batch and still updates the valid waybills', async () => {
    const { prisma, client, trace } = schedulerFixture();
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));
    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ship-1' },
        data: expect.objectContaining({ trackingNextCheckAt: expect.any(Date) }),
      }),
    );
  });

  it('advances every shipment sharing the same waybill', async () => {
    const { prisma, client, trace } = schedulerFixture([
      { id: 'ship-1', trackingNumber: 'DUP-1', trackingFailures: 0 },
      { id: 'ship-2', trackingNumber: 'DUP-1', trackingFailures: 0 },
    ]);
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    const now = new Date('2026-01-01T00:00:00Z');
    await scheduler.tick(now);

    for (const id of ['ship-1', 'ship-2']) {
      expect(prisma.shipment.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id },
          data: expect.objectContaining({
            trackingCheckedAt: now,
            trackingNextCheckAt: expect.any(Date),
          }),
        }),
      );
    }
  });

  it('queries only due J&T shipments with nulls-first ordering', async () => {
    const args: any[] = [];
    const prisma = {
      shipment: {
        findMany: vi.fn(async (query: any) => {
          args.push(query);
          return [];
        }),
        findFirst: vi.fn(async () => null),
        update: vi.fn(async () => ({})),
        count: vi.fn(async () => 0),
      },
      logisticsEvent: { count: vi.fn(async () => 0) },
    };
    const client = { enabled: true, trace: vi.fn(async () => []) };
    const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    const now = new Date('2026-01-01T00:00:00Z');
    await scheduler.tick(now);

    const query = args[0];
    expect(query.where).toEqual({
      trackingProvider: 'JT_CARGO',
      trackingNumber: { not: null },
      shippedAt: { gte: new Date('2025-12-02T00:00:00Z') },
      status: { notIn: ['SIGNED', 'CANCELLED'] },
      OR: [
        { trackingNextCheckAt: null },
        { trackingNextCheckAt: { lte: now } },
      ],
    });
    expect(query.orderBy).toEqual([
      { trackingCheckedAt: { sort: 'asc', nulls: 'first' } },
      { shippedAt: 'asc' },
      { id: 'asc' },
    ]);
    expect(query.take).toBe(90);
  });

  it('sends due waybills in batches capped at 30', async () => {
    const rows = Array.from({ length: 31 }, (_, i) => ({
      id: `ship-${i}`,
      trackingNumber: `JT-${i}`,
      trackingFailures: 0,
    }));
    const calls: string[][] = [];
    const prisma = {
      shipment: {
        findMany: vi.fn(async () => rows),
        findFirst: vi.fn(async (args: any) => ({
          id: rows.find((row) => row.trackingNumber === args.where.trackingNumber)!.id,
          trackingFailures: 0,
        })),
        update: vi.fn(async () => ({})),
        count: vi.fn(async () => 0),
      },
      logisticsEvent: { count: vi.fn(async () => 0) },
    };
    const client = {
      enabled: true,
      trace: vi.fn(async (codes: string[]) => {
        calls.push(codes);
        return codes.map((code) => ({ billCode: code, details: [] }));
      }),
    };
    const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));

    expect(calls).toHaveLength(2);
    expect(calls[0]).toHaveLength(30);
    expect(calls[1]).toEqual(['JT-30']);
  });

  it('backs off exponentially on a retryable failure', async () => {
    const rows = [{ id: 'ship-1', trackingNumber: 'GOOD-1', trackingFailures: 0 }];
    const { prisma } = schedulerFixture(rows);
    const now = new Date('2026-01-01T00:00:00Z');
    const client = {
      enabled: true,
      trace: vi.fn(async () => {
        throw { kind: 'SERVER', retryable: true };
      }),
    };
    const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(now);

    // failures 0 -> 1: ACTIVE_MS * 2^1 = 30 minutes.
    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ship-1' },
        data: expect.objectContaining({
          trackingCheckedAt: now,
          trackingNextCheckAt: new Date(now.getTime() + 30 * 60_000),
          trackingFailures: 1,
        }),
      }),
    );
  });

  it('caps retry backoff at six hours', async () => {
    const rows = [{ id: 'ship-1', trackingNumber: 'GOOD-1', trackingFailures: 5 }];
    const { prisma } = schedulerFixture(rows);
    const now = new Date('2026-01-01T00:00:00Z');
    const client = {
      enabled: true,
      trace: vi.fn(async () => {
        throw { kind: 'SERVER', retryable: true };
      }),
    };
    const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(now);

    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ship-1' },
        data: expect.objectContaining({
          trackingNextCheckAt: new Date(now.getTime() + 6 * 60 * 60_000),
          trackingFailures: 6,
        }),
      }),
    );
  });

  it('retries a non-retryable failure after 24 hours', async () => {
    const rows = [{ id: 'ship-1', trackingNumber: 'GOOD-1', trackingFailures: 0 }];
    const { prisma } = schedulerFixture(rows);
    const now = new Date('2026-01-01T00:00:00Z');
    const client = {
      enabled: true,
      trace: vi.fn(async () => {
        throw { kind: 'VALIDATION', code: '145003100', retryable: false };
      }),
    };
    const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(now);

    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ship-1' },
        data: expect.objectContaining({
          trackingNextCheckAt: new Date(now.getTime() + 24 * 60 * 60_000),
          trackingFailures: 1,
        }),
      }),
    );
  });

  it('pauses the whole worker on an authentication failure', async () => {
    const { prisma, trace } = schedulerFixture();
    const client = {
      enabled: true,
      trace: vi.fn(async () => {
        throw { kind: 'AUTH', code: '145003030' };
      }),
    };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));
    expect(scheduler.health().pausedUntil).toBeInstanceOf(Date);
    expect(trace.ingest).not.toHaveBeenCalled();
  });

  it('pauses on a business-authentication failure too', async () => {
    const { prisma, trace } = schedulerFixture();
    const client = {
      enabled: true,
      trace: vi.fn(async () => {
        throw { kind: 'BUSINESS_AUTH', code: '145003031' };
      }),
    };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));
    expect(scheduler.health().pausedUntil).toBeInstanceOf(Date);
    expect(trace.ingest).not.toHaveBeenCalled();
  });

  it('stops remaining batches in the same tick once authentication pauses the worker', async () => {
    const rows = Array.from({ length: 31 }, (_, i) => ({
      id: `ship-${i}`,
      trackingNumber: `JT-${i}`,
      trackingFailures: 0,
    }));
    const prisma = {
      shipment: {
        findMany: vi.fn(async () => rows),
        update: vi.fn(async () => ({})),
        count: vi.fn(async () => 0),
      },
      logisticsEvent: { count: vi.fn(async () => 0) },
    };
    const calls: string[][] = [];
    const client = {
      enabled: true,
      trace: vi.fn(async (codes: string[]) => {
        calls.push(codes);
        // The first batch (30 codes) is rejected as an authentication failure.
        throw { kind: 'AUTH', code: '145003030' };
      }),
    };
    const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));

    // Two batches exist, but the pause stops the second from being attempted.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toHaveLength(30);
    expect(scheduler.health().pausedUntil).toBeInstanceOf(Date);
    expect(trace.ingest).not.toHaveBeenCalled();
  });

  it('skips a tick while paused and resumes after the pause expires', async () => {
    const { prisma, trace } = schedulerFixture();
    const client = {
      enabled: true,
      trace: vi.fn(async () => {
        throw { kind: 'AUTH', code: '145003030' };
      }),
    };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    const first = new Date('2026-01-01T00:00:00Z');
    await scheduler.tick(first);
    expect(client.trace).toHaveBeenCalledTimes(1);

    // 30 minutes later: still inside the one-hour pause.
    await scheduler.tick(new Date(first.getTime() + 30 * 60_000));
    expect(client.trace).toHaveBeenCalledTimes(1);

    // After the pause expires the worker runs again.
    await scheduler.tick(new Date(first.getTime() + 61 * 60_000));
    expect(client.trace).toHaveBeenCalledTimes(2);
  });

  it('does nothing when the client is disabled', async () => {
    const { prisma, client, trace } = schedulerFixture();
    client.enabled = false;
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));
    expect(prisma.shipment.findMany).not.toHaveBeenCalled();
    expect(client.trace).not.toHaveBeenCalled();
  });

  it('refreshes the cached health counts at the end of a tick', async () => {
    const { prisma, client, trace } = schedulerFixture();
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));
    expect(prisma.shipment.count).toHaveBeenCalled();
    expect(prisma.logisticsEvent.count).toHaveBeenCalled();
    expect(scheduler.health()).toEqual(
      expect.objectContaining({ counts: { due: 3, unknownScans: 2 } }),
    );
    // The frontend contract is nested-only; do not regress to flat fields.
    expect(scheduler.health()).not.toHaveProperty('due');
    expect(scheduler.health()).not.toHaveProperty('unknownScans');
  });

  it('counts only genuinely due shipments for the health number', async () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const countCalls: any[] = [];
    const prisma = {
      shipment: {
        findMany: vi.fn(async () => []),
        update: vi.fn(async () => ({})),
        count: vi.fn(async (args: any) => {
          countCalls.push(args);
          return 4;
        }),
      },
      logisticsEvent: { count: vi.fn(async () => 1) },
    };
    const client = { enabled: true, trace: vi.fn(async () => []) };
    const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(now);

    // The health count uses the same predicate as tick(), so SIGNED and
    // out-of-lookback rows are excluded instead of inflating the number.
    expect(countCalls[0].where).toEqual({
      trackingProvider: 'JT_CARGO',
      trackingNumber: { not: null },
      shippedAt: { gte: new Date('2025-12-02T00:00:00Z') },
      status: { notIn: ['SIGNED', 'CANCELLED'] },
      OR: [
        { trackingNextCheckAt: null },
        { trackingNextCheckAt: { lte: now } },
      ],
    });
    expect(scheduler.health().counts).toEqual({ due: 4, unknownScans: 1 });
  });

  it('retries with a short backoff when ingest fails after a successful trace', async () => {
    const rows = [{ id: 'ship-1', trackingNumber: 'GOOD-1', trackingFailures: 0 }];
    const { prisma, client, trace } = schedulerFixture(rows);
    trace.ingest.mockRejectedValueOnce(new Error('db down'));
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    const now = new Date('2026-01-01T00:00:00Z');
    await scheduler.tick(now);

    expect(client.trace).toHaveBeenCalledWith(['GOOD-1']);
    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ship-1' },
        data: expect.objectContaining({
          // Retryable formula: 15m * 2^1, not the 24h non-retryable delay.
          trackingNextCheckAt: new Date(now.getTime() + 30 * 60_000),
          trackingFailures: 1,
        }),
      }),
    );
  });

  it('continues with the next batch when one batch throws', async () => {
    const rows = Array.from({ length: 31 }, (_, i) => ({
      id: `ship-${i}`,
      trackingNumber: `JT-${i}`,
      trackingFailures: 0,
    }));
    const prisma = {
      shipment: {
        findMany: vi.fn(async (args: any) => {
          if (typeof args.where?.trackingNumber === 'string') {
            return rows
              .filter((item) => item.trackingNumber === args.where.trackingNumber)
              .map((item) => ({ id: item.id, trackingFailures: 0 }));
          }
          return rows;
        }),
        update: vi.fn(async () => {
          throw new Error('db down');
        }),
        count: vi.fn(async () => 0),
      },
      logisticsEvent: { count: vi.fn(async () => 0) },
    };
    const calls: string[][] = [];
    const client = {
      enabled: true,
      trace: vi.fn(async (codes: string[]) => {
        calls.push(codes);
        return codes.map((code) => ({ billCode: code, details: [] }));
      }),
    };
    const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));

    // The first batch's DB write blew up; the second batch still ran.
    expect(calls).toHaveLength(2);
    expect(calls[0]).toHaveLength(30);
  });

  it('ignores an overlapping tick while the first is still running', async () => {
    let release: (rows: any[]) => void = () => {};
    const findMany = vi.fn(
      () => new Promise<any[]>((resolve) => {
        release = resolve;
      }),
    );
    const prisma = {
      shipment: { findMany, count: vi.fn(async () => 0) },
      logisticsEvent: { count: vi.fn(async () => 0) },
    };
    const client = { enabled: true, trace: vi.fn(async () => []) };
    const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    const first = scheduler.tick(new Date('2026-01-01T00:00:00Z'));
    await Promise.resolve();

    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));
    expect(findMany).toHaveBeenCalledTimes(1);

    release([]);
    await first;
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});

describe('JtTraceScheduler.refresh', () => {
  function refreshFixture(shipment: any, traceResult?: any) {
    const prisma = {
      shipment: {
        findUnique: vi.fn(async () => shipment),
        findMany: vi.fn(async (args: any) => {
          if (!shipment) return [];
          if (args.where.trackingNumber !== shipment.trackingNumber) return [];
          return [{ id: shipment.id, trackingFailures: 0 }];
        }),
        update: vi.fn(async () => ({})),
      },
    };
    const client = {
      enabled: true,
      trace: vi.fn(async (codes: string[]) => traceResult ?? [{ billCode: codes[0], details: [] }]),
    };
    const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
    return { prisma, client, trace };
  }

  it('rejects a shipment that is not tracked by J&T', async () => {
    const { prisma, client, trace } = refreshFixture({
      id: 'ship-1',
      trackingProvider: 'QIANYI',
      trackingNumber: 'X',
      trackingCheckedAt: null,
    });
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await expect(scheduler.refresh('ship-1')).rejects.toThrow('Shipment is not J&T Cargo');
    expect(client.trace).not.toHaveBeenCalled();
  });

  it('allows a manual refresh right after an automatic poll', async () => {
    const { prisma, client, trace } = refreshFixture({
      id: 'ship-1',
      trackingProvider: 'JT_CARGO',
      trackingNumber: 'GOOD-1',
      trackingCheckedAt: new Date('2026-01-01T00:00:00Z'),
    });
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await expect(
      scheduler.refresh('ship-1', new Date('2026-01-01T00:00:05Z')),
    ).resolves.toEqual({ inserted: 0 });
    expect(client.trace).toHaveBeenCalledWith(['GOOD-1']);
  });

  it('limits manual refreshes to once per minute', async () => {
    const { prisma, client, trace } = refreshFixture({
      id: 'ship-1',
      trackingProvider: 'JT_CARGO',
      trackingNumber: 'GOOD-1',
      trackingCheckedAt: null,
    });
    const scheduler = new JtTraceScheduler(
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

  it('forces a trace for one waybill when the minute has passed', async () => {
    const { prisma, client, trace } = refreshFixture({
      id: 'ship-1',
      trackingProvider: 'JT_CARGO',
      trackingNumber: 'GOOD-1',
      trackingCheckedAt: null,
    });
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    const first = new Date('2026-01-01T00:00:00Z');
    await expect(scheduler.refresh('ship-1', first)).resolves.toEqual({ inserted: 0 });
    await expect(
      scheduler.refresh('ship-1', new Date(first.getTime() + 90_000)),
    ).resolves.toEqual({ inserted: 0 });
    expect(client.trace).toHaveBeenCalledTimes(2);
    expect(trace.ingest).toHaveBeenCalledTimes(2);
  });
});
