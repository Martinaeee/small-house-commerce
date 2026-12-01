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

const serviceWith = (f: ReturnType<typeof fixture>) =>
  new JtCostService(f.prisma as never, f.client as never, f.mapper as never, config());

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

describe('JtCostService explicit gates', () => {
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
        estimateSumFreight: '100',
        baseFreightPreVat: '85',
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
    const row = await service.recheck('order-1');
    expect(input.enqueueManualRecheck).toHaveBeenCalledWith('order-1');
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
    sendProvince: 'BULACAN', sendCity: 'BALAGTAS', sendArea: 'BOROL 1ST',
  };

  function rootPrisma() {
    return {
      order: { findUnique: vi.fn(async () => order) },
      jtWarehouseProfile: { findUnique: vi.fn(async () => activeProfile) },
      shippingCostEstimate: { upsert: vi.fn(async ({ create }: any) => create) },
    };
  }

  it('creates the row outside a caller transaction with the frozen inputs', async () => {
    const prisma = rootPrisma();
    const service = new JtCostInputService(prisma as never, inventory, configService);
    const row = await service.enqueueManualRecheck('order-1');
    expect(row).toMatchObject({ phase: 'MANUAL_RECHECK', status: 'PENDING' });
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
});
