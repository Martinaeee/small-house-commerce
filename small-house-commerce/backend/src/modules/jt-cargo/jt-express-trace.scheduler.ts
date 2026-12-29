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
import {
  JtExpressClient,
  JtExpressError,
  type JtExpressTraceResult,
} from './jt-express.client.js';
import { JtExpressTraceService } from './jt-express-trace.service.js';
import { buildTraceBatches } from './jt-trace.scheduler.js';

const TICK_MS = 5 * 60_000;
/** Normal re-check cadence for a shipment that is still moving. */
const ACTIVE_MS = 15 * 60_000;
const MAX_BACKOFF_MS = 6 * 60 * 60_000;
const LOOKBACK_MS = 30 * 24 * 60 * 60_000;
const AUTH_PAUSE_MS = 60 * 60_000;
const REFRESH_LIMIT_MS = 60_000;
const TICK_LIMIT = 90;

/**
 * Polls J&T Express waybills through the legacy JTS gateway. Mirrors the
 * Cargo worker's batching, backoff and pause rules; events stay informational
 * and never move shipment/order state on their own.
 */
@Injectable()
export class JtExpressTraceScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(JtExpressTraceScheduler.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  private pausedUntil: Date | null = null;
  private lastSuccessAt: Date | null = null;
  private lastError: string | null = null;
  private counts = { due: 0, unknownScans: 0 };
  /** Manual refresh timestamps, kept apart from the automatic poll cadence. */
  private readonly manualRefreshAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: JtExpressClient,
    private readonly trace: JtExpressTraceService,
  ) {}

  onModuleInit(): void {
    if (!this.client.enabled || process.env.NODE_ENV === 'test') return;
    const tick = () =>
      void this.tick().catch(() =>
        this.logger.error('J&T Express trace tick failed'),
      );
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
          this.lastError = String(error);
          this.logger.error(`J&T Express trace batch failed: ${String(error)}`);
        }
        if (this.pausedUntil && now < this.pausedUntil) break;
      }
      await this.refreshHealthCounts(now);
    } finally {
      this.ticking = false;
    }
  }

  private async runBatch(codes: string[], now: Date): Promise<void> {
    let result: JtExpressTraceResult;
    try {
      result = await this.client.trace(codes);
    } catch (error) {
      const kind = (error as { kind?: string }).kind;
      if (kind === 'SIGNATURE' || kind === 'DISABLED') {
        this.pausedUntil = new Date(now.getTime() + AUTH_PAUSE_MS);
        this.lastError = `${kind}: ${String(error)}`;
        return;
      }
      for (const code of codes) await this.markFailure(code, now, error);
      this.lastError = String(error);
      return;
    }

    try {
      for (const item of result.items) await this.trace.ingest(item);
      const failedCodes = new Set(
        result.failures
          .map((failure) => failure.billCode)
          .filter((code): code is string => Boolean(code)),
      );
      for (const failure of result.failures) {
        if (failure.billCode) {
          await this.markFailure(
            failure.billCode,
            now,
            new JtExpressError('BUSINESS', failure.reason, failure.reason, false),
          );
        }
      }
      const unidentified = result.failures.filter((failure) => !failure.billCode);
      if (unidentified.length > 0) {
        const reason = unidentified.map((failure) => failure.reason).join('; ');
        if (codes.length > 1) {
          const middle = Math.ceil(codes.length / 2);
          await this.runBatch(codes.slice(0, middle), now);
          await this.runBatch(codes.slice(middle), now);
          return;
        }
        const error = new JtExpressError('BUSINESS', reason, reason, false);
        for (const code of codes) await this.markFailure(code, now, error);
        this.lastError = reason;
        return;
      }
      for (const code of codes) {
        if (!failedCodes.has(code)) await this.markSuccess(code, now);
      }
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
    const rows = await this.prisma.shipment.findMany({
      where: { trackingNumber: code, trackingProvider: 'JT_EXPRESS' },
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
      where: { trackingNumber: code, trackingProvider: 'JT_EXPRESS' },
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
          trackingError: String(
            (error as { message?: string } | null)?.message ?? error,
          ).slice(0, 500),
        },
      });
    }
  }

  async refresh(shipmentId: string, now = new Date()) {
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment || shipment.trackingProvider !== 'JT_EXPRESS' || !shipment.trackingNumber) {
      throw new BadRequestException('Shipment is not J&T Express');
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

  private dueWhere(now: Date): Prisma.ShipmentWhereInput {
    return {
      trackingProvider: 'JT_EXPRESS',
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
        where: { source: 'JT_EXPRESS', normalizedStatus: 'UNKNOWN' },
      }),
    ]);
    this.counts = { due, unknownScans };
  }
}
