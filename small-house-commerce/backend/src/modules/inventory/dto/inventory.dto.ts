import { z } from 'zod';

export const inventoryAdjustSchema = z.object({
  skuId: z.string().uuid(),
  quantity: z.number().int().min(-1_000_000).max(1_000_000),
  reason: z.string().max(255).nullable().optional(),
});

export type InventoryAdjustInput = z.infer<typeof inventoryAdjustSchema>;

/**
 * Absolute set used by the product form: the admin types the stock level they
 * want. The service turns it into the same MANUAL_ADJUSTMENT movement the
 * delta endpoint writes, so no audit history is lost.
 */
export const inventorySetStockSchema = z.object({
  skuId: z.string().uuid(),
  onHand: z.number().int().min(0).max(1_000_000),
  reason: z.string().max(255).nullable().optional(),
});

export type InventorySetStockInput = z.infer<typeof inventorySetStockSchema>;

/**
 * Bounded batch of absolute sets for the product form's two-phase save. The
 * cap is 100 entries — the same maximum number of variants a product may have
 * (ten chunks of ten) — so one request can never turn into an unbounded burst
 * of ledger movements. Each entry is validated with the single-set-stock
 * shape; duplicate skuIds are legal and applied in array order by the service.
 */
export const inventoryBatchSetStockSchema = z
  .array(inventorySetStockSchema)
  .min(1, 'At least one SKU is required')
  .max(100, 'At most 100 SKUs can be updated in one batch');

export type InventoryBatchSetStockInput = z.infer<typeof inventoryBatchSetStockSchema>;

const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .nullable()
  .optional();

export const inventoryStageSchema = z.object({
  salesStage: z.enum(['TRIAL', 'PROCURING', 'ON_SALE', 'RESTOCKING']),
  trialOrderLimit: z.number().int().min(0).max(1_000_000).nullable().optional(),
  expectedArrivalDate: dateOnlySchema,
});

export type InventoryStageInput = z.infer<typeof inventoryStageSchema>;

export const inventoryStageBatchSchema = inventoryStageSchema.extend({
  skuIds: z
    .array(z.string().uuid())
    .min(1, 'At least one SKU is required')
    .max(100, 'At most 100 SKUs can be updated in one batch'),
});

export type InventoryStageBatchInput = z.infer<typeof inventoryStageBatchSchema>;

export const inventoryCreatePlanSchema = z.object({
  kind: z.enum(['PURCHASE', 'REPLENISHMENT']),
  quantity: z.number().int().min(1).max(1_000_000),
  expectedArrivalDate: dateOnlySchema,
  note: z.string().max(255).nullable().optional(),
  qianyiPurchaseOrderNo: z.string().max(100).nullable().optional(),
});

export type InventoryCreatePlanInput = z.infer<typeof inventoryCreatePlanSchema>;

export const inventoryUpdatePlanSchema = z.object({
  quantity: z.number().int().min(1).max(1_000_000).optional(),
  expectedArrivalDate: dateOnlySchema,
  note: z.string().max(255).nullable().optional(),
});

export type InventoryUpdatePlanInput = z.infer<typeof inventoryUpdatePlanSchema>;

export const inventoryReceivePlanSchema = z.object({
  quantity: z.number().int().min(1).max(1_000_000),
});

export type InventoryReceivePlanInput = z.infer<typeof inventoryReceivePlanSchema>;
