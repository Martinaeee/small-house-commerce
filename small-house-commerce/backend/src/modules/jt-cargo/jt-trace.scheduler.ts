import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { JtCargoClient, type JtTraceItem } from './jt-cargo.client.js';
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
  /** Guards against a slow tick overlapping the next interval firing. */
  private ticking = false;
  private pausedUntil: Date | null = null;
  private lastSuccessAt: Date | null = null;
  private lastError: string | null = null;
  private counts = { due: 0, unknownScans: 0 };
  /** Manual refresh timestamps, kept apart from the automatic poll cadence. */
  private readonly manualRefreshAt = new Map<string, number>();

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
      counts: { due: this.counts.due, unknownScans: this.counts.unknownScans },
    };
  }

  async tick(now = new Date()): Promise<void> {
    if (!this.client.enabled) return;
    if (this.pausedUntil && now < this.pausedUntil) return;
    if (this.ticking) return;
    this.ticking = true;
    try {
      const due = await this.prisma.shipment.findMany({
        where: this.dueWhere(now),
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
        try {
          await this.runBatch(batch, now);
        } catch (error) {
          // A DB write failing inside runBatch must not abort the remaining
          // batches; the next tick re-reads the still-due rows.
          this.lastError = String(error);
          this.logger.error(`J&T trace batch failed: ${String(error)}`);
        }
        // runBatch pauses the worker on an authentication failure. Stop
        // immediately so the remaining batches do not keep hitting the API
        // with the rejected credentials.
        if (this.pausedUntil && now < this.pausedUntil) break;
      }
      await this.refreshHealthCounts(now);
    } finally {
      this.ticking = false;
    }
  }

  private async runBatch(codes: string[], now: Date): Promise<void> {
    let items: JtTraceItem[];
    try {
      items = await this.client.trace(codes);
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
      return;
    }

    // The trace call succeeded. A failure from here on (ingest or the local
    // bookkeeping write) is a transient infrastructure problem, not a bad
    // waybill: retry it with the short exponential backoff instead of the
    // 24 hour non-retryable delay.
    try {
      for (const item of items) await this.trace.ingest(item);
      for (const code of codes) await this.markSuccess(code, now);
      this.lastSuccessAt = now;
      this.lastError = null;
    } catch (error) {
      const transient = new Error(
        String((error as { message?: string } | null)?.message ?? error),
      );
      (transient as { retryable?: boolean }).retryable = true;
      for (const code of codes) await this.markFailure(code, now, transient);
      this.lastError = String(transient);
    }
  }

  private async markSuccess(code: string, now: Date): Promise<void> {
    // `trackingNumber` is not unique: two Shipments can share one waybill.
    // Advance every matching row or the duplicates stay perpetually due and
    // keep consuming a batch slot.
    const rows = await this.prisma.shipment.findMany({
      where: { trackingNumber: code, trackingProvider: 'JT_CARGO' },
      select: { id: true },
    });
    for (const row of rows) {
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
  }

  private async markFailure(code: string, now: Date, error: unknown): Promise<void> {
    const rows = await this.prisma.shipment.findMany({
      where: { trackingNumber: code, trackingProvider: 'JT_CARGO' },
      select: { id: true, trackingFailures: true },
    });
    const retryable = Boolean((error as { retryable?: boolean }).retryable);
    for (const row of rows) {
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
  }

  async refresh(shipmentId: string, now = new Date()) {
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment || shipment.trackingProvider !== 'JT_CARGO' || !shipment.trackingNumber) {
      throw new BadRequestException('Shipment is not J&T Cargo');
    }
    const lastManual = this.manualRefreshAt.get(shipmentId);
    if (lastManual !== undefined && now.getTime() - lastManual < REFRESH_LIMIT_MS) {
      throw new HttpException(
        'Refresh limited to once per minute',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.manualRefreshAt.set(shipmentId, now.getTime());
    await this.runBatch([shipment.trackingNumber], now);
    return { inserted: 0 };
  }

  /**
   * The predicate that decides what is actionable work: J&T shipments inside
   * the lookback window that are not signed yet and whose next check is due.
   * `tick()` and the health counts share it so the reported number always
   * matches what the next tick would actually poll.
   */
  private dueWhere(now: Date): Prisma.ShipmentWhereInput {
    return {
      trackingProvider: 'JT_CARGO',
      trackingNumber: { not: null },
      shippedAt: { gte: new Date(now.getTime() - LOOKBACK_MS) },
      status: { notIn: ['SIGNED', 'CANCELLED'] },
      OR: [
        { trackingNextCheckAt: null },
        { trackingNextCheckAt: { lte: now } },
      ],
    };
  }

  private async refreshHealthCounts(now: Date): Promise<void> {
    const [due, unknownScans] = await Promise.all([
      this.prisma.shipment.count({ where: this.dueWhere(now) }),
      this.prisma.logisticsEvent.count({
        where: { source: 'JT_CARGO', normalizedStatus: 'UNKNOWN' },
      }),
    ]);
    this.counts = { due, unknownScans };
  }
}
