import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma, type ConfirmationStatus, type OrderStatus } from '../../generated/prisma/client.js';
import { normalizePhilippinePhone, phoneSearchFragments } from '../../common/phone.util.js';
import { manilaDayEndExclusive, manilaDayStart } from '../../common/manila-day.js';
import {
  CACHE_TAGS,
  revalidateCache,
} from '../../common/revalidation.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  aggregateRequirements,
  cartRequirements,
  computeBundleAvailability,
  requirementsFromBundleSnapshot,
  validateBundleDefinition,
  type BundleRequirement,
} from '../inventory/bundle-inventory.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { JtCostInputService } from '../jt-cargo/jt-cost-input.service.js';
import { JtExpressWaybillService } from '../jt-cargo/jt-express-waybill.service.js';
import { JtCargoWaybillService } from '../jt-cargo/jt-cargo-waybill.service.js';
import { assertOnlinePaymentReceived, isOnlinePaymentOrder } from '../jt-cargo/jt-waybill-payment.js';
import { JtServiceAreaService } from '../jt-cargo/jt-service-area.service.js';
import { classifyJtServiceArea } from '../jt-cargo/jt-service-area.js';
import { summarizeOrderCosts, type CostSummary } from '../jt-cargo/jt-cost-summary.js';
import { routingEvidenceFromResponse } from '../jt-cargo/jt-routing.js';
import { guestJtTracking, type GuestJtEvent } from '../jt-cargo/jt-guest-tracking.js';
import { MarketingTouchService } from '../marketing/marketing-touch.service.js';
import { placementFromSignals } from '../marketing/marketing-attribution.js';
import type { AdIdMissingReason, AdidSource } from '../marketing/marketing-attribution.js';
import { draftAttributionToCheckout } from '../checkout-drafts/converted-draft.js';
import { MetaCapiService } from '../meta-capi/meta-capi.service.js';
import { QianyiSyncService } from '../qianyi/qianyi-sync.service.js';
import { PaymentMethodsService } from '../payments/payment-methods.service.js';
import { newMerchantOrderNum } from '../payments/sunrate.merchant-order-num.js';
import type { SunrateConfig } from '../payments/sunrate.config.js';
import type { CheckoutRequestMeta } from '../meta-capi/request-meta.js';
import { CHECKOUT_DRAFT_MAX_AGE_MS, tryHashCheckoutDraftToken } from '../checkout-drafts/checkout-draft-token.js';
import type { CheckoutDraftSnapshot } from '../checkout-drafts/checkout-draft-snapshot.js';
import { BackInStockService, type BackInStockClaim } from '../newsletter/back-in-stock.service.js';
import { PromotionService } from '../newsletter/promotion.service.js';
import { computeDiscount } from '../newsletter/promotion-pricing.js';
import { CustomerRiskService, type CustomerClassification } from './customer-risk.service.js';
import {
  buildBundleSnapshot,
  buildOrderItemSnapshot,
  readBundleSnapshot,
  sameBundleSnapshot,
  type OrderBundleSnapshotV1,
  type OrderItemSnapshotWrite,
} from './order-item-snapshot.js';
import type { BulkOrdersInput } from './dto/order-workbench.dto.js';
import { checkoutSchema, type CancelReasonCode, type CheckoutInput, type CodStatusInput, type EditOrderInput, type MergeOrdersInput, type OrderQuery, type ShipOrderInput } from './dto/order.dto.js';
import { persistConvertedDraft } from '../checkout-drafts/converted-draft.js';
import { idempotencyFingerprint } from './order-idempotency.js';
import { signShipmentWithin } from './sign-shipment.js';
import { skuThumbnailUrl } from './sku-thumbnail.js';

/**
 * How many sellable SKUs the admin new-order picker receives in one answer.
 * The picker shows the whole catalogue of sellable SKUs, so the cap only
 * guards the response size — the real total travels next to the rows.
 */
const SKU_SEARCH_LIMIT = 200;

/**
 * The verification progress of one order, as the workbench table shows it
 * under the status: how many questions are done and how many are still open.
 */
export interface VerificationSummary {
  assigned: boolean;
  done: number;
  total: number;
  pending: number;
  problem: number;
  priority: string | null;
  nextFollowUpAt: Date | null;
  assigneeId: string | null;
  /** The last dial/WhatsApp/SMS outcome, shown as a result tag in the list. */
  lastContactResult: string | null;
  lastContactChannel: string | null;
  /** Who wrote the latest verification event, for the owner column. */
  lastOperatorId: string | null;
  /** An operator corrected the shipping address from the checklist. */
  addressUpdated: boolean;
}

function verificationSummary(
  assignments:
    | {
        id: string;
        assigneeId: string | null;
        priority: string;
        nextFollowUpAt: Date | null;
        items: { required: boolean; status: string; itemKey?: string }[];
        events?: {
          type: string;
          result: string | null;
          channel: string | null;
          operatorId: string | null;
        }[];
      }[]
    | undefined,
): VerificationSummary {
  const assignment = assignments?.[0] ?? null;
  const items = assignment?.items ?? [];
  const events = assignment?.events ?? [];
  const contact = events.find((event) => event.type === 'CONTACT_ATTEMPT') ?? null;
  return {
    assigned: Boolean(assignment),
    done: items.filter((i) => i.status === 'DONE' || i.status === 'SKIPPED').length,
    total: items.length,
    pending: items.filter((i) => i.status === 'PENDING').length,
    problem: items.filter((i) => i.status === 'PROBLEM').length,
    priority: assignment?.priority ?? null,
    nextFollowUpAt: assignment?.nextFollowUpAt ?? null,
    assigneeId: assignment?.assigneeId ?? null,
    lastContactResult: contact?.result ?? null,
    lastContactChannel: contact?.channel ?? null,
    lastOperatorId: events.find((event) => event.operatorId)?.operatorId ?? null,
    addressUpdated: events.some((event) => event.type === 'ADDRESS_UPDATED'),
  };
}

const ORDER_DETAIL_INCLUDE = {
  customer: {
    include: {
      notes: { orderBy: { createdAt: 'desc' as const } },
      riskLogs: { orderBy: { createdAt: 'desc' as const } },
    },
  },
  items: true,
  shippingAddress: true,
  attribution: true,
  payments: true,
  // The gateway attempts with their masked snapshots (brand, last four):
  // the card number itself never reaches this system.
  sunrateAttempts: { orderBy: { createdAt: 'desc' as const } },
  statusHistory: { orderBy: { createdAt: 'asc' as const } },
  reservations: true,
  notes: { orderBy: { createdAt: 'desc' as const } },
  riskFlags: { orderBy: { createdAt: 'desc' as const } },
  returnAcceptances: {
    include: { items: true },
    orderBy: { receivedAt: 'desc' as const },
  },
  mergeRecordsPrimary: { include: { mergedOrder: { select: { id: true, orderNumber: true } } } },
  mergeRecordsMerged: { include: { primaryOrder: { select: { id: true, orderNumber: true } } } },
  shipments: {
    include: {
      items: { include: { orderItem: true } },
      events: { orderBy: [{ eventTime: 'desc' as const }, { receivedAt: 'desc' as const }] },
    },
    orderBy: { createdAt: 'desc' as const },
  },
  verificationAssignments: {
    where: { closedAt: null },
    select: {
      id: true,
      assigneeId: true,
      priority: true,
      nextFollowUpAt: true,
      items: {
        select: {
          id: true,
          itemKey: true,
          titleSnapshot: true,
          required: true,
          status: true,
        },
      },
    },
  },
} satisfies Prisma.OrderInclude;

/**
 * The only cost-estimate fields the admin drawer/panel renders. The queue
 * internals (responseSnapshot, dedupeKey, inputHash, warehouseProfileId) are
 * deliberately absent so a detail response never carries raw payloads.
 * `orderId`, `shipmentId` and the profile relation are needed to build the
 * summary and are stripped from the returned estimates.
 */
const COST_ESTIMATE_QUERY_SELECT = {
  id: true,
  orderId: true,
  shipmentId: true,
  phase: true,
  status: true,
  currency: true,
  estimatedTotal: true,
  baseFreightPreVat: true,
  freightVat: true,
  codCollectible: true,
  codFeePreVat: true,
  codFeeVat: true,
  insuranceKnowledge: true,
  insuranceFee: true,
  originSnapshot: true,
  destinationSnapshot: true,
  packageSnapshot: true,
  jtCode: true,
  jtMessage: true,
  attempts: true,
  completedAt: true,
  createdAt: true,
  warehouseProfile: { select: { warehouse: { select: { name: true } } } },
} satisfies Prisma.ShippingCostEstimateSelect;

const COST_ESTIMATE_DETAIL_SELECT = {
  ...COST_ESTIMATE_QUERY_SELECT,
  responseSnapshot: true,
} satisfies Prisma.ShippingCostEstimateSelect;

/**
 * What the guest order-tracking page is allowed to see. Deliberately NOT
 * ORDER_DETAIL_INCLUDE: that one carries staff notes, risk flags, optimizer
 * attribution, inventory reservations and the per-line cost snapshot — none
 * of which a shopper may read. The guest view is the order itself.
 */
const GUEST_ORDER_INCLUDE = {
  customer: {
    select: { id: true, name: true, normalizedPhone: true, email: true },
  },
  items: {
    select: {
      id: true,
      productId: true,
      variantId: true,
      skuId: true,
      productNameSnapshot: true,
      skuCodeSnapshot: true,
      variantSnapshot: true,
      optionSnapshot: true,
      quantity: true,
      unitPrice: true,
      lineTotal: true,
      createdAt: true,
      // The photo the shopper sees for this line. There is no image snapshot
      // on the order line, so this is the product's current media, matched to
      // the ordered option value first. The product is reached through the
      // SKU: an order line points at a SKU, not at the product.
      sku: {
        select: {
          product: {
            select: {
              slug: true,
              status: true,
              images: {
                where: { type: 'IMAGE' as const },
                orderBy: { sortOrder: 'asc' as const },
                select: {
                  url: true,
                  variantId: true,
                  optionValueId: true,
                  isScene: true,
                },
              },
            },
          },
        },
      },
    },
  },
  shippingAddress: true,
  // Inputs for the public carrier projection, never the full event graph.
  // Warehouse/operator ids, raw payloads and photos are not selected.
  shipments: {
    orderBy: { shippedAt: 'asc' as const },
    select: {
      carrier: true,
      trackingNumber: true,
      shippedAt: true,
      signedAt: true,
      events: {
        orderBy: { eventTime: 'asc' as const },
        select: {
          source: true,
          normalizedStatus: true,
          description: true,
          scanType: true,
          province: true,
          city: true,
          area: true,
          staffContact: true,
          eventTime: true,
        },
      },
    },
  },
  statusHistory: {
    orderBy: { createdAt: 'asc' as const },
    select: {
      id: true,
      statusDomain: true,
      oldStatus: true,
      newStatus: true,
      createdAt: true,
    },
  },
} satisfies Prisma.OrderInclude;

/** A SKU loaded with the Bundle bindings needed to validate and freeze it. */
type SkuWithBundleComponents = {
  id: string;
  skuCode: string;
  isBundle: boolean;
  bundleComponents: readonly {
    componentSkuId: string;
    quantity: number;
    position: number;
    componentSku: {
      skuCode: string;
      status: string;
      isBundle: boolean;
      variant: { name: string; product: { name: string; status: string } };
    };
  }[];
};

/**
 * The photo for an ordered line: the image of the exact option value the
 * shopper chose, else the variant's, else the product's own. Scene photos
 * (the room-scene sets) are not product shots and never used here.
 */
function guestThumbnail(item: {
  optionSnapshot: unknown;
  variantId: string | null;
  sku: {
    product: {
      images: Array<{
        url: string;
        variantId: string | null;
        optionValueId: string | null;
        isScene: boolean;
      }>;
    } | null;
  } | null;
}): string | null {
  const images = (item.sku?.product?.images ?? []).filter(
    (image) => !image.isScene,
  );
  if (images.length === 0) return null;

  const snapshot = item.optionSnapshot as {
    options?: Array<{ optionValueId?: string | null }>;
  } | null;
  const valueIds = new Set(
    (snapshot?.options ?? [])
      .map((option) => option.optionValueId)
      .filter((id): id is string => Boolean(id)),
  );

  const byOption = images.find(
    (image) => image.optionValueId !== null && valueIds.has(image.optionValueId),
  );
  if (byOption) return byOption.url;

  const byVariant = images.find(
    (image) => image.variantId !== null && image.variantId === item.variantId,
  );
  if (byVariant) return byVariant.url;

  const shared = images.find(
    (image) => image.variantId === null && image.optionValueId === null,
  );
  return shared?.url ?? null;
}

/**
 * Payment attempt states that still own the order: the money may be moving,
 * or has moved. A failed attempt owns nothing.
 */
const ONLINE_ATTEMPT_BLOCKING = ['CREATING', 'PENDING', 'UNKNOWN', 'REVIEW', 'SUCCEEDED'] as const;

/**
 * Redacted per-request checkout timings. The caller keeps the object, fills it
 * during the call and logs the numbers; no customer data ever enters it.
 */
export type CheckoutTrace = {
  /** Milliseconds per stage: precheck | transaction | postCommit | metaEnqueue | total. */
  phaseMs: Record<string, number>;
  /** The request matched an existing order and created nothing. */
  replayed: boolean;
};

/**
 * What a checkout hands back. An online checkout also carries the payment
 * attempt it created — the handle the gateway session is started from —
 * while a COD checkout has nothing to pay and never grows that key.
 */
export interface CheckoutResult {  orderNumber: string;
  orderStatus: OrderStatus;
  confirmationStatus: ConfirmationStatus;
  riskType: string | null;
  requiresReview: boolean;
  grandTotal: number;
  payment?: { attemptId: string; channel: string; env: string };
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly customerRisk: CustomerRiskService,
    private readonly marketingTouch: MarketingTouchService,
    private readonly promotions: PromotionService,
    private readonly backInStock: BackInStockService,
    // Optional so direct unit constructions keep working; Nest injects it.
    @Optional() private readonly metaCapi?: MetaCapiService,
    // Optional for the same reason: every spec that builds OrdersService by
    // hand keeps working without a Qianyi stub.
    @Optional() private readonly qianyi?: QianyiSyncService,
    // The per-method payment switches. Optional so hand-built services keep
    // working; without it only COD can be served.
    @Optional() private readonly paymentMethods?: PaymentMethodsService,
    // Cost snapshots are inserted inside the caller's transaction; there is no
    // external call here. Optional so hand-built services keep working.
    @Optional() private readonly jtCost?: JtCostInputService,
    // Cached J&T Cargo destination coverage; optional for hand-built services.
    @Optional() private readonly jtServiceArea?: JtServiceAreaService,
    // LUWAG-owned J&T Express waybill creation; optional for hand-built services.
    @Optional() private readonly jtExpressWaybill?: JtExpressWaybillService,
    // LUWAG-owned J&T Cargo waybill creation/cancellation; optional too.
    @Optional() private readonly jtCargoWaybill?: JtCargoWaybillService,
  ) {}

  /**
   * Best-effort post-commit step. The order already exists, so a failure here
   * must never surface as a checkout error; three attempts cover a transient
   * store outage, then the failure is logged with the order number only (no
   * customer data) so the operator can reconcile against the order itself.
   */
  private async afterCommit(
    orderNumber: string,
    step: string,
    run: () => Promise<unknown>,
  ): Promise<void> {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        await run();
        return;
      } catch (error) {
        if (attempt === 3) {
          this.logger.error(
            `post-commit step "${step}" failed for ${orderNumber}: ${(error as Error).message}`,
          );
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, attempt === 1 ? 50 : 150));
      }
    }
  }

  /**
   * Decides which payment path a checkout takes. The switches live in the
   * database, so the decision is read inside the checkout transaction: a
   * method switched off between the pre-check and the write must not leave
   * an order, a reservation or a redeemed promo behind.
   */
  private async resolvePaymentPlan(
    paymentMethod: 'COD' | 'CARD' | 'GCASH' | 'BPI',
  ): Promise<{ channel: string | null; gateway: SunrateConfig | null }> {
    // Without the payment module (hand-built service) only COD can be
    // served; an online choice is refused, never silently downgraded.
    if (!this.paymentMethods) {
      if (paymentMethod !== 'COD') throw new ConflictException('PAYMENT_METHOD_DISABLED');
      return { channel: null, gateway: null };
    }
    const effective = await this.paymentMethods.listEffectiveMethods();
    if (paymentMethod === 'COD') {
      if (!effective.codEnabled) throw new ConflictException('PAYMENT_METHOD_DISABLED');
      return { channel: null, gateway: null };
    }
    const method = effective.methods.find((entry) => entry.id === paymentMethod);
    if (!method?.enabled) throw new ConflictException('PAYMENT_METHOD_DISABLED');
    const gateway = this.paymentMethods.gatewayConfig();
    if (!gateway) throw new ConflictException('PAYMENT_METHOD_DISABLED');
    return { channel: paymentMethod.toLowerCase(), gateway };
  }

  /**
   * An order with an open or paid online payment must not be cancelled or
   * deleted: the money may still be moving, or has already moved. A failed
   * payment owns nothing and is handled like any other order.
   */
  private async assertOnlinePaymentSettled(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<void> {
    const attempt = await tx.sunratePaymentAttempt.findFirst({
      where: { orderId, status: { in: [...ONLINE_ATTEMPT_BLOCKING] } },
    });
    if (!attempt) return;
    throw new ConflictException('ONLINE_PAYMENT_ACTIVE_CONFIRM_VIA_QUERY');
  }

  /**
   * A paid online order must hold an active reservation covering every
   * physical SKU it owes. Oversold paid orders (flagged ABNORMAL when the
   * payment was verified) hold none; confirming one would push an order that
   * can never ship to the ERP and a carrier.
   */
  private async assertPaidOrderReserved(
    tx: Prisma.TransactionClient,
    order: {
      id: string;
      items: { skuId: string; quantity: number; bundleSnapshot: unknown }[];
    },
  ): Promise<void> {
    const requirements: BundleRequirement[] = [];
    for (const item of order.items ?? []) {
      if (item.bundleSnapshot == null) {
        requirements.push({ skuId: item.skuId, quantity: item.quantity });
        continue;
      }
      const snapshot = readBundleSnapshot(item.bundleSnapshot);
      if (snapshot === null) {
        throw new BadRequestException('PAID_ORDER_STOCK_SHORTFALL: unreadable Bundle line snapshot');
      }
      requirements.push(...requirementsFromBundleSnapshot(snapshot, item.quantity));
    }
    const needed = aggregateRequirements(requirements);
    if (needed.length === 0) return;
    const reservations = await tx.inventoryReservation.findMany({
      where: { orderId: order.id, status: 'ACTIVE' },
      select: { skuId: true, quantity: true },
    });
    const reservedBySku = new Map<string, number>();
    for (const reservation of reservations) {
      reservedBySku.set(reservation.skuId, (reservedBySku.get(reservation.skuId) ?? 0) + reservation.quantity);
    }
    const shortfalls = needed.filter((requirement) => (reservedBySku.get(requirement.skuId) ?? 0) < requirement.quantity);
    if (shortfalls.length > 0) {
      throw new BadRequestException(
        `PAID_ORDER_STOCK_SHORTFALL: ${shortfalls
          .map((requirement) => `${requirement.skuId} (reserved ${reservedBySku.get(requirement.skuId) ?? 0}, needed ${requirement.quantity})`)
          .join(', ')}`,
      );
    }
  }

  /**
   * COD checkout (API_SPEC §18, decided rules):
   * - re-validate every SKU (exists, active, priced) and stock availability;
   *   any shortfall rejects the WHOLE order (no partial checkout)
   * - match/create the customer by normalized phone
   * - create the order with snapshots (DB-003), then reserve stock (§30)
   *   for COD; an online order reserves only once the payment is verified
   */
  async checkout(input: CheckoutInput, requestMeta?: CheckoutRequestMeta, manualDraft?: {
    id: string; tokenHash: string; revision: number; operatorId: string; riskReviewed: boolean;
  }, trace?: CheckoutTrace): Promise<CheckoutResult> {
    const traceStart = Date.now();
    // A retry (timeout, lost response, double click) must return the order the
    // first attempt created instead of creating another one. The pre-check
    // also covers the common replay before touching the customer table.
    const idempotencyHash = input.idempotencyKey ? idempotencyFingerprint(input) : null;
    if (input.idempotencyKey && idempotencyHash) {
      const replay = await this.findIdempotentOrder(input.idempotencyKey, idempotencyHash);
      if (replay) {
        if (trace) {
          trace.replayed = true;
          trace.phaseMs.precheck = Date.now() - traceStart;
          trace.phaseMs.total = Date.now() - traceStart;
        }
        return replay;
      }
    }

    const normalizedPhone = this.normalizePhone(input.customer.phone);

    // The payment choice belongs to the order, so the switch that decides
    // whether it may be used is read inside the transaction below.
    const paymentMethod = input.paymentMethod ?? 'COD';
    const isOnlinePayment = paymentMethod !== 'COD';

    // Customer classification snapshot (CUSTOMER_RISK_SPEC §7): computed for
    // the new order from prior history; stored on the order, never recomputed.
    let classification = await this.customerRisk.classifyForNewOrder(normalizedPhone);

    const transactionStart = Date.now();
    const runCheckoutTransaction = () =>
      this.prisma.$transaction(async (tx) => {
    const token = tryHashCheckoutDraftToken(input.checkoutDraftToken, new Date());
    const draftHash = manualDraft?.tokenHash ?? token?.hash;
    let draftStartedAt = token?.issuedAt ?? null;
    if (draftHash) {
      // One lock for both operator and shopper conversions, even before a first
      // autosave has created the row. The row lock also serializes autosaves.
      // executeRaw ignores the void result, which adapter-pg cannot decode.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${draftHash}, 0))`;
      await tx.$queryRaw`SELECT id FROM checkout_drafts WHERE token_hash = ${draftHash} FOR UPDATE`;
      const locked = await tx.checkoutDraft.findUnique({ where: { tokenHash: draftHash } });
      if (locked?.status === 'CONVERTED') {
        // A same-key retry may have passed the precheck before the winner
        // committed. Replay under the lock; other shoppers/operators conflict.
        if (!manualDraft && input.idempotencyKey && idempotencyHash) {
          const replay = await this.findIdempotentOrder(input.idempotencyKey, idempotencyHash, tx);
          if (replay) return { replay } as const;
        }
        throw new ConflictException('DRAFT_ALREADY_CONVERTED: reload the draft to open its order');
      }
      draftStartedAt = locked?.createdAt ?? draftStartedAt;
      if (manualDraft) {
        if (!locked || locked.id !== manualDraft.id) throw new NotFoundException('Checkout draft not found');
        if (locked.status !== 'OPEN' || locked.expiresAt <= new Date()) throw new ConflictException('This checkout draft has expired');
        if (locked.clientRevision !== manualDraft.revision) throw new ConflictException('DRAFT_CHANGED: reload the latest draft before converting');
      }
    }
    // Payment gate (design 2026-11-20 §4). It runs inside the transaction and
    // after the draft replay above, so a retry of an order that already
    // exists still gets that order back, while a method that was switched off
    // can never leave an order, a reservation or a promo behind.
    const paymentPlan = await this.resolvePaymentPlan(paymentMethod);
    // Resolve customer by canonical phone (§9: phone is the identity key)
    // inside the order transaction, so a failed or conflicting attempt does
    // not leave a customer record behind.
    const customer = await tx.customer.upsert({
      where: { normalizedPhone },
      update: { name: input.customer.name },
      create: { name: input.customer.name, normalizedPhone },
    });
    for (const skuId of [...new Set(input.items.map(item => item.skuId))].sort()) {
      await tx.$queryRaw`SELECT id FROM skus WHERE id = ${skuId}::uuid AND is_bundle = TRUE FOR UPDATE`;
    }
    // Validate SKUs and gather the current catalog state for snapshots.
    const lines: {
      skuId: string;
      quantity: number;
      skuCode: string;
      productName: string;
      productId: string;
      variantId: string;
      snapshot: OrderItemSnapshotWrite;
      isBundle: boolean;
      bundleSnapshot: OrderBundleSnapshotV1 | null;
      components: {
        componentSkuId: string;
        quantity: number;
        skuCode: string;
        status: string;
        productStatus: string;
        isBundle: boolean;
      }[];
      unitPrice: Prisma.Decimal;
      unitCost: Prisma.Decimal | null;
    }[] = [];

    for (const item of input.items) {
      const sku = await tx.sku.findUnique({
        where: { id: item.skuId },
        include: {
          variant: {
            include: {
              product: true,
              optionValues: { include: { option: true, optionValue: true } },
            },
          },
          bundleComponents: {
            orderBy: { position: 'asc' as const },
            include: {
              componentSku: {
                include: { variant: { include: { product: true } } },
              },
            },
          },
        },
      });

      if (!sku || sku.status !== 'ACTIVE' || sku.variant.product.status !== 'ACTIVE') {
        throw new BadRequestException({
          statusCode: 400,
          code: 'SKU_UNAVAILABLE',
          message: `SKU ${item.skuId} is not available for purchase`,
        });
      }
      if (sku.price === null) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'SKU_NOT_PRICED',
          message: `SKU ${sku.skuCode} is not priced`,
        });
      }

      lines.push({
        skuId: sku.id,
        quantity: item.quantity,
        skuCode: sku.skuCode,
        productName: sku.variant.product.name,
        productId: sku.variant.productId,
        variantId: sku.variant.id,
        snapshot: buildOrderItemSnapshot(sku),
        isBundle: sku.isBundle,
        bundleSnapshot: this.currentBundleSnapshot(sku, item.quantity),
        components: sku.bundleComponents.map((component) => ({
          componentSkuId: component.componentSkuId,
          quantity: component.quantity,
          skuCode: component.componentSku.skuCode,
          status: component.componentSku.status,
          productStatus: component.componentSku.variant.product.status,
          isBundle: component.componentSku.isBundle,
        })),
        unitPrice: sku.price,
        unitCost: sku.landedCost,
      });
    }

    // Stock validation: any shortfall rejects the whole order. A virtual
    // Bundle line derives its availability from its components' free stock —
    // it has no inventory row of its own.
    const skuIds = [...new Set([
      ...lines.map((line) => line.skuId),
      ...lines.flatMap((line) => line.components.map((component) => component.componentSkuId)),
    ])];
    const availableBySku = await this.inventory.availableBySku(skuIds, tx);

    for (const line of lines) {
      const available = line.isBundle
        ? computeBundleAvailability(line.components.map((component) => ({
            ...component,
            availableInventory: availableBySku.get(component.componentSkuId) ?? 0,
          })))
        : availableBySku.get(line.skuId) ?? 0;
      if (available < line.quantity) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'INSUFFICIENT_STOCK',
          message: `Insufficient stock for ${line.skuCode}: available ${available}, requested ${line.quantity}`,
        });
      }
    }

    // Bundle lines share their physical components with the rest of the
    // order, so every per-line check above can pass while the order as a
    // whole over-commits a component. Re-check the aggregate demand of the
    // components a Bundle touches; demand that only ordinary lines create
    // keeps its per-line error above.
    if (lines.some((line) => line.isBundle)) {
      const requirements = cartRequirements(lines.map((line) => ({
        skuId: line.skuId,
        isBundle: line.isBundle,
        quantity: line.quantity,
        components: line.components,
      })));
      for (const requirement of requirements) {
        const available = availableBySku.get(requirement.skuId) ?? 0;
        if (requirement.quantity <= available) continue;
        const owner = lines.find(
          (line) =>
            line.isBundle &&
            line.components.some((component) => component.componentSkuId === requirement.skuId),
        );
        if (!owner) continue;
        const component = owner.components.find(
          (entry) => entry.componentSkuId === requirement.skuId,
        )!;
        throw new BadRequestException({
          statusCode: 400,
          code: 'INSUFFICIENT_STOCK',
          message: `Insufficient stock for ${owner.skuCode}: this order needs ${requirement.quantity} of ${component.skuCode}, but only ${available} are available`,
        });
      }
    }

    // Totals at the actual selling price: order lines already snapshot
    // unitPrice/lineTotal at the selling price, so subtotal = sum of lines.
    // compareAtPrice is merchandising only. The order-level promotion is
    // resolved inside the transaction so its advisory lock protects the
    // count-and-claim operation.
    let subtotal = 0;
    for (const line of lines) {
      subtotal += Number(line.unitPrice) * line.quantity;
    }
    const shippingTotal = 0;

    const orderNumber = await this.nextOrderNumber(tx);
    const warehouse = await this.inventory.defaultWarehouse(tx);

        const firstCredential = input.marketingFirstCredential ?? input.marketingCredential ?? null;
        const lastCredential = input.marketingCredential ?? input.marketingFirstCredential ?? null;
        const lastTouch = await this.marketingTouch.resolve(lastCredential);
        const firstTouch = firstCredential === lastCredential
          ? lastTouch
          : await this.marketingTouch.resolve(firstCredential);
        const lastPaidTouch = lastTouch?.paid === false ? null : lastTouch;
        const touch = lastPaidTouch ?? firstTouch;
        // The dynamic AID + AdID model: one AID link is reused by several
        // Meta ads and the click carries {{ad.id}}, so a real ad ID never
        // needs to pre-exist on a CampaignLink row. Precedence is explicit and
        // the reason for a missing number is frozen next to the order instead
        // of inventing one.
        const touchAdId = touch?.adId?.trim() || null;
        // A link-static AdID is a fallback, not a dynamic Meta ID. Old
        // credentials have no adIdSource and keep the v2 behaviour.
        const dynamicAdId = touchAdId && touch?.adIdSource !== 'LINK' ? touchAdId : null;
        let adid: string | null = null;
        let adidSource: AdidSource = 'NONE';
        let adidMissingReason:
          | AdIdMissingReason
          | 'LINK_MISMATCH'
          | 'MISSING_LINK'
          | 'NO_TOUCH'
          | 'TOKEN_INVALID'
          | null = null;
        // A valid replayed click from a checkout draft: numeric Meta ad id or
        // a raw fbclick id. Raw non-click fields never recover ownership.
        const inputAdIdRaw = typeof input.attribution.adId === 'string'
          ? input.attribution.adId.trim()
          : '';
        const replayedAdClick =
          !touch && (/^\d{6,20}$/.test(inputAdIdRaw) || Boolean(input.attribution.fbclid));
        if (!touch) {
          adidMissingReason = input.marketingCredential || input.marketingFirstCredential
            ? 'TOKEN_INVALID'
            : 'NO_TOUCH';
          // A draft conversion replays the click frozen at checkout time; the
          // input's ad id is then the only source (no signed touch exists).
          if (/^\d{6,20}$/.test(inputAdIdRaw)) {
            adid = inputAdIdRaw;
            adidSource = 'META_DYNAMIC';
            adidMissingReason = null;
          }
        } else if (touch.legacy && touch.sourceType === 'META_AD') {
          if (dynamicAdId) {
            adid = dynamicAdId;
            adidSource = 'LEGACY';
          } else {
            adidMissingReason = 'MISSING_META_AD_ID';
          }
        } else if (touch.linkId && (touch.sourceType === 'FB_POST' || touch.sourceType === 'META_AD')) {
          const link = await tx.campaignLink.findUnique({
            where: { id: touch.linkId },
            select: { adid: true, ownerUserId: true, aidSnapshot: true, sourceType: true },
          });
          if (link?.ownerUserId === touch.ownerUserId &&
              link.aidSnapshot === touch.aid && link.sourceType === touch.sourceType) {
            if (link.adid && (!dynamicAdId || link.adid === dynamicAdId)) {
              // The link's own number already is the real Meta ID (or there is
              // no dynamic ID to prefer).
              adid = link.adid;
              adidSource = 'LINK';
            } else if (dynamicAdId) {
              // A generated link number must never override the real Meta ad ID.
              adid = dynamicAdId;
              adidSource = link.adid ? 'META_DYNAMIC' : 'META_DYNAMIC_FALLBACK';
            } else if (link.adid) {
              adid = link.adid;
              adidSource = 'LINK';
            } else {
              adidMissingReason = 'MISSING_META_AD_ID';
            }
          } else {
            adidMissingReason = link ? 'LINK_MISMATCH' : 'MISSING_LINK';
          }
        } else if (dynamicAdId) {
          adid = dynamicAdId;
          adidSource = 'META_DYNAMIC';
        } else {
          // A page touch is DIRECT; an organic campaign-link touch keeps its
          // link. Anything else with no ad ID is an AID click Meta failed to
          // tag, which must be reported as a missing ad ID, not as organic.
          const certifiedOrganic = touch.sourceType === 'DIRECT'
            || (touch.sourceType === 'ORGANIC' && touch.linkId !== null);
          adidMissingReason = certifiedOrganic ? 'ORGANIC_TOUCH' : 'MISSING_META_AD_ID';
        }
        // The surface the click came from: the signed touch carries the
        // landing utm/referrer; a replayed draft carries its own platform.
        const placement = touch
          ? placementFromSignals(touch.utmSource, touch.referrer ?? null)
          : (input.attribution.placement ?? placementFromSignals(input.attribution.utmSource, null));
        const effectiveCredential = lastPaidTouch ? lastCredential : firstTouch ? firstCredential : null;
        const attributionTouchId = touch && effectiveCredential
          ? createHash('sha256').update(effectiveCredential).digest('hex')
          : null;
        const touchSnapshot = (claims: NonNullable<typeof touch>) => ({
          ownerUserId: claims.ownerUserId,
          aid: claims.aid,
          ownerName: claims.ownerName,
          linkId: claims.linkId,
          productId: claims.productId,
          productName: claims.productName,
          productCode: claims.productCode,
          landingPageId: claims.landingPageId,
          publishedRevision: claims.publishedRevision,
          sourceType: claims.sourceType,
          adId: claims.adId,
          campaignId: claims.campaignId,
          adsetId: claims.adsetId,
          fbclid: claims.fbclid ?? null,
          fbc: claims.fbc ?? null,
          fbp: claims.fbp ?? null,
          referrer: claims.referrer ?? null,
          utmSource: claims.utmSource,
          utmMedium: claims.utmMedium,
          utmCampaign: claims.utmCampaign,
          utmContent: claims.utmContent,
          utmTerm: claims.utmTerm,
          touchedAt: claims.touchedAt,
          expiresAt: claims.expiresAt,
          paid: claims.paid ?? null,
          attributionConflict: claims.attributionConflict ?? false,
          conflictDetail: claims.conflictDetail ?? null,
        });
        const attributionModel = touch
          ? (firstTouch && lastPaidTouch && firstCredential !== lastCredential ? 'LAST_PAID' : 'FIRST_ONLY')
          : null;
        const promo = input.promoCode
          ? await this.promotions.resolveForCheckout(
              tx,
              input.promoCode,
              subtotal,
              normalizedPhone,
            )
          : null;
        const discount = promo ? computeDiscount(promo.rule, subtotal) : 0;
        const grandTotal = subtotal - discount + shippingTotal;

        if (manualDraft) {
          // Customer upsert above holds the customer row while this decision is
          // made, so two operators cannot both act on an old risk preview.
          classification = await this.customerRisk.classifyForNewOrder(normalizedPhone, [], { tx });
          const risk = await this.draftOrderRisk(normalizedPhone, lines.map(l => l.skuId), lines.map(l => l.productId), classification, tx);
          if (risk.requiresReview && !manualDraft.riskReviewed) {
            throw new ConflictException('DRAFT_RISK_REVIEW_REQUIRED: contact/review this customer before confirming conversion');
          }
        }
        const created = await tx.order.create({
        data: {
          orderNumber,
          ...(draftStartedAt ? { draftStartedAt, workbenchStartedAt: draftStartedAt } : {}),
          ...(manualDraft ? {
            draftConvertedManually: true,
            orderStatus: 'CONFIRMED', confirmationStatus: 'CONFIRMED',
            confirmedBy: manualDraft.operatorId, confirmedAt: new Date(),
            confirmationNote: 'Manual checkout draft conversion; customer risk reviewed by operator',
          } : {}),
          customerId: customer.id,
          customerClassification: classification.classification,
          optimizerId: touch?.ownerUserId ?? null,
          optimizerAidSnapshot: touch?.aid ?? null,
          optimizerNameSnapshot: touch?.ownerName ?? null,
          subtotal: new Prisma.Decimal(subtotal),
          discountTotal: new Prisma.Decimal(discount),
          shippingTotal: new Prisma.Decimal(shippingTotal),
          grandTotal: new Prisma.Decimal(grandTotal),
          preferredDeliveryDate: input.preferredDeliveryDate
            ? new Date(`${input.preferredDeliveryDate}T00:00:00Z`)
            : null,
          customerNote: input.customerNote ?? null,
          promoCode: promo?.code ?? null,
          trackingSessionId: input.trackingSessionId ?? null,
          idempotencyKey: input.idempotencyKey ?? null,
          idempotencyHash,
          // An online order waits in ONLINE_PENDING until a verified gateway
          // result moves it to PAID. COD keeps the column's own default.
          ...(isOnlinePayment ? { paymentStatus: 'ONLINE_PENDING' as const } : {}),
          items: {
            create: lines.map((line) => ({
              skuId: line.skuId,
              productId: line.productId,
              variantId: line.variantId,
              productNameSnapshot: line.productName,
              skuCodeSnapshot: line.skuCode,
              variantSnapshot: line.snapshot.variantSnapshot,
              // Option snapshots are written once here (rename immutability);
              // legacy variants leave the column at DB NULL. Prisma's JSON
              // input cannot express JS null, so the key is omitted instead.
              ...(line.snapshot.optionSnapshot
                ? { optionSnapshot: line.snapshot.optionSnapshot }
                : {}),
              // The physical components this line owes are frozen here; the
              // virtual SKU itself is never an inventory demand.
              ...(line.bundleSnapshot ? { bundleSnapshot: line.bundleSnapshot } : {}),
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              unitDiscount: new Prisma.Decimal(0),
              unitCostSnapshot: line.unitCost,
              lineTotal: new Prisma.Decimal(Number(line.unitPrice) * line.quantity),
            })),
          },
          shippingAddress: {
            create: {
              fullName: input.customer.name,
              phone: input.customer.phone,
              province: input.customer.province,
              city: input.customer.city,
              barangay: input.customer.barangay ?? null,
              postalCode: input.customer.postalCode ?? null,
              streetAddress: input.customer.streetAddress,
              landmark: input.customer.landmark ?? null,
            },
          },
          attribution: {
            create: {
              // Raw request fields never recover link/optimizer ownership;
              // only a valid replayed click (numeric ad id or fbclid) marks
              // the source as META_AD when no signed touch exists.
              sourceType: touch?.sourceType ?? (input.attribution.sourceType === 'OTHER' ? 'OTHER' : replayedAdClick ? 'META_AD' : 'ORGANIC'),
              adid,
              adidSource,
              adidMissingReason,
              placement,
              aidSnapshot: touch?.aid ?? null,
              optimizerId: touch?.ownerUserId ?? null,
              ownerNameSnapshot: touch?.ownerName ?? null,
              linkId: touch?.linkId ?? null,
              productId: touch?.productId ?? null,
              productNameSnapshot: touch?.productName ?? null,
              productCodeSnapshot: touch?.productCode ?? null,
              publishedRevision: touch?.publishedRevision ?? null,
              touchedAt: touch ? new Date(touch.touchedAt) : null,
              legacy: touch?.legacy ?? null,
              facebookPostId: touch?.facebookPostId ?? null,
              campaignId: touch?.campaignId ?? null,
              adsetId: touch?.adsetId ?? null,
              adId: touch?.adId ?? null,
              fbclid: touch?.fbclid ?? input.attribution.fbclid ?? null,
              ...(firstTouch ? { firstTouch: touchSnapshot(firstTouch) } : {}),
              ...(lastPaidTouch ? { lastPaidTouch: touchSnapshot(lastPaidTouch) } : {}),
              attributionModel,
              attributionCapturedAt: touch ? new Date(touch.touchedAt) : null,
              attributionTouchId,
              landingPageId: touch?.landingPageId ?? null,
              utmSource: touch?.utmSource ?? input.attribution.utmSource ?? null,
              utmMedium: touch?.utmMedium ?? input.attribution.utmMedium ?? null,
              utmCampaign: touch?.utmCampaign ?? input.attribution.utmCampaign ?? null,
              utmContent: touch?.utmContent ?? null,
              utmTerm: touch?.utmTerm ?? null,
            },
          },
          payments: {
            create: {
              // CARD, GCASH and BPI all ride the SUNRATE gateway; the
              // channel itself lives on the payment attempt.
              method: isOnlinePayment ? 'SUNRATE' : 'COD',
              status: isOnlinePayment ? 'ONLINE_PENDING' : 'COD_PENDING',
              amount: new Prisma.Decimal(grandTotal),
            },
          },
        },
      });

      // The gateway attempt is written in the same transaction as the order:
      // an order without an attempt can never be paid, and an attempt
      // without an order is a phantom. The payment session itself is started
      // after the commit.
      let payment: { attemptId: string; channel: string; env: string } | null = null;
      if (paymentPlan.channel && paymentPlan.gateway) {
        const attempt = await tx.sunratePaymentAttempt.create({
          data: {
            orderId: created.id,
            channel: paymentPlan.channel,
            env: paymentPlan.gateway.env,
            merchantId: paymentPlan.gateway.merchantId,
            merchantOrderNum: newMerchantOrderNum(),
            amount: new Prisma.Decimal(grandTotal),
            currency: 'PHP',
            status: 'CREATING',
            // The browser facts the Purchase event needs once the payment is
            // verified. They are kept server-side so the event can still be
            // sent when the shopper's tab is long gone.
            lastResult: {
              metaConsent: input.metaConsent === true,
              fbp: input.fbp ?? touch?.fbp ?? null,
              fbc: input.fbc ?? touch?.fbc ?? null,
              eventSourceUrl: requestMeta?.eventSourceUrl ?? null,
            },
          },
        });
        payment = {
          attemptId: attempt.id,
          channel: paymentPlan.channel,
          env: paymentPlan.gateway.env,
        };
      }

      // Claim the slot in the same transaction as the order. A later stock or
      // write failure rolls both rows back together.
      if (promo) {
        await tx.promoCodeRedemption.create({
          data: {
            promotionId: promo.id,
            orderId: created.id,
            codeSnapshot: promo.code,
            normalizedPhone,
            discountAmount: new Prisma.Decimal(discount),
          },
        });
      }

      // COD holds stock from order creation on (§30). An online order holds
      // none until the gateway verifies the payment: an unpaid or failed
      // attempt owns no stock, so the reservation is made in markPaid.
      if (!isOnlinePayment) {
        if (lines.some(line => line.isBundle)) {
          const requirements = aggregateRequirements(lines.flatMap(line =>
            this.lineRequirements(line.skuId, line.bundleSnapshot, line.quantity),
          ));
          await this.reserveRequirementsWithin(tx, requirements, true, warehouse.id, created.id);
        } else {
          for (const line of [...lines].sort((left, right) => left.skuId.localeCompare(right.skuId))) {
            await this.inventory.reserveWithin(tx, line.skuId, warehouse.id, line.quantity, created.id);
          }
        }
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: created.id,
          statusDomain: 'ORDER_STATUS',
          newStatus: 'NEW',
          source: 'SYSTEM',
        },
      });

      if (manualDraft) {
        await tx.checkoutDraft.update({
          where: { id: manualDraft.id },
          data: {
            status: 'CONVERTED', orderId: created.id, hasUserInput: true,
            contactName: input.customer.name, contactPhone: input.customer.phone,
            // Preserve the live follow-up contract: a converted draft closed
            // as "wants to buy" and counts as contacted now. The operator's
            // note and owner stay untouched.
            followUpStatus: 'WANTS_TO_BUY', lastContactedAt: new Date(),
            expiresAt: new Date(draftStartedAt!.getTime() + CHECKOUT_DRAFT_MAX_AGE_MS),
          },
        });
        await this.customerRisk.logRisk({ customerId: customer.id, orderId: created.id, riskType: classification.classification, previousOrderId: classification.previousOrderId, reason: classification.reason, operatorId: manualDraft.operatorId }, { tx });
        await this.customerRisk.markDuplicates(normalizedPhone, { tx });
        await tx.customerNote.create({ data: { customerId: customer.id, orderId: created.id, operatorId: manualDraft.operatorId, note: 'Manual checkout draft conversion: CONFIRM; risk reviewed by operator' } });
        await tx.orderStatusHistory.create({ data: {
          orderId: created.id, statusDomain: 'ORDER_STATUS', oldStatus: 'NEW', newStatus: 'CONFIRMED',
          source: 'ADMIN', operatorId: manualDraft.operatorId,
          comment: 'Converted from checkout draft; operator confirmed',
        } });
        await tx.orderStatusHistory.create({ data: { orderId: created.id, statusDomain: 'CONFIRMATION_STATUS', oldStatus: 'UNCONFIRMED', newStatus: 'CONFIRMED', source: 'ADMIN', operatorId: manualDraft.operatorId } });
        await this.qianyi?.enqueue(tx, 'PUSH_ORDER', created.id);
        await this.jtCost?.enqueueInitial(tx, created.id);
      } else {
        await persistConvertedDraft(tx, {
          rawToken: input.checkoutDraftToken,
          orderId: created.id,
          customerName: input.customer.name,
          customerPhone: input.customer.phone,
        });
      }
      if (draftStartedAt) {
        await tx.orderStatusHistory.create({ data: {
          orderId: created.id, statusDomain: 'CHECKOUT_DRAFT', oldStatus: 'OPEN', newStatus: 'CONVERTED',
          source: manualDraft ? 'ADMIN' : 'STOREFRONT', operatorId: manualDraft?.operatorId ?? null,
          comment: `Draft started ${draftStartedAt.toISOString()}; converted to order`,
        } });
      }

      return {
        order: created,
        customer,
        orderNumber,
        offerAvailabilityChanged: promo?.exhaustsTotalLimit ?? false,
        // Meta Purchase facts travel out of the transaction so the outbox
        // write happens after the order is committed. An online order has no
        // Purchase yet: the event waits for the verified PAID result.
        purchaseLines: isOnlinePayment ? null : lines.map((line) => ({
          skuId: line.skuId,
          quantity: line.quantity,
          unitPrice: Number(line.unitPrice),
        })),
        // The persisted Decimal(10,2) amount is the single source for the
        // response and the Meta Purchase outbox, so a rounded DB value can
        // never diverge between the browser and server events.
        amount: Number(created.grandTotal),
        // Click ids frozen in the signed touch at ad-click time. The checkout
        // form may not resend them after a reload or a second tab.
        touchFbp: touch?.fbp ?? null,
        touchFbc: touch?.fbc ?? null,
        // The handle the payment session is created from; null for COD.
        payment,
      };
      });

    const transactionOutcome = await runCheckoutTransaction().catch(
      async (error: unknown) => {
        // Two concurrent retries can both pass the pre-check; the unique key
        // makes one transaction lose. Read the winner back instead of failing.
        if (input.idempotencyKey && idempotencyHash && this.isUniqueViolation(error)) {
          const replay = await this.findIdempotentOrder(input.idempotencyKey, idempotencyHash);
          if (replay) return { replay } as const;
        }
        throw error;
      },
    );
    if ('replay' in transactionOutcome) {
      if (trace) {
        trace.replayed = true;
        trace.phaseMs.transaction = Date.now() - transactionStart;
        trace.phaseMs.total = Date.now() - traceStart;
      }
      return transactionOutcome.replay!;
    }
    if (trace) trace.phaseMs.transaction = Date.now() - transactionStart;
    const { order, customer, orderNumber, offerAvailabilityChanged, purchaseLines, amount, touchFbp, touchFbc, payment } = transactionOutcome;

    const postCommitStart = Date.now();
    if (offerAvailabilityChanged) {
      await this.afterCommit(orderNumber, 'revalidate-storefront', () =>
        revalidateCache([CACHE_TAGS.STOREFRONT]),
      );
    }

    if (manualDraft) {
      if (trace) {
        trace.phaseMs.postCommit = Date.now() - postCommitStart;
        trace.phaseMs.total = Date.now() - traceStart;
      }
      return { orderNumber, orderStatus: 'CONFIRMED', confirmationStatus: 'CONFIRMED', riskType: null, requiresReview: false, grandTotal: amount };
    }
    // Risk records (§10): the classification decision is logged. RPT/RECHECK
    // flip the confirmation status so the admin workbench review queue sees
    // them (CUSTOMER_RISK_SPEC §17 manual confirmation). The order is already
    // committed, so each of these runs best effort: one failing step never
    // turns a real order into "checkout failed", and never skips the others.
    await this.afterCommit(orderNumber, 'risk-log', () =>
      this.customerRisk.logRisk({
        customerId: customer.id,
        orderId: order.id,
        riskType: classification.classification,
        previousOrderId: classification.previousOrderId,
        reason: classification.reason,
      }),
    );
    if (classification.classification === 'RPT' || classification.classification === 'RECHECK') {
      await this.afterCommit(orderNumber, 'review-flag', () =>
        this.prisma.order.update({
          where: { id: order.id },
          data: { confirmationStatus: 'NEEDS_REVIEW' },
        }),
      );
    }

    // Duplicate detection (§14): mark, never delete.
    await this.afterCommit(orderNumber, 'duplicate-mark', () =>
      this.customerRisk.markDuplicates(normalizedPhone),
    );
    if (trace) trace.phaseMs.postCommit = Date.now() - postCommitStart;

    // Meta Purchase through the durable outbox. The order is already
    // committed; a measurement hiccup must never surface as a checkout error.
    // An online order has no Purchase yet — it waits for the verified PAID
    // result, so that a pending or failed payment is never counted.
    const metaStart = Date.now();
    if (purchaseLines && requestMeta?.eventSourceUrl) {
      try {
        await this.metaCapi?.enqueuePurchase({
          orderNumber,
          items: purchaseLines,
          value: amount,
          phone: normalizedPhone,
          consent: input.metaConsent === true,
          // The browser normally sends its own cookies; a form submitted in
          // another tab or after a reload may not, so the signed touch
          // (captured at the ad click) is the fallback. Request wins.
          fbp: input.fbp ?? touchFbp,
          fbc: input.fbc ?? touchFbc,
          clientIp: requestMeta.clientIp,
          clientUserAgent: requestMeta.clientUserAgent,
          eventSourceUrl: requestMeta.eventSourceUrl,
        });
      } catch {
        // Best effort; the row (when written) is retried by the worker.
      }
    }

    if (trace) {
      trace.phaseMs.metaEnqueue = Date.now() - metaStart;
      trace.phaseMs.total = Date.now() - traceStart;
    }

    const requiresReview = classification.classification === 'RPT' || classification.classification === 'RECHECK';
    return {
      orderNumber,
      orderStatus: 'NEW',
      confirmationStatus: requiresReview ? 'NEEDS_REVIEW' : 'UNCONFIRMED',
      riskType: requiresReview ? classification.classification : null,
      requiresReview,
      // The same amount written to the order and sent to the Purchase outbox.
      // The confirmation page uses this instead of its cart preview total.
      grandTotal: amount,
      // Only an online checkout carries the attempt handle the payment
      // session is created from; COD has nothing to pay.
      ...(payment ? { payment } : {}),
    };
  }

  private async draftOrderRisk(
    phone: string, skuIds: string[], productIds: string[],
    classification: { classification: CustomerClassification; reason: string; previousOrderId: string | null },
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const orders = await db.order.findMany({
      where: { customer: { normalizedPhone: phone }, OR: [
        { riskFlags: { some: { resolved: false } } },
        { createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) }, items: { some: { OR: [
          { skuId: { in: skuIds } }, { productId: { in: productIds } },
        ] } } },
      ] },
      select: { id: true, orderNumber: true, riskFlags: { where: { resolved: false }, select: { flagType: true, reason: true } } },
    });
    return { ...classification, orders, requiresReview: ['RPT', 'RECHECK'].includes(classification.classification) || orders.length > 0 };
  }

  async checkoutDraftRisk(draftId: string, editedPhone?: string) {
    const draft = await this.prisma.checkoutDraft.findUnique({ where: { id: draftId } });
    if (!draft) throw new NotFoundException('Checkout draft not found');
    const snapshot = draft.snapshot as Partial<CheckoutDraftSnapshot>;
    const phone = normalizePhilippinePhone(editedPhone ?? snapshot?.customer?.phone ?? '');
    if (!phone) return { validPhone: false, requiresReview: false, classification: null, reason: null, orders: [] };
    const skuIds = (snapshot.items ?? []).map(item => item.skuId);
    const skus = await this.prisma.sku.findMany({ where: { id: { in: skuIds } }, select: { variant: { select: { productId: true } } } });
    return { validPhone: true, ...await this.draftOrderRisk(phone, skuIds, skus.map(sku => sku.variant.productId), await this.customerRisk.classifyForNewOrder(phone)) };
  }

  /** Manual conversion reuses checkout's pricing and reservation transaction. */
  async convertDraftToOrder(
    draftId: string,
    operatorId: string,
    options: {
      expectedRevision?: number;
      riskReviewed?: boolean;
      customer?: CheckoutInput['customer'];
      preferredDeliveryDate?: string | null;
      customerNote?: string | null;
    } = {},
  ) {
    const draft = await this.prisma.checkoutDraft.findUnique({ where: { id: draftId } });
    if (!draft) throw new NotFoundException('Checkout draft not found');
    if (draft.status !== 'OPEN') {
      throw new ConflictException('This checkout draft was already converted or expired');
    }
    if (draft.expiresAt <= new Date()) throw new ConflictException('This checkout draft has expired');

    const snapshot = (draft.snapshot ?? {}) as Partial<CheckoutDraftSnapshot>;
    const customer = options.customer ?? snapshot.customer;
    const missing = (value: unknown) => !value || String(value).trim() === '';
    if (
      !customer ||
      missing(customer.name) ||
      missing(customer.phone) ||
      missing(customer.province) ||
      missing(customer.city) ||
      missing(customer.streetAddress)
    ) {
      throw new BadRequestException(
        'DRAFT_INCOMPLETE: a name, phone, province, city and street address are required',
      );
    }
    const items = (snapshot.items ?? []).filter(
      (item) => item && item.skuId && Number.isInteger(item.quantity) && item.quantity > 0,
    );
    if (items.length === 0) {
      throw new BadRequestException('DRAFT_INCOMPLETE: the draft has no items to order');
    }

    // No request metadata: an operator conversion must never reach Meta as a
    // shopper Purchase. The attribution the shopper's browser froze on the
    // draft is replayed, so the order keeps its ad number and placement.
    const raw = {
      customer: {
        name: customer.name,
        phone: customer.phone,
        province: customer.province,
        city: customer.city,
        barangay: customer.barangay || null,
        postalCode: customer.postalCode || null,
        streetAddress: customer.streetAddress,
        landmark: customer.landmark || null,
      },
      items: items.map((item) => ({ skuId: item.skuId, quantity: item.quantity })),
      attribution: draftAttributionToCheckout(draft.attribution),
      customerNote: options.customerNote !== undefined ? options.customerNote : snapshot.customerNote || null,
      preferredDeliveryDate: options.preferredDeliveryDate !== undefined ? options.preferredDeliveryDate : snapshot.preferredDeliveryDate ?? null,
      // Only a code the shopper actually applied; raw typing is not a discount.
      promoCode: snapshot.promoCodeApplied ?? null,
      metaConsent: false,
    };
    const usable = checkoutSchema.safeParse(raw);
    if (!usable.success) {
      throw new BadRequestException(
        `DRAFT_INVALID: ${usable.error.issues.map((issue) => issue.path.join('.')).join(', ')}`,
      );
    }

    const result = await this.checkout(usable.data, undefined, {
      id: draft.id,
      tokenHash: draft.tokenHash,
      revision: options.expectedRevision ?? draft.clientRevision,
      operatorId,
      riskReviewed: options.riskReviewed === true,
    });
    const created = await this.prisma.order.findUnique({
      where: { orderNumber: result.orderNumber },
      select: { id: true },
    });
    if (!created) throw new NotFoundException('The order could not be read back');
    return this.get(created.id);
  }

  /** Replays a checkout retry, or rejects a key reused with other details. */
  private async findIdempotentOrder(key: string, fingerprint: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const existing = await db.order.findUnique({
      where: { idempotencyKey: key },
      select: {
        orderNumber: true,
        orderStatus: true,
        confirmationStatus: true,
        customerClassification: true,
        grandTotal: true,
        idempotencyHash: true,
      },
    });
    if (!existing) return null;
    if (existing.idempotencyHash !== fingerprint) {
      throw new ConflictException(
        `This checkout was already submitted as order ${existing.orderNumber} with different details. Open that order or start a new checkout.`,
      );
    }
    const requiresReview = existing.confirmationStatus === 'NEEDS_REVIEW';
    return {
      orderNumber: existing.orderNumber,
      orderStatus: existing.orderStatus,
      confirmationStatus: existing.confirmationStatus,
      riskType: requiresReview ? existing.customerClassification : null,
      requiresReview,
      // A replay returns the original order's persisted amount, never a
      // fresh preview or the catalog's current price.
      grandTotal: Number(existing.grandTotal),
    };
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: string }).code === 'P2002'
    );
  }

  /** Each row retains its own transaction and state-machine guards. */
  async bulkOrders(input: BulkOrdersInput, operatorId: string) {
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const id of input.ids) {
      try {
        switch (input.action) {
          // No review decision; also re-evaluate history at confirmation time.
          case 'confirm': await this.confirm(id, operatorId, undefined, { checkCurrentRisk: true }); break;
          case 'cancel': await this.cancel(id, operatorId, input); break;
          case 'assign': await this.assign(id, input.assignedToId, operatorId); break;
          case 'status': await this.updateStatus(id, input.status, input.comment, operatorId); break;
          case 'delete': await this.deleteOrder(id, operatorId); break;
        }
        results.push({ id, ok: true });
      } catch (error) {
        results.push({ id, ok: false, error: error instanceof Error ? error.message : 'Request failed' });
      }
    }
    return { results };
  }

  /**
   * Permanent deletion (ORDER_DELETE, super admin). Everything the order owns
   * goes with it; a snapshot survives in order_deletion_log. Active stock
   * reservations are released first, and an already-sent Qianyi sales order is
   * closed synchronously before its job row disappears.
   */
  async deleteOrder(orderId: string, operatorId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          items: {
            select: {
              skuCodeSnapshot: true,
              productNameSnapshot: true,
              variantSnapshot: true,
              quantity: true,
              unitPrice: true,
              lineTotal: true,
            },
          },
          // Restrict-linked records disappear with the delete; keep their key
          // facts in the audit snapshot so the removal can still be explained.
          shipments: {
            select: {
              id: true, carrier: true, trackingNumber: true, status: true,
              shippedAt: true, signedAt: true,
            },
          },
          returnAcceptances: {
            select: { id: true, shipmentId: true, reason: true, receivedAt: true },
          },
          mergeRecordsPrimary: { select: { id: true, mergedOrderId: true, createdAt: true } },
          mergeRecordsMerged: { select: { id: true, primaryOrderId: true, createdAt: true } },
          // Cost rows reference both order and shipment with RESTRICT; keep
          // their identifiers in the audit snapshot when they are removed.
          shippingCostEstimates: { select: { id: true, phase: true, status: true } },
          // SUNRATE attempts reference the order with RESTRICT; a failed
          // attempt is settled (assertOnlinePaymentSettled refuses active or
          // paid ones) and its key facts travel into the audit snapshot.
          sunrateAttempts: {
            select: {
              id: true,
              merchantOrderNum: true,
              channel: true,
              env: true,
              status: true,
              transId: true,
              amount: true,
              currency: true,
              createdAt: true,
            },
          },
        },
      });
      if (!order) throw new NotFoundException('Order not found');

      // Before anything is closed or removed: an order that is paid (or
      // being paid) online keeps its money question open.
      await this.assertOnlinePaymentSettled(tx, orderId);

      const qianyiAction = this.qianyi
        ? await this.qianyi.closeForDeleteWithin(tx, orderId, operatorId)
        : 'none';

      // Active reservations only: shipped stock is already consumed, so its
      // reservation rows carry no remaining quantity to give back.
      await this.inventory.releaseForOrder(tx, orderId);

      // Restrict FKs must go before the order row; the rest cascade.
      await tx.orderMergeRecord.deleteMany({
        where: { OR: [{ primaryOrderId: orderId }, { mergedOrderId: orderId }] },
      });
      await tx.returnAcceptance.deleteMany({ where: { orderId } });
      // Cost snapshots reference order_id and shipment_id with RESTRICT, so
      // they must go before either parent row can be deleted.
      await tx.shippingCostEstimate.deleteMany({ where: { orderId } });
      await tx.shipment.deleteMany({ where: { orderId } });
      await tx.inventoryReservation.deleteMany({ where: { orderId } });
      // Only settled (FAILED) attempts reach this point: active or paid
      // attempts were refused by assertOnlinePaymentSettled above. The FK is
      // RESTRICT, so they must go before the order row.
      await tx.sunratePaymentAttempt.deleteMany({ where: { orderId } });

      await tx.orderDeletionLog.create({
        data: {
          orderId,
          orderNumber: order.orderNumber,
          orderStatus: order.orderStatus,
          customerId: order.customerId,
          grandTotal: order.grandTotal,
          qianyiAction,
          operatorId,
          snapshot: JSON.parse(JSON.stringify(order)) as Prisma.InputJsonValue,
        },
      });
      await tx.order.delete({ where: { id: orderId } });
    });
  }

  /** §22.1 confirm: only while still unconfirmed and not cancelled. */
  async confirm(
    orderId: string,
    operatorId: string,
    decision?: { decision: 'CONFIRM' | 'CANCEL' | 'REQUEST_INFO'; note?: string; reasonCode?: CancelReasonCode },
    options: { checkCurrentRisk?: boolean } = {},
  ) {
    const { updated, promoReleased, backInStockClaims } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          riskFlags: { where: { resolved: false } },
          payments: { select: { method: true } },
          items: { select: { skuId: true, quantity: true, bundleSnapshot: true } },
        },
      });
      if (!order) throw new NotFoundException('Order not found');
      if (order.orderStatus === 'CANCELLED' || order.orderStatus === 'DENIED') {
        throw new BadRequestException('Cancelled or denied orders cannot be confirmed');
      }
      if (order.confirmationStatus === 'CONFIRMED') {
        throw new ConflictException('Order is already confirmed');
      }
      if (order.orderStatus === 'SHIPPING' || order.orderStatus === 'SIGNED') {
        throw new BadRequestException('Shipped orders cannot be confirmed');
      }
      assertOnlinePaymentReceived(order);

      // Online orders reserve stock when the payment is verified. A paid
      // order without its reservation is the oversold case flagged ABNORMAL
      // at payment time: refuse confirmation until the stock is resolved.
      if (order.paymentStatus === 'PAID' && order.payments.some((payment) => payment.method === 'SUNRATE')) {
        await this.assertPaidOrderReserved(tx, order);
      }

      if (options.checkCurrentRisk) {
        // Serialize bulk confirmations for one customer, so the next row sees
        // the preceding confirmation. The stored entry classification stays.
        await tx.$queryRaw`SELECT id FROM customers WHERE id = ${order.customerId}::uuid FOR UPDATE`;
        const customer = await tx.customer.findUnique({
          where: { id: order.customerId }, select: { normalizedPhone: true },
        });
        if (!customer) throw new NotFoundException('Customer not found');
        const live = await this.customerRisk.classifyForNewOrder(customer.normalizedPhone, [orderId], { tx });
        if (live.classification === 'RPT' || live.classification === 'RECHECK') {
          throw new BadRequestException(`LIVE_RISK_REVIEW_REQUIRED: ${live.classification}; ${live.reason}`);
        }
      }

      // CUSTOMER_RISK_SPEC §17 gate: RPT/RECHECK orders need a manual customer
      // service review decision before confirmation (Phase 2 landing).
      const classification = (order.customerClassification ?? 'NEW') as CustomerClassification;
      const needsReview = classification === 'RPT' || classification === 'RECHECK';
      if (needsReview && !decision) {
        throw new BadRequestException(
          `Order ${order.orderNumber} is classified ${classification}; a customer-service decision is required before confirmation`,
        );
      }

      // The decision decides what happens. A "CANCEL" decision cancels the
      // order, a "REQUEST_INFO" decision sends it back to the queue - neither
      // of them confirms the order.
      if (decision?.decision === 'CANCEL') {
        return this.applyCancellation(tx, order, operatorId, decision.note, decision.reasonCode);
      }
      if (decision?.decision === 'REQUEST_INFO') {
        const updated = await tx.order.update({
          where: { id: orderId },
          data: { orderStatus: 'QUESTION' },
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId,
            statusDomain: 'ORDER_STATUS',
            oldStatus: order.orderStatus,
            newStatus: 'QUESTION',
            source: 'ADMIN',
            operatorId,
            comment: decision.note ?? 'Requested more information from the customer',
          },
        });
        return { updated, promoReleased: false, backInStockClaims: [] };
      }

      // An unresolved risk flag blocks the confirmation: the duplicate and the
      // recheck decisions have to be made by a human first.
      const unresolved = order.riskFlags ?? [];
      if (unresolved.length > 0) {
        throw new BadRequestException(
          `RISK_FLAG_UNRESOLVED: ${unresolved.map((f) => f.flagType).join(', ')} must be resolved before the order can be confirmed`,
        );
      }

    // The verification checklist is a record of what the operator checked,
    // not a gate: an order may be confirmed with open questions.

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          orderStatus: 'CONFIRMED',
          confirmationStatus: 'CONFIRMED',
          confirmedBy: operatorId,
          confirmedAt: new Date(),
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId,
          statusDomain: 'ORDER_STATUS',
          oldStatus: order.orderStatus,
          newStatus: 'CONFIRMED',
          source: 'ADMIN',
          operatorId,
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId,
          statusDomain: 'CONFIRMATION_STATUS',
          oldStatus: order.confirmationStatus,
          newStatus: 'CONFIRMED',
          source: 'ADMIN',
          operatorId,
        },
      });
      if (needsReview && decision) {
        // §10 risk log + §13 customer note for the review decision.
        await tx.customerRiskLog.create({
          data: {
            customerId: order.customerId,
            orderId,
            riskType: classification,
            reason: `Review decision: ${decision.decision}${decision.note ? ` — ${decision.note}` : ''}`,
            operatorId,
          },
        });
        await tx.customerNote.create({
          data: {
            customerId: order.customerId,
            orderId,
            operatorId,
            note: `Review decision: ${decision.decision}${decision.note ? ` — ${decision.note}` : ''}`,
          },
        });
      }
      // Push happens through the outbox, inside this transaction: a rolled
      // back confirmation must not leave a queued push behind.
      await this.qianyi?.enqueue(tx, 'PUSH_ORDER', orderId);
      await this.jtCost?.enqueueInitial(tx, orderId);
      return { updated, promoReleased: false, backInStockClaims: [] };
    });
    await this.backInStock.deliverClaims(backInStockClaims);
    if (promoReleased) {
      await revalidateCache([CACHE_TAGS.STOREFRONT]);
    }
    return updated;
  }

  /**
   * The cancellation itself, shared by the cancel endpoint and by a review
   * decision of "CANCEL": the order goes to CANCELLED, the stock reservation
   * and the promo slot are released and the back-in-stock claims come back.
   */
  private async applyCancellation(
    tx: Prisma.TransactionClient,
    order: { id: string; orderStatus: OrderStatus },
    operatorId: string,
    comment?: string,
    reasonCode?: CancelReasonCode,
  ) {
    const updated = await tx.order.update({
      where: { id: order.id },
      data: {
        orderStatus: 'CANCELLED',
        ...(reasonCode ? { cancelReason: reasonCode } : {}),
      },
    });
    const backInStockClaims = await this.inventory.releaseForOrder(tx, order.id, {
      claimBackInStock: true,
    });
    const promoReleased = await this.releasePromoSlot(tx, order.id);
    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        statusDomain: 'ORDER_STATUS',
        oldStatus: order.orderStatus,
        newStatus: 'CANCELLED',
        source: 'ADMIN',
        operatorId,
        comment: comment ?? null,
      },
    });
    if (this.qianyi) await this.qianyi.cancelWithin(tx, order.id, operatorId);
    return { updated, promoReleased, backInStockClaims };
  }

  /**
   * A shipped order can only be cancelled here when its whole order sits in
   * one LUWAG-created J&T waybill. The carrier is cancelled first; only then
   * do the local order, shipment and stock follow.
   */
  private async cancelShippedJtWaybillWithin(
    tx: Prisma.TransactionClient,
    order: {
      id: string;
      orderStatus: OrderStatus;
      items: Array<{
        id: string;
        skuId: string;
        quantity: number;
        bundleSnapshot: unknown;
      }>;
      shipments: Array<{
        id: string;
        warehouseId: string;
        status: string;
        trackingProvider: string | null;
        carrierOrderNumber: string | null;
        trackingNumber: string | null;
        items: Array<{ orderItemId: string; quantity: number }>;
      }>;
      returnAcceptances: Array<{ id: string }>;
    },
    operatorId: string,
    input?: { reasonCode?: CancelReasonCode; note?: string },
  ) {
    const shipments = order.shipments ?? [];
    const shipment = shipments[0];
    const lines = order.items ?? [];
    const lineById = new Map(lines.map((line) => [line.id, line]));
    const provider =
      shipment?.trackingProvider === 'JT_EXPRESS' ||
      shipment?.trackingProvider === 'JT_CARGO'
        ? shipment.trackingProvider
        : null;
    const providerLabel =
      provider === 'JT_CARGO' ? 'J&T Cargo' : 'J&T Express';
    const hasCarrierReference =
      Boolean(shipment?.carrierOrderNumber) &&
      (provider !== 'JT_CARGO' || Boolean(shipment?.trackingNumber));
    const fullOrderSingleBox =
      shipments.length === 1 &&
      shipment.status === 'SHIPPING' &&
      provider !== null &&
      hasCarrierReference &&
      (order.returnAcceptances ?? []).length === 0 &&
      lines.length > 0 &&
      shipment.items.length > 0 &&
      lines.every((line) => {
        const shipped = shipment.items
          .filter((item) => item.orderItemId === line.id)
          .reduce((sum, item) => sum + item.quantity, 0);
        return shipped === line.quantity;
      }) &&
      shipment.items.every((item) => lineById.has(item.orderItemId));
    if (!fullOrderSingleBox) {
      throw new BadRequestException(
        'Shipped orders cannot be cancelled unless they have a single full LUWAG-created J&T waybill and no returns',
      );
    }

    const reason = (
      input?.note?.trim() ||
      input?.reasonCode?.replace(/_/g, ' ').toLowerCase() ||
      'Order cancelled'
    ).slice(0, 200);
    if (provider === 'JT_CARGO') {
      if (!this.jtCargoWaybill) {
        throw new BadRequestException(
          'J&T Cargo waybill cancellation is not configured',
        );
      }
      await this.jtCargoWaybill.cancelForShipment(
        order.id,
        shipment.id,
        reason,
      );
    } else {
      if (!this.jtExpressWaybill) {
        throw new BadRequestException(
          'J&T Express waybill cancellation is not configured',
        );
      }
      await this.jtExpressWaybill.cancelForShipment(
        order.id,
        shipment.id,
        reason,
      );
    }

    const bySku = new Map<string, number>();
    for (const item of shipment.items) {
      const line = lineById.get(item.orderItemId);
      if (!line) {
        throw new BadRequestException(
          'Shipment line does not belong to this order',
        );
      }
      for (const requirement of this.lineRequirements(
        line.skuId,
        line.bundleSnapshot ?? null,
        item.quantity,
      )) {
        bySku.set(
          requirement.skuId,
          (bySku.get(requirement.skuId) ?? 0) + requirement.quantity,
        );
      }
    }

    const updated = await tx.order.update({
      where: { id: order.id },
      data: {
        orderStatus: 'CANCELLED',
        ...(input?.reasonCode ? { cancelReason: input.reasonCode } : {}),
      },
    });
    await tx.shipment.update({
      where: { id: shipment.id },
      data: {
        status: 'CANCELLED',
        trackingNextCheckAt: null,
        trackingError: null,
      },
    });
    for (const [skuId, quantity] of bySku) {
      await tx.inventory.update({
        where: {
          skuId_warehouseId: { skuId, warehouseId: shipment.warehouseId },
        },
        data: { onHand: { increment: quantity } },
      });
      await tx.inventoryMovement.create({
        data: {
          skuId,
          warehouseId: shipment.warehouseId,
          movementType: 'RETURN_RESTOCK',
          quantity,
          referenceType: 'SHIPMENT_CANCELLATION',
          referenceId: shipment.id,
          operatorId,
          reason: `${providerLabel} waybill ${shipment.trackingNumber ?? shipment.carrierOrderNumber} cancelled: ${reason}`.slice(
            0,
            500,
          ),
        },
      });
    }
    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        statusDomain: 'ORDER_STATUS',
        oldStatus: order.orderStatus,
        newStatus: 'CANCELLED',
        source: 'ADMIN',
        operatorId,
        comment: `${providerLabel} waybill ${shipment.trackingNumber ?? shipment.carrierOrderNumber} cancelled${input?.note ? ` — ${input.note}` : ''}`.slice(
          0,
          500,
        ),
      },
    });
    await tx.orderNote.create({
      data: {
        orderId: order.id,
        userId: operatorId,
        noteType: 'SYSTEM',
        content: `Cancelled ${providerLabel} waybill ${shipment.trackingNumber ?? shipment.carrierOrderNumber}: ${reason}`.slice(
          0,
          2000,
        ),
      },
    });
    if (this.qianyi) await this.qianyi.cancelWithin(tx, order.id, operatorId);
    return {
      updated,
      promoReleased: false,
      backInStockClaims: [] as BackInStockClaim[],
    };
  }

  /** §22.2 cancel: allowed until shipping; releases reservations (§31). */
  async cancel(
    orderId: string,
    operatorId: string,
    input?: { reasonCode?: CancelReasonCode; note?: string },
  ) {
    const { updated, promoReleased, backInStockClaims } =
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: {
            items: true,
            shipments: { include: { items: true } },
            returnAcceptances: { select: { id: true } },
          },
        });
        if (!order) throw new NotFoundException('Order not found');

        const terminal = new Set<OrderStatus>([
          'CANCELLED',
          'DENIED',
          'SIGNED',
          'AFTER_SALES',
        ]);
        if (terminal.has(order.orderStatus)) {
          throw new BadRequestException(
            `Order cannot be cancelled from status ${order.orderStatus}`,
          );
        }
        // An order that is paid (or being paid) online is not cancelled from
        // here: the money question comes first.
        await this.assertOnlinePaymentSettled(tx, orderId);

        if (order.orderStatus === 'SHIPPING') {
          return this.cancelShippedJtWaybillWithin(tx, order, operatorId, input);
        }

        const updated = await tx.order.update({
          where: { id: orderId },
          data: {
            orderStatus: 'CANCELLED',
            ...(input?.reasonCode ? { cancelReason: input.reasonCode } : {}),
          },
        });
        const backInStockClaims = await this.inventory.releaseForOrder(
          tx,
          orderId,
          { claimBackInStock: true },
        );
        const promoReleased = await this.releasePromoSlot(tx, orderId);
        await tx.orderStatusHistory.create({
          data: {
            orderId,
            statusDomain: 'ORDER_STATUS',
            oldStatus: order.orderStatus,
            newStatus: 'CANCELLED',
            source: 'ADMIN',
            operatorId,
            comment: input?.note ?? null,
          },
        });
        // Only an order that reached Qianyi can be closed there. A queued or
        // skipped push is cancelled so the worker cannot send a cancelled
        // order; an in-flight one is flagged for manual reconciliation.
        if (this.qianyi) await this.qianyi.cancelWithin(tx, orderId, operatorId);
        return { updated, promoReleased, backInStockClaims };
      },
    );

    await this.backInStock.deliverClaims(backInStockClaims);
    if (promoReleased) {
      await revalidateCache([CACHE_TAGS.STOREFRONT]);
    }
    return updated;
  }

  // --- Order workbench operations (2026-09-18 spec) ------------------------

  /**
   * Manual COD reconciliation: the carrier/bank statement is the source of
   * truth, so an operator records the collection or settlement here. Order
   * and payment rows share one status; every edit leaves a PAYMENT_STATUS
   * history entry with the operator and reference.
   */
  async recordCodStatus(
    orderId: string,
    input: CodStatusInput,
    operatorId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { payments: { orderBy: { createdAt: 'asc' } } },
      });
      if (!order) throw new NotFoundException('Order not found');
      if (
        ['CANCELLED', 'DENIED', 'RETURNED', 'PARTIALLY_RETURNED'].includes(
          order.orderStatus,
        )
      ) {
        throw new BadRequestException(
          `COD status cannot be changed for an order that is ${order.orderStatus}`,
        );
      }
      const codPayment = order.payments.find((payment) => payment.method === 'COD');
      if (!codPayment && order.payments.length > 0) {
        throw new BadRequestException('Only COD orders have a COD collection status');
      }

      const reference =
        input.reference === undefined
          ? (codPayment?.reference ?? null)
          : input.reference?.trim() || null;
      const paidAt =
        input.paidAt !== undefined
          ? input.paidAt
          : input.status === 'COLLECTED' || input.status === 'SETTLED'
            ? new Date()
            : (codPayment?.paidAt ?? null);

      await tx.order.update({
        where: { id: orderId },
        data: { paymentStatus: input.status },
      });
      const payment = codPayment
        ? await tx.payment.update({
            where: { id: codPayment.id },
            data: { status: input.status, reference, paidAt },
          })
        : await tx.payment.create({
            data: {
              orderId,
              method: 'COD',
              status: input.status,
              amount: order.grandTotal,
              reference,
              paidAt,
            },
          });

      const label = {
        COD_PENDING: 'COD pending',
        COLLECTED: 'COD collected',
        SETTLEMENT_PENDING: 'COD awaiting settlement',
        SETTLED: 'COD settled',
      }[input.status];
      const comment = [
        label,
        reference ? `Ref: ${reference}` : null,
        input.note?.trim() || null,
      ]
        .filter(Boolean)
        .join(' · ');
      await tx.orderStatusHistory.create({
        data: {
          orderId,
          statusDomain: 'PAYMENT_STATUS',
          oldStatus: order.paymentStatus,
          newStatus: input.status,
          source: 'ADMIN',
          operatorId,
          comment,
        },
      });
      return {
        id: orderId,
        paymentStatus: input.status,
        payment: {
          id: payment.id,
          method: payment.method,
          status: payment.status,
          amount: payment.amount,
          reference: payment.reference,
          paidAt: payment.paidAt,
        },
      };
    });
  }

  /** Users eligible as customer-service assignees (all ACTIVE admins). */
  async assignees() {
    const users = await this.prisma.user.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return users;
  }

  /** The optimizers that actually appear on orders, for the workbench filter. */
  async optimizerOptions() {
    const rows = await this.prisma.order.groupBy({
      by: ['optimizerId', 'optimizerAidSnapshot', 'optimizerNameSnapshot'],
      where: { optimizerId: { not: null } },
    });
    return rows
      .flatMap((row) => row.optimizerId && row.optimizerAidSnapshot
        ? [{ id: row.optimizerId, aid: row.optimizerAidSnapshot, name: row.optimizerNameSnapshot }]
        : [])
      .sort((a, b) => (a.name ?? a.aid).localeCompare(b.name ?? b.aid));
  }

  /**
   * Per-status order counts for the workbench tab bar, plus the derived
   * buckets the tabs surface: needsReview (RPT/RECHECK queue) and duplicate
   * (unresolved POSSIBLE_DUPLICATE flags).
   */
  /**
   * The counters of the workbench tab bar.
   *
   * Every number is computed with the filters of the current list, so the
   * tab bar always describes the list the operator is looking at: switching
   * a filter changes the numbers, not only the rows.
   */
  async counts(
    query: OrderQuery = { page: 1, pageSize: 20 },
    currentUserId?: string,
    scopeAssigneeId?: string,
  ) {
    const base = this.buildListWhere(query, scopeAssigneeId);
    const statusWhere = scopeAssigneeId
      ? {
          verificationAssignments: {
            some: { closedAt: null, assigneeId: scopeAssigneeId },
          },
        }
      : undefined;
    const bucket = (queue: string) => this.queueWhere(queue, currentUserId);
    const [
      byStatus,
      needsReview,
      duplicate,
      all,
      todo,
      recheck,
      tohandover,
      toship,
      shipping,
      exception,
      signed,
      cods,
      cancelled,
      mine,
    ] = await Promise.all([
      this.prisma.order.groupBy({
        by: ['orderStatus'],
        _count: { _all: true },
        where: statusWhere,
      }),
      this.prisma.order.count({
        where: { AND: [base, { confirmationStatus: 'NEEDS_REVIEW' }] },
      }),
      this.prisma.order.count({
        where: {
          AND: [
            base,
            { riskFlags: { some: { flagType: 'POSSIBLE_DUPLICATE', resolved: false } } },
          ],
        },
      }),
      this.prisma.order.count({ where: base }),
      this.prisma.order.count({ where: { AND: [base, bucket('todo')] } }),
      this.prisma.order.count({ where: { AND: [base, bucket('recheck')] } }),
      this.prisma.order.count({ where: { AND: [base, bucket('tohandover')] } }),
      this.prisma.order.count({ where: { AND: [base, bucket('toship')] } }),
      this.prisma.order.count({ where: { AND: [base, bucket('shipping')] } }),
      this.prisma.order.count({ where: { AND: [base, bucket('exception')] } }),
      this.prisma.order.count({ where: { AND: [base, bucket('signed')] } }),
      this.prisma.order.count({ where: { AND: [base, bucket('cods')] } }),
      this.prisma.order.count({ where: { AND: [base, bucket('cancelled')] } }),
      this.prisma.order.count({ where: { AND: [base, bucket('mine')] } }),
    ]);
    const statusCounts: Record<string, number> = {};
    for (const row of byStatus) {
      statusCounts[row.orderStatus] = row._count._all;
    }
    return {
      total: all,
      byStatus: statusCounts,
      needsReview,
      duplicate,
      todo,
      recheck,
      tohandover,
      toship,
      shipping,
      exception,
      signed,
      codPending: cods,
      cancelled,
      mine,
      queues: {
        all,
        todo,
        recheck,
        tohandover,
        toship,
        shipping,
        exception,
        signed,
        cods,
        cancelled,
        mine,
      },
    };
  }

  /**
   * Every order of one phone number, with the numbers the workbench needs
   * to judge the customer: how often they sign for an order, what is still
   * on the way, and what was cancelled.
   */
  async customerOrderHistory(phone: string) {
    const orders = await this.prisma.order.findMany({
      where: { customer: { normalizedPhone: phone } },
      include: {
        customer: { select: { name: true } },
        items: {
          select: {
            id: true,
            skuCodeSnapshot: true,
            productNameSnapshot: true,
            quantity: true,
            unitPrice: true,
            lineTotal: true,
          },
        },
        riskFlags: { where: { resolved: false } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const signed = orders.filter((o) => o.orderStatus === 'SIGNED').length;
    const shipping = orders.filter((o) => o.orderStatus === 'SHIPPING').length;
    const open = orders.filter((o) =>
      ['NEW', 'PENDING', 'QUESTION'].includes(o.orderStatus),
    ).length;
    const confirmed = orders.filter((o) => o.orderStatus === 'CONFIRMED').length;
    const cancelled = orders.filter((o) => o.orderStatus === 'CANCELLED').length;
    const exception = orders.filter(
      (o) => o.orderStatus === 'SHIPPING' && o.riskFlags.length > 0,
    ).length;
    const value = orders.reduce((sum, o) => sum + Number(o.grandTotal ?? 0), 0);
    // The owner (customer-service assignee) of every order, resolved from the
    // users table - the schema stores the id without a relation.
    const assignedIds = [
      ...new Set(orders.map((o) => o.assignedToId).filter((id): id is string => Boolean(id))),
    ];
    const operators = assignedIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: assignedIds } },
          select: { id: true, name: true },
        })
      : [];
    const nameById = new Map(operators.map((u) => [u.id, u.name]));
    return {
      phone,
      customerName: orders[0]?.customer.name ?? null,
      customerClassification: orders[0]?.customerClassification ?? null,
      total: orders.length,
      signed,
      rate: orders.length ? Math.round((signed / orders.length) * 100) : 0,
      shipping,
      open,
      confirmed,
      cancelled,
      exception,
      value,
      lastOrderAt: orders[0]?.createdAt ?? null,
      orders: orders.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        createdAt: o.createdAt,
        orderStatus: o.orderStatus,
        confirmationStatus: o.confirmationStatus,
        paymentStatus: o.paymentStatus,
        grandTotal: o.grandTotal,
        customerClassification: o.customerClassification,
        ownerName: o.assignedToId ? (nameById.get(o.assignedToId) ?? null) : null,
        items: o.items.map((i) => ({
          id: i.id,
          skuCodeSnapshot: i.skuCodeSnapshot,
          productNameSnapshot: i.productNameSnapshot,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          lineTotal: i.lineTotal,
        })),
        riskFlags: o.riskFlags.map((f) => ({ flagType: f.flagType, reason: f.reason })),
      })),
    };
  }

  /**
   * Sellable SKUs for the admin new-order picker.
   *
   * A phone order can buy anything in the catalogue, so the list is not cut
   * down to a handful of rows: the picker receives every sellable SKU (up to
   * the cap) plus the real total. The search matches the product name, the
   * variant name and the SKU code, because an operator reading a code off a
   * photo expects it to find the row.
   */
  async skuSearch(q: string) {
    const term = q.trim();
    const where = {
      status: 'ACTIVE' as const,
      price: { not: null },
      variant: { product: { status: 'ACTIVE' as const } },
      ...(term
        ? {
            OR: [
              { skuCode: { contains: term, mode: 'insensitive' as const } },
              { variant: { name: { contains: term, mode: 'insensitive' as const } } },
              {
                variant: {
                  product: { name: { contains: term, mode: 'insensitive' as const } },
                },
              },
            ],
          }
        : {}),
    };
    const [skus, total] = await Promise.all([
      this.prisma.sku.findMany({
        where,
        include: {
          variant: {
            select: {
              id: true,
              name: true,
              optionValues: { select: { optionValueId: true } },
              product: {
                select: {
                  name: true,
                  images: {
                    where: { type: 'IMAGE' },
                    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
                    select: {
                      url: true,
                      type: true,
                      optionValueId: true,
                      variantId: true,
                      isScene: true,
                    },
                  },
                },
              },
            },
          },
        },
        // Group the variants of one product together — an operator picks a
        // product first and then the colour or size.
        orderBy: [
          { variant: { product: { name: 'asc' } } },
          { variant: { name: 'asc' } },
          { skuCode: 'asc' },
        ],
        take: SKU_SEARCH_LIMIT,
      }),
      this.prisma.sku.count({ where }),
    ]);
    return {
      total,
      items: skus.map((sku) => ({
        skuId: sku.id,
        label: `${sku.variant.product.name} — ${sku.variant.name} (${sku.skuCode})`,
        price: sku.price === null ? null : String(sku.price),
        skuCode: sku.skuCode,
        thumbnailUrl: skuThumbnailUrl(sku.variant),
      })),
    };
  }

  /** Assign / reassign the customer-service owner of an order. */
  async assign(orderId: string, assignedToId: string, operatorId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found');

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          assignedToId,
          assignedBy: operatorId,
          assignedAt: new Date(),
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId,
          statusDomain: 'ASSIGNMENT',
          oldStatus: order.assignedToId ?? null,
          newStatus: assignedToId,
          source: 'ADMIN',
          operatorId,
          comment: 'Customer-service reassignment',
        },
      });
      return updated;
    });
  }

  /** Status transition with the §6.2 legality table. */
  async updateStatus(orderId: string, status: OrderStatus, comment: string | undefined, operatorId: string) {
    const { updated, promoReleased, backInStockClaims } =
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
        const order = await tx.order.findUnique({ where: { id: orderId } });
        if (!order) throw new NotFoundException('Order not found');

        // The status endpoint only moves an order inside the "in progress"
        // states. CONFIRMED, SHIPPING and CANCELLED each have their own
        // endpoint, because they carry rules (verification, stock, shipment)
        // that a plain status change would walk around.
        const legal: Record<string, OrderStatus[]> = {
          NEW: ['PENDING', 'QUESTION', 'DENIED'],
          PENDING: ['QUESTION', 'DENIED', 'ABNORMAL'],
          QUESTION: ['PENDING', 'DENIED'],
          CONFIRMED: ['AFTER_SALES'],
          ABNORMAL: ['PENDING', 'QUESTION', 'DENIED', 'AFTER_SALES'],
          SHIPPING: ['SIGNED', 'AFTER_SALES'],
          SIGNED: ['AFTER_SALES'],
          CANCELLED: [],
          DENIED: [],
          AFTER_SALES: [],
        };
        const targets = legal[order.orderStatus];
        if (!targets?.includes(status)) {
          const hint =
            status === 'CONFIRMED'
              ? 'use POST /admin/orders/:id/confirm'
              : status === 'SHIPPING'
                ? 'use POST /admin/orders/:id/ship'
                : status === 'CANCELLED'
                  ? 'use POST /admin/orders/:id/cancel'
                  : '';
          throw new BadRequestException(
            `Invalid status transition ${order.orderStatus} -> ${status}${
              hint ? ` (${hint})` : ''
            }`,
          );
        }

        const updated = await tx.order.update({
          where: { id: orderId },
          data: { orderStatus: status },
        });
        const releasesStock = status === 'CANCELLED' || status === 'DENIED';
        const backInStockClaims =
          releasesStock && order.orderStatus !== status
            ? await this.inventory.releaseForOrder(tx, orderId, {
                claimBackInStock: true,
              })
            : [];
        // A pre-shipment cancellation releases the offer. A COD denial or a
        // post-shipment cancellation keeps the redemption in history.
        const promoReleased =
          status === 'CANCELLED' && order.orderStatus !== 'SHIPPING'
            ? await this.releasePromoSlot(tx, orderId)
            : false;
        await tx.orderStatusHistory.create({
          data: {
            orderId,
            statusDomain: 'ORDER_STATUS',
            oldStatus: order.orderStatus,
            newStatus: status,
            source: 'ADMIN',
            operatorId,
            comment: comment ?? null,
          },
        });
        return { updated, promoReleased, backInStockClaims };
      },
    );

    await this.backInStock.deliverClaims(backInStockClaims);
    if (promoReleased) {
      await revalidateCache([CACHE_TAGS.STOREFRONT]);
    }
    return updated;
  }

  /**
   * Edit shipping address snapshot / order items. Item edits adjust inventory
   * reservations per-line (§30–§32) and recompute totals server-side.
   */
  async edit(orderId: string, input: EditOrderInput, operatorId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          items: true,
          shippingAddress: true,
          shipments: { include: { items: true } },
          payments: { select: { method: true } },
        },
      });
      if (!order) throw new NotFoundException('Order not found');
      const terminal = new Set(['CANCELLED', 'DENIED', 'SIGNED', 'AFTER_SALES']);
      if (terminal.has(order.orderStatus)) {
        throw new BadRequestException(`Order ${order.orderStatus} cannot be edited`);
      }
      // COD orders reserve at order creation; online orders reserve only once
      // the payment is verified (ApplyVerifiedResultService.markPaid).
      const holdsStock = !isOnlinePaymentOrder(order) || order.paymentStatus === 'PAID';
      const warehouse = await this.inventory.defaultWarehouse(tx);
      // --- Shipping address snapshot ---
      if (input.shippingAddress) {
        const a = input.shippingAddress;
        if (order.shippingAddress) {
          await tx.orderShippingAddress.update({
            where: { orderId },
            data: {
              fullName: a.fullName,
              phone: a.phone,
              province: a.province,
              city: a.city,
              barangay: a.barangay ?? null,
              postalCode: a.postalCode ?? null,
              streetAddress: a.streetAddress,
              landmark: a.landmark ?? null,
            },
          });
        } else {
          await tx.orderShippingAddress.create({
            data: {
              orderId,
              fullName: a.fullName,
              phone: a.phone,
              province: a.province,
              city: a.city,
              barangay: a.barangay ?? null,
              postalCode: a.postalCode ?? null,
              streetAddress: a.streetAddress,
              landmark: a.landmark ?? null,
            },
          });
        }
      }

      // --- Items: diff against current lines, adjust reservations ---
      if (input.items) {
        await this.validateStoredBundleLines(tx, order.items);
        if (!holdsStock) {
          // Editing an unpaid or failed online order adjusts no reservation.
          // Any reservation left from before the reserve-on-paid rule is
          // released here so the verified payment reserves fresh stock.
          await this.inventory.releaseForOrder(tx, orderId);
        }
        const current = new Map(order.items.map(item => [item.id, item]));
        const currentBySku = new Map<string, typeof order.items>();
        for (const item of order.items) {
          const matching = currentBySku.get(item.skuId) ?? [];
          matching.push(item);
          currentBySku.set(item.skuId, matching);
        }
        const next = new Map<string, { skuId: string; quantity: number }>();
        for (const requested of input.items) {
          let existing;
          if (requested.orderItemId) {
            existing = current.get(requested.orderItemId);
            if (!existing || existing.skuId !== requested.skuId) {
              throw new BadRequestException('Order item does not match this order and SKU');
            }
          } else {
            const matching = currentBySku.get(requested.skuId) ?? [];
            if (matching.length > 1) {
              throw new BadRequestException('Ambiguous SKU; specify the order item ID for each historical line');
            }
            existing = matching[0];
          }
          const identity = existing?.id ?? `new:${requested.skuId}`;
          if (next.has(identity)) throw new BadRequestException('Duplicate order item');
          next.set(identity, requested);
        }
        const skuIds = [...new Set([...order.items.map(item => item.skuId), ...input.items.map(item => item.skuId)])];
        const addedSkuIds = [...next].filter(([identity]) => !current.has(identity)).map(([, item]) => item.skuId).sort();
        for (const skuId of addedSkuIds) {
          await tx.$queryRaw`SELECT id FROM skus WHERE id = ${skuId}::uuid AND is_bundle = TRUE FOR UPDATE`;
        }
        const skus = await tx.sku.findMany({
          where: { id: { in: skuIds } },
          include: {
            variant: {
              include: {
                product: true,
                optionValues: { include: { option: true, optionValue: true } },
              },
            },
            bundleComponents: {
              orderBy: { position: 'asc' as const },
              include: {
                componentSku: {
                  include: { variant: { include: { product: true } } },
                },
              },
            },
          },
        });
        const skuById = new Map(skus.map((s) => [s.id, s]));
        const bundleOrder = order.items.some(item => item.bundleSnapshot != null) || skus.some(sku => sku.isBundle);
        const shippedByLine = new Map<string, number>();
        if (bundleOrder) {
          for (const shipment of order.shipments) {
            for (const item of shipment.items) {
              shippedByLine.set(item.orderItemId, (shippedByLine.get(item.orderItemId) ?? 0) + item.quantity);
            }
          }
          if (order.items.some(item => (next.get(item.id)?.quantity ?? 0) < (shippedByLine.get(item.id) ?? 0))) {
            throw new BadRequestException('Order item quantity cannot be less than the quantity already shipped');
          }
          const physicalIds = new Set(order.items.flatMap(item =>
            this.lineRequirements(item.skuId, item.bundleSnapshot, 1).map(requirement => requirement.skuId),
          ));
          for (const [identity, item] of next) {
            if (current.has(identity)) continue;
            const sku = skuById.get(item.skuId);
            if (!sku || sku.status !== 'ACTIVE' || sku.variant.product.status !== 'ACTIVE') {
              throw new BadRequestException(`SKU ${item.skuId} is not available`);
            }
            for (const requirement of this.lineRequirements(sku.id, this.currentBundleSnapshot(sku, item.quantity), 1)) {
              physicalIds.add(requirement.skuId);
            }
          }
          if (physicalIds.size > 0) {
            await tx.$queryRaw`
              SELECT id FROM inventory
              WHERE sku_id IN (${Prisma.join([...physicalIds].sort().map(id => Prisma.sql`${id}::uuid`))})
              ORDER BY sku_id, warehouse_id FOR UPDATE
            `;
          }
        }
        const rebuildReservations = holdsStock && bundleOrder && order.items.some(item =>
          !next.has(item.id) || next.get(item.id)!.quantity < item.quantity,
        );
        const pendingRequirements: BundleRequirement[] = [];
        if (rebuildReservations) await this.inventory.releaseForOrder(tx, orderId);

        // Removed lines: delete + release reservation.
        for (const [identity, item] of current) {
          if (next.has(identity)) continue;
          await tx.orderItem.delete({ where: { id: item.id } });
          if (holdsStock && !bundleOrder) await this.inventory.releaseForOrder(tx, orderId);
        }
        // Quantity changes: diff reservation.
        for (const [identity, { skuId, quantity: qty }] of next) {
          const existing = current.get(identity);
          if (!existing) {
            // New line: validate and reserve.
            const sku = skuById.get(skuId);
            if (!sku || sku.status !== 'ACTIVE' || sku.variant.product.status !== 'ACTIVE') {
              throw new BadRequestException(`SKU ${skuId} is not available`);
            }
            if (sku.price === null) {
              throw new BadRequestException(`SKU ${sku.skuCode} is not priced`);
            }
            const snapshot = buildOrderItemSnapshot(sku);
            const bundleSnapshot = this.currentBundleSnapshot(sku, qty);
            const requirements = this.lineRequirements(skuId, bundleSnapshot, qty);
            await tx.orderItem.create({
              data: {
                orderId,
                skuId,
                productId: sku.variant.productId,
                variantId: sku.variant.id,
                productNameSnapshot: sku.variant.product.name,
                skuCodeSnapshot: sku.skuCode,
                variantSnapshot: snapshot.variantSnapshot,
                ...(snapshot.optionSnapshot
                  ? { optionSnapshot: snapshot.optionSnapshot }
                  : {}),
                ...(bundleSnapshot ? { bundleSnapshot } : {}),
                quantity: qty,
                unitPrice: sku.price,
                unitDiscount: new Prisma.Decimal(0),
                unitCostSnapshot: sku.landedCost,
                lineTotal: new Prisma.Decimal(Number(sku.price) * qty),
              },
            });
            if (bundleOrder) {
              if (holdsStock) pendingRequirements.push(...requirements);
            } else if (holdsStock) {
              await this.reserveRequirementsWithin(tx, requirements, false, warehouse.id, orderId);
            }
            continue;
          }
          const outstanding = qty - (shippedByLine.get(existing.id) ?? 0);
          if (existing.quantity === qty) {
            if (rebuildReservations && outstanding > 0) pendingRequirements.push(...this.lineRequirements(skuId, existing.bundleSnapshot, outstanding));
            continue;
          }
          const delta = qty - existing.quantity;
          const reservationQuantity = !holdsStock ? 0 : rebuildReservations ? outstanding : delta <= 0 ? qty : delta;
          const requirements = reservationQuantity === 0 ? [] : this.lineRequirements(
            skuId,
            existing.bundleSnapshot,
            reservationQuantity,
          );
          const frozen = readBundleSnapshot(existing.bundleSnapshot);
          await tx.orderItem.update({
            where: { id: existing.id },
            data: {
              quantity: qty,
              lineTotal: new Prisma.Decimal(Number(existing.unitPrice) * qty),
              ...(frozen ? { bundleSnapshot: {
                ...frozen,
                components: frozen.components.map(component => ({ ...component, totalQuantity: component.quantity * qty })),
              } } : {}),
            },
          });
          if (bundleOrder) {
            if (holdsStock) pendingRequirements.push(...requirements);
          } else if (holdsStock) {
            if (delta <= 0) await this.inventory.releaseForOrder(tx, orderId);
            await this.reserveRequirementsWithin(tx, requirements, false, warehouse.id, orderId);
          }
        }
        if (holdsStock && bundleOrder) {
          await this.reserveRequirementsWithin(tx, aggregateRequirements(pendingRequirements), true, warehouse.id, orderId);
        }

        // Recompute totals from the resulting lines.
        const items = await tx.orderItem.findMany({ where: { orderId } });
        let subtotal = 0;
        for (const item of items) {
          subtotal += Number(item.unitPrice) * item.quantity;
        }
        const grandTotal = subtotal - Number(order.discountTotal) + Number(order.shippingTotal);
        await tx.order.update({
          where: { id: orderId },
          data: {
            subtotal: new Prisma.Decimal(subtotal),
            grandTotal: new Prisma.Decimal(grandTotal),
          },
        });
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId,
          statusDomain: 'EDIT',
          oldStatus: null,
          newStatus: 'EDITED',
          source: 'ADMIN',
          operatorId,
          comment: input.note ?? 'Order edited',
        },
      });
    });
    return this.get(orderId);
  }

  /** Append an internal order note (§46). */
  async addNote(orderId: string, content: string, noteType: string, operatorId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
    if (!order) throw new NotFoundException('Order not found');
    return this.prisma.orderNote.create({
      data: { orderId, userId: operatorId, noteType, content },
    });
  }

  /** Append a customer communication record (§13). */
  async addCustomerNote(customerId: string, note: string, orderId: string | null, operatorId: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    return this.prisma.customerNote.create({
      data: { customerId, orderId, operatorId, note },
    });
  }

  /** Manually add a risk flag (§47); downgrades resolve existing flags. */
  async addRiskFlag(orderId: string, flagType: string, reason: string | undefined, operatorId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found');
    return this.prisma.$transaction(async (tx) => {
      const flag = await tx.orderRiskFlag.create({
        data: { orderId, flagType, reason: reason ?? null, createdBy: operatorId },
      });
      await tx.customerRiskLog.create({
        data: {
          customerId: order.customerId,
          orderId,
          riskType: (order.customerClassification ?? 'NEW') as CustomerClassification,
          reason: `Flag ${flagType} added${reason ? ` — ${reason}` : ''}`,
          operatorId,
        },
      });
      return flag;
    });
  }

  /** Resolve a risk flag (requires admin approval per §8 — caller checks role). */
  async resolveRiskFlag(flagId: string, operatorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const flag = await tx.orderRiskFlag.update({
        where: { id: flagId },
        data: { resolved: true, resolvedAt: new Date() },
      });
      await tx.customerRiskLog.create({
        data: {
          customerId: (await tx.order.findUnique({ where: { id: flag.orderId }, select: { customerId: true } }))?.customerId ?? '',
          orderId: flag.orderId,
          riskType: 'NEW',
          reason: `Flag ${flag.flagType} resolved`,
          operatorId,
        },
      });
      return flag;
    });
  }

  /**
   * Order merge (DATABASE §48 + CUSTOMER_RISK_SPEC §15): only NEW/PENDING/
   * CONFIRMED orders, same customer+phone+address, keep the oldest order.
   */
  async merge(input: MergeOrdersInput, operatorId: string) {
    const { keptId, promoReleased } = await this.prisma.$transaction(async (tx) => {
    for (const orderId of [...new Set([input.primaryOrderId, input.mergedOrderId])].sort()) {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
    }
    const primary = await tx.order.findUnique({
      where: { id: input.primaryOrderId },
      include: { shippingAddress: true, items: true, payments: { select: { method: true, status: true } } },
    });
    const merged = await tx.order.findUnique({
      where: { id: input.mergedOrderId },
      include: { shippingAddress: true, items: true, payments: { select: { method: true, status: true } } },
    });
    if (!primary || !merged) throw new NotFoundException('Order not found');
    if (primary.id === merged.id) throw new BadRequestException('Cannot merge an order with itself');

    // An order that carries an online payment is not merged: its money
    // belongs to that order alone, and the payment records would end up on
    // the wrong side of the merge.
    const onlinePayments = [...primary.payments, ...merged.payments].filter(
      (payment) => payment.method === 'SUNRATE' && payment.status !== 'FAILED',
    );
    if (onlinePayments.length > 0) {
      throw new ConflictException('ONLINE_PAYMENT_ORDER_NOT_MERGEABLE');
    }

    const mergeable = new Set(['NEW', 'PENDING', 'CONFIRMED']);
    if (!mergeable.has(primary.orderStatus) || !mergeable.has(merged.orderStatus)) {
      throw new BadRequestException('Only NEW/PENDING/CONFIRMED orders can be merged');
    }
    if (primary.customerId !== merged.customerId) {
      throw new BadRequestException('Orders must belong to the same customer');
    }
    const samePhone = primary.shippingAddress?.phone === merged.shippingAddress?.phone;
    const sameAddress =
      primary.shippingAddress?.streetAddress === merged.shippingAddress?.streetAddress &&
      primary.shippingAddress?.province === merged.shippingAddress?.province &&
      primary.shippingAddress?.city === merged.shippingAddress?.city;
    if (!samePhone || !sameAddress) {
      throw new BadRequestException('Orders must share the same phone and delivery address');
    }

    // Keep the oldest as primary.
    const [kept, dropped] =
      primary.createdAt <= merged.createdAt
        ? [primary, merged]
        : [merged, primary];

      await this.validateStoredBundleLines(tx, [...kept.items, ...dropped.items]);
      const bundleOrder = [...kept.items, ...dropped.items].some(item => item.bundleSnapshot != null);
      const mergeTargets = [...kept.items];
      // Move merged items into the kept order.
      for (const item of dropped.items) {
        const existing = mergeTargets.find(
          (k) =>
            k.skuId === item.skuId &&
            k.unitPrice.equals(item.unitPrice) &&
            // Bundle lines collapse only when their frozen definitions match:
            // two lines owing different components stay separate lines.
            sameBundleSnapshot(k.bundleSnapshot, item.bundleSnapshot),
        );
        if (existing) {
          const quantity = existing.quantity + item.quantity;
          const frozen = readBundleSnapshot(existing.bundleSnapshot);
          const updated = await tx.orderItem.update({
            where: { id: existing.id },
            data: {
              quantity,
              lineTotal: existing.lineTotal.add(item.lineTotal),
              // The per-line totals follow the line quantity, not the
              // definition, so they are restated for the collapsed line.
              ...(frozen
                ? {
                    bundleSnapshot: {
                      ...frozen,
                      components: frozen.components.map((component) => ({
                        ...component,
                        totalQuantity: component.quantity * quantity,
                      })),
                    },
                  }
                : {}),
            },
          });
          if (bundleOrder) mergeTargets[mergeTargets.indexOf(existing)] = updated;
        } else {
          const moved = await tx.orderItem.update({
            where: { id: item.id },
            data: { orderId: kept.id },
          });
          if (bundleOrder) mergeTargets.push(moved);
        }
      }

      // Recompute kept totals.
      const keptItems = await tx.orderItem.findMany({ where: { orderId: kept.id } });
      let subtotal = 0;
      for (const item of keptItems) subtotal += Number(item.unitPrice) * item.quantity;
      await tx.order.update({
        where: { id: kept.id },
        data: {
          subtotal: new Prisma.Decimal(subtotal),
          grandTotal: new Prisma.Decimal(subtotal - Number(kept.discountTotal) + Number(kept.shippingTotal)),
        },
      });

      if (bundleOrder) {
        await tx.inventoryReservation.updateMany({
          where: { orderId: dropped.id, status: 'ACTIVE' },
          data: { orderId: kept.id },
        });
      } else {
        await this.inventory.releaseForOrder(tx, dropped.id);
      }
      await tx.order.update({
        where: { id: dropped.id },
        data: { orderStatus: 'CANCELLED' },
      });
      const promoReleased = await this.releasePromoSlot(tx, dropped.id);
      // The merged-away order must not be pushed to Qianyi after it stopped
      // existing locally.
      if (this.qianyi) await this.qianyi.cancelWithin(tx, dropped.id, operatorId);

      // Audit both sides (§48: merged history is never deleted).
      await tx.orderMergeRecord.create({
        data: {
          primaryOrderId: kept.id,
          mergedOrderId: dropped.id,
          operatorId,
          reason: input.reason ?? null,
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: kept.id,
          statusDomain: 'MERGE',
          oldStatus: null,
          newStatus: 'MERGED',
          source: 'ADMIN',
          operatorId,
          comment: `Merged order ${dropped.orderNumber}${input.reason ? ` — ${input.reason}` : ''}`,
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: dropped.id,
          statusDomain: 'ORDER_STATUS',
          oldStatus: dropped.orderStatus,
          newStatus: 'CANCELLED',
          source: 'ADMIN',
          operatorId,
          comment: `Merged into ${kept.orderNumber}${input.reason ? ` — ${input.reason}` : ''}`,
        },
      });

      return { keptId: kept.id, promoReleased };
      },
    );
    if (promoReleased) {
      await revalidateCache([CACHE_TAGS.STOREFRONT]);
    }
    return this.get(keptId);
  }

  private buildListWhere(
    query: OrderQuery,
    scopeAssigneeId?: string,
  ): Prisma.OrderWhereInput {
    const where: Prisma.OrderWhereInput = {};
    if (query.status) {
      where.orderStatus =
        query.status.length === 1 ? query.status[0]! : { in: query.status };
    }
    if (query.paymentStatus) {
      where.paymentStatus =
        query.paymentStatus.length === 1
          ? query.paymentStatus[0]!
          : { in: query.paymentStatus };
    }
    if (query.classification) where.customerClassification = query.classification;
    if (query.confirmation) where.confirmationStatus = query.confirmation;
    if (query.assignedTo) where.assignedToId = query.assignedTo;
    if (query.optimizerId) where.optimizerId = query.optimizerId;
    if (query.aid) where.optimizerAidSnapshot = { equals: query.aid, mode: 'insensitive' };
    const attributionFilter: Prisma.OrderAttributionWhereInput = {};
    if (query.adId) attributionFilter.OR = [{ adId: query.adId }, { adid: query.adId }];
    if (query.campaignId) attributionFilter.campaignId = query.campaignId;
    if (attributionFilter.OR || attributionFilter.campaignId) where.attribution = { is: attributionFilter };
    if (query.risk) {
      where.riskFlags = { some: { flagType: query.risk, resolved: false } };
    }
    if (query.search) {
      const search = query.search;
      const or: Prisma.OrderWhereInput[] = [
        { orderNumber: { contains: search, mode: 'insensitive' } },
        { customer: { name: { contains: search, mode: 'insensitive' } } },
        { customer: { normalizedPhone: { contains: search, mode: 'insensitive' } } },
      ];
      // The customer table is canonical (+63…), the operator types the local
      // form (09…): match the canonical prefix of whatever was typed, so a
      // number the customer wrote down still finds its orders.
      for (const fragment of phoneSearchFragments(search)) {
        or.push({ customer: { normalizedPhone: { contains: fragment, mode: 'insensitive' } } });
        or.push({ shippingAddress: { phone: { contains: fragment } } });
      }
      if (phoneSearchFragments(search).length > 0) {
        const digits = search.replace(/\D/g, '');
        or.push({ customer: { normalizedPhone: { contains: digits } } });
        or.push({ shippingAddress: { phone: { contains: digits } } });
      }
      where.OR = or;
    }
    if (query.dateFrom || query.dateTo) {
      // From/To are Manila calendar days — the day the operator lives in — and
      // the window is half-open, so an order placed at 00:30 Manila belongs to
      // that Manila day. The dashboard counts the same days, which is what
      // makes a tile's drill-down land on exactly the orders it counted.
      where.createdAt = {
        gte: query.dateFrom ? manilaDayStart(query.dateFrom) : undefined,
        lt: query.dateTo ? manilaDayEndExclusive(query.dateTo) : undefined,
      };
    }
    // Full numbers still identify exactly one customer (history drill-down).
    // Incomplete digits are a workbench search, not proof of identity.
    if (query.phone) {
      const exact = normalizePhilippinePhone(query.phone);
      if (exact) where.customer = { normalizedPhone: exact };
      else {
        const fragments = phoneSearchFragments(query.phone);
        const digits = query.phone.replace(/\D/g, '');
        where.AND = [{ OR: fragments.length ? [...new Set([...fragments, digits])].flatMap(fragment => [
          { customer: { normalizedPhone: { contains: fragment } } },
          { shippingAddress: { phone: { contains: fragment } } },
        ]) : [{ id: { in: [] } }] }];
      }
    }
    // The product filter looks at the SKU snapshot of the order lines.
    if (query.sku) {
      where.items = {
        some: {
          OR: [
            { skuCodeSnapshot: { contains: query.sku, mode: 'insensitive' } },
            { productNameSnapshot: { contains: query.sku, mode: 'insensitive' } },
          ],
        },
      };
    }
    // Payment method: the first payment row of the order.
    if (query.payment) {
      where.payments = { some: { method: query.payment } };
    }
    // Region: city or province of the shipping snapshot.
    if (query.region) {
      where.shippingAddress = {
        is: {
          OR: [
            { city: { contains: query.region, mode: 'insensitive' } },
            { province: { contains: query.region, mode: 'insensitive' } },
          ],
        },
      };
    }
    // The verification filters all talk about the open assignment.
    const verificationFilter: Prisma.OrderVerificationAssignmentWhereInput = { closedAt: null };
    let filterVerification = false;
    if (query.verifyAssigneeId) {
      verificationFilter.assigneeId = query.verifyAssigneeId;
      filterVerification = true;
    }
    if (query.priority) {
      verificationFilter.priority = query.priority;
      filterVerification = true;
    }
    if (query.verification) {
      filterVerification = true;
      if (query.verification === 'none') {
        where.verificationAssignments = { none: { closedAt: null } };
        filterVerification = false;
      } else {
        const status: Prisma.EnumVerificationItemStatusFilter<"OrderVerificationItem"> =
          query.verification === 'pending'
            ? { equals: 'PENDING' }
            : query.verification === 'problem'
              ? { equals: 'PROBLEM' }
              : query.verification === 'open'
                ? { in: ['PENDING', 'PROBLEM', 'INVALIDATED'] }
                : { equals: 'DONE' };
        verificationFilter.items = { some: { status } };
      }
    }
    if (query.followUp) {
      const now = new Date();
      const endOfToday = new Date(now);
      endOfToday.setHours(23, 59, 59, 999);
      const endOfWeek = new Date(now);
      endOfWeek.setDate(endOfWeek.getDate() + 7);
      const until = query.followUp === 'overdue' ? now : query.followUp === 'today' ? endOfToday : endOfWeek;
      verificationFilter.nextFollowUpAt = { lte: until };
      filterVerification = true;
    }
    if (filterVerification) {
      where.verificationAssignments = { some: verificationFilter };
    }

    // A customer-service account works its own checklist; even a crafted
    // request cannot widen the list to somebody else's orders.
    if (scopeAssigneeId) {
      const scope: Prisma.OrderWhereInput = {
        verificationAssignments: {
          some: { closedAt: null, assigneeId: scopeAssigneeId },
        },
      };
      const existing = Array.isArray(where.AND)
        ? where.AND
        : where.AND
          ? [where.AND]
          : [];
      where.AND = [...existing, scope];
    }

    return where;
  }

  /**
   * The bucket of one work queue (the tabs of the workbench). The counters
   * and the list use the same definition, so a tab never shows a number that
   * the list cannot deliver.
   */
  private queueWhere(queue: string, assigneeId?: string): Prisma.OrderWhereInput {
    switch (queue) {
      case 'todo':
        return {
          orderStatus: { in: ['NEW', 'PENDING', 'QUESTION'] },
          confirmationStatus: { not: 'CONFIRMED' },
        };
      case 'recheck':
        return { customerClassification: { in: ['RPT', 'RECHECK'] } };
      case 'tohandover':
        return { orderStatus: 'CONFIRMED', handoverCompletedAt: null };
      case 'toship':
        return { orderStatus: 'CONFIRMED', handoverCompletedAt: { not: null } };
      case 'shipping':
        return { orderStatus: 'SHIPPING' };
      case 'exception':
        // A box that failed delivery (or is coming back) is an exception until
        // it is actually signed; unresolved risk flags stay on the same queue.
        return {
          orderStatus: 'SHIPPING',
          OR: [
            { riskFlags: { some: { resolved: false } } },
            {
              shipments: {
                some: {
                  status: 'SHIPPING',
                  events: {
                    some: {
                      normalizedStatus: { in: ['FAILED_DELIVERY', 'RETURNING'] },
                    },
                  },
                },
              },
            },
          ],
        };
      case 'signed':
        return { orderStatus: 'SIGNED' };
      case 'cods':
        return { orderStatus: 'SIGNED', paymentStatus: { not: 'SETTLED' } };
      case 'cancelled':
        return { orderStatus: { in: ['CANCELLED', 'DENIED'] } };
      case 'mine':
        return assigneeId
          ? {
              verificationAssignments: {
                some: {
                  closedAt: null,
                  assigneeId,
                  items: { some: { status: { in: ['PENDING', 'PROBLEM', 'INVALIDATED'] } } },
                },
              },
            }
          : { orderStatus: { in: [] } };
      default:
        return {};
    }
  }

  async list(
    query: OrderQuery,
    currentUserId?: string,
    includeCost = false,
    scopeAssigneeId?: string,
  ) {
    const base = this.buildListWhere(query, scopeAssigneeId);
    // The tab of the workbench selects a bucket of the queue; it is combined
    // with the filters, never with them.
    const where: Prisma.OrderWhereInput = query.queue
      ? { AND: [base, this.queueWhere(query.queue, currentUserId ?? query.assignedTo)] }
      : base;

    // The indexed clock is draftStartedAt ?? createdAt. Sort in the database,
    // including a deterministic tie-breaker, before applying skip/take.
    // Newest first is the default, so a fresh look at the queue opens on the
    // latest orders; "waiting" is the explicit oldest-first backlog view.
    const direction = query.sort === 'waiting' ? 'asc' as const : 'desc' as const;
    const orderBy: Prisma.OrderOrderByWithRelationInput | Prisma.OrderOrderByWithRelationInput[] =
      query.sort === 'verify'
        ? { verificationAssignments: { _count: 'asc' } }
        : [{ workbenchStartedAt: direction }, { id: direction }];

    const [items, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        include: {
          customer: true,
          // unitPrice is what the table shows as the sold price; shipping
          // stays a cost and never enters the consumer total.
          items: {
            select: {
              id: true,
              productId: true,
              skuCodeSnapshot: true,
              productNameSnapshot: true,
              variantSnapshot: true,
              variantId: true,
              optionSnapshot: true,
              quantity: true,
              lineTotal: true,
              unitPrice: true,
              // The line's photo, resolved exactly like the guest order page:
              // current product media, matched to the ordered option value.
              sku: {
                select: {
                  product: {
                    select: {
                      id: true,
                      slug: true,
                      images: {
                        where: { type: 'IMAGE' as const },
                        orderBy: { sortOrder: 'asc' as const },
                        select: {
                          url: true,
                          variantId: true,
                          optionValueId: true,
                          isScene: true,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          riskFlags: { where: { resolved: false } },
          shippingAddress: true,
          // The advertising number the table shows; null on organic orders.
          // Prefer the real Meta ad ID, falling back to the stable link number.
          attribution: {
            select: {
              adid: true, adId: true, aidSnapshot: true, campaignId: true, adsetId: true,
              fbclid: true, sourceType: true, touchedAt: true,
              placement: true, utmSource: true,
              landingPageId: true,
              firstTouch: true, lastPaidTouch: true,
              attributionModel: true, attributionCapturedAt: true, attributionTouchId: true,
            },
          },
          // The payment method of the order (the first payment row).
          payments: {
            select: { method: true, status: true },
            orderBy: { createdAt: 'asc' },
            take: 1,
          },
          // The newest gateway attempt: an online order's method is the
          // channel the shopper actually paid with (Card / GCash / BPI).
          sunrateAttempts: {
            select: { channel: true, status: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
          verificationAssignments: {
            where: { closedAt: null },
            select: {
              id: true,
              assigneeId: true,
              priority: true,
              nextFollowUpAt: true,
              items: {
                select: {
                  id: true,
                  itemKey: true,
                  titleSnapshot: true,
                  required: true,
                  status: true,
                },
              },
              // The result tags in the list need the last contact outcome and
              // whether an address was corrected, without a second query.
              events: {
                select: { type: true, result: true, channel: true, operatorId: true },
                orderBy: { createdAt: 'desc' },
                take: 20,
              },
            },
          },
        },
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.order.count({ where }),
    ]);

    // Attach assigned-to operator names (users table).
    const assignedIds = [...new Set(items.map((o) => o.assignedToId).filter((id): id is string => Boolean(id)))];
    const operators = assignedIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: assignedIds } }, select: { id: true, name: true } })
      : [];
    const nameById = new Map(operators.map((u) => [u.id, u.name]));

    // Device class per row: the analytics session for shopper orders, the
    // frozen draft for operator conversions (which have no session id).
    const sessionIds = [
      ...new Set(items.map((o) => o.trackingSessionId).filter((id): id is string => Boolean(id))),
    ];
    const convertedIds = items.filter((o) => o.draftConvertedManually).map((o) => o.id);
    const [sessionRows, draftRows] = await Promise.all([
      sessionIds.length
        ? this.prisma.analyticsEvent.findMany({
            where: { sessionId: { in: sessionIds } },
            select: { sessionId: true, deviceType: true },
            distinct: ['sessionId'],
          })
        : Promise.resolve([]),
      convertedIds.length
        ? this.prisma.checkoutDraft.findMany({
            where: { orderId: { in: convertedIds } },
            select: { orderId: true, deviceType: true },
          })
        : Promise.resolve([]),
    ]);
    const deviceBySession = new Map<string, string>();
    for (const row of sessionRows) {
      const value = row.deviceType?.toUpperCase();
      if (value) deviceBySession.set(row.sessionId, value);
    }
    const deviceByOrder = new Map<string, string>();
    for (const row of draftRows) {
      if (row.orderId && row.deviceType) deviceByOrder.set(row.orderId, row.deviceType);
    }

    // The newest carrier scan per order, so the list can show 运输中 / 签收 /
    // 拒签 / 丢件 / 超时 without a per-row request. An order can have several
    // boxes; the latest event across all of them wins.
    const shipmentRows = items.length
      ? await this.prisma.shipment.findMany({
          where: { orderId: { in: items.map((o) => o.id) } },
          select: {
            orderId: true,
            events: {
              orderBy: [{ eventTime: 'desc' as const }, { receivedAt: 'desc' as const }],
              take: 1,
              select: {
                normalizedStatus: true,
                problemType: true,
                externalStatus: true,
                eventTime: true,
              },
            },
          },
        })
      : [];
    const logisticsByOrder = new Map<
      string,
      {
        status: string;
        problemType: string | null;
        externalStatus: string | null;
        eventTime: Date;
      }
    >();
    for (const shipment of shipmentRows) {
      const event = shipment.events[0];
      if (!event) continue;
      const current = logisticsByOrder.get(shipment.orderId);
      if (!current || event.eventTime > current.eventTime) {
        logisticsByOrder.set(shipment.orderId, {
          status: event.normalizedStatus,
          problemType: event.problemType,
          externalStatus: event.externalStatus,
          eventTime: event.eventTime,
        });
      }
    }

    // The storefront page the shopper bought from, as a current slug the
    // admin can link to. Product landing pages are per product, so the line
    // decides whether the page applies to it.
    const landingPageIds = [
      ...new Set(
        items
          .map((o) => o.attribution?.landingPageId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const landingPages = landingPageIds.length
      ? await this.prisma.productLandingPage.findMany({
          where: { id: { in: landingPageIds } },
          select: { id: true, slug: true, productId: true },
        })
      : [];
    const landingPageById = new Map(landingPages.map((page) => [page.id, page]));
    const landingPageOf = (landingPageId: string | null | undefined) => {
      const page = landingPageId ? landingPageById.get(landingPageId) : undefined;
      return page ? { slug: page.slug, productId: page.productId } : null;
    };

    const serviceAreaDictionary = (await this.jtServiceArea?.getDictionary()) ?? null;

    const enriched = items.map((o) => {
      const { attribution, ...rest } = o;
      return {
        ...rest,
        // J&T Cargo destination coverage for this order's address.
        jtServiceArea: classifyJtServiceArea(
          serviceAreaDictionary,
          rest.shippingAddress,
        ),
        deviceType:
          (o.trackingSessionId ? deviceBySession.get(o.trackingSessionId) : undefined) ??
          deviceByOrder.get(o.id) ??
          null,
        adid: attribution?.adId ?? attribution?.adid ?? null,
        adId: attribution?.adId ?? null,
        // Stored at attribution time; older rows fall back to the utm source.
        placement:
          attribution?.placement ??
          placementFromSignals(attribution?.utmSource, null),
        campaignId: attribution?.campaignId ?? null,
        attributionDetail: attribution,
        landingPage: landingPageOf(attribution?.landingPageId),
        // The table shows a photo per line; the nested product rows never leave
        // the admin API, only the flat URL and slug below do.
        items: rest.items.map((item) => {
          const { sku, ...line } = item;
          return {
            ...line,
            thumbnailUrl: guestThumbnail(item),
            productSlug: sku?.product?.slug ?? null,
          };
        }),
        // The payment method (COD / online) the table filters on.
        paymentMethod: rest.payments?.[0]?.method ?? null,
        // For an online order the readable method is the gateway channel.
        paymentChannel: rest.sunrateAttempts?.[0]?.channel ?? null,
        paymentAttemptStatus: rest.sunrateAttempts?.[0]?.status ?? null,
        assignedTo: rest.assignedToId
          ? { id: rest.assignedToId, name: nameById.get(rest.assignedToId) ?? null }
          : null,
        // The verification progress the table shows under the status.
        verification: verificationSummary(rest.verificationAssignments),
        // The latest carrier scan, rendered as a result tag in the list.
        logistics: logisticsByOrder.get(o.id) ?? null,
      };
    });

    const costByOrder = includeCost
      ? await this.costSummariesByOrder(items.map((o) => o.id))
      : null;

    return {
      items: costByOrder
        ? enriched.map((o) => ({
            ...o,
            costSummary: costByOrder.get(o.id) ?? null,
          }))
        : enriched,
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * One batched read for the whole visible page; grouping happens in memory
   * so a page never issues a shipping-cost query per row. The warehouse
   * profile is joined so the summary can label the warehouse without another
   * round trip (`warehouse` falls back to the origin snapshot).
   */
  private async costSummariesByOrder(
    orderIds: string[],
  ): Promise<Map<string, CostSummary | null>> {
    const summaries = new Map<string, CostSummary | null>();
    if (orderIds.length === 0) return summaries;
    for (const orderId of orderIds) summaries.set(orderId, null);

    const rows = await this.prisma.shippingCostEstimate.findMany({
      where: { orderId: { in: orderIds } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: COST_ESTIMATE_QUERY_SELECT,
    });
    const grouped = new Map<string, typeof rows>();
    for (const row of rows) {
      const group = grouped.get(row.orderId);
      if (group) group.push(row);
      else grouped.set(row.orderId, [row]);
    }
    for (const [orderId, group] of grouped) {
      summaries.set(orderId, summarizeOrderCosts(group));
    }
    return summaries;
  }

  /**
   * Whether the recorded handover events cover every ordered unit. The
   * `handover_completed_at` column is a cache of this answer.
   */
  private async handoverCoversEveryLine(
    tx: Pick<Prisma.TransactionClient, 'orderHandoverEvent'>,
    orderId: string,
    lines: { id: string; quantity: number }[],
  ): Promise<boolean> {
    const events = await tx.orderHandoverEvent.findMany({ where: { orderId } });
    const totals = new Map<string, number>();
    for (const event of events) {
      if (event.type !== 'HANDED_OVER') continue;
      for (const item of (event.items as { orderItemId: string; quantity: number }[] | null) ??
        []) {
        totals.set(item.orderItemId, (totals.get(item.orderItemId) ?? 0) + item.quantity);
      }
    }
    return (
      lines.length > 0 && lines.every((line) => (totals.get(line.id) ?? 0) >= line.quantity)
    );
  }

  /**
   * Warehouse shipping action (API_SPEC §22.3, DATABASE §61-63, §69).
   * Ships a subset of the order's lines as one shipment; partial shipments are
   * allowed, so the order may stay SHIPPING while more boxes are created.
   *
   * Gates (CUSTOMER_RISK_SPEC §17 + workbench §6.1): only CONFIRMED/SHIPPING
   * orders with confirmationStatus CONFIRMED ship, and no unresolved
   * RECHECK/POSSIBLE_DUPLICATE flag may remain. Over-shipping a line (beyond
   * quantity minus what earlier shipments already covered) is rejected.
   */
  async ship(orderId: string, input: ShipOrderInput, operatorId: string) {
    // The carrier waybill is created before the shipping transaction, so the
    // payment gate must run before any gateway card/waybill call.
    const paymentCheck = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { paymentStatus: true, payments: { select: { method: true } } },
    });
    if (paymentCheck) assertOnlinePaymentReceived(paymentCheck);
    let waybillMeta: {
      txlogisticid: string;
      sortingcode: string | null;
      sortingNo: string | null;
    } | null = null;
    if (
      input.trackingProvider === 'JT_EXPRESS' &&
      !input.trackingNumber?.trim()
    ) {
      if (!this.jtExpressWaybill) {
        throw new BadRequestException(
          'J&T Express automatic waybill creation is not configured',
        );
      }
      const waybill = await this.jtExpressWaybill.createForOrder(
        orderId,
        input.items,
      );
      waybillMeta = {
        txlogisticid: waybill.txlogisticid,
        sortingcode: waybill.sortingcode,
        sortingNo: waybill.sortingNo,
      };
      input = {
        ...input,
        trackingNumber: waybill.mailno,
        carrier: input.carrier.trim() || 'J&T Express',
      };
    } else if (
      input.trackingProvider === 'JT_CARGO' &&
      !input.trackingNumber?.trim()
    ) {
      if (!this.jtCargoWaybill) {
        throw new BadRequestException(
          'J&T Cargo automatic waybill creation is not configured',
        );
      }
      const waybill = await this.jtCargoWaybill.createForOrder(
        orderId,
        input.items,
      );
      waybillMeta = {
        txlogisticid: waybill.txlogisticid,
        sortingcode: waybill.sortingcode,
        sortingNo: waybill.sortingNo,
      };
      input = {
        ...input,
        trackingNumber: waybill.mailno,
        carrier: input.carrier.trim() || 'J&T Cargo',
      };
    }
    return this.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        shipments: { include: { items: true } },
        riskFlags: true,
        payments: { select: { method: true } },
      },
    });
    if (!order) throw new NotFoundException('Order not found');

    const legal = new Set<OrderStatus>(['CONFIRMED', 'SHIPPING']);
    if (!legal.has(order.orderStatus)) {
      throw new BadRequestException(
        `Only confirmed orders can be shipped (current: ${order.orderStatus})`,
      );
    }
    if (order.confirmationStatus !== 'CONFIRMED') {
      throw new BadRequestException(
        'Order must be confirmation-confirmed before shipping',
      );
    }
    assertOnlinePaymentReceived(order);
    if (order.orderStatus === 'CONFIRMED' && !order.handoverCompletedAt) {
      // The flag is derived from the append-only handover events, so it can
      // lag behind rows recorded before it existed. The events decide.
      const covered = await this.handoverCoversEveryLine(tx, order.id, order.items);
      if (!covered) {
        throw new BadRequestException(
          'Handover is not complete: every order line must be handed over to the warehouse before shipping',
        );
      }
      await tx.order.update({
        where: { id: order.id },
        data: { handoverCompletedAt: new Date() },
      });
    }
    const blocking = order.riskFlags.filter(
      (f) =>
        !f.resolved &&
        (f.flagType === 'CUSTOMER_RECHECK' || f.flagType === 'POSSIBLE_DUPLICATE'),
    );
    if (blocking.length > 0) {
      throw new BadRequestException(
        `Unresolved risk flag${blocking.length > 1 ? 's' : ''} block shipping: ${blocking
          .map((f) => f.flagType)
          .join(', ')}`,
      );
    }

    await this.validateStoredBundleLines(tx, order.items);
    // Per-line: shippedLine must fit within the line quantity minus what
    // previous shipments already boxed (multiple packages per order, §61).
    const shippedByLine = new Map<string, number>();
    for (const shipment of order.shipments) {
      for (const item of shipment.items) {
        shippedByLine.set(item.orderItemId, (shippedByLine.get(item.orderItemId) ?? 0) + item.quantity);
      }
    }
    const lineById = new Map(order.items.map((i) => [i.id, i]));
    if (order.items.some(line => line.bundleSnapshot != null) && new Set(input.items.map(item => item.orderItemId)).size !== input.items.length) {
      throw new BadRequestException('Duplicate shipment order item IDs are not allowed');
    }
    for (const item of input.items) {
      const line = lineById.get(item.orderItemId);
      if (!line) {
        throw new BadRequestException(`Order line ${item.orderItemId} does not belong to this order`);
      }
      const already = shippedByLine.get(line.id) ?? 0;
      const remaining = line.quantity - already;
      if (item.quantity > remaining) {
        throw new BadRequestException(
          `Cannot ship ${item.quantity} of ${line.skuCodeSnapshot}: only ${remaining} remains`,
        );
      }
    }

    // Aggregate the reservation consumption per SKU. A Bundle line consumes
    // the physical components its snapshot froze, never the virtual SKU.
    const bySku = new Map<string, number>();
    for (const item of input.items) {
      const line = lineById.get(item.orderItemId)!;
      for (const requirement of this.lineRequirements(line.skuId, line.bundleSnapshot, item.quantity)) {
        bySku.set(requirement.skuId, (bySku.get(requirement.skuId) ?? 0) + requirement.quantity);
      }
    }

    const warehouse = await this.inventory.defaultWarehouse(tx);
      const shipment = await tx.shipment.create({
        data: {
          orderId,
          warehouseId: warehouse.id,
          carrier: input.carrier,
          trackingNumber: input.trackingNumber ?? null,
          trackingProvider: input.trackingProvider ?? null,
          carrierOrderNumber: waybillMeta?.txlogisticid ?? null,
          sortingCode: waybillMeta?.sortingcode ?? null,
          sortingNo: waybillMeta?.sortingNo ?? null,
          shippedAt: new Date(),
          createdBy: operatorId,
          items: {
            create: input.items.map((item) => ({
              orderItemId: item.orderItemId,
              quantity: item.quantity,
            })),
          },
        },
      });

      const physicalRequirements = order.items.some(line => line.bundleSnapshot != null)
        ? new Map([...bySku].sort(([left], [right]) => left.localeCompare(right)))
        : bySku;
      await this.inventory.consumeForOrder(tx, orderId, physicalRequirements);

      // First shipment of a confirmed order flips it to SHIPPING; later
      // partial shipments leave it as is (§69 until every box is signed).
      let orderStatus = order.orderStatus;
      if (orderStatus !== 'SHIPPING') {
        orderStatus = 'SHIPPING';
        await tx.order.update({
          where: { id: orderId },
          data: { orderStatus },
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId,
            statusDomain: 'ORDER_STATUS',
            oldStatus: order.orderStatus,
            newStatus: 'SHIPPING',
            source: 'ADMIN',
            operatorId,
            comment: `Shipped via ${input.carrier}${input.trackingNumber ? ` · ${input.trackingNumber}` : ''}`,
          },
        });
      }

      await tx.orderNote.create({
        data: {
          orderId,
          userId: operatorId,
          noteType: 'WAREHOUSE',
          content: `Shipped via ${input.carrier}${input.trackingNumber ? ` · tracking ${input.trackingNumber}` : ''} (${input.items.reduce((s, i) => s + i.quantity, 0)} item(s))`,
        },
      });

      // The fulfillment cost snapshot is frozen inside this transaction; the
      // worker quotes it later. No external call happens here.
      await this.jtCost?.enqueueFulfillment(tx, shipment.id);

      return { shipmentId: shipment.id, orderStatus, confirmationStatus: order.confirmationStatus };
    });
  }

  /** §69 sign a shipment: every box signed moves the order to SIGNED. */
  async sign(orderId: string, shipmentId: string, operatorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      return signShipmentWithin(tx, orderId, shipmentId, { source: 'ADMIN', operatorId });
    });
  }

  /**
   * Records what the carrier actually charged for one parcel (or clears it).
   * The operator's calibration input against the cost estimates; the change
   * is audited as a warehouse note.
   */
  async setShipmentCost(
    orderId: string,
    shipmentId: string,
    cost: string | null,
    operatorId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const shipment = await tx.shipment.findUnique({
        where: { id: shipmentId },
        select: { id: true, orderId: true },
      });
      if (!shipment || shipment.orderId !== orderId) {
        throw new NotFoundException('Shipment not found');
      }
      const updated = await tx.shipment.update({
        where: { id: shipmentId },
        data: { shippingCost: cost === null ? null : new Prisma.Decimal(cost) },
      });
      await tx.orderNote.create({
        data: {
          orderId,
          userId: operatorId,
          noteType: 'WAREHOUSE',
          content:
            cost === null
              ? 'Cleared the actual shipping cost'
              : `Recorded the actual shipping cost ₱${cost}`,
        },
      });
      return updated;
    });
  }

  async get(orderId: string, includeCost = false) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: ORDER_DETAIL_INCLUDE,
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    // Resolve operator display names for history/notes/risk-logs.
    const operatorIds = new Set<string>();
    for (const h of order.statusHistory) if (h.operatorId) operatorIds.add(h.operatorId);
    for (const n of order.notes) if (n.userId) operatorIds.add(n.userId);
    for (const r of order.customer.riskLogs) if (r.operatorId) operatorIds.add(r.operatorId);
    for (const n of order.customer.notes) if (n.operatorId) operatorIds.add(n.operatorId);
    if (order.assignedToId) operatorIds.add(order.assignedToId);
    if (order.assignedBy) operatorIds.add(order.assignedBy);

    const operators = operatorIds.size
      ? await this.prisma.user.findMany({
          where: { id: { in: [...operatorIds] } },
          select: { id: true, name: true },
        })
      : [];
    const nameById = new Map(operators.map((u) => [u.id, u.name]));

    const assignee = order.assignedToId
      ? { id: order.assignedToId, name: nameById.get(order.assignedToId) ?? null }
      : null;
    const assigner = order.assignedBy
      ? { id: order.assignedBy, name: nameById.get(order.assignedBy) ?? null }
      : null;

    // Storefront links: the product slug of each line and the landing page
    // the order was placed on, so the admin can open the shopper's page.
    const items = order.items ?? [];
    const productIds = [
      ...new Set(
        items
          .map((item) => item.productId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const [products, landingPage] = await Promise.all([
      productIds.length
        ? this.prisma.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, slug: true },
          })
        : [],
      order.attribution?.landingPageId
        ? this.prisma.productLandingPage.findUnique({
            where: { id: order.attribution.landingPageId },
            select: { slug: true, productId: true },
          })
        : null,
    ]);
    const productSlugById = new Map(products.map((product) => [product.id, product.slug]));

    const costEstimates = includeCost
      ? await this.prisma.shippingCostEstimate.findMany({
          where: { orderId },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: COST_ESTIMATE_DETAIL_SELECT,
        })
      : null;

    const serviceAreaDictionary = (await this.jtServiceArea?.getDictionary()) ?? null;

    const result = {
      ...order,
      jtServiceArea: classifyJtServiceArea(serviceAreaDictionary, order.shippingAddress),
      items: items.map((item) => ({
        ...item,
        productSlug: item.productId
          ? (productSlugById.get(item.productId) ?? null)
          : null,
      })),
      landingPage: landingPage
        ? { slug: landingPage.slug, productId: landingPage.productId }
        : null,
      adid: order.attribution?.adid ?? null,
      assignedTo: assignee,
      assignedBy: assigner,
      // The same verification progress the list shows.
      verification: verificationSummary(order.verificationAssignments),
      statusHistory: order.statusHistory.map((h) => ({
        ...h,
        operatorName: h.operatorId ? (nameById.get(h.operatorId) ?? null) : null,
      })),
      notes: order.notes.map((n) => ({ ...n, operatorName: n.userId ? (nameById.get(n.userId) ?? null) : null })),
      customer: {
        ...order.customer,
        notes: order.customer.notes.map((n) => ({
          ...n,
          operatorName: n.operatorId ? (nameById.get(n.operatorId) ?? null) : null,
        })),
        riskLogs: order.customer.riskLogs.map((r) => ({
          ...r,
          operatorName: r.operatorId ? (nameById.get(r.operatorId) ?? null) : null,
        })),
      },
    };

    if (!costEstimates) return result;

    return {
      ...result,
      // The queue/routing helpers only label the summary; the returned rows
      // keep the display fields the drawer renders plus the routing evidence.
      costEstimates: costEstimates.map(
        ({
          orderId: _orderId,
          shipmentId: _shipmentId,
          warehouseProfile: _profile,
          responseSnapshot,
          ...estimate
        }) => ({
          ...estimate,
          ...routingEvidenceFromResponse(responseSnapshot),
        }),
      ),
      costSummary:
        costEstimates.length > 0 ? summarizeOrderCosts(costEstimates) : null,
    };
  }

  /**
   * Guest order lookup (spec §3.1): exact order-number + phone match.
   * Every failure (missing order, unparseable phone, non-matching phone)
   * resolves to the SAME 404 so the response cannot reveal order existence.
   */
  /**
   * Guest order lookup. The shopper may give EITHER the order number OR the
   * mobile number — one of them is enough:
   *
   * - both → the strict, verified path (the phone must match the order).
   * - mobile number only → the phone IS the identity proof: the most recent
   *   order for that number comes back, with the other orders on the same
   *   number listed beside it so the shopper can pick one.
   * - order number only → a 6-digit sequential number is guessable, so the
   *   personal fields (name, phone, delivery address) stay hidden until the
   *   shopper also proves the mobile number.
   *
   * Every failure path resolves to one uniform 404 so the response can never
   * reveal whether an order exists.
   */
  /**
   * Guest order lookup. The shopper may give EITHER the order number OR the
   * mobile number — one of them is enough:
   *
   * - mobile number only → the phone IS the identity proof: every order on
   *   that number comes back (latest first) so the shopper can open any of
   *   them without searching again.
   * - order number (+ phone) → the matching order. Without the phone the
   *   personal fields (name, phone, delivery address) are withheld: a
   *   6-digit sequential number is guessable, so it must not hand them out.
   *
   * Every failure path resolves to one uniform 404 so the response can never
   * reveal whether an order exists.
   */
  /**
   * Minimal, non-PII facts the success page may show once the receipt
   * capability proves the caller placed this order. A cancelled order is
   * treated as invalid so the page never celebrates a dead order.
   */
  async receiptStatus(orderNumber: string): Promise<{ ok: true; placedAt: string } | null> {
    const order = await this.prisma.order.findUnique({
      where: { orderNumber: orderNumber.trim().toUpperCase() },
      select: { orderStatus: true, createdAt: true },
    });
    if (!order || order.orderStatus === 'CANCELLED') return null;
    return { ok: true, placedAt: order.createdAt.toISOString() };
  }

  /**
   * F04: read-only recovery for a checkout attempt whose response never
   * reached the browser. The client holds the idempotency key, so possession
   * of that key is the capability; the response is limited to what the
   * success page and Purchase event need (number, state, total, items), never
   * customer or payment data. A missing or cancelled order reads as null so
   * the caller keeps polling and, at worst, asks the shopper to retry the same
   * attempt with the same key.
   */
  async attemptStatus(idempotencyKey: string) {
    const order = await this.prisma.order.findUnique({
      where: { idempotencyKey },
      select: {
        orderNumber: true,
        orderStatus: true,
        grandTotal: true,
        createdAt: true,
        items: { select: { skuId: true, quantity: true } },
        payments: { select: { method: true }, orderBy: { createdAt: 'desc' }, take: 1 },
        sunrateAttempts: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, channel: true, env: true, lastResult: true },
        },
      },
    });
    if (!order || order.orderStatus === 'CANCELLED') return null;
    // An online order recovered after a lost response still has to be paid:
    // the client must not treat it like a cash order. When the gateway
    // session was already opened, hand the same handle back so the shopper
    // can pay; otherwise the capability cookie sends them to the payment page.
    const online = (order.payments ?? []).some((payment) => payment.method !== 'COD');
    const attempt = order.sunrateAttempts?.[0];
    let payment:
      | { attemptId: string; channel: string; env: string; payUrl?: string; paySession?: string }
      | undefined;
    if (online && attempt) {
      const stored = (attempt.lastResult ?? null) as unknown;
      const session =
        stored && typeof stored === 'object' && !Array.isArray(stored)
          ? (stored as { session?: unknown }).session
          : null;
      const record =
        session && typeof session === 'object' && !Array.isArray(session)
          ? (session as Record<string, unknown>)
          : null;
      const payUrl =
        typeof record?.payUrl === 'string' && record.payUrl.length > 0 ? record.payUrl : undefined;
      const paySession =
        typeof record?.paySession === 'string' && record.paySession.length > 0
          ? record.paySession
          : undefined;
      payment = {
        attemptId: attempt.id,
        channel: attempt.channel,
        env: attempt.env,
        ...(paySession ? { paySession } : {}),
        ...(payUrl ? { payUrl } : {}),
      };
    }
    return {
      orderNumber: order.orderNumber,
      orderStatus: order.orderStatus,
      grandTotal: Number(order.grandTotal),
      placedAt: order.createdAt.toISOString(),
      items: order.items,
      ...(online ? { requiresPayment: true } : {}),
      ...(payment ? { payment } : {}),
    };
  }

  async lookup(orderNumber?: string | null, phone?: string | null) {
    const notFound = () =>
      new NotFoundException(
        'Order not found. Check your order number or mobile number.',
      );

    const wantedOrder = orderNumber?.trim() || null;
    const wantedPhone = phone?.trim() || null;
    if (!wantedOrder && !wantedPhone) throw notFound();

    if (wantedOrder) {
      const order = await this.prisma.order.findUnique({
        where: { orderNumber: wantedOrder },
        include: GUEST_ORDER_INCLUDE,
      });
      if (!order) throw notFound();

      if (!wantedPhone) {
        // Order number alone: personal fields withheld.
        return {
          matchedBy: 'orderNumber' as const,
          personalDetailsIncluded: false,
          orders: [
            {
              ...this.guestOrder(order, false),
              customer: {
                id: order.customer.id,
                name: null,
                normalizedPhone: null,
                email: null,
              },
              shippingAddress: null,
            },
          ],
        };
      }

      // Both given: the phone has to match this very order.
      if (!this.guestPhoneMatches(order, wantedPhone)) throw notFound();
      return {
        matchedBy: 'orderNumber' as const,
        personalDetailsIncluded: true,
        orders: [this.guestOrder(order, true)],
      };
    }

    // Mobile number only: the phone is the identity proof.
    if (!wantedPhone) throw notFound();
    const normalized = this.normalizeGuestPhone(wantedPhone);
    if (!normalized) throw notFound();
    const candidates = await this.prisma.order.findMany({
      where: this.guestPhoneFilter(normalized),
      include: GUEST_ORDER_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    const orders = candidates
      .filter((order) => this.guestPhoneMatches(order, wantedPhone))
      .slice(0, 5);
    if (orders.length === 0) throw notFound();
    return {
      matchedBy: 'phone' as const,
      personalDetailsIncluded: true,
      orders: orders.map((order) => this.guestOrder(order, true)),
    };
  }

  /**
   * The guest view of one order: every line carries the photo the shopper
   * bought, and the product rows behind them are dropped from the response.
   */
  private guestOrder<T extends {
    shipments?: Array<{
      carrier: string;
      trackingNumber: string | null;
      shippedAt: Date | string;
      signedAt: Date | string | null;
      events?: Array<GuestJtEvent & { normalizedStatus: string }>;
    }>;
    items: Array<{
      optionSnapshot: unknown;
      variantId: string | null;
      sku: {
        product: {
          slug: string;
          status: string;
          images: Array<{
            url: string;
            variantId: string | null;
            optionValueId: string | null;
            isScene: boolean;
          }>;
        } | null;
      } | null;
    }>;
  }>(order: T, personalDetailsIncluded: boolean) {
    const { shipments, ...rest } = order as T & {
      shipments?: Array<{
        carrier: string;
        trackingNumber: string | null;
        shippedAt: Date | string;
        signedAt: Date | string | null;
        events?: Array<GuestJtEvent & { normalizedStatus: string }>;
      }>;
    };
    const iso = (value: Date | string) => new Date(value).toISOString();
    // Only the carrier-facing fields reach the shopper; the row's internal ids
    // (warehouse, operator, cost) stay inside the admin.
    const shipment = shipments?.[0]
      ? {
          carrier: shipments[0].carrier,
          trackingNumber: shipments[0].trackingNumber,
          shippedAt: iso(shipments[0].shippedAt),
          signedAt: shipments[0].signedAt ? iso(shipments[0].signedAt) : null,
          // J&T UNKNOWN scans are informational, not business-status updates.
          tracking: (shipments[0].events ?? [])
            .filter(
              (event) =>
                event.source !== 'JT_CARGO' && event.source !== 'JT_EXPRESS',
            )
            .map((event) => ({
              status: event.normalizedStatus,
              at: iso(event.eventTime),
            })),
          jtTracking: guestJtTracking(
            (shipments[0].events ?? []).filter(
              (event) =>
                event.source === 'JT_CARGO' || event.source === 'JT_EXPRESS',
            ),
            {
              signedAt: shipments[0].signedAt,
              // The courier's phone is a personal detail: an unverified
              // (order-number-only) lookup keeps the scans but loses the
              // contact, exactly like the name and address above.
              includeCourierPhone: personalDetailsIncluded,
            },
          ),
        }
      : null;
    return {
      ...rest,
      shipment,
      items: order.items.map((item) => {
        // The nested product rows never reach the guest - only the flat
        // fields below do.
        const { sku: _sku, ...rest } = item;
        return {
          ...rest,
          thumbnailUrl: guestThumbnail(item),
          // The product page of that line, but only while the product is on
          // sale - a line whose product left the catalog has no page to go to.
          productSlug:
            item.sku?.product?.status === 'ACTIVE'
              ? (item.sku.product.slug ?? null)
              : null,
        };
      }),
    };
  }

  /** The shared util returns null for unparseable input; never a 400 here. */
  private normalizeGuestPhone(phone: string): string | null {
    try {
      return normalizePhilippinePhone(phone);
    } catch {
      return null;
    }
  }

  /** True when this phone is the order's customer phone or address phone. */
  private guestPhoneMatches(
    order: {
      customer: { normalizedPhone: string | null } | null;
      shippingAddress: { phone: string | null } | null;
    },
    phone: string,
  ): boolean {
    const queryPhone = this.normalizeGuestPhone(phone);
    if (!queryPhone) return false;
    const customerPhone = order.customer?.normalizedPhone ?? null;
    const snapshotPhone = order.shippingAddress?.phone
      ? this.normalizeGuestPhone(order.shippingAddress.phone)
      : null;
    return queryPhone === customerPhone || queryPhone === snapshotPhone;
  }

  /**
   * Orders whose customer record carries this number, plus the raw address
   * phone forms as a fallback for orders whose customer record was updated
   * after checkout. The caller re-checks every row by normalized number.
   */
  private guestPhoneFilter(normalized: string) {
    const digits = normalized.replace(/^\+63/, '');
    const forms = [normalized, `63${digits}`, `0${digits}`, digits];
    return {
      OR: [
        { customer: { is: { normalizedPhone: normalized } } },
        { shippingAddress: { is: { phone: { in: forms } } } },
      ],
    };
  }

  private async validateStoredBundleLines(
    tx: Prisma.TransactionClient,
    lines: readonly { skuId: string; quantity: number; bundleSnapshot?: unknown }[],
  ): Promise<void> {
    if (lines.length === 0) return;
    const snapshots = lines.map(line => readBundleSnapshot(line.bundleSnapshot));
    const skuIds = [...new Set([
      ...lines.map(line => line.skuId),
      ...snapshots.flatMap(snapshot => snapshot?.components.map(component => component.componentSkuId) ?? []),
    ])];
    const virtualSkus = await tx.sku.findMany({
      where: { id: { in: skuIds }, isBundle: true },
      select: { id: true, isBundle: true },
    });
    const virtualIds = new Set(virtualSkus.filter(sku => sku.isBundle).map(sku => sku.id));
    if (lines.some((line, index) => {
      const snapshot = snapshots[index];
      if (!snapshot) return line.bundleSnapshot != null || virtualIds.has(line.skuId);
      return !virtualIds.has(line.skuId) || snapshot.bundleSkuId !== line.skuId || snapshot.components.some(component =>
        virtualIds.has(component.componentSkuId) || component.totalQuantity !== component.quantity * line.quantity,
      );
    })) {
      throw new BadRequestException('This Bundle line snapshot is unreadable; restore its recorded definition before continuing.');
    }
  }

  /**
   * Freezes the current definition for a new Bundle line, refusing a Bundle
   * that is not sellable. Ordinary SKUs snapshot as null.
   */
  private currentBundleSnapshot(
    sku: SkuWithBundleComponents,
    quantity: number,
  ): OrderBundleSnapshotV1 | null {
    if (!sku.isBundle) return null;
    const reason = validateBundleDefinition(
      sku.bundleComponents.map((component) => ({
        componentSkuId: component.componentSkuId,
        quantity: component.quantity,
        status: component.componentSku.status,
        productStatus: component.componentSku.variant.product.status,
        isBundle: component.componentSku.isBundle,
      })),
    );
    if (reason !== null) {
      throw new BadRequestException({ statusCode: 400, code: 'SKU_UNAVAILABLE', message: `Bundle ${sku.skuCode} is not available for purchase` });
    }
    return buildBundleSnapshot({
      skuId: sku.id,
      skuCode: sku.skuCode,
      quantity,
      components: sku.bundleComponents,
    });
  }

  /**
   * Physical demand of one stored line. Bundle lines follow their frozen
   * snapshot, never the current definition, so a later redefinition cannot
   * change what an existing order owes. An unreadable snapshot refuses the
   * operation instead of silently demanding nothing.
   */
  private lineRequirements(
    skuId: string,
    bundleSnapshot: unknown,
    quantity: number,
  ): BundleRequirement[] {
    if (bundleSnapshot == null) return [{ skuId, quantity }];
    const snapshot = readBundleSnapshot(bundleSnapshot);
    if (snapshot === null) {
      throw new BadRequestException(
        'This Bundle line snapshot is unreadable; restore its recorded definition before continuing.',
      );
    }
    return requirementsFromBundleSnapshot(snapshot, quantity);
  }

  private async reserveRequirementsWithin(
    tx: Prisma.TransactionClient,
    requirements: readonly BundleRequirement[],
    conditional: boolean,
    warehouseId: string,
    orderId: string,
  ): Promise<void> {
    for (const requirement of requirements) {
      if (conditional) {
        await this.inventory.reserveConditionalWithin(
          tx,
          requirement.skuId,
          warehouseId,
          requirement.quantity,
          orderId,
        );
      } else {
        await this.inventory.reserveWithin(
          tx,
          requirement.skuId,
          warehouseId,
          requirement.quantity,
          orderId,
        );
      }
    }
  }

  private async releasePromoSlot(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<boolean> {
    const changed = await tx.$executeRaw`
      UPDATE promo_code_redemptions SET released_at = now()
      WHERE order_id = ${orderId}::uuid AND released_at IS NULL
    `;
    return changed > 0;
  }

  private normalizePhone(phone: string): string {
    const normalized = normalizePhilippinePhone(phone);
    if (!normalized) {
      throw new BadRequestException(`Invalid Philippine phone number: "${phone}"`);
    }
    return normalized;
  }

  private async nextOrderNumber(tx: Prisma.TransactionClient): Promise<string> {
    const rows = await tx.$queryRaw<{ nextval: bigint }[]>`
      SELECT nextval('order_number_seq') AS nextval
    `;
    return `PH${rows[0].nextval}`;
  }
}
