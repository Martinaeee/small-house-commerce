import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard.js';
import { Permissions } from '../../auth/permissions.decorator.js';
import { PermissionsGuard } from '../../auth/permissions.guard.js';
import { CodWeeklyReportService } from '../cod-weekly-report.service.js';

@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('admin/cod-weekly-report')
export class AdminCodWeeklyReportController {
  constructor(private readonly reports: CodWeeklyReportService) {}

  @Get('preview')
  @Permissions('ORDER_CONFIRM')
  preview() {
    return this.reports.previewLastCompletedWeek();
  }

  @Get('history')
  @Permissions('ORDER_CONFIRM')
  history() {
    return this.reports.listHistory();
  }

  @Post('send')
  @Permissions('ORDER_CONFIRM')
  send() {
    return this.reports.sendLastCompletedWeek();
  }
}
