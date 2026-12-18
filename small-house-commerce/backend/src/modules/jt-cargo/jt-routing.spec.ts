import { describe, expect, it } from 'vitest';
import { validateExpressRates } from './jt-express-rates.js';
import {
  decideRouting,
  expressBillableWeightKg,
  routingEvidenceFromResponse,
  routingPiecesFromSnapshot,
  type RoutingPiece,
} from './jt-routing.js';

// Synthetic express prices only (same convention as the other specs).
const rates = validateExpressRates({
  bands: [
    { maxGrams: 500, rates: { LUZON: '30', NCR: '40', VISAYAS: '35', MINDANAO: '45', ISLAND: '50' } },
    { maxGrams: 1000, rates: { LUZON: '60', NCR: '70', VISAYAS: '65', MINDANAO: '75', ISLAND: '80' } },
    { maxGrams: 3000, rates: { LUZON: '90', NCR: '100', VISAYAS: '95', MINDANAO: '105', ISLAND: '110' } },
  ],
  zoneByProvince: { Bulacan: 'LUZON', 'Metro Manila': 'NCR' },
}).rates!;

const cargo = (freight: string, billedWeightKg = 1) => ({
  zone: 'ZONE_A',
  billedWeightKg,
  freight,
});

const piece = (
  actualWeightKg: string,
  volumeCm3: string,
): RoutingPiece => ({ actualWeightKg, volumeCm3 });

describe('routingPiecesFromSnapshot', () => {
  it('reads the per-piece weights and volumes from a snapshot', () => {
    expect(
      routingPiecesFromSnapshot({
        packages: [
          { actualWeightKg: '0.400', volumeCm3: '1500.000' },
          { actualWeightKg: '0.200', volumeCm3: '700.000' },
        ],
      }),
    ).toEqual([
      { actualWeightKg: '0.400', volumeCm3: '1500.000' },
      { actualWeightKg: '0.200', volumeCm3: '700.000' },
    ]);
  });

  it('returns null for older snapshots without piece volumes', () => {
    expect(routingPiecesFromSnapshot({ submittedWeightKg: '5.000' })).toBeNull();
    expect(routingPiecesFromSnapshot({ packages: [{ actualWeightKg: '5.000' }] })).toBeNull();
    expect(routingPiecesFromSnapshot(null)).toBeNull();
  });
});

describe('expressBillableWeightKg', () => {
  it('takes the larger of total actual weight and the largest single-piece volume weight', () => {
    // 1800 / 3500 = 0.5142857, greater than the 0.200 total actual weight.
    const billable = expressBillableWeightKg([
      piece('0.100', '1800'),
      piece('0.100', '1800'),
    ]);
    expect(billable?.toFixed(3)).toBe('0.514');
  });

  it('adds actual weight across pieces before comparing with one piece volume', () => {
    const billable = expressBillableWeightKg([
      piece('0.100', '100'),
      piece('0.100', '100'),
      piece('0.100', '100'),
      piece('0.100', '100'),
      piece('0.100', '100'),
    ]);
    expect(billable?.toFixed(3)).toBe('0.500');
  });

  it('returns null for empty or invalid piece data', () => {
    expect(expressBillableWeightKg([])).toBeNull();
    expect(expressBillableWeightKg([piece('', '100')])).toBeNull();
    expect(expressBillableWeightKg([piece('0.100', '')])).toBeNull();
    expect(expressBillableWeightKg([piece('0', '100')])).toBeNull();
  });
});

describe('decideRouting', () => {
  it('chooses Express when its table price is lower than the contract freight', () => {
    const decision = decideRouting({
      pieces: [piece('0.400', '1500.000')],
      expressRates: rates,
      expressZone: 'LUZON',
      cargo: cargo('50.00', 2),
    });

    expect(decision.chosen).toBe('EXPRESS');
    expect(decision.reason).toBe('EXPRESS_LOWER');
    expect(decision.express).toEqual({
      zone: 'LUZON',
      billableWeightKg: '0.429',
      chargeableGrams: 429,
      fee: '30.00',
      bandMaxGrams: 500,
    });
    expect(decision.cargo).toEqual({ zone: 'ZONE_A', billedWeightKg: 2, freight: '50.00' });
  });

  it('chooses Cargo when the Express price is higher', () => {
    const decision = decideRouting({
      pieces: [piece('0.400', '1500.000')],
      expressRates: rates,
      expressZone: 'NCR',
      cargo: cargo('35.00'),
    });
    expect(decision.chosen).toBe('CARGO');
    expect(decision.reason).toBe('CARGO_LOWER');
    expect(decision.express?.fee).toBe('40.00');
  });

  it('gives a tie to Express', () => {
    const decision = decideRouting({
      pieces: [piece('0.400', '1500.000')],
      expressRates: rates,
      expressZone: 'NCR',
      cargo: cargo('40.00'),
    });
    expect(decision.chosen).toBe('EXPRESS');
    expect(decision.reason).toBe('TIE_EXPRESS');
  });

  it('uses the largest single-piece volume, never the summed volumes', () => {
    const decision = decideRouting({
      pieces: [piece('0.100', '1800'), piece('0.100', '1800')],
      expressRates: rates,
      expressZone: 'LUZON',
      cargo: cargo('80.00'),
    });
    // 1800 / 3500 per piece = 0.514 kg -> 515 g; summing volumes would cross 1 kg.
    expect(decision.express).toMatchObject({
      billableWeightKg: '0.514',
      chargeableGrams: 515,
      bandMaxGrams: 1000,
      fee: '60.00',
    });
    expect(decision.chosen).toBe('EXPRESS');
  });

  it('uses total actual weight across pieces when it exceeds the volume weight', () => {
    const decision = decideRouting({
      pieces: [
        piece('0.100', '100'),
        piece('0.100', '100'),
        piece('0.100', '100'),
        piece('0.100', '100'),
        piece('0.100', '100'),
      ],
      expressRates: rates,
      expressZone: 'LUZON',
      cargo: cargo('50.00'),
    });
    expect(decision.express).toMatchObject({
      billableWeightKg: '0.500',
      chargeableGrams: 500,
      bandMaxGrams: 500,
      fee: '30.00',
    });
  });

  it('moves from the 500 g band to the next band just above 500 g', () => {
    const at500 = decideRouting({
      pieces: [piece('0.500', '100')],
      expressRates: rates,
      expressZone: 'LUZON',
      cargo: cargo('50.00'),
    });
    const at501 = decideRouting({
      pieces: [piece('0.501', '100')],
      expressRates: rates,
      expressZone: 'LUZON',
      cargo: cargo('50.00'),
    });
    expect(at500.express).toMatchObject({ chargeableGrams: 500, fee: '30.00' });
    expect(at501.express).toMatchObject({ chargeableGrams: 501, fee: '60.00' });
  });

  it('falls back to Cargo when the destination column is unmapped', () => {
    const decision = decideRouting({
      pieces: [piece('0.400', '1500.000')],
      expressRates: rates,
      expressZone: null,
      cargo: cargo('50.00'),
    });
    expect(decision).toMatchObject({
      chosen: 'CARGO',
      reason: 'EXPRESS_ZONE_UNMAPPED',
      express: null,
    });
  });

  it('falls back to Cargo when piece volumes are missing', () => {
    const decision = decideRouting({
      pieces: null,
      expressRates: rates,
      expressZone: 'LUZON',
      cargo: cargo('50.00'),
    });
    expect(decision).toMatchObject({
      chosen: 'CARGO',
      reason: 'EXPRESS_WEIGHT_UNAVAILABLE',
      express: null,
    });
  });

  it('falls back to Cargo when the weight is beyond the Express table', () => {
    const decision = decideRouting({
      pieces: [piece('5.000', '100')],
      expressRates: rates,
      expressZone: 'LUZON',
      cargo: cargo('50.00'),
    });
    expect(decision).toMatchObject({
      chosen: 'CARGO',
      reason: 'EXPRESS_OVER_LIMIT',
      express: null,
    });
  });

  it('falls back to Cargo when the contract freight is unusable', () => {
    const decision = decideRouting({
      pieces: [piece('0.400', '1500.000')],
      expressRates: rates,
      expressZone: 'LUZON',
      cargo: cargo('0'),
    });
    expect(decision).toMatchObject({
      chosen: 'CARGO',
      reason: 'CARGO_PRICE_UNAVAILABLE',
      express: null,
    });
  });
});

describe('routingEvidenceFromResponse', () => {
  const decision = decideRouting({
    pieces: [piece('0.400', '1500.000')],
    expressRates: rates,
    expressZone: 'LUZON',
    cargo: cargo('50.00', 2),
  });

  it('reads the persisted routing comparison and cost basis', () => {
    expect(
      routingEvidenceFromResponse({
        routing: decision,
        costBasis: 'EXPRESS_TABLE_ESTIMATE',
      }),
    ).toEqual({ routing: decision, costBasis: 'EXPRESS_TABLE_ESTIMATE' });
  });

  it('returns nulls for snapshots without valid routing evidence', () => {
    expect(routingEvidenceFromResponse({ quote: {} })).toEqual({
      routing: null,
      costBasis: null,
    });
    expect(routingEvidenceFromResponse(null)).toEqual({
      routing: null,
      costBasis: null,
    });
    expect(
      routingEvidenceFromResponse({ routing: { chosen: 'OTHER' } }),
    ).toEqual({ routing: null, costBasis: null });
  });
});
