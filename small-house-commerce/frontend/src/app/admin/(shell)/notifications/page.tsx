"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { AdminNotificationList } from "@/components/admin/AdminNotificationList";
import { PageHeader } from "@/components/admin/PageHeader";
import { useAdminActivities } from "@/components/admin/useAdminActivities";
import { useAdminNotifications } from "@/components/admin/useAdminNotifications";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import { ACTIVITY_KIND_LABEL_KEYS } from "@/lib/admin-notifications";

export default function AdminNotificationsPage(): ReactNode {
  const { t } = useAdminI18n();
  const notifications = useAdminNotifications();
  const activities = useAdminActivities();
  const [markError, setMarkError] = useState(false);
  const [marking, setMarking] = useState(false);

  const markAllRead = async () => {
    if (marking) return;
    setMarking(true);
    setMarkError(false);
    const ok = await activities.markAllRead();
    if (!ok) setMarkError(true);
    setMarking(false);
  };

  return (
    <div className="w-full max-w-none px-4 py-6 md:px-8">
      <PageHeader
        title={t("admin_notifications_title")}
        subtitle={t("admin_notifications_page_subtitle")}
      />

      <div className="mt-6 rounded-xl border border-border bg-card shadow-sm">
        <div className="border-b border-border px-4 py-4 md:px-5">
          <p className="text-sm text-ink-secondary">
            {t("admin_notifications_page_explanation")}
          </p>
          {notifications.status === "ready" && notifications.response ? (
            <p className="mt-1 text-xs font-semibold text-ink">
              {t("admin_notifications_page_count", {
                count: notifications.response.totalCount,
              })}
            </p>
          ) : null}
        </div>

        <section
          role="region"
          aria-label={t("admin_notifications_page_region")}
        >
          {notifications.status === "loading" ? (
            <p role="status" className="p-10 text-center text-sm text-ink-secondary">
              {t("admin_notifications_loading")}
            </p>
          ) : null}
          {notifications.status === "error" ? (
            <div role="alert" className="p-10 text-center text-sm text-error">
              <p>{t("admin_notifications_error")}</p>
              <button
                type="button"
                onClick={notifications.retry}
                className="mt-3 rounded-lg border border-error px-3 py-1.5 text-xs font-semibold"
              >
                {t("admin_notifications_retry")}
              </button>
            </div>
          ) : null}
          {notifications.status === "empty" ? (
            <p role="status" className="p-10 text-center text-sm text-ink-secondary">
              {t("admin_notifications_empty")}
            </p>
          ) : null}
          {notifications.status === "ready" && notifications.response ? (
            <AdminNotificationList
              items={notifications.response.items}
              mode="page"
            />
          ) : null}
        </section>
      </div>

      <div className="mt-6 rounded-xl border border-border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-4 md:px-5">
          <div>
            <h2 className="text-sm font-semibold text-ink">
              {t("admin_notifications_activities_title")}
            </h2>
            <p className="mt-1 text-xs text-ink-secondary">
              {activities.status === "ready" && activities.response
                ? t("admin_notifications_activities_count", {
                    count: activities.response.unreadCount,
                  })
                : t("admin_notifications_activities_explanation")}
            </p>
          </div>
          {activities.status === "ready" ? (
            <button
              type="button"
              disabled={marking}
              onClick={() => void markAllRead()}
              className="inline-flex h-9 items-center justify-center rounded-lg border border-border px-3 text-xs font-semibold text-ink-secondary hover:border-primary hover:text-cta disabled:cursor-not-allowed disabled:opacity-60"
            >
              {marking
                ? t("admin_notifications_marking_read")
                : t("admin_notifications_mark_read")}
            </button>
          ) : null}
        </div>
        {markError ? (
          <p role="alert" className="px-4 pt-3 text-sm text-error md:px-5">
            {t("admin_notifications_mark_read_error")}
          </p>
        ) : null}
        <section
          role="region"
          aria-label={t("admin_notifications_activities_region")}
        >
          {activities.status === "loading" ? (
            <p role="status" className="p-10 text-center text-sm text-ink-secondary">
              {t("admin_notifications_loading")}
            </p>
          ) : null}
          {activities.status === "error" ? (
            <div role="alert" className="p-10 text-center text-sm text-error">
              <p>{t("admin_notifications_error")}</p>
              <button
                type="button"
                onClick={activities.retry}
                className="mt-3 rounded-lg border border-error px-3 py-1.5 text-xs font-semibold"
              >
                {t("admin_notifications_retry")}
              </button>
            </div>
          ) : null}
          {activities.status === "empty" ? (
            <p role="status" className="p-10 text-center text-sm text-ink-secondary">
              {t("admin_notifications_activities_empty")}
            </p>
          ) : null}
          {activities.status === "ready" && activities.response ? (
            <ul className="divide-y divide-border">
              {activities.response.items.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className="flex flex-col gap-1 px-4 py-3 text-sm hover:bg-admin-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary md:flex-row md:items-center md:gap-3 md:px-5"
                  >
                    <span className="shrink-0 rounded-full bg-admin-primary-soft px-2 py-0.5 text-xs font-semibold text-admin-primary">
                      {t(ACTIVITY_KIND_LABEL_KEYS[item.kind] as TKey)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink">
                        {item.productName ?? "—"}
                      </span>
                      {item.summary ? (
                        <span className="mt-0.5 block truncate text-xs text-ink-secondary">
                          {item.summary}
                        </span>
                      ) : null}
                    </span>
                    <time
                      dateTime={item.createdAt}
                      className="shrink-0 text-xs text-ink-muted"
                    >
                      {new Date(item.createdAt).toLocaleString("zh-CN", {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </time>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>
    </div>
  );
}
