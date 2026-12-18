"use client";

import { useRef, useState } from "react";
import { Dialog } from "@/components/admin/Dialog";
import { Button } from "@/components/ui/Button";
import { Field, Select, TextInput } from "@/components/admin/Field";
import { useAdminI18n } from "@/lib/admin-i18n";
import { verificationItemTitle } from "@/lib/verification-i18n";
import type { CancelReasonCode } from "@/lib/cancel-reason";
import {
  CancelReasonFields,
  cancelReasonValid,
} from "../CancelReasonFields";
import { VerificationItemPicker } from "../VerificationItemPicker";
import {
  adminApi,
  type AdminOrderListRow,
  type AdminVerificationTemplates,
  type BulkOrderAction,
  type BulkOrderResult,
  type VerificationPriority,
} from "@/lib/admin-api";
import { buildPackingSlipsHtml } from "./packing-slip";

type Status = Extract<BulkOrderAction, { action: "status" }>["status"];
const STATUSES: Status[] = [
  "PENDING",
  "QUESTION",
  "ABNORMAL",
  "DENIED",
  "AFTER_SALES",
];

const PRIORITY_KEY = {
  NORMAL: "orders_priority_normal",
  HIGH: "orders_priority_high",
  URGENT: "orders_priority_urgent",
} as const;

export function BulkOrderActions({
  rows,
  assignees,
  hasPermission,
  onDone,
}: {
  rows: AdminOrderListRow[];
  assignees: { id: string; name: string | null }[];
  hasPermission: (permission: string) => boolean;
  onDone: () => void;
}) {
  const { t } = useAdminI18n();
  const [action, setAction] = useState<BulkOrderAction["action"] | "verify" | null>(null);
  const [assignedToId, setAssignedToId] = useState("");
  const [status, setStatus] = useState<Status>("PENDING");
  const [cancelReason, setCancelReason] = useState<CancelReasonCode | "">("");
  const [cancelNote, setCancelNote] = useState("");
  const [verifyOwner, setVerifyOwner] = useState("");
  const [verifyPriority, setVerifyPriority] = useState<VerificationPriority>("NORMAL");
  const [verifyItems, setVerifyItems] = useState<string[]>([]);
  const [verifyNote, setVerifyNote] = useState("");
  const [templates, setTemplates] = useState<AdminVerificationTemplates | null>(null);
  const [verifyError, setVerifyError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    results: BulkOrderResult[];
    numbers: Record<string, string>;
  } | null>(null);

  async function execute() {
    if (!action || rows.length === 0 || running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setVerifyError("");
    const ids = rows.map((row) => row.id);
    const numbers = Object.fromEntries(
      rows.map((row) => [row.id, row.orderNumber]),
    );
    try {
      if (action === "verify") {
        if (!verifyOwner || verifyItems.length === 0) {
          setVerifyError(t("orders_bulk_verify_none"));
          return;
        }
        const response = await adminApi.bulkAssignVerification(ids, {
          assigneeId: verifyOwner,
          priority: verifyPriority,
          itemKeys: verifyItems,
          note: verifyNote || null,
        });
        setResult({ ...response, numbers });
        setAction(null);
        onDone();
        return;
      }
      const input: BulkOrderAction =
        action === "assign"
          ? { action, ids, assignedToId }
          : action === "status"
            ? { action, ids, status }
            : action === "cancel"
              ? {
                  action,
                  ids,
                  reasonCode: cancelReason as CancelReasonCode,
                  note: cancelNote.trim() || undefined,
                }
              : { action, ids };
      const response = await adminApi.bulkOrders(input);
      setResult({ ...response, numbers });
      setAction(null);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("orders_load_error"));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function openVerification() {
    setAction("verify");
    setVerifyError("");
    setCancelReason("");
    setCancelNote("");
    if (!templates) {
      try {
        setTemplates(await adminApi.verificationTemplates());
      } catch {
        setTemplates(null);
      }
    }
  }

  function print() {
    const popup = window.open("", "_blank", "width=820,height=900");
    if (!popup) {
      setError(t("orders_packing_slip_popup_blocked"));
      return;
    }
    popup.opener = null;
    popup.document.write(buildPackingSlipsHtml(rows));
    popup.document.close();
    popup.focus();
    window.setTimeout(() => {
      if (!popup.closed) popup.print();
    }, 100);
  }

  if (rows.length === 0 && !result) return null;
  return (
    <div className="mt-3 rounded-lg border border-border bg-card p-3 text-sm">
      {rows.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-2 text-ink-secondary">
            {t("orders_bulk_selected", { count: rows.length })}
          </span>
          {hasPermission("ORDER_CONFIRM") ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setAction("confirm")}
              disabled={busy}
            >
              {t("orders_bulk_confirm")}
            </Button>
          ) : null}
          {hasPermission("ORDER_ASSIGN") ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void openVerification()}
              disabled={busy}
            >
              {t("orders_bulk_verify_assign")}
            </Button>
          ) : null}
          {hasPermission("ORDER_CANCEL") ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setAction("cancel")}
              disabled={busy}
            >
              {t("orders_bulk_cancel")}
            </Button>
          ) : null}
          {hasPermission("ORDER_DELETE") ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setAction("delete")}
              disabled={busy}
            >
              {t("orders_bulk_delete")}
            </Button>
          ) : null}
          {hasPermission("ORDER_CONFIRM") ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setAction("status")}
              disabled={busy}
            >
              {t("orders_bulk_status")}
            </Button>
          ) : null}
          {hasPermission("ORDER_PACKING_SLIP_PRINT") ? (
            <Button size="sm" variant="secondary" onClick={print} disabled={busy}>
              {t("orders_bulk_print")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sale">
          {error}
        </p>
      ) : null}
      {result ? (
        <div className="mt-2">
          <div className="flex items-center justify-between gap-3">
            <p role="status">
              {t("orders_bulk_result", {
                ok: result.results.filter((r) => r.ok).length,
                failed: result.results.filter((r) => !r.ok).length,
              })}
            </p>
            <button
              type="button"
              onClick={() => setResult(null)}
              className="text-xs text-ink-muted hover:underline"
            >
              {t("orders_bulk_dismiss")}
            </button>
          </div>
          <ul className="mt-1 max-h-40 overflow-auto text-xs text-ink-secondary">
            {result.results.map((r) => (
              <li key={r.id} className="py-0.5">
                {result.numbers[r.id] ?? r.id} ·{" "}
                {r.ok
                  ? t("orders_bulk_success")
                  : (r.error ?? t("orders_load_error"))}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <Dialog
        open={action !== null}
        onClose={() => {
          if (!busy) setAction(null);
        }}
        title={
          action === "delete"
            ? t("orders_bulk_delete_title")
            : action === "verify"
              ? t("orders_bulk_verify_title")
              : t("orders_bulk_title")
        }
        width={action === "verify" ? "lg" : "sm"}
      >
        <div className="space-y-4">
          <p className="text-sm text-ink-secondary">
            {t("orders_bulk_scope", { count: rows.length })}
          </p>
          {action === "delete" ? (
            <div className="space-y-2 text-sm" data-testid="bulk-delete-confirm">
              <p className="text-sale">{t("orders_bulk_delete_hint")}</p>
              <p className="font-medium">{t("orders_bulk_delete_list")}</p>
              <ul className="max-h-40 overflow-auto rounded-lg border border-border px-2 py-1 text-xs text-ink-secondary">
                {rows.map((row) => (
                  <li key={row.id} className="py-0.5">
                    {row.orderNumber}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {action === "cancel" ? (
            <>
              <p className="text-sm text-sale">{t("orders_dialog_cancel_hint")}</p>
              <CancelReasonFields
                reasonCode={cancelReason}
                note={cancelNote}
                onReasonChange={setCancelReason}
                onNoteChange={setCancelNote}
              />
            </>
          ) : null}
          {action === "confirm" ? (
            <p className="text-sm text-ink-secondary">
              {t("orders_bulk_risk_hint")}
            </p>
          ) : null}
          {action === "verify" ? (
            <div className="space-y-3">
              <p className="text-[12.5px] text-ink-secondary">
                {t("orders_bulk_verify_hint")}
              </p>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("orders_bulk_verify_owner")} htmlFor="bulk-verify-owner">
                  <Select
                    id="bulk-verify-owner"
                    value={verifyOwner}
                    onChange={(event) => setVerifyOwner(event.target.value)}
                  >
                    <option value="">—</option>
                    {assignees.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name ?? person.id}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("orders_bulk_verify_priority")} htmlFor="bulk-verify-priority">
                  <Select
                    id="bulk-verify-priority"
                    value={verifyPriority}
                    onChange={(event) =>
                      setVerifyPriority(event.target.value as VerificationPriority)
                    }
                  >
                    {(Object.keys(PRIORITY_KEY) as VerificationPriority[]).map((value) => (
                      <option key={value} value={value}>
                        {t(PRIORITY_KEY[value])}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <div>
                <p className="mb-1 text-[12.5px] text-ink-secondary">
                  {t("orders_bulk_verify_items")}
                </p>
                <VerificationItemPicker
                  templates={templates}
                  selectedKeys={verifyItems}
                  lockedKeys={[]}
                  onAddMany={(keys) =>
                    setVerifyItems((prev) => [...new Set([...prev, ...keys])])
                  }
                />
              </div>
              <div className="rounded-lg border border-border">
                <p className="border-b border-border bg-card px-3 py-1.5 text-[11.5px] text-ink-muted">
                  {t("orders_bulk_verify_selected", { count: verifyItems.length })}
                </p>
                {verifyItems.length === 0 ? (
                  <p className="px-3 py-2 text-[12.5px] text-ink-muted">
                    {t("orders_bulk_verify_empty")}
                  </p>
                ) : (
                  <ul className="max-h-44 divide-y divide-border overflow-y-auto">
                    {verifyItems.map((key) => (
                      <li
                        key={key}
                        className="flex items-center gap-2 px-3 py-1.5 text-[12.5px]"
                      >
                        <span className="min-w-0 flex-1 truncate text-ink-secondary">
                          {verificationItemTitle(
                            t,
                            key,
                            templates?.library.find((item) => item.key === key)?.title ?? key,
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setVerifyItems((prev) => prev.filter((entry) => entry !== key))
                          }
                          className="text-[11.5px] text-ink-muted hover:text-sale"
                        >
                          {t("verify_assign_remove")}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Field label={t("verify_assign_note")} htmlFor="bulk-verify-note">
                <TextInput
                  id="bulk-verify-note"
                  value={verifyNote}
                  onChange={(event) => setVerifyNote(event.target.value)}
                />
              </Field>
              {verifyError ? (
                <p role="alert" className="text-[12.5px] text-admin-error">
                  {verifyError}
                </p>
              ) : null}
            </div>
          ) : null}
          {action === "status" ? (
            <label className="block text-sm">
              {t("orders_bulk_status")}
              <select
                aria-label={t("orders_bulk_status")}
                className="mt-1 w-full rounded-lg border border-border bg-card p-2"
                value={status}
                onChange={(e) => setStatus(e.target.value as Status)}
                disabled={busy}
              >
                {STATUSES.filter(
                  (s) => s !== "DENIED" || hasPermission("ORDER_CANCEL"),
                ).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button
              size="md"
              variant="secondary"
              disabled={busy}
              onClick={() => setAction(null)}
            >
              {t("orders_cancel")}
            </Button>
            <Button
              size="md"
              disabled={
                busy ||
                rows.length === 0 ||
                (action === "cancel" && !cancelReasonValid(cancelReason, cancelNote)) ||
                (action === "verify" && (!verifyOwner || verifyItems.length === 0))
              }
              onClick={() => void execute()}
            >
              {busy
                ? "…"
                : action === "delete"
                  ? t("orders_bulk_delete_execute", { count: rows.length })
                  : t("orders_bulk_execute")}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
