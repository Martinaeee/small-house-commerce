import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard.js';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator.js';
import { PermissionsGuard } from '../../auth/permissions.guard.js';
import { AdminCodWeeklyReportController } from './cod-weekly-report.controller.js';

function setup() {
  const report = {
    previewLastCompletedWeek: vi.fn(async () => ({ orderCount: 0 })),
    sendLastCompletedWeek: vi.fn(async () => ({ sent: true })),
  };
  const controller = new AdminCodWeeklyReportController(report as never);
  return { controller, report };
}

describe('AdminCodWeeklyReportController', () => {
  it('registers under admin with auth and permission guards', () => {
    expect(Reflect.getMetadata(PATH_METADATA, AdminCodWeeklyReportController)).toBe(
      'admin/cod-weekly-report',
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, AdminCodWeeklyReportController)).toEqual([
      JwtAuthGuard,
      PermissionsGuard,
    ]);
  });

  it('requires ORDER_CONFIRM for preview and manual send', () => {
    const { preview, send } = AdminCodWeeklyReportController.prototype;
    expect(Reflect.getMetadata(PERMISSIONS_KEY, preview as object)).toEqual([
      'ORDER_CONFIRM',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, send as object)).toEqual([
      'ORDER_CONFIRM',
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, preview as object)).toBe('preview');
    expect(Reflect.getMetadata(METHOD_METADATA, preview as object)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, send as object)).toBe('send');
    expect(Reflect.getMetadata(METHOD_METADATA, send as object)).toBe(
      RequestMethod.POST,
    );
  });

  it('delegates preview and send', async () => {
    const { controller, report } = setup();
    await expect(controller.preview()).resolves.toEqual({ orderCount: 0 });
    await controller.send();
    expect(report.previewLastCompletedWeek).toHaveBeenCalledTimes(1);
    expect(report.sendLastCompletedWeek).toHaveBeenCalledTimes(1);
  });
});
