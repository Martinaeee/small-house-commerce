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

type NormalizedScanStatus =
  | 'SHIPPED'
  | 'IN_TRANSIT'
  | 'OUT_FOR_DELIVERY'
  | 'SIGNED'
  | 'FAILED_DELIVERY'
  | 'RETURNING'
  | 'RETURNED'
  | 'UNKNOWN';

function normalizedStatus(
  scanCode: string | null,
  scanType: string | null,
): NormalizedScanStatus {
  if (
    (scanCode !== null && DELIVERED_SCAN_CODES.has(scanCode)) ||
    (scanType !== null && DELIVERED_SCAN_TYPES.test(scanType))
  ) {
    return 'SIGNED';
  }
  if (!scanType) return 'UNKNOWN';
  const type = scanType.toLowerCase();
  if (/^(?:picked up|取件成功|已揽收)$/.test(type)) return 'SHIPPED';
  if (/^(?:out for delivery|派送中)$/.test(type)) return 'OUT_FOR_DELIVERY';
  if (/^(?:in transit|运输中)$/.test(type)) return 'IN_TRANSIT';
  if (/^(?:delivery fail(?:ed)?|failed delivery|派件失败)$/.test(type)) {
    return 'FAILED_DELIVERY';
  }
  if (/^(?:return initiated|发起退件)$/.test(type)) return 'RETURNING';
  if (/^(?:returned|退件成功|已退回)$/.test(type)) return 'RETURNED';
  return 'UNKNOWN';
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
