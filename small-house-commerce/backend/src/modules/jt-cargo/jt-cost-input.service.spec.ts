import { createHash } from 'node:crypto';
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
    shippingCostEstimate: {
      upsert: vi.fn(async ({ create }: any) => create),
    },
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

const activeProfile = {
  id: 'profile-1',
  warehouseId: 'wh-1',
  status: 'ACTIVE',
  currency: 'PHP',
  paymentType: 1,
  expressType: 'EXPRESS-SYNTHETIC',
  deliveryType: 'DELIVERY-SYNTHETIC',
  goodsType: 'GOODS-SYNTHETIC',
  sendProvince: 'BULACAN',
  sendCity: 'BALAGTAS',
  sendArea: 'BOROL 1ST',
  credentialKey: 'SECRET-CRED',
  passwordCipher: 'SECRET-CIPHER',
};

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

describe('JtCostInputService.enqueueInitial', () => {
  it('does nothing when cost is disabled', async () => {
    const service = new JtCostInputService({} as never, inventory, configService({}));
    await expect(service.enqueueInitial({} as never, 'order-1')).resolves.toBeNull();
  });

  it('does not queue an initial snapshot for a DISABLED warehouse profile', async () => {
    const tx = txWith(validOrder, { ...activeProfile, status: 'DISABLED' });
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueInitial(tx as never, 'order-1');
    expect(row).toBeNull();
    expect(tx.shippingCostEstimate.upsert).not.toHaveBeenCalled();
  });

  it('still records PROFILE_UNCONFIGURED for an UNCONFIGURED profile', async () => {
    const tx = txWith(validOrder, { ...activeProfile, status: 'UNCONFIGURED' });
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueInitial(tx as never, 'order-1');
    expect(row).toMatchObject({ status: 'PROFILE_UNCONFIGURED', nextAttemptAt: null });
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

describe('JtCostInputService snapshot rules', () => {
  it('freezes every non-secret quote profile field in the origin snapshot', async () => {
    const tx = txWith(validOrder, activeProfile);
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueInitial(tx as never, 'order-1');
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
    expect(row?.currency).toBe('PHP');
    expect(row?.originSnapshot).not.toHaveProperty('credentialKey');
    const serialized = JSON.stringify(row?.originSnapshot);
    expect(serialized).not.toContain('SECRET-CRED');
    expect(serialized).not.toContain('SECRET-CIPHER');
  });

  it.each([
    ['paymentType', 2],
    ['expressType', 'EXPRESS-CHANGED'],
    ['deliveryType', 'DELIVERY-CHANGED'],
    ['goodsType', 'GOODS-CHANGED'],
  ])('changes the input hash when the frozen profile %s changes', async (field, value) => {
    const service = new JtCostInputService({} as never, inventory, configService());
    const original = await service.enqueueInitial(
      txWith(validOrder, activeProfile) as never, 'order-1',
    );
    const changed = await service.enqueueInitial(
      txWith(validOrder, { ...activeProfile, [field]: value }) as never, 'order-1',
    );
    expect(changed?.inputHash).not.toBe(original?.inputHash);
    expect(changed?.dedupeKey).not.toBe(original?.dedupeKey);
  });

  it('stores payment method, catalog weight source and a queued attempt', async () => {
    const tx = txWith(
      { ...validOrder, payments: [{ method: 'COD' }] },
      activeProfile,
    );
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueInitial(tx as never, 'order-1');
    expect(row).toMatchObject({
      status: 'PENDING',
      phase: 'INITIAL',
      shipmentId: null,
      currency: 'PHP',
      codCollectible: '100',
      nextAttemptAt: expect.any(Date),
    });
    expect(row?.packageSnapshot).toMatchObject({
      paymentMethod: 'COD',
      weightSource: 'CATALOG',
      totalQuantity: 1,
      submittedWeightKg: '5.000',
    });
  });

  it('collects COD only for the first COD payment', async () => {
    const tx = txWith(
      { ...validOrder, payments: [{ method: 'SUNRATE' }] },
      activeProfile,
    );
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueInitial(tx as never, 'order-1');
    expect(row).toMatchObject({ codCollectible: '0' });
    expect(row?.packageSnapshot).toMatchObject({ paymentMethod: 'SUNRATE' });
  });

  it('hashes order, shipment, phase and input into the dedupe key', async () => {
    const tx = txWith(validOrder, activeProfile);
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueInitial(tx as never, 'order-1');
    expect(row?.dedupeKey).toBe(sha(`order-1|-|INITIAL|${row?.inputHash}`));
    expect(row?.inputHash).toBe(inputHashFor({
      origin: row?.originSnapshot,
      destination: row?.destinationSnapshot,
      package: row?.packageSnapshot,
      codCollectible: row?.codCollectible,
    }));
  });

  it('does nothing when cost credentials are incomplete', async () => {
    const tx = txWith(validOrder, activeProfile);
    const service = new JtCostInputService({} as never, inventory, configService({
      'jtCargo.costEnabled': 'true',
      'jtCargo.customerCode': '',
      'jtCargo.passwordCipher': '',
    }));
    await expect(service.enqueueInitial(tx as never, 'order-1')).resolves.toBeNull();
    expect(tx.order.findUnique).not.toHaveBeenCalled();
    expect(tx.shippingCostEstimate.upsert).not.toHaveBeenCalled();
  });

  it('upserts once on the dedupe key instead of inserting and catching', async () => {
    const tx = txWith(validOrder, activeProfile);
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueInitial(tx as never, 'order-1');
    expect(tx.shippingCostEstimate.upsert).toHaveBeenCalledTimes(1);
    expect(tx.shippingCostEstimate.upsert).toHaveBeenCalledWith({
      where: { dedupeKey: row?.dedupeKey },
      create: expect.objectContaining({
        phase: 'INITIAL',
        status: 'PENDING',
        dedupeKey: row?.dedupeKey,
      }),
      update: expect.objectContaining({ updatedAt: expect.any(Date) }),
    });
  });

  it('re-enqueuing the same input returns the existing row', async () => {
    const tx = txWith(validOrder, activeProfile);
    const store = new Map<string, any>();
    tx.shippingCostEstimate.upsert = vi.fn(async ({ where, create }: any) => {
      const existing = store.get(where.dedupeKey);
      if (existing) return existing;
      const row = { id: 'estimate-1', ...create };
      store.set(where.dedupeKey, row);
      return row;
    });
    const service = new JtCostInputService({} as never, inventory, configService());
    const first = await service.enqueueInitial(tx as never, 'order-1');
    const second = await service.enqueueInitial(tx as never, 'order-1');
    expect(second).toBe(first);
    expect(tx.shippingCostEstimate.upsert).toHaveBeenCalledTimes(2);
    expect(store.size).toBe(1);
  });
});

describe('JtCostInputService.enqueueFulfillment', () => {
  function shipmentTx(shipment: unknown, profile: unknown = activeProfile) {
    return {
      shipment: { findUnique: vi.fn(async () => shipment) },
      jtWarehouseProfile: { findUnique: vi.fn(async () => profile) },
      shippingCostEstimate: {
        upsert: vi.fn(async ({ create }: any) => create),
      },
    };
  }

  const validShipment = {
    id: 'ship-1',
    orderId: 'order-1',
    warehouseId: 'wh-1',
    items: [{ quantity: 2, orderItem: { sku: validSku } }],
    order: {
      id: 'order-1',
      grandTotal: '100',
      shippingAddress: {
        province: 'Metro Manila', city: 'Quezon City', barangay: 'CPO', postalCode: '1100',
        fullName: 'Shopper', phone: '0900', streetAddress: 'Secret St',
      },
      payments: [{ method: 'COD' }],
    },
  };

  it('does nothing when cost is disabled', async () => {
    const service = new JtCostInputService({} as never, inventory, configService({}));
    await expect(service.enqueueFulfillment({} as never, 'ship-1')).resolves.toBeNull();
  });

  it('does not queue a fulfillment snapshot for a DISABLED warehouse profile', async () => {
    const tx = shipmentTx(validShipment, { ...activeProfile, status: 'DISABLED' });
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueFulfillment(tx as never, 'ship-1');
    expect(row).toBeNull();
    expect(tx.shippingCostEstimate.upsert).not.toHaveBeenCalled();
  });

  it('freezes shipment quantities with the fulfillment phase and shipment key', async () => {
    const tx = shipmentTx(validShipment);
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueFulfillment(tx as never, 'ship-1');
    expect(row).toMatchObject({
      orderId: 'order-1',
      shipmentId: 'ship-1',
      phase: 'FULFILLMENT',
      status: 'PENDING',
      codCollectible: '100',
    });
    expect(row?.packageSnapshot).toMatchObject({
      totalQuantity: 2,
      paymentMethod: 'COD',
      weightSource: 'CATALOG',
    });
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
    expect(row?.dedupeKey).toBe(sha(`order-1|ship-1|FULFILLMENT|${row?.inputHash}`));
  });

  it('marks an unconfigured fulfillment warehouse final', async () => {
    const tx = shipmentTx(validShipment, null);
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueFulfillment(tx as never, 'ship-1');
    expect(row).toMatchObject({ status: 'PROFILE_UNCONFIGURED', nextAttemptAt: null });
  });

  it('marks missing shipment package data final', async () => {
    const tx = shipmentTx({
      ...validShipment,
      items: [{ quantity: 1, orderItem: { sku: { ...validSku, packageHeight: null } } }],
    });
    const service = new JtCostInputService({} as never, inventory, configService());
    const row = await service.enqueueFulfillment(tx as never, 'ship-1');
    expect(row).toMatchObject({ status: 'MISSING_PACKAGE_DATA', nextAttemptAt: null });
  });
});
