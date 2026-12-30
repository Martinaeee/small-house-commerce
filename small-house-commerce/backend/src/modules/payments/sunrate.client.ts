import {
  SUNRATE_TEST_API,
  SUNRATE_PRODUCTION_API,
  type SunrateConfig,
} from './sunrate.config.js';
import { signFields } from './sunrate.signature.js';
import { manilaTransTime } from './sunrate.merchant-order-num.js';

/**
 * Client for the SUNRATE v5 Online Payment APIs
 * (docs.acq.sunrate.com/v5). All amounts travel as decimal strings; the
 * signing key never enters a request body — only the computed `signature`.
 * `fetch` is injectable so tests stay offline.
 */
export class SunrateGatewayError extends Error {
  constructor(
    readonly respCode: string,
    readonly respMsg: string,
    /** The HTTP status of the answer, when there was one. */
    readonly httpStatus?: number,
  ) {
    super(`SUNRATE gateway rejected the request: ${respCode} ${respMsg}`);
    this.name = 'SunrateGatewayError';
  }
}

export interface CardCashierInput {
  orderNum: string;
  amount: string;
  currency: string;
  detailInfo: string;
  userIP: string;
  userID: string;
  /** IOS | ANDROID | WINDOWS — createcashier rejects a request without it. */
  osType: string;
  frontURL: string;
  backURL: string;
}

export interface WalletOrderInput {
  orderNum: string;
  amount: string;
  currency: string;
  paymentMethod: 'gcash' | 'bpi';
  frontURL: string;
  backURL: string;
  /**
   * H5 = mobile browser, WEB = PC browser, QRCODE = show a QR on our own
   * page (SUNRATE v5 tradeFrom). QRCODE is used when the shopper is inside
   * an in-app browser, where the H5 page cannot open the GCash app.
   */
  tradeFrom: 'H5' | 'WEB' | 'QRCODE';
  /** The shopper's address, as the gateway's risk check wants it. */
  userIP: string;
  /** The order id, so the gateway can group a shopper's attempts. */
  userID: string;
  /** IOS | ANDROID | WINDOWS | MAC | OTHER — never invented by the gateway. */
  osType: string;
}

export interface OrderQueryInput {
  orderNum: string;
  paymentMethod: string;
  transTime: string;
}

export interface QueryResult {
  respCode: string;
  respMsg: string;
  transId?: string;
  paymentBrand?: string;
  raw: Record<string, string>;
}

const REQUEST_TIMEOUT_MS = 15_000;

/**
 * The gateway answers with free-form JSON. Only a non-empty string field is
 * usable, so anything else counts as "the gateway did not return it".
 */
const stringField = (payload: unknown, key: string): string | undefined => {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
};

export class SunrateClient {
  constructor(
    private readonly config: SunrateConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get enabled(): boolean {
    return this.config.enabled;
  }

  async createCardCashier(input: CardCashierInput): Promise<{ paySession: string }> {
    const body = this.signedRequest({
      paymentMethod: 'card',
      consumerArea: 'WW',
      orderNum: input.orderNum,
      orderAmount: input.amount,
      orderCurrency: input.currency,
      frontURL: input.frontURL,
      backURL: input.backURL,
      goodsInfo: 'LUWAG order',
      detailInfo: input.detailInfo,
      userIP: input.userIP,
      userID: input.userID,
      osType: input.osType,
    });
    const result = await this.post('/api/v5/createcashier', body);
    const paySession = stringField(result.parameter, 'paySession');
    if (!paySession) throw new SunrateGatewayError('EMPTY', 'createcashier returned no paySession');
    return { paySession };
  }

  async createWalletOrder(input: WalletOrderInput): Promise<{
    payUrl?: string;
    qrImageUrl?: string;
    codeUrl?: string;
  }> {
    const body = this.signedRequest({
      paymentMethod: input.paymentMethod,
      consumerArea: 'PH',
      // The gateway rejects a wallet order without these (sandbox,
      // 2026-11-21: "tradeFrom is required", then detailInfo, osType,
      // userIP and userID in turn). Production also validates that
      // tradeFrom matches osType: H5 with a mobile OS, WEB with a desktop.
      tradeFrom: input.tradeFrom,
      orderNum: input.orderNum,
      orderAmount: input.amount,
      orderCurrency: input.currency,
      frontURL: input.frontURL,
      backURL: input.backURL,
      goodsInfo: 'LUWAG order',
      detailInfo: Buffer.from(
        JSON.stringify([
          { goods_id: '1', goods_name: 'LUWAG order', quantity: '1', price: input.amount },
        ]),
      ).toString('base64'),
      osType: input.osType,
      userIP: input.userIP,
      userID: input.userID,
    });
    const result = await this.post('/api/v5/createorder', body);
    if (input.tradeFrom === 'QRCODE') {
      // Production probe 2026-12-30: QRCODE answers with code_url and
      // image_url (Alipay+ QR image) and no payUrl.
      const qrImageUrl = stringField(result.parameter, 'image_url');
      if (!qrImageUrl) throw new SunrateGatewayError('EMPTY', 'createorder returned no qr image');
      const codeUrl = stringField(result.parameter, 'code_url');
      return { qrImageUrl, ...(codeUrl ? { codeUrl } : {}) };
    }
    const payUrl = stringField(result.parameter, 'payUrl');
    if (!payUrl) throw new SunrateGatewayError('EMPTY', 'createorder returned no payUrl');
    return { payUrl };
  }

  async queryOrder(input: OrderQueryInput): Promise<QueryResult> {
    const body = this.signedRequest({
      paymentMethod: input.paymentMethod,
      orderNum: input.orderNum,
      merID: this.config.merchantId,
      transTime: input.transTime,
    });
    // order_query reports a legitimate non-paid state with its own codes
    // (04 processing, 01 not paid, U7 unknown). It is a query, not a payment
    // command, so the caller gets the gateway's answer instead of an error.
    const { payload: result } = await this.send('/api/v5/order_query', body);
    return {
      respCode: String(result.respCode ?? ''),
      respMsg: String(result.respMsg ?? ''),
      transId: result.transID ? String(result.transID) : undefined,
      paymentBrand: result.paymentBrand ? String(result.paymentBrand) : undefined,
      raw: result as unknown as Record<string, string>,
    };
  }

  /** Fields every payment request carries; the query path adds its own. */
  private signedRequest(fields: Record<string, string>): Record<string, string> {
    const base: Record<string, string> = {
      merID: this.config.merchantId,
      transTime: manilaTransTime(),
      merReserve: '',
      signType: 'SHA256',
      ...fields,
    };
    return { ...base, signature: signFields(base, this.config.signKey) };
  }

  private async send(
    path: string,
    body: Record<string, string>,
  ): Promise<{ status: number; payload: Record<string, unknown> }> {
    const response = await this.fetchImpl(`${this.config.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: response.status, payload };
  }

  private async post(
    path: string,
    body: Record<string, string>,
  ): Promise<Record<string, unknown>> {
    const { status, payload } = await this.send(path, body);
    const respCode = String(payload.respCode ?? '');
    if (respCode !== '00') {
      throw new SunrateGatewayError(
        respCode || `HTTP ${status}`,
        String(payload.respMsg ?? ''),
        status,
      );
    }
    return payload;
  }
}

export const isOfficialSunrateQrImageUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'qr.alipayplus.com';
  } catch {
    return false;
  }
};

const GCASH_INTERMEDIATE_URL = 'https://payments.gcash.com/gcash-ac-cashier-intermediate-web/h5.html';
const GCASH_CODE_PATTERN = /^[A-Za-z0-9]{10,64}$/;

/**
 * The GCash intermediate page that Sunrate returns as payUrl for mobile H5
 * orders. It is also GCash's Universal Link / App Link target (checked
 * 2026-12-30: payments.gcash.com apple-app-site-association covers
 * /gcash-ac-cashier-intermediate-web/h* and assetlinks.json handles every
 * payments.gcash.com URL), so a user tap opens the GCash app, whose WebView
 * decodes the code into the order's payment page.
 *
 * A QRCODE order answers with code_url instead of payUrl; production probes
 * show code_url is the same AC code value (the Alipay+ cashier accepts it as
 * codeValue), so the QR payment page can offer a tap-to-open link for the
 * same order without asking Sunrate for a second order.
 */
export const buildGcashAppUrl = (codeUrl: string | undefined): string | undefined => {
  if (!codeUrl || !GCASH_CODE_PATTERN.test(codeUrl)) return undefined;
  return `${GCASH_INTERMEDIATE_URL}?acCodeValue=${encodeURIComponent(codeUrl)}&acFlag=true`;
};

export const isOfficialSunratePayUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === 'https:') &&
      (parsed.hostname === new URL(SUNRATE_TEST_API).hostname ||
        parsed.hostname === new URL(SUNRATE_PRODUCTION_API).hostname ||
        // Wallet redirects may land on channel domains; the allow-list grows
        // only after sandbox evidence per the design's §11 rule. The official
        // wallet example answers with a cashier on the acquirer's own test
        // domain (test.xunhuiacq.com), so that family is trusted too.
        parsed.hostname.endsWith('.sunrate.com') ||
        parsed.hostname.endsWith('.xunhuiacq.com') ||
        // Sandbox evidence 2026-11-21: the test gateway answers a GCash
        // wallet order with the Alipay simulation wallet on psp.ac.alipay.com
        // and a BPI order with the Alipay+ authorization page on
        // g.alipayplus.com.
        parsed.hostname === 'psp.ac.alipay.com' ||
        parsed.hostname === 'g.alipayplus.com' ||
        // Production evidence 2026-12-29: createorder for GCash answers with
        // the Alipay+ cashier on open-sea.alipayplus.com on desktop and with
        // GCash's own intermediate page on payments.gcash.com on mobile H5.
        parsed.hostname === 'open-sea.alipayplus.com' ||
        parsed.hostname === 'payments.gcash.com')
    );
  } catch {
    return false;
  }
};
