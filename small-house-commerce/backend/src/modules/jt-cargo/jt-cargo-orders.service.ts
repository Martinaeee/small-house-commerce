import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JtCargoClient, type JtCargoOrderRow } from './jt-cargo.client.js';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 31;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

export interface JtCargoOrdersQuery {
  query?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
}

export interface JtCargoOrderListItem {
  txlogisticId: string | null;
  billCode: string | null;
  orderStatus: string | null;
  sortingCode: string | null;
  expressType: string | null;
  serviceType: string | null;
  deliveryType: string | null;
  payType: string | null;
  createOrderTime: string | null;
  updateOrderTime: string | null;
  weight: string | null;
  totalQuantity: number | null;
  itemsValue: string | null;
  currency: string | null;
  remark: string | null;
  reason: string | null;
  localOrderId: string | null;
  localOrderNumber: string | null;
  localOrderStatus: string | null;
}

export interface JtCargoOrdersResult {
  mode: 'search' | 'range';
  query: string | null;
  startDate: string | null;
  endDate: string | null;
  page: number;
  pageSize: number;
  hasMore: boolean;
  rows: JtCargoOrderListItem[];
}

export interface JtCargoTraceEvent {
  scanTime: string | null;
  scanCode: string | null;
  scanType: string | null;
  description: string | null;
  location: string | null;
  nextStop: string | null;
  problemType: string | null;
}

export interface JtCargoTraceResult {
  billCode: string;
  events: JtCargoTraceEvent[];
}

type LocalOrder = {
  id: string;
  orderNumber: string;
  orderStatus: string;
};

type LocalShipmentRow = {
  carrierOrderNumber: string | null;
  trackingNumber: string | null;
  order: LocalOrder;
};

function textOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed =
    typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeRow(row: JtCargoOrderRow): JtCargoOrderListItem {
  return {
    txlogisticId: textOrNull(row.txlogisticId),
    billCode: textOrNull(row.billCode),
    orderStatus: textOrNull(row.orderStatus),
    sortingCode: textOrNull(row.sortingCode),
    expressType: textOrNull(row.expressType),
    serviceType: textOrNull(row.serviceType),
    deliveryType: textOrNull(row.deliveryType),
    payType: textOrNull(row.payType),
    createOrderTime: textOrNull(row.createOrderTime),
    updateOrderTime: textOrNull(row.updateOrderTime),
    weight: textOrNull(row.weight),
    totalQuantity: numberOrNull(row.totalQuantity),
    itemsValue: textOrNull(row.itemsValue),
    currency: textOrNull(row.priceCurrency),
    remark: textOrNull(row.remark),
    reason: textOrNull(row.reason),
    localOrderId: null,
    localOrderNumber: null,
    localOrderStatus: null,
  };
}

function manilaDate(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

function addDays(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function assertDateRange(startDate: string, endDate: string): void {
  if (!DATE_PATTERN.test(startDate) || !DATE_PATTERN.test(endDate)) {
    throw new BadRequestException('Dates must use YYYY-MM-DD');
  }
  const start = Date.parse(`${startDate}T00:00:00.000Z`);
  const end = Date.parse(`${endDate}T00:00:00.000Z`);
  if (
    Number.isNaN(start) ||
    Number.isNaN(end) ||
    new Date(start).toISOString().slice(0, 10) !== startDate ||
    new Date(end).toISOString().slice(0, 10) !== endDate
  ) {
    throw new BadRequestException('Invalid date range');
  }
  const days = Math.round((end - start) / 86_400_000) + 1;
  if (days < 1) {
    throw new BadRequestException('startDate must not be after endDate');
  }
  if (days > MAX_RANGE_DAYS) {
    throw new BadRequestException(
      `Date range must be at most ${MAX_RANGE_DAYS} days`,
    );
  }
}

@Injectable()
export class JtCargoOrdersService {
  constructor(
    private readonly client: JtCargoClient,
    private readonly prisma: PrismaService,
  ) {}

  async list(
    input: JtCargoOrdersQuery,
    now: Date = new Date(),
  ): Promise<JtCargoOrdersResult> {
    const page = input.page ?? 1;
    const pageSize = Math.min(
      input.pageSize ?? DEFAULT_PAGE_SIZE,
      MAX_PAGE_SIZE,
    );
    const keyword = input.query?.trim();
    if (keyword) {
      const command = /^\d+$/.test(keyword) ? 2 : 1;
      const rows = await this.client.queryOrder({
        command,
        serialNumber: [keyword],
      });
      return {
        mode: 'search',
        query: keyword,
        startDate: null,
        endDate: null,
        page: 1,
        pageSize,
        hasMore: false,
        rows: await this.enrich(rows.map(normalizeRow)),
      };
    }

    const today = manilaDate(now);
    const startDate = input.startDate ?? addDays(today, -6);
    const endDate = input.endDate ?? today;
    assertDateRange(startDate, endDate);
    const rows = await this.client.queryOrder({
      command: 3,
      startDate: `${startDate} 00:00:00`,
      endDate: `${endDate} 23:59:59`,
      current: page,
      size: pageSize,
    });
    return {
      mode: 'range',
      query: null,
      startDate,
      endDate,
      page,
      pageSize,
      hasMore: rows.length >= pageSize,
      rows: await this.enrich(rows.map(normalizeRow)),
    };
  }

  async trace(billCodeInput: string): Promise<JtCargoTraceResult> {
    const billCode = billCodeInput.trim();
    if (!billCode) {
      throw new BadRequestException('billCode is required');
    }
    const items = await this.client.trace([billCode]);
    const item = items.find((row) => row?.billCode === billCode) ?? items[0];
    const details = Array.isArray(item?.details) ? item.details : [];
    const events = details
      .map((detail, index) => ({
        index,
        event: {
          scanTime: textOrNull(detail.scanTime),
          scanCode: textOrNull(detail.scanCode ?? detail.scanTypeCode),
          scanType: textOrNull(detail.scanType ?? detail.scanTypeName),
          description: textOrNull(detail.desc),
          location: textOrNull(detail.scanNetworkName),
          nextStop: textOrNull(detail.nextStopName),
          problemType: textOrNull(detail.problemType),
        },
      }))
      .sort((a, b) => {
        const left = a.event.scanTime ?? '';
        const right = b.event.scanTime ?? '';
        if (left === right) return a.index - b.index;
        if (!left) return 1;
        if (!right) return -1;
        return right.localeCompare(left);
      })
      .map((entry) => entry.event);
    return { billCode: item?.billCode ?? billCode, events };
  }

  private async enrich(
    items: JtCargoOrderListItem[],
  ): Promise<JtCargoOrderListItem[]> {
    const txIds = [
      ...new Set(
        items
          .map((item) => item.txlogisticId)
          .filter((value): value is string => Boolean(value)),
      ),
    ];
    const billCodes = [
      ...new Set(
        items
          .map((item) => item.billCode)
          .filter((value): value is string => Boolean(value)),
      ),
    ];
    const or: Array<Record<string, unknown>> = [];
    if (txIds.length) or.push({ carrierOrderNumber: { in: txIds } });
    if (billCodes.length) or.push({ trackingNumber: { in: billCodes } });
    if (!or.length) return items;

    const shipments = (await this.prisma.shipment.findMany({
      where: { trackingProvider: 'JT_CARGO', OR: or },
      select: {
        carrierOrderNumber: true,
        trackingNumber: true,
        order: { select: { id: true, orderNumber: true, orderStatus: true } },
      },
    })) as LocalShipmentRow[];

    const byTx = new Map<string, LocalOrder>();
    const byBill = new Map<string, LocalOrder>();
    for (const shipment of shipments) {
      if (shipment.carrierOrderNumber) {
        byTx.set(shipment.carrierOrderNumber, shipment.order);
      }
      if (shipment.trackingNumber) {
        byBill.set(shipment.trackingNumber, shipment.order);
      }
    }
    return items.map((item) => {
      const local =
        (item.txlogisticId ? byTx.get(item.txlogisticId) : undefined) ??
        (item.billCode ? byBill.get(item.billCode) : undefined) ??
        null;
      return {
        ...item,
        localOrderId: local?.id ?? null,
        localOrderNumber: local?.orderNumber ?? null,
        localOrderStatus: local?.orderStatus ?? null,
      };
    });
  }
}
