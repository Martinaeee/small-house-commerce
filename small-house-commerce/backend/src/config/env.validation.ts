import { z } from 'zod';

const blankAsUndefined = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const EMAIL_ADDRESS = z.string().email();

/**
 * The sender `From` value, which is forwarded to Resend verbatim.
 *
 * Resend takes either a bare address or the RFC 5322 display form
 * ("LUWAG <no-reply@luwag.shop>"). Validating as a bare email rejects the
 * display form and stops the process at boot, so both shapes are accepted
 * while the address itself is still checked.
 */
const emailFrom = z.string().superRefine((value, ctx) => {
  if (/[\r\n]/.test(value)) {
    ctx.addIssue({
      code: 'custom',
      message: 'EMAIL_FROM must not contain line breaks',
    });
    return;
  }

  const display = /^([^<>]+?)\s*<([^<>]+)>$/.exec(value.trim());
  if (display && display[1].trim() === '') {
    ctx.addIssue({
      code: 'custom',
      message: 'EMAIL_FROM display name is empty',
    });
    return;
  }

  const address = display ? display[2].trim() : value.trim();
  if (!EMAIL_ADDRESS.safeParse(address).success) {
    ctx.addIssue({
      code: 'custom',
      message:
        'EMAIL_FROM must be an email address or "Display Name <address>"',
    });
  }
});

/**
 * Every environment variable the application reads.
 *
 * Validated once at boot so a missing or malformed value stops the process
 * immediately, instead of surfacing later as an `undefined` during a request.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  PORT: z.coerce.number().int().positive().max(65535).default(3000),

  // Bind address. Containers must stay on 0.0.0.0 (default); local dev
  // sets 127.0.0.1 so the API is not reachable from the LAN.
  HOST: z.string().min(1).default('0.0.0.0'),

  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine(
      (value) => value.startsWith('postgresql://') || value.startsWith('postgres://'),
      'DATABASE_URL must be a postgresql:// connection string',
    ),

  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters'),

  // Durations in the vercel/ms format used by @nestjs/jwt, e.g. "1h", "7d".
  JWT_ACCESS_TTL: z.string().min(1).default('1h'),
  JWT_REFRESH_TTL: z.string().min(1).default('7d'),

  // First-party attribution touch lifetime. 7 days keeps the previous default.
  MARKETING_TOUCH_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  /**
   * Comma-separated order numbers that must never receive a success-page
   * receipt (operator QA orders). Empty by default.
   */
  ORDER_RECEIPT_DENY_NUMBERS: z.preprocess(blankAsUndefined, z.string().max(2000).optional()),

  // Optional signed homepage draft-preview tokens. Empty/unset disables preview;
  // an enabled HMAC secret must resist offline guessing if a token is observed.
  HOMEPAGE_PREVIEW_SECRET: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .min(32, 'HOMEPAGE_PREVIEW_SECRET must be at least 32 characters')
      .optional(),
  ),

  // Cloudflare R2 direct image uploads. All optional: the app boots and the
  // URL-paste flow works without them; only presigning returns 503.
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET: z.string().optional(),
  R2_PUBLIC_BASE_URL: z.string().url().optional(),
  // Tencent COS (S3-compatible, official SDK). All optional: unset keeps
  // uploads on local disk. COS_PUBLIC_BASE_URL defaults to the bucket's
  // default domain when omitted.
  COS_SECRET_ID: z.string().optional(),
  COS_SECRET_KEY: z.string().optional(),
  COS_BUCKET: z.string().optional(),
  COS_REGION: z.string().optional(),
  COS_PUBLIC_BASE_URL: z.string().url().optional(),
  // Local-disk image upload (default when R2 is not configured). Files land
  // here and are served by the backend itself at /uploads/*.
  UPLOAD_DIR: z.string().optional(),
  // Production-local brand assets are publishable only when this path is a
  // persistent mounted volume. R2 is considered durable automatically.
  UPLOAD_STORAGE_DURABLE: z.enum(['true', 'false']).optional(),

  // Video upload re-encode: ffmpeg binary path (bare 'ffmpeg' uses PATH),
  // on/off switch and the per-file wall-clock budget.
  UPLOAD_FFMPEG_PATH: z.string().optional(),
  UPLOAD_VIDEO_TRANSCODE: z.enum(['true', 'false']).optional(),
  UPLOAD_VIDEO_TRANSCODE_TIMEOUT_MS: z.coerce.number().int().positive().optional(),

  // On-demand storefront revalidation. Both must be set for the best-effort
  // bridge to run; unset either and admin writes simply fall back to ISR.
  REVALIDATE_URL: z.string().url().optional(),
  REVALIDATE_SECRET: z.string().optional(),

  // Optional email delivery. Unset uses the log gateway; when a provider key
  // is supplied, both a validated sender and the public unsubscribe-link base
  // URL are required for Resend.
  EMAIL_API_KEY: z.preprocess(
    blankAsUndefined,
    z.string().min(1).optional(),
  ),
  EMAIL_FROM: z.preprocess(
    blankAsUndefined,
    emailFrom.optional(),
  ),
  // Replies to an automated email go here instead of to the no-reply sender.
  EMAIL_REPLY_TO: z.preprocess(
    blankAsUndefined,
    EMAIL_ADDRESS.optional(),
  ),
  // Recipient of the Monday 09:00 Asia/Manila COD reconciliation report.
  // Blank keeps the scheduler idle.
  COD_WEEKLY_REPORT_TO: z.preprocess(
    blankAsUndefined,
    EMAIL_ADDRESS.optional(),
  ),
  STOREFRONT_BASE_URL: z.preprocess(
    blankAsUndefined,
    z.string().url().optional(),
  ),
  // Meta advertising measurement. The Pixel id is the dataset id; a blank
  // access token simply keeps the server-side Conversions API switched off
  // (the browser Pixel is independent and consent-gated).
  META_PIXEL_ID: z.preprocess(
    blankAsUndefined,
    z.string().regex(/^\d{10,20}$/, 'META_PIXEL_ID must be a numeric dataset id').optional(),
  ),
  META_CAPI_ACCESS_TOKEN: z.preprocess(
    blankAsUndefined,
    z.string().min(20).optional(),
  ),
  // Optional: routes test traffic to Events Manager's Test Events stream.
  META_CAPI_TEST_EVENT_CODE: z.preprocess(
    blankAsUndefined,
    z.string().min(4).max(40).optional(),
  ),
  META_CAPI_API_VERSION: z.preprocess(
    blankAsUndefined,
    z.string().regex(/^v\d+\.\d+$/, 'META_CAPI_API_VERSION must look like v23.0').optional(),
  ),
  // Qianyi ERP. Every value is optional so an unconfigured deployment boots
  // unchanged; the superRefine below refuses a half-configured switch-on.
  QIANYI_ENABLED: z.preprocess(blankAsUndefined, z.enum(['true', 'false', '1']).optional()),
  QIANYI_BASE_URL: z.preprocess(blankAsUndefined, z.string().url().optional()),
  QIANYI_APP_ID: z.preprocess(blankAsUndefined, z.string().min(8).optional()),
  QIANYI_APP_SECRET: z.preprocess(blankAsUndefined, z.string().min(20).optional()),
  QIANYI_SHOP: z.preprocess(blankAsUndefined, z.string().min(1).max(100).optional()),
  QIANYI_WAREHOUSE_ID: z.preprocess(
    blankAsUndefined,
    z.coerce.number().int().positive().optional(),
  ),
  QIANYI_WAREHOUSE: z.preprocess(blankAsUndefined, z.string().min(1).max(100).optional()),
  // Optional: the local Warehouse row that books Qianyi's shipments. Unset
  // falls back to the existing "first active warehouse" rule.
  QIANYI_LOCAL_WAREHOUSE_ID: z.preprocess(
    blankAsUndefined,
    z.string().uuid('QIANYI_LOCAL_WAREHOUSE_ID must be a uuid').optional(),
  ),
  QIANYI_LOGISTICS: z.preprocess(blankAsUndefined, z.string().min(1).max(100).optional()),
  // Whether Qianyi's prepaid payment enum for online (SUNRATE) orders has
  // been confirmed with Qianyi. Off until it has.
  QIANYI_PREPAID_VERIFIED: z.preprocess(
    blankAsUndefined,
    z.enum(['true', 'false', '1']).optional(),
  ),
  // SUNRATE acquiring integration (design 2026-11-20). The base URL is only
  // ever one of the two official hosts; sunrate.config.ts binds it to the env.
  SUNRATE_ENABLED: z.preprocess(blankAsUndefined, z.enum(['true', 'false', '1']).optional()),
  SUNRATE_ENV: z.preprocess(blankAsUndefined, z.enum(['test', 'production']).optional()),
  SUNRATE_BASE_URL: z
    .preprocess(
      blankAsUndefined,
      z
        .string()
        .url()
        .refine(
          (value) =>
            value === 'https://test-api.xunhuiacq.com' || value === 'https://api.acq.sunrate.com',
          { message: 'SUNRATE_BASE_URL must be an official SUNRATE API host' },
        )
        .optional(),
    ),
  SUNRATE_MERCHANT_ID: z.preprocess(blankAsUndefined, z.string().min(4).max(64).optional()),
  SUNRATE_SIGN_KEY: z.preprocess(blankAsUndefined, z.string().min(16).max(128).optional()),
  // Public site origin for gateway frontURL / backURL construction.
  PAYMENTS_PUBLIC_BASE_URL: z.preprocess(blankAsUndefined, z.string().url().optional()),
  // J&T Cargo tracing. Credentials are optional so an unconfigured deployment
  // boots unchanged; the superRefine below refuses a half-configured switch-on.
  JT_CARGO_TRACE_ENABLED: z.preprocess(
    blankAsUndefined,
    z.enum(['true', 'false', '1']).optional(),
  ),
  JT_CARGO_BASE_URL: z
    .preprocess(
      blankAsUndefined,
      z.string().url().refine(
        (value) =>
          value === 'https://openapi.jtcargo.com.ph' ||
          value === 'https://demoopenapi.jtcargo.com.ph',
        { message: 'JT_CARGO_BASE_URL must be an official J&T Cargo host' },
      ).optional(),
    ),
  JT_CARGO_API_ACCOUNT: z.preprocess(
    blankAsUndefined,
    z.string().min(8).max(64).optional(),
  ),
  JT_CARGO_PRIVATE_KEY: z.preprocess(
    blankAsUndefined,
    z.string().min(16).max(4096).optional(),
  ),
  // J&T Cargo order creation/cancellation. Separate from tracing and cost so
  // a deployment can never start creating real waybills by accident.
  JT_CARGO_CREATE_ENABLED: z.preprocess(
    blankAsUndefined,
    z.enum(['true', 'false', '1']).optional(),
  ),
  // J&T Express legacy JTS tracking (read-only TRACKQUERY). Optional like
  // Cargo tracing; the superRefine below refuses a half-configured switch-on.
  JT_EXPRESS_ENABLED: z.preprocess(
    blankAsUndefined,
    z.enum(['true', 'false', '1']).optional(),
  ),
  JT_EXPRESS_BASE_URL: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .url()
      .refine(
        (value) =>
          value === 'https://jtapi.jtexpress.ph' ||
          value === 'https://test-api.jtexpress.ph',
        { message: 'JT_EXPRESS_BASE_URL must be an official J&T Express legacy host' },
      )
      .optional(),
  ),
  JT_EXPRESS_ECCOMPANYID: z.preprocess(
    blankAsUndefined,
    z.string().min(2).max(64).optional(),
  ),
  JT_EXPRESS_CUSTOMERID: z.preprocess(
    blankAsUndefined,
    z.string().min(2).max(64).optional(),
  ),
  JT_EXPRESS_KEY: z.preprocess(
    blankAsUndefined,
    z.string().min(16).max(128).optional(),
  ),
  QIANYI_TRACKING_PROVIDER: z.preprocess(
    blankAsUndefined,
    z.enum(['JT_CARGO', 'NONE']).optional(),
  ),
  // When false, Qianyi webhooks are archived but no longer move shipments or
  // order state (LUWAG becomes the shipment authority).
  QIANYI_INBOUND_ENABLED: z.preprocess(
    blankAsUndefined,
    z.enum(['true', 'false', '1']).optional(),
  ),
  // J&T Cargo freight quoting. Independently switchable from tracing; every
  // value is optional so an unconfigured deployment boots unchanged, and the
  // superRefine below refuses a half-configured switch-on. No rates have
  // defaults: commercial rates are supplied only through the environment.
  JT_CARGO_COST_ENABLED: z.preprocess(
    blankAsUndefined,
    z.enum(['true', 'false', '1']).optional(),
  ),
  JT_CARGO_CUSTOMER_CODE: z.preprocess(
    blankAsUndefined,
    z.string().min(4).max(64).optional(),
  ),
  JT_CARGO_PASSWORD_CIPHER: z.preprocess(
    blankAsUndefined,
    z.string().regex(/^[A-F0-9]{32}$/, 'JT_CARGO_PASSWORD_CIPHER must be uppercase MD5 hex').optional(),
  ),
  JT_CARGO_FREIGHT_VAT_RATE: z.preprocess(
    blankAsUndefined,
    z.string().regex(/^0\.(?![0]+$)\d+$/, 'JT_CARGO_FREIGHT_VAT_RATE must be a decimal rate').optional(),
  ),
  JT_CARGO_COD_FEE_RATE: z.preprocess(
    blankAsUndefined,
    z.string().regex(/^0\.(?![0]+$)\d+$/, 'JT_CARGO_COD_FEE_RATE must be a decimal rate').optional(),
  ),
  JT_CARGO_COD_FEE_VAT_RATE: z.preprocess(
    blankAsUndefined,
    z.string().regex(/^0\.(?![0]+$)\d+$/, 'JT_CARGO_COD_FEE_VAT_RATE must be a decimal rate').optional(),
  ),
  // Optional contract freight table (base64 JSON). When present, the cost
  // worker prices freight from the signed contract instead of the system
  // rate card. Rates are commercial data and are never committed.
  JT_CARGO_CONTRACT_RATES_B64: z.preprocess(
    blankAsUndefined,
    z.string().max(8192).optional(),
  ),
  // Optional J&T Express (small parcel) rate table and province→column map
  // (base64 JSON) used only for the cost routing comparison. Commercial data
  // travels only through the environment.
  JT_EXPRESS_RATES_B64: z.preprocess(
    blankAsUndefined,
    z.string().max(32768).optional(),
  ),
}).superRefine((env, ctx) => {
  if (env.EMAIL_API_KEY && !env.EMAIL_FROM) {
    ctx.addIssue({
      code: 'custom',
      path: ['EMAIL_FROM'],
      message: 'EMAIL_FROM is required when EMAIL_API_KEY is set',
    });
  }
  if (env.EMAIL_API_KEY && !env.STOREFRONT_BASE_URL) {
    ctx.addIssue({
      code: 'custom',
      path: ['STOREFRONT_BASE_URL'],
      message: 'STOREFRONT_BASE_URL is required when EMAIL_API_KEY is set',
    });
  }
  if (env.META_CAPI_ACCESS_TOKEN && !env.META_PIXEL_ID) {
    ctx.addIssue({
      code: 'custom',
      path: ['META_PIXEL_ID'],
      message: 'META_PIXEL_ID is required when META_CAPI_ACCESS_TOKEN is set',
    });
  }
  if (env.QIANYI_ENABLED === 'true' || env.QIANYI_ENABLED === '1') {
    const required = [
      'QIANYI_APP_ID',
      'QIANYI_APP_SECRET',
      'QIANYI_SHOP',
      'QIANYI_WAREHOUSE_ID',
      'QIANYI_WAREHOUSE',
      'QIANYI_LOGISTICS',
    ] as const;
    for (const key of required) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required when QIANYI_ENABLED is true`,
        });
      }
    }
  }
  if (env.SUNRATE_ENABLED === 'true' || env.SUNRATE_ENABLED === '1') {
    const required = [
      'SUNRATE_ENV',
      'SUNRATE_MERCHANT_ID',
      'SUNRATE_SIGN_KEY',
      'PAYMENTS_PUBLIC_BASE_URL',
    ] as const;
    for (const key of required) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required when SUNRATE_ENABLED is true`,
        });
      }
    }
  }
  if (env.JT_EXPRESS_ENABLED === 'true' || env.JT_EXPRESS_ENABLED === '1') {
    for (const key of [
      'JT_EXPRESS_ECCOMPANYID',
      'JT_EXPRESS_CUSTOMERID',
      'JT_EXPRESS_KEY',
    ] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required when JT_EXPRESS_ENABLED is true`,
        });
      }
    }
  }
  if (env.JT_CARGO_TRACE_ENABLED === 'true' || env.JT_CARGO_TRACE_ENABLED === '1') {
    for (const key of ['JT_CARGO_API_ACCOUNT', 'JT_CARGO_PRIVATE_KEY'] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required when JT_CARGO_TRACE_ENABLED is true`,
        });
      }
    }
  }
  if (
    env.JT_CARGO_CREATE_ENABLED === 'true' ||
    env.JT_CARGO_CREATE_ENABLED === '1'
  ) {
    for (const key of [
      'JT_CARGO_API_ACCOUNT',
      'JT_CARGO_PRIVATE_KEY',
      'JT_CARGO_CUSTOMER_CODE',
      'JT_CARGO_PASSWORD_CIPHER',
    ] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required when JT_CARGO_CREATE_ENABLED is true`,
        });
      }
    }
  }
  if (env.JT_CARGO_COST_ENABLED === 'true' || env.JT_CARGO_COST_ENABLED === '1') {
    for (const key of [
      'JT_CARGO_API_ACCOUNT',
      'JT_CARGO_PRIVATE_KEY',
      'JT_CARGO_CUSTOMER_CODE',
      'JT_CARGO_PASSWORD_CIPHER',
      'JT_CARGO_FREIGHT_VAT_RATE',
      'JT_CARGO_COD_FEE_RATE',
      'JT_CARGO_COD_FEE_VAT_RATE',
    ] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required when JT_CARGO_COST_ENABLED is true`,
        });
      }
    }
  }
});

export type Env = z.infer<typeof envSchema>;

/**
 * Parses and validates the environment.
 *
 * Reports every problem at once rather than only the first, so a fresh clone
 * with several unset variables is fixed in one pass.
 */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');

    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  return result.data;
}
