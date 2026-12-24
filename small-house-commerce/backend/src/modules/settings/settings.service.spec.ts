import { ConfigService } from '@nestjs/config';
import { afterAll, beforeEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SITE_SETTINGS_ID, SettingsService } from './settings.service.js';
import { updateSettingsSchema } from './dto/settings.dto.js';

const database = process.env.NEWSLETTER_TEST_DATABASE_URL;
if (database) {
  const url = new URL(database);
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.pathname !== '/small_house_variant_test'
  ) {
    throw new Error(
      'Settings tests require the dedicated local variant test database.',
    );
  }
}

describe('SettingsService public newsletter copy', () => {
  it('projects the four editable copy fields to the storefront payload', async () => {
    const row = {
      messengerUrl: '',
      supportEmail: 'support@luwag.ph',
      supportPhone: '',
      supportHours: 'Mon–Sat, 9am–6pm (PHT)',
      newsletterBandEnabled: true,
      newsletterPopupEnabled: false,
      newsletterPopupDelaySeconds: 5,
      newsletterOfferTitle: '',
      newsletterOfferBody: '',
      newsletterEyebrow: 'The LUWAG edit',
      newsletterFormTitle: 'Subscribe by email',
      newsletterEmailPlaceholder: 'Your email address',
      newsletterConsentText:
        'By subscribing, you agree to receive LUWAG offers and updates. Unsubscribe anytime.',
    };
    const prisma = {
      siteSetting: { findUnique: vi.fn().mockResolvedValue(row) },
      newsletterPromotion: { findFirst: vi.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;

    await expect(
      new SettingsService(
        prisma,
        new ConfigService({
          app: { isProduction: true },
          email: {
            apiKey: null,
            from: null,
            storefrontBaseUrl: null,
          },
        }),
      ).getPublic(),
    ).resolves.toMatchObject({
      supportPhone: row.supportPhone,
      newsletterEyebrow: row.newsletterEyebrow,
      newsletterFormTitle: row.newsletterFormTitle,
      newsletterEmailPlaceholder: row.newsletterEmailPlaceholder,
      newsletterConsentText: row.newsletterConsentText,
      backInStockEnabled: false,
    });
  });

  it('reports stock alerts enabled when production email delivery is complete', async () => {
    const row = {
      messengerUrl: '',
      supportEmail: 'support@luwag.ph',
      supportPhone: '',
      supportHours: 'Mon–Sat, 9am–6pm (PHT)',
      newsletterBandEnabled: true,
      newsletterPopupEnabled: false,
      newsletterPopupDelaySeconds: 5,
      newsletterOfferTitle: '',
      newsletterOfferBody: '',
      newsletterEyebrow: 'The LUWAG edit',
      newsletterFormTitle: 'Subscribe by email',
      newsletterEmailPlaceholder: 'Your email address',
      newsletterConsentText: 'Unsubscribe anytime.',
    };
    const prisma = {
      siteSetting: { findUnique: vi.fn().mockResolvedValue(row) },
      newsletterPromotion: { findFirst: vi.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;

    await expect(
      new SettingsService(
        prisma,
        new ConfigService({
          app: { isProduction: true },
          email: {
            apiKey: 're_test',
            from: 'support@luwag.ph',
            storefrontBaseUrl: 'https://luwag.ph',
          },
        }),
      ).getPublic(),
    ).resolves.toMatchObject({ backInStockEnabled: true });
  });
});

describe.skipIf(!database)('SettingsService newsletter surface', () => {
  let prisma: PrismaService;
  let settings: SettingsService;

  beforeAll(async () => {
    prisma = new PrismaService(
      new ConfigService({ database: { url: database } }),
    );
    await prisma.$connect();
    settings = new SettingsService(
      prisma,
      new ConfigService({ app: { isProduction: false } }),
    );
    await prisma.siteSetting.upsert({
      where: { id: SITE_SETTINGS_ID },
      create: { id: SITE_SETTINGS_ID },
      update: {},
    });
  });

  beforeEach(async () => {
    // Promotions are owned by the newsletter spec; this spec only touches the
    // settings singleton, so the two files never fight over the single-ACTIVE
    // promotion index.
    await prisma.siteSetting.update({
      where: { id: SITE_SETTINGS_ID },
      data: {
        supportPhone: '',
        newsletterOfferTitle: '',
        newsletterOfferBody: '',
        newsletterEyebrow: 'The LUWAG edit',
        newsletterFormTitle: 'Subscribe by email',
        newsletterEmailPlaceholder: 'Your email address',
        newsletterConsentText:
          'By subscribing, you agree to receive LUWAG offers and updates. Unsubscribe anytime.',
        newsletterPopupEnabled: false,
        newsletterPopupDelaySeconds: 5,
        newsletterBandEnabled: true,
        quickRecommendationProductIds: [],
      },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.siteSetting.update({
      where: { id: SITE_SETTINGS_ID },
      data: {
        supportPhone: '',
        newsletterOfferTitle: '',
        newsletterOfferBody: '',
        newsletterEyebrow: 'The LUWAG edit',
        newsletterFormTitle: 'Subscribe by email',
        newsletterEmailPlaceholder: 'Your email address',
        newsletterConsentText:
          'By subscribing, you agree to receive LUWAG offers and updates. Unsubscribe anytime.',
        newsletterPopupEnabled: false,
        newsletterPopupDelaySeconds: 5,
        newsletterBandEnabled: true,
        quickRecommendationProductIds: [],
      },
    });
    await prisma.$disconnect();
  });

  it('exposes the display fields on the public payload', async () => {
    await expect(settings.getPublic()).resolves.toMatchObject({
      supportPhone: '',
      newsletterBandEnabled: true,
      newsletterPopupEnabled: false,
      newsletterPopupDelaySeconds: 5,
      newsletterOfferTitle: '',
      newsletterOfferBody: '',
      newsletterEyebrow: 'The LUWAG edit',
      newsletterFormTitle: 'Subscribe by email',
      newsletterEmailPlaceholder: 'Your email address',
      newsletterConsentText:
        'By subscribing, you agree to receive LUWAG offers and updates. Unsubscribe anytime.',
      backInStockEnabled: true,
    });
  });

  it('persists the display fields through update', async () => {
    await settings.update(
      updateSettingsSchema.parse({
        messengerUrl: '',
        supportEmail: 'support@luwag.ph',
        supportPhone: '+63 917 123 4567',
        supportHours: 'Mon–Sat, 9am–6pm (PHT)',
        newsletterBandEnabled: false,
        newsletterPopupEnabled: true,
        newsletterPopupDelaySeconds: 8,
        newsletterOfferTitle: 'Subscribe and save',
        newsletterOfferBody: 'Enjoy a welcome discount.',
        newsletterEyebrow: 'Furniture notes',
        newsletterFormTitle: 'Join the list',
        newsletterEmailPlaceholder: 'name@example.com',
        newsletterConsentText: 'Occasional emails. Unsubscribe anytime.',
      }),
    );

    await expect(settings.getPublic()).resolves.toMatchObject({
      supportPhone: '+63 917 123 4567',
      newsletterBandEnabled: false,
      newsletterPopupEnabled: true,
      newsletterPopupDelaySeconds: 8,
      newsletterOfferTitle: 'Subscribe and save',
      newsletterOfferBody: 'Enjoy a welcome discount.',
      newsletterEyebrow: 'Furniture notes',
      newsletterFormTitle: 'Join the list',
      newsletterEmailPlaceholder: 'name@example.com',
      newsletterConsentText: 'Occasional emails. Unsubscribe anytime.',
    });
  });
});

describe('SettingsService quick recommendation pool', () => {
  const ids = [
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
  ];

  function settingsWith(prisma: PrismaService) {
    return new SettingsService(
      prisma,
      new ConfigService({ app: { isProduction: false } }),
    );
  }

  it('projects the ordered product id pool on the public payload', async () => {
    const row = {
      messengerUrl: '',
      supportEmail: 'support@luwag.ph',
      supportPhone: '',
      supportHours: 'Mon–Sat, 9am–6pm (PHT)',
      newsletterBandEnabled: true,
      newsletterPopupEnabled: false,
      newsletterPopupDelaySeconds: 5,
      newsletterOfferTitle: '',
      newsletterOfferBody: '',
      newsletterEyebrow: 'The LUWAG edit',
      newsletterFormTitle: 'Subscribe by email',
      newsletterEmailPlaceholder: 'Your email address',
      newsletterConsentText: 'Unsubscribe anytime.',
      hideSellingPoints: false,
      quickRecommendationProductIds: ids,
    };
    const prisma = {
      siteSetting: { findUnique: vi.fn().mockResolvedValue(row) },
      newsletterPromotion: { findFirst: vi.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;

    await expect(settingsWith(prisma).getPublic()).resolves.toMatchObject({
      quickRecommendationProductIds: ids,
    });
  });

  it('rejects ids that are missing or not ACTIVE without saving', async () => {
    const prisma = {
      product: {
        findMany: vi.fn().mockResolvedValue([{ id: ids[0] }]),
      },
      siteSetting: {
        upsert: vi.fn(),
      },
    } as unknown as PrismaService;

    await expect(
      settingsWith(prisma).update({
        messengerUrl: '',
        quickRecommendationProductIds: ids,
      } as never),
    ).rejects.toThrow('快速推荐商品');
    expect(prisma.siteSetting.upsert).not.toHaveBeenCalled();
  });

  it('persists a validated ordered pool and clears it when saved empty', async () => {
    const findMany = vi.fn().mockResolvedValue([{ id: ids[1] }, { id: ids[0] }]);
    const prisma = {
      product: {
        findMany,
      },
      siteSetting: {
        upsert: vi.fn().mockResolvedValue({}),
        findUnique: vi.fn().mockResolvedValue({
          quickRecommendationProductIds: [...ids].reverse(),
        }),
      },
    } as unknown as PrismaService;

    await settingsWith(prisma).update({
      messengerUrl: '',
      quickRecommendationProductIds: ids,
    } as never);
    expect(prisma.product.findMany).toHaveBeenCalledWith({
      where: { id: { in: ids }, status: 'ACTIVE' },
      select: { id: true },
    });
    expect(prisma.siteSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          quickRecommendationProductIds: ids,
        }),
      }),
    );

    findMany.mockClear();
    await settingsWith(prisma).update({
      messengerUrl: '',
      quickRecommendationProductIds: [],
    } as never);
    expect(findMany).not.toHaveBeenCalled();
    expect(prisma.siteSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ quickRecommendationProductIds: [] }),
      }),
    );
  });
});
