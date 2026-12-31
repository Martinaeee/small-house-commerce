"use client";

import { Badge } from "@/components/admin/Badge";
import {
  formatAmount,
  type AdminProduct,
  type AdminVariant,
  type AdminVariantOptionLabel,
} from "@/lib/admin-api";
import { useAdminI18n } from "@/lib/admin-i18n";

function optionLabelsOf(variant: AdminVariant | AdminProduct["variants"][number]): AdminVariantOptionLabel[] {
  return "optionLabels" in variant && Array.isArray(variant.optionLabels)
    ? variant.optionLabels
    : [];
}

const STAGE_LABEL: Record<string, string> = {
  TRIAL: "测品",
  PROCURING: "采购备货",
  ON_SALE: "正式销售",
  RESTOCKING: "缺货补货",
};

function costLabel(value: string | null | undefined, currency: string | null | undefined): string {  if (value === null || value === undefined || value === "") return "—";
  const currencyPrefix = currency?.trim() ? `${currency.trim()} ` : "";
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return `${currencyPrefix}${value}`;
  return `${currencyPrefix}${numeric.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Expanded SKU sub-table for one product row in the admin products list.
 * Columns follow the product's own active option groups (colour, size, …)
 * instead of mixing option names and codes into one cell.
 */
export function ProductSkuTable({ product }: { product: AdminProduct }) {
  const { t } = useAdminI18n();
  const variants = product.variants;
  if (variants.length === 0) {
    return (
      <p className="text-sm text-ink-muted" id={`product-skus-panel-${product.id}`}>
        {t("products_skus_empty")}
      </p>
    );
  }

  const optionColumns = new Map<
    string,
    { optionId: string; optionName: string; optionPosition: number }
  >();
  for (const variant of variants) {
    for (const label of optionLabelsOf(variant)) {
      if (!optionColumns.has(label.optionId)) {
        optionColumns.set(label.optionId, {
          optionId: label.optionId,
          optionName: label.optionName,
          optionPosition: label.optionPosition,
        });
      }
    }
  }
  const columns = [...optionColumns.values()].sort(
    (left, right) =>
      left.optionPosition - right.optionPosition ||
      left.optionName.localeCompare(right.optionName),
  );
  const hasQianyi = variants.some((variant) =>
    Boolean(variant.sku?.qianyiSkuCode?.trim()),
  );

  return (
    <div
      id={`product-skus-panel-${product.id}`}
      className="overflow-x-auto rounded-lg border border-border bg-card"
    >
      <table className="w-full min-w-[860px] text-left text-xs">
        <thead>
          <tr className="border-b border-border bg-background/60 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            <th scope="col" className="whitespace-nowrap px-3 py-2">
              {t("products_sku_col_code")}
            </th>
            {hasQianyi ? (
              <th scope="col" className="whitespace-nowrap px-3 py-2">
                {t("products_sku_col_qianyi")}
              </th>
            ) : null}
            {columns.map((column) => (
              <th
                key={column.optionId}
                scope="col"
                className="whitespace-nowrap px-3 py-2"
              >
                {column.optionName}
              </th>
            ))}
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-right">
              {t("products_sku_col_price")}
            </th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-right">
              {t("products_sku_col_available")}
            </th>
            <th scope="col" className="whitespace-nowrap px-3 py-2">
              销售阶段
            </th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-right">
              可售
            </th>
            <th scope="col" className="whitespace-nowrap px-3 py-2">
              {t("products_sku_col_warehouses")}
            </th>
            <th scope="col" className="whitespace-nowrap px-3 py-2">
              {t("products_sku_col_supplier")}
            </th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-right">
              {t("products_sku_col_factory_price")}
            </th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-right">
              {t("products_sku_col_estimated_cost")}
            </th>
          </tr>
        </thead>
        <tbody>
          {variants.map((variant) => {
            const sku = variant.sku;
            const labels = optionLabelsOf(variant);
            const warehouses = sku?.warehouses ?? [];
            const warehouseText =
              warehouses.length > 0
                ? warehouses
                    .map((row) => `${row.warehouseName}（${row.available}）`)
                    .join("、")
                : null;
            const supplier = sku?.supplier ?? null;
            return (
              <tr
                key={variant.id}
                className="border-b border-border last:border-0"
              >
                <td className="whitespace-nowrap px-3 py-2">
                  <span className="font-mono font-semibold text-ink">
                    {sku?.skuCode ?? "—"}
                  </span>
                  {sku && sku.status === "DISABLED" ? (
                    <Badge
                      value={t("product_form_status_disabled")}
                      tone="red"
                      className="ml-1.5"
                    />
                  ) : null}
                  {!sku ? (
                    <span className="ml-1 text-ink-muted">{variant.name}</span>
                  ) : null}
                </td>
                {hasQianyi ? (
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-ink-secondary">
                    {sku?.qianyiSkuCode?.trim() || "—"}
                  </td>
                ) : null}
                {columns.map((column) => (
                  <td key={column.optionId} className="whitespace-nowrap px-3 py-2 text-ink">
                    {labels.find((label) => label.optionId === column.optionId)
                      ?.valueLabel ?? "—"}
                  </td>
                ))}
                <td className="whitespace-nowrap px-3 py-2 text-right font-medium text-ink">
                  {sku?.price !== null && sku?.price !== undefined
                    ? formatAmount(sku.price)
                    : "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-ink">
                  {sku ? sku.availableInventory : "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-ink">
                  {sku
                    ? `${STAGE_LABEL[sku.salesStage ?? "ON_SALE"] ?? sku.salesStage}${
                        sku.salesStage === "TRIAL" && sku.trialOrderLimit != null
                          ? `（额度 ${sku.trialOrderLimit}）`
                          : ""
                      }`
                    : "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-ink">
                  {sku ? sku.sellableInventory ?? sku.availableInventory : "—"}
                </td>
                <td className="px-3 py-2 text-ink-secondary">
                  {warehouseText ?? "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2">
                  {supplier ? (
                    supplier.supplierUrl ? (
                      <a
                        href={supplier.supplierUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium text-cta hover:underline"
                      >
                        {supplier.name}
                      </a>
                    ) : (
                      <span className="text-ink">{supplier.name}</span>
                    )
                  ) : (
                    "—"
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-ink-secondary">
                  {costLabel(sku?.supplierCost, sku?.costCurrency)}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-ink-secondary">
                  {costLabel(sku?.landedCost, sku?.costCurrency)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
