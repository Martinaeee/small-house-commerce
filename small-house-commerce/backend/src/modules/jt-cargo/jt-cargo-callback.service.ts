import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JtCargoClient, type JtTraceDetail } from './jt-cargo.client.js';
import { JtTraceService } from './jt-trace.service.js';

export interface JtCargoCallbackHeaders {
  apiAccount?: string;
  digest?: string;
  timestamp?: string;
}

function text(value: unknown): string | null {
  if (value == null) return null;
  const trimmed = String(value).trim();
  return trimmed || null;
}

@Injectable()
export class JtCargoCallbackService {
  constructor(
    private readonly client: JtCargoClient,
    private readonly prisma: PrismaService,
    private readonly trace: JtTraceService,
  ) {}

  async orderStatus(
    headers: JtCargoCallbackHeaders,
    bizContent: string,
  ): Promise<{ matched: boolean; recorded: boolean }> {
    const payload = this.parse(headers, bizContent);
    const txlogisticId = text(payload.txlogisticId);
    const billCode = text(payload.billCode);
    const where = [
      ...(txlogisticId ? [{ carrierOrderNumber: txlogisticId }] : []),
      ...(billCode ? [{ trackingNumber: billCode }] : []),
    ];
    if (where.length === 0) return { matched: false, recorded: false };
    const shipment = await this.prisma.shipment.findFirst({
      where: { trackingProvider: 'JT_CARGO', OR: where },
      select: { id: true, orderId: true, trackingNumber: true },
    });
    if (!shipment?.trackingNumber) return { matched: false, recorded: false };

    const scanType = text(payload.scanType);
    const descriptionParts = [
      scanType,
      text(payload.reason),
      text(payload.pickStaffName),
      text(payload.pickStaffPhone),
    ].filter((part): part is string => Boolean(part));
    const result = await this.trace.ingest({
      billCode: shipment.trackingNumber,
      details: [
        {
          scanTime: text(payload.time) ?? undefined,
          scanType: scanType ?? undefined,
          desc: descriptionParts.join(' · ') || undefined,
        },
      ],
    });
    return { matched: true, recorded: result.inserted > 0 };
  }

  async logistics(
    headers: JtCargoCallbackHeaders,
    bizContent: string,
  ): Promise<{ matched: boolean; recorded: boolean }> {
    const payload = this.parse(headers, bizContent);
    const billCode = text(payload.billCode);
    if (!billCode) {
      throw new BadRequestException('J&T Cargo callback billCode is required');
    }
    const details = Array.isArray(payload.details)
      ? (payload.details.filter(
          (detail): detail is JtTraceDetail =>
            Boolean(detail) && typeof detail === 'object' && !Array.isArray(detail),
        ) as JtTraceDetail[])
      : [];
    const result = await this.trace.ingest({ billCode, details });
    return { matched: result.inserted + result.skipped > 0, recorded: result.inserted > 0 };
  }

  async settlement(
    headers: JtCargoCallbackHeaders,
    bizContent: string,
  ): Promise<{ matched: boolean; recorded: boolean }> {
    const payload = this.parse(headers, bizContent);
    const waybillNo = text(payload.waybillNo);
    if (!waybillNo) {
      throw new BadRequestException('J&T Cargo callback waybillNo is required');
    }
    const shipment = await this.prisma.shipment.findFirst({
      where: { trackingProvider: 'JT_CARGO', trackingNumber: waybillNo },
      select: { id: true, orderId: true },
    });
    if (!shipment) return { matched: false, recorded: false };

    const content = [
      'J&T Cargo settlement return:',
      `waybill ${waybillNo}`,
      `totalFreight ${text(payload.totalFreight) ?? '-'}`,
      `freight ${text(payload.freight) ?? '-'}`,
      `packageChargeWeight ${text(payload.packageChargeWeight) ?? '-'}`,
      `insuredFee ${text(payload.insuredFee) ?? '-'}`,
      `customerCode ${text(payload.customerCode) ?? '-'}`,
    ].join(', ').slice(0, 2000);
    const existing = await this.prisma.orderNote.findFirst({
      where: {
        orderId: shipment.orderId,
        noteType: 'SYSTEM',
        content,
      },
      select: { id: true },
    });
    if (existing) return { matched: true, recorded: false };
    await this.prisma.orderNote.create({
      data: {
        orderId: shipment.orderId,
        noteType: 'SYSTEM',
        content,
      },
    });
    return { matched: true, recorded: true };
  }

  private parse(
    headers: JtCargoCallbackHeaders,
    bizContent: string,
  ): Record<string, unknown> {
    if (!this.client.verifyCallback(headers, bizContent)) {
      throw new UnauthorizedException('Invalid J&T Cargo callback signature');
    }
    let payload: unknown;
    try {
      payload = JSON.parse(bizContent);
    } catch {
      throw new BadRequestException('Invalid J&T Cargo callback payload');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException('Invalid J&T Cargo callback payload');
    }
    return payload as Record<string, unknown>;
  }
}
