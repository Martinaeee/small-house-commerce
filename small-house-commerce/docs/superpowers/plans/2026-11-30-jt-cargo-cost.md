# J&T Cargo Logistics Cost Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Compute and retain backend-only J&T Cargo logistics cost estimates at order confirmation and after actual outbound, with explicit unavailable states instead of zero-cost success.

**Architecture:** The existing `jt-cargo` module from the tracking plan gains cost configuration, warehouse profiles, PSGC-to-J&T address mappings, an aging-cost client method, an append-only `ShippingCostEstimate` queue and two lifecycle schedulers. Confirmation and outbound transactions only freeze inputs and insert a PENDING row; a worker performs the external quote and splits base freight, VAT, COD and only actually-confirmed insurance. Admin list/detail/CSV consume summaries; customer totals never change.

**Tech Stack:** NestJS 11, Prisma/PostgreSQL, Vitest, Next.js admin React components.

**Spec:** `small-house-commerce/docs/superpowers/specs/2026-11-30-jt-cargo-tracking-cost-design.md`

**Depends on:** `2026-11-30-jt-cargo-tracking.md`. Do not start this plan until the tracking branch is merged or its tasks are present in the working branch.

## Global Constraints

- Cost is backend accounting only: never change checkout shipping, order `shippingTotal`, `grandTotal`, customer payment or Qianyi's COD amount.
- Never use the GMA customer credentials to quote a Davao origin. An absent or `UNCONFIGURED` profile produces `PROFILE_UNCONFIGURED`, not a request and not zero.
- `code=1` is not enough: a quote is successful only when the base amount exists and is positive.
- Base freight is pre-VAT. VAT and COD rates come from protected runtime configuration, never hardcoded defaults in public code.
- Insurance is included only when confirmed `INSURED` with an actual fee; otherwise `insuranceKnowledge=UNKNOWN`, `insuranceFee=null`.
- Submit the sum of per-package chargeable weights without pre-rounding; retain the original values.
- Every snapshot is append-only. A different input creates a new row; the same input is idempotent.
- Package and cost snapshots must not copy recipient name, phone, street, landmark or notes.
- Address mapping failure is explicit `ADDRESS_UNMAPPED`; never guess unlimited variants.
- Secrets (`JT_CARGO_CUSTOMER_CODE`, `JT_CARGO_PASSWORD_CIPHER`) never enter Git, tests, logs, DB snapshots or API responses.
- No defaults for commercial rates; cost-enabled startup fails if any required rate is missing.
- All migrations are additive and later than every production migration at execution time.
- No deployment, production migration, push, PR or feature-switch change is authorized by this plan.

## Review Focus

- A positive-looking quote with zero or negative amount must become `RATE_UNAVAILABLE`, never a free shipment.
- Two base amount fields disagreeing (`estimateCustomerCost` vs `estimateSumFreight`) must become `AMOUNT_MISMATCH`, not a silent pick.
- COD collectible must come from the server-authoritative order amount; an online order must have zero COD fee even if a client sends a COD hint.
- A missing package dimension or weight must produce `MISSING_PACKAGE_DATA`, not a default 1 kg / 1 package quote.
- A failed or unconfigured profile must remain visible as a failure after a later successful initial snapshot; the UI must not fall back to ₱0.

---

### Task 1: Cost configuration, rates and cost feature flag

**Files:**
- Modify: `small-house-commerce/backend/src/config/env.validation.ts`
- Modify: `small-house-commerce/backend/src/config/env.validation.spec.ts`
- Modify: `small-house-commerce/backend/src/config/configuration.ts`
- Modify: `small-house-commerce/backend/src/config/configuration.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.config.ts`
- Modify: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.config.spec.ts`

**Interfaces:**
- Consumes: tracking plan's `readJtCargoConfig`.
- Produces: `JtCargoConfig` extended with `costEnabled`, `customerCode`, `passwordCipher`, `freightVatRate`, `codFeeRate`, `codFeeVatRate`; all rates are decimal strings such as `"0.12"`.

- [ ] **Step 1: Write failing env and config tests**

Append to `env.validation.spec.ts`:

```ts
describe('J&T Cargo cost environment validation', () => {
  const base = {
    JT_CARGO_COST_ENABLED: 'true',
    JT_CARGO_CUSTOMER_CODE: 'CUSTOMER-SYNTHETIC',
    JT_CARGO_PASSWORD_CIPHER: 'A'.repeat(32),
    JT_CARGO_FREIGHT_VAT_RATE: '0.12',
    JT_CARGO_COD_FEE_RATE: '0.03',
    JT_CARGO_COD_FEE_VAT_RATE: '0.12',
  };

  it('requires customer credentials and every rate when cost is enabled', () => {
    expect(() =>
      parseEnv({ ...required, JT_CARGO_COST_ENABLED: 'true' }),
    ).toThrow(/JT_CARGO_CUSTOMER_CODE/);
  });

  it('rejects rates outside 0..1', () => {
    expect(() =>
      parseEnv({ ...required, ...base, JT_CARGO_FREIGHT_VAT_RATE: '12' }),
    ).toThrow(/JT_CARGO_FREIGHT_VAT_RATE/);
  });

  it('accepts synthetic cost configuration', () => {
    const parsed = parseEnv({ ...required, ...base });
    expect(parsed.JT_CARGO_COD_FEE_RATE).toBe('0.03');
  });
});
```

Append to `jt-cargo.config.spec.ts`:

```ts
it('keeps cost disabled when any required cost field is missing', () => {
  const result = readJtCargoConfig(config({
    'jtCargo.costEnabled': 'true',
    'jtCargo.customerCode': 'CUSTOMER-SYNTHETIC',
  }));
  expect(result.costEnabled).toBe(false);
});

it('projects cost credentials and rates without defaults', () => {
  const result = readJtCargoConfig(config({
    'jtCargo.costEnabled': '1',
    'jtCargo.customerCode': 'CUSTOMER-SYNTHETIC',
    'jtCargo.passwordCipher': 'A'.repeat(32),
    'jtCargo.freightVatRate': '0.12',
    'jtCargo.codFeeRate': '0.03',
    'jtCargo.codFeeVatRate': '0.12',
  }));
  expect(result.costEnabled).toBe(true);
  expect(result.freightVatRate).toBe('0.12');
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run src/config/env.validation.spec.ts src/modules/jt-cargo/jt-cargo.config.spec.ts
```

- [ ] **Step 3: Implement**

Add to `envSchema`:

```ts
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
  z.string().regex(/^0\.\d+$/, 'JT_CARGO_FREIGHT_VAT_RATE must be a decimal rate').optional(),
),
JT_CARGO_COD_FEE_RATE: z.preprocess(
  blankAsUndefined,
  z.string().regex(/^0\.\d+$/, 'JT_CARGO_COD_FEE_RATE must be a decimal rate').optional(),
),
JT_CARGO_COD_FEE_VAT_RATE: z.preprocess(
  blankAsUndefined,
  z.string().regex(/^0\.\d+$/, 'JT_CARGO_COD_FEE_VAT_RATE must be a decimal rate').optional(),
),
```

Add the cost gate to `superRefine`:

```ts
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
```

Project into `jtCargo` in `configuration.ts`:

```ts
costEnabled: env.JT_CARGO_COST_ENABLED ?? 'false',
customerCode: env.JT_CARGO_CUSTOMER_CODE ?? '',
passwordCipher: env.JT_CARGO_PASSWORD_CIPHER ?? '',
freightVatRate: env.JT_CARGO_FREIGHT_VAT_RATE ?? '',
codFeeRate: env.JT_CARGO_COD_FEE_RATE ?? '',
codFeeVatRate: env.JT_CARGO_COD_FEE_VAT_RATE ?? '',
```

Extend config reader:

```ts
export interface JtCargoConfig {
  // existing trace fields
  costEnabled: boolean;
  customerCode: string;
  passwordCipher: string;
  freightVatRate: string;
  codFeeRate: string;
  codFeeVatRate: string;
}
```

`costEnabled` is true only when the flag is on and every cost field is non-empty. No fallback rates.

- [ ] **Step 4: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/config src/modules/jt-cargo/jt-cargo.config.spec.ts
git add small-house-commerce/backend/src/config small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.config.ts small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.config.spec.ts
git commit -m "feat(jt): configure cost credentials and commercial rates"
```

---

### Task 2: Cost schema, reverse relations and migration

**Files:**
- Modify: `small-house-commerce/backend/prisma/schema/order.prisma` (also declares `Warehouse` at line 104)
- Create: `small-house-commerce/backend/prisma/migrations/20261201130000_add_jt_cargo_cost/migration.sql`
- Test: `small-house-commerce/backend/prisma/schema/jt-cargo-cost.spec.ts`

**Interfaces:**
- Consumes: tracking plan enums and Shipment.
- Produces: `JtWarehouseProfileStatus`, `JtAddressMappingStatus`, `ShippingCostEstimatePhase`, `ShippingCostEstimateStatus`, `InsuranceKnowledge`, `JtWarehouseProfile`, `JtAddressMapping`, `ShippingCostEstimate` and reverse relations.

- [ ] **Step 1: Write the failing schema test**

```ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const schema = readFileSync(resolve(__dirname, 'order.prisma'), 'utf8');

describe('J&T cost schema', () => {
  it('defines append-only estimates and every explicit failure status', () => {
    for (const value of [
      'PROFILE_UNCONFIGURED', 'ADDRESS_UNMAPPED', 'MISSING_PACKAGE_DATA',
      'RATE_UNAVAILABLE', 'AMOUNT_MISMATCH', 'API_ERROR',
    ]) expect(schema).toContain(value);
    expect(schema).toMatch(/dedupeKey\s+String\s+@unique/);
  });

  it('defines warehouse profiles and address mappings', () => {
    expect(schema).toContain('model JtWarehouseProfile');
    expect(schema).toContain('model JtAddressMapping');
    expect(schema).toContain('credentialKey');
    expect(schema).toContain('psgcKey');
  });

  it('keeps recipient PII out of the cost input columns', () => {
    const model = schema.slice(schema.indexOf('model ShippingCostEstimate'));
    expect(model).not.toContain('recipientName');
    expect(model).not.toContain('phone');
    expect(model).not.toContain('streetAddress');
  });
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run prisma/schema/jt-cargo-cost.spec.ts
```

- [ ] **Step 3: Implement schema**

Add enums and models exactly as in the spec, with one deliberate deviation: this plan claims rows with `attempts + nextAttemptAt` and does not add the spec's optional `claimedAt` lease column.

Add reverse relations:

```prisma
model Order {
  shippingCostEstimates ShippingCostEstimate[]
}

model Shipment {
  costEstimates ShippingCostEstimate[]
}

model Warehouse {
  jtWarehouseProfile JtWarehouseProfile?
}

model JtWarehouseProfile {
  costEstimates ShippingCostEstimate[]
}
```

`ShippingCostEstimate` fields must include:

```prisma
  id                    String @id @default(uuid(7)) @db.Uuid
  orderId               String @map("order_id") @db.Uuid
  shipmentId            String? @map("shipment_id") @db.Uuid
  warehouseProfileId    String? @map("warehouse_profile_id") @db.Uuid
  phase                 ShippingCostEstimatePhase
  status                ShippingCostEstimateStatus @default(PENDING)
  dedupeKey             String @unique @map("dedupe_key") @db.VarChar(64)
  inputHash             String @map("input_hash") @db.VarChar(64)
  currency              String @default("PHP") @db.VarChar(3)
  totalQuantity         Int? @map("total_quantity")
  actualWeightKg        Decimal? @map("actual_weight_kg") @db.Decimal(12, 3)
  volumetricWeightKg    Decimal? @map("volumetric_weight_kg") @db.Decimal(12, 3)
  submittedWeightKg     Decimal? @map("submitted_weight_kg") @db.Decimal(12, 3)
  pricingWeightKg       Decimal? @map("pricing_weight_kg") @db.Decimal(12, 3)
  estimateSumFreight    Decimal? @map("estimate_sum_freight") @db.Decimal(12, 2)
  baseFreightPreVat     Decimal? @map("base_freight_pre_vat") @db.Decimal(12, 2)
  freightVat            Decimal? @map("freight_vat") @db.Decimal(12, 2)
  codCollectible        Decimal? @map("cod_collectible") @db.Decimal(12, 2)
  codFeePreVat          Decimal? @map("cod_fee_pre_vat") @db.Decimal(12, 2)
  codFeeVat             Decimal? @map("cod_fee_vat") @db.Decimal(12, 2)
  insuranceKnowledge    InsuranceKnowledge @default(UNKNOWN) @map("insurance_knowledge")
  insuranceFee          Decimal? @map("insurance_fee") @db.Decimal(12, 2)
  estimatedTotal        Decimal? @map("estimated_total") @db.Decimal(12, 2)
  jtCode                String? @map("jt_code")
  jtMessage             String? @map("jt_message")
  originSnapshot        Json @map("origin_snapshot")
  destinationSnapshot   Json @map("destination_snapshot")
  packageSnapshot       Json @map("package_snapshot")
  responseSnapshot      Json? @map("response_snapshot")
  attempts              Int @default(0)
  nextAttemptAt         DateTime? @map("next_attempt_at") @db.Timestamptz(3)
  completedAt           DateTime? @map("completed_at") @db.Timestamptz(3)
  createdAt             DateTime @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt             DateTime @updatedAt @map("updated_at") @db.Timestamptz(3)
```

Generate with `prisma migrate dev --create-only --name add_jt_cargo_cost`; rename to `20261201130000_add_jt_cargo_cost` if needed. Run `prisma format`, `prisma validate`, `prisma generate`.

- [ ] **Step 4: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run prisma/schema/jt-cargo-cost.spec.ts
git add small-house-commerce/backend/prisma
git commit -m "feat(jt): add cost snapshot and profile schema"
```

---

### Task 3: Package and weight input builder

**Files:**
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-package-input.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-package-input.spec.ts`

**Interfaces:**
- Consumes: order lines with SKU `packageWeight/productWeight/packageWidth/packageHeight/packageDepth`.
- Produces: `buildPackageInput(lines)` returning `{ ok, totalQuantity, actualWeightKg, volumetricWeightKg, submittedWeightKg, packages, missing }`.

- [ ] **Step 1: Write failing tests**

```ts
import { describe, expect, it } from 'vitest';
import { buildPackageInput } from './jt-package-input.js';

const sku = {
  packageWeight: 10,
  productWeight: 8,
  packageWidth: 50,
  packageHeight: 40,
  packageDepth: 30,
};

describe('buildPackageInput', () => {
  it('uses volume weight when it exceeds actual weight', () => {
    const result = buildPackageInput([{ quantity: 1, sku }]);
    expect(result).toMatchObject({
      ok: true,
      totalQuantity: 1,
      actualWeightKg: '10.000',
      volumetricWeightKg: '12.000',
      submittedWeightKg: '12.000',
    });
  });

  it('sums chargeable weight across units without pre-rounding', () => {
    const result = buildPackageInput([{ quantity: 2, sku: { ...sku, packageWeight: 12.1 } }]);
    expect(result.ok).toBe(true);
    expect(result.submittedWeightKg).toBe('24.200');
  });

  it('falls back to product weight only for the weight field', () => {
    const result = buildPackageInput([{ quantity: 1, sku: { ...sku, packageWeight: null } }]);
    expect(result.actualWeightKg).toBe('8.000');
  });

  it('refuses to invent a package when a dimension or weight is missing', () => {
    const result = buildPackageInput([{ quantity: 1, sku: { ...sku, packageWidth: null } }]);
    expect(result).toMatchObject({ ok: false });
    expect(result.missing).toContain('packageWidth');
  });

  it('keeps an empty line list invalid rather than defaulting to one parcel', () => {
    const result = buildPackageInput([]);
    expect(result).toMatchObject({ ok: false, totalQuantity: 0 });
  });
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-package-input.spec.ts
```

- [ ] **Step 3: Implement**

```ts
export interface CostPackageLine {
  quantity: number;
  sku: {
    packageWeight?: number | null;
    productWeight?: number | null;
    packageWidth?: number | null;
    packageHeight?: number | null;
    packageDepth?: number | null;
  };
}

export interface PackageInput {
  ok: boolean;
  totalQuantity: number;
  actualWeightKg: string | null;
  volumetricWeightKg: string | null;
  submittedWeightKg: string | null;
  packages: Array<{ quantity: number; actualWeightKg: string; volumetricWeightKg: string; chargeableWeightKg: string }>;
  missing: string[];
}

const fixed3 = (value: number) => value.toFixed(3);

export function buildPackageInput(lines: CostPackageLine[]): PackageInput {
  const totalQuantity = lines.reduce((sum, line) => sum + Math.max(0, line.quantity), 0);
  const missing = new Set<string>();
  const packages: PackageInput['packages'] = [];
  let actual = 0;
  let volumetric = 0;
  for (const line of lines) {
    const weight = line.sku.packageWeight ?? line.sku.productWeight;
    if (!(weight && weight > 0)) missing.add('packageWeight');
    for (const key of ['packageWidth', 'packageHeight', 'packageDepth'] as const) {
      if (!(line.sku[key] && line.sku[key]! > 0)) missing.add(key);
    }
    if (missing.size || line.quantity <= 0) continue;
    const volume = (line.sku.packageWidth! * line.sku.packageHeight! * line.sku.packageDepth!) / 5000;
    const chargeable = Math.max(weight!, volume);
    for (let unit = 0; unit < line.quantity; unit += 1) {
      actual += weight!;
      volumetric += volume;
      packages.push({
        quantity: 1,
        actualWeightKg: fixed3(weight!),
        volumetricWeightKg: fixed3(volume),
        chargeableWeightKg: fixed3(chargeable),
      });
    }
  }
  const ok = totalQuantity > 0 && missing.size === 0;
  return {
    ok,
    totalQuantity,
    actualWeightKg: ok ? fixed3(actual) : null,
    volumetricWeightKg: ok ? fixed3(volumetric) : null,
    submittedWeightKg: ok ? fixed3(packages.reduce((sum, p) => sum + Number(p.chargeableWeightKg), 0)) : null,
    packages,
    missing: [...missing].sort(),
  };
}
```

- [ ] **Step 4: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-package-input.spec.ts
git add small-house-commerce/backend/src/modules/jt-cargo/jt-package-input.ts small-house-commerce/backend/src/modules/jt-cargo/jt-package-input.spec.ts
git commit -m "feat(jt): compute package chargeable weight without defaults"
```

---

### Task 4: PSGC to J&T address mapping

**Files:**
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-address-mapper.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-address-mapper.spec.ts`

**Interfaces:**
- Consumes: Prisma `JtAddressMapping`.
- Produces: `psgcKey(province, city, barangay)`, `addressCandidates(province, city, barangay)`, `JtAddressMapper.candidatesFor(...)`.

- [ ] **Step 1: Write failing tests**

```ts
import { describe, expect, it, vi } from 'vitest';
import {
  addressCandidates,
  JtAddressMapper,
  psgcKey,
} from './jt-address-mapper.js';

describe('addressCandidates', () => {
  it('transforms province and city spaces into the J&T hyphen dictionary', () => {
    expect(addressCandidates('Metro Manila', 'Quezon City', 'Quezon City CPO')[1]).toEqual({
      province: 'METRO-MANILA',
      city: 'QUEZON-CITY',
      area: 'QUEZON CITY CPO',
    });
  });

  it('preserves barangay punctuation and spaces', () => {
    expect(addressCandidates('Bulacan', 'Balagtas', 'Borol 1st')[0].area).toBe('BOROL 1ST');
  });

  it('is deterministic and capped', () => {
    expect(addressCandidates('Davao del Sur', 'Davao City', 'Matina Crossing').length).toBeLessThanOrEqual(2);
  });
});

describe('JtAddressMapper', () => {
  it('uses an explicit mapping before candidates', async () => {
    const prisma = { jtAddressMapping: { findUnique: vi.fn(async () => ({
      status: 'MANUAL_VERIFIED', jtProvince: 'METRO-MANILA',
      jtCity: 'QUEZON-CITY', jtArea: 'QUEZON CITY CPO',
    })) } };
    const mapper = new JtAddressMapper(prisma as never);
    const result = await mapper.candidatesFor('Metro Manila', 'Quezon City', 'Quezon City CPO');
    expect(result.mapping).toMatchObject({ status: 'MANUAL_VERIFIED' });
    expect(result.candidates).toEqual([{
      province: 'METRO-MANILA',
      city: 'QUEZON-CITY',
      area: 'QUEZON CITY CPO',
    }]);
  });

  it('returns candidates when no explicit mapping exists', async () => {
    const prisma = { jtAddressMapping: { findUnique: vi.fn(async () => null) } };
    const mapper = new JtAddressMapper(prisma as never);
    const result = await mapper.candidatesFor('Metro Manila', 'Quezon City', null);
    expect(result.mapping).toBeNull();
    expect(result.candidates.length).toBeGreaterThan(0);
  });
});

describe('psgcKey', () => {
  it('normalizes case and surrounding whitespace', () => {
    expect(psgcKey(' metro manila ', 'quezon city', null)).toBe(
      psgcKey('METRO MANILA', 'QUEZON CITY', null),
    );
  });
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-address-mapper.spec.ts
```

- [ ] **Step 3: Implement**

```ts
import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';

const clean = (value: string | null | undefined) =>
  (value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

export function psgcKey(
  province: string,
  city: string,
  barangay: string | null | undefined,
): string {
  return createHash('sha256')
    .update([clean(province), clean(city), clean(barangay)].join('|'))
    .digest('hex');
}

function hyphenated(value: string): string {
  return clean(value).replace(/\s+/g, '-');
}

export function addressCandidates(
  province: string,
  city: string,
  barangay: string | null | undefined,
) {
  return [
    { province: clean(province), city: clean(city), area: clean(barangay) },
    { province: hyphenated(province), city: hyphenated(city), area: clean(barangay) },
  ];
}

@Injectable()
export class JtAddressMapper {
  constructor(private readonly prisma: PrismaService) {}

  async candidatesFor(province: string, city: string, barangay: string | null | undefined) {
    const mapping = await this.prisma.jtAddressMapping.findUnique({
      where: { psgcKey: psgcKey(province, city, barangay) },
    });
    if (mapping && mapping.status !== 'DISABLED') {
      return {
        mapping,
        candidates: [{
          province: mapping.jtProvince,
          city: mapping.jtCity,
          area: mapping.jtArea,
        }],
      };
    }
    return { mapping: null, candidates: addressCandidates(province, city, barangay) };
  }
}
```

- [ ] **Step 4: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-address-mapper.spec.ts
git add small-house-commerce/backend/src/modules/jt-cargo/jt-address-mapper.ts small-house-commerce/backend/src/modules/jt-cargo/jt-address-mapper.spec.ts
git commit -m "feat(jt): map PSGC addresses to J&T dictionary values"
```

---

### Task 5: Aging-cost client and amount classification

**Files:**
- Modify: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.client.ts`
- Modify: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.client.spec.ts`
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-cost-breakdown.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-cost-breakdown.spec.ts`

**Interfaces:**
- Consumes: signing helpers and `JtCargoConfig` cost fields.
- Produces: `JtCargoClient.quote(input)`; `classifyQuote`; `computeCostBreakdown`.

- [ ] **Step 1: Write failing tests**

Client test:

```ts
it('signs the business digest and sends the profile enums', async () => {
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe(
      'https://openapi.jtcargo.com.ph/webopenplatformapi/api/agingCost/get',
    );
    const body = String(init.body);
    expect(body).not.toContain('+');
    expect(body).toContain('customerCode=CUSTOMER-SYNTHETIC');
    return new Response(JSON.stringify({ code: 1, msg: 'success', data: {
      estimateSumFreight: '85', estimateCustomerCost: '85', estimateInsuranceCost: '0',
    } }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new JtCargoClient({ ...config, customerCode: 'CUSTOMER-SYNTHETIC', passwordCipher: 'A'.repeat(32) });
  await expect(client.quote({
    paymentType: 1, expressType: 'SC', weight: '5.0', totalQuantity: 1,
    sendProv: 'BULACAN', sendCity: 'BALAGTAS', sendArea: 'BOROL 1ST',
    receiveProv: 'METRO-MANILA', receiveCity: 'QUEZON-CITY', receiveArea: 'QUEZON CITY CPO',
    deliveryType: '101', goodsType: 'bm000005',
  })).resolves.toMatchObject({ estimateCustomerCost: '85' });
});

it('does not call the cost endpoint without cost credentials', async () => {
  vi.stubGlobal('fetch', vi.fn());
  const client = new JtCargoClient(config);
  await expect(client.quote({} as never)).rejects.toMatchObject({ kind: 'BUSINESS_AUTH' });
});
```

Breakdown test:

```ts
describe('computeCostBreakdown', () => {
  const rates = { freightVatRate: '0.12', codFeeRate: '0.03', codFeeVatRate: '0.12' };

  it('adds VAT and COD fee for a COD order', () => {
    const result = computeCostBreakdown(
      { baseFreightPreVat: '85', insuranceKnowledge: 'UNKNOWN', insuranceFee: null },
      rates,
      { paymentMethod: 'COD', codCollectible: '3499' },
    );
    expect(result).toMatchObject({
      baseFreightPreVat: '85.00',
      freightVat: '10.20',
      codCollectible: '3499.00',
      codFeePreVat: '104.97',
      codFeeVat: '12.60',
      insuranceKnowledge: 'UNKNOWN',
      insuranceFee: null,
    });
    expect(result.estimatedTotal).toBe('212.77');
  });

  it('does not charge COD on an online order', () => {
    const result = computeCostBreakdown(
      { baseFreightPreVat: '85', insuranceKnowledge: 'UNKNOWN', insuranceFee: null },
      rates,
      { paymentMethod: 'SUNRATE', codCollectible: '3499' },
    );
    expect(result.codFeePreVat).toBe('0.00');
    expect(result.codFeeVat).toBe('0.00');
  });

  it('includes an actual insurance fee only when insured', () => {
    const result = computeCostBreakdown(
      { baseFreightPreVat: '85', insuranceKnowledge: 'INSURED', insuranceFee: '20' },
      rates,
      { paymentMethod: 'COD', codCollectible: '0' },
    );
    expect(result.insuranceFee).toBe('20.00');
    expect(result.estimatedTotal).toBe('115.20');
  });
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cargo.client.spec.ts src/modules/jt-cargo/jt-cost-breakdown.spec.ts
```

- [ ] **Step 3: Implement client quote**

Add `JtAgingCostInput` and `JtAgingCostData` types. In `quote`:

```ts
if (!this.config.costEnabled || !this.config.customerCode || !this.config.passwordCipher) {
  throw new JtCargoError('BUSINESS_AUTH', '', 'J&T cost credentials are not configured');
}
const businessDigest = jtBusinessDigest(
  this.config.customerCode,
  this.config.passwordCipher,
  this.config.privateKey,
);
const payload = { ...input, customerCode: this.config.customerCode, digest: businessDigest };
const bizContent = JSON.stringify(payload);
```

Reuse the same transport/classification path as `trace`, with endpoint `/webopenplatformapi/api/agingCost/get`.

`classifyQuote(data)`:

```ts
export function classifyQuote(data: JtAgingCostData): {
  status: 'SUCCESS' | 'RATE_UNAVAILABLE' | 'AMOUNT_MISMATCH';
  baseFreightPreVat: string | null;
} {
  const customer = data.estimateCustomerCost;
  const sum = data.estimateSumFreight;
  if (customer != null && sum != null && Number(customer) !== Number(sum)) {
    return { status: 'AMOUNT_MISMATCH', baseFreightPreVat: null };
  }
  const value = String(customer ?? sum ?? '');
  const numeric = Number(value);
  if (!value || !Number.isFinite(numeric) || numeric <= 0) {
    return { status: 'RATE_UNAVAILABLE', baseFreightPreVat: null };
  }
  return { status: 'SUCCESS', baseFreightPreVat: value };
}
```

- [ ] **Step 4: Implement breakdown**

Use `Prisma.Decimal` with `ROUND_HALF_UP` and two decimal places. Insurance only when `INSURED` and non-null. `estimatedTotal` sums six components. Return all as fixed two-decimal strings.

- [ ] **Step 5: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cargo.client.spec.ts src/modules/jt-cargo/jt-cost-breakdown.spec.ts
git add small-house-commerce/backend/src/modules/jt-cargo
git commit -m "feat(jt): quote aging cost and split freight, VAT and COD"
```

---

### Task 6: Freeze cost inputs and enqueue snapshots

**Files:**
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-cost-input.service.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-cost-input.service.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.module.ts`

**Interfaces:**
- Consumes: Prisma, `InventoryService.defaultWarehouse`, package builder, config.
- Produces: `enqueueInitial(tx, orderId)`, `enqueueFulfillment(tx, shipmentId)`, `inputHashFor(input)`.

- [ ] **Step 1: Write failing tests**

```ts
import { describe, expect, it, vi } from 'vitest';
import { JtCostInputService, inputHashFor } from './jt-cost-input.service.js';

const costTree = {
  'jtCargo.costEnabled': 'true',
  'jtCargo.customerCode': 'CUSTOMER-SYNTHETIC',
  'jtCargo.passwordCipher': 'A'.repeat(32),
  'jtCargo.freightVatRate': '0.12',
  'jtCargo.codFeeRate': '0.03',
  'jtCargo.codFeeVatRate': '0.12',
};

function configService(tree: Record<string, string> = costTree) {
  return { get: (key: string) => tree[key] } as never;
}

const inventory = { defaultWarehouse: vi.fn(async () => ({ id: 'wh-1' })) } as never;

function txWith(order: unknown, profile: unknown) {
  return {
    order: { findUnique: vi.fn(async () => order) },
    jtWarehouseProfile: { findUnique: vi.fn(async () => profile) },
    shippingCostEstimate: { create: vi.fn(async ({ data }: any) => data) },
  };
}

const validSku = {
  packageWeight: 5, productWeight: 4,
  packageWidth: 30, packageHeight: 20, packageDepth: 10,
};

const validOrder = {
  id: 'order-1',
  shippingAddress: { province: 'Metro Manila', city: 'Quezon City', barangay: 'CPO', postalCode: '1100' },
  items: [{ quantity: 1, sku: validSku }],
  payments: [],
  grandTotal: '100',
};

const activeProfile = { id: 'profile-1', status: 'ACTIVE' };

describe('JtCostInputService.enqueueInitial', () => {
  it('does nothing when cost is disabled', async () => {
    const service = new JtCostInputService({} as never, inventory, configService({}));
    await expect(service.enqueueInitial({} as never, 'order-1')).resolves.toBeNull();
  });

  it('marks an unconfigured warehouse without calling any quote', async () => {
    const tx = txWith(validOrder, null);
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueInitial(tx as never, 'order-1');
    expect(row).toMatchObject({ status: 'PROFILE_UNCONFIGURED' });
  });

  it('stores only routing address fields in the destination snapshot', async () => {
    const tx = txWith({
      ...validOrder,
      shippingAddress: {
        province: 'Metro Manila', city: 'Quezon City', barangay: 'CPO', postalCode: '1100',
        fullName: 'Shopper', phone: '0900', streetAddress: 'Secret St',
      },
    }, activeProfile);
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueInitial(tx as never, 'order-1');
    expect(JSON.stringify(row?.destinationSnapshot)).not.toContain('Shopper');
    expect(JSON.stringify(row?.destinationSnapshot)).not.toContain('Secret St');
  });

  it('marks missing package data instead of creating a default parcel', async () => {
    const tx = txWith({
      ...validOrder,
      items: [{ quantity: 1, sku: { ...validSku, packageWeight: null, packageWidth: null } }],
    }, activeProfile);
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueInitial(tx as never, 'order-1');
    expect(row).toMatchObject({ status: 'MISSING_PACKAGE_DATA' });
  });

  it('hashes identical inputs identically and different inputs differently', () => {
    expect(inputHashFor({ a: 1, b: 'x' })).toBe(inputHashFor({ b: 'x', a: 1 }));
    expect(inputHashFor({ a: 1 })).not.toBe(inputHashFor({ a: 2 }));
  });
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cost-input.service.spec.ts
```

- [ ] **Step 3: Implement**

`inputHashFor` uses a stable recursive key sort and SHA-256.

`enqueueInitial`:

1. Return null unless `costEnabled`.
2. Load order with `shippingAddress`, `items: { include: { sku: true } }`, `payments: { take: 1, orderBy: createdAt asc }`.
3. Resolve plan warehouse with `inventory.defaultWarehouse(tx)`.
4. Load active profile by `warehouseId`; absent or non-ACTIVE writes `PROFILE_UNCONFIGURED`.
5. Build packages from order lines with `buildPackageInput`.
6. If not ok writes `MISSING_PACKAGE_DATA`.
7. `destinationSnapshot` only `{ province, city, barangay, postalCode }`.
8. `originSnapshot` only `{ warehouseId, province, city, area }` from profile; no credential.
9. `packageSnapshot` is the packages + missing fields.
10. `codCollectible` is `order.grandTotal` only when the first payment method is `COD`, else `0`.
11. `dedupeKey` SHA-256 of `${orderId}|${phase}|${inputHash}`; `inputHash` from origin/destination/package/COD/payment.
12. Create row with `status: PENDING`, `nextAttemptAt: new Date()` only when profile ACTIVE and packages OK; otherwise final status.

`enqueueFulfillment` loads the Shipment with warehouse, order, items with orderItem + sku, and repeats the same snapshot logic using shipment quantities. Use `actualWeight` from the Qianyi payload only when a later implementation explicitly stores it; this plan uses catalog package weights and records `weightSource: "CATALOG"` in `packageSnapshot`.

Use `create`; catch `P2002` on `dedupeKey` and return the existing row.

- [ ] **Step 4: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cost-input.service.spec.ts
git add small-house-commerce/backend/src/modules/jt-cargo
git commit -m "feat(jt): freeze cost inputs and queue snapshots"
```

---

### Task 7: Cost worker with profile, mapping and amount gates

**Files:**
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-cost.service.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-cost.service.spec.ts`
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-cost.scheduler.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-cost.scheduler.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.module.ts`

**Interfaces:**
- Consumes: `JtCargoClient.quote`, `JtAddressMapper`, `computeCostBreakdown`, `JtCargoConfig`.
- Produces: `JtCostService.processPending(now)`, `JtCostService.recheck(orderId)`, `JtCostScheduler.health()`.

- [ ] **Step 1: Write failing processor tests**

```ts
import { describe, expect, it, vi } from 'vitest';
import { JtCostService } from './jt-cost.service.js';

function config() {
  return {
    enabled: true,
    costEnabled: true,
    baseUrl: 'https://openapi.jtcargo.com.ph',
    apiAccount: 'api-account-synthetic',
    privateKey: 'p'.repeat(32),
    timeoutMs: 10_000,
    customerCode: 'CUSTOMER-SYNTHETIC',
    passwordCipher: 'A'.repeat(32),
    freightVatRate: '0.12',
    codFeeRate: '0.03',
    codFeeVatRate: '0.12',
  };
}

function fixture(overrides: Record<string, unknown> = {}) {
  const row = {
    id: 'estimate-1', orderId: 'order-1', shipmentId: null, phase: 'INITIAL',
    status: 'PENDING', attempts: 0, dedupeKey: 'd', inputHash: 'h',
    originSnapshot: { warehouseId: 'wh-1', province: 'BULACAN', city: 'BALAGTAS', area: 'BOROL 1ST' },
    destinationSnapshot: { province: 'Metro Manila', city: 'Quezon City', barangay: 'CPO', postalCode: '1100' },
    packageSnapshot: { submittedWeightKg: '5.000', totalQuantity: 1 },
    codCollectible: '0', ...overrides,
  };
  const prisma = {
    shippingCostEstimate: {
      findMany: vi.fn(async () => [row]),
      updateMany: vi.fn(async () => ({ count: 1 })),
      update: vi.fn(async ({ data }: any) => ({ ...row, ...data })),
      create: vi.fn(async ({ data }: any) => data),
    },
    jtWarehouseProfile: { findUnique: vi.fn(async () => ({
      id: 'profile-1', status: 'ACTIVE', paymentType: 1, expressType: 'SC',
      deliveryType: '101', goodsType: 'bm000005', sendProvince: 'BULACAN',
      sendCity: 'BALAGTAS', sendArea: 'BOROL 1ST', currency: 'PHP',
    })) },
    jtAddressMapping: { findUnique: vi.fn(async () => null), upsert: vi.fn() },
  };
  const mapper = { candidatesFor: vi.fn(async () => ({
    mapping: null,
    candidates: [{ province: 'METRO-MANILA', city: 'QUEZON-CITY', area: 'CPO' }],
  })) };
  const client = { quote: vi.fn(async () => ({ estimateCustomerCost: '85', estimateSumFreight: '85' })) };
  return { prisma, mapper, client, row };
}

describe('JtCostService.processPending', () => {
  it('does not send a profile-unconfigured row', async () => {
    const f = fixture();
    f.prisma.jtWarehouseProfile.findUnique = vi.fn(async () => null);
    const service = new JtCostService(f.prisma as never, f.client as never, f.mapper as never, config());
    await service.processPending(new Date());
    expect(f.client.quote).not.toHaveBeenCalled();
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'PROFILE_UNCONFIGURED' }),
    }));
  });

  it('stores a successful quote with breakdown', async () => {
    const f = fixture();
    const service = new JtCostService(f.prisma as never, f.client as never, f.mapper as never, config());
    await service.processPending(new Date());
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'SUCCESS', baseFreightPreVat: '85.00', submittedWeightKg: '5.000' }),
    }));
  });

  it('marks a zero quote unavailable without retrying', async () => {
    const f = fixture();
    f.client.quote = vi.fn(async () => ({ estimateCustomerCost: '0', estimateSumFreight: '0' }));
    const service = new JtCostService(f.prisma as never, f.client as never, f.mapper as never, config());
    await service.processPending(new Date());
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'RATE_UNAVAILABLE' }),
    }));
  });

  it('retries only a transport failure', async () => {
    const f = fixture();
    f.client.quote = vi.fn(async () => { throw { kind: 'TRANSPORT', retryable: true }; });
    const service = new JtCostService(f.prisma as never, f.client as never, f.mapper as never, config());
    await service.processPending(new Date());
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'PENDING', nextAttemptAt: expect.any(Date) }),
    }));
  });

  it('persists AUTO_VERIFIED mapping after a successful candidate', async () => {
    const f = fixture();
    const service = new JtCostService(f.prisma as never, f.client as never, f.mapper as never, config());
    await service.processPending(new Date());
    expect(f.prisma.jtAddressMapping.upsert).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cost.service.spec.ts
```

- [ ] **Step 3: Implement processor**

Key rules:

- `processPending` selects `PENDING`, `nextAttemptAt <= now`, take 20, order by `createdAt,id`.
- Claim with `updateMany` where `id`, `status=PENDING`, `nextAttemptAt <= now`; set `nextAttemptAt=now+10min` and `attempts increment 1`. Skip unless `count===1`.
- Load warehouse profile by `originSnapshot.warehouseId`; absent/non-ACTIVE -> final `PROFILE_UNCONFIGURED`.
- `buildPackageInput` was already applied; if `submittedWeightKg` null -> final `MISSING_PACKAGE_DATA`.
- `candidatesFor`; if no candidates -> final `ADDRESS_UNMAPPED`.
- Try each candidate at most once. `quote` input:

```ts
{
  paymentType: profile.paymentType,
  expressType: profile.expressType,
  weight: submittedWeightKg,
  totalQuantity: packageSnapshot.totalQuantity,
  sendProv: candidate.province,
  sendCity: candidate.city,
  sendArea: candidate.area,
  receiveProv: destination.rawProvince,
  receiveCity: destination.rawCity,
  receiveArea: destination.rawBarangay,
  deliveryType: profile.deliveryType,
  goodsType: profile.goodsType,
}
```

Wait: J&T address fields must be J&T dictionary values for the destination too, not raw PSGC. `candidatesFor` should be called twice: origin candidates come from profile (already J&T values), destination candidates from PSGC. For each destination candidate, try quote; `originSnapshot` values are already J&T. The test fixture simplifies. Implementation must call destination mapper and loop its candidates; origin profile values are authoritative.

- On J&T `ADDRESS matching failed` code `145003066`, continue next candidate; if exhausted -> `ADDRESS_UNMAPPED`.
- `classifyQuote`; `SUCCESS` -> compute breakdown with config rates and row.payment/cod; `AMOUNT_MISMATCH`/`RATE_UNAVAILABLE` -> final.
- Success persists mapping `AUTO_VERIFIED` for the exact PSGC key and chosen destination values.
- `API_ERROR` includes J&T code/message truncated; no credentials.
- retryable failures: if attempts >= 5 -> `API_ERROR`, else `PENDING` with exponential backoff capped 6 h.
- Never update order/shipping totals.

- [ ] **Step 4: Implement scheduler and module wiring**

`JtCostScheduler` uses `OnModuleInit`/`OnApplicationShutdown`, `TICK_MS=30_000`, skips `NODE_ENV=test`, calls `processPending`. `health()` returns enabled, last success, last error, counts:

```ts
{
  pending: count(PENDING),
  unconfigured: count(PROFILE_UNCONFIGURED),
  unmapped: count(ADDRESS_UNMAPPED),
  unavailable: count(RATE_UNAVAILABLE),
}
```

Test scheduler `tick` calls processor and that disabled skips.

Register `JtCostInputService`, `JtCostService`, `JtAddressMapper`, `JtCostScheduler`; export `JtCostInputService` and `JtCostService`.

- [ ] **Step 5: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cost.service.spec.ts src/modules/jt-cargo/jt-cost.scheduler.spec.ts
pnpm --dir "$BACKEND" build
git add small-house-commerce/backend/src/modules/jt-cargo
git commit -m "feat(jt): quote and persist cost snapshots with explicit gates"
```

---

### Task 8: Enqueue at confirmation, Qianyi outbound and manual ship

**Files:**
- Modify: `small-house-commerce/backend/src/modules/orders/orders.service.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/orders.module.ts`
- Modify: `small-house-commerce/backend/src/modules/qianyi/qianyi-inbound.service.ts`
- Modify: `small-house-commerce/backend/src/modules/qianyi/qianyi.module.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/orders.service.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/qianyi/qianyi-inbound.service.spec.ts`

**Interfaces:**
- Consumes: `JtCostInputService`.
- Produces: confirmation and outbound transactions insert snapshot rows without external calls.

- [ ] **Step 1: Write failing integration tests**

First extend the `createHarness` options in `orders.service.spec.ts` and append the mock as the eighth `OrdersService` constructor argument:

```ts
function createHarness(options: {
  skus?: Record<string, unknown>;
  metaCapi?: { enqueuePurchase: (...args: unknown[]) => Promise<boolean> };
  jtCost?: { enqueueInitial: (...args: unknown[]) => Promise<unknown>; enqueueFulfillment: (...args: unknown[]) => Promise<unknown> };
} = {}) {
  // ...existing harness body...
  const service = new OrdersService(
    prisma as never,
    inventory as unknown as InventoryService,
    customerRisk as never,
    { resolve: vi.fn(async () => null) } as never,
    promotions as never,
    backInStock as never,
    metaCapi as never,
    options.jtCost as never,
  );
  return { service, prisma, tx, inventory, customerRisk, promotions, backInStock };
}
```

Add this test:

```ts
it('queues an initial cost snapshot inside confirmation, not an HTTP call', async () => {
  const jtCost = {
    enqueueInitial: vi.fn(async () => ({ id: 'estimate-1' })),
    enqueueFulfillment: vi.fn(),
  };
  const { service, prisma } = createHarness({ jtCost });
  prisma.order.findUnique.mockResolvedValue({
    id: 'order-1',
    orderNumber: 'PH100001',
    orderStatus: 'NEW',
    confirmationStatus: 'UNCONFIRMED',
    customerClassification: 'NEW',
    customerId: 'cust-1',
  });
  await service.confirm('order-1', 'op-1');
  expect(jtCost.enqueueInitial).toHaveBeenCalledWith(expect.anything(), 'order-1');
});
```

For manual ship, extend the existing test `creates a shipment, flips to SHIPPING, consumes reservations and writes notes/history` (around line 500): change `createHarness()` to `createHarness({ jtCost })` with the same mock shape, and after the existing assertions add:

```ts
expect(jtCost.enqueueFulfillment).toHaveBeenCalledWith(tx, 'ship-1');
```

In `qianyi-inbound.service.spec.ts`, extend `build` so it accepts the cost mock and passes it as the fifth constructor argument:

```ts
function build(enabled = true, jtCost?: { enqueueFulfillment: (...args: unknown[]) => Promise<unknown> }) {
  const prisma = { $transaction: vi.fn(), $queryRaw: vi.fn(async () => []), order: { findUnique: vi.fn(async () => null) } };
  return {
    prisma,
    service: new QianyiInboundService(
      prisma as never,
      {} as never,
      {} as never,
      config(enabled),
      jtCost as never,
    ),
  };
}
```

Add a unit test for the outbound hook method that both outbound paths call:

```ts
it('queues a cost snapshot for the created outbound shipment', async () => {
  const jtCost = { enqueueFulfillment: vi.fn(async () => ({})) };
  const { service } = build(true, jtCost);
  await service.queueOutboundCost(tx as never, 'shipment-1');
  expect(jtCost.enqueueFulfillment).toHaveBeenCalledWith(tx, 'shipment-1');
});
```

The test pins delegation; the outbound integration itself remains covered by the existing Qianyi inbound suite and the call sites are asserted in Step 3.

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/orders/orders.service.spec.ts src/modules/qianyi/qianyi-inbound.service.spec.ts
```

- [ ] **Step 3: Wire the enqueue calls**

`OrdersService` constructor: add `@Optional() private readonly jtCost?: JtCostInputService`. In `confirm`, after `this.qianyi?.enqueue(tx, 'PUSH_ORDER', orderId)`:

```ts
await this.jtCost?.enqueueInitial(tx, orderId);
```

Also add it to the draft-conversion branch that creates a `CONFIRMED` order around `this.qianyi?.enqueue(tx, 'PUSH_ORDER', created.id)`.

In `ship`, after the `tx.shipment.create` and before returning:

```ts
await this.jtCost?.enqueueFulfillment(tx, shipment.id);
```

`QianyiInboundService` constructor: add `@Optional() private readonly jtCost?: JtCostInputService`. Add one hook method used by both branches:

```ts
async queueOutboundCost(tx: Prisma.TransactionClient, shipmentId: string): Promise<void> {
  await this.jtCost?.enqueueFulfillment(tx, shipmentId);
}
```

After `tx.shipment.create`, call `await this.queueOutboundCost(tx, shipment.id)`. In the branch that reuses a manual shipment, call `await this.queueOutboundCost(tx, box.id)`.

`OrdersModule` imports `JtCargoModule`; `QianyiModule` imports `JtCargoModule`. `JtCargoModule` exports `JtCostInputService`.

- [ ] **Step 4: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/orders/orders.service.spec.ts src/modules/qianyi/qianyi-inbound.service.spec.ts
pnpm --dir "$BACKEND" build
git add small-house-commerce/backend/src/modules/orders small-house-commerce/backend/src/modules/qianyi
git commit -m "feat(jt): queue cost snapshots on confirm and outbound"
```

---

### Task 9: Cost summaries in admin list, detail and API

**Files:**
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-cost-summary.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-cost-summary.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/orders.service.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/admin/orders.controller.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/orders.service.workbench.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/admin/orders.controller.spec.ts`

**Interfaces:**
- Consumes: `ShippingCostEstimate` rows.
- Produces: `summarizeOrderCosts(rows)`; `OrdersService.list(query, currentUserId, includeCost)`; `OrdersService.get(orderId, includeCost)`; `costSummary` and `costBreakdown` fields.

- [ ] **Step 1: Write failing summary tests**

```ts
import { describe, expect, it } from 'vitest';
import { summarizeOrderCosts } from './jt-cost-summary.js';

const row = (overrides: Record<string, unknown>) => ({
  id: 'e1', orderId: 'o1', shipmentId: null, phase: 'INITIAL', status: 'SUCCESS',
  createdAt: new Date('2026-05-01T00:00:00Z'), estimatedTotal: '100.00', currency: 'PHP',
  insuranceKnowledge: 'UNKNOWN', insuranceFee: null, baseFreightPreVat: '85.00',
  freightVat: '10.20', codFeePreVat: '0', codFeeVat: '0', codCollectible: '0',
  jtCode: null, jtMessage: null, ...overrides,
});

describe('summarizeOrderCosts', () => {
  it('prefers the latest successful fulfillment per shipment', () => {
    const result = summarizeOrderCosts([
      row({ id: 'i1', phase: 'INITIAL', estimatedTotal: '90' }),
      row({ id: 'f1', phase: 'FULFILLMENT', shipmentId: 's1', estimatedTotal: '120' }),
      row({ id: 'f2', phase: 'FULFILLMENT', shipmentId: 's1', estimatedTotal: '125', createdAt: new Date('2026-05-02T00:00:00Z') }),
    ]);
    expect(result.estimatedTotal).toBe('125.00');
    expect(result.phase).toBe('FULFILLMENT');
  });

  it('sums the latest successful fulfillment of multiple shipments', () => {
    const result = summarizeOrderCosts([
      row({ phase: 'FULFILLMENT', shipmentId: 's1', estimatedTotal: '100' }),
      row({ phase: 'FULFILLMENT', shipmentId: 's2', estimatedTotal: '80' }),
      row({ id: 'old', phase: 'INITIAL', estimatedTotal: '500' }),
    ]);
    expect(result.estimatedTotal).toBe('180.00');
  });

  it('shows the failure state instead of zero when nothing succeeded', () => {
    const result = summarizeOrderCosts([
      row({ status: 'PROFILE_UNCONFIGURED', estimatedTotal: null, baseFreightPreVat: null }),
    ]);
    expect(result.status).toBe('PROFILE_UNCONFIGURED');
    expect(result.estimatedTotal).toBeNull();
  });

  it('flags insurance unknown even when freight is known', () => {
    const result = summarizeOrderCosts([row({ insuranceKnowledge: 'UNKNOWN' })]);
    expect(result.insuranceKnowledge).toBe('UNKNOWN');
  });
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cost-summary.spec.ts
```

- [ ] **Step 3: Implement summary**

Group by `shipmentId`, pick latest `SUCCESS` by `createdAt` then id. For an unshipped order use the latest INITIAL. For a shipped order whose fulfillment failed, expose the latest fulfillment failure and the latest INITIAL separately; the summary status follows the applicable phase. Sum the chosen per-shipment totals. Expose the chosen row's breakdown for CSV. Every monetary string is two decimals.

- [ ] **Step 4: Wire list and detail**

`OrdersService.list` gains `includeCost = false`. When true, after loading page rows, query:

```ts
this.prisma.shippingCostEstimate.findMany({
  where: { orderId: { in: ids } },
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
})
```

Attach `costSummary` per order. Never call `getOrder` per row.

`OrdersService.get` gains `includeCost = false`; query estimates for the one order and attach `costEstimates` and `costSummary`.

Controller:

```ts
@Get()
@Permissions('ORDER_VIEW_ALL')
async list(
  @Query(new ZodValidationPipe(orderQuerySchema)) query: OrderQuery,
  @CurrentUser() user: { userId: string },
) {
  const includeCost = await this.permissions.has(user.userId, 'REPORT_PROFIT_VIEW');
  return this.ordersService.list(query, user.userId, includeCost);
}

@Get(':id')
@Permissions('ORDER_VIEW_ALL')
async get(
  @Param('id') id: string,
  @CurrentUser() user: { userId: string },
) {
  const includeCost = await this.permissions.has(user.userId, 'REPORT_PROFIT_VIEW');
  return this.ordersService.get(id, includeCost);
}
```

Preserve the existing `orderQuerySchema` import and `ZodValidationPipe`. `PermissionsService.has(userId, code)` already exists and returns a boolean.

`get` similarly checks `REPORT_PROFIT_VIEW`.

Tests must assert that an `ORDER_VIEW_ALL`-only user receives no cost fields.

- [ ] **Step 5: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cost-summary.spec.ts src/modules/orders
pnpm --dir "$BACKEND" build
git add small-house-commerce/backend/src/modules/jt-cargo small-house-commerce/backend/src/modules/orders
git commit -m "feat(jt): expose cost summaries to permitted admins"
```

---

### Task 10: Profile, mapping and recheck admin APIs

**Files:**
- Create: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo-cost-admin.controller.ts`
- Test: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo-cost-admin.controller.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/admin/orders.controller.ts`
- Modify: `small-house-commerce/backend/src/modules/orders/admin/orders.controller.spec.ts`
- Modify: `small-house-commerce/backend/src/modules/jt-cargo/jt-cargo.module.ts`

**Interfaces:**
- Consumes: Prisma, `JtCostService.recheck`.
- Produces:
  - `GET/PUT /api/v1/admin/jt-cargo/warehouse-profiles`
  - `GET/POST/PUT /api/v1/admin/jt-cargo/address-mappings`
  - `POST /api/v1/admin/orders/:id/shipping-cost/recheck`

- [ ] **Step 1: Write failing metadata tests**

In `jt-cargo-cost-admin.controller.spec.ts`:

```ts
import { Reflect } from 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS_KEY } from '../auth/permissions.decorator.js';
import { JtCargoCostAdminController } from './jt-cargo-cost-admin.controller.js';

describe('JtCargoCostAdminController', () => {
  it('protects profile and mapping edits with SYSTEM_SETTINGS_EDIT', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, JtCargoCostAdminController))
      .toEqual(['SYSTEM_SETTINGS_EDIT']);
  });
});
```

In `orders.controller.spec.ts`:

```ts
it('rechecks shipping cost with ORDER_CONFIRM and never touches totals', async () => {
  expect(
    Reflect.getMetadata(PERMISSIONS_KEY, AdminOrdersController.prototype.recheckShippingCost),
  ).toEqual(['ORDER_CONFIRM']);
  const cost = { recheck: vi.fn(async () => ({ id: 'estimate-3' })) };
  const controller = new AdminOrdersController(
    { confirm: vi.fn(), updateStatus: vi.fn(), list: vi.fn(), get: vi.fn() } as never,
    {} as never,
    { record: vi.fn() } as never,
    { list: vi.fn(), accept: vi.fn() } as never,
    { has: vi.fn(async () => true) } as never,
    cost as never,
  );
  await controller.recheckShippingCost('order-1');
  expect(cost.recheck).toHaveBeenCalledWith('order-1');
});
```

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo/jt-cargo-cost-admin.controller.spec.ts
```

- [ ] **Step 3: Implement controller**

Profile PUT accepts only:

```text
status: ACTIVE | UNCONFIGURED | DISABLED
currency: PHP
paymentType: int
expressType: string
deliveryType: string
goodsType: string
sendProvince/sendCity/sendArea: string
```

No secret fields. Mapping POST/PUT accepts the PSGC three names, J&T three names and status.

Add the recheck route to `AdminOrdersController` rather than the J&T controller, because its path lives under `admin/orders`:

```ts
@Post(':id/shipping-cost/recheck')
@Permissions('ORDER_CONFIRM')
async recheckShippingCost(@Param('id') id: string) {
  if (!this.jtCost) throw new ServiceUnavailableException('J&T cost is not configured');
  return this.jtCost.recheck(id);
}
```

Add `@Optional() private readonly jtCost?: JtCostService` as the last constructor argument. `JtCostService.recheck` creates a `MANUAL_RECHECK` PENDING snapshot by re-fencing the order's current inputs; it never mutates order totals.

Register `JtCargoCostAdminController` in `JtCargoModule` and add `JtCargoModule` to `OrdersModule` imports if it is not already there from the enqueue task.

- [ ] **Step 4: Run and commit**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo
pnpm --dir "$BACKEND" build
git add small-house-commerce/backend/src/modules/jt-cargo
git commit -m "feat(jt): expose cost profiles, mappings and manual recheck"
```

---

### Task 11: Admin cost column, panel, CSV and settings maintenance

**Files:**
- Modify: `small-house-commerce/frontend/src/lib/admin-api.ts`
- Modify: `small-house-commerce/frontend/src/lib/admin-api.orders.spec.ts`
- Modify: `small-house-commerce/frontend/src/components/admin/orders/workbench/columns.ts`
- Modify: `small-house-commerce/frontend/src/components/admin/orders/workbench/OrderTable.tsx`
- Create: `small-house-commerce/frontend/src/components/admin/orders/workbench/LogisticsCostPanel.tsx`
- Test: `small-house-commerce/frontend/src/components/admin/orders/workbench/LogisticsCostPanel.spec.tsx`
- Modify: `small-house-commerce/frontend/src/components/admin/orders/workbench/OrderDrawer.tsx`
- Modify: `small-house-commerce/frontend/src/app/admin/(shell)/orders/[id]/page.tsx`
- Modify: `small-house-commerce/frontend/src/app/admin/(shell)/orders/page.tsx`
- Modify: `small-house-commerce/frontend/src/app/admin/(shell)/orders/page.spec.tsx`
- Modify: `small-house-commerce/frontend/src/app/admin/(shell)/settings/jt-cargo/page.tsx`
- Test: extend `small-house-commerce/frontend/src/app/admin/(shell)/settings/jt-cargo/page.spec.tsx`
- Modify: `small-house-commerce/frontend/src/i18n/zh.ts`
- Modify: `small-house-commerce/frontend/src/i18n/en.ts`

**Interfaces:**
- Consumes: backend `costSummary`, `costEstimates`, endpoints.
- Produces: `AdminCostSummary`, `AdminCostEstimate`; `cost` column; `LogisticsCostPanel`; CSV fields; settings profile/mapping sections.

- [ ] **Step 1: Write failing cost UI tests**

`LogisticsCostPanel.spec.tsx`:

```tsx
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LogisticsCostPanel } from './LogisticsCostPanel';

const estimate = {
  id: 'e1', phase: 'INITIAL', status: 'SUCCESS', currency: 'PHP',
  estimatedTotal: '100.00', baseFreightPreVat: '85.00', freightVat: '10.20',
  codCollectible: '0', codFeePreVat: '0', codFeeVat: '0',
  insuranceKnowledge: 'UNKNOWN', insuranceFee: null,
  originSnapshot: { warehouseId: 'wh-1', province: 'BULACAN' },
  destinationSnapshot: { province: 'METRO-MANILA' },
  packageSnapshot: { submittedWeightKg: '5.000', totalQuantity: 1 },
  jtCode: null, jtMessage: null, createdAt: '2026-05-01T00:00:00Z',
};

it('shows known total and insurance unknown', () => {
  render(<LogisticsCostPanel estimates={[estimate]} summary={null} onRecheck={vi.fn()} t={(key) => key} />);
  expect(screen.getByText(/100\.00/)).toBeTruthy();
  expect(screen.getByText(/orders_cost_insurance_unknown/)).toBeTruthy();
});

it('shows an explicit failure instead of zero', () => {
  render(<LogisticsCostPanel estimates={[{
    ...estimate, status: 'PROFILE_UNCONFIGURED', estimatedTotal: null,
  }]} summary={null} onRecheck={vi.fn()} t={(key) => key} />);
  expect(screen.getByText(/PROFILE_UNCONFIGURED/)).toBeTruthy();
  expect(screen.queryByText(/0\.00/)).toBeNull();
});
```

`orders/page.spec.tsx`:

```tsx
it('renders a cost column and exports fixed cost fields', async () => {
  // data row gains costSummary: { status: 'SUCCESS', estimatedTotal: '100.00', ... }
  expect(screen.getByText('100.00')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'orders_export' }));
  const csv = lastDownloadedCsv();
  expect(csv).toContain('initial_cost_status');
  expect(csv).toContain('insurance_knowledge');
});
```

Use the existing export test helpers; if the page spec has none, intercept `URL.createObjectURL` and read the Blob text.

- [ ] **Step 2: Run and verify failure**

```bash
pnpm --dir "$FRONTEND" exec vitest run \
  src/components/admin/orders/workbench/LogisticsCostPanel.spec.tsx \
  'src/app/admin/(shell)/orders/page.spec.tsx'
```

- [ ] **Step 3: Add types and client methods**

```ts
export type AdminCostStatus =
  | "PENDING" | "SUCCESS" | "PROFILE_UNCONFIGURED" | "ADDRESS_UNMAPPED"
  | "MISSING_PACKAGE_DATA" | "RATE_UNAVAILABLE" | "AMOUNT_MISMATCH" | "API_ERROR";

export interface AdminCostSummary {
  status: AdminCostStatus;
  phase: "INITIAL" | "FULFILLMENT" | "MANUAL_RECHECK" | null;
  currency: string;
  estimatedTotal: string | null;
  insuranceKnowledge: "UNKNOWN" | "NOT_INSURED" | "INSURED";
  baseFreightPreVat: string | null;
  freightVat: string | null;
  codFeePreVat: string | null;
  codFeeVat: string | null;
  insuranceFee: string | null;
  warehouse: string | null;
  failureMessage: string | null;
}
```

Add `costSummary: AdminCostSummary | null` to `AdminOrderListRow`; add `costEstimates?: AdminCostEstimate[]` and `costSummary?` to `AdminOrderDetail`.

Methods:

```ts
recheckShippingCost: (orderId: string) =>
  adminAuthedFetch(`/api/v1/admin/orders/${encodeURIComponent(orderId)}/shipping-cost/recheck`, { method: "POST" }),
getJtWarehouseProfiles: () => adminAuthedFetch("/api/v1/admin/jt-cargo/warehouse-profiles"),
updateJtWarehouseProfile: (id: string, body: unknown) =>
  adminAuthedFetch(`/api/v1/admin/jt-cargo/warehouse-profiles/${id}`, { method: "PUT", body: JSON.stringify(body) }),
getJtAddressMappings: () => adminAuthedFetch("/api/v1/admin/jt-cargo/address-mappings"),
saveJtAddressMapping: (body: unknown, id?: string) =>
  adminAuthedFetch(
    id ? `/api/v1/admin/jt-cargo/address-mappings/${id}` : "/api/v1/admin/jt-cargo/address-mappings",
    { method: id ? "PUT" : "POST", body: JSON.stringify(body) },
  ),
```

- [ ] **Step 4: Add the column and table cell**

In `columns.ts`, add `"cost"` to `WorkbenchColumnKey`, register:

```ts
{ key: "cost", labelKey: "orders_col_est_cost", width: 132, align: "right" },
```

Default visible; the operator can hide it. Do not reuse the old hidden `ship` placeholder. In `OrderTable`, render:

```tsx
const cost = row.costSummary;
if (!cost) return <span className="text-ink-muted">—</span>;
if (cost.status !== "SUCCESS" || cost.estimatedTotal == null) {
  return <span className="text-[11px] font-semibold text-promo">{cost.status}</span>;
}
return (
  <span className="tabular-nums">
    ₱{pesoExact(cost.estimatedTotal)}
    {cost.insuranceKnowledge === "UNKNOWN" ? <span className="ml-1 text-[10px] text-ink-muted">*</span> : null}
  </span>
);
```

The page hides the column when `!hasPermission("REPORT_PROFIT_VIEW")`.

- [ ] **Step 5: Add the panel to drawer and detail**

Panel rows:

- phase and timestamp;
- status or total;
- base freight, VAT, COD collectible, COD fee, COD VAT, insurance, total;
- warehouse and package summary;
- J&T code/message when failed;
- recheck button when `canRecheck` (`ORDER_CONFIRM`);
- no raw payload.

In `OrderDrawer`, render under the J&T tracking block for each shipment; `onRecheck` calls `adminApi.recheckShippingCost(orderId)` then `onChanged()`.

In the detail page, render below shipments; `onRecheck` calls the API then `refetch()`.

- [ ] **Step 6: Extend CSV**

Add exactly these machine fields to the existing current-page export, unlocalized:

```text
initial_cost_status
initial_estimated_total
fulfillment_cost_status
fulfillment_estimated_total
base_freight_pre_vat
freight_vat
cod_fee_pre_vat
cod_fee_vat
insurance_knowledge
insurance_fee
cost_warehouse
cost_currency
```

Values come from the row's `costSummary` and per-phase summary fields. Empty when unavailable. No per-row API calls.

- [ ] **Step 7: Extend the settings page**

The page from the tracking plan gains:

- cost enabled/last success/last error/pending/unconfigured/unmapped/unavailable counts;
- a warehouse profile table with status, currency, J&T enums, origin address and edit action;
- an address mapping table with PSGC three fields, J&T three fields, status and add/edit actions;
- an explicit note that credentials are server-only.

Tests: loading, error, unconfigured Davao visible, saving a profile sends only non-secret fields, mapping form rejects an empty J&T area when PSGC barangay exists.

- [ ] **Step 8: Run tests and commit**

```bash
pnpm --dir "$FRONTEND" exec vitest run \
  src/lib/admin-api.orders.spec.ts \
  src/components/admin/orders/workbench/LogisticsCostPanel.spec.tsx \
  'src/app/admin/(shell)/orders/page.spec.tsx' \
  'src/components/admin/orders/workbench' \
  'src/app/admin/(shell)/settings/jt-cargo'
git add small-house-commerce/frontend/src/lib small-house-commerce/frontend/src/components/admin/orders small-house-commerce/frontend/src/app/admin small-house-commerce/frontend/src/i18n
git commit -m "feat(jt): show cost estimates and maintenance in admin"
```

---

### Task 12: Full verification and release gate

**Files:** none.

- [ ] **Step 1: Run all cost-targeted backend and frontend tests**

```bash
pnpm --dir "$BACKEND" exec vitest run src/modules/jt-cargo src/modules/orders src/modules/qianyi
pnpm --dir "$FRONTEND" exec vitest run \
  src/lib/admin-api.orders.spec.ts \
  src/components/admin/orders \
  'src/app/admin/(shell)/orders' \
  'src/app/admin/(shell)/settings/jt-cargo'
```

- [ ] **Step 2: Full suites and builds**

```bash
pnpm --dir "$BACKEND" test
pnpm --dir "$BACKEND" build
pnpm --dir "$FRONTEND" test
pnpm --dir "$FRONTEND" build
```

Report every failure by name, including unrelated pre-existing failures. Do not claim green without fresh output.

- [ ] **Step 3: Migration verification on disposable PostgreSQL**

Run both tracking and cost migrations on a fresh database and on a copy of the current production schema. Each must apply once, in timestamp order, with no manual `_prisma_migrations` edits. Keep the container name and evidence outside the repository; drop the container afterwards.

- [ ] **Step 4: Security and scope scan**

```bash
git grep -n -E 'J[0-9]{8,}|[a-f0-9]{32}|[0-9]{10,24}' HEAD -- small-house-commerce/backend small-house-commerce/frontend | grep -v node_modules || true
git diff --check $(git merge-base origin/main HEAD)..HEAD
```

Verify no real customer code, password cipher, private key, UUID, contract rate, production quote amount, recipient PII or exact private commercial rate appears in the public branch. Synthetic test values must be visibly synthetic.

- [ ] **Step 5: Product-scope regression checks**

- Confirm order totals and customer shipping remain unchanged by a successful or failed quote.
- Confirm an online order never accrues COD fee.
- Confirm `PH-DAVAO-01` remains `PROFILE_UNCONFIGURED` until an authorised Davao profile is supplied by operations.
- Confirm recheck creates a new row and leaves prior rows intact.
- Confirm the cost switch can be enabled independently of the trace switch.

- [ ] **Step 6: Release gate, no deployment**

Re-read the latest production HEAD and applied migration list. Ensure both new migrations are later than the latest production migration. Check recent 2–5 minutes of checkout, confirm, order and draft traffic; if a shopper is active, wait. Both switches remain false until a separate explicit release authorization. Do not push, open a PR, deploy, migrate production or flip a switch in this task.

---

## Out of Scope

- Actual invoice reconciliation or carrier billing import.
- Davao-specific credentials or contract rates.
- J&T direct order creation or cancellation.
- Customer-facing cost display.
- Changing checkout shipping or order totals.
- Multi-account secret-provider abstraction.
