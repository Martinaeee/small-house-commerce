import { timingSafeEqual } from 'node:crypto';
import {
  encodeForm,
  jtBusinessDigest,
  jtHeaderDigest,
} from './jt-cargo.signing.js';
import type { JtCargoConfig } from './jt-cargo.config.js';

export type JtCargoErrorKind =
  | 'TRANSPORT'
  | 'AUTH'
  | 'BUSINESS_AUTH'
  | 'BUSINESS'
  | 'VALIDATION'
  | 'SERVER'
  | 'PARSE'
  | 'UNKNOWN';

export interface JtTraceDetail {
  scanTime?: string;
  scanCode?: string;
  scanType?: string;
  scanTypeCode?: string | number;
  scanTypeName?: string;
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
  estimateTime?: string;
  estimateSumFreight?: string | number | null;
  estimateCustomerCost?: string | number | null;
  estimateInsuranceCost?: string | number | null;
  [key: string]: unknown;
}

export interface JtCargoParty {
  name: string;
  company?: string;
  postCode?: string;
  mailBox?: string;
  mobile: string;
  phone: string;
  countryCode: string;
  prov: string;
  city: string;
  area: string;
  town?: string;
  address: string;
  areaCode?: string;
}

export interface JtCargoOrderItem {
  itemType?: string;
  itemName?: string;
  chineseName?: string;
  englishName?: string;
  number?: number;
  itemValue?: string;
  priceCurrency?: string;
  desc?: string;
  itemUrl?: string;
}

export interface JtCargoCreateOrderInput {
  network?: string;
  txlogisticId: string;
  billCode?: string;
  expressType: string;
  orderType: string | number;
  serviceType: string;
  deliveryType: string;
  payType?: string;
  sender: JtCargoParty;
  receiver: JtCargoParty;
  goodsType: string;
  length?: number;
  width?: number;
  height?: number;
  weight: string | number;
  totalQuantity?: number;
  offerFee?: string | number;
  remark?: string;
  items?: JtCargoOrderItem[];
  operateType: number;
  signReceipt?: number;
  waybillNo?: string;
  priceCurrency?: string;
  itemsValue?: string | number;
}

export interface JtCargoCreateOrderResult {
  billCode: string | null;
  txlogisticId: string | null;
  createOrderTime: string | null;
  sortingCode: string | null;
}

export interface JtCargoCancelOrderInput {
  billCode: string;
  txlogisticId: string;
  reason: string;
  orderType?: string;
}

export interface JtCargoCancelOrderResult {
  billCode: string | null;
  txlogisticId: string | null;
}

export interface JtCargoQueryOrderInput {
  command: 1 | 2 | 3 | 4;
  serialNumber?: string[];
  startDate?: string;
  endDate?: string;
  status?: string;
  current?: number;
  size?: number;
}

export type JtCargoOrderRow = Record<string, unknown>;

export interface JtCargoLooseOrderInput {
  salesmanCode?: string;
  digest?: string;
  billCode?: string;
  txlogisticId: string;
  expressType: string;
  orderType: string | number;
  serviceType: string;
  deliveryType: string;
  payType?: string;
  sender: JtCargoParty;
  receiver: JtCargoParty;
  sendStartTime?: string;
  sendEndTime?: string;
  createOrderTime?: string;
  goodsType: string;
  length?: number;
  width?: number;
  height?: number;
  weight?: string | number;
  totalQuantity?: number;
  itemsValue?: string | number;
  priceCurrency?: string;
  offerFee?: string | number;
  remark?: string;
  items?: JtCargoOrderItem[];
}

export interface JtCargoLooseOrderResult {
  txlogisticId: string | null;
  orderId: string | null;
  createOrderTime: string | null;
}

export interface JtCargoBatchBillCodeInput {
  num: number;
  code?: string;
  codeType?: '01' | '02';
  digest?: string;
}

export interface JtCargoTraceSubscriptionItem {
  traceNode: string;
  waybillCode: string;
}

export interface JtCargoNetworkInfoInput {
  province: string;
  city: string;
  area: string;
  details: string;
}

export interface JtCargoRealNameInput {
  name: string;
  sex?: string;
  typeOfId: string;
  numberOfId: string;
  mobileNumber: string;
  phone: string;
  province?: string;
  city?: string;
  county?: string;
  address?: string;
  codeOfWeixin?: string;
  typeOfUser?: string;
  collectMethod?: string;
  addressType?: string;
}

function textOrNull(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function firstBillCode(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const code = textOrNull(entry);
      if (code) return code;
    }
    return null;
  }
  return textOrNull(value);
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
  if (code === '145002001' || code === '145003101') return 'BUSINESS';
  if (code === '145003201' || code === '145003202') return 'BUSINESS';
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

  get createEnabled(): boolean {
    return this.config.createEnabled;
  }

  verifyCallback(
    headers: { apiAccount?: string; digest?: string; timestamp?: string },
    bizContent: string,
  ): boolean {
    if (
      !this.config.apiAccount ||
      !this.config.privateKey ||
      !bizContent ||
      !headers.apiAccount ||
      !headers.digest ||
      !headers.timestamp
    ) {
      return false;
    }
    if (headers.apiAccount !== this.config.apiAccount) return false;
    const expected = jtHeaderDigest(bizContent, this.config.privateKey);
    const actualBuffer = Buffer.from(headers.digest, 'utf8');
    const expectedBuffer = Buffer.from(expected, 'utf8');
    return (
      actualBuffer.length === expectedBuffer.length &&
      timingSafeEqual(actualBuffer, expectedBuffer)
    );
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

  async createOrder(
    input: JtCargoCreateOrderInput,
  ): Promise<JtCargoCreateOrderResult> {
    const payload = { ...input, ...this.orderCredentials() };
    const bizContent = JSON.stringify(payload);
    const data = await this.post(
      '/webopenplatformapi/api/order/addOrder',
      bizContent,
      encodeForm(bizContent).toString(),
    );
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new JtCargoError('PARSE', '', 'J&T Cargo returned an empty order');
    }
    const record = data as Record<string, unknown>;
    return {
      billCode: firstBillCode(record.billCode),
      txlogisticId:
        textOrNull(record.txlogisticId) ?? input.txlogisticId ?? null,
      createOrderTime: textOrNull(record.createOrderTime),
      sortingCode: textOrNull(record.sortingCode),
    };
  }

  async createOrderWithWaybill(
    input: JtCargoCreateOrderInput & { billCode: string },
  ): Promise<JtCargoCreateOrderResult> {
    if (!input.billCode?.trim()) {
      throw new JtCargoError('VALIDATION', '', 'billCode is required');
    }
    return this.createOrder(input);
  }

  async createLooseOrder(
    input: JtCargoLooseOrderInput,
  ): Promise<JtCargoLooseOrderResult> {
    if (!this.config.createEnabled) {
      throw new JtCargoError(
        'BUSINESS_AUTH',
        '',
        'J&T Cargo order creation is not enabled',
      );
    }
    this.requireAccount();
    const data = await this.postBiz(
      '/webopenplatformapi/api/order/addLooseOrder',
      input,
    );
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new JtCargoError('PARSE', '', 'J&T Cargo returned an empty order');
    }
    const record = data as Record<string, unknown>;
    return {
      txlogisticId:
        textOrNull(record.txlogisticId) ?? input.txlogisticId ?? null,
      orderId: textOrNull(record.orderId),
      createOrderTime: textOrNull(record.createOrderTime),
    };
  }

  async printOrder(billCode: string): Promise<{
    billCode: string | null;
    label: string | null;
    pdfBase64?: string;
  }> {
    const payload = { billCode, ...this.customerCredentials() };
    const bizContent = JSON.stringify(payload);
    const { bytes, contentType } = await this.send(
      '/webopenplatformapi/api/order/printOrder',
      bizContent,
      encodeForm(bizContent).toString(),
    );
    const buffer = Buffer.from(bytes);
    if (
      contentType.toLowerCase().includes('application/pdf') ||
      buffer.subarray(0, 5).toString('utf8') === '%PDF-'
    ) {
      return {
        billCode,
        label: null,
        pdfBase64: buffer.toString('base64'),
      };
    }
    const data = this.parseEnvelope(buffer.toString('utf8'));
    const record =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};
    return {
      billCode: textOrNull(record.billCode) ?? textOrNull(billCode),
      label: textOrNull(record.label),
    };
  }

  async freightTime(input: JtAgingCostInput): Promise<JtAgingCostData> {
    return this.agingCost(input);
  }

  async getDispatchCode(input: {
    sender: JtCargoParty;
    receiver: JtCargoParty;
  }): Promise<{ code: string | null }> {
    const payload = { ...input, ...this.customerCredentials() };
    const data = await this.postBiz(
      '/webopenplatformapi/api/order/getDispatchCode',
      payload,
    );
    const record =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};
    return { code: textOrNull(record.code) };
  }

  async getAddressDictionary(): Promise<JtCargoOrderRow[]> {
    const data = await this.postBiz(
      '/webopenplatformapi/api/order/getAddress',
      this.customerCredentials(),
    );
    return this.rows(data);
  }

  async getBatchBillCode(input: JtCargoBatchBillCodeInput): Promise<string[]> {
    if (!Number.isInteger(input.num) || input.num < 1 || input.num > 10) {
      throw new JtCargoError(
        'VALIDATION',
        '',
        'num must be an integer between 1 and 10',
      );
    }
    if (!this.config.createEnabled) {
      throw new JtCargoError(
        'BUSINESS_AUTH',
        '',
        'J&T Cargo order creation is not enabled',
      );
    }
    const credentials = this.customerCredentials();
    const code = input.code?.trim() || credentials.customerCode;
    const digest =
      input.digest ??
      jtBusinessDigest(
        code,
        this.config.passwordCipher,
        this.config.privateKey,
      );
    const data = await this.postBiz('/webopenplatformapi/api/billCode/getBatchBillCode', {
      code,
      codeType: input.codeType ?? '01',
      num: input.num,
      digest,
    });
    const record =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};
    return Array.isArray(record.billCodes)
      ? record.billCodes
          .map((entry) => textOrNull(entry))
          .filter((entry): entry is string => entry !== null)
      : [];
  }

  async checkCustomerPassword(): Promise<boolean> {
    await this.postBiz(
      '/webopenplatformapi/api/vip/checkCusPwd',
      this.customerCredentials(),
    );
    return true;
  }

  async getBalance(): Promise<number | null> {
    const data = await this.postBiz(
      '/webopenplatformapi/api/ess/balance',
      this.customerCredentials(),
    );
    const value =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>).balance
        : data;
    const balance = Number(value);
    return Number.isFinite(balance) ? balance : null;
  }

  async subscribeTrace(input: {
    id?: string;
    list: JtCargoTraceSubscriptionItem[];
  }): Promise<JtCargoOrderRow[]> {
    this.requireAccount();
    const payload = {
      id: input.id?.trim() || this.config.apiAccount,
      list: input.list,
    };
    const data = await this.postBiz(
      '/webopenplatformapi/api/trace/subscribe',
      payload,
    );
    const record =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : null;
    if (record && Array.isArray(record.list)) return this.rows(record.list);
    return this.rows(data);
  }

  async getLocation(countryCode = 'PH'): Promise<JtCargoOrderRow[]> {
    this.requireAccount();
    const data = await this.postBiz(
      '/webopenplatformapi/api/location/getLocation',
      { countryCode },
    );
    return this.rows(data);
  }

  async checkCoverage(input: {
    province: string;
    city: string;
    area: string;
  }): Promise<boolean> {
    this.requireAccount();
    const data = await this.postBiz('/webopenplatformapi/api/online/cover', {
      prov: input.province,
      city: input.city,
      area: input.area,
    });
    const rows = this.rows(data);
    if (rows.length === 0) return false;
    return rows.some((row) => {
      const value = row.success;
      return value === true || String(value).toLowerCase() === 'true';
    });
  }

  async queryPca(type?: '2' | '3' | '4'): Promise<JtCargoOrderRow[]> {
    this.requireAccount();
    const data = await this.postBiz(
      '/webopenplatformapi/api/online/pca',
      type ? { type } : {},
    );
    return this.rows(data);
  }

  async getNetworkInfo(
    input: JtCargoNetworkInfoInput,
  ): Promise<Record<string, unknown>> {
    this.requireAccount();
    const data = await this.postBiz(
      '/webopenplatformapi/api/network/getInfo',
      input,
    );
    return data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  }

  async getThreeSegmentCode(input: {
    sender: JtCargoParty;
    receiver: JtCargoParty;
  }): Promise<{
    lastCenterName: string | null;
    sortingCode: string | null;
  }> {
    this.requireAccount();
    const data = await this.postBiz(
      '/webopenplatformapi/api/threeCode/getThreeSegmentCode',
      input,
    );
    const record =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};
    return {
      lastCenterName: textOrNull(record.lastCenterName),
      sortingCode: textOrNull(record.sortingCode),
    };
  }

  async getFreightCost(input: {
    sender: JtCargoParty;
    receiver: JtCargoParty;
    length?: number;
    width?: number;
    height?: number;
    weight: string | number;
  }): Promise<{ totalPrice: number | null }> {
    const payload = { ...input, ...this.customerCredentials() };
    const data = await this.postBiz(
      '/webopenplatformapi/api/spmComCost/getComCost',
      payload,
    );
    const record =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};
    const price = Number(record.totalPrice);
    return { totalPrice: Number.isFinite(price) ? price : null };
  }

  async submitRealName(input: JtCargoRealNameInput): Promise<boolean> {
    this.requireAccount();
    await this.postBiz('/webopenplatformapi/api/realName/saveOrUpdate', input);
    return true;
  }

  async cancelOrder(
    input: JtCargoCancelOrderInput,
  ): Promise<JtCargoCancelOrderResult> {
    const payload = {
      ...input,
      orderType: input.orderType ?? '2',
      ...this.orderCredentials(),
    };
    const bizContent = JSON.stringify(payload);
    const data = await this.post(
      '/webopenplatformapi/api/order/cancelOrder',
      bizContent,
      encodeForm(bizContent).toString(),
    );
    const record =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};
    return {
      billCode: firstBillCode(record.billCode) ?? input.billCode ?? null,
      txlogisticId:
        textOrNull(record.txlogisticId) ?? input.txlogisticId ?? null,
    };
  }

  async queryOrder(
    input: JtCargoQueryOrderInput,
  ): Promise<JtCargoOrderRow[]> {
    const payload = { ...input, ...this.orderCredentials() };
    const bizContent = JSON.stringify(payload);
    const data = await this.post(
      '/webopenplatformapi/api/order/getOrders',
      bizContent,
      encodeForm(bizContent).toString(),
    );
    if (Array.isArray(data)) {
      return data.filter(
        (row): row is JtCargoOrderRow =>
          Boolean(row) && typeof row === 'object' && !Array.isArray(row),
      );
    }
    if (data && typeof data === 'object') {
      return [data as JtCargoOrderRow];
    }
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
    return this.agingCost(input);
  }

  private async agingCost(input: JtAgingCostInput): Promise<JtAgingCostData> {
    const payload = { ...input, ...this.customerCredentials() };
    const data = await this.postBiz(
      '/webopenplatformapi/api/agingCost/get',
      payload,
    );
    return (data && typeof data === 'object' && !Array.isArray(data)
      ? data
      : {}) as JtAgingCostData;
  }

  private requireAccount(): void {
    if (!this.config.apiAccount || !this.config.privateKey) {
      throw new JtCargoError(
        'BUSINESS_AUTH',
        '',
        'J&T Cargo API credentials are not configured',
      );
    }
  }

  private customerCredentials(): {
    customerCode: string;
    digest: string;
  } {
    this.requireAccount();
    if (!this.config.customerCode || !this.config.passwordCipher) {
      throw new JtCargoError(
        'BUSINESS_AUTH',
        '',
        'J&T Cargo customer credentials are not configured',
      );
    }
    return {
      customerCode: this.config.customerCode,
      digest: jtBusinessDigest(
        this.config.customerCode,
        this.config.passwordCipher,
        this.config.privateKey,
      ),
    };
  }

  private orderCredentials(): {
    customerCode: string;
    digest: string;
  } {
    if (!this.config.createEnabled) {
      throw new JtCargoError(
        'BUSINESS_AUTH',
        '',
        'J&T Cargo order credentials are not configured',
      );
    }
    return this.customerCredentials();
  }

  private rows(data: unknown): JtCargoOrderRow[] {
    if (Array.isArray(data)) {
      return data.filter(
        (row): row is JtCargoOrderRow =>
          Boolean(row) && typeof row === 'object' && !Array.isArray(row),
      );
    }
    if (data && typeof data === 'object') {
      return [data as JtCargoOrderRow];
    }
    return [];
  }

  private postBiz(endpoint: string, payload: unknown): Promise<unknown> {
    const bizContent = JSON.stringify(payload);
    return this.post(
      endpoint,
      bizContent,
      encodeForm(bizContent).toString(),
    );
  }

  private async send(
    endpoint: string,
    bizContent: string,
    body: string,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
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
      let buffer: ArrayBuffer;
      try {
        buffer = await response.arrayBuffer();
      } catch (error) {
        throw new JtCargoError('TRANSPORT', '', String(error), true);
      }
      return {
        bytes: new Uint8Array(buffer),
        contentType: response.headers.get('content-type') ?? '',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private parseEnvelope(raw: string): unknown {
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
  }

  private async post(
    endpoint: string,
    bizContent: string,
    body: string,
  ): Promise<unknown> {
    const { bytes } = await this.send(endpoint, bizContent, body);
    return this.parseEnvelope(Buffer.from(bytes).toString('utf8'));
  }
}
