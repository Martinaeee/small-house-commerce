import { Inject, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JtAddressMapper, psgcKey } from './jt-address-mapper.js';
import {
  JtCargoClient,
  type JtAgingCostData,
  type JtAgingCostInput,
} from './jt-cargo.client.js';
import type { JtCargoConfig } from './jt-cargo.config.js';
import { computeCostBreakdown, classifyQuote, type InsuranceKnowledge } from './jt-cost-breakdown.js';
import { contractFreightForFlat } from './jt-contract-rates.js';
import { expressZoneForProvince } from './jt-express-rates.js';
import {
  decideRouting,
  routingPiecesFromSnapshot,
  type RoutingDecision,
} from './jt-routing.js';
import { JtCostInputService } from './jt-cost-input.service.js';

/** DI token so the worker and the HTTP client share one read config object. */
export const JT_CARGO_CONFIG = 'JT_CARGO_CONFIG';

/** How many due rows one tick claims. */
const BATCH_SIZE = 20;
/** Lease applied at claim time; also the recovery delay after a crash. */
const CLAIM_LEASE_MS = 10 * 60_000;
/** First retry delay; doubles per attempt. */
const BASE_BACKOFF_MS = 60_000;
/** Retries never wait longer than this, even after many attempts. */
const MAX_BACKOFF_MS = 6 * 60 * 60_000;
/** Retryable failures are final after this many attempts. */
const MAX_ATTEMPTS = 5;
/** J&T business code for "ADDRESS matching failed". */
const ADDRESS_MATCH_FAILED_CODE = '145003066';

/** Truncation for persisted/health diagnostics; never contains credentials. */
const MAX_ERROR_CHARS = 500;

export interface CostTickResult {
  processed: number;
  succeeded: number;
  failed: number;
  authPaused: boolean;
  error: string | null;
}

interface RowOutcome {
  succeeded: boolean;
  auth: boolean;
  error: string | null;
}

type SettledStatus =
  | 'PROFILE_UNCONFIGURED'
  | 'ADDRESS_UNMAPPED'
  | 'MISSING_PACKAGE_DATA'
  | 'RATE_UNAVAILABLE'
  | 'AMOUNT_MISMATCH'
  | 'API_ERROR';

type JsonObject = Record<string, unknown>;

type FrozenQuoteOrigin = {
  province: string;
  city: string;
  area: string;
  paymentType: number;
  expressType: string;
  deliveryType: string;
  goodsType: string;
};

function hasFrozenQuoteProfile(origin: JsonObject): origin is JsonObject & FrozenQuoteOrigin {
  return (
    typeof origin.paymentType === 'number' &&
    Number.isInteger(origin.paymentType) &&
    ['province', 'city', 'area', 'expressType', 'deliveryType', 'goodsType'].every((key) => {
      const value = origin[key];
      return typeof value === 'string' && value.trim() !== '';
    })
  );
}

function asObject(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

/**
 * Numeric text for a Decimal/string/null cell. Blank or non-numeric values are
 * treated as missing rather than coerced to zero.
 */
function decimalText(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  return Number.isFinite(Number(text)) ? text : null;
}

function errorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const raw = (error as { code?: unknown }).code;
  if (raw == null) return null;
  const text = String(raw).trim();
  return text || null;
}

function errorMessage(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const raw = (error as { message?: unknown }).message;
  if (raw == null) return null;
  const text = String(raw).trim();
  return text || null;
}

function isRetryable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as { retryable?: unknown; kind?: unknown };
  return (
    value.retryable === true ||
    value.kind === 'TRANSPORT' ||
    value.kind === 'SERVER'
  );
}

function isAddressMatchFailure(error: unknown): boolean {
  return errorCode(error) === ADDRESS_MATCH_FAILED_CODE;
}

function isAuthFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const kind = (error as { kind?: unknown }).kind;
  return kind === 'AUTH' || kind === 'BUSINESS_AUTH';
}

/** Non-secret `code: message` diagnostic for health. */
function describeError(error: unknown): string | null {
  const code = errorCode(error);
  const message = errorMessage(error);
  if (code && message) return `${code}: ${message}`;
  return message ?? code;
}

function truncate(value: string | null, limit: number): string | null {
  return value ? value.slice(0, limit) : null;
}

function backoffMs(attempt: number): number {
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempt - 1));
}

function quoteSnapshot(data: JtAgingCostData): Prisma.InputJsonObject {
  return {
    estimateCustomerCost: decimalText(data.estimateCustomerCost),
    estimateSumFreight: decimalText(data.estimateSumFreight),
    estimateInsuranceCost: decimalText(data.estimateInsuranceCost),
  };
}

/**
 * Queries J&T's aging-cost endpoint for queued snapshots and persists the
 * result. The worker only ever writes `shipping_cost_estimates`: customer
 * shipping, order totals and payments are out of bounds.
 *
 * Every failure is explicit. Profile and address gates write a named final
 * status, zero/mismatched rates are final without retry, and only transport or
 * server failures retry with capped exponential backoff.
 */
@Injectable()
export class JtCostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly client: JtCargoClient,
    private readonly mapper: JtAddressMapper,
    @Inject(JT_CARGO_CONFIG) private readonly config: JtCargoConfig,
    @Optional()
    @Inject(JtCostInputService)
    private readonly input?: JtCostInputService,
  ) {}

  /**
   * Re-fences the order's current inputs as a MANUAL_RECHECK snapshot. The
   * row is queued for the normal worker; history is never overwritten.
   */
  async recheck(orderId: string, operatorId?: string) {
    if (!this.input) {
      throw new Error('J&T cost input service is unavailable');
    }
    return operatorId
      ? this.input.enqueueManualRecheck(orderId, operatorId)
      : this.input.enqueueManualRecheck(orderId);
  }

  async processPending(now: Date = new Date()): Promise<CostTickResult> {
    const result: CostTickResult = {
      processed: 0,
      succeeded: 0,
      failed: 0,
      authPaused: false,
      error: null,
    };
    const due = await this.prisma.shippingCostEstimate.findMany({
      where: { status: 'PENDING', nextAttemptAt: { lte: now } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: BATCH_SIZE,
    });

    for (const row of due) {
      // The conditional update is the claim: two workers may read the same
      // row, but only the one whose update matches the still-PENDING, still-
      // due predicate may act on it.
      const claim = await this.prisma.shippingCostEstimate.updateMany({
        where: { id: row.id, status: 'PENDING', nextAttemptAt: { lte: now } },
        data: {
          nextAttemptAt: new Date(now.getTime() + CLAIM_LEASE_MS),
          attempts: { increment: 1 },
        },
      });
      if (claim.count !== 1) continue;

      result.processed += 1;
      const attempt = row.attempts + 1;
      let outcome: RowOutcome;
      try {
        outcome = await this.processRow(row, now, attempt);
      } catch (error) {
        // One unexpected row failure must not abort the rest of the batch.
        // The claim already incremented `attempts`; treat it as a transport
        // failure and let the normal backoff/attempt cap decide.
        outcome = { succeeded: false, auth: false, error: describeError(error) };
        try {
          await this.fail(row.id, now, attempt, {
            retryable: true,
            message: describeError(error) ?? 'cost row processing failed',
          });
        } catch {
          // The claim lease keeps the row reserved for a later tick.
        }
      }

      if (outcome.succeeded) result.succeeded += 1;
      else result.failed += 1;
      if (outcome.error) result.error = truncate(outcome.error, MAX_ERROR_CHARS);
      if (outcome.auth) {
        // Authentication failures pause the worker; never burn the remaining
        // backlog into API_ERROR while the credentials are known to be bad.
        result.authPaused = true;
        break;
      }
    }
    return result;
  }

  private async processRow(
    row: Prisma.ShippingCostEstimateModel,
    now: Date,
    attempt: number,
  ): Promise<RowOutcome> {
    const origin = asObject(row.originSnapshot);
    const destination = asObject(row.destinationSnapshot);
    const snapshot = asObject(row.packageSnapshot);

    const warehouseId =
      typeof origin.warehouseId === 'string' ? origin.warehouseId : null;
    const profile = warehouseId
      ? await this.prisma.jtWarehouseProfile.findUnique({
          where: { warehouseId },
          // Current configuration is an enablement gate only, never quote input.
          select: { status: true },
        })
      : null;
    if (!profile || profile.status !== 'ACTIVE') {
      await this.settle(
        row.id,
        now,
        'PROFILE_UNCONFIGURED',
        { jtMessage: 'warehouse profile is not active' },
      );
      return {
        succeeded: false,
        auth: false,
        error: 'PROFILE_UNCONFIGURED: warehouse profile is not active',
      };
    }

    // Older/incomplete snapshots must be re-fenced with a manual recheck,
    // never silently completed using a profile edited after they were queued.
    if (!hasFrozenQuoteProfile(origin)) {
      await this.settle(row.id, now, 'PROFILE_UNCONFIGURED', {
        jtMessage: 'frozen warehouse quote fields are missing',
      });
      return {
        succeeded: false,
        auth: false,
        error: 'PROFILE_UNCONFIGURED: frozen warehouse quote fields are missing',
      };
    }

    const submittedWeight = snapshot.submittedWeightKg ?? row.submittedWeightKg;
    if (submittedWeight == null || String(submittedWeight).trim() === '') {
      await this.settle(
        row.id,
        now,
        'MISSING_PACKAGE_DATA',
        { jtMessage: 'submitted weight is missing' },
      );
      return {
        succeeded: false,
        auth: false,
        error: 'MISSING_PACKAGE_DATA: submitted weight is missing',
      };
    }

    const totalQuantity =
      typeof snapshot.totalQuantity === 'number'
        ? snapshot.totalQuantity
        : row.totalQuantity ?? 0;
    const paymentMethod =
      typeof snapshot.paymentMethod === 'string' ? snapshot.paymentMethod : '';

    const province = String(destination.province ?? '');
    const city = String(destination.city ?? '');
    const barangay =
      destination.barangay == null ? null : String(destination.barangay);

    const { mapping, candidates } = await this.mapper.candidatesFor(
      province,
      city,
      barangay,
    );
    if (!candidates || candidates.length === 0) {
      await this.settle(row.id, now, 'ADDRESS_UNMAPPED', {
        jtMessage: 'no destination candidate matched',
      });
      return {
        succeeded: false,
        auth: false,
        error: 'ADDRESS_UNMAPPED: no destination candidate matched',
      };
    }

    for (const candidate of candidates) {
      let data: JtAgingCostData;
      try {
        data = await this.client.quote(
          this.quoteInput(
            origin,
            candidate,
            String(submittedWeight),
            totalQuantity,
          ),
        );
      } catch (error) {
        // A matching failure is per-candidate; a transport or business error
        // is not, so it settles the row immediately.
        if (isAddressMatchFailure(error)) continue;
        await this.fail(row.id, now, attempt, error);
        return {
          succeeded: false,
          auth: isAuthFailure(error),
          error: describeError(error),
        };
      }

      const classified = classifyQuote(data);
      if (classified.status !== 'SUCCESS') {
        await this.prisma.shippingCostEstimate.update({
          where: { id: row.id },
          data: {
            status: classified.status,
            // The raw quote stays diagnosable in estimateSumFreight and the
            // response snapshot, but a rejected quote (zero rate or amount
            // mismatch) never carries a cost component. Writing the customer
            // estimate here would persist the Davao "0.00" as if it were a
            // price; SUCCESS is the only path that fills these columns.
            estimateSumFreight: decimalText(data.estimateSumFreight),
            baseFreightPreVat: null,
            freightVat: null,
            codFeePreVat: null,
            codFeeVat: null,
            insuranceFee: null,
            estimatedTotal: null,
            responseSnapshot: quoteSnapshot(data),
            nextAttemptAt: null,
            completedAt: now,
          },
        });
        return {
          succeeded: false,
          auth: false,
          error: `${classified.status}: J&T returned no valid rate`,
        };
      }

      // Contract mode: the system rate card matches the contract flat price
      // for parcels billed at 5kg or less but inflates the per-kg tiers, so
      // freight is priced from the contract table. The destination's 5kg
      // quote (whose flat equals the contract flat) identifies the zone; the
      // live quote above stays in the response snapshot as evidence.
      let baseFreightPreVat = classified.baseFreightPreVat as string;
      let probe: JtAgingCostData | null = null;
      let contractEvidence: Prisma.InputJsonObject | null = null;
      let routing: RoutingDecision | null = null;
      if (this.config.contractRates) {
        try {
          probe = await this.client.quote(
            this.quoteInput(origin, candidate, '5', totalQuantity),
          );
        } catch (error) {
          if (isAddressMatchFailure(error)) continue;
          await this.fail(row.id, now, attempt, error);
          return {
            succeeded: false,
            auth: isAuthFailure(error),
            error: describeError(error),
          };
        }
        const probeClassified = classifyQuote(probe);
        const contractFreight =
          probeClassified.status === 'SUCCESS'
            ? contractFreightForFlat(
                this.config.contractRates,
                probeClassified.baseFreightPreVat as string,
                String(submittedWeight),
              )
            : null;
        if (!contractFreight) {
          await this.prisma.shippingCostEstimate.update({
            where: { id: row.id },
            data: {
              status: 'RATE_UNAVAILABLE',
              estimateSumFreight: decimalText(data.estimateSumFreight),
              baseFreightPreVat: null,
              freightVat: null,
              codFeePreVat: null,
              codFeeVat: null,
              insuranceFee: null,
              estimatedTotal: null,
              responseSnapshot: {
                quote: quoteSnapshot(data),
                zoneProbe: quoteSnapshot(probe),
                contract: { zone: null, reason: 'ZONE_UNIDENTIFIED' },
              },
              nextAttemptAt: null,
              completedAt: now,
            },
          });
          return {
            succeeded: false,
            auth: false,
            error: 'RATE_UNAVAILABLE: contract zone not identified',
          };
        }
        baseFreightPreVat = contractFreight.freight;
        contractEvidence = {
          zone: contractFreight.zone,
          billedWeightKg: contractFreight.billedWeightKg,
          probeFlat: probeClassified.baseFreightPreVat as string,
          freight: contractFreight.freight,
        };

        // Compare the contract freight with the small-parcel table price at
        // each carrier's own billable weight. Without the Express table (or
        // a mapped destination column) the row stays a Cargo estimate.
        if (this.config.expressRates) {
          routing = decideRouting({
            pieces: routingPiecesFromSnapshot(snapshot),
            expressRates: this.config.expressRates,
            expressZone: expressZoneForProvince(
              this.config.expressRates,
              province,
            ),
            cargo: {
              zone: contractFreight.zone,
              billedWeightKg: contractFreight.billedWeightKg,
              freight: contractFreight.freight,
            },
          });
        }
      }

      // Only an implicit candidate may be promoted; an explicit or manual
      // mapping is authoritative and must stay untouched.
      if (!mapping) {
        await this.persistAutoMapping(
          province,
          city,
          barangay,
          candidate,
          now,
        );
      }

      // An Express-routed row records the small-parcel table price as an
      // estimate only: no VAT or COD fee is added on top of it. Cargo stays
      // on the contract breakdown (freight + VAT + COD).
      const expressRouting =
        routing?.chosen === 'EXPRESS' ? routing.express : null;
      const costFields = expressRouting
        ? {
            baseFreightPreVat: expressRouting.fee,
            freightVat: null,
            codCollectible: null,
            codFeePreVat: null,
            codFeeVat: null,
            insuranceKnowledge: 'UNKNOWN' as InsuranceKnowledge,
            insuranceFee: null,
            estimatedTotal: expressRouting.fee,
          }
        : computeCostBreakdown(
            {
              baseFreightPreVat,
              // The SLA insurance estimate is not proof the parcel was insured.
              insuranceKnowledge: 'UNKNOWN',
              insuranceFee: null,
            },
            {
              freightVatRate: this.config.freightVatRate,
              codFeeRate: this.config.codFeeRate,
              codFeeVatRate: this.config.codFeeVatRate,
            },
            {
              paymentMethod,
              codCollectible: decimalText(row.codCollectible) ?? '0',
            },
          );

      await this.prisma.shippingCostEstimate.update({
        where: { id: row.id },
        data: {
          status: 'SUCCESS',
          totalQuantity: totalQuantity > 0 ? totalQuantity : null,
          submittedWeightKg: decimalText(submittedWeight),
          estimateSumFreight: decimalText(data.estimateSumFreight),
          baseFreightPreVat: costFields.baseFreightPreVat,
          freightVat: costFields.freightVat,
          codCollectible: costFields.codCollectible,
          codFeePreVat: costFields.codFeePreVat,
          codFeeVat: costFields.codFeeVat,
          insuranceKnowledge: costFields.insuranceKnowledge,
          insuranceFee: costFields.insuranceFee,
          estimatedTotal: costFields.estimatedTotal,
          jtCode: null,
          jtMessage: null,
          responseSnapshot: {
            jtAddress: {
              province: candidate.province,
              city: candidate.city,
              area: candidate.area,
            },
            quote: quoteSnapshot(data),
            ...(contractEvidence
              ? {
                  zoneProbe: quoteSnapshot(probe as JtAgingCostData),
                  contract: contractEvidence,
                }
              : {}),
            ...(routing
              ? { routing: routing as unknown as Prisma.InputJsonObject }
              : {}),
            ...(expressRouting
              ? { costBasis: 'EXPRESS_TABLE_ESTIMATE' }
              : {}),
          },
          nextAttemptAt: null,
          completedAt: now,
        },
      });
      return { succeeded: true, auth: false, error: null };
    }

    // Every candidate failed address matching.
    await this.settle(row.id, now, 'ADDRESS_UNMAPPED', {
      jtCode: ADDRESS_MATCH_FAILED_CODE,
      jtMessage: 'no destination candidate matched',
    });
    return {
      succeeded: false,
      auth: false,
      error: 'ADDRESS_UNMAPPED: no destination candidate matched',
    };
  }

  private quoteInput(
    origin: FrozenQuoteOrigin,
    candidate: { province: string; city: string; area: string },
    weight: string,
    totalQuantity: number,
  ): JtAgingCostInput {
    return {
      paymentType: origin.paymentType,
      expressType: origin.expressType,
      weight,
      totalQuantity,
      // All profile-derived request fields come from the hashed snapshot.
      // The live profile is only an ACTIVE gate; edits affect future rows.
      sendProv: origin.province,
      sendCity: origin.city,
      sendArea: origin.area,
      receiveProv: candidate.province,
      receiveCity: candidate.city,
      receiveArea: candidate.area,
      deliveryType: origin.deliveryType,
      goodsType: origin.goodsType,
    };
  }

  private async persistAutoMapping(
    province: string,
    city: string,
    barangay: string | null,
    candidate: { province: string; city: string; area: string },
    now: Date,
  ): Promise<void> {
    try {
      await this.prisma.jtAddressMapping.create({
        data: {
          psgcKey: psgcKey(province, city, barangay),
          psgcProvince: province,
          psgcCity: city,
          psgcBarangay: barangay,
          jtProvince: candidate.province,
          jtCity: candidate.city,
          jtArea: candidate.area,
          status: 'AUTO_VERIFIED',
          verifiedAt: now,
        },
      });
    } catch {
      // A mapping write must never discard a successful quote. A P2002 means
      // another row (possibly MANUAL_VERIFIED or DISABLED) already owns this
      // PSGC key; the requirement is to keep that row untouched.
    }
  }

  private async fail(
    id: string,
    now: Date,
    attempt: number,
    error: unknown,
  ): Promise<void> {
    const code = truncate(errorCode(error), 64);
    const message = truncate(errorMessage(error), 500);

    if (isRetryable(error) && attempt < MAX_ATTEMPTS) {
      await this.prisma.shippingCostEstimate.update({
        where: { id },
        data: {
          status: 'PENDING',
          nextAttemptAt: new Date(now.getTime() + backoffMs(attempt)),
          jtCode: code,
          jtMessage: message,
        },
      });
      return;
    }

    await this.prisma.shippingCostEstimate.update({
      where: { id },
      data: {
        status: 'API_ERROR',
        jtCode: code,
        jtMessage: message,
        nextAttemptAt: null,
        completedAt: now,
      },
    });
  }

  private async settle(
    id: string,
    now: Date,
    status: SettledStatus,
    extra: JsonObject = {},
  ): Promise<void> {
    await this.prisma.shippingCostEstimate.update({
      where: { id },
      data: {
        status,
        nextAttemptAt: null,
        completedAt: now,
        ...extra,
      } as Prisma.ShippingCostEstimateUncheckedUpdateInput,
    });
  }
}
