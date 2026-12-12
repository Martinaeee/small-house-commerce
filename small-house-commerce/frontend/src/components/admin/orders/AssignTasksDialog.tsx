"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/admin/Dialog";
import { Field, Select, TextInput } from "@/components/admin/Field";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import { verificationItemTitle } from "@/lib/verification-i18n";
import {
  adminApi,
  type AdminVerificationLibraryItem,
  type AdminVerificationState,
  type AdminVerificationTemplates,
  type VerificationItemStatus,
  type VerificationPriority,
} from "@/lib/admin-api";
import { VerificationItemPicker } from "./VerificationItemPicker";

export interface StaffOption {
  id: string;
  name: string | null;
}

const STATUS_KEY: Record<VerificationItemStatus, TKey> = {
  PENDING: "verify_status_pending",
  DONE: "verify_status_done",
  PROBLEM: "verify_status_problem",
  SKIPPED: "verify_status_skipped",
  INVALIDATED: "verify_status_invalidated",
};

const STATUS_TONE: Record<VerificationItemStatus, string> = {
  PENDING: "bg-admin-warning-soft text-admin-warning",
  DONE: "bg-admin-success-soft text-admin-success",
  PROBLEM: "bg-admin-error-soft text-admin-error",
  SKIPPED: "bg-admin-neutral-soft text-ink-secondary",
  INVALIDATED: "bg-admin-info-soft text-admin-info",
};

const PRIORITY_KEY: Record<VerificationPriority, TKey> = {
  NORMAL: "orders_priority_normal",
  HIGH: "orders_priority_high",
  URGENT: "orders_priority_urgent",
};

const CATEGORY_ORDER = [
  "CUSTOMER_INFO",
  "PRODUCT_INFO",
  "SHIPPING_ADDRESS",
  "COD_PAYMENT",
  "DELIVERY_SCHEDULE",
  "RISK_REVIEW",
  "OTHER",
];

const CATEGORY_KEY: Record<string, TKey> = {
  CUSTOMER_INFO: "verify_category_customer_info",
  PRODUCT_INFO: "verify_category_product_info",
  SHIPPING_ADDRESS: "verify_category_shipping_address",
  COD_PAYMENT: "verify_category_cod_payment",
  DELIVERY_SCHEDULE: "verify_category_delivery_schedule",
  RISK_REVIEW: "verify_category_risk_review",
  OTHER: "verify_category_other",
};

function draftFrom(current: AdminVerificationState | null): DraftRow[] {
  return (current?.items ?? []).map((item) => ({
    key: item.itemKey,
    title: item.titleSnapshot,
    category: item.category,
    assigneeId: item.assigneeId ?? "",
    note: item.note ?? "",
    existing: {
      status: item.status,
      result: item.result,
      operatorId: item.operatorId,
      completedAt: item.completedAt,
    },
  }));
}

interface DraftRow {
  key: string;
  title: string;
  category: string;
  assigneeId: string;
  note: string;
  existing: {
    status: VerificationItemStatus;
    result: string | null;
    operatorId: string | null;
    completedAt: string | null;
  } | null;
}

function formatWhen(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function AssignTasksDialog({
  open,
  orderId,
  staff,
  current,
  onClose,
  onSaved,
}: {
  open: boolean;
  orderId: string | null;
  staff: StaffOption[];
  current: AdminVerificationState | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { t } = useAdminI18n();
  const [templates, setTemplates] = useState<AdminVerificationTemplates | null>(null);
  const [rows, setRows] = useState<DraftRow[]>(() => draftFrom(current));
  const [owner, setOwner] = useState(() => current?.assignment?.assigneeId ?? "");
  const [priority, setPriority] = useState<VerificationPriority>(
    () => current?.assignment?.priority ?? "NORMAL",
  );
  const [note, setNote] = useState(() => current?.assignment?.note ?? "");
  const [query, setQuery] = useState("");
  const [pickerOpen, setPickerOpen] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void adminApi
      .verificationTemplates()
      .then((result) => {
        if (active) setTemplates(result);
      })
      .catch(() => {
        if (active) setTemplates(null);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const grouped = useMemo(() => {
    const library = templates?.library ?? [];
    const filtered = library.filter(
      (definition) =>
        !query ||
        definition.title.toLowerCase().includes(query.toLowerCase()) ||
        definition.category.toLowerCase().includes(query.toLowerCase()),
    );
    return CATEGORY_ORDER.map((category) => ({
      category,
      items: filtered.filter((definition) => definition.category === category),
    })).filter((group) => group.items.length > 0);
  }, [templates, query]);

  const toggleLibraryItem = useCallback(
    (item: AdminVerificationLibraryItem) => {
      const existing = rows.find((row) => row.key === item.key);
      if (existing) {
        if (existing.existing) {
          setNotice(t("verify_assign_remove_blocked"));
          return;
        }
        setRows((prev) => prev.filter((row) => row.key !== item.key));
        return;
      }
      setRows((prev) => [
        ...prev,
        {
          key: item.key,
          title: item.title,
          category: item.category,
          assigneeId: "",
          note: "",
          existing: null,
        },
      ]);
    },
    [rows, t],
  );

  const addItems = useCallback(
    (keys: string[]) => {
      setRows((prev) => {
        const next = [...prev];
        for (const key of keys) {
          if (next.some((row) => row.key === key)) continue;
          const definition = (templates?.library ?? []).find((item) => item.key === key);
          if (!definition) continue;
          next.push({
            key: definition.key,
            title: definition.title,
            category: definition.category,
            assigneeId: "",
            note: "",
            existing: null,
          });
        }
        return next;
      });
    },
    [templates],
  );

  if (!open || !orderId) return null;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await adminApi.assignVerification(orderId, {
        assigneeId: owner || null,
        priority,
        note: note || null,
        itemKeys: rows.map((row) => row.key),
        itemAssignees: rows.map((row) => ({
          itemKey: row.key,
          assigneeId: row.assigneeId || null,
        })),
        itemNotes: rows.map((row) => ({
          itemKey: row.key,
          note: row.note.trim() ? row.note.trim() : null,
        })),
        customItems: rows
          .filter((row) => !(templates?.library ?? []).some((item) => item.key === row.key))
          .map((row) => ({ key: row.key, title: row.title })),
      });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common_request_failed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("verify_assign_title")}
      width="lg"
      initialFocus="first"
    >
      <div className="space-y-4">
        {error ? (
          <p role="alert" className="rounded-lg bg-red-100 px-3 py-2 text-[13px] text-red-800">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="rounded-lg bg-admin-warning-soft px-3 py-2 text-[13px] text-admin-warning">
            {notice}
          </p>
        ) : null}

        <div className="flex flex-wrap items-end gap-3">
          <div className="w-48">
            <Field label={t("verify_assign_owner")} htmlFor="assign-owner">
              <Select id="assign-owner" value={owner} onChange={(e) => setOwner(e.target.value)}>
                <option value="">{t("verify_assign_unassigned")}</option>
                {staff.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name ?? "—"}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="w-36">
            <Field label={t("verify_assign_priority")} htmlFor="assign-priority">
              <Select
                id="assign-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as VerificationPriority)}
              >
                {(Object.keys(PRIORITY_KEY) as VerificationPriority[]).map((value) => (
                  <option key={value} value={value}>
                    {t(PRIORITY_KEY[value])}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="w-40">
            <Field label={t("verify_assign_bulk")} htmlFor="assign-bulk">
              <Select
                id="assign-bulk"
                value=""
                onChange={(e) => {
                  const value = e.target.value;
                  if (!value) return;
                  setRows((prev) => prev.map((row) => ({ ...row, assigneeId: value })));
                }}
              >
                <option value="">{t("verify_assign_bulk_choose")}</option>
                {staff.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name ?? "—"}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="min-w-48 flex-1">
            <Field label={t("verify_assign_note")} htmlFor="assign-note">
              <TextInput
                id="assign-note"
                value={note}
                placeholder={t("verify_assign_note_placeholder")}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </div>
        </div>

        <VerificationItemPicker
          templates={templates}
          selectedKeys={rows.map((row) => row.key)}
          lockedKeys={rows.filter((row) => row.existing).map((row) => row.key)}
          onAddMany={addItems}
          onAddCustom={() =>
            setRows((prev) => [
              ...prev,
              {
                key: `custom:${Date.now()}`,
                title: "",
                category: "OTHER",
                assigneeId: "",
                note: "",
                existing: null,
              },
            ])
          }
        />

        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="border-b border-border bg-card text-left text-[11px] font-semibold uppercase tracking-[.06em] text-ink-muted">
                <th className="w-[34%] px-3 py-2">{t("verify_assign_question")}</th>
                <th className="w-[20%] px-3 py-2">{t("verify_assign_staff")}</th>
                <th className="w-[30%] px-3 py-2">{t("verify_drawer_note")}</th>
                <th className="w-[16%] px-3 py-2">{t("verify_assign_state")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const title = verificationItemTitle(t, row.key, row.title);
                return (
                  <tr key={row.key} className="border-b border-border align-top last:border-b-0">
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPickerOpen(pickerOpen === index ? null : index)}
                          className="flex-1 truncate rounded-lg border border-border bg-background px-2 py-1.5 text-left text-ink hover:bg-card"
                        >
                          {title}
                        </button>
                      </div>
                      <div className="mt-1 text-[11.5px] text-ink-muted">
                        {CATEGORY_KEY[row.category] ? t(CATEGORY_KEY[row.category]) : row.category}
                      </div>
                      {pickerOpen === index ? (
                        <div className="mt-2 w-[min(30rem,70vw)] rounded-lg border border-border bg-card p-2 shadow-lg">
                          <TextInput
                            aria-label={t("verify_assign_search_aria")}
                            value={query}
                            placeholder={t("verify_assign_search")}
                            onChange={(e) => setQuery(e.target.value)}
                          />
                          <div className="mt-2 max-h-56 overflow-y-auto">
                            {grouped.map((group) => (
                              <div key={group.category} className="mb-2">
                                <p className="px-2 text-[10.5px] font-bold uppercase tracking-[.05em] text-ink-muted">
                                  {CATEGORY_KEY[group.category]
                                    ? t(CATEGORY_KEY[group.category])
                                    : group.category}
                                </p>
                                {group.items.map((item) => {
                                  const itemTitle = verificationItemTitle(t, item.key, item.title);
                                  return (
                                    <label
                                      key={item.key}
                                      className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[12.5px] text-ink-secondary hover:bg-background"
                                    >
                                      <input
                                        type="checkbox"
                                        aria-label={itemTitle}
                                        checked={rows.some((entry) => entry.key === item.key)}
                                        onChange={() => toggleLibraryItem(item)}
                                        className="h-3.5 w-3.5 accent-cta"
                                      />
                                      <span className="min-w-0 flex-1 truncate">{itemTitle}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            ))}
                            {grouped.length === 0 ? (
                              <p className="px-2 py-2 text-[12.5px] text-ink-muted">
                                {t("verify_assign_no_match")}
                              </p>
                            ) : null}
                          </div>
                          <div className="mt-2 flex gap-2 border-t border-border pt-2">
                            <TextInput
                              aria-label={t("verify_assign_custom_aria")}
                              value={custom}
                              placeholder={t("verify_assign_custom")}
                              onChange={(e) => setCustom(e.target.value)}
                            />
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => {
                                const customTitle = custom.trim();
                                if (!customTitle) return;
                                setRows((prev) => [
                                  ...prev,
                                  {
                                    key: `custom:${Date.now()}`,
                                    title: customTitle,
                                    category: "OTHER",
                                    assigneeId: "",
                                    note: "",
                                    existing: null,
                                  },
                                ]);
                                setCustom("");
                                setPickerOpen(null);
                              }}
                            >
                              {t("verify_assign_add")}
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      <Select
                        aria-label={`${title} ${t("verify_drawer_staff")}`}
                        value={row.assigneeId}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((entry, i) =>
                              i === index ? { ...entry, assigneeId: e.target.value } : entry,
                            ),
                          )
                        }
                      >
                        <option value="">{t("verify_assign_unassigned")}</option>
                        {staff.map((person) => (
                          <option key={person.id} value={person.id}>
                            {person.name ?? "—"}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-3 py-2">
                      <textarea
                        aria-label={`${title} ${t("verify_drawer_note")}`}
                        value={row.note}
                        rows={2}
                        placeholder={t("verify_assign_row_note")}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((entry, i) =>
                              i === index ? { ...entry, note: e.target.value } : entry,
                            ),
                          )
                        }
                        className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-[13px] text-ink"
                      />
                    </td>
                    <td className="px-3 py-2">
                      {row.existing ? (
                        <div>
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${STATUS_TONE[row.existing.status]}`}
                          >
                            {t(STATUS_KEY[row.existing.status])}
                          </span>
                          {row.existing.result ? (
                            <div className="mt-1 text-[11.5px] text-ink-secondary">
                              {row.existing.result}
                            </div>
                          ) : null}
                          <div className="mt-1 text-[11.5px] text-ink-muted">
                            {row.existing.operatorId
                              ? (staff.find((person) => person.id === row.existing?.operatorId)?.name ??
                                "—")
                              : "—"}
                            {row.existing.completedAt
                              ? ` · ${formatWhen(row.existing.completedAt)}`
                              : ""}
                          </div>
                          <div className="mt-1 text-[11px] leading-snug text-ink-muted">
                            {t("verify_assign_keep_result")}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[11.5px] text-ink-muted">
                          {t("verify_assign_pending")}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (row.existing) setNotice(t("verify_assign_remove_warning"));
                          setRows((prev) => prev.filter((_, i) => i !== index));
                        }}
                        className="mt-2 block text-[11.5px] text-ink-muted hover:text-red-700 hover:underline"
                      >
                        {t("verify_assign_remove")}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-[13px] text-ink-muted">
                    {t("verify_assign_pick_hint")}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <p className="text-[11.5px] text-ink-muted">{t("verify_assign_explain")}</p>

        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="secondary" size="md" onClick={onClose} disabled={saving}>
            {t("common_cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={() => void save()}
            disabled={saving}
          >
            {saving ? "…" : t("verify_assign_save")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
