/**
 * Admin panel API client.
 *
 * Every call goes through adminAuthedFetch (in-memory admin bearer token,
 * single-flight 401 refresh + retry). Types mirror the raw Prisma rows the
 * admin controllers return.
 *
 * MONEY TYPES: the admin controllers return raw Prisma rows, so every Decimal
 * field arrives over the wire as a STRING (Prisma Decimal.toJSON() -> string).
 * The storefront paths convert with Number() — admin does NOT. Render through
 * formatAmount() below. Int fields (quantity, sortOrder, onHand, reserved,
 * available) are JSON numbers.
 */

import { adminAuthedFetch, adminAuthedText } from "./admin-auth";
import type { CancelReasonCode } from "./cancel-reason";
import type { CampaignLinkContext } from "./campaign-link-builder";
import type { HomepageDocument } from "@/lib/homepage-document";
import { formatPrice } from "@/components/ui/PriceBox";
import type { OrderOptionSnapshotV1 } from "./order-options";

// --- enums -------------------------------------------------------------------

export type OrderStatus =
  | "NEW"
  | "PENDING"
  | "QUESTION"
  | "CONFIRMED"
  | "ABNORMAL"
  | "SHIPPING"
  | "SIGNED"
  | "CANCELLED"
  | "DENIED"
  | "AFTER_SALES"
  | "RETURNED"
  | "PARTIALLY_RETURNED";

export type ConfirmationStatus =
  | "UNCONFIRMED"
  | "NEEDS_REVIEW"
  | "CONFIRMED"
  | "REJECTED";

export type PaymentStatus =
  | "COD_PENDING"
  | "COLLECTED"
  | "SETTLEMENT_PENDING"
  | "SETTLED"
  | "ONLINE_PENDING"
  | "PAID"
  | "FAILED"
  | "REFUNDED"
  | "PARTIALLY_REFUNDED";

export type ProductStatus = "DRAFT" | "ACTIVE" | "DISABLED";
/** PDP selling-point pills: INHERIT follows the site-wide switch. */
export type SellingPointsVisibility = "INHERIT" | "SHOW" | "HIDE";

export type SourceType =
  | "FB_POST"
  | "META_AD"
  | "ORGANIC"
  | "DIRECT"
  | "EMAIL"
  | "OTHER";

// --- paging ------------------------------------------------------------------

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

// --- checkout drafts ---------------------------------------------------------

export type CheckoutDraftFollowUpStatus =
  | "TO_CONTACT"
  | "NO_ANSWER"
  | "FOLLOW_UP_LATER"
  | "WANTS_TO_BUY"
  | "DECLINED";

export interface AdminCheckoutDraftSummary {
  id: string;
  status: "OPEN" | "CONVERTED";
  hasUserInput: boolean;
  contactName: string | null;
  contactPhone: string | null;
  /** Advertising number frozen with the draft; null for organic visits. */
  adid: string | null;
  /** Meta surface (FACEBOOK/INSTAGRAM/…) recorded with the draft. */
  platform: string | null;
  /** Coarse device class at save time (MOBILE/TABLET/DESKTOP). */
  deviceType: string | null;
  /** Orders this phone already placed; 0 = a new customer. */
  customerOrders: number;
  itemCount: number;
  firstItemName: string | null;
  firstItemThumbnail: string | null;
  orderId: string | null;
  orderNumber: string | null;
  followUpStatus: CheckoutDraftFollowUpStatus | null;
  followUpNote: string | null;
  assignee: { id: string; name: string } | null;
  nextFollowUpAt: string | null;
  lastContactedAt: string | null;
  convertedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface AdminCheckoutDraftDetail extends AdminCheckoutDraftSummary {
  clientRevision: number;
  snapshot: {
    customer: Record<
      | "name"
      | "phone"
      | "province"
      | "city"
      | "barangay"
      | "postalCode"
      | "streetAddress"
      | "landmark",
      string
    >;
    items: { skuId: string; quantity: number }[];
    preferredDeliveryDate: string | null;
    promoCodeInput: string;
    promoCodeApplied: string | null;
    customerNote: string;
  };
  productSnapshot: {
    skuId: string;
    skuCode: string | null;
    productName: string | null;
    productSlug: string | null;
    variantName: string | null;
    thumbnailUrl: string | null;
    unitPrice: string | null;
    quantity: number;
  }[];
  followUpEvents: {
    id: string;
    fromStatus: CheckoutDraftFollowUpStatus | null;
    toStatus: CheckoutDraftFollowUpStatus;
    note: string | null;
    operatorName: string | null;
    createdAt: string;
  }[];
}

export interface AdminDraftRisk {
  validPhone: boolean;
  requiresReview: boolean;
  classification: string | null;
  reason: string | null;
  orders: { id: string; orderNumber: string; riskFlags: { flagType: string; reason: string | null }[] }[];
}
export type BulkOrderAction =
  | { action: "confirm" | "delete"; ids: string[] }
  | { action: "cancel"; ids: string[]; reasonCode: CancelReasonCode; note?: string }
  | { action: "assign"; ids: string[]; assignedToId: string }
  | { action: "status"; ids: string[]; status: "PENDING" | "QUESTION" | "ABNORMAL" | "DENIED" | "AFTER_SALES"; comment?: string };
export interface BulkOrderResult { id: string; ok: boolean; error?: string }

// --- global search -----------------------------------------------------------

export interface SearchGroup<T> {
  items: T[];
  hasMore: boolean;
}

export interface ProductSearchHit {
  kind: "PRODUCT";
  productId: string;
  name: string;
  productCode: string | null;
  slug: string;
  status: ProductStatus;
  /** First shared product image, for the dropdown thumbnail. */
  thumbnailUrl: string | null;
  matchedField: "PRODUCT_CODE" | "SKU_CODE" | "NAME" | "SLUG";
  matchedText: string;
  matchedSku: {
    skuId: string;
    skuCode: string;
    skuStatus: "ACTIVE" | "DISABLED";
    variantId: string;
    variantName: string;
    price: string | null;
    availableInventory: number;
  } | null;
}

export interface OrderSearchHit {
  kind: "ORDER";
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  confirmationStatus: string;
  customerName: string | null;
  normalizedPhone: string;
  createdAt: string;
  matchedField: "ORDER_NUMBER" | "PHONE" | "CUSTOMER_NAME";
  matchedText: string;
}

export interface CustomerSearchHit {
  kind: "CUSTOMER";
  customerId: string;
  name: string | null;
  normalizedPhone: string;
  email: string | null;
  riskLevel: string;
  matchedField: "PHONE" | "EMAIL" | "NAME";
  matchedText: string;
}

export interface AdminCustomerAddress {
  id: string;
  customerId: string;
  fullName: string;
  phone: string;
  province: string;
  city: string;
  barangay: string | null;
  postalCode: string | null;
  streetAddress: string;
  landmark: string | null;
  createdAt: string;
}

export interface AdminCustomerDetail {
  id: string;
  name: string | null;
  normalizedPhone: string;
  email: string | null;
  currentRiskLevel: string;
  createdAt: string;
  updatedAt: string;
  addresses: AdminCustomerAddress[];
}

export interface ShipmentSearchHit {
  kind: "SHIPMENT";
  shipmentId: string;
  trackingNumber: string;
  carrier: string;
  status: string;
  orderId: string;
  orderNumber: string;
  matchedField: "TRACKING_NUMBER";
  matchedText: string;
}

export interface AdminSearchResponse {
  query: string;
  groups: {
    products?: SearchGroup<ProductSearchHit>;
    orders?: SearchGroup<OrderSearchHit>;
    customers?: SearchGroup<CustomerSearchHit>;
    shipments?: SearchGroup<ShipmentSearchHit>;
  };
}

export type AdminSearchHit =
  | ProductSearchHit
  | OrderSearchHit
  | CustomerSearchHit
  | ShipmentSearchHit;

export type AdminLinkBuilderContext = CampaignLinkContext;

// --- money formatting --------------------------------------------------------

/**
 * Renders a Decimal-as-string money field. null/"" render an em dash (the
 * column exists but the value is absent, e.g. nullable SKU price); otherwise
 * the value is Number()-coerced and formatted like storefront prices.
 */
export function formatAmount(
  value: string | number | null,
  currency = "₱",
): string {
  if (value === null || value === "") return "—";
  return formatPrice(Number(value), currency);
}

// --- orders ------------------------------------------------------------------

/**
 * Every Order scalar. confirm/cancel return the BARE updated Order row (no
 * includes), and the order-level attribution columns live on the Order row
 * itself, NOT on the OrderAttribution relation.
 */
export interface AdminOrderRow {
  id: string;
  orderNumber: string;
  customerId: string;
  orderStatus: OrderStatus;
  confirmationStatus: ConfirmationStatus;
  paymentStatus: PaymentStatus;
  currency: string;
  subtotal: string;
  discountTotal: string;
  promoCode?: string | null;
  shippingTotal: string;
  grandTotal: string;
  optimizerId: string | null;
  optimizerAidSnapshot: string | null;
  optimizerNameSnapshot: string | null;
  customerClassification: string | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
  confirmationNote: string | null;
  /** Start of the checkout draft; survives draft retention cleanup. */
  draftStartedAt?: string | null;
  /** True only when an operator converted the draft from the workbench. */
  draftConvertedManually?: boolean;
  createdAt: string;
  updatedAt: string;
  preferredDeliveryDate: string | null;
  /** The note the customer service left on the order. */
  customerNote: string | null;
  /** The stable reason chosen when the order was cancelled. */
  cancelReason?: string | null;
  /** Set once every ordered unit has reached the warehouse. */
  handoverCompletedAt: string | null;
}

export interface AdminOrderCustomer {
  id: string;
  name: string | null;
  // Customer has no "phone" column — normalizedPhone is the E.164 identity key.
  normalizedPhone: string;
  email: string | null;
  currentRiskLevel: string;
}

/** The work queues of the order workbench (the tab bar). */
export type AdminOrderQueue =
  | "all"
  | "todo"
  | "recheck"
  | "tohandover"
  | "toship"
  | "shipping"
  | "exception"
  | "signed"
  | "cods"
  | "cancelled"
  | "mine";

export type VerificationPriority = "NORMAL" | "HIGH" | "URGENT";
export type VerificationItemStatus =
  | "PENDING"
  | "DONE"
  | "PROBLEM"
  | "SKIPPED"
  | "INVALIDATED";

/** The verification progress the table shows under the order status. */
export interface AdminVerificationSummary {
  assigned: boolean;
  done: number;
  total: number;
  pending: number;
  problem: number;
  priority: VerificationPriority | null;
  nextFollowUpAt: string | null;
  assigneeId: string | null;
  lastContactResult: string | null;
  lastContactChannel: string | null;
  lastOperatorId: string | null;
  addressUpdated: boolean;
}

export interface AdminAttributionTouch {
  sourceType: SourceType;
  aid: string | null;
  adId: string | null;
  campaignId: string | null;
  adsetId: string | null;
  fbclid: string | null;
  productName: string | null;
  landingPageId: string | null;
  touchedAt: string;
  paid: boolean | null;
}

export interface AdminOrderAttributionSummary {
  sourceType: SourceType;
  /** Stable advertising number; null on organic/direct orders. */
  adid: string | null;
  /** Meta surface the click came from (FACEBOOK/INSTAGRAM/…), when known. */
  placement: string | null;
  /** The real Meta ad ID, when a registered link or paid URL carried one. */
  adId: string | null;
  aidSnapshot: string | null;
  campaignId: string | null;
  adsetId: string | null;
  fbclid: string | null;
  touchedAt: string | null;
  firstTouch: AdminAttributionTouch | null;
  lastPaidTouch: AdminAttributionTouch | null;
  attributionModel: "FIRST_ONLY" | "LAST_PAID" | null;
  attributionCapturedAt: string | null;
  attributionTouchId: string | null;
}

export type AdminCostStatus =
  | "PENDING"
  | "SUCCESS"
  | "PROFILE_UNCONFIGURED"
  | "ADDRESS_UNMAPPED"
  | "MISSING_PACKAGE_DATA"
  | "RATE_UNAVAILABLE"
  | "AMOUNT_MISMATCH"
  | "API_ERROR";

export type AdminCostPhase = "INITIAL" | "FULFILLMENT" | "MANUAL_RECHECK";
export type AdminInsuranceKnowledge = "UNKNOWN" | "NOT_INSURED" | "INSURED";

export interface AdminCostPhaseSummary {
  status: AdminCostStatus;
  estimatedTotal: string | null;
}

export interface AdminCostSummary {
  status: AdminCostStatus;
  phase: AdminCostPhase | null;
  currency: string;
  estimatedTotal: string | null;
  insuranceKnowledge: AdminInsuranceKnowledge;
  baseFreightPreVat: string | null;
  freightVat: string | null;
  codFeePreVat: string | null;
  codFeeVat: string | null;
  insuranceFee: string | null;
  warehouse: string | null;
  failureMessage: string | null;
  initial: AdminCostPhaseSummary | null;
  fulfillment: AdminCostPhaseSummary | null;
}

export interface AdminCostRouting {
  chosen: "EXPRESS" | "CARGO";
  reason: string;
  cargo?: { zone: string; billedWeightKg: number; freight: string } | null;
  express?: {
    zone: string;
    billableWeightKg: string;
    chargeableGrams: number;
    fee: string;
    bandMaxGrams: number;
  } | null;
}

export interface AdminCostEstimate {
  id: string;
  phase: AdminCostPhase;
  status: AdminCostStatus;
  currency: string;
  estimatedTotal: string | null;
  baseFreightPreVat: string | null;
  freightVat: string | null;
  codCollectible: string | null;
  codFeePreVat: string | null;
  codFeeVat: string | null;
  insuranceKnowledge: AdminInsuranceKnowledge;
  insuranceFee: string | null;
  originSnapshot: Record<string, unknown>;
  destinationSnapshot: Record<string, unknown>;
  packageSnapshot: Record<string, unknown>;
  jtCode: string | null;
  jtMessage: string | null;
  attempts: number;
  completedAt: string | null;
  createdAt: string;
  /** Set when the row is an Express table estimate awaiting real billing. */
  costBasis?: string | null;
  routing?: AdminCostRouting | null;
}

export interface AdminJtCostHealth {
  enabled: boolean;
  pausedUntil: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  counts: {
    pending: number;
    unconfigured: number;
    unmapped: number;
    unavailable: number;
  };
}

export type AdminJtServiceAreaStatus = "IN_AREA" | "OUT_OF_AREA" | "UNKNOWN";

export interface AdminJtCargoHealth {
  enabled: boolean;
  pausedUntil: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  counts?: { due: number; unknownScans: number };
  cost: AdminJtCostHealth;
  express?: {
    enabled: boolean;
    pausedUntil: string | null;
    lastSuccessAt: string | null;
    lastError: string | null;
    counts?: { due: number; unknownScans: number };
  };
  serviceArea?: {
    enabled: boolean;
    loaded: boolean;
    provinces: number;
    cities: number;
    areas: number;
    fetchedAt: string | null;
    lastError: string | null;
  };
}

export type AdminJtWarehouseProfileStatus = "ACTIVE" | "UNCONFIGURED" | "DISABLED";

export interface AdminJtWarehouseProfileInput {
  status: AdminJtWarehouseProfileStatus;
  currency?: string;
  paymentType?: number;
  expressType?: string;
  deliveryType?: string;
  goodsType?: string;
  sendProvince?: string;
  sendCity?: string;
  sendArea?: string;
  senderName?: string;
  senderPhone?: string;
  senderAddress?: string;
  senderPostalCode?: string;
}

export interface AdminJtWarehouseProfile {
  id: string;
  warehouseId: string;
  warehouseName: string;
  status: AdminJtWarehouseProfileStatus;
  currency: string;
  paymentType: number | null;
  expressType: string | null;
  deliveryType: string | null;
  goodsType: string | null;
  sendProvince: string | null;
  sendCity: string | null;
  sendArea: string | null;
  senderName?: string | null;
  senderPhone?: string | null;
  senderAddress?: string | null;
  senderPostalCode?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AdminJtAddressMappingStatus =
  | "AUTO_VERIFIED"
  | "MANUAL_VERIFIED"
  | "DISABLED";

export interface AdminJtAddressMappingInput {
  psgcProvince: string;
  psgcCity: string;
  psgcBarangay: string;
  jtProvince: string;
  jtCity: string;
  jtArea: string;
  status: AdminJtAddressMappingStatus;
}

export interface AdminJtAddressMapping {
  id: string;
  psgcKey: string;
  psgcProvince: string;
  psgcCity: string;
  psgcBarangay: string | null;
  jtProvince: string;
  jtCity: string;
  jtArea: string;
  status: AdminJtAddressMappingStatus;
  verifiedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminShippingCostRecheckReceipt {
  estimateId: string | null;
  phase: AdminCostPhase | null;
  status: AdminCostStatus | null;
  queuedAt: string | null;
}

export interface AdminOrderListRow extends AdminOrderRow {
  customer: AdminOrderCustomer;
  /** The order's advertising number; null on organic/direct orders. */
  adid: string | null;
  /** The real Meta ad ID, without the stable-number fallback. */
  adId: string | null;
  /** Meta surface (FACEBOOK/INSTAGRAM/…), null for organic/direct. */
  placement: string | null;
  /** Coarse device class (MOBILE/TABLET/DESKTOP); null when unknown. */
  deviceType: string | null;
  campaignId: string | null;
  attributionDetail: AdminOrderAttributionSummary | null;
  /** The storefront page the order was placed on, when it was a landing page. */
  landingPage?: { slug: string; productId: string } | null;
  items: {
    id: string;
    /** The catalogue product of the line; null when it was deleted. */
    productId?: string | null;
    /** The product's current storefront slug, for the admin's back-link. */
    productSlug?: string | null;
    /** The ordered variant, preselected when the PDP is opened. */
    variantId?: string | null;
    skuCodeSnapshot: string;
    productNameSnapshot: string;
    /** The variant text the customer picked (colour, size, ...). */
    variantSnapshot: string;
    quantity: number;
    lineTotal: string;
    /** The sold unit price — the table shows it, never a computed total. */
    unitPrice: string;
    /** The product photo of this line, resolved by the admin API. */
    thumbnailUrl: string | null;
  }[];
  assignedTo: { id: string; name: string | null } | null;
  riskFlags: {
    id: string;
    flagType: string;
    reason: string | null;
    resolved: boolean;
    createdAt: string;
  }[];
  /** The address snapshot, so the table can show the region. */
  shippingAddress: {
    /** The recipient name captured on this order, not the customer's current name. */
    fullName: string | null;
    streetAddress: string;
    barangay: string | null;
    city: string;
    province: string;
    postalCode: string | null;
    landmark: string | null;
  } | null;
  /** The payment method of the order (COD / online). */
  paymentMethod: string | null;
  /** For an online order, the gateway channel it is paid through. */
  paymentChannel: string | null;
  /** The newest gateway attempt's state. */
  paymentAttemptStatus: string | null;
  /** Absent when the current admin cannot view profit data. */
  costSummary?: AdminCostSummary | null;
  verification: AdminVerificationSummary;
  /** J&T Cargo destination coverage for this order's delivery address. */
  jtServiceArea?: AdminJtServiceAreaStatus;
  /** The newest carrier scan, shown as a transit/refusal/lost tag. */
  logistics?: {
    status: string;
    problemType: string | null;
    externalStatus: string | null;
    eventTime: string;
  } | null;
}

export interface AdminHandoverLine {
  orderItemId: string;
  quantity: number;
  skuCodeSnapshot: string;
}

export interface AdminHandoverSummary {
  handedOver: AdminHandoverLine[];
  outstanding: AdminHandoverLine[];
  rejected: number;
  withdrawn: number;
  complete: boolean;
  events: {
    id: string;
    type: string;
    disposition: string | null;
    occurredAt: string;
    operatorId: string | null;
    reason: string | null;
    note: string | null;
  }[];
}

export interface AdminHandoverEvent {
  id: string;
  orderId: string;
  type: string;
  disposition: string | null;
  occurredAt: string;
  operatorId: string | null;
  reason: string | null;
  note: string | null;
  items: unknown;
}

export interface AdminVerificationItem {
  id: string;
  orderId: string;
  assignmentId: string | null;
  itemKey: string;
  category: string;
  titleSnapshot: string;
  /** The person who checks this question - it can differ from the owner. */
  assigneeId: string | null;
  status: VerificationItemStatus;
  result: string | null;
  note: string | null;
  operatorId: string | null;
  completedAt: string | null;
  nextFollowUpAt: string | null;
  skippedReason: string | null;
  invalidatedAt: string | null;
  invalidatedReason: string | null;
  rev: number;
}

export interface AdminVerificationAssignment {
  id: string;
  orderId: string;
  assigneeId: string | null;
  assignedById: string;
  assignedAt: string;
  closedAt: string | null;
  priority: VerificationPriority;
  nextFollowUpAt: string | null;
  note: string | null;
  rev: number;
}

export interface AdminVerificationEvent {
  id: string;
  orderId: string;
  itemId: string | null;
  type: string;
  /** PHONE / WHATSAPP / SMS on a contact attempt. */
  channel?: string | null;
  fromStatus: VerificationItemStatus | null;
  toStatus: VerificationItemStatus | null;
  result: string | null;
  note: string | null;
  operatorId: string | null;
  createdAt: string;
}

export interface AdminVerificationState {
  assignment: AdminVerificationAssignment | null;
  items: AdminVerificationItem[];
  events: AdminVerificationEvent[];
}

export interface AdminVerificationTemplateItem {
  key: string;
  title: string;
}

export interface AdminVerificationLibraryItem extends AdminVerificationTemplateItem {
  category: string;
  subject: string;
}

export interface AdminVerificationTemplates {
  system: { key: string; name: string; items: string[] }[];
  library: AdminVerificationLibraryItem[];
  custom: {
    id: string;
    name: string;
    scope: string;
    ownerId: string | null;
    items: AdminVerificationTemplateItem[];
  }[];
}

/** Every order of one phone number, with the signature rate. */
export interface AdminCustomerOrderHistory {
  phone: string;
  customerName: string | null;
  customerClassification: string | null;
  total: number;
  signed: number;
  rate: number;
  shipping: number;
  open: number;
  confirmed: number;
  cancelled: number;
  exception: number;
  value: number;
  lastOrderAt: string | null;
  orders: {
    id: string;
    orderNumber: string;
    createdAt: string;
    orderStatus: string;
    confirmationStatus: string;
    paymentStatus: string;
    grandTotal: string;
    customerClassification: string | null;
    ownerName: string | null;
    items: {
      id: string;
      skuCodeSnapshot: string;
      productNameSnapshot: string;
      quantity: number;
      unitPrice: string;
      lineTotal: string;
    }[];
    riskFlags: { flagType: string; reason: string | null }[];
  }[];
}

export interface AdminRiskFlag {
  id: string;
  orderId: string;
  flagType: string;
  reason: string | null;
  resolved: boolean;
  createdBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AdminOrderNote {
  id: string;
  orderId: string;
  userId: string | null;
  noteType: string;
  content: string;
  createdAt: string;
  operatorName?: string | null;
}

export interface AdminCustomerNote {
  id: string;
  customerId: string;
  orderId: string | null;
  operatorId: string | null;
  note: string;
  createdAt: string;
  operatorName?: string | null;
}

export interface AdminRiskLog {
  id: string;
  customerId: string;
  orderId: string | null;
  riskType: string;
  previousOrderId: string | null;
  reason: string | null;
  operatorId: string | null;
  createdAt: string;
  operatorName?: string | null;
}

export interface AdminOrderItem {
  id: string;
  /** The catalogue product of the line; null when it was deleted. */
  productId?: string | null;
  /** The product's current storefront slug, resolved by the admin API. */
  productSlug?: string | null;
  /** The ordered variant, preselected when the PDP is opened. */
  variantId?: string | null;
  productNameSnapshot: string;
  skuCodeSnapshot: string;
  variantSnapshot: string;
  /** Stored order-time structured snapshot; null on pre-typed-options lines. */
  optionSnapshot: OrderOptionSnapshotV1 | null;
  quantity: number;
  unitPrice: string;
  unitDiscount: string;
  unitCostSnapshot: string | null;
  lineTotal: string;
}

export interface AdminShipmentItem {
  id: string;
  orderItemId: string;
  quantity: number;
  orderItem: AdminOrderItem;
}

export type AdminLogisticsEventStatus =
  | "SHIPPED"
  | "IN_TRANSIT"
  | "OUT_FOR_DELIVERY"
  | "SIGNED"
  | "FAILED_DELIVERY"
  | "RETURNING"
  | "RETURNED"
  /** A J&T Cargo scan whose code the mapper could not classify. Display only. */
  | "UNKNOWN";

export interface AdminLogisticsEvent {
  id: string;
  shipmentId: string;
  carrier: string;
  externalEventId: string | null;
  externalStatus: string;
  normalizedStatus: AdminLogisticsEventStatus;
  eventTime: string;
  receivedAt: string;
  province: string | null;
  city: string | null;
  rawPayloadReference: string | null;
  createdAt: string;
  /** Where the scan came from (J&T pull, manual entry, ERP hand-off). */
  source?: "QIANYI" | "JT_CARGO" | "JT_EXPRESS" | "ADMIN";
  /** Human-readable J&T scan text, shown verbatim in the admin trace panel. */
  description?: string | null;
  scanCode?: string | null;
  scanType?: string | null;
  area?: string | null;
  networkName?: string | null;
  nextStopName?: string | null;
  problemType?: string | null;
  staffName?: string | null;
  staffContact?: string | null;
  photoUrls?: string[] | null;
}

export interface AdminReturnAcceptanceItem {
  id: string;
  orderItemId: string;
  quantityGood: number;
  quantityDamaged: number;
  conditionNote: string | null;
}

export interface AdminReturnAcceptance {
  id: string;
  orderId: string;
  shipmentId: string;
  reason: string | null;
  receivedBy: string;
  receivedAt: string;
  createdAt: string;
  items: AdminReturnAcceptanceItem[];
}

export type CodPaymentStatus = Extract<
  PaymentStatus,
  "COD_PENDING" | "COLLECTED" | "SETTLEMENT_PENDING" | "SETTLED"
>;

export interface AdminJtCargoOrderRow {
  txlogisticId: string | null;
  billCode: string | null;
  orderStatus: string | null;
  sortingCode: string | null;
  expressType: string | null;
  serviceType: string | null;
  deliveryType: string | null;
  payType: string | null;
  createOrderTime: string | null;
  updateOrderTime: string | null;
  weight: string | null;
  totalQuantity: number | null;
  itemsValue: string | null;
  currency: string | null;
  remark: string | null;
  reason: string | null;
  localOrderId: string | null;
  localOrderNumber: string | null;
  localOrderStatus: string | null;
}

export interface AdminJtCargoOrderList {
  mode: "search" | "range";
  query: string | null;
  startDate: string | null;
  endDate: string | null;
  page: number;
  pageSize: number;
  hasMore: boolean;
  rows: AdminJtCargoOrderRow[];
}

export interface AdminJtCargoOrderQuery {
  query?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminJtCargoTraceEvent {
  scanTime: string | null;
  scanCode: string | null;
  scanType: string | null;
  description: string | null;
  location: string | null;
  nextStop: string | null;
  problemType: string | null;
}

export interface AdminJtCargoTrace {
  billCode: string;
  events: AdminJtCargoTraceEvent[];
}

export interface AdminJtShipmentLabel {
  billCode: string | null;
  label: string | null;
  pdfBase64: string | null;
}

export interface CodWeeklyReportOrder {
  id: string;
  orderNumber: string;
  signedAt: string;
  signedDate: string;
  amount: number;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: "COD" | "ONLINE";
}

export interface CodWeeklyReportDaily {
  date: string;
  orderCount: number;
  amount: number;
}

export interface CodWeeklyReportStatusRow {
  status: string;
  orderCount: number;
  amount: number;
}

export interface CodWeeklyReport {
  weekStart: string;
  weekEnd: string;
  weekStartDate: string;
  weekEndDate: string;
  orderCount: number;
  totalAmount: number;
  codOrderCount: number;
  codAmount: number;
  onlineOrderCount: number;
  onlineAmount: number;
  statusBreakdown: CodWeeklyReportStatusRow[];
  daily: CodWeeklyReportDaily[];
  orders: CodWeeklyReportOrder[];
}

export interface CodWeeklyReportLog {
  id: string;
  weekStart: string;
  weekEnd: string;
  weekStartDate: string;
  weekEndDate: string;
  recipient: string;
  status: string;
  orderCount: number;
  totalAmount: number;
  codAmount: number;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
}

export type CodWeeklyReportSendResult =
  | { sent: true; report: CodWeeklyReport }
  | { sent: false; reason: string };

export interface AdminCodStatusResult {
  id: string;
  paymentStatus: CodPaymentStatus;
  payment: {
    id: string;
    method: string;
    status: CodPaymentStatus;
    amount: string;
    reference: string | null;
    paidAt: string | null;
  };
}

export interface AdminShipment {
  id: string;
  carrier: string;
  trackingNumber: string | null;
  status: "SHIPPING" | "SIGNED" | "CANCELLED" | "RETURNED" | "PARTIALLY_RETURNED";
  shippingCost: string | null;
  shippedAt: string;
  signedAt: string | null;
  createdAt: string;
  items: AdminShipmentItem[];
  events?: AdminLogisticsEvent[];
  /** Which integration owns automatic tracking, if any. */
  trackingProvider?: "JT_CARGO" | "JT_EXPRESS" | null;
  /** LUWAG-created carrier order id (legacy JTS txlogisticid). */
  carrierOrderNumber?: string | null;
  sortingCode?: string | null;
  sortingNo?: string | null;
  trackingCheckedAt?: string | null;
  trackingNextCheckAt?: string | null;
  trackingFailures?: number;
  trackingError?: string | null;
}

export interface AdminStatusHistory {
  id: string;
  statusDomain: string;
  oldStatus: string | null;
  newStatus: string;
  source: string;
  operatorId: string | null;
  operatorName?: string | null;
  comment: string | null;
  createdAt: string;
}

export interface AdminOrderDetail extends Omit<AdminOrderListRow, "items"> {
  items: AdminOrderItem[];
  shippingAddress: {
    fullName: string;
    phone: string;
    province: string;
    city: string;
    barangay: string | null;
    postalCode: string | null;
    streetAddress: string;
    landmark: string | null;
  } | null;
  attribution: {
    sourceType: SourceType;
    /** Advertising number of the order; null on organic/direct orders. */
    adid: string | null;
    aidSnapshot: string | null;
    optimizerId: string | null;
    facebookPageId: string | null;
    facebookPostId: string | null;
    facebookPostTrackingCode: string | null;
    campaignId: string | null;
    adsetId: string | null;
    adId: string | null;
    landingPageId: string | null;
    utmSource: string | null;
    utmMedium: string | null;
    utmCampaign: string | null;
    utmContent: string | null;
    utmTerm: string | null;
    fbclid: string | null;
    attributedAt: string;
    firstTouch: AdminAttributionTouch | null;
    lastPaidTouch: AdminAttributionTouch | null;
    attributionModel: "FIRST_ONLY" | "LAST_PAID" | null;
    attributionCapturedAt: string | null;
    attributionTouchId: string | null;
  } | null;
  payments: {
    id: string;
    method: string;
    status: PaymentStatus;
    amount: string;
    reference: string | null;
    paidAt: string | null;
    createdAt: string;
  }[];
  /** The gateway attempts of an online payment, newest first. */
  sunrateAttempts?: {
    id: string;
    channel: string;
    env: string;
    merchantOrderNum: string;
    amount: string;
    currency: string;
    transId: string | null;
    /** Masked snapshot only, when the channel returned it. */
    cardBrand: string | null;
    cardLast4: string | null;
    status: string;
    lastQueryAt: string | null;
    createdAt: string;
  }[];
  statusHistory: AdminStatusHistory[];
  reservations: {
    id: string;
    skuId: string;
    warehouseId: string;
    quantity: number;
    status: string;
    createdAt: string;
  }[];
  notes: AdminOrderNote[];
  riskFlags: AdminRiskFlag[];
  assignedBy: { id: string; name: string | null } | null;
  customer: AdminOrderCustomer & {
    notes: AdminCustomerNote[];
    riskLogs: AdminRiskLog[];
  };
  mergeRecordsPrimary: {
    id: string;
    mergedOrder: { id: string; orderNumber: string } | null;
    reason: string | null;
    createdAt: string;
  }[];
  mergeRecordsMerged: {
    id: string;
    primaryOrder: { id: string; orderNumber: string } | null;
    reason: string | null;
    createdAt: string;
  }[];
  /** Absent when the current admin cannot view profit data. */
  costEstimates?: AdminCostEstimate[];
  shipments: AdminShipment[];
  returnAcceptances?: AdminReturnAcceptance[];
}

// --- catalog -----------------------------------------------------------------

export interface AdminBundleComponentInput {
  componentSkuId: string;
  quantity: number;
  position: number;
}

export interface AdminBundleComponentView extends AdminBundleComponentInput {
  id: string;
  componentSkuCode: string;
  componentProductName: string;
  componentVariantName: string;
  availableInventory: number;
  status: "ACTIVE" | "DISABLED";
  productStatus: "DRAFT" | "ACTIVE" | "DISABLED";
  isBundle: boolean;
}

export interface AdminBundleDefinition {
  version: number;
  components: AdminBundleComponentView[];
  availableInventory: number;
}

export interface AdminBundleSkuCandidate {
  id: string;
  skuCode: string;
  productId: string;
  productName: string;
  variantName: string;
  availableInventory: number;
}

/** Fixed lifecycle tags for the admin list's "test data note" column. */
export const TEST_DATA_TAGS = [
  "TESTING",
  "STABLE_SALES",
  "PAUSED_ADS",
  "ELIMINATED",
] as const;
export type TestDataTag = (typeof TEST_DATA_TAGS)[number];

/** One warehouse's stock for a SKU (admin list read-only breakdown). */
export interface AdminSkuWarehouseStock {
  warehouseId: string;
  warehouseName: string;
  onHand: number;
  reserved: number;
  available: number;
}

/** Supplier summary attached to each SKU in admin list responses. */
export interface AdminSkuSupplier {
  id: string;
  name: string;
  supplierUrl: string | null;
}

/** Option label carried per variant in admin list responses (dynamic columns). */
export interface AdminVariantOptionLabel {
  optionId: string;
  optionName: string;
  optionPosition: number;
  valueLabel: string;
  valuePosition: number;
}

export interface AdminSupplier {
  id: string;
  name: string;
  contact: string | null;
  sourcePlatform: string | null;
  supplierUrl: string | null;
  currency: string | null;
  status: "ACTIVE" | "DISABLED";
  createdAt: string;
  updatedAt: string;
}

export interface SupplierInput {
  name: string;
  contact?: string;
  sourcePlatform?: string;
  supplierUrl?: string;
  currency?: string;
  status?: "ACTIVE" | "DISABLED";
}

/** Sales-authority lifecycle (see backend inventory-sellable.ts). */
export type SalesStage = "TRIAL" | "PROCURING" | "ON_SALE" | "RESTOCKING";

export interface AdminStockPlan {
  id: string;
  skuId: string;
  kind: "PURCHASE" | "REPLENISHMENT";
  quantity: number;
  receivedQuantity: number;
  remainingQuantity: number;
  expectedArrivalDate: string | null;
  status: "CONFIRMED" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";
  note: string | null;
  qianyiPurchaseOrderNo: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminSku {
  id: string;
  skuCode: string;
  status: "ACTIVE" | "DISABLED";
  isBundle: boolean;
  bundleVersion: number;
  /** Qianyi ERP SKU mapping; null when not bound. */
  qianyiSkuCode?: string | null;
  // Present on graph-aware payloads (the SKU write contract sends it); the
  // legacy product list path does not rely on it.
  supplierId?: string | null;
  price: string | null;
  compareAtPrice: string | null;
  supplierSku: string | null;
  supplierCost: string | null;
  costCurrency: string | null;
  landedCost: string | null;
  productWidth: number | null;
  productHeight: number | null;
  productDepth: number | null;
  productWeight: number | null;
  packageWidth: number | null;
  packageHeight: number | null;
  packageDepth: number | null;
  packageWeight: number | null;
  volumetricWeight: number | null;
  // Live stock from the inventory table (read-only; written via setStock).
  onHand: number;
  reserved: number;
  availableInventory: number;
  /** Per-warehouse stock rows (admin list only). */
  warehouses?: AdminSkuWarehouseStock[];
  /** Sales-authority lifecycle fields (admin list only). */
  salesStage?: SalesStage;
  trialOrderLimit?: number | null;
  expectedArrivalDate?: string | null;
  sellableInventory?: number;
  openPlanQuantity?: number;
  activeQuotaRemaining?: number;
  preorder?: boolean;
  stockPlans?: AdminStockPlan[];
  /** Supplier summary (admin list only). */
  supplier?: AdminSkuSupplier | null;
}

export interface VariantCardImage {
  type: "IMAGE";
  url: string;
  altText: string | null;
}

export interface VariantCardMedia {
  cover: VariantCardImage | null;
  hover: VariantCardImage | null;
  thumbnail?: VariantCardImage | null;
}

export interface AdminVariant {
  id: string;
  name: string;
  position: number;
  cardMedia?: VariantCardMedia | null;
  sku: AdminSku | null;
  /** Per-option value labels (admin list only) for the expandable SKU table. */
  optionLabels?: AdminVariantOptionLabel[];
}

export interface AdminProductImage {
  id: string;
  url: string;
  type: "IMAGE" | "VIDEO";
  altText: string | null;
  sortOrder: number;
  isScene?: boolean;
}

/** Description-body block (image or video) shown below the PDP gallery. */
export interface AdminDetailBlock {
  id: string;
  type: "IMAGE" | "VIDEO";
  url: string;
  altText: string | null;
  heading?: string | null;
  intro?: string | null;
  sortOrder: number;
  optionValueId?: string | null;
  variantId?: string | null;
  groupKey?: string;
}

export type AdminFaqMode = "SHARED" | "EXTEND" | "CUSTOM";

/** Controlled shared-library categories; the label is translated in the UI. */
export const ADMIN_FAQ_CATEGORIES = [
  "DELIVERY",
  "PAYMENT_COD",
  "RETURNS",
  "INSTALLATION",
  "UNCATEGORIZED",
] as const;
export type AdminFaqCategory = (typeof ADMIN_FAQ_CATEGORIES)[number];

export type AdminFaqAnswerBlock =
  | { kind: "paragraph"; text: string }
  | { kind: "bullets"; items: string[] };

/**
 * Which products a shared-library question reaches. Absent on legacy
 * questions, which the server treats as `{ scope: "ALL" }`; a targeted
 * question carries at least two distinct product ids.
 */
export type AdminFaqAudience =
  | { scope: "ALL" }
  | { scope: "PRODUCTS"; productIds: string[] };

export interface AdminFaqItem {
  id: string;
  title: string;
  answer: AdminFaqAnswerBlock[];
  enabled: boolean;
  position: number;
  defaultOpen: boolean;
  category?: AdminFaqCategory;
  /** Shared-library scope; product questions never carry one. */
  audience?: AdminFaqAudience;
  /** Server-maintained per-question time; absent on questions never edited since tracking began. */
  updatedAt?: string;
}

export interface AdminProductFaq {
  mode: AdminFaqMode;
  items: AdminFaqItem[];
  version: number;
}

export interface AdminSharedFaq {
  id: string;
  items: AdminFaqItem[];
  version: number;
  /** Active products that render the shared library (SHARED or EXTEND). */
  usage?: { productCount: number };
}

export interface AdminSharedFaqImpact {
  productCount: number;
  version: number;
}

export interface AdminFaqProductCandidate {
  id: string;
  name: string;
  slug: string;
  status: ProductStatus;
  productCode: string | null;
  thumbnailUrl: string | null;
  faqMode: AdminFaqMode;
}

export interface AdminFaqProductGroup {
  product: Pick<AdminProduct, "id" | "name" | "slug" | "status"> & {
    productCode: string | null;
    thumbnailUrl: string | null;
    thumbnailAlt: string | null;
  };
  faq: AdminProductFaq;
}

export interface AdminFaqProductPage {
  items: AdminFaqProductGroup[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminFaqProductQuery {
  search?: string;
  mode?: AdminFaqMode;
  productId?: string;
  updatedSince?: string;
  page?: number;
  pageSize?: number;
}

/** "Needs attention" presets: the value filters the list AND names its counter. */
export const ADMIN_PRODUCT_ATTENTION = [
  "missing_media",
  "no_priced_sku",
  "incomplete_shipping",
  "stale_draft",
  "low_stock",
] as const;
export type AdminProductAttention = (typeof ADMIN_PRODUCT_ATTENTION)[number];

/** Server-aggregated list counters (the list itself is paginated). */
export interface AdminProductCounts {
  status: { all: number; active: number; draft: number; disabled: number };
  attention: Record<AdminProductAttention, number>;
}

export type AdminMediaKind = "IMAGE" | "VIDEO" | "GIF";

export interface AdminProductMediaReport {
  productId: string;
  productName: string;
  productSlug: string;
  generatedAt: string;
  assets: Array<{
    url: string;
    kind: AdminMediaKind;
    scope: "gallery" | "detail" | "card";
    /** 1-based place in the gallery/detail list; cover=1, hover=2 for card media. */
    position: number;
    variantName?: string;
    slot?: "cover" | "hover";
    bytes: number | null;
    status: "ok" | "attention" | "unknown";
  }>;
  totals: {
    count: number;
    imageCount: number;
    videoCount: number;
    gifCount: number;
    sourceBytes: number;
    unknownCount: number;
    largestBytes: number | null;
  };
  grade: {
    value: "A" | "B" | "C";
    reasons: Array<{ code: "TOTAL" | "VIDEO" | "GIF" | "IMAGE"; mb: number }>;
  };
  rum: {
    windowDays: number;
    sampleCount: number;
    mobile: AdminProductMediaRumStats;
    desktop: AdminProductMediaRumStats;
    all: AdminProductMediaRumStats;
  };
}

export interface AdminProductMediaRumStats {
  samples: number;
  lcpMs: number | null;
  initialMediaBytes: number | null;
  mediaBytes: number | null;
  totalBytes: number | null;
}

export interface AdminProduct {
  id: string;
  name: string;
  slug: string;
  /** Internal, operator-facing product number ("P-000001"); never on the storefront. */
  productCode: string | null;
  /**
   * Active option-group names, list responses only. The list never carries a
   * product's full catalog graph — that stays a per-product `getProduct` call.
   */
  activeOptionNames?: string[];
  description: string | null;
  /** First-screen one-line selling point under the H1; null/empty hides it. */
  tagline: string | null;
  seoTitle?: string | null;
  metaDescription?: string | null;
  categoryId: string;
  status: ProductStatus;
  room: string | null;
  internalRole: string | null;
  solutions: string[];
  width: number | null;
  height: number | null;
  depth: number | null;
  foldedWidth: number | null;
  foldedHeight: number | null;
  foldedDepth: number | null;
  /** Structured specifications; features is one entry per line. */
  materials: string | null;
  features: string | null;
  /** Whole-block switch for the PDP "Why You’ll Love It" list. */
  highlightsVisible?: boolean;
  /** PDP presentation; optional while talking to a pre-migration API. */
  sellingPointsVisibility?: SellingPointsVisibility;
  pdpBannerEnabled?: boolean;
  pdpBannerCountdownEnabled?: boolean;
  pdpBannerText?: string | null;
  pdpBannerBackground?: string | null;
  pdpBannerTextColor?: string | null;
  testDataTag?: TestDataTag | null;
  testDataNote?: string | null;
  /** List responses only: ACTIVE product with an ACTIVE SKU at ≤3 available. */
  lowStock?: boolean;
  createdAt: string;
  updatedAt: string;
  // Product scalar columns are always returned (findUnique/include), even
  // though the legacy AdminVariant shape below does not expose the graph.
  catalogGraphVersion: number;
  defaultDisplayVariantId: string | null;
  images: AdminProductImage[];
  detailBlocks: AdminDetailBlock[];
  faq?: AdminProductFaq;
  // Legacy rows use the free-form AdminVariant; graph-aware payloads carry
  // AdminGraphVariant (combinationKey + option-value assignments).
  variants: (AdminVariant | AdminGraphVariant)[];
  // Present only on graph-aware payloads: catalog-graph PATCH responses carry
  // every option/value row (including inactive) and the full scoped media set.
  options?: AdminOption[];
  media?: AdminGraphMedia[];
}

// --- typed catalog graph (served by CatalogGraphService payloads) ------------

export type AdminOptionKind = "COLOR" | "SIZE" | "MATERIAL" | "STYLE";
export type AdminOptionPresentation = "IMAGE" | "SWATCH" | "TEXT";

export interface AdminOptionValue {
  id: string;
  label: string;
  position: number;
  swatchHex: string | null;
  thumbnailUrl: string | null;
  thumbnailAlt: string | null;
  isActive: boolean;
}

export interface AdminOption {
  id: string;
  kind: AdminOptionKind;
  name: string;
  position: number;
  presentation: AdminOptionPresentation;
  isMediaDriver: boolean;
  isActive: boolean;
  values: AdminOptionValue[];
}

export interface AdminVariantAssignment {
  optionId: string;
  optionValueId: string;
}

/** SKU inside the graph snapshot: same legacy fields plus its supplier ref. */
export type AdminGraphSku = AdminSku & { supplierId: string | null };

export interface AdminGraphVariant {
  id: string;
  /** Server-derived display name (rebuilt from value labels on every save). */
  name: string;
  position: number;
  combinationKey: string | null;
  cardMedia?: VariantCardMedia | null;
  optionValues: AdminVariantAssignment[];
  sku: AdminGraphSku | null;
  /** True when carts/orders/reservations/scoped media reference the variant. */
  hasReferences?: boolean;
}

export interface AdminGraphMedia {
  id: string;
  url: string;
  type: "IMAGE" | "VIDEO";
  altText: string | null;
  sortOrder: number;
  isScene?: boolean;
  optionValueId: string | null;
  variantId: string | null;
}

/**
 * One settled entry of PUT /admin/inventory/stock/batch (input order). A
 * failing row carries the backend message but never aborts the batch.
 */
export type AdminStockBatchResult =
  | { skuId: string; ok: true; onHand: number; reserved: number; available: number }
  | { skuId: string; ok: false; error: string };

export type AdminStockStageBatchResult =
  | {
      skuId: string;
      ok: true;
      salesStage: SalesStage;
      trialOrderLimit: number | null;
      expectedArrivalDate: string | null;
    }
  | { skuId: string; ok: false; error: string };

/**
 * The typed option graph embedded in graph-aware admin product payloads.
 * Mirrors the backend's CatalogGraphService snapshot (options/values include
 * inactive rows; media includes every scope).
 */
export interface AdminCatalogGraph {
  catalogGraphVersion: number;
  defaultDisplayVariantId: string | null;
  options: AdminOption[];
  variants: AdminGraphVariant[];
  media: AdminGraphMedia[];
}

/** Raw ProductReview row (admin endpoints return the unscoped Prisma row). */
export interface AdminReview {
  id: string;
  productId: string;
  source: "ADMIN" | "CUSTOMER";
  authorName: string;
  location: string | null;
  rating: number;
  title: string | null;
  comment: string;
  variant: string | null;
  photos: string[];
  isVisible: boolean;
  verifiedOrderItemId: string | null;
  createdAt: string;
  updatedAt: string;
  // Present on the list endpoint (include _count); absent on create/update.
  _count?: { helpfulVotes: number; reports: number };
}

export interface AdminQuestion {
  id: string;
  productId: string;
  question: string;
  askerName: string | null;
  askerEmail: string | null;
  status: "PENDING" | "CONVERTED" | "DISMISSED";
  createdAt: string;
  product: { name: string; slug: string };
}

export interface CreateAdminReviewInput {
  authorName: string;
  location?: string;
  rating: number;
  title?: string;
  comment: string;
  // Amazon-style option descriptor, e.g. "Color: Walnut Brown | Size: S".
  variant?: string;
  photos: string[];
  isVisible: boolean;
  // ISO 8601; omit to stamp "now". Backend rejects future dates.
  createdAt?: string;
}

// PATCH mirrors updateAdminReviewSchema: every field optional; location/title/
// variant may be explicitly null to clear them.
export type UpdateAdminReviewInput = Partial<
  Omit<CreateAdminReviewInput, "location" | "title" | "variant">
> & {
  location?: string | null;
  title?: string | null;
  variant?: string | null;
};

export interface AdminReviewReport {
  id: string;
  reason: string | null;
  createdAt: string;
}

// --- landing pages ("Single Pages") ------------------------------------------

export type LandingStatus = "ACTIVE" | "DISABLED";
export type LandingEffectiveStatus = "LIVE" | "SCHEDULED" | "ENDED" | "DISABLED";

export interface AdminLandingPageRow {
  id: string;
  name: string;
  adCode: string | null;
  slug: string;
  productId: string;
  productName: string;
  titleOverride: string | null;
  status: LandingStatus;
  effectiveStatus: LandingEffectiveStatus;
  startAt: string | null;
  endAt: string | null;
  sortOrder: number;
  updatedAt: string;
  views: number;
  orders: number;
  conversionRate: number;
}

export interface LandingImageOverrideInput {
  url: string;
  altText?: string | null;
}

export interface AdminLandingPageDetail extends AdminLandingPageRow {
  imagesOverride: LandingImageOverrideInput[] | null;
  seoTitle: string | null;
  seoDescription: string | null;
  promoEnabled: boolean;
  promoHeadline: string | null;
  promoSubtext: string | null;
  createdAt: string;
}

export interface LandingPageInput {
  name: string;
  slug?: string;
  titleOverride?: string | null;
  adCode?: string | null;
  imagesOverride?: LandingImageOverrideInput[] | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  promoEnabled?: boolean;
  promoHeadline?: string | null;
  promoSubtext?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  status?: LandingStatus;
  sortOrder?: number;
}

export interface PresignUploadResult {
  uploadUrl: string;
  publicUrl: string;
  key: string;
  expiresIn: number;
}

// Mirrors createAdminReviewSchema (backend): optional text fields are
// omitted, not null — the batch endpoint rejects null with a zod 400.
export interface BatchReviewInput {
  authorName: string;
  location?: string;
  rating: number;
  title?: string;
  comment: string;
  variant?: string;
  photos?: string[];
  isVisible?: boolean;
  // ISO 8601; omit to stamp "now". Rejected by the backend if in the future.
  createdAt?: string;
}

export interface BatchLineError {
  row: number;
  field: string;
  message: string;
}

export type NewsletterSubscriberStatus = "SUBSCRIBED" | "UNSUBSCRIBED";
export type NewsletterSubscribeSource = "POPUP" | "FOOTER";

export interface AdminNewsletterSubscriber {
  id: string;
  email: string;
  status: NewsletterSubscriberStatus;
  source: NewsletterSubscribeSource;
  createdAt: string;
  updatedAt: string;
  unsubscribedAt: string | null;
}

export type BackInStockStatus = "PENDING" | "SENT" | "CANCELLED";

export interface AdminBackInStockSubscription {
  id: string;
  email: string;
  phone: string | null;
  skuId: string;
  status: BackInStockStatus;
  productName: string;
  productSlug: string;
  skuCode: string;
  variantName: string;
  lastError: string | null;
  notifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type NewsletterDiscountType = "PERCENT" | "FIXED";
export type NewsletterPromotionStatus = "ACTIVE" | "ARCHIVED";

export interface AdminNewsletterPromotion {
  id: string;
  code: string;
  discountType: NewsletterDiscountType;
  discountValue: string;
  minSpend: string;
  maxUses: number | null;
  perCustomerLimit: number | null;
  validFrom: string | null;
  validUntil: string | null;
  status: NewsletterPromotionStatus;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewsletterPromotionInput {
  code: string;
  discountType: NewsletterDiscountType;
  discountValue: number;
  minSpend: number;
  maxUses: number | null;
  perCustomerLimit: number | null;
  validFrom: string | null;
  validUntil: string | null;
}

export interface NewsletterPromotionUsage {
  promotionId: string;
  effective: number;
  released: number;
  maxUses: number | null;
  perCustomerLimit: number | null;
  availability: "LIVE" | "SCHEDULED" | "EXPIRED" | "EXHAUSTED" | "ARCHIVED";
}

export type AdminPaymentMethodId = "COD" | "CARD" | "GCASH" | "BPI";

/** One method's switch, as the admin settings page shows it. */
export interface AdminPaymentMethodState {
  id: AdminPaymentMethodId;
  enabled: boolean;
  /** Whether the method COULD be switched on (gateway configured). */
  ready: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface AdminPaymentMethodsSettings {
  codEnabled: boolean;
  revision: number;
  methods: AdminPaymentMethodState[];
}

export interface AdminSiteSettings {
  id: string;
  messengerUrl: string;
  supportEmail: string;
  supportPhone: string;
  supportHours: string;
  newsletterBandEnabled: boolean;
  newsletterPopupEnabled: boolean;
  newsletterPopupDelaySeconds: number;
  newsletterOfferTitle: string;
  newsletterOfferBody: string;
  newsletterEyebrow: string;
  newsletterFormTitle: string;
  newsletterEmailPlaceholder: string;
  newsletterConsentText: string;
  hideSellingPoints: boolean;
  quickRecommendationProductIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface UpdateSiteSettingsInput {
  messengerUrl: string;
  /**
   * Footer email and hours are owned by Storefront Shell. Support phone remains
   * an optional Site Settings field for callers that still expose it.
   */
  supportPhone?: string;
  newsletterBandEnabled?: boolean;
  newsletterPopupEnabled?: boolean;
  newsletterPopupDelaySeconds?: number;
  newsletterOfferTitle?: string;
  newsletterOfferBody?: string;
  newsletterEyebrow?: string;
  newsletterFormTitle?: string;
  newsletterEmailPlaceholder?: string;
  newsletterConsentText?: string;
  hideSellingPoints?: boolean;
  quickRecommendationProductIds?: string[];
}

/** Hero appearance payload (see the backend heroStyle input contract).
 *  `undefined` on a partial update = leave stored, `null` = clear. */
export interface HeroStyleInput {
  titleOverride?: string | null;
  titleColor?: string | null;
  titleSize?: number | null;
  titleFont?: string | null;
  backgroundType?: "SOLID" | "IMAGE";
  backgroundColor?: string | null;
  backgroundImageUrl?: string | null;
  backgroundBlur?: number;
}

/** The stored HeroStyle row as the admin API returns it (null = no custom
 *  styling, i.e. the storefront draws its default centered title). */
export interface AdminHeroStyle {
  id: string;
  titleOverride: string | null;
  titleColor: string | null;
  titleSize: number | null;
  titleFont: string | null;
  backgroundType: "SOLID" | "IMAGE";
  backgroundColor: string | null;
  backgroundImageUrl: string | null;
  backgroundBlur: number;
}

export interface AdminCategoryNode {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  sortOrder: number;
  imageUrl: string | null;
  status: "ACTIVE" | "DISABLED";
  heroStyle: AdminHeroStyle | null;
  children: AdminCategoryNode[];
}

export interface AdminCollectionRow {
  id: string;
  name: string;
  slug: string;
  type: "NAVIGATION" | "MARKETING" | "SCENARIO" | "SYSTEM";
  description: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  status: "ACTIVE" | "DISABLED";
  sortOrder: number;
  heroImage: string | null;
  heroStyle: AdminHeroStyle | null;
  _count: { products: number };
}

// --- homepage CMS ------------------------------------------------------------

export type HomepageSectionType =
  | "HERO"
  | "USP"
  | "CATEGORY_TILES"
  | "PRODUCT_GRID"
  | "SOLUTIONS"
  | "PRODUCT_STORY"
  | "ROOM_INSPIRATION"
  | "UGC"
  | "BRAND_STORY"
  | "CONFIDENCE";

export interface AdminHomepageSectionProduct {
  id: string;
  productId: string;
  sortOrder: number;
  badge: string | null;
  product: {
    id: string;
    name: string;
    slug: string;
    status: ProductStatus;
  };
}

/** Raw admin row: payload is the unvalidated Json blob the per-type editors read/write. */
export interface AdminHomepageSection {
  id: string;
  type: HomepageSectionType;
  title: string | null;
  subtitle: string | null;
  enabled: boolean;
  sortOrder: number;
  payload: Record<string, unknown> | null;
  products: AdminHomepageSectionProduct[];
}

export interface SaveHomepageSectionInput {
  id?: string;
  type?: HomepageSectionType;
  title?: string | null;
  subtitle?: string | null;
  enabled: boolean;
  sortOrder: number;
  payload?: unknown;
}

export interface SetHomepageProductsRow {
  productId: string;
  sortOrder: number;
  badge?: string | null;
}

// --- homepage builder (V2 document) ------------------------------------------

/**
 * Mirrors the backend `PublishIssue` (modules/cms/homepage-document.ts). The
 * severity separates publish-blocking errors from confirmable warnings;
 * sectionId/slideId/announcementItemId carry the editor jump target when the rule located one.
 */
export type PublishIssue = {
  severity: "ERROR" | "WARNING";
  code: string;
  message: string;
  sectionId?: string;
  slideId?: string;
  entryId?: string;
  announcementItemId?: string;
};

/** A published homepage version and its status in the active publish window. */
export interface HomepageVersionMeta {
  id: string;
  versionNo: number;
  note: string | null;
  createdById: string | null;
  createdAt: string;
  publishAt: string;
  unpublishAt: string | null;
  status: "SCHEDULED" | "LIVE" | "ENDED" | "SUPERSEDED";
}

/** The editable document plus its optimistic revision and live-version summary. */
export interface HomepageDraftSnapshot {
  draft: HomepageDocument;
  draftRev: number;
  draftUpdatedAt: string;
  draftUpdatedById: string | null;
  published: { versionNo: number; publishAt: string } | null;
}

// --- request DTOs (Decimal fields send as JSON numbers; zod z.number()) ------

export interface CreateProductInput {
  name: string;
  slug: string;
  description: string | null;
  tagline?: string | null;
  seoTitle?: string | null;
  metaDescription?: string | null;
  categoryId: string;
  status: ProductStatus;
  room: string | null;
  internalRole: string | null;
  solutions: string[];
  width: number | null;
  height: number | null;
  depth: number | null;
  foldedWidth: number | null;
  foldedHeight: number | null;
  foldedDepth: number | null;
  materials?: string | null;
  features?: string | null;
  highlightsVisible?: boolean;
  sellingPointsVisibility?: SellingPointsVisibility;
  pdpBannerEnabled?: boolean;
  pdpBannerCountdownEnabled?: boolean;
  pdpBannerText?: string | null;
  pdpBannerBackground?: string | null;
  pdpBannerTextColor?: string | null;
  images: { url: string; type?: "IMAGE" | "VIDEO"; altText?: string; sortOrder?: number; isScene?: boolean }[];
  detailBlocks: {
    type: "IMAGE" | "VIDEO";
    url: string;
    altText?: string;
    heading?: string;
    intro?: string;
    sortOrder?: number;
    optionValueId?: string;
    variantId?: string;
    groupKey?: string;
  }[];
  variants: {
    name: string;
    position?: number;
    cardMedia?: VariantCardMedia | null;
    sku?: {
      skuCode: string;
      status?: "ACTIVE" | "DISABLED";
      isBundle?: boolean;
      price?: number;
      compareAtPrice?: number;
      supplierId?: string | null;
      supplierSku?: string;
      supplierCost?: number;
      costCurrency?: string;
      landedCost?: number;
      productWidth?: number | null;
      productHeight?: number | null;
      productDepth?: number | null;
      productWeight?: number;
      packageWidth?: number;
      packageHeight?: number;
      packageDepth?: number;
      packageWeight?: number;
      volumetricWeight?: number;
    };
  }[];
  faq?: {
    mode: AdminFaqMode;
    items: AdminFaqItem[];
    expectedVersion: number;
  };
}

export interface CreateCategoryInput {
  name: string;
  slug: string;
  parentId?: string | null;
  sortOrder?: number;
  imageUrl?: string | null;
  status?: "ACTIVE" | "DISABLED";
  heroStyle?: HeroStyleInput | null;
}

// --- product update payload (PATCH /admin/products/:id) ----------------------

/**
 * Wire patch accepted by the backend catalogGraphPatchSchema
 * (dto/catalog-graph.dto.ts). Row refs are `{id}` for persisted rows and
 * `{clientKey}` for request-created rows.
 */
export interface WireEntityRef {
  id?: string;
  clientKey?: string;
}

export interface WireSkuWrite {
  skuCode: string;
  status: "ACTIVE" | "DISABLED";
  isBundle?: boolean;
  supplierId?: string | null;
  supplierSku?: string | null;
  supplierCost?: number | null;
  costCurrency?: string | null;
  landedCost?: number | null;
  price?: number | null;
  compareAtPrice?: number | null;
  productWidth?: number | null;
  productHeight?: number | null;
  productDepth?: number | null;
  productWeight?: number | null;
  packageWidth?: number | null;
  packageHeight?: number | null;
  packageDepth?: number | null;
  packageWeight?: number | null;
  volumetricWeight?: number | null;
}

export interface WireOptionValueWrite extends WireEntityRef {
  label: string;
  position: number;
  swatchHex?: string | null;
  thumbnailUrl?: string | null;
  thumbnailAlt?: string | null;
  isActive: boolean;
}

/** Full option object per backend optionWriteSchema (entityRef + fields). */
export interface WireOptionWrite extends WireEntityRef {
  kind: AdminOptionKind;
  name: string;
  position: number;
  presentation: AdminOptionPresentation;
  isMediaDriver: boolean;
  isActive: boolean;
  values: WireOptionValueWrite[];
}

export interface WireVariantWrite extends WireEntityRef {
  position: number;
  optionValueRefs: WireEntityRef[];
  cardMedia?: VariantCardMedia | null;
  sku?: WireSkuWrite | null;
}

export interface WireMediaWrite extends WireEntityRef {
  url: string;
  type: "IMAGE" | "VIDEO";
  altText?: string | null;
  sortOrder: number;
  isScene?: boolean;
  optionValueId?: string;
  optionValueClientKey?: string;
  variantId?: string;
  variantClientKey?: string;
}

export interface WireCatalogGraphPatch {
  options: WireOptionWrite[];
  variants: WireVariantWrite[];
  media: WireMediaWrite[];
  retirements: {
    optionIds: string[];
    optionValueIds: string[];
    variantIds: string[];
    mediaIds: string[];
  };
  defaultDisplayVariant?: WireEntityRef | null;
}

/**
 * PATCH body: the legacy create-shaped fields plus the typed catalog graph
 * patch and its optimistic revision (required whenever catalogGraph is sent).
 */
export type UpdateProductPayload = Partial<CreateProductInput> & {
  catalogGraph?: WireCatalogGraphPatch;
  catalogGraphVersion?: number;
};

/** Collection create/update payload. The admin UI only uses the hero fields
 *  today (the rest already exist server-side), so this stays minimal. */
export interface CreateCollectionInput {
  name: string;
  slug: string;
  type?: "NAVIGATION" | "MARKETING" | "SCENARIO" | "SYSTEM";
  description?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  heroImage?: string | null;
  status?: "ACTIVE" | "DISABLED";
  sortOrder?: number;
  productIds?: string[];
  heroStyle?: HeroStyleInput | null;
}

// --- client ------------------------------------------------------------------

function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    // Never send undefined/empty params; the server defaults page/pageSize.
    if (value !== undefined) search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export interface AdminSystemStatusService {
  name: string;
  status: string;
  restarts: number;
}

export interface AdminSystemStatusCertificate {
  subject?: string;
  san?: string[];
  notAfter?: string;
  daysRemaining?: number;
  keyMatches?: boolean;
  served?: {
    reachable?: boolean;
    notAfter?: string;
    daysRemaining?: number;
  };
}

/** Meta Conversions API outbox health (admin status page). */
export interface AdminMetaCapiStatus {
  enabled: boolean;
  pending: number;
  failed: number;
  sent24h: number;
  lastSentAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface AdminQianyiStatus {
  enabled: boolean;
  pending: number;
  failed: number;
  review: number;
  sent24h: number;
  skipped?: number;
  callbacks: number;
}

/** One catalog SKU as the Qianyi console lists it. */
export interface AdminQianyiSkuRow {
  id: string;
  skuCode: string;
  qianyiSkuCode: string | null;
  title: string;
  variantName?: string;
  imageUrl?: string | null;
  ready: boolean;
  gaps: string[];
}

export type AdminQianyiJobFilter = "all" | "todo" | "pending" | "failed" | "review" | "skipped" | "sent24h";

export interface AdminQianyiJob {
  id: string;
  kind: "PUSH_ORDER" | "CLOSE_ORDER";
  status: "PENDING" | "SENDING" | "SENT" | "FAILED" | "SKIPPED" | "CANCELLED";
  attempts: number;
  pendingReview: boolean;
  lastError: string | null;
  externalOrderNumber: string | null;
  createdAt?: string;
  sentAt?: string | null;
  updatedAt: string;
  order?: { id?: string; orderNumber: string } | null;
}

export interface AdminSystemStatus {
  generatedAt: string;
  stale: boolean;
  hostname?: string;
  certificate?: AdminSystemStatusCertificate;
  services?: AdminSystemStatusService[];  disk?: {
    totalBytes?: number;
    usedBytes?: number;
    availableBytes?: number;
    usedPercent?: number;
  };
  backup?: {
    latestFile?: string | null;
    latestAt?: string | null;
    ageHours?: number | null;
    ok?: boolean;
  };
  database?: {
    reachable?: boolean;
    sizePretty?: string;
    migrations?: number;
  };
  uploads?: {
    files?: number;
    pretty?: string;
  };
  alert?: {
    lastCheckAt?: string | null;
    lastResult?: string | null;
  };
}

export interface AdminAccessErrorRow {
  code: number;
  path: string;
  count: number;
  firstAt: string | null;
  lastAt: string | null;
  bot: boolean;
  sampleUa: string;
  sampleReferer: string;
}

export interface AdminAccessImageInfo {
  file: string;
  width: number | null;
  productName: string | null;
  productSlug: string | null;
  kind: string | null;
}

export interface AdminAccessSlowRequest {
  ms: number;
  uri: string;
  status: number;
  cache: string;
  referer: string;
  traffic: "human" | "bot" | "warmup";
  image: AdminAccessImageInfo | null;
}

export interface AdminAccessReport {
  generatedAt: string;
  stale: boolean;
  windowLines: number;
  windowFirstAt: string | null;
  windowLastAt: string | null;
  requests: number;
  traffic: { human: number; bot: number; warmup: number };
  status5xx: number;
  status4xx: number;
  errorRate5xx: number | null;
  images: {
    requests: number;
    hit: number;
    miss: number;
    hitRate: number | null;
    realHitRate: number | null;
    warmupRequests: number;
  };
  top5xxPaths: [string, number][];
  errors: AdminAccessErrorRow[];
  slowest: AdminAccessSlowRequest[];
  statusCounts: Record<string, number>;
}

// --- team members (admin RBAC) -----------------------------------------------

export type AdminRoleCode =
  | "SUPER_ADMIN"
  | "ADMIN"
  | "OPTIMIZER"
  | "CONFIRMOR"
  | "WAREHOUSE"
  | "FINANCE";

export type AdminUserStatus = "ACTIVE" | "DISABLED";

export interface AdminRole {
  code: AdminRoleCode;
  name: string;
  description: string | null;
  /** Every permission the role grants; several roles union to a wider set. */
  permissionCodes: string[];
}

export interface AdminPdpBannerHistoryEntry {
  id: string;
  text: string;
  background: string;
  textColor: string;
  useCount: number;
  lastUsedAt: string;
  createdAt: string;
}

export interface AdminTeamMember {
  id: string;
  name: string;
  email: string;
  status: AdminUserStatus;
  createdAt: string;
  updatedAt: string;
  roles: { role: { code: AdminRoleCode; name: string } }[];
}

function warehouseProfileInput(
  input: AdminJtWarehouseProfileInput,
): AdminJtWarehouseProfileInput {
  return {
    status: input.status,
    currency: input.currency,
    paymentType: input.paymentType,
    expressType: input.expressType,
    deliveryType: input.deliveryType,
    goodsType: input.goodsType,
    sendProvince: input.sendProvince,
    sendCity: input.sendCity,
    sendArea: input.sendArea,
    senderName: input.senderName,
    senderPhone: input.senderPhone,
    senderAddress: input.senderAddress,
    senderPostalCode: input.senderPostalCode,
  };
}

function addressMappingInput(
  input: AdminJtAddressMappingInput,
): AdminJtAddressMappingInput {
  return {
    psgcProvince: input.psgcProvince,
    psgcCity: input.psgcCity,
    psgcBarangay: input.psgcBarangay,
    jtProvince: input.jtProvince,
    jtCity: input.jtCity,
    jtArea: input.jtArea,
    status: input.status,
  };
}

export const adminApi = {
  listCheckoutDrafts: (p: {
    search?: string;
    productSearch?: string;
    status?: "OPEN" | "CONVERTED";
    followUpStatus?: CheckoutDraftFollowUpStatus | "UNFOLLOWED";
    assigneeId?: string;
    dueOnly?: boolean;
    page?: number;
    pageSize?: number;
  }): Promise<Paged<AdminCheckoutDraftSummary>> =>
    adminAuthedFetch<Paged<AdminCheckoutDraftSummary>>(
      `/api/v1/admin/checkout-drafts${buildQuery({
        search: p.search,
        productSearch: p.productSearch,
        status: p.status,
        followUpStatus: p.followUpStatus,
        assigneeId: p.assigneeId,
        dueOnly: p.dueOnly ? "true" : undefined,
        page: p.page,
        pageSize: p.pageSize,
      })}`,
    ),

  followUpCheckoutDraft: (
    id: string,
    input: {
      status: CheckoutDraftFollowUpStatus;
      assigneeId?: string | null;
      nextFollowUpAt?: string | null;
      note?: string | null;
    },
  ): Promise<AdminCheckoutDraftSummary> =>
    adminAuthedFetch<AdminCheckoutDraftSummary>(
      `/api/v1/admin/checkout-drafts/${encodeURIComponent(id)}/follow-up`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  getCheckoutDraft: (id: string): Promise<AdminCheckoutDraftDetail> =>
    adminAuthedFetch<AdminCheckoutDraftDetail>(
      `/api/v1/admin/checkout-drafts/${encodeURIComponent(id)}`,
    ),

  checkoutDraftRisk: (id: string, phone?: string): Promise<AdminDraftRisk> =>
    adminAuthedFetch(`/api/v1/admin/orders/checkout-drafts/${encodeURIComponent(id)}/risk${buildQuery({ phone })}`),

  convertCheckoutDraft: (id: string, input: {
    expectedRevision: number;
    riskReviewed: boolean;
    customer?: AdminCheckoutDraftDetail["snapshot"]["customer"];
    preferredDeliveryDate?: string | null;
    customerNote?: string | null;
  }): Promise<AdminOrderDetail> =>
    adminAuthedFetch(`/api/v1/admin/orders/checkout-drafts/${encodeURIComponent(id)}/convert`, { method: "POST", body: JSON.stringify(input) }),

  bulkOrders: (input: BulkOrderAction): Promise<{ results: BulkOrderResult[] }> =>
    adminAuthedFetch("/api/v1/admin/orders/bulk", { method: "POST", body: JSON.stringify(input) }),

  searchBundleSkus: (q: string): Promise<AdminBundleSkuCandidate[]> =>
    adminAuthedFetch<AdminBundleSkuCandidate[]>(
      `/api/v1/admin/products/bundle/sku-search${q ? `?q=${encodeURIComponent(q)}` : ""}`,
    ),

  getBundleComponents: (productId: string, skuId: string): Promise<AdminBundleDefinition> =>
    adminAuthedFetch<AdminBundleDefinition>(
      `/api/v1/admin/products/${encodeURIComponent(productId)}/bundles/${encodeURIComponent(skuId)}`,
    ),

  setBundleComponents: (
    productId: string,
    skuId: string,
    input: { expectedVersion: number; components: AdminBundleComponentInput[] },
  ): Promise<AdminBundleDefinition> =>
    adminAuthedFetch<AdminBundleDefinition>(
      `/api/v1/admin/products/${encodeURIComponent(productId)}/bundles/${encodeURIComponent(skuId)}`,
      { method: "PUT", body: JSON.stringify(input) },
    ),

  notifications: (signal?: AbortSignal): Promise<unknown> =>
    adminAuthedFetch<unknown>("/api/v1/admin/notifications", { signal }),

  notificationActivities: (signal?: AbortSignal): Promise<unknown> =>
    adminAuthedFetch<unknown>("/api/v1/admin/notifications/activities", {
      signal,
    }),

  markNotificationsRead: (input: {
    all?: boolean;
    ids?: string[];
    kinds?: string[];
  }): Promise<unknown> =>
    adminAuthedFetch<unknown>("/api/v1/admin/notifications/activities/read", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  searchAdmin: ({
    q,
    limit = 5,
    signal,
  }: {
    q: string;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<AdminSearchResponse> =>
    adminAuthedFetch<AdminSearchResponse>(
      `/api/v1/admin/search${buildQuery({ q, limit })}`,
      { signal },
    ),

  getLinkBuilderContext: (): Promise<AdminLinkBuilderContext> =>
    adminAuthedFetch<AdminLinkBuilderContext>(
      "/api/v1/admin/link-builder/context",
    ),

  getCustomer: (id: string): Promise<AdminCustomerDetail> =>
    adminAuthedFetch<AdminCustomerDetail>(
      `/api/v1/admin/customers/${encodeURIComponent(id)}`,
    ),

  listOrders: (p: {
    /** Single status or comma-separated set (workbench tab buckets). */
    status?: string;
    /** Single payment status or comma-separated set (dashboard drill-downs). */
    paymentStatus?: string;
    classification?: string;
    confirmation?: string;
    assignedTo?: string;
    risk?: string;
    search?: string;
    /** Full phone: exact customer history; partial phone: fuzzy filtering. */
    phone?: string;
    /** Product: a SKU code or part of the product name. */
    sku?: string;
    /** Optimizer AID (stable operator code). */
    aid?: string;
    /** Real Meta ad ID or the stable advertising number. */
    adId?: string;
    campaignId?: string;
    optimizerId?: string;
    /** The priority of the open verification assignment. */
    priority?: VerificationPriority;
    /** The state of the open verification assignment. */
    verification?: "none" | "pending" | "problem" | "done" | "open";
    /** The owner of the open verification assignment. */
    verifyAssigneeId?: string;
    /** The next follow-up of the open verification assignment. */
    followUp?: "overdue" | "today" | "week";
    /** Work-queue ordering. */
    sort?: "waiting" | "newest" | "verify";
    /** Payment method of the order. */
    payment?: "COD" | "AIRWALLEX" | "SUNRATE";
    /** City or province of the shipping snapshot. */
    region?: string;
    /** The work queue bucket the tab bar selects. */
    queue?: AdminOrderQueue;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paged<AdminOrderListRow>> =>
    adminAuthedFetch<Paged<AdminOrderListRow>>(
      `/api/v1/admin/orders${buildQuery({
        status: p.status,
        paymentStatus: p.paymentStatus,
        classification: p.classification,
        confirmation: p.confirmation,
        assignedTo: p.assignedTo,
        risk: p.risk,
        search: p.search,
        phone: p.phone,
        sku: p.sku,
        aid: p.aid,
        adId: p.adId,
        campaignId: p.campaignId,
        optimizerId: p.optimizerId,
        priority: p.priority,
        verification: p.verification,
        verifyAssigneeId: p.verifyAssigneeId,
        followUp: p.followUp,
        sort: p.sort,
        payment: p.payment,
        region: p.region,
        queue: p.queue,
        dateFrom: p.dateFrom,
        dateTo: p.dateTo,
        page: p.page,
        pageSize: p.pageSize,
      })}`,
    ),

  getOrder: (id: string): Promise<AdminOrderDetail> =>
    adminAuthedFetch<AdminOrderDetail>(
      `/api/v1/admin/orders/${encodeURIComponent(id)}`,
    ),

  // Bare updated Order row (no customer/items includes). The endpoint always
  // requires a decision: an empty body arrives as `{}` (the auth wrapper sets
  // a JSON content type) and is rejected, so the default is stated here.
  confirmOrder: (id: string): Promise<AdminOrderRow> =>
    adminAuthedFetch<AdminOrderRow>(
      `/api/v1/admin/orders/${encodeURIComponent(id)}/confirm`,
      { method: "POST", body: JSON.stringify({ decision: "CONFIRM" }) },
    ),

  cancelOrder: (
    id: string,
    input: { reasonCode: CancelReasonCode; note?: string },
  ): Promise<AdminOrderRow> =>
    adminAuthedFetch<AdminOrderRow>(
      `/api/v1/admin/orders/${encodeURIComponent(id)}/cancel`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  // --- Order shipments (ship flow) ---

  shipOrder: (
    id: string,
    input: {
      carrier: string;
      trackingNumber?: string;
      /** Set to JT_CARGO / JT_EXPRESS so the backend owns automatic tracking for this box. */
      trackingProvider?: "JT_CARGO" | "JT_EXPRESS" | null;
      items: { orderItemId: string; quantity: number }[];
    },
  ): Promise<{ shipmentId: string; orderStatus: string; confirmationStatus: string }> =>
    adminAuthedFetch(
      `/api/v1/admin/orders/${encodeURIComponent(id)}/ship`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  signShipment: (
    id: string,
    shipmentId: string,
  ): Promise<{ shipmentId: string; orderStatus: string; shipmentStatus?: AdminShipment["status"] }> =>
    adminAuthedFetch(
      `/api/v1/admin/orders/${encodeURIComponent(id)}/shipments/${encodeURIComponent(shipmentId)}/sign`,
      { method: "POST" },
    ),

  setShipmentCost: (
    id: string,
    shipmentId: string,
    shippingCost: string | null,
  ): Promise<AdminShipment> =>
    adminAuthedFetch<AdminShipment>(
      `/api/v1/admin/orders/${encodeURIComponent(id)}/shipments/${encodeURIComponent(shipmentId)}/shipping-cost`,
      { method: "PATCH", body: JSON.stringify({ shippingCost }) },
    ),

  recordLogisticsEvent: (    orderId: string,
    shipmentId: string,
    input: {
      normalizedStatus: AdminLogisticsEventStatus;
      externalStatus?: string;
      externalEventId?: string;
      eventTime?: string;
      province?: string;
      city?: string;
      rawPayloadReference?: string;
    },
  ): Promise<AdminLogisticsEvent> =>
    adminAuthedFetch(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/shipments/${encodeURIComponent(shipmentId)}/events`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  // --- J&T Cargo tracking and cost ---

  getJtCargoHealth: (): Promise<AdminJtCargoHealth> =>
    adminAuthedFetch("/api/v1/admin/jt-cargo/health"),

  refreshJtTrace: (
    shipmentId: string,
  ): Promise<{ shipmentId: string; refreshedAt: string; trackingNumber: string | null }> =>
    adminAuthedFetch(
      `/api/v1/admin/jt-cargo/shipments/${encodeURIComponent(shipmentId)}/refresh`,
      { method: "POST" },
    ),

  queryJtCargoOrders: (
    input: AdminJtCargoOrderQuery,
  ): Promise<AdminJtCargoOrderList> =>
    adminAuthedFetch<AdminJtCargoOrderList>(
      `/api/v1/admin/jt-cargo/orders${buildQuery({
        query: input.query,
        startDate: input.startDate,
        endDate: input.endDate,
        page: input.page,
        pageSize: input.pageSize,
      })}`,
    ),

  getJtCargoTrace: (billCode: string): Promise<AdminJtCargoTrace> =>
    adminAuthedFetch<AdminJtCargoTrace>(
      `/api/v1/admin/jt-cargo/orders/trace${buildQuery({ billCode })}`,
    ),

  getJtShipmentLabel: (shipmentId: string): Promise<AdminJtShipmentLabel> =>
    adminAuthedFetch<AdminJtShipmentLabel>(
      `/api/v1/admin/jt-cargo/shipments/${encodeURIComponent(shipmentId)}/label`,
      { method: "POST" },
    ),

  updateCodStatus: (
    orderId: string,
    input: {
      status: CodPaymentStatus;
      reference?: string | null;
      note?: string;
      paidAt?: string | null;
    },
  ): Promise<AdminCodStatusResult> =>
    adminAuthedFetch<AdminCodStatusResult>(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/cod-status`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  getCodWeeklyReportPreview: (): Promise<CodWeeklyReport> =>
    adminAuthedFetch<CodWeeklyReport>("/api/v1/admin/cod-weekly-report/preview"),

  sendCodWeeklyReport: (): Promise<CodWeeklyReportSendResult> =>
    adminAuthedFetch<CodWeeklyReportSendResult>("/api/v1/admin/cod-weekly-report/send", {
      method: "POST",
    }),

  getCodWeeklyReportHistory: (): Promise<CodWeeklyReportLog[]> =>
    adminAuthedFetch<CodWeeklyReportLog[]>(
      "/api/v1/admin/cod-weekly-report/history",
    ),

  recheckShippingCost: (orderId: string): Promise<AdminShippingCostRecheckReceipt> =>
    adminAuthedFetch(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/shipping-cost/recheck`,
      { method: "POST" },
    ),

  getJtWarehouseProfiles: (): Promise<AdminJtWarehouseProfile[]> =>
    adminAuthedFetch("/api/v1/admin/jt-cargo/warehouse-profiles"),

  updateJtWarehouseProfile: (
    warehouseId: string,
    input: AdminJtWarehouseProfileInput,
  ): Promise<AdminJtWarehouseProfile> =>
    adminAuthedFetch(
      `/api/v1/admin/jt-cargo/warehouse-profiles/${encodeURIComponent(warehouseId)}`,
      { method: "PUT", body: JSON.stringify(warehouseProfileInput(input)) },
    ),

  getJtAddressMappings: (): Promise<AdminJtAddressMapping[]> =>
    adminAuthedFetch("/api/v1/admin/jt-cargo/address-mappings"),

  saveJtAddressMapping: (
    input: AdminJtAddressMappingInput,
    id?: string,
  ): Promise<AdminJtAddressMapping> =>
    adminAuthedFetch(
      id
        ? `/api/v1/admin/jt-cargo/address-mappings/${encodeURIComponent(id)}`
        : "/api/v1/admin/jt-cargo/address-mappings",
      {
        method: id ? "PUT" : "POST",
        body: JSON.stringify(addressMappingInput(input)),
      },
    ),

  // --- RTO / return acceptance (stage 3B) ---

  acceptReturn: (
    orderId: string,
    input: {
      shipmentId: string;
      reason?: string;
      items: {
        orderItemId: string;
        quantityGood: number;
        quantityDamaged: number;
        conditionNote?: string;
      }[];
    },
  ): Promise<AdminReturnAcceptance> =>
    adminAuthedFetch(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/returns`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  // --- Warehouse handover (stage 1A) ---

  handoverSummary: (orderId: string): Promise<AdminHandoverSummary> =>
    adminAuthedFetch(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/handover`,
    ),

  recordHandover: (
    orderId: string,
    input: {
      type: "HANDED_OVER" | "REJECTED" | "WITHDRAWN";
      occurredAt?: string | null;
      reason?: string | null;
      note?: string | null;
      items: { orderItemId: string; quantity: number }[];
    },
  ): Promise<AdminHandoverEvent> =>
    adminAuthedFetch(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/handover`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  // --- Order workbench (2026-09-18 spec) ---

  confirmOrderWithDecision: (id: string, decision: { decision: "CONFIRM" | "CANCEL" | "REQUEST_INFO"; note?: string; reasonCode?: CancelReasonCode }): Promise<AdminOrderRow> =>
    adminAuthedFetch<AdminOrderRow>(
      `/api/v1/admin/orders/${encodeURIComponent(id)}/confirm`,
      { method: "POST", body: JSON.stringify(decision) },
    ),

  assignOrder: (id: string, assignedToId: string): Promise<AdminOrderRow> =>
    adminAuthedFetch<AdminOrderRow>(
      `/api/v1/admin/orders/${encodeURIComponent(id)}/assign`,
      { method: "POST", body: JSON.stringify({ assignedToId }) },
    ),

  updateOrderStatus: (id: string, status: string, comment?: string): Promise<AdminOrderRow> =>
    adminAuthedFetch<AdminOrderRow>(
      `/api/v1/admin/orders/${encodeURIComponent(id)}/status`,
      { method: "POST", body: JSON.stringify({ status, comment }) },
    ),

  editOrder: (id: string, input: { shippingAddress?: Record<string, unknown>; items?: { orderItemId?: string; skuId: string; quantity: number }[]; note?: string }): Promise<AdminOrderDetail> =>
    adminAuthedFetch<AdminOrderDetail>(
      `/api/v1/admin/orders/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  /**
   * Asks SUNRATE about a payment that is still open. The answer carries the
   * refreshed order state; the list reloads from it.
   */
  queryOrderPayment: (
    orderNumber: string,
  ): Promise<{
    orderNumber: string;
    paymentStatus: string;
    attemptStatus: string;
    lastQueryAt: string | null;
  }> =>
    adminAuthedFetch(
      `/api/v1/admin/payments/orders/${encodeURIComponent(orderNumber)}/query`,
      { method: "POST" },
    ),

  addOrderNote: (id: string, content: string, noteType?: string): Promise<AdminOrderNote> =>
    adminAuthedFetch<AdminOrderNote>(
      `/api/v1/admin/orders/${encodeURIComponent(id)}/notes`,
      { method: "POST", body: JSON.stringify({ content, noteType: noteType ?? "CUSTOMER_SERVICE" }) },
    ),

  addCustomerNote: (customerId: string, note: string, orderId?: string | null): Promise<AdminCustomerNote> =>
    adminAuthedFetch<AdminCustomerNote>(
      `/api/v1/admin/customers/${encodeURIComponent(customerId)}/notes`,
      { method: "POST", body: JSON.stringify({ note, orderId: orderId ?? null }) },
    ),

  addRiskFlag: (id: string, flagType: string, reason?: string): Promise<AdminRiskFlag> =>
    adminAuthedFetch<AdminRiskFlag>(
      `/api/v1/admin/orders/${encodeURIComponent(id)}/risk-flags`,
      { method: "POST", body: JSON.stringify({ flagType, reason }) },
    ),

  resolveRiskFlag: (flagId: string): Promise<AdminRiskFlag> =>
    adminAuthedFetch<AdminRiskFlag>(
      `/api/v1/admin/orders/risk-flags/${encodeURIComponent(flagId)}/resolve`,
      { method: "PATCH" },
    ),

  mergeOrders: (primaryOrderId: string, mergedOrderId: string, reason?: string): Promise<AdminOrderDetail> =>
    adminAuthedFetch<AdminOrderDetail>(
      `/api/v1/admin/orders/merge`,
      { method: "POST", body: JSON.stringify({ primaryOrderId, mergedOrderId, reason }) },
    ),

  listAssignees: (): Promise<{ id: string; name: string }[]> =>
    adminAuthedFetch<{ id: string; name: string }[]>(
      `/api/v1/admin/orders/assignees`,
    ),

  orderOptimizers: (): Promise<{ id: string; aid: string; name: string | null }[]> =>
    adminAuthedFetch<{ id: string; aid: string; name: string | null }[]>(
      `/api/v1/admin/orders/optimizers`,
    ),

  /** SKU search for manual order entry (sellable SKUs only). */
  skuSearch: (
    q: string,
  ): Promise<{
    total: number;
    items: {
      skuId: string;
      label: string;
      price: string | null;
      skuCode: string;
      thumbnailUrl: string | null;
    }[];
  }> =>
    adminAuthedFetch(
      `/api/v1/admin/orders/sku-search${q ? `?q=${encodeURIComponent(q)}` : ""}`,
    ),

  orderCounts: (
    p?: {
      status?: string;
      paymentStatus?: string;
      classification?: string;
      confirmation?: string;
      assignedTo?: string;
      risk?: string;
      search?: string;
      phone?: string;
      sku?: string;
      aid?: string;
      adId?: string;
      campaignId?: string;
      priority?: VerificationPriority;
      verification?: "none" | "pending" | "problem" | "done" | "open";
      verifyAssigneeId?: string;
      followUp?: "overdue" | "today" | "week";
      payment?: "COD" | "AIRWALLEX" | "SUNRATE";
      region?: string;
      dateFrom?: string;
      dateTo?: string;
    },
  ): Promise<{
    total: number;
    byStatus: Record<string, number>;
    needsReview: number;
    duplicate: number;
    /** Still in progress and not confirmed yet. */
    todo: number;
    /** The customer classification asks for a human decision. */
    recheck: number;
    /** Confirmed and waiting for the warehouse. */
    tohandover: number;
    /** Confirmed, fully handed over and waiting for the carrier. */
    toship: number;
    /** On the way. */
    shipping: number;
    /** On the way with an unresolved risk flag. */
    exception: number;
    /** Delivered. */
    signed: number;
    /** Delivered, waiting for the COD settlement. */
    codPending: number;
    cancelled: number;
    /** My open verification work. */
    mine: number;
    /** The counters of the work queue tabs. */
    queues: Record<string, number>;
  }> =>
    adminAuthedFetch(
      `/api/v1/admin/orders/counts${buildQuery({
        status: p?.status,
        paymentStatus: p?.paymentStatus,
        classification: p?.classification,
        confirmation: p?.confirmation,
        assignedTo: p?.assignedTo,
        risk: p?.risk,
        search: p?.search,
        phone: p?.phone,
        sku: p?.sku,
        aid: p?.aid,
        adId: p?.adId,
        campaignId: p?.campaignId,
        priority: p?.priority,
        verification: p?.verification,
        verifyAssigneeId: p?.verifyAssigneeId,
        followUp: p?.followUp,
        payment: p?.payment,
        region: p?.region,
        dateFrom: p?.dateFrom,
        dateTo: p?.dateTo,
      })}`,
    ),

  // --- Manual COD verification (stage 1A) ---

  orderVerification: (orderId: string): Promise<AdminVerificationState> =>
    adminAuthedFetch<AdminVerificationState>(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/verification`,
    ),

  assignVerification: (
    orderId: string,
    input: {
      assigneeId?: string | null;
      priority?: VerificationPriority;
      itemKeys?: string[];
      customItems?: { key: string; title: string }[];
      /** The person who checks a single question. */
      itemAssignees?: { itemKey: string; assigneeId: string | null }[];
      /** The handover note of a single question. */
      itemNotes?: { itemKey: string; note: string | null }[];
      note?: string | null;
      nextFollowUpAt?: string | null;
    },
  ): Promise<{ assignment: AdminVerificationAssignment; items: AdminVerificationItem[] }> =>
    adminAuthedFetch(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/verification/assign`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  setVerificationResult: (
    orderId: string,
    itemKey: string,
    input: {
      status: VerificationItemStatus;
      result?: string | null;
      note?: string | null;
      nextFollowUpAt?: string | null;
      skippedReason?: string | null;
      rev?: number;
    },
  ): Promise<AdminVerificationItem> =>
    adminAuthedFetch<AdminVerificationItem>(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/verification/${encodeURIComponent(itemKey)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  recordVerificationContact: (
    orderId: string,
    input: {
      itemKey?: string | null;
      result: string;
      channel?: "PHONE" | "WHATSAPP" | "SMS";
      nextFollowUpAt?: string | null;
      note?: string | null;
    },
  ): Promise<AdminVerificationEvent> =>
    adminAuthedFetch<AdminVerificationEvent>(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/verification/contact`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  /** Correct the order's shipping snapshot from an address question. */
  updateVerificationAddress: (
    orderId: string,
    input: {
      fullName: string;
      phone: string;
      province: string;
      city: string;
      barangay?: string | null;
      postalCode?: string | null;
      streetAddress: string;
      landmark?: string | null;
    },
  ): Promise<AdminVerificationState> =>
    adminAuthedFetch<AdminVerificationState>(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/verification/address`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  bulkAssignVerification: (
    ids: string[],
    input: {
      assigneeId: string;
      priority?: VerificationPriority;
      itemKeys: string[];
      customItems?: { key: string; title: string }[];
      note?: string | null;
    },
  ): Promise<{ results: BulkOrderResult[] }> =>
    adminAuthedFetch(`/api/v1/admin/orders/bulk/verification-assign`, {
      method: "POST",
      body: JSON.stringify({ ids, ...input }),
    }),

  verificationTemplates: (): Promise<AdminVerificationTemplates> =>
    adminAuthedFetch<AdminVerificationTemplates>(
      `/api/v1/admin/orders/verification/templates`,
    ),

  /** Every order of one phone number, with the signature rate. */
  customerOrderHistory: (phone: string): Promise<AdminCustomerOrderHistory> =>
    adminAuthedFetch<AdminCustomerOrderHistory>(
      `/api/v1/admin/orders/customer-history${buildQuery({ phone })}`,
    ),

  /** Manual order entry (phone orders) — reuses the storefront checkout payload. */
  createOrder: (input: {
    customer: {
      name: string;
      phone: string;
      province: string;
      city: string;
      barangay?: string | null;
      postalCode?: string | null;
      streetAddress: string;
      landmark?: string | null;
    };
    items: { skuId: string; quantity: number }[];
    preferredDeliveryDate?: string | null;
    customerNote?: string | null;
    /** Older draft-create callers: the server routes this through confirmed draft conversion. */
    checkoutDraftId?: string;
  }): Promise<AdminOrderRow> =>
    adminAuthedFetch<AdminOrderRow>(`/api/v1/admin/orders`, {
      method: "POST",
      body: JSON.stringify({
        ...input,
        attribution: { sourceType: "OTHER" },
      }),
    }),

  listFaqProducts: (
    p: AdminFaqProductQuery = {},
  ): Promise<AdminFaqProductPage> =>
    adminAuthedFetch<AdminFaqProductPage>(
      `/api/v1/admin/faq/products${buildQuery({
        search: p.search,
        mode: p.mode,
        productId: p.productId,
        updatedSince: p.updatedSince,
        page: p.page,
        pageSize: p.pageSize,
      })}`,
    ),

  /** PDP banners previously saved on any product, most recent first. */
  listPdpBannerHistory: (): Promise<AdminPdpBannerHistoryEntry[]> =>
    adminAuthedFetch<AdminPdpBannerHistoryEntry[]>(
      "/api/v1/admin/products/pdp-banner-history",
    ),

  listProducts: (p: {
    search?: string;
    status?: ProductStatus;
    categoryId?: string;
    attention?: AdminProductAttention;
    page?: number;
    pageSize?: number;
  }): Promise<Paged<AdminProduct>> =>
    adminAuthedFetch<Paged<AdminProduct>>(
      `/api/v1/admin/products${buildQuery({
        search: p.search,
        status: p.status,
        categoryId: p.categoryId,
        attention: p.attention,
        page: p.page,
        pageSize: p.pageSize,
      })}`,
    ),

  /**
   * List counters, aggregated server-side. The list itself is paginated, so a
   * count derived from the visible page would be wrong.
   */
  productCounts: (): Promise<AdminProductCounts> =>
    adminAuthedFetch<AdminProductCounts>("/api/v1/admin/products/counts"),

  getProduct: (id: string): Promise<AdminProduct> =>
    adminAuthedFetch<AdminProduct>(
      `/api/v1/admin/products/${encodeURIComponent(id)}`,
    ),

  getProductMediaReport: (id: string): Promise<AdminProductMediaReport> =>
    adminAuthedFetch<AdminProductMediaReport>(
      `/api/v1/admin/products/${encodeURIComponent(id)}/media-report`,
    ),

  getSharedFaq: (): Promise<AdminSharedFaq> =>
    adminAuthedFetch<AdminSharedFaq>("/api/v1/admin/faq/shared"),

  /**
   * Read-only shared-library preview for the product editor. Separate from the
   * management endpoint so PRODUCT_MANAGE operators can see what a product
   * renders without holding PRODUCT_FAQ_SHARED_MANAGE.
   */
  getSharedFaqPreview: (): Promise<{ items: AdminFaqItem[] }> =>
    adminAuthedFetch<{ items: AdminFaqItem[] }>(
      "/api/v1/admin/faq/shared/preview",
    ),

  /**
   * Read-only product list for choosing a targeted shared-FAQ audience. It is
   * served under the shared-FAQ permission so an FAQ operator never needs (and
   * never gains) PRODUCT_MANAGE. `ids` re-labels an existing selection.
   */
  listFaqPickProducts: (p: {
    search?: string;
    ids?: string[];
    page?: number;
    pageSize?: number;
  }): Promise<Paged<AdminFaqProductCandidate>> =>
    adminAuthedFetch<Paged<AdminFaqProductCandidate>>(
      `/api/v1/admin/faq/shared/products${buildQuery({
        search: p.search,
        ids: p.ids?.join(","),
        page: p.page,
        pageSize: p.pageSize,
      })}`,
    ),

  previewSharedFaqImpact: (input: {
    items: AdminFaqItem[];
    expectedVersion: number;
  }): Promise<AdminSharedFaqImpact> =>
    adminAuthedFetch<AdminSharedFaqImpact>(
      "/api/v1/admin/faq/shared/impact",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),

  updateSharedFaq: (input: {
    items: AdminFaqItem[];
    expectedVersion: number;
  }): Promise<{ version: number }> =>
    adminAuthedFetch<{ version: number }>("/api/v1/admin/faq/shared", {
      method: "PUT",
      body: JSON.stringify(input),
    }),

  createProduct: (input: CreateProductInput): Promise<AdminProduct> =>
    adminAuthedFetch<AdminProduct>("/api/v1/admin/products", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateProduct: (
    id: string,
    input: UpdateProductPayload,
  ): Promise<AdminProduct> =>
    adminAuthedFetch<AdminProduct>(
      `/api/v1/admin/products/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  /** Inline "test data note" edit from the products list. */
  setProductTestData: (
    id: string,
    input: { tag: TestDataTag | null; note: string | null },
  ): Promise<{
    id: string;
    testDataTag: TestDataTag | null;
    testDataNote: string | null;
  }> =>
    adminAuthedFetch(
      `/api/v1/admin/products/${encodeURIComponent(id)}/test-data`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  listSuppliers: (): Promise<AdminSupplier[]> =>
    adminAuthedFetch<AdminSupplier[]>("/api/v1/admin/suppliers"),

  createSupplier: (input: SupplierInput): Promise<AdminSupplier> =>
    adminAuthedFetch<AdminSupplier>("/api/v1/admin/suppliers", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateSupplier: (
    id: string,
    input: Partial<SupplierInput>,
  ): Promise<AdminSupplier> =>
    adminAuthedFetch<AdminSupplier>(
      `/api/v1/admin/suppliers/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  deleteProduct: (id: string): Promise<{ ok: boolean }> =>
    adminAuthedFetch<{ ok: boolean }>(
      `/api/v1/admin/products/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),

  bulkSetProductStatus: (
    ids: string[],
    status: "ACTIVE" | "DISABLED",
  ): Promise<{ updated: number; notFound: number }> =>
    adminAuthedFetch<{ updated: number; notFound: number }>(
      "/api/v1/admin/products/bulk-status",
      { method: "POST", body: JSON.stringify({ ids, status }) },
    ),

  bulkSetPdpBanner: (
    ids: string[],
    banner: {
      text: string;
      background: string;
      textColor?: string | null;
      countdownEnabled?: boolean;
    } | null,
  ): Promise<{ updated: number; notFound: number }> =>
    adminAuthedFetch<{ updated: number; notFound: number }>(
      "/api/v1/admin/products/bulk-pdp-banner",
      { method: "POST", body: JSON.stringify({ ids, banner }) },
    ),

  // --- product reviews (cold-start admin moderation) ----------------------

  listProductReviews: (productId: string): Promise<AdminReview[]> =>
    adminAuthedFetch<AdminReview[]>(
      `/api/v1/admin/products/${encodeURIComponent(productId)}/reviews`,
    ),

  createProductReview: (
    productId: string,
    input: CreateAdminReviewInput,
  ): Promise<AdminReview> =>
    adminAuthedFetch<AdminReview>(
      `/api/v1/admin/products/${encodeURIComponent(productId)}/reviews`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  updateReview: (id: string, input: UpdateAdminReviewInput): Promise<AdminReview> =>
    adminAuthedFetch<AdminReview>(
      `/api/v1/admin/reviews/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  // Backend returns 2xx with an empty body (adminRemove resolves void).
  deleteReview: (id: string): Promise<void> =>
    adminAuthedFetch<void>(
      `/api/v1/admin/reviews/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),

  listReviewReports: (id: string): Promise<AdminReviewReport[]> =>
    adminAuthedFetch<AdminReviewReport[]>(
      `/api/v1/admin/reviews/${encodeURIComponent(id)}/reports`,
    ),

  clearReviewReports: (id: string): Promise<{ cleared: number }> =>
    adminAuthedFetch<{ cleared: number }>(
      `/api/v1/admin/reviews/${encodeURIComponent(id)}/reports`,
      { method: "DELETE" },
    ),

  // --- customer questions ("Ask a question" inbox) ------------------------

  listQuestions: (params?: {
    status?: "PENDING" | "CONVERTED" | "DISMISSED";
    productId?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paged<AdminQuestion>> => {
    const q = new URLSearchParams();
    if (params?.status) q.set("status", params.status);
    if (params?.productId) q.set("productId", params.productId);
    if (params?.page) q.set("page", String(params.page));
    if (params?.pageSize) q.set("pageSize", String(params.pageSize));
    return adminAuthedFetch<Paged<AdminQuestion>>(
      `/api/v1/admin/questions?${q.toString()}`,
    );
  },

  convertQuestion: (id: string, answer: string): Promise<{ ok: boolean }> =>
    adminAuthedFetch<{ ok: boolean }>(
      `/api/v1/admin/questions/${encodeURIComponent(id)}/convert`,
      { method: "POST", body: JSON.stringify({ answer }) },
    ),

  dismissQuestion: (id: string): Promise<{ ok: boolean }> =>
    adminAuthedFetch<{ ok: boolean }>(
      `/api/v1/admin/questions/${encodeURIComponent(id)}/dismiss`,
      { method: "POST", body: "{}" },
    ),

  listCategories: (): Promise<AdminCategoryNode[]> =>
    adminAuthedFetch<AdminCategoryNode[]>("/api/v1/admin/categories"),

  createCategory: (input: CreateCategoryInput): Promise<AdminCategoryNode> =>
    adminAuthedFetch<AdminCategoryNode>("/api/v1/admin/categories", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateCategory: (
    id: string,
    input: Partial<CreateCategoryInput>,
  ): Promise<AdminCategoryNode> =>
    adminAuthedFetch<AdminCategoryNode>(
      `/api/v1/admin/categories/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  deleteCategory: (id: string): Promise<{ ok: boolean }> =>
    adminAuthedFetch<{ ok: boolean }>(
      `/api/v1/admin/categories/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),

  adjustStock: (input: {
    skuId: string;
    quantity: number;
    reason?: string | null;
  }): Promise<{ onHand: number; reserved: number; available: number }> =>
    adminAuthedFetch<{ onHand: number; reserved: number; available: number }>(
      "/api/v1/admin/inventory/adjust",
      { method: "POST", body: JSON.stringify(input) },
    ),

  /**
   * Absolute stock set used by the product form. Idempotent: the service turns
   * the target into the same MANUAL_ADJUSTMENT movement the delta endpoint
   * writes, so a stale form value cannot corrupt the count the way a
   * client-computed delta would.
   */
  setStock: (input: {
    skuId: string;
    onHand: number;
    reason?: string | null;
  }): Promise<{ onHand: number; reserved: number; available: number }> =>
    adminAuthedFetch<{ onHand: number; reserved: number; available: number }>(
      "/api/v1/admin/inventory/stock",
      { method: "PUT", body: JSON.stringify(input) },
    ),

  /**
   * Bounded batch of absolute sets (Phase B of the product form's two-phase
   * save). Results come back in input order with a per-SKU settled outcome: a
   * failing row carries its message but never aborts the batch, so callers
   * resubmit only the failed rows. Ids must be REAL SKU ids — client keys
   * from the graph patch are resolved before this call.
   */
  setStockBatch: (
    input: {
      skuId: string;
      onHand: number;
      reason?: string | null;
    }[],
  ): Promise<AdminStockBatchResult[]> =>
    adminAuthedFetch<AdminStockBatchResult[]>(
      "/api/v1/admin/inventory/stock/batch",
      { method: "PUT", body: JSON.stringify(input) },
    ),

  updateSkuStage: (
    skuId: string,
    input: {
      salesStage: SalesStage;
      trialOrderLimit?: number | null;
      expectedArrivalDate?: string | null;
    },
  ): Promise<{
    skuId: string;
    salesStage: SalesStage;
    trialOrderLimit: number | null;
    expectedArrivalDate: string | null;
  }> =>
    adminAuthedFetch(
      `/api/v1/admin/inventory/skus/${encodeURIComponent(skuId)}/stage`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  updateSkuStageBatch: (
    skuIds: string[],
    input: {
      salesStage: SalesStage;
      trialOrderLimit?: number | null;
      expectedArrivalDate?: string | null;
    },
  ): Promise<AdminStockStageBatchResult[]> =>
    adminAuthedFetch("/api/v1/admin/inventory/skus/stage/batch", {
      method: "POST",
      body: JSON.stringify({ skuIds, ...input }),
    }),

  createStockPlan: (
    skuId: string,
    input: {
      kind: "PURCHASE" | "REPLENISHMENT";
      quantity: number;
      expectedArrivalDate?: string | null;
      note?: string | null;
      qianyiPurchaseOrderNo?: string | null;
    },
  ): Promise<AdminStockPlan> =>
    adminAuthedFetch<AdminStockPlan>(
      `/api/v1/admin/inventory/skus/${encodeURIComponent(skuId)}/plans`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  updateStockPlan: (
    planId: string,
    input: {
      quantity?: number;
      expectedArrivalDate?: string | null;
      note?: string | null;
    },
  ): Promise<AdminStockPlan> =>
    adminAuthedFetch<AdminStockPlan>(
      `/api/v1/admin/inventory/plans/${encodeURIComponent(planId)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  cancelStockPlan: (planId: string): Promise<AdminStockPlan> =>
    adminAuthedFetch<AdminStockPlan>(
      `/api/v1/admin/inventory/plans/${encodeURIComponent(planId)}/cancel`,
      { method: "POST" },
    ),

  receiveStockPlan: (
    planId: string,
    quantity: number,
  ): Promise<AdminStockPlan> =>
    adminAuthedFetch<AdminStockPlan>(
      `/api/v1/admin/inventory/plans/${encodeURIComponent(planId)}/receive`,
      { method: "POST", body: JSON.stringify({ quantity }) },
    ),

  // --- collections (membership management) --------------------------------
  // PATCH /admin/collections/:id { productIds } REPLACES the full membership
  // (service deleteMany + createMany, sortOrder = array index), so callers
  // must always submit the complete ordered id list.

  listCollections: (): Promise<Paged<AdminCollectionRow>> =>
    adminAuthedFetch<Paged<AdminCollectionRow>>(
      "/api/v1/admin/collections?page=1&pageSize=100",
    ),

  setCollectionProducts: (
    id: string,
    productIds: string[],
  ): Promise<AdminCollectionRow> =>
    adminAuthedFetch<AdminCollectionRow>(
      `/api/v1/admin/collections/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify({ productIds }) },
    ),

  /** Partial update; `heroStyle: null` clears the stored style, omitting it
   *  leaves it untouched. */
  updateCollection: (
    id: string,
    input: Partial<CreateCollectionInput>,
  ): Promise<AdminCollectionRow> =>
    adminAuthedFetch<AdminCollectionRow>(
      `/api/v1/admin/collections/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  // --- product landing pages ("Single Pages") -----------------------------

  listLandingPages: (p: {
    search?: string;
    status?: LandingStatus;
    effectiveStatus?: LandingEffectiveStatus;
    productId?: string;
    dateFrom?: string;
    dateTo?: string;
    sortBy?: "updatedAt" | "title";
    sortDir?: "asc" | "desc";
    page?: number;
    pageSize?: number;
  }): Promise<Paged<AdminLandingPageRow>> =>
    adminAuthedFetch<Paged<AdminLandingPageRow>>(
      `/api/v1/admin/landing-pages${buildQuery({
        search: p.search,
        status: p.status,
        effectiveStatus: p.effectiveStatus,
        productId: p.productId,
        dateFrom: p.dateFrom,
        dateTo: p.dateTo,
        sortBy: p.sortBy,
        sortDir: p.sortDir,
        page: p.page,
        pageSize: p.pageSize,
      })}`,
    ),

  listProductLandingPages: (productId: string): Promise<AdminLandingPageDetail[]> =>
    adminAuthedFetch<AdminLandingPageDetail[]>(
      `/api/v1/admin/products/${encodeURIComponent(productId)}/landing-pages`,
    ),

  createLandingPage: (
    productId: string,
    input: LandingPageInput,
  ): Promise<AdminLandingPageDetail> =>
    adminAuthedFetch<AdminLandingPageDetail>(
      `/api/v1/admin/products/${encodeURIComponent(productId)}/landing-pages`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  updateLandingPage: (
    id: string,
    input: Partial<LandingPageInput>,
  ): Promise<AdminLandingPageDetail> =>
    adminAuthedFetch<AdminLandingPageDetail>(
      `/api/v1/admin/landing-pages/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  deleteLandingPage: (id: string): Promise<void> =>
    adminAuthedFetch<void>(`/api/v1/admin/landing-pages/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  bulkTitleLandingPages: (
    ids: string[],
    titleOverride: string,
  ): Promise<{ updated: number }> =>
    adminAuthedFetch<{ updated: number }>("/api/v1/admin/landing-pages/bulk-title", {
      method: "POST",
      body: JSON.stringify({ ids, titleOverride }),
    }),

  batchCreateReviews: (
    productId: string,
    items: BatchReviewInput[],
  ): Promise<{ created: number }> =>
    adminAuthedFetch<{ created: number }>(
      `/api/v1/admin/products/${encodeURIComponent(productId)}/reviews/batch`,
      { method: "POST", body: JSON.stringify({ items }) },
    ),

  // --- newsletter subscribers and promotions -------------------------------

  listNewsletterSubscribers: (params: {
    page: number;
    pageSize: number;
    status?: NewsletterSubscriberStatus;
    source?: NewsletterSubscribeSource;
  }): Promise<Paged<AdminNewsletterSubscriber>> => {
    const query = new URLSearchParams({
      page: String(params.page),
      pageSize: String(params.pageSize),
    });
    if (params.status) query.set("status", params.status);
    if (params.source) query.set("source", params.source);
    return adminAuthedFetch<Paged<AdminNewsletterSubscriber>>(
      `/api/v1/admin/newsletter/subscribers?${query.toString()}`,
    );
  },

  exportNewsletterSubscribers: (): Promise<string> =>
    adminAuthedText("/api/v1/admin/newsletter/subscribers/export"),

  updateNewsletterSubscriber: (
    id: string,
    status: NewsletterSubscriberStatus,
  ): Promise<AdminNewsletterSubscriber> =>
    adminAuthedFetch<AdminNewsletterSubscriber>(
      `/api/v1/admin/newsletter/subscribers/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify({ status }) },
    ),

  listBackInStockSubscriptions: (params: {
    page: number;
    pageSize: number;
    status?: BackInStockStatus;
  }): Promise<Paged<AdminBackInStockSubscription>> => {
    const query = new URLSearchParams({
      page: String(params.page),
      pageSize: String(params.pageSize),
    });
    if (params.status) query.set("status", params.status);
    return adminAuthedFetch<Paged<AdminBackInStockSubscription>>(
      `/api/v1/admin/newsletter/back-in-stock?${query.toString()}`,
    );
  },

  resendBackInStockSubscription: (
    id: string,
  ): Promise<AdminBackInStockSubscription> =>
    adminAuthedFetch<AdminBackInStockSubscription>(
      `/api/v1/admin/newsletter/back-in-stock/${encodeURIComponent(id)}/resend`,
      { method: "POST" },
    ),

  listNewsletterPromotions: (): Promise<AdminNewsletterPromotion[]> =>
    adminAuthedFetch<AdminNewsletterPromotion[]>(
      "/api/v1/admin/newsletter/promotions",
    ),

  createNewsletterPromotion: (
    input: NewsletterPromotionInput,
  ): Promise<AdminNewsletterPromotion> =>
    adminAuthedFetch<AdminNewsletterPromotion>(
      "/api/v1/admin/newsletter/promotions",
      { method: "POST", body: JSON.stringify(input) },
    ),

  updateNewsletterPromotion: (
    id: string,
    input: Partial<NewsletterPromotionInput>,
  ): Promise<AdminNewsletterPromotion> =>
    adminAuthedFetch<AdminNewsletterPromotion>(
      `/api/v1/admin/newsletter/promotions/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  getNewsletterPromotionUsage: (
    id: string,
  ): Promise<NewsletterPromotionUsage> =>
    adminAuthedFetch<NewsletterPromotionUsage>(
      `/api/v1/admin/newsletter/promotions/${encodeURIComponent(id)}/usage`,
    ),

  // --- site settings (singleton, SYSTEM_SETTINGS_EDIT = SUPER_ADMIN) ------

  getSettings: (): Promise<AdminSiteSettings> =>
    adminAuthedFetch<AdminSiteSettings>("/api/v1/admin/settings"),

  updateSettings: (
    input: UpdateSiteSettingsInput,
  ): Promise<AdminSiteSettings> =>
    adminAuthedFetch<AdminSiteSettings>("/api/v1/admin/settings", {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  // --- payment methods (per-method switches) --------------------------------

  getPaymentMethodSettings: (): Promise<AdminPaymentMethodsSettings> =>
    adminAuthedFetch<AdminPaymentMethodsSettings>(
      "/api/v1/admin/settings/payment-methods",
    ),

  updatePaymentMethodSettings: (input: {
    methods: { id: AdminPaymentMethodId; enabled: boolean }[];
    revision: number;
  }): Promise<AdminPaymentMethodsSettings> =>
    adminAuthedFetch<AdminPaymentMethodsSettings>(
      "/api/v1/admin/settings/payment-methods",
      { method: "PATCH", body: JSON.stringify(input) },
    ),

  presignUpload: (
    contentType: string,
    fileName: string,
  ): Promise<PresignUploadResult> =>
    adminAuthedFetch<PresignUploadResult>("/api/v1/admin/uploads/presign", {
      method: "POST",
      body: JSON.stringify({ contentType, fileName }),
    }),

  /**
   * Local-disk media upload: the raw file bytes ARE the request body
   * (Content-Type carries the media type; no multipart, no multer). The
   * backend returns the site-relative URL, e.g. /uploads/catalog/2026/….mp4.
   * Caller-supplied Content-Type overrides adminAuthedFetch's JSON default.
   *
   * `contentType` is resolved by the caller (resolveUploadType) because
   * File.type is empty for files the OS has no extension mapping for — the
   * backend keys the stored extension off this header.
   */
  uploadImage: (
    file: File,
    contentType: string,
    profile?: "product" | "product-image",
  ): Promise<{
    url: string;
    key: string;
    mediaType?: "IMAGE" | "VIDEO";
    originalBytes?: number;
    bytes?: number;
    optimized?: boolean;
    width?: number;
    height?: number;
    durationSeconds?: number;
  }> =>
    adminAuthedFetch<{
      url: string;
      key: string;
      mediaType?: "IMAGE" | "VIDEO";
      originalBytes?: number;
      bytes?: number;
      optimized?: boolean;
      width?: number;
      height?: number;
      durationSeconds?: number;
    }>(
      `/api/v1/admin/uploads${profile ? `?profile=${encodeURIComponent(profile)}` : ""}`,
      {
        method: "POST",
        headers: { "Content-Type": contentType },
        body: file,
      },
    ),

  // --- homepage CMS ---------------------------------------------------------

  listHomepageSections: (): Promise<AdminHomepageSection[]> =>
    adminAuthedFetch<AdminHomepageSection[]>("/api/v1/admin/homepage/sections"),

  saveHomepageSections: (
    sections: SaveHomepageSectionInput[],
  ): Promise<AdminHomepageSection[]> =>
    adminAuthedFetch<AdminHomepageSection[]>("/api/v1/admin/homepage/sections", {
      method: "PATCH",
      body: JSON.stringify({ sections }),
    }),

  setHomepageSectionProducts: (
    id: string,
    rows: SetHomepageProductsRow[],
  ): Promise<{ ok: boolean; count: number }> =>
    adminAuthedFetch<{ ok: boolean; count: number }>(
      `/api/v1/admin/homepage/sections/${encodeURIComponent(id)}/products`,
      { method: "PUT", body: JSON.stringify({ rows }) },
    ),

  // --- homepage builder (V2 document) ---------------------------------------

  getHomepageDraft: (): Promise<HomepageDraftSnapshot> =>
    adminAuthedFetch<HomepageDraftSnapshot>("/api/v1/admin/homepage/draft"),

  /** `expectedRev` is the optimistic lock; a stale rev surfaces as a 409 AdminApiError. */
  saveHomepageDraft: (
    draft: unknown,
    expectedRev: number,
  ): Promise<{ draftRev: number; draftUpdatedAt: string }> =>
    adminAuthedFetch<{ draftRev: number; draftUpdatedAt: string }>(
      "/api/v1/admin/homepage/draft",
      { method: "PUT", body: JSON.stringify({ draft, expectedRev }) },
    ),

  /** Validates the SAVED draft; errors/warnings carry editor jump targets. */
  validateHomepage: (): Promise<{
    errors: PublishIssue[];
    warnings: PublishIssue[];
  }> =>
    adminAuthedFetch<{ errors: PublishIssue[]; warnings: PublishIssue[] }>(
      "/api/v1/admin/homepage/validate",
      { method: "POST" },
    ),

  /**
   * Publishes the saved draft. 422 with the blocking issues (errors, or
   * unconfirmed warnings) arrives as an AdminApiError with `.status` 422.
   */
  publishHomepage: (input: {
    note: string | null;
    publishAt: string | null;
    unpublishAt: string | null;
    confirmWarnings: boolean;
  }): Promise<{ versionNo: number; publishAt: string }> =>
    adminAuthedFetch<{ versionNo: number; publishAt: string }>(
      "/api/v1/admin/homepage/publish",
      { method: "POST", body: JSON.stringify(input) },
    ),

  listHomepageVersions: (): Promise<HomepageVersionMeta[]> =>
    adminAuthedFetch<HomepageVersionMeta[]>("/api/v1/admin/homepage/versions"),

  getHomepageVersion: (
    id: string,
  ): Promise<HomepageVersionMeta & { document: unknown }> =>
    adminAuthedFetch<HomepageVersionMeta & { document: unknown }>(
      `/api/v1/admin/homepage/versions/${encodeURIComponent(id)}`,
    ),

  /** Copies the version's document into the draft; never publishes. */
  restoreHomepageVersion: (id: string): Promise<{ draftRev: number }> =>
    adminAuthedFetch<{ draftRev: number }>(
      `/api/v1/admin/homepage/versions/${encodeURIComponent(id)}/restore`,
      { method: "POST" },
    ),

  /** Takes a version offline; idempotent, responds with an empty body. */
  unpublishHomepageVersion: (id: string): Promise<void> =>
    adminAuthedFetch<void>(
      `/api/v1/admin/homepage/versions/${encodeURIComponent(id)}/unpublish`,
      { method: "POST" },
    ),

  /** Short-lived draft-preview token; 503 when the server secret is unset. */
  createHomepagePreviewToken: (): Promise<{
    token: string;
    expiresInMs: number;
  }> =>
    adminAuthedFetch<{ token: string; expiresInMs: number }>(
      "/api/v1/admin/homepage/preview-token",
      { method: "POST" },
    ),

  /** Host/system snapshot for the admin status page (read-only). */
  systemStatus: (): Promise<AdminSystemStatus> =>
    adminAuthedFetch<AdminSystemStatus>("/api/v1/admin/system-status"),

  /** 5xx rate, image-cache hit ratio and slowest paths (read-only). */
  systemAccess: (): Promise<AdminAccessReport> =>
    adminAuthedFetch<AdminAccessReport>("/api/v1/admin/system-status/access"),

  /** Meta CAPI queue depth and last failure (read-only). */
  metaCapiStatus: (): Promise<AdminMetaCapiStatus> =>
    adminAuthedFetch<AdminMetaCapiStatus>("/api/v1/admin/meta-capi/status"),

  /** Team members (SYSTEM_SETTINGS_EDIT). */
  listAdminUsers: (): Promise<AdminTeamMember[]> =>
    adminAuthedFetch<AdminTeamMember[]>("/api/v1/users"),

  /** Role catalogue with the permissions each role grants. */
  listAdminRoles: (): Promise<AdminRole[]> =>
    adminAuthedFetch<AdminRole[]>("/api/v1/roles"),

  createAdminUser: (input: {
    name: string;
    email: string;
    password: string;
    roleCodes: AdminRoleCode[];
  }): Promise<AdminTeamMember> =>
    adminAuthedFetch<AdminTeamMember>("/api/v1/users", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateAdminUser: (
    id: string,
    input: {
      name?: string;
      email?: string;
      status?: AdminUserStatus;
      roleCodes?: AdminRoleCode[];
      password?: string;
    },
  ): Promise<AdminTeamMember> =>
    adminAuthedFetch<AdminTeamMember>(`/api/v1/users/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  /** Self-service password change; keeps this session, drops the others. */
  changeAdminPassword: (input: {
    currentPassword: string;
    newPassword: string;
    refreshToken: string;
  }): Promise<{ ok: boolean }> =>
    adminAuthedFetch<{ ok: boolean }>("/api/v1/auth/change-password", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  qianyiStatus: (): Promise<AdminQianyiStatus> =>
    adminAuthedFetch<AdminQianyiStatus>("/api/v1/admin/qianyi/status"),

  qianyiSkus: (): Promise<AdminQianyiSkuRow[]> =>
    adminAuthedFetch<AdminQianyiSkuRow[]>("/api/v1/admin/qianyi/skus"),

  setQianyiMapping: (
    skuId: string,
    qianyiSkuCode: string | null,
  ): Promise<{ qianyiSkuCode: string | null }> =>
    adminAuthedFetch<{ qianyiSkuCode: string | null }>(
      `/api/v1/admin/qianyi/skus/${encodeURIComponent(skuId)}/mapping`,
      { method: "PUT", body: JSON.stringify({ qianyiSkuCode }) },
    ),

  qianyiJobs: (filter?: AdminQianyiJobFilter): Promise<AdminQianyiJob[]> =>
    adminAuthedFetch<AdminQianyiJob[]>(
      `/api/v1/admin/qianyi/jobs${filter ? `?filter=${encodeURIComponent(filter)}` : ""}`,
    ),

  retryQianyiJob: (
    id: string,
  ): Promise<{ ok: boolean; reason?: string }> =>
    adminAuthedFetch<{ ok: boolean; reason?: string }>(
      `/api/v1/admin/qianyi/jobs/${encodeURIComponent(id)}/retry`,
      { method: "POST" },
    ),

  authorizeQianyiCreateRetry: (
    id: string,
  ): Promise<{ ok: boolean; reason?: string }> =>
    adminAuthedFetch<{ ok: boolean; reason?: string }>(
      `/api/v1/admin/qianyi/jobs/${encodeURIComponent(id)}/authorize-retry`,
      { method: "POST", body: JSON.stringify({ confirmedAbsent: true }) },
    ),

  adoptQianyiJob: (
    id: string,
    qianyiOrderNumber: string,
  ): Promise<{ ok: boolean; reason?: string }> =>
    adminAuthedFetch<{ ok: boolean; reason?: string }>(
      `/api/v1/admin/qianyi/jobs/${encodeURIComponent(id)}/adopt`,
      { method: "POST", body: JSON.stringify({ qianyiOrderNumber }) },
    ),

  requeueQianyiJob: (
    id: string,
  ): Promise<{ ok: boolean; missing?: string[]; reason?: string }> =>
    adminAuthedFetch<{ ok: boolean; missing?: string[]; reason?: string }>(
      `/api/v1/admin/qianyi/jobs/${encodeURIComponent(id)}/requeue`,
      { method: "POST" },
    ),
};
