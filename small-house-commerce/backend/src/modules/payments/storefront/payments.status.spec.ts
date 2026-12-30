import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  PAYMENT_CAPABILITY_COOKIE,
  PaymentCapabilityService,
} from '../payment-capability.service.js';
import { PaymentStatusController } from './payment-status.controller.js';

const SECRET = 'payment-status-controller-unit-test-secret';

function capability() {
  return new PaymentCapabilityService(new ConfigService({ jwt: { secret: SECRET } }));
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'order-1',
    orderNumber: 'PH100030',
    orderStatus: 'NEW',
    paymentStatus: 'ONLINE_PENDING',
    grandTotal: new Prisma.Decimal('199.00'),
    payments: [{ id: 'pay-1', status: 'ONLINE_PENDING', paidAt: null }],
    items: [{ skuId: 'sku-1', quantity: 2 }],
    sunrateAttempts: [
      {
        id: 'attempt-1',
        status: 'PENDING',
        env: 'test',
        currency: 'PHP',
        amount: new Prisma.Decimal('199.00'),
        lastResult: { metaConsent: true },
      },
    ],
    ...overrides,
  };
}

async function app(options: { order?: Record<string, unknown> | null } = {}) {
  const row = options.order === undefined ? order() : options.order;
  const prisma = {
    order: { findUnique: vi.fn(async () => row) },
  };
  const module = await Test.createTestingModule({
    controllers: [PaymentStatusController],
    providers: [
      { provide: PrismaService, useValue: prisma },
      { provide: PaymentCapabilityService, useValue: capability() },
    ],
  }).compile();
  const instance = module.createNestApplication();
  await instance.init();
  return { instance, prisma };
}

const cookieFor = (orderNumber: string, attemptId = 'attempt-1') =>
  `${PAYMENT_CAPABILITY_COOKIE}=${capability().issue(orderNumber, attemptId)}`;

describe('GET /payments/status', () => {
  it('answers with the payment state of the order the cookie names', async () => {
    const { instance } = await app();
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/status')
        .set('Cookie', cookieFor('PH100030'));

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        orderNumber: 'PH100030',
        paymentStatus: 'ONLINE_PENDING',
        attemptStatus: 'PENDING',
        env: 'test',
        amount: 199,
        currency: 'PHP',
      });
    } finally {
      await instance.close();
    }
  });

  it('never answers without a capability cookie', async () => {
    const { instance, prisma } = await app();
    try {
      const response = await request(instance.getHttpServer()).get('/payments/status');

      expect(response.status).toBe(404);
      expect(prisma.order.findUnique).not.toHaveBeenCalled();
    } finally {
      await instance.close();
    }
  });

  it('never answers for a tampered cookie', async () => {
    const { instance } = await app();
    try {
      const token = capability().issue('PH100030', 'attempt-1')!;
      const [body, signature] = token.split('.');
      const last = signature!.at(-1);
      const tampered = `${body}.${signature!.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`;
      const response = await request(instance.getHttpServer())
        .get('/payments/status')
        .set('Cookie', `${PAYMENT_CAPABILITY_COOKIE}=${tampered}`);

      expect(response.status).toBe(404);
    } finally {
      await instance.close();
    }
  });

  it('never answers for a cookie that names another order', async () => {
    const { instance } = await app();
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/status')
        .query({ orderNumber: 'PH100031' })
        .set('Cookie', cookieFor('PH100030'));

      expect(response.status).toBe(404);
    } finally {
      await instance.close();
    }
  });

  it('returns the QR image of a pending QR payment so the page can show it', async () => {
    const { instance } = await app({
      order: order({
        sunrateAttempts: [
          {
            id: 'attempt-1',
            status: 'PENDING',
            env: 'production',
            currency: 'PHP',
            amount: new Prisma.Decimal('199.00'),
            lastResult: {
              session: {
                qrImageUrl: 'https://qr.alipayplus.com/showQrImage?code=x',
                codeUrl: 'https://qr.alipayplus.com/code/x',
              },
            },
          },
        ],
      }),
    });
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/status')
        .set('Cookie', cookieFor('PH100030'));

      expect(response.status).toBe(200);
      expect(response.body.qrImageUrl).toBe('https://qr.alipayplus.com/showQrImage?code=x');
    } finally {
      await instance.close();
    }
  });

  it('never returns a QR image once the payment is paid', async () => {
    const { instance } = await app({
      order: order({
        paymentStatus: 'PAID',
        payments: [{ id: 'pay-1', status: 'PAID', paidAt: new Date('2026-11-20T08:00:00Z') }],
        sunrateAttempts: [
          {
            id: 'attempt-1',
            status: 'SUCCEEDED',
            env: 'production',
            currency: 'PHP',
            amount: new Prisma.Decimal('199.00'),
            lastResult: {
              session: { qrImageUrl: 'https://qr.alipayplus.com/showQrImage?code=x' },
            },
          },
        ],
      }),
    });
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/status')
        .set('Cookie', cookieFor('PH100030'));

      expect(response.status).toBe(200);
      expect(response.body.qrImageUrl).toBeUndefined();
    } finally {
      await instance.close();
    }
  });

  it('returns the GCash app link for a pending QR payment so the button opens the payment page', async () => {
    const code = '28166604009zT19C7O9UkzUJav1jApJv3kSN';
    const { instance } = await app({
      order: order({
        sunrateAttempts: [
          {
            id: 'attempt-1',
            status: 'PENDING',
            env: 'production',
            currency: 'PHP',
            amount: new Prisma.Decimal('199.00'),
            lastResult: {
              session: {
                qrImageUrl: `https://qr.alipayplus.com/showQrImage?code=${code}`,
                codeUrl: code,
              },
            },
          },
        ],
      }),
    });
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/status')
        .set('Cookie', cookieFor('PH100030'));

      expect(response.status).toBe(200);
      expect(response.body.gcashAppUrl).toBe(
        `https://payments.gcash.com/gcash-ac-cashier-intermediate-web/h5.html?acCodeValue=${code}&acFlag=true`,
      );
    } finally {
      await instance.close();
    }
  });

  it('never returns a GCash app link for a malformed code or a settled payment', async () => {
    const code = '28166604009zT19C7O9UkzUJav1jApJv3kSN';
    const pending = await app({
      order: order({
        sunrateAttempts: [
          {
            id: 'attempt-1',
            status: 'PENDING',
            env: 'production',
            currency: 'PHP',
            amount: new Prisma.Decimal('199.00'),
            lastResult: {
              session: {
                qrImageUrl: 'https://qr.alipayplus.com/showQrImage?code=x',
                codeUrl: 'https://qr.alipayplus.com/code/x',
              },
            },
          },
        ],
      }),
    });
    try {
      const response = await request(pending.instance.getHttpServer())
        .get('/payments/status')
        .set('Cookie', cookieFor('PH100030'));

      expect(response.status).toBe(200);
      expect(response.body.gcashAppUrl).toBeUndefined();
    } finally {
      await pending.instance.close();
    }

    const paid = await app({
      order: order({
        paymentStatus: 'PAID',
        payments: [{ id: 'pay-1', status: 'PAID', paidAt: new Date('2026-11-20T08:00:00Z') }],
        sunrateAttempts: [
          {
            id: 'attempt-1',
            status: 'SUCCEEDED',
            env: 'production',
            currency: 'PHP',
            amount: new Prisma.Decimal('199.00'),
            lastResult: {
              session: {
                qrImageUrl: `https://qr.alipayplus.com/showQrImage?code=${code}`,
                codeUrl: code,
              },
            },
          },
        ],
      }),
    });
    try {
      const response = await request(paid.instance.getHttpServer())
        .get('/payments/status')
        .set('Cookie', cookieFor('PH100030'));

      expect(response.status).toBe(200);
      expect(response.body.gcashAppUrl).toBeUndefined();
    } finally {
      await paid.instance.close();
    }
  });

  it('adds the purchase facts once the payment is verified as paid', async () => {
    const { instance } = await app({
      order: order({
        paymentStatus: 'PAID',
        payments: [{ id: 'pay-1', status: 'PAID', paidAt: new Date('2026-11-20T08:00:00Z') }],
        sunrateAttempts: [
          {
            id: 'attempt-1',
            status: 'SUCCEEDED',
            env: 'test',
            currency: 'PHP',
            amount: new Prisma.Decimal('199.00'),
            lastResult: { metaConsent: true },
          },
        ],
      }),
    });
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/status')
        .set('Cookie', cookieFor('PH100030'));

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        orderNumber: 'PH100030',
        paymentStatus: 'PAID',
        attemptStatus: 'SUCCEEDED',
        env: 'test',
        paidAt: '2026-11-20T08:00:00.000Z',
        amount: 199,
        currency: 'PHP',
        value: 199,
        items: [{ skuId: 'sku-1', quantity: 2 }],
        metaConsent: true,
      });
    } finally {
      await instance.close();
    }
  });

  it('reports a cancelled order as cancelled', async () => {
    const { instance } = await app({ order: order({ orderStatus: 'CANCELLED' }) });
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/status')
        .set('Cookie', cookieFor('PH100030'));

      expect(response.status).toBe(200);
      expect(response.body.paymentStatus).toBe('CANCELLED');
    } finally {
      await instance.close();
    }
  });

  it('never returns customer, address or gateway data', async () => {
    const { instance } = await app();
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/status')
        .set('Cookie', cookieFor('PH100030'));

      expect(Object.keys(response.body).sort()).toEqual([
        'amount',
        'attemptStatus',
        'currency',
        'env',
        'orderNumber',
        'paymentStatus',
      ]);
      expect(JSON.stringify(response.body)).not.toMatch(/customer|phone|address|province|signature/i);
    } finally {
      await instance.close();
    }
  });
});

const QR_URL = 'https://qr.alipayplus.com/showQrImage?code=x';

function qrOrder(overrides: Record<string, unknown> = {}) {
  return order({
    sunrateAttempts: [
      {
        id: 'attempt-1',
        status: 'PENDING',
        env: 'production',
        currency: 'PHP',
        amount: new Prisma.Decimal('199.00'),
        lastResult: { session: { qrImageUrl: QR_URL } },
      },
    ],
    ...overrides,
  });
}

describe('GET /payments/qr-image', () => {
  it('serves the QR image the gateway wraps in an HTML page', async () => {
    // Production evidence 2026-12-30: image_url answers with an HTML page
    // whose only content is <img src="data:image/jpeg;base64,...">, so an
    // <img> pointing at the gateway URL would show a broken image.
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const fetchMock = vi.fn(async () =>
      new Response(
        `<html><body><img src='data:image/jpeg;base64,${bytes.toString('base64')}'></body></html>`,
        { status: 200, headers: { 'content-type': 'text/html;charset=UTF-8' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { instance } = await app({ order: qrOrder() });
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/qr-image')
        .query({ orderNumber: 'PH100030' })
        .set('Cookie', cookieFor('PH100030'));

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toContain('image/jpeg');
      expect(response.body).toEqual(bytes);
      expect(fetchMock).toHaveBeenCalledWith(QR_URL, expect.anything());
    } finally {
      await instance.close();
      vi.unstubAllGlobals();
    }
  });

  it('serves a raw image response as-is', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(bytes, { status: 200, headers: { 'content-type': 'image/png' } })),
    );
    const { instance } = await app({ order: qrOrder() });
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/qr-image')
        .set('Cookie', cookieFor('PH100030'));

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toContain('image/png');
      expect(response.body).toEqual(bytes);
    } finally {
      await instance.close();
      vi.unstubAllGlobals();
    }
  });

  it('never fetches without a capability cookie', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { instance } = await app({ order: qrOrder() });
    try {
      const response = await request(instance.getHttpServer()).get('/payments/qr-image');
      expect(response.status).toBe(404);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      await instance.close();
      vi.unstubAllGlobals();
    }
  });

  it('never fetches a QR url outside the gateway host', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { instance } = await app({
      order: order({
        sunrateAttempts: [
          {
            id: 'attempt-1',
            status: 'PENDING',
            env: 'production',
            currency: 'PHP',
            amount: new Prisma.Decimal('199.00'),
            lastResult: { session: { qrImageUrl: 'https://evil.example.com/qr.png' } },
          },
        ],
      }),
    });
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/qr-image')
        .set('Cookie', cookieFor('PH100030'));
      expect(response.status).toBe(404);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      await instance.close();
      vi.unstubAllGlobals();
    }
  });

  it('never serves a QR image after the payment is paid', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { instance } = await app({
      order: qrOrder({
        paymentStatus: 'PAID',
        payments: [{ id: 'pay-1', status: 'PAID', paidAt: new Date('2026-11-20T08:00:00Z') }],
        sunrateAttempts: [
          {
            id: 'attempt-1',
            status: 'SUCCEEDED',
            env: 'production',
            currency: 'PHP',
            amount: new Prisma.Decimal('199.00'),
            lastResult: { session: { qrImageUrl: QR_URL } },
          },
        ],
      }),
    });
    try {
      const response = await request(instance.getHttpServer())
        .get('/payments/qr-image')
        .set('Cookie', cookieFor('PH100030'));
      expect(response.status).toBe(404);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      await instance.close();
      vi.unstubAllGlobals();
    }
  });
});
