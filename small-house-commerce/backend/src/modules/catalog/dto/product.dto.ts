import { z } from 'zod';
import { siteMediaUrl } from '../../../common/site-media-url.js';
import { variantCardMediaSchema } from '../variant-card-media.js';
import {
  DetailBlockType,
  InternalProductRole,
  ProductStatus,
  Room,
  SellingPointsVisibility,
  SkuStatus,
  Solution,
  TestDataTag,
} from '../../../generated/prisma/client.js';
import { slugSchema } from './category.dto.js';
import { catalogGraphPatchSchema } from './catalog-graph.dto.js';
import { ATTENTION_FILTERS } from '../admin-product-attention.js';
import { FAQ_MODES, MAX_FAQ_ITEMS, faqItemSchema } from '../faq/faq-content.js';

/**
 * Row identity as the database holds it. Legacy catalog-graph projection ids
 * were minted with `md5(...)::uuid`, which keeps Postgres happy but leaves the
 * RFC 4122 version/variant bits at whatever the digest produced, so
 * `z.string().uuid()` rejected rows the system itself created.
 */
const persistedUuidSchema = z
  .string()
  .regex(
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
  );

const skuSchema = z.object({
  skuCode: z.string().min(1).max(64),
  status: z.nativeEnum(SkuStatus).default('ACTIVE'),
  isBundle: z.boolean().optional(),
  supplierId: persistedUuidSchema.nullable().optional(),
  supplierSku: z.string().max(120).optional(),
  supplierCost: z.number().nonnegative().optional(),
  costCurrency: z.string().max(8).optional(),
  landedCost: z.number().nonnegative().optional(),
  // Retail pricing in PHP; compareAtPrice is the strikethrough original price.
  price: z.number().nonnegative().optional(),
  compareAtPrice: z.number().nonnegative().optional(),
  productWidth: z.number().finite().nonnegative().nullable().optional(),
  productHeight: z.number().finite().nonnegative().nullable().optional(),
  productDepth: z.number().finite().nonnegative().nullable().optional(),
  productWeight: z.number().nonnegative().optional(),
  packageWidth: z.number().nonnegative().optional(),
  packageHeight: z.number().nonnegative().optional(),
  packageDepth: z.number().nonnegative().optional(),
  packageWeight: z.number().nonnegative().optional(),
  volumetricWeight: z.number().nonnegative().optional(),
});

const variantSchema = z.object({
  name: z.string().min(1).max(120),
  position: z.number().int().default(0),
  // A variant may exist without a SKU yet; the SKU is what makes it sellable.
  sku: skuSchema.optional(),
  cardMedia: variantCardMediaSchema.nullable().optional(),
});

const imageSchema = z.object({
  url: siteMediaUrl(),
  // Gallery entries may be short videos (PDP gallery renders them inline).
  type: z.nativeEnum(DetailBlockType).default('IMAGE'),
  altText: z.string().max(255).optional(),
  sortOrder: z.number().int().default(0),
  isScene: z.boolean().optional(),
}).superRefine((image, ctx) => {
  if (image.isScene && image.type !== 'IMAGE') {
    ctx.addIssue({ code: 'custom', message: 'Scene media must be an image.', path: ['isScene'] });
  }
});

/**
 * One block of the PDP description body. Mostly media; optional heading/intro
 * copy on the row that starts a module prints above that module on the PDP.
 */
const detailBlockSchema = z.object({
  type: z.nativeEnum(DetailBlockType),
  url: siteMediaUrl(),
  altText: z.string().max(255).optional(),
  heading: z.string().max(160).optional(),
  intro: z.string().max(600).optional(),
  sortOrder: z.number().int().default(0),
  optionValueId: persistedUuidSchema.nullable().optional(),
  variantId: persistedUuidSchema.nullable().optional(),
  /** Consecutive rows sharing this key render as one swipeable module. */
  groupKey: z.string().max(64).optional(),
});

/**
 * The product's own FAQ configuration. `expectedVersion` is the version the
 * editor loaded; a mismatch means another tab saved in the meantime and the
 * write is rejected rather than silently clobbering it. Omitted entirely =
 * leave the stored configuration alone.
 */
const productFaqSchema = z.object({
  mode: z.enum(FAQ_MODES),
  items: z.array(faqItemSchema).max(MAX_FAQ_ITEMS),
  expectedVersion: z.number().int().min(0),
});

/** `#rrggbb` only: the value goes straight into an inline style, so a free-form
 * string would be a style-injection hole. */
const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a #rrggbb hex colour');

/**
 * Base product shape. Create requires it; update is a partial of it, with
 * images and variants treated as full replacements when present (the admin
 * form submits the whole list).
 */
const productBaseSchema = z.object({
  name: z.string().min(1).max(255),
  slug: slugSchema,
  description: z.string().max(5000).nullable().optional(),
  // First-screen one-line selling point under the H1; null/'' hides the row.
  tagline: z.string().max(200).nullable().optional(),
  // Advisory UI counters use 60/160; storage matches the existing LP SEO bounds.
  seoTitle: z.string().trim().max(200).nullable().optional(),
  metaDescription: z.string().trim().max(300).nullable().optional(),
  categoryId: z.string().uuid(),
  status: z.nativeEnum(ProductStatus).default('DRAFT'),
  room: z.nativeEnum(Room).nullable().optional(),
  internalRole: z.nativeEnum(InternalProductRole).nullable().optional(),
  solutions: z.array(z.nativeEnum(Solution)).default([]),
  width: z.number().nonnegative().nullable().optional(),
  height: z.number().nonnegative().nullable().optional(),
  depth: z.number().nonnegative().nullable().optional(),
  foldedWidth: z.number().nonnegative().nullable().optional(),
  foldedHeight: z.number().nonnegative().nullable().optional(),
  foldedDepth: z.number().nonnegative().nullable().optional(),
  // Structured specifications; features is one entry per line.
  materials: z.string().max(1000).nullable().optional(),
  features: z.string().max(2000).nullable().optional(),
  // Whole-block switch for the PDP "Why You’ll Love It" list.
  highlightsVisible: z.boolean().optional(),
  // PDP presentation. Optional everywhere: the admin form only sends what it
  // edits, and a PATCH omitting these must leave stored values untouched.
  sellingPointsVisibility: z.nativeEnum(SellingPointsVisibility).optional(),
  pdpBannerEnabled: z.boolean().optional(),
  pdpBannerCountdownEnabled: z.boolean().optional(),
  pdpBannerText: z.string().trim().max(60).nullable().optional(),
  pdpBannerBackground: hexColorSchema.nullable().optional(),
  pdpBannerTextColor: hexColorSchema.nullable().optional(),
  images: z.array(imageSchema).default([]),
  detailBlocks: z.array(detailBlockSchema).default([]),
  variants: z.array(variantSchema).default([]),
  faq: productFaqSchema.optional(),
});

export const createProductSchema = productBaseSchema;

/**
 * Update is a partial, but fields with a create-side default (status DRAFT,
 * solutions [], variants/images []) must NOT keep their defaults here:
 * partial() preserves them, so a PATCH omitting those fields would silently
 * reset them — status flips products back to DRAFT (hiding them from the
 * storefront), solutions clears the merchandising attributes, and
 * variants/images get wiped (their SKUs are FK-restricted by
 * inventory/orders -> P2003). Optional + undefined means "leave untouched".
 */
export const updateProductSchema = productBaseSchema
  .omit({ variants: true, images: true, detailBlocks: true, status: true, solutions: true })
  .partial()
  .extend({
    variants: z.array(variantSchema).optional(),
    images: z.array(imageSchema).optional(),
    detailBlocks: z.array(detailBlockSchema).optional(),
    status: z.nativeEnum(ProductStatus).optional(),
    solutions: z.array(z.nativeEnum(Solution)).optional(),
    catalogGraph: catalogGraphPatchSchema.optional(),
    catalogGraphVersion: z.number().int().nonnegative().optional(),
  });

export const adminProductQuerySchema = z.object({
  search: z.string().max(255).optional(),
  status: z.nativeEnum(ProductStatus).optional(),
  categoryId: z.string().uuid().optional(),
  // "Needs attention" preset; the same predicate backs its global count.
  attention: z.enum(ATTENTION_FILTERS).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/**
 * Bulk status change from the products list: publish/unpublish only — DRAFT
 * stays an editor action. Bounded to one visible page (50 rows max).
 */
export const bulkProductStatusSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(50),
  status: z.enum(['ACTIVE', 'DISABLED']),
});
export type BulkProductStatusInput = z.infer<typeof bulkProductStatusSchema>;

/**
 * Bulk PDP banner from the products list. One banner for every selected
 * product — the list is where "put this weekend's promo on these six items"
 * happens; per-product copy still lives in the product editor. `null` clears.
 */
export const bulkPdpBannerSchema = z
  .object({
    ids: z.array(z.string().uuid()).min(1).max(100),
    banner: z
      .object({
        text: z.string().trim().min(1).max(60),
        background: hexColorSchema,
        textColor: hexColorSchema.nullable().optional(),
        /** When present, saves the daily countdown switch with the banner. */
        countdownEnabled: z.boolean().optional(),
      })
      .nullable()
      .optional(),
    /** Close the daily countdown on the selected products, leaving copy/colours intact. */
    closeCountdown: z.literal(true).optional(),
  })
  .refine(
    (value) => (value.banner !== undefined) !== (value.closeCountdown === true),
    { message: 'Provide either banner or closeCountdown' },
  );
export type BulkPdpBannerInput = z.infer<typeof bulkPdpBannerSchema>;

/** Storefront queries force ACTIVE and must never expose cost data. */
export const storefrontProductQuerySchema = z.object({
  search: z.string().max(255).optional(),
  categoryId: z.string().uuid().optional(),
  room: z.nativeEnum(Room).optional(),
  solution: z.nativeEnum(Solution).optional(),
  minPrice: z.coerce.number().nonnegative().optional(),
  maxPrice: z.coerce.number().nonnegative().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(48).default(24),
  // Ordered id batch lookup shared by Recently Viewed (max 8) and the PDP
  // quick-recommendation pool (max 24).
  ids: z
    .preprocess(
      (value) =>
        typeof value === 'string'
          ? value
              .split(',')
              .map((part) => part.trim())
              .filter(Boolean)
          : value,
      z.array(z.string().uuid()).max(24),
    )
    .optional(),
});

export type CreateProductInput = z.infer<typeof createProductSchema>;
/** Dedicated inline edit for the admin list's "test data note" column. */
export const productTestDataSchema = z.object({
  tag: z.nativeEnum(TestDataTag).nullable(),
  note: z.string().trim().max(500).nullable(),
});
export type ProductTestDataInput = z.infer<typeof productTestDataSchema>;

export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type AdminProductQuery = z.infer<typeof adminProductQuerySchema>;
export type StorefrontProductQuery = z.infer<typeof storefrontProductQuerySchema>;
