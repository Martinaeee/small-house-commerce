import 'reflect-metadata';
import { BadRequestException, RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { PERMISSIONS_KEY } from '../auth/permissions.decorator.js';
import { PermissionsGuard } from '../auth/permissions.guard.js';
import { psgcKey } from './jt-address-mapper.js';
import {
  addressMappingSchema,
  JtCargoCostAdminController,
  warehouseProfileSchema,
} from './jt-cargo-cost-admin.controller.js';
import { JtCargoModule } from './jt-cargo.module.js';

const WAREHOUSE_ID = 'warehouse-synthetic';

/** Fully synthetic profile row, including a fake secret the API must strip. */
function profileRow() {
  return {
    id: 'profile-synthetic',
    warehouseId: WAREHOUSE_ID,
    status: 'ACTIVE',
    currency: 'PHP',
    paymentType: 1,
    expressType: 'EXPRESS-SYNTHETIC',
    deliveryType: 'DELIVERY-SYNTHETIC',
    goodsType: 'GOODS-SYNTHETIC',
    sendProvince: 'PROV-SYNTHETIC',
    sendCity: 'CITY-SYNTHETIC',
    sendArea: 'AREA-SYNTHETIC',
    credentialKey: 'credential-key-synthetic',
    createdAt: new Date('2026-11-30T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    warehouse: { name: 'GMA warehouse' },
  };
}

function setup() {
  const prisma = {
    jtWarehouseProfile: {
      findMany: vi.fn(async () => [profileRow()]),
      upsert: vi.fn(async (args: {
        create?: Record<string, unknown>;
        update?: Record<string, unknown>;
      }) => ({
        ...profileRow(),
        ...(args.create ?? {}),
        ...(args.update ?? {}),
        warehouse: { name: 'GMA warehouse' },
      })),
    },
    jtAddressMapping: {
      findMany: vi.fn(async () => [{ id: 'mapping-synthetic' }]),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: 'mapping-created',
        ...args.data,
      })),
      findUnique: vi.fn(async () => ({ id: 'mapping-synthetic' })),
      update: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: 'mapping-synthetic',
        ...args.data,
      })),
    },
    // Presence proves the controller never resets or deletes cost estimates.
    shippingCostEstimate: { deleteMany: vi.fn() },
  };
  const controller = new JtCargoCostAdminController(prisma as never);
  return { controller, prisma };
}

const profileInput = {
  status: 'ACTIVE' as const,
  currency: 'PHP' as const,
  paymentType: 1,
  expressType: 'EXPRESS-SYNTHETIC',
  deliveryType: 'DELIVERY-SYNTHETIC',
  goodsType: 'GOODS-SYNTHETIC',
  sendProvince: 'PROV-SYNTHETIC',
  sendCity: 'CITY-SYNTHETIC',
  sendArea: 'AREA-SYNTHETIC',
};

const mappingInput = {
  psgcProvince: 'Metro Manila',
  psgcCity: 'Quezon City',
  psgcBarangay: 'Barangay Synthetic',
  jtProvince: 'METRO-MANILA',
  jtCity: 'QUEZON-CITY',
  jtArea: 'AREA-SYNTHETIC',
  status: 'MANUAL_VERIFIED' as const,
};

describe('JtCargoCostAdminController metadata', () => {
  it('registers under admin/jt-cargo behind JWT and permission guards', () => {
    expect(
      Reflect.getMetadata(PATH_METADATA, JtCargoCostAdminController),
    ).toBe('admin/jt-cargo');
    expect(
      Reflect.getMetadata(GUARDS_METADATA, JtCargoCostAdminController),
    ).toEqual([JwtAuthGuard, PermissionsGuard]);
  });

  it('protects profile and mapping edits with SYSTEM_SETTINGS_EDIT', () => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, JtCargoCostAdminController),
    ).toEqual(['SYSTEM_SETTINGS_EDIT']);
  });

  it('exposes the ruled profile and mapping routes', () => {
    const proto = JtCargoCostAdminController.prototype;
    const route = (handler: object) => ({
      path: Reflect.getMetadata(PATH_METADATA, handler),
      method: Reflect.getMetadata(METHOD_METADATA, handler),
    });
    expect(route(proto.listProfiles)).toEqual({
      path: 'warehouse-profiles',
      method: RequestMethod.GET,
    });
    expect(route(proto.upsertProfile)).toEqual({
      path: 'warehouse-profiles/:warehouseId',
      method: RequestMethod.PUT,
    });
    expect(route(proto.listMappings)).toEqual({
      path: 'address-mappings',
      method: RequestMethod.GET,
    });
    expect(route(proto.createMapping)).toEqual({
      path: 'address-mappings',
      method: RequestMethod.POST,
    });
    expect(route(proto.updateMapping)).toEqual({
      path: 'address-mappings/:id',
      method: RequestMethod.PUT,
    });
  });

  it('is registered in JtCargoModule', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, JtCargoModule),
    ).toContain(JtCargoCostAdminController);
  });
});

describe('JtCargoCostAdminController warehouse profiles', () => {
  it('lists profiles with the warehouse label and never a credential key', async () => {
    const { controller, prisma } = setup();
    const rows = await controller.listProfiles();

    expect(prisma.jtWarehouseProfile.findMany).toHaveBeenCalledWith({
      orderBy: { updatedAt: 'desc' },
      include: { warehouse: { select: { name: true } } },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'profile-synthetic',
      warehouseId: WAREHOUSE_ID,
      warehouseName: 'GMA warehouse',
      status: 'ACTIVE',
    });
    expect(rows[0]).not.toHaveProperty('credentialKey');
    expect(rows[0]).not.toHaveProperty('warehouse');
  });

  it('upserts by warehouseId with only whitelisted fields', async () => {
    const { controller, prisma } = setup();
    await controller.upsertProfile(WAREHOUSE_ID, profileInput);

    const call = (prisma.jtWarehouseProfile.upsert as Mock).mock.calls[0][0];
    expect(call.where).toEqual({ warehouseId: WAREHOUSE_ID });
    expect(call.create).toEqual({
      warehouseId: WAREHOUSE_ID,
      status: 'ACTIVE',
      currency: 'PHP',
      paymentType: 1,
      expressType: 'EXPRESS-SYNTHETIC',
      deliveryType: 'DELIVERY-SYNTHETIC',
      goodsType: 'GOODS-SYNTHETIC',
      sendProvince: 'PROV-SYNTHETIC',
      sendCity: 'CITY-SYNTHETIC',
      sendArea: 'AREA-SYNTHETIC',
      senderName: null,
      senderPhone: null,
      senderAddress: null,
      senderPostalCode: null,
    });
    expect(call.create).not.toHaveProperty('credentialKey');
    expect(call.update).not.toHaveProperty('credentialKey');
  });

  it('does not delete or reset cost estimates while upserting a profile', async () => {
    const { controller, prisma } = setup();
    await controller.upsertProfile(WAREHOUSE_ID, profileInput);
    expect(prisma.shippingCostEstimate.deleteMany).not.toHaveBeenCalled();
  });
});

describe('JtCargoCostAdminController address mappings', () => {
  it('lists mappings', async () => {
    const { controller, prisma } = setup();
    await controller.listMappings();
    expect(prisma.jtAddressMapping.findMany).toHaveBeenCalledWith({
      orderBy: { updatedAt: 'desc' },
    });
  });

  it('creates a mapping with a server-computed psgcKey', async () => {
    const { controller, prisma } = setup();
    await controller.createMapping(mappingInput);

    expect(prisma.jtAddressMapping.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        psgcKey: psgcKey('Metro Manila', 'Quezon City', 'Barangay Synthetic'),
        psgcProvince: 'Metro Manila',
        psgcCity: 'Quezon City',
        psgcBarangay: 'Barangay Synthetic',
        jtArea: 'AREA-SYNTHETIC',
        status: 'MANUAL_VERIFIED',
      }),
    });
  });

  it('treats an absent barangay as a null nullable column', async () => {
    const { controller, prisma } = setup();
    await controller.createMapping({
      psgcProvince: 'Metro Manila',
      psgcCity: 'Quezon City',
      jtProvince: 'METRO-MANILA',
      jtCity: 'QUEZON-CITY',
      jtArea: '',
      status: 'MANUAL_VERIFIED' as const,
    });

    expect(prisma.jtAddressMapping.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        psgcKey: psgcKey('Metro Manila', 'Quezon City', null),
        psgcBarangay: null,
      }),
    });
  });

  it('refuses to update a mapping that does not exist', async () => {
    const { controller, prisma } = setup();
    prisma.jtAddressMapping.findUnique.mockResolvedValueOnce(null as never);

    await expect(
      controller.updateMapping('missing-synthetic', mappingInput),
    ).rejects.toThrow('Address mapping not found');
    expect(prisma.jtAddressMapping.update).not.toHaveBeenCalled();
  });

  it('updates an existing mapping', async () => {
    const { controller, prisma } = setup();
    await controller.updateMapping('mapping-synthetic', mappingInput);

    expect(prisma.jtAddressMapping.findUnique).toHaveBeenCalledWith({
      where: { id: 'mapping-synthetic' },
      select: { id: true },
    });
    expect(prisma.jtAddressMapping.update).toHaveBeenCalledWith({
      where: { id: 'mapping-synthetic' },
      data: expect.objectContaining({
        psgcKey: psgcKey('Metro Manila', 'Quezon City', 'Barangay Synthetic'),
      }),
    });
  });
});

describe('JtCargoCostAdminController input validation', () => {
  it.each([
    'credentialKey',
    'apiAccount',
    'privateKey',
    'customerCode',
    'passwordCipher',
  ])('rejects secret field %s on a profile', (field) => {
    expect(
      warehouseProfileSchemaSafeParse({ ...profileInput, [field]: 'synthetic' }),
    ).toBe(false);
    expect(() =>
      new ZodValidationPipe(warehouseProfileSchema).transform({
        ...profileInput,
        [field]: 'synthetic',
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects a currency other than PHP', () => {
    expect(
      warehouseProfileSchemaSafeParse({ ...profileInput, currency: 'USD' }),
    ).toBe(false);
  });

  it('requires the J&T request fields to enable an ACTIVE profile', () => {
    expect(
      warehouseProfileSchemaSafeParse({ status: 'ACTIVE', currency: 'PHP' }),
    ).toBe(false);
    expect(
      warehouseProfileSchemaSafeParse({ status: 'UNCONFIGURED' }),
    ).toBe(true);
  });

  it('rejects a status outside the profile enum', () => {
    expect(
      warehouseProfileSchemaSafeParse({ ...profileInput, status: 'READY' }),
    ).toBe(false);
  });

  it('rejects an empty jtArea when a barangay is supplied', () => {
    expect(
      addressMappingSchemaSafeParse({ ...mappingInput, jtArea: '' }),
    ).toBe(false);
    expect(() =>
      new ZodValidationPipe(addressMappingSchema).transform({
        ...mappingInput,
        jtArea: '',
      }),
    ).toThrow(BadRequestException);
  });

  it('accepts an empty jtArea when there is no barangay', () => {
    expect(
      addressMappingSchemaSafeParse({
        psgcProvince: mappingInput.psgcProvince,
        psgcCity: mappingInput.psgcCity,
        jtProvince: mappingInput.jtProvince,
        jtCity: mappingInput.jtCity,
        jtArea: '',
        status: mappingInput.status,
      }),
    ).toBe(true);
  });

  it('never accepts a client-supplied psgcKey', () => {
    expect(
      addressMappingSchemaSafeParse({ ...mappingInput, psgcKey: 'client-made' }),
    ).toBe(false);
  });

  it('rejects a mapping status outside the mapping enum', () => {
    expect(
      addressMappingSchemaSafeParse({ ...mappingInput, status: 'ACTIVE' }),
    ).toBe(false);
  });
});
function warehouseProfileSchemaSafeParse(value: unknown): boolean {
  return warehouseProfileSchema.safeParse(value).success;
}

function addressMappingSchemaSafeParse(value: unknown): boolean {
  return addressMappingSchema.safeParse(value).success;
}
