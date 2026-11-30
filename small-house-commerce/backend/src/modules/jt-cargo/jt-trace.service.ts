import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { LogisticsEventService } from '../orders/logistics-event.service.js';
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
    for (const event of mapped.events) {
      await this.events.record(
        shipment.orderId,
        shipment.id,
        event,
        undefined,
      );
      inserted += 1;
    }
    return { inserted, skipped: mapped.skipped };
  }
}
