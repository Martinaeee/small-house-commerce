import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { buildPackageInput, type CostPackageLine } from './jt-package-input.js';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Stable JSON for hashing: object keys are sorted recursively so two inputs
 * with the same values always hash identically regardless of key order.
 */
function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((result, key) => {
        result[key] = stableValue((value as Record<string, unknown>)[key]);
        return result;
      }, {});
  }
  return value;
}

export function inputHashFor(input: unknown): string {
  return sha256(JSON.stringify(stableValue(input)));
}

type CostPhase = 'INITIAL' | 'FULFILLMENT';

type CostAddress = {
  province?: string | null;
  city?: string | null;
  barangay?: string | null;
  postalCode?: string | null;
} | null;

type CostOrder = {
  id: string;
  grandTotal: unknown;
  shippingAddress: CostAddress;
  payments?: Array<{ method?: string | null }>;
};

type CostProfile = {
  id: string;
  warehouseId: string;
  status: string;
  currency?: string | null;
  sendProvince?: string | null;
  sendCity?: string | null;
  sendArea?: string | null;
} | null;

interface FreezeRequest {
  orderId: string;
  shipmentId: string | null;
  phase: CostPhase;
  warehouseId: string;
  order: CostOrder;
  lines: CostPackageLine[];
}

/**
 * Freezes the cost inputs in the caller's transaction and inserts the async
 * estimate row. This service never calls J&T: it only writes the snapshot the
 * worker (task 7) will later quote. Every snapshot holds routing/package data
 * only — never recipient PII or credentials.
 */
@Injectable()
export class JtCostInputService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly config: ConfigService,
  ) {}

  async enqueueInitial(
    client: Prisma.TransactionClient,
    orderId: string,
  ): Promise<Prisma.ShippingCostEstimateModel | null> {
    if (!this.costEnabled()) return null;

    const order = await client.order.findUnique({
      where: { id: orderId },
      include: {
        shippingAddress: true,
        items: { include: { sku: true } },
        payments: { take: 1, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!order) return null;

    const warehouse = await this.inventory.defaultWarehouse(client);
    const profile = await client.jtWarehouseProfile.findUnique({
      where: { warehouseId: warehouse.id },
    });

    return this.freeze(client, {
      orderId: order.id,
      shipmentId: null,
      phase: 'INITIAL',
      warehouseId: warehouse.id,
      order: order as unknown as CostOrder,
      lines: order.items.map((item) => ({
        quantity: item.quantity,
        sku: item.sku,
      })),
    }, profile as unknown as CostProfile);
  }

  async enqueueFulfillment(
    client: Prisma.TransactionClient,
    shipmentId: string,
  ): Promise<Prisma.ShippingCostEstimateModel | null> {
    if (!this.costEnabled()) return null;

    const shipment = await client.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        warehouse: true,
        order: {
          include: {
            shippingAddress: true,
            payments: { take: 1, orderBy: { createdAt: 'asc' } },
          },
        },
        items: { include: { orderItem: { include: { sku: true } } } },
      },
    });
    if (!shipment) return null;

    const profile = await client.jtWarehouseProfile.findUnique({
      where: { warehouseId: shipment.warehouseId },
    });

    return this.freeze(client, {
      orderId: shipment.orderId,
      shipmentId: shipment.id,
      phase: 'FULFILLMENT',
      warehouseId: shipment.warehouseId,
      order: shipment.order as unknown as CostOrder,
      lines: shipment.items.map((item) => ({
        quantity: item.quantity,
        sku: item.orderItem.sku,
      })),
    }, profile as unknown as CostProfile);
  }

  private costEnabled(): boolean {
    const raw = this.config.get<string>('jtCargo.costEnabled');
    const flag = String(raw ?? 'false').trim().toLowerCase();
    return flag === 'true' || flag === '1';
  }

  private async freeze(
    client: Prisma.TransactionClient,
    request: FreezeRequest,
    profile: CostProfile,
  ): Promise<Prisma.ShippingCostEstimateModel | null> {
    const packages = buildPackageInput(request.lines);
    const paymentMethod = request.order.payments?.[0]?.method ?? null;
    const codCollectible = paymentMethod === 'COD' ? String(request.order.grandTotal) : '0';

    const destinationSnapshot = {
      province: request.order.shippingAddress?.province ?? null,
      city: request.order.shippingAddress?.city ?? null,
      barangay: request.order.shippingAddress?.barangay ?? null,
      postalCode: request.order.shippingAddress?.postalCode ?? null,
    };
    const originSnapshot = {
      warehouseId: profile?.warehouseId ?? request.warehouseId,
      province: profile?.sendProvince ?? null,
      city: profile?.sendCity ?? null,
      area: profile?.sendArea ?? null,
    };
    const packageSnapshot = {
      totalQuantity: packages.totalQuantity,
      actualWeightKg: packages.actualWeightKg,
      volumetricWeightKg: packages.volumetricWeightKg,
      submittedWeightKg: packages.submittedWeightKg,
      packages: packages.packages,
      missing: packages.missing,
      weightSource: 'CATALOG',
      paymentMethod,
    };

    const inputHash = inputHashFor({
      origin: originSnapshot,
      destination: destinationSnapshot,
      package: packageSnapshot,
      codCollectible,
    });
    const dedupeKey = sha256(
      `${request.orderId}|${request.shipmentId ?? '-'}|${request.phase}|${inputHash}`,
    );

    const status = profile?.status === 'ACTIVE'
      ? packages.ok ? 'PENDING' : 'MISSING_PACKAGE_DATA'
      : 'PROFILE_UNCONFIGURED';
    const pending = status === 'PENDING';

    const data = {
      orderId: request.orderId,
      shipmentId: request.shipmentId,
      warehouseProfileId: profile?.id ?? null,
      phase: request.phase,
      status,
      dedupeKey,
      inputHash,
      currency: profile?.currency ?? 'PHP',
      totalQuantity: packages.totalQuantity > 0 ? packages.totalQuantity : null,
      actualWeightKg: packages.actualWeightKg,
      volumetricWeightKg: packages.volumetricWeightKg,
      submittedWeightKg: packages.submittedWeightKg,
      codCollectible,
      originSnapshot: originSnapshot as Prisma.InputJsonObject,
      destinationSnapshot: destinationSnapshot as Prisma.InputJsonObject,
      packageSnapshot: packageSnapshot as Prisma.InputJsonObject,
      nextAttemptAt: pending ? new Date() : null,
    } satisfies Prisma.ShippingCostEstimateUncheckedCreateInput;

    try {
      return await client.shippingCostEstimate.create({ data });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        return client.shippingCostEstimate.findUnique({ where: { dedupeKey } });
      }
      throw error;
    }
  }
}
