import {
  encodeForm,
  jtBusinessDigest,
  jtHeaderDigest,
} from './jt-cargo.signing.js';
import type { JtCargoConfig } from './jt-cargo.config.js';
import type { JtAddressDictionaryRow } from './jt-service-area.js';

export type JtCargoErrorKind =
  | 'TRANSPORT'
  | 'AUTH'
  | 'BUSINESS_AUTH'
  | 'VALIDATION'
  | 'SERVER'
  | 'PARSE'
  | 'UNKNOWN';

export interface JtTraceDetail {
  scanTime?: string;
  scanCode?: string;
  scanType?: string;
  desc?: string;
  problemType?: string;
  picUrl?: string[] | string | null;
  scanNetworkName?: string;
  scanNetworkId?: string;
  staffName?: string;
  staffContact?: string;
  scanNetworkProvince?: string;
  scanNetworkCity?: string;
  scanNetworkArea?: string;
  nextStopName?: string;
  weight?: string | number;
  insuredFee?: string | number;
  freight?: string | number;
  totalFreight?: string | number;
}

export interface JtTraceItem {
  billCode: string;
  details: JtTraceDetail[];
}

export interface JtAgingCostInput {
  paymentType: number;
  expressType: string;
  weight: string;
  totalQuantity: number;
  sendProv: string;
  sendCity: string;
  sendArea: string;
  receiveProv: string;
  receiveCity: string;
  receiveArea: string;
  deliveryType: string;
  goodsType: string;
  offerFee?: string;
}

export interface JtAgingCostData {
  estimateSumFreight?: string | number | null;
  estimateCustomerCost?: string | number | null;
  estimateInsuranceCost?: string | number | null;
  [key: string]: unknown;
}

export class JtCargoError extends Error {
  constructor(
    readonly kind: JtCargoErrorKind,
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'JtCargoError';
  }
}

function classify(code: string): JtCargoErrorKind {
  if (code === '145003010' || code === '145003030') return 'AUTH';
  if (code === '145003031' || code === '145003080' || code === '145003081') {
    return 'BUSINESS_AUTH';
  }
  if (code === '145003050' || code === '145003100' || code === '145003502') {
    return 'VALIDATION';
  }
  return 'UNKNOWN';
}

export class JtCargoClient {
  constructor(private readonly config: JtCargoConfig) {}

  get enabled(): boolean {
    return this.config.enabled;
  }

  async trace(billCodes: string[]): Promise<JtTraceItem[]> {
    const bizContent = JSON.stringify({ billCodes: billCodes.join(',') });
    const data = await this.post(
      '/webopenplatformapi/api/logistics/trace',
      bizContent,
      encodeForm(bizContent).toString(),
    );
    if (Array.isArray(data)) return data as JtTraceItem[];
    if (data && typeof data === 'object') return [data as JtTraceItem];
    return [];
  }

  async quote(input: JtAgingCostInput): Promise<JtAgingCostData> {
    if (
      !this.config.costEnabled ||
      !this.config.customerCode ||
      !this.config.passwordCipher
    ) {
      throw new JtCargoError(
        'BUSINESS_AUTH',
        '',
        'J&T cost credentials are not configured',
      );
    }
    const businessDigest = jtBusinessDigest(
      this.config.customerCode,
      this.config.passwordCipher,
      this.config.privateKey,
    );
    const payload = {
      ...input,
      customerCode: this.config.customerCode,
      digest: businessDigest,
    };
    const bizContent = JSON.stringify(payload);
    const data = await this.post(
      '/webopenplatformapi/api/agingCost/get',
      bizContent,
      encodeForm(bizContent).toString(),
    );
    return (data && typeof data === 'object' && !Array.isArray(data)
      ? data
      : {}) as JtAgingCostData;
  }

  /**
   * The carrier's destination address dictionary (province/city/area rows).
   * Used as the current service-area coverage list.
   */
  async addressDictionary(): Promise<JtAddressDictionaryRow[]> {
    if (!this.config.enabled || !this.config.customerCode) {
      throw new JtCargoError(
        'BUSINESS_AUTH',
        '',
        'J&T Cargo service-area credentials are not configured',
      );
    }
    const bizContent = JSON.stringify({ customerCode: this.config.customerCode });
    const data = await this.post(
      '/webopenplatformapi/api/order/getAddress',
      bizContent,
      encodeForm(bizContent).toString(),
    );
    return Array.isArray(data) ? (data as JtAddressDictionaryRow[]) : [];
  }

  private async post(
    endpoint: string,
    bizContent: string,
    body: string,
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      let response: Response;
      try {
        response = await fetch(`${this.config.baseUrl}${endpoint}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            apiAccount: this.config.apiAccount,
            digest: jtHeaderDigest(bizContent, this.config.privateKey),
            timestamp: String(Date.now()),
          },
          body,
          signal: controller.signal,
        });
      } catch (error) {
        throw new JtCargoError('TRANSPORT', '', String(error), true);
      }
      if (response.status >= 500) {
        throw new JtCargoError(
          'SERVER',
          String(response.status),
          'J&T server error',
          true,
        );
      }
      if (response.status === 429) {
        throw new JtCargoError(
          'SERVER',
          String(response.status),
          'J&T rate limited',
          true,
        );
      }
      // Read the body while the abort timer is still armed: a mid-body stall
      // aborts the stream, and an interruption/reset must be retryable so a
      // single bad hop does not 24h-fail the whole batch.
      let raw: string;
      try {
        raw = await response.text();
      } catch (error) {
        throw new JtCargoError('TRANSPORT', '', String(error), true);
      }
      let parsed: { code?: string | number; msg?: string; data?: unknown };
      try {
        parsed = JSON.parse(raw) as {
          code?: string | number;
          msg?: string;
          data?: unknown;
        };
      } catch {
        throw new JtCargoError('PARSE', '', 'J&T returned a non-JSON body');
      }
      const code = String(parsed.code ?? '');
      if (code !== '1') {
        throw new JtCargoError(
          classify(code),
          code,
          parsed.msg ?? 'J&T request failed',
        );
      }
      return parsed.data;
    } finally {
      clearTimeout(timer);
    }
  }
}
