import { createHash } from 'node:crypto';
import type { JtExpressScan, JtExpressTraceItem } from './jt-express.client.js';
import { parseJtScanTime } from './jt-trace.mapper.js';
import type { RecordLogisticsEventInput } from '../orders/logistics-event.service.js';

function fingerprint(billCode: string, scan: JtExpressScan, at: Date): string {
  return createHash('sha256')
    .update([
      'JT_EXPRESS',
      billCode,
      at.toISOString(),
      scan.code == null ? '' : String(scan.code),
      scan.scantype ?? '',
      scan.desc ?? '',
    ].join('\u0000'))
    .digest('hex');
}

const DELIVERED_SCAN_CODES = new Set(['113']);
const DELIVERED_SCAN_TYPES = /^(?:delivered|signed|已签收|签收)$/i;

function normalizedStatus(scanCode: string | null, scanType: string | null) {
  if (
    (scanCode !== null && DELIVERED_SCAN_CODES.has(scanCode)) ||
    (scanType !== null && DELIVERED_SCAN_TYPES.test(scanType))
  ) {
    return 'SIGNED' as const;
  }
  return 'UNKNOWN' as const;
}

export function mapJtExpressScan(
  billCode: string,
  scan: JtExpressScan,
  receivedAt: Date,
): RecordLogisticsEventInput | null {
  const at = parseJtScanTime(scan.scantime);
  if (!at) return null;
  const scanCode = scan.code == null ? null : String(scan.code).trim() || null;
  const scanType = scan.scantype?.trim() || null;
  const desc = scan.desc?.trim() || null;
  return {
    source: 'JT_EXPRESS',
    normalizedStatus: normalizedStatus(scanCode, scanType),
    externalStatus: scanType || scanCode || 'JT_EXPRESS_SCAN',
    externalEventId: fingerprint(billCode, scan, at),
    eventTime: at,
    description: desc,
    scanCode,
    scanType,
    rawPayload: {
      billCode,
      scanTime: scan.scantime ?? null,
      scanCode,
      scanType,
      desc,
      receivedAt: receivedAt.toISOString(),
    },
  };
}

export function mapJtExpressTrace(item: JtExpressTraceItem, receivedAt: Date) {
  const details = Array.isArray(item.details) ? item.details : [];
  const events: RecordLogisticsEventInput[] = [];
  let skipped = 0;
  for (const detail of details) {
    const event = mapJtExpressScan(item.billCode, detail, receivedAt);
    if (event) events.push(event);
    else skipped += 1;
  }
  return { billCode: item.billCode, events, skipped };
}
