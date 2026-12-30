import { Controller, Get, Header, NotFoundException, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { readCookie } from '../../marketing/marketing-touch-cookies.js';
import {
  PAYMENT_CAPABILITY_COOKIE,
  PaymentCapabilityService,
} from '../payment-capability.service.js';
import { readStoredSession } from '../payments.service.js';
import { buildGcashAppUrl, isOfficialSunrateQrImageUrl } from '../sunrate.client.js';

/**
 * What the payment return page needs to know. It never carries customer or
 * address data, and it never carries the raw gateway answer.
 */
export interface PaymentStatusResponse {
  orderNumber: string;
  /** The order's payment status, or CANCELLED when the order was cancelled. */
  paymentStatus: string;
  attemptStatus: string | null;
  /**
   * The gateway environment the attempt belongs to. The card checkout needs
   * it to mount the right SDK; it is never guessed on the client.
   */
  env: string | null;
  /**
   * The gateway's QR image while a QR payment is pending. The payment page
   * shows it instead of redirecting to the wallet's H5 page.
   */
  qrImageUrl?: string;
  /**
   * The GCash intermediate page for the same pending QR order. A user tap on
   * it follows GCash's Universal Link / App Link into the GCash app, whose
   * WebView decodes the code into the order's payment page.
   */
  gcashAppUrl?: string;
  paidAt?: string;
  amount: number;
  currency: string;
  /** Present once the payment is verified as paid: the Purchase payload. */
  value?: number;
  items?: { skuId: string; quantity: number }[];
  metaConsent?: boolean;
}

const asObject = (value: Prisma.JsonValue | null | undefined): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const QR_FETCH_TIMEOUT_MS = 10_000;
const QR_CACHE_TTL_MS = 5 * 60_000;

/** The gateway's data URL claims image/jpeg; trust the bytes instead. */
const sniffImageType = (bytes: Buffer): string => {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  return 'application/octet-stream';
};

/**
 * Reads the QR image behind the gateway's image_url. Production evidence
 * 2026-12-30: showQrImage answers with an HTML page whose only content is
 * `<img src="data:image/jpeg;base64,...">`, so an <img> pointing at the
 * gateway URL directly would show a broken image.
 */
export const readQrImage = async (
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ contentType: string; bytes: Buffer } | null> => {
  const response = await fetchImpl(url, {
    headers: { accept: 'image/*,*/*;q=0.8' },
    signal: AbortSignal.timeout(QR_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) return null;
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (contentType.startsWith('image/')) {
    const bytes = Buffer.from(await response.arrayBuffer());
    return { contentType, bytes };
  }
  const html = await response.text();
  const match = html.match(/src=['"]data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=]+)['"]/);
  if (!match) return null;
  const bytes = Buffer.from(match[1]!, 'base64');
  return { contentType: sniffImageType(bytes), bytes };
};

/**
 * The payment state of one order, read through a capability cookie.
 *
 * The cookie names the order, so an order number in the URL is never enough
 * on its own. Every failure answers the same 404: a missing cookie, a forged
 * one, a cookie for another order and an order that does not exist must not
 * be distinguishable from each other.
 */
@Controller('payments')
export class PaymentStatusController {
  private readonly qrCache = new Map<
    string,
    { contentType: string; bytes: Buffer; expiresAt: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly capability: PaymentCapabilityService,
  ) {}

  @Get('status')
  @Header('Cache-Control', 'no-store')
  async status(
    @Req() request: Request,
    @Query('orderNumber') orderNumber?: string,
  ): Promise<PaymentStatusResponse> {
    const token = readCookie(request.headers.cookie, PAYMENT_CAPABILITY_COOKIE);
    const claimed = this.capability.read(token);
    if (!claimed) throw new NotFoundException();
    if (orderNumber && orderNumber.trim().toUpperCase() !== claimed.orderNumber) {
      throw new NotFoundException();
    }

    const order = await this.prisma.order.findUnique({
      where: { orderNumber: claimed.orderNumber },
      include: {
        payments: { orderBy: { createdAt: 'desc' }, take: 1 },
        items: { select: { skuId: true, quantity: true } },
        sunrateAttempts: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (!order) throw new NotFoundException();

    const attempt = order.sunrateAttempts[0] ?? null;
    const payment = order.payments[0] ?? null;
    const cancelled = order.orderStatus === 'CANCELLED';
    const amount = Number(order.grandTotal);

    const body: PaymentStatusResponse = {
      orderNumber: order.orderNumber,
      paymentStatus: cancelled ? 'CANCELLED' : order.paymentStatus,
      attemptStatus: attempt?.status ?? null,
      env: attempt?.env ?? null,
      amount,
      currency: attempt?.currency ?? 'PHP',
      ...(payment?.paidAt ? { paidAt: payment.paidAt.toISOString() } : {}),
    };

    if (!cancelled && order.paymentStatus !== 'PAID' && attempt?.status === 'PENDING') {
      const stored = readStoredSession(attempt.lastResult);
      if (stored?.qrImageUrl) body.qrImageUrl = stored.qrImageUrl;
      const gcashAppUrl = buildGcashAppUrl(stored?.codeUrl);
      if (gcashAppUrl) body.gcashAppUrl = gcashAppUrl;
    }

    if (!cancelled && order.paymentStatus === 'PAID') {
      body.value = amount;
      body.items = order.items.map((item) => ({ skuId: item.skuId, quantity: item.quantity }));
      body.metaConsent = asObject(attempt?.lastResult).metaConsent === true;
    }
    return body;
  }

  /**
   * Serves the QR image of a pending QR payment. The capability cookie names
   * the order; the gateway's image page is fetched server-side, cached for a
   * few minutes and returned as an image the payment page can display.
   */
  @Get('qr-image')
  async qrImage(
    @Req() request: Request,
    @Res() response: Response,
    @Query('orderNumber') orderNumber?: string,
  ): Promise<void> {
    const token = readCookie(request.headers.cookie, PAYMENT_CAPABILITY_COOKIE);
    const claimed = this.capability.read(token);
    if (!claimed) throw new NotFoundException();
    if (orderNumber && orderNumber.trim().toUpperCase() !== claimed.orderNumber) {
      throw new NotFoundException();
    }

    const order = await this.prisma.order.findUnique({
      where: { orderNumber: claimed.orderNumber },
      include: { sunrateAttempts: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    if (!order) throw new NotFoundException();
    const attempt = order.sunrateAttempts[0] ?? null;
    if (
      order.orderStatus === 'CANCELLED' ||
      order.paymentStatus === 'PAID' ||
      attempt?.status !== 'PENDING'
    ) {
      throw new NotFoundException();
    }
    const stored = readStoredSession(attempt.lastResult);
    if (!stored?.qrImageUrl || !isOfficialSunrateQrImageUrl(stored.qrImageUrl)) {
      throw new NotFoundException();
    }

    let image = this.qrCache.get(stored.qrImageUrl);
    if (!image || image.expiresAt <= Date.now()) {
      let fetched: Awaited<ReturnType<typeof readQrImage>>;
      try {
        fetched = await readQrImage(stored.qrImageUrl);
      } catch {
        fetched = null;
      }
      if (!fetched) throw new NotFoundException();
      image = { ...fetched, expiresAt: Date.now() + QR_CACHE_TTL_MS };
      this.qrCache.set(stored.qrImageUrl, image);
    }

    response.setHeader('Content-Type', image.contentType);
    response.setHeader('Cache-Control', 'private, max-age=300');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(image.bytes);
  }
}
