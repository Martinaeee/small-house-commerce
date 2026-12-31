import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma, type PermissionCode } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  attentionWhere,
  countLowStockProducts,
} from '../catalog/admin-product-attention.js';
import {
  ACTIVITY_NOTIFICATION_KIND,
  ADMIN_ACTIVITY_KINDS,
  ADMIN_NOTIFICATION_HREFS,
  adminActivityHref,
  type AdminActivitiesResponse,
  type AdminActivityKind,
  type AdminNotificationItem,
  type AdminNotificationKind,
  type AdminNotificationsResponse,
} from './notifications.types.js';

const ACTIVITY_TAKE = 50;

export interface MarkActivitiesReadInput {
  ids?: string[];
  kinds?: AdminActivityKind[];
  all?: boolean;
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async notifications(userId: string): Promise<AdminNotificationsResponse> {
    const permissions = await this.permissionsForActiveUser(userId);
    const now = new Date();
    const jobs: Array<
      Promise<AdminNotificationItem> | AdminNotificationItem
    > = [];

    if (permissions.has('ORDER_CONFIRM')) {
      jobs.push(
        this.count('ORDER_NEEDS_REVIEW',
          this.prisma.order.count({
            where: { confirmationStatus: 'NEEDS_REVIEW' },
          }),
        ),
        this.count('ORDER_UNCONFIRMED',
          this.prisma.order.count({
            where: { confirmationStatus: 'UNCONFIRMED' },
          }),
        ),
      );
    }

    if (permissions.has('PRODUCT_MANAGE')) {
      jobs.push(
        this.count('PRODUCT_MISSING_MEDIA',
          this.prisma.product.count({
            where: attentionWhere('missing_media'),
          }),
        ),
        this.count('PRODUCT_NO_PRICED_SKU',
          this.prisma.product.count({
            where: attentionWhere('no_priced_sku'),
          }),
        ),
        this.count('PRODUCT_INCOMPLETE_SHIPPING',
          this.prisma.product.count({
            where: attentionWhere('incomplete_shipping'),
          }),
        ),
        this.count('PRODUCT_STALE_DRAFT',
          this.prisma.product.count({
            where: attentionWhere('stale_draft', now),
          }),
        ),
        this.count('PRODUCT_LOW_STOCK', countLowStockProducts(this.prisma)),
      );
      jobs.push(...(await this.activityCountJobs()));
    }

    const items = (await Promise.all(jobs)).filter((item) => item.count > 0);
    return {
      totalCount: items.reduce((sum, item) => sum + item.count, 0),
      items,
    };
  }

  /** Unread storefront interactions (review likes/reports, questions, reviews). */
  async activities(userId: string): Promise<AdminActivitiesResponse> {
    const permissions = await this.permissionsForActiveUser(userId);
    if (!permissions.has('PRODUCT_MANAGE')) throw new ForbiddenException();

    const [rows, unreadCount] = await Promise.all([
      this.prisma.adminActivity.findMany({
        where: { readAt: null },
        orderBy: { createdAt: 'desc' },
        take: ACTIVITY_TAKE,
      }),
      this.prisma.adminActivity.count({ where: { readAt: null } }),
    ]);

    const productIds = [
      ...new Set(
        rows
          .map((row) => row.productId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const products = productIds.length
      ? await this.prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, name: true, slug: true },
        })
      : [];
    const productById = new Map(products.map((product) => [product.id, product]));

    return {
      unreadCount,
      items: rows.map((row) => {
        const kind = row.kind as AdminActivityKind;
        const product = row.productId
          ? productById.get(row.productId) ?? null
          : null;
        return {
          id: row.id,
          kind,
          productId: row.productId,
          productName: product?.name ?? null,
          productSlug: product?.slug ?? null,
          summary: row.summary,
          createdAt: row.createdAt.toISOString(),
          href: adminActivityHref(kind, row.productId),
        };
      }),
    };
  }

  /** Marks unread interactions handled (all, by kind, or by explicit ids). */
  async markActivitiesRead(
    userId: string,
    input: MarkActivitiesReadInput,
  ): Promise<{ marked: number }> {
    const permissions = await this.permissionsForActiveUser(userId);
    if (!permissions.has('PRODUCT_MANAGE')) throw new ForbiddenException();

    const where: Prisma.AdminActivityWhereInput = { readAt: null };
    if (!input.all) {
      if (input.ids && input.ids.length > 0) {
        where.id = { in: input.ids };
      } else if (input.kinds && input.kinds.length > 0) {
        where.kind = { in: input.kinds };
      } else {
        return { marked: 0 };
      }
    }

    const result = await this.prisma.adminActivity.updateMany({
      where,
      data: { readAt: new Date() },
    });
    return { marked: result.count };
  }

  private async activityCountJobs(): Promise<AdminNotificationItem[]> {
    const grouped = await this.prisma.adminActivity.groupBy({
      by: ['kind'],
      where: { readAt: null },
      _count: { _all: true },
    });
    const countByKind = new Map(
      grouped.map((row) => [row.kind as AdminActivityKind, row._count._all]),
    );
    return ADMIN_ACTIVITY_KINDS.map((kind) => {
      const notificationKind = ACTIVITY_NOTIFICATION_KIND[kind];
      return {
        kind: notificationKind,
        count: countByKind.get(kind) ?? 0,
        href: ADMIN_NOTIFICATION_HREFS[notificationKind],
      };
    });
  }

  private async count(
    kind: AdminNotificationKind,
    pending: Promise<number>,
  ): Promise<AdminNotificationItem> {
    return {
      kind,
      count: await pending,
      href: ADMIN_NOTIFICATION_HREFS[kind],
    };
  }

  private async permissionsForActiveUser(
    userId: string,
  ): Promise<Set<PermissionCode>> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        status: true,
        roles: {
          select: {
            role: {
              select: {
                permissions: {
                  select: { permission: { select: { code: true } } },
                },
              },
            },
          },
        },
      },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new ForbiddenException();
    }

    return new Set(
      user.roles.flatMap(({ role }) =>
        role.permissions.map(({ permission }) => permission.code),
      ),
    );
  }
}
