"use client";

import type { TKey } from "@/lib/admin-i18n";
import type { AdminLogisticsEvent } from "@/lib/admin-api";

/**
 * The subset of an admin logistics event this panel reads. Scan rows from
 * J&T carry normalizedStatus "UNKNOWN" when the mapper could not classify the
 * code, so the panel never derives a business status from one.
 */
export type JtTraceEvent = Pick<
  AdminLogisticsEvent,
  | "id"
  | "carrier"
  | "source"
  | "normalizedStatus"
  | "externalStatus"
  | "description"
  | "province"
  | "city"
  | "area"
  | "networkName"
  | "scanCode"
  | "scanType"
  | "eventTime"
  | "receivedAt"
  | "staffName"
  | "staffContact"
>;

export interface JtTracePanelProps {
  events: JtTraceEvent[];
  lastCheckedAt: string | null;
  error: string | null;
  canRefresh: boolean;
  loading?: boolean;
  /** Shown in the refresh label so several boxes are distinguishable. */
  trackingNumber?: string | null;
  onRefresh: () => void | Promise<void>;
  t: (key: TKey) => string;
}

/** YYYY-MM-DD HH:mm in the operator's local time. */
function traceTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function traceLocation(event: JtTraceEvent): string {
  return [event.area, event.city, event.province, event.networkName]
    .filter((part): part is string => Boolean(part && part.trim().length > 0))
    .join(" · ");
}

export function JtTracePanel({
  events,
  lastCheckedAt,
  error,
  canRefresh,
  loading = false,
  trackingNumber = null,
  onRefresh,
  t,
}: JtTracePanelProps) {
  const refreshLabel = trackingNumber
    ? `${t("orders_jt_refresh")} ${trackingNumber}`
    : t("orders_jt_refresh");
  return (
    <div className="mt-1 rounded-lg border border-border bg-primary-light/20 px-2.5 py-2 text-[11.5px] text-ink-secondary">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-ink">{t("orders_jt_tracking")}</span>
        <span className="flex items-center gap-2 text-[11px] text-ink-muted">
          {lastCheckedAt ? (
            <span className="tabular-nums">
              {t("orders_jt_last_checked")} {traceTime(lastCheckedAt)}
            </span>
          ) : null}
          {canRefresh ? (
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={loading}
              aria-busy={loading}
              aria-label={refreshLabel}
              title={refreshLabel}
              className="rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-cta hover:bg-primary-light/40 disabled:opacity-60"
            >
              {t("orders_jt_refresh")}
            </button>
          ) : null}
        </span>
      </div>

      {error ? (
        <p role="alert" className="mt-1 rounded-md bg-red-100 px-2 py-1 text-[11px] text-red-800">
          {error}
        </p>
      ) : null}

      {events.length === 0 ? (
        <p className="mt-1 text-[11px] text-ink-muted">{t("orders_jt_empty")}</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {events.map((event) => {
            const location = traceLocation(event);
            return (
              <li key={event.id} className="border-t border-border/60 pt-1 first:border-t-0 first:pt-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="font-medium text-ink">
                    {event.description ?? event.externalStatus ?? event.scanType ?? event.carrier}
                  </span>
                  <span className="tabular-nums text-ink-muted">{traceTime(event.eventTime)}</span>
                </div>
                {location ? (
                  <div>
                    {t("orders_jt_location")}: {location}
                  </div>
                ) : null}
                {event.scanCode || event.staffName || event.staffContact ? (
                  <div className="text-[10.5px] text-ink-muted">
                    {event.scanCode ? (
                      <>
                        {t("orders_jt_scan_code")}: {event.scanCode}
                      </>
                    ) : null}
                    {event.staffName || event.staffContact ? (
                      <>
                        {event.scanCode ? " · " : null}
                        {t("orders_jt_staff")}: {[event.staffName, event.staffContact].filter(Boolean).join(" · ")}
                      </>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
