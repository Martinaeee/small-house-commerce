# J&T Cargo Tracking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add read-only J&T Cargo scan tracking for Qianyi-created shipments, with admin and verified-guest display, without changing any order or shipment state.

**Architecture:** A new backend `jt-cargo` module owns signing, HTTP calls, trace mapping, idempotent event ingestion and a lifecycle interval scheduler. Qianyi and manual shipping stamp an explicit `JT_CARGO` provider on the Shipment; the scheduler polls due shipments and writes `UNKNOWN` information events. Frontend surfaces those events in the order workbench and guest tracking page; it never maps J&T scans onto business status.

**Tech Stack:** NestJS 11, Prisma/PostgreSQL, Vitest, Next.js admin and storefront React components, Node 22.

**Spec:** `small-house-commerce/docs/superpowers/specs/2026-11-30-jt-cargo-tracking-cost-design.md`

## Global Constraints

- Qianyi remains the only authority for order creation, cancellation, outbound, Shipment status and signing.
- Never call J&T Create Order, Cancel Order or `/trace/subscribe`.
- J&T trace events always use `source=JT_CARGO` and `normalizedStatus=UNKNOWN`; the module must not import or call `signShipmentWithin`, order status transitions, inventory transitions, refunds or returns.
- Shipment batch limits: at most 30 bill codes and at most 500 characters in the comma-joined `billCodes`.
- Polling order: `trackingCheckedAt NULLS FIRST`, then `shippedAt ASC`, then `id ASC`.
- Scan times without a zone suffix are Philippine time `UTC+08:00`.
- Secrets never appear in Git, tests, logs, API responses or screenshots: `JT_CARGO_API_ACCOUNT`, `JT_CARGO_PRIVATE_KEY`.
- Only synthetic credentials and synthetic waybills may appear in tests and plans.
- All migrations are additive and must have a timestamp later than every migration applied in production at execution time.
- The public repository is public: no real contract rates, real quote amounts, customer codes, private keys, account-specific sandbox UUIDs or contract PII.
- Both feature switches default to false. This plan does not authorize deployment, migration against production, pushing or opening a PR.
- Every task follows red-green-refactor and ends with its own commit.

## Review Focus

- Inputs at the batch boundary: exactly 30 codes, duplicated codes, a comma-joined string just over 500 characters, and one invalid waybill inside an otherwise valid batch. A reasonable operator expects the valid waybills to keep updating and only the bad one to be isolated.
- Unexpected J&T response shapes: `data` as array, object, null or absent; `details` absent; `scanCode` absent; `picUrl` a string instead of an array. A reasonable operator expects a stored event or a classified error, never a crash or a silent dropped scan.
- Authentication failure scope: one `145003030` must pause the whole trace worker instead of hammering every due shipment, while a per-waybill `145003100` must not pause other shipments.
- Guest privacy: historical courier phone numbers, raw payloads, error codes and internal fields must never reach a guest response; only the latest verified delivery-stage phone may be shown.
- Time parsing: malformed scan time, missing zone, and a scan recorded in the future must be classified without throwing or collapsing all scans to now.

---

### Task 1: Configuration, feature flag and module skeleton

**Files:**
- Modify: `small-house-commerce/backend/src/config/env.validation.ts`
- Modify: `small-house-commerce/backend/src/config/env.validation.spec.ts`
- Modify: `small-house-commerce/backend/src/config/configuration.ts`
- Modify: `small-house-commerce/backend/src/config/configuration.spec.ts`
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.config.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.config.spec.ts`
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.module.ts`
- Modify: `small-house-commerce/backend/src/app.module.ts`

**Interfaces:**
- Consumes: existing `parseEnv`, `configuration()` and `ConfigModule.forRoot`.
- Produces: `readJtCargoConfig(config: ConfigService): JtCargoConfig` with `{ enabled, baseUrl, apiAccount, privateKey, timeoutMs }`; `JtCargoModule` exported for later tasks.

- [ ] **Step 1: Write the failing environment and config tests**

Append to `env.validation.spec.ts`:

```ts
describe('J&T Cargo environment validation', () => {
  const jt = {
    JT_CARGO_API_ACCOUNT: 'api-account-synthetic',
    JT_CARGO_PRIVATE_KEY: 'p'.repeat(32),
  };

  it('stays disabled when the flag is absent', () => {
    expect(parseEnv(required).JT_CARGO_TRACE_ENABLED).toBeUndefined();
  });

  it('requires both credentials when trace is enabled', () => {
    expect(() =>
      parseEnv({ ...required, JT_CARGO_TRACE_ENABLED: 'true' }),
    ).toThrow(/JT_CARGO_API_ACCOUNT/);
  });

  it('accepts the synthetic trace configuration', () => {
    const env = parseEnv({ ...required, ...jt, JT_CARGO_TRACE_ENABLED: '1' });
    expect(env.JT_CARGO_API_ACCOUNT).toBe(jt.JT_CARGO_API_ACCOUNT);
    expect(env.JT_CARGO_PRIVATE_KEY).toBe(jt.JT_CARGO_PRIVATE_KEY);
  });

  it('rejects a non-official J&T host', () => {
    expect(() =>
      parseEnv({
        ...required,
        ...jt,
        JT_CARGO_TRACE_ENABLED: 'true',
        JT_CARGO_BASE_URL: 'https://example.com',
      }),
    ).toThrow(/official J&T Cargo host/);
  });
});
```

Append to `configuration.spec.ts`:

```ts
it('projects J&T Cargo trace settings into ConfigService keys', () => {
  const env = parseEnv({
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/shop_test',
    JWT_SECRET: 'x'.repeat(32),
    JT_CARGO_TRACE_ENABLED: 'true',
    JT_CARGO_API_ACCOUNT: 'api-account-synthetic',
    JT_CARGO_PRIVATE_KEY: 'p'.repeat(32),
  });
  const tree = projectConfiguration(env);
  expect(tree.jtCargo.traceEnabled).toBe('true');
  expect(tree.jtCargo.apiAccount).toBe('api-account-synthetic');
  expect(tree.jtCargo.baseUrl).toBe('https://openapi.jtcargo.com.ph');
});
```

Import `projectConfiguration` from `./configuration.js` in the spec. The existing parameterless `configuration()` stays as the ConfigModule loader and delegates to `projectConfiguration(parseEnv())`.

Write `jt-cargo.config.spec.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import { readJtCargoConfig } from './jt-cargo.config.js';

function config(tree: Record<string, unknown>): ConfigService {
  return { get: (key: string) => tree[key] } as unknown as ConfigService;
}

describe('readJtCargoConfig', () => {
  it('is disabled and incomplete without credentials', () => {
    const result = readJtCargoConfig(config({}));
    expect(result).toMatchObject({
      enabled: false,
      apiAccount: '',
      privateKey: '',
    });
  });

  it('requires every credential before enabling the worker', () => {
    const result = readJtCargoConfig(
      config({
        'jtCargo.traceEnabled': 'true',
        'jtCargo.apiAccount': 'api-account-synthetic',
      }),
    );
    expect(result.enabled).toBe(false);
  });

  it('enables a complete configuration', () => {
    const result = readJtCargoConfig(
      config({
        'jtCargo.traceEnabled': '1',
        'jtCargo.apiAccount': 'api-account-synthetic',
        'jtCargo.privateKey': 'p'.repeat(32),
      }),
    );
    expect(result.enabled).toBe(true);
    expect(result.baseUrl).toBe('https://openapi.jtcargo.com.ph');
  });
});
```

- [ ] **Step 2: Run the tests and verify they fail**

Run:

```bash
pnpm --dir "$BACKEND" exec vitest run src/config/env.validation.spec.ts src/config/configuration.spec.ts src/modules/jt-cargo/jt-cargo.config.spec.ts
```

Expected: FAIL because the env keys, projection and config reader do not exist.

- [ ] **Step 3: Implement the environment and config projection**

In `env.validation.ts`, add to `envSchema` before the `superRefine`:

```ts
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
  z.string().min(32).max(128).optional(),
),
QIANYI_TRACKING_PROVIDER: z.preprocess(
  blankAsUndefined,
  z.enum(['JT_CARGO', 'NONE']).optional(),
),
```

Add inside `superRefine`:

```ts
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
```

In `configuration.ts`, split the existing body into:

```ts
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

export function configuration() {
  return projectConfiguration(parseEnv());
}
```

Create `jt-cargo.config.ts`:

```ts
import { ConfigService } from '@nestjs/config';

export interface JtCargoConfig {
  enabled: boolean;
  baseUrl: string;
  apiAccount: string;
  privateKey: string;
  timeoutMs: number;
}

export function readJtCargoConfig(config: ConfigService): JtCargoConfig {
  const flag = String(config.get<string>('jtCargo.traceEnabled') ?? 'false')
    .trim()
    .toLowerCase();
  const apiAccount = config.get<string>('jtCargo.apiAccount') ?? '';
  const privateKey = config.get<string>('jtCargo.privateKey') ?? '';
  return {
    enabled:
      (flag === 'true' || flag === '1') && Boolean(apiAccount && privateKey),
    baseUrl:
      config.get<string>('jtCargo.baseUrl') ??
      'https://openapi.jtcargo.com.ph',
    apiAccount,
    privateKey,
    timeoutMs: 15_000,
  };
}
```

Create `jt-cargo.module.ts` with an empty provider set initially:

```ts
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [AuthModule],
  controllers: [],
  providers: [],
  exports: [],
})
export class JtCargoModule {}
```

Import it in `app.module.ts` and add `JtCargoModule` after `QianyiModule` in `imports`.

- [ ] **Step 4: Run the tests and verify they pass**

Run the same targeted command. Expected: PASS.

- [ ] **Step 5: Build and commit**

```bash
pnpm --dir "$BACKEND" build
git add small-house-commerce/backend/src/config small-house-commerce/backend/src/modules/jt-cargo small-house-commerce/backend/src/app.module.ts
git commit -m "feat(jt): add J&T Cargo trace configuration"
```

---

### Task 2: Tracking schema and additive migration

**Files:**
- Modify: `small-house-commerce/backend/prisma/schema/order.prisma`
- Create: `small-house-commerce/backend/prisma/migrations/20261201120000_add_jt_cargo_tracking/migration.sql`
- Test: `small-house-commerce/backend/prisma/schema/jt-cargo-tracking.spec.ts`

**Interfaces:**
- Consumes: existing `Shipment`, `LogisticsEvent`, `LogisticsEventStatus`.
- Produces: Prisma enums `CarrierTrackingProvider`, `LogisticsEventSource`; Shipment fields `trackingProvider/trackingCheckedAt/trackingNextCheckAt/trackingFailures/trackingError`; LogisticsEvent fields listed below; `UNKNOWN` status.

- [ ] **Step 1: Write the failing schema test**

```ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const schema = readFileSync(
  resolve(__dirname, 'order.prisma'),
  'utf8',
);

describe('J&T tracking schema', () => {
  it('defines an explicit carrier provider, never inferred from carrier text', () => {
    expect(schema).toContain('enum CarrierTrackingProvider');
    expect(schema).toContain('trackingProvider');
    expect(schema).toContain('@@index([trackingProvider, trackingNextCheckAt])');
  });

  it('stores unknown scans as information events with source and scan detail', () => {
    expect(schema).toMatch(/enum LogisticsEventStatus \{[\s\S]*UNKNOWN/);
    expect(schema).toContain('enum LogisticsEventSource');
    expect(schema).toContain('scanCode');
    expect(schema).toContain('staffContact');
    expect(schema).toContain('photoUrls');
    expect(schema).toContain('rawPayload');
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

```bash
pnpm --dir "$BACKEND" exec vitest run prisma/schema/jt-cargo-tracking.spec.ts
```

Expected: FAIL on the missing enum.

- [ ] **Step 3: Implement the schema**

Add to `order.prisma`:

```prisma
enum CarrierTrackingProvider {
  JT_CARGO
}

enum LogisticsEventSource {
  QIANYI
  JT_CARGO
  ADMIN
}
```

Add `UNKNOWN` as the first value of `LogisticsEventStatus`.

Extend `Shipment`:

```prisma
  trackingProvider    CarrierTrackingProvider? @map("tracking_provider")
  trackingCheckedAt   DateTime? @map("tracking_checked_at") @db.Timestamptz(3)
  trackingNextCheckAt DateTime? @map("tracking_next_check_at") @db.Timestamptz(3)
  trackingFailures    Int @default(0) @map("tracking_failures")
  trackingError       String? @map("tracking_error")

  @@index([trackingProvider, trackingNextCheckAt])
```

Extend `LogisticsEvent`:

```prisma
  source          LogisticsEventSource @default(QIANYI)
  description     String?
  scanCode        String? @map("scan_code")
  scanType        String? @map("scan_type")
  area            String?
  networkName     String? @map("network_name")
  nextStopName    String? @map("next_stop_name")
  problemType     String? @map("problem_type")
  staffName       String? @map("staff_name")
  staffContact    String? @map("staff_contact")
  photoUrls       Json? @map("photo_urls")
  rawPayload      Json? @map("raw_payload")
```

Generate the migration with:

```bash
pnpm --dir "$BACKEND" exec prisma migrate dev --create-only --name add_jt_cargo_tracking
```

Review the generated SQL. It must only add enum values, nullable columns, one defaulted integer and one index. Rename the generated folder to `20261201120000_add_jt_cargo_tracking` and keep `migration_lock.toml` untouched. Run:

```bash
pnpm --dir "$BACKEND" exec prisma generate
pnpm --dir "$BACKEND" exec prisma validate
```

- [ ] **Step 4: Run the test and verify it passes**

```bash
pnpm --dir "$BACKEND" exec vitest run prisma/schema/jt-cargo-tracking.spec.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add small-house-commerce/backend/prisma
git commit -m "feat(jt): add tracking schema and migration"
```

---

### Task 3: Signing and HTTP client

**Files:**
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.signing.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.signing.spec.ts`
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.client.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.client.spec.ts`

**Interfaces:**
- Consumes: `JtCargoConfig` from Task 1.
- Produces: `jtHeaderDigest(bizContent, privateKey)`, `jtPasswordCipher(password)`, `jtBusinessDigest(customerCode, passwordCipher, privateKey)`, `encodeForm(bizContent)`, `JtCargoClient.trace(billCodes: string[]): Promise<JtTraceItem[]>` and `JtCargoError`.

- [ ] **Step 1: Write the failing signing test with synthetic vectors**

```ts
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  encodeForm,
  jtBusinessDigest,
  jtHeaderDigest,
  jtPasswordCipher,
} from './jt-cargo.signing.js';

const BIZ = '{"billCodes":"JT-TEST-1"}';
const KEY = 'p'.repeat(32);

describe('J&T Cargo signing', () => {
  it('base64-encodes the raw MD5 bytes for the header', () => {
    expect(jtHeaderDigest(BIZ, KEY)).toBe('0KZXfTlMrEUEn1B+96O14Q==');
  });

  it('uppercases the agreement password cipher', () => {
    expect(jtPasswordCipher('not-a-real-password')).toBe(
      'BAC82F36939711121F03A23C7221AFC6',
    );
  });

  it('builds the business digest from code, cipher and key', () => {
    expect(
      jtBusinessDigest(
        'CUSTOMER-TEST',
        jtPasswordCipher('not-a-real-password'),
        KEY,
      ),
    ).toBe('ctz2w0ZEDWosJI45Hgszrw==');
  });

  it('form-encodes a plus sign so the server does not read a space', () => {
    const body = encodeForm('{"digest":"a+b/c="}');
    expect(body.toString()).toBe(
      'bizContent=%7B%22digest%22%3A%22a%2Bb%2Fc%3D%22%7D',
    );
    expect(body.toString()).not.toContain('+');
  });

  it('is sensitive to the exact string, not a re-serialized object', () => {
    expect(jtHeaderDigest('{"billCodes":"A,B"}', KEY)).not.toBe(
      createHash('md5').update('{"billCodes":"B,A"}' + KEY).digest('base64'),
    );
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cargo.signing.spec.ts
```

Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement signing**

```ts
import { createHash } from 'node:crypto';

function md5(value: string): Buffer {
  return createHash('md5').update(value, 'utf8').digest();
}

export function jtHeaderDigest(bizContent: string, privateKey: string): string {
  return md5(bizContent + privateKey).toString('base64');
}

export function jtPasswordCipher(password: string): string {
  return createHash('md5')
    .update(password + 'jadada236t2', 'utf8')
    .digest('hex')
    .toUpperCase();
}

export function jtBusinessDigest(
  customerCode: string,
  passwordCipher: string,
  privateKey: string,
): string {
  return md5(customerCode + passwordCipher + privateKey).toString('base64');
}

export function encodeForm(bizContent: string): URLSearchParams {
  return new URLSearchParams({ bizContent });
}
```

`URLSearchParams` produces `%2B`; the test pins it so a future "small optimization" cannot reintroduce the bare-plus bug.

- [ ] **Step 4: Write the failing client test**

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JtCargoClient, JtCargoError } from './jt-cargo.client.js';
import { jtHeaderDigest } from './jt-cargo.signing.js';

const KEY = 'p'.repeat(32);
const config = {
  enabled: true,
  baseUrl: 'https://openapi.jtcargo.com.ph',
  apiAccount: 'api-account-synthetic',
  privateKey: KEY,
  timeoutMs: 1000,
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('JtCargoClient.trace', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends one serialized bizContent and a matching header digest', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = String(init.body);
      expect(body).toBe('bizContent=%7B%22billCodes%22%3A%22JT-TEST-1%22%7D');
      const digest = (init.headers as Record<string, string>).digest;
      expect(digest).toBe(
        jtHeaderDigest('{"billCodes":"JT-TEST-1"}', KEY),
      );
      return response({ code: 1, msg: 'success', data: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).resolves.toEqual([]);
  });

  it.each([
    [145003030, 'AUTH'],
    [145003031, 'BUSINESS_AUTH'],
    [145003100, 'VALIDATION'],
  ])('classifies business code %s as %s', async (code, kind) => {
    vi.stubGlobal('fetch', vi.fn(async () => response({ code, msg: 'failure' })));
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({ kind });
  });

  it('classifies a non-JSON body as PARSE', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>bad</html>')));
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
      kind: 'PARSE',
    });
  });

  it('normalizes a single-object data item', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({
      code: 1,
      msg: 'success',
      data: { billCode: 'JT-TEST-1', details: [] },
    })));
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).resolves.toHaveLength(1);
  });
});
```

- [ ] **Step 5: Implement the client**

```ts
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
    } finally {
      clearTimeout(timer);
    }
    if (response.status >= 500) {
      throw new JtCargoError('SERVER', String(response.status), 'J&T server error', true);
    }
    let body: { code?: string | number; msg?: string; data?: unknown };
    try {
      body = await response.json();
    } catch {
      throw new JtCargoError('PARSE', '', 'J&T returned a non-JSON body');
    }
    const code = String(body.code ?? '');
    if (code !== '1') {
      throw new JtCargoError(classify(code), code, body.msg ?? 'J&T request failed');
    }
    const data = body.data;
    if (Array.isArray(data)) return data as JtTraceItem[];
    if (data && typeof data === 'object') return [data as JtTraceItem];
    return [];
  }
}
```

- [ ] **Step 6: Run both test files and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cargo.signing.spec.ts src/modules/jt-cargo/jt-cargo.client.spec.ts
git add small-house-commerce/backend/src/modules/jt-cargo
git commit -m "feat(jt): sign and call the Cargo trace API"
```

Expected: PASS.

---

### Task 4: Trace mapping and idempotent event ingestion

**Files:**
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-trace.mapper.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-trace.mapper.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/logistics-event.service.ts`
- Test: `small-house-commerce/backend/src/modules/orders/logistics-event.service.spec.ts`
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-trace.service.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-trace.service.spec.ts`

**Interfaces:**
- Consumes: `JtTraceDetail`, `LogisticsEventService`.
- Produces: `mapJtTrace(item, receivedAt): MappedJtTrace` with `events: RecordLogisticsEventInput[]`; `JtTraceService.ingest(item)` returns `{ inserted, skipped }`.

- [ ] **Step 1: Write the failing mapper tests**

```ts
import { describe, expect, it } from 'vitest';
import { mapJtScan, mapJtTrace, parseJtScanTime } from './jt-trace.mapper.js';

describe('parseJtScanTime', () => {
  it('interprets a zone-less scan as UTC+8', () => {
    expect(parseJtScanTime('2026-05-09 09:57:32')?.toISOString()).toBe(
      '2026-05-09T01:57:32.000Z',
    );
  });

  it('keeps an explicit zone', () => {
    expect(parseJtScanTime('2026-05-09T09:57:32+08:00')?.toISOString()).toBe(
      '2026-05-09T01:57:32.000Z',
    );
  });

  it('returns null for garbage instead of inventing now', () => {
    expect(parseJtScanTime('not-a-date')).toBeNull();
  });
});

describe('mapJtScan', () => {
  it('maps scan fields without normalizing to a business status', () => {
    const event = mapJtScan('JT-TEST-1', {
      scanTime: '2026-05-09 09:57:32',
      scanCode: '999',
      scanType: 'Unknown scan',
      desc: 'Parcel moving',
      scanNetworkProvince: 'METRO-MANILA',
      scanNetworkCity: 'QUEZON-CITY',
      scanNetworkArea: 'CPO',
      staffContact: '09000000000',
      picUrl: ['https://example.test/photo.jpg'],
      problemType: 'NONE',
    }, new Date('2026-05-09T00:00:00Z'));
    expect(event).toMatchObject({
      source: 'JT_CARGO',
      normalizedStatus: 'UNKNOWN',
      externalStatus: 'Unknown scan',
      description: 'Parcel moving',
      scanCode: '999',
      province: 'METRO-MANILA',
      city: 'QUEZON-CITY',
      area: 'CPO',
      staffContact: '09000000000',
    });
    expect(event?.externalEventId).toHaveLength(64);
  });

  it('keeps a scan with no scanCode', () => {
    const event = mapJtScan('JT-TEST-1', {
      scanTime: '2026-05-09 09:57:32',
      desc: 'Delivered',
    }, new Date());
    expect(event).toMatchObject({ scanCode: null, normalizedStatus: 'UNKNOWN' });
  });

  it('returns null when scan time is malformed', () => {
    expect(mapJtScan('JT-TEST-1', { scanTime: 'bad' }, new Date())).toBeNull();
  });
});

describe('mapJtTrace', () => {
  it('maps every detail and reports malformed details', () => {
    const mapped = mapJtTrace({
      billCode: 'JT-TEST-1',
      details: [
        { scanTime: '2026-05-09 09:57:32', desc: 'A' },
        { scanTime: 'bad', desc: 'B' },
      ],
    }, new Date());
    expect(mapped.events).toHaveLength(1);
    expect(mapped.skipped).toBe(1);
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-trace.mapper.spec.ts
```

Expected: FAIL because mapper does not exist.

- [ ] **Step 3: Implement mapper**

```ts
import { createHash } from 'node:crypto';
import type { JtTraceDetail, JtTraceItem } from './jt-cargo.client.js';
import type { RecordLogisticsEventInput } from '../orders/logistics-event.service.js';

const SCAN_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;

export function parseJtScanTime(value: string | undefined): Date | null {
  if (!value) return null;
  if (SCAN_PATTERN.test(value)) {
    const parsed = new Date(value.replace(' ', 'T') + '+08:00');
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function fingerprint(billCode: string, detail: JtTraceDetail, at: Date): string {
  return createHash('sha256')
    .update([
      'JT_CARGO',
      billCode,
      at.toISOString(),
      detail.scanCode ?? '',
      detail.scanType ?? '',
      detail.scanNetworkName ?? '',
      detail.desc ?? '',
    ].join('\u0000'))
    .digest('hex');
}

function photos(value: JtTraceDetail['picUrl']): string[] {
  if (Array.isArray(value)) return value.filter(Boolean);
  return value ? [value] : [];
}

export function mapJtScan(
  billCode: string,
  detail: JtTraceDetail,
  receivedAt: Date,
): RecordLogisticsEventInput | null {
  const at = parseJtScanTime(detail.scanTime);
  if (!at) return null;
  return {
    source: 'JT_CARGO',
    normalizedStatus: 'UNKNOWN',
    externalStatus: detail.scanType || detail.scanCode || 'JT_CARGO_SCAN',
    externalEventId: fingerprint(billCode, detail, at),
    eventTime: at,
    description: detail.desc ?? null,
    scanCode: detail.scanCode ?? null,
    scanType: detail.scanType ?? null,
    province: detail.scanNetworkProvince ?? null,
    city: detail.scanNetworkCity ?? null,
    area: detail.scanNetworkArea ?? null,
    networkName: detail.scanNetworkName ?? null,
    nextStopName: detail.nextStopName ?? null,
    problemType: detail.problemType ?? null,
    staffName: detail.staffName ?? null,
    staffContact: detail.staffContact ?? null,
    photoUrls: photos(detail.picUrl),
    rawPayload: {
      billCode,
      scanTime: detail.scanTime ?? null,
      scanCode: detail.scanCode ?? null,
      scanType: detail.scanType ?? null,
      desc: detail.desc ?? null,
      problemType: detail.problemType ?? null,
      weight: detail.weight ?? null,
      freight: detail.freight ?? null,
      totalFreight: detail.totalFreight ?? null,
      receivedAt: receivedAt.toISOString(),
    },
  };
}

export function mapJtTrace(item: JtTraceItem, receivedAt: Date) {
  const details = Array.isArray(item.details) ? item.details : [];
  const events: RecordLogisticsEventInput[] = [];
  let skipped = 0;
  for (const detail of details) {
    const event = mapJtScan(item.billCode, detail, receivedAt);
    if (event) events.push(event);
    else skipped += 1;
  }
  return { billCode: item.billCode, events, skipped };
}
```

- [ ] **Step 4: Extend `LogisticsEventService` and write its failing race test**

Add to the existing spec:

```ts
it('reads back the existing row when a concurrent insert wins the unique key', async () => {
  const { service, prisma } = createHarness();
  const existing = { id: 'ev-race', shipmentId: SHIPMENT_ID };
  prisma.logisticsEvent.create.mockRejectedValueOnce({ code: 'P2002' });
  prisma.logisticsEvent.findFirst.mockResolvedValueOnce(existing);
  await expect(service.record(ORDER_ID, SHIPMENT_ID, {
    source: 'JT_CARGO',
    normalizedStatus: 'UNKNOWN',
    externalEventId: 'fingerprint-1',
    eventTime: new Date(),
  })).resolves.toBe(existing);
});
```

This uses the existing `createHarness`, `ORDER_ID` and `SHIPMENT_ID` helpers at the top of `logistics-event.service.spec.ts`.

- [ ] **Step 5: Modify `LogisticsEventService`**

Add `'UNKNOWN'` to `LogisticsStatus`; add optional fields to `RecordLogisticsEventInput`:

```ts
export type LogisticsSource = 'QIANYI' | 'JT_CARGO' | 'ADMIN';

export interface RecordLogisticsEventInput {
  normalizedStatus: LogisticsStatus;
  source?: LogisticsSource;
  externalStatus?: string | null;
  externalEventId?: string | null;
  eventTime?: Date | null;
  province?: string | null;
  city?: string | null;
  area?: string | null;
  description?: string | null;
  scanCode?: string | null;
  scanType?: string | null;
  networkName?: string | null;
  nextStopName?: string | null;
  problemType?: string | null;
  staffName?: string | null;
  staffContact?: string | null;
  photoUrls?: Prisma.InputJsonValue | null;
  rawPayload?: Prisma.InputJsonValue | null;
  rawPayloadReference?: string | null;
}
```

In `record`, create with all optional fields defaulted from `input`; set `source: input.source ?? 'QIANYI'`. Wrap `create` in try/catch:

```ts
try {
  return await client.logisticsEvent.create({
    data: {
      shipmentId,
      carrier: shipment.carrier,
      source: input.source ?? 'QIANYI',
      externalEventId,
      externalStatus: input.externalStatus ?? input.normalizedStatus,
      normalizedStatus: input.normalizedStatus,
      eventTime,
      province: input.province ?? null,
      city: input.city ?? null,
      area: input.area ?? null,
      description: input.description ?? null,
      scanCode: input.scanCode ?? null,
      scanType: input.scanType ?? null,
      networkName: input.networkName ?? null,
      nextStopName: input.nextStopName ?? null,
      problemType: input.problemType ?? null,
      staffName: input.staffName ?? null,
      staffContact: input.staffContact ?? null,
      photoUrls: input.photoUrls ?? null,
      rawPayload: input.rawPayload ?? null,
      rawPayloadReference: input.rawPayloadReference ?? null,
    },
  });
} catch (error) {
  if ((error as { code?: string }).code !== 'P2002' || !externalEventId) throw error;
  const raced = await client.logisticsEvent.findFirst({
    where: { shipmentId, externalEventId },
  });
  if (!raced) throw error;
  return raced;
}
```

- [ ] **Step 6: Write the failing ingest test**

```ts
import { describe, expect, it, vi } from 'vitest';
import { JtTraceService } from './jt-trace.service.js';

describe('JtTraceService.ingest', () => {
  it('records every mapped event and reports malformed details', async () => {
    const record = vi.fn(async () => ({ id: 'event-1' }));
    const findFirst = vi.fn(async () => ({
      id: 'shipment-1', orderId: 'order-1', trackingNumber: 'JT-TEST-1',
    }));
    const service = new JtTraceService(
      { shipment: { findFirst } } as never,
      { record } as never,
    );
    const result = await service.ingest({
      billCode: 'JT-TEST-1',
      details: [
        { scanTime: '2026-05-09 09:57:32', desc: 'A' },
        { scanTime: 'bad', desc: 'B' },
      ],
    });
    expect(result).toEqual({ inserted: 1, skipped: 1 });
    expect(record).toHaveBeenCalledWith(
      'order-1',
      'shipment-1',
      expect.objectContaining({ normalizedStatus: 'UNKNOWN', source: 'JT_CARGO' }),
      undefined,
    );
  });

  it('ignores a bill code with no matching shipment', async () => {
    const service = new JtTraceService(
      { shipment: { findFirst: vi.fn(async () => null) } } as never,
      { record: vi.fn() } as never,
    );
    await expect(service.ingest({ billCode: 'MISSING', details: [] }))
      .resolves.toEqual({ inserted: 0, skipped: 0 });
  });
});
```

- [ ] **Step 7: Implement `JtTraceService`**

```ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { LogisticsEventService } from '../orders/logistics-event.service.js';
import type { JtTraceItem } from './jt-cargo.client.js';
import { mapJtTrace } from './jt-trace.mapper.js';

@Injectable()
export class JtTraceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: LogisticsEventService,
  ) {}

  async ingest(item: JtTraceItem): Promise<{ inserted: number; skipped: number }> {
    const shipment = await this.prisma.shipment.findFirst({
      where: { trackingNumber: item.billCode, trackingProvider: 'JT_CARGO' },
      select: { id: true, orderId: true },
    });
    if (!shipment) return { inserted: 0, skipped: 0 };
    const mapped = mapJtTrace(item, new Date());
    let inserted = 0;
    for (const event of mapped.events) {
      await this.events.record(
        shipment.orderId,
        shipment.id,
        event,
        undefined,
      );
      inserted += 1;
    }
    return { inserted, skipped: mapped.skipped };
  }
}
```

- [ ] **Step 8: Run the tests and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run \
  src/modules/jt-cargo/jt-trace.mapper.spec.ts \
  src/modules/jt-cargo/jt-trace.service.spec.ts \
  src/modules/orders/logistics-event.service.spec.ts
git add small-house-commerce/backend/src/modules/jt-cargo small-house-commerce/backend/src/modules/orders/logistics-event.service.ts small-house-commerce/backend/src/modules/orders/logistics-event.service.spec.ts
git commit -m "feat(jt): map and ingest trace events idempotently"
```

Expected: PASS.

---

### Task 5: Due-shipment scheduler, batching and failure isolation

**Files:**
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-trace.scheduler.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-trace.scheduler.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.module.ts`

**Interfaces:**
- Consumes: `JtCargoClient`, `JtTraceService`.
- Produces: `buildTraceBatches(codes)`, `JtTraceScheduler.tick(now)`, `JtTraceScheduler.refresh(shipmentId, now)`, `JtTraceScheduler.health()`.

- [ ] **Step 1: Write the failing batching and behavior tests**

```ts
import { describe, expect, it, vi } from 'vitest';
import {
  buildTraceBatches,
  JtTraceScheduler,
} from './jt-trace.scheduler.js';

describe('buildTraceBatches', () => {
  it('caps one batch at 30 codes', () => {
    const codes = Array.from({ length: 31 }, (_, i) => `JT-${i}`);
    expect(buildTraceBatches(codes)).toHaveLength(2);
    expect(buildTraceBatches(codes)[0]).toHaveLength(30);
  });

  it('caps the comma-joined code string at 500 characters', () => {
    const codes = Array.from({ length: 30 }, () => 'J' + '1'.repeat(20));
    const batches = buildTraceBatches(codes);
    for (const batch of batches) {
      expect(batch.join(',').length).toBeLessThanOrEqual(500);
    }
  });

  it('drops duplicate codes', () => {
    expect(buildTraceBatches(['A', 'A', 'B'])).toEqual([['A', 'B']]);
  });
});
```

Scheduler behavior test:

```ts
function schedulerFixture() {
  const shipments = [
    { id: 'ship-1', trackingNumber: 'GOOD-1' },
    { id: 'ship-2', trackingNumber: 'BAD-1' },
    { id: 'ship-3', trackingNumber: 'GOOD-2' },
  ];
  const prisma = {
    shipment: {
      findMany: vi.fn(async (args: any) => {
        expect(args.orderBy[0]).toEqual({
          trackingCheckedAt: { sort: 'asc', nulls: 'first' },
        });
        return shipments;
      }),
      update: vi.fn(async () => ({})),
    },
    logisticsEvent: { count: vi.fn(async () => 2) },
    shippingCostEstimate: { count: vi.fn(async () => 0) },
  };
  const client = {
    enabled: true,
    trace: vi.fn(async (codes: string[]) => {
      if (codes.length > 1) throw { kind: 'VALIDATION', code: '145003100' };
      if (codes[0] === 'BAD-1') throw { kind: 'VALIDATION', code: '145003100' };
      return [{ billCode: codes[0], details: [] }];
    }),
  };
  const trace = { ingest: vi.fn(async () => ({ inserted: 0, skipped: 0 })) };
  return { prisma, client, trace, shipments };
}

describe('JtTraceScheduler.tick', () => {
  it('bisects a rejected batch and still updates the valid waybills', async () => {
    const { prisma, client, trace } = schedulerFixture();
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));
    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ship-1' },
        data: expect.objectContaining({ trackingNextCheckAt: expect.any(Date) }),
      }),
    );
  });

  it('pauses the whole worker on an authentication failure', async () => {
    const { prisma, trace } = schedulerFixture();
    const client = {
      enabled: true,
      trace: vi.fn(async () => { throw { kind: 'AUTH', code: '145003030' }; }),
    };
    const scheduler = new JtTraceScheduler(
      prisma as never,
      client as never,
      trace as never,
    );
    await scheduler.tick(new Date('2026-01-01T00:00:00Z'));
    expect(scheduler.health().pausedUntil).toBeInstanceOf(Date);
    expect(trace.ingest).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-trace.scheduler.spec.ts
```

Expected: FAIL because the scheduler does not exist.

- [ ] **Step 3: Implement batching and scheduler**

```ts
import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JtCargoClient, type JtTraceItem } from './jt-cargo.client.js';
import { JtTraceService } from './jt-trace.service.js';

const TICK_MS = 5 * 60_000;
const MAX_COUNT = 30;
const MAX_CHARS = 500;
const ACTIVE_MS = 15 * 60_000;
const MAX_BACKOFF_MS = 6 * 60 * 60_000;
const LOOKBACK_MS = 30 * 24 * 60 * 60_000;

export function buildTraceBatches(codes: string[]): string[][] {
  const unique = [...new Set(codes.filter(Boolean))];
  const batches: string[][] = [];
  let batch: string[] = [];
  for (const code of unique) {
    const next = [...batch, code];
    if (next.length > MAX_COUNT || next.join(',').length > MAX_CHARS) {
      if (batch.length) batches.push(batch);
      batch = [code];
    } else {
      batch = next;
    }
  }
  if (batch.length) batches.push(batch);
  return batches;
}

@Injectable()
export class JtTraceScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(JtTraceScheduler.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private pausedUntil: Date | null = null;
  private lastSuccessAt: Date | null = null;
  private lastError: string | null = null;
  private counts = { due: 0, unknownScans: 0 };

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: JtCargoClient,
    private readonly trace: JtTraceService,
  ) {}

  onModuleInit(): void {
    if (!this.client.enabled || process.env.NODE_ENV === 'test') return;
    const tick = () => void this.tick().catch(() => this.logger.error('J&T trace tick failed'));
    tick();
    this.timer = setInterval(tick, TICK_MS);
    this.timer.unref?.();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  health() {
    return {
      enabled: this.client.enabled,
      pausedUntil: this.pausedUntil?.toISOString() ?? null,
      lastSuccessAt: this.lastSuccessAt?.toISOString() ?? null,
      lastError: this.lastError,
      due: this.counts.due,
      unknownScans: this.counts.unknownScans,
    };
  }

  async tick(now = new Date()): Promise<void> {
    if (!this.client.enabled) return;
    if (this.pausedUntil && now < this.pausedUntil) return;
    const due = await this.prisma.shipment.findMany({
      where: {
        trackingProvider: 'JT_CARGO',
        trackingNumber: { not: null },
        shippedAt: { gte: new Date(now.getTime() - LOOKBACK_MS) },
        status: { not: 'SIGNED' },
        OR: [
          { trackingNextCheckAt: null },
          { trackingNextCheckAt: { lte: now } },
        ],
      },
      orderBy: [
        { trackingCheckedAt: { sort: 'asc', nulls: 'first' } },
        { shippedAt: 'asc' },
        { id: 'asc' },
      ],
      take: 90,
      select: { id: true, trackingNumber: true, trackingFailures: true },
    });
    const codes = due.map((row) => row.trackingNumber!).filter(Boolean);
    for (const batch of buildTraceBatches(codes)) {
      await this.runBatch(batch, now);
    }
    await this.refreshHealthCounts();
  }

  private async runBatch(codes: string[], now: Date): Promise<void> {
    try {
      const items = await this.client.trace(codes);
      for (const item of items) await this.trace.ingest(item);
      for (const code of codes) await this.markSuccess(code, now);
      this.lastSuccessAt = now;
      this.lastError = null;
    } catch (error) {
      const kind = (error as { kind?: string }).kind;
      if (kind === 'AUTH' || kind === 'BUSINESS_AUTH') {
        this.pausedUntil = new Date(now.getTime() + 60 * 60_000);
        this.lastError = `${kind}: ${String(error)}`;
        return;
      }
      if (codes.length > 1 && kind === 'VALIDATION') {
        const middle = Math.ceil(codes.length / 2);
        await this.runBatch(codes.slice(0, middle), now);
        await this.runBatch(codes.slice(middle), now);
        return;
      }
      for (const code of codes) await this.markFailure(code, now, error);
      this.lastError = String(error);
    }
  }

  private async markSuccess(code: string, now: Date) {
    const row = await this.prisma.shipment.findFirst({
      where: { trackingNumber: code, trackingProvider: 'JT_CARGO' },
      select: { id: true },
    });
    if (!row) return;
    await this.prisma.shipment.update({
      where: { id: row.id },
      data: {
        trackingCheckedAt: now,
        trackingNextCheckAt: new Date(now.getTime() + ACTIVE_MS),
        trackingFailures: 0,
        trackingError: null,
      },
    });
  }

  private async markFailure(code: string, now: Date, error: unknown) {
    const row = await this.prisma.shipment.findFirst({
      where: { trackingNumber: code, trackingProvider: 'JT_CARGO' },
      select: { id: true, trackingFailures: true },
    });
    if (!row) return;
    const retryable = Boolean((error as { retryable?: boolean }).retryable);
    const failures = row.trackingFailures + 1;
    const delay = retryable ? Math.min(MAX_BACKOFF_MS, ACTIVE_MS * 2 ** failures) : 24 * 60 * 60_000;
    await this.prisma.shipment.update({
      where: { id: row.id },
      data: {
        trackingCheckedAt: now,
        trackingNextCheckAt: new Date(now.getTime() + delay),
        trackingFailures: failures,
        trackingError: String(error).slice(0, 500),
      },
    });
  }

  async refresh(shipmentId: string, now = new Date()) {
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment || shipment.trackingProvider !== 'JT_CARGO' || !shipment.trackingNumber) {
      throw new Error('Shipment is not J&T Cargo');
    }
    if (shipment.trackingCheckedAt && now.getTime() - shipment.trackingCheckedAt.getTime() < 60_000) {
      throw new Error('Refresh limited to once per minute');
    }
    await this.runBatch([shipment.trackingNumber], now);
    return { inserted: 0 };
  }

  private async refreshHealthCounts() {
    const now = new Date();
    const [due, unknownScans] = await Promise.all([
      this.prisma.shipment.count({
        where: {
          trackingProvider: 'JT_CARGO',
          trackingNumber: { not: null },
          trackingNextCheckAt: { lte: now },
        },
      }),
      this.prisma.logisticsEvent.count({
        where: { source: 'JT_CARGO', normalizedStatus: 'UNKNOWN' },
      }),
    ]);
    this.counts = { due, unknownScans };
  }
}
```

`health()` returns the cached counts refreshed at the end of every tick. Do not add a unique constraint to `trackingNumber`; it is not unique in the schema, and `markSuccess`/`markFailure` resolve the row by `findFirst` and update by `id`.

- [ ] **Step 4: Register providers and run tests**

`jt-cargo.module.ts`:

```ts
providers: [
  {
    provide: JtCargoClient,
    inject: [ConfigService],
    useFactory: (config: ConfigService) => new JtCargoClient(readJtCargoConfig(config)),
  },
  JtTraceService,
  JtTraceScheduler,
  LogisticsEventService,
],
exports: [JtCargoClient, JtTraceService],
```

`JtCargoClient` must be registered only through this factory: its constructor takes `JtCargoConfig`, not `ConfigService`, so listing the class directly as a provider would make Nest try to inject `JtCargoConfig`.

Run:

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-trace.scheduler.spec.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm --dir "$BACKEND" build
git add small-house-commerce/backend/src/modules/jt-cargo
git commit -m "feat(jt): poll due shipments with batching and isolation"
```

---

### Task 6: Stamp the provider on Qianyi and manual shipments

**Files:**
- Modify: `small-house-commerce/backend/src/modules/qianyi/qianyi.config.ts`
- Modify: `small-house-commerce/backend/src/modules/qianyi/qianyi.config.spec.ts` if present, otherwise create it
- Modify: `small-house-commerce/backend/src/modules/qianyi/qianyi-inbound.service.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/dto/order.dto.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/orders.service.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/orders.service.qianyi.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/orders.service.spec.ts`

**Interfaces:**
- Consumes: `QIANYI_TRACKING_PROVIDER`; `ShipOrderInput`.
- Produces: Qianyi-created and manually shipped Shipments carry `trackingProvider=JT_CARGO` when the operator or config says so.

- [ ] **Step 1: Write failing tests**

In Qianyi config test:

```ts
it('projects the explicit tracking provider', () => {
  const result = readQianyiConfig({
    get: (key: string) => ({
      'qianyi.trackingProvider': 'JT_CARGO',
    })[key],
  } as never);
  expect(result.trackingProvider).toBe('JT_CARGO');
});
```

In `orders.service.spec.ts`, add `trackingProvider: 'JT_CARGO'` to the shared `shipInput` fixture at line 365, then extend the existing test `creates a shipment, flips to SHIPPING, consumes reservations and writes notes/history` with:

```ts
expect(tx.shipment.create).toHaveBeenCalledWith(
  expect.objectContaining({
    data: expect.objectContaining({ trackingProvider: 'JT_CARGO' }),
  }),
);
```

This reuses the existing `createHarness`, `confirmedOrder()` and shipment mocks; no new service construction is needed.

In `orders.service.qianyi.spec.ts`, the existing Qianyi hook test only asserts `this.qianyi.enqueue`; provider stamping on the Qianyi-created Shipment is covered by the `shippingInfo` test in `qianyi-inbound.service.spec.ts` and by the Task 12 integration verification.

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run \
  src/modules/orders/orders.service.spec.ts \
  src/modules/orders/orders.service.qianyi.spec.ts
```

Expected: FAIL on missing `trackingProvider`.

- [ ] **Step 3: Implement**

`qianyi.config.ts` add:

```ts
trackingProvider: 'JT_CARGO' | 'NONE';
```

Read:

```ts
const trackingProvider =
  config.get<string>('qianyi.trackingProvider') === 'JT_CARGO'
    ? 'JT_CARGO'
    : 'NONE';
```

`qianyi-inbound.service.ts` shipment create:

```ts
const provider = this.config.trackingProvider === 'JT_CARGO' ? 'JT_CARGO' : null;
const shipment = await tx.shipment.create({
  data: {
    orderId: order.id,
    warehouseId: warehouse.id,
    carrier,
    trackingNumber,
    qianyiOutboundNumber: number,
    shippedAt: qianyiEventTime(payload) ?? new Date(),
    items: { create: lines },
    trackingProvider: provider,
  },
});
```

Also in `shippingInfo`, when a tracking number is first learned and the config provider is `JT_CARGO`, set it:

```ts
data: {
  carrier,
  trackingNumber: parcel.trackingNumber || trackingNumber || null,
  trackingProvider: parcel.trackingProvider ?? (this.config.trackingProvider === 'JT_CARGO' ? 'JT_CARGO' : null),
}
```

`ShipOrderInput` is a zod schema in `order.dto.ts`; add:

```ts
trackingProvider: z.enum(['JT_CARGO']).nullable().optional(),
```

`orders.service.ts` ship create adds `trackingProvider: input.trackingProvider ?? null`.

- [ ] **Step 4: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/orders/orders.service.spec.ts src/modules/orders/orders.service.qianyi.spec.ts
pnpm --dir "$BACKEND" build
git add small-house-commerce/backend/src/modules/qianyi small-house-commerce/backend/src/modules/orders
git commit -m "feat(jt): stamp tracking provider on shipments"
```

---

### Task 7: Admin trace endpoints and health

**Files:**
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo-admin.controller.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo-admin.controller.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.module.ts`

**Interfaces:**
- Consumes: `JtTraceScheduler.refresh`, `health()`.
- Produces: `GET /api/v1/admin/jt-cargo/health`, `POST /api/v1/admin/jt-cargo/shipments/:shipmentId/refresh`.

- [ ] **Step 1: Write the failing controller test**

```ts
import { Reflect } from 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { PERMISSIONS_KEY } from '../auth/permissions.decorator.js';
import { JtCargoAdminController } from './jt-cargo-admin.controller.js';

describe('JtCargoAdminController', () => {
  const scheduler = {
    health: vi.fn(async () => ({ enabled: true, due: 0 })),
    refresh: vi.fn(async () => ({ inserted: 0 })),
  };
  const notes = { create: vi.fn(async () => ({})) };
  const prisma = { orderNote: notes, shipment: { findUnique: vi.fn(async () => ({ orderId: 'order-1' })) } };

  it('protects health with SYSTEM_SETTINGS_EDIT and refresh with SHIPMENT_CREATE', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, JtCargoAdminController)).toEqual([
      'SYSTEM_SETTINGS_EDIT',
    ]);
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, JtCargoAdminController.prototype.refresh),
    ).toEqual(['SHIPMENT_CREATE']);
  });

  it('writes a system note after a manual refresh', async () => {
    const controller = new JtCargoAdminController(
      scheduler as never,
      prisma as never,
    );
    await controller.refresh('shipment-1');
    expect(notes.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'order-1',
        noteType: 'SYSTEM',
        content: 'J&T Cargo trace refreshed manually',
      }),
    });
  });
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cargo-admin.controller.spec.ts
```

- [ ] **Step 3: Implement**

```ts
import { Controller, Get, Header, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Permissions } from '../auth/permissions.decorator.js';
import { PermissionsGuard } from '../auth/permissions.guard.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JtTraceScheduler } from './jt-trace.scheduler.js';

@Controller('admin/jt-cargo')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Permissions('SYSTEM_SETTINGS_EDIT')
export class JtCargoAdminController {
  constructor(
    private readonly scheduler: JtTraceScheduler,
    private readonly prisma: PrismaService,
  ) {}

  @Get('health')
  @Header('Cache-Control', 'private, no-store')
  health() {
    return this.scheduler.health();
  }

  @Post('shipments/:shipmentId/refresh')
  @Permissions('SHIPMENT_CREATE')
  async refresh(@Param('shipmentId') shipmentId: string) {
    await this.scheduler.refresh(shipmentId);
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: { orderId: true, trackingNumber: true },
    });
    if (!shipment) throw new Error('Shipment not found');
    await this.prisma.orderNote.create({
      data: {
        orderId: shipment.orderId,
        noteType: 'SYSTEM',
        content: 'J&T Cargo trace refreshed manually',
      },
    });
    return { shipmentId, refreshedAt: new Date().toISOString(), trackingNumber: shipment.trackingNumber };
  }
}
```

`PermissionsGuard` uses `getAllAndOverride`, so method metadata replaces class metadata rather than merging with it. That is intentional here: `GET health` requires `SYSTEM_SETTINGS_EDIT`; `POST refresh` requires `SHIPMENT_CREATE` only. Do not stack both on `refresh` unless operations separately asks for a dual-permission gate.

Register the controller in `JtCargoModule`.

- [ ] **Step 4: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cargo-admin.controller.spec.ts
git add small-house-commerce/backend/src/modules/jt-cargo
git commit -m "feat(jt): expose trace health and manual refresh"
```

---

### Task 8: Guest tracking allowlist and courier-phone privacy

**Files:**
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-guest-tracking.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-guest-tracking.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/orders.service.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/orders.guest-lookup.spec.ts`

**Interfaces:**
- Consumes: events selected from `GUEST_ORDER_INCLUDE`.
- Produces: `guestJtTracking(events)` returning only `{ description, location, at, courierPhone? }` and the latest event's guarded phone.

- [ ] **Step 1: Write failing privacy tests**

```ts
import { describe, expect, it } from 'vitest';
import { guestJtTracking } from './jt-guest-tracking.js';

const base = {
  source: 'JT_CARGO',
  normalizedStatus: 'UNKNOWN',
  description: 'Out for delivery',
  scanType: 'Out for delivery',
  province: 'METRO-MANILA',
  city: 'QUEZON-CITY',
  area: 'CPO',
  staffContact: '09000000000',
  eventTime: new Date('2026-05-09T01:57:32Z'),
};

describe('guestJtTracking', () => {
  it('shows the phone only on the latest delivery-stage event', () => {
    const result = guestJtTracking([
      { ...base, staffContact: 'old', eventTime: new Date('2026-05-08T00:00:00Z') },
      base,
    ]);
    expect(result.at(-1)).toMatchObject({
      description: 'Out for delivery',
      courierPhone: '09000000000',
    });
    expect(result[0].courierPhone).toBeUndefined();
  });

  it('hides the phone on a non-delivery event', () => {
    const result = guestJtTracking([{ ...base, description: 'Received at hub', scanType: 'Hub' }]);
    expect(result[0].courierPhone).toBeUndefined();
  });

  it('hides historical and Qianyi phones', () => {
    expect(guestJtTracking([{ ...base, source: 'QIANYI' }])[0].courierPhone).toBeUndefined();
  });

  it('does not expose raw fields', () => {
    const result = guestJtTracking([base]);
    expect(result[0]).not.toHaveProperty('rawPayload');
    expect(result[0]).not.toHaveProperty('scanCode');
  });
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-guest-tracking.spec.ts
```

- [ ] **Step 3: Implement**

```ts
const DELIVERY_STAGE = /out\s*for\s*delivery|delivering|delivery\s*in\s*progress|派送/i;

type GuestEvent = {
  source?: string;
  description?: string | null;
  scanType?: string | null;
  province?: string | null;
  city?: string | null;
  area?: string | null;
  networkName?: string | null;
  staffContact?: string | null;
  eventTime: Date | string;
};

export function guestJtTracking(events: GuestEvent[]) {
  const sorted = [...events].sort(
    (a, b) => new Date(a.eventTime).getTime() - new Date(b.eventTime).getTime(),
  );
  const latestIndex = sorted.length - 1;
  return sorted.map((event, index) => {
    const at = new Date(event.eventTime);
    const isDelivery =
      event.source === 'JT_CARGO' &&
      DELIVERY_STAGE.test(`${event.scanType ?? ''} ${event.description ?? ''}`);
    return {
      description: event.description ?? event.scanType ?? 'Scan',
      location: [event.area, event.city, event.province]
        .filter(Boolean)
        .join(', ') || event.networkName || null,
      at: Number.isNaN(at.getTime()) ? new Date(0).toISOString() : at.toISOString(),
      ...(index === latestIndex && isDelivery && event.staffContact
        ? { courierPhone: event.staffContact }
        : {}),
    };
  });
}
```

- [ ] **Step 4: Wire the guest projection**

In `GUEST_ORDER_INCLUDE`, select only allowlisted event fields:

```ts
select: {
  source: true,
  normalizedStatus: true,
  description: true,
  scanType: true,
  province: true,
  city: true,
  area: true,
  networkName: true,
  staffContact: true,
  eventTime: true,
},
```

In `guestOrder`, replace the old `tracking` map:

```ts
tracking: guestJtTracking((shipments[0].events ?? []).filter(event => event.source === 'JT_CARGO')),
```

Keep the existing business status timeline untouched. If no J&T events exist, `tracking` is an empty array.

Add to `orders.guest-lookup.spec.ts`:

```ts
it('never leaks a historical courier phone or raw payload to a guest', async () => {
  const { service, prisma } = createHarness();
  prisma.order.findUnique.mockResolvedValue(orderRecord({
    shipments: [{
      id: 'ship-1',
      warehouseId: 'wh-1',
      createdBy: 'user-1',
      shippingCost: '0',
      carrier: 'J&T Cargo',
      trackingNumber: 'JT-TEST-1',
      trackingProvider: 'JT_CARGO',
      shippedAt: '2026-05-07T00:00:00.000Z',
      signedAt: null,
      events: [
        {
          normalizedStatus: 'UNKNOWN',
          externalStatus: 'Out for delivery',
          eventTime: '2026-05-08T00:00:00.000Z',
          staffContact: '09170000001',
          rawPayload: { private: 'internal' },
        },
        {
          normalizedStatus: 'UNKNOWN',
          externalStatus: 'Out for delivery',
          eventTime: '2026-05-09T00:00:00.000Z',
          staffContact: '09170000002',
          rawPayload: { private: 'internal' },
        },
      ],
    }],
  }));

  const result = await service.lookup('PH100001', '0917 123 4567');
  const response = JSON.stringify(result);
  expect(response).not.toContain('09170000001');
  expect(response).not.toContain('09170000002');
  expect(response).not.toContain('rawPayload');
});
```

This uses the existing `orderRecord` and `createHarness` helpers in `orders.guest-lookup.spec.ts`.

- [ ] **Step 5: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run \
  src/modules/jt-cargo/jt-guest-tracking.spec.ts \
  src/modules/orders/orders.guest-lookup.spec.ts
git add small-house-commerce/backend/src/modules/jt-cargo small-house-commerce/backend/src/modules/orders
git commit -m "feat(jt): expose privacy-filtered guest tracking"
```

---

### Task 9: Frontend contracts, trace panel, drawer and order detail

**Files:**
- Modify: `small-house-commerce/frontend/src/lib/admin-api.ts`
- Modify: `small-house-commerce/frontend/src/lib/admin-api.orders.spec.ts`
- Modify: `small-house-commerce/frontend/src/components/admin/orders/workbench/logistics-labels.ts`
- Create: `small-house-commerce/frontend/src/components/admin/orders/workbench/JtTracePanel.tsx`
- Test: `small-house-commerce/frontend/src/components/admin/orders/workbench/JtTracePanel.spec.tsx`
- Modify: `small-house-commerce/frontend/src/components/admin/orders/workbench/OrderDrawer.tsx`
- Modify: `small-house-commerce/frontend/src/app/admin/(shell)/orders/[id]/page.tsx`
- Modify: `small-house-commerce/frontend/src/i18n/zh.ts`
- Modify: `small-house-commerce/frontend/src/i18n/en.ts`
- Modify: `small-house-commerce/frontend/src/components/admin/orders/workbench/FulfillmentDialog.tsx`
- Test: `small-house-commerce/frontend/src/components/admin/orders/workbench/FulfillmentDialog.spec.tsx` if it exists, otherwise update the nearest existing ship test

**Interfaces:**
- Consumes: admin trace endpoints; `AdminShipment`/`AdminLogisticsEvent` types.
- Produces: `adminApi.refreshJtTrace`, `adminApi.jtCargoHealth`, `JtTracePanel`, provider option in `shipOrder`.

- [ ] **Step 1: Write failing API contract tests**

```ts
it('refreshes a J&T trace through the admin endpoint', async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({
    shipmentId: 'shipment-1', refreshedAt: '2026-01-01T00:00:00Z', trackingNumber: 'JT-TEST-1',
  }), { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  await adminApi.refreshJtTrace('shipment-1');
  expect(fetch.mock.calls[0][0]).toContain('/api/v1/admin/jt-cargo/shipments/shipment-1/refresh');
});
```

Also assert `getJtCargoHealth` hits `/api/v1/admin/jt-cargo/health` and `shipOrder` includes `trackingProvider`.

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$FRONTEND" exec vitest run src/lib/admin-api.orders.spec.ts
```

- [ ] **Step 3: Implement types and methods**

Add `"UNKNOWN"` to `AdminLogisticsEventStatus`, and to `AdminLogisticsEvent`:

```ts
source?: "QIANYI" | "JT_CARGO" | "ADMIN";
description?: string | null;
scanCode?: string | null;
scanType?: string | null;
area?: string | null;
networkName?: string | null;
nextStopName?: string | null;
problemType?: string | null;
staffName?: string | null;
staffContact?: string | null;
photoUrls?: string[] | null;
```

Add to `AdminShipment`:

```ts
trackingProvider?: "JT_CARGO" | null;
trackingCheckedAt?: string | null;
trackingNextCheckAt?: string | null;
trackingFailures?: number;
trackingError?: string | null;
```

Add methods:

```ts
getJtCargoHealth: (): Promise<{
  enabled: boolean;
  pausedUntil: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  counts?: { due: number; unknownScans: number };
}> => adminAuthedFetch("/api/v1/admin/jt-cargo/health"),

refreshJtTrace: (shipmentId: string): Promise<{ shipmentId: string; refreshedAt: string; trackingNumber: string | null }> =>
  adminAuthedFetch(
    `/api/v1/admin/jt-cargo/shipments/${encodeURIComponent(shipmentId)}/refresh`,
    { method: "POST" },
  ),
```

Extend `shipOrder` input with `trackingProvider?: "JT_CARGO" | null`.

Update `logistics-labels.ts` with `UNKNOWN: "orders_logistics_status_unknown"`, and leave the manual-entry dialog's allowed status set unchanged; display supports `UNKNOWN` but operators cannot submit it.

- [ ] **Step 4: Write failing panel tests**

```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { JtTracePanel } from './JtTracePanel';

describe('JtTracePanel', () => {
  it('shows scan detail and calls refresh', async () => {
    const onRefresh = vi.fn(async () => undefined);
    render(
      <JtTracePanel
        canRefresh
        loading={false}
        events={[
          { id: 'e1', carrier: 'SHIPDOC', source: 'JT_CARGO', normalizedStatus: 'UNKNOWN',
            externalStatus: 'Scan', description: 'Arrived at hub', province: 'METRO-MANILA',
            city: 'QUEZON-CITY', eventTime: '2026-05-09T01:57:32Z', receivedAt: '2026-05-09T02:00:00Z' },
        ]}
        lastCheckedAt="2026-05-09T02:00:00Z"
        error={null}
        onRefresh={onRefresh}
        t={(key) => key}
      />,
    );
    expect(screen.getByText('Arrived at hub')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'orders_jt_refresh' }));
    expect(onRefresh).toHaveBeenCalled();
  });

  it('shows an explicit error and never invents a status', () => {
    render(
      <JtTracePanel canRefresh loading={false} events={[]} lastCheckedAt={null}
        error="VALIDATION: illegal waybill" onRefresh={vi.fn()} t={(key) => key} />,
    );
    expect(screen.getByText(/VALIDATION/)).toBeTruthy();
    expect(screen.queryByText('SIGNED')).toBeNull();
  });
});
```

- [ ] **Step 5: Implement `JtTracePanel` and wire it**

The panel renders:

- a header with `orders_jt_tracking`;
- last checked time;
- error string;
- a refresh button when `canRefresh`;
- rows `description`, `YYYY-MM-DD HH:mm`, `location`, `scanCode` only in a muted admin-only line;
- `staffContact` in admin only;
- no business status label derived from scan code.

In `OrderDrawer`, render it inside the shipment block for each shipment with `trackingProvider === "JT_CARGO"`; `onRefresh` calls `adminApi.refreshJtTrace(shipment.id)` then `onChanged()` and increments the existing `fulfillmentVersion` state.

In the order detail page, render the same panel inside the shipment row; `onRefresh` calls the API then `refetch()`.

Add provider selection to both shipping forms:

```tsx
<label>
  Tracking provider
  <select
    value={provider}
    onChange={(event) => setProvider(event.target.value as "" | "JT_CARGO")}
  >
    <option value="">None</option>
    <option value="JT_CARGO">J&T Cargo</option>
  </select>
</label>
```

State lives beside the existing carrier/tracking state. Send `trackingProvider: provider || null`.

- [ ] **Step 6: Run tests and commit**

```bash
pnpm --dir "$FRONTEND" exec vitest run \
  src/lib/admin-api.orders.spec.ts \
  src/components/admin/orders/workbench/JtTracePanel.spec.tsx \
  'src/components/admin/orders/workbench'
git add small-house-commerce/frontend/src/lib small-house-commerce/frontend/src/components/admin/orders small-house-commerce/frontend/src/app/admin small-house-commerce/frontend/src/i18n
git commit -m "feat(jt): show trace timeline and refresh in order workbench"
```

---

### Task 10: Guest tracking UI

**Files:**
- Modify: `small-house-commerce/frontend/src/lib/guestOrder.ts`
- Test: create `small-house-commerce/frontend/src/lib/guestOrder.spec.ts`
- Modify: `small-house-commerce/frontend/src/components/track-order/OrderList.tsx`
- Modify: `small-house-commerce/frontend/src/components/track-order/OrderList.spec.tsx`

**Interfaces:**
- Consumes: guest response `shipment.tracking` array.
- Produces: UI that shows description, location, time and only the supplied courier phone.

- [ ] **Step 1: Write failing type/UI tests**

```ts
it('models J&T guest tracking without internal fields', () => {
  const shipment: GuestOrderShipment = {
    carrier: 'SHIPDOC',
    trackingNumber: 'JT-TEST-1',
    shippedAt: '2026-05-01T00:00:00Z',
    signedAt: null,
    tracking: [
      { description: 'Out for delivery', location: 'QUEZON CITY', at: '2026-05-09T01:57:32Z', courierPhone: '09000000000' },
      { description: 'Arrived at hub', location: 'METRO MANILA', at: '2026-05-08T00:00:00Z' },
    ],
  };
  expect(shipment.tracking[1]).not.toHaveProperty('rawPayload');
});
```

In `OrderList.spec.tsx`:

```tsx
it('renders guest J&T tracking and hides historical courier phones', () => {
  renderOrder({
    shipment: {
      carrier: 'SHIPDOC', trackingNumber: 'JT-TEST-1',
      shippedAt: '2026-05-01T00:00:00Z', signedAt: null,
      tracking: [
        { description: 'Out for delivery', location: 'QUEZON CITY', at: '2026-05-09T01:57:32Z', courierPhone: '09000000000' },
        { description: 'Scan', location: 'METRO MANILA', at: '2026-05-08T00:00:00Z' },
      ],
    },
  });
  expect(screen.getByText('Out for delivery')).toBeTruthy();
  expect(screen.queryByText('09000000000')).toBeTruthy();
});
```

The test above proves the supplied latest phone renders; add a second test where only a historical event carries a phone and assert it is absent.

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$FRONTEND" exec vitest run src/lib/guestOrder.spec.ts src/components/track-order/OrderList.spec.tsx
```

- [ ] **Step 3: Implement**

Change `GuestOrderShipment["tracking"]` to:

```ts
tracking: Array<{
  description: string;
  location: string | null;
  at: string;
  courierPhone?: string;
}>;
```

In `OrderList`, replace the status mapping with a description/location/time line:

```tsx
const trackingRows = shipment.tracking ?? [];
{trackingRows.length > 0 ? (
  <ol className="mt-2 space-y-1">
    {trackingRows.map((event, index) => (
      <li key={`${event.at}-${index}`} className="text-xs text-ink-secondary">
        <span className="font-medium text-ink">{event.description}</span>
        {" · "}
        {formatDateTime(event.at)}
        {event.location ? ` · ${event.location}` : ""}
        {event.courierPhone && index === trackingRows.length - 1 ? (
          <> · {event.courierPhone}</>
        ) : null}
      </li>
    ))}
  </ol>
) : null}
```

Do not reuse the business status timeline; it stays a separate block above.

- [ ] **Step 4: Run and commit**

```bash
pnpm --dir "$FRONTEND" exec vitest run src/lib/guestOrder.spec.ts src/components/track-order/OrderList.spec.tsx src/components/track-order/TrackOrderForm.spec.tsx
git add small-house-commerce/frontend/src/lib/guestOrder.ts small-house-commerce/frontend/src/lib/guestOrder.spec.ts small-house-commerce/frontend/src/components/track-order
git commit -m "feat(track-order): show J&T scan timeline to verified guests"
```

---

### Task 11: J&T settings page, health card and navigation

**Files:**
- Create: `small-house-commerce/frontend/src/app/admin/(shell)/settings/jt-cargo/page.tsx`
- Test: `small-house-commerce/frontend/src/app/admin/(shell)/settings/jt-cargo/page.spec.tsx`
- Modify: `small-house-commerce/frontend/src/components/admin/AdminShell.tsx`
- Modify: `small-house-commerce/frontend/src/components/admin/AdminShell.spec.tsx`
- Modify: `small-house-commerce/frontend/src/i18n/zh.ts`
- Modify: `small-house-commerce/frontend/src/i18n/en.ts`

**Interfaces:**
- Consumes: `adminApi.getJtCargoHealth`.
- Produces: a read-only health page; no secret view or edit.

- [ ] **Step 1: Write the failing page test**

```tsx
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import JtCargoSettingsPage from './page';

vi.mock('@/lib/admin-api', () => ({
  adminApi: {
    getJtCargoHealth: vi.fn(async () => ({
      enabled: false, pausedUntil: null, lastSuccessAt: null, lastError: null,
      counts: { due: 0, unknownScans: 0 },
    })),
  },
}));

it('shows a disabled J&T integration without credentials', async () => {
  render(<JtCargoSettingsPage />);
  expect(await screen.findByText(/orders_jt_settings_off/)).toBeTruthy();
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$FRONTEND" exec vitest run 'src/app/admin/(shell)/settings/jt-cargo/page.spec.tsx'
```

- [ ] **Step 3: Implement the page and navigation**

Follow the loading/refresh/error structure of `settings/qianyi/page.tsx`. Display:

- enabled/disabled;
- last success;
- last error;
- due count;
- unknown scan count;
- paused until;
- explanatory text that credentials are configured on the server only.

Add nav item:

```ts
{ href: "/settings/jt-cargo", labelKey: "nav_jt_cargo", permissions: ["SYSTEM_SETTINGS_EDIT"] }
```

Add zh/en keys for all new labels. Do not alter Header/Footer or the shell layout.

Update the exact navigation-order assertion in `AdminShell.spec.tsx` to include the new item in the same position as the code.

- [ ] **Step 4: Run and commit**

```bash
pnpm --dir "$FRONTEND" exec vitest run \
  'src/app/admin/(shell)/settings/jt-cargo/page.spec.tsx' \
  src/components/admin/AdminShell.spec.tsx
git add small-house-commerce/frontend/src/app/admin small-house-commerce/frontend/src/components/admin/AdminShell.tsx small-house-commerce/frontend/src/components/admin/AdminShell.spec.tsx small-house-commerce/frontend/src/i18n
git commit -m "feat(jt): add read-only J&T integration settings page"
```

---

### Task 12: Full verification and release gate

**Files:**
- No production files. This task produces evidence only.

- [ ] **Step 1: Run backend and frontend targeted suites**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo src/modules/orders src/modules/qianyi
pnpm --dir "$FRONTEND" exec vitest run \
  src/lib/admin-api.orders.spec.ts \
  src/lib/guestOrder.spec.ts \
  src/components/admin/orders \
  src/components/track-order \
  src/components/admin/AdminShell.spec.tsx \
  'src/app/admin/(shell)/settings/jt-cargo'
```

- [ ] **Step 2: Run full suites and builds**

```bash
pnpm --dir "$BACKEND" test
pnpm --dir "$BACKEND" build
pnpm --dir "$FRONTEND" test
pnpm --dir "$FRONTEND" build
```

Any failure must be reported by name, including failures unrelated to this branch. Do not claim completion without fresh output.

- [ ] **Step 3: Verify migration on a disposable PostgreSQL**

Create a fresh PostgreSQL container, run `prisma migrate deploy` on an empty schema, then run it again against a copy of the current production schema. Both must apply with zero errors and no edited `_prisma_migrations` rows. Record the container name and drop it afterwards.

- [ ] **Step 4: Security scan the branch**

```bash
git grep -n -E 'J[0-9]{8,}|[a-f0-9]{32}|[0-9]{10,24}' HEAD -- small-house-commerce/backend small-house-commerce/frontend | grep -v 'node_modules' || true
git diff --check $(git merge-base origin/main HEAD)..HEAD
```

Expected: no real credential, account, UUID, private key, contract rate or production quote. Synthetic test values are allowed and must be visibly synthetic.

- [ ] **Step 5: Release-gate check, no deployment**

Before any deployment request, re-read the latest production HEAD and migration list. Verify the new migration timestamp is later than all applied migrations. Check the last 2–5 minutes of `/checkout`, `/checkout/confirm`, `POST /orders` and checkout-draft traffic; if a shopper is active, wait. Both feature flags remain false until a separate explicit release authorization.

Do not push, open a PR, deploy, migrate production or flip a switch in this task. Record the verification output in the task handoff.

---

## Out of Scope

- J&T order creation or cancellation.
- Trace subscription callbacks.
- Business status mapping from scan codes.
- Cost quotes and cost snapshots; those belong to the cost plan.
- Changing customer shipping totals.
- Any global Header/Footer/shell redesign.
