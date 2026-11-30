import {
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JtCargoClient } from './jt-cargo.client.js';
import { JtTraceService } from './jt-trace.service.js';

/** How often a running worker looks for due shipments. */
const TICK_MS = 5 * 60_000;
/** J&T accepts at most 30 waybills per trace call. */
const MAX_COUNT = 30;
/** The comma-joined `billCodes` payload is capped at 500 characters. */
const MAX_CHARS = 500;
/** Normal re-check cadence for a shipment that is still moving. */
const ACTIVE_MS = 15 * 60_000;
/** Retry backoff ceiling so a broken waybill never starves the whole queue. */
const MAX_BACKOFF_MS = 6 * 60 * 60_000;
/** Stop polling shipments older than this; they are no longer actionable. */
const LOOKBACK_MS = 30 * 24 * 60 * 60_000;
/** Pause the whole worker for this long after an authentication failure. */
const AUTH_PAUSE_MS = 60 * 60_000;
/** A manual refresh is a user action, not a loop; keep it to one a minute. */
const REFRESH_LIMIT_MS = 60_000;
/** Maximum rows pulled per tick. */
const TICK_LIMIT = 90;

/**
 * Split unique waybills into calls that satisfy both J&T limits.
 *
 * A single code is always kept whole even if it somehow exceeds MAX_CHARS:
 * dropping it would silently stop tracking that shipment.
 */
export function buildTraceBatches(codes: string[]): string[][] {
  const unique = [...new Set(codes.filter(Boolean))];
  const batches: string[][] = [];
  let batch: string[] = [];
  for (const code of unique) {
    const next = [...batch, code];
    if (next.length > MAX_COUNT || next.join(',').length > MAX_CHARS) {
      if (batch.length) batches.push(batch);
      batch = [code];
    } else {
      batch = next;
    }
  }
  if (batch.length) batches.push(batch);
  return batches;
}

/**
 * Polls due J&T shipments.
 *
 * The worker is intentionally pessimistic: one rejected batch never poisons
 * the others (validation failures bisect until the offending waybill is
 * isolated), an authentication failure pauses everything, and retry backoff
 * is stored per shipment so a single dead waybill cannot slow the queue.
 * Ingesting events never moves shipment/order state; that stays with the
 * existing order lifecycle.
 */
@Injectable()
export class JtTraceScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(JtTraceScheduler.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private pausedUntil: Date | null = null;
  private lastSuccessAt: Date | null = null;
  private lastError: string | null = null;
  private counts = { due: 0, unknownScans: 0 };

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: JtCargoClient,
    private readonly trace: JtTraceService,
  ) {}

  onModuleInit(): void {
    if (!this.client.enabled || process.env.NODE_ENV === 'test') return;
    const tick = () =>
      void this.tick().catch(() => this.logger.error('J&T trace tick failed'));
    tick();
    this.timer = setInterval(tick, TICK_MS);
    this.timer.unref?.();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  health() {
    return {
      enabled: this.client.enabled,
      pausedUntil: this.pausedUntil,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      due: this.counts.due,
      unknownScans: this.counts.unknownScans,
    };
  }

  async tick(now = new Date()): Promise<void> {
    if (!this.client.enabled) return;
    if (this.pausedUntil && now < this.pausedUntil) return;
    const due = await this.prisma.shipment.findMany({
      where: {
        trackingProvider: 'JT_CARGO',
        trackingNumber: { not: null },
        shippedAt: { gte: new Date(now.getTime() - LOOKBACK_MS) },
        status: { not: 'SIGNED' },
        OR: [
          { trackingNextCheckAt: null },
          { trackingNextCheckAt: { lte: now } },
        ],
      },
      orderBy: [
        { trackingCheckedAt: { sort: 'asc', nulls: 'first' } },
        { shippedAt: 'asc' },
        { id: 'asc' },
      ],
      take: TICK_LIMIT,
      select: { id: true, trackingNumber: true, trackingFailures: true },
    });
    const codes = due.map((row) => row.trackingNumber!).filter(Boolean);
    for (const batch of buildTraceBatches(codes)) {
      await this.runBatch(batch, now);
    }
    await this.refreshHealthCounts(now);
  }

  private async runBatch(codes: string[], now: Date): Promise<void> {
    try {
      const items = await this.client.trace(codes);
      for (const item of items) await this.trace.ingest(item);
      for (const code of codes) await this.markSuccess(code, now);
      this.lastSuccessAt = now;
      this.lastError = null;
    } catch (error) {
      const kind = (error as { kind?: string }).kind;
      if (kind === 'AUTH' || kind === 'BUSINESS_AUTH') {
        this.pausedUntil = new Date(now.getTime() + AUTH_PAUSE_MS);
        this.lastError = `${kind}: ${String(error)}`;
        return;
      }
      if (codes.length > 1 && kind === 'VALIDATION') {
        const middle = Math.ceil(codes.length / 2);
        await this.runBatch(codes.slice(0, middle), now);
        await this.runBatch(codes.slice(middle), now);
        return;
      }
      for (const code of codes) await this.markFailure(code, now, error);
      this.lastError = String(error);
    }
  }

  private async markSuccess(code: string, now: Date): Promise<void> {
    const row = await this.prisma.shipment.findFirst({
      where: { trackingNumber: code, trackingProvider: 'JT_CARGO' },
      select: { id: true },
    });
    if (!row) return;
    await this.prisma.shipment.update({
      where: { id: row.id },
      data: {
        trackingCheckedAt: now,
        trackingNextCheckAt: new Date(now.getTime() + ACTIVE_MS),
        trackingFailures: 0,
        trackingError: null,
      },
    });
  }

  private async markFailure(code: string, now: Date, error: unknown): Promise<void> {
    const row = await this.prisma.shipment.findFirst({
      where: { trackingNumber: code, trackingProvider: 'JT_CARGO' },
      select: { id: true, trackingFailures: true },
    });
    if (!row) return;
    const retryable = Boolean((error as { retryable?: boolean }).retryable);
    const failures = row.trackingFailures + 1;
    const delay = retryable
      ? Math.min(MAX_BACKOFF_MS, ACTIVE_MS * 2 ** failures)
      : 24 * 60 * 60_000;
    await this.prisma.shipment.update({
      where: { id: row.id },
      data: {
        trackingCheckedAt: now,
        trackingNextCheckAt: new Date(now.getTime() + delay),
        trackingFailures: failures,
        trackingError: String(error).slice(0, 500),
      },
    });
  }

  async refresh(shipmentId: string, now = new Date()) {
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment || shipment.trackingProvider !== 'JT_CARGO' || !shipment.trackingNumber) {
      throw new Error('Shipment is not J&T Cargo');
    }
    if (
      shipment.trackingCheckedAt &&
      now.getTime() - shipment.trackingCheckedAt.getTime() < REFRESH_LIMIT_MS
    ) {
      throw new Error('Refresh limited to once per minute');
    }
    await this.runBatch([shipment.trackingNumber], now);
    return { inserted: 0 };
  }

  private async refreshHealthCounts(now: Date): Promise<void> {
    const [due, unknownScans] = await Promise.all([
      this.prisma.shipment.count({
        where: {
          trackingProvider: 'JT_CARGO',
          trackingNumber: { not: null },
          trackingNextCheckAt: { lte: now },
        },
      }),
      this.prisma.logisticsEvent.count({
        where: { source: 'JT_CARGO', normalizedStatus: 'UNKNOWN' },
      }),
    ]);
    this.counts = { due, unknownScans };
  }
}
