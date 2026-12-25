import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  HEADERS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { PERMISSIONS_KEY } from '../auth/permissions.decorator.js';
import { PermissionsGuard } from '../auth/permissions.guard.js';
import { JtCargoModule } from './jt-cargo.module.js';
import { JtCargoOrdersController } from './jt-cargo-orders.controller.js';

describe('JtCargoOrdersController', () => {
  it('registers a read-only admin route with JWT, permissions, and no-store caching', () => {
    expect(Reflect.getMetadata(PATH_METADATA, JtCargoOrdersController)).toBe(
      'admin/jt-cargo/orders',
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, JtCargoOrdersController)).toEqual([
      JwtAuthGuard,
      PermissionsGuard,
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, JtCargoOrdersController)).toEqual([
      'ORDER_VIEW_ALL',
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, JtCargoOrdersController.prototype.list)).toBe(
      '/',
    );
    expect(
      Reflect.getMetadata(METHOD_METADATA, JtCargoOrdersController.prototype.list),
    ).toBe(RequestMethod.GET);
    expect(
      Reflect.getMetadata(HEADERS_METADATA, JtCargoOrdersController.prototype.list),
    ).toContainEqual({ name: 'Cache-Control', value: 'private, no-store' });
    expect(
      Reflect.getMetadata(PATH_METADATA, JtCargoOrdersController.prototype.trace),
    ).toBe('trace');
    expect(
      Reflect.getMetadata(METHOD_METADATA, JtCargoOrdersController.prototype.trace),
    ).toBe(RequestMethod.GET);
    expect(
      Reflect.getMetadata(HEADERS_METADATA, JtCargoOrdersController.prototype.trace),
    ).toContainEqual({ name: 'Cache-Control', value: 'private, no-store' });
  });

  it('delegates validated list queries to the service', async () => {
    const service = {
      list: vi.fn(async () => ({ rows: [] })),
      trace: vi.fn(async () => ({ billCode: '200005071099', events: [] })),
    };
    const controller = new JtCargoOrdersController(service as never);

    await expect(
      controller.list({ query: ' PH100025-1 ', page: 2, pageSize: 10 }),
    ).resolves.toEqual({ rows: [] });
    expect(service.list).toHaveBeenCalledWith({
      query: 'PH100025-1',
      page: 2,
      pageSize: 10,
    });

    await expect(
      controller.trace({ billCode: ' 200005071099 ' }),
    ).resolves.toEqual({ billCode: '200005071099', events: [] });
    expect(service.trace).toHaveBeenCalledWith('200005071099');
  });

  it('is registered in JtCargoModule', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, JtCargoModule)).toContain(
      JtCargoOrdersController,
    );
  });
});
