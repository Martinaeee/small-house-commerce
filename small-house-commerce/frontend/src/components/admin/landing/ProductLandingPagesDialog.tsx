"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Badge, type BadgeTone } from "@/components/admin/Badge";
import { Dialog } from "@/components/admin/Dialog";
import { useOptionalAdminAuth } from "@/components/admin/AdminAuthProvider";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import { marketingApi, canManageMarketingPage, type MarketingPageDetail, type MarketingPageStatus } from "@/lib/marketing-api";

interface ProductLandingPagesDialogProps {
  open: boolean;
  productId: string;
  onClose: () => void;
}

const STATUS_KEYS: Record<MarketingPageStatus, TKey> = {
  LIVE: "landing_manage_status_live",
  DRAFT: "landing_manage_status_draft",
  SCHEDULED: "landing_manage_status_scheduled",
  ENDED: "landing_manage_status_ended",
  DISABLED: "landing_manage_status_disabled",
};

const STATUS_TONES: Record<MarketingPageStatus, BadgeTone> = {
  LIVE: "green",
  DRAFT: "amber",
  SCHEDULED: "amber",
  ENDED: "neutral",
  DISABLED: "red",
};

const actionClass =
  "inline-flex h-8 items-center rounded-lg border border-border bg-card px-2.5 text-xs font-semibold text-cta hover:border-primary";

export function ProductLandingPagesDialog({
  open,
  productId,
  onClose,
}: ProductLandingPagesDialogProps): ReactNode | null {
  const { t, lang } = useAdminI18n();
  const auth = useOptionalAdminAuth();
  const admin = auth?.admin ?? null;
  const hasPermission = auth?.hasPermission ?? (() => false);
  const [rows, setRows] = useState<MarketingPageDetail[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const canManage =
    hasPermission("MARKETING_MANAGE_ALL") || hasPermission("MARKETING_MANAGE_OWN");

  useEffect(() => {
    if (!open || !admin) return;
    let active = true;
    marketingApi
      .listProductPages(productId)
      .then((result) => {
        if (active) setRows(result);
      })
      .catch((reason: unknown) => {
        if (active)
          setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      active = false;
    };
  }, [open, productId, admin, reloadKey]);

  function refresh(): void {
    setRows(null);
    setError(null);
    setReloadKey((value) => value + 1);
  }

  const groups = useMemo(() => {
    const list = rows ?? [];
    const masters = list.filter((row) => row.parentId === null);
    const byParent = new Map<string, MarketingPageDetail[]>();
    for (const row of list) {
      if (!row.parentId) continue;
      const bucket = byParent.get(row.parentId) ?? [];
      bucket.push(row);
      byParent.set(row.parentId, bucket);
    }
    const known = new Set(masters.map((row) => row.id));
    return {
      masters: masters.map((master) => ({
        master,
        children: byParent.get(master.id) ?? [],
      })),
      orphans: list.filter((row) => row.parentId !== null && !known.has(row.parentId)),
    };
  }, [rows]);

  function statusBadge(row: MarketingPageDetail): ReactNode {
    const status = row.effectiveStatus;
    return (
      <Badge
        value={t(STATUS_KEYS[status])}
        tone={STATUS_TONES[status]}
      />
    );
  }

  function updatedLabel(value: string): string {
    return t("landing_manage_updated", {
      date: new Date(value).toLocaleDateString(lang === "zh" ? "zh-CN" : "en-PH"),
    });
  }

  function rowActions(row: MarketingPageDetail): ReactNode {
    const linkable =
      canManageMarketingPage(admin, row.ownerUserId) &&
      row.productStatus === "ACTIVE" &&
      (row.effectiveStatus === "LIVE" || row.effectiveStatus === "SCHEDULED") &&
      row.publishedRevision > 0;
    return (
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <Link
          className={actionClass}
          href={`/admin/products/${encodeURIComponent(productId)}/landing-pages/${encodeURIComponent(row.id)}/preview`}
          target="_blank"
          rel="noreferrer"
        >
          {t("landing_manage_view")}
        </Link>
        {canManage ? (
          <Link
            className={actionClass}
            href={`/admin/products/${encodeURIComponent(productId)}/landing-pages/${encodeURIComponent(row.id)}/edit`}
          >
            {t("landing_manage_edit")}
          </Link>
        ) : null}
        {linkable ? (
          <Link
            className={actionClass}
            href={`/admin/marketing/links?${new URLSearchParams({ productId, landingPageId: row.id })}`}
          >
            {t("marketing_link_create")}
          </Link>
        ) : null}
      </div>
    );
  }

  return (
    <Dialog open={open} onClose={onClose} title={t("landing_manage_title")} width="lg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-secondary">
          {rows ? t("rail_landing_count", { count: rows.length }) : t("common_loading")}
        </p>
        <div className="flex items-center gap-2">
          {!canManage ? (
            <span className="rounded-full bg-admin-neutral-soft px-2 py-0.5 text-xs font-semibold text-ink-secondary">
              {t("landing_manage_readonly")}
            </span>
          ) : null}
          {canManage ? (
            <Link
              className="inline-flex h-9 items-center rounded-lg bg-cta px-4 text-sm font-semibold text-white hover:bg-cta-hover"
              href={`/admin/products/${encodeURIComponent(productId)}/landing-pages/new`}
            >
              {t("landing_manage_new")}
            </Link>
          ) : null}
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-4 rounded-lg bg-admin-error-soft px-3 py-2 text-sm text-admin-error">
          {t("landing_manage_error", { message: error })}
        </p>
      ) : null}

      {!rows && !error ? (
        <p className="mt-6 text-sm text-ink-secondary">{t("common_loading")}</p>
      ) : null}

      {rows && rows.length === 0 ? (
        <p className="mt-6 rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-ink-secondary">
          {t("landing_manage_empty")}
        </p>
      ) : null}

      {rows && rows.length > 0 ? (
        <div className="mt-4 max-h-[62vh] overflow-y-auto rounded-xl border border-border">
          {groups.masters.map(({ master, children }) => (
            <section key={master.id} className="border-b border-border last:border-b-0">
              <div className="flex flex-wrap items-start justify-between gap-3 bg-background/70 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge value={t("landing_manage_master")} tone="neutral" />
                    <span className="truncate text-sm font-semibold text-ink" title={master.name}>
                      {master.name}
                    </span>
                    {statusBadge(master)}
                  </div>
                  <p className="mt-1 break-all text-xs text-ink-muted">
                    /lp/{master.slug} · {updatedLabel(master.updatedAt)}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-secondary">
                    {children.length
                      ? t("landing_manage_children", { count: children.length })
                      : t("landing_manage_no_children")}
                  </p>
                </div>
                {rowActions(master)}
              </div>
              {children.map((child) => (
                <div
                  key={child.id}
                  className="flex flex-wrap items-start justify-between gap-3 border-t border-border px-4 py-3 pl-8"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge value={t("landing_manage_child")} tone="neutral" />
                      <span className="truncate text-sm font-medium text-ink" title={child.name}>
                        {child.name}
                      </span>
                      {statusBadge(child)}
                    </div>
                    <p className="mt-1 break-all text-xs text-ink-muted">
                      /lp/{child.slug} · {updatedLabel(child.updatedAt)}
                    </p>
                  </div>
                  {rowActions(child)}
                </div>
              ))}
            </section>
          ))}
          {groups.orphans.length ? (
            <section className="border-t border-border">
              <div className="bg-admin-warning-soft px-4 py-2 text-xs font-semibold text-admin-warning">
                {t("landing_manage_orphan")}
              </div>
              {groups.orphans.map((row) => (
                <div key={row.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-border px-4 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge value={t("landing_manage_child")} tone="neutral" />
                      <span className="truncate text-sm font-medium text-ink">{row.name}</span>
                      {statusBadge(row)}
                    </div>
                    <p className="mt-1 break-all text-xs text-ink-muted">/lp/{row.slug}</p>
                  </div>
                  {rowActions(row)}
                </div>
              ))}
            </section>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className="h-9 rounded-lg border border-border bg-card px-4 text-sm font-semibold text-ink-secondary hover:border-primary"
          onClick={refresh}
        >
          {t("landing_manage_refresh")}
        </button>
      </div>
    </Dialog>
  );
}
