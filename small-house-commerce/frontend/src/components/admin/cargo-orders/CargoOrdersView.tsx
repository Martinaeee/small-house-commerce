"use client";

import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import {
  adminApi,
  type AdminJtCargoOrderList,
  type AdminJtCargoOrderRow,
  type AdminJtCargoTrace,
} from "@/lib/admin-api";

interface Criteria {
  query?: string;
  startDate?: string;
  endDate?: string;
  page: number;
}

function manilaToday(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

function shiftDate(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

const CARGO_STATUS_KEYS: Record<string, TKey> = {
  "100": "cargo_orders_status_100",
  "101": "cargo_orders_status_101",
  "102": "cargo_orders_status_102",
  "103": "cargo_orders_status_103",
  "104": "cargo_orders_status_104",
  "105": "cargo_orders_status_105",
};

function statusBadgeClass(code: string | null): string {
  if (code === "100" || code === "101") return "bg-amber-50 text-amber-800";
  if (code === "102") return "bg-blue-50 text-blue-700";
  if (code === "103") return "bg-emerald-50 text-emerald-700";
  if (code === "104") return "bg-slate-100 text-slate-700";
  if (code === "105") return "bg-red-50 text-red-700";
  return "bg-slate-100 text-slate-700";
}

function CargoStatusBadge({ row }: { row: AdminJtCargoOrderRow }): ReactNode {
  const { t } = useAdminI18n();
  const statusKey = row.orderStatus
    ? CARGO_STATUS_KEYS[row.orderStatus]
    : undefined;
  const label = statusKey
    ? t(statusKey)
    : t("cargo_orders_status_other", { code: row.orderStatus ?? "—" });
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${statusBadgeClass(row.orderStatus)}`}
    >
      {label}
    </span>
  );
}

export function CargoOrdersView(): ReactNode {
  const { t } = useAdminI18n();
  const [keyword, setKeyword] = useState("");
  const [startDate, setStartDate] = useState(() => shiftDate(manilaToday(), -6));
  const [endDate, setEndDate] = useState(() => manilaToday());
  const [criteria, setCriteria] = useState<Criteria>(() => ({
    startDate: shiftDate(manilaToday(), -6),
    endDate: manilaToday(),
    page: 1,
  }));
  const [data, setData] = useState<AdminJtCargoOrderList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [expandedBillCode, setExpandedBillCode] = useState<string | null>(null);
  const [trace, setTrace] = useState<AdminJtCargoTrace | null>(null);
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);
  const traceRequest = useRef(0);

  useEffect(() => {
    let active = true;
    void adminApi
      .queryJtCargoOrders(criteria)
      .then((next) => {
        if (!active) return;
        setData(next);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : "");
      });
    return () => {
      active = false;
    };
  }, [criteria, reloadKey]);

  function submitSearch(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = keyword.trim();
    setCriteria(
      trimmed
        ? { query: trimmed, page: 1 }
        : { startDate, endDate, page: 1 },
    );
  }

  function toggleTrace(billCode: string): void {
    if (expandedBillCode === billCode) {
      traceRequest.current += 1;
      setExpandedBillCode(null);
      setTrace(null);
      setTraceError(null);
      setTraceLoading(false);
      return;
    }
    const requestId = ++traceRequest.current;
    setExpandedBillCode(billCode);
    setTrace(null);
    setTraceError(null);
    setTraceLoading(true);
    void adminApi
      .getJtCargoTrace(billCode)
      .then((next) => {
        if (requestId === traceRequest.current) setTrace(next);
      })
      .catch((cause: unknown) => {
        if (requestId !== traceRequest.current) return;
        setTraceError(cause instanceof Error ? cause.message : "");
      })
      .finally(() => {
        if (requestId === traceRequest.current) setTraceLoading(false);
      });
  }

  const rows = data?.rows ?? [];

  return (
    <div className="space-y-5">
      <form
        onSubmit={submitSearch}
        className="grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
      >
        <div className="space-y-1">
          <label
            htmlFor="cargo-orders-keyword"
            className="block text-xs font-medium text-ink-secondary"
          >
            {t("cargo_orders_keyword")}
          </label>
          <input
            id="cargo-orders-keyword"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={t("cargo_orders_keyword_placeholder")}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-ink outline-none focus:border-brand"
          />
        </div>
        <div className="space-y-1">
          <label
            htmlFor="cargo-orders-start-date"
            className="block text-xs font-medium text-ink-secondary"
          >
            {t("cargo_orders_start_date")}
          </label>
          <input
            id="cargo-orders-start-date"
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-ink outline-none focus:border-brand"
          />
        </div>
        <div className="space-y-1">
          <label
            htmlFor="cargo-orders-end-date"
            className="block text-xs font-medium text-ink-secondary"
          >
            {t("cargo_orders_end_date")}
          </label>
          <input
            id="cargo-orders-end-date"
            type="date"
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-ink outline-none focus:border-brand"
          />
        </div>
        <div className="flex items-end gap-2">
          <button
            type="submit"
            className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:opacity-90"
          >
            {t("cargo_orders_query")}
          </button>
          <button
            type="button"
            onClick={() => setReloadKey((value) => value + 1)}
            className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-ink hover:bg-background"
          >
            {t("cargo_orders_refresh")}
          </button>
        </div>
      </form>

      <p className="text-xs text-ink-secondary">{t("cargo_orders_range_hint")}</p>

      {error !== null ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {t("cargo_orders_load_failed")}
          {error ? ` (${error})` : ""}
        </p>
      ) : null}

      {data === null && error === null ? (
        <div
          className="h-64 animate-pulse rounded-xl border border-border bg-card"
          aria-label={t("cargo_orders_loading")}
        />
      ) : null}

      {data !== null && rows.length === 0 && error === null ? (
        <p className="rounded-xl border border-border bg-card px-4 py-8 text-center text-sm text-ink-secondary">
          {t("cargo_orders_empty")}
        </p>
      ) : null}

      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead className="border-b border-border bg-background/50 text-xs text-ink-secondary">
              <tr>
                <th className="px-3 py-3 font-medium">{t("cargo_orders_col_waybill")}</th>
                <th className="px-3 py-3 font-medium">{t("cargo_orders_col_order_no")}</th>
                <th className="px-3 py-3 font-medium">{t("cargo_orders_col_status")}</th>
                <th className="px-3 py-3 font-medium">{t("cargo_orders_col_sorting")}</th>
                <th className="px-3 py-3 font-medium">{t("cargo_orders_col_channel")}</th>
                <th className="px-3 py-3 font-medium">{t("cargo_orders_col_created")}</th>
                <th className="px-3 py-3 font-medium">{t("cargo_orders_col_updated")}</th>
                <th className="px-3 py-3 font-medium">{t("cargo_orders_col_local_order")}</th>
                <th className="px-3 py-3 font-medium">{t("cargo_orders_col_remark")}</th>
                <th className="px-3 py-3 font-medium">{t("cargo_orders_col_trace")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row, index) => {
                const key = `${row.txlogisticId ?? ""}-${row.billCode ?? ""}-${index}`;
                const billCode = row.billCode;
                return (
                  <Fragment key={key}>
                    <tr>
                      <td className="whitespace-nowrap px-3 py-3 font-medium text-ink">
                        {billCode ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-ink">
                        {row.txlogisticId ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <CargoStatusBadge row={row} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-ink">
                        {row.sortingCode ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-ink">
                        {row.expressType ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-ink-secondary">
                        {row.createOrderTime ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-ink-secondary">
                        {row.updateOrderTime ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {row.localOrderId ? (
                          <Link
                            href={`/admin/orders/${row.localOrderId}`}
                            className="font-medium text-brand underline-offset-2 hover:underline"
                          >
                            {row.localOrderNumber ?? row.localOrderId}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="max-w-[220px] truncate px-3 py-3 text-ink-secondary">
                        {row.reason ?? row.remark ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {billCode ? (
                          <button
                            type="button"
                            onClick={() => toggleTrace(billCode)}
                            className="rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-background"
                          >
                            {expandedBillCode === billCode
                              ? t("cargo_orders_trace_hide")
                              : t("cargo_orders_trace_toggle")}
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                    {expandedBillCode === billCode && billCode ? (
                      <tr className="bg-background/40">
                        <td colSpan={10} className="px-3 py-3">
                          {traceLoading ? (
                            <p className="text-sm text-ink-secondary">
                              {t("cargo_orders_trace_loading")}
                            </p>
                          ) : null}
                          {traceError !== null ? (
                            <p
                              role="alert"
                              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"
                            >
                              {t("cargo_orders_trace_failed")}
                              {traceError ? ` (${traceError})` : ""}
                            </p>
                          ) : null}
                          {!traceLoading &&
                          traceError === null &&
                          trace !== null &&
                          trace.events.length === 0 ? (
                            <p className="text-sm text-ink-secondary">
                              {t("cargo_orders_trace_empty")}
                            </p>
                          ) : null}
                          {!traceLoading &&
                          traceError === null &&
                          trace !== null &&
                          trace.events.length > 0 ? (
                            <ul className="space-y-2">
                              {trace.events.map((event, eventIndex) => (
                                <li
                                  key={`${event.scanTime ?? ""}-${eventIndex}`}
                                  className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm"
                                >
                                  <span className="text-ink-secondary">
                                    {event.scanTime ?? "—"}
                                  </span>
                                  <span className="font-medium text-ink">
                                    {event.description ??
                                      event.scanType ??
                                      event.scanCode ??
                                      "—"}
                                  </span>
                                  {event.location ? (
                                    <span className="text-ink-secondary">
                                      {event.location}
                                    </span>
                                  ) : null}
                                  {event.nextStop ? (
                                    <span className="text-xs text-ink-secondary">
                                      → {event.nextStop}
                                    </span>
                                  ) : null}
                                  {event.problemType ? (
                                    <span className="text-xs text-red-700">
                                      {event.problemType}
                                    </span>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {data !== null && data.mode === "range" && rows.length > 0 ? (
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={data.page <= 1}
            onClick={() =>
              setCriteria((current) => ({
                ...current,
                page: Math.max(1, data.page - 1),
              }))
            }
            className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-ink hover:bg-background disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t("cargo_orders_prev")}
          </button>
          <span className="text-sm text-ink-secondary">
            {t("cargo_orders_page", { page: data.page })}
          </span>
          <button
            type="button"
            disabled={!data.hasMore}
            onClick={() =>
              setCriteria((current) => ({
                ...current,
                page: data.page + 1,
              }))
            }
            className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-ink hover:bg-background disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t("cargo_orders_next")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
