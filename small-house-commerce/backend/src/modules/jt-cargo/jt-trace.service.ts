import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { LogisticsEventService } from '../orders/logistics-event.service.js';
import { signShipmentWithin } from '../orders/sign-shipment.js';
import type { JtTraceItem } from './jt-cargo.client.js';
import { mapJtTrace } from './jt-trace.mapper.js';

@Injectable()
export class JtTraceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: LogisticsEventService,
  ) {}

  async ingest(item: JtTraceItem): Promise<{ inserted: number; skipped: number }> {
    const shipment = await this.prisma.shipment.findFirst({
      where: { trackingNumber: item.billCode, trackingProvider: 'JT_CARGO' },
      select: { id: true, orderId: true },
    });
    if (!shipment) return { inserted: 0, skipped: 0 };
    const mapped = mapJtTrace(item, new Date());
    let inserted = 0;
    let deliveredAt: Date | null = null;
    for (const event of mapped.events) {
      await this.events.record(
        shipment.orderId,
        shipment.id,
        event,
        undefined,
      );
      inserted += 1;
      if (
        event.normalizedStatus === 'SIGNED' &&
        event.eventTime &&
        (!deliveredAt || event.eventTime > deliveredAt)
      ) {
        deliveredAt = event.eventTime;
      }
    }
    if (deliveredAt) {
      await this.signDelivered(shipment.orderId, shipment.id, deliveredAt);
    }
    return { inserted, skipped: mapped.skipped };
  }

  private async signDelivered(orderId: string, shipmentId: string, at: Date) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id: orderId },
        select: {
          orderStatus: true,
          shipments: { where: { id: shipmentId }, select: { status: true } },
        },
      });
      if (
        !order ||
        order.orderStatus !== 'SHIPPING' ||
        order.shipments[0]?.status !== 'SHIPPING'
      ) {
        return;
      }
      await signShipmentWithin(tx, orderId, shipmentId, {
        source: 'SYSTEM',
        at,
      });
    });
  }
}
