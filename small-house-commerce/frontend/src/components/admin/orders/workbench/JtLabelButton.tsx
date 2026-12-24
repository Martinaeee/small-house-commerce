"use client";

import { useState } from "react";
import { adminApi } from "@/lib/admin-api";
import type { TKey } from "@/lib/admin-i18n";

export function JtLabelButton({
  shipmentId,
  trackingNumber,
  t,
}: {
  shipmentId: string;
  trackingNumber?: string | null;
  t: (key: TKey) => string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openLabel() {
    if (busy) return;
    const preview = window.open("", "_blank");
    if (preview) preview.opener = null;
    setBusy(true);
    setError(null);
    try {
      const result = await adminApi.getJtShipmentLabel(shipmentId);
      if (!result.pdfBase64) {
        throw new Error(t("orders_jt_label_unavailable"));
      }
      const binary = atob(result.pdfBase64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      const url = URL.createObjectURL(
        new Blob([bytes], { type: "application/pdf" }),
      );
      if (preview) {
        preview.location.href = url;
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.download = `J&T-label-${result.billCode ?? trackingNumber ?? shipmentId}.pdf`;
        link.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      preview?.close();
      setError(
        err instanceof Error && err.message
          ? err.message
          : t("orders_jt_label_failed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={() => void openLabel()}
        disabled={busy}
        aria-busy={busy}
        className="rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-cta hover:bg-primary-light/40 disabled:opacity-60"
      >
        {t(busy ? "orders_jt_label_printing" : "orders_jt_label_print")}
      </button>
      {error ? (
        <span role="alert" className="text-[11px] text-promo">
          {error}
        </span>
      ) : null}
    </span>
  );
}
