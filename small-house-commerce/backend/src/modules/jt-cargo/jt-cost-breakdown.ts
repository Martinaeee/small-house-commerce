import { Prisma } from '../../generated/prisma/client.js';
import type { JtAgingCostData } from './jt-cargo.client.js';

export type InsuranceKnowledge = 'UNKNOWN' | 'NOT_INSURED' | 'INSURED';

export interface QuoteClassification {
  status: 'SUCCESS' | 'RATE_UNAVAILABLE' | 'AMOUNT_MISMATCH';
  baseFreightPreVat: string | null;
}

export interface CostBreakdownInput {
  baseFreightPreVat: string;
  insuranceKnowledge: InsuranceKnowledge;
  insuranceFee: string | null;
}

export interface CostBreakdownRates {
  freightVatRate: string;
  codFeeRate: string;
  codFeeVatRate: string;
}

export interface CostBreakdownOrder {
  paymentMethod: string;
  codCollectible: string;
}

export interface CostBreakdown {
  baseFreightPreVat: string;
  freightVat: string;
  codCollectible: string;
  codFeePreVat: string;
  codFeeVat: string;
  insuranceKnowledge: InsuranceKnowledge;
  insuranceFee: string | null;
  estimatedTotal: string;
}

const ZERO = new Prisma.Decimal(0);

function round(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function finiteNumber(
  value: string | number | null | undefined,
): number | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  const numeric = Number(text);
  return Number.isFinite(numeric) ? numeric : null;
}

export function classifyQuote(data: JtAgingCostData): QuoteClassification {
  const customer = data.estimateCustomerCost;
  const sum = data.estimateSumFreight;
  // The customer cost is authoritative when present. A blank or non-numeric
  // customer cost is a missing rate, not a reason to fall back to the sum.
  if (customer != null) {
    const customerNumber = finiteNumber(customer);
    if (customerNumber === null || customerNumber <= 0) {
      return { status: 'RATE_UNAVAILABLE', baseFreightPreVat: null };
    }
    const sumNumber = finiteNumber(sum);
    if (sumNumber !== null && sumNumber !== customerNumber) {
      return { status: 'AMOUNT_MISMATCH', baseFreightPreVat: null };
    }
    return { status: 'SUCCESS', baseFreightPreVat: String(customer) };
  }
  const sumNumber = finiteNumber(sum);
  if (sumNumber === null || sumNumber <= 0) {
    return { status: 'RATE_UNAVAILABLE', baseFreightPreVat: null };
  }
  return { status: 'SUCCESS', baseFreightPreVat: String(sum) };
}

export function computeCostBreakdown(
  input: CostBreakdownInput,
  rates: CostBreakdownRates,
  order: CostBreakdownOrder,
): CostBreakdown {
  const freightVatRate = new Prisma.Decimal(rates.freightVatRate);
  const codFeeRate = new Prisma.Decimal(rates.codFeeRate);
  const codFeeVatRate = new Prisma.Decimal(rates.codFeeVatRate);

  const baseRaw = new Prisma.Decimal(input.baseFreightPreVat);
  const baseFreightPreVat = round(baseRaw);
  const freightVat = round(baseRaw.times(freightVatRate));

  const isCod = order.paymentMethod === 'COD';
  const codCollectibleRaw = isCod
    ? new Prisma.Decimal(order.codCollectible)
    : ZERO;
  const codCollectible = round(codCollectibleRaw);
  const codFeePreVatRaw = isCod ? codCollectibleRaw.times(codFeeRate) : ZERO;
  const codFeePreVat = round(codFeePreVatRaw);
  const codFeeVat = round(isCod ? codFeePreVatRaw.times(codFeeVatRate) : ZERO);

  const insuranceIncluded =
    input.insuranceKnowledge === 'INSURED' && input.insuranceFee != null;
  const insuranceFee = insuranceIncluded
    ? round(new Prisma.Decimal(input.insuranceFee as string))
    : null;

  const estimatedTotal = round(
    baseFreightPreVat
      .plus(freightVat)
      .plus(codFeePreVat)
      .plus(codFeeVat)
      .plus(insuranceFee ?? ZERO),
  );

  return {
    baseFreightPreVat: baseFreightPreVat.toFixed(2),
    freightVat: freightVat.toFixed(2),
    codCollectible: codCollectible.toFixed(2),
    codFeePreVat: codFeePreVat.toFixed(2),
    codFeeVat: codFeeVat.toFixed(2),
    insuranceKnowledge: input.insuranceKnowledge,
    insuranceFee: insuranceFee ? insuranceFee.toFixed(2) : null,
    estimatedTotal: estimatedTotal.toFixed(2),
  };
}
