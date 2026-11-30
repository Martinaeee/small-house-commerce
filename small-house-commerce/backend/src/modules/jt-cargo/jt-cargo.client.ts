import { jtHeaderDigest, encodeForm } from './jt-cargo.signing.js';
import type { JtCargoConfig } from './jt-cargo.config.js';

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
    const payload = { billCodes: billCodes.join(',') };
    const bizContent = JSON.stringify(payload);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      let response: Response;
      try {
        response = await fetch(
          `${this.config.baseUrl}/webopenplatformapi/api/logistics/trace`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              apiAccount: this.config.apiAccount,
              digest: jtHeaderDigest(bizContent, this.config.privateKey),
              timestamp: String(Date.now()),
            },
            body: encodeForm(bizContent).toString(),
            signal: controller.signal,
          },
        );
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
      let body: { code?: string | number; msg?: string; data?: unknown };
      try {
        body = JSON.parse(raw) as { code?: string | number; msg?: string; data?: unknown };
      } catch {
        throw new JtCargoError('PARSE', '', 'J&T returned a non-JSON body');
      }
      const code = String(body.code ?? '');
      if (code !== '1') {
        throw new JtCargoError(
          classify(code),
          code,
          body.msg ?? 'J&T request failed',
        );
      }
      const data = body.data;
      if (Array.isArray(data)) return data as JtTraceItem[];
      if (data && typeof data === 'object') return [data as JtTraceItem];
      return [];
    } finally {
      clearTimeout(timer);
    }
  }
}
