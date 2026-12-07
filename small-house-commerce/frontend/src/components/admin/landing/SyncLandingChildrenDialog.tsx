"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Dialog } from "@/components/admin/Dialog";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import {
  LANDING_SYNC_MODULES,
  marketingApi,
  type LandingSyncModule,
  type MarketingPageDetail,
  type MarketingPageListRow,
} from "@/lib/marketing-api";

const MODULE_LABELS: Record<LandingSyncModule, TKey> = {
  hero: "landing_sync_module_hero",
  promo: "landing_sync_module_promo",
  gallery: "landing_sync_module_gallery",
  detail: "landing_sync_module_detail",
  content: "landing_sync_module_content",
  seo: "landing_sync_module_seo",
};

export function SyncLandingChildrenDialog({
  open,
  page,
  initialChildren,
  onClose,
  onSynced,
}: {
  open: boolean;
  page: MarketingPageDetail;
  initialChildren: MarketingPageListRow[];
  onClose: () => void;
  onSynced: (count: number) => void;
}): ReactNode | null {
  const { t } = useAdminI18n();
  const [rows, setRows] = useState<MarketingPageListRow[]>(initialChildren);
  const [childIds, setChildIds] = useState<string[]>(initialChildren.map((row) => row.id));
  const [modules, setModules] = useState<LandingSyncModule[]>([]);
  const [publish, setPublish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void marketingApi
      .listPages({ productId: page.productId, pageSize: 100 })
      .then((result) => {
        if (!active) return;
        const next = result.items.filter((row) => row.parentId === page.id);
        setRows(next);
        setChildIds(next.map((row) => row.id));
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      active = false;
    };
  }, [open, page.id, page.productId]);

  function toggleModule(module: LandingSyncModule): void {
    setModules((current) =>
      current.includes(module) ? current.filter((item) => item !== module) : [...current, module],
    );
  }

  function toggleChild(id: string): void {
    setChildIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  async function sync(): Promise<void> {
    if (modules.length === 0 || childIds.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await marketingApi.syncChildren(page.id, {
        modules,
        childIds,
        publish,
        expectedVersion: page.version,
      });
      onSynced(updated.length);
      onClose();
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  const allSelected = rows.length > 0 && childIds.length === rows.length;

  return (
    <Dialog open={open} onClose={onClose} title={t("landing_sync_title")} width="lg">
      {rows.length === 0 ? (
        <p className="text-sm text-ink-secondary">{t("landing_sync_no_children")}</p>
      ) : (
        <div className="space-y-4">
          <section>
            <h3 className="text-sm font-semibold text-ink">{t("landing_sync_modules")}</h3>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {LANDING_SYNC_MODULES.map((module) => (
                <label key={module} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={modules.includes(module)}
                    onChange={() => toggleModule(module)}
                    disabled={busy}
                  />
                  <span>{t(MODULE_LABELS[module])}</span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-ink-secondary">{t("landing_sync_warning")}</p>
          </section>

          <section>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink">{t("landing_sync_children")}</h3>
              <label className="flex items-center gap-2 text-xs text-ink-secondary">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() => setChildIds(allSelected ? [] : rows.map((row) => row.id))}
                  disabled={busy}
                />
                {t("landing_sync_all_children")}
              </label>
            </div>
            <div className="mt-2 max-h-52 overflow-y-auto rounded-lg border border-border">
              {rows.map((row) => (
                <label key={row.id} className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm last:border-b-0">
                  <input
                    type="checkbox"
                    checked={childIds.includes(row.id)}
                    onChange={() => toggleChild(row.id)}
                    disabled={busy}
                  />
                  <span className="min-w-0 flex-1 truncate">{row.name}</span>
                  <span className="text-xs text-ink-muted">/lp/{row.slug}</span>
                </label>
              ))}
            </div>
          </section>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={publish}
              onChange={(event) => setPublish(event.target.checked)}
              disabled={busy}
            />
            <span>
              <span className="block font-semibold text-ink">{t("landing_sync_publish")}</span>
              <span className="block text-xs text-admin-warning">{t("landing_sync_publish_warning")}</span>
            </span>
          </label>

          {error ? <p role="alert" className="rounded-lg bg-admin-error-soft px-3 py-2 text-sm text-admin-error">{error}</p> : null}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="h-9 rounded-lg border border-border bg-card px-4 text-sm font-semibold text-ink-secondary hover:border-primary"
              onClick={onClose}
              disabled={busy}
            >
              {t("common_cancel")}
            </button>
            <button
              type="button"
              className="h-9 rounded-lg bg-cta px-4 text-sm font-semibold text-white hover:bg-cta-hover disabled:cursor-not-allowed disabled:bg-ink-muted"
              onClick={() => void sync()}
              disabled={busy || modules.length === 0 || childIds.length === 0}
            >
              {busy ? t("landing_sync_busy") : t("landing_sync_confirm")}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
