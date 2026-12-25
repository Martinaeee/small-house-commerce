"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import {
  adminApi,
  type CodWeeklyReport,
  type CodWeeklyReportLog,
} from "@/lib/admin-api";

const php = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  minimumFractionDigits: 2,
});

function formatPhp(value: number): string {
  return php.format(value);
}

function formatManilaDateTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function kindClass(status: string): string {
  if (status === "SENT") return "bg-emerald-50 text-emerald-700";
  if (status === "FAILED") return "bg-red-50 text-red-700";
  return "bg-amber-50 text-amber-800";
}

export function CodWeeklyReportView(): ReactNode {
  const { t } = useAdminI18n();
  const [preview, setPreview] = useState<CodWeeklyReport | null>(null);
  const [history, setHistory] = useState<CodWeeklyReportLog[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    void Promise.all([
      adminApi.getCodWeeklyReportPreview(),
      adminApi.getCodWeeklyReportHistory(),
    ])
      .then(([nextPreview, nextHistory]) => {
        if (!active) return;
        setPreview(nextPreview);
        setHistory(nextHistory);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : "");
      });
    return () => {
      active = false;
    };
  }, [t, reloadKey]);

  const loading = preview === null || history === null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">
          {t("cod_report_preview_title")}
        </h2>
        <button
          type="button"
          onClick={() => setReloadKey((value) => value + 1)}
          className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-ink hover:bg-background"
        >
          {t("cod_report_refresh")}
        </button>
      </div>

      {error !== null ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {t("cod_report_load_failed")}
          {error ? ` (${error})` : ""}
        </p>
      ) : null}

      {loading ? (
        error === null ? (
          <div
            className="h-64 animate-pulse rounded-xl border border-border bg-card"
            aria-label={t("cod_report_loading")}
          />
        ) : null
      ) : preview && history ? (
        <>
          <p className="text-sm text-ink-secondary">
            {t("cod_report_period", {
              start: preview.weekStartDate,
              end: preview.weekEndDate,
            })}
          </p>

          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-xs text-ink-muted">
                {t("cod_report_metric_total")}
              </p>
              <p className="mt-1 text-2xl font-semibold text-ink">
                {formatPhp(preview.totalAmount)}
              </p>
              <p className="mt-1 text-xs text-ink-secondary">
                {t("cod_report_metric_orders_count", {
                  count: preview.orderCount,
                })}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-xs text-ink-muted">
                {t("cod_report_metric_cod")}
              </p>
              <p className="mt-1 text-2xl font-semibold text-ink">
                {formatPhp(preview.codAmount)}
              </p>
              <p className="mt-1 text-xs text-ink-secondary">
                {t("cod_report_metric_cod_count", {
                  count: preview.codOrderCount,
                })}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-xs text-ink-muted">
                {t("cod_report_metric_online")}
              </p>
              <p className="mt-1 text-2xl font-semibold text-ink">
                {formatPhp(preview.onlineAmount)}
              </p>
              <p className="mt-1 text-xs text-ink-secondary">
                {t("cod_report_metric_online_count", {
                  count: preview.onlineOrderCount,
                })}
              </p>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="overflow-x-auto rounded-xl border border-border bg-card">
              <h3 className="px-4 py-3 text-sm font-semibold text-ink">
                {t("cod_report_status_title")}
              </h3>
              <table className="w-full text-left text-sm">
                <thead className="bg-background text-xs text-ink-muted">
                  <tr>
                    <th className="px-4 py-2">{t("cod_report_col_status")}</th>
                    <th className="px-4 py-2 text-right">
                      {t("cod_report_col_orders")}
                    </th>
                    <th className="px-4 py-2 text-right">
                      {t("cod_report_col_amount")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {preview.statusBreakdown.some((row) => row.orderCount > 0) ? (
                    preview.statusBreakdown
                      .filter((row) => row.orderCount > 0)
                      .map((row) => (
                        <tr key={row.status} className="border-t border-border">
                          <td className="px-4 py-2 text-ink">
                            {t(`cod_report_payment_${row.status}` as TKey)}
                          </td>
                          <td className="px-4 py-2 text-right text-ink-secondary">
                            {row.orderCount}
                          </td>
                          <td className="px-4 py-2 text-right text-ink">
                            {formatPhp(row.amount)}
                          </td>
                        </tr>
                      ))
                  ) : (
                    <tr className="border-t border-border">
                      <td
                        colSpan={3}
                        className="px-4 py-6 text-center text-sm text-ink-muted"
                      >
                        {t("cod_report_no_data")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>

            <section className="overflow-x-auto rounded-xl border border-border bg-card">
              <h3 className="px-4 py-3 text-sm font-semibold text-ink">
                {t("cod_report_daily_title")}
              </h3>
              <table className="w-full text-left text-sm">
                <thead className="bg-background text-xs text-ink-muted">
                  <tr>
                    <th className="px-4 py-2">{t("cod_report_col_date")}</th>
                    <th className="px-4 py-2 text-right">
                      {t("cod_report_col_orders")}
                    </th>
                    <th className="px-4 py-2 text-right">
                      {t("cod_report_col_amount")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {preview.daily.map((row) => (
                    <tr key={row.date} className="border-t border-border">
                      <td className="px-4 py-2 text-ink">{row.date}</td>
                      <td className="px-4 py-2 text-right text-ink-secondary">
                        {row.orderCount}
                      </td>
                      <td className="px-4 py-2 text-right text-ink">
                        {formatPhp(row.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

          <section className="overflow-x-auto rounded-xl border border-border bg-card">
            <h3 className="px-4 py-3 text-sm font-semibold text-ink">
              {t("cod_report_orders_title")}
            </h3>
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="bg-background text-xs text-ink-muted">
                <tr>
                  <th className="px-4 py-2">
                    {t("cod_report_col_order_number")}
                  </th>
                  <th className="px-4 py-2">{t("cod_report_col_signed_at")}</th>
                  <th className="px-4 py-2">
                    {t("cod_report_col_payment_method")}
                  </th>
                  <th className="px-4 py-2">{t("cod_report_col_status")}</th>
                  <th className="px-4 py-2">
                    {t("cod_report_col_order_status")}
                  </th>
                  <th className="px-4 py-2 text-right">
                    {t("cod_report_col_amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {preview.orders.length === 0 ? (
                  <tr className="border-t border-border">
                    <td
                      colSpan={6}
                      className="px-4 py-6 text-center text-sm text-ink-muted"
                    >
                      {t("cod_report_empty_orders")}
                    </td>
                  </tr>
                ) : (
                  preview.orders.map((order) => (
                    <tr key={order.id} className="border-t border-border">
                      <td className="px-4 py-2 font-medium">
                        <Link
                          href={`/admin/orders/${order.id}`}
                          className="text-cta hover:underline"
                        >
                          {order.orderNumber}
                        </Link>
                      </td>
                      <td className="px-4 py-2 text-ink-secondary">
                        {formatManilaDateTime(order.signedAt)}
                      </td>
                      <td className="px-4 py-2 text-ink-secondary">
                        {t(`cod_report_payment_${order.paymentMethod}` as TKey)}
                      </td>
                      <td className="px-4 py-2 text-ink-secondary">
                        {t(`cod_report_payment_${order.paymentStatus}` as TKey)}
                      </td>
                      <td className="px-4 py-2 text-ink-secondary">
                        {t(`admin_search_order_status_${order.orderStatus}` as TKey)}
                      </td>
                      <td className="px-4 py-2 text-right text-ink">
                        {formatPhp(order.amount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>

          <section className="overflow-x-auto rounded-xl border border-border bg-card">
            <h3 className="px-4 py-3 text-sm font-semibold text-ink">
              {t("cod_report_history_title")}
            </h3>
            <table className="w-full min-w-[960px] text-left text-sm">
              <thead className="bg-background text-xs text-ink-muted">
                <tr>
                  <th className="px-4 py-2">{t("cod_report_col_week")}</th>
                  <th className="px-4 py-2">{t("cod_report_col_recipient")}</th>
                  <th className="px-4 py-2">
                    {t("cod_report_col_send_status")}
                  </th>
                  <th className="px-4 py-2 text-right">
                    {t("cod_report_col_orders")}
                  </th>
                  <th className="px-4 py-2 text-right">
                    {t("cod_report_col_total")}
                  </th>
                  <th className="px-4 py-2 text-right">
                    {t("cod_report_col_cod")}
                  </th>
                  <th className="px-4 py-2">{t("cod_report_col_sent_at")}</th>
                  <th className="px-4 py-2">{t("cod_report_col_error")}</th>
                </tr>
              </thead>
              <tbody>
                {history.length === 0 ? (
                  <tr className="border-t border-border">
                    <td
                      colSpan={8}
                      className="px-4 py-6 text-center text-sm text-ink-muted"
                    >
                      {t("cod_report_history_empty")}
                    </td>
                  </tr>
                ) : (
                  history.map((row) => (
                    <tr key={row.id} className="border-t border-border">
                      <td className="px-4 py-2 text-ink">
                        {t("cod_report_week_range", {
                          start: row.weekStartDate,
                          end: row.weekEndDate,
                        })}
                      </td>
                      <td className="px-4 py-2 text-ink-secondary">
                        {row.recipient}
                      </td>
                      <td className="px-4 py-2">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${kindClass(row.status)}`}
                        >
                          {t(`cod_report_send_status_${row.status}` as TKey)}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-right text-ink-secondary">
                        {row.orderCount}
                      </td>
                      <td className="px-4 py-2 text-right text-ink">
                        {formatPhp(row.totalAmount)}
                      </td>
                      <td className="px-4 py-2 text-right text-ink">
                        {formatPhp(row.codAmount)}
                      </td>
                      <td className="px-4 py-2 text-ink-secondary">
                        {formatManilaDateTime(row.sentAt)}
                      </td>
                      <td className="px-4 py-2 text-red-700">
                        {row.error ?? "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </>
      ) : null}
    </div>
  );
}
