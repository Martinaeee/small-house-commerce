"use client";

import { Field, Select, TextInput } from "@/components/admin/Field";
import { useAdminI18n } from "@/lib/admin-i18n";
import {
  CANCEL_REASON_CODES,
  CANCEL_REASON_KEY,
  type CancelReasonCode,
} from "@/lib/cancel-reason";

export function cancelReasonValid(
  reasonCode: CancelReasonCode | "",
  note: string,
): boolean {
  return Boolean(reasonCode) && (reasonCode !== "OTHER" || Boolean(note.trim()));
}

export function CancelReasonFields({
  reasonCode,
  note,
  onReasonChange,
  onNoteChange,
}: {
  reasonCode: CancelReasonCode | "";
  note: string;
  onReasonChange: (value: CancelReasonCode | "") => void;
  onNoteChange: (value: string) => void;
}) {
  const { t } = useAdminI18n();
  return (
    <div className="space-y-3">
      <Field label={t("orders_cancel_reason")} htmlFor="cancel-reason">
        <Select
          id="cancel-reason"
          value={reasonCode}
          onChange={(event) => onReasonChange(event.target.value as CancelReasonCode | "")}
        >
          <option value="">{t("orders_cancel_reason_choose")}</option>
          {CANCEL_REASON_CODES.map((code) => (
            <option key={code} value={code}>
              {t(CANCEL_REASON_KEY[code])}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t("orders_cancel_reason_note")} htmlFor="cancel-note">
        <TextInput
          id="cancel-note"
          value={note}
          onChange={(event) => onNoteChange(event.target.value)}
        />
      </Field>
      {reasonCode === "OTHER" && !note.trim() ? (
        <p className="text-[11.5px] text-admin-error">
          {t("orders_cancel_reason_note_required")}
        </p>
      ) : null}
    </div>
  );
}
