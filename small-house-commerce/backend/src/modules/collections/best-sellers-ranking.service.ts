import {
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CACHE_TAGS, revalidateCache } from '../../common/revalidation.js';

/** Best Sellers is order heat, not fulfilled units. */
export const BEST_SELLERS_WINDOW_DAYS = 90;
export const BEST_SELLERS_LIMIT = 8;
export const BEST_SELLERS_REFRESH_MS = 24 * 60 * 60 * 1000;

/** The scheduler wakes hourly but only rebuilds after the daily window. */
const CHECK_INTERVAL_MS = 60 * 60 * 1000;

type RankedRow = {
  productId: string;
  orderCount: number;
};

/**
 * Rebuilds the Best Sellers snapshot from orders created in the rolling
 * 90-day window. Every order status counts; the metric is distinct orders, so
 * two variants of one product in one order contribute once. Products that are
 * not ACTIVE are excluded. Obvious test rows are filtered by order number,
 * customer name and customer note.
 */
@Injectable()
export class BestSellersRankingService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(BestSellersRankingService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    const tick = () =>
      void this.refreshIfStale().catch((error) =>
        this.logger.error(`Best Sellers ranking refresh failed: ${String(error)}`),
      );
    tick();
    this.timer = setInterval(tick, CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async refreshIfStale(now: Date = new Date()): Promise<void> {
    const latest = await this.prisma.productOrderRanking.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    });
    if (
      latest &&
      now.getTime() - latest.updatedAt.getTime() < BEST_SELLERS_REFRESH_MS
    ) {
      return;
    }
    await this.refresh(now);
  }

  async refresh(now: Date = new Date()): Promise<{ ranked: number }> {
    if (this.ticking) return { ranked: 0 };
    this.ticking = true;
    try {
      const windowEnd = now;
      const windowStart = new Date(
        now.getTime() - BEST_SELLERS_WINDOW_DAYS * 86_400_000,
      );
      const rows = await this.prisma.$queryRaw<RankedRow[]>`
        SELECT
          oi.product_id AS "productId",
          COUNT(DISTINCT o.id)::int AS "orderCount"
        FROM "orders" o
        JOIN "order_items" oi ON oi.order_id = o.id
        JOIN "products" p ON p.id = oi.product_id
        JOIN "customers" c ON c.id = o.customer_id
        WHERE o.created_at >= ${windowStart}
          AND o.created_at < ${windowEnd}
          AND oi.product_id IS NOT NULL
          AND p.status = 'ACTIVE'
          AND o.order_number NOT ILIKE '%TEST%'
          AND COALESCE(o.customer_note, '') !~* '(^|[^a-z])test([^a-z]|$)'
          AND COALESCE(c.name, '') !~* '(^|[^a-z])test([^a-z]|$)'
        GROUP BY oi.product_id, p.id, p.created_at
        ORDER BY COUNT(DISTINCT o.id) DESC, p.created_at DESC, p.id ASC
        LIMIT ${BEST_SELLERS_LIMIT}
      `;

      await this.prisma.$transaction(async (tx) => {
        await tx.productOrderRanking.deleteMany({});
        if (rows.length > 0) {
          await tx.productOrderRanking.createMany({
            data: rows.map((row, index) => ({
              productId: row.productId,
              orderCount: row.orderCount,
              rank: index + 1,
              windowStart,
              windowEnd,
            })),
          });
        }
      });

      // The snapshot is replaced by a background job, not an admin write, so
      // the storefront cache must be purged here or homepage/collection pages
      // keep serving yesterday's ranking until the next manual edit.
      await revalidateCache([CACHE_TAGS.STOREFRONT]);

      this.logger.log(
        `Best Sellers ranking refreshed with ${rows.length} product(s)`,
      );
      return { ranked: rows.length };
    } finally {
      this.ticking = false;
    }
  }
}
