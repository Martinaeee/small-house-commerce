"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Button } from "@/components/ui/Button";
import { useAdminI18n } from "@/lib/admin-i18n";
import { adminApi } from "@/lib/admin-api";

type Health = Awaited<ReturnType<typeof adminApi.getJtCargoHealth>>;

/**
 * Read-only J&T Cargo integration health. Credentials and API keys live on the
 * server only; this page never displays or edits them.
 */
export default function JtCargoSettingsPage() {
  const { t } = useAdminI18n();
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const request = useRef(0);

  const load = useCallback(() => {
    const id = ++request.current;
    return adminApi
      .getJtCargoHealth()
      .then((next) => {
        if (id === request.current) {
          setHealth(next);
          setError(false);
          setLoading(false);
        }
      })
      .catch(() => {
        if (id === request.current) {
          setError(true);
          setLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    const requests = request;
    void load();
    return () => {
      requests.current++;
    };
  }, [load]);

  const refresh = () => {
    setLoading(true);
    setError(false);
    void load();
  };

  const due = health?.counts?.due ?? 0;
  const unknownScans = health?.counts?.unknownScans ?? 0;

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader title={t("jt_cargo_title")} subtitle={t("jt_cargo_description")} />
        <Button size="sm" variant="secondary" disabled={loading} onClick={refresh}>
          {t("jt_cargo_refresh")}
        </Button>
      </div>

      <section className="rounded-lg border border-border bg-surface p-4 text-sm">
        {loading ? (
          <p role="status" className="text-muted">{t("jt_cargo_loading")}</p>
        ) : error ? (
          <p role="alert" className="text-red-700">{t("jt_cargo_load_failed")}</p>
        ) : health ? (
          <div className="space-y-3">
            <span
              className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${
                health.enabled ? "bg-emerald-100 text-emerald-800" : "bg-stone-100 text-stone-600"
              }`}
            >
              {t(health.enabled ? "jt_cargo_enabled" : "jt_cargo_settings_off")}
            </span>
            <dl className="grid gap-2 sm:grid-cols-2">
              <div>
                {`${t("jt_cargo_last_success")}: ${health.lastSuccessAt ?? t("jt_cargo_never")}`}
              </div>
              <div>
                {`${t("jt_cargo_last_error")}: ${health.lastError ?? t("jt_cargo_none")}`}
              </div>
              <div>{`${t("jt_cargo_due")}: ${due}`}</div>
              <div>{`${t("jt_cargo_unknown_scans")}: ${unknownScans}`}</div>
              <div className="sm:col-span-2">
                {`${t("jt_cargo_paused_until")}: ${health.pausedUntil ?? t("jt_cargo_not_paused")}`}
              </div>
            </dl>
          </div>
        ) : null}
      </section>

      <p className="max-w-3xl text-xs leading-relaxed text-muted">
        {t("jt_cargo_server_credentials")}
      </p>
    </div>
  );
}
