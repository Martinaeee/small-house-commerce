import { z } from 'zod';
import { OrderStatus, PaymentStatus, SourceType } from '../../../generated/prisma/client.js';

export const checkoutSchema = z.object({
  customer: z.object({
    name: z.string().min(1).max(120),
    // Loose on purpose: normalized to E.164 in the service.
    phone: z.string().min(7).max(24),
    province: z.string().min(1).max(120),
    city: z.string().min(1).max(120),
    barangay: z.string().max(120).nullable().optional(),
    postalCode: z.string().max(20).nullable().optional(),
    streetAddress: z.string().min(1).max(255),
    landmark: z.string().max(255).nullable().optional(),
  }),
  items: z
    .array(
      z.object({
        skuId: z.string().uuid(),
        quantity: z.number().int().min(1).max(99),
      }),
    )
    .min(1),
  marketingCredential: z.string().max(8192).nullable().optional(),
  // Server-read first-touch cookie; browser JS never sees it.
  marketingFirstCredential: z.string().max(8192).nullable().optional(),
  // The browser tab that placed the order. It links the order to the
  // first-party events, so the dashboard's conversion rate divides ordering
  // sessions by all sessions. Never a customer identity.
  trackingSessionId: z.string().min(8).max(100).nullable().optional(),
  // Client-generated retry key. Optional so admin/manual order entry and
  // older clients keep working unchanged.
  idempotencyKey: z
    .string()
    .trim()
    .min(16)
    .max(120)
    .regex(/^[A-Za-z0-9_-]+$/)
    .nullable()
    .optional(),
  // Meta browser cookies and the shopper's ads-cookie choice at checkout.
  // Only forwarded to Meta when metaConsent is true.
  fbp: z
    .string()
    .max(200)
    .regex(/^fb\.\d+\.\d+\.[\w.-]+$/)
    .nullable()
    .optional(),
  fbc: z
    .string()
    .max(300)
    .regex(/^fb\.\d+\.\d+\.[\w.-]+$/)
    .nullable()
    .optional(),
  metaConsent: z.boolean().optional().default(false),
  attribution: z.object({
    sourceType: z.nativeEnum(SourceType).default('ORGANIC'),
    aid: z.string().max(64).nullable().optional(),
    optimizerId: z.string().uuid().nullable().optional(),
    facebookPostId: z.string().max(64).nullable().optional(),
    campaignId: z.string().max(64).nullable().optional(),
    adsetId: z.string().max(64).nullable().optional(),
    adId: z.string().max(64).nullable().optional(),
    landingPageId: z.string().uuid().nullable().optional(),
    /** The raw click id, replayed from a checkout draft on conversion. */
    fbclid: z.string().max(512).nullable().optional(),
    /** Which Meta surface the click came from, when it is known up front. */
    placement: z
      .enum(['FACEBOOK', 'INSTAGRAM', 'MESSENGER', 'AUDIENCE_NETWORK'])
      .nullable()
      .optional(),
    utmSource: z.string().max(120).nullable().optional(),
    utmMedium: z.string().max(120).nullable().optional(),
    utmCampaign: z.string().max(120).nullable().optional(),
  }),
  customerNote: z
    .string()
    .trim()
    .refine((value) => value.length <= 200, {
      message: 'Order notes are limited to 200 characters.',
    })
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
  preferredDeliveryDate: z
    .string()
    .date()
    .refine((d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0, {
      message: 'Delivery is not available on Sundays.',
    })
    .refine((d) => {
      // Manila 日历日（规范时刻 = UTC 零点）：d ∈ [Manila今天+3, Manila今天+30]（自然日界；
      // 前端可选集为工作日并跳过周日，合法选择必然满足）
      const date = new Date(`${d}T00:00:00Z`);
      // Manila「今天」须按 Asia/Manila 墙钟取（服务器可能跑 UTC）——用
      // Intl.DateTimeFormat(timeZone "Asia/Manila") 取 y/m/d（与 deliveryWindow.ts 同族惯用法）
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
      }).formatToParts(new Date());
      const v = (t: Intl.DateTimeFormatPartTypes) =>
        Number(parts.find((p) => p.type === t)?.value ?? '0');
      const today = new Date(Date.UTC(v('year'), v('month') - 1, v('day')));
      const min = new Date(today);
      min.setUTCDate(min.getUTCDate() + 3);
      const max = new Date(today);
      max.setUTCDate(max.getUTCDate() + 30);
      const dNum = (x: Date) =>
        x.getUTCFullYear() * 10000 + (x.getUTCMonth() + 1) * 100 + x.getUTCDate();
      return dNum(date) >= dNum(min) && dNum(date) <= dNum(max);
    }, { message: 'Preferred delivery date must be within the next 30 days.' })
    .nullable()
    .optional(),
  // Only the code crosses the client boundary; the server computes the amount.
  promoCode: z
    .string()
    .trim()
    .max(32)
    .transform((value) => (value === '' ? null : value.toUpperCase()))
    .nullable()
    .default(null),
  // Optional capability token from the checkout autosave layer. It links the
  // order to its draft; it never changes what was bought and is excluded from
  // the idempotency fingerprint.
  checkoutDraftToken: z.string().min(20).max(200).nullable().optional(),
  // Payment choice at checkout (design 2026-11-20): COD stays the default so
  // every existing client keeps its meaning. It IS part of the fingerprint
  // when non-COD, so the same idempotency key can never switch payment paths.
  paymentMethod: z.enum(['COD', 'CARD', 'GCASH', 'BPI']).default('COD'),
});

export const orderQuerySchema = z.object({
  // Single status or comma-separated set (workbench tab buckets like
  // "NEW,PENDING,QUESTION"). Invalid entries are rejected wholesale.
  status: z
    .string()
    .transform((s) => s.split(',').map((v) => v.trim()))
    .pipe(z.array(z.nativeEnum(OrderStatus)).min(1).max(10))
    .optional(),
  // Payment status set, same comma convention as `status`. The dashboard's
  // "failed payments" backlog links here with paymentStatus=FAILED so the list
  // filters by exactly what the card counted.
  paymentStatus: z
    .string()
    .transform((s) => s.split(',').map((v) => v.trim()))
    .pipe(z.array(z.nativeEnum(PaymentStatus)).min(1).max(9))
    .optional(),
  classification: z.enum(['NEW', 'AGAIN', 'RPT', 'RECHECK']).optional(),
  confirmation: z.enum(['UNCONFIRMED', 'NEEDS_REVIEW', 'CONFIRMED', 'REJECTED']).optional(),
  assignedTo: z.string().uuid().optional(),
  risk: z.enum(['POSSIBLE_DUPLICATE', 'CUSTOMER_RECHECK', 'CUSTOMER_BLOCKED']).optional(),
  search: z.string().max(255).optional(),
  // Full phone: exact canonical customer history. Partial phone: fuzzy filter.
  phone: z.string().max(32).optional(),
  // Attribution filters: optimizer AID (the stable operator code), the real
  // Meta ad ID or the stable advertising number, and the Meta campaign ID.
  aid: z.string().trim().max(64).optional(),
  adId: z.string().trim().max(64).optional(),
  campaignId: z.string().trim().max(64).optional(),
  optimizerId: z.string().uuid().optional(),
  // Product: a SKU code or part of the product name.
  sku: z.string().max(64).optional(),
  // The priority of the open verification assignment.
  priority: z.enum(['NORMAL', 'HIGH', 'URGENT']).optional(),
  // The state of the open verification assignment.
  verification: z.enum(['none', 'pending', 'problem', 'done', 'open']).optional(),
  // The owner of the open verification assignment (admins filter by handler).
  verifyAssigneeId: z.string().uuid().optional(),
  // The next follow-up of the open verification assignment.
  followUp: z.enum(['overdue', 'today', 'week']).optional(),
  // Work-queue ordering.
  sort: z.enum(['waiting', 'newest', 'verify']).optional(),
  // Payment method of the order (COD / online gateway).
  payment: z.enum(['COD', 'AIRWALLEX', 'SUNRATE']).optional(),
  // City or province of the shipping snapshot.
  region: z.string().trim().max(64).optional(),
  // The work queue the tab bar selects.
  queue: z
    .enum([
      'all',
      'todo',
      'recheck',
      'tohandover',
      'toship',
      'shipping',
      'exception',
      'signed',
      'cods',
      'cancelled',
      'mine',
    ])
    .optional(),
  dateFrom: z.string().date().optional(),
  dateTo: z.string().date().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/**
 * Guest lookup: the shopper may give the order number OR the mobile number.
 * At least one has to be present — which one decides what the backend
 * returns (see OrdersService.lookup).
 */
export const lookupSchema = z
  .object({
    orderNumber: z.string().regex(/^PH\d+$/).optional(),
    phone: z.string().min(1).max(32).optional(),
  })
  .refine((value) => Boolean(value.orderNumber || value.phone), {
    message: 'Enter an order number or a mobile number.',
  });

export type CheckoutInput = z.infer<typeof checkoutSchema>;
export type OrderQuery = z.infer<typeof orderQuerySchema>;
export type LookupInput = z.infer<typeof lookupSchema>;

/**
 * F04 result recovery: the shopper's browser presents the same key it used
 * for the checkout request (body, never the URL) and asks whether that
 * attempt already produced an order. Same charset/length contract as the
 * checkout idempotency key.
 */
export const attemptStatusSchema = z.object({
  idempotencyKey: z
    .string()
    .trim()
    .min(16)
    .max(120)
    .regex(/^[A-Za-z0-9_-]+$/),
});
export type AttemptStatusInput = z.infer<typeof attemptStatusSchema>;

// --- Order workbench DTOs (2026-09-18 spec) ---

export const assignOrderSchema = z.object({
  assignedToId: z.string().uuid(),
});
export type AssignOrderInput = z.infer<typeof assignOrderSchema>;

export const CANCEL_REASON_CODES = [
  'CUSTOMER_NOT_NEEDED',
  'UNREACHABLE',
  'WRONG_NUMBER',
  'DUPLICATE',
  'PRICE_SHIPPING',
  'BOUGHT_ELSEWHERE',
  'OTHER',
] as const;
export const cancelReasonSchema = z.enum(CANCEL_REASON_CODES);
export type CancelReasonCode = z.infer<typeof cancelReasonSchema>;

export const cancelOrderSchema = z
  .object({
    reasonCode: cancelReasonSchema,
    note: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((value) => value.reasonCode !== 'OTHER' || Boolean(value.note?.trim()), {
    message: 'A cancellation for "Other" needs a note',
    path: ['note'],
  });
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;

export const COD_PAYMENT_STATUSES = [
  'COD_PENDING',
  'COLLECTED',
  'SETTLEMENT_PENDING',
  'SETTLED',
] as const;
export const codStatusSchema = z
  .object({
    status: z.enum(COD_PAYMENT_STATUSES),
    reference: z.string().trim().max(120).nullable().optional(),
    note: z.string().trim().max(500).optional(),
    paidAt: z.coerce.date().nullable().optional(),
  })
  .strict();
export type CodStatusInput = z.infer<typeof codStatusSchema>;

// Optional on purpose: the legacy confirm call posts NO body at all (plain
// order confirm); RPT/RECHECK review decisions send { decision, note? }.
export const confirmDecisionSchema = z
  .object({
    decision: z.enum(['CONFIRM', 'CANCEL', 'REQUEST_INFO']),
    note: z.string().max(500).optional(),
    reasonCode: cancelReasonSchema.optional(),
  })
  .optional();
export type ConfirmDecisionInput = z.infer<typeof confirmDecisionSchema>;

export const updateOrderStatusSchema = z.object({
  status: z.nativeEnum(OrderStatus),
  comment: z.string().max(500).optional(),
});
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;

export const editOrderSchema = z.object({
  shippingAddress: z
    .object({
      fullName: z.string().min(1).max(120),
      phone: z.string().min(7).max(24),
      province: z.string().min(1).max(120),
      city: z.string().min(1).max(120),
      barangay: z.string().max(120).nullable().optional(),
      postalCode: z.string().max(20).nullable().optional(),
      streetAddress: z.string().min(1).max(255),
      landmark: z.string().max(255).nullable().optional(),
    })
    .optional(),
  items: z
    .array(
      z.object({
        orderItemId: z.string().uuid().optional(),
        skuId: z.string().uuid(),
        quantity: z.number().int().min(1).max(99),
      }),
    )
    .optional(),
  note: z.string().max(500).optional(),
});
export type EditOrderInput = z.infer<typeof editOrderSchema>;

export const addOrderNoteSchema = z.object({
  content: z.string().min(1).max(1000),
  noteType: z.enum(['CUSTOMER_SERVICE', 'SYSTEM', 'WAREHOUSE']).default('CUSTOMER_SERVICE'),
});
export type AddOrderNoteInput = z.infer<typeof addOrderNoteSchema>;

export const addCustomerNoteSchema = z.object({
  note: z.string().min(1).max(1000),
  orderId: z.string().uuid().nullable().optional(),
});
export type AddCustomerNoteInput = z.infer<typeof addCustomerNoteSchema>;

export const addRiskFlagSchema = z.object({
  flagType: z.enum(['POSSIBLE_DUPLICATE', 'CUSTOMER_RECHECK', 'CUSTOMER_BLOCKED']),
  reason: z.string().max(500).optional(),
});
export type AddRiskFlagInput = z.infer<typeof addRiskFlagSchema>;

export const mergeOrdersSchema = z.object({
  primaryOrderId: z.string().uuid(),
  mergedOrderId: z.string().uuid(),
  reason: z.string().max(500).optional(),
});
export type MergeOrdersInput = z.infer<typeof mergeOrdersSchema>;

export const shipOrderSchema = z.object({
  carrier: z.string().trim().min(1).max(60),
  trackingNumber: z.string().trim().max(120).nullable().optional(),
  trackingProvider: z.enum(['JT_CARGO', 'JT_EXPRESS']).nullable().optional(),
  items: z
    .array(
      z.object({
        orderItemId: z.string().uuid(),
        quantity: z.number().int().min(1),
      }),
    )
    .min(1),
});
export type ShipOrderInput = z.infer<typeof shipOrderSchema>;

/**
 * What the carrier actually charged for one parcel. Null clears the value;
 * otherwise a non-negative peso amount with at most two decimals.
 */
export const setShipmentCostSchema = z.object({
  shippingCost: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, 'shippingCost must be a non-negative peso amount')
    .max(12)
    .nullable(),
});
export type SetShipmentCostInput = z.infer<typeof setShipmentCostSchema>;

/** §64-66 a carrier event, either forwarded from a webhook or entered by hand. */
export const logisticsEventSchema = z.object({
  normalizedStatus: z.enum([
    'SHIPPED',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'SIGNED',
    'FAILED_DELIVERY',
    'RETURNING',
    'RETURNED',
  ]),
  externalStatus: z.string().trim().max(200).optional(),
  externalEventId: z.string().trim().max(120).optional(),
  eventTime: z.coerce.date().optional(),
  province: z.string().trim().max(120).optional(),
  city: z.string().trim().max(120).optional(),
  rawPayloadReference: z.string().trim().max(500).optional(),
});
export type LogisticsEventInput = z.infer<typeof logisticsEventSchema>;

/**
 * Manual order entry can name the checkout draft it completes. The field is
 * deliberately absent from the storefront schema: only an operator who has
 * already spoken to the customer may consume that draft.
 *
 * The payment method is COD only: an operator takes the money on delivery,
 * so this entry point cannot start a payment session. Posting an online
 * method is rejected outright rather than quietly downgraded — a silent
 * downgrade would leave an order waiting for a session nobody will start.
 */
export const adminCheckoutSchema = checkoutSchema.extend({
  checkoutDraftId: z.string().uuid().optional(),
  paymentMethod: z.literal('COD').default('COD'),
});
export type AdminCheckoutInput = z.infer<typeof adminCheckoutSchema>;

/** §85 RTO acceptance: what physically came back, split good or damaged. */
export const acceptReturnSchema = z.object({
  // The box the goods came back in. Its shipped quantity is the cap.
  shipmentId: z.string().uuid(),
  reason: z.string().trim().max(500).optional(),
  items: z
    .array(
      z.object({
        orderItemId: z.string().uuid(),
        quantityGood: z.number().int().min(0),
        quantityDamaged: z.number().int().min(0),
        conditionNote: z.string().trim().max(300).optional(),
      }),
    )
    .min(1),
});
export type AcceptReturnInput = z.infer<typeof acceptReturnSchema>;
