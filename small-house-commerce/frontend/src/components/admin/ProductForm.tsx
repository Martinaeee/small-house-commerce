"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Field,
  Select,
  TextInput,
  Textarea,
} from "@/components/admin/Field";
import { AdminHelpTip } from "./AdminHelpTip";
import { Button } from "@/components/ui/Button";
import { ProductFormHeader, PRODUCT_FORM_TABS, type ProductFormTabKey } from "./product-form/ProductFormHeader";
import { ProductFormErrorRail } from "./product-form/ProductFormErrorRail";
import { ProductEditorRail } from "./product-form/ProductEditorRail";
import { ProductPreviewPanel } from "./product-form/ProductPreviewPanel";
import {
  ProductSeoLinksPanel,
  type SavedProductLinkContext,
} from "./product-form/ProductSeoLinksPanel";
import { ProductDetailBody } from "@/components/product/ProductDetailBody";
import { PdpBannerFields, usePdpBannerHistory } from "./product-form/PdpBannerFields";
import { ProductSpecs } from "@/components/product/ProductSpecs";
import {
  HIDDEN_FEATURE_PREFIX,
  featureLineText,
  isHiddenFeatureLine,
  serializeFeatureLines,
  toggleFeatureLineVisibility,
  visibleFeatureLines,
} from "@/lib/feature-lines";
import {
  adminApi,
  formatAmount,
  type AdminCategoryNode,
  type AdminProductFaq,
  type AdminSupplier,
  type CreateProductInput,
  type ProductStatus,
  type SellingPointsVisibility,
  type VariantCardMedia,
} from "@/lib/admin-api";
import {
  buildVariantCandidates,
  cardGraphFromLegacyForm,
  entityRowKey,
  freshClientKey,
  removeSupersededDefaultVariant,
  syncSharedMediaDraft,
  variantDisplayName,
  type AdminCatalogGraphDraft,
  type EntityRef,
} from "@/lib/admin-product-graph";
import { buildProductCardPreview } from "@/lib/admin-product-card-preview";
import { ProductCard } from "@/components/product/ProductCard";
import {
  collectGraphIssues,
  serverIssuesFromError,
  type AdminProductIssue,
  type AdminProductIssueAction,
} from "@/lib/admin-product-issues";
import {
  productReadiness,
  type ReadinessCheckKey,
  type ReadinessWarningKey,
} from "@/lib/admin-product-readiness";
import { ProductOptionsEditor } from "./ProductOptionsEditor";
import { ProductFaqPanel } from "./ProductFaqPanel";
import { VariantMatrix } from "./VariantMatrix";
import { SkuStageDialog, type SkuStageDialogTarget } from "./SkuStageDialog";
import { computeSellableAfterStage } from "@/lib/sku-stage";
import { ProductDimensionsAssist } from "./ProductDimensionsAssist";
import { ProductDimensionTable } from "./product-form/ProductDimensionTable";
import { buildProductDimensionTargets } from "@/lib/admin-dimension-import";
import { SkuPackagingAssist } from "./SkuPackagingAssist";
import { PhysicalSpecificationGroups } from "./product-form/PhysicalSpecificationGroups";
import { deriveAdminPhysicalSpecificationGroups } from "@/lib/admin-physical-specs";
import { ProductMediaPanel } from "./product-form/ProductMediaPanel";
import {
  ProductProcurementPanel,
  type ProcurementSkuRow,
} from "./product-form/ProductProcurementPanel";
import { ProductMediaReportPanel } from "./product-form/ProductMediaReportPanel";
import { useMediaBatchUpload } from "./product-form/useMediaBatchUpload";
import type { DetailMediaScope } from "@/lib/admin-detail-scope";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import { en } from "@/i18n/en";

/**
 * Shared product form for /admin/products/new (Task 9) and
 * /admin/products/[id]/edit (Task 10). Every numeric field is kept as a
 * STRING in state so partial edits ("1299." / "") never fight a controlled
 * numeric input; serialization + validation happens in the pure
 * serializeFormValue() below, mirroring backend product.dto.ts limits.
 */

export interface ProductFormValue {
  name: string;
  slug: string;
  description: string;
  /** First-screen one-line selling point under the H1. Empty hides the row. */
  tagline: string;
  /** Independent search metadata; never aliases description or tagline. */
  seoTitle: string;
  metaDescription: string;
  categoryId: string;
  status: ProductStatus;
  room: string;
  internalRole: string;
  solutions: string[];
  width: string;
  height: string;
  depth: string;
  foldedWidth: string;
  foldedHeight: string;
  foldedDepth: string;
  /** Structured specifications, edited outside the description. */
  materials: string;
  /** One feature per array slot (each becomes one line). A hidden line keeps
   *  the stored marker in front of its text. */
  features: string[];
  /** Whole-block switch for the PDP "Why You’ll Love It" list. */
  highlightsVisible: boolean;
  /** PDP selling-point pills; INHERIT follows the site-wide switch. */
  sellingPointsVisibility: SellingPointsVisibility;
  /** One promo strip above the PDP title; blank copy means "not authored". */
  pdpBannerEnabled: boolean;
  /** Appends the daily 23:59 (Asia/Manila) countdown to the promo strip. */
  pdpBannerCountdownEnabled: boolean;
  pdpBannerText: string;
  /** `#rrggbb`; blank falls back to the brand colour / readable text. */
  pdpBannerBackground: string;
  pdpBannerTextColor: string;
  images: { id?: string; clientKey?: string; url: string; type: "IMAGE" | "VIDEO"; altText: string; sortOrder: string; isScene?: boolean }[];
  /** PDP description body. Media-only: the supplier detail decks are images
   *  and videos, and `description` already carries the short text intro. */
  detailBlocks: {
    type: "IMAGE" | "VIDEO";
    url: string;
    altText: string;
    /** Heading printed above the module this block starts (optional). */
    heading?: string;
    /** Opening paragraph printed under the heading (optional). */
    intro?: string;
    sortOrder: string;
    optionValueId?: string;
    variantId?: string;
    groupKey?: string;
  }[];
  faq?: AdminProductFaq;
  variants: {
    id?: string;
    clientKey?: string;
    cardMedia?: VariantCardMedia | null;
    name: string;
    position: string;
    sku: {
      skuCode: string;
      status: "ACTIVE" | "DISABLED";
      isBundle: boolean;
      bundleVersion: number;
      price: string;
      compareAtPrice: string;
      supplierId: string;
      supplierSku: string;
      supplierCost: string;
      costCurrency: string;
      landedCost: string;
      productWidth: string;
      productHeight: string;
      productDepth: string;
      productWeight: string;
      packageWidth: string;
      packageHeight: string;
      packageDepth: string;
      packageWeight: string;
      volumetricWeight: string;
      // Stock is not part of the product payload: `id` locates the SKU for the
      // separate stock write, `stock` is the on-hand figure this form edits and
      // `reserved` is read-only context. serializeProduct ignores all three.
      id: string;
      stock: string;
      reserved: string;
      /** Sales-authority summary (read-only; edited through the stage dialog). */
      salesStage?: "TRIAL" | "PROCURING" | "ON_SALE" | "RESTOCKING";
      sellable?: string;
      trialOrderLimit?: number | null;
      expectedArrivalDate?: string | null;
      qianyiSkuCode?: string | null;
      activeQuotaRemaining?: number;
      openPlanQuantity?: number;
    } | null;
  }[];
  /**
   * Typed catalog option graph draft (Task 10), hydrated by the edit page's
   * deserializeProduct and diffed against server truth on save; the Task 11
   * editors below mutate it. serializeFormValue ignores it.
   */
  graph?: AdminCatalogGraphDraft;
  /**
   * True when the server payload actually CARRIED the typed graph
   * (options/media on the wire). Those products get the Task 11
   * options/matrix editors instead of the legacy free-form list. A draft
   * whose catalogGraphVersion > 0 without graphTyped is a graph product the
   * admin GET cannot yet hydrate: the legacy whole-list variants/images
   * editors are locked client-side (the backend 409s such writes) until the
   * typed payload ships — this is the 409-trap guard.
   */
  graphTyped?: boolean;
}

export type SkuFormValue = NonNullable<
  ProductFormValue["variants"][number]["sku"]
>;
export type ImageFormValue = ProductFormValue["images"][number];
export type DetailBlockFormValue = ProductFormValue["detailBlocks"][number];
export type VariantFormValue = ProductFormValue["variants"][number];

function nextImageSortOrder(images: readonly ImageFormValue[]): string {
  const maximum = images.reduce((max, image) => {
    const order = Number(image.sortOrder.trim() || "0");
    return Math.max(max, Number.isFinite(order) ? order : 0);
  }, -1);
  return String(maximum + 1);
}

/** Appends after existing orders, preserving the cover even after deletions. */
export function appendImage(
  images: ImageFormValue[],
  type: ImageFormValue["type"],
  url = "",
): ImageFormValue[] {
  const clientKey = freshClientKey("shared-media", {
    catalogGraphVersion: 0, options: [], variants: [],
    media: images.map((image, index) => ({
      ...image, altText: image.altText || null, sortOrder: index,
      optionValueRef: null, variantRef: null,
    })),
  });
  return [
    ...images,
    { clientKey, url, type, altText: "", sortOrder: nextImageSortOrder(images), isScene: false },
  ];
}

export function appendImageUrl(
  images: ImageFormValue[],
  url: string,
): ImageFormValue[] {
  return appendImage(images, "IMAGE", url);
}

/**
 * Adds a detail block, numbered by position so a later ↑/↓ reorder stays
 * consistent.
 */
export function appendDetailBlock(
  blocks: DetailBlockFormValue[],
  type: DetailBlockFormValue["type"],
): DetailBlockFormValue[] {
  return [
    ...blocks,
    { type, url: "", altText: "", sortOrder: String(blocks.length) },
  ];
}

/**
 * Scope choices for a detail block: shared, a media-driver option value, or a
 * persisted exact variant. Unsaved variants have no id to scope to yet.
 */
export function detailBlockScopeOptions(
  graph: ProductFormValue["graph"] | undefined,
  sharedLabel: string,
): { value: string; label: string }[] {
  const options = [{ value: "", label: sharedLabel }];
  for (const option of graph?.options ?? []) {
    if (!option.isMediaDriver) continue;
    for (const optionValue of option.values) {
      options.push({
        value: `option:${optionValue.id}`,
        label: `${option.name} = ${optionValue.label}`,
      });
    }
  }
  for (const variant of graph?.variants ?? []) {
    if (!variant.id) continue;
    options.push({ value: `variant:${variant.id}`, label: variant.name });
  }
  return options;
}

export type SerializeFormResult =
  | { ok: true; value: CreateProductInput }
  | { ok: false; error: string; fieldErrors: Record<string, string> };

// --- backend enum mirrors (src/lib/admin-api.ts + Prisma) --------------------

const SKU_STATUSES: SkuFormValue["status"][] = ["ACTIVE", "DISABLED"];
const ROOMS = ["BEDROOM", "STORAGE", "DINING_LIVING", "HOME_OFFICE"] as const;
const INTERNAL_ROLES = [
  "HERO",
  "CORE",
  "ENTRY",
  "PRE_ORDER",
  "PREMIUM",
] as const;
const SOLUTIONS = [
  "FOLDABLE",
  "NARROW_SPACE",
  "MOBILE",
  "MULTIFUNCTIONAL",
  "HIDDEN_STORAGE",
  "RENTAL_FRIENDLY",
] as const;
const SOLUTION_VISIBILITY_OPTIONS: SellingPointsVisibility[] = [
  "INHERIT",
  "SHOW",
  "HIDE",
];

const ROOM_LABEL_KEYS: Record<string, TKey> = {
  BEDROOM: "product_room_BEDROOM",
  STORAGE: "product_room_STORAGE",
  DINING_LIVING: "product_room_DINING_LIVING",
  HOME_OFFICE: "product_room_HOME_OFFICE",
};
const ROLE_LABEL_KEYS: Record<string, TKey> = {
  HERO: "product_role_HERO",
  CORE: "product_role_CORE",
  ENTRY: "product_role_ENTRY",
  PREMIUM: "product_role_PREMIUM",
  PRE_ORDER: "product_role_PRE_ORDER",
};
const SOLUTION_LABEL_KEYS: Record<string, TKey> = {
  FOLDABLE: "product_solution_FOLDABLE",
  NARROW_SPACE: "product_solution_NARROW_SPACE",
  MOBILE: "product_solution_MOBILE",
  MULTIFUNCTIONAL: "product_solution_MULTIFUNCTIONAL",
  HIDDEN_STORAGE: "product_solution_HIDDEN_STORAGE",
  RENTAL_FRIENDLY: "product_solution_RENTAL_FRIENDLY",
};

/**
 * Message translator used by the pure serializer/validation helpers. The form
 * passes the active admin dictionary so field-level errors follow the UI
 * language; the English dictionary below is the interpolation-capable fallback
 * for payload-only callers, so a raw "{label}" template can never leak.
 */
export type ProductFormTranslate = (key: TKey, vars?: Record<string, string | number>) => string;
const defaultTranslate: ProductFormTranslate = (key, vars) => {
  const template = en[key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, k: string) =>
    vars[k] !== undefined ? String(vars[k]) : `{${k}}`,
  );
};

// Backend DTO bounds (product.dto.ts / category.dto.ts slugSchema).
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Structural UUID only (ids in this DB are UUIDv7; z.string().uuid() accepts
// any version nibble, so do not constrain version/variant digits).
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Standard finite decimal forms incl. scientific notation (Number()-parsable).
const NUM_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
// Banner colours go into an inline style, so only `#rrggbb` is accepted.
// Blank is allowed and means "use the storefront default".
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

const DIMENSION_FIELDS: {
  key:
    | "width"
    | "height"
    | "depth"
    | "foldedWidth"
    | "foldedHeight"
    | "foldedDepth";
  labelKey: TKey;
  hintKey: TKey;
}[] = [
  { key: "width", labelKey: "product_dim_width", hintKey: "product_dim_width_hint" },
  { key: "depth", labelKey: "product_dim_depth", hintKey: "product_dim_depth_hint" },
  { key: "height", labelKey: "product_dim_height", hintKey: "product_dim_height_hint" },
  { key: "foldedWidth", labelKey: "product_dim_folded_width", hintKey: "product_dim_folded_width_hint" },
  { key: "foldedDepth", labelKey: "product_dim_folded_depth", hintKey: "product_dim_folded_depth_hint" },
  { key: "foldedHeight", labelKey: "product_dim_folded_height", hintKey: "product_dim_folded_height_hint" },
];

const SKU_NUM_FIELDS: { key: Exclude<keyof SkuFormValue, "isBundle" | "bundleVersion" | "salesStage" | "sellable" | "trialOrderLimit" | "expectedArrivalDate" | "qianyiSkuCode" | "activeQuotaRemaining" | "openPlanQuantity">; labelKey: TKey }[] = [
  { key: "price", labelKey: "product_sku_price" },
  { key: "compareAtPrice", labelKey: "product_sku_compare_at" },
  { key: "supplierCost", labelKey: "product_sku_supplier_cost" },
  { key: "landedCost", labelKey: "product_sku_landed_cost" },
  { key: "productWidth", labelKey: "product_dim_width" },
  { key: "productDepth", labelKey: "product_dim_depth" },
  { key: "productHeight", labelKey: "product_dim_height" },
  { key: "productWeight", labelKey: "product_sku_product_weight" },
  { key: "packageWidth", labelKey: "product_sku_package_width" },
  { key: "packageHeight", labelKey: "product_sku_package_height" },
  { key: "packageDepth", labelKey: "product_sku_package_depth" },
  { key: "packageWeight", labelKey: "product_sku_package_weight" },
  { key: "volumetricWeight", labelKey: "product_sku_volumetric_weight" },
];

const SKU_LABEL_KEYS: Partial<Record<keyof SkuFormValue, TKey>> = Object.fromEntries(
  SKU_NUM_FIELDS.map((f) => [f.key, f.labelKey]),
) as Partial<Record<keyof SkuFormValue, TKey>>;

// Per-field operator guidance inside the SKU box.
const SKU_FIELD_HINT_KEYS: Partial<Record<keyof SkuFormValue, TKey>> = {
  price: "product_sku_price_hint",
  compareAtPrice: "product_sku_compare_at_hint",
  supplierCost: "product_sku_supplier_cost_hint",
  landedCost: "product_sku_landed_cost_hint",
  productWeight: "product_sku_product_weight_hint",
  packageWidth: "product_sku_package_width_hint",
  packageHeight: "product_sku_package_height_hint",
  packageDepth: "product_sku_package_depth_hint",
  packageWeight: "product_sku_package_weight_hint",
  volumetricWeight: "product_sku_volumetric_weight_hint",
};

// How the numeric SKU fields are grouped in the form (serialization still
// iterates the flat SKU_NUM_FIELDS list).

/** Parses a form number string for the live spec preview; invalid → null. */
function previewNumber(raw: string): number | null {
  const s = raw.trim();
  if (!s || !NUM_RE.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function emptySkuFormValue(): SkuFormValue {
  return {
    skuCode: "",
    status: "ACTIVE",
    isBundle: false,
    bundleVersion: 0,
    price: "",
    compareAtPrice: "",
    supplierId: "",
    supplierSku: "",
    supplierCost: "",
    costCurrency: "",
    landedCost: "",
    productWidth: "",
    productDepth: "",
    productHeight: "",
    productWeight: "",
    packageWidth: "",
    packageHeight: "",
    packageDepth: "",
    packageWeight: "",
    volumetricWeight: "",
    id: "",
    stock: "0",
    reserved: "0",
  };
}

export function emptyProductFormValue(): ProductFormValue {
  return {
    name: "",
    slug: "",
    description: "",
    tagline: "",
    seoTitle: "",
    metaDescription: "",
    categoryId: "",
    status: "DRAFT",
    room: "",
    internalRole: "",
    solutions: [],
    width: "",
    height: "",
    depth: "",
    foldedWidth: "",
    foldedHeight: "",
    foldedDepth: "",
    materials: "",
    features: [],
    highlightsVisible: true,
    sellingPointsVisibility: "INHERIT",
    pdpBannerEnabled: false,
    pdpBannerCountdownEnabled: false,
    pdpBannerText: "",
    pdpBannerBackground: "",
    pdpBannerTextColor: "",
    images: [],
    detailBlocks: [],
    variants: [],
    graph: {
      catalogGraphVersion: 0,
      defaultDisplayVariantRef: null,
      options: [],
      variants: [],
      media: [],
    },
    graphTyped: true,
  };
}

type FieldErrors = Record<string, string>;

function addError(errors: FieldErrors, key: string, message: string): void {
  // First failure per field wins.
  if (!errors[key]) errors[key] = message;
}

/**
 * Parses an optional nonnegative number field. Empty -> null (nullable
 * dimensions); invalid/negative records a field error. Callers needing
 * `undefined` semantics (optional SKU numbers) inspect the raw string.
 */
function parseNonNegative(
  raw: string,
  key: string,
  label: string,
  errors: FieldErrors,
  translate: ProductFormTranslate,
): number | null {
  const s = raw.trim();
  if (s === "") return null;
  if (!NUM_RE.test(s)) {
    addError(errors, key, translate("product_err_not_number", { label }));
    return null;
  }
  const n = Number(s);
  if (!Number.isFinite(n)) {
    addError(errors, key, translate("product_err_not_number", { label }));
    return null;
  }
  if (n < 0) {
    addError(errors, key, translate("product_err_negative", { label }));
    return null;
  }
  return n;
}

/** Integer field defaulting to 0; non-whole or negative values error. */
function parseNonNegativeInt(
  raw: string,
  key: string,
  label: string,
  errors: FieldErrors,
  translate: ProductFormTranslate,
): number {
  const s = raw.trim();
  if (s === "") return 0;
  if (!NUM_RE.test(s)) {
    addError(errors, key, translate("product_err_not_integer", { label }));
    return 0;
  }
  const n = Number(s);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    addError(errors, key, translate("product_err_not_integer", { label }));
    return 0;
  }
  if (n < 0) {
    addError(errors, key, translate("product_err_negative", { label }));
    return 0;
  }
  return n;
}

type CreateSkuInput = NonNullable<
  CreateProductInput["variants"][number]["sku"]
>;

/**
 * Mirrors the backend siteMediaUrl() rule: an absolute http(s) URL or a
 * site-relative path starting with a single "/" — the shape the local-disk
 * upload endpoint returns (/uploads/catalog/2026/….jpg|mp4). The old
 * `new URL(url)` check rejected those relative paths and blocked every
 * locally-uploaded file from saving.
 */
function isValidMediaUrl(url: string): boolean {
  return (
    /^https?:\/\/.+/i.test(url) ||
    (url.startsWith("/") && !url.startsWith("//") && url.length > 1)
  );
}

/**
 * Pure create-semantics serializer + client validation (spec §9 parity with
 * the backend zod DTO; the server re-validates). Empty nullable strings
 * become null; optional SKU fields are omitted (undefined) when blank.
 * Task 10 will reuse this for edit (partial) serialization.
 */
/**
 * Stock is edited in this form but written through the inventory API, so it is
 * not part of the serialized payload and serializeFormValue cannot validate
 * it. Both save paths call this first; returns a message, or null when valid.
 */
export function validateStockEntry(
  value: ProductFormValue,
  translate: ProductFormTranslate = defaultTranslate,
): string | null {
  for (const [index, variant] of value.variants.entries()) {
    const raw = variant.sku?.stock.trim() ?? "";
    if (raw === "") continue;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return translate("product_err_stock_entry", { number: index + 1 });
    }
  }
  return null;
}

export function serializeFormValue(
  v: ProductFormValue,
  translate: ProductFormTranslate = defaultTranslate,
  leafCategoryIds?: ReadonlySet<string>,
): SerializeFormResult {
  const errors: FieldErrors = {};

  // --- Basics --------------------------------------------------------------
  const name = v.name.trim();
  if (!name) addError(errors, "name", translate("product_err_name_required"));
  else if (name.length > 255)
    addError(errors, "name", translate("product_err_name_max"));

  const slug = v.slug.trim();
  if (!slug) addError(errors, "slug", translate("product_err_slug_required"));
  else if (slug.length > 120)
    addError(errors, "slug", translate("product_slug_hint"));
  else if (!SLUG_RE.test(slug))
    addError(errors, "slug", translate("product_slug_hint"));

  const description = v.description.trim();
  if (description.length > 5000)
    addError(errors, "description", translate("product_err_description_max"));

  const tagline = v.tagline.trim();
  if (tagline.length > 200)
    addError(errors, "tagline", translate("product_err_tagline_max"));

  const pdpBannerText = v.pdpBannerText.trim();
  if (pdpBannerText.length > 60)
    addError(
      errors,
      "pdpBannerText",
      translate("product_err_pdp_banner_text_max"),
    );
  const pdpBannerBackground = v.pdpBannerBackground.trim();
  if (pdpBannerBackground && !HEX_COLOR_RE.test(pdpBannerBackground))
    addError(
      errors,
      "pdpBannerBackground",
      translate("product_err_pdp_banner_color"),
    );
  const pdpBannerTextColor = v.pdpBannerTextColor.trim();
  if (pdpBannerTextColor && !HEX_COLOR_RE.test(pdpBannerTextColor))
    addError(
      errors,
      "pdpBannerTextColor",
      translate("product_err_pdp_banner_color"),
    );

  const seoTitle = v.seoTitle.trim();
  if (seoTitle.length > 200)
    addError(errors, "seoTitle", translate("product_err_seo_title_max"));

  const metaDescription = v.metaDescription.trim();
  if (metaDescription.length > 300)
    addError(
      errors,
      "metaDescription",
      translate("product_err_meta_description_max"),
    );

  const materials = v.materials.trim();
  if (materials.length > 1000)
    addError(errors, "materials", translate("product_err_materials_max"));

  const featureRows = v.features
    .map((line) => ({
      text: featureLineText(line).trim(),
      hidden: isHiddenFeatureLine(line),
    }))
    .filter((row) => row.text !== "");
  if (featureRows.some((row) => row.text.length > 200))
    addError(errors, "features", translate("product_err_feature_line_max"));
  if ((serializeFeatureLines(featureRows) ?? "").length > 2000)
    addError(errors, "features", translate("product_err_features_max"));

  if (!v.categoryId)
    addError(errors, "categoryId", translate("product_err_category_required"));
  else if (!UUID_RE.test(v.categoryId))
    addError(errors, "categoryId", translate("product_err_category_invalid"));
  else if (leafCategoryIds && !leafCategoryIds.has(v.categoryId))
    addError(errors, "categoryId", translate("product_err_category_not_leaf"));

  // --- Dimensions ----------------------------------------------------------
  const dimensions = {} as Pick<
    CreateProductInput,
    "width" | "height" | "depth" | "foldedWidth" | "foldedHeight" | "foldedDepth"
  >;
  for (const { key, labelKey } of DIMENSION_FIELDS) {
    dimensions[key] = parseNonNegative(
      v[key],
      key,
      translate(labelKey),
      errors,
      translate,
    );
  }

  // --- Images --------------------------------------------------------------
  const images: CreateProductInput["images"] = [];
  v.images.forEach((img, i) => {
    const url = img.url.trim();
    const altText = img.altText.trim();
    const sortRaw = img.sortOrder.trim();
    // A row with no content is dropped silently, not validated — that is what
    // lets an operator click "Add photo" and save without filling it in.
    // sortOrder is positional, not content, so it does not count as filled in.
    if (!url && !altText) return;

    if (!url) addError(errors, `images.${i}.url`, translate("product_err_image_url_required"));
    else if (url.length > 2048)
      addError(errors, `images.${i}.url`, translate("product_err_image_url_max"));
    else if (!isValidMediaUrl(url)) {
      addError(errors, `images.${i}.url`, translate("product_err_image_url_invalid"));
    }
    if (altText.length > 255)
      addError(errors, `images.${i}.altText`, translate("product_err_alt_max"));
    const sortOrder = parseNonNegativeInt(
      sortRaw,
      `images.${i}.sortOrder`,
      translate("product_label_sort_order"),
      errors,
      translate,
    );
    images.push({
      url,
      type: img.type,
      isScene: img.isScene ?? false,
      ...(altText ? { altText } : {}),
      sortOrder,
    });
  });

  // --- Detail blocks -------------------------------------------------------
  const detailBlocks: CreateProductInput["detailBlocks"] = [];
  v.detailBlocks.forEach((block, i) => {
    const url = block.url.trim();
    const altText = block.altText.trim();
    const heading = (block.heading ?? "").trim();
    const intro = (block.intro ?? "").trim();
    // Same rule as the gallery: sortOrder is positional, so only real content
    // keeps a row alive.
    if (!url && !altText) return;

    if (!url) addError(errors, `detailBlocks.${i}.url`, translate("product_err_detail_url_required"));
    else if (url.length > 2048)
      addError(errors, `detailBlocks.${i}.url`, translate("product_err_detail_url_max"));
    else if (!isValidMediaUrl(url)) {
      addError(errors, `detailBlocks.${i}.url`, translate("product_err_detail_url_invalid"));
    }
    if (altText.length > 255)
      addError(errors, `detailBlocks.${i}.altText`, translate("product_err_alt_max"));
    if (heading.length > 160)
      addError(errors, `detailBlocks.${i}.heading`, translate("product_err_heading_max"));
    if (intro.length > 600)
      addError(errors, `detailBlocks.${i}.intro`, translate("product_err_intro_max"));
    const sortOrder = parseNonNegativeInt(
      block.sortOrder,
      `detailBlocks.${i}.sortOrder`,
      translate("product_label_sort_order"),
      errors,
      translate,
    );
    detailBlocks.push({
      type: block.type,
      url,
      ...(altText ? { altText } : {}),
      ...(heading ? { heading } : {}),
      ...(intro ? { intro } : {}),
      sortOrder,
      ...(block.variantId
        ? { variantId: block.variantId }
        : block.optionValueId
          ? { optionValueId: block.optionValueId }
          : {}),
      ...(block.groupKey ? { groupKey: block.groupKey } : {}),
    });
  });

  // --- Variants + SKUs -----------------------------------------------------
  const variants: CreateProductInput["variants"] = [];
  v.variants.forEach((vr, i) => {
    const variantName = vr.name.trim();
    if (!variantName)
      addError(errors, `variants.${i}.name`, translate("product_err_variant_name_required"));
    else if (variantName.length > 120)
      addError(errors, `variants.${i}.name`, translate("product_err_variant_name_max"));
    const position = parseNonNegativeInt(
      vr.position,
      `variants.${i}.position`,
      translate("product_label_position"),
      errors,
      translate,
    );

    let sku: CreateSkuInput | undefined;
    if (vr.sku) {
      const formSku = vr.sku;
      const skuCode = formSku.skuCode.trim();
      if (!skuCode)
        addError(errors, `variants.${i}.sku.skuCode`, translate("product_err_sku_code_required"));
      else if (skuCode.length > 64)
        addError(errors, `variants.${i}.sku.skuCode`, translate("product_err_sku_code_max"));

      const supplierSku = formSku.supplierSku.trim();
      if (supplierSku.length > 120)
        addError(errors, `variants.${i}.sku.supplierSku`, translate("product_err_supplier_sku_max"));
      const costCurrency = formSku.costCurrency.trim();
      if (costCurrency.length > 8)
        addError(errors, `variants.${i}.sku.costCurrency`, translate("product_err_currency_max"));

      const skuRecord: Record<string, string | number | boolean | null> = {
        skuCode,
        status: SKU_STATUSES.includes(formSku.status)
          ? formSku.status
          : "ACTIVE",
        isBundle: formSku.isBundle,
      };
      const supplierId = formSku.supplierId.trim();
      skuRecord.supplierId = supplierId || null;
      if (supplierSku) skuRecord.supplierSku = supplierSku;
      if (costCurrency) skuRecord.costCurrency = costCurrency;
      for (const { key, labelKey } of SKU_NUM_FIELDS) {
        const raw = formSku[key].trim();
        const n = parseNonNegative(
          raw,
          `variants.${i}.sku.${key}`,
          translate(labelKey),
          errors,
          translate,
        );
        if (raw !== "" && n !== null) skuRecord[key] = n;
        if (raw === "" && (key === "productWidth" || key === "productDepth" || key === "productHeight")) {
          skuRecord[key] = null;
        }
      }
      sku = skuRecord as CreateSkuInput;
    }

    variants.push({
      name: variantName,
      position,
      ...(vr.cardMedia !== undefined ? { cardMedia: vr.cardMedia } : {}),
      ...(sku ? { sku } : {}),
    });
  });

  if (Object.keys(errors).length > 0) {
    return {
      ok: false,
      error: translate("product_err_fix_highlighted"),
      fieldErrors: errors,
    };
  }

  const value: CreateProductInput = {
    name,
    slug,
    description: description || null,
    tagline: tagline || null,
    seoTitle: seoTitle || null,
    metaDescription: metaDescription || null,
    categoryId: v.categoryId,
    status: v.status,
    room: v.room || null,
    internalRole: v.internalRole || null,
    solutions: v.solutions.filter((s) =>
      (SOLUTIONS as readonly string[]).includes(s),
    ),
    ...dimensions,
    materials: materials || null,
    features: serializeFeatureLines(featureRows),
    highlightsVisible: v.highlightsVisible,
    sellingPointsVisibility: v.sellingPointsVisibility,
    pdpBannerEnabled: v.pdpBannerEnabled,
    pdpBannerCountdownEnabled: v.pdpBannerCountdownEnabled,
    pdpBannerText: pdpBannerText || null,
    pdpBannerBackground: pdpBannerBackground || null,
    pdpBannerTextColor: pdpBannerTextColor || null,
    images,
    detailBlocks,
    variants,
    ...(v.faq
      ? {
          faq: {
            mode: v.faq.mode,
            items: v.faq.items,
            expectedVersion: v.faq.version,
          },
        }
      : {}),
  };
  return { ok: true, value };
}

// --- tree flattening ---------------------------------------------------------

type FlatCategory = { id: string; name: string; depth: number; isLeaf: boolean };

function flattenCategories(
  nodes: AdminCategoryNode[],
  depth = 0,
  acc: FlatCategory[] = [],
): FlatCategory[] {
  for (const node of nodes) {
    acc.push({ id: node.id, name: node.name, depth, isLeaf: node.children.length === 0 });
    if (node.children.length > 0) {
      flattenCategories(node.children, depth + 1, acc);
    }
  }
  return acc;
}

// --- presentational helpers --------------------------------------------------

/**
 * Panel section header + body. Light visual hierarchy on purpose: no bordered
 * white cards — sections are separated by spacing and heading size alone, so
 * the page reads as one form, not a stack of boxes.
 */
function Section({
  title,
  hint,
  hintDisplay = "tooltip",
  children,
}: {
  title: string;
  hint?: ReactNode;
  /** Blocking explanations stay visible; passive guidance moves behind the ?. */
  hintDisplay?: "tooltip" | "inline";
  children: ReactNode;
}): ReactNode {
  return (
    <section>
      <div className="flex items-center gap-1.5">
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        {hint && hintDisplay === "tooltip" ? <AdminHelpTip text={hint} /> : null}
      </div>
      {hint && hintDisplay === "inline" ? (
        <p className="mt-1 text-xs leading-relaxed text-ink-muted">{hint}</p>
      ) : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function EyeIcon(): ReactNode {
  return (
    <svg
      aria-hidden
      viewBox="0 0 20 20"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M1.8 10S5.2 4.5 10 4.5 18.2 10 18.2 10 14.8 15.5 10 15.5 1.8 10 1.8 10Z" />
      <circle cx="10" cy="10" r="2.4" />
    </svg>
  );
}

function EyeOffIcon(): ReactNode {
  return (
    <svg
      aria-hidden
      viewBox="0 0 20 20"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M1.8 10S5.2 4.5 10 4.5 18.2 10 18.2 10 14.8 15.5 10 15.5 1.8 10 1.8 10Z" />
      <circle cx="10" cy="10" r="2.4" />
      <path d="M3 3l14 14" />
    </svg>
  );
}

const removeBtnCls =
  "self-end text-sm font-semibold text-red-700 hover:underline disabled:text-ink-muted disabled:no-underline";

// --- the form ----------------------------------------------------------------

/** Editor tabs; the single form state object spans all of them. */
const TABS = PRODUCT_FORM_TABS;

/** Stand-in draft for server-error parsing when the product has no typed graph. */
const EMPTY_GRAPH_DRAFT: AdminCatalogGraphDraft = {
  catalogGraphVersion: 0,
  defaultDisplayVariantRef: null,
  options: [],
  variants: [],
  media: [],
};
type TabKey = ProductFormTabKey;

const READINESS_CHECK_TABS: Record<ReadinessCheckKey, TabKey> = {
  basic: "basic",
  priced_sku: "variants",
  shared_media: "media",
  card_media: "media",
  shipping: "shipping",
  default_variant: "variants",
};

const READINESS_WARNING_TABS: Record<ReadinessWarningKey, TabKey> = {
  seo: "seo",
  option_media: "media",
};

const SHIPPING_SKU_KEYS = [
  "productWeight",
  "packageWidth",
  "packageDepth",
  "packageHeight",
  "packageWeight",
  "volumetricWeight",
] as const;

/** Maps a flat validation-error key (`variants.0.sku.price`) to its tab. */
function tabForErrorKey(key: string): TabKey {
  if (key.startsWith("variants.")) {
    return SHIPPING_SKU_KEYS.some((k) => key.includes(`.sku.${k}`))
      ? "shipping"
      : "variants";
  }
  if (key.startsWith("images.") || key.startsWith("detailBlocks.")) return "media";
  if (key === "slug" || key === "seoTitle" || key === "metaDescription")
    return "seo";
  if (
    DIMENSION_FIELDS.some((f) => f.key === key) ||
    key === "materials" ||
    key === "features"
  )
    return "specs";
  return "basic";
}

export interface ProductFormProps {
  initial: ProductFormValue;
  categories: AdminCategoryNode[];
  onSubmit: (v: ProductFormValue) => void;
  /** Kept for callers that still pass the old copy; the header derives its label from status truth. */
  submitLabel?: string;
  pending: boolean;
  error: string | null;
  savedPreview: SavedProductLinkContext | null;
  /**
   * Saved identity for the sticky header (server truth). Absent on /new.
   * The product number is display-only — it is minted once and never edited.
   */
  identity?: {
    name: string;
    productCode: string | null;
    coverImageUrl: string | null;
    updatedAt: string | null;
  } | null;
  /** Landing pages attached to this product; null while unknown. */
  landingCount?: number | null;
  /** Saved product id, for the rail's landing-page entry. */
  productId?: string | null;
  onManageLandingPages?: () => void;
  /** Canonical editor section requested by an internal deep link. */
  requestedSection?: ProductFormTabKey | null;
  /** Persisted SKU code requested by an internal search result. */
  requestedSkuCode?: string | null;
  /** Fires after every value change; /new uses it to autosave a local draft. */
  onChange?: (value: ProductFormValue) => void;
}

export function ProductForm({
  initial,
  categories,
  onSubmit,
  pending: productPending,
  error,
  savedPreview,
  identity = null,
  landingCount = null,
  productId = null,
  onManageLandingPages,
  requestedSection = null,
  requestedSkuCode = null,
  onChange,
}: ProductFormProps): ReactNode {
  const { t, lang } = useAdminI18n();
  const [savingBundles, setSavingBundles] = useState<Set<string>>(() => new Set());
  const pending = productPending || savingBundles.size > 0;
  const [value, setValue] = useState<ProductFormValue>(initial);
  // Re-sync when `initial` changes identity (Task 10: loaded after fetch).
  // Render-phase adjustment (same pattern as the products list URL sync);
  // an effect would cascade-render and trips react-hooks/set-state-in-effect.
  const [syncedInitial, setSyncedInitial] = useState<ProductFormValue>(initial);
  if (initial !== syncedInitial) {
    setSyncedInitial(initial);
    setValue(initial);
  }
  useEffect(() => {
    onChange?.(value);
  }, [onChange, value]);

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  // Blocking problems in rail form: graph/serializer issues raised by the last
  // submit attempt, each carrying the row it belongs to and its repairs.
  const [issues, setIssues] = useState<AdminProductIssue[]>([]);
  // Row to highlight after a jump or a one-click repair. The nonce re-arms the
  // scroll/focus effect when the same row is targeted twice.
  const [highlight, setHighlight] = useState<{
    key: string;
    nonce: number;
  } | null>(null);
  // Which editor tab is open. Panels are conditionally rendered but all state
  // lives in `value` above, so switching tabs never loses edits.
  const [activeTab, setActiveTab] = useState<TabKey>(
    requestedSection ?? "basic",
  );
  const requestIdentity = `${requestedSection ?? ""}\u0000${requestedSkuCode ?? ""}`;
  const [syncedRequestIdentity, setSyncedRequestIdentity] =
    useState(requestIdentity);
  if (requestIdentity !== syncedRequestIdentity) {
    setSyncedRequestIdentity(requestIdentity);
    if (requestedSection !== null) setActiveTab(requestedSection);
  }
  const legacySkuRefs = useRef(new Map<string, HTMLInputElement>());
  const pdpBannerHistory = usePdpBannerHistory();

  // --- Task 11: typed catalog graph mode ------------------------------------
  // Typed = the server payload carried options/media, so the options/matrix
  // editors own variant+pricing editing. Locked = catalogGraphVersion > 0 but
  // no typed payload (admin GET gap): the backend 409s legacy whole-list
  // writes for graph products, so the UI pauses those editors explicitly
  // instead of letting a doomed PATCH surface as a raw 409.
  const typed = value.graphTyped === true && value.graph !== undefined;
  const graphLocked = !typed && (value.graph?.catalogGraphVersion ?? 0) > 0;
  const graphDraft = typed && value.graph ? value.graph : null;
  const physicalModes = graphDraft
    ? deriveAdminPhysicalSpecificationGroups(graphDraft).map(group => group.isBundle)
    : value.variants.flatMap(variant => variant.sku?.status === "ACTIVE" ? [variant.sku.isBundle] : []);
  const pureBundle = physicalModes.length > 0 && physicalModes.every(Boolean);
  const [dimensionPreviewKey, setDimensionPreviewKey] = useState<string | null>(null);
  const dimensionPreviewMember = dimensionPreviewKey
    ? buildProductDimensionTargets(value).flatMap(target => target.members).find(member => member.key === dimensionPreviewKey)
    : undefined;
  const cardDraft = useMemo(() => {
    if (!graphDraft) return cardGraphFromLegacyForm(value);
    const draft = structuredClone(graphDraft);
    syncSharedMediaDraft(draft, value.images);
    return draft;
  }, [graphDraft, value]);
  const [cardPreviewVariantRef, setCardPreviewVariantRef] = useState<EntityRef | null>(null);
  const cardPreview = useMemo(() => buildProductCardPreview(value, cardDraft, cardPreviewVariantRef), [value, cardDraft, cardPreviewVariantRef]);

  useLayoutEffect(() => {
    if (
      requestedSection !== "variants" ||
      requestedSkuCode === null ||
      activeTab !== "variants" ||
      typed ||
      graphLocked
    ) {
      return;
    }
    const input = legacySkuRefs.current.get(requestedSkuCode);
    if (!input) return;
    input.focus();
    input.scrollIntoView({ block: "center" });
  }, [
    activeTab,
    graphLocked,
    requestedSection,
    requestedSkuCode,
    syncedInitial,
    typed,
  ]);

  const updateGraph = (mutate: (draft: AdminCatalogGraphDraft) => void): void => {
    setValue((prev) => {
      if (!prev.graph) return prev;
      const draft = structuredClone(prev.graph);
      mutate(draft);
      removeSupersededDefaultVariant(draft);
      return { ...prev, graph: draft };
    });
    clearValidation();
  };

  const updateCardGraph = (mutate: (draft: AdminCatalogGraphDraft) => void): void => {
    setValue(prev => {
      const draft = prev.graphTyped && prev.graph ? structuredClone(prev.graph) : cardGraphFromLegacyForm(prev);
      mutate(draft);
      removeSupersededDefaultVariant(draft);
      return { ...prev, graph: draft, graphTyped: true };
    });
    clearValidation();
  };

  // Candidates recompute whenever the graph changes; buildVariantCandidates
  // throws past the global constraints (0-value groups / >2 groups / >100
  // candidates) — the matrix then renders empty and the problem rail carries
  // the structure error (collectGraphIssues re-runs the same builder).
  const candidates = useMemo(() => {
    if (!graphDraft) return [];
    try {
      return buildVariantCandidates(graphDraft);
    } catch {
      return [];
    }
  }, [graphDraft]);

  const flatCategories = flattenCategories(categories);
  const leafCategories = flatCategories.filter((category) => category.isLeaf);
  // Legacy products may still sit on a root. Passing an empty set would make
  // every category invalid for the many payload-only callers that do not load
  // categories at all, so only validate when the tree was actually supplied.
  const leafCategoryIds =
    leafCategories.length > 0
      ? new Set(leafCategories.map((category) => category.id))
      : undefined;
  const selectedCategory = flatCategories.find((category) => category.id === value.categoryId);
  const selectedCategoryIsNonLeaf = selectedCategory !== undefined && !selectedCategory.isLeaf;
  const err = (key: string): string | undefined => fieldErrors[key];

  // --- side rail: derived, read-only ---------------------------------------
  // Dirty = the form differs from the last saved value. A JSON comparison is
  // enough for this shape (plain data, no cycles) and keeps the header honest.
  const dirty = useMemo(
    () => JSON.stringify(value) !== JSON.stringify(initial),
    [value, initial],
  );

  const savedAt = identity?.updatedAt ? new Date(identity.updatedAt) : null;
  const headerIdentity = identity
    ? {
        name: identity.name,
        productCode: identity.productCode,
        coverImageUrl: identity.coverImageUrl,
        lastSavedLabel:
          savedAt && !Number.isNaN(savedAt.getTime())
            ? t("product_form_last_saved", {
                date: savedAt.toLocaleString(lang === "zh" ? "zh-CN" : "en-PH", {
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                }),
              })
            : null,
      }
    : null;

  const readiness = useMemo(
    () =>
      productReadiness({
        name: value.name,
        slug: value.slug,
        categoryId: value.categoryId,
        tagline: value.tagline,
        description: value.description,
        images: value.images,
        graph: graphDraft,
        cardGraph: cardDraft,
        legacyVariants: value.variants,
      }),
    [value, graphDraft, cardDraft],
  );

  // The rail's blocking list is the SAME issue list the save path builds, so
  // the rail can never claim "ready" while a save would fail.
  const railBlocking = useMemo(
    () => (graphDraft ? collectGraphIssues(graphDraft, t) : []),
    [graphDraft, t],
  );

  const railPriceLabel = useMemo(() => {
    const prices = new Set<number>();
    if (graphDraft) {
      for (const variant of graphDraft.variants) {
        const sku = variant.sku;
        if (!sku || sku.status !== "ACTIVE" || sku.price === null) continue;
        if (Number.isFinite(sku.price)) prices.add(sku.price);
      }
    } else {
      for (const variant of value.variants) {
        const sku = variant.sku;
        if (!sku || sku.status !== "ACTIVE" || sku.price.trim() === "") continue;
        const price = Number(sku.price);
        if (Number.isFinite(price)) prices.add(price);
      }
    }
    const sorted = [...prices].sort((left, right) => left - right);
    if (sorted.length === 0) return "—";
    const lowest = formatAmount(String(sorted[0]));
    const highest = formatAmount(String(sorted[sorted.length - 1]));
    return lowest === highest ? lowest : `${lowest} – ${highest}`;
  }, [graphDraft, value.variants]);

  const clearValidation = (): void => {
    setFieldErrors({});
    setIssues([]);
  };

  const patch = (p: Partial<ProductFormValue>): void => {
    setValue((prev) => ({ ...prev, ...p }));
    clearValidation();
  };

  // Every value mutation clears the client validation state (same clearing
  // path as patch()); the parent server error is left untouched here — it
  // stays visible until the next submit attempt (see render below).
  // --- images ---------------------------------------------------------------
  const setImage = (i: number, p: Partial<ImageFormValue>): void => {
    setValue((prev) => ({
      ...prev,
      images: prev.images.map((img, j) => (j === i ? {
        ...img, ...p, ...(p.type === "VIDEO" ? { isScene: false } : {}),
      } : img)),
    }));
    clearValidation();
  };
  const addImage = (type: "IMAGE" | "VIDEO" = "IMAGE"): void => {
    setValue((prev) => ({ ...prev, images: appendImage(prev.images, type) }));
    clearValidation();
  };
  const addMediaWithUrl = (media: { url: string; type: "IMAGE" | "VIDEO" }): void => {
    setValue((prev) => ({
      ...prev,
      images: appendImage(prev.images, media.type, media.url),
    }));
    clearValidation();
  };
  const uploadTargets = new Set([
    "detail",
    ...(graphLocked ? [] : [
      "shared",
      ...(value.graph?.options.flatMap((option) => option.values.map((row) => `value:${entityRowKey(row)}`)) ?? []),
      ...(value.graph?.variants.map((row) => `variant:${entityRowKey(row)}`) ?? []),
      ...cardDraft.variants.flatMap(row => (["cover", "hover"] as const).map(slot => `card:${entityRowKey(row)}:${slot}`)),
    ]),
  ]);
  const batchUpload = useMediaBatchUpload({ disabled: pending, isTargetAvailable: (key) => uploadTargets.has(key), profile: "product" });
  // Scoped receipts live inside their option-value/variant details, which can be
  // collapsed or disappear with the active driver, so their failures are also
  // surfaced here — a failed filename must never be hidden by a closed scope.
  const scopedUploadReceipts = Object.entries(batchUpload.results).filter(([key, files]) => key !== "shared" && key !== "detail" && files.some((file) => file.status === "failed"));
  const removeImage = (i: number): void => {
    setValue((prev) => ({
      ...prev,
      images: prev.images.filter((_, j) => j !== i),
    }));
    clearValidation();
  };
  /**
   * Swaps two image cards and renumbers every sortOrder, so the visual order
   * and the stored order cannot drift apart (cover = lowest sortOrder).
   */
  const moveImage = (i: number, delta: -1 | 1): void => {
    setValue((prev) => {
      const j = i + delta;
      if (j < 0 || j >= prev.images.length) return prev;
      const next = [...prev.images];
      [next[i], next[j]] = [next[j], next[i]];
      return {
        ...prev,
        images: next.map((img, k) => ({ ...img, sortOrder: String(k) })),
      };
    });
    clearValidation();
  };
  /** Drag-and-drop reorder for image cards: move `from` to `to`. */
  const moveImageTo = (from: number, to: number): void => {
    setValue((prev) => {
      if (from === to || from < 0 || to < 0 || from >= prev.images.length || to >= prev.images.length)
        return prev;
      const next = [...prev.images];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return {
        ...prev,
        images: next.map((img, k) => ({ ...img, sortOrder: String(k) })),
      };
    });
    clearValidation();
  };
  /** "Set as cover" = move the card to the front (sortOrder 0). */
  const setCoverImage = (i: number): void => moveImageTo(i, 0);

  // --- features (spec bullets, one line each) -------------------------------
  const setFeatureLine = (i: number, line: string): void => {
    setValue((prev) => ({
      ...prev,
      features: prev.features.map((raw, j) =>
        j === i
          ? isHiddenFeatureLine(raw)
            ? `${HIDDEN_FEATURE_PREFIX}${line}`
            : line
          : raw,
      ),
    }));
    clearValidation();
  };
  const toggleFeatureLine = (i: number): void => {
    setValue((prev) => ({
      ...prev,
      features: prev.features.map((raw, j) =>
        j === i ? toggleFeatureLineVisibility(raw) : raw,
      ),
    }));
    clearValidation();
  };
  const addFeatureLine = (): void => {
    setValue((prev) => ({ ...prev, features: [...prev.features, ""] }));
    clearValidation();
  };
  const removeFeatureLine = (i: number): void => {
    setValue((prev) => ({
      ...prev,
      features: prev.features.filter((_, j) => j !== i),
    }));
    clearValidation();
  };
  const moveFeatureLine = (i: number, delta: -1 | 1): void => {
    setValue((prev) => {
      const j = i + delta;
      if (j < 0 || j >= prev.features.length) return prev;
      const next = [...prev.features];
      [next[i], next[j]] = [next[j], next[i]];
      return { ...prev, features: next };
    });
    clearValidation();
  };

  // --- detail blocks --------------------------------------------------------
  const setDetailBlock = (i: number, p: Partial<DetailBlockFormValue>): void => {
    setValue((prev) => ({
      ...prev,
      detailBlocks: prev.detailBlocks.map((b, j) => (j === i ? { ...b, ...p } : b)),
    }));
    clearValidation();
  };
  const addDetailMedia = (
    media: { url: string; type: "IMAGE" | "VIDEO" },
    scope: DetailMediaScope = { optionValueId: "", variantId: "" },
    opts?: { groupKey?: string },
  ): void => {
    setValue((prev) => ({
      ...prev,
      detailBlocks: [...prev.detailBlocks, {
        ...media,
        altText: "",
        sortOrder: nextImageSortOrder(prev.detailBlocks),
        ...(scope.optionValueId ? { optionValueId: scope.optionValueId } : {}),
        ...(scope.variantId ? { variantId: scope.variantId } : {}),
        ...(opts?.groupKey ? { groupKey: opts.groupKey } : {}),
      }],
    }));
    clearValidation();
  };
  const removeDetailBlock = (i: number): void => {
    setValue((prev) => ({
      ...prev,
      detailBlocks: prev.detailBlocks
        .filter((_, j) => j !== i)
        .map((b, k) => ({ ...b, sortOrder: String(k) })),
    }));
    clearValidation();
  };
  /**
   * Swaps a block with its neighbour and renumbers every sortOrder, so the
   * visual order and the stored order cannot drift apart.
   */
  const moveDetailBlock = (i: number, delta: -1 | 1): void => {
    setValue((prev) => {
      const j = i + delta;
      if (j < 0 || j >= prev.detailBlocks.length) return prev;
      const next = [...prev.detailBlocks];
      [next[i], next[j]] = [next[j], next[i]];
      return {
        ...prev,
        detailBlocks: next.map((b, k) => ({ ...b, sortOrder: String(k) })),
      };
    });
    clearValidation();
  };
  /** Drag-and-drop reorder for detail blocks: move `from` to `to`. */
  const moveDetailBlockTo = (from: number, to: number): void => {
    setValue((prev) => {
      if (
        from === to ||
        from < 0 ||
        to < 0 ||
        from >= prev.detailBlocks.length ||
        to >= prev.detailBlocks.length
      ) {
        return prev;
      }
      const next = [...prev.detailBlocks];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return {
        ...prev,
        detailBlocks: next.map((b, k) => ({ ...b, sortOrder: String(k) })),
      };
    });
    clearValidation();
  };

  // --- variants -------------------------------------------------------------
  const setVariant = (i: number, p: Partial<VariantFormValue>): void => {
    setValue((prev) => ({
      ...prev,
      variants: prev.variants.map((vr, j) =>
        j === i ? { ...vr, ...p } : vr,
      ),
    }));
    clearValidation();
  };
  const setSku = (i: number, p: Partial<SkuFormValue>): void => {
    setValue((prev) => ({
      ...prev,
      variants: prev.variants.map((vr, j) =>
        j === i && vr.sku ? { ...vr, sku: { ...vr.sku, ...p } } : vr,
      ),
    }));
    clearValidation();
  };

  // --- SKU sales stage dialog (same endpoint as the inventory page) --------
  const [stageTarget, setStageTarget] = useState<SkuStageDialogTarget | null>(null);
  const openStageDialog = (sku: SkuFormValue): void => {
    if (!sku.id) return;
    setStageTarget({
      skuId: sku.id,
      skuCode: sku.skuCode,
      salesStage: sku.salesStage ?? "ON_SALE",
      trialOrderLimit: sku.trialOrderLimit ?? null,
      expectedArrivalDate: sku.expectedArrivalDate ?? null,
      qianyiSkuCode: sku.qianyiSkuCode ?? null,
    });
  };
  const applyStageSaved = (
    skuId: string,
    saved: { salesStage: SkuStageDialogTarget["salesStage"]; trialOrderLimit: number | null; expectedArrivalDate: string | null },
  ): void => {
    setValue((prev) => {
      const variants = prev.variants.map((vr) => {
        if (!vr.sku || vr.sku.id !== skuId) return vr;
        const sellable = computeSellableAfterStage({
          salesStage: saved.salesStage,
          trialOrderLimit: saved.trialOrderLimit,
          onHand: Number(vr.sku.stock) || 0,
          reserved: Number(vr.sku.reserved) || 0,
          openPlanQuantity: vr.sku.openPlanQuantity ?? 0,
          activeQuotaRemaining: vr.sku.activeQuotaRemaining ?? 0,
        });
        return {
          ...vr,
          sku: {
            ...vr.sku,
            salesStage: saved.salesStage,
            trialOrderLimit: saved.trialOrderLimit,
            expectedArrivalDate: saved.expectedArrivalDate,
            sellable: String(sellable),
          },
        };
      });
      let graph = prev.graph;
      if (graph) {
        graph = {
          ...graph,
          variants: graph.variants.map((variant) => {
            if (!variant.sku || variant.sku.id !== skuId) return variant;
            const sellable = computeSellableAfterStage({
              salesStage: saved.salesStage,
              trialOrderLimit: saved.trialOrderLimit,
              onHand: variant.sku.onHand,
              reserved: variant.sku.reserved ?? 0,
              openPlanQuantity: variant.sku.openPlanQuantity ?? 0,
              activeQuotaRemaining: variant.sku.activeQuotaRemaining ?? 0,
            });
            return {
              ...variant,
              sku: {
                ...variant.sku,
                salesStage: saved.salesStage,
                trialOrderLimit: saved.trialOrderLimit,
                expectedArrivalDate: saved.expectedArrivalDate,
                sellableInventory: sellable,
              },
            };
          }),
        };
      }
      return { ...prev, variants, graph };
    });
    clearValidation();
  };

  // --- procurement & cost (single source: SKU rows + Supplier record) ------
  const [suppliers, setSuppliers] = useState<AdminSupplier[]>([]);
  useEffect(() => {
    if (typeof adminApi.listSuppliers !== "function") return;
    let active = true;
    adminApi
      .listSuppliers()
      .then((list) => {
        if (active) setSuppliers(list);
      })
      .catch(() => {
        // The procurement block still works without the picker list.
      });
    return () => {
      active = false;
    };
  }, []);

  const procurementRows = useMemo<ProcurementSkuRow[]>(() => {
    if (typed && graphDraft) {
      return graphDraft.variants.flatMap((variant) => {
        if (!variant.sku) return [];
        return [{
          key: entityRowKey(variant),
          skuCode: variant.sku.skuCode,
          label: variantDisplayName(graphDraft, variant),
          supplierId: variant.sku.supplierId ?? "",
          supplierCost: variant.sku.supplierCost,
          landedCost: variant.sku.landedCost,
          costCurrency: variant.sku.costCurrency ?? "",
        }];
      });
    }
    return value.variants.flatMap((variant, index) => {
      if (!variant.sku) return [];
      const sku = variant.sku;
      return [{
        key: variant.id ?? variant.clientKey ?? `legacy-${index}`,
        skuCode: sku.skuCode,
        label: variant.name,
        supplierId: sku.supplierId,
        supplierCost: previewNumber(sku.supplierCost),
        landedCost: previewNumber(sku.landedCost),
        costCurrency: sku.costCurrency,
      }];
    });
  }, [typed, graphDraft, value.variants]);

  const patchProcurementSku = (
    key: string,
    patch: Partial<
      Pick<
        ProcurementSkuRow,
        "supplierId" | "supplierCost" | "landedCost" | "costCurrency"
      >
    >,
  ): void => {
    if (typed && graphDraft) {
      updateGraph((draft) => {
        const variant = draft.variants.find((row) => entityRowKey(row) === key);
        if (!variant?.sku) return;
        if (patch.supplierId !== undefined) {
          variant.sku.supplierId = patch.supplierId || null;
        }
        if (patch.supplierCost !== undefined) {
          variant.sku.supplierCost = patch.supplierCost;
        }
        if (patch.landedCost !== undefined) {
          variant.sku.landedCost = patch.landedCost;
        }
        if (patch.costCurrency !== undefined) {
          variant.sku.costCurrency = patch.costCurrency.trim() || null;
        }
      });
      return;
    }
    const index = value.variants.findIndex(
      (variant, i) =>
        (variant.id ?? variant.clientKey ?? `legacy-${i}`) === key,
    );
    if (index < 0 || !value.variants[index]?.sku) return;
    const skuPatch: Partial<SkuFormValue> = {};
    if (patch.supplierId !== undefined) skuPatch.supplierId = patch.supplierId;
    if (patch.supplierCost !== undefined) {
      skuPatch.supplierCost =
        patch.supplierCost === null ? "" : String(patch.supplierCost);
    }
    if (patch.landedCost !== undefined) {
      skuPatch.landedCost =
        patch.landedCost === null ? "" : String(patch.landedCost);
    }
    if (patch.costCurrency !== undefined) {
      skuPatch.costCurrency = patch.costCurrency;
    }
    setSku(index, skuPatch);
  };
  const addVariant = (): void => {
    setValue((prev) => {
      const clientKey = freshClientKey("legacy-variant", {
        catalogGraphVersion: 0, options: [], media: [],
        variants: prev.variants.map(row => ({
          ...row, position: 0, combinationKey: "", optionValueRefs: [], sku: null,
        })),
      });
      return { ...prev, variants: [...prev.variants, { clientKey, name: "", position: "", sku: null }] };
    });
    clearValidation();
  };
  const removeVariant = (i: number): void => {
    setValue((prev) => ({
      ...prev,
      variants: prev.variants.filter((_, j) => j !== i),
    }));
    clearValidation();
  };

  const toggleSolution = (solution: string, checked: boolean): void =>
    patch({
      solutions: checked
        ? [...value.solutions, solution]
        : value.solutions.filter((s) => s !== solution),
    });

  // Derive a kebab-case slug from the English product name. Product names
  // are English by convention; non-ASCII runs collapse to separators, so a
  // Chinese-only name would produce an empty slug (button then no-ops).
  const autoSlug = (): void => {
    const slug = value.name
      .trim()
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120);
    if (slug) patch({ slug });
  };

  // Renders one numeric SKU field (price group / cost group / logistics
  // group) with its localized operator hint.
  const renderSkuField = (
    variantIndex: number,
    key: Exclude<keyof SkuFormValue, "isBundle" | "bundleVersion" | "salesStage" | "sellable" | "trialOrderLimit" | "expectedArrivalDate" | "qianyiSkuCode" | "activeQuotaRemaining" | "openPlanQuantity">,
  ): ReactNode => {
    const sku = value.variants[variantIndex]?.sku ?? null;
    const labelKey = SKU_LABEL_KEYS[key];
    const hintKey = SKU_FIELD_HINT_KEYS[key];
    return (
      <Field
        key={key}
        label={labelKey ? t(labelKey) : key}
        htmlFor={`pf-variants-${variantIndex}-sku-${key}`}
        error={err(`variants.${variantIndex}.sku.${key}`)}
        hint={hintKey ? t(hintKey) : undefined}
      >
        <TextInput
          id={`pf-variants-${variantIndex}-sku-${key}`}
          inputMode="decimal"
          value={sku ? sku[key] : ""}
          onChange={(e) =>
            setSku(variantIndex, {
              [key]: e.target.value,
            } as Partial<SkuFormValue>)
          }
          autoComplete="off"
        />
      </Field>
    );
  };

  /** Serializes + submits the one form value using its selected wire status. */
  const submitForm = (): void => {
    if (pending || batchUpload.uploading) return;
    const target = value;
    // Task 11: typed-graph validation runs BEFORE the legacy serializer so a
    // graph problem jumps straight to the editors even when basics are fine.
    if (typed && target.graph) {
      const graphIssues = collectGraphIssues(target.graph, t);
      if (graphIssues.length > 0) {
        setIssues(graphIssues);
        // Jump straight to the first failing section.
        setActiveTab(graphIssues[0].tab);
        return;
      }
    }
    // The active translator rides along so field-level errors match the UI
    // language (the default English fallback stays for payload-only callers).
    const result = serializeFormValue(target, t, leafCategoryIds);
    if (!result.ok) {
      setFieldErrors(result.fieldErrors);
      // Say WHICH tab holds the errors — with panels hidden, a generic
      // "fix the highlighted fields" leaves the operator hunting.
      const brokenTabs = [
        ...new Set(Object.keys(result.fieldErrors).map(tabForErrorKey)),
      ].map((key) => {
        const tab = TABS.find((candidate) => candidate.key === key);
        return tab ? t(tab.labelKey) : key;
      });
      const firstKey = Object.keys(result.fieldErrors)[0];
      const firstTab = firstKey ? tabForErrorKey(firstKey) : "basic";
      if (firstKey) {
        setHighlight((previous) => ({
          key: firstKey,
          nonce: (previous?.nonce ?? 0) + 1,
        }));
      }
      setIssues([
        {
          id: "serializer",
          message: t("product_form_validation_summary", {
            tabs: brokenTabs.join(lang === "zh" ? "、" : ", "),
          }),
          tab: firstTab,
          actions: [],
        },
      ]);
      // Jump straight to the first failing tab.
      setActiveTab(firstTab);
      return;
    }
    setFieldErrors({});
    setIssues([]);
    setHighlight(null);
    onSubmit(target);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    submitForm();
  };

  // --- persistent problem rail ---------------------------------------------
  // The backend validates the PATCH as a self-contained graph, so a rejection
  // arrives as raw English. Parsing it here turns it into the same card the
  // client validation produces: what is wrong, where, and how to fix it.
  const serverIssues =
    error && issues.length === 0 && Object.keys(fieldErrors).length === 0
      ? serverIssuesFromError(error, graphDraft ?? EMPTY_GRAPH_DRAFT, t)
      : [];
  const railIssues = issues.length > 0 ? issues : serverIssues;

  const applyIssueAction = (action: AdminProductIssueAction): void => {
    if (!action.optionKey || !graphDraft) return;
    const optionKey = action.optionKey;
    const draft = structuredClone(graphDraft);
    const option = draft.options.find(
      (candidate) => entityRowKey(candidate) === optionKey,
    );
    if (!option) return;
    if (action.kind === "enable-values") {
      option.values.forEach((value) => {
        value.isActive = true;
      });
    } else if (action.kind === "disable-option") {
      option.isActive = false;
    } else {
      return;
    }
    setValue((prev) => ({ ...prev, graph: draft }));
    // Re-derive the remaining problems from the repaired draft so a fixed
    // issue disappears while the rest stay listed.
    setIssues(collectGraphIssues(draft, t));
    setHighlight((prev) => ({ key: optionKey, nonce: (prev?.nonce ?? 0) + 1 }));
    setActiveTab("variants");
  };

  const jumpToIssue = (issue: AdminProductIssue): void => {
    setActiveTab(issue.tab);
    if (issue.highlightKey) {
      const key = issue.highlightKey;
      setHighlight((prev) => ({ key, nonce: (prev?.nonce ?? 0) + 1 }));
    }
  };

  useEffect(() => {
    if (!highlight) return;
    let active = true;
    const focusHighlightedRow = () => {
      if (!active) return;
      const row = document.getElementById(`pf-row-${highlight.key}`);
      if (!row) return;
      row.scrollIntoView?.({ block: "center" });
      row
        .querySelector<HTMLElement>(
          "[data-problem-focus], select, input, button",
        )
        ?.focus();
    };
    focusHighlightedRow();
    // Native <details> applies its open state after the rail click commits.
    // Repeating in a microtask keeps focus inside the newly revealed editor.
    queueMicrotask(focusHighlightedRow);
    return () => {
      active = false;
    };
  }, [highlight, activeTab]);

  const tabIndicators = Object.fromEntries(
    TABS.map((tab) => {
      const fieldBlocking = Object.keys(fieldErrors).filter(
        (key) => tabForErrorKey(key) === tab.key,
      ).length;
      const issueIds = new Set(
        [...railBlocking, ...railIssues]
          .filter(
            (issue) => issue.tab === tab.key && issue.id !== "serializer",
          )
          .map((issue) => issue.id),
      );
      const incompleteChecks = readiness.checks.filter(
        (check) =>
          !check.ok && READINESS_CHECK_TABS[check.key] === tab.key,
      ).length;
      const advisoryWarnings = readiness.warnings.filter(
        (warning) => READINESS_WARNING_TABS[warning.key] === tab.key,
      ).length;
      return [
        tab.key,
        {
          blocking: fieldBlocking + issueIds.size,
          warning: incompleteChecks + advisoryWarnings,
        },
      ];
    }),
  ) as Record<TabKey, { blocking: number; warning: number }>;

  return (
    <>
    <form onSubmit={handleSubmit} noValidate>
      <ProductFormHeader
        currentStatus={value.status}
        savedStatus={savedPreview?.status ?? null}
        pending={pending}
        saveDisabledReason={batchUpload.uploading ? t("product_media_batch_wait") : null}
        currentTab={activeTab}
        tabIndicators={tabIndicators}
        labels={{
          back: t("product_form_back"),
          status: t("product_form_status"),
          statusOptions: {
            DRAFT: t("product_form_status_draft"),
            ACTIVE: t("product_form_status_active"),
            DISABLED: t("product_form_status_disabled"),
          },
          tabs: {
            basic: t("product_form_tab_basic"),
            media: t("product_form_tab_media"),
            variants: t("product_form_tab_variants"),
            specs: t("product_form_tab_specs"),
            shipping: t("product_form_tab_shipping"),
            seo: t("product_form_tab_seo"),
            faq: t("product_form_tab_faq"),
            report: t("product_form_tab_report"),
            preview: t("product_form_tab_preview"),
          },
          tabsAria: t("product_form_tabs_aria"),
          statusAria: t("product_form_status_aria"),
          tabBlockingCount: (count) =>
            t("product_form_tab_blocking_count", { count }),
          tabWarningCount: (count) =>
            t("product_form_tab_warning_count", { count }),
          saveDraft: t("product_form_save_draft"),
          savePublish: t("product_form_save_publish"),
          saveChanges: t("product_form_save_changes"),
          saveUnpublish: t("product_form_save_unpublish"),
          saving: t("product_form_saving"),
          unsavedChanges: t("product_form_unsaved"),
          previewAction: t("product_form_preview_action"),
          newProduct: t("product_form_new_title"),
        }}
        identity={headerIdentity}
        dirty={dirty}
        onStatusChange={(status) => patch({ status })}
        onTabChange={setActiveTab}
        onSubmitIntent={() => undefined}
        errorRail={
          <ProductFormErrorRail
            issues={railIssues}
            onAction={applyIssueAction}
            onJump={jumpToIssue}
          />
        }
      />

      {scopedUploadReceipts.map(([key, files]) => (
        <div key={key} className="mb-3 flex items-start justify-between gap-3 rounded-lg border border-sale/30 bg-sale/5 p-3 text-xs text-red-700">
          <ul role="alert" className="max-h-24 overflow-y-auto break-words">
            {files.filter((file) => file.status === "failed").map((file, index) => <li key={index}>{t("product_media_batch_failure", { name: file.name, reason: file.reason ?? "" })}</li>)}
          </ul>
          <button type="button" aria-label={t("product_media_batch_dismiss")} onClick={() => batchUpload.dismiss(key)} className="shrink-0">×</button>
        </div>
      ))}
      <details className="mb-5 rounded-lg border border-border bg-card px-3 py-2 text-xs text-ink-secondary">
        <summary className="cursor-pointer list-none font-semibold text-cta">
          {t("product_form_help_summary")}
          <span aria-hidden className="ml-1 text-ink-muted">⌄</span>
        </summary>
        <p className="mt-2 leading-relaxed">
          {t("product_form_workflow_hint")}
        </p>
      </details>

      {/* Wide workspace: the form takes the room it needs. At desktop widths,
          the read-only rail stays visible below the sticky editor header. */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
      <div
        role="tabpanel"
        id={`pf-panel-${activeTab}`}
        aria-labelledby={`pf-tab-${activeTab}`}
        className="flex min-w-0 flex-col gap-6"
      >

        {activeTab === "basic" && (
          <>
            <Section title={t("product_basic_title")} hint={t("product_basic_hint")}>
              <div className="flex flex-col gap-6">
                <section aria-labelledby="pf-basic-storefront-heading">
                  <h3
                    id="pf-basic-storefront-heading"
                    className="mb-3 text-sm font-semibold text-ink"
                  >
                    {t("product_basic_group_storefront")}
                  </h3>
                  <div className="grid gap-4 md:grid-cols-2">
                    <Field
                      label={t("product_basic_name_label")}
                      htmlFor="pf-name"
                      error={err("name")}
                      hint={<span title={t("product_basic_name_tooltip")}>{t("product_basic_name_hint")}</span>}
                    >
                      <TextInput
                        id="pf-name"
                        value={value.name}
                        maxLength={255}
                        onChange={(e) => patch({ name: e.target.value })}
                        autoComplete="off"
                      />
                    </Field>
                    <Field
                      label={t("product_basic_code_label")}
                      htmlFor="pf-product-code"
                      hint={t("product_basic_code_hint")}
                    >
                      <TextInput
                        id="pf-product-code"
                        aria-label={t("product_basic_code_label")}
                        value={identity?.productCode ?? t("product_basic_code_pending")}
                        readOnly
                        className="bg-background font-mono text-ink-secondary"
                      />
                    </Field>
                    <Field
                      label={t("product_basic_category_label")}
                      htmlFor="pf-category"
                      error={err("categoryId")}
                      hint={<span title={t("product_basic_category_tooltip")}>{t("product_basic_category_hint")}</span>}
                    >
                      <Select
                        id="pf-category"
                        value={value.categoryId}
                        onChange={(e) => patch({ categoryId: e.target.value })}
                      >
                        <option value="" disabled>
                          {t("product_basic_category_placeholder")}
                        </option>
                        {selectedCategoryIsNonLeaf ? (
                          <option value={value.categoryId} disabled>
                            {selectedCategory.name}
                            {" — "}
                            {t("product_basic_category_not_leaf")}
                          </option>
                        ) : null}
                        {leafCategories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {"  ".repeat(cat.depth)}
                            {cat.depth > 0 ? "– " : ""}
                            {cat.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field
                      label={t("product_basic_tagline_label")}
                      htmlFor="pf-tagline"
                      error={err("tagline")}
                      hint={<span title={t("product_basic_tagline_tooltip")}>{t("product_basic_tagline_hint")}</span>}
                    >
                      <TextInput
                        id="pf-tagline"
                        value={value.tagline}
                        maxLength={200}
                        placeholder="Space-saving 3-tier cabinet with clear doors"
                        onChange={(e) => patch({ tagline: e.target.value })}
                        autoComplete="off"
                      />
                    </Field>
                    <div className="md:col-span-2">
                      <Field
                        label={t("product_basic_description_label")}
                        htmlFor="pf-description"
                        error={err("description")}
                        hint={<span title={t("product_basic_description_tooltip")}>{t("product_basic_description_hint")}</span>}
                      >
                        <Textarea
                          id="pf-description"
                          rows={3}
                          value={value.description}
                          onChange={(e) => patch({ description: e.target.value })}
                        />
                      </Field>
                    </div>
                  </div>
                </section>

                <section
                  aria-labelledby="pf-basic-operations-heading"
                  className="border-t border-border pt-5"
                >
                  <h3
                    id="pf-basic-operations-heading"
                    className="mb-3 text-sm font-semibold text-ink"
                  >
                    {t("product_basic_group_operations")}
                  </h3>
                  <div className="grid gap-4 md:grid-cols-2">

                <Field
                  label={t("product_basic_room_label")}
                  htmlFor="pf-room"
                  error={err("room")}
                  hint={
                    <span title={t("product_basic_room_tooltip")}>
                      {t("product_basic_room_hint")}
                    </span>
                  }
                >
                  <Select
                    id="pf-room"
                    value={value.room}
                    onChange={(e) => patch({ room: e.target.value })}
                  >
                    <option value="">—</option>
                    {ROOMS.map((r) => (
                      <option key={r} value={r}>
                        {ROOM_LABEL_KEYS[r] ? t(ROOM_LABEL_KEYS[r]) : r}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field
                  label={t("product_basic_role_label")}
                  htmlFor="pf-internal-role"
                  error={err("internalRole")}
                  hint={
                    <span title={t("product_basic_role_tooltip")}>
                      {t("product_basic_role_hint")}
                    </span>
                  }
                >
                  <Select
                    id="pf-internal-role"
                    value={value.internalRole}
                    onChange={(e) => patch({ internalRole: e.target.value })}
                  >
                    <option value="">—</option>
                    {INTERNAL_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL_KEYS[r] ? t(ROLE_LABEL_KEYS[r]) : r}
                      </option>
                    ))}
                  </Select>
                </Field>

                <fieldset className="md:col-span-2">
                  <legend className="flex items-center gap-1.5 text-sm font-medium text-ink">
                    {t("product_basic_solutions_legend")}
                    <AdminHelpTip text={t("product_basic_solutions_hint")} />
                  </legend>
                  <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {SOLUTIONS.map((s) => (
                      <li key={s}>
                        <label className="flex items-center gap-2 text-sm text-ink">
                          <input
                            type="checkbox"
                            value={s}
                            checked={value.solutions.includes(s)}
                            onChange={(e) => toggleSolution(s, e.target.checked)}
                            className="h-4 w-4 rounded border-border accent-cta"
                          />
                          {SOLUTION_LABEL_KEYS[s] ? t(SOLUTION_LABEL_KEYS[s]) : s}
                        </label>
                      </li>
                    ))}
                  </ul>
                </fieldset>

                <Field
                  label={t("product_basic_solutions_visibility_label")}
                  htmlFor="pf-solutions-visibility"
                  hint={t("product_basic_solutions_visibility_hint")}
                >
                  <Select
                    id="pf-solutions-visibility"
                    value={value.sellingPointsVisibility}
                    onChange={(e) =>
                      patch({
                        sellingPointsVisibility: e.target
                          .value as SellingPointsVisibility,
                      })
                    }
                  >
                    {SOLUTION_VISIBILITY_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {t(`product_solutions_visibility_${option}`)}
                      </option>
                    ))}
                  </Select>
                </Field>

                <fieldset className="md:col-span-2">
                  <legend className="flex items-center gap-1.5 text-sm font-medium text-ink">
                    {t("product_pdp_banner_legend")}
                    <AdminHelpTip text={t("product_pdp_banner_hint")} />
                  </legend>
                  <label className="mt-2 flex items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={value.pdpBannerEnabled}
                      onChange={(e) =>
                        patch({ pdpBannerEnabled: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-border accent-cta"
                    />
                    {t("product_pdp_banner_enabled_label")}
                  </label>
                  <label className="mt-2 flex items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={value.pdpBannerCountdownEnabled}
                      onChange={(e) =>
                        patch({
                          pdpBannerCountdownEnabled: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-border accent-cta"
                    />
                    {t("product_pdp_banner_countdown_label")}
                  </label>
                  <PdpBannerFields
                    id="pf-pdp-banner"
                    history={pdpBannerHistory}
                    countdownEnabled={value.pdpBannerCountdownEnabled}
                    value={{ text: value.pdpBannerText, background: value.pdpBannerBackground, textColor: value.pdpBannerTextColor }}
                    onChange={(next) => patch({
                      ...(next.text !== undefined ? { pdpBannerText: next.text } : {}),
                      ...(next.background !== undefined ? { pdpBannerBackground: next.background } : {}),
                      ...(next.textColor !== undefined ? { pdpBannerTextColor: next.textColor } : {}),
                    })}
                    errors={{ text: err("pdpBannerText"), background: err("pdpBannerBackground"), textColor: err("pdpBannerTextColor") }}
                  />
                </fieldset>
                  </div>
                </section>
              </div>
            </Section>
          </>
        )}

        {activeTab === "media" && (
          <ProductMediaPanel
            graphLocked={graphLocked}
            graphVersion={value.graph?.catalogGraphVersion ?? 0}
            pending={pending}
            graphDraft={graphDraft}
            onGraphChange={typed && graphDraft ? updateGraph : null}
            cardMediaEditor={{ draft: cardDraft, onChange: updateCardGraph, batchUpload, onPreviewVariant: setCardPreviewVariantRef }}
            cardPreview={<ProductCard product={cardPreview} interactionMode="preview" />}
            highlightKey={highlight?.key ?? null}
            highlightNonce={highlight?.nonce ?? 0}
            sharedMedia={{
              images: value.images,
              pending,
              highlightKey: highlight?.key ?? null,
              fieldErrors,
              onPatch: setImage,
              onMove: moveImage,
              onReorder: moveImageTo,
              onSetCover: setCoverImage,
              onRemove: removeImage,
              onAdd: addImage,
              onAddMedia: addMediaWithUrl,
              batchUpload,
            }}
            detailMedia={{
              blocks: value.detailBlocks,
              pending,
              highlightKey: highlight?.key ?? null,
              fieldErrors,
              onPatch: setDetailBlock,
              onMove: moveDetailBlock,
              onReorder: moveDetailBlockTo,
              onRemove: removeDetailBlock,
              onAddMedia: addDetailMedia,
              scopeOptions: detailBlockScopeOptions(
                value.graph,
                t("product_detail_scope_shared"),
              ),
              batchUpload,
            }}
          />
        )}

        {activeTab === "report" && (
          <ProductMediaReportPanel productId={productId} />
        )}

        {activeTab === "specs" && (
            <>
              {pureBundle ? (
                <Section title={t("product_specs_dimensions_title")}>
                  <p className="text-sm text-ink-muted">{t("physical_group_bundle_dimensions")}</p>
                </Section>
              ) : (
                <Section title={t("product_specs_dimensions_title")}>
                  <div className="mb-4 grid min-w-0 grid-cols-3 gap-3">
                    {DIMENSION_FIELDS.slice(0, 3).map(({ key, labelKey }) => (
                      <Field key={key} label={`${t(labelKey)} (cm)`} htmlFor={`pf-${key}`} error={err(key)}>
                        <TextInput id={`pf-${key}`} inputMode="decimal" placeholder="—"
                          value={value[key]} onChange={event => patch({ [key]: event.target.value })} autoComplete="off" />
                      </Field>
                    ))}
                  </div>
                  <details className="mb-4 rounded-lg border border-border">
                    <summary className="min-h-10 cursor-pointer px-3 py-2 text-sm font-medium">{t("dimension_parse")}</summary>
                    <ProductDimensionsAssist value={value} onApply={patch} disabled={pending || batchUpload.uploading} />
                  </details>
                  <ProductDimensionTable value={value} disabled={pending || batchUpload.uploading}
                    onChange={update => { setValue(update); clearValidation(); }}
                    onPreview={memberKey => { setDimensionPreviewKey(memberKey ?? buildProductDimensionTargets(value).find(target => target.editable)?.members[0]?.key ?? null); setActiveTab("preview"); }} />
                  <details className="mt-4 border-t border-border pt-3" open={DIMENSION_FIELDS.slice(3).some(({ key }) => Boolean(err(key))) || undefined}>
                    <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium">{t("dimension_folded")}</summary>
                    <div className="mt-2 grid min-w-0 grid-cols-3 gap-3">
                      {DIMENSION_FIELDS.slice(3).map(({ key, labelKey }) => (
                        <Field key={key} label={`${t(labelKey)} (cm)`} htmlFor={`pf-${key}`} error={err(key)}>
                          <TextInput id={`pf-${key}`} inputMode="decimal" placeholder="—"
                            value={value[key]} onChange={event => patch({ [key]: event.target.value })} autoComplete="off" />
                        </Field>
                      ))}
                    </div>
                  </details>
                </Section>
              )}

              <Section title={t("product_specs_materials_title")}>
                <Field
                  label={t("product_specs_materials_label")}
                  htmlFor="pf-materials"
                  error={err("materials")}
                >
                  <Textarea
                    id="pf-materials"
                    rows={2}
                    value={value.materials}
                    maxLength={1000}
                    onChange={(e) => patch({ materials: e.target.value })}
                  />
                </Field>
              </Section>

              <Section title={t("product_specs_features_title")}>
                <label
                  htmlFor="pf-highlights-visible"
                  className="flex items-center gap-2 text-sm text-ink"
                >
                  <input
                    id="pf-highlights-visible"
                    type="checkbox"
                    checked={value.highlightsVisible}
                    aria-describedby="pf-highlights-visible-hint"
                    onChange={(e) =>
                      patch({ highlightsVisible: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-border accent-cta"
                  />
                  {t("product_specs_features_visible_label")}
                </label>
                <p
                  id="pf-highlights-visible-hint"
                  className="mb-4 mt-1 text-xs leading-relaxed text-ink-muted"
                >
                  {t("product_specs_features_visible_hint")}
                </p>
                {value.features.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    {t("product_specs_features_empty")}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {value.features.map((line, i) => {
                      const hidden = isHiddenFeatureLine(line);
                      return (
                        <li
                          key={i}
                          className={`flex items-center gap-2 ${hidden ? "opacity-60" : ""}`}
                        >
                          <span aria-hidden className="w-5 shrink-0 text-center text-sm font-semibold text-cta">
                            {i + 1}
                          </span>
                          <TextInput
                            aria-label={t("product_specs_feature_aria", { number: i + 1 })}
                            value={featureLineText(line)}
                            maxLength={200}
                            className={hidden ? "line-through" : undefined}
                            onChange={(e) => setFeatureLine(i, e.target.value)}
                            autoComplete="off"
                          />
                          <button
                            type="button"
                            className="shrink-0 rounded p-1 text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                            onClick={() => toggleFeatureLine(i)}
                            disabled={pending}
                            aria-label={
                              hidden
                                ? t("product_specs_feature_show", { number: i + 1 })
                                : t("product_specs_feature_hide", { number: i + 1 })
                            }
                          >
                            {hidden ? <EyeOffIcon /> : <EyeIcon />}
                          </button>
                          <button
                            type="button"
                            className={removeBtnCls}
                            onClick={() => moveFeatureLine(i, -1)}
                            disabled={pending || i === 0}
                            aria-label={t("product_specs_feature_move_up", { number: i + 1 })}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className={removeBtnCls}
                            onClick={() => moveFeatureLine(i, 1)}
                            disabled={pending || i === value.features.length - 1}
                            aria-label={t("product_specs_feature_move_down", { number: i + 1 })}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className={removeBtnCls}
                            onClick={() => removeFeatureLine(i)}
                            disabled={pending}
                            aria-label={t("product_specs_feature_remove", { number: i + 1 })}
                          >
                            ✕
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  className="mt-3"
                  onClick={addFeatureLine}
                  disabled={pending}
                >
                  {t("product_specs_add_feature")}
                </Button>
              </Section>
            </>
          )}

        {activeTab === "variants" && typed && graphDraft ? (
          /* Task 11: typed option graph products edit variants through the
             options editor + candidate matrix — the legacy free-form list is
             gone (a legacy whole-list write on a graph product would 409). */
          <Section
            title={t("product_variants_typed_title")}
            hint={t("product_variants_typed_hint")}
          >
            <ProductOptionsEditor
              draft={graphDraft}
              onChange={updateGraph}
              pending={pending || batchUpload.uploading}
              highlightKey={highlight?.key ?? null}
            />
            <div className="mt-8">
              <VariantMatrix
                onOpenSpecifications={() => setActiveTab("specs")}
                candidates={candidates}
                draft={graphDraft}
                onChange={updateGraph}
                pending={pending || batchUpload.uploading}
                highlightKey={highlight?.key ?? null}
                requestedSkuCode={requestedSkuCode}
                productId={productId}
                onSkuStageSaved={applyStageSaved}
                onBundleSavingChange={(skuKey, saving) => setSavingBundles(current => {
                  const next = new Set(current);
                  if (saving) next.add(skuKey);
                  else next.delete(skuKey);
                  return next;
                })}
                productDimensions={
                  [value.width, value.depth, value.height].some(raw => raw.trim() !== "" && previewNumber(raw) === null)
                    ? null
                    : { width: previewNumber(value.width), depth: previewNumber(value.depth), height: previewNumber(value.height) }
                }
              />
            </div>
          </Section>
        ) : activeTab === "variants" && graphLocked ? (
          /* 409-trap guard: graph product without a typed payload (admin GET
             gap). The backend rejects legacy whole-list variants/images
             writes with a named 409, so editing pauses here explicitly. */
          <Section
            title={t("product_variants_locked_title")}
            hint={t("product_variants_locked_hint")}
            hintDisplay="inline"
          >
            <div
              role="alert"
              className="rounded-xl border border-sale/40 bg-sale/5 p-4 text-sm text-red-700"
            >
              {t("product_variants_locked_alert", {
                version: value.graph?.catalogGraphVersion ?? 0,
              })}
            </div>
          </Section>
        ) : activeTab === "variants" && (
          <Section
            title={t("product_variants_legacy_title")}
            hint={t("product_variants_legacy_hint")}
            hintDisplay="inline"
          >
            {value.variants.length === 0 ? (
              <p className="text-sm text-ink-muted">
                {t("product_variants_legacy_empty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {value.variants.map((vr, i) => (
                  <li key={i} className="rounded-lg bg-background p-4">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <h3 className="text-sm font-semibold text-ink">
                        {vr.name.trim() || t("product_variant_name_fallback", { number: i + 1 })}
                      </h3>
                      <button
                        type="button"
                        className="text-sm font-semibold text-red-700 hover:underline disabled:text-ink-muted disabled:no-underline"
                        onClick={() => removeVariant(i)}
                        disabled={pending || batchUpload.uploading}
                      >
                        {t("product_variant_remove")}
                      </button>
                    </div>

                    {/* Default-visible fields: name, price, compare-at. */}
                    <div className="mt-3 grid gap-4 md:grid-cols-3">
                      <Field
                        label={t("product_variant_name_label")}
                        htmlFor={`pf-variants-${i}-name`}
                        error={err(`variants.${i}.name`)}
                        hint={t("product_variant_name_hint")}
                      >
                        <TextInput
                          id={`pf-variants-${i}-name`}
                          value={vr.name}
                          placeholder="Default"
                          onChange={(e) =>
                            setVariant(i, { name: e.target.value })
                          }
                          autoComplete="off"
                        />
                      </Field>
                      {vr.sku ? renderSkuField(i, "price") : null}
                      {vr.sku ? renderSkuField(i, "compareAtPrice") : null}
                    </div>

                    <label className="mt-4 flex items-center gap-2 text-sm font-medium text-ink">
                      <input
                        type="checkbox"
                        id={`pf-variants-${i}-has-sku`}
                        checked={vr.sku !== null}
                        onChange={(e) =>
                          setVariant(i, {
                            sku: e.target.checked ? emptySkuFormValue() : null,
                          })
                        }
                        className="h-4 w-4 rounded border-border accent-cta"
                        disabled={pending}
                      />
                      <span>
                        {t("product_variant_has_sku")}
                        <span className="font-normal text-ink-muted">
                          {" "}
                          — {t("product_variant_has_sku_hint")}
                        </span>
                      </span>
                    </label>

                    {vr.sku ? (
                      <div className="mt-4 border-t border-border pt-4">
                        <label className="mb-3 flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            aria-label={t("bundle_mode_aria", { name: vr.name })}
                            checked={vr.sku.isBundle}
                            disabled={pending || Boolean(vr.sku.id)}
                            onChange={event => updateCardGraph(draft => {
                              const sku = draft.variants[i]?.sku;
                              if (sku) {
                                sku.isBundle = event.target.checked;
                                sku.onHand = 0;
                              }
                            })}
                          />
                          {t("bundle_mode_label")}
                        </label>
                        {vr.sku.id ? <p className="mb-3 text-xs text-ink-muted">{t("bundle_mode_immutable")}</p> : null}
                        {/* Default-visible: SKU code, status, stock. */}
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                          <Field
                            label={t("product_variant_sku_code_label")}
                            htmlFor={`pf-variants-${i}-sku-code`}
                            error={err(`variants.${i}.sku.skuCode`)}
                            hint={t("product_variant_sku_code_hint")}
                          >
                            <TextInput
                              inputRef={(node) => {
                                const skuCode = vr.sku?.skuCode.trim();
                                if (!skuCode) return;
                                if (node) legacySkuRefs.current.set(skuCode, node);
                                else legacySkuRefs.current.delete(skuCode);
                              }}
                              id={`pf-variants-${i}-sku-code`}
                              value={vr.sku.skuCode}
                              onChange={(e) =>
                                setSku(i, { skuCode: e.target.value })
                              }
                              autoComplete="off"
                            />
                          </Field>
                          <Field
                            label={t("product_variant_sku_status_label")}
                            htmlFor={`pf-variants-${i}-sku-status`}
                            error={err(`variants.${i}.sku.status`)}
                            hint={t("product_variant_sku_status_hint")}
                          >
                            <Select
                              id={`pf-variants-${i}-sku-status`}
                              value={vr.sku.status}
                              onChange={(e) =>
                                setSku(i, {
                                  status: e.target.value as SkuFormValue["status"],
                                })
                              }
                            >
                              {SKU_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {s === "ACTIVE"
                                    ? t("product_sku_status_ACTIVE")
                                    : t("product_sku_status_DISABLED")}
                                </option>
                              ))}
                            </Select>
                          </Field>
                        </div>

                        {/* Stock lives in its own table, which is why the product
                            form could not see it before. The figure shown is what
                            the form last read and it is saved back as an absolute
                            value, so a stale copy cannot corrupt the count the way
                            a client-computed delta would. */}
                        <div className="mt-4">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-semibold text-ink-secondary">
                              {t("product_stock_title")}
                            </p>
                            <AdminHelpTip text={t("product_stock_hint")} />
                          </div>
                          {(() => {
                            const skuStage = vr.sku.salesStage ?? (vr.sku.id ? "ON_SALE" : "TRIAL");
                            const stageLabel =
                              skuStage === "TRIAL"
                                ? "测品"
                                : skuStage === "PROCURING"
                                  ? "采购备货"
                                  : skuStage === "RESTOCKING"
                                    ? "缺货补货"
                                    : "正式销售";
                            return (
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary">
                                <span>
                                  销售阶段：<span className="font-semibold text-ink">{!vr.sku.id && !vr.sku.salesStage ? "测品（新 SKU 默认）" : stageLabel}</span>
                                </span>
                                <span>· 可售 {vr.sku.sellable ?? vr.sku.stock}</span>
                                {vr.sku.id ? (
                                  <button
                                    type="button"
                                    onClick={() => openStageDialog(vr.sku!)}
                                    className="font-semibold text-cta hover:underline"
                                  >
                                    设置阶段
                                  </button>
                                ) : null}
                              </div>
                            );
                          })()}
                          {(!vr.sku.salesStage || vr.sku.salesStage === "ON_SALE") ? (
                            <div className="mt-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                              <Field
                                label={t("product_stock_label")}
                                htmlFor={`pf-variants-${i}-stock`}
                                hint={
                                  !vr.sku.id
                                    ? t("product_stock_hint_new_sku")
                                    : vr.sku.reserved !== "0"
                                      ? t("product_stock_hint_reserved", { reserved: vr.sku.reserved })
                                      : t("product_stock_hint_clear")
                                }
                              >
                                <TextInput
                                  id={`pf-variants-${i}-stock`}
                                  inputMode="numeric"
                                  value={vr.sku.stock}
                                  onChange={(e) => setSku(i, { stock: e.target.value })}
                                  autoComplete="off"
                                />
                              </Field>
                            </div>
                          ) : (
                            <p className="mt-2 rounded-lg border border-border bg-admin-surface-secondary px-3 py-2 text-xs text-ink-secondary">
                              当前处于非正式销售阶段，可点上方「设置阶段」调整阶段与接单额度；前台只显示购买权限与预计到货时间。
                            </p>
                          )}
                          {!vr.sku.id && !vr.sku.salesStage ? (
                            <p className="mt-2 text-xs text-ink-muted">
                              新 SKU 默认进入测品阶段：保存后请到库存管理页设置测品接单额度，或绑定千易 SKU 后切换为正式销售。
                            </p>
                          ) : null}
                        </div>

                        {/* Advanced: position, supplier refs, internal costs.
                            Logistics fields live on the Shipping tab. */}
                        <details className="mt-4">
                          <summary className="cursor-pointer text-xs font-semibold text-ink-secondary">
                            {t("product_variant_advanced")}
                          </summary>
                          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            <Field
                              label={t("product_variant_position_label")}
                              htmlFor={`pf-variants-${i}-position`}
                              error={err(`variants.${i}.position`)}
                              hint={t("product_variant_position_hint")}
                            >
                              <TextInput
                                id={`pf-variants-${i}-position`}
                                inputMode="numeric"
                                value={vr.position}
                                placeholder="0"
                                onChange={(e) =>
                                  setVariant(i, { position: e.target.value })
                                }
                                autoComplete="off"
                              />
                            </Field>
                            <Field
                              label={t("product_variant_supplier_sku_label")}
                              htmlFor={`pf-variants-${i}-supplier-sku`}
                              error={err(`variants.${i}.sku.supplierSku`)}
                              hint={t("product_variant_supplier_sku_hint")}
                            >
                              <TextInput
                                id={`pf-variants-${i}-supplier-sku`}
                                value={vr.sku.supplierSku}
                                onChange={(e) =>
                                  setSku(i, { supplierSku: e.target.value })
                                }
                                autoComplete="off"
                              />
                            </Field>
                            {/* Cost fields live once in the 采购与成本 block below. */}
                          </div>
                        </details>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            <Button
              type="button"
              variant="secondary"
              size="md"
              className="mt-4"
              onClick={addVariant}
              disabled={pending || batchUpload.uploading}
            >
              {t("product_variant_add")}
            </Button>
          </Section>
        )}

        {activeTab === "variants" && !graphLocked ? (
          <Section
            title={t("product_procurement_title")}
            hint={t("product_procurement_hint")}
          >
            <ProductProcurementPanel
              rows={procurementRows}
              suppliers={suppliers}
              disabled={pending || batchUpload.uploading}
              onSuppliersChange={setSuppliers}
              onPatchSku={patchProcurementSku}
            />
          </Section>
        ) : null}

        {activeTab === "shipping" && typed && graphDraft ? (
          <Section title={t("product_shipping_title")} hint={t("physical_group_hint")}>
            <PhysicalSpecificationGroups draft={graphDraft} section="shipping" onChange={updateGraph} disabled={pending || batchUpload.uploading} />
          </Section>
        ) : activeTab === "shipping" && graphLocked ? (
          <Section
            title={t("product_shipping_title")}
            hint={t("product_shipping_locked_hint")}
            hintDisplay="inline"
          >
            <div
              role="alert"
              className="rounded-xl border border-sale/40 bg-sale/5 p-4 text-sm text-red-700"
            >
              {t("product_shipping_locked_alert", {
                version: value.graph?.catalogGraphVersion ?? 0,
              })}
            </div>
            {value.variants.length > 0 ? (
              <ul className="mt-4 flex flex-col gap-1 text-xs text-ink-muted">
                {value.variants.map((vr, i) => (
                  <li key={i}>
                    {vr.name.trim() || t("product_variant_name_fallback", { number: i + 1 })}
                    {vr.sku?.skuCode.trim() ? ` — ${vr.sku.skuCode.trim()}` : ""}
                  </li>
                ))}
              </ul>
            ) : null}
          </Section>
        ) : activeTab === "shipping" && (
          <Section
            title={t("product_shipping_title")}
            hint={t("product_shipping_legacy_hint")}
            hintDisplay="inline"
          >
            {value.variants.length === 0 ? (
              <p className="text-sm text-ink-muted">
                {t("product_shipping_legacy_empty", {
                  tab: t("product_variants_legacy_title"),
                })}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {value.variants.map((vr, i) => (
                  <li key={i} className="rounded-lg bg-background p-4">
                    <p className="text-sm font-semibold text-ink">
                      {vr.name.trim() || t("product_variant_name_fallback", { number: i + 1 })}
                      {vr.sku?.skuCode.trim() ? (
                        <span className="ml-2 font-normal text-ink-muted">
                          {vr.sku.skuCode.trim()}
                        </span>
                      ) : null}
                    </p>
                    {vr.sku ? (
                      <>
                        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                          {SHIPPING_SKU_KEYS.map((key) => renderSkuField(i, key))}
                        </div>
                        <SkuPackagingAssist
                          value={vr.sku}
                          disabled={pending || batchUpload.uploading}
                          onApply={(packagePatch) => setSku(i, Object.fromEntries(
                            Object.entries(packagePatch).map(([key, parsed]) => [key, String(parsed)]),
                          ))}
                        />
                      </>
                    ) : (
                      <p className="mt-2 text-xs text-ink-muted">
                        {t("product_shipping_legacy_no_sku")}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}

        {activeTab === "seo" && (
          <Section
            title={t("product_seo_title")}
            hint={t("product_seo_hint")}
          >
            <Field
              label={t("product_seo_slug_label")}
              htmlFor="pf-slug"
              error={err("slug")}
              hint={t("product_seo_slug_stable_hint")}
            >
              <TextInput
                id="pf-slug"
                value={value.slug}
                maxLength={120}
                placeholder="folding-chair"
                onChange={(e) => patch({ slug: e.target.value })}
                autoComplete="off"
              />
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="text-xs text-ink-muted">{t("product_slug_hint")}</p>
                <button
                  type="button"
                  onClick={autoSlug}
                  className="text-xs font-semibold text-cta hover:underline"
                >
                  {t("product_seo_autogenerate")}
                </button>
              </div>
            </Field>

            <div className="mt-6">
              <ProductSeoLinksPanel
                productName={value.name}
                slug={value.slug}
                seoTitle={value.seoTitle}
                metaDescription={value.metaDescription}
                fallbackDescription={value.description}
                savedProduct={savedPreview}
                onSeoTitleChange={(seoTitle) => patch({ seoTitle })}
                onMetaDescriptionChange={(metaDescription) =>
                  patch({ metaDescription })
                }
              />
            </div>

            {value.images.some((img) => img.altText.trim()) ? (
              <div className="mt-6">
                <p className="text-xs font-semibold text-ink-secondary">
                  {t("product_seo_alt_overview")}
                </p>
                <ul className="mt-2 flex flex-col gap-1 text-xs text-ink-muted">
                  {value.images.map((img, i) =>
                    img.altText.trim() ? (
                      <li key={i}>
                        {t("product_seo_alt_item", { number: i + 1, alt: img.altText.trim() })}
                      </li>
                    ) : null,
                  )}
                </ul>
              </div>
            ) : (
              <p className="mt-6 text-xs text-ink-muted">
                {t("product_seo_alt_empty")}
              </p>
            )}
          </Section>
        )}

        {activeTab === "faq" && (
          <ProductFaqPanel
            value={value.faq}
            onChange={(faq) => patch({ faq })}
            savedValue={initial.faq}
            productId={productId}
          />
        )}

        {activeTab === "preview" && (
          <Section
            title={t("product_form_tab_preview")}
            hint={t("product_form_preview_unsaved")}
            hintDisplay="inline"
          >
            <ProductPreviewPanel
              savedPreview={savedPreview}
              currentSlug={value.slug}
              currentStatus={value.status}
            >
                <ProductDetailBody
                  description={value.description}
                  blocks={value.detailBlocks.map((block) => ({
                    type: block.type,
                    url: block.url,
                    altText: block.altText,
                    heading: block.heading ?? null,
                    intro: block.intro ?? null,
                    groupKey: block.groupKey ?? null,
                  }))}
                />
                {physicalModes.some(Boolean) ? <p className="text-sm text-ink-muted">{t(pureBundle ? "physical_group_bundle_dimensions" : "physical_group_ordinary_defaults")}</p> : null}
                {dimensionPreviewMember && !pureBundle ? <p className="text-sm font-semibold">{dimensionPreviewMember.name} · {dimensionPreviewMember.skuCode}</p> : null}
                <ProductSpecs
                  variantDimensions={pureBundle ? null : dimensionPreviewMember?.values}
                  includeFeatures={value.highlightsVisible}
                  product={{
                    width: pureBundle ? null : previewNumber(value.width),
                    height: pureBundle ? null : previewNumber(value.height),
                    depth: pureBundle ? null : previewNumber(value.depth),
                    foldedWidth: pureBundle ? null : previewNumber(value.foldedWidth),
                    foldedHeight: pureBundle ? null : previewNumber(value.foldedHeight),
                    foldedDepth: pureBundle ? null : previewNumber(value.foldedDepth),
                    materials: pureBundle ? null : value.materials.trim() || null,
                    features:
                      visibleFeatureLines(value.features.join("\n")).join("\n") ||
                      null,
                  }}
                />
              </ProductPreviewPanel>
          </Section>
        )}
      </div>

        <aside className="min-w-0 xl:sticky xl:top-52 xl:self-start">
          <ProductEditorRail
            blocking={railBlocking}
            readiness={readiness}
            storefront={{
              savedStatus: savedPreview?.status ?? null,
              selectedStatus: value.status,
              path: savedPreview?.path ?? "",
            }}
            landing={{ count: landingCount, productId }}
            onManageLandingPages={onManageLandingPages}
            preview={{
              name: value.name,
              coverImageUrl: [...value.images]
                .sort(
                  (left, right) =>
                    Number(left.sortOrder.trim() || "0") -
                    Number(right.sortOrder.trim() || "0"),
                )
                .find((image) => image.url.trim())?.url ?? null,
              priceLabel: railPriceLabel,
            }}
            onOpenPreview={() => setActiveTab("preview")}
          />
        </aside>
      </div>
    </form>
    <SkuStageDialog
      target={stageTarget}
      onClose={() => setStageTarget(null)}
      onSaved={applyStageSaved}
    />
    </>
  );
}
