import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { buildPackageInput, type CostPackageLine } from './jt-package-input.js';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** A recheck click within this window reuses the row instead of appending. */
const RECHECK_COOLDOWN_MS = 60_000;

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

type CostPhase = 'INITIAL' | 'FULFILLMENT' | 'MANUAL_RECHECK';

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
  paymentType?: number | null;
  expressType?: string | null;
  deliveryType?: string | null;
  goodsType?: string | null;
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
  /**
   * Manual rechecks append history instead of overwriting it. A per-call salt
   * keeps the dedupe key unique without changing the INITIAL/FULFILLMENT
   * key shape.
   */
  dedupeSalt?: string;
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
    if (!this.costReady()) return null;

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
    if (!this.costReady()) return null;

    const shipment = await client.shipment.findUnique({
      where: { id: shipmentId },
      include: {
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

  /**
   * Re-fences the order's current inputs as a fresh MANUAL_RECHECK snapshot.
   * Called from an admin request (outside any caller transaction), so it uses
   * the root Prisma client. Every call appends a new row; prior snapshots are
   * never overwritten. A row created inside the cooldown window is returned
   * as-is so button clicks cannot enqueue a burst of quotes.
   */
  async enqueueManualRecheck(
    orderId: string,
    operatorId?: string,
    now: Date = new Date(),
  ): Promise<Prisma.ShippingCostEstimateModel | null> {
    // The manual path obeys the same switch as automatic enqueue; otherwise it
    // would leave PENDING rows a disabled scheduler never drains.
    if (!this.costReady()) return null;

    const recent = await this.prisma.shippingCostEstimate.findFirst({
      where: { orderId, phase: 'MANUAL_RECHECK' },
      orderBy: { createdAt: 'desc' },
    });
    if (
      recent &&
      recent.createdAt &&
      now.getTime() - new Date(recent.createdAt).getTime() < RECHECK_COOLDOWN_MS
    ) {
      return recent;
    }

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        shippingAddress: true,
        items: { include: { sku: true } },
        payments: { take: 1, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!order) return null;

    const warehouse = await this.inventory.defaultWarehouse(this.prisma as never);
    const profile = await this.prisma.jtWarehouseProfile.findUnique({
      where: { warehouseId: warehouse.id },
    });

    const row = await this.freeze(this.prisma as unknown as Prisma.TransactionClient, {
      orderId: order.id,
      shipmentId: null,
      phase: 'MANUAL_RECHECK',
      warehouseId: warehouse.id,
      order: order as unknown as CostOrder,
      lines: order.items.map((item) => ({
        quantity: item.quantity,
        sku: item.sku,
      })),
      dedupeSalt: randomUUID(),
    }, profile as unknown as CostProfile);

    // Best-effort audit: the row is already queued, so an audit failure must
    // not turn a successful enqueue into an error. No note is written on the
    // cooldown early-return, a missing order, or a DISABLED profile.
    if (row && operatorId) {
      try {
        await this.prisma.orderNote.create({
          data: {
            orderId,
            userId: operatorId,
            noteType: 'SYSTEM',
            content: 'J&T Cargo shipping cost recheck requested manually',
          },
        });
      } catch {
        // Audit is best-effort; the queued recheck remains valid.
      }
    }
    return row;
  }

  private costReady(): boolean {
    const raw = this.config.get<string>('jtCargo.costEnabled');
    const flag = String(raw ?? 'false').trim().toLowerCase();
    if (flag !== 'true' && flag !== '1') return false;
    const customerCode = String(this.config.get<string>('jtCargo.customerCode') ?? '').trim();
    const passwordCipher = String(this.config.get<string>('jtCargo.passwordCipher') ?? '').trim();
    return Boolean(customerCode && passwordCipher);
  }

  private async freeze(
    client: Prisma.TransactionClient,
    request: FreezeRequest,
    profile: CostProfile,
  ): Promise<Prisma.ShippingCostEstimateModel | null> {
    // A DISABLED profile is intentionally off: do not create any task row.
    // A missing or UNCONFIGURED profile still records an explicit failed state.
    if (profile?.status === 'DISABLED') return null;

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
      paymentType: profile?.paymentType ?? null,
      expressType: profile?.expressType ?? null,
      deliveryType: profile?.deliveryType ?? null,
      goodsType: profile?.goodsType ?? null,
      currency: profile?.currency ?? 'PHP',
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
    const baseKey = `${request.orderId}|${request.shipmentId ?? '-'}|${request.phase}|${inputHash}`;
    const dedupeKey = sha256(
      request.dedupeSalt ? `${baseKey}|${request.dedupeSalt}` : baseKey,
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
      currency: originSnapshot.currency,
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

    // Upsert rather than create + catch(P2002): a caught unique violation
    // aborts the caller's PostgreSQL transaction (25P02), rolling back the
    // confirmation/outbound work that enqueued this row.
    return client.shippingCostEstimate.upsert({
      where: { dedupeKey },
      create: data,
      update: { updatedAt: new Date() },
    });
  }
}
