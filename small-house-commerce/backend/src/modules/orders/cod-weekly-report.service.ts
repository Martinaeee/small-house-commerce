import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service.js';
import { EMAIL_GATEWAY, type EmailGateway } from '../email/email.gateway.js';

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_BACKOFF_MS = 15 * 60 * 1000;

const COD_PAYMENT_STATUSES = new Set([
  'COD_PENDING',
  'COLLECTED',
  'SETTLEMENT_PENDING',
  'SETTLED',
]);

const STATUS_ORDER = [
  'COD_PENDING',
  'COLLECTED',
  'SETTLEMENT_PENDING',
  'SETTLED',
  'ONLINE_PENDING',
  'PAID',
  'FAILED',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
];

const STATUS_LABELS: Record<string, string> = {
  COD_PENDING: '货到付款待收款',
  COLLECTED: '已收款（待核对/结算）',
  SETTLEMENT_PENDING: '待结算',
  SETTLED: '已结算',
  ONLINE_PENDING: '线上支付待确认',
  PAID: '线上已支付',
  FAILED: '支付失败',
  REFUNDED: '已退款',
  PARTIALLY_REFUNDED: '部分退款',
};

export interface ManilaWeek {
  weekStart: Date;
  weekEnd: Date;
  weekStartDate: string;
  weekEndDate: string;
}

export interface CodWeeklyReportOrder {
  id: string;
  orderNumber: string;
  signedAt: Date;
  signedDate: string;
  amount: number;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: 'COD' | 'ONLINE';
}

export interface CodWeeklyReportDaily {
  date: string;
  orderCount: number;
  amount: number;
}

export interface CodWeeklyReportStatusRow {
  status: string;
  orderCount: number;
  amount: number;
}

export interface CodWeeklyReport {
  weekStart: Date;
  weekEnd: Date;
  weekStartDate: string;
  weekEndDate: string;
  orderCount: number;
  totalAmount: number;
  codOrderCount: number;
  codAmount: number;
  onlineOrderCount: number;
  onlineAmount: number;
  statusBreakdown: CodWeeklyReportStatusRow[];
  daily: CodWeeklyReportDaily[];
  orders: CodWeeklyReportOrder[];
}

export interface CodWeeklyReportLogEntry {
  id: string;
  weekStart: Date;
  weekEnd: Date;
  weekStartDate: string;
  weekEndDate: string;
  recipient: string;
  status: string;
  orderCount: number;
  totalAmount: number;
  codAmount: number;
  error: string | null;
  sentAt: Date | null;
  createdAt: Date;
}

export type CodWeeklyReportSendResult =
  | { sent: true; report: CodWeeklyReport }
  | {
      sent: false;
      reason:
        | 'not_configured'
        | 'not_due'
        | 'already_sent'
        | 'in_progress'
        | 'failed_recently';
    };

type SignedOrderRow = {
  id: string;
  orderNumber: string;
  grandTotal: unknown;
  orderStatus: string;
  paymentStatus: string;
  payments: Array<{ method: string; status: string }>;
  statusHistory: Array<{ createdAt: Date }>;
};

type ReportLogRow = {
  id: string;
  weekStart: Date;
  weekEnd: Date;
  recipient: string;
  status: string;
  orderCount: number;
  totalAmount: unknown;
  codAmount: unknown;
  error: string | null;
  sentAt: Date | null;
  updatedAt: Date;
  createdAt: Date;
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function manilaParts(date: Date) {
  const shifted = new Date(date.getTime() + MANILA_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    dayOfWeek: shifted.getUTCDay(),
  };
}

function manilaMidnightUtc(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day) - MANILA_OFFSET_MS);
}

function manilaDateLabel(date: Date): string {
  const parts = manilaParts(date);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

function manilaDateTimeLabel(date: Date): string {
  const parts = manilaParts(date);
  return `${manilaDateLabel(date)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** The Monday-Sunday week that ended before the Monday containing `now`. */
export function previousManilaWeek(now: Date): ManilaWeek {
  const parts = manilaParts(now);
  const localMidnight = manilaMidnightUtc(parts.year, parts.month, parts.day);
  const daysSinceMonday = (parts.dayOfWeek + 6) % 7;
  const currentWeekStart = new Date(
    localMidnight.getTime() - daysSinceMonday * DAY_MS,
  );
  const weekStart = new Date(currentWeekStart.getTime() - 7 * DAY_MS);
  const weekEnd = currentWeekStart;
  return {
    weekStart,
    weekEnd,
    weekStartDate: manilaDateLabel(weekStart),
    weekEndDate: manilaDateLabel(new Date(weekEnd.getTime() - DAY_MS)),
  };
}

/**
 * Monday 09:00-23:59 Asia/Manila. The wider Monday window lets the five-minute
 * worker recover from a restart without ever sending on another weekday.
 */
export function isCodWeeklyReportDue(now: Date): boolean {
  const parts = manilaParts(now);
  return parts.dayOfWeek === 1 && parts.hour >= 9;
}

function toCents(value: unknown): number {
  return Math.round(Number(value) * 100);
}

function centsToAmount(cents: number): number {
  return Math.round(cents) / 100;
}

function formatPhp(cents: number): string {
  const [whole, fraction] = (cents / 100).toFixed(2).split('.');
  return `₱${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

@Injectable()
export class CodWeeklyReportService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_GATEWAY) private readonly email: EmailGateway,
    private readonly config: ConfigService,
  ) {}

  previewLastCompletedWeek(now: Date = new Date()): Promise<CodWeeklyReport> {
    const week = previousManilaWeek(now);
    return this.buildReport(week.weekStart, week.weekEnd);
  }

  async listHistory(limit = 52): Promise<CodWeeklyReportLogEntry[]> {
    const rows = (await this.prisma.codWeeklyReportLog.findMany({
      orderBy: { weekStart: 'desc' },
      take: limit,
    })) as unknown as ReportLogRow[];
    return rows.map((row) => ({
      id: row.id,
      weekStart: row.weekStart,
      weekEnd: row.weekEnd,
      weekStartDate: manilaDateLabel(row.weekStart),
      weekEndDate: manilaDateLabel(
        new Date(row.weekEnd.getTime() - DAY_MS),
      ),
      recipient: row.recipient,
      status: row.status,
      orderCount: row.orderCount,
      totalAmount: centsToAmount(toCents(row.totalAmount)),
      codAmount: centsToAmount(toCents(row.codAmount)),
      error: row.error,
      sentAt: row.sentAt,
      createdAt: row.createdAt,
    }));
  }

  sendLastCompletedWeek(
    now: Date = new Date(),
  ): Promise<CodWeeklyReportSendResult> {
    const to = this.recipient();
    if (!to) return Promise.resolve({ sent: false, reason: 'not_configured' });
    return this.sendWeek(previousManilaWeek(now), to, now);
  }

  async sendDue(now: Date = new Date()): Promise<CodWeeklyReportSendResult> {
    const to = this.recipient();
    if (!to) return { sent: false, reason: 'not_configured' };
    if (!isCodWeeklyReportDue(now)) return { sent: false, reason: 'not_due' };
    return this.sendWeek(previousManilaWeek(now), to, now);
  }

  async buildReport(
    weekStart: Date,
    weekEnd: Date,
  ): Promise<CodWeeklyReport> {
    const signedInWindow = {
      statusDomain: 'ORDER_STATUS',
      newStatus: 'SIGNED',
      createdAt: { gte: weekStart, lt: weekEnd },
    };
    const rows = (await this.prisma.order.findMany({
      where: {
        orderStatus: { notIn: ['CANCELLED', 'DENIED', 'RETURNED'] },
        statusHistory: { some: signedInWindow },
      },
      select: {
        id: true,
        orderNumber: true,
        grandTotal: true,
        orderStatus: true,
        paymentStatus: true,
        payments: { select: { method: true, status: true } },
        statusHistory: {
          where: signedInWindow,
          select: { createdAt: true },
          orderBy: { createdAt: 'asc' },
          take: 1,
        },
      },
    })) as unknown as SignedOrderRow[];

    const dayLabels = Array.from({ length: 7 }, (_, index) =>
      manilaDateLabel(new Date(weekStart.getTime() + index * DAY_MS)),
    );
    const daily = new Map(
      dayLabels.map((date) => [date, { date, orderCount: 0, cents: 0 }]),
    );
    const statuses = new Map<string, { orderCount: number; cents: number }>();
    for (const status of COD_PAYMENT_STATUSES) {
      statuses.set(status, { orderCount: 0, cents: 0 });
    }

    let totalCents = 0;
    let codCents = 0;
    let codOrderCount = 0;
    let onlineCents = 0;
    let onlineOrderCount = 0;
    const orders: CodWeeklyReportOrder[] = [];

    for (const row of rows) {
      const cents = toCents(row.grandTotal);
      const signedAt = row.statusHistory[0]?.createdAt ?? weekStart;
      const isCod =
        row.payments.length === 0
          ? COD_PAYMENT_STATUSES.has(row.paymentStatus)
          : row.payments.some((payment) => payment.method === 'COD') &&
            !row.payments.some((payment) => payment.method !== 'COD');

      totalCents += cents;
      if (isCod) {
        codCents += cents;
        codOrderCount += 1;
      } else {
        onlineCents += cents;
        onlineOrderCount += 1;
      }

      const status = statuses.get(row.paymentStatus) ?? {
        orderCount: 0,
        cents: 0,
      };
      status.orderCount += 1;
      status.cents += cents;
      statuses.set(row.paymentStatus, status);

      const day = daily.get(manilaDateLabel(signedAt));
      if (day) {
        day.orderCount += 1;
        day.cents += cents;
      }

      orders.push({
        id: row.id,
        orderNumber: row.orderNumber,
        signedAt,
        signedDate: manilaDateLabel(signedAt),
        amount: centsToAmount(cents),
        orderStatus: row.orderStatus,
        paymentStatus: row.paymentStatus,
        paymentMethod: isCod ? 'COD' : 'ONLINE',
      });
    }

    orders.sort((left, right) => left.signedAt.getTime() - right.signedAt.getTime());

    const weekStartDate = manilaDateLabel(weekStart);
    const weekEndDate = manilaDateLabel(new Date(weekEnd.getTime() - DAY_MS));

    return {
      weekStart,
      weekEnd,
      weekStartDate,
      weekEndDate,
      orderCount: rows.length,
      totalAmount: centsToAmount(totalCents),
      codOrderCount,
      codAmount: centsToAmount(codCents),
      onlineOrderCount,
      onlineAmount: centsToAmount(onlineCents),
      statusBreakdown: [...statuses.entries()]
        .sort(
          ([left], [right]) =>
            STATUS_ORDER.indexOf(left) - STATUS_ORDER.indexOf(right),
        )
        .map(([status, value]) => ({
          status,
          orderCount: value.orderCount,
          amount: centsToAmount(value.cents),
        })),
      daily: dayLabels.map((date) => {
        const value = daily.get(date)!;
        return {
          date,
          orderCount: value.orderCount,
          amount: centsToAmount(value.cents),
        };
      }),
      orders,
    };
  }

  private recipient(): string | null {
    const value = this.config.get<string>('codWeeklyReport.to');
    return value && value.trim() ? value.trim() : null;
  }

  private async sendWeek(
    week: ManilaWeek,
    to: string,
    now: Date,
  ): Promise<CodWeeklyReportSendResult> {
    const existing = (await this.prisma.codWeeklyReportLog.findUnique({
      where: { weekStart: week.weekStart },
    })) as ReportLogRow | null;
    if (existing?.status === 'SENT' || existing?.sentAt) {
      return { sent: false, reason: 'already_sent' };
    }
    if (existing) {
      const age = now.getTime() - new Date(existing.updatedAt).getTime();
      if (age < RETRY_BACKOFF_MS) {
        return {
          sent: false,
          reason:
            existing.status === 'SENDING' ? 'in_progress' : 'failed_recently',
        };
      }
      await this.prisma.codWeeklyReportLog.update({
        where: { weekStart: week.weekStart },
        data: {
          status: 'SENDING',
          error: null,
          recipient: to,
          updatedAt: now,
        },
      });
    } else {
      try {
        await this.prisma.codWeeklyReportLog.create({
          data: {
            weekStart: week.weekStart,
            weekEnd: week.weekEnd,
            recipient: to,
            status: 'SENDING',
            error: null,
            updatedAt: now,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002') {
          return { sent: false, reason: 'in_progress' };
        }
        throw error;
      }
    }

    try {
      const report = await this.buildReport(week.weekStart, week.weekEnd);
      const mail = this.renderEmail(report);
      if (!this.email.sendCodWeeklyReport) {
        throw new Error('Email gateway does not support weekly reports');
      }
      await this.email.sendCodWeeklyReport(to, mail);
      await this.prisma.codWeeklyReportLog.update({
        where: { weekStart: week.weekStart },
        data: {
          status: 'SENT',
          error: null,
          recipient: to,
          sentAt: now,
          orderCount: report.orderCount,
          totalAmount: report.totalAmount,
          codAmount: report.codAmount,
          updatedAt: now,
        },
      });
      return { sent: true, report };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.codWeeklyReportLog
        .update({
          where: { weekStart: week.weekStart },
          data: { status: 'FAILED', error: message.slice(0, 500), updatedAt: now },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  renderEmail(report: CodWeeklyReport): {
    subject: string;
    html: string;
    text: string;
  } {
    const totalCents = Math.round(report.totalAmount * 100);
    const codCents = Math.round(report.codAmount * 100);
    const onlineCents = Math.round(report.onlineAmount * 100);
    const subject = `LUWAG 上周确认收货对账 · ${report.weekStartDate} ~ ${report.weekEndDate} · ${report.orderCount} 单 · ${formatPhp(totalCents)}`;
    const baseUrl = (this.config.get<string>('email.storefrontBaseUrl') ?? '')
      .trim()
      .replace(/\/$/, '');
    const adminOrdersUrl = baseUrl ? `${baseUrl}/admin/orders` : null;

    const statusRows = report.statusBreakdown
      .filter((row) => row.orderCount > 0)
      .map(
        (row) =>
          `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${escapeHtml(statusLabel(row.status))}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right">${row.orderCount}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right">${formatPhp(Math.round(row.amount * 100))}</td></tr>`,
      )
      .join('');

    const dailyRows = report.daily
      .map(
        (row) =>
          `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${escapeHtml(row.date)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right">${row.orderCount}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right">${formatPhp(Math.round(row.amount * 100))}</td></tr>`,
      )
      .join('');

    const orderRows = report.orders
      .map((order) => {
        const orderNumber = baseUrl
          ? `<a href="${escapeHtml(`${baseUrl}/admin/orders/${order.id}`)}">${escapeHtml(order.orderNumber)}</a>`
          : escapeHtml(order.orderNumber);
        return `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${orderNumber}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${escapeHtml(manilaDateTimeLabel(order.signedAt))}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${escapeHtml(order.paymentMethod === 'COD' ? 'COD' : '在线支付')}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${escapeHtml(statusLabel(order.paymentStatus))}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${escapeHtml(order.orderStatus)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right">${formatPhp(Math.round(order.amount * 100))}</td></tr>`;
      })
      .join('');

    const ordersSection = report.orders.length
      ? `<h2 style="font-size:16px;margin:24px 0 8px">订单明细</h2>
<table style="border-collapse:collapse;width:100%;font-size:13px">
<thead><tr><th style="text-align:left;padding:6px 10px;border-bottom:2px solid #ddd">订单号</th><th style="text-align:left;padding:6px 10px;border-bottom:2px solid #ddd">签收时间（PHT）</th><th style="text-align:left;padding:6px 10px;border-bottom:2px solid #ddd">支付方式</th><th style="text-align:left;padding:6px 10px;border-bottom:2px solid #ddd">当前收款状态</th><th style="text-align:left;padding:6px 10px;border-bottom:2px solid #ddd">当前订单状态</th><th style="text-align:right;padding:6px 10px;border-bottom:2px solid #ddd">订单金额</th></tr></thead>
<tbody>${orderRows}</tbody>
</table>`
      : '<p style="margin:16px 0;color:#666">上周无确认收货订单。</p>';

    const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#222;line-height:1.5">
<h1 style="font-size:20px;margin:0 0 4px">LUWAG 上周确认收货订单金额</h1>
<p style="margin:0 0 16px;color:#666">统计区间：${escapeHtml(report.weekStartDate)} 00:00 至 ${escapeHtml(report.weekEndDate)} 24:00（菲律宾时间 Asia/Manila）</p>
<table style="border-collapse:collapse;width:100%;font-size:14px;margin-bottom:16px">
<tbody>
<tr><td style="padding:8px 10px;background:#f6f6f6">确认收货订单数</td><td style="padding:8px 10px;background:#f6f6f6;text-align:right"><strong>${report.orderCount}</strong></td></tr>
<tr><td style="padding:8px 10px">确认收货订单总金额</td><td style="padding:8px 10px;text-align:right"><strong>${formatPhp(totalCents)}</strong></td></tr>
<tr><td style="padding:8px 10px;background:#f6f6f6">其中 COD 订单数</td><td style="padding:8px 10px;background:#f6f6f6;text-align:right">${report.codOrderCount}</td></tr>
<tr><td style="padding:8px 10px">其中 COD 应收金额</td><td style="padding:8px 10px;text-align:right"><strong>${formatPhp(codCents)}</strong></td></tr>
<tr><td style="padding:8px 10px;background:#f6f6f6">其中在线支付订单数</td><td style="padding:8px 10px;background:#f6f6f6;text-align:right">${report.onlineOrderCount}</td></tr>
<tr><td style="padding:8px 10px">其中在线支付金额</td><td style="padding:8px 10px;text-align:right">${formatPhp(onlineCents)}</td></tr>
</tbody>
</table>
<h2 style="font-size:16px;margin:24px 0 8px">收款状态分布</h2>
<table style="border-collapse:collapse;width:100%;font-size:13px">
<thead><tr><th style="text-align:left;padding:6px 10px;border-bottom:2px solid #ddd">收款状态</th><th style="text-align:right;padding:6px 10px;border-bottom:2px solid #ddd">订单数</th><th style="text-align:right;padding:6px 10px;border-bottom:2px solid #ddd">金额</th></tr></thead>
<tbody>${statusRows || '<tr><td colspan="3" style="padding:8px 10px;color:#666">无</td></tr>'}</tbody>
</table>
<h2 style="font-size:16px;margin:24px 0 8px">每日签收金额</h2>
<table style="border-collapse:collapse;width:100%;font-size:13px">
<thead><tr><th style="text-align:left;padding:6px 10px;border-bottom:2px solid #ddd">日期</th><th style="text-align:right;padding:6px 10px;border-bottom:2px solid #ddd">订单数</th><th style="text-align:right;padding:6px 10px;border-bottom:2px solid #ddd">金额</th></tr></thead>
<tbody>${dailyRows}</tbody>
</table>
${ordersSection}
<p style="margin:24px 0 0;font-size:12px;color:#666">口径：按订单首次进入 SIGNED（确认收货）状态的时间统计，已排除当前为已取消/拒绝/全退的订单。COD 收款状态以 LUWAG 后台人工登记为准，J&amp;T 不提供 COD 回款查询接口。${adminOrdersUrl ? ` <a href="${escapeHtml(adminOrdersUrl)}">打开后台订单</a>` : ''}</p>
<p style="margin:8px 0 0;font-size:12px;color:#666">此邮件由系统每周一 09:00（菲律宾时间）自动发送。</p>
</body></html>`;

    const textLines = [
      `LUWAG 上周确认收货订单金额`,
      `统计区间：${report.weekStartDate} 00:00 至 ${report.weekEndDate} 24:00（菲律宾时间 Asia/Manila）`,
      `确认收货订单数：${report.orderCount}`,
      `确认收货订单总金额：${formatPhp(totalCents)}`,
      `其中 COD 订单数：${report.codOrderCount}`,
      `其中 COD 应收金额：${formatPhp(codCents)}`,
      `其中在线支付订单数：${report.onlineOrderCount}`,
      `其中在线支付金额：${formatPhp(onlineCents)}`,
      '',
      '收款状态分布：',
      ...report.statusBreakdown
        .filter((row) => row.orderCount > 0)
        .map(
          (row) =>
            `- ${statusLabel(row.status)}: ${row.orderCount} 单 / ${formatPhp(Math.round(row.amount * 100))}`,
        ),
      '',
      '订单明细：',
      ...(report.orders.length
        ? report.orders.map(
            (order) =>
              `- ${order.orderNumber} | ${manilaDateTimeLabel(order.signedAt)} | ${order.paymentMethod === 'COD' ? 'COD' : '在线支付'} | ${statusLabel(order.paymentStatus)} | ${order.orderStatus} | ${formatPhp(Math.round(order.amount * 100))}`,
          )
        : ['无确认收货订单。']),
      '',
      '口径：按订单首次进入 SIGNED（确认收货）状态的时间统计，已排除当前为已取消/拒绝/全退的订单。COD 状态以后台人工登记为准。',
    ];

    return { subject, html, text: textLines.join('\n') };
  }
}
