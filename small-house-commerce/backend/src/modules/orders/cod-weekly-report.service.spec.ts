import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import {
  CodWeeklyReportService,
  isCodWeeklyReportDue,
  previousManilaWeek,
} from './cod-weekly-report.service.js';

type MockOrder = {
  id: string;
  orderNumber: string;
  grandTotal: string;
  orderStatus: string;
  paymentStatus: string;
  payments: Array<{ method: string; status: string }>;
  statusHistory: Array<{ createdAt: Date }>;
};

const MONDAY_NINE = new Date('2026-12-28T01:00:00Z'); // Mon 09:00 Asia/Manila

function sampleOrders(): MockOrder[] {
  return [
    {
      id: 'o1',
      orderNumber: 'PH100001',
      grandTotal: '1000.00',
      orderStatus: 'SIGNED',
      paymentStatus: 'COD_PENDING',
      payments: [{ method: 'COD', status: 'COD_PENDING' }],
      statusHistory: [{ createdAt: new Date('2026-12-22T02:00:00Z') }],
    },
    {
      id: 'o2',
      orderNumber: 'PH100002',
      grandTotal: '200.50',
      orderStatus: 'AFTER_SALES',
      paymentStatus: 'PAID',
      payments: [{ method: 'SUNRATE', status: 'PAID' }],
      statusHistory: [{ createdAt: new Date('2026-12-27T15:30:00Z') }],
    },
    {
      id: 'o3',
      orderNumber: 'PH100003',
      grandTotal: '99.99',
      orderStatus: 'SIGNED',
      paymentStatus: 'COLLECTED',
      payments: [],
      statusHistory: [{ createdAt: new Date('2026-12-21T00:00:00Z') }],
    },
  ];
}

function harness(
  orders: MockOrder[] = sampleOrders(),
  options: { to?: string | null; existing?: Record<string, unknown> | null } = {},
) {
  let log: Record<string, unknown> | null = options.existing ?? null;
  const email = {
    sendWelcome: vi.fn(async () => undefined),
    sendBackInStock: vi.fn(async () => undefined),
    sendCodWeeklyReport: vi.fn(async () => undefined),
  };
  const prisma = {
    order: { findMany: vi.fn(async () => orders) },
    codWeeklyReportLog: {
      findUnique: vi.fn(async () => log),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        log = { id: 'log-1', ...data, updatedAt: new Date() };
        return log;
      }),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { weekStart: Date };
          data: Record<string, unknown>;
        }) => {
          log = { ...log, ...data, weekStart: where.weekStart };
          return log;
        },
      ),
    },
  };
  const config = new ConfigService({
    codWeeklyReport: { to: options.to === undefined ? 'admin@luwag.shop' : options.to },
    email: { storefrontBaseUrl: 'https://luwag.shop' },
  });
  const service = new CodWeeklyReportService(
    prisma as never,
    email as never,
    config,
  );
  return { service, prisma, email, config, getLog: () => log };
}

describe('COD weekly report time windows', () => {
  it('uses the just-finished Monday-Sunday week in Asia/Manila', () => {
    const week = previousManilaWeek(MONDAY_NINE);
    expect(week.weekStart).toEqual(new Date('2026-12-20T16:00:00.000Z'));
    expect(week.weekEnd).toEqual(new Date('2026-12-27T16:00:00.000Z'));
    expect(week.weekStartDate).toBe('2026-12-21');
    expect(week.weekEndDate).toBe('2026-12-27');
  });

  it('treats Monday 09:00-23:59 Manila as the due window', () => {
    expect(isCodWeeklyReportDue(new Date('2026-12-28T00:59:59Z'))).toBe(false);
    expect(isCodWeeklyReportDue(MONDAY_NINE)).toBe(true);
    expect(isCodWeeklyReportDue(new Date('2026-12-28T15:59:00Z'))).toBe(true);
    expect(isCodWeeklyReportDue(new Date('2026-12-29T01:00:00Z'))).toBe(false);
  });
});

describe('CodWeeklyReportService', () => {
  it('aggregates signed orders and sends the Monday 09:00 email once', async () => {
    const { service, prisma, email, getLog } = harness();

    const result = await service.sendDue(MONDAY_NINE);

    expect(result.sent).toBe(true);
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          orderStatus: { notIn: ['CANCELLED', 'DENIED', 'RETURNED'] },
          statusHistory: {
            some: {
              statusDomain: 'ORDER_STATUS',
              newStatus: 'SIGNED',
              createdAt: {
                gte: new Date('2026-12-20T16:00:00.000Z'),
                lt: new Date('2026-12-27T16:00:00.000Z'),
              },
            },
          },
        }),
      }),
    );
    expect(email.sendCodWeeklyReport).toHaveBeenCalledTimes(1);
    const [to, mail] = email.sendCodWeeklyReport.mock.calls[0] as unknown as [
      string,
      { subject: string; html: string; text: string },
    ];
    expect(to).toBe('admin@luwag.shop');
    expect(mail.subject).toContain('2026-12-21 ~ 2026-12-27');
    expect(mail.subject).toContain('1,300.49');
    expect(mail.html).toContain('PH100001');
    expect(mail.html).toContain('PH100002');
    expect(mail.html).toContain('PH100003');
    expect(mail.html).toContain('1,300.49');
    expect(mail.html).toContain('1,099.99');
    expect(mail.html).toContain('200.50');
    expect(mail.text).toContain('PH100003');
    expect(getLog()).toMatchObject({
      status: 'SENT',
      orderCount: 3,
      totalAmount: 1300.49,
      codAmount: 1099.99,
      recipient: 'admin@luwag.shop',
    });

    const second = await service.sendDue(new Date('2026-12-28T01:05:00Z'));
    expect(second).toMatchObject({ sent: false, reason: 'already_sent' });
    expect(email.sendCodWeeklyReport).toHaveBeenCalledTimes(1);
  });

  it('splits COD and online payments and keeps all seven daily buckets', async () => {
    const { service } = harness();

    const report = await service.buildReport(
      new Date('2026-12-20T16:00:00.000Z'),
      new Date('2026-12-27T16:00:00.000Z'),
    );

    expect(report).toMatchObject({
      orderCount: 3,
      totalAmount: 1300.49,
      codOrderCount: 2,
      codAmount: 1099.99,
      onlineOrderCount: 1,
      onlineAmount: 200.5,
    });
    expect(report.daily).toHaveLength(7);
    expect(report.daily[0]).toMatchObject({ date: '2026-12-21', orderCount: 1, amount: 99.99 });
    expect(report.daily[1]).toMatchObject({ date: '2026-12-22', orderCount: 1, amount: 1000 });
    expect(report.daily[6]).toMatchObject({ date: '2026-12-27', orderCount: 1, amount: 200.5 });
    expect(report.orders.map((order) => order.orderNumber)).toEqual([
      'PH100003',
      'PH100001',
      'PH100002',
    ]);
    expect(report.statusBreakdown).toEqual(
      expect.arrayContaining([
        { status: 'COD_PENDING', orderCount: 1, amount: 1000 },
        { status: 'COLLECTED', orderCount: 1, amount: 99.99 },
        { status: 'PAID', orderCount: 1, amount: 200.5 },
      ]),
    );
  });

  it('does not send outside the Monday due window or without a recipient', async () => {
    const early = harness();
    await expect(
      early.service.sendDue(new Date('2026-12-28T00:59:00Z')),
    ).resolves.toMatchObject({ sent: false, reason: 'not_due' });
    expect(early.email.sendCodWeeklyReport).not.toHaveBeenCalled();

    const unconfigured = harness(sampleOrders(), { to: null });
    await expect(unconfigured.service.sendDue(MONDAY_NINE)).resolves.toMatchObject({
      sent: false,
      reason: 'not_configured',
    });
    expect(unconfigured.email.sendCodWeeklyReport).not.toHaveBeenCalled();
  });

  it('marks a failed send so a later tick can retry', async () => {
    const { service, email, getLog } = harness();
    email.sendCodWeeklyReport.mockRejectedValueOnce(new Error('Resend email failed (503)'));

    await expect(service.sendDue(MONDAY_NINE)).rejects.toThrow(
      'Resend email failed (503)',
    );

    expect(getLog()).toMatchObject({
      status: 'FAILED',
      error: 'Resend email failed (503)',
    });
    await expect(service.sendDue(MONDAY_NINE)).resolves.toMatchObject({
      sent: false,
      reason: 'failed_recently',
    });
    expect(email.sendCodWeeklyReport).toHaveBeenCalledTimes(1);
  });

  it('returns history rows newest first with formatted Manila week labels', async () => {
    const logRow = {
      id: 'log-history',
      weekStart: new Date('2026-12-13T16:00:00.000Z'),
      weekEnd: new Date('2026-12-20T16:00:00.000Z'),
      recipient: 'hello@luwag.shop',
      status: 'SENT',
      orderCount: 2,
      totalAmount: '1300.49',
      codAmount: '1099.99',
      error: null,
      sentAt: new Date('2026-12-21T01:00:00.000Z'),
      createdAt: new Date('2026-12-21T01:00:00.000Z'),
    };
    const email = {
      sendWelcome: vi.fn(async () => undefined),
      sendBackInStock: vi.fn(async () => undefined),
      sendCodWeeklyReport: vi.fn(async () => undefined),
    };
    const prisma = {
      order: { findMany: vi.fn(async () => []) },
      codWeeklyReportLog: {
        findMany: vi.fn(async () => [logRow]),
      },
    };
    const service = new CodWeeklyReportService(
      prisma as never,
      email as never,
      new ConfigService({}),
    );

    const history = await service.listHistory();

    expect(prisma.codWeeklyReportLog.findMany).toHaveBeenCalledWith({
      orderBy: { weekStart: 'desc' },
      take: 52,
    });
    expect(history).toEqual([
      {
        id: 'log-history',
        weekStart: logRow.weekStart,
        weekEnd: logRow.weekEnd,
        weekStartDate: '2026-12-14',
        weekEndDate: '2026-12-20',
        recipient: 'hello@luwag.shop',
        status: 'SENT',
        orderCount: 2,
        totalAmount: 1300.49,
        codAmount: 1099.99,
        error: null,
        sentAt: logRow.sentAt,
        createdAt: logRow.createdAt,
      },
    ]);
  });

  it('sends even when zero orders were signed last week', async () => {
    const { service, email } = harness([]);

    const result = await service.sendDue(MONDAY_NINE);

    expect(result.sent).toBe(true);
    expect(email.sendCodWeeklyReport).toHaveBeenCalledTimes(1);
    const mail = email.sendCodWeeklyReport.mock.calls[0]?.[1] as unknown as {
      subject: string;
      html: string;
    };
    expect(mail.subject).toContain('0');
    expect(mail.html).toContain('无确认收货订单');
  });
});
