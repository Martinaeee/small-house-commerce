import { createHash } from 'node:crypto';
import type { JtTraceDetail, JtTraceItem } from './jt-cargo.client.js';
import type { RecordLogisticsEventInput } from '../orders/logistics-event.service.js';

const SCAN_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;

export function parseJtScanTime(value: string | undefined): Date | null {
  if (!value) return null;
  if (SCAN_PATTERN.test(value)) {
    const parsed = new Date(value.replace(' ', 'T') + '+08:00');
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function fingerprint(billCode: string, detail: JtTraceDetail, at: Date): string {
  return createHash('sha256')
    .update([
      'JT_CARGO',
      billCode,
      at.toISOString(),
      detail.scanCode ?? '',
      detail.scanType ?? '',
      detail.scanNetworkName ?? '',
      detail.desc ?? '',
    ].join('\u0000'))
    .digest('hex');
}

function photos(value: JtTraceDetail['picUrl']): string[] {
  if (Array.isArray(value)) return value.filter(Boolean);
  return value ? [value] : [];
}

export function mapJtScan(
  billCode: string,
  detail: JtTraceDetail,
  receivedAt: Date,
): RecordLogisticsEventInput | null {
  const at = parseJtScanTime(detail.scanTime);
  if (!at) return null;
  return {
    source: 'JT_CARGO',
    normalizedStatus: 'UNKNOWN',
    externalStatus: detail.scanType || detail.scanCode || 'JT_CARGO_SCAN',
    externalEventId: fingerprint(billCode, detail, at),
    eventTime: at,
    description: detail.desc ?? null,
    scanCode: detail.scanCode ?? null,
    scanType: detail.scanType ?? null,
    province: detail.scanNetworkProvince ?? null,
    city: detail.scanNetworkCity ?? null,
    area: detail.scanNetworkArea ?? null,
    networkName: detail.scanNetworkName ?? null,
    nextStopName: detail.nextStopName ?? null,
    problemType: detail.problemType ?? null,
    staffName: detail.staffName ?? null,
    staffContact: detail.staffContact ?? null,
    photoUrls: photos(detail.picUrl),
    rawPayload: {
      billCode,
      scanTime: detail.scanTime ?? null,
      scanCode: detail.scanCode ?? null,
      scanType: detail.scanType ?? null,
      desc: detail.desc ?? null,
      problemType: detail.problemType ?? null,
      weight: detail.weight ?? null,
      freight: detail.freight ?? null,
      totalFreight: detail.totalFreight ?? null,
      receivedAt: receivedAt.toISOString(),
    },
  };
}

export function mapJtTrace(item: JtTraceItem, receivedAt: Date) {
  const details = Array.isArray(item.details) ? item.details : [];
  const events: RecordLogisticsEventInput[] = [];
  let skipped = 0;
  for (const detail of details) {
    const event = mapJtScan(item.billCode, detail, receivedAt);
    if (event) events.push(event);
    else skipped += 1;
  }
  return { billCode: item.billCode, events, skipped };
}
