import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  HEADERS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { PERMISSIONS_KEY } from '../auth/permissions.decorator.js';
import { PermissionsGuard } from '../auth/permissions.guard.js';
import { JtCargoAdminController } from './jt-cargo-admin.controller.js';
import { JtCargoModule } from './jt-cargo.module.js';

function setup(trackingProvider = 'JT_CARGO') {
  const scheduler = {
    health: vi.fn(() => ({
      enabled: true,
      pausedUntil: null,
      lastSuccessAt: null,
      lastError: null,
      counts: { due: 2, unknownScans: 1 },
    })),
    refresh: vi.fn(async (_shipmentId: string) => ({ inserted: 0 })),
  };
  const expressScheduler = {
    health: vi.fn(() => ({
      enabled: true,
      pausedUntil: null,
      lastSuccessAt: null,
      lastError: null,
      counts: { due: 1, unknownScans: 0 },
    })),
    refresh: vi.fn(async (_shipmentId: string) => ({ inserted: 0 })),
  };
  const costScheduler = {
    health: vi.fn(() => ({
      enabled: true,
      pausedUntil: null,
      lastSuccessAt: null,
      lastError: null,
      counts: { pending: 3, unconfigured: 1, unmapped: 2, unavailable: 4 },
    })),
  };
  const prisma = {
    shipment: {
      findUnique: vi.fn(async () => ({
        orderId: 'order-synthetic',
        trackingNumber: 'tracking-synthetic',
        trackingProvider,
      })),
    },
    orderNote: { create: vi.fn(async () => ({})) },
  };
  const waybill = {
    labelForShipment: vi.fn(async (_shipmentId: string) => ({
      billCode: '200000187863',
      label: null,
      pdfBase64: 'JVBERi0=',
    })),
  };
  const controller = new JtCargoAdminController(
    scheduler as never,
    prisma as never,
    costScheduler as never,
    undefined,
    expressScheduler as never,
    waybill as never,
  );
  return { controller, scheduler, expressScheduler, costScheduler, prisma, waybill };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('JtCargoAdminController', () => {
  it('registers the admin route behind JWT and permission guards', () => {
    expect(Reflect.getMetadata(PATH_METADATA, JtCargoAdminController)).toBe('admin/jt-cargo');
    expect(Reflect.getMetadata(GUARDS_METADATA, JtCargoAdminController)).toEqual([
      JwtAuthGuard,
      PermissionsGuard,
    ]);
  });

  it('requires settings permission for health but only shipment permission for refresh', () => {
    const reflector = new Reflector();
    expect(Reflect.getMetadata(PERMISSIONS_KEY, JtCargoAdminController)).toEqual([
      'SYSTEM_SETTINGS_EDIT',
    ]);
    expect(
      reflector.getAllAndOverride(PERMISSIONS_KEY, [
        JtCargoAdminController.prototype.health,
        JtCargoAdminController,
      ]),
    ).toEqual(['SYSTEM_SETTINGS_EDIT']);
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, JtCargoAdminController.prototype.refresh),
    ).toEqual(['SHIPMENT_CREATE']);
    expect(
      reflector.getAllAndOverride(PERMISSIONS_KEY, [
        JtCargoAdminController.prototype.refresh,
        JtCargoAdminController,
      ]),
    ).toEqual(['SHIPMENT_CREATE']);
  });

  it('exposes GET health with private no-store caching and POST shipment refresh', () => {
    const { health, refresh } = JtCargoAdminController.prototype;
    expect(Reflect.getMetadata(PATH_METADATA, health)).toBe('health');
    expect(Reflect.getMetadata(METHOD_METADATA, health)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(HEADERS_METADATA, health)).toContainEqual({
      name: 'Cache-Control',
      value: 'private, no-store',
    });
    expect(Reflect.getMetadata(PATH_METADATA, refresh)).toBe('shipments/:shipmentId/refresh');
    expect(Reflect.getMetadata(METHOD_METADATA, refresh)).toBe(RequestMethod.POST);
  });

  it('prints a shipment label with the shipment permission', async () => {
    const { label } = JtCargoAdminController.prototype;
    expect(Reflect.getMetadata(PATH_METADATA, label)).toBe('shipments/:shipmentId/label');
    expect(Reflect.getMetadata(METHOD_METADATA, label)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, label)).toEqual(['SHIPMENT_CREATE']);
    const { controller, waybill } = setup();
    await expect(controller.label('shipment-synthetic')).resolves.toEqual({
      billCode: '200000187863',
      label: null,
      pdfBase64: 'JVBERi0=',
    });
    expect(waybill.labelForShipment).toHaveBeenCalledWith('shipment-synthetic');
  });

  it('returns trace health at the top level and cost/express health nested', async () => {
    const { controller, scheduler, costScheduler, expressScheduler, prisma } = setup();
    await expect(Promise.resolve(controller.health())).resolves.toEqual({
      enabled: true,
      pausedUntil: null,
      lastSuccessAt: null,
      lastError: null,
      counts: { due: 2, unknownScans: 1 },
      cost: {
        enabled: true,
        pausedUntil: null,
        lastSuccessAt: null,
        lastError: null,
        counts: { pending: 3, unconfigured: 1, unmapped: 2, unavailable: 4 },
      },
      express: {
        enabled: true,
        pausedUntil: null,
        lastSuccessAt: null,
        lastError: null,
        counts: { due: 1, unknownScans: 0 },
      },
    });
    expect(scheduler.health).toHaveBeenCalledOnce();
    expect(expressScheduler.health).toHaveBeenCalledOnce();
    expect(costScheduler.health).toHaveBeenCalledOnce();
    expect(scheduler.refresh).not.toHaveBeenCalled();
    expect(prisma.orderNote.create).not.toHaveBeenCalled();
  });

  // Contract with the frontend: `adminApi.getJtCargoHealth` and the settings
  // page read a nested `counts` object, not flat due/unknownScans fields.
  it('emits the nested counts shape the frontend admin settings page consumes', async () => {
    const { controller } = setup();
    const body = await Promise.resolve(controller.health());
    expect(body.counts).toEqual({ due: 2, unknownScans: 1 });
    expect(body).not.toHaveProperty('due');
    expect(body).not.toHaveProperty('unknownScans');
  });

  it('includes service-area health when the service is injected', async () => {
    const { scheduler, prisma, costScheduler } = setup();
    const serviceArea = {
      health: vi.fn(() => ({
        enabled: true,
        loaded: true,
        provinces: 82,
        cities: 1653,
        areas: 42986,
        fetchedAt: '2026-12-21T00:00:00.000Z',
        lastError: null,
      })),
      refresh: vi.fn(async () => ({})),
    };
    const controller = new JtCargoAdminController(
      scheduler as never,
      prisma as never,
      costScheduler as never,
      serviceArea as never,
    );
    expect(controller.health()).toMatchObject({
      serviceArea: {
        loaded: true,
        provinces: 82,
        cities: 1653,
        areas: 42986,
      },
    });
    expect(serviceArea.health).toHaveBeenCalledOnce();
  });

  it('forces a service-area refresh and returns the refreshed health', async () => {
    const { scheduler, prisma, costScheduler } = setup();
    const serviceArea = {
      health: vi.fn(() => ({ enabled: true, loaded: true, lastError: null })),
      refresh: vi.fn(async () => ({})),
    };
    const controller = new JtCargoAdminController(
      scheduler as never,
      prisma as never,
      costScheduler as never,
      serviceArea as never,
    );
    await expect(controller.refreshServiceArea()).resolves.toMatchObject({ loaded: true });
    expect(serviceArea.refresh).toHaveBeenCalledOnce();
  });

  it('rejects a service-area refresh when the service is unavailable', async () => {
    const { controller } = setup();
    await expect(controller.refreshServiceArea()).rejects.toThrow(
      'J&T service area is not configured',
    );
  });

  it('waits for a successful refresh before writing one SYSTEM note and returning the receipt', async () => {    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T01:00:00.000Z'));
    const { controller, scheduler, expressScheduler, prisma } = setup();
    let completeRefresh!: (result: { inserted: number }) => void;
    scheduler.refresh.mockReturnValueOnce(new Promise((resolve) => {
      completeRefresh = resolve;
    }));

    const result = controller.refresh('shipment-synthetic');
    await Promise.resolve();
    expect(scheduler.refresh).toHaveBeenCalledExactlyOnceWith('shipment-synthetic');
    expect(prisma.shipment.findUnique).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'shipment-synthetic' },
      select: { orderId: true, trackingNumber: true, trackingProvider: true },
    });
    expect(prisma.orderNote.create).not.toHaveBeenCalled();
    expect(expressScheduler.refresh).not.toHaveBeenCalled();

    completeRefresh({ inserted: 0 });
    await expect(result).resolves.toEqual({
      shipmentId: 'shipment-synthetic',
      refreshedAt: '2026-11-30T01:00:00.000Z',
      trackingNumber: 'tracking-synthetic',
    });
    expect(prisma.orderNote.create).toHaveBeenCalledExactlyOnceWith({
      data: {
        orderId: 'order-synthetic',
        noteType: 'SYSTEM',
        content: 'J&T Cargo trace refreshed manually',
      },
    });
  });

  it('routes a JT_EXPRESS shipment refresh through the Express scheduler', async () => {
    const { controller, scheduler, expressScheduler, prisma } = setup('JT_EXPRESS');
    await expect(controller.refresh('shipment-synthetic')).resolves.toMatchObject({
      shipmentId: 'shipment-synthetic',
      trackingNumber: 'tracking-synthetic',
    });
    expect(expressScheduler.refresh).toHaveBeenCalledExactlyOnceWith('shipment-synthetic');
    expect(scheduler.refresh).not.toHaveBeenCalled();
    expect(prisma.orderNote.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ content: 'J&T Express trace refreshed manually' }),
    });
  });

  it('rejects a JT_EXPRESS refresh when the Express scheduler is not wired', async () => {
    const { prisma, scheduler, costScheduler } = setup('JT_EXPRESS');
    const controller = new JtCargoAdminController(
      scheduler as never,
      prisma as never,
      costScheduler as never,
    );
    await expect(controller.refresh('shipment-synthetic')).rejects.toThrow(
      'J&T Express tracking is not configured',
    );
  });

  it.each([
    'Refresh limited to once per minute',
    'Shipment is not J&T Cargo',
    'Trace request failed',
  ])('propagates refresh failure without writing a note: %s', async (message) => {
    const { controller, scheduler, prisma } = setup();
    const failure = new Error(message);
    scheduler.refresh.mockRejectedValueOnce(failure);

    await expect(controller.refresh('shipment-synthetic')).rejects.toBe(failure);
    expect(prisma.orderNote.create).not.toHaveBeenCalled();
  });

  it('does not write a note if the refreshed shipment can no longer be found', async () => {
    const { controller, prisma } = setup();
    prisma.shipment.findUnique.mockResolvedValueOnce(null as never);

    await expect(controller.refresh('shipment-synthetic')).rejects.toThrow('Shipment not found');
    expect(prisma.orderNote.create).not.toHaveBeenCalled();
  });

  it('does not report success when the audit note cannot be saved', async () => {
    const { controller, prisma } = setup();
    const failure = new Error('Audit write failed');
    prisma.orderNote.create.mockRejectedValueOnce(failure);

    await expect(controller.refresh('shipment-synthetic')).rejects.toBe(failure);
  });
});

describe('JtCargoModule', () => {
  it('registers the admin controller', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, JtCargoModule)).toContain(
      JtCargoAdminController,
    );
  });
});
