import { Prisma } from '../../generated/prisma/client.js';

/**
 * Contract freight table (commercial data, supplied only through the
 * environment — never committed). J&T's system rate card for this account
 * matches the contract flat price for parcels billed at 5kg or less, but its
 * per-kg rates above 5kg are inflated. When the table is configured the cost
 * worker prices freight from it; the live quote is kept as evidence only.
 *
 * Zone identity is not derived from addresses: the destination's 5kg flat
 * price (the system flat matches the contract flat) selects the zone row.
 */
export interface JtContractTier {
  /** Highest billed weight (whole kg) this per-kg rate covers; null = open ended. */
  upto: number | null;
  /** Per-kg rate in PHP for the whole billed weight. */
  rate: string;
}

export interface JtContractZone {
  /** Flat price for a parcel billed at 5kg or less. */
  flat: string;
  /** Per-kg tiers above 5kg, ascending; the last one must be open ended. */
  tiers: JtContractTier[];
}

export type JtContractRates = Record<string, JtContractZone>;

export interface ParsedContractRates {
  rates: JtContractRates | null;
  /** Non-secret diagnostic; null when unconfigured or valid. */
  error: string | null;
}

export interface ContractFreight {
  zone: string;
  billedWeightKg: number;
  freight: string;
}

/** Billed weight at or below this uses the zone flat price. */
const FLAT_MAX_KG = 5;
const MAX_ZONES = 32;
const MAX_TIERS = 16;

function positiveNumber(value: unknown): boolean {
  if (typeof value !== 'number' && typeof value !== 'string') return false;
  const text = String(value).trim();
  if (!text) return false;
  const numeric = Number(text);
  return Number.isFinite(numeric) && numeric > 0;
}

function round2(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * Validates an already-decoded table. Every tier rate and flat must be
 * positive; tier bounds must ascend in whole kilograms and only the final tier
 * may be open ended.
 */
export function validateContractRates(value: unknown): ParsedContractRates {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { rates: null, error: 'contract rates must be a zone object' };
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0 || entries.length > MAX_ZONES) {
    return {
      rates: null,
      error: `contract rates need 1..${MAX_ZONES} zones`,
    };
  }

  const rates: JtContractRates = {};
  for (const [zone, raw] of entries) {
    if (!zone.trim()) {
      return { rates: null, error: 'contract rate zone name is empty' };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { rates: null, error: `zone ${zone} must be an object` };
    }
    const { flat, tiers } = raw as { flat?: unknown; tiers?: unknown };
    if (!positiveNumber(flat)) {
      return { rates: null, error: `zone ${zone} flat must be > 0` };
    }
    if (!Array.isArray(tiers) || tiers.length === 0 || tiers.length > MAX_TIERS) {
      return {
        rates: null,
        error: `zone ${zone} needs 1..${MAX_TIERS} tiers`,
      };
    }

    const parsedTiers: JtContractTier[] = [];
    let lastBound = 0;
    for (let index = 0; index < tiers.length; index += 1) {
      const tier = tiers[index] as { upto?: unknown; rate?: unknown };
      if (!tier || typeof tier !== 'object' || Array.isArray(tier)) {
        return {
          rates: null,
          error: `zone ${zone} tier ${index + 1} must be an object`,
        };
      }
      const isLast = index === tiers.length - 1;
      const upto = tier.upto;
      if (isLast) {
        if (upto !== null) {
          return {
            rates: null,
            error: `zone ${zone} last tier must be open ended`,
          };
        }
      } else if (
        typeof upto !== 'number' ||
        !Number.isInteger(upto) ||
        upto <= lastBound
      ) {
        return {
          rates: null,
          error: `zone ${zone} tier ${index + 1} bound must be a whole kg above the previous`,
        };
      }
      if (!positiveNumber(tier.rate)) {
        return {
          rates: null,
          error: `zone ${zone} tier ${index + 1} rate must be > 0`,
        };
      }
      if (typeof upto === 'number') lastBound = upto;
      parsedTiers.push({
        upto: isLast ? null : (upto as number),
        rate: String(tier.rate),
      });
    }

    rates[zone] = { flat: String(flat), tiers: parsedTiers };
  }

  return { rates, error: null };
}

/**
 * Parses the base64-encoded JSON table from the environment. Blank means
 * "not configured" (system quotes stay authoritative); malformed content is
 * reported so health can surface it instead of silently pricing wrongly.
 */
export function parseContractRates(
  encoded: string | null | undefined,
): ParsedContractRates {
  const text = String(encoded ?? '').trim();
  if (!text) return { rates: null, error: null };
  let decoded: string;
  try {
    decoded = Buffer.from(text, 'base64').toString('utf8');
  } catch {
    return { rates: null, error: 'contract rates are not valid base64' };
  }
  // Buffer accepts any string; require a JSON object after decoding.
  if (!decoded.trim().startsWith('{')) {
    return { rates: null, error: 'contract rates are not base64-encoded JSON' };
  }
  try {
    return validateContractRates(JSON.parse(decoded));
  } catch {
    return { rates: null, error: 'contract rates are not valid JSON' };
  }
}

/**
 * Prices a parcel from the contract table using the destination's 5kg quote
 * as the zone key. Returns null when the flat matches no configured zone (or
 * more than one), when the weight is unusable, or when no tier covers the
 * billed weight — the caller settles RATE_UNAVAILABLE rather than guessing.
 */
export function contractFreightForFlat(
  rates: JtContractRates,
  flat: string | null | undefined,
  weightKg: string | null | undefined,
): ContractFreight | null {
  const flatText = String(flat ?? '').trim();
  if (!flatText) return null;
  let flatValue: Prisma.Decimal;
  try {
    flatValue = new Prisma.Decimal(flatText);
  } catch {
    return null;
  }
  if (!flatValue.isFinite() || flatValue.lte(0)) return null;

  const matches = Object.entries(rates).filter(([, zone]) => {
    try {
      return new Prisma.Decimal(zone.flat).eq(flatValue);
    } catch {
      return false;
    }
  });
  // A flat that identifies zero or several zones cannot classify the parcel.
  if (matches.length !== 1) return null;
  const [zoneKey, zone] = matches[0];

  const weightText = String(weightKg ?? '').trim();
  if (!weightText) return null;
  let weight: Prisma.Decimal;
  try {
    weight = new Prisma.Decimal(weightText);
  } catch {
    return null;
  }
  if (!weight.isFinite() || weight.lte(0)) return null;

  // Billing weight is rounded up to the next whole kilogram.
  const billed = weight.toDecimalPlaces(0, Prisma.Decimal.ROUND_CEIL);

  const freight = billed.lte(FLAT_MAX_KG)
    ? new Prisma.Decimal(zone.flat)
    : (() => {
        const tier = zone.tiers.find(
          (entry) => entry.upto === null || billed.lte(entry.upto),
        );
        return tier ? billed.times(new Prisma.Decimal(tier.rate)) : null;
      })();
  if (!freight) return null;

  return {
    zone: zoneKey,
    billedWeightKg: Number(billed.toString()),
    freight: round2(freight).toFixed(2),
  };
}
