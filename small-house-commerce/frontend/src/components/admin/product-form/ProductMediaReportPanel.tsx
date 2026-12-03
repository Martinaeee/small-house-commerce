"use client";

import { useEffect, useState, type ReactNode } from "react";
import { adminApi, type AdminProductMediaReport, type AdminProductMediaRumStats } from "@/lib/admin-api";
import { useAdminI18n, type AdminI18n } from "@/lib/admin-i18n";

type ReportAsset = AdminProductMediaReport["assets"][number];

const GRADE_STYLES = {
  A: "border-emerald-200 bg-emerald-50 text-emerald-800",
  B: "border-amber-200 bg-amber-50 text-amber-800",
  C: "border-red-200 bg-red-50 text-red-800",
} as const;

const GRADE_LABEL_KEYS = {
  A: "product_media_report_grade_a",
  B: "product_media_report_grade_b",
  C: "product_media_report_grade_c",
} as const;

const STATUS_STYLES = {
  ok: "text-emerald-700",
  attention: "text-amber-700",
  unknown: "text-ink-muted",
} as const;

const KIND_KEYS = {
  IMAGE: "product_media_report_kind_image",
  VIDEO: "product_media_report_kind_video",
  GIF: "product_media_report_kind_gif",
} as const;

const STATUS_KEYS = {
  ok: "product_media_report_status_ok",
  attention: "product_media_report_status_attention",
  unknown: "product_media_report_status_unknown",
} as const;

const GRADE_REASON_KEYS = {
  TOTAL: "product_media_report_reason_total",
  VIDEO: "product_media_report_reason_video",
  GIF: "product_media_report_reason_gif",
  IMAGE: "product_media_report_reason_image",
} as const;

function formatBytes(bytes: number | null): string {
  if (bytes === null) return "—";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatLcp(ms: number | null): string {
  return ms === null ? "—" : `${(ms / 1000).toFixed(2)} s`;
}

function fileName(url: string): string {
  const path = url.split("?")[0];
  return decodeURIComponent(path.slice(path.lastIndexOf("/") + 1)) || url;
}

function assetLocation(asset: ReportAsset, t: AdminI18n["t"]): string {
  if (asset.scope === "gallery") {
    return t("product_media_report_location_gallery", { n: asset.position });
  }
  if (asset.scope === "detail") {
    return t("product_media_report_location_detail", { n: asset.position });
  }
  const variant = asset.variantName || t("product_media_report_variant_fallback");
  return t(
    asset.slot === "hover"
      ? "product_media_report_location_card_hover"
      : "product_media_report_location_card_cover",
    { variant },
  );
}

function assetAction(asset: ReportAsset, t: AdminI18n["t"]): string {
  if (asset.status === "unknown") return t("product_media_report_action_unknown");
  if (asset.kind === "GIF") {
    return t(
      asset.scope === "card"
        ? "product_media_report_action_gif_card"
        : "product_media_report_action_gif",
    );
  }
  if (asset.kind === "VIDEO") return t("product_media_report_action_video");
  return t("product_media_report_action_image");
}

function byLargest(a: ReportAsset, b: ReportAsset): number {
  return (b.bytes ?? 0) - (a.bytes ?? 0);
}

export function ProductMediaReportPanel({ productId }: { productId: string | null }): ReactNode {
  const { t } = useAdminI18n();
  const [state, setState] = useState<{
    productId: string;
    report: AdminProductMediaReport | null;
    failed: boolean;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    if (!productId) return;
    let alive = true;
    void adminApi
      .getProductMediaReport(productId)
      .then((next) => {
        if (alive) setState({ productId, report: next, failed: false });
      })
      .catch(() => {
        if (alive) setState({ productId, report: null, failed: true });
      })
      .finally(() => {
        if (alive) setRefreshing(false);
      });
    return () => {
      alive = false;
    };
  }, [productId, refreshNonce]);

  if (!productId) return null;

  const current = state?.productId === productId ? state : null;
  const report = current?.report ?? null;
  const loading = current === null;
  const failed = current?.failed ?? false;
  const status = failed
    ? t("product_media_report_failed")
    : loading
      ? t("product_media_report_loading")
      : null;
  const gradeReasons =
    report?.grade.reasons.map((reason) =>
      t(GRADE_REASON_KEYS[reason.code], { mb: reason.mb.toFixed(1) }),
    ) ?? [];
  const attention = (report?.assets ?? [])
    .filter((asset) => asset.status === "attention")
    .sort(byLargest);
  const fallbackActions =
    report && report.grade.value !== "A"
      ? [...report.assets].filter((asset) => asset.bytes !== null).sort(byLargest).slice(0, 3)
      : [];
  const actions = attention.length > 0 ? attention : fallbackActions;
  const totalOnly = attention.length === 0 && actions.length > 0;

  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-label={t("product_media_report_title")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink">{t("product_media_report_title")}</h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            {t("product_media_report_hint", { days: report?.rum.windowDays ?? 7 })}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {report ? (
            <span className={`rounded-full border px-3 py-1 text-sm font-bold ${GRADE_STYLES[report.grade.value]}`} title={gradeReasons.join("; ")}>
              {t("product_media_report_grade_label", {
                label: t(GRADE_LABEL_KEYS[report.grade.value]),
                grade: report.grade.value,
              })}
            </span>
          ) : null}
          <button
            type="button"
            className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-ink-secondary hover:border-primary disabled:opacity-50"
            disabled={loading || refreshing}
            onClick={() => {
              setRefreshing(true);
              setRefreshNonce((value) => value + 1);
            }}
          >
            {t("product_media_report_refresh")}
          </button>
        </div>
      </div>

      {status ? <p role="status" className="mt-3 text-sm text-ink-muted">{status}</p> : null}

      {report ? (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label={t("product_media_report_total_weight")} value={formatBytes(report.totals.sourceBytes)} />
            <Stat
              label={t("product_media_report_files")}
              value={t("product_media_report_count", {
                count: report.totals.count,
                image: report.totals.imageCount,
                video: report.totals.videoCount,
                gif: report.totals.gifCount,
              })}
            />
            <Stat label={t("product_media_report_largest")} value={formatBytes(report.totals.largestBytes)} />
            <Stat
              label={t("product_media_report_unknown")}
              value={report.totals.unknownCount === 0 ? t("product_media_report_none") : String(report.totals.unknownCount)}
            />
          </div>

          {gradeReasons.length > 0 ? (
            <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-amber-800">
              {gradeReasons.map((reason) => <li key={reason}>{reason}</li>)}
            </ul>
          ) : null}

          {report.grade.value === "A" ? (
            <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
              {t("product_media_report_action_ok")}
            </p>
          ) : (
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
              <h3 className="text-sm font-semibold text-amber-900">
                {t("product_media_report_action_title", { count: actions.length })}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-amber-900/80">
                {t(totalOnly ? "product_media_report_action_total_hint" : "product_media_report_action_hint")}
              </p>
              {actions.length === 0 ? (
                <p className="mt-2 text-xs text-ink-secondary">{t("product_media_report_action_no_items")}</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {actions.map((asset) => (
                    <li key={asset.url} className="rounded-lg border border-amber-200/70 bg-card px-3 py-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-sm font-semibold text-ink">{assetLocation(asset, t)}</span>
                        <span className="text-xs text-ink-muted">
                          {t(KIND_KEYS[asset.kind])} · {formatBytes(asset.bytes)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs font-medium text-amber-800">
                        {t("product_media_report_attention")}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-secondary">{assetAction(asset, t)}</p>
                      <p className="mt-0.5 truncate text-[11px] text-ink-muted" title={asset.url}>
                        {fileName(asset.url)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="mt-5 rounded-lg bg-background p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink">{t("product_media_report_rum_title", { days: report.rum.windowDays })}</h3>
              <span className="text-xs text-ink-muted">
                {t("product_media_report_rum_samples", { days: report.rum.windowDays, count: report.rum.sampleCount })}
              </span>
            </div>
            {report.rum.sampleCount === 0 ? (
              <p className="mt-2 text-xs text-ink-muted">{t("product_media_report_rum_empty")}</p>
            ) : null}
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              <RumCard title={t("product_media_report_mobile")} stats={report.rum.mobile} />
              <RumCard title={t("product_media_report_desktop")} stats={report.rum.desktop} />
              <RumCard title={t("product_media_report_all")} stats={report.rum.all} />
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">
              {t("product_media_report_rum_hint")}
            </p>
          </div>

          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-semibold text-ink">
              {t("product_media_report_assets", { count: report.assets.length })}
            </summary>
            {report.assets.length === 0 ? (
              <p className="mt-2 text-xs text-ink-muted">{t("product_media_report_no_assets")}</p>
            ) : (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[36rem] text-left text-xs">
                  <thead className="text-ink-muted">
                    <tr>
                      <th className="py-1 pr-3 font-medium">{t("product_media_report_location")}</th>
                      <th className="py-1 pr-3 font-medium">{t("product_media_report_asset")}</th>
                      <th className="py-1 pr-3 font-medium">{t("product_media_report_kind")}</th>
                      <th className="py-1 pr-3 font-medium">{t("product_media_report_size")}</th>
                      <th className="py-1 font-medium">{t("product_media_report_status")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.assets.map((asset) => (
                      <tr key={asset.url} className="border-t border-border/70">
                        <td className="py-1.5 pr-3 font-medium text-ink">{assetLocation(asset, t)}</td>
                        <td className="max-w-64 py-1.5 pr-3">
                          <span className="block truncate text-ink-muted" title={asset.url}>{fileName(asset.url)}</span>
                        </td>
                        <td className="py-1.5 pr-3 text-ink-secondary">{t(KIND_KEYS[asset.kind])}</td>
                        <td className="py-1.5 pr-3 tabular-nums text-ink-secondary">{formatBytes(asset.bytes)}</td>
                        <td className={`py-1.5 font-medium ${STATUS_STYLES[asset.status]}`}>{t(STATUS_KEYS[asset.status])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </details>
        </>
      ) : null}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div className="rounded-lg border border-border/70 px-3 py-2">
      <div className="text-xs text-ink-muted">{label}</div>
      <div className="mt-0.5 text-sm font-semibold text-ink">{value}</div>
    </div>
  );
}

function RumCard({ title, stats }: { title: string; stats: AdminProductMediaRumStats }): ReactNode {
  const { t } = useAdminI18n();
  return (
    <div className="rounded-lg border border-border/70 bg-card px-3 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold text-ink">{title}</span>
        <span className="text-[11px] text-ink-muted">{t("product_media_report_n_samples", { count: stats.samples })}</span>
      </div>
      <dl className="mt-1.5 space-y-0.5 text-xs">
        <RumRow label={t("product_media_report_lcp")} value={formatLcp(stats.lcpMs)} />
        <RumRow label={t("product_media_report_initial_media")} value={formatBytes(stats.initialMediaBytes)} />
        <RumRow label={t("product_media_report_full_media")} value={formatBytes(stats.mediaBytes)} />
        <RumRow label={t("product_media_report_total_transfer")} value={formatBytes(stats.totalBytes)} />
      </dl>
    </div>
  );
}

function RumRow({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="tabular-nums font-medium text-ink-secondary">{value}</dd>
    </div>
  );
}
