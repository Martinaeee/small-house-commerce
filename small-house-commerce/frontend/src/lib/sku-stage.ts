import type { SalesStage } from "@/lib/admin-api";

export const SKU_STAGE_LABELS: Record<SalesStage, string> = {
  TRIAL: "测品",
  PROCURING: "采购备货",
  ON_SALE: "正式销售",
  RESTOCKING: "缺货补货",
};

/**
 * Mirrors backend inventory-sellable.ts so the product form can show the new
 * sellable figure immediately after a stage change without a full refetch.
 * The backend stays authoritative on the next load/save.
 */
export function computeSellableAfterStage(input: {
  salesStage: SalesStage;
  trialOrderLimit: number | null;
  onHand: number;
  reserved: number;
  openPlanQuantity: number;
  activeQuotaRemaining: number;
}): number {
  if (input.salesStage === "TRIAL") {
    return Math.max(
      0,
      (input.trialOrderLimit ?? 0) - input.activeQuotaRemaining,
    );
  }
  return Math.max(
    0,
    input.onHand - input.reserved + input.openPlanQuantity - input.activeQuotaRemaining,
  );
}

/**
 * Switching a SKU into ON_SALE requires a bound Qianyi SKU; a SKU that is
 * already ON_SALE may stay there (or switch away and back only when bound).
 */
export function canSelectOnSale(stage: {
  salesStage: SalesStage;
  qianyiSkuCode: string | null | undefined;
}): boolean {
  return stage.salesStage === "ON_SALE" || Boolean(stage.qianyiSkuCode?.trim());
}
