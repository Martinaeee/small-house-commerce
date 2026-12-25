import { createHash } from 'node:crypto';
import type { JtTraceDetail, JtTraceItem } from './jt-cargo.client.js';
import type { RecordLogisticsEventInput } from '../orders/logistics-event.service.js';

// A zone-less J&T scan. Accepts both the space and `T` separators, plus an
// optional fractional-second part, but never an explicit timezone suffix.
const ZONE_LESS_SCAN_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/;

// `Z`, `+08:00`, `+0800`, or a bare hour offset at the end of the string.
const EXPLICIT_ZONE_PATTERN = /(?:[zZ]|[+-]\d{2}:?\d{2}|[+-]\d{2})$/;

export function parseJtScanTime(value: string | undefined): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (ZONE_LESS_SCAN_PATTERN.test(trimmed)) {
    // J&T reports scan times in UTC+8 without a zone marker. Interpret them
    // explicitly as UTC+8 so the result never depends on the host timezone.
    const parsed = new Date(trimmed.replace(' ', 'T') + '+08:00');
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  // Only values that carry an explicit zone are delegated to the runtime
  // parser; anything else would silently be read in the host's timezone.
  if (!EXPLICIT_ZONE_PATTERN.test(trimmed)) return null;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function effectiveScanCode(detail: JtTraceDetail): string | undefined {
  const value = detail.scanCode ?? detail.scanTypeCode;
  if (value === null || value === undefined) return undefined;
  const text = String(value).trim();
  return text || undefined;
}

function effectiveScanType(detail: JtTraceDetail): string | undefined {
  const value = detail.scanType ?? detail.scanTypeName;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text || undefined;
}

function fingerprint(billCode: string, detail: JtTraceDetail, at: Date): string {
  return createHash('sha256')
    .update([
      'JT_CARGO',
      billCode,
      at.toISOString(),
      effectiveScanCode(detail) ?? '',
      effectiveScanType(detail) ?? '',
      detail.scanNetworkName ?? '',
      detail.scanNetworkProvince ?? '',
      detail.scanNetworkCity ?? '',
      detail.scanNetworkArea ?? '',
      detail.desc ?? '',
      detail.problemType ?? '',
      detail.staffName ?? '',
      detail.nextStopName ?? '',
    ].join('\u0000'))
    .digest('hex');
}

function photos(value: JtTraceDetail['picUrl']): string[] {
  if (Array.isArray(value)) return value.filter(Boolean);
  return value ? [value] : [];
}

const DELIVERED_SCAN_CODES = new Set(['113']);
const DELIVERED_SCAN_TYPES = /^(?:delivered|signed|已签收|签收)$/i;

function normalizedStatus(
  scanCode: string | undefined,
  scanType: string | undefined,
) {
  const code = scanCode?.trim() ?? '';
  const type = scanType?.trim() ?? '';
  if (
    (code !== '' && DELIVERED_SCAN_CODES.has(code)) ||
    (type !== '' && DELIVERED_SCAN_TYPES.test(type))
  ) {
    return 'SIGNED' as const;
  }
  return 'UNKNOWN' as const;
}

export function mapJtScan(
  billCode: string,
  detail: JtTraceDetail,
  receivedAt: Date,
): RecordLogisticsEventInput | null {
  const at = parseJtScanTime(detail.scanTime);
  if (!at) return null;
  const scanCode = effectiveScanCode(detail) ?? null;
  const scanType = effectiveScanType(detail) ?? null;
  return {
    source: 'JT_CARGO',
    normalizedStatus: normalizedStatus(scanCode ?? undefined, scanType ?? undefined),
    externalStatus: scanType || scanCode || 'JT_CARGO_SCAN',
    externalEventId: fingerprint(billCode, detail, at),
    eventTime: at,
    description: detail.desc ?? null,
    scanCode,
    scanType,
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
      scanCode,
      scanType,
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
