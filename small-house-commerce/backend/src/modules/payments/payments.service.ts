import { HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Prisma, type SunratePaymentAttempt } from '../../generated/prisma/client.js';
import {
  SunrateClient,
  SunrateGatewayError,
  isOfficialSunratePayUrl,
  isOfficialSunrateQrImageUrl,
} from './sunrate.client.js';
import { readSunrateConfig } from './sunrate.config.js';

/** What the shopper needs to pay: the card session, the wallet url or the QR image. */
export interface GatewaySession {
  attemptId: string;
  channel: string;
  env: string;
  paySession?: string;
  payUrl?: string;
  qrImageUrl?: string;
}

const asObject = (value: Prisma.JsonValue | null | undefined): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** The session a previous initiation stored on the attempt, if any. */
export const readStoredSession = (
  lastResult: Prisma.JsonValue | null | undefined,
): { paySession?: string; payUrl?: string; qrImageUrl?: string; codeUrl?: string } | null => {
  const session = asObject(lastResult).session;
  if (!session || typeof session !== 'object' || Array.isArray(session)) return null;
  const record = session as Record<string, unknown>;
  const stringOf = (key: string): string | undefined =>
    typeof record[key] === 'string' && (record[key] as string).length > 0
      ? (record[key] as string)
      : undefined;
  const paySession = stringOf('paySession');
  const payUrl = stringOf('payUrl');
  const qrImageUrl = stringOf('qrImageUrl');
  const codeUrl = stringOf('codeUrl');
  if (!paySession && !payUrl && !qrImageUrl) return null;
  return {
    ...(paySession ? { paySession } : {}),
    ...(payUrl ? { payUrl } : {}),
    ...(qrImageUrl ? { qrImageUrl } : {}),
    ...(codeUrl ? { codeUrl } : {}),
  };
};

/**
 * The reason is logged without any payload from the gateway: an id, a state
 * and the failure kind are enough to reconcile, and nothing sensitive ever
 * reaches the log.
 */
const errorReason = (error: unknown): string => {
  if (error instanceof SunrateGatewayError) return `gateway_${error.respCode || 'unknown'}`;
  if (error instanceof Error) return error.name || 'error';
  return 'unknown';
};

/** The device class the gateway's risk check expects; never invented. */
const osTypeOf = (
  userAgent: string | null | undefined,
): 'IOS' | 'ANDROID' | 'WINDOWS' | 'MAC' | 'OTHER' => {
  const ua = String(userAgent ?? '').toLowerCase();
  if (/iphone|ipad|ipod|ios/.test(ua)) return 'IOS';
  if (/android/.test(ua)) return 'ANDROID';
  if (/macintosh|mac os x|macos/.test(ua)) return 'MAC';
  if (/windows/.test(ua)) return 'WINDOWS';
  return 'OTHER';
};

/**
 * In-app browsers (Facebook, Messenger, Instagram, TikTok, ...) on Android
 * load pages in a WebView that cannot hand a `gcash://` deep link to the
 * installed app. GCash's H5 page then falls back to the Play Store even when
 * the app is installed, so those sessions get a QR code on our own page.
 */
const IN_APP_BROWSER_PATTERN =
  /fban|fbav|fbios|fb_iab|instagram|messenger|micromessenger|line\/|tiktok|bytedancewebview|musical_ly|twitter|snapchat|linkedinapp|;\s*wv\)|gsa\//i;

export const isInAppBrowser = (userAgent: string | null | undefined): boolean =>
  IN_APP_BROWSER_PATTERN.test(String(userAgent ?? ''));

/**
 * SUNRATE validates tradeFrom against osType: H5 is a mobile browser and WEB
 * is a PC browser (production rejects H5 with a desktop osType). Mobile
 * in-app browsers use QRCODE instead, because H5 cannot open the wallet app
 * from inside their WebView.
 */
const tradeFromOf = (
  osType: ReturnType<typeof osTypeOf>,
  userAgent: string | null | undefined,
): 'H5' | 'WEB' | 'QRCODE' => {
  if (osType !== 'IOS' && osType !== 'ANDROID') return 'WEB';
  return isInAppBrowser(userAgent) ? 'QRCODE' : 'H5';
};

/**
 * Drives the SUNRATE payment session for an order (design 2026-11-20).
 *
 * The attempt row is the handle: it carries the merchant order number, the
 * environment and the amount snapshot, and it is the row the gateway
 * notification and every query are matched against. The session itself is
 * started outside the database transaction, because a gateway call must never
 * hold a transaction open.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly client: SunrateClient,
  ) {}

  /**
   * Opens the payment session for an order that has an attempt but no
   * session yet. Returns the stored session when one exists, so a repeated
   * checkout never asks the gateway for a second one.
   */
  async initiateGatewaySession(
    orderNumber: string,
    options: { userIp?: string | null; userAgent?: string | null } = {},
  ): Promise<GatewaySession> {
    const attempt = await this.readAttempt(orderNumber);
    if (!attempt) throw new NotFoundException('This order has no payment attempt');

    const handle = { attemptId: attempt.id, channel: attempt.channel, env: attempt.env };
    const stored = readStoredSession(attempt.lastResult);
    if (attempt.status === 'PENDING' && stored) {
      return {
        ...handle,
        ...(stored.paySession ? { paySession: stored.paySession } : {}),
        ...(stored.payUrl ? { payUrl: stored.payUrl } : {}),
        ...(stored.qrImageUrl ? { qrImageUrl: stored.qrImageUrl } : {}),
      };
    }
    if (attempt.status === 'UNKNOWN') {
      // The gateway may or may not have accepted the request. Opening a
      // second session for the same order number could be paid twice, so the
      // attempt stays untouched until reconciliation decides what happened.
      throw new HttpException('GATEWAY_INITIATION_FAILED', 502);
    }
    if (attempt.status !== 'CREATING') {
      // The payment is already settled; there is nothing left to open.
      return handle;
    }

    const cfg = readSunrateConfig(this.config);
    if (!cfg) throw new HttpException('GATEWAY_INITIATION_FAILED', 502);

    const frontURL = `${cfg.publicBaseUrl}/payment-return/${encodeURIComponent(orderNumber)}`;
    const backURL = `${cfg.publicBaseUrl}/api/v1/payments/sunrate/notify`;
    const amount = attempt.amount.toFixed(2);

    let session: { paySession?: string; payUrl?: string; qrImageUrl?: string; codeUrl?: string };
    const osType = osTypeOf(options.userAgent);
    try {
      session =
        attempt.channel === 'card'
          ? await this.client.createCardCashier({
              orderNum: attempt.merchantOrderNum,
              amount,
              currency: attempt.currency,
              detailInfo: Buffer.from(
                JSON.stringify([{ goods_name: 'LUWAG order', quantity: '1' }]),
              ).toString('base64'),
              userIP: options.userIp || '127.0.0.1',
              userID: attempt.orderId,
              osType,
              frontURL,
              backURL,
            })
          : await this.client.createWalletOrder({
              orderNum: attempt.merchantOrderNum,
              amount,
              currency: attempt.currency,
              paymentMethod: attempt.channel as 'gcash' | 'bpi',
              frontURL,
              backURL,
              tradeFrom: tradeFromOf(osType, options.userAgent),
              userIP: options.userIp || '127.0.0.1',
              userID: attempt.orderId,
              osType,
            });
    } catch (error) {
      throw await this.failInitiation(attempt, orderNumber, error);
    }

    if (session.payUrl && !isOfficialSunratePayUrl(session.payUrl)) {
      // A pay url on a host we do not trust is never shown to a shopper.
      throw await this.failInitiation(attempt, orderNumber, new Error('pay_url_not_allowed'));
    }
    if (session.qrImageUrl && !isOfficialSunrateQrImageUrl(session.qrImageUrl)) {
      // The QR image is shown on our own page; only the gateway's official
      // QR host is allowed.
      throw await this.failInitiation(attempt, orderNumber, new Error('qr_image_url_not_allowed'));
    }

    await this.prisma.sunratePaymentAttempt.update({
      where: { id: attempt.id },
      data: {
        status: 'PENDING',
        // The checkout facts (consent flag, click ids) must survive the
        // gateway summary: the Purchase event still needs them once the
        // payment is verified.
        lastResult: {
          ...asObject(attempt.lastResult),
          session: { ...session, initiatedAt: new Date().toISOString() },
        },
      },
    });

    return {
      ...handle,
      ...(session.paySession ? { paySession: session.paySession } : {}),
      ...(session.payUrl ? { payUrl: session.payUrl } : {}),
      ...(session.qrImageUrl ? { qrImageUrl: session.qrImageUrl } : {}),
    };
  }

  /**
   * Reads the attempt under a row lock. A second initiation must not read a
   * half-written session.
   */
  private async readAttempt(orderNumber: string): Promise<SunratePaymentAttempt | null> {
    return this.prisma.$transaction(async (tx) => {
      const attempt = await tx.sunratePaymentAttempt.findFirst({
        where: { order: { orderNumber } },
        orderBy: { createdAt: 'desc' },
      });
      if (!attempt) return null;
      await tx.$queryRaw`SELECT id FROM sunrate_payment_attempts WHERE id = ${attempt.id} FOR UPDATE`;
      return attempt;
    });
  }

  /**
   * Records a failed initiation. A gateway that answered with a rejection
   * is definitive — no session exists. A timeout, a dropped connection or a
   * 5xx leaves the outcome unknown, so the attempt waits for reconciliation.
   */
  private async failInitiation(
    attempt: SunratePaymentAttempt,
    orderNumber: string,
    error: unknown,
  ): Promise<HttpException> {
    const status =
      error instanceof SunrateGatewayError && error.httpStatus !== undefined && error.httpStatus >= 500
        ? 'UNKNOWN'
        : error instanceof SunrateGatewayError
          ? 'FAILED'
          : 'UNKNOWN';
    const reason = errorReason(error);
    await this.prisma.sunratePaymentAttempt.update({
      where: { id: attempt.id },
      data: {
        status,
        // The merchant order number is never swapped: the gateway may have
        // accepted the request, and reconciliation looks the payment up by
        // this number.
        lastResult: { ...asObject(attempt.lastResult), gatewayError: reason },
      },
    });
    this.logger.error(
      JSON.stringify({
        event: 'sunrate.initiation.failed',
        orderNumber,
        attemptId: attempt.id,
        channel: attempt.channel,
        status,
        reason,
      }),
    );
    return new HttpException('GATEWAY_INITIATION_FAILED', 502);
  }
}
