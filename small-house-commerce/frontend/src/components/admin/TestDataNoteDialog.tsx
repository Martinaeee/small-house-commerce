"use client";

import { useState, type ReactNode } from "react";
import { Dialog } from "@/components/admin/Dialog";
import { Field, Select, Textarea } from "@/components/admin/Field";
import { Button } from "@/components/ui/Button";
import {
  adminApi,
  type AdminProduct,
  type TestDataTag,
} from "@/lib/admin-api";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";

// Kept local (not imported from admin-api at runtime) so the fixed order is
// explicit here and tests that mock admin-api only need the API methods.
const TEST_DATA_TAG_VALUES: readonly TestDataTag[] = [
  "TESTING",
  "STABLE_SALES",
  "PAUSED_ADS",
  "ELIMINATED",
];

export const TEST_DATA_TAG_LABEL_KEYS: Record<TestDataTag, TKey> = {
  TESTING: "products_test_tag_TESTING",
  STABLE_SALES: "products_test_tag_STABLE_SALES",
  PAUSED_ADS: "products_test_tag_PAUSED_ADS",
  ELIMINATED: "products_test_tag_ELIMINATED",
};

export const TEST_DATA_TAG_TONES: Record<
  TestDataTag,
  "amber" | "green" | "neutral" | "red"
> = {
  TESTING: "amber",
  STABLE_SALES: "green",
  PAUSED_ADS: "neutral",
  ELIMINATED: "red",
};

const NOTE_MAX = 500;

/**
 * Small editor behind the products list's "test data note" column: one fixed
 * lifecycle tag + an optional free-form remark. Saves through its own PATCH so
 * it never touches the product editor's catalog-graph version.
 */
export function TestDataNoteDialog({
  product,
  onClose,
  onSaved,
}: {
  product: AdminProduct | null;
  onClose: () => void;
  onSaved: (patch: {
    id: string;
    testDataTag: TestDataTag | null;
    testDataNote: string | null;
  }) => void;
}): ReactNode {
  const { t } = useAdminI18n();
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [tag, setTag] = useState<TestDataTag | "">("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Render-phase reset when a different row opens the dialog.
  if (product && loadedId !== product.id) {
    setLoadedId(product.id);
    setTag(product.testDataTag ?? "");
    setNote(product.testDataNote ?? "");
    setError(null);
  }

  const submit = async () => {
    if (!product || saving) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await adminApi.setProductTestData(product.id, {
        tag: tag === "" ? null : tag,
        note: note.trim() === "" ? null : note.trim(),
      });
      onSaved({
        id: product.id,
        testDataTag: saved.testDataTag,
        testDataNote: saved.testDataNote,
      });
    } catch {
      setError(t("products_test_note_error"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={product !== null}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={t("products_test_note_title")}
      width="sm"
    >
      <div className="flex flex-col gap-4">
        {product ? (
          <p className="text-sm font-semibold text-ink">{product.name}</p>
        ) : null}
        <Field
          label={t("products_test_note_tag_label")}
          htmlFor="test-note-tag"
        >
          <Select
            id="test-note-tag"
            value={tag}
            onChange={(event) => setTag(event.target.value as TestDataTag | "")}
          >
            <option value="">{t("products_test_note_tag_none")}</option>
            {TEST_DATA_TAG_VALUES.map((value) => (
              <option key={value} value={value}>
                {t(TEST_DATA_TAG_LABEL_KEYS[value])}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={t("products_test_note_label")}
          htmlFor="test-note-text"
        >
          <Textarea
            id="test-note-text"
            value={note}
            maxLength={NOTE_MAX}
            rows={4}
            placeholder={t("products_test_note_placeholder")}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={saving}
            onClick={onClose}
          >
            {t("products_test_note_cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            disabled={saving}
            onClick={submit}
          >
            {saving ? t("products_test_note_saving") : t("products_test_note_save")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
