"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Field, Select, TextInput } from "@/components/admin/Field";
import { DecimalInput } from "@/components/admin/DecimalInput";
import { Button } from "@/components/ui/Button";
import { adminApi, type AdminSupplier } from "@/lib/admin-api";
import { useAdminI18n } from "@/lib/admin-i18n";

/**
 * One SKU row edited by the procurement panel. Values stay strings so partial
 * edits ("12." / "") never fight the controlled inputs; ProductForm parses
 * them into the draft on change and validates on save.
 */
export interface ProcurementSkuRow {
  key: string;
  skuCode: string;
  label: string;
  supplierId: string;
  supplierCost: number | null;
  landedCost: number | null;
  costCurrency: string;
}

type Patch = Partial<
  Pick<
    ProcurementSkuRow,
    "supplierId" | "supplierCost" | "landedCost" | "costCurrency"
  >
>;

/**
 * Single data source for procurement & cost: every value is written to the
 * SKU rows (supplierId / supplierCost / landedCost / costCurrency) and the
 * supplier record (name / supplierUrl). "Unified" inputs are just a bulk edit
 * over those same rows — no second copy exists to drift.
 */
export function ProductProcurementPanel({
  rows,
  suppliers,
  disabled = false,
  onSuppliersChange,
  onPatchSku,
}: {
  rows: ProcurementSkuRow[];
  suppliers: AdminSupplier[];
  disabled?: boolean;
  onSuppliersChange: (next: AdminSupplier[]) => void;
  onPatchSku: (key: string, patch: Patch) => void;
}): ReactNode {
  const { t } = useAdminI18n();
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creatingPending, setCreatingPending] = useState(false);
  const [linkDraft, setLinkDraft] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkSaved, setLinkSaved] = useState(false);
  const [savingLink, setSavingLink] = useState(false);

  const unified = useMemo(() => {
    const pick = <K extends "supplierId" | "supplierCost" | "landedCost" | "costCurrency">(
      field: K,
    ) => {
      const values = rows.map((row) => row[field]);
      const first = values[0] ?? null;
      return {
        value: first,
        mixed: values.some((value) => value !== first),
      };
    };
    return {
      supplierId: pick("supplierId") as { value: string; mixed: boolean },
      supplierCost: pick("supplierCost") as { value: number | null; mixed: boolean },
      landedCost: pick("landedCost") as { value: number | null; mixed: boolean },
      costCurrency: pick("costCurrency") as { value: string; mixed: boolean },
    };
  }, [rows]);

  const selectedSupplier =
    !unified.supplierId.mixed && unified.supplierId.value
      ? suppliers.find((supplier) => supplier.id === unified.supplierId.value) ??
        null
      : null;

  // Keep the link input in step with the selected supplier without clobbering
  // what the operator is typing while the same supplier stays selected.
  const selectedSupplierId = selectedSupplier?.id ?? "";
  const selectedSupplierUrl = selectedSupplier?.supplierUrl ?? "";
  // Reset the link field whenever a different supplier becomes selected.
  useEffect(() => {
    setLinkDraft(selectedSupplierUrl);
    setLinkError(null);
    setLinkSaved(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a supplier switch resets the field
  }, [selectedSupplierId]);
  // An external URL refresh syncs the field, but our own save already left the
  // draft equal to the new URL, so the "saved" confirmation is not clobbered.
  useEffect(() => {
    setLinkDraft((draft) => (draft === selectedSupplierUrl ? draft : selectedSupplierUrl));
  }, [selectedSupplierUrl]);

  const patchAll = (patch: Patch) => {
    for (const row of rows) onPatchSku(row.key, patch);
  };

  const createSupplier = async () => {
    const name = newName.trim();
    if (!name) {
      setCreateError(t("product_procurement_supplier_name_required"));
      return;
    }
    const url = newUrl.trim();
    if (url && !/^https?:\/\//i.test(url)) {
      setCreateError(t("product_procurement_link_invalid"));
      return;
    }
    setCreatingPending(true);
    setCreateError(null);
    try {
      const created = await adminApi.createSupplier({
        name,
        ...(url ? { supplierUrl: url } : {}),
      });
      onSuppliersChange(
        [...suppliers, created].sort((left, right) =>
          left.name.localeCompare(right.name),
        ),
      );
      patchAll({ supplierId: created.id });
      setCreating(false);
      setNewName("");
      setNewUrl("");
    } catch (error) {
      setCreateError(
        error instanceof Error ? error.message : t("products_test_note_error"),
      );
    } finally {
      setCreatingPending(false);
    }
  };

  const saveLink = async () => {
    if (!selectedSupplier) return;
    const url = linkDraft.trim();
    if (url === (selectedSupplier.supplierUrl ?? "")) return;
    if (!/^https?:\/\//i.test(url)) {
      setLinkError(t("product_procurement_link_invalid"));
      return;
    }
    setSavingLink(true);
    setLinkError(null);
    setLinkSaved(false);
    try {
      const updated = await adminApi.updateSupplier(selectedSupplier.id, {
        supplierUrl: url,
      });
      onSuppliersChange(
        suppliers.map((supplier) =>
          supplier.id === updated.id ? updated : supplier,
        ),
      );
      setLinkSaved(true);
    } catch (error) {
      setLinkError(
        error instanceof Error ? error.message : t("products_test_note_error"),
      );
    } finally {
      setSavingLink(false);
    }
  };

  if (rows.length === 0) {
    return (
      <p className="text-sm text-ink-muted">
        {t("product_procurement_empty")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs leading-relaxed text-ink-secondary">
        {t("product_procurement_hint")}
      </p>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={t("product_procurement_supplier")} htmlFor="pf-procurement-supplier">
          <Select
            id="pf-procurement-supplier"
            value={unified.supplierId.mixed ? "__mixed__" : unified.supplierId.value}
            disabled={disabled}
            onChange={(event) => patchAll({ supplierId: event.target.value })}
          >
            <option value="">{t("product_procurement_supplier_none")}</option>
            {unified.supplierId.mixed ? (
              <option value="__mixed__" disabled>
                {t("product_procurement_supplier_mixed")}
              </option>
            ) : null}
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={t("product_procurement_supplier_link")}
          htmlFor="pf-procurement-link"
          hint={
            selectedSupplier
              ? t("product_procurement_link_hint")
              : unified.supplierId.mixed
                ? t("product_procurement_link_mixed_hint")
                : undefined
          }
          error={linkError ?? undefined}
        >
          <div className="flex items-center gap-2">
            <TextInput
              id="pf-procurement-link"
              value={linkDraft}
              placeholder={t("product_procurement_link_placeholder")}
              disabled={disabled || !selectedSupplier}
              onChange={(event) => {
                setLinkDraft(event.target.value);
                setLinkSaved(false);
              }}
              autoComplete="off"
            />
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={
                disabled ||
                !selectedSupplier ||
                savingLink ||
                linkDraft.trim() === (selectedSupplier.supplierUrl ?? "")
              }
              onClick={saveLink}
            >
              {linkSaved
                ? t("product_procurement_link_saved")
                : t("product_procurement_link_save")}
            </Button>
          </div>
        </Field>
        <div className="flex items-end">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={disabled}
            onClick={() => setCreating((open) => !open)}
          >
            {t("product_procurement_supplier_new")}
          </Button>
        </div>
      </div>

      {creating ? (
        <div className="rounded-lg border border-border bg-background/60 p-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field
              label={t("product_procurement_supplier_name")}
              htmlFor="pf-procurement-new-name"
            >
              <TextInput
                id="pf-procurement-new-name"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field
              label={t("product_procurement_supplier_link")}
              htmlFor="pf-procurement-new-url"
              error={createError ?? undefined}
            >
              <TextInput
                id="pf-procurement-new-url"
                value={newUrl}
                placeholder={t("product_procurement_link_placeholder")}
                onChange={(event) => setNewUrl(event.target.value)}
                autoComplete="off"
              />
            </Field>
            <div className="flex items-end gap-2">
              <Button
                type="button"
                variant="primary"
                size="md"
                disabled={disabled || creatingPending}
                onClick={createSupplier}
              >
                {t("product_procurement_create")}
              </Button>
              <Button
                type="button"
                variant="text"
                size="md"
                disabled={creatingPending}
                onClick={() => {
                  setCreating(false);
                  setCreateError(null);
                }}
              >
                {t("product_procurement_cancel")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label={t("product_procurement_factory_price")}
          htmlFor="pf-procurement-cost"
          hint={unified.supplierCost.mixed ? t("product_procurement_unified_hint") : undefined}
        >
          <DecimalInput
            id="pf-procurement-cost"
            inputMode="decimal"
            value={unified.supplierCost.mixed ? null : unified.supplierCost.value}
            placeholder={
              unified.supplierCost.mixed
                ? t("product_procurement_mixed_placeholder")
                : undefined
            }
            disabled={disabled}
            onValueChange={(value) => patchAll({ supplierCost: value })}
            autoComplete="off"
          />
        </Field>
        <Field
          label={t("product_procurement_estimated_cost")}
          htmlFor="pf-procurement-landed"
          hint={unified.landedCost.mixed ? t("product_procurement_unified_hint") : undefined}
        >
          <DecimalInput
            id="pf-procurement-landed"
            inputMode="decimal"
            value={unified.landedCost.mixed ? null : unified.landedCost.value}
            placeholder={
              unified.landedCost.mixed
                ? t("product_procurement_mixed_placeholder")
                : undefined
            }
            disabled={disabled}
            onValueChange={(value) => patchAll({ landedCost: value })}
            autoComplete="off"
          />
        </Field>
        <Field label={t("product_procurement_currency")} htmlFor="pf-procurement-currency">
          <TextInput
            id="pf-procurement-currency"
            value={unified.costCurrency.value}
            placeholder={
              unified.costCurrency.mixed
                ? t("product_procurement_mixed_placeholder")
                : t("product_procurement_currency_placeholder")
            }
            disabled={disabled}
            onChange={(event) => patchAll({ costCurrency: event.target.value })}
            autoComplete="off"
          />
        </Field>
      </div>

      <details className="rounded-lg border border-border">
        <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-ink-secondary">
          {t("product_procurement_per_sku")}
        </summary>
        <div className="overflow-x-auto border-t border-border">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase tracking-wide text-ink-muted">
                <th scope="col" className="px-3 py-2">{t("product_procurement_col_sku")}</th>
                <th scope="col" className="px-3 py-2">{t("product_procurement_col_supplier")}</th>
                <th scope="col" className="px-3 py-2">{t("product_procurement_col_factory_price")}</th>
                <th scope="col" className="px-3 py-2">{t("product_procurement_col_estimated_cost")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-b border-border last:border-0">
                  <td className="px-3 py-2">
                    <span className="block font-mono text-xs font-semibold text-ink">
                      {row.skuCode || "—"}
                    </span>
                    {row.label ? (
                      <span className="block text-xs text-ink-muted">{row.label}</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    <Select
                      aria-label={`${t("product_procurement_col_supplier")} ${row.skuCode}`}
                      value={row.supplierId}
                      disabled={disabled}
                      onChange={(event) =>
                        onPatchSku(row.key, { supplierId: event.target.value })
                      }
                    >
                      <option value="">{t("product_procurement_supplier_none")}</option>
                      {suppliers.map((supplier) => (
                        <option key={supplier.id} value={supplier.id}>
                          {supplier.name}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className="px-3 py-2">
                    <DecimalInput
                      aria-label={`${t("product_procurement_col_factory_price")} ${row.skuCode}`}
                      inputMode="decimal"
                      value={row.supplierCost}
                      disabled={disabled}
                      onValueChange={(value) =>
                        onPatchSku(row.key, { supplierCost: value })
                      }
                      autoComplete="off"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <DecimalInput
                      aria-label={`${t("product_procurement_col_estimated_cost")} ${row.skuCode}`}
                      inputMode="decimal"
                      value={row.landedCost}
                      disabled={disabled}
                      onValueChange={(value) =>
                        onPatchSku(row.key, { landedCost: value })
                      }
                      autoComplete="off"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
