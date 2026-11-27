"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/admin/Dialog";
import { Button } from "@/components/ui/Button";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import { RegionPicker } from "@/components/checkout/RegionPicker";
import {
  adminApi,
  type AdminCheckoutDraftDetail,
  type AdminDraftRisk,
} from "@/lib/admin-api";

type Customer = AdminCheckoutDraftDetail["snapshot"]["customer"];
const FIELDS: { key: keyof Customer; label: TKey; required?: boolean }[] = [
  { key: "name", label: "checkout_drafts_field_name", required: true },
  { key: "phone", label: "checkout_drafts_field_phone", required: true },
  { key: "postalCode", label: "orders_draft_postal_code" },
  { key: "streetAddress", label: "orders_create_street", required: true },
  { key: "landmark", label: "orders_draft_landmark" },
];

export function DraftConversionPanel({
  draft,
  canConvert,
  onConverted,
}: {
  draft: AdminCheckoutDraftDetail;
  canConvert: boolean;
  onConverted: (orderId: string) => void;
}) {
  const { t } = useAdminI18n();
  const [open, setOpen] = useState(false);
  const [customer, setCustomer] = useState<Customer>(() => ({
    name: "",
    phone: "",
    province: "",
    city: "",
    barangay: "",
    postalCode: "",
    streetAddress: "",
    landmark: "",
    ...(draft.snapshot?.customer as Partial<Customer> | undefined),
  }));
  const [date, setDate] = useState(draft.snapshot?.preferredDeliveryDate ?? "");
  const [note, setNote] = useState(draft.snapshot?.customerNote ?? "");
  const [reviewed, setReviewed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [riskState, setRiskState] = useState<{
    key: string;
    risk: AdminDraftRisk | null;
  } | null>(null);
  const riskKey = JSON.stringify([customer.phone, retry]);
  const risk = riskState?.key === riskKey ? riskState.risk : null;
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState("");
  const [purchaseConfirmed, setPurchaseConfirmed] = useState(false);
  const [requiresPurchaseConfirm, setRequiresPurchaseConfirm] = useState(false);
  const [regionOpen, setRegionOpen] = useState(false);
  const REQUIRED_CUSTOMER_FIELDS: (keyof Customer)[] = [
    "name",
    "phone",
    "province",
    "city",
    "streetAddress",
  ];
  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      adminApi
        .checkoutDraftRisk(draft.id, customer.phone)
        .then((value) => {
          if (alive) setRiskState({ key: riskKey, risk: value });
        })
        .catch(() => {
          if (alive) setRiskState({ key: riskKey, risk: null });
        });
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [customer.phone, draft.id, riskKey]);

  async function convertDirect() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const order = await adminApi.convertCheckoutDraft(draft.id, {
        expectedRevision: draft.clientRevision,
        customer,
        preferredDeliveryDate: date || null,
        customerNote: note,
        riskReviewed: false,
      });
      onConverted(order.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("orders_load_error"));
      setRetry((n) => n + 1);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  /** Complete drafts convert immediately; incomplete ones open the review dialog. */
  function handleConvertClick() {
    const missingNow = REQUIRED_CUSTOMER_FIELDS.filter(
      (key) => !customer[key].trim(),
    );
    if (
      missingNow.length === 0 &&
      risk?.validPhone &&
      !risk.requiresReview
    ) {
      void convertDirect();
      return;
    }
    setRequiresPurchaseConfirm(missingNow.length > 0);
    setPurchaseConfirmed(false);
    setRegionOpen(false);
    setError("");
    setOpen(true);
  }

  async function convert(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      submitting.current ||
      !risk?.validPhone ||
      (risk.requiresReview && !reviewed)
    )
      return;
    // The region picker is not a native required input; hold the submit here
    // so an empty province/city can never reach the server.
    if (
      !customer.name.trim() ||
      !customer.phone.trim() ||
      !customer.province.trim() ||
      !customer.city.trim() ||
      !customer.streetAddress.trim()
    ) {
      setError(t("orders_draft_convert_missing"));
      return;
    }
    if (requiresPurchaseConfirm && !purchaseConfirmed) {
      setError(t("orders_draft_confirm_purchase"));
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const order = await adminApi.convertCheckoutDraft(draft.id, {
        expectedRevision: draft.clientRevision,
        customer,
        preferredDeliveryDate: date || null,
        customerNote: note,
        riskReviewed: reviewed,
      });
      onConverted(order.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("orders_load_error"));
      setReviewed(false);
      setRetry((n) => n + 1);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const riskBlock = (
    <div className="space-y-2 text-sm">
      {riskState?.key !== riskKey ? (
        <p className="text-ink-muted">{t("orders_draft_risk_loading")}</p>
      ) : !risk ? (
        <p role="alert" className="text-sale">
          {t("orders_draft_risk_error")}
        </p>
      ) : !risk.validPhone ? (
        <p className="text-ink-secondary">
          {t("orders_draft_risk_invalid_phone")}
        </p>
      ) : (
        <>
          <p
            className={
              risk.requiresReview
                ? "font-semibold text-sale"
                : "text-ink-secondary"
            }
          >
            {risk.requiresReview ? t("orders_draft_risk") : risk.classification}
          </p>
          {risk.reason ? (
            <p className="text-ink-secondary">{risk.reason}</p>
          ) : null}
          {risk.orders.length > 0 ? (
            <ul className="flex flex-wrap gap-3">
              {risk.orders.map((order) => (
                <li key={order.id}>
                  <Link
                    className="text-cta hover:underline"
                    href={`/admin/orders/${order.id}`}
                  >
                    {order.orderNumber}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      <button
        type="button"
        disabled={busy}
        className="text-xs text-cta hover:underline"
        onClick={() => {
          setReviewed(false);
          setRetry((n) => n + 1);
        }}
      >
        {t("orders_draft_retry_risk")}
      </button>
    </div>
  );
  const noItems = !draft.snapshot?.items?.length;
  return (
    <section className="mt-4 space-y-3 rounded-xl border border-border bg-card p-4">
      {riskBlock}
      {noItems ? (
        <p className="text-sm text-ink-muted">{t("orders_draft_no_items")}</p>
      ) : null}
      {canConvert ? (
        <Button
          size="sm"
          variant="primary"
          disabled={noItems || busy}
          onClick={handleConvertClick}
        >
          {t("orders_draft_convert")}
        </Button>
      ) : null}
      {error && !open ? (
        <p role="alert" className="text-sm text-sale">
          {error}
        </p>
      ) : null}
      <Dialog
        open={open}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        title={t("orders_draft_convert")}
        width="md"
      >
        <form onSubmit={(event) => void convert(event)} className="space-y-4">
          <p className="text-sm text-ink-secondary">
            {t("orders_draft_convert_hint")}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {FIELDS.map((field) => {
              const missing =
                Boolean(field.required) && !customer[field.key].trim();
              return (
                <label
                  key={field.key}
                  className="block text-xs text-ink-secondary"
                >
                  {t(field.label)}
                  {field.required ? " *" : ""}
                  {missing ? (
                    <span className="ml-2 rounded bg-sale/10 px-1.5 py-0.5 text-[11px] font-medium text-sale">
                      {t(
                        field.key === "streetAddress"
                          ? "orders_draft_street_missing"
                          : "orders_draft_missing_badge",
                      )}
                    </span>
                  ) : null}
                  <input
                    className="mt-1 w-full rounded-lg border border-border bg-card p-2 text-sm"
                    name={field.key}
                    value={customer[field.key]}
                    required={field.required}
                    maxLength={
                      field.key === "phone"
                        ? 24
                        : field.key === "postalCode"
                          ? 20
                          : field.key === "streetAddress" ||
                              field.key === "landmark"
                            ? 255
                            : 120
                    }
                    disabled={busy}
                    onChange={(e) => {
                      const value = e.target.value;
                      setCustomer((c) => ({ ...c, [field.key]: value }));
                      if (field.key === "phone") setReviewed(false);
                    }}
                  />
                </label>
              );
            })}
          </div>
          <div className="block text-xs text-ink-secondary">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                {t("orders_draft_region_label")} *
                <span className="ml-2 font-medium text-ink">
                  {customer.province.trim() && customer.city.trim()
                    ? `${t("orders_draft_region_selected")} ${[
                        customer.province,
                        customer.city,
                        customer.barangay,
                      ]
                        .filter(Boolean)
                        .join(" / ")}`
                    : t("orders_draft_region_missing")}
                </span>
              </p>
              <button
                type="button"
                disabled={busy}
                className="font-medium text-cta hover:underline disabled:opacity-60"
                onClick={() => setRegionOpen((value) => !value)}
              >
                {regionOpen
                  ? t("orders_draft_region_collapse")
                  : customer.province.trim() && customer.city.trim()
                    ? t("orders_draft_region_change")
                    : t("orders_draft_region_select")}
              </button>
            </div>
            {regionOpen ? (
              <div className="mt-1 overflow-hidden rounded-lg border border-border bg-card">
                <RegionPicker
                  values={customer}
                  onProvince={(value) =>
                    setCustomer((c) => ({ ...c, province: value, city: "", barangay: "" }))
                  }
                  onCity={(value) =>
                    setCustomer((c) => ({ ...c, city: value, barangay: "" }))
                  }
                  onBarangay={(value) =>
                    setCustomer((c) => ({ ...c, barangay: value }))
                  }
                  onDone={() => setRegionOpen(false)}
                />
              </div>
            ) : null}
          </div>
          <label className="block text-xs text-ink-secondary">
            {t("checkout_drafts_field_date")}
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              disabled={busy}
              className="mt-1 w-full rounded-lg border border-border bg-card p-2 text-sm"
            />
          </label>
          <p className="text-xs text-ink-muted">
            {t("orders_draft_date_hint")}
          </p>
          <label className="block text-xs text-ink-secondary">
            {t("checkout_drafts_field_note")}
            <textarea
              value={note}
              maxLength={200}
              disabled={busy}
              onChange={(e) => setNote(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-card p-2 text-sm"
            />
          </label>
          {riskBlock}
          {risk?.requiresReview ? (
            <label className="flex items-start gap-2 text-sm text-sale">
              <input
                type="checkbox"
                checked={reviewed}
                disabled={busy}
                onChange={(e) => setReviewed(e.target.checked)}
              />
              {t("orders_draft_reviewed")}
            </label>
          ) : null}
          {requiresPurchaseConfirm ? (
            <label className="flex items-start gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={purchaseConfirmed}
                disabled={busy}
                onChange={(e) => setPurchaseConfirmed(e.target.checked)}
              />
              {t("orders_draft_confirm_purchase")}
            </label>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-sale">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {t("orders_cancel")}
            </Button>
            <Button
              type="submit"
              size="md"
              disabled={
                busy ||
                !risk?.validPhone ||
                (risk.requiresReview && !reviewed) ||
                (requiresPurchaseConfirm && !purchaseConfirmed)
              }
            >
              {busy ? "…" : t("orders_draft_convert")}
            </Button>
          </div>
        </form>
      </Dialog>
    </section>
  );
}
