import { parseEnv, type Env } from './env.validation.js';

export function hasCompleteR2(env: Env): boolean {
  return Boolean(
    env.R2_ACCOUNT_ID &&
      env.R2_ACCESS_KEY_ID &&
      env.R2_SECRET_ACCESS_KEY &&
      env.R2_BUCKET &&
      env.R2_PUBLIC_BASE_URL,
  );
}

export function hasCompleteCos(env: Env): boolean {
  return Boolean(
    env.COS_SECRET_ID &&
      env.COS_SECRET_KEY &&
      env.COS_BUCKET &&
      env.COS_REGION,
  );
}

export function uploadStorageIsDurable(env: Env): boolean {
  return (
    hasCompleteR2(env) ||
    hasCompleteCos(env) ||
    env.UPLOAD_STORAGE_DURABLE === 'true' ||
    env.NODE_ENV !== 'production'
  );
}

/**
 * Namespaced configuration tree projected from a validated environment.
 *
 *   config.get('database.url')
 *   config.get('app.port')
 *
 * Exposed separately from {@link configuration} so tests can project a
 * synthetic environment without touching process.env.
 */
export function projectConfiguration(env: Env) {
  const tree = {
    app: {
      nodeEnv: env.NODE_ENV,
      port: env.PORT,
      host: env.HOST,
      isProduction: env.NODE_ENV === 'production',
    },
    database: { url: env.DATABASE_URL },
    jwt: {
      secret: env.JWT_SECRET,
      accessTtl: env.JWT_ACCESS_TTL,
      refreshTtl: env.JWT_REFRESH_TTL,
    },
    orders: {
      receiptDenyNumbers: (env.ORDER_RECEIPT_DENY_NUMBERS ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
    },
    marketing: { touchTtlDays: env.MARKETING_TOUCH_TTL_DAYS },
    homepagePreviewSecret: env.HOMEPAGE_PREVIEW_SECRET ?? '',
    r2: {
      accountId: env.R2_ACCOUNT_ID ?? null,
      accessKeyId: env.R2_ACCESS_KEY_ID ?? null,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY ?? null,
      bucket: env.R2_BUCKET ?? null,
      publicBaseUrl: env.R2_PUBLIC_BASE_URL ?? null,
    },
    // Tencent COS. The public base defaults to the bucket's default domain;
    // a CDN domain can replace it later without touching code.
    cos: {
      secretId: env.COS_SECRET_ID ?? null,
      secretKey: env.COS_SECRET_KEY ?? null,
      bucket: env.COS_BUCKET ?? null,
      region: env.COS_REGION ?? null,
      publicBaseUrl:
        env.COS_PUBLIC_BASE_URL ??
        (env.COS_BUCKET && env.COS_REGION
          ? `https://${env.COS_BUCKET}.cos.${env.COS_REGION}.myqcloud.com`
          : null),
    },
    // Local-disk image upload target (order workbench: default when R2 is unset).
    upload: {
      dir: env.UPLOAD_DIR ?? null,
      durable: uploadStorageIsDurable(env),
      ffmpegPath: env.UPLOAD_FFMPEG_PATH ?? 'ffmpeg',
      videoTranscode: env.UPLOAD_VIDEO_TRANSCODE !== 'false',
      videoTranscodeTimeoutMs: env.UPLOAD_VIDEO_TRANSCODE_TIMEOUT_MS
        ? Number(env.UPLOAD_VIDEO_TRANSCODE_TIMEOUT_MS)
        : 90_000,
    },
    email: {
      apiKey: env.EMAIL_API_KEY ?? null,
      from: env.EMAIL_FROM ?? null,
      replyTo: env.EMAIL_REPLY_TO ?? null,
      storefrontBaseUrl: env.STOREFRONT_BASE_URL ?? null,
    },
    codWeeklyReport: {
      to: env.COD_WEEKLY_REPORT_TO ?? null,
    },
    meta: {
      pixelId: env.META_PIXEL_ID ?? null,
      accessToken: env.META_CAPI_ACCESS_TOKEN ?? null,
      testEventCode: env.META_CAPI_TEST_EVENT_CODE ?? null,
      apiVersion: env.META_CAPI_API_VERSION ?? 'v23.0',
    },
    jtCargo: {
      traceEnabled: env.JT_CARGO_TRACE_ENABLED ?? 'false',
      baseUrl: env.JT_CARGO_BASE_URL ?? 'https://openapi.jtcargo.com.ph',
      apiAccount: env.JT_CARGO_API_ACCOUNT ?? '',
      privateKey: env.JT_CARGO_PRIVATE_KEY ?? '',
      createEnabled: env.JT_CARGO_CREATE_ENABLED ?? 'false',
      costEnabled: env.JT_CARGO_COST_ENABLED ?? 'false',
      customerCode: env.JT_CARGO_CUSTOMER_CODE ?? '',
      passwordCipher: env.JT_CARGO_PASSWORD_CIPHER ?? '',
      freightVatRate: env.JT_CARGO_FREIGHT_VAT_RATE ?? '',
      codFeeRate: env.JT_CARGO_COD_FEE_RATE ?? '',
      codFeeVatRate: env.JT_CARGO_COD_FEE_VAT_RATE ?? '',
      contractRates: env.JT_CARGO_CONTRACT_RATES_B64 ?? '',
      expressRates: env.JT_EXPRESS_RATES_B64 ?? '',
    },
    jtExpress: {
      enabled: env.JT_EXPRESS_ENABLED ?? 'false',
      baseUrl: env.JT_EXPRESS_BASE_URL ?? 'https://jtapi.jtexpress.ph',
      eccompanyid: env.JT_EXPRESS_ECCOMPANYID ?? '',
      customerid: env.JT_EXPRESS_CUSTOMERID ?? '',
      key: env.JT_EXPRESS_KEY ?? '',
    },
    qianyi: {
      enabled: env.QIANYI_ENABLED ?? 'false',
      baseUrl: env.QIANYI_BASE_URL ?? 'https://www.qianyierp.com',
      appId: env.QIANYI_APP_ID ?? '',
      appSecret: env.QIANYI_APP_SECRET ?? '',
      shop: env.QIANYI_SHOP ?? '',
      warehouseId: env.QIANYI_WAREHOUSE_ID ?? 0,
      warehouse: env.QIANYI_WAREHOUSE ?? '',
      localWarehouseId: env.QIANYI_LOCAL_WAREHOUSE_ID ?? null,
      logistics: env.QIANYI_LOGISTICS ?? '',
      prepaidVerified: env.QIANYI_PREPAID_VERIFIED ?? 'false',
      trackingProvider: env.QIANYI_TRACKING_PROVIDER ?? 'NONE',
      inboundEnabled: env.QIANYI_INBOUND_ENABLED ?? 'true',
    },
    sunrate: {
      enabled: env.SUNRATE_ENABLED ?? 'false',
      env: env.SUNRATE_ENV ?? '',
      baseUrl: env.SUNRATE_BASE_URL ?? '',
      merchantId: env.SUNRATE_MERCHANT_ID ?? '',
      signKey: env.SUNRATE_SIGN_KEY ?? '',
    },
    payments: { publicBaseUrl: env.PAYMENTS_PUBLIC_BASE_URL ?? '' },
  };

  return tree;
}

/**
 * ConfigModule loader. Runs parseEnv during bootstrap: an invalid environment
 * stops the app before it accepts traffic.
 */
export function configuration() {
  return projectConfiguration(parseEnv());
}

export type AppConfiguration = ReturnType<typeof configuration>;
