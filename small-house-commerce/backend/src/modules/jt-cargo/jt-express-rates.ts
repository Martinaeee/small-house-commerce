import { Prisma } from '../../generated/prisma/client.js';

/**
 * J&T Express (small parcel) rate table and destination-column mapping.
 * Commercial data supplied only through the environment — never committed.
 *
 * The table prices a parcel from its billable grams and destination column;
 * it stops at the configured last band, and a heavier parcel is not priced.
 */
export const JT_EXPRESS_ZONES = [
  'LUZON',
  'NCR',
  'VISAYAS',
  'MINDANAO',
  'ISLAND',
] as const;
export type JtExpressZone = (typeof JT_EXPRESS_ZONES)[number];

export interface JtExpressBand {
  /** Inclusive upper bound of the band, in grams. */
  maxGrams: number;
  /** PHP per parcel for each destination column. */
  rates: Record<JtExpressZone, string>;
}

export interface JtExpressTable {
  /** Ascending by maxGrams; the last band is the ceiling of the table. */
  bands: JtExpressBand[];
  /** Normalized PSGC province → destination column. */
  zoneByProvince: Record<string, JtExpressZone>;
}

export interface ParsedExpressRates {
  rates: JtExpressTable | null;
  /** Non-secret diagnostic; null when unconfigured or valid. */
  error: string | null;
}

export interface ExpressFreight {
  zone: JtExpressZone;
  chargeableGrams: number;
  fee: string;
  bandMaxGrams: number;
}

const MAX_BANDS = 64;
const MAX_PROVINCES = 256;

function positiveNumber(value: unknown): boolean {
  if (typeof value !== 'number' && typeof value !== 'string') return false;
  const text = String(value).trim();
  if (!text) return false;
  const numeric = Number(text);
  return Number.isFinite(numeric) && numeric > 0;
}

export function normalizeProvinceKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Validates an already-decoded table. Bands must ascend in whole grams and
 * carry a positive price for every destination column; provinces must map to
 * one of the five columns.
 */
export function validateExpressRates(value: unknown): ParsedExpressRates {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { rates: null, error: 'express rates must be an object' };
  }
  const raw = value as { bands?: unknown; zoneByProvince?: unknown };

  if (
    !Array.isArray(raw.bands) ||
    raw.bands.length === 0 ||
    raw.bands.length > MAX_BANDS
  ) {
    return {
      rates: null,
      error: `express rates need 1..${MAX_BANDS} bands`,
    };
  }
  const bands: JtExpressBand[] = [];
  let lastGrams = 0;
  for (let index = 0; index < raw.bands.length; index += 1) {
    const band = raw.bands[index] as { maxGrams?: unknown; rates?: unknown };
    if (!band || typeof band !== 'object' || Array.isArray(band)) {
      return {
        rates: null,
        error: `express band ${index + 1} must be an object`,
      };
    }
    if (
      typeof band.maxGrams !== 'number' ||
      !Number.isInteger(band.maxGrams) ||
      band.maxGrams <= lastGrams
    ) {
      return {
        rates: null,
        error: `express band ${index + 1} maxGrams must be a whole gram above the previous`,
      };
    }
    if (
      !band.rates ||
      typeof band.rates !== 'object' ||
      Array.isArray(band.rates)
    ) {
      return {
        rates: null,
        error: `express band ${index + 1} rates must be an object`,
      };
    }
    const rates: Record<JtExpressZone, string> = {} as Record<
      JtExpressZone,
      string
    >;
    for (const zone of JT_EXPRESS_ZONES) {
      const rate = (band.rates as Record<string, unknown>)[zone];
      if (!positiveNumber(rate)) {
        return {
          rates: null,
          error: `express band ${index + 1} ${zone} rate must be > 0`,
        };
      }
      rates[zone] = String(rate).trim();
    }
    lastGrams = band.maxGrams;
    bands.push({ maxGrams: band.maxGrams, rates });
  }

  if (
    !raw.zoneByProvince ||
    typeof raw.zoneByProvince !== 'object' ||
    Array.isArray(raw.zoneByProvince)
  ) {
    return { rates: null, error: 'express zoneByProvince must be an object' };
  }
  const provinceEntries = Object.entries(
    raw.zoneByProvince as Record<string, unknown>,
  );
  if (provinceEntries.length === 0 || provinceEntries.length > MAX_PROVINCES) {
    return {
      rates: null,
      error: `express zoneByProvince needs 1..${MAX_PROVINCES} provinces`,
    };
  }
  const zoneByProvince: Record<string, JtExpressZone> = {};
  for (const [province, zone] of provinceEntries) {
    const key = normalizeProvinceKey(province);
    if (!key) {
      return {
        rates: null,
        error: 'express zoneByProvince has an empty province name',
      };
    }
    if (
      typeof zone !== 'string' ||
      !(JT_EXPRESS_ZONES as readonly string[]).includes(zone)
    ) {
      return {
        rates: null,
        error: `express zoneByProvince ${province} has an unknown zone`,
      };
    }
    if (Object.prototype.hasOwnProperty.call(zoneByProvince, key)) {
      return {
        rates: null,
        error: `express zoneByProvince repeats province ${province}`,
      };
    }
    zoneByProvince[key] = zone as JtExpressZone;
  }

  return { rates: { bands, zoneByProvince }, error: null };
}

/**
 * Parses the base64-encoded JSON table from the environment. Blank means
 * "not configured" (routing stays on the Cargo-only path); malformed content
 * is reported so health can surface it instead of silently pricing wrongly.
 */
export function parseExpressRates(
  encoded: string | null | undefined,
): ParsedExpressRates {
  const text = String(encoded ?? '').trim();
  if (!text) return { rates: null, error: null };
  let decoded: string;
  try {
    decoded = Buffer.from(text, 'base64').toString('utf8');
  } catch {
    return { rates: null, error: 'express rates are not valid base64' };
  }
  if (!decoded.trim().startsWith('{')) {
    return { rates: null, error: 'express rates are not base64-encoded JSON' };
  }
  try {
    return validateExpressRates(JSON.parse(decoded));
  } catch {
    return { rates: null, error: 'express rates are not valid JSON' };
  }
}

/** The destination column for a province, or null when unmapped. */
export function expressZoneForProvince(
  table: JtExpressTable,
  province: string | null | undefined,
): JtExpressZone | null {
  const text = String(province ?? '');
  if (!text.trim()) return null;
  const key = normalizeProvinceKey(text);
  return Object.prototype.hasOwnProperty.call(table.zoneByProvince, key)
    ? table.zoneByProvince[key]
    : null;
}

/**
 * Prices a parcel at `chargeableGrams` (positive fractional grams round up)
 * in the destination column. Returns null when the weight is unusable or
 * heavier than the last band — the caller falls back to Cargo rather than
 * extrapolating past the sheet.
 */
export function expressFreightFor(
  table: JtExpressTable,
  zone: JtExpressZone,
  chargeableGrams: number,
): ExpressFreight | null {
  if (!Number.isFinite(chargeableGrams) || chargeableGrams <= 0) return null;
  const grams = Math.ceil(chargeableGrams);
  const band = table.bands.find((candidate) => candidate.maxGrams >= grams);
  if (!band) return null;
  const fee = new Prisma.Decimal(band.rates[zone]);
  if (!fee.isFinite() || fee.lte(0)) return null;
  return {
    zone,
    chargeableGrams: grams,
    fee: fee.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2),
    bandMaxGrams: band.maxGrams,
  };
}
