import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export type LogisticsStatus =
  | 'UNKNOWN'
  | 'SHIPPED'
  | 'IN_TRANSIT'
  | 'OUT_FOR_DELIVERY'
  | 'SIGNED'
  | 'FAILED_DELIVERY'
  | 'RETURNING'
  | 'RETURNED';

export type LogisticsSource = 'QIANYI' | 'JT_CARGO' | 'JT_EXPRESS' | 'ADMIN';

export interface RecordLogisticsEventInput {
  normalizedStatus: LogisticsStatus;
  source?: LogisticsSource;
  externalStatus?: string | null;
  externalEventId?: string | null;
  eventTime?: Date | null;
  province?: string | null;
  city?: string | null;
  area?: string | null;
  description?: string | null;
  scanCode?: string | null;
  scanType?: string | null;
  networkName?: string | null;
  nextStopName?: string | null;
  problemType?: string | null;
  staffName?: string | null;
  staffContact?: string | null;
  photoUrls?: Prisma.InputJsonValue | null;
  rawPayload?: Prisma.InputJsonValue | null;
  rawPayloadReference?: string | null;
}

/**
 * §64-66 logistics events.
 *
 * The carrier's own wording is stored next to the normalized state, and the
 * events are append-only facts: recording one never moves the shipment or the
 * order on its own. A carrier can deliver the same webhook several times, so
 * `(shipment_id, external_event_id)` is the idempotency key; manual entries
 * without an external id are deduplicated by state and event time.
 */
@Injectable()
export class LogisticsEventService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * `client` defaults to the root PrismaService, but a caller that has just
   * created the shipment inside its own transaction MUST pass that `tx`: the
   * row is not visible on another connection until commit.
   */
  async record(
    orderId: string,
    shipmentId: string,
    input: RecordLogisticsEventInput,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const shipment = await client.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment || shipment.orderId !== orderId) {
      throw new NotFoundException('Shipment not found for this order');
    }

    const eventTime = input.eventTime ?? new Date();
    const externalEventId = input.externalEventId ?? null;

    const existing = await client.logisticsEvent.findFirst({
      where: externalEventId
        ? { shipmentId, externalEventId }
        : { shipmentId, externalEventId: null, normalizedStatus: input.normalizedStatus, eventTime },
    });
    if (existing) return existing;

    try {
      return await client.logisticsEvent.create({
        data: {
          shipmentId,
          carrier: shipment.carrier,
          source: input.source ?? 'QIANYI',
          externalEventId,
          externalStatus: input.externalStatus ?? input.normalizedStatus,
          normalizedStatus: input.normalizedStatus,
          eventTime,
          province: input.province ?? null,
          city: input.city ?? null,
          area: input.area ?? null,
          description: input.description ?? null,
          scanCode: input.scanCode ?? null,
          scanType: input.scanType ?? null,
          networkName: input.networkName ?? null,
          nextStopName: input.nextStopName ?? null,
          problemType: input.problemType ?? null,
          staffName: input.staffName ?? null,
          staffContact: input.staffContact ?? null,
          photoUrls: input.photoUrls ?? Prisma.DbNull,
          rawPayload: input.rawPayload ?? Prisma.DbNull,
          rawPayloadReference: input.rawPayloadReference ?? null,
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2002' || !externalEventId) throw error;
      const raced = await client.logisticsEvent.findFirst({
        where: { shipmentId, externalEventId },
      });
      if (!raced) throw error;
      return raced;
    }
  }
}
