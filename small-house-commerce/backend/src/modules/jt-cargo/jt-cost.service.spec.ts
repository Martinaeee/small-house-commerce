import { describe, expect, it, vi } from 'vitest';
import { JtCargoError } from './jt-cargo.client.js';
import { JtCostInputService } from './jt-cost-input.service.js';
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
    contractRates: null as null | Record<string, { flat: string; tiers: Array<{ upto: number | null; rate: string }> }>,
    contractRatesError: null as string | null,
    expressRates: null as null | {
      bands: Array<{ maxGrams: number; rates: Record<string, string> }>;
      zoneByProvince: Record<string, string>;
    },
    expressRatesError: null as string | null,
  };
}

const frozenOrigin = {
  warehouseId: 'wh-1', province: 'BULACAN', city: 'BALAGTAS', area: 'BOROL 1ST',
  paymentType: 1, expressType: 'SC', deliveryType: '101', goodsType: 'bm000005', currency: 'PHP',
};

function fixture(overrides: Record<string, unknown> = {}) {
  const row = {
    id: 'estimate-1', orderId: 'order-1', shipmentId: null, phase: 'INITIAL',
    status: 'PENDING', attempts: 0, dedupeKey: 'd', inputHash: 'h',
    originSnapshot: { ...frozenOrigin },
    currency: 'PHP',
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
    jtAddressMapping: { findUnique: vi.fn(async () => null), create: vi.fn(async () => ({})) },
  };
  const mapper = { candidatesFor: vi.fn(async () => ({
    mapping: null,
    candidates: [{ province: 'METRO-MANILA', city: 'QUEZON-CITY', area: 'CPO' }],
  })) };
  const client = { quote: vi.fn(async () => ({ estimateCustomerCost: '85', estimateSumFreight: '85' })) };
  return { prisma, mapper, client, row };
}

const serviceWith = (f: ReturnType<typeof fixture>) =>
  new JtCostService(f.prisma as never, f.client as never, f.mapper as never, config());

describe('JtCostService.processPending', () => {
  it('quotes the frozen profile A even when the current profile has been edited to B', async () => {
    const f = fixture({
      originSnapshot: {
        warehouseId: 'wh-1', province: 'PROVINCE-A', city: 'CITY-A', area: 'AREA-A',
        paymentType: 2, expressType: 'EXPRESS-A', deliveryType: 'DELIVERY-A',
        goodsType: 'GOODS-A', currency: 'PHP',
      },
    });
    f.prisma.jtWarehouseProfile.findUnique.mockResolvedValueOnce({
      id: 'profile-1', status: 'ACTIVE', currency: 'PHP',
      paymentType: 3, expressType: 'EXPRESS-B', deliveryType: 'DELIVERY-B',
      goodsType: 'GOODS-B', sendProvince: 'PROVINCE-B', sendCity: 'CITY-B', sendArea: 'AREA-B',
    });

    await serviceWith(f).processPending(new Date());

    expect(f.client.quote).toHaveBeenCalledExactlyOnceWith({
      paymentType: 2,
      expressType: 'EXPRESS-A',
      deliveryType: 'DELIVERY-A',
      goodsType: 'GOODS-A',
      sendProv: 'PROVINCE-A',
      sendCity: 'CITY-A',
      sendArea: 'AREA-A',
      receiveProv: 'METRO-MANILA',
      receiveCity: 'QUEZON-CITY',
      receiveArea: 'CPO',
      weight: '5.000',
      totalQuantity: 1,
    });
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'SUCCESS' }),
    }));
  });

  it.each(
    ['province', 'city', 'area', 'paymentType', 'expressType', 'deliveryType', 'goodsType']
      .flatMap((field) => [
        { field, value: null },
        { field, value: undefined },
      ]),
  )('rejects missing frozen $field ($value) instead of using the current profile', async ({ field, value }) => {
    const f = fixture({ originSnapshot: { ...frozenOrigin, [field]: value } });

    await serviceWith(f).processPending(new Date());

    expect(f.client.quote).not.toHaveBeenCalled();
    expect(f.mapper.candidatesFor).not.toHaveBeenCalled();
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'PROFILE_UNCONFIGURED', nextAttemptAt: null }),
    }));
  });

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

  it('marks a zero quote unavailable without retrying or storing a price', async () => {
    const f = fixture();
    f.client.quote = vi.fn(async () => ({ estimateCustomerCost: '0', estimateSumFreight: '0' }));
    const service = new JtCostService(f.prisma as never, f.client as never, f.mapper as never, config());
    await service.processPending(new Date());
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'RATE_UNAVAILABLE',
        baseFreightPreVat: null,
        estimatedTotal: null,
        freightVat: null,
        codFeePreVat: null,
        codFeeVat: null,
        insuranceFee: null,
      }),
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
    expect(f.prisma.jtAddressMapping.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'AUTO_VERIFIED' }),
    }));
  });
});

describe('JtCostService contract rates', () => {
  // Synthetic rates only: real contract prices never enter the repository.
  const table = {
    ZONE_A: {
      flat: '50',
      tiers: [
        { upto: 10, rate: '10' },
        { upto: 30, rate: '8' },
        { upto: null, rate: '6' },
      ],
    },
  };
  const contractConfig = () => ({ ...config(), contractRates: table });
  const service = (f: ReturnType<typeof fixture>) =>
    new JtCostService(
      f.prisma as never,
      f.client as never,
      f.mapper as never,
      contractConfig() as never,
    );

  it('prices above-5kg freight from the contract table and keeps the system quote as evidence', async () => {
    const f = fixture({
      packageSnapshot: { submittedWeightKg: '6.000', totalQuantity: 1 },
    });
    f.client.quote = vi
      .fn()
      // Actual-weight quote: the inflated system amount (synthetic sample).
      .mockResolvedValueOnce({ estimateCustomerCost: '999', estimateSumFreight: '999' })
      // 5kg probe: the contract flat, which identifies the zone.
      .mockResolvedValueOnce({ estimateCustomerCost: '50', estimateSumFreight: '50' });

    await service(f).processPending(new Date());

    expect(f.client.quote).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ weight: '6.000' }),
    );
    expect(f.client.quote).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ weight: '5' }),
    );
    const data = (f.prisma.shippingCostEstimate.update as any).mock.calls.at(-1)[0].data;
    expect(data).toMatchObject({
      status: 'SUCCESS',
      baseFreightPreVat: '60.00',
      freightVat: '7.20',
      estimatedTotal: '67.20',
    });
    expect(data.responseSnapshot).toMatchObject({
      quote: { estimateCustomerCost: '999' },
      zoneProbe: { estimateCustomerCost: '50' },
      contract: { zone: 'ZONE_A', billedWeightKg: 6, probeFlat: '50', freight: '60.00' },
    });
  });

  it('uses the contract flat price for a parcel billed at 5kg or less', async () => {
    const f = fixture();
    f.client.quote = vi
      .fn()
      .mockResolvedValueOnce({ estimateCustomerCost: '50', estimateSumFreight: '50' })
      .mockResolvedValueOnce({ estimateCustomerCost: '50', estimateSumFreight: '50' });

    await service(f).processPending(new Date());

    const data = (f.prisma.shippingCostEstimate.update as any).mock.calls.at(-1)[0].data;
    expect(data).toMatchObject({ status: 'SUCCESS', baseFreightPreVat: '50.00' });
  });

  it('settles RATE_UNAVAILABLE when the probe flat identifies no zone', async () => {
    const f = fixture({
      packageSnapshot: { submittedWeightKg: '6.000', totalQuantity: 1 },
    });
    f.client.quote = vi
      .fn()
      .mockResolvedValueOnce({ estimateCustomerCost: '999', estimateSumFreight: '999' })
      .mockResolvedValueOnce({ estimateCustomerCost: '51', estimateSumFreight: '51' });

    await service(f).processPending(new Date());

    const data = (f.prisma.shippingCostEstimate.update as any).mock.calls.at(-1)[0].data;
    expect(data).toMatchObject({
      status: 'RATE_UNAVAILABLE',
      baseFreightPreVat: null,
      estimatedTotal: null,
    });
    expect(data.responseSnapshot.contract).toMatchObject({
      zone: null,
      reason: 'ZONE_UNIDENTIFIED',
    });
    expect(f.prisma.jtAddressMapping.create).not.toHaveBeenCalled();
  });

  it('retries a transport failure from the zone probe', async () => {
    const f = fixture({
      packageSnapshot: { submittedWeightKg: '6.000', totalQuantity: 1 },
    });
    f.client.quote = vi
      .fn()
      .mockResolvedValueOnce({ estimateCustomerCost: '999', estimateSumFreight: '999' })
      .mockRejectedValueOnce({ kind: 'TRANSPORT', retryable: true });

    await service(f).processPending(new Date());

    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PENDING', nextAttemptAt: expect.any(Date) }),
      }),
    );
  });
});

describe('JtCostService Express routing', () => {
  // Synthetic tables only: real rates never enter the repository.
  const contractTable = {
    ZONE_A: {
      flat: '50',
      tiers: [
        { upto: 10, rate: '10' },
        { upto: 30, rate: '8' },
        { upto: null, rate: '6' },
      ],
    },
  };
  const expressTable = {
    bands: [
      { maxGrams: 500, rates: { LUZON: '30', NCR: '60', VISAYAS: '35', MINDANAO: '45', ISLAND: '50' } },
      { maxGrams: 1000, rates: { LUZON: '60', NCR: '70', VISAYAS: '65', MINDANAO: '75', ISLAND: '80' } },
    ],
    zoneByProvince: { bulacan: 'LUZON', 'metro manila': 'NCR' },
  };
  const routingConfig = () => ({
    ...config(),
    contractRates: contractTable,
    expressRates: expressTable,
  });
  const service = (f: ReturnType<typeof fixture>) =>
    new JtCostService(
      f.prisma as never,
      f.client as never,
      f.mapper as never,
      routingConfig() as never,
    );
  const pkg = {
    submittedWeightKg: '0.400',
    totalQuantity: 1,
    packages: [
      {
        quantity: 1,
        actualWeightKg: '0.400',
        volumetricWeightKg: '0.300',
        chargeableWeightKg: '0.400',
        volumeCm3: '1500.000',
      },
    ],
  };
  const bulacan = {
    province: 'Bulacan',
    city: 'Malolos',
    barangay: 'SOME',
    postalCode: '3000',
  };

  function quotePair(f: ReturnType<typeof fixture>) {
    f.client.quote = vi
      .fn()
      .mockResolvedValueOnce({ estimateCustomerCost: '999', estimateSumFreight: '999' })
      .mockResolvedValueOnce({ estimateCustomerCost: '50', estimateSumFreight: '50' });
  }

  it('records the Express table price as an estimate only when Express is cheaper', async () => {
    const f = fixture({ packageSnapshot: pkg, destinationSnapshot: bulacan });
    quotePair(f);

    await service(f).processPending(new Date());

    const data = (f.prisma.shippingCostEstimate.update as any).mock.calls.at(-1)[0].data;
    expect(data).toMatchObject({
      status: 'SUCCESS',
      baseFreightPreVat: '30.00',
      freightVat: null,
      codCollectible: null,
      codFeePreVat: null,
      codFeeVat: null,
      insuranceKnowledge: 'UNKNOWN',
      insuranceFee: null,
      estimatedTotal: '30.00',
    });
    expect(data.responseSnapshot.routing).toMatchObject({
      chosen: 'EXPRESS',
      reason: 'EXPRESS_LOWER',
      cargo: { zone: 'ZONE_A', billedWeightKg: 1, freight: '50.00' },
      express: { zone: 'LUZON', chargeableGrams: 429, fee: '30.00' },
    });
    expect(data.responseSnapshot.costBasis).toBe('EXPRESS_TABLE_ESTIMATE');
  });

  it('keeps the contract breakdown when Cargo is cheaper', async () => {
    const f = fixture({ packageSnapshot: pkg });
    quotePair(f);

    await service(f).processPending(new Date());

    const data = (f.prisma.shippingCostEstimate.update as any).mock.calls.at(-1)[0].data;
    expect(data).toMatchObject({
      status: 'SUCCESS',
      baseFreightPreVat: '50.00',
      freightVat: '6.00',
      estimatedTotal: '56.00',
    });
    expect(data.responseSnapshot.routing).toMatchObject({
      chosen: 'CARGO',
      reason: 'CARGO_LOWER',
      express: { zone: 'NCR', fee: '60.00' },
    });
  });

  it('falls back to Cargo when the province has no Express column', async () => {
    const f = fixture({
      packageSnapshot: pkg,
      destinationSnapshot: { ...bulacan, province: 'Atlantis' },
    });
    quotePair(f);

    await service(f).processPending(new Date());

    const data = (f.prisma.shippingCostEstimate.update as any).mock.calls.at(-1)[0].data;
    expect(data.baseFreightPreVat).toBe('50.00');
    expect(data.responseSnapshot.routing).toMatchObject({
      chosen: 'CARGO',
      reason: 'EXPRESS_ZONE_UNMAPPED',
      express: null,
    });
  });

  it('keeps Cargo pricing for snapshots recorded before piece volumes existed', async () => {
    const f = fixture({
      packageSnapshot: { submittedWeightKg: '0.400', totalQuantity: 1 },
      destinationSnapshot: bulacan,
    });
    quotePair(f);

    await service(f).processPending(new Date());

    const data = (f.prisma.shippingCostEstimate.update as any).mock.calls.at(-1)[0].data;
    expect(data).toMatchObject({
      status: 'SUCCESS',
      baseFreightPreVat: '50.00',
      freightVat: '6.00',
      estimatedTotal: '56.00',
    });
    expect(data.responseSnapshot.routing).toMatchObject({
      chosen: 'CARGO',
      reason: 'EXPRESS_WEIGHT_UNAVAILABLE',
      express: null,
    });
  });
});

describe('JtCostService explicit gates', () => {
  it('returns a truthful tick summary', async () => {
    const f = fixture();
    const service = serviceWith(f);
    const result = await service.processPending(new Date());
    expect(result).toMatchObject({ processed: 1, succeeded: 1, failed: 0, authPaused: false });
  });

  it('marks missing package data without sending a quote', async () => {
    const f = fixture({ packageSnapshot: { submittedWeightKg: null, totalQuantity: 1 } });
    const service = serviceWith(f);
    await service.processPending(new Date());
    expect(f.client.quote).not.toHaveBeenCalled();
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'MISSING_PACKAGE_DATA', nextAttemptAt: null }),
    }));
  });

  it('does not overwrite an explicit manual mapping', async () => {
    const f = fixture();
    f.mapper.candidatesFor = vi.fn(async () => ({
      mapping: {
        status: 'MANUAL_VERIFIED',
        jtProvince: 'METRO-MANILA',
        jtCity: 'QUEZON-CITY',
        jtArea: 'QUEZON CITY CPO',
      },
      candidates: [{ province: 'METRO-MANILA', city: 'QUEZON-CITY', area: 'QUEZON CITY CPO' }],
    }));
    const service = serviceWith(f);
    await service.processPending(new Date());
    expect(f.prisma.jtAddressMapping.create).not.toHaveBeenCalled();
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'SUCCESS' }),
    }));
  });

  it('keeps a disabled mapping when the AUTO_VERIFIED create hits P2002', async () => {
    const f = fixture();
    const unique = Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
    f.prisma.jtAddressMapping.create = vi.fn(async () => {
      throw unique;
    });
    const service = serviceWith(f);
    await service.processPending(new Date());
    expect(f.prisma.jtAddressMapping.create).toHaveBeenCalled();
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'SUCCESS' }),
    }));
  });

  it('isolates an unexpected row failure and keeps processing the batch', async () => {
    const f = fixture();
    const second = { ...f.row, id: 'estimate-2', orderId: 'order-2' };
    f.prisma.shippingCostEstimate.findMany = vi.fn(async () => [f.row, second]);
    f.mapper.candidatesFor = vi.fn(async () => {
      throw new Error('mapper boom');
    });
    const service = serviceWith(f);
    await expect(service.processPending(new Date())).resolves.toMatchObject({
      processed: 2, succeeded: 0, failed: 2,
    });
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledTimes(2);
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'estimate-2' },
      data: expect.objectContaining({ status: 'PENDING', nextAttemptAt: expect.any(Date) }),
    }));
  });

  it('pauses on an auth failure and leaves the rest of the batch unclaimed', async () => {
    const f = fixture();
    const second = {
      ...f.row, id: 'estimate-2', orderId: 'order-2',
    };
    f.prisma.shippingCostEstimate.findMany = vi.fn(async () => [f.row, second]);
    f.client.quote = vi.fn(async () => {
      throw new JtCargoError('AUTH', '145003030', 'authentication failed', false);
    });
    const service = serviceWith(f);
    const result = await service.processPending(new Date());
    expect(result).toMatchObject({ processed: 1, succeeded: 0, failed: 1, authPaused: true });
    expect(f.client.quote).toHaveBeenCalledTimes(1);
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledTimes(1);
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'estimate-1' },
      data: expect.objectContaining({ status: 'API_ERROR' }),
    }));
    expect(f.prisma.shippingCostEstimate.updateMany).toHaveBeenCalledTimes(1);
  });
  it('claims only rows whose conditional update returns exactly one', async () => {
    const f = fixture();
    f.prisma.shippingCostEstimate.updateMany = vi.fn(async () => ({ count: 0 }));
    const service = serviceWith(f);
    await service.processPending(new Date());
    expect(f.client.quote).not.toHaveBeenCalled();
    expect(f.prisma.shippingCostEstimate.update).not.toHaveBeenCalled();
  });

  it('claims due rows with the lease and attempt increment', async () => {
    const f = fixture();
    const now = new Date('2026-12-01T00:00:00.000Z');
    const service = serviceWith(f);
    await service.processPending(now);
    expect(f.prisma.shippingCostEstimate.updateMany).toHaveBeenCalledWith({
      where: { id: 'estimate-1', status: 'PENDING', nextAttemptAt: { lte: now } },
      data: {
        nextAttemptAt: new Date(now.getTime() + 10 * 60_000),
        attempts: { increment: 1 },
      },
    });
  });

  it('uses the frozen payment method and ignores a non-COD collectible', async () => {
    const f = fixture({
      packageSnapshot: { submittedWeightKg: '5.000', totalQuantity: 1, paymentMethod: 'SUNRATE' },
      codCollectible: '100',
    });
    const service = serviceWith(f);
    await service.processPending(new Date());
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ codCollectible: '0.00', codFeePreVat: '0.00', codFeeVat: '0.00' }),
    }));
  });

  it('stores a mismatch as original values without choosing one', async () => {
    const f = fixture();
    f.client.quote = vi.fn(async () => ({ estimateCustomerCost: '85', estimateSumFreight: '100' }));
    const service = serviceWith(f);
    await service.processPending(new Date());
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'AMOUNT_MISMATCH',
        // Both originals remain diagnosable in the sum and the snapshot,
        // but no cost component is written for a rejected quote.
        estimateSumFreight: '100',
        baseFreightPreVat: null,
        estimatedTotal: null,
      }),
    }));
  });

  it('continues to the next destination candidate after an address match failure', async () => {
    const f = fixture();
    f.mapper.candidatesFor = vi.fn(async () => ({
      mapping: null,
      candidates: [
        { province: 'METRO-MANILA', city: 'QUEZON-CITY', area: 'CPO-ONE' },
        { province: 'METRO-MANILA', city: 'QUEZON-CITY', area: 'CPO-TWO' },
      ],
    }));
    f.client.quote = vi.fn(async (input: { receiveArea: string }) => {
      if (input.receiveArea === 'CPO-ONE') {
        throw new JtCargoError('UNKNOWN', '145003066', 'ADDRESS matching failed', false);
      }
      return { estimateCustomerCost: '85', estimateSumFreight: '85' };
    });
    const service = serviceWith(f);
    await service.processPending(new Date());
    expect(f.client.quote).toHaveBeenCalledTimes(2);
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'SUCCESS' }),
    }));
  });

  it('marks every exhausted address candidate unmapped', async () => {
    const f = fixture();
    f.mapper.candidatesFor = vi.fn(async () => ({
      mapping: null,
      candidates: [{ province: 'METRO-MANILA', city: 'QUEZON-CITY', area: 'CPO' }],
    }));
    f.client.quote = vi.fn(async () => {
      throw new JtCargoError('UNKNOWN', '145003066', 'ADDRESS matching failed', false);
    });
    const service = serviceWith(f);
    await service.processPending(new Date());
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'ADDRESS_UNMAPPED', nextAttemptAt: null }),
    }));
  });

  it('marks a non-retryable business failure final', async () => {
    const f = fixture();
    f.client.quote = vi.fn(async () => {
      throw new JtCargoError('VALIDATION', '145003050', 'bad request', false);
    });
    const service = serviceWith(f);
    await service.processPending(new Date());
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'API_ERROR', nextAttemptAt: null }),
    }));
  });

  it('stops retrying a transport failure after five attempts', async () => {
    const f = fixture({ attempts: 4 });
    f.client.quote = vi.fn(async () => {
      throw new JtCargoError('TRANSPORT', '', 'network down', true);
    });
    const service = serviceWith(f);
    await service.processPending(new Date());
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'API_ERROR', nextAttemptAt: null }),
    }));
  });

  it('backs off deterministically from an injected clock', async () => {
    const f = fixture({ attempts: 1 });
    f.client.quote = vi.fn(async () => {
      throw new JtCargoError('TRANSPORT', '', 'network down', true);
    });
    const now = new Date('2026-12-01T00:00:00.000Z');
    const service = serviceWith(f);
    await service.processPending(now);
    expect(f.prisma.shippingCostEstimate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'PENDING',
        nextAttemptAt: new Date(now.getTime() + 2 * 60_000),
      }),
    }));
  });

  it('never mutates order or shipping totals', async () => {
    const f = fixture();
    const order = { update: vi.fn(), updateMany: vi.fn() };
    const shipment = { update: vi.fn(), updateMany: vi.fn() };
    (f.prisma as Record<string, unknown>).order = order;
    (f.prisma as Record<string, unknown>).shipment = shipment;
    const service = serviceWith(f);
    await service.processPending(new Date());
    expect(order.update).not.toHaveBeenCalled();
    expect(order.updateMany).not.toHaveBeenCalled();
    expect(shipment.update).not.toHaveBeenCalled();
    expect(shipment.updateMany).not.toHaveBeenCalled();
  });
});

describe('JtCostService.recheck', () => {
  it('delegates to the input service to re-fence a MANUAL_RECHECK row', async () => {
    const f = fixture();
    const input = {
      enqueueManualRecheck: vi.fn(async () => ({ id: 'estimate-3', phase: 'MANUAL_RECHECK', status: 'PENDING' })),
    };
    const service = new JtCostService(
      f.prisma as never, f.client as never, f.mapper as never, config(), input as never,
    );
    const row = await service.recheck('order-1', 'operator-7');
    expect(input.enqueueManualRecheck).toHaveBeenCalledWith('order-1', 'operator-7');
    expect(row).toMatchObject({ phase: 'MANUAL_RECHECK', status: 'PENDING' });
  });
});

describe('JtCostInputService.enqueueManualRecheck', () => {
  const costTree = {
    'jtCargo.costEnabled': 'true',
    'jtCargo.customerCode': 'CUSTOMER-SYNTHETIC',
    'jtCargo.passwordCipher': 'A'.repeat(32),
  };
  const configService = { get: (key: string) => costTree[key] } as never;
  const inventory = { defaultWarehouse: vi.fn(async () => ({ id: 'wh-1' })) } as never;

  const sku = {
    packageWeight: 5, productWeight: 4,
    packageWidth: 30, packageHeight: 20, packageDepth: 10,
  };
  const order = {
    id: 'order-1',
    grandTotal: '100',
    shippingAddress: { province: 'Metro Manila', city: 'Quezon City', barangay: 'CPO', postalCode: '1100' },
    items: [{ quantity: 1, sku }],
    payments: [{ method: 'COD' }],
  };
  const activeProfile = {
    id: 'profile-1', warehouseId: 'wh-1', status: 'ACTIVE', currency: 'PHP',
    paymentType: 1, expressType: 'EXPRESS-SYNTHETIC', deliveryType: 'DELIVERY-SYNTHETIC', goodsType: 'GOODS-SYNTHETIC',
    sendProvince: 'BULACAN', sendCity: 'BALAGTAS', sendArea: 'BOROL 1ST',
  };

  function rootPrisma() {
    return {
      order: { findUnique: vi.fn(async () => order) },
      jtWarehouseProfile: { findUnique: vi.fn(async () => activeProfile) },
      shippingCostEstimate: {
        findFirst: vi.fn(async () => null),
        upsert: vi.fn(async ({ create }: any) => create),
      },
      orderNote: { create: vi.fn(async () => ({})) },
    };
  }

  it('creates the row outside a caller transaction with the frozen inputs', async () => {
    const prisma = rootPrisma();
    const service = new JtCostInputService(prisma as never, inventory, configService);
    const row = await service.enqueueManualRecheck('order-1');
    expect(row).toMatchObject({ phase: 'MANUAL_RECHECK', status: 'PENDING' });
    expect(row?.originSnapshot).toEqual({
      warehouseId: 'wh-1',
      province: 'BULACAN',
      city: 'BALAGTAS',
      area: 'BOROL 1ST',
      paymentType: 1,
      expressType: 'EXPRESS-SYNTHETIC',
      deliveryType: 'DELIVERY-SYNTHETIC',
      goodsType: 'GOODS-SYNTHETIC',
      currency: 'PHP',
    });
    expect(row?.packageSnapshot).toMatchObject({ paymentMethod: 'COD', submittedWeightKg: '5.000' });
    expect(prisma.shippingCostEstimate.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ phase: 'MANUAL_RECHECK', status: 'PENDING' }),
    }));
  });

  it('adds a fresh row on every recheck so prior rows stay intact', async () => {
    const prisma = rootPrisma();
    const service = new JtCostInputService(prisma as never, inventory, configService);
    await service.enqueueManualRecheck('order-1');
    await service.enqueueManualRecheck('order-1');
    const keys = prisma.shippingCostEstimate.upsert.mock.calls.map(
      ([args]: any[]) => args.where.dedupeKey as string,
    );
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('returns a recheck created within the last minute instead of appending', async () => {
    const prisma = rootPrisma();
    const recent = { id: 'estimate-2', phase: 'MANUAL_RECHECK', status: 'PENDING', createdAt: new Date() };
    prisma.shippingCostEstimate.findFirst = vi.fn(async () => recent);
    const service = new JtCostInputService(prisma as never, inventory, configService);
    const row = await service.enqueueManualRecheck('order-1', undefined, new Date());
    expect(row).toBe(recent);
    expect(prisma.shippingCostEstimate.upsert).not.toHaveBeenCalled();
    expect(prisma.orderNote.create).not.toHaveBeenCalled();
  });

  it('does not queue or audit a recheck while cost is disabled', async () => {
    const prisma = rootPrisma();
    const service = new JtCostInputService(prisma as never, inventory, {
      get: (key: string) => ({
        'jtCargo.costEnabled': 'false',
        'jtCargo.customerCode': 'CUSTOMER-SYNTHETIC',
        'jtCargo.passwordCipher': 'A'.repeat(32),
      })[key],
    } as never);
    await expect(
      service.enqueueManualRecheck('order-1', 'operator-7'),
    ).resolves.toBeNull();
    expect(prisma.shippingCostEstimate.findFirst).not.toHaveBeenCalled();
    expect(prisma.shippingCostEstimate.upsert).not.toHaveBeenCalled();
    expect(prisma.orderNote.create).not.toHaveBeenCalled();
  });

  it('writes one SYSTEM audit note naming the operator after a new recheck row', async () => {
    const prisma = rootPrisma();
    const service = new JtCostInputService(prisma as never, inventory, configService);
    const row = await service.enqueueManualRecheck('order-1', 'operator-7');
    expect(row).toMatchObject({ phase: 'MANUAL_RECHECK' });
    expect(prisma.orderNote.create).toHaveBeenCalledWith({
      data: {
        orderId: 'order-1',
        userId: 'operator-7',
        noteType: 'SYSTEM',
        content: expect.stringMatching(/recheck/i),
      },
    });
  });

  it('does not audit when no recheck row is created', async () => {
    const prisma = rootPrisma();
    prisma.order.findUnique.mockResolvedValueOnce(null as never);
    const service = new JtCostInputService(prisma as never, inventory, configService);
    await expect(
      service.enqueueManualRecheck('order-1', 'operator-7'),
    ).resolves.toBeNull();
    expect(prisma.orderNote.create).not.toHaveBeenCalled();
  });

  it('does not queue or audit a recheck for a DISABLED warehouse profile', async () => {
    const prisma = rootPrisma();
    prisma.jtWarehouseProfile.findUnique = vi.fn(async () => ({
      ...activeProfile,
      status: 'DISABLED',
    }));
    const service = new JtCostInputService(prisma as never, inventory, configService);
    await expect(
      service.enqueueManualRecheck('order-1', 'operator-7'),
    ).resolves.toBeNull();
    expect(prisma.shippingCostEstimate.upsert).not.toHaveBeenCalled();
    expect(prisma.orderNote.create).not.toHaveBeenCalled();
  });
});
