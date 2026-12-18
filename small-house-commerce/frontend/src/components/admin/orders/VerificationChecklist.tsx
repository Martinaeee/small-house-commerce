"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Select, TextInput } from "@/components/admin/Field";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import { verificationItemTitle } from "@/lib/verification-i18n";
import {
  adminApi,
  type AdminVerificationItem,
  type AdminVerificationState,
  type VerificationItemStatus,
  type VerificationPriority,
} from "@/lib/admin-api";
import { AssignTasksDialog } from "./AssignTasksDialog";
import { CancelReasonFields, cancelReasonValid } from "./CancelReasonFields";
import type { CancelReasonCode } from "@/lib/cancel-reason";

export interface VerificationStaff {
  id: string;
  name: string | null;
}

export interface VerificationAddress {
  fullName: string;
  phone?: string | null;
  province: string;
  city: string;
  barangay?: string | null;
  postalCode?: string | null;
  streetAddress: string;
  landmark?: string | null;
}

type ItemDraft = { status: VerificationItemStatus; note: string };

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

const CATEGORY_KEY: Record<string, TKey> = {
  CUSTOMER_INFO: "verify_category_customer_info",
  PRODUCT_INFO: "verify_category_product_info",
  SHIPPING_ADDRESS: "verify_category_shipping_address",
  COD_PAYMENT: "verify_category_cod_payment",
  DELIVERY_SCHEDULE: "verify_category_delivery_schedule",
  RISK_REVIEW: "verify_category_risk_review",
  OTHER: "verify_category_other",
};

export const CONTACT_CHANNELS = ["PHONE", "WHATSAPP", "SMS"] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

export const CONTACT_RESULTS = [
  "NO_ANSWER",
  "PHONE_OFF",
  "CALL_LATER",
  "CONFIRMED",
  "WRONG_NUMBER",
  "WANTS_CANCEL",
  "OTHER",
] as const;
export type ContactResult = (typeof CONTACT_RESULTS)[number];

const CONTACT_CHANNEL_KEY: Record<string, TKey> = {
  PHONE: "verify_contact_channel_PHONE",
  WHATSAPP: "verify_contact_channel_WHATSAPP",
  SMS: "verify_contact_channel_SMS",
};

const CONTACT_RESULT_KEY: Record<string, TKey> = {
  NO_ANSWER: "verify_contact_result_NO_ANSWER",
  PHONE_OFF: "verify_contact_result_PHONE_OFF",
  CALL_LATER: "verify_contact_result_CALL_LATER",
  CONFIRMED: "verify_contact_result_CONFIRMED",
  WRONG_NUMBER: "verify_contact_result_WRONG_NUMBER",
  WANTS_CANCEL: "verify_contact_result_WANTS_CANCEL",
  OTHER: "verify_contact_result_OTHER",
};

export function contactChannelLabel(t: (key: TKey) => string, channel: string | null | undefined) {
  return channel && CONTACT_CHANNEL_KEY[channel] ? t(CONTACT_CHANNEL_KEY[channel]) : (channel ?? "");
}

export function contactResultLabel(t: (key: TKey) => string, result: string | null | undefined) {
  return result && CONTACT_RESULT_KEY[result] ? t(CONTACT_RESULT_KEY[result]) : (result ?? "");
}

function formatWhen(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Local datetime-local value for the follow-up input. */
function toLocalInput(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * The one editable checklist used by the drawer, the order detail page and
 * the expanded row. It owns its data so every surface behaves identically.
 */
export function VerificationChecklist({
  orderId,
  staff,
  shippingAddress,
  phone,
  onChanged,
  onConfirmed,
  onCancelled,
  canAssign = true,
  canConfirm = true,
  canCancel = false,
  compact = false,
}: {
  orderId: string;
  staff: VerificationStaff[];
  /** The current snapshot, prefilled into the address editor. */
  shippingAddress?: VerificationAddress | null;
  /** The order's reachable number when the snapshot has no phone. */
  phone?: string | null;
  onChanged?: () => void;
  onConfirmed?: () => void;
  onCancelled?: () => void;
  canAssign?: boolean;
  canConfirm?: boolean;
  canCancel?: boolean;
  compact?: boolean;
}) {
  const { t } = useAdminI18n();
  const [state, setState] = useState<AdminVerificationState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignNonce, setAssignNonce] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [channel, setChannel] = useState<ContactChannel>("PHONE");
  const [result, setResult] = useState<ContactResult>("NO_ANSWER");
  const [contactNote, setContactNote] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [contactSaved, setContactSaved] = useState(false);
  // Edits stay local until the operator submits them, so a select change is
  // never half-saved and a checklist can be corrected in one go.
  const [drafts, setDrafts] = useState<Record<string, ItemDraft>>({});
  const [saved, setSaved] = useState(false);
  const [addressDraft, setAddressDraft] = useState<VerificationAddress | null>(null);
  const [addressSaved, setAddressSaved] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState<CancelReasonCode | "">("");
  const [cancelNote, setCancelNote] = useState("");

  useEffect(() => {
    setDrafts({});
    setSaved(false);
    setAddressSaved(false);
    setCancelOpen(false);
    setCancelReason("");
    setCancelNote("");
    setAddressDraft(
      shippingAddress
        ? { ...shippingAddress, phone: shippingAddress.phone ?? phone ?? "" }
        : null,
    );
    // Per order only: a reload of the same order must not wipe staged edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  const load = useCallback(async () => {
    try {
      setState(await adminApi.orderVerification(orderId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common_request_failed"));
    }
  }, [orderId, t]);

  useEffect(() => {
    let active = true;
    setState(null);
    void adminApi
      .orderVerification(orderId)
      .then((value) => {
        if (!active) return;
        setState(value);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : t("common_request_failed"));
      });
    return () => {
      active = false;
    };
  }, [orderId, t]);

  const draftFor = useCallback(
    (item: AdminVerificationItem): ItemDraft =>
      drafts[item.itemKey] ?? { status: item.status, note: item.note ?? "" },
    [drafts],
  );

  const items = useMemo(() => {
    const list = state?.items ?? [];
    return [...list].sort((a, b) => {
      const rank = (item: AdminVerificationItem) => {
        const status = drafts[item.itemKey]?.status ?? item.status;
        return status === "PENDING"
          ? 0
          : status === "PROBLEM"
            ? 1
            : status === "INVALIDATED"
              ? 2
              : 3;
      };
      return rank(a) - rank(b);
    });
  }, [state, drafts]);

  const done = items.filter((i) => {
    const status = draftFor(i).status;
    return status === "DONE" || status === "SKIPPED";
  }).length;
  const problemItems = items.filter((i) => draftFor(i).status === "PROBLEM");
  const openItems = items.filter((i) => {
    const status = draftFor(i).status;
    return status === "PENDING" || status === "INVALIDATED";
  });
  const allDone = items.length > 0 && done === items.length;
  const hasDrafts = Object.keys(drafts).length > 0;
  const canSubmitConfirm = canConfirm && (items.length === 0 || allDone);
  const assignment = state?.assignment ?? null;
  const contactEvents = useMemo(
    () =>
      (state?.events ?? [])
        .filter((event) => event.type === "CONTACT_ATTEMPT")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [state],
  );

  const stage = useCallback(
    (item: AdminVerificationItem, patch: Partial<ItemDraft>) => {
      setSaved(false);
      setDrafts((prev) => {
        const base =
          prev[item.itemKey] ?? { status: item.status, note: item.note ?? "" };
        const next = { ...base, ...patch };
        const out = { ...prev };
        if (next.status === item.status && next.note === (item.note ?? "")) {
          delete out[item.itemKey];
        } else {
          out[item.itemKey] = next;
        }
        return out;
      });
    },
    [],
  );

  /** Save every staged question in one submit. */
  const submitDrafts = useCallback(async (): Promise<boolean> => {
    const entries = Object.entries(drafts);
    for (const [key, draft] of entries) {
      const item = items.find((entry) => entry.itemKey === key);
      if (!item) continue;
      if (draft.status === "SKIPPED" && !item.skippedReason) {
        setError(t("verify_drawer_need_reason"));
        return false;
      }
    }
    if (entries.length === 0) return true;
    setBusy(true);
    try {
      for (const [key, draft] of entries) {
        const item = items.find((entry) => entry.itemKey === key);
        if (!item) continue;
        await adminApi.setVerificationResult(orderId, key, {
          status: draft.status,
          // The single field doubles as the optional pass result.
          result:
            draft.status === "DONE"
              ? item.result ?? (draft.note.trim() || null)
              : undefined,
          note: draft.note.trim() || null,
          rev: item.rev,
        });
      }
      setDrafts({});
      await load();
      onChanged?.();
      setError(null);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common_request_failed"));
      return false;
    } finally {
      setBusy(false);
    }
  }, [drafts, items, orderId, load, onChanged, t]);

  /** Save, then move a fully verified order into the confirmation flow. */
  const submit = useCallback(async () => {
    setSaved(false);
    const ok = await submitDrafts();
    if (!ok) return;
    if (canSubmitConfirm) {
      setBusy(true);
      try {
        await adminApi.confirmOrder(orderId);
        onChanged?.();
        onConfirmed?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : t("common_request_failed"));
      } finally {
        setBusy(false);
      }
      return;
    }
    setSaved(true);
  }, [canSubmitConfirm, onChanged, onConfirmed, orderId, submitDrafts, t]);

  const saveAddress = useCallback(async () => {
    if (!addressDraft) return;
    if (
      !addressDraft.fullName.trim() ||
      !addressDraft.phone?.trim() ||
      !addressDraft.province.trim() ||
      !addressDraft.city.trim() ||
      !addressDraft.streetAddress.trim()
    ) {
      setError(t("verify_address_required"));
      return;
    }
    setBusy(true);
    setAddressSaved(false);
    try {
      const next = await adminApi.updateVerificationAddress(orderId, {
        fullName: addressDraft.fullName.trim(),
        phone: addressDraft.phone?.trim() ?? "",
        province: addressDraft.province.trim(),
        city: addressDraft.city.trim(),
        barangay: addressDraft.barangay?.trim() || null,
        postalCode: addressDraft.postalCode?.trim() || null,
        streetAddress: addressDraft.streetAddress.trim(),
        landmark: addressDraft.landmark?.trim() || null,
      });
      setState(next);
      setDrafts((prev) => {
        const out = { ...prev };
        for (const item of next.items) {
          if (item.itemKey.startsWith("addr_")) delete out[item.itemKey];
        }
        return out;
      });
      setAddressSaved(true);
      setError(null);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common_request_failed"));
    } finally {
      setBusy(false);
    }
  }, [addressDraft, onChanged, orderId, t]);

  const cancelOrder = useCallback(async () => {
    if (!cancelReasonValid(cancelReason, cancelNote)) {
      setError(t("orders_cancel_reason_note_required"));
      return;
    }
    setBusy(true);
    try {
      await adminApi.cancelOrder(orderId, {
        reasonCode: cancelReason as CancelReasonCode,
        note: cancelNote.trim() || undefined,
      });
      setCancelOpen(false);
      await load();
      onChanged?.();
      onCancelled?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common_request_failed"));
    } finally {
      setBusy(false);
    }
  }, [cancelNote, cancelReason, load, onCancelled, onChanged, orderId, t]);

  const logContact = useCallback(async () => {
    setBusy(true);
    setContactSaved(false);
    try {
      await adminApi.recordVerificationContact(orderId, {
        channel,
        result,
        note: contactNote.trim() || null,
        nextFollowUpAt:
          result === "CALL_LATER" && followUp ? new Date(followUp).toISOString() : null,
      });
      setContactNote("");
      setFollowUp("");
      setContactSaved(true);
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common_request_failed"));
    } finally {
      setBusy(false);
    }
  }, [channel, contactNote, followUp, load, onChanged, orderId, result, t]);

  return (
    <div className="space-y-3">
      {error ? (
        <p role="alert" className="rounded-lg bg-red-100 px-3 py-2 text-[13px] text-red-800">
          {error}
        </p>
      ) : null}

      <div
        className={`rounded-lg border px-3 py-2.5 text-[13px] ${
          problemItems.length
            ? "border-red-200 bg-red-50 text-red-900"
            : openItems.length
              ? "border-amber-200 bg-amber-50 text-amber-900"
              : items.length
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-border bg-card text-ink-secondary"
        }`}
      >
        {items.length === 0 ? (
          <p>{t("orders_not_assigned")}</p>
        ) : problemItems.length ? (
          <p>
            <span className="font-semibold">{t("verify_drawer_problem")}：</span>
            {problemItems
              .map((item) => verificationItemTitle(t, item.itemKey, item.titleSnapshot))
              .join("、")}{" "}
            —— {t("verify_drawer_problem_hint")}
          </p>
        ) : openItems.length ? (
          <p>
            <span className="font-semibold">{t("verify_drawer_open")}：</span>
            {openItems
              .map((item) => verificationItemTitle(t, item.itemKey, item.titleSnapshot))
              .join("、")}{" "}
            —— {t("verify_drawer_open_hint")}
          </p>
        ) : (
          <p>{t("verify_drawer_done")}</p>
        )}
        <p className="mt-1 text-[11.5px] opacity-80">
          {items.length
            ? `${t("orders_verify_progress")} ${done}/${items.length}`
            : t("orders_not_assigned")}
          {problemItems.length
            ? ` · ${problemItems.length} ${t("orders_verify_problem_unit")}`
            : ""}
          {openItems.length ? ` · ${openItems.length} ${t("orders_verify_open_unit")}` : ""}
        </p>
      </div>

      {assignment ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-border bg-card px-3 py-2 text-[11.5px] text-ink-secondary">
          <span>
            {t("verify_drawer_owner_label")}
            <b className="text-ink">
              {staff.find((s) => s.id === assignment.assigneeId)?.name ??
                t("verify_assign_unassigned")}
            </b>
          </span>
          <span>
            {t("verify_drawer_priority_label")}
            <b className="text-ink">{t(PRIORITY_KEY[assignment.priority])}</b>
          </span>
          {assignment.nextFollowUpAt ? (
            <span>
              {t("verify_drawer_followup_label")}
              <b className="text-ink">{formatWhen(assignment.nextFollowUpAt)}</b>
            </span>
          ) : null}
          {canAssign ? (
            <button
              type="button"
              onClick={() => setAssignOpen(true)}
              className="ml-auto text-[11.5px] font-semibold text-cta hover:underline"
            >
              {t("verify_drawer_assign")}
            </button>
          ) : null}
        </div>
      ) : null}

      {items.length ? (
        <div className="rounded-lg border border-border bg-card px-3 py-2.5">
          <div className="flex flex-wrap items-end gap-2">
            <span className="shrink-0 pb-2 text-[11px] font-bold uppercase tracking-[.06em] text-ink-muted">
              {t("verify_contact_title")}
            </span>
            <label className="block w-28 shrink-0 text-[11.5px] text-ink-muted">
              {t("verify_contact_channel")}
              <Select
                value={channel}
                onChange={(event) => setChannel(event.target.value as ContactChannel)}
                className="mt-0.5"
              >
                {CONTACT_CHANNELS.map((value) => (
                  <option key={value} value={value}>
                    {t(CONTACT_CHANNEL_KEY[value])}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block w-36 shrink-0 text-[11.5px] text-ink-muted">
              {t("verify_contact_result")}
              <Select
                value={result}
                onChange={(event) => setResult(event.target.value as ContactResult)}
                className="mt-0.5"
              >
                {CONTACT_RESULTS.map((value) => (
                  <option key={value} value={value}>
                    {t(CONTACT_RESULT_KEY[value])}
                  </option>
                ))}
              </Select>
            </label>
            {result === "CALL_LATER" ? (
              <label className="block w-44 shrink-0 text-[11.5px] text-ink-muted">
                {t("verify_contact_followup")}
                <input
                  type="datetime-local"
                  value={followUp}
                  onChange={(event) => setFollowUp(event.target.value)}
                  className="mt-0.5 w-full rounded-lg border border-border bg-background px-2 py-1.5 text-[12px] text-ink"
                />
              </label>
            ) : null}
            <label className="block min-w-[140px] flex-1 text-[11.5px] text-ink-muted">
              {t("verify_contact_note")}
              <TextInput
                value={contactNote}
                onChange={(event) => setContactNote(event.target.value)}
                className="mt-0.5"
              />
            </label>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void logContact()}
            >
              {t("verify_contact_save")}
            </Button>
            {contactSaved ? (
              <span role="status" className="text-[11.5px] text-admin-success">
                {t("verify_contact_saved")}
              </span>
            ) : null}
          </div>
          {contactEvents.length ? (
            <ul
              aria-label={t("verify_contact_history")}
              className="mt-2 space-y-0.5 border-t border-border pt-2 text-[11.5px] text-ink-muted"
            >
              {contactEvents.map((event) => (
                <li key={event.id}>
                  {formatWhen(event.createdAt)} ·{" "}
                  {contactChannelLabel(t, event.channel)} ·{" "}
                  {contactResultLabel(t, event.result)}
                  {event.note ? ` — ${event.note}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {addressDraft && items.some((item) => item.itemKey.startsWith("addr_")) ? (
        <details className="rounded-lg border border-border bg-card px-3 py-2 text-[12.5px]">
          <summary className="cursor-pointer font-semibold text-ink">
            {t("verify_address_title")}
          </summary>
          <p className="mt-1 text-[11.5px] text-ink-muted">
            {t("verify_address_hint")}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="block text-[11.5px] text-ink-secondary">
              {t("verify_address_full_name")}
              <TextInput
                value={addressDraft.fullName}
                onChange={(event) =>
                  setAddressDraft({ ...addressDraft, fullName: event.target.value })
                }
              />
            </label>
            <label className="block text-[11.5px] text-ink-secondary">
              {t("verify_address_phone")}
              <TextInput
                value={addressDraft.phone ?? ""}
                onChange={(event) =>
                  setAddressDraft({ ...addressDraft, phone: event.target.value })
                }
              />
            </label>
            <label className="block text-[11.5px] text-ink-secondary">
              {t("verify_address_province")}
              <TextInput
                value={addressDraft.province}
                onChange={(event) =>
                  setAddressDraft({ ...addressDraft, province: event.target.value })
                }
              />
            </label>
            <label className="block text-[11.5px] text-ink-secondary">
              {t("verify_address_city")}
              <TextInput
                value={addressDraft.city}
                onChange={(event) =>
                  setAddressDraft({ ...addressDraft, city: event.target.value })
                }
              />
            </label>
            <label className="block text-[11.5px] text-ink-secondary">
              {t("verify_address_barangay")}
              <TextInput
                value={addressDraft.barangay ?? ""}
                onChange={(event) =>
                  setAddressDraft({ ...addressDraft, barangay: event.target.value })
                }
              />
            </label>
            <label className="block text-[11.5px] text-ink-secondary">
              {t("verify_address_postal")}
              <TextInput
                value={addressDraft.postalCode ?? ""}
                onChange={(event) =>
                  setAddressDraft({ ...addressDraft, postalCode: event.target.value })
                }
              />
            </label>
            <label className="col-span-2 block text-[11.5px] text-ink-secondary">
              {t("verify_address_street")}
              <TextInput
                value={addressDraft.streetAddress}
                onChange={(event) =>
                  setAddressDraft({ ...addressDraft, streetAddress: event.target.value })
                }
              />
            </label>
            <label className="col-span-2 block text-[11.5px] text-ink-secondary">
              {t("verify_address_landmark")}
              <TextInput
                value={addressDraft.landmark ?? ""}
                onChange={(event) =>
                  setAddressDraft({ ...addressDraft, landmark: event.target.value })
                }
              />
            </label>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Button size="sm" disabled={busy} onClick={() => void saveAddress()}>
              {t("verify_address_save")}
            </Button>
            {addressSaved ? (
              <span className="text-[11.5px] text-admin-success">
                {t("verify_address_saved")}
              </span>
            ) : null}
          </div>
        </details>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full text-[12.5px]">
          <thead>
            <tr className="border-b border-border text-left text-[11px] font-semibold uppercase tracking-[.06em] text-ink-muted">
              <th className="py-2 pr-2">{t("verify_drawer_question")}</th>
              <th className="py-2 pr-2">{t("verify_drawer_staff")}</th>
              <th className="py-2 pr-2">{t("verify_drawer_operator")}</th>
              <th className="py-2 pr-2">{t("verify_drawer_note")}</th>
              <th className="py-2 pr-2">{t("verify_drawer_status")}</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const events = (state?.events ?? []).filter((event) => event.itemId === item.id);
              const operatorId =
                item.operatorId ?? events.find((event) => event.operatorId)?.operatorId ?? null;
              const title = verificationItemTitle(t, item.itemKey, item.titleSnapshot);
              return (
                <tr key={item.id} className="border-b border-border align-top last:border-b-0">
                  <td className="py-2 pr-2">
                    <div className="text-ink">{title}</div>
                    <div className="mt-0.5 text-[11.5px] text-ink-muted">
                      {CATEGORY_KEY[item.category] ? t(CATEGORY_KEY[item.category]) : item.category}
                    </div>
                  </td>
                  <td className="py-2 pr-2 text-[11.5px] text-ink-secondary">
                    {staff.find((s) => s.id === item.assigneeId)?.name ?? "—"}
                  </td>
                  <td className="py-2 pr-2 text-[11.5px] text-ink-secondary">
                    {staff.find((s) => s.id === operatorId)?.name ?? "—"}
                  </td>
                  <td className="py-2 pr-2">
                    <TextInput
                      aria-label={`${title} ${t("verify_drawer_note")}`}
                      value={draftFor(item).note}
                      placeholder={item.result ?? t("verify_drawer_note")}
                      onChange={(event) =>
                        stage(item, { note: event.target.value })
                      }
                    />
                    {item.nextFollowUpAt ? (
                      <p className="mt-1 text-[11.5px] text-admin-warning">
                        {t("verify_drawer_redial", { when: formatWhen(item.nextFollowUpAt) })}
                      </p>
                    ) : null}
                  </td>
                  <td className="py-2 pr-2">
                    <Select
                      aria-label={`${title} ${t("verify_drawer_status")}`}
                      value={draftFor(item).status}
                      disabled={busy}
                      onChange={(event) => {
                        stage(item, {
                          status: event.target.value as VerificationItemStatus,
                        });
                      }}
                    >
                      {(Object.keys(STATUS_KEY) as VerificationItemStatus[]).map((value) => (
                        <option key={value} value={value}>
                          {t(STATUS_KEY[value])}
                        </option>
                      ))}
                    </Select>
                    {events.length ? (
                      <button
                        type="button"
                        onClick={() => setExpanded(expanded === item.id ? null : item.id)}
                        className="mt-1 text-[11.5px] text-ink-muted hover:underline"
                      >
                        {t("verify_drawer_events", { count: events.length })}
                      </button>
                    ) : null}
                    {expanded === item.id ? (
                      <ul className="mt-1 space-y-0.5 border-l border-border pl-2 text-[11.5px] text-ink-muted">
                        {events.map((event) => (
                          <li key={event.id}>
                            {formatWhen(event.createdAt)} · {event.type}
                            {event.channel ? ` · ${contactChannelLabel(t, event.channel)}` : ""}
                            {event.result ? ` · ${contactResultLabel(t, event.result)}` : ""}
                            {event.note ? ` — ${event.note}` : ""}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </td>
                  <td className="py-2 text-right text-[11.5px]">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 font-semibold ${STATUS_TONE[draftFor(item).status]}`}
                    >
                      {t(STATUS_KEY[draftFor(item).status])}
                    </span>
                  </td>
                </tr>
              );
            })}
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 text-center text-[13px] text-ink-muted">
                  {t("verify_drawer_empty")}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {!compact ? (
        <div className="flex flex-wrap items-center gap-3">
          {canAssign ? (
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={() => setAssignOpen(true)}
            >
              {t("verify_drawer_assign_cta")}
            </Button>
          ) : null}
          {canCancel ? (
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={busy}
              onClick={() => setCancelOpen((open) => !open)}
            >
              {t("verify_drawer_cancel")}
            </Button>
          ) : null}
          {hasDrafts ? (
            <span className="text-[12px] text-admin-warning">
              {t("verify_drawer_unsaved")}
            </span>
          ) : saved ? (
            <span className="text-[12px] text-admin-success">
              {t("verify_drawer_submitted")}
            </span>
          ) : null}
          {canConfirm || hasDrafts ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={busy || (!hasDrafts && !canSubmitConfirm)}
              title={
                canSubmitConfirm
                  ? t("verify_drawer_submit_confirm_hint")
                  : t("verify_drawer_confirm_hint")
              }
              onClick={() => void submit()}
            >
              {canSubmitConfirm
                ? t("verify_drawer_submit_confirm")
                : t("verify_drawer_submit")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {!compact && canCancel && cancelOpen ? (
        <div className="rounded-lg border border-red-200 bg-red-50/60 p-3">
          <p className="text-[12.5px] text-red-900">{t("orders_dialog_cancel_hint")}</p>
          <div className="mt-2">
            <CancelReasonFields
              reasonCode={cancelReason}
              note={cancelNote}
              onReasonChange={setCancelReason}
              onNoteChange={setCancelNote}
            />
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => setCancelOpen(false)}
            >
              {t("orders_cancel")}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busy || !cancelReasonValid(cancelReason, cancelNote)}
              onClick={() => void cancelOrder()}
            >
              {t("verify_drawer_cancel_confirm")}
            </Button>
          </div>
        </div>
      ) : null}

      {assignment || canAssign ? (
        <AssignTasksDialog
          key={`${orderId}-${assignNonce}-${assignment?.id ?? "none"}`}
          open={assignOpen}
          orderId={orderId}
          staff={staff}
          current={state}
          onClose={() => setAssignOpen(false)}
          onSaved={async () => {
            setAssignOpen(false);
            setAssignNonce((n) => n + 1);
            await load();
            onChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}
