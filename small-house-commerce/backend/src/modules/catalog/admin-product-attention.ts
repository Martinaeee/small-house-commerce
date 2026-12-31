import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { sellableBySku } from '../inventory/inventory-sellable.js';

/**
 * The Products-list "Needs attention" presets.
 *
 * Each preset is a narrow, named check the operator can click. One predicate
 * backs both the global count and the list filter, so a chip can never
 * disagree with the rows it reveals. The exact meaning of every preset is
 * documented in docs/admin-product-attention.md — keep the two in step.
 */
export const ATTENTION_FILTERS = [
  'missing_media',
  'no_priced_sku',
  'incomplete_shipping',
  'stale_draft',
  'low_stock',
] as const;

export type AttentionFilter = (typeof ATTENTION_FILTERS)[number];

/**
 * An ACTIVE product with an ACTIVE (non-bundle) SKU whose total available
 * units (on hand − reserved, summed across warehouses; no rows = 0) are at or
 * below this count is "low stock". Mirrors the product-row badge and bell.
 */
export const LOW_STOCK_UNITS = 3;

/** A draft untouched for this long counts as stale. */
export const STALE_DRAFT_DAYS = 30;

export function staleDraftBefore(now: Date = new Date()): Date {
  return new Date(now.getTime() - STALE_DRAFT_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * The shipping fields a sellable SKU needs before fulfillment can quote it.
 * A product is "incomplete" while any of its SKUs is missing one of them.
 */
const SHIPPING_FIELDS = [
  'productWeight',
  'packageWidth',
  'packageHeight',
  'packageDepth',
  'packageWeight',
] as const;

export function attentionWhere(
  filter: AttentionFilter,
  now: Date = new Date(),
): Prisma.ProductWhereInput {
  switch (filter) {
    case 'missing_media':
      // The shared gallery is the fallback every storefront surface can use;
      // scoped rows alone do not give the product a usable cover.
      return { images: { none: { optionValueId: null, variantId: null } } };
    case 'no_priced_sku':
      return {
        status: 'ACTIVE',
        skus: { none: { status: 'ACTIVE', price: { not: null } } },
      };
    case 'incomplete_shipping':
      return {
        skus: {
          some: {
            OR: SHIPPING_FIELDS.map((field) => ({ [field]: null })),
          },
        },
      };
    case 'stale_draft':
      return { status: 'DRAFT', updatedAt: { lt: staleDraftBefore(now) } };
    case 'low_stock':
      // Needs a SUM across inventory rows, which Prisma's where input cannot
      // express; ProductsService and NotificationsService resolve it through
      // lowStockProductIds / countLowStockProducts instead.
      throw new Error(
        'low_stock must be resolved through lowStockProductIds/countLowStockProducts',
      );
  }
}

/**
 * Low stock is judged on sellable quota, not raw on-hand: an ACTIVE product
 * with an ACTIVE, non-bundle, non-trial SKU whose sellable units (real stock
 * + open incoming plans - pre-order demand) are at or below the threshold.
 * Trial SKUs are excluded: their order quota is a test budget, not stock.
 */
async function lowStockProductIdsInternal(
  prisma: PrismaService,
): Promise<string[]> {
  const skus = await prisma.sku.findMany({
    where: {
      status: 'ACTIVE',
      isBundle: false,
      salesStage: { not: 'TRIAL' },
      product: { status: 'ACTIVE' },
    },
    select: { id: true, productId: true },
  });
  if (skus.length === 0) return [];
  const sellable = await sellableBySku(
    prisma as unknown as Prisma.TransactionClient,
    skus.map((sku) => sku.id),
  );
  const ids = new Set<string>();
  for (const sku of skus) {
    const row = sellable.get(sku.id);
    if (row && row.sellable <= LOW_STOCK_UNITS) ids.add(sku.productId);
  }
  return [...ids];
}

/** IDs of ACTIVE products that have at least one low-stock ACTIVE SKU. */
export async function lowStockProductIds(
  prisma: PrismaService,
): Promise<string[]> {
  return lowStockProductIdsInternal(prisma);
}

/** Number of ACTIVE products with at least one low-stock ACTIVE SKU. */
export async function countLowStockProducts(
  prisma: PrismaService,
): Promise<number> {
  return (await lowStockProductIdsInternal(prisma)).length;
}

export interface AdminProductCounts {
  status: { all: number; active: number; draft: number; disabled: number };
  attention: Record<AttentionFilter, number>;
}
