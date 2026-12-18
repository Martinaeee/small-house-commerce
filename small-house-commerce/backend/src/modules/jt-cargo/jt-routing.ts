import { Prisma } from '../../generated/prisma/client.js';
import {
  expressFreightFor,
  type JtExpressTable,
  type JtExpressZone,
} from './jt-express-rates.js';

/**
 * Volumetric divisor for a J&T Express (small parcel) piece. The Express
 * billable weight is max(order actual weight, largest single-piece volume
 * weight) — not a sum. Cargo keeps its own per-piece /5000 accumulation.
 */
export const EXPRESS_VOLUMETRIC_DIVISOR = 3500;

export interface RoutingPiece {
  /** Per-piece actual weight in kg (snapshot decimal string). */
  actualWeightKg: string;
  /** Per-piece volume in cm³ (snapshot decimal string). */
  volumeCm3: string;
}

export interface RoutingCargo {
  zone: string;
  /** Billed whole kilograms (billed weight after ceiling). */
  billedWeightKg: number;
  /** Contract freight in PHP, before VAT. */
  freight: string;
}

export interface RoutingExpress {
  zone: JtExpressZone;
  billableWeightKg: string;
  chargeableGrams: number;
  fee: string;
  bandMaxGrams: number;
}

export type RoutingReason =
  | 'EXPRESS_LOWER'
  | 'TIE_EXPRESS'
  | 'CARGO_LOWER'
  | 'EXPRESS_ZONE_UNMAPPED'
  | 'EXPRESS_WEIGHT_UNAVAILABLE'
  | 'EXPRESS_OVER_LIMIT'
  | 'CARGO_PRICE_UNAVAILABLE';

export interface RoutingDecision {
  chosen: 'EXPRESS' | 'CARGO';
  reason: RoutingReason;
  cargo: RoutingCargo;
  express: RoutingExpress | null;
}

export interface RoutingInput {
  pieces: readonly RoutingPiece[] | null;
  expressRates: JtExpressTable;
  expressZone: JtExpressZone | null;
  cargo: RoutingCargo;
}

/**
 * Reads the per-piece weights/volumes frozen in a package snapshot. Returns
 * null for rows created before volumes were recorded: routing then stays on
 * the Cargo path instead of guessing a volume.
 */
export function routingPiecesFromSnapshot(
  snapshot: unknown,
): RoutingPiece[] | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const packages = (snapshot as { packages?: unknown }).packages;
  if (!Array.isArray(packages) || packages.length === 0) return null;
  const pieces: RoutingPiece[] = [];
  for (const entry of packages) {
    if (!entry || typeof entry !== 'object') return null;
    const record = entry as Record<string, unknown>;
    if (record.actualWeightKg == null || record.volumeCm3 == null) return null;
    pieces.push({
      actualWeightKg: String(record.actualWeightKg),
      volumeCm3: String(record.volumeCm3),
    });
  }
  return pieces;
}

/**
 * Express billable weight in kg: max(total actual weight, largest single-piece
 * volume ÷ 3500). Null when any piece is missing or unusable.
 */
export function expressBillableWeightKg(
  pieces: readonly RoutingPiece[],
): Prisma.Decimal | null {
  if (pieces.length === 0) return null;
  let totalActual = new Prisma.Decimal(0);
  let maxVolumetric = new Prisma.Decimal(0);
  for (const piece of pieces) {
    let actual: Prisma.Decimal;
    let volume: Prisma.Decimal;
    try {
      actual = new Prisma.Decimal(String(piece.actualWeightKg ?? '').trim());
      volume = new Prisma.Decimal(String(piece.volumeCm3 ?? '').trim());
    } catch {
      return null;
    }
    if (!actual.isFinite() || actual.lte(0)) return null;
    if (!volume.isFinite() || volume.lte(0)) return null;
    totalActual = totalActual.plus(actual);
    const volumetric = volume.dividedBy(EXPRESS_VOLUMETRIC_DIVISOR);
    if (volumetric.gt(maxVolumetric)) maxVolumetric = volumetric;
  }
  return totalActual.gte(maxVolumetric) ? totalActual : maxVolumetric;
}

/**
 * Picks the cheaper carrier at each carrier's own billable weight. A tie goes
 * to Express; a missing zone, missing piece data, or a weight beyond the
 * Express table falls back to Cargo without inventing a price.
 */
export function decideRouting(input: RoutingInput): RoutingDecision {
  const cargo: RoutingCargo = {
    zone: input.cargo.zone,
    billedWeightKg: input.cargo.billedWeightKg,
    freight: input.cargo.freight,
  };
  const fallback = (reason: RoutingReason): RoutingDecision => ({
    chosen: 'CARGO',
    reason,
    cargo,
    express: null,
  });

  if (!input.expressZone) return fallback('EXPRESS_ZONE_UNMAPPED');

  const billable = expressBillableWeightKg(input.pieces ?? []);
  if (!billable) return fallback('EXPRESS_WEIGHT_UNAVAILABLE');

  const grams = billable
    .times(1000)
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_CEIL)
    .toNumber();
  const freight = expressFreightFor(input.expressRates, input.expressZone, grams);
  if (!freight) return fallback('EXPRESS_OVER_LIMIT');

  let cargoFreight: Prisma.Decimal;
  try {
    cargoFreight = new Prisma.Decimal(String(input.cargo.freight ?? '').trim());
  } catch {
    return fallback('CARGO_PRICE_UNAVAILABLE');
  }
  if (!cargoFreight.isFinite() || cargoFreight.lte(0)) {
    return fallback('CARGO_PRICE_UNAVAILABLE');
  }

  const express: RoutingExpress = {
    zone: freight.zone,
    billableWeightKg: billable.toFixed(3),
    chargeableGrams: freight.chargeableGrams,
    fee: freight.fee,
    bandMaxGrams: freight.bandMaxGrams,
  };
  const expressFee = new Prisma.Decimal(freight.fee);
  if (expressFee.lt(cargoFreight)) {
    return { chosen: 'EXPRESS', reason: 'EXPRESS_LOWER', cargo, express };
  }
  if (expressFee.gt(cargoFreight)) {
    return { chosen: 'CARGO', reason: 'CARGO_LOWER', cargo, express };
  }
  return { chosen: 'EXPRESS', reason: 'TIE_EXPRESS', cargo, express };
}

export interface RoutingEvidence {
  /** `EXPRESS_TABLE_ESTIMATE` marks a table estimate awaiting real billing. */
  costBasis: string | null;
  routing: RoutingDecision | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Reads the routing comparison recorded on a cost response snapshot. */
export function routingEvidenceFromResponse(snapshot: unknown): RoutingEvidence {
  if (!isRecord(snapshot)) return { costBasis: null, routing: null };
  const routing = snapshot.routing;
  const validRouting =
    isRecord(routing) &&
    (routing.chosen === 'EXPRESS' || routing.chosen === 'CARGO') &&
    typeof routing.reason === 'string' &&
    isRecord(routing.cargo)
      ? (routing as unknown as RoutingDecision)
      : null;
  return {
    costBasis: typeof snapshot.costBasis === 'string' ? snapshot.costBasis : null,
    routing: validRouting,
  };
}
