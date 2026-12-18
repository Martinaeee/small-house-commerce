import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { JtCargoConfig } from './jt-cargo.config.js';
import { JT_CARGO_CONFIG, JtCostService } from './jt-cost.service.js';

/** How often the worker looks for due snapshots. */
const TICK_MS = 30_000;
/** Authentication failures stop the worker for this long. */
const AUTH_PAUSE_MS = 60 * 60_000;
/** Health diagnostics are truncated and never contain credentials. */
const MAX_ERROR_CHARS = 500;

function truncateError(value: string | null): string | null {
  return value ? value.slice(0, MAX_ERROR_CHARS) : null;
}

type CostCounts = {
  pending: number;
  unconfigured: number;
  unmapped: number;
  unavailable: number;
};

/**
 * Drives the cost worker. Only the cost switch gates this worker: cost can be
 * enabled independently of shipment tracing. Errors are reported through
 * `health()` rather than crashing the interval.
 */
@Injectable()
export class JtCostScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(JtCostScheduler.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Guards against a slow tick overlapping the next interval firing. */
  private ticking = false;
  private pausedUntil: Date | null = null;
  private lastSuccessAt: Date | null = null;
  private lastError: string | null = null;
  private counts: CostCounts = {
    pending: 0,
    unconfigured: 0,
    unmapped: 0,
    unavailable: 0,
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly cost: JtCostService,
    @Inject(JT_CARGO_CONFIG) private readonly config: JtCargoConfig,
  ) {}

  onModuleInit(): void {
    if (!this.config.costEnabled || process.env.NODE_ENV === 'test') return;
    const tick = () => void this.tick().catch(() => this.logger.error('J&T cost tick failed'));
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
      enabled: this.config.costEnabled,
      // When configured, freight follows the contract table instead of the
      // system rate card. An invalid table is surfaced here, never silently
      // ignored (the worker then falls back to system quotes).
      contractRates: {
        configured: this.config.contractRates !== null,
        zones: this.config.contractRates
          ? Object.keys(this.config.contractRates).length
          : 0,
        error: this.config.contractRatesError,
      },
      // The Express (small parcel) table enables the routing comparison;
      // absent means every row stays on the Cargo contract path.
      expressRates: {
        configured: this.config.expressRates !== null,
        bands: this.config.expressRates
          ? this.config.expressRates.bands.length
          : 0,
        provinces: this.config.expressRates
          ? Object.keys(this.config.expressRates.zoneByProvince).length
          : 0,
        error: this.config.expressRatesError,
      },
      pausedUntil: this.pausedUntil,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      counts: { ...this.counts },
    };
  }

  async tick(now: Date = new Date()): Promise<void> {
    if (!this.config.costEnabled) return;
    if (this.pausedUntil && now < this.pausedUntil) return;
    if (this.ticking) return;
    this.ticking = true;
    try {
      const result = await this.cost.processPending(now);
      if (result.authPaused) {
        this.pausedUntil = new Date(now.getTime() + AUTH_PAUSE_MS);
      }
      // Truthful health: a tick only counts as a success when at least one
      // quote actually succeeded; a failing-only tick leaves the previous
      // success timestamp alone.
      if (result.succeeded > 0) this.lastSuccessAt = now;
      if (result.failed > 0) {
        this.lastError = truncateError(
          result.error ?? `${result.failed} cost attempt(s) failed`,
        );
      } else if (result.succeeded > 0) {
        this.lastError = null;
      }
    } catch (error) {
      this.lastError = truncateError(String(error));
      this.logger.error(`J&T cost tick failed: ${String(error)}`);
    } finally {
      try {
        this.counts = await this.refreshCounts();
      } catch (error) {
        this.lastError = truncateError(String(error));
      }
      this.ticking = false;
    }
  }

  private async refreshCounts(): Promise<CostCounts> {
    const [pending, unconfigured, unmapped, unavailable] = await Promise.all([
      this.prisma.shippingCostEstimate.count({ where: { status: 'PENDING' } }),
      this.prisma.shippingCostEstimate.count({
        where: { status: 'PROFILE_UNCONFIGURED' },
      }),
      this.prisma.shippingCostEstimate.count({
        where: { status: 'ADDRESS_UNMAPPED' },
      }),
      this.prisma.shippingCostEstimate.count({
        where: { status: 'RATE_UNAVAILABLE' },
      }),
    ]);
    return { pending, unconfigured, unmapped, unavailable };
  }
}
