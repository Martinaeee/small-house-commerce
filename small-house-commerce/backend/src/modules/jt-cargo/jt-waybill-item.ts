import { BadRequestException } from '@nestjs/common';

type WaybillItem = {
  productNameSnapshot: string;
  skuCodeSnapshot?: string | null;
  sku?: { qianyiSkuCode?: string | null } | null;
};

/**
 * J&T Express labels ("Goods") and J&T Cargo item names must show the
 * product's Qianyi SKU code. Orders with an unbound SKU cannot create a J&T
 * waybill until the Qianyi code mapping is completed.
 */
export function requireQianyiSkuCodes(
  items: WaybillItem[],
  carrierLabel: string,
): string[] {
  const missing = items.filter((item) => !item.sku?.qianyiSkuCode?.trim());
  if (missing.length > 0) {
    const labels = missing.map(
      (item) => item.skuCodeSnapshot?.trim() || item.productNameSnapshot,
    );
    throw new BadRequestException(
      `Missing Qianyi SKU code for ${carrierLabel} waybill: ${labels.join(', ')}`,
    );
  }
  return items.map((item) => item.sku!.qianyiSkuCode!.trim());
}
