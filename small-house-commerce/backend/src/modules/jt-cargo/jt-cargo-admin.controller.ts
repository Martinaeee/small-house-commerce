import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Optional,
  Param,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Permissions } from '../auth/permissions.decorator.js';
import { PermissionsGuard } from '../auth/permissions.guard.js';
import { JtCostScheduler } from './jt-cost.scheduler.js';
import { JtCargoWaybillService } from './jt-cargo-waybill.service.js';
import { JtExpressTraceScheduler } from './jt-express-trace.scheduler.js';
import { JtServiceAreaService } from './jt-service-area.service.js';
import { JtTraceScheduler } from './jt-trace.scheduler.js';

@Controller('admin/jt-cargo')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Permissions('SYSTEM_SETTINGS_EDIT')
export class JtCargoAdminController {
  constructor(
    private readonly scheduler: JtTraceScheduler,
    private readonly prisma: PrismaService,
    private readonly costScheduler: JtCostScheduler,
    @Optional() private readonly serviceArea?: JtServiceAreaService,
    @Optional() private readonly expressScheduler?: JtExpressTraceScheduler,
    @Optional() private readonly waybill?: JtCargoWaybillService,
  ) {}

  @Get('health')
  @Header('Cache-Control', 'private, no-store')
  health() {
    // Keep the existing trace contract at the top level and add cost health
    // under `cost` so the settings page can render both without a breaking
    // shape change.
    return {
      ...this.scheduler.health(),
      cost: this.costScheduler.health(),
      ...(this.serviceArea ? { serviceArea: this.serviceArea.health() } : {}),
      ...(this.expressScheduler
        ? { express: this.expressScheduler.health() }
        : {}),
    };
  }

  @Post('service-area/refresh')
  async refreshServiceArea() {
    if (!this.serviceArea) {
      throw new ServiceUnavailableException('J&T service area is not configured');
    }
    await this.serviceArea.refresh();
    return this.serviceArea.health();
  }

  @Post('shipments/:shipmentId/label')
  @Permissions('SHIPMENT_CREATE')
  label(@Param('shipmentId') shipmentId: string) {
    if (!this.waybill) {
      throw new ServiceUnavailableException('J&T Cargo label printing is not configured');
    }
    return this.waybill.labelForShipment(shipmentId);
  }

  @Post('shipments/:shipmentId/refresh')
  @Permissions('SHIPMENT_CREATE')
  async refresh(@Param('shipmentId') shipmentId: string) {
    const target = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: { orderId: true, trackingNumber: true, trackingProvider: true },
    });
    if (!target) throw new NotFoundException('Shipment not found');
    if (target.trackingProvider === 'JT_EXPRESS') {
      if (!this.expressScheduler) {
        throw new ServiceUnavailableException(
          'J&T Express tracking is not configured',
        );
      }
      await this.expressScheduler.refresh(shipmentId);
    } else {
      await this.scheduler.refresh(shipmentId);
    }
    await this.prisma.orderNote.create({
      data: {
        orderId: target.orderId,
        noteType: 'SYSTEM',
        content:
          target.trackingProvider === 'JT_EXPRESS'
            ? 'J&T Express trace refreshed manually'
            : 'J&T Cargo trace refreshed manually',
      },
    });
    return {
      shipmentId,
      refreshedAt: new Date().toISOString(),
      trackingNumber: target.trackingNumber,
    };
  }
}
