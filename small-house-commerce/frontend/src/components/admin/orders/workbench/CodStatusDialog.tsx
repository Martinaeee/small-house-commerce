"use client";

import { useState, type FormEvent } from "react";
import { Dialog } from "@/components/admin/Dialog";
import { Field, inputClsCompact } from "@/components/admin/Field";
import { adminApi, type CodPaymentStatus } from "@/lib/admin-api";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";

const STATUS_OPTIONS: { value: CodPaymentStatus; key: TKey }[] = [
  { value: "COD_PENDING", key: "orders_cod_status_COD_PENDING" },
  { value: "COLLECTED", key: "orders_cod_status_COLLECTED" },
  { value: "SETTLEMENT_PENDING", key: "orders_cod_status_SETTLEMENT_PENDING" },
  { value: "SETTLED", key: "orders_cod_status_SETTLED" },
];

function toLocalInput(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function CodStatusDialog({
  open,
  orderId,
  orderNumber,
  currentStatus,
  currentReference,
  currentPaidAt,
  onClose,
  onSaved,
}: {
  open: boolean;
  orderId: string;
  orderNumber: string;
  currentStatus: CodPaymentStatus;
  currentReference: string | null;
  currentPaidAt: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useAdminI18n();
  const [status, setStatus] = useState<CodPaymentStatus>(currentStatus);
  const [reference, setReference] = useState(currentReference ?? "");
  const [paidAt, setPaidAt] = useState(toLocalInput(currentPaidAt));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const input: {
        status: CodPaymentStatus;
        reference: string | null;
        note?: string;
        paidAt?: string;
      } = {
        status,
        reference: reference.trim() || null,
      };
      if (paidAt) {
        const date = new Date(paidAt);
        if (!Number.isNaN(date.getTime())) input.paidAt = date.toISOString();
      }
      if (note.trim()) input.note = note.trim();
      await adminApi.updateCodStatus(orderId, input);
      onSaved();
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : t("orders_cod_failed"),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`${t("orders_cod_dialog_title")} · ${orderNumber}`}
    >
      <form onSubmit={(event) => void save(event)} className="space-y-3">
        <Field label={t("orders_cod_status")} htmlFor="cod-status">
          <select
            id="cod-status"
            aria-label={t("orders_cod_status")}
            value={status}
            onChange={(event) => setStatus(event.target.value as CodPaymentStatus)}
            className={inputClsCompact}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.key)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("orders_cod_reference")} htmlFor="cod-reference">
          <input
            id="cod-reference"
            aria-label={t("orders_cod_reference")}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            maxLength={120}
            className={inputClsCompact}
          />
        </Field>
        <Field label={t("orders_cod_paid_at")} htmlFor="cod-paid-at">
          <input
            id="cod-paid-at"
            aria-label={t("orders_cod_paid_at")}
            type="datetime-local"
            value={paidAt}
            onChange={(event) => setPaidAt(event.target.value)}
            className={inputClsCompact}
          />
        </Field>
        <Field label={t("orders_cod_note")} htmlFor="cod-note">
          <textarea
            id="cod-note"
            aria-label={t("orders_cod_note")}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={500}
            rows={3}
            className={inputClsCompact}
          />
        </Field>
        {error ? (
          <p role="alert" className="rounded-lg bg-red-100 px-3 py-2 text-sm text-red-800">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-border px-3 py-2 text-sm text-ink-secondary disabled:opacity-60"
          >
            {t("common_cancel")}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-cta px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {t(saving ? "orders_cod_saving" : "orders_cod_save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
