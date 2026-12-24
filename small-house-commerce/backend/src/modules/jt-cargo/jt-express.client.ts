import { createHash } from 'node:crypto';
import type { JtExpressConfig } from './jt-express.config.js';

export interface JtExpressScan {
  scantime?: string;
  scantype?: string;
  desc?: string;
  code?: string | number;
}

export interface JtExpressTraceItem {
  billCode: string;
  details: JtExpressScan[];
}

export interface JtExpressTraceFailure {
  billCode: string | null;
  reason: string;
}

export interface JtExpressTraceResult {
  items: JtExpressTraceItem[];
  failures: JtExpressTraceFailure[];
}

export type JtExpressErrorKind =
  | 'DISABLED'
  | 'TRANSPORT'
  | 'SERVER'
  | 'PARSE'
  | 'BUSINESS'
  | 'SIGNATURE';

export class JtExpressError extends Error {
  constructor(
    readonly kind: JtExpressErrorKind,
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'JtExpressError';
  }
}

/**
 * Legacy JTS `data_digest`: base64 of the hex MD5 of the exact
 * `logistics_interface` string followed by the account key.
 */
export function jtExpressDigest(logisticsInterface: string, key: string): string {
  const hex = createHash('md5')
    .update(logisticsInterface + key, 'utf8')
    .digest('hex');
  return Buffer.from(hex, 'utf8').toString('base64');
}

const TRACE_PATH = '/jts-phl-order-api/api/track/trackForJson';
const CREATE_ORDER_PATH = '/jts-phl-order-api/api/order/create';
const CANCEL_ORDER_PATH = '/jts-phl-order-api/api/order/cancel';
const QUERY_ORDER_PATH = '/jts-phl-order-api/api/order/queryOrder';

export interface JtExpressParty {
  name: string;
  postcode?: string;
  mailbox?: string;
  mobile?: string;
  phone?: string;
  prov: string;
  city: string;
  area: string;
  town?: string;
  address: string;
}

export interface JtExpressOrderItem {
  itemname: string;
  number: string | number;
  itemvalue: string | number;
  desc?: string;
  itemurl?: string;
}

export interface JtExpressCreateOrderInput {
  actiontype?: 'add' | 'update';
  environment?: 'production' | 'staging';
  txlogisticid: string;
  mailno?: string;
  ordertype?: string | number;
  servicetype?: string | number;
  deliverytype?: string | number;
  sender: JtExpressParty;
  receiver: JtExpressParty;
  createordertime: string;
  sendstarttime?: string;
  sendendtime?: string;
  paytype?: string | number;
  weight: string | number;
  volume?: string | number;
  itemsvalue: string | number;
  totalquantity: string | number;
  offerFee?: string | number;
  remark?: string;
  items: JtExpressOrderItem[];
  sellerID?: string;
  sellerEmail?: string;
  isInsured?: string | number;
}

export interface JtExpressCreateOrderResult {
  txlogisticid: string | null;
  mailno: string | null;
  sortingcode: string | null;
  sortingNo: string | null;
}

export interface JtExpressCancelOrderInput {
  txlogisticid: string;
  reason: string;
  country?: string;
}

export interface JtExpressCancelOrderResult {
  txlogisticid: string | null;
  success: boolean;
}

export interface JtExpressQueryOrderInput {
  command: '1' | '2' | '3';
  serialnumber?: string;
  startdate?: string;
  enddate?: string;
}

export type JtExpressOrderQueryResult = Array<Record<string, unknown>>;

interface TraceEnvelope {
  responseitems?: unknown;
  reason?: unknown;
  msg?: unknown;
  message?: unknown;
  code?: unknown;
}

interface ResponseItem {
  success?: unknown;
  billcode?: unknown;
  reason?: unknown;
  msg?: unknown;
  details?: unknown;
  tracesList?: unknown;
}

function text(value: unknown): string | null {
  if (value == null) return null;
  const trimmed = String(value).trim();
  return trimmed || null;
}

function mapScan(value: unknown): JtExpressScan | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const scan: JtExpressScan = {};
  const scantime = text(raw.scantime);
  const scantype = text(raw.scantype);
  const desc = text(raw.desc);
  if (scantime != null) scan.scantime = scantime;
  if (scantype != null) scan.scantype = scantype;
  if (desc != null) scan.desc = desc;
  if (raw.code != null) {
    scan.code =
      typeof raw.code === 'number' ? raw.code : String(raw.code).trim();
  }
  return scan;
}

function mapScans(value: unknown): JtExpressScan[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(mapScan)
    .filter((scan): scan is JtExpressScan => scan !== null);
}

function isFailure(item: ResponseItem): boolean {
  return String(item.success ?? 'true').toLowerCase() === 'false';
}

function failureReason(item: ResponseItem): string {
  return (
    text(item.reason) ??
    text(item.msg) ??
    'J&T rejected the trace request'
  );
}

export class JtExpressClient {
  constructor(private readonly config: JtExpressConfig) {}

  get enabled(): boolean {
    return this.config.enabled;
  }

  async createOrder(
    input: JtExpressCreateOrderInput,
  ): Promise<JtExpressCreateOrderResult> {
    const item = await this.callBusiness(CREATE_ORDER_PATH, 'ORDERCREATE', {
      actiontype: 'add',
      environment: 'production',
      ...input,
    });
    return {
      txlogisticid: text(item.txlogisticid),
      mailno: text(item.mailno),
      sortingcode: text(item.sortingcode),
      sortingNo: text(item.sortingNo),
    };
  }

  async cancelOrder(
    input: JtExpressCancelOrderInput,
  ): Promise<JtExpressCancelOrderResult> {
    const item = await this.callBusiness(CANCEL_ORDER_PATH, 'ORDERCANCEL', {
      country: 'PH',
      ...input,
    });
    return {
      txlogisticid: text(item.txlogisticid),
      success: true,
    };
  }

  async queryOrder(
    input: JtExpressQueryOrderInput,
  ): Promise<JtExpressOrderQueryResult> {
    const item = await this.callBusiness(QUERY_ORDER_PATH, 'ORDERQUERY', input);
    if (!Array.isArray(item.orderList)) return [];
    return item.orderList.filter(
      (row): row is Record<string, unknown> =>
        Boolean(row) && typeof row === 'object' && !Array.isArray(row),
    );
  }

  private credentials(): { eccompanyid: string; customerid: string } {
    return {
      eccompanyid: this.config.eccompanyid,
      customerid: this.config.customerid,
    };
  }

  private async callBusiness(
    path: string,
    msgType: string,
    business: object,
  ): Promise<Record<string, unknown>> {
    if (!this.config.enabled) {
      throw new JtExpressError(
        'DISABLED',
        '',
        'J&T Express integration is disabled',
      );
    }
    const payload = JSON.stringify({ ...this.credentials(), ...business });
    const envelope = await this.postEnvelope(path, msgType, payload);
    if (!Array.isArray(envelope.responseitems)) {
      const reason =
        text(envelope.reason) ??
        text(envelope.msg) ??
        text(envelope.message) ??
        'J&T Express rejected the request';
      throw new JtExpressError('BUSINESS', reason, reason);
    }
    const rawItem = envelope.responseitems[0];
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      throw new JtExpressError('PARSE', '', 'J&T Express returned an empty response item');
    }
    const item = rawItem as ResponseItem & Record<string, unknown>;
    if (isFailure(item)) {
      const reason = failureReason(item);
      throw new JtExpressError('BUSINESS', reason, reason);
    }
    return item;
  }

  private async postEnvelope(
    path: string,
    msgType: string,
    logisticsInterface: string,
  ): Promise<TraceEnvelope> {
    const body = new URLSearchParams({
      msg_type: msgType,
      eccompanyid: this.config.eccompanyid,
      logistics_interface: logisticsInterface,
      data_digest: jtExpressDigest(logisticsInterface, this.config.key),
    }).toString();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      let response: Response;
      try {
        response = await fetch(`${this.config.baseUrl}${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body,
          signal: controller.signal,
        });
      } catch (error) {
        throw new JtExpressError('TRANSPORT', '', String(error), true);
      }
      if (response.status >= 500) {
        throw new JtExpressError(
          'SERVER',
          String(response.status),
          'J&T Express server error',
          true,
        );
      }
      if (response.status === 429) {
        throw new JtExpressError(
          'SERVER',
          String(response.status),
          'J&T Express rate limited',
          true,
        );
      }
      let raw: string;
      try {
        raw = await response.text();
      } catch (error) {
        throw new JtExpressError('TRANSPORT', '', String(error), true);
      }
      let parsed: TraceEnvelope;
      try {
        parsed = JSON.parse(raw) as TraceEnvelope;
      } catch {
        throw new JtExpressError(
          'PARSE',
          '',
          `J&T Express returned a non-JSON body (HTTP ${response.status})`,
        );
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new JtExpressError(
          'PARSE',
          '',
          'J&T Express returned an unexpected envelope',
        );
      }
      return parsed;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Read-only `TRACKQUERY` against the legacy JTS gateway. Each response item
   * keeps its own success flag so one rejected waybill in a batch does not
   * discard the others.
   */
  async trace(billCodes: string[]): Promise<JtExpressTraceResult> {
    if (!this.config.enabled) {
      throw new JtExpressError(
        'DISABLED',
        '',
        'J&T Express integration is disabled',
      );
    }
    const uniqueCodes = [
      ...new Set(billCodes.map((code) => String(code ?? '').trim()).filter(Boolean)),
    ];
    if (uniqueCodes.length === 0) return { items: [], failures: [] };

    const logisticsInterface = JSON.stringify({
      billcode: uniqueCodes.join(','),
      lang: 'en',
    });
    const parsed = await this.postEnvelope(
      TRACE_PATH,
      'TRACKQUERY',
      logisticsInterface,
    );
      if (!Array.isArray(parsed.responseitems)) {
        const reason =
          text(parsed.reason) ??
          text(parsed.msg) ??
          text(parsed.message) ??
          `J&T Express rejected the request`;
        throw new JtExpressError(
          /sign|digest|签名/i.test(reason) ? 'SIGNATURE' : 'BUSINESS',
          text(parsed.code) ?? reason,
          reason,
        );
      }

      const items: JtExpressTraceItem[] = [];
      const failures: JtExpressTraceFailure[] = [];
      for (const entry of parsed.responseitems) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const item = entry as ResponseItem;
        const itemBillCode =
          text(item.billcode) ?? (uniqueCodes.length === 1 ? uniqueCodes[0] : null);
        if (isFailure(item)) {
          failures.push({
            billCode: itemBillCode,
            reason: failureReason(item),
          });
          continue;
        }
        if (Array.isArray(item.tracesList)) {
          for (const trace of item.tracesList) {
            if (!trace || typeof trace !== 'object' || Array.isArray(trace)) continue;
            const node = trace as ResponseItem;
            const billCode = text(node.billcode) ?? itemBillCode ?? '';
            items.push({ billCode, details: mapScans(node.details) });
          }
        } else {
          items.push({
            billCode: itemBillCode ?? '',
            details: mapScans(item.details),
          });
        }
      }
      return { items, failures };
  }
}
